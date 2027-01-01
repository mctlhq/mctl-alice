import pg from "pg";
const { Pool } = pg;
import {
  IStorage,
  UserRecord,
  UserCredentials,
  OAuthClient,
  PendingAuth,
  AuthCode,
  OAuthTokenRecord,
  UserGrant,
  SpentSecret,
  spentSecretFromRow,
  UsageTotals,
  utcDay,
  breakdownAssistants,
} from "./storage-interface.js";
import {
  ITelemetryStorage,
  TelemetrySample,
  TelemetryHistoryResult,
  QueryHistoryOptions,
  HistoryDataPoint,
} from "./telemetry-storage.js";
import { ENCRYPTED_COLUMNS, ROTATION_PAGE_SIZE, RotationCounts, RotationHooks, activeKeyId, logRotation, reencryptRequested, rotateRow, staleRowsParams, staleRowsQuery } from "./credential-rotation.js";
import { encryptToken, decryptToken, decryptStoredToken, secretDigest, secretLookupKeys, storedSecret, SECRET_DIGEST_PREFIX } from "./crypto.js";

/** Tables created by PostgresStorage and PostgresTelemetryStorage. */
export const POSTGRES_TABLES = [
  "browser_transactions", "users", "user_credentials", "web_sessions", "quasar_proxy_scenarios",
  "oauth_clients", "oauth_pending", "oauth_codes", "oauth_tokens", "oauth_spent_secrets", "tool_call_daily", "telemetry_samples",
] as const;

/** Columns holding bearer secrets, stored as sha256: digests. */
export const SECRET_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ["oauth_tokens", "access_token"],
  ["oauth_tokens", "refresh_token"],
  ["oauth_codes", "code"],
  ["oauth_spent_secrets", "secret"],
  ["web_sessions", "session_hash"],
  ["browser_transactions", "key"],
];

export interface PostgresStorageOptions {
  connectionString?: string;
  pool?: pg.Pool;
  ssl?: boolean | object;
  /**
   * Rewrite bearer secrets stored before hashing into digests at startup.
   * Off by default: a pod from before hashing cannot read rewritten rows, so
   * enable it (REHASH_STORED_SECRETS=true) only once no such pod serves traffic.
   */
  rehashStoredSecrets?: boolean;
  /**
   * Rewrite stored credentials that are not under the active key id at
   * startup (REENCRYPT_STORED_CREDENTIALS=true), so an old key can be retired.
   */
  reencryptStoredCredentials?: boolean;
}

// The code only: pg attaches the client, connection parameters included, to
// the errors of an idle connection.
function logConnectionError(tag: string, source: string, err: Error & { code?: string }): void {
  console.error(`❌ [${tag}] ${source} connection error: ${err.code ?? "no code"}`);
}

/**
 * A Pool emits 'error' when an idle connection is lost (a database switchover
 * answers 57P01), and an emitter with no listener ends the process. The pool
 * has already dropped the client, so the next query opens a new one.
 */
function createPool(options: PostgresStorageOptions, tag: string): pg.Pool {
  const pool = new Pool({
    connectionString: options.connectionString || process.env.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30000,
    ssl: options.ssl ?? (process.env.PGSSLMODE === "require" ? { rejectUnauthorized: false } : undefined),
  });
  pool.on("error", (err) => logConnectionError(tag, "idle client", err));
  return pool;
}

/**
 * The pool does not listen on a checked-out client, so a connection lost
 * between two statements would end the process too; the next statement reports
 * the failure to the caller. Returns the function that releases the client.
 */
function holdClient(client: pg.PoolClient, tag: string): (destroy?: boolean) => void {
  const onError = (err: Error) => logConnectionError(tag, "checked-out client", err);
  client.on("error", onError);
  return (destroy) => {
    // The pool's own listener is back once release() returns.
    client.release(destroy);
    client.removeListener("error", onError);
  };
}

export class PostgresStorage implements IStorage {
  private pool: pg.Pool;
  private rehashStoredSecrets: boolean;
  private reencryptStoredCredentials: boolean;
  private initPromise: Promise<void> | null = null;

  constructor(options: PostgresStorageOptions = {}) {
    this.rehashStoredSecrets = options.rehashStoredSecrets ?? process.env.REHASH_STORED_SECRETS === "true";
    this.reencryptStoredCredentials = options.reencryptStoredCredentials ?? reencryptRequested();
    this.pool = options.pool ?? createPool(options, "PostgresStorage");
    // A failure is logged by ready(), and the next caller tries again.
    this.ready().catch(() => {});
  }

  /**
   * Resolves once the tables exist. A failed attempt is forgotten, so a pod
   * that started while the database was unreachable recovers without a restart.
   */
  public ready(): Promise<void> {
    if (!this.initPromise) {
      const attempt = this.initTables();
      this.initPromise = attempt;
      // Rotation stays off the ready() path: serving does not wait for the
      // scan, and a failed pass is logged and retried on the next start.
      attempt.then(
        () => this.rotateCredentials().catch((err) => {
          console.error("❌ [PostgresStorage] Credential re-encryption pass failed:", err);
        }),
        (err) => {
          this.initPromise = null;
          console.error("❌ [PostgresStorage] Failed to initialize tables:", err);
        },
      );
    }
    return this.initPromise;
  }

  public getPool(): pg.Pool {
    return this.pool;
  }

  private async initTables(): Promise<void> {
    const client = await this.pool.connect();
    const release = holdClient(client, "PostgresStorage");
    let broken = false;
    try {
      await client.query("BEGIN");

      await client.query(`
        CREATE TABLE IF NOT EXISTS browser_transactions (
          key TEXT PRIMARY KEY, payload TEXT NOT NULL, expires_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS users (
          id VARCHAR(255) PRIMARY KEY,
          yandex_uid VARCHAR(255) UNIQUE NOT NULL,
          login VARCHAR(255),
          display_name VARCHAR(255),
          created_at BIGINT NOT NULL,
          updated_at BIGINT NOT NULL
        );

        ALTER TABLE users ADD COLUMN IF NOT EXISTS guide_source TEXT;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS guide_revoked BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS guide_pending_until TIMESTAMPTZ;

        CREATE TABLE IF NOT EXISTS tool_call_daily (
          day INTEGER NOT NULL,
          user_id VARCHAR(255) NOT NULL,
          calls BIGINT NOT NULL,
          PRIMARY KEY (day, user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_tool_call_daily_user ON tool_call_daily(user_id);

        CREATE TABLE IF NOT EXISTS user_credentials (
          user_id VARCHAR(255) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          encrypted_yandex_access_token TEXT NOT NULL,
          encrypted_yandex_refresh_token TEXT,
          yandex_expires_at BIGINT,
          encrypted_quasar_cookie TEXT,
          quasar_updated_at BIGINT,
          created_at BIGINT NOT NULL,
          updated_at BIGINT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS web_sessions (
          session_hash VARCHAR(255) PRIMARY KEY,
          user_id VARCHAR(255) NOT NULL,
          created_at BIGINT NOT NULL,
          expires_at BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_web_sessions_expires ON web_sessions(expires_at);

        CREATE TABLE IF NOT EXISTS quasar_proxy_scenarios (
          user_id VARCHAR(255) NOT NULL,
          device_id VARCHAR(255) NOT NULL,
          scenario_id VARCHAR(255) NOT NULL,
          scenario_name VARCHAR(255),
          created_at BIGINT NOT NULL,
          PRIMARY KEY(user_id, device_id)
        );

        CREATE TABLE IF NOT EXISTS oauth_clients (
          client_id VARCHAR(255) PRIMARY KEY,
          client_secret VARCHAR(255),
          client_name VARCHAR(255),
          redirect_uris TEXT NOT NULL,
          created_at BIGINT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS oauth_pending (
          state VARCHAR(255) PRIMARY KEY,
          client_id VARCHAR(255) NOT NULL,
          redirect_uri TEXT NOT NULL,
          client_state TEXT NOT NULL,
          code_challenge TEXT,
          code_challenge_method VARCHAR(50),
          scope TEXT NOT NULL,
          user_id VARCHAR(255),
          yandex_callback_uri TEXT,
          created_at BIGINT NOT NULL,
          expires_at BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pending_expires ON oauth_pending(expires_at);

        CREATE TABLE IF NOT EXISTS oauth_codes (
          code VARCHAR(255) PRIMARY KEY,
          client_id VARCHAR(255) NOT NULL,
          redirect_uri TEXT NOT NULL,
          code_challenge TEXT,
          code_challenge_method VARCHAR(50),
          user_id VARCHAR(255),
          yandex_access_token TEXT NOT NULL,
          yandex_refresh_token TEXT,
          yandex_expires_at BIGINT,
          scope TEXT NOT NULL,
          created_at BIGINT NOT NULL,
          expires_at BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_codes_expires ON oauth_codes(expires_at);

        CREATE TABLE IF NOT EXISTS oauth_tokens (
          access_token VARCHAR(255) PRIMARY KEY,
          refresh_token VARCHAR(255) UNIQUE,
          client_id VARCHAR(255) NOT NULL,
          user_id VARCHAR(255),
          yandex_access_token TEXT NOT NULL,
          yandex_refresh_token TEXT,
          yandex_expires_at BIGINT,
          scope TEXT NOT NULL,
          created_at BIGINT NOT NULL,
          expires_at BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tokens_expires ON oauth_tokens(expires_at);
        CREATE INDEX IF NOT EXISTS idx_tokens_user ON oauth_tokens(user_id);
        ALTER TABLE oauth_tokens ADD COLUMN IF NOT EXISTS grant_id VARCHAR(255);
        CREATE INDEX IF NOT EXISTS idx_tokens_grant ON oauth_tokens(grant_id);

        CREATE TABLE IF NOT EXISTS oauth_spent_secrets (
          secret VARCHAR(255) PRIMARY KEY,
          kind VARCHAR(16) NOT NULL,
          grant_id VARCHAR(255) NOT NULL,
          client_id VARCHAR(255) NOT NULL,
          user_id VARCHAR(255),
          spent_at BIGINT NOT NULL,
          expires_at BIGINT NOT NULL,
          reused_at BIGINT
        );
        CREATE INDEX IF NOT EXISTS idx_spent_secrets_expires ON oauth_spent_secrets(expires_at);
      `);

      // Replace bearer secrets stored before hashing with their digests
      // (idempotent: digests carry the sha256: prefix). Until this runs,
      // lookups fall back to the raw value, see secretLookupKeys.
      const digest = (column: string) => `'${SECRET_DIGEST_PREFIX}' || encode(sha256(convert_to(${column}, 'UTF8')), 'hex')`;
      const raw = (column: string) => `${column} IS NOT NULL AND ${column} NOT LIKE '${SECRET_DIGEST_PREFIX}%'`;
      let rawRows = 0;
      for (const [table, column] of SECRET_COLUMNS) {
        if (this.rehashStoredSecrets) {
          // A raw row whose digest is already stored is the same secret twice;
          // drop it so the rewrite cannot hit a unique constraint and block boot.
          await client.query(`DELETE FROM ${table} WHERE ${raw(column)} AND ${digest(column)} IN (SELECT ${column} FROM ${table} WHERE ${column} IS NOT NULL)`);
          rawRows += (await client.query(`UPDATE ${table} SET ${column} = ${digest(column)} WHERE ${raw(column)}`)).rowCount ?? 0;
        } else {
          rawRows += Number((await client.query(`SELECT count(*) AS n FROM ${table} WHERE ${raw(column)}`)).rows[0].n);
        }
      }
      if (this.rehashStoredSecrets) {
        if (rawRows > 0) console.log(`[PostgresStorage] Rehashed ${rawRows} stored secrets; unset REHASH_STORED_SECRETS once every pod runs this version.`);
      } else if (rawRows > 0) {
        console.warn(`[PostgresStorage] ${rawRows} stored secrets are still in clear text; set REHASH_STORED_SECRETS=true once no pre-hashing pod serves traffic.`);
      }

      await client.query("COMMIT");
    } catch (err) {
      // On a lost connection ROLLBACK fails too; keep the first error.
      await client.query("ROLLBACK").catch(() => { broken = true; });
      throw err;
    } finally {
      release(broken);
    }
  }

  /**
   * Reports, and on request rewrites, credentials not under the active key.
   * Each update is conditional on the value read, so a concurrent write
   * (always under the active key) is never overwritten.
   */
  public async rotateCredentials(rewrite = this.reencryptStoredCredentials, hooks: RotationHooks = {}): Promise<RotationCounts | null> {
    const activeId = activeKeyId();
    if (!activeId) return null;
    await this.ready();
    const counts: RotationCounts = { stale: 0, rewritten: 0, failed: 0 };
    let complete = false;
    try {
      for (const spec of ENCRYPTED_COLUMNS) {
        for (let after = "", more = true; more;) {
          const { rows } = await this.pool.query(staleRowsQuery(spec, n => `$${n}`), staleRowsParams(activeId, after));
          await hooks.afterScan?.(spec.table);
          for (const row of rows) {
            for (const [column, { from, to }] of rotateRow(row, spec.columns, activeId, rewrite, counts)) {
              const result = await this.pool.query(`UPDATE ${spec.table} SET ${column} = $1 WHERE ${spec.key} = $2 AND ${column} = $3`, [to, row[spec.key], from]);
              counts.rewritten += result.rowCount ?? 0;
            }
          }
          more = rows.length === ROTATION_PAGE_SIZE;
          if (more) after = String(rows[rows.length - 1][spec.key]);
        }
      }
      complete = true;
    } finally {
      logRotation("PostgresStorage", counts, rewrite, complete);
    }
    return counts;
  }

  // --- Users & Credentials ---

  // Startup capacity hints. Use a further digest so no session or
  // transaction key (including legacy plaintext) leaves PostgreSQL.
  // This is never an authentication decision.
  async guideCapacitySnapshot(): Promise<Set<string>> {
    const result = await this.guideQuery(`
      SELECT 'session:' || encode(sha256(convert_to(session_hash, 'UTF8')), 'hex') AS hint
        FROM web_sessions WHERE expires_at > $1
      UNION ALL
      SELECT 'grant:' || encode(sha256(convert_to(key, 'UTF8')), 'hex') AS hint
        FROM browser_transactions WHERE expires_at > $1`, [Date.now()], Date.now() + 200, true);
    return new Set(result.rows.map(row => String(row.hint)));
  }

  async guideStatus(sessionId: string): Promise<string> {
    const { rows: [row] } = await this.guideQuery(
      `SELECT u.guide_source, u.guide_revoked FROM web_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.session_hash IN ($1, $2) AND s.expires_at >= extract(epoch FROM clock_timestamp()) * 1000`,
      secretLookupKeys(sessionId), Date.now() + 200, true);
    return !row ? "signed-out" : row.guide_source ? "active" : row.guide_revoked ? "revoked" : "none";
  }

  async revokeGuideAttribution(sessionId: string): Promise<boolean> {
    // Do not filter on guide_source. Wait for a racing registration commit
    // even when the previously visible version of the row had no source.
    const result = await this.guideQuery(`UPDATE users SET guide_revoked = TRUE, guide_source = NULL, guide_pending_until = NULL
      WHERE id = (SELECT DISTINCT user_id FROM web_sessions WHERE session_hash IN ($1, $2)
        AND expires_at >= extract(epoch FROM clock_timestamp()) * 1000)`,
      secretLookupKeys(sessionId), Date.now() + 3000, false);
    return result.rowCount === 1;
  }

  // Reserve only a deadline. No source is stored or counted if the browser
  // never receives the response, even across a database or process restart.
  async prepareRegistration(id: string, createdAt: number, until: number, proofExpires = until): Promise<boolean> {
    if (Date.now() >= until) return false;
    const result = await this.guideQuery(`WITH available AS MATERIALIZED (
      SELECT id FROM users WHERE id = $1 AND created_at = $2 AND guide_source IS NULL AND NOT guide_revoked
      FOR UPDATE SKIP LOCKED
    ) UPDATE users SET guide_pending_until = to_timestamp($4::double precision / 1000)
      FROM available WHERE users.id = available.id AND clock_timestamp() < to_timestamp($3::double precision / 1000)`,
      [id, createdAt, until, proofExpires], until, false);
    return result.rowCount === 1;
  }

  // Receipt of the browser's second, consent-checked request authorizes
  // this single atomic write. Its response is not needed to finalize it.
  // Withdrawal serializes on the same row and permanently wins in either order.
  async attributeRegistration(id: string, createdAt: number, source: NonNullable<UserRecord["guideSource"]>, until: number,
    connected: () => boolean): Promise<boolean> {
    if (!connected() || Date.now() >= until) return false;
    const result = await this.guideQuery(`WITH available AS MATERIALIZED (
      SELECT id FROM users WHERE id = $2 AND created_at = $3 AND guide_source IS NULL AND NOT guide_revoked
      FOR UPDATE SKIP LOCKED
    ) UPDATE users SET guide_source = $1, guide_pending_until = NULL FROM available
      WHERE users.id = available.id AND guide_pending_until > clock_timestamp()
      AND clock_timestamp() < to_timestamp($4::double precision / 1000)`, [source, id, createdAt, until], until, false, connected);
    return result.rowCount === 1;
  }

  async saveUser(user: UserRecord): Promise<boolean> {
    await this.ready();
    const query = `
      INSERT INTO users (id, yandex_uid, login, display_name, created_at, updated_at, guide_source)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (id) DO UPDATE SET
        yandex_uid = EXCLUDED.yandex_uid,
        login = EXCLUDED.login,
        display_name = EXCLUDED.display_name,
        updated_at = EXCLUDED.updated_at
      RETURNING (xmax = 0) AS inserted
    `;
    // Report insert vs conflict from the same required account upsert.
    // Never race a second, attribution-only insert against login or deletion.
    const saved = await this.pool.query(query, [
      user.id,
      user.yandexUid,
      user.login ?? null,
      user.displayName ?? null,
      user.createdAt,
      user.updatedAt,
      user.guideSource ?? null,
    ]);
    return saved.rows[0]?.inserted === true;
  }

  async getUser(userId: string): Promise<UserRecord | null> {
    await this.ready();
    const res = await this.pool.query("SELECT * FROM users WHERE id = $1", [userId]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      yandexUid: row.yandex_uid,
      login: row.login ?? undefined,
      displayName: row.display_name ?? undefined,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  async getUserByYandexUid(yandexUid: string): Promise<UserRecord | null> {
    await this.ready();
    const res = await this.pool.query("SELECT * FROM users WHERE yandex_uid = $1", [yandexUid]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      yandexUid: row.yandex_uid,
      login: row.login ?? undefined,
      displayName: row.display_name ?? undefined,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  async saveUserCredentials(userId: string, creds: UserCredentials): Promise<void> {
    await this.ready();
    const now = Date.now();
    const encAccess = encryptToken(creds.yandexAccessToken, userId);
    const encRefresh = creds.yandexRefreshToken ? encryptToken(creds.yandexRefreshToken, userId) : null;
    const existing = await this.getUserCredentials(userId);
    const cookie = "quasarCookie" in creds ? creds.quasarCookie : existing?.quasarCookie;
    const encCookie = cookie ? encryptToken(cookie, userId) : null;

    const query = `
      INSERT INTO user_credentials (
        user_id, encrypted_yandex_access_token, encrypted_yandex_refresh_token,
        yandex_expires_at, encrypted_quasar_cookie, quasar_updated_at,
        created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (user_id) DO UPDATE SET
        encrypted_yandex_access_token = EXCLUDED.encrypted_yandex_access_token,
        encrypted_yandex_refresh_token = COALESCE(EXCLUDED.encrypted_yandex_refresh_token, user_credentials.encrypted_yandex_refresh_token),
        yandex_expires_at = COALESCE(EXCLUDED.yandex_expires_at, user_credentials.yandex_expires_at),
        encrypted_quasar_cookie = EXCLUDED.encrypted_quasar_cookie,
        quasar_updated_at = EXCLUDED.quasar_updated_at,
        updated_at = EXCLUDED.updated_at
    `;

    await this.pool.query(query, [
      userId,
      encAccess,
      encRefresh,
      creds.yandexExpiresAt ?? null,
      encCookie,
      creds.quasarUpdatedAt ?? null,
      now,
      now,
    ]);
  }

  async getUserCredentials(userId: string): Promise<UserCredentials | null> {
    await this.ready();
    const res = await this.pool.query("SELECT * FROM user_credentials WHERE user_id = $1", [userId]);
    const row = res.rows[0];
    if (!row) return null;

    let yandexAccessToken = "";
    let yandexRefreshToken: string | undefined = undefined;
    let quasarCookie: string | undefined = undefined;

    if (row.encrypted_yandex_access_token) {
      yandexAccessToken = decryptToken(row.encrypted_yandex_access_token, userId);
    }

    if (row.encrypted_yandex_refresh_token) {
      yandexRefreshToken = decryptToken(row.encrypted_yandex_refresh_token, userId);
    }

    if (row.encrypted_quasar_cookie) {
      quasarCookie = decryptToken(row.encrypted_quasar_cookie, userId);
    }

    return {
      yandexAccessToken,
      yandexRefreshToken,
      yandexExpiresAt: row.yandex_expires_at ? Number(row.yandex_expires_at) : undefined,
      quasarCookie,
      quasarUpdatedAt: row.quasar_updated_at ? Number(row.quasar_updated_at) : undefined,
    };
  }

  async deleteUserCredentials(userId: string): Promise<void> {
    await this.ready();
    await this.pool.query("DELETE FROM user_credentials WHERE user_id = $1", [userId]);
  }

  async recordToolCall(userId: string, now = Date.now()): Promise<void> {
    await this.ready();
    await this.pool.query(
      "INSERT INTO tool_call_daily (day, user_id, calls) VALUES ($1, $2, 1) ON CONFLICT (day, user_id) DO UPDATE SET calls = tool_call_daily.calls + 1",
      [utcDay(now), userId],
    );
  }

  async getUsageTotals(now = Date.now()): Promise<UsageTotals> {
    await this.ready();
    const since = utcDay(now) - 29;
    const [calls, accounts, active, pairs] = await Promise.all([
      this.pool.query("SELECT COALESCE(SUM(calls), 0)::text AS n FROM tool_call_daily"),
      this.pool.query("SELECT COUNT(DISTINCT u.user_id)::text AS n FROM user_credentials u JOIN oauth_tokens t ON t.user_id = u.user_id"),
      this.pool.query("SELECT COUNT(DISTINCT user_id)::text AS n FROM tool_call_daily WHERE day >= $1", [since]),
      this.pool.query("SELECT DISTINCT t.user_id AS \"userId\", c.client_name AS \"clientName\" FROM oauth_tokens t JOIN user_credentials u ON u.user_id = t.user_id LEFT JOIN oauth_clients c ON c.client_id = t.client_id"),
    ]);
    return {
      toolCalls: Number(calls.rows[0].n),
      connectedAccounts: Number(accounts.rows[0].n),
      activeUsers30d: Number(active.rows[0].n),
      assistants: breakdownAssistants(pairs.rows as Array<{ userId: string; clientName: string | null }>),
    };
  }

  async deleteUser(userId: string): Promise<void> {
    await this.ready();
    const client = await this.pool.connect();
    const release = holdClient(client, "PostgresStorage");
    let broken = false;
    try {
      await client.query("BEGIN");
      // Only user_credentials references users(id); every other owner-keyed
      // table must be cleared explicitly, otherwise tokens and sessions survive
      // and reattach when the same Yandex account (deterministic usr_<uid>) returns.
      for (const table of ["user_credentials", "tool_call_daily", "quasar_proxy_scenarios", "web_sessions", "oauth_tokens", "oauth_codes", "oauth_spent_secrets", "oauth_pending"]) {
        await client.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
      }
      await client.query("DELETE FROM users WHERE id = $1", [userId]);
      await client.query("COMMIT");
    } catch (err) {
      // On a lost connection ROLLBACK fails too; keep the first error.
      await client.query("ROLLBACK").catch(() => { broken = true; });
      throw err;
    } finally {
      release(broken);
    }
  }

  // --- Web Sessions ---

  // Bound the entire optional operation, including pool checkout, BEGIN,
  // timeout setup and transaction cleanup. Destroy an in-flight connection
  // on timeout. A late checkout must never run a statement.
  private async guideQuery(text: string, values: unknown[], deadline: number, readOnly: boolean, connected?: () => boolean) {
    let active: ((destroy?: boolean) => void) | undefined;
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Error("Guide database deadline exceeded");
    const remaining = () => {
      const ms = deadline - Date.now();
      if (expired || ms <= 0 || (connected && !connected())) throw timeout;
      return ms;
    };
    const run = async () => {
      await this.ready();
      remaining();
      // pg cannot cancel a queued checkout. Skip optional work rather than
      // join the queue when the pool has no capacity for another request.
      if (this.pool.waitingCount > 0 ||
          (this.pool.idleCount === 0 && this.pool.totalCount >= this.pool.options.max)) {
        throw new Error("Guide database busy");
      }
      const client = await this.pool.connect();
      const release = holdClient(client, "PostgresStorage");
      active = release;
      let discard = true;
      try {
        const query = (text: string, values: unknown[] = []) => {
          const options = { text, values, query_timeout: remaining() };
          return client.query(options);
        };
        await query(readOnly ? "BEGIN READ ONLY" : "BEGIN");
        await query("SELECT set_config('statement_timeout', $1, true)", [String(remaining())]);
        const result = await query(text, values);
        await query(readOnly ? "ROLLBACK" : "COMMIT");
        discard = false;
        return result;
      } finally {
        if (active) {
          active = undefined;
          release(discard);
        }
      }
    };
    const budget = remaining();
    try {
      return await Promise.race([run(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          const release = active;
          active = undefined;
          release?.(true);
          reject(timeout);
        }, budget);
      })]);
    } finally { clearTimeout(timer); }
  }

  async saveBrowserTransaction(key: string, payload: string, expiresAt: number): Promise<void> {
    const sql = "INSERT INTO browser_transactions VALUES ($1,$2,$3) ON CONFLICT (key) DO UPDATE SET payload=EXCLUDED.payload, expires_at=EXCLUDED.expires_at";
    const values = [secretDigest(key), encryptToken(payload, key), expiresAt];
    if (key.startsWith("guide-registration:") || key.startsWith("guide-grant:") || key.startsWith("guide-form:")) {
      // ExpiredRecordPruner calls pruneExpired even for abandoned forms.
      // Ordinary login transactions also sweep expired rows. Avoid a
      // table-wide cleanup on the optional attribution path.
      await this.guideQuery(sql, values, Math.min(expiresAt, Date.now() + 200), false);
      return;
    }
    await this.ready();
    await this.pool.query("DELETE FROM browser_transactions WHERE expires_at <= $1", [Date.now()]);
    await this.pool.query(sql, values);
  }
  async getBrowserTransaction(key: string): Promise<string | null> {
    const sql = "SELECT payload FROM browser_transactions WHERE key IN ($1,$2) AND expires_at>$3";
    const guide = key.startsWith("guide-registration:") || key.startsWith("guide-grant:");
    if (!guide) await this.ready();
    const values = [...secretLookupKeys(key), Date.now()];
    const result = guide
      ? await this.guideQuery(sql, values, Date.now() + 200, true)
      : await this.pool.query(sql, values);
    return result.rows[0] ? decryptToken(result.rows[0].payload, key) : null;
  }
  async consumeGuideForm(flow: string): Promise<string | null> {
    const key = "guide-form:" + flow;
    const result = await this.guideQuery(
      "DELETE FROM browser_transactions WHERE key IN ($1,$2) AND expires_at>$3 RETURNING payload",
      [...secretLookupKeys(key), Date.now()], Date.now() + 200, false);
    return result.rows[0] ? decryptToken(result.rows[0].payload, key) : null;
  }
  async deleteBrowserTransaction(key: string): Promise<void> {
    const sql = "DELETE FROM browser_transactions WHERE key IN ($1,$2)";
    if (key.startsWith("guide-registration:") || key.startsWith("guide-grant:")) {
      await this.guideQuery(sql, secretLookupKeys(key), Date.now() + 200, false);
      return;
    }
    await this.ready();
    await this.pool.query(sql, secretLookupKeys(key));
  }

  async saveWebSession(sessionId: string, userId: string, expiresAt: number): Promise<void> {
    await this.ready();
    await this.pool.query(
      `INSERT INTO web_sessions (session_hash, user_id, created_at, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (session_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
      [secretDigest(sessionId), userId, Date.now(), expiresAt]
    );
  }

  async getWebSession(sessionId: string, guideDeadlineMs?: number): Promise<{ userId: string } | null> {
    if (guideDeadlineMs !== undefined) {
      // Optional guide reads must not run ordinary session cleanup.
      const { rows: [session] } = await this.guideQuery(
        "SELECT user_id, expires_at FROM web_sessions WHERE session_hash IN ($1, $2)",
        secretLookupKeys(sessionId), guideDeadlineMs, true);
      return session && Number(session.expires_at) >= Date.now() ? { userId: session.user_id } : null;
    }
    await this.ready();
    const res = await this.pool.query(
      "SELECT user_id, expires_at FROM web_sessions WHERE session_hash IN ($1, $2)",
      secretLookupKeys(sessionId)
    );
    const row = res.rows[0];
    if (!row) return null;
    if (Number(row.expires_at) < Date.now()) {
      await this.deleteWebSession(sessionId);
      return null;
    }
    return { userId: row.user_id };
  }

  async deleteWebSession(sessionId: string): Promise<void> {
    await this.ready();
    await this.pool.query("DELETE FROM web_sessions WHERE session_hash IN ($1, $2)", secretLookupKeys(sessionId));
  }

  // --- Quasar Scenarios ---

  async saveQuasarScenario(userId: string, deviceId: string, scenarioId: string, scenarioName?: string): Promise<void> {
    await this.ready();
    await this.pool.query(
      `INSERT INTO quasar_proxy_scenarios (user_id, device_id, scenario_id, scenario_name, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, device_id) DO UPDATE SET
         scenario_id = EXCLUDED.scenario_id,
         scenario_name = EXCLUDED.scenario_name`,
      [userId, deviceId, scenarioId, scenarioName ?? null, Date.now()]
    );
  }

  async getQuasarScenario(userId: string, deviceId: string): Promise<string | null> {
    await this.ready();
    const res = await this.pool.query(
      "SELECT scenario_id FROM quasar_proxy_scenarios WHERE user_id = $1 AND device_id = $2",
      [userId, deviceId]
    );
    return res.rows[0]?.scenario_id ?? null;
  }

  async listQuasarScenarios(userId: string): Promise<Array<{ deviceId: string; scenarioId: string; scenarioName?: string }>> {
    await this.ready();
    const res = await this.pool.query(
      "SELECT device_id, scenario_id, scenario_name FROM quasar_proxy_scenarios WHERE user_id = $1",
      [userId]
    );
    return res.rows.map((r) => ({
      deviceId: r.device_id,
      scenarioId: r.scenario_id,
      scenarioName: r.scenario_name ?? undefined,
    }));
  }

  async deleteQuasarScenarios(userId: string): Promise<void> {
    await this.ready();
    await this.pool.query("DELETE FROM quasar_proxy_scenarios WHERE user_id = $1", [userId]);
  }

  // --- OAuth Clients ---

  async saveClient(client: OAuthClient): Promise<void> {
    await this.ready();
    await this.pool.query(
      `INSERT INTO oauth_clients (client_id, client_secret, client_name, redirect_uris, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (client_id) DO UPDATE SET
         client_secret = EXCLUDED.client_secret,
         client_name = EXCLUDED.client_name,
         redirect_uris = EXCLUDED.redirect_uris`,
      [
        client.clientId,
        client.clientSecret ?? null,
        client.clientName ?? null,
        JSON.stringify(client.redirectUris),
        client.createdAt,
      ]
    );
  }

  async getClient(clientId: string, lookupTimeoutMs?: number): Promise<OAuthClient | null> {
    const text = "SELECT * FROM oauth_clients WHERE client_id = $1";
    const lookup = async () => {
      if (!lookupTimeoutMs) {
        await this.ready();
        return this.pool.query(text, [clientId]);
      }
      return this.guideQuery(text, [clientId], Date.now() + lookupTimeoutMs, true);
    };
    const res = await lookup();
    const row = res.rows[0];
    if (!row) return null;
    return {
      clientId: row.client_id,
      clientSecret: row.client_secret ?? undefined,
      clientName: row.client_name ?? undefined,
      redirectUris: JSON.parse(row.redirect_uris || "[]"),
      createdAt: Number(row.created_at),
    };
  }

  // --- Pending Auth ---

  async savePendingAuth(pending: PendingAuth): Promise<void> {
    await this.ready();
    await this.pool.query(
      `INSERT INTO oauth_pending (
         state, client_id, redirect_uri, client_state, code_challenge,
         code_challenge_method, scope, user_id, yandex_callback_uri, created_at, expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (state) DO UPDATE SET
         client_id = EXCLUDED.client_id,
         redirect_uri = EXCLUDED.redirect_uri,
         client_state = EXCLUDED.client_state,
         code_challenge = EXCLUDED.code_challenge,
         code_challenge_method = EXCLUDED.code_challenge_method,
         scope = EXCLUDED.scope,
         user_id = EXCLUDED.user_id,
         yandex_callback_uri = EXCLUDED.yandex_callback_uri,
         expires_at = EXCLUDED.expires_at`,
      [
        pending.state,
        pending.clientId,
        pending.redirectUri,
        pending.clientState,
        pending.codeChallenge ?? null,
        pending.codeChallengeMethod ?? null,
        pending.scope,
        pending.userId ?? null,
        pending.yandexCallbackUri ?? null,
        pending.createdAt,
        pending.expiresAt,
      ]
    );
  }

  async getPendingAuth(state: string): Promise<PendingAuth | null> {
    await this.ready();
    const res = await this.pool.query("SELECT * FROM oauth_pending WHERE state = $1", [state]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      state: row.state,
      clientId: row.client_id,
      redirectUri: row.redirect_uri,
      clientState: row.client_state,
      codeChallenge: row.code_challenge ?? undefined,
      codeChallengeMethod: row.code_challenge_method ?? undefined,
      scope: row.scope,
      userId: row.user_id ?? undefined,
      yandexCallbackUri: row.yandex_callback_uri ?? undefined,
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
    };
  }

  async deletePendingAuth(state: string): Promise<void> {
    await this.ready();
    await this.pool.query("DELETE FROM oauth_pending WHERE state = $1", [state]);
  }

  // --- Auth Codes ---

  async saveAuthCode(code: AuthCode): Promise<void> {
    await this.ready();
    const userId = code.userId || "legacy_user";
    const encAccess = code.yandexAccessToken ? encryptToken(code.yandexAccessToken, userId) : "";
    const encRefresh = code.yandexRefreshToken ? encryptToken(code.yandexRefreshToken, userId) : null;

    await this.pool.query(
      `INSERT INTO oauth_codes (
         code, client_id, redirect_uri, code_challenge, code_challenge_method,
         user_id, yandex_access_token, yandex_refresh_token, yandex_expires_at,
         scope, created_at, expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        secretDigest(code.code),
        code.clientId,
        code.redirectUri,
        code.codeChallenge ?? null,
        code.codeChallengeMethod ?? null,
        userId,
        encAccess,
        encRefresh,
        code.yandexExpiresAt ?? null,
        code.scope,
        code.createdAt,
        code.expiresAt,
      ]
    );
  }

  async consumeAuthCode(code: string, spend?: { grantId: string; keepUntil: number }): Promise<AuthCode | null> {
    await this.ready();
    if (spend) await this.pool.query("DELETE FROM oauth_spent_secrets WHERE expires_at < $1", [Date.now()]);
    // One statement: a replay finds the code either live or spent, never neither.
    const res = spend
      ? await this.pool.query(
        `WITH taken AS (DELETE FROM oauth_codes WHERE code IN ($1, $2) RETURNING *),
              spent AS (INSERT INTO oauth_spent_secrets (secret, kind, grant_id, client_id, user_id, spent_at, expires_at)
                        SELECT $3, 'code', $4, client_id, user_id, $5, $6 FROM taken WHERE expires_at >= $5
                        ON CONFLICT (secret) DO NOTHING)
         SELECT * FROM taken`,
        [...secretLookupKeys(code), storedSecret(code), spend.grantId, Date.now(), spend.keepUntil])
      : await this.pool.query("DELETE FROM oauth_codes WHERE code IN ($1, $2) RETURNING *", secretLookupKeys(code));
    const row = res.rows[0];
    if (!row) return null;
    if (Number(row.expires_at) < Date.now()) {
      return null;
    }

    const userId = row.user_id || "legacy_user";
    let yandexAccessToken = "";
    let yandexRefreshToken: string | undefined = undefined;

    if (row.yandex_access_token) {
      yandexAccessToken = decryptStoredToken(row.yandex_access_token, userId);
    }

    if (row.yandex_refresh_token) {
      yandexRefreshToken = decryptStoredToken(row.yandex_refresh_token, userId);
    }

    return {
      code,
      clientId: row.client_id,
      redirectUri: row.redirect_uri,
      codeChallenge: row.code_challenge ?? undefined,
      codeChallengeMethod: row.code_challenge_method ?? undefined,
      userId: row.user_id ?? undefined,
      yandexAccessToken,
      yandexRefreshToken,
      yandexExpiresAt: row.yandex_expires_at ? Number(row.yandex_expires_at) : undefined,
      scope: row.scope,
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
    };
  }

  // --- Tokens ---

  async saveToken(token: OAuthTokenRecord): Promise<void> {
    await this.ready();
    const userId = token.userId || "legacy_user";
    const encAccess = encryptToken(token.yandexAccessToken, userId);
    const encRefresh = token.yandexRefreshToken ? encryptToken(token.yandexRefreshToken, userId) : null;

    await this.pool.query(
      `INSERT INTO oauth_tokens (
         access_token, refresh_token, client_id, user_id,
         yandex_access_token, yandex_refresh_token, yandex_expires_at,
         scope, created_at, expires_at, grant_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (access_token) DO UPDATE SET
         refresh_token = EXCLUDED.refresh_token,
         client_id = EXCLUDED.client_id,
         user_id = EXCLUDED.user_id,
         yandex_access_token = EXCLUDED.yandex_access_token,
         yandex_refresh_token = EXCLUDED.yandex_refresh_token,
         yandex_expires_at = EXCLUDED.yandex_expires_at,
         scope = EXCLUDED.scope,
         expires_at = EXCLUDED.expires_at,
         grant_id = EXCLUDED.grant_id`,
      [
        storedSecret(token.accessToken),
        token.refreshToken ? storedSecret(token.refreshToken) : null,
        token.clientId,
        userId,
        encAccess,
        encRefresh,
        token.yandexExpiresAt ?? null,
        token.scope,
        token.createdAt,
        token.expiresAt,
        token.grantId ?? null,
      ]
    );
  }

  async getToken(accessToken: string): Promise<OAuthTokenRecord | null> {
    await this.ready();
    const res = await this.pool.query("SELECT * FROM oauth_tokens WHERE access_token IN ($1, $2)", secretLookupKeys(accessToken));
    return this.mapTokenRow(res.rows[0], { accessToken });
  }

  async getTokenByRefreshToken(refreshToken: string): Promise<OAuthTokenRecord | null> {
    await this.ready();
    const res = await this.pool.query("SELECT * FROM oauth_tokens WHERE refresh_token IN ($1, $2)", secretLookupKeys(refreshToken));
    return this.mapTokenRow(res.rows[0], { refreshToken });
  }

  // Only the presented secret is known in clear text; the other one is
  // returned as its stored digest, an opaque handle that grants nothing.
  private mapTokenRow(row: any, presented: { accessToken?: string; refreshToken?: string }): OAuthTokenRecord | null {
    if (!row) return null;
    if (Number(row.expires_at) < Date.now()) {
      return null;
    }

    const userId = row.user_id || "legacy_user";
    let yandexAccessToken = "";
    let yandexRefreshToken: string | undefined = undefined;

    if (row.yandex_access_token) {
      yandexAccessToken = decryptStoredToken(row.yandex_access_token, userId);
    }

    if (row.yandex_refresh_token) {
      yandexRefreshToken = decryptStoredToken(row.yandex_refresh_token, userId);
    }

    return {
      accessToken: presented.accessToken ?? row.access_token,
      refreshToken: presented.refreshToken ?? row.refresh_token ?? undefined,
      clientId: row.client_id,
      userId: row.user_id ?? undefined,
      yandexAccessToken,
      yandexRefreshToken,
      yandexExpiresAt: row.yandex_expires_at ? Number(row.yandex_expires_at) : undefined,
      scope: row.scope,
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      grantId: row.grant_id || undefined,
    };
  }

  async updateYandexTokens(
    accessToken: string,
    yandexAccessToken: string,
    yandexRefreshToken?: string,
    yandexExpiresAt?: number
  ): Promise<void> {
    await this.ready();
    const existing = await this.getToken(accessToken);
    const userId = existing?.userId || "legacy_user";

    const encAccess = encryptToken(yandexAccessToken, userId);
    const encRefresh = yandexRefreshToken ? encryptToken(yandexRefreshToken, userId) : null;

    await this.pool.query(
      `UPDATE oauth_tokens
       SET yandex_access_token = $1,
           yandex_refresh_token = $2,
           yandex_expires_at = $3
       WHERE access_token IN ($4, $5)`,
      [encAccess, encRefresh, yandexExpiresAt ?? null, ...secretLookupKeys(accessToken)]
    );
  }

  async revokeToken(token: string): Promise<boolean> {
    await this.ready();
    const result = await this.pool.query(
      "DELETE FROM oauth_tokens WHERE access_token IN ($1, $2) OR refresh_token IN ($1, $2)",
      secretLookupKeys(token)
    );
    return (result.rowCount ?? 0) > 0;
  }

  async recordSpentSecret(secret: string, spent: SpentSecret): Promise<void> {
    await this.ready();
    await this.pool.query("DELETE FROM oauth_spent_secrets WHERE expires_at < $1", [Date.now()]);
    await this.pool.query(
      `INSERT INTO oauth_spent_secrets (secret, kind, grant_id, client_id, user_id, spent_at, expires_at, reused_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (secret) DO UPDATE SET kind = EXCLUDED.kind, grant_id = EXCLUDED.grant_id, client_id = EXCLUDED.client_id,
         user_id = EXCLUDED.user_id, spent_at = EXCLUDED.spent_at, expires_at = EXCLUDED.expires_at, reused_at = EXCLUDED.reused_at`,
      [storedSecret(secret), spent.kind, spent.grantId, spent.clientId, spent.userId ?? null, spent.spentAt, spent.expiresAt, spent.reusedAt ?? null]
    );
  }

  async getSpentSecret(secret: string): Promise<SpentSecret | null> {
    await this.ready();
    const res = await this.pool.query("SELECT * FROM oauth_spent_secrets WHERE secret IN ($1, $2) AND expires_at >= $3", [...secretLookupKeys(secret), Date.now()]);
    return res.rows[0] ? spentSecretFromRow(res.rows[0]) : null;
  }

  async flagSpentSecretReuse(secret: string): Promise<SpentSecret | null> {
    await this.ready();
    const res = await this.pool.query(
      "UPDATE oauth_spent_secrets SET reused_at = COALESCE(reused_at, $3) WHERE secret IN ($1, $2) AND expires_at >= $3 RETURNING *",
      [...secretLookupKeys(secret), Date.now()]
    );
    return res.rows[0] ? spentSecretFromRow(res.rows[0]) : null;
  }

  async revokeGrantFamily(grantId: string): Promise<boolean> {
    if (!grantId) return false;
    await this.ready();
    const result = await this.pool.query("DELETE FROM oauth_tokens WHERE grant_id = $1", [grantId]);
    return (result.rowCount ?? 0) > 0;
  }

  async listUserGrants(userId: string): Promise<UserGrant[]> {
    await this.ready();
    const query = `
      SELECT t.client_id, c.client_name, t.scope, MIN(t.created_at) as created_at
      FROM oauth_tokens t
      LEFT JOIN oauth_clients c ON t.client_id = c.client_id
      WHERE t.user_id = $1 AND t.expires_at > $2
      GROUP BY t.client_id, c.client_name, t.scope
    `;
    const res = await this.pool.query(query, [userId, Date.now()]);
    return res.rows.map((r) => ({
      clientId: r.client_id,
      clientName: r.client_name ?? undefined,
      scope: r.scope,
      createdAt: Number(r.created_at),
    }));
  }

  async revokeUserGrant(userId: string, clientId: string): Promise<boolean> {
    await this.ready();
    const result = await this.pool.query(
      "DELETE FROM oauth_tokens WHERE user_id = $1 AND client_id = $2",
      [userId, clientId]
    );
    return (result.rowCount ?? 0) > 0;
  }

  async pruneExpired(): Promise<void> {
    await this.ready();
    const now = Date.now();
    await this.pool.query("DELETE FROM oauth_pending WHERE expires_at < $1", [now]);
    await this.pool.query("DELETE FROM oauth_codes WHERE expires_at < $1", [now]);
    await this.pool.query("DELETE FROM oauth_tokens WHERE expires_at < $1", [now]);
    await this.pool.query("DELETE FROM oauth_spent_secrets WHERE expires_at < $1", [now]);
    await this.pool.query("DELETE FROM web_sessions WHERE expires_at < $1", [now]);
    await this.pool.query("DELETE FROM browser_transactions WHERE expires_at <= $1", [now]);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export class PostgresTelemetryStorage implements ITelemetryStorage {
  private userId: string | null = null;
  forUser(userId: string): ITelemetryStorage {
    const view = Object.create(this) as PostgresTelemetryStorage;
    view.userId = userId;
    return view;
  }
  private pool: pg.Pool;
  // An object, not a field: forUser() views share it through the prototype, so
  // an attempt made by one of them counts for all.
  private init: { promise: Promise<void> | null } = { promise: null };

  constructor(options: PostgresStorageOptions = {}) {
    this.pool = options.pool ?? createPool(options, "PostgresTelemetryStorage");
    // A failure is logged by ready(), and the next caller tries again.
    this.ready().catch(() => {});
  }

  /** Resolves once the table exists; a failed attempt is forgotten and retried. */
  public ready(): Promise<void> {
    const init = this.init;
    if (!init.promise) {
      const attempt = this.initTables();
      init.promise = attempt;
      attempt.catch((err) => {
        init.promise = null;
        console.error("❌ [PostgresTelemetryStorage] Failed to initialize tables:", err);
      });
    }
    return init.promise;
  }

  private async initTables(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS telemetry_samples (
        id BIGSERIAL PRIMARY KEY,
        device_id VARCHAR(255) NOT NULL,
        device_name VARCHAR(255) NOT NULL,
        room_name VARCHAR(255),
        metric VARCHAR(100) NOT NULL,
        value DOUBLE PRECISION NOT NULL,
        unit VARCHAR(50),
        timestamp BIGINT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      ALTER TABLE telemetry_samples ADD COLUMN IF NOT EXISTS user_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_telemetry_owner ON telemetry_samples(user_id, device_id, metric, timestamp);
      CREATE INDEX IF NOT EXISTS idx_telemetry_device_metric_ts ON telemetry_samples(device_id, metric, timestamp ASC);
      CREATE INDEX IF NOT EXISTS idx_telemetry_ts ON telemetry_samples(timestamp);
    `);
  }

  async insertSample(sample: TelemetrySample): Promise<void> {
    await this.ready();
    await this.pool.query(
      `INSERT INTO telemetry_samples (device_id, device_name, room_name, metric, value, unit, timestamp, user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        sample.deviceId,
        sample.deviceName,
        sample.roomName ?? null,
        sample.metric,
        sample.value,
        sample.unit ?? null,
        sample.timestamp,
        this.userId,
      ]
    );
  }

  async insertSamples(samples: TelemetrySample[]): Promise<void> {
    if (!samples.length) return;
    await this.ready();
    const client = await this.pool.connect();
    const release = holdClient(client, "PostgresTelemetryStorage");
    let broken = false;
    try {
      await client.query("BEGIN");
      const text = `
        INSERT INTO telemetry_samples (device_id, device_name, room_name, metric, value, unit, timestamp, user_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `;
      for (const s of samples) {
        await client.query(text, [
          s.deviceId,
          s.deviceName,
          s.roomName ?? null,
          s.metric,
          s.value,
          s.unit ?? null,
          s.timestamp,
          this.userId,
        ]);
      }
      await client.query("COMMIT");
    } catch (err) {
      // On a lost connection ROLLBACK fails too; keep the first error.
      await client.query("ROLLBACK").catch(() => { broken = true; });
      throw err;
    } finally {
      release(broken);
    }
  }

  private getBucketMs(resolution: string): number {
    switch (resolution) {
      case "1m":
        return 60_000;
      case "5m":
        return 300_000;
      case "15m":
        return 900_000;
      case "1h":
        return 3_600_000;
      default:
        return 0;
    }
  }

  async queryHistory(options: QueryHistoryOptions): Promise<TelemetryHistoryResult> {
    await this.ready();
    const { deviceId, from, to } = options;
    const metric = options.metric || "power";
    const resolution = options.resolution || "max";
    const bucketMs = this.getBucketMs(resolution);

    let rows: any[] = [];

    if (bucketMs === 0) {
      if (metric === "all") {
        const res = await this.pool.query(
          `SELECT device_id, device_name, room_name, metric, value, unit, timestamp
           FROM telemetry_samples
           WHERE device_id = $1 AND timestamp >= $2 AND timestamp <= $3 AND user_id IS NOT DISTINCT FROM $4::text
           ORDER BY timestamp ASC`,
          [deviceId, from, to, this.userId]
        );
        rows = res.rows;
      } else {
        const res = await this.pool.query(
          `SELECT device_id, device_name, room_name, metric, value, unit, timestamp
           FROM telemetry_samples
           WHERE device_id = $1 AND metric = $2 AND timestamp >= $3 AND timestamp <= $4 AND user_id IS NOT DISTINCT FROM $5::text
           ORDER BY timestamp ASC`,
          [deviceId, metric, from, to, this.userId]
        );
        rows = res.rows;
      }
    } else {
      if (metric === "all") {
        const res = await this.pool.query(
          `SELECT device_id, device_name, room_name, metric, unit,
                  AVG(value) as value, MIN(value) as min_value, MAX(value) as max_value, COUNT(*)::int as sample_count,
                  (CAST(timestamp / $1 AS BIGINT) * $1) as timestamp
           FROM telemetry_samples
           WHERE device_id = $2 AND timestamp >= $3 AND timestamp <= $4 AND user_id IS NOT DISTINCT FROM $5::text
           GROUP BY (CAST(timestamp / $1 AS BIGINT)), device_id, device_name, room_name, metric, unit
           ORDER BY timestamp ASC`,
          [bucketMs, deviceId, from, to, this.userId]
        );
        rows = res.rows;
      } else {
        const res = await this.pool.query(
          `SELECT device_id, device_name, room_name, metric, unit,
                  AVG(value) as value, MIN(value) as min_value, MAX(value) as max_value, COUNT(*)::int as sample_count,
                  (CAST(timestamp / $1 AS BIGINT) * $1) as timestamp
           FROM telemetry_samples
           WHERE device_id = $2 AND metric = $3 AND timestamp >= $4 AND timestamp <= $5 AND user_id IS NOT DISTINCT FROM $6::text
           GROUP BY (CAST(timestamp / $1 AS BIGINT)), device_id, device_name, room_name, metric, unit
           ORDER BY timestamp ASC`,
          [bucketMs, deviceId, metric, from, to, this.userId]
        );
        rows = res.rows;
      }
    }

    const first = rows[0];
    const deviceName = first?.device_name || deviceId;
    const roomName = first?.room_name || undefined;
    const unit = first?.unit || (metric === "power" ? "unit.watt" : undefined);

    let minVal: number | null = null;
    let maxVal: number | null = null;
    let sumVal = 0;
    let latestVal: number | null = null;
    const points: HistoryDataPoint[] = [];

    for (const r of rows) {
      const val = Number(r.value);
      const rowMin = r.min_value !== null && r.min_value !== undefined ? Number(r.min_value) : val;
      const rowMax = r.max_value !== null && r.max_value !== undefined ? Number(r.max_value) : val;

      if (minVal === null || rowMin < minVal) minVal = rowMin;
      if (maxVal === null || rowMax > maxVal) maxVal = rowMax;
      sumVal += val;
      latestVal = val;

      points.push({
        timestamp: Number(r.timestamp),
        timeIso: new Date(Number(r.timestamp)).toISOString(),
        value: Math.round(val * 100) / 100,
        minValue: rowMin !== val ? Math.round(rowMin * 100) / 100 : undefined,
        maxValue: rowMax !== val ? Math.round(rowMax * 100) / 100 : undefined,
        sampleCount: r.sample_count ? Number(r.sample_count) : 1,
        metric: r.metric,
        unit: r.unit || unit,
      });
    }

    let totalEnergyKWh: number | undefined = undefined;
    if (metric === "power" && points.length >= 2) {
      let energyJoules = 0;
      for (let i = 1; i < points.length; i++) {
        const dtSec = (points[i].timestamp - points[i - 1].timestamp) / 1000;
        if (dtSec > 0 && dtSec <= 3600) {
          const avgPowerWatts = (points[i].value + points[i - 1].value) / 2;
          energyJoules += avgPowerWatts * dtSec;
        }
      }
      totalEnergyKWh = Math.round((energyJoules / 3_600_000) * 1000) / 1000;
    }

    return {
      deviceId,
      deviceName,
      roomName,
      metric,
      unit,
      from,
      to,
      fromIso: new Date(from).toISOString(),
      toIso: new Date(to).toISOString(),
      resolution,
      count: points.length,
      min: minVal !== null ? Math.round(minVal * 100) / 100 : null,
      max: maxVal !== null ? Math.round(maxVal * 100) / 100 : null,
      avg: points.length > 0 ? Math.round((sumVal / points.length) * 100) / 100 : null,
      latest: latestVal !== null ? Math.round(latestVal * 100) / 100 : null,
      totalEnergyKWh,
      points,
    };
  }

  async saveSamples(samples: TelemetrySample[]): Promise<void> {
    return this.insertSamples(samples);
  }

  async pruneOld(retentionDays = 30): Promise<number> {
    return this.cleanupOldSamples(retentionDays);
  }

  async cleanupOldSamples(retentionDays = 30): Promise<number> {
    await this.ready();
    const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    const res = await this.pool.query("DELETE FROM telemetry_samples WHERE timestamp < $1 AND user_id IS NOT DISTINCT FROM $2::text", [cutoff, this.userId]);
    return res.rowCount ?? 0;
  }

  async pruneBatch(cutoff: number, limit: number): Promise<number> {
    if (this.userId) throw new Error("pruneBatch runs on the unbound store, not an owner view");
    await this.ready();
    // One short statement per batch, found through idx_telemetry_ts. SKIP
    // LOCKED lets a second pod overlapping in a rolling update take other rows
    // instead of waiting on these.
    const res = await this.pool.query(
      `DELETE FROM telemetry_samples WHERE id IN (
         SELECT id FROM telemetry_samples WHERE timestamp < $1 LIMIT $2 FOR UPDATE SKIP LOCKED
       )`,
      [cutoff, limit]
    );
    return res.rowCount ?? 0;
  }

  async deleteOwnerSamples(): Promise<number> {
    if (!this.userId) throw new Error("deleteOwnerSamples requires an owner-bound view");
    await this.ready();
    const res = await this.pool.query("DELETE FROM telemetry_samples WHERE user_id = $1", [this.userId]);
    return res.rowCount ?? 0;
  }

  async ping(): Promise<void> {
    await this.ready();
    await this.pool.query("SELECT 1");
  }

  async getStats(): Promise<{ totalSamples: number; oldestTimestamp: number | null; newestTimestamp: number | null }> {
    await this.ready();
    const res = await this.pool.query(`
      SELECT COUNT(*)::int as total, MIN(timestamp) as oldest, MAX(timestamp) as newest
      FROM telemetry_samples WHERE user_id IS NOT DISTINCT FROM $1::text
    `, [this.userId]);
    const r = res.rows[0];
    return {
      totalSamples: r?.total ? Number(r.total) : 0,
      oldestTimestamp: r?.oldest ? Number(r.oldest) : null,
      newestTimestamp: r?.newest ? Number(r.newest) : null,
    };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
