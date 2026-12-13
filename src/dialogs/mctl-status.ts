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

/** How the mctl API starts the note on its "not deployed" answer. */
const NOT_FOUND_NOTE = "ArgoCD application not found: ";

/**
 * Reads the result of mctl_get_service_status. Null only for the tool's
 * explicit "not deployed" answer (both objects null); any other shape throws,
 * so a broken or partial answer is never reported as "service not found" or
 * as a confirmed healthy state.
 */
export function parseServiceStatus(data: unknown): ServiceStatus | null {
  if (!data || typeof data !== "object") throw new MalformedStatusError();
  const d = data as Record<string, any>;
  if (d.argocd === null && d.service === null) {
    // "Not deployed" must be unambiguous: an extra field may carry a failure.
    // The mctl API adds only its own fixed not-found note (a failed ArgoCD
    // read is an error answer there, never this shape).
    const extra = Object.keys(d).filter((k) => k !== "argocd" && k !== "service");
    const knownNote = extra.length === 1 && extra[0] === "note" && typeof d.note === "string" && d.note.startsWith(NOT_FOUND_NOTE);
    if (extra.length > 0 && !knownNote) throw new MalformedStatusError();
    return null;
  }
  const argocd = d.argocd;
  const service = d.service;
  if (!argocd || typeof argocd !== "object" || !service || typeof service !== "object") throw new MalformedStatusError();
  if (typeof argocd.health !== "string") throw new MalformedStatusError();
  if (typeof service.name !== "string" || !service.name) throw new MalformedStatusError();
  return {
    service: service.name,
    health: argocd.health,
    // A missing sync state stays missing: the reply then says it is unknown.
    sync: typeof argocd.syncStatus === "string" ? argocd.syncStatus : "",
    version: typeof service.imageTag === "string" ? service.imageTag : "",
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new MalformedStatusError();
  }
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
 * The tool's answer. At most one text block: with several, one may report a
 * failure the other hides. Without structuredContent the text is the answer,
 * as JSON. With it, a JSON text must be exactly the same answer; a prose text
 * (the MCP spec only recommends a JSON copy) is set aside next to a full
 * status, but not next to "not deployed", where it may be the only sign that
 * the read failed.
 */
function resultData(result: any): unknown {
  const texts = Array.isArray(result?.content) ? result.content.filter((c: any) => c?.type === "text") : [];
  if (texts.length > 1) throw new MalformedStatusError();
  const text: unknown = texts[0]?.text;
  if (texts.length === 1 && typeof text !== "string") throw new MalformedStatusError();
  const structured = result?.structuredContent;
  if (!structured) {
    if (typeof text !== "string") throw new MalformedStatusError();
    return parseJson(text);
  }
  if (typeof text === "string") {
    let fromText: unknown;
    let isJson = true;
    try {
      fromText = JSON.parse(text);
    } catch {
      isJson = false;
    }
    if (isJson ? canonical(fromText) !== canonical(structured) : parseServiceStatus(structured) === null) {
      throw new MalformedStatusError();
    }
  }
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
      const status = parseServiceStatus(data);
      // The answer must be about the team and service that were asked for.
      if (status && (status.service !== service || (data as any).service.team !== team)) throw new MalformedStatusError();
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
