/**
 * The only way the stand writes events. A record has a fixed set of fields
 * and each value must match its own pattern, so an utterance, a model answer,
 * a Yandex identifier or a credential cannot reach the log even by mistake.
 * A value that does not match is replaced, not printed.
 */
const FIELDS = {
  event: /^(turn|call|late|rejected|session_expired)$/,
  /** Random reference made by the skill; not derived from a Yandex id. */
  session: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  turn: /^\d{1,9}$/,
  provider: /^[a-z][a-z0-9-]{0,31}$/,
  outcome: /^[a-z_]{1,32}$/,
  duration_ms: /^\d{1,9}$/,
  cost: /^(known|unknown)$/,
} as const;

export type LogRecord = { event: string } & Partial<Record<keyof typeof FIELDS, string | number>>;
export type LogSink = (line: string) => void;

export function logLine(record: LogRecord): string {
  const out: Record<string, string | number> = { ts: new Date().toISOString() };
  for (const [key, pattern] of Object.entries(FIELDS)) {
    const value = record[key as keyof typeof FIELDS];
    if (value !== undefined) out[key] = pattern.test(String(value)) ? value : "invalid";
  }
  return JSON.stringify(out);
}
