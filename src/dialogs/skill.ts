/**
 * Yandex Dialogs skills served by mctl-alice (#246): one backend for many
 * private skills, each bound to a tenant team. The answers are built from
 * fixed templates; status data only fills in known states and a sanitised
 * version, so nothing a data source returns is ever spoken as free text.
 */

export interface SkillConfig {
  /** Dialogs skill id; every request carries it in session.skill_id. */
  skillId: string;
  /**
   * SHA-256 (hex) of the secret path segment of the webhook URL. Dialogs
   * requests are unsigned, so this secret is the only credential: the user id
   * inside a request is whatever the caller wrote and cannot restrict access.
   */
  secretSha256: string;
  /** mctl team whose services the skill reports. */
  team: string;
  /** Service reported when the phrase names none. */
  defaultService: string;
  /** Spoken name fragment (lower case) → service name. */
  aliases?: Record<string, string>;
}

export interface ServiceStatus {
  service: string;
  health: string;
  sync: string;
  version: string;
}

export interface StatusSource {
  /** The service's status, or null when the team has no such service. */
  getStatus(team: string, service: string, signal?: AbortSignal): Promise<ServiceStatus | null>;
}

const HEX64 = /^[0-9a-f]{64}$/;
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** One URL path segment: Dialogs skill ids are UUIDs. */
const SKILL_ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Parses DIALOGS_SKILLS (a JSON array of SkillConfig). Unset or blank means
 * no skills. Anything malformed throws, naming the entry and field but never
 * a value, so a typo stops startup instead of silently turning every webhook
 * into a 404 or leaving a skill looser than configured.
 */
export function parseSkillsConfig(raw: string | undefined): SkillConfig[] {
  if (!raw || !raw.trim()) return [];
  const fail = (what: string): never => {
    throw new Error(`DIALOGS_SKILLS: ${what}`);
  };
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return fail("not valid JSON");
  }
  if (!Array.isArray(list)) return fail("must be a JSON array");
  const seen = new Set<string>();
  const secrets = new Set<string>();
  return list.map((item, i): SkillConfig => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return fail(`entry ${i} is not an object`);
    const s = item as Record<string, unknown>;
    if ("allowedUsers" in s) fail(`entry ${i}: allowedUsers is not supported (the request user id is caller-supplied; the path secret is the credential)`);
    if (typeof s.skillId !== "string" || !SKILL_ID.test(s.skillId)) fail(`entry ${i}: skillId must be letters, digits and hyphens`);
    if (seen.has(s.skillId as string)) fail(`entry ${i}: skillId is listed twice`);
    seen.add(s.skillId as string);
    const secretSha256 = typeof s.secretSha256 === "string" ? s.secretSha256.toLowerCase() : "";
    if (!HEX64.test(secretSha256)) fail(`entry ${i}: secretSha256 must be 64 hex characters`);
    // A shared secret would let one skill's URL reach another skill's team.
    if (secrets.has(secretSha256)) fail(`entry ${i}: secretSha256 is used by an earlier entry`);
    secrets.add(secretSha256);
    if (typeof s.team !== "string" || !NAME.test(s.team)) fail(`entry ${i}: team is invalid`);
    if (typeof s.defaultService !== "string" || !NAME.test(s.defaultService)) fail(`entry ${i}: defaultService is invalid`);
    // Null prototype: a key such as "__proto__" is stored as an ordinary alias.
    const aliases: Record<string, string> = Object.create(null);
    if (s.aliases !== undefined) {
      if (!s.aliases || typeof s.aliases !== "object" || Array.isArray(s.aliases)) fail(`entry ${i}: aliases must be an object`);
      for (const [k, v] of Object.entries(s.aliases as Record<string, unknown>)) {
        const key = k.trim().toLowerCase();
        if (typeof v !== "string" || !NAME.test(v) || !key) fail(`entry ${i}: alias is invalid`);
        if (Object.hasOwn(aliases, key)) fail(`entry ${i}: two aliases are the same after trimming and lower-casing`);
        aliases[key] = v as string;
      }
    }
    return { skillId: s.skillId as string, secretSha256, team: s.team as string, defaultService: s.defaultService as string, aliases };
  });
}

const STATUS_QUERY = /статус|верси|релиз|в порядке|работает/;
const HELP_QUERY = /помощь|помоги|что ты умеешь|что умеешь/;

export const GREETING = "Спросите, какой статус релиза или как работает сервис.";
export const HELP = "Я рассказываю о статусе сервисов. Спросите, например: какой статус релиза.";
export const UNSUPPORTED = "Пока я умею только рассказывать о статусе сервисов. Спросите, какой статус релиза.";
export const TOO_SLOW = "Не успела получить статус. Спросите ещё раз.";
const UNAVAILABLE = "Сейчас не получается узнать статус. Попробуйте позже.";

const HEALTH: Record<string, string> = {
  Healthy: "работает нормально",
  Progressing: "сейчас обновляется",
  Degraded: "работает с проблемами",
  Suspended: "приостановлен",
  Missing: "не запущен",
  Unknown: "в неизвестном состоянии",
};
const SYNC: Record<string, string> = {
  Synced: "",
  OutOfSync: "Последние изменения ещё не применены.",
};
const SYNC_UNKNOWN = "Применены ли последние изменения, неизвестно.";

/** Service names are read the way the voice reads them best: "mctl-alice" → "mctl alice". */
function spoken(service: string): string {
  return service.replace(/-/g, " ");
}

function safeVersion(version: string): string {
  return /^[0-9A-Za-z][0-9A-Za-z._+-]{0,39}$/.test(version) ? version : "";
}

/** `service` is the name the skill asked for (validated config), never the name the source returned. */
export function describeStatus(service: string, status: ServiceStatus): string {
  const health = Object.hasOwn(HEALTH, status.health) ? HEALTH[status.health] : HEALTH.Unknown;
  const version = safeVersion(status.version);
  const parts = [`Сервис ${spoken(service)} ${health}${version ? `, версия ${version}` : ", версия неизвестна"}.`];
  const sync = Object.hasOwn(SYNC, status.sync) ? SYNC[status.sync] : SYNC_UNKNOWN;
  if (sync) parts.push(sync);
  return parts.join(" ");
}

/** "mctl" followed by name words joined by hyphens or spaces. */
const SPOKEN_NAME = /(?<![a-z0-9-])mctl(?:[- ][a-z0-9]+)+/g;

/** Every reading of a spoken "mctl …" name: each prefix of its words, joined by hyphens. */
function spokenNames(text: string): Array<[string, string]> {
  const found: Array<[string, string]> = [];
  for (const match of text.matchAll(SPOKEN_NAME)) {
    const words = match[0].split(/[- ]/);
    for (let n = 2; n <= words.length; n++) {
      const fragment = match[0].slice(0, words.slice(0, n).join(" ").length);
      const name = words.slice(0, n).join("-");
      if (NAME.test(name)) found.push([fragment, name]);
    }
  }
  return found;
}

/**
 * The service a phrase is about. Candidates are the configured aliases, the
 * configured service names themselves (said with a hyphen or a space), and
 * every "mctl …" name said in full; the longest one found in the phrase wins,
 * whatever the config order. With none, the skill's default. The team stays
 * the skill's own, so a name can only pick among that team's services.
 */
function pickService(text: string, skill: SkillConfig): string {
  const candidates: Array<[string, string]> = Object.entries(skill.aliases ?? {});
  for (const service of new Set([skill.defaultService, ...Object.values(skill.aliases ?? {})])) {
    candidates.push([service, service], [service.replace(/-/g, " "), service]);
  }
  candidates.push(...spokenNames(text));
  let best: [string, string] | undefined;
  for (const [fragment, service] of candidates) {
    if (text.includes(fragment) && (!best || fragment.length > best[0].length)) best = [fragment, service];
  }
  return best ? best[1] : skill.defaultService;
}

/** The reply to one utterance; never throws and never waits past `deadlineMs`. */
export async function answerUtterance(utterance: string, skill: SkillConfig, source: StatusSource, deadlineMs: number): Promise<string> {
  const text = utterance.trim().toLowerCase();
  if (!text) return GREETING;
  if (HELP_QUERY.test(text)) return HELP;
  if (!STATUS_QUERY.test(text)) return UNSUPPORTED;
  const service = pickService(text, skill);
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve("late"); }, deadlineMs);
  });
  try {
    const result = await Promise.race([source.getStatus(skill.team, service, controller.signal), late]);
    if (result === "late") return TOO_SLOW;
    if (!result) return `Не нашла сервис ${spoken(service)}.`;
    return describeStatus(service, result);
  } catch {
    return controller.signal.aborted ? TOO_SLOW : UNAVAILABLE;
  } finally {
    clearTimeout(timer);
  }
}
