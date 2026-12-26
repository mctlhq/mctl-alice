/**
 * Plays the whole scenario over HTTP, from entering the skill to leaving it,
 * and prints every request and reply. With --write it also refreshes
 * examples/full-exchange.json, which the tests compare with the live skill.
 */
import { writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { demoProviders } from "./providers/demo.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { createServer, webhookPath } from "./server.ts";
import { InterviewSkill } from "./skill.ts";

export const SCENARIO = [
  "",
  "Модель А",
  "Как объяснить на собеседовании, почему я сменил профессию?",
  "Другой вариант",
  "Завершить",
];

/** Guards a server that lives only as long as this script. */
const SECRET = "exchange-script-only";

export interface Exchange {
  request: any;
  response: any;
}

/** A request in the Dialogs format with made-up identifiers. */
export function dialogsRequest(utterance: string, messageId: number, ids: { session?: string; application?: string } = {}): any {
  return {
    meta: { locale: "ru-RU", timezone: "Europe/Moscow", client_id: "local-demo/1.0", interfaces: {} },
    session: {
      new: messageId === 0,
      message_id: messageId,
      session_id: ids.session ?? "demo-session-1",
      skill_id: "demo-skill",
      application: { application_id: ids.application ?? "demo-application-1" },
    },
    request: {
      type: "SimpleUtterance",
      command: utterance.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, "").trim(),
      original_utterance: utterance,
      nlu: { tokens: [], entities: [], intents: {} },
    },
    version: "1.0",
  };
}

export async function playScenario(): Promise<Exchange[]> {
  const skill = new InterviewSkill({ providers: new ProviderRegistry(demoProviders()) });
  const server = createServer(skill, () => {}, SECRET);
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${webhookPath(SECRET)}`;
  try {
    const log: Exchange[] = [];
    for (const [i, utterance] of SCENARIO.entries()) {
      const request = dialogsRequest(utterance, i);
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
      if (!res.ok) throw new Error(`the webhook answered ${res.status}`);
      log.push({ request, response: await res.json() });
    }
    return log;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

if (import.meta.main) {
  const log = await playScenario();
  for (const { request, response } of log) {
    console.log(`\nUser:  ${request.request.original_utterance || "(enters the skill)"}`);
    console.log(`Skill: ${response.response.text}${response.response.end_session ? "  [end_session: true]" : ""}`);
  }
  if (process.argv.includes("--write")) {
    await writeFile(new URL("../examples/full-exchange.json", import.meta.url), `${JSON.stringify(log, null, 2)}\n`);
    console.log("\nexamples/full-exchange.json updated");
  } else {
    console.log("\nFull JSON: examples/full-exchange.json");
  }
}
