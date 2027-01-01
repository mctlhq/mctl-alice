import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import { createHttpServer, guideSource } from "../src/server/http-server.js";
import { OAuthStorage } from "../src/storage/oauth-storage.js";
import { TelemetryStorage } from "../src/storage/telemetry-storage.js";
import { LOCALIZED_PATHS } from "../src/server/localize.js";

const ORIGIN = "https://alice.example.test";
const CYRILLIC = /[А-Яа-яЁё]+/g;

describe("English site with a standalone Russian guide", () => {
  let server: http.Server;
  let storage: OAuthStorage;
  let history: TelemetryStorage;
  let base: string;

  beforeAll(async () => {
    storage = new OAuthStorage(":memory:");
    history = new TelemetryStorage(":memory:");
    server = createHttpServer(0, { publicBaseUrl: ORIGIN, authRequired: false, oauthStorage: storage, storage: history, enableSampler: false });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    storage.close();
    history.close();
  });

  const get = async (p: string, init: RequestInit = {}) => {
    const res = await fetch(base + p, { headers: { Accept: "text/html" }, redirect: "manual", ...init });
    return { res, body: await res.text() };
  };

  it.each(LOCALIZED_PATHS)("%s is one English page with its own head tags", async (p) => {
    const { res, body } = await get(p, { headers: { Accept: "text/html", "Accept-Language": "ru-RU,ru;q=0.9" } });
    expect(res.status).toBe(200);
    expect(body).toContain('<html lang="en"');
    expect(body).toContain(`<link rel="canonical" href="${ORIGIN}${p}">`);
    if (p !== "/setup") expect(body).not.toContain("hreflang");
    expect(body).not.toContain("lang-switcher");
    expect(body.match(CYRILLIC) ?? []).toEqual([]);
  });

  it.each(["/setup", "/ru/setup"])("%s serves a stable guide with reciprocal alternate links", async (p) => {
    const { res, body } = await get(p, { headers: { Accept: "text/html", "Accept-Language": "en" } });
    expect(res.status).toBe(200);
    expect(body).toContain(`<link rel="canonical" href="${ORIGIN}${p}">`);
    expect(body).toContain(`hreflang="ru" href="${ORIGIN}/ru/setup"`);
    expect(body).toContain(`hreflang="en" href="${ORIGIN}/setup"`);
    expect(body).not.toContain("noindex");
    if (p === "/ru/setup") {
      expect(body).toContain('<html lang="ru"');
      expect(body).toContain("Как подключить Алису и Яндекс Станцию");
      expect(body).toContain("Скопировать");
      expect(body).toContain('href="/setup" hreflang="en"');
    } else expect(body).toContain('href="/ru/setup" hreflang="ru"');
  });

  it.each(["/account", "/auth/cookie", "/auth/callback", "/nope"])("%s has no Russian left either", async (p) => {
    const { body } = await get(p);
    expect(body).toContain('<html lang="en"');
    expect(body.match(CYRILLIC) ?? []).toEqual([]);
  });

  it.each(LOCALIZED_PATHS)("the former English URL of %s moves permanently", async (p) => {
    const { res } = await get((p === "/" ? "/en/" : `/en${p}`) + "?utm_source=x");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe(`${p}?utm_source=x`);
  });

  it("/en moves home; other /en paths are 404 and only reads move", async () => {
    expect((await get("/en")).res.headers.get("location")).toBe("/");
    for (const p of ["/en/nope", "/en/account", "/en/en/setup", "/en/auth/login", "/en//setup", "/en/setup/", "/ru/"]) {
      expect((await get(p)).res.status, p).toBe(404);
    }
    expect((await get("/en", { method: "POST", headers: { Origin: ORIGIN } })).res.status).toBe(404);
  });

  it("links each Russian assistant guide and offers manual MCP URL copying", async () => {
    const { body } = await get("/ru/setup");
    for (const name of ["chatgpt", "claude", "codex"]) {
      expect(body).toContain(`href="#setup-${name}"`);
      expect(body.split(`id="setup-${name}"`)).toHaveLength(2);
    }
    expect(body).toContain('id="copy-help" role="status" hidden');
  });

  it("structured data is English", async () => {
    const { body } = await get("/");
    const ld = [...body.matchAll(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/g)].map((m) => JSON.parse(m[1]));
    expect(JSON.stringify(ld)).toContain("Is it safe to connect smart home through mctl-alice?");
  });
});

describe("optional guide attribution", () => {
  it("accepts only coarse consent labels, never URLs or free text", () => {
    expect(guideSource()).toBeUndefined();
    expect(guideSource("__Host-alice_guide=ru-google")).toBeUndefined();
    expect(guideSource("a=b; __Host-alice_guide_v2=ru-google; other=x")).toBe("ru-google");
    expect(guideSource("__Host-alice_guide_v2=en-unknown")).toBe("en-unknown");
    for (const raw of ["ru-google%20query", "https://google.com", "%", "fr-other", "en-other=foo", "ru-google.short", "en-unknown." + "x".repeat(36)]) {
      expect(guideSource("__Host-alice_guide_v2=" + raw)).toBeUndefined();
    }
  });
});
