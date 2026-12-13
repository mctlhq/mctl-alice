import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { VERSION } from "../version.js";
import { mediaTypeEssence } from "@modelcontextprotocol/sdk/shared/mediaType.js";
import { hasDuplicateKeys } from "./json.js";
import type { ServiceStatus, StatusSource } from "./skill.js";

export { hasDuplicateKeys };

const TOOL = "mctl_get_service_status";

export class MalformedStatusError extends Error {
  constructor() {
    super("status tool returned an unexpected result");
    this.name = "MalformedStatusError";
  }
}

/**
 * The fields the mctl API sends (mctl-api: argocd.AppStatus and
 * gitops.ServiceInfo). Any other field, at any level, may carry a failure the
 * known fields hide, so an answer with one is not trusted.
 */
const TOP_FIELDS = new Set(["argocd", "service"]);
// Field → JSON type, as the Go structs encode them.
const ARGOCD_FIELDS: Record<string, string> = {
  name: "string", health: "string", syncStatus: "string", revision: "string", message: "string",
  updatedAt: "string", namespace: "string", project: "string", destNamespace: "string",
};
const SERVICE_FIELDS: Record<string, string> = {
  team: "string", name: "string", imageTag: "string", host: "string", port: "string", componentType: "string", hasDatabase: "boolean",
};

/** ArgoCD's health and sync states; anything else is not a state, so not trusted. */
const HEALTH_STATES = new Set(["Healthy", "Progressing", "Degraded", "Suspended", "Missing", "Unknown"]);
const SYNC_STATES = new Set(["Synced", "OutOfSync", "Unknown"]);

/** The mctl API's own "not deployed" note, word for word, for the asked service. */
function notFoundNote(team: string, service: string): string {
  return `ArgoCD application not found: ${team}-${service} (service may not be deployed yet or uses a different naming convention)`;
}

/** Only known fields, each of its known type: a wrong type may be a failure in disguise. */
function knownFields(o: Record<string, unknown>, types: Record<string, string>): boolean {
  return Object.keys(o).every((k) => Object.hasOwn(types, k) && typeof o[k] === types[k]);
}

/**
 * Reads the result of mctl_get_service_status. Null only for the tool's
 * explicit "not deployed" answer (both objects null, with the API's exact
 * note for the asked service, which is required); any other shape throws, so a
 * broken or partial answer is never reported as "service not found" or as a
 * confirmed healthy state.
 */
export function parseServiceStatus(data: unknown, asked?: { team: string; service: string }): ServiceStatus | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new MalformedStatusError();
  const d = data as Record<string, any>;
  if (d.argocd === null && d.service === null) {
    // "Not deployed" is trusted only with the mctl API's own note, word for
    // word, for the asked service (the API always sends it); a bare pair of
    // nulls or any other note (a cached result, a failed read) is not.
    const extra = Object.keys(d).filter((k) => !TOP_FIELDS.has(k));
    if (asked && extra.length === 1 && extra[0] === "note" && d.note === notFoundNote(asked.team, asked.service)) return null;
    throw new MalformedStatusError();
  }
  if (!Object.keys(d).every((k) => TOP_FIELDS.has(k))) throw new MalformedStatusError();
  const argocd = d.argocd;
  const service = d.service;
  if (!argocd || typeof argocd !== "object" || !service || typeof service !== "object") throw new MalformedStatusError();
  if (Array.isArray(argocd) || Array.isArray(service)) throw new MalformedStatusError();
  if (!knownFields(argocd, ARGOCD_FIELDS) || !knownFields(service, SERVICE_FIELDS)) throw new MalformedStatusError();
  // Both states are always encoded (no omitempty) and must be real states: a
  // sync field holding an error text must not leave "Healthy" standing.
  if (!HEALTH_STATES.has(argocd.health) || !SYNC_STATES.has(argocd.syncStatus)) throw new MalformedStatusError();
  if (typeof service.name !== "string" || !service.name) throw new MalformedStatusError();
  // The answer must be about what was asked: the service, its team and the
  // ArgoCD application the mctl API names <team>-<service>.
  if (asked && (service.name !== asked.service || service.team !== asked.team || argocd.name !== `${asked.team}-${asked.service}`)) {
    throw new MalformedStatusError();
  }
  // ArgoCD leaves the health message empty for a healthy application. A
  // "Healthy" with a message (a cached state, a failed read) is not confirmed.
  const unconfirmed = argocd.health === "Healthy" && typeof argocd.message === "string" && argocd.message.trim() !== "";
  return {
    service: service.name,
    health: unconfirmed ? "Unknown" : argocd.health,
    sync: argocd.syncStatus,
    version: typeof service.imageTag === "string" ? service.imageTag : "",
  };
}

function parseJson(text: string): unknown {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new MalformedStatusError();
  }
  if (hasDuplicateKeys(text)) throw new MalformedStatusError();
  return data;
}

/** The most text strictJsonFetch holds: one JSON body or one event. A status answer is a few hundred bytes. */
const MAX_HELD_CHARS = 1 << 20;

/**
 * Strict UTF-8: an invalid byte refuses the answer instead of becoming U+FFFD
 * inside a field that would otherwise still read as healthy.
 */
function strictDecode(decoder: { decode(bytes?: Uint8Array, options?: { stream?: boolean }): string }, bytes?: Uint8Array, stream = false): string {
  try {
    return decoder.decode(bytes, { stream });
  } catch {
    throw new MalformedStatusError();
  }
}

/**
 * `body` passed on as it arrives, cut after `limit` bytes (the rest is
 * cancelled unread). Nothing is read ahead, so the status is known at once.
 */
function capped(body: ReadableStream<Uint8Array>, limit: number): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let size = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) return controller.close();
      const part = value.subarray(0, limit - size);
      size += part.length;
      if (part.length) controller.enqueue(part);
      if (size >= limit) {
        controller.close();
        await reader.cancel().catch(() => {});
      }
    },
    cancel(reason) {
      return reader.cancel(reason).catch(() => {});
    },
  });
}

/** A JSON body read whole, but never past MAX_HELD_CHARS. */
async function readCapped(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + strictDecode(decoder);
    text += strictDecode(decoder, value, true);
    if (text.length > MAX_HELD_CHARS) {
      await reader.cancel().catch(() => {});
      throw new MalformedStatusError();
    }
  }
}

/**
 * The SSE body passed on as whole events, each only after its data lines
 * passed the repeated-key check, so the SDK never acts on part of an event
 * this guard has not read. Lines are split the way the SDK's parser splits
 * them (CRLF, CR or LF; a CR at a chunk end waits for the next chunk), in one
 * linear pass. Like the SDK's TextDecoderStream, one BOM at the very start is
 * dropped from what is read; it is passed on as is, so the SDK drops the same
 * one and both read the same text after it.
 */
function checkedEvents(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });
  const encoder = new TextEncoder();
  let started = false;
  let pending = "";
  let scanned = 0;
  let event = "";
  let data: string[] = [];
  const dataLine = (l: string) => {
    if (l === "data") data.push("");
    else if (l.startsWith("data:")) data.push(l.slice(l[5] === " " ? 6 : 5));
  };
  const check = () => {
    if (data.length && hasDuplicateKeys(data.join("\n"))) throw new MalformedStatusError();
    data = [];
  };
  const consume = (final: boolean, controller: TransformStreamDefaultController<Uint8Array>) => {
    let start = 0;
    let i = scanned;
    while (i < pending.length) {
      const c = pending[i];
      if (c !== "\n" && c !== "\r") { i++; continue; }
      if (c === "\r" && i + 1 === pending.length && !final) break;
      const end = c === "\r" && pending[i + 1] === "\n" ? i + 2 : i + 1;
      const l = pending.slice(start, i);
      event += pending.slice(start, end);
      if (l === "") {
        check();
        // Checked before it goes on: a finished event past the cap is refused too.
        if (event.length > MAX_HELD_CHARS) throw new MalformedStatusError();
        controller.enqueue(encoder.encode(event));
        event = "";
      } else {
        dataLine(l);
      }
      start = i = end;
    }
    pending = pending.slice(start);
    scanned = i - start;
    if (event.length + pending.length > MAX_HELD_CHARS) throw new MalformedStatusError();
  };
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      pending += strictDecode(decoder, chunk, true);
      if (!started && pending) {
        started = true;
        if (pending.startsWith("\uFEFF")) {
          controller.enqueue(encoder.encode("\uFEFF"));
          pending = pending.slice(1);
        }
      }
      consume(false, controller);
    },
    flush(controller) {
      pending += strictDecode(decoder);
      consume(true, controller);
      // The stream ended mid-event: still checked, then passed on as sent.
      dataLine(pending);
      check();
      if (event || pending) controller.enqueue(encoder.encode(event + pending));
    },
  }));
}

/**
 * fetch for the MCP client that refuses any JSON-RPC message repeating a key
 * inside one object. The SDK parses each message with JSON.parse, which keeps
 * the last copy silently: {"isError":true,"isError":false} would read as a
 * success. Plain JSON bodies are checked whole, event streams per event, and
 * neither is held past MAX_HELD_CHARS.
 */
export async function strictJsonFetch(url: string | URL, init?: RequestInit): Promise<Response> {
  // Redirects are refused: the configured URL passed the https policy, a
  // redirect target did not, and the bearer token must not follow it.
  const res = await fetch(url, { ...init, redirect: "error" });
  // Only a successful answer carries JSON-RPC messages to check. Any other
  // status (404 session expiry, 429, 5xx) goes to the SDK as is, so it still
  // sees the status and reacts to it.
  if (!res.body) return res;
  // An error answer keeps its status and headers for the SDK, but its body is
  // read under the same cap first, so a huge error page is never buffered whole.
  // Past the cap the rest is dropped, not refused: the SDK acts on the status
  // (a 404 means the session expired), not on the error text. The body is
  // passed on lazily, so a slow error body never delays that status.
  if (!res.ok) {
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    return new Response(capped(res.body, MAX_HELD_CHARS), { status: res.status, statusText: res.statusText, headers });
  }
  // A request is answered with 200 and a notification with 202 (no body).
  // Any other success, such as 206 Partial Content, is not a whole answer.
  if (res.status === 202) return res;
  if (res.status !== 200) {
    await res.body.cancel().catch(() => {});
    throw new MalformedStatusError();
  }
  // The same reading of Content-Type the SDK uses to pick how it parses the body.
  const type = mediaTypeEssence(res.headers.get("content-type"));
  const keep = { status: res.status, statusText: res.statusText, headers: res.headers };
  if (type === "application/json") {
    // Read with every BOM kept and passed on as is; the check skips exactly
    // one, as the SDK's response.json() does, so both read the same text.
    const text = await readCapped(res.body);
    if (hasDuplicateKeys(text.startsWith("\uFEFF") ? text.slice(1) : text)) throw new MalformedStatusError();
    return new Response(text, keep);
  }
  if (type === "text/event-stream") return new Response(checkedEvents(res.body), keep);
  return res;
}

/**
 * The tool's answer: exactly one content block, a text holding JSON, as the
 * mctl API sends it. A second block (text, an embedded resource, an image)
 * may report a failure the first hides. structuredContent is refused: the
 * mctl API does not send it, and a repeated key in it is already lost when
 * the message is parsed, so it could hide a failure this check cannot see.
 */
function resultData(result: any): unknown {
  if (result?.structuredContent !== undefined) throw new MalformedStatusError();
  const content = Array.isArray(result?.content) ? result.content : [];
  if (content.length !== 1 || content[0]?.type !== "text" || typeof content[0].text !== "string") throw new MalformedStatusError();
  return parseJson(content[0].text);
}

/**
 * Whether a failure means the shared connection is unusable. A malformed
 * answer, a tool error or any JSON-RPC error (whatever code a server sends)
 * arrived over a working connection, and other lookups may still be using it.
 * An HTTP error status is also an answer (429, 5xx and so on), except 404,
 * which for a Streamable HTTP session means the server no longer knows it.
 * Anything else, such as a network failure, means the connection is gone.
 * A connection that closes is also dropped by the client's onclose handler.
 */
function connectionBroken(err: unknown): boolean {
  if (err instanceof MalformedStatusError || err instanceof McpError) return false;
  if (err instanceof StreamableHTTPError) return err.code === 404;
  return true;
}

/** Resolves like `promise`, or rejects as soon as `signal` aborts. */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  // The promise is observed whatever happens, so giving up early never leaves
  // its rejection unhandled.
  promise.catch(() => {});
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error("aborted"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}

/**
 * Status from the mctl API MCP server with a read-only bearer token. Calls
 * exactly one tool, mctl_get_service_status, for the team configured on the
 * skill; the token's own scope is what limits it to that tenant. One client
 * is kept connected so a lookup does not repeat the initialize handshake; it
 * is rebuilt only when the connection itself fails: the transport closes or
 * a request fails below MCP (see `connectionBroken`).
 */
export class McpStatusSource implements StatusSource {
  private client: Promise<Client> | null = null;
  /** The client behind `client`, so close() can abort a handshake still pending. */
  private current: Client | null = null;
  private closed = false;

  /**
   * @param connectTimeoutMs how long one handshake may take. It is shared by
   *   every lookup waiting on it, so it is bounded on its own, not by any one
   *   caller's deadline: a handshake that never answers is closed (its fetch
   *   aborted) after this long, and the next lookup starts a fresh one.
   */
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly connectTimeoutMs = 2_000,
  ) {}

  private connect(): Promise<Client> {
    if (this.closed) return Promise.reject(new Error("status source is closed"));
    if (!this.client) {
      const transport = new StreamableHTTPClientTransport(new URL(this.url), {
        requestInit: { headers: { Authorization: `Bearer ${this.token}` } },
        fetch: strictJsonFetch,
      });
      const client = new Client({ name: "mctl-alice-dialogs", version: VERSION });
      // The timer bounds the whole handshake (initialize and the initialized
      // notification): closing the client aborts whichever request is pending.
      const timer = setTimeout(() => void client.close().catch(() => {}), this.connectTimeoutMs);
      const connecting = client.connect(transport, { timeout: this.connectTimeoutMs }).then(
        () => {
          clearTimeout(timer);
          return client;
        },
        async (err) => {
          clearTimeout(timer);
          await client.close().catch(() => {});
          throw err;
        },
      );
      this.client = connecting;
      this.current = client;
      client.onclose = () => {
        if (this.client === connecting) this.client = null;
      };
      connecting.catch(() => {
        if (this.client === connecting) this.client = null;
      });
    }
    return this.client;
  }

  /** Drops `failed` if it is still the shared client; a newer one is left alone. */
  private async reset(failed: Promise<Client> | null): Promise<void> {
    if (!failed || this.client !== failed) return;
    this.client = null;
    // Not awaited: a pending handshake must not hold up the caller.
    void failed.then((c) => c.close(), () => {}).catch(() => {});
  }

  async getStatus(team: string, service: string, signal?: AbortSignal): Promise<ServiceStatus | null> {
    if (this.closed) throw new Error("status source is closed");
    const connecting = this.connect();
    try {
      const client = await untilAborted(connecting, signal);
      // close() may have run while this lookup waited for the handshake.
      if (this.closed) throw new Error("status source is closed");
      const result = await client.callTool({ name: TOOL, arguments: { team, service } }, undefined, { signal });
      // A tool-level error is an answer over a healthy connection: no reset.
      if ((result as any)?.isError) throw new MalformedStatusError();
      const data = resultData(result);
      const status = parseServiceStatus(data, { team, service });
      return status;
    } catch (err) {
      // A caller that gives up during the handshake just stops waiting: other
      // lookups may share it, and its own timeout bounds it.
      if (connectionBroken(err) && !signal?.aborted) await this.reset(connecting);
      throw err;
    }
  }

  /**
   * Closes the source for good: a pending handshake is aborted (its fetch
   * cancelled) and waited for, so no lookup sends anything after this returns.
   */
  async close(): Promise<void> {
    this.closed = true;
    const connecting = this.client;
    const client = this.current;
    this.client = null;
    this.current = null;
    await client?.close().catch(() => {});
    await connecting?.catch(() => {});
  }
}

/** The configured source, or undefined when DIALOGS_MCTL_TOKEN is unset. */
export function statusSourceFromEnv(env: NodeJS.ProcessEnv = process.env): StatusSource | undefined {
  const token = (env.DIALOGS_MCTL_TOKEN || "").trim();
  // The URL is checked even without a token, so a typo stops startup at once.
  const url = (env.DIALOGS_MCTL_MCP_URL || "https://api.mctl.ai/mcp").trim();
  // The bearer token must never travel in clear text: https, or http only to
  // this machine. A wrong value stops startup, naming the variable, not it.
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("DIALOGS_MCTL_MCP_URL: not a valid URL");
  }
  // fetch refuses a URL with credentials in it, so every lookup would fail.
  if (parsed.username || parsed.password) throw new Error("DIALOGS_MCTL_MCP_URL: must not contain a user name or password");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) {
    throw new Error("DIALOGS_MCTL_MCP_URL: must be https (http only for localhost)");
  }
  if (!token) return undefined;
  return new McpStatusSource(url, token);
}
