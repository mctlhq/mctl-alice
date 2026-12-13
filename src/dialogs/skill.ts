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

/** Parses DIALOGS_SKILLS (a JSON array of SkillConfig); malformed entries are dropped. */
export function parseSkillsConfig(raw: string | undefined): SkillConfig[] {
  if (!raw || !raw.trim()) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: SkillConfig[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.skillId !== "string" || !s.skillId) continue;
    const secretSha256 = typeof s.secretSha256 === "string" ? s.secretSha256.toLowerCase() : "";
    if (!HEX64.test(secretSha256)) continue;
    if (typeof s.team !== "string" || !NAME.test(s.team)) continue;
    if (typeof s.defaultService !== "string" || !NAME.test(s.defaultService)) continue;
    const aliases: Record<string, string> = {};
    if (s.aliases && typeof s.aliases === "object") {
      for (const [k, v] of Object.entries(s.aliases as Record<string, unknown>)) {
        if (typeof v === "string" && NAME.test(v) && k.trim()) aliases[k.trim().toLowerCase()] = v;
      }
    }
    out.push({ skillId: s.skillId, secretSha256, team: s.team, defaultService: s.defaultService, aliases });
  }
  return out;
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
  const health = HEALTH[status.health] ?? HEALTH.Unknown;
  const version = safeVersion(status.version);
  const parts = [`Сервис ${spoken(service)} ${health}${version ? `, версия ${version}` : ""}.`];
  const sync = Object.hasOwn(SYNC, status.sync) ? SYNC[status.sync] : SYNC_UNKNOWN;
  if (sync) parts.push(sync);
  return parts.join(" ");
}

function pickService(text: string, skill: SkillConfig): string {
  for (const [fragment, service] of Object.entries(skill.aliases ?? {})) {
    if (text.includes(fragment)) return service;
  }
  return skill.defaultService;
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
