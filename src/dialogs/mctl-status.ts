import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { VERSION } from "../version.js";
import type { ServiceStatus, StatusSource } from "./skill.js";

const TOOL = "mctl_get_service_status";

/** Reads the result of mctl_get_service_status; null when the service is not deployed. */
export function parseServiceStatus(data: unknown): ServiceStatus | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, any>;
  const argocd = d.argocd && typeof d.argocd === "object" ? d.argocd : null;
  const service = d.service && typeof d.service === "object" ? d.service : null;
  if (!argocd || !service || typeof service.name !== "string") return null;
  return {
    service: service.name,
    health: typeof argocd.health === "string" ? argocd.health : "Unknown",
    sync: typeof argocd.syncStatus === "string" ? argocd.syncStatus : "",
    version: typeof service.imageTag === "string" ? service.imageTag : "",
  };
}

function resultData(result: any): unknown {
  if (result?.structuredContent) return result.structuredContent;
  const text = Array.isArray(result?.content) ? result.content.find((c: any) => c?.type === "text")?.text : undefined;
  if (typeof text !== "string") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Status from the mctl API MCP server with a read-only bearer token. Calls
 * exactly one tool, mctl_get_service_status, for the team configured on the
 * skill; the token's own scope is what limits it to that tenant.
 */
export class McpStatusSource implements StatusSource {
  constructor(private readonly url: string, private readonly token: string) {}

  async getStatus(team: string, service: string, signal?: AbortSignal): Promise<ServiceStatus | null> {
    const transport = new StreamableHTTPClientTransport(new URL(this.url), {
      requestInit: { headers: { Authorization: `Bearer ${this.token}` } },
    });
    const client = new Client({ name: "mctl-alice-dialogs", version: VERSION });
    try {
      await client.connect(transport, { signal });
      const result = await client.callTool({ name: TOOL, arguments: { team, service } }, undefined, { signal });
      if ((result as any)?.isError) throw new Error("status tool returned an error");
      return parseServiceStatus(resultData(result));
    } finally {
      await client.close().catch(() => {});
    }
  }
}

/** The configured source, or undefined when DIALOGS_MCTL_TOKEN is unset. */
export function statusSourceFromEnv(env: NodeJS.ProcessEnv = process.env): StatusSource | undefined {
  const token = (env.DIALOGS_MCTL_TOKEN || "").trim();
  if (!token) return undefined;
  return new McpStatusSource((env.DIALOGS_MCTL_MCP_URL || "https://api.mctl.ai/mcp").trim(), token);
}
