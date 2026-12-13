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
 * Reads the result of mctl_get_service_status. Null only for the tool's
 * explicit "not deployed" answer (both objects null); any other shape throws,
 * so a broken or partial answer is never reported as "service not found" or
 * as a confirmed healthy state.
 */
export function parseServiceStatus(data: unknown): ServiceStatus | null {
  if (!data || typeof data !== "object") throw new MalformedStatusError();
  const d = data as Record<string, any>;
  if (d.argocd === null && d.service === null) return null;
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

function resultData(result: any): unknown {
  if (result?.structuredContent) return result.structuredContent;
  const text = Array.isArray(result?.content) ? result.content.find((c: any) => c?.type === "text")?.text : undefined;
  if (typeof text !== "string") throw new MalformedStatusError();
  try {
    return JSON.parse(text);
  } catch {
    throw new MalformedStatusError();
  }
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

  constructor(private readonly url: string, private readonly token: string) {}

  private connect(): Promise<Client> {
    if (!this.client) {
      const transport = new StreamableHTTPClientTransport(new URL(this.url), {
        requestInit: { headers: { Authorization: `Bearer ${this.token}` } },
      });
      const client = new Client({ name: "mctl-alice-dialogs", version: VERSION });
      const connecting = client.connect(transport).then(() => client);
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
    await failed.then((c) => c.close(), () => {}).catch(() => {});
  }

  async getStatus(team: string, service: string, signal?: AbortSignal): Promise<ServiceStatus | null> {
    const connecting = this.connect();
    try {
      const client = await connecting;
      const result = await client.callTool({ name: TOOL, arguments: { team, service } }, undefined, { signal });
      // A tool-level error is an answer over a healthy connection: no reset.
      if ((result as any)?.isError) throw new MalformedStatusError();
      const data = resultData(result);
      const status = parseServiceStatus(data);
      // The answer must be about the team and service that were asked for.
      if (status && (status.service !== service || (data as any).service.team !== team)) throw new MalformedStatusError();
      return status;
    } catch (err) {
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
