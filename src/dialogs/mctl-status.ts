import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { VERSION } from "../version.js";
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
const ARGOCD_FIELDS = new Set(["name", "health", "syncStatus", "revision", "message", "updatedAt", "namespace", "project", "destNamespace"]);
const SERVICE_FIELDS = new Set(["team", "name", "imageTag", "host", "port", "componentType", "hasDatabase"]);

/** The mctl API's own "not deployed" note, word for word, for the asked service. */
function notFoundNote(team: string, service: string): string {
  return `ArgoCD application not found: ${team}-${service} (service may not be deployed yet or uses a different naming convention)`;
}

function onlyFields(o: Record<string, unknown>, allowed: Set<string>): boolean {
  return Object.keys(o).every((k) => allowed.has(k));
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
  if (!onlyFields(d, TOP_FIELDS)) throw new MalformedStatusError();
  const argocd = d.argocd;
  const service = d.service;
  if (!argocd || typeof argocd !== "object" || !service || typeof service !== "object") throw new MalformedStatusError();
  if (!onlyFields(argocd, ARGOCD_FIELDS) || !onlyFields(service, SERVICE_FIELDS)) throw new MalformedStatusError();
  if (typeof argocd.health !== "string") throw new MalformedStatusError();
  if (typeof service.name !== "string" || !service.name) throw new MalformedStatusError();
  // The answer must be about what was asked: the service, its team and the
  // ArgoCD application the mctl API names <team>-<service>.
  if (asked && (service.name !== asked.service || service.team !== asked.team || argocd.name !== `${asked.team}-${asked.service}`)) {
    throw new MalformedStatusError();
  }
  // ArgoCD leaves the health message empty for a healthy application. A
  // "Healthy" with a message (a cached state, a failed read) is not confirmed.
  const unconfirmed = argocd.health === "Healthy" && typeof argocd.message === "string" && argocd.message.trim() !== "";
  if (argocd.message !== undefined && typeof argocd.message !== "string") throw new MalformedStatusError();
  return {
    service: service.name,
    health: unconfirmed ? "Unknown" : argocd.health,
    // A missing sync state stays missing: the reply then says it is unknown.
    sync: typeof argocd.syncStatus === "string" ? argocd.syncStatus : "",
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

/** JSON with object keys sorted, so two copies of one answer compare equal. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * The tool's answer. Exactly one content block, of type text: with more (a
 * second text, an embedded resource, an image), one may report a failure the
 * other hides. Without structuredContent the text is the answer,
 * as JSON (what the mctl API sends). With it, any text must be exactly the
 * same answer in JSON: a prose text may report a failure the structured copy
 * hides, so it is not set aside.
 */
function resultData(result: any): unknown {
  const content = Array.isArray(result?.content) ? result.content : [];
  if (content.length > 1 || (content.length === 1 && content[0]?.type !== "text")) throw new MalformedStatusError();
  const text: unknown = content[0]?.text;
  if (content.length === 1 && typeof text !== "string") throw new MalformedStatusError();
  const structured = result?.structuredContent;
  if (!structured) {
    if (typeof text !== "string") throw new MalformedStatusError();
    return parseJson(text);
  }
  if (typeof text === "string" && canonical(parseJson(text)) !== canonical(structured)) throw new MalformedStatusError();
  return structured;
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
