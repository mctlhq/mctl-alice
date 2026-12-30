import { it, expect } from "vitest";
import { createHttpServer } from "../src/server/http-server.js";
import { OAuthStorage } from "../src/storage/oauth-storage.js";
import { TelemetryStorage } from "../src/storage/telemetry-storage.js";
import { guideSteps } from "../src/metrics.js";

it("counts only opted-in same-origin steps and signed-out OAuth starts", async () => {
  const origin = "https://alice.mctl.ai";
  const oauthStorage = new OAuthStorage(":memory:");
  const storage = new TelemetryStorage(":memory:");
  const server = createHttpServer(0, { publicBaseUrl: origin, authRequired: true, oauthStorage, storage, enableSampler: false });
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port;
    const cookie = "__Host-alice_guide=ru-google";
    const count = (step: string) => guideSteps.get({ source: "ru-google", step });
    const log = (step: string, consent = cookie, from = origin) => fetch(base + "/guide-event", {
      method: "POST", headers: { cookie: consent, origin: from, "X-Guide-Step": step },
    });
    const html = await (await fetch(base + "/ru/setup", { headers: { accept: "text/html" } })).text();
    for (const id of ["setup-chatgpt", "setup-claude", "setup-check"]) {
      expect(html).toContain('href="#' + id + '"');
      expect(html).toContain('id="' + id + '"');
    }
    const copy = count("copy");
    await log("copy", "");
    await log("copy", cookie, "https://other.example");
    await log("untrusted");
    expect(count("copy")).toBe(copy);
    expect(count("untrusted")).toBe(0);
    expect((await log("copy")).status).toBe(204);
    expect(count("copy")).toBe(copy + 1);
    const oauth = count("oauth_start");
    const url = base + "/oauth/authorize?client_id=test&redirect_uri=https%3A%2F%2Fexample.org";
    await fetch(url, { redirect: "manual" });
    expect(count("oauth_start")).toBe(oauth);
    const result = await fetch(url, { headers: { cookie }, redirect: "manual" });
    expect(result.headers.get("location")).toMatch(/^\/auth\/login/);
    expect(count("oauth_start")).toBe(oauth + 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    oauthStorage.close();
    storage.close();
  }
});
