import { it, expect, vi } from "vitest";
import { createHttpServer, confirmedGuideSource } from "../src/server/http-server.js";
import { OAuthStorage } from "../src/storage/oauth-storage.js";
import { TelemetryStorage } from "../src/storage/telemetry-storage.js";
import { guideSteps } from "../src/metrics.js";

it("counts only opted-in same-origin steps and signed-out OAuth starts", async () => {
  const origin = "https://alice.mctl.ai";
  const oauthStorage = new OAuthStorage(":memory:");
  const storage = new TelemetryStorage(":memory:");
  const server = createHttpServer(0, { publicBaseUrl: origin, authRequired: true, clientSecret: "fixture", oauthStorage, storage, enableSampler: false });
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port;
    const cookie = "__Host-alice_guide_v2=ru-google";
    const count = (step: string) => guideSteps.get({ source: "ru-google", step });
    const flow = crypto.randomUUID();
    const log = (step: string, consent = cookie, from = origin) => fetch(base + "/guide-event", {
      method: "POST", headers: { cookie: consent, origin: from, "X-Guide-Step": step, "X-Guide-Flow": flow },
    });
    const html = await (await fetch(base + "/ru/setup", { headers: { accept: "text/html" } })).text();
    for (const id of ["setup-chatgpt", "setup-claude", "setup-check"]) {
      expect(html).toContain('href="#' + id + '"');
      expect(html).toContain('id="' + id + '"');
    }
    expect(html).toContain('data-consent-version="2"');
    const legacy = "__Host-alice_guide=ru-google";
    const stopped = cookie + "; __Host-alice_guide_stop=1";
    expect((await log("copy", stopped)).status).toBe(403);
    const copy = count("copy");
    expect((await log("copy", legacy)).status).toBe(403);
    expect((await log("copy", "")).status).toBe(403);
    await log("copy", cookie, "https://other.example");
    await log("copy", cookie, "null");
    expect((await log("untrusted")).status).toBe(400);
    expect((await fetch(base + "/guide-event", {
      method: "POST", headers: { cookie, origin, "X-Guide-Step": "copy" }, body: "unexpected",
    })).status).toBe(400);
    expect(count("copy")).toBe(copy);
    expect(count("untrusted")).toBe(0);
    expect((await log("copy")).status).toBe(204);
    expect(count("copy")).toBe(copy + 1);
    const withdrawal = await log("withdraw");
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
    const login = (address: string, options: RequestInit) => fetch(
      base + "/auth/login?guide_flow=" + flow + "&return_to=" + encodeURIComponent(address.slice(base.length)), options);
    const browser = { headers: { cookie, accept: "text/html" }, redirect: "manual" } as const;
    const redirect = await fetch(url, browser);
    const entry = base + redirect.headers.get("location");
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
    expect((await login(url, { ...opts, headers: { cookie, origin } })).status).toBe(302);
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
    await login(url, { ...opts, headers: { cookie: stopped, origin, "X-Guide-Login": "start" } });
    expect(count("oauth_start")).toBe(oauth);
    const result = await login(url, opts);
    expect(result.status).toBe(200);
    expect(count("oauth_start")).toBe(oauth + 1);
    expect((await log("registration")).status).toBe(403);
    const user = { id: "fixture", yandexUid: "fixture", createdAt: 1, updatedAt: 1 };
    expect(oauthStorage.insertNewUser(user)).toBe(true);
    expect(oauthStorage.insertNewUser(user)).toBe(false);
    const expires = Date.now() + 30000;
    oauthStorage.saveWebSession("fixture-session", user.id, expires);
    oauthStorage.saveBrowserTransaction("guide-registration:fixture-session", JSON.stringify({
      userId: user.id, createdAt: 1, flow, expires, guide: "ru-google",
    }), expires);
    const session = "; mctl_session=fixture-session";
    expect((await log("registration", stopped + session)).status).toBe(403);
    expect((await fetch(base + "/guide-event", {
      method: "POST", headers: { origin, cookie: cookie + session, "X-Guide-Step": "registration", "X-Guide-Flow": crypto.randomUUID() },
    })).status).toBe(403);
    let resume!: () => void;
    const delayed = vi.spyOn(oauthStorage, "getWebSession").mockImplementationOnce(() =>
      new Promise(resolve => { resume = () => resolve({ userId: user.id }); }) as never);
    expect((await log("registration", cookie + session)).status).toBe(503);
    resume();
    delayed.mockRestore();
    await new Promise(resolve => setImmediate(resolve));
    expect(oauthStorage["db"].prepare("SELECT guide_source FROM users").get()).toEqual({ guide_source: null });
    const contention = vi.spyOn(oauthStorage, "attributeRegistration").mockReturnValueOnce(false);
    expect((await log("registration", cookie + session)).status).toBe(409);
    contention.mockRestore();
    const attached = await log("registration", cookie + session);
    expect(attached.status).toBe(204);
    expect(attached.headers.has("set-cookie")).toBe(false);
    expect((await log("registration", cookie + session)).status).toBe(403);
    expect(oauthStorage["db"].prepare("SELECT guide_source FROM users").get()).toEqual({ guide_source: "ru-google" });
    const removal = await log("withdraw", session.slice(2));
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

it("rolls back if the browser disconnects during the registration update", async () => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  let connected = true;
  const queries: string[] = [];
  const client = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes("UPDATE users")) connected = false;
      return { rowCount: 1 };
    },
    release: vi.fn(),
  };
  const store = Object.assign(Object.create(PostgresStorage.prototype), {
    ready: async () => {}, cleanupQueue: new Map(), pool: { connect: async () => client },
  });
  expect(await store.attributeRegistration("fixture", 1, "ru-google", Date.now() + 500, () => connected)).toBe(false);
  expect(queries.at(-1)).toBe("ROLLBACK");
  expect(queries).not.toContain("COMMIT");
  expect(client.release).toHaveBeenCalledWith(false);
});

it("clears only the matching registration if the connection drops during commit", async () => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  let connected = true;
  const query = vi.fn(async (sql: string, _values?: unknown[]) => {
    if (sql === "COMMIT") connected = false;
    return { rowCount: 1 };
  });
  const store = Object.assign(Object.create(PostgresStorage.prototype), {
    ready: async () => {}, cleanupQueue: new Map(), pool: { connect: async () => ({ query, release: vi.fn() }) },
  });
  expect(await store.attributeRegistration("fixture", 1, "ru-google", Date.now() + 500, () => connected)).toBe(false);
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining("SET guide_source = NULL"), ["fixture", 1, "ru-google"]);
});

it("discards an ambiguous commit connection before reconciling the account", async () => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  const release = vi.fn();
  const query = vi.fn(async (sql: string) => {
    if (sql === "COMMIT") throw new Error("connection lost");
    return { rowCount: 1 };
  });
  const reconcile = vi.fn(async () => {
    expect(release).toHaveBeenCalledWith(true);
  });
  const store = Object.assign(Object.create(PostgresStorage.prototype), {
    ready: async () => {}, cleanupQueue: new Map(), pool: { connect: async () => ({ query, release }), query: reconcile },
  });
  expect(await store.attributeRegistration("fixture", 1, "ru-google", Date.now() + 500, () => true)).toBe(false);
  expect(reconcile).toHaveBeenCalledWith(expect.stringContaining("guide_pending_until IS NOT NULL"), ["fixture", 1, "ru-google"]);
});

it("retains a durable cleanup path across a lost commit and a failed first reconciliation", async () => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  const query = vi.fn(async (sql: string) => {
    if (sql === "COMMIT") throw Error("lost connection");
    return { rowCount: 1 };
  });
  const reconcile = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce({ rowCount: 1 });
  const store = Object.assign(Object.create(PostgresStorage.prototype), {
    ready: async () => {}, cleanupQueue: new Map(), pool: { connect: async () => ({ query, release: vi.fn() }), query: reconcile },
  });
  expect(await store.attributeRegistration("fixture", 1, "ru-google", Date.now() + 500, () => true)).toBe(false);
  expect(query.mock.calls.some(([sql]) => sql.includes("guide_pending_until = clock_timestamp()"))).toBe(true);
  await store.expireUnconfirmedGuides();
  expect(reconcile).toHaveBeenLastCalledWith(expect.stringContaining("guide_pending_until < clock_timestamp()"));
});

it.each([true, false])("reads the final confirmation outcome after connection loss (%s)", async confirmed => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  const release = vi.fn();
  const query = vi.fn(async (sql: string) => {
    if (sql.startsWith("UPDATE users SET guide_pending_until")) throw Error("lost reply");
    return { rowCount: 1 };
  });
  const read = vi.fn(async () => {
    expect(release).toHaveBeenCalledWith(true);
    return { rows: [{ guide_source: "ru-google", guide_pending_until: confirmed ? null : new Date(), guide_revoked: false }] };
  });
  const store = Object.assign(Object.create(PostgresStorage.prototype), {
    ready: async () => {}, cleanupQueue: new Map(), pool: { connect: async () => ({ query, release }), query: read },
  });
  expect(await store.attributeRegistration("fixture", 1, "ru-google", Date.now() + 500, () => true)).toBe(confirmed);
  expect(read).toHaveBeenCalledWith(expect.stringContaining("FOR UPDATE"), ["fixture", 1]);
  expect(release).toHaveBeenCalledTimes(1);
});

it("compensates when the request ends during the final confirmation", async () => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  let live = true;
  const query = vi.fn(async (sql: string) => {
    if (sql.startsWith("UPDATE users SET guide_pending_until")) live = false;
    return { rowCount: 1 };
  });
  const cleanup = vi.fn();
  const store = Object.assign(Object.create(PostgresStorage.prototype), {
    ready: async () => {}, cleanupQueue: new Map(), pool: { connect: async () => ({ query, release: vi.fn() }), query: cleanup },
  });
  expect(await store.attributeRegistration("fixture", 1, "ru-google", Date.now() + 500, () => live)).toBe(false);
  expect(cleanup).toHaveBeenCalledWith(expect.stringContaining("SET guide_source = NULL"), ["fixture", 1, "ru-google"]);
});

it("retries cleanup on reconnection after losing both confirmation and readback", async () => {
  const { PostgresStorage } = await import("../src/storage/postgres-storage.js");
  const query = vi.fn(async (sql: string) => {
    if (sql.startsWith("UPDATE users SET guide_pending_until")) throw Error("lost reply");
    return { rowCount: 1 };
  });
  const poolQuery = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue({ rowCount: 1 });
  const store = Object.assign(Object.create(PostgresStorage.prototype), {
    ready: async () => {}, cleanupQueue: new Map(), pool: { connect: async () => ({ query, release: vi.fn() }), query: poolQuery },
  });
  await expect(store.attributeRegistration("fixture", 1, "ru-google", Date.now() + 500, () => true)).rejects.toThrow("offline");
  await store.expireUnconfirmedGuides();
  expect(poolQuery).toHaveBeenCalledWith(expect.stringContaining("SET guide_source = NULL"), ["fixture", 1]);
  expect(store.cleanupQueue.size).toBe(0);
});
