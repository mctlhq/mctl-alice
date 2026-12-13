/**
 * Yandex Dialogs skills served by mctl-alice (#246): one backend for many
 * private skills, each bound to a tenant team. The answers are built from
 * fixed templates; status data only fills in known states and a sanitised
 * version, so nothing a data source returns is ever spoken as free text.
 */

import { hasDuplicateKeys } from "./json.js";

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
// A Kubernetes DNS label: no hyphen at either end, so a name such as "api-"
// (whose spoken form "api" would tie with a service named "api") cannot exist.
const NAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
/** The fields a DIALOGS_SKILLS entry may have. */
const ENTRY_FIELDS = new Set(["skillId", "secretSha256", "team", "defaultService", "aliases"]);
/** One URL path segment: Dialogs skill ids are UUIDs. */
const SKILL_ID = /^[A-Za-z0-9-]{1,64}$/;

/** How a service name is said: one space per run of hyphens, as the phrase's spaces are folded. */
function spokenForm(service: string): string {
  return service.split("-").filter(Boolean).join(" ");
}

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
  // JSON.parse keeps the last copy of a repeated key, so an entry with two
  // "team" values would be checked and used as whichever came last.
  if (hasDuplicateKeys(raw)) return fail("a key is repeated inside one object");
  if (!Array.isArray(list)) return fail("must be a JSON array");
  const seen = new Set<string>();
  const secrets = new Set<string>();
  return list.map((item, i): SkillConfig => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return fail(`entry ${i} is not an object`);
    const s = item as Record<string, unknown>;
    if ("allowedUsers" in s) fail(`entry ${i}: allowedUsers is not supported (the request user id is caller-supplied; the path secret is the credential)`);
    // An unknown field (a typo such as "alias") would be ignored silently.
    if (!Object.keys(s).every((k) => ENTRY_FIELDS.has(k))) fail(`entry ${i}: unknown field (allowed: ${[...ENTRY_FIELDS].join(", ")})`);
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
    // Two services said the same way ("api-worker" and "api--worker" are both
    // "api worker") would make the choice depend on config order.
    const spokenForms = new Map<string, string>();
    for (const service of new Set([s.defaultService as string, ...Object.values(aliases)])) {
      const form = spokenForm(service);
      if (spokenForms.has(form)) fail(`entry ${i}: two configured services sound the same`);
      spokenForms.set(form, service);
    }
    // An alias said exactly like a configured service but pointing elsewhere
    // would turn a question about that service into one about another.
    for (const [key, target] of Object.entries(aliases)) {
      const named = spokenForms.get(key) ?? [...spokenForms.values()].find((service) => service === key);
      if (named !== undefined && named !== target) fail(`entry ${i}: an alias is a configured service's name but points to another service`);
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
export const UNAVAILABLE = "Сейчас не получается узнать статус. Попробуйте позже.";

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

/** A letter, mark or digit of any script, a connector such as "_", or a dash: part of a word. */
const WORD_CHAR = "[\\p{L}\\p{M}\\p{N}\\p{Pc}\\p{Pd}]";

/**
 * Whether `fragment` occurs in `text` as whole words (not inside a longer
 * name). Checked by code point, so a letter outside the Basic Multilingual
 * Plane next to the fragment also continues the word.
 */
function wordsAt(text: string, fragment: string): number {
  const escaped = fragment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<!${WORD_CHAR})${escaped}(?!${WORD_CHAR})`, "u").exec(text)?.index ?? -1;
}

/**
 * The service a phrase is about: only configured names are recognised. A
 * configured alias or service name (said with hyphens or spaces) wins, the
 * longest match if several, whatever the config order; a service name must
 * stand as whole words, so "mctl-alice-worker" is not read as "mctl-alice".
 * Otherwise the skill's default. A service that is not configured is never
 * guessed from the phrase, and the team stays the skill's own.
 */
function pickService(text: string, skill: SkillConfig): string {
  const candidates: Array<[string, string, boolean]> = Object.entries(skill.aliases ?? {}).map(([f, s]) => [f, s, false]);
  for (const service of new Set([skill.defaultService, ...Object.values(skill.aliases ?? {})])) {
    // Spoken form: one space per hyphen run, as the phrase's spaces are folded.
    candidates.push([service, service, true], [spokenForm(service), service, true]);
  }
  // The longest match wins; between equally long ones, the one said first.
  // Neither depends on config order (an alias outranks a name only at the
  // same place and length, and the list puts aliases first).
  let best: { fragment: string; service: string; at: number } | undefined;
  for (const [fragment, service, whole] of candidates) {
    const at = whole ? wordsAt(text, fragment) : text.indexOf(fragment);
    if (at < 0) continue;
    if (!best || fragment.length > best.fragment.length || (fragment.length === best.fragment.length && at < best.at)) {
      best = { fragment, service, at };
    }
  }
  return best?.service ?? skill.defaultService;
}

function isStatusFor(result: unknown, service: string): boolean {
  if (!result || typeof result !== "object") return false;
  const r = result as Record<string, unknown>;
  // Known states only: text such as "ArgoCD read timed out" in place of a
  // state must not leave "Healthy" standing.
  return r.service === service && typeof r.version === "string"
    && typeof r.health === "string" && Object.hasOwn(HEALTH, r.health)
    && typeof r.sync === "string" && (Object.hasOwn(SYNC, r.sync) || r.sync === "Unknown");
}

/** "ok" only for a status that is healthy and synced; anything less is named. */
function outcomeOf(status: ServiceStatus): Outcome {
  switch (status.health) {
    case "Healthy":
      if (status.sync !== "Synced") return status.sync === "OutOfSync" ? "out_of_sync" : "sync_unknown";
      // The reply says the version is unknown, so the lookup was not complete.
      return safeVersion(status.version) ? "ok" : "version_unknown";
    case "Unknown":
      return "health_unknown";
    case "Progressing":
      return "progressing";
    default:
      return "degraded";
  }
}

/** What the caller heard, for the log: a fixed word, never request data. */
export type Outcome = "ok" | "greeting" | "help" | "unsupported" | "timeout" | "unavailable" | "not_found"
  | "health_unknown" | "sync_unknown" | "version_unknown" | "out_of_sync" | "progressing" | "degraded";

/** The reply to one utterance and its outcome; never throws and never waits past `deadlineMs`. */
export async function answer(utterance: string, skill: SkillConfig, source: StatusSource, deadlineMs: number): Promise<{ text: string; outcome: Outcome }> {
  const text = utterance.replace(/\s+/g, " ").trim().toLowerCase();
  if (!text) return { text: GREETING, outcome: "greeting" };
  // Dialogs caps an utterance at 1024 characters. Anything longer is refused
  // whole rather than cut, since a cut could land inside a service name.
  if (text.length > 1024) return { text: UNSUPPORTED, outcome: "unsupported" };
  if (!STATUS_QUERY.test(text)) return HELP_QUERY.test(text) ? { text: HELP, outcome: "help" } : { text: UNSUPPORTED, outcome: "unsupported" };
  const service = pickService(text, skill);
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve("late"); }, deadlineMs);
  });
  try {
    const result = await Promise.race([source.getStatus(skill.team, service, controller.signal), late]);
    if (result === "late") return { text: TOO_SLOW, outcome: "timeout" };
    // Only an explicit null means "not found" (the mctl API only knows there
    // is no ArgoCD application by the expected name, as its note says). Any
    // other value must be a whole status about the service asked for, with
    // known states; anything else is a failure.
    if (result === null) {
      return { text: `Не нашла в ArgoCD приложение для сервиса ${spoken(service)}. Возможно, он ещё не развёрнут или называется иначе.`, outcome: "not_found" };
    }
    if (!isStatusFor(result, service)) return { text: UNAVAILABLE, outcome: "unavailable" };
    return { text: describeStatus(service, result), outcome: outcomeOf(result) };
  } catch {
    return controller.signal.aborted ? { text: TOO_SLOW, outcome: "timeout" } : { text: UNAVAILABLE, outcome: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

/** The reply to one utterance; never throws and never waits past `deadlineMs`. */
export async function answerUtterance(utterance: string, skill: SkillConfig, source: StatusSource, deadlineMs: number): Promise<string> {
  return (await answer(utterance, skill, source, deadlineMs)).text;
}
