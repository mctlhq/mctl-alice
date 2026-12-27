import type { AddressInfo } from "node:net";
import { dialogsRequest } from "../src/exchange.ts";
import { demoProviders } from "../src/providers/demo.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import type { Provider, ProviderRequest, ProviderResult } from "../src/providers/types.ts";
import { createServer, webhookPath } from "../src/server.ts";
import { InterviewSkill } from "../src/skill.ts";

export const QUESTION = "Как объяснить на собеседовании, почему я сменил профессию?";

export const SECRET = "test-webhook-secret";

export interface FakeProvider extends Provider {
  requests: ProviderRequest[];
}

const [baseA, baseB] = demoProviders();

/** A provider with the names of demo model A or B and a scripted behaviour. */
export function fake(which: "a" | "b", ask: (request: ProviderRequest) => Promise<ProviderResult> | ProviderResult): FakeProvider {
  const requests: ProviderRequest[] = [];
  return { ...(which === "a" ? baseA : baseB), requests, ask: async (request) => { requests.push({ ...request }); return ask(request); } };
}

export const ok = (text: string, cost?: ProviderResult["cost"]): ProviderResult => ({ status: "ok", text, durationMs: 1, cost });

export async function stand(providers: Provider[], options: { modelWaitMs?: number; sessionIdleMs?: number; maxSessions?: number } = {}) {
  const lines: string[] = [];
  const log = (line: string) => { lines.push(line); };
  const skill = new InterviewSkill({ providers: new ProviderRegistry(providers), log, ...options });
  const server = createServer(skill, log, SECRET);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (body: string | Uint8Array<ArrayBuffer>) =>
    fetch(base + webhookPath(SECRET), { method: "POST", headers: { "Content-Type": "application/json" }, body });
  const say = async (utterance: string, messageId: number, ids: { session?: string; application?: string } = {}) => {
    const res = await post(JSON.stringify(dialogsRequest(utterance, messageId, ids)));
    if (res.status !== 200) throw new Error(`status ${res.status}`);
    return ((await res.json()) as any).response as { text: string; tts: string; end_session: boolean };
  };
  return {
    base, lines, skill, post, say,
    /** Enters the skill and picks model A; the next message id is 2. */
    enter: async (ids: { session?: string; application?: string } = {}) => {
      await say("", 0, ids);
      return say("Модель А", 1, ids);
    },
    /** The availability check as in the Dialogs documentation: the command is empty. */
    ping: async (ids: { session?: string } = {}) => {
      const body = dialogsRequest("ping", 0, ids);
      body.request.command = "";
      return ((await (await post(JSON.stringify(body))).json()) as any).response.text as string;
    },
    totals: () => skill.ledger.totals(),
    close: () => { server.close(); server.closeAllConnections(); },
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

export async function until(condition: () => boolean, ms = 2_000): Promise<void> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("condition was not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}
