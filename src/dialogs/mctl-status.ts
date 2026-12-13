import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { VERSION } from "../version.js";
import { mediaTypeEssence } from "@modelcontextprotocol/sdk/shared/mediaType.js";
import type { ServiceStatus, StatusSource } from "./skill.js";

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
 * explicit "not deployed" answer (both objects null, optionally with the
 * API's exact note for the asked service); any other shape throws, so a
 * broken or partial answer is never reported as "service not found" or as a
 * confirmed healthy state.
 */
export function parseServiceStatus(data: unknown, asked?: { team: string; service: string }): ServiceStatus | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new MalformedStatusError();
  const d = data as Record<string, any>;
  if (d.argocd === null && d.service === null) {
    const extra = Object.keys(d).filter((k) => !TOP_FIELDS.has(k));
    if (extra.length === 0) return null;
    // A note is accepted only when it is exactly the API's own one for this
    // service; anything else (a cached result, a failed read) is not trusted.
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

/**
 * Whether a JSON text repeats a key inside one object. JSON.parse keeps the
 * last copy silently, so {"argocd":null,"argocd":{...}} would read as the
 * second one; the mctl API never writes such a text.
 */
export function hasDuplicateKeys(text: string): boolean {
  const stack: Array<Set<string> | null> = [];
  let expectKey = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") { stack.push(new Set()); expectKey = true; }
    else if (c === "[") { stack.push(null); expectKey = false; }
    else if (c === "}" || c === "]") { stack.pop(); expectKey = false; }
    else if (c === ",") { expectKey = stack[stack.length - 1] instanceof Set; }
    else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      if (expectKey) {
        const keys = stack[stack.length - 1];
        let key: string;
        try { key = JSON.parse(text.slice(i, j + 1)); } catch { return true; }
        if (keys && keys.has(key)) return true;
        keys?.add(key);
        expectKey = false;
      }
      i = j;
    }
  }
  return false;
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

/**
 * fetch for the MCP client that refuses any JSON-RPC message repeating a key
 * inside one object. The SDK parses each message with JSON.parse, which keeps
 * the last copy silently: {"isError":true,"isError":false} would read as a
 * success. Plain JSON bodies are checked whole, event streams per event.
 */
export async function strictJsonFetch(url: string | URL, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  // The same reading of Content-Type the SDK uses to pick how it parses the body.
  const type = mediaTypeEssence(res.headers.get("content-type"));
  if (!res.body) return res;
  const keep = { status: res.status, statusText: res.statusText, headers: res.headers };
  if (type === "application/json") {
    const text = await res.text();
    if (hasDuplicateKeys(text)) throw new MalformedStatusError();
    return new Response(text, keep);
  }
  if (type === "text/event-stream") {
    // Bytes go on to the SDK only as whole events that passed the check, so
    // the SDK never sees part of an event this guard has not read. A trailing
    // "\r" waits for the next chunk: with a "\n" after it, it is one line end.
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let pending = "";
    let event = "";
    let data: string[] = [];
    const take = (text: string, controller: TransformStreamDefaultController<Uint8Array>) => {
      for (const m of text.matchAll(/([^\r\n]*)(\r\n|\r|\n)/g)) {
        const l = m[1];
        event += m[0];
        if (l === "") {
          if (data.length && hasDuplicateKeys(data.join("\n"))) throw new MalformedStatusError();
          data = [];
          controller.enqueue(encoder.encode(event));
          event = "";
        } else if (l.startsWith("data:")) {
          data.push(l.slice(l.startsWith("data: ") ? 6 : 5));
        }
      }
    };
    const body = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        pending += decoder.decode(chunk, { stream: true });
        const held = pending.endsWith("\r") ? 1 : 0;
        const end = pending.lastIndexOf("\n", pending.length - 1 - held);
        const cr = pending.lastIndexOf("\r", pending.length - 1 - held);
        const cut = Math.max(end, cr) + 1;
        take(pending.slice(0, cut), controller);
        pending = pending.slice(cut);
      },
      flush(controller) {
        pending += decoder.decode();
        take(pending, controller);
        pending = pending.slice(pending.length - (pending.match(/[^\r\n]*$/)?.[0].length ?? 0));
        // The stream ended mid-event: still checked, then passed on as sent.
        if (pending.startsWith("data:")) data.push(pending.slice(pending.startsWith("data: ") ? 6 : 5));
        if (data.length && hasDuplicateKeys(data.join("\n"))) throw new MalformedStatusError();
        if (event || pending) controller.enqueue(encoder.encode(event + pending));
      },
    }));
    return new Response(body, keep);
  }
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
    const connecting = this.connect();
    try {
      const client = await untilAborted(connecting, signal);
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

  async close(): Promise<void> {
    await this.reset(this.client);
  }
}

/** The configured source, or undefined when DIALOGS_MCTL_TOKEN is unset. */
export function statusSourceFromEnv(env: NodeJS.ProcessEnv = process.env): StatusSource | undefined {
  const token = (env.DIALOGS_MCTL_TOKEN || "").trim();
  if (!token) return undefined;
  return new McpStatusSource((env.DIALOGS_MCTL_MCP_URL || "https://api.mctl.ai/mcp").trim(), token);
}
