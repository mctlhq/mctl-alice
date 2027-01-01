import { it, expect, vi } from "vitest";
import { createHttpServer, confirmedGuideSource } from "../src/server/http-server.js";
import { OAuthStorage } from "../src/storage/oauth-storage.js";
import { TelemetryStorage } from "../src/storage/telemetry-storage.js";
import { guideSteps, guideStorageErrors } from "../src/metrics.js";

it.each([false, true])("counts opted-in steps and signed-out OAuth starts (two-phase %s)", { timeout: 15000 }, async twoPhase => {
  const origin = "https://alice.mctl.ai";
  const oauthStorage = new OAuthStorage(":memory:");
  const storage = new TelemetryStorage(":memory:");
  const server = createHttpServer(0, { publicBaseUrl: origin, authRequired: true, clientSecret: "fixture", oauthStorage, storage, enableSampler: false });
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port;
    const grant = async () => {
      const response = await fetch(base + "/guide-event", {
        method: "POST", headers: { origin, "X-Guide-Step": "grant", "X-Guide-Source": "ru-google" },
      });
      expect(response.status).toBe(204);
      return "__Host-alice_guide_v2=ru-google." + response.headers.get("x-guide-grant");
    };
    const cookie = await grant();
    const count = (step: string) => guideSteps.get({ source: "ru-google", step });
    const flow = crypto.randomUUID();
    let account = "browser";
    const log = (step: string, consent = cookie, from = origin) => fetch(base + (step === "status" ? "/guide-status" : "/guide-event"), {
      method: "POST", headers: { cookie: consent, origin: from, "X-Guide-Step": step, "X-Guide-Flow": flow, "X-Guide-Account": account },
    });
    const html = await (await fetch(base + "/ru/setup", { headers: { accept: "text/html" } })).text();
    for (const id of ["setup-chatgpt", "setup-claude", "setup-check"]) {
      expect(html).toContain('href="#' + id + '"');
      expect(html).toContain('id="' + id + '"');
    }
    expect(html).toContain('data-consent-version="2"');
    expect(html).toContain('id="guide-withdraw-reminder"');
    const legacy = "__Host-alice_guide=ru-google";
    const stopped = cookie + "; __Host-alice_guide_stop=1";
    expect((await log("copy", stopped)).status).toBe(403);
    const copy = count("copy");
    expect((await log("copy", legacy)).status).toBe(403);
    expect((await log("copy", "")).status).toBe(403);
    await log("copy", cookie, "https://other.example");
    await log("copy", cookie, "null");
    expect((await log("untrusted")).status).toBe(400);
    const bodyLookup = vi.spyOn(oauthStorage, "getBrowserTransaction");
    expect((await fetch(base + "/guide-event", {
      method: "POST", headers: { cookie, origin, "X-Guide-Step": "copy" }, body: "unexpected",
    })).status).toBe(400);
    expect(bodyLookup).not.toHaveBeenCalled();
    bodyLookup.mockRestore();
    expect(count("copy")).toBe(copy);
    expect(count("untrusted")).toBe(0);
    expect((await log("copy", "__Host-alice_guide_v2=ru-google")).status).toBe(403);
    expect((await log("copy")).status).toBe(204);
    expect(count("copy")).toBe(copy + 1);
    const retired = await grant();
    for (const target of ["none", retired.split(".")[1]]) {
      const response = await fetch(base + "/guide-event", {
        method: "POST", headers: { origin, cookie, "X-Guide-Step": "withdraw", "X-Guide-Grant": target },
      });
      expect(response.status).toBe(204);
      expect((await log("view")).status).toBe(204);
    }
    const pendingCookie = "__Host-alice_guide_pending=" + (await grant()).split(".")[1];
    const withdrawal = await log("withdraw", pendingCookie);
    for (const step of ["view", "copy", "manual_copy", "login_confirm"]) {
      expect((await log(step, retired)).status).toBe(403);
    }
    expect(withdrawal.headers.get("x-guide-withdrawal")).toBe("browser");
    expect(withdrawal.headers.has("set-cookie")).toBe(false);
    const manual = count("manual_copy");
    await log("manual_copy");
    expect(count("manual_copy")).toBe(manual + 1);
    const oauth = count("oauth_start");
    const url = base + "/oauth/authorize?" + new URLSearchParams({
      client_id: "test", redirect_uri: "https://example.org/cb", response_type: "code",
      code_challenge_method: "S256", code_challenge: Buffer.alloc(32, 1).toString("base64url"),
    });
    const opts = { headers: { cookie, origin, "X-Guide-Login": "start" }, method: "POST", redirect: "manual" } as const;
    const browser = { headers: { cookie, accept: "text/html" }, redirect: "manual" } as const;
    let lastAction = "";
    const login = async (address: string, options: RequestInit, delayed = false) => {
      const target = encodeURIComponent(address.slice(base.length));
      const page = await fetch(base + "/auth/login?return_to=" + target, browser);
      const id = (await page.text()).match(/data-flow="([^"]+)"/)![1];
      lastAction = base + "/auth/login?guide_submit=1&guide_flow=" + id + "&return_to=" + target;
      const response = await fetch(lastAction, options);
      if (response.headers.get("content-type") === "application/json") {
        const { receipt } = await response.clone().json();
        if (receipt) {
          const confirm = () => fetch(base + "/guide-event", {
            method: "POST", headers: { cookie, origin, "X-Guide-Step": "login_confirm", "X-Guide-Flow": receipt },
          });
          const before = count("oauth_start");
          await new Promise(resolve => setImmediate(resolve));
          expect(count("oauth_start")).toBe(before);
          if (delayed) await new Promise(resolve => setTimeout(resolve, 550));
          expect((await confirm()).status).toBe(delayed ? 403 : 204);
          expect((await confirm()).status).toBe(403);
        }
      }
      return response;
    };
    const redirect = await fetch(url, browser);
    const entry = base + redirect.headers.get("location");
    const labelOnly = await fetch(entry, {
      ...browser, headers: { ...browser.headers, cookie: "__Host-alice_guide_v2=ru-google" },
    });
    expect(labelOnly.status).toBe(302);
    const check = await fetch(entry, browser);
    expect(await check.text()).toContain("/assets/guide-login.js");
    expect((await fetch(entry + "&skip_guide=1", browser)).status).toBe(302);
    expect(count("oauth_start")).toBe(oauth);
    await login(url, opts);
    expect(count("oauth_start")).toBe(oauth);
    oauthStorage.saveClient({ clientId: "test", clientName: "Example", clientSecret: "",
      redirectUris: ["https://example.org/cb"], createdAt: Date.now() });
    await login(url.replace("example.org", "other.example"), opts);
    await login(url.replace("S256", "plain"), opts);
    await login(url.replace(/code_challenge=[^&]+/, "code_challenge=" + "a".repeat(43)), opts);
    await login(url + "&resource=invalid", opts);
    await login(url + "&scope=invalid", opts);
    for (const duplicate of [
      "code_challenge_method=plain", "code_challenge=bad", "client_id=other",
      "redirect_uri=https%3A%2F%2Fexample.org%2Fother", "response_type=token",
      "scope=iot:view&scope=unknown", "state=first&state=second",
    ]) {
      await login(url + "&" + duplicate, opts);
      expect(count("oauth_start"), duplicate).toBe(oauth);
    }
    await login(url, { headers: { cookie: legacy }, redirect: "manual" });
    await login(url, { redirect: "manual" });
    expect(count("oauth_start")).toBe(oauth);
    expect((await login(url, { ...opts, headers: { ...opts.headers, origin: "https://example.org" } })).status).toBe(302);
    expect(count("oauth_start")).toBe(oauth);
    const failures = count("oauth_lookup_error");
    const lookup = vi.spyOn(oauthStorage, "getClient").mockImplementationOnce(() => { throw Error("offline"); });
    const unavailable = await login(url, opts);
    lookup.mockRestore();
    expect(unavailable.status).toBe(200);
    expect(count("oauth_lookup_error")).toBe(failures + 1);
    expect(count("oauth_start")).toBe(oauth);
    const stalled = vi.spyOn(oauthStorage, "getClient").mockImplementationOnce(() => new Promise(() => {}) as never);
    const timedOut = await login(url, opts);
    stalled.mockRestore();
    expect(timedOut.status).toBe(200);
    expect(count("oauth_lookup_error")).toBe(failures + 2);
    expect(count("oauth_start")).toBe(oauth);
    await login(url, { ...opts, headers: { ...opts.headers, cookie: stopped } });
    expect(count("oauth_start")).toBe(oauth);
    await login(url, { ...opts, headers: { cookie, origin } });
    expect(count("oauth_start")).toBe(oauth);
    await login(url, opts, true);
    expect(count("oauth_start")).toBe(oauth);
    const operation = { operation: "consume_form" };
    const errors = guideStorageErrors.get(operation);
    const busyForm = vi.spyOn(oauthStorage, "consumeGuideForm");
    for (let attempt = 0; attempt < 3; attempt++) busyForm.mockImplementationOnce(() => { throw Error("busy"); });
    expect((await login(url, opts)).status).toBe(200);
    busyForm.mockRestore();
    expect(guideStorageErrors.get(operation)).toBe(errors + 1);
    expect(count("oauth_lookup_error")).toBe(failures + 3);
    expect(count("oauth_start")).toBe(oauth);
    const consume = oauthStorage.consumeGuideForm.bind(oauthStorage);
    const lost = vi.spyOn(oauthStorage, "consumeGuideForm").mockImplementationOnce(id => {
      consume(id);
      throw Error("lost commit acknowledgement");
    });
    expect((await login(url, opts)).status).toBe(200);
    lost.mockRestore();
    expect(count("oauth_lookup_error")).toBe(failures + 4);
    Object.assign(oauthStorage, { consumeGuideForm: undefined });
    expect((await login(url, opts)).status).toBe(200);
    Object.assign(oauthStorage, { consumeGuideForm: consume });
    expect(guideStorageErrors.get(operation)).toBe(errors + 3);
    expect(count("oauth_start")).toBe(oauth);
    const saturated = vi.spyOn(oauthStorage, "consumeGuideForm").mockImplementationOnce(() => { throw Error("busy"); });
    const result = await login(url, opts);
    expect(saturated.mock.calls[0]).toEqual(saturated.mock.calls[1]);
    saturated.mockRestore();
    expect(new URL((await result.json()).url).origin).toBe("https://oauth.yandex.ru");
    expect(result.status).toBe(200);
    const saved = vi.spyOn(oauthStorage, "saveBrowserTransaction");
    expect((await fetch(lastAction, opts)).status).toBe(200);
    const replay = saved.mock.calls.find(([key]) => key.startsWith("login:"));
    expect(replay).toBeDefined();
    expect(replay![1]).not.toContain("ru-google");
    saved.mockClear();
    const busyReplay = vi.spyOn(oauthStorage, "consumeGuideForm").mockImplementation(() => { throw Error("busy"); });
    expect((await fetch(lastAction, opts)).status).toBe(200);
    const retry = saved.mock.calls.find(([key]) => key.startsWith("login:"));
    expect(retry).toBeDefined();
    expect(retry![1]).not.toContain("ru-google");
    busyReplay.mockRestore();
    saved.mockRestore();
    expect(count("oauth_start")).toBe(oauth + 1);
    expect((await log("registration")).status).toBe(403);
    const user = { id: "fixture", yandexUid: "fixture", createdAt: 1, updatedAt: 1 };
    expect(oauthStorage.insertNewUser(user)).toBe(true);
    expect(oauthStorage.insertNewUser(user)).toBe(false);
    const expires = Date.now() + 30000;
    oauthStorage.saveWebSession("fixture-session", user.id, expires);
    oauthStorage.saveBrowserTransaction("guide-registration:fixture-session", JSON.stringify({
      userId: user.id, createdAt: 1, flow, expires, guide: "ru-google", grantId: cookie.split(".")[1],
    }), expires);
    const session = "; mctl_session=fixture-session";
    await login(url, { ...opts, headers: { ...opts.headers, cookie: cookie + session } });
    expect(count("oauth_start")).toBe(oauth + 1);
    expect((await log("registration", stopped + session)).status).toBe(403);
    expect((await fetch(base + "/guide-event", {
      method: "POST", headers: { origin, cookie: cookie + session, "X-Guide-Step": "registration", "X-Guide-Flow": crypto.randomUUID() },
    })).status).toBe(403);
    const busy = vi.spyOn(oauthStorage, "getBrowserTransaction").mockImplementationOnce(() => { throw Error("busy"); });
    expect((await log("registration", cookie + session)).status).toBe(503);
    busy.mockRestore();
    let resume!: () => void;
    const delayed = vi.spyOn(oauthStorage, "getWebSession").mockImplementationOnce(() =>
      new Promise(resolve => { resume = () => resolve({ userId: user.id }); }) as never);
    expect((await log("registration", cookie + session)).status).toBe(503);
    resume();
    delayed.mockRestore();
    await new Promise(resolve => setImmediate(resolve));
    expect(oauthStorage["db"].prepare("SELECT guide_source FROM users").get()).toEqual({ guide_source: null });
    const write = oauthStorage.attributeRegistration;
    Object.assign(oauthStorage, { attributeRegistration: undefined });
    expect((await log("registration", cookie + session)).status).toBe(503);
    Object.assign(oauthStorage, { attributeRegistration: write });
    const contention = vi.spyOn(oauthStorage, "attributeRegistration").mockReturnValueOnce(false);
    expect((await log("registration", cookie + session)).status).toBe(409);
    contention.mockRestore();
    if (twoPhase) {
      const prepare = vi.fn(async (_id: string, _created: number, _until: number, _expires: number) => true);
      Object.assign(oauthStorage, { prepareRegistration: prepare });
      expect((await log("registration", cookie + session)).status).toBe(202);
      expect(prepare.mock.calls[0][3]).toBe(expires);
      expect(prepare.mock.calls[0][2]).toBeLessThan(expires);
      expect(oauthStorage["db"].prepare("SELECT guide_source FROM users").get()).toEqual({ guide_source: null });
    } else {
      expect((await log("registration_confirm", cookie + session)).status).toBe(400);
    }
    const attached = await log(twoPhase ? "registration_confirm" : "registration", cookie + session);
    expect(attached.status).toBe(204);
    expect(attached.headers.has("set-cookie")).toBe(false);
    expect((await log("registration", cookie + session)).status).toBe(403);
    expect(oauthStorage["db"].prepare("SELECT guide_source FROM users").get()).toEqual({ guide_source: "ru-google" });
    expect((await log("status", session.slice(2), "https://example.org")).status).toBe(403);
    oauthStorage.saveWebSession("missing-account", "deleted", expires);
    expect(oauthStorage.guideStatus("missing-account")).toBe("signed-out");
    account = (await log("status", "mctl_session=missing-account")).headers.get("x-guide-account")!;
    const missing = await log("withdraw", "mctl_session=missing-account");
    expect(missing.headers.get("x-guide-withdrawal")).toBe("browser");
    const readStatus = oauthStorage.guideStatus;
    Object.assign(oauthStorage, { guideStatus: undefined });
    expect((await log("status", session.slice(2))).status).toBe(503);
    expect((await log("status", "")).headers.get("x-guide-status")).toBe("signed-out");
    Object.assign(oauthStorage, { guideStatus: readStatus });
    const active = await log("status", session.slice(2));
    expect(active.headers.get("cache-control")).toContain("no-store");
    expect(active.headers.get("x-guide-status")).toBe("active");
    account = active.headers.get("x-guide-account")!;
    expect(account).not.toContain("fixture-session");
    oauthStorage.saveUser({ ...user, id: "other", yandexUid: "other" });
    oauthStorage.saveWebSession("other-session", "other", expires);
    expect((await log("withdraw", "mctl_session=other-session")).status).toBe(409);
    expect(oauthStorage.guideStatus("other-session")).toBe("none");
    expect(oauthStorage.guideStatus("fixture-session")).toBe("active");
    const blockedDelete = vi.spyOn(oauthStorage, "deleteBrowserTransaction").mockImplementationOnce(() => { throw Error("locked"); });
    expect((await log("withdraw", cookie + session)).status).toBe(503);
    blockedDelete.mockRestore();
    expect(oauthStorage.guideStatus("fixture-session")).toBe("revoked");
    const removal = await log("withdraw", session.slice(2));
    expect((await log("status", session.slice(2))).headers.get("x-guide-status")).toBe("revoked");
    expect(removal.status).toBe(204);
    expect(removal.headers.get("x-guide-withdrawal")).toBe("account");
    expect(removal.headers.has("set-cookie")).toBe(false);
    expect(oauthStorage.attributeRegistration(user.id, 1, "ru-google", Date.now() + 500)).toBe(false);
    expect(oauthStorage["db"].prepare("SELECT guide_source FROM users").get()).toEqual({ guide_source: null });
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    oauthStorage.close();
    storage.close();
  }
});

it("registration requires both fresh browser confirmation and matching current consent", () => {
  const cookie = "__Host-alice_guide_v2=ru-google";
  expect(confirmedGuideSource(undefined, cookie)).toBeUndefined();
  expect(confirmedGuideSource("ru-google", undefined)).toBeUndefined();
  expect(confirmedGuideSource("en-other", cookie)).toBeUndefined();
  expect(confirmedGuideSource("ru-google", cookie + "; __Host-alice_guide_stop=1")).toBeUndefined();
  expect(confirmedGuideSource("ru-google", cookie)).toBe("ru-google");
});

it("reserves no source until a fresh browser receipt and rejects stale claims", async () => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");

  const query = vi.fn(async (_sql: string, _args: unknown[]) => ({ rowCount: 1 }));
  const store = Object.assign(Object.create(PostgresStorage.prototype), {
    guideQuery: query,
  });
  const until = Date.now() + 500;
  expect(await store.prepareRegistration("fixture", 1, until, until + 300)).toBe(true);
  expect(query.mock.calls[0][1]).toEqual(["fixture", 1, until, until + 300]);
  expect(query.mock.calls[0][0]).not.toContain("SET guide_source");
  const claim = (connected: boolean, deadline = until) =>
    store.attributeRegistration("fixture", 1, "ru-google", deadline, () => connected);
  expect(await claim(false)).toBe(false);
  expect(await claim(true, 0)).toBe(false);
  expect(query).toHaveBeenCalledTimes(1);
  expect(await claim(true)).toBe(true);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("guide_pending_until > clock_timestamp()"),
    ["ru-google", "fixture", 1, until], until, false, expect.any(Function));
});

it.each(["BEGIN READ ONLY", "SELECT set_config", "ROLLBACK", "COMMIT"])("discards a connection stalled at %s", async stage => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  const client = {
    query: vi.fn(async ({ text }: { text: string }) =>
      text.startsWith(stage) ? new Promise(() => {}) : { rows: [] }),
    release: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  };
  const store = Object.assign(Object.create(PostgresStorage.prototype), {
    ready: async () => {}, pool: { connect: async () => client },
  });
  await expect(store.guideQuery("SELECT 1", [], Date.now() + 60, stage !== "COMMIT")).rejects.toThrow("deadline");
  expect(client.query.mock.calls.at(-1)?.[0].text.startsWith(stage)).toBe(true);
  expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
});

it("bounds optional PostgreSQL status, session, withdrawal and transaction queries", async () => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  const guideQuery = vi.fn(async (_sql: string, _values: unknown[], _deadline: number, _readOnly: boolean) => ({ rows: [] }));
  const store = Object.assign(Object.create(PostgresStorage.prototype), { guideQuery });
  const start = Date.now();
  await store.guideStatus("fixture");
  await store.getWebSession("fixture", start + 200);
  await store.getBrowserTransaction("guide-registration:fixture");
  await store.deleteBrowserTransaction("guide-registration:fixture");
  await store.revokeGuideAttribution("fixture");
  expect(guideQuery.mock.calls.map(call => call[3])).toEqual([true, true, true, false, false]);
  for (const [, , deadline] of guideQuery.mock.calls.slice(0, 4)) {
    expect(deadline).toBeGreaterThan(start);
    expect(deadline).toBeLessThanOrEqual(Date.now() + 200);
  }
});

it.each(["script", "fallback", "throttled"])("uses one login slot for a guided sign-in (%s)", async mode => {
  const origin = "https://alice.mctl.ai";
  const oauthStorage = new OAuthStorage(":memory:");
  const storage = new TelemetryStorage(":memory:");
  const server = createHttpServer(0, { publicBaseUrl: origin, authRequired: true, clientSecret: "fixture",
    rateLimits: { login: 1, guide: 1 }, oauthStorage, storage, enableSampler: false });
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port;
    const grant = await fetch(base + "/guide-event", {
      method: "POST", headers: { origin, "X-Guide-Step": "grant", "X-Guide-Source": "ru-google" },
    });
    const headers = { origin, cookie: "__Host-alice_guide_v2=ru-google." + grant.headers.get("x-guide-grant"), accept: "text/html" };
    const get = (suffix: string) => fetch(base + "/auth/login" + suffix, { headers, redirect: "manual" });
    const check = await get("");
    const html = await check.text();
    expect(html).toContain("/assets/guide-login.js");
    expect(html.indexOf("/assets/guide-login.js")).toBeLessThan(html.indexOf("<a href="));
    expect(html.replace(/<noscript>.*?<\/noscript>/g, "")).not.toContain('http-equiv="refresh"');
    if (mode === "script") {
      const response = await fetch(base + "/auth/login?guide_submit=1&guide_flow=" + crypto.randomUUID(), {
        method: "POST", headers: { ...headers }, redirect: "manual",
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("refresh")).toContain("https://oauth.yandex.ru/");
      // renderAuthPage calls localizePage before sending the HTML. Verify
      // the fallback works even in clients that never execute site.js.
      const rendered = await response.text();
      expect(rendered).toContain('<html lang="en"');
      expect(rendered).toContain("If Yandex ID does not open");
    } else {
      expect((await get(mode === "fallback" ? "?skip_guide=1" : "")).status).toBe(302);
    }
    expect((await get("?skip_guide=1")).status).toBe(429);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    oauthStorage.close();
    storage.close();
  }
});

it("does not queue optional lookups behind a saturated pool", async () => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  const pool = { totalCount: 1, idleCount: 0, waitingCount: 0, options: { max: 1 }, connect: vi.fn() };
  const store = Object.assign(Object.create(PostgresStorage.prototype), { ready: async () => {}, pool });
  await expect(store.guideStatus("fixture")).rejects.toThrow("busy");
  expect(pool.connect).not.toHaveBeenCalled();
});
