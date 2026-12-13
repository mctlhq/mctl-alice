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
        // Folded as the phrase is, so "телеграм  бот" still matches what is said.
        const key = k.replace(/\s+/g, " ").trim().toLowerCase();
        if (typeof v !== "string" || !NAME.test(v) || !key) fail(`entry ${i}: alias is invalid`);
        if (Object.hasOwn(aliases, key)) fail(`entry ${i}: two aliases are the same after folding spaces and lower-casing`);
        aliases[key] = v as string;
      }
    }
    return { skillId: s.skillId as string, secretSha256, team: s.team as string, defaultService: s.defaultService as string, aliases };
  });
}

const STATUS_QUERY = /статус|верси|релиз|в порядке|работает/;
// Whole words only: "помощью" or a longer name is not a request for help.
// A phrase that asks for a status is a status question even if it also says
// "помощь" (an alias may be that word), so status is checked first.
const HELP_QUERY = /(^|[^\p{L}])(помощь|помоги)([^\p{L}]|$)|что (ты )?умеешь/u;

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

const LATIN_WORD = /^[a-z0-9-]+$/;

/**
 * The phrase as words, with punctuation and symbols (not hyphens) trimmed
 * from their ends.
 * Letters of any script, digits and combining marks stay, so "mctl-workeré"
 * remains one word (and is then not a Latin name) rather than "mctl-worker".
 */
function words(text: string): string[] {
  return text.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{M}\p{N}-]+|[^\p{L}\p{M}\p{N}-]+$/gu, "")).filter(Boolean);
}

/** Hyphen-joined as said or typed, never rewritten; undefined unless a valid name. */
function asName(parts: string[]): string | undefined {
  const name = parts.join("-");
  return NAME.test(name) ? name : undefined;
}

/**
 * The longest "mctl …" name in the phrase. A typed word such as
 * "mctl-pa-server" is a whole name by itself; a spoken "mctl pa server" takes
 * the Latin words that follow "mctl" up to the next non-Latin word or the
 * next "mctl". A reading that is not a valid name is ignored, never cut short.
 */
function spokenName(text: string): string | undefined {
  const ws = words(text);
  let best: string | undefined;
  for (let i = 0; i < ws.length; i++) {
    let name: string | undefined;
    if (ws[i].startsWith("mctl-") && LATIN_WORD.test(ws[i])) {
      name = asName([ws[i]]);
    } else if (ws[i] === "mctl") {
      const parts = ["mctl"];
      for (let j = i + 1; j < ws.length && LATIN_WORD.test(ws[j]) && !/^mctl(-|$)/.test(ws[j]); j++) parts.push(ws[j]);
      if (parts.length > 1) name = asName(parts);
    }
    if (name && (!best || name.length > best.length)) best = name;
  }
  return best;
}

/** A letter, mark or digit of any script, or a hyphen: part of a word. */
const WORD_CHAR = "[\\p{L}\\p{M}\\p{N}-]";

/**
 * Whether `fragment` occurs in `text` as whole words (not inside a longer
 * name). Checked by code point, so a letter outside the Basic Multilingual
 * Plane next to the fragment also continues the word.
 */
function hasWords(text: string, fragment: string): boolean {
  const escaped = fragment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<!${WORD_CHAR})${escaped}(?!${WORD_CHAR})`, "u").test(text);
}

/**
 * The service a phrase is about. A configured alias or service name (said
 * with hyphens or spaces) wins first, the longest match if several, whatever
 * the config order; a service name must stand as whole words, so
 * "mctl-alice-worker" is not read as "mctl-alice". Otherwise an "mctl …" name
 * said in full, else the skill's default. The team stays the skill's own, so
 * a name can only pick among that team's services.
 */
function pickService(text: string, skill: SkillConfig): string {
  const candidates: Array<[string, string, boolean]> = Object.entries(skill.aliases ?? {}).map(([f, s]) => [f, s, false]);
  for (const service of new Set([skill.defaultService, ...Object.values(skill.aliases ?? {})])) {
    // Spoken form: one space per hyphen run, as the phrase's spaces are folded.
    candidates.push([service, service, true], [service.split("-").filter(Boolean).join(" "), service, true]);
  }
  let best: [string, string] | undefined;
  for (const [fragment, service, whole] of candidates) {
    const found = whole ? hasWords(text, fragment) : text.includes(fragment);
    if (found && (!best || fragment.length > best[0].length)) best = [fragment, service];
  }
  return best?.[1] ?? spokenName(text) ?? skill.defaultService;
}

/** The reply to one utterance; never throws and never waits past `deadlineMs`. */
export async function answerUtterance(utterance: string, skill: SkillConfig, source: StatusSource, deadlineMs: number): Promise<string> {
  const text = utterance.replace(/\s+/g, " ").trim().toLowerCase();
  if (!text) return GREETING;
  // Dialogs caps an utterance at 1024 characters. Anything longer is refused
  // whole rather than cut, since a cut could land inside a service name.
  if (text.length > 1024) return UNSUPPORTED;
  if (!STATUS_QUERY.test(text)) return HELP_QUERY.test(text) ? HELP : UNSUPPORTED;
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
