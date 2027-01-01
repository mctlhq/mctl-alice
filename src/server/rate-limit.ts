import type http from "node:http";

export type RateLimitBucket = "register" | "token" | "authorize" | "login" | "qr" | "qrstatus" | "account" | "mcp" | "dialogs" | "guide" | "guideStatus" | "withdraw";

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSec: number };

/**
 * In-process sliding-window counter (current window plus the weighted previous
 * one). State is bounded by `maxKeys`; when full, the oldest keys are dropped,
 * so a swept key restarts with a fresh budget (fail open, bounded memory).
 */
interface RateLimitEntry {
  windowStart: number;
  count: number;
  previous: number;
}

export class RateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly entries = new Map<string, RateLimitEntry>();

  constructor({ limit, windowMs = 60_000, maxKeys = 10_000 }: { limit: number; windowMs?: number; maxKeys?: number }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  get size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  private computeUsage(key: string, now: number): { entry: RateLimitEntry | undefined; used: number; waitMs: number } {
    let entry = this.entries.get(key);
    if (entry) {
      const elapsedWindows = Math.floor((now - entry.windowStart) / this.windowMs);
      if (elapsedWindows >= 2) entry = undefined;
      else if (elapsedWindows === 1) entry = { windowStart: entry.windowStart + this.windowMs, count: 0, previous: entry.count };
    }
    const prev = entry ? entry.previous : 0;
    const curr = entry ? entry.count : 0;
    const windowStart = entry ? entry.windowStart : now;
    const progress = (now - windowStart) / this.windowMs;
    const used = prev * (1 - progress) + curr;
    const needed = used - this.limit + 1;
    const waitMs = prev > 0 ? Math.min(this.windowMs, (needed / prev) * this.windowMs) : windowStart + this.windowMs - now;
    return { entry, used, waitMs };
  }

  peek(key: string, now = Date.now()): RateLimitResult {
    const { used, waitMs } = this.computeUsage(key, now);
    if (used >= this.limit) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
    }
    return { allowed: true };
  }

  hit(key: string, now = Date.now()): RateLimitResult {
    let { entry, used, waitMs } = this.computeUsage(key, now);
    if (!entry) {
      this.makeRoom(now);
      entry = { windowStart: now, count: 0, previous: 0 };
    }
    // Refresh recency so Map insertion order tracks last use.
    this.entries.delete(key);
    this.entries.set(key, entry);

    if (used >= this.limit) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
    }
    entry.count++;
    return { allowed: true };
  }

  private makeRoom(now: number): void {
    if (this.entries.size < this.maxKeys) return;
    for (const [key, entry] of this.entries) {
      if (now - entry.windowStart >= 2 * this.windowMs) this.entries.delete(key);
    }
    // Still full: drop the least recently used keys.
    for (const key of this.entries.keys()) {
      if (this.entries.size < this.maxKeys) break;
      this.entries.delete(key);
    }
  }
}

/**
 * The client address. With `clientIpHeader` set (for example
 * `cf-connecting-ip`) a single-valued header of that name wins; with
 * `trustProxyHops` N > 0 it is the N-th entry from the right of
 * X-Forwarded-For. Set either only behind a proxy you control that overwrites
 * the header, or clients can pick their own key.
 */
export function clientAddress(
  req: http.IncomingMessage,
  trustProxyHops = trustProxyHopsFromEnv(),
  clientIpHeader = clientIpHeaderFromEnv(),
): string {
  if (clientIpHeader) {
    const header = req.headers[clientIpHeader];
    const value = (Array.isArray(header) ? "" : header || "").trim();
    if (value && !value.includes(",")) return value;
  }
  if (trustProxyHops > 0) {
    const header = req.headers["x-forwarded-for"];
    const parts = (Array.isArray(header) ? header.join(",") : header || "").split(",").map((p) => p.trim()).filter(Boolean);
    const candidate = parts[parts.length - trustProxyHops];
    if (candidate) return candidate;
  }
  return req.socket.remoteAddress || "unknown";
}

export function clientIpHeaderFromEnv(): string {
  return (process.env.CLIENT_IP_HEADER || "").trim().toLowerCase();
}

export function trustProxyHopsFromEnv(): number {
  const n = Number.parseInt(process.env.TRUST_PROXY_HOPS || "0", 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Maps a route to its rate-limit bucket, or null for routes that are never limited. */
export function rateLimitBucket(pathname: string, method: string | undefined, accept = "", guideStep?: string): RateLimitBucket | null {
  // A burst of optional analytics must never consume the withdrawal budget.
  if (pathname === "/guide-event" && method === "POST" && guideStep === "withdraw") return "withdraw";
  if (pathname === "/guide-status" && method === "POST") return "guideStatus";
  if (pathname === "/guide-event") return "guide";
  if (pathname === "/oauth/register") return "register";
  if (pathname === "/oauth/token" || pathname === "/oauth/revoke") return "token";
  if (pathname === "/oauth/authorize") return "authorize";
  if (pathname === "/auth/qr-code") return "qr";
  if (pathname === "/auth/qr-status") return "qrstatus";
  if (["/auth/login", "/auth/callback", "/auth/save-cookie", "/auth/save-token"].includes(pathname)) return "login";
  // Account actions; delete and Quasar disconnect each run a scenario cleanup upstream.
  if (pathname.startsWith("/account/") && method === "POST") return "account";
  // Yandex Dialogs webhooks; the path carries the skill secret, so it is matched by prefix only.
  if (pathname.startsWith("/dialogs/")) return "dialogs";
  if (["/mcp", "/sse", "/mcp/sse", "/messages", "/mcp/messages"].includes(pathname)) return "mcp";
  // GET / is the landing page unless the client asks for an event stream.
  if (pathname === "/") return (method === "GET" || method === "HEAD") && !accept.includes("text/event-stream") ? null : "mcp";
  if (pathname.startsWith("/api/") && pathname !== "/api/info") return "mcp";
  return null;
}

export const DEFAULT_RATE_LIMITS: Record<RateLimitBucket, number> = {
  register: 10,
  token: 30,
  authorize: 30,
  login: 30,
  qr: 10,
  qrstatus: 90,
  account: 30,
  mcp: 300,
  dialogs: 120,
  guide: 90,
  guideStatus: 90,
  withdraw: 30,
};

export function resolveRateLimits(overrides: Partial<Record<RateLimitBucket, number>> = {}): Record<RateLimitBucket, number> {
  const out = { ...DEFAULT_RATE_LIMITS };
  for (const bucket of Object.keys(out) as RateLimitBucket[]) {
    const fromEnv = Number.parseInt(process.env[`RATE_LIMIT_${bucket.toUpperCase()}`] || "", 10);
    if (Number.isFinite(fromEnv) && fromEnv > 0) out[bucket] = fromEnv;
    const override = overrides[bucket];
    if (override !== undefined && override > 0) out[bucket] = override;
  }
  return out;
}
