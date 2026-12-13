import type http from "node:http";
import crypto from "node:crypto";
import { logEvent } from "../log.js";
import { FORM_BODY_LIMIT, PayloadTooLargeError, readRequestBody, sendPayloadTooLarge } from "../server/request-body.js";
import { hasDuplicateKeys } from "./json.js";
import { TOO_SLOW, UNAVAILABLE, UNSUPPORTED, answerUtterance, type SkillConfig, type StatusSource } from "./skill.js";

export interface DialogsOptions {
  skills: SkillConfig[];
  /** Where status comes from; without one, status questions get a "not available" reply. */
  statusSource?: StatusSource;
  /** Time budget for the status lookup. Dialogs waits 4.5 s in all; the default leaves room for the network. */
  deadlineMs?: number;
}

export const DIALOGS_PREFIX = "/dialogs/";
const DEFAULT_DEADLINE_MS = 2_500;

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest();

function secretMatches(secret: string, expectedHex: string): boolean {
  const expected = Buffer.from(expectedHex, "hex");
  const actual = sha256(secret);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function notFound(res: http.ServerResponse): void {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  res.end("Not found");
}

function reply(res: http.ServerResponse, text: string, version: unknown): void {
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify({
    response: { text, tts: text, end_session: false },
    version: typeof version === "string" ? version : "1.0",
  }));
}

const unavailableSource = {
  async getStatus(): Promise<never> {
    throw new Error("no status source configured");
  },
};

/**
 * POST /dialogs/<skill_id>/<secret>. Dialogs requests are unsigned, so the
 * secret path segment is the credential; it is compared as a SHA-256 hash in
 * constant time and never logged. The user id inside a request is caller
 * supplied, so it is not used for access control. Anything that does not match a configured
 * skill answers 404, the same as a route that does not exist.
 */
export async function handleDialogs(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  options: DialogsOptions,
): Promise<void> {
  const parts = pathname.slice(DIALOGS_PREFIX.length).split("/");
  if (req.method !== "POST" || parts.length !== 2) return notFound(res);
  const [skillId, secret] = parts;
  const skill = options.skills.find((s) => s.skillId === skillId);
  if (!skill || !secret || !secretMatches(secret, skill.secretSha256)) return notFound(res);

  let body: any;
  let raw: string;
  try {
    raw = await readRequestBody(req, { limit: FORM_BODY_LIMIT });
    body = JSON.parse(raw);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return sendPayloadTooLarge(res);
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad request");
    return;
  }
  if (!body || typeof body !== "object" || body.session?.skill_id !== skill.skillId) return notFound(res);

  const started = performance.now();
  const request = body.request && typeof body.request === "object" && !Array.isArray(body.request) ? body.request : {};
  const utterance = typeof request.original_utterance === "string" ? request.original_utterance
    : typeof request.command === "string" ? request.command : "";
  // A field that is present but not text is a malformed request, not an
  // empty phrase: it must not be greeted and logged as "ok".
  // So is a request that is not an object, and one that repeats a key, which
  // JSON.parse would have read as its last copy only.
  // A phrase request (SimpleUtterance, the only type answered) always carries
  // both fields as text, empty or not; without them it is not a phrase.
  const phrase = request.type === undefined || request.type === "SimpleUtterance";
  const malformed = request !== body.request || hasDuplicateKeys(raw)
    || (request.type !== undefined && typeof request.type !== "string")
    || [request.original_utterance, request.command].some((v) => v !== undefined && typeof v !== "string")
    || (phrase && (typeof request.original_utterance !== "string" || typeof request.command !== "string"));
  let result = "ok";
  let text: string;
  if (malformed) {
    result = "malformed";
    text = UNSUPPORTED;
  } else if (phrase && utterance.trim().toLowerCase() === "ping") {
    result = "ping";
    text = "pong";
  } else {
    if (request.type !== undefined && request.type !== "SimpleUtterance") {
      result = "unsupported_type";
      text = UNSUPPORTED;
    } else {
      text = await answerUtterance(utterance, skill, options.statusSource ?? unavailableSource, options.deadlineMs ?? DEFAULT_DEADLINE_MS);
      // The log must say what the caller heard: a failed lookup is not "ok".
      if (text === TOO_SLOW) result = "timeout";
      else if (text === UNAVAILABLE) result = "unavailable";
    }
  }
  reply(res, text, body.version);
  // The skill id is the public half of the URL; the secret is never logged.
  logEvent("info", "dialogs", { skill_id: skill.skillId, result, duration_ms: Math.round(performance.now() - started) });
}
