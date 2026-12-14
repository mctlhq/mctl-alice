import { describe, it, expect, beforeAll, afterAll, vi, onTestFinished } from "vitest";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createHttpServer, contentSecurityPolicy, formActionSourceFor, isCorsPath, isLocalOrigin } from "../src/server/http-server.js";
import { VERSION } from "../src/version.js";
import { OAuthStorage } from "../src/storage/oauth-storage.js";

const assetsDir = path.resolve(__dirname, "../public/assets");
const readAsset = (name: string) => fs.readFileSync(path.join(assetsDir, name), "utf8");

describe("CSP, CORS and HTML hardening", () => {
  let server: http.Server;
  let storage: OAuthStorage;
  let base: string;
  const htmlPages = new Map<string, { headers: Headers; body: string }>();

  beforeAll(async () => {
    storage = new OAuthStorage(":memory:");
    server = createHttpServer(0, { publicBaseUrl: "http://localhost", authRequired: false, oauthStorage: storage, enableSampler: false });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;

    const registration = await fetch(base + "/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "probe", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], token_endpoint_auth_method: "none" }),
    });
    const { client_id } = await registration.json() as { client_id: string };
    const consent = "/oauth/authorize?" + new URLSearchParams({
      client_id, redirect_uri: "https://claude.ai/api/mcp/auth_callback", response_type: "code", state: "s",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256",
    });
    for (const page of ["/", "/setup", "/about", "/privacy", "/terms", "/security", "/account", "/auth/cookie", "/auth/callback", consent]) {
      const res = await fetch(base + page, { headers: { Accept: "text/html" } });
      expect(res.status, page).toBe(200);
      expect(res.headers.get("content-type"), page).toContain("text/html");
      htmlPages.set(page.startsWith("/oauth/authorize") ? "consent" : page, { headers: res.headers, body: await res.text() });
    }
    const notFound = await fetch(base + "/no-such-page", { headers: { Accept: "text/html" } });
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get("content-type")).toContain("text/html");
    htmlPages.set("404", { headers: notFound.headers, body: await notFound.text() });

    const now = Date.now();
    storage.saveUser({ id: "alice", yandexUid: "alice", createdAt: now, updatedAt: now });
    storage.saveUserCredentials("alice", { yandexAccessToken: "alice", quasarCookie: "Session_id=alice" });
    storage.saveWebSession("browser-a", "alice", now + 60000);
    storage.saveToken({ accessToken: "at-alice", refreshToken: "rt-alice", userId: "alice", clientId: client_id,
      scope: "iot:view", createdAt: now, expiresAt: now + 3600000 });
    const account = await fetch(base + "/account", { headers: { Cookie: "mctl_session=browser-a" } });
    expect(account.status).toBe(200);
    // The grants table renders only with a connected client.
    htmlPages.set("/account (signed in)", { headers: account.headers, body: await account.text() });
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    storage.close();
  });

  it("sends a CSP without unsafe-inline and frame protection on every HTML page", () => {
    expect(htmlPages.size).toBe(12);
    for (const [page, { headers }] of htmlPages) {
      const csp = headers.get("content-security-policy") || "";
      expect(csp, page).toContain("script-src 'self' https://stats.mctl.ai;");
      expect(csp, page).toContain("connect-src 'self' https://stats.mctl.ai;");
      expect(csp, page).toContain("style-src-attr 'none'");
      expect(csp, page).toContain("frame-ancestors 'none'");
      expect(csp, page).not.toContain("unsafe-inline");
      expect(headers.get("x-frame-options"), page).toBe("DENY");
      expect(headers.get("x-content-type-options"), page).toBe("nosniff");
    }
  });

  it("lets the consent form redirect only to the client's own origin", () => {
    const csp = htmlPages.get("consent")!.headers.get("content-security-policy");
    expect(csp).toMatch(/form-action 'self' https:\/\/claude\.ai$/);
    expect(htmlPages.get("/about")!.headers.get("content-security-policy")).toMatch(/form-action 'self'$/);
  });

  it("serves HTML without inline scripts, event handlers or style attributes", () => {
    for (const [page, { body }] of htmlPages) {
      expect(body.match(/<script(?![^>]*(?:\ssrc=|\stype=["']application\/ld\+json["']))[^>]*>/gi), page).toBeNull();
      expect(body.match(/<[^>]+\son[a-z]+\s*=/gi), page).toBeNull();
      expect(body.match(/<[^>]+\sstyle\s*=/gi), page).toBeNull();
    }
  });

  it("asks for confirmation through data-confirm on destructive account forms", () => {
    const body = htmlPages.get("/account (signed in)")!.body;
    expect(body).toMatch(/<form[^>]*action="\/account\/delete"[^>]*data-confirm="/);
    expect(body).toMatch(/<form[^>]*action="\/account\/disconnect-quasar"[^>]*data-confirm="/);
    expect(readAsset("site.js")).toContain('form.getAttribute("data-confirm")');
  });

  it("defines every page style class the markup and translations use", () => {
    expect(htmlPages.get("/account (signed in)")!.body).toContain('action="/account/revoke-grant"');
    const css = readAsset("pages.css");
    const sources = [...[...htmlPages.values()].map(p => p.body), readAsset("site.js")];
    const used = new Set(sources.flatMap(source => source.match(/\bs-[0-9a-f]{6}\b/g) || []));
    expect(used.size).toBeGreaterThan(20);
    for (const cls of used) expect(css, cls).toContain(`.${cls}.${cls} {`);
    expect(readAsset("site.js")).not.toMatch(/style=\\?"/);
  });

  it("has no theme switch and no platform or platform docs links in the header and footer", () => {
    let checked = 0;
    for (const [page, { body }] of htmlPages) {
      const chrome = [...body.matchAll(/<(header|footer) class="mx-(?:head|foot)">[\s\S]*?<\/\1>/g)].map(m => m[0]);
      if (chrome.length === 0) continue;
      checked++;
      expect(chrome, page).toHaveLength(2);
      expect(body, page).not.toContain("data-mx-theme");
      expect(chrome.join(""), page).not.toMatch(/mctl\.ai\/platform|docs\.mctl\.ai/);
      expect([...chrome[1].matchAll(/<a href="[^"]*">([^<]*)<\/a>/g)].map(m => m[1]), page).toEqual(["GitHub", "Contact", "Privacy"]);
      expect(chrome[1], page).not.toContain("© 2026 MCTL");
    }
    expect(checked).toBeGreaterThan(5);
  });

  it("serves every stylesheet and script the pages reference", async () => {
    const referenced = new Set<string>();
    for (const [page, { body }] of htmlPages) {
      expect(body, page).toContain(`<link rel="stylesheet" href="/assets/pages.css?v=${VERSION}">`);
      // Every suffix is the running version, not merely version-shaped.
      for (const [, v] of body.matchAll(/\?v=([^"&]*)/g)) expect(v, page).toBe(VERSION);
      for (const [, src] of body.matchAll(/(?:href|src)="(\/assets\/[^"]+\.(?:css|js)(?:\?[^"]*)?)"/g)) referenced.add(src);
    }
    expect(referenced.size).toBeGreaterThan(3);
    // The cache-busting suffix follows the package version, never a literal.
    const publicDir = path.resolve(__dirname, "../public");
    const sources = ["../src/server/http-server.ts", ...fs.readdirSync(publicDir).filter(f => f.endsWith(".html")).map(f => `../public/${f}`)];
    expect(sources.length).toBeGreaterThan(1);
    for (const source of sources) {
      expect(fs.readFileSync(path.resolve(__dirname, source), "utf8"), source).not.toMatch(/\?v=\d/);
    }
    for (const asset of referenced) {
      const res = await fetch(base + asset);
      expect(res.status, asset).toBe(200);
      expect(res.headers.get("content-type"), asset).toMatch(asset.includes(".css") ? /text\/css/ : /javascript/);
    }
  });

  it("keeps server and user data out of innerHTML in page scripts", () => {
    for (const name of ["auth-callback.js", "auth-cookie.js", "theme-init.js"]) {
      expect(readAsset(name), name).not.toContain("innerHTML");
    }
    // The only innerHTML in site.js renders the built-in translation table.
    expect(readAsset("site.js").match(/innerHTML/g)).toHaveLength(1);
    expect(readAsset("auth-cookie.js")).toContain('"data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)');
  });

  it("answers CORS preflight with explicit headers on MCP endpoints only", async () => {
    const preflight = await fetch(base + "/mcp", { method: "OPTIONS", headers: { Origin: "http://localhost:6274" } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-headers")).toContain("Mcp-Session-Id");
    expect(preflight.headers.get("access-control-allow-headers")).not.toContain("*");
    expect(preflight.headers.get("access-control-expose-headers")).not.toContain("*");
    expect(preflight.headers.get("access-control-allow-credentials")).toBeNull();

    for (const page of ["/account", "/auth/cookie", "/auth/callback", "consent"]) {
      expect(htmlPages.get(page)!.headers.get("access-control-allow-origin"), page).toBeNull();
    }
    const accountPreflight = await fetch(base + "/account/delete", { method: "OPTIONS", headers: { Origin: "https://example.com" } });
    expect(accountPreflight.status).toBe(405);
    expect(accountPreflight.headers.get("allow")).toBe("GET, POST, HEAD");
    expect(accountPreflight.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("lets only local origins drive a server without auth", async () => {
    for (const [method, path] of [["OPTIONS", "/mcp"], ["POST", "/mcp"], ["GET", "/api/devices"], ["POST", "/messages"]]) {
      const res = await fetch(base + path, { method, headers: { Origin: "https://evil.example" } });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.headers.get("access-control-allow-origin"), path).toBeNull();
    }
    for (const origin of ["http://localhost:6274", "http://127.0.0.1:3000", "http://[::1]:8080", "http://localhost"]) {
      expect(isLocalOrigin(origin, "http://localhost"), origin).toBe(true);
    }
    for (const origin of ["https://evil.example", "http://localhost.evil.example", "null", "not a url"]) {
      expect(isLocalOrigin(origin, "http://localhost"), origin).toBe(false);
    }
    expect(isLocalOrigin(undefined, "http://localhost")).toBe(true);
    expect(isLocalOrigin("https://alice.example", "https://alice.example")).toBe(true);
  });

  it("refuses cross-site credential writes on a server without auth", async () => {
    for (const path of ["/auth/save-token", "/auth/save-cookie"]) {
      // A text/plain form needs no preflight and parses as JSON on the server.
      const crossSite = await fetch(base + path, { method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "text/plain" }, body: '{"token":"attacker","x":"="}' });
      expect(crossSite.status, path).toBe(403);
      // A plain curl from the LAN carries no Origin and must not write either.
      const originless = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"token":"attacker"}' });
      expect(originless.status, path).toBe(403);
      const local = await fetch(base + path, { method: "POST", headers: { Origin: "http://localhost", "Content-Type": "application/json" }, body: "{}" });
      expect(local.status, path).not.toBe(403);
    }
  });

  it("takes a token only through a sign-in this browser started", async () => {
    // The callback page posts whatever #access_token it was opened with, from
    // this server's own origin, so the Origin check alone cannot tell the
    // operator's sign-in from a page that opened /auth/callback#access_token=...
    // Yandex is answered locally: the accepted request goes on to validate
    // the token, and that must not leave the machine.
    const realFetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      String(input instanceof Request ? input.url : input).startsWith(base) ? realFetch(input, init) : new Response("{}", { status: 401 }));
    onTestFinished(() => spy.mockRestore());
    const save = (state?: string, cookie?: string) => fetch(base + "/auth/save-token", {
      method: "POST",
      headers: { Origin: "http://localhost", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ token: "attacker", state }),
    });
    expect((await save()).status).toBe(403);
    expect((await save("made-up")).status).toBe(403);
    const login = await fetch(base + "/auth/login", { redirect: "manual" });
    const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    expect(login.headers.get("set-cookie")).not.toContain("Secure");
    // Another browser's sign-in does not count either.
    expect((await save(state, "mctl_login=someone-else")).status).toBe(403);
    expect((await save(state, cookie)).status).not.toBe(403);
    // And a transaction is spent once.
    expect((await save(state, cookie)).status).toBe(403);
  });

  it("keeps CORS open to any origin on a hosted server", async () => {
    const hostedStorage = new OAuthStorage(":memory:");
    const hosted = createHttpServer(0, { publicBaseUrl: "http://localhost", authRequired: true, oauthStorage: hostedStorage, enableSampler: false });
    await new Promise<void>(resolve => hosted.listen(0, "127.0.0.1", resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${(hosted.address() as import("node:net").AddressInfo).port}/mcp`, { method: "OPTIONS", headers: { Origin: "https://claude.ai" } });
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
    } finally {
      hosted.closeAllConnections();
      await new Promise<void>(resolve => hosted.close(() => resolve()));
      hostedStorage.close();
    }
  });

  it("classifies CORS paths", () => {
    for (const p of ["/mcp", "/sse", "/messages", "/mcp/messages", "/oauth/token", "/oauth/register", "/.well-known/oauth-authorization-server", "/api/devices"]) {
      expect(isCorsPath(p), p).toBe(true);
    }
    for (const p of ["/account", "/account/delete", "/auth/save-token", "/auth/cookie", "/oauth/authorize", "/about"]) {
      expect(isCorsPath(p), p).toBe(false);
    }
  });

  it("derives a form-action source only from a plain origin or safe scheme", () => {
    expect(formActionSourceFor("https://claude.ai/api/mcp/auth_callback")).toBe("https://claude.ai");
    expect(formActionSourceFor("http://localhost:6274/oauth/callback")).toBe("http://localhost:6274");
    expect(formActionSourceFor("cursor://anysphere.cursor-retrieval/oauth/callback")).toBe("cursor:");
    for (const unsafe of ["javascript:alert(1)", "data:text/html,x", "not a url", ""]) {
      expect(formActionSourceFor(unsafe), unsafe).toBeUndefined();
    }
    expect(contentSecurityPolicy(formActionSourceFor("javascript:alert(1)"))).toMatch(/form-action 'self'$/);
  });

  // /setup is the canonical answer to the "алиса mcp" / "подключить алису к ..." intent
  // (mctl-alice#174, D2 of .github#349). The served Russian HTML and the RU dictionary in
  // site.js must say the same thing: site.js rewrites the title, description and these
  // blocks at runtime, so a drift shows search engines a different page than the server sent.
  describe("/setup intent copy", () => {
    const SETUP_TITLE = "Как подключить Алису к ChatGPT и Claude через MCP | mctl-alice";
    const SETUP_DESCRIPTION = "Пошагово: добавьте MCP-адрес в ChatGPT или Claude, войдите через Яндекс ID, выберите разрешения и проверьте список устройств «Дома с Алисой».";
    const SETUP_H1 = "Как подключить Алису и Яндекс Станцию к ChatGPT или Claude";
    const SETUP_ANCHOR = "Как подключить Алису к ChatGPT или Claude: пошаговая инструкция →";

    const ruDict = (key: string): string => {
      const ru = readAsset("site.js").match(/ru:\s*\{([\s\S]*?)\n\s*\},/)![1];
      const literal = ru.match(new RegExp(`^\\s{6}${key}: ("(?:[^"\\\\]|\\\\.)*"),?$`, "m"));
      expect(literal, key).not.toBeNull();
      return JSON.parse(literal![1]) as string;
    };
    const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const setupBody = () => htmlPages.get("/setup")!.body;
    const inner = (body: string, key: string, tag: string) => {
      const m = body.match(new RegExp(`<${tag}[^>]*data-i18n(?:-html)?="${key}"[^>]*>([\\s\\S]*?)</${tag}>`));
      expect(m, key).not.toBeNull();
      return m![1];
    };

    it("serves the approved title, H1, description and a single self-canonical", () => {
      const body = setupBody();
      expect(decode(body.match(/<title>([^<]*)<\/title>/)![1])).toBe(SETUP_TITLE);
      expect(inner(body, "setup_page_h1", "h1")).toBe(SETUP_H1);
      expect(decode(body.match(/<meta name="description" content="([^"]*)"/)![1])).toBe(SETUP_DESCRIPTION);
      expect(body.match(/rel="canonical"/g)).toHaveLength(1);
      expect(body).toContain('<link rel="canonical" href="http://localhost/setup">');
    });

    it("serves the same text that site.js applies for Russian", () => {
      const body = setupBody();
      expect(ruDict("setup_page_title")).toBe(SETUP_TITLE);
      expect(ruDict("setup_page_description")).toBe(SETUP_DESCRIPTION);
      for (const [key, tag] of [
        ["setup_page_h1", "h1"], ["setup_page_lead", "p"], ["setup_tested_list", "ul"],
        ["setup_voice_faq_desc", "p"], ["setup_other_desc", "p"],
        ["setup_prerequisites_desc", "p"],
      ]) {
        expect(inner(body, key, tag).trim(), key).toBe(ruDict(key));
      }
    });

    it("lists only verified clients as tested, ChatGPT through Plugins", () => {
      const tested = inner(setupBody(), "setup_tested_list", "ul");
      expect(tested).toContain("chatgpt.com/plugins");
      expect(tested).toContain("Add custom connector");
      expect(tested).not.toMatch(/Cursor|Claude Code|ограничено/);
      expect(inner(setupBody(), "setup_voice_faq_desc", "p")).not.toContain("Cursor");
      expect(inner(setupBody(), "setup_voice_faq_desc", "p")).toContain("Quasar");
      expect(inner(setupBody(), "setup_other_desc", "p")).toContain("не проверяли");
    });

    it("lists Codex as tested, with commands that carry this server's MCP URL", () => {
      const body = setupBody();
      expect(inner(body, "setup_tested_list", "ul")).toContain("<strong>Codex</strong>");
      const section = body.slice(body.indexOf('id="setup-tested"'), body.indexOf('id="setup-voice-faq"'));
      expect(section).toContain('codex mcp add alice --url <span class="mcp-url-slot">http://localhost/mcp</span>');
      expect(section).toContain("codex mcp login alice");
      expect(inner(body, "setup_prerequisites_desc", "p")).toContain("Codex");
      expect(inner(body, "setup_other_desc", "p")).not.toContain("Codex");
    });

    it("claims nothing official in the head, H1 or intro", () => {
      const body = setupBody();
      const head = body.slice(0, body.indexOf("</head>"));
      expect(head).not.toMatch(/официальн/i);
      expect(inner(body, "setup_page_h1", "h1")).not.toMatch(/официальн/i);
      expect(inner(body, "setup_page_lead", "p")).not.toMatch(/официальн/i);
      expect(inner(body, "setup_page_lead", "p")).toMatch(/^mctl-alice — независимый MCP-сервер/);
    });

    it("links / to /setup with the descriptive anchor", () => {
      expect(htmlPages.get("/")!.body).toContain(`<a href="/setup" data-i18n="setup_more_link">${SETUP_ANCHOR}</a>`);
      expect(ruDict("setup_more_link")).toBe(SETUP_ANCHOR);
    });
  });

  it("restricts analytics tracking to public informational pages and excludes auth and session pages", () => {
    const publicPages = ["/", "/setup", "/about", "/privacy", "/terms", "/security", "404"];
    const sensitivePages = ["/account", "/account (signed in)", "/auth/cookie", "/auth/callback", "consent"];

    for (const page of publicPages) {
      const body = htmlPages.get(page)?.body;
      expect(body, page).toBeDefined();
      expect(body, page).toContain("https://stats.mctl.ai/insights.js");
      expect(body, page).toContain('data-website-id="b1a11ce0-8b07-4d27-98e6-0b611eeaa707"');
    }

    for (const page of sensitivePages) {
      const body = htmlPages.get(page)?.body;
      expect(body, page).toBeDefined();
      expect(body, page).not.toContain("https://stats.mctl.ai/insights.js");
      expect(body, page).not.toContain("b1a11ce0-8b07-4d27-98e6-0b611eeaa707");
    }
  });
});
