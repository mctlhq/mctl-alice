import type { AddressInfo } from "node:net";
import { DEMO_MODES, demoProviders, type DemoMode } from "./providers/demo.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { createServer, WEBHOOK_PATH } from "./server.ts";
import { InterviewSkill } from "./skill.ts";

function mode(name: string): DemoMode {
  const value = process.env[name] ?? "ok";
  if (!(DEMO_MODES as readonly string[]).includes(value)) throw new Error(`${name} must be one of: ${DEMO_MODES.join(", ")}`);
  return value as DemoMode;
}

const port = Number(process.env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error("PORT must be a port number");

const log = (line: string) => console.log(line);
const skill = new InterviewSkill({
  providers: new ProviderRegistry(demoProviders({ a: mode("DEMO_MODEL_A"), b: mode("DEMO_MODEL_B") })),
  log,
});
const server = createServer(skill, log);
server.on("error", (error: NodeJS.ErrnoException) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${port} is busy; set PORT to another one.` : error);
  process.exitCode = 1;
});
// Loopback only: the stand has no authentication and must not be reachable from outside.
server.listen(port, "127.0.0.1", () => {
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  console.log([
    "Voice demo stand (simulated providers, no network calls)",
    `  Simulator:    ${base}/?lang=ru`,
    `  Pilot page:   ${base}/pilot?v=a&lang=ru   ${base}/pilot?v=b&lang=ru`,
    `  Report:       ${base}/report?lang=ru`,
    `  Counters:     ${base}/stats`,
    `  Webhook:      POST ${base}${WEBHOOK_PATH}`,
  ].join("\n"));
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => { server.close(); server.closeAllConnections(); });
}
