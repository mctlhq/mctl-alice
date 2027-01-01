import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import http from "node:http";
import { createHttpServer } from "../src/server/http-server.js";
import { OAuthStorage } from "../src/storage/oauth-storage.js";
import { RateLimiter, clientAddress, rateLimitBucket } from "../src/server/rate-limit.js";

describe("RateLimiter", () => {
  it("allows the budget, then denies with a positive Retry-After, then recovers", () => {
    const limiter = new RateLimiter({ limit: 3, windowMs: 60_000 });
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) expect(limiter.hit("a", t0 + i).allowed).toBe(true);
    const denied = limiter.hit("a", t0 + 10);
    expect(denied.allowed).toBe(false);
    if (!denied.allowed) expect(denied.retryAfterSec).toBeGreaterThan(0);
    expect(limiter.hit("b", t0 + 10).allowed).toBe(true);
    expect(limiter.hit("a", t0 + 3 * 60_000).allowed).toBe(true);
  });

  it("keeps the number of keys bounded", () => {
    const limiter = new RateLimiter({ limit: 5, windowMs: 60_000, maxKeys: 100 });
    for (let i = 0; i < 1000; i++) limiter.hit(`k${i}`, 1_000_000 + i);
    expect(limiter.size).toBeLessThanOrEqual(100);
  });

  it("evicts expired entries before the least recently used live one", () => {
    const limiter = new RateLimiter({ limit: 5, windowMs: 1000, maxKeys: 2 });
    // "expired" was used more recently than "live", but its window started 2+ windows ago.
    limiter.hit("expired", 0);
    limiter.hit("live", 500);
    limiter.hit("expired", 900);
    limiter.hit("new", 2100);
    expect(limiter.has("live")).toBe(true);
    expect(limiter.has("expired")).toBe(false);
    expect(limiter.size).toBe(2);
  });

  it("peeks without incrementing or drifting from hit across window rollover", () => {
    const limiter = new RateLimiter({ limit: 2, windowMs: 60_000 });
    const t0 = 1_000_000;
    expect(limiter.peek("k", t0).allowed).toBe(true);
    limiter.hit("k", t0);
    expect(limiter.peek("k", t0).allowed).toBe(true);
    limiter.hit("k", t0);
    expect(limiter.peek("k", t0).allowed).toBe(false);

    // Rollover: 1 window later (elapsedWindows === 1)
    const t1 = t0 + 60_000 + 30_000;
    expect(limiter.peek("k", t1).allowed).toBe(true);
    limiter.hit("k", t1);
    expect(limiter.peek("k", t1).allowed).toBe(false);

    // Recovery: 2+ windows later (elapsedWindows >= 2)
    const t2 = t0 + 3 * 60_000;
    expect(limiter.peek("k", t2).allowed).toBe(true);
  });
});

describe("route buckets and client address", () => {
  it("maps routes, and never limits health checks", () => {
    expect(rateLimitBucket("/guide-event", "POST")).toBe("guide");
    expect(rateLimitBucket("/guide-status", "POST")).toBe("guideStatus");
    expect(rateLimitBucket("/guide-event", "POST", "", "withdraw")).toBe("withdraw");
    expect(rateLimitBucket("/healthz", "GET")).toBeNull();
    expect(rateLimitBucket("/readyz", "GET")).toBeNull();
    expect(rateLimitBucket("/oauth/register", "POST")).toBe("register");
    expect(rateLimitBucket("/auth/qr-code", "GET")).toBe("qr");
    expect(rateLimitBucket("/auth/save-cookie", "POST")).toBe("login");
    expect(rateLimitBucket("/account/delete", "POST")).toBe("account");
    expect(rateLimitBucket("/account", "GET")).toBeNull();
    expect(rateLimitBucket("/api/say", "POST")).toBe("mcp");
    expect(rateLimitBucket("/mcp/messages", "POST")).toBe("mcp");
    expect(rateLimitBucket("/", "GET")).toBeNull();
    expect(rateLimitBucket("/", "POST")).toBe("mcp");
  });

  it("takes the N-th X-Forwarded-For entry from the right only when trusted", () => {
    const req = { headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2, 3.3.3.3" }, socket: { remoteAddress: "9.9.9.9" } } as any;
    expect(clientAddress(req, 0)).toBe("9.9.9.9");
    expect(clientAddress(req, 1)).toBe("3.3.3.3");
    expect(clientAddress(req, 2)).toBe("2.2.2.2");
    expect(clientAddress(req, 5)).toBe("9.9.9.9");
  });

  it("prefers a configured single-valued client IP header", () => {
    const req = (h: Record<string, unknown>) => ({ headers: { "x-forwarded-for": "3.3.3.3", ...h }, socket: { remoteAddress: "9.9.9.9" } }) as any;
    expect(clientAddress(req({ "cf-connecting-ip": "4.4.4.4" }), 0, "cf-connecting-ip")).toBe("4.4.4.4");
    expect(clientAddress(req({ "cf-connecting-ip": "4.4.4.4" }), 0, "")).toBe("9.9.9.9");
    expect(clientAddress(req({}), 1, "cf-connecting-ip")).toBe("3.3.3.3");
    expect(clientAddress(req({ "cf-connecting-ip": "4.4.4.4, 5.5.5.5" }), 0, "cf-connecting-ip")).toBe("9.9.9.9");
    expect(clientAddress(req({ "cf-connecting-ip": "  " }), 0, "cf-connecting-ip")).toBe("9.9.9.9");
  });
});

describe("rate limits over HTTP", () => {
  const realFetch = globalThis.fetch;
  const servers: { server: http.Server; storage: OAuthStorage }[] = [];

  // Ephemeral ports, so parallel test files cannot collide.
  async function start(extra: Parameters<typeof createHttpServer>[1] = {}, storage = new OAuthStorage(":memory:")) {
    const server = createHttpServer(0, { publicBaseUrl: "http://127.0.0.1", authRequired: false, enableSampler: false, oauthStorage: storage, ...extra });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push({ server, storage });
    return `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  }

  beforeAll(() => {
    // Anything that is not this test server must not reach Yandex.
    vi.stubGlobal("fetch", (input: any, init?: any) => {
      const url = String(input);
      return url.startsWith("http://127.0.0.1") ? realFetch(input, init) : Promise.resolve(new Response("{}", { status: 500 }));
    });
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    for (const { server, storage } of servers) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      storage.close();
    }
  });

  it("admits a newly issued grant on another replica after its shared withdrawal budget is spent", async () => {
    const issuer = await start({ authRequired: true, rateLimits: { guide: 1 } });
    const replica = await start({ authRequired: true, rateLimits: { withdraw: 1 } });
    const post = (base: string, step: string, id?: string) => fetch(base + "/guide-event", {
      method: "POST", headers: { Origin: "http://127.0.0.1", "X-Guide-Step": step,
        "X-Guide-Source": "ru-google", "X-Guide-Grant": id ?? "none" },
    });
    expect((await post(issuer, "copy")).status).toBe(403);
    const id = (await post(issuer, "grant")).headers.get("x-guide-grant")!;
    expect(id).toMatch(/^[a-f0-9]{36}$/);
    expect((await post(replica, "withdraw", crypto.randomUUID())).status).toBe(204);
    const forged = id.slice(0, -1) + (id.endsWith("0") ? "1" : "0");
    expect((await post(replica, "withdraw", forged)).status).toBe(429);
    expect((await post(replica, "withdraw", id)).status).toBe(204);
  });

  it.each(["cookie", "startup"])("preserves a live session via %s despite rotating stale cookies", async mode => {
    const open = async () => {
      const db = new OAuthStorage(":memory:");
      const boot = () => start({ authRequired: true, rateLimits: { guideStatus: 2, withdraw: 1 } }, db);
      const base = mode === "cookie" ? await boot() : undefined;
      db.saveUser({ id: "target", yandexUid: "target", createdAt: 1, updatedAt: 1 });
      db.saveWebSession("live", "target", Date.now() + 60000);
      return base ?? await boot();
    };
    const post = (base: string, cookie: string, step = "status", binding = "") =>
      fetch(base + (step === "status" ? "/guide-status" : "/guide-event"), { method: "POST", headers: {
        Origin: "http://127.0.0.1", "X-Guide-Step": step, Cookie: "mctl_session=" + cookie,
        "X-Guide-Account": binding,
      } });
    const original = await post(await open(), "live");
    const cookie = original.headers.get("set-cookie")!.split(";")[0];
    expect(cookie).toContain("__Host-alice_session_capacity=");
    const proof = mode === "cookie" ? cookie : "";
    const replica = await open();
    for (let i = 0; i < 120; i++) expect((await post(replica, "stale" + i)).status).toBe(204);
    expect((await post(replica, "fake; " + proof)).status).toBe(429);
    const status = await post(replica, "live; " + proof);
    expect(status.status).toBe(204);
    const other = await open();
    const binding = (await post(other, "stale")).headers.get("x-guide-account")!;
    await post(other, "stale", "withdraw", binding);
    const result = await post(other, "live; " + proof, "withdraw", status.headers.get("x-guide-account")!);
    expect(result.headers.get("x-guide-withdrawal")).toBe("account");
  }, 10000);

  it("allows account withdrawal with the binding on a throttled status response", async () => {
    const base = await start({ authRequired: true, rateLimits: { guideStatus: 1 } });
    const db = servers.at(-1)!.storage;
    db.saveUser({ id: "target", yandexUid: "target", createdAt: 1, updatedAt: 1 });
    db.saveWebSession("live", "target", Date.now() + 60000);
    const status = (session: string) => fetch(base + "/guide-status", {
      method: "POST", headers: { Origin: "http://127.0.0.1", "X-Guide-Step": "status", Cookie: "mctl_session=" + session },
    });
    expect((await status("expired")).status).toBe(204);
    expect((await status("expired")).status).toBe(429);
    expect((await fetch(base + "/guide-status", { headers: { Cookie: "mctl_session=live" } })).status).toBe(405);
    expect((await status("live")).status).toBe(204);
    const limited = await status("live");
    expect(limited.status).toBe(429);
    const result = await fetch(base + "/guide-event", {
      method: "POST", headers: { Origin: "http://127.0.0.1", "X-Guide-Step": "withdraw",
        Cookie: "mctl_session=live", "X-Guide-Account": limited.headers.get("x-guide-account")! },
    });
    expect(result.headers.get("x-guide-withdrawal")).toBe("account");
    expect(db.guideStatus("live")).toBe("revoked");
  });

  it("limits guide events independently of withdrawals", async () => {
    const base = await start({ authRequired: true, rateLimits: { guide: 1, guideStatus: 1, withdraw: 1 } });
    const db = servers.at(-1)!.storage;
    db.saveUser({ id: "real", yandexUid: "real", createdAt: 1, updatedAt: 1 });
    db.saveWebSession("other", "real", Date.now() + 60000);
    const anonymous = () => fetch(base + "/guide-status", { method: "POST", headers: {
      Origin: "http://127.0.0.1", "X-Guide-Step": "status",
    } });
    expect((await anonymous()).status).toBe(204);
    expect((await anonymous()).status).toBe(429);
    const status = await fetch(base + "/guide-status", { method: "POST", headers: {
      Origin: "http://127.0.0.1", "X-Guide-Step": "status", Cookie: "mctl_session=other",
    } });
    expect(status.headers.get("x-guide-status")).toBe("none");
    db.saveWebSession("fresh", "real", Date.now() + 60000);
    const limited = await fetch(base + "/guide-status", { method: "POST", headers: {
      Origin: "http://127.0.0.1", "X-Guide-Step": "status", Cookie: "mctl_session=fresh",
    } });
    expect(limited.status).toBe(204);
    expect(limited.headers.get("x-guide-account")).toMatch(/^[a-f0-9-]{36}\.[a-f0-9]{64}$/);
    const request = (step: string) => fetch(base + (step === "status" ? "/guide-status" : "/guide-event"),
      { method: "POST", headers: { "X-Guide-Step": step } });
    expect((await request("status")).status).toBe(403);
    expect((await request("view")).status).toBe(403);
    expect((await request("view")).status).toBe(403);
    expect((await fetch(base + "/guide-event", { method: "POST", headers: {
      Origin: "http://127.0.0.1", "X-Guide-Step": "bogus",
    } })).status).toBe(400);
    const copy = () => fetch(base + "/guide-event", { method: "POST", headers: {
      Origin: "http://127.0.0.1", "X-Guide-Step": "grant", "X-Guide-Source": "ru-google",
    } });
    expect((await copy()).status).toBe(204);
    expect((await copy()).status).toBe(429);
    expect((await fetch(base + "/guide-status", { method: "POST", headers: {
      Origin: "http://127.0.0.1", "X-Guide-Step": "status", Cookie: "mctl_session=other",
    } })).status).toBe(429);
    expect((await request("withdraw")).status).toBe(403);
    const headers = { Origin: "http://127.0.0.1", "X-Guide-Step": "withdraw" };
    const withdraw = (method: string, body?: string) => fetch(base + "/guide-event", { method, headers, body });
    expect((await withdraw("GET")).status).toBe(405);
    expect((await withdraw("POST", "bad")).status).toBe(400);
    expect((await withdraw("POST")).status).toBe(204);
    expect((await withdraw("POST")).status).toBe(204);
    const revoke = () => fetch(base + "/guide-event", {
      method: "POST", headers: { ...headers, Cookie: "__Host-alice_guide_pending=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
    });
    expect((await revoke()).status).toBe(204);
    expect((await revoke()).status).toBe(429);
    const query = vi.spyOn(db, "getWebSession");
    const mixed = await fetch(base + "/guide-event", {
      method: "POST", headers: { ...headers, Cookie: "mctl_session=other", "X-Guide-Account": status.headers.get("x-guide-account")!, "X-Guide-Grant": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
    });
    expect(mixed.status).toBe(429);
    expect(db.guideStatus("other")).toBe("revoked");
    const burst = Promise.all([revoke(), revoke(), revoke()]);
    const actual = await fetch(base + "/guide-event", {
      method: "POST", headers: { ...headers, Cookie: "mctl_session=other", "X-Guide-Account": status.headers.get("x-guide-account")! },
    });
    expect((await burst).map(r => r.status)).toEqual([429, 429, 429]);
    expect(actual.status).toBe(429);
    expect(db.guideStatus("other")).toBe("revoked");
    expect(query).not.toHaveBeenCalled();
  });

  it("answers 429 with Retry-After once a bucket is over budget", async () => {
    const base = await start({ rateLimits: { register: 2, token: 2, authorize: 2, login: 2, qr: 2, qrstatus: 2, account: 2, mcp: 2 } });
    const post = (p: string) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: "{}", redirect: "manual" });
    const get = (p: string) => fetch(base + p, { redirect: "manual" });
    const cases: [string, () => Promise<Response>][] = [
      ["/oauth/register", () => post("/oauth/register")],
      ["/oauth/token", () => post("/oauth/token")],
      ["/oauth/authorize POST", () => post("/oauth/authorize")],
      ["/oauth/authorize GET", () => get("/oauth/authorize")],
      ["/auth/login", () => get("/auth/login")],
      ["/auth/qr-code", () => get("/auth/qr-code")],
      ["/account/revoke-grant", () => post("/account/revoke-grant")],
      ["/mcp", () => post("/mcp")],
      ["/api/say", () => post("/api/say")],
    ];
    // authorize POST and GET share a bucket; give each case its own by order.
    const seen = new Set<string>();
    for (const [name, call] of cases) {
      const bucketKey = name.split(" ")[0] === "/oauth/authorize" ? "authorize" : name === "/api/say" || name === "/mcp" ? "mcp" : name;
      if (seen.has(bucketKey)) continue;
      seen.add(bucketKey);
      expect((await call()).status, name).not.toBe(429);
      expect((await call()).status, name).not.toBe(429);
      const limited = await call();
      expect(limited.status, name).toBe(429);
      expect(Number(limited.headers.get("retry-after")), name).toBeGreaterThan(0);
      expect(limited.headers.get("cache-control")).toBe("no-store");
    }
    // /oauth/revoke shares the token bucket, which /oauth/token already exhausted.
    expect((await post("/oauth/revoke")).status).toBe(429);
    // Every account action shares one bucket, which /account/revoke-grant already exhausted.
    expect((await post("/account/delete")).status).toBe(429);
    // /api/* shares the MCP bucket, which is already exhausted.
    expect((await post("/api/say")).status).toBe(429);
    // The shared authorize bucket also limits the other method.
    expect((await post("/oauth/authorize")).status).toBe(429);
    // The MCP POST gets a JSON-RPC error body.
    expect((await (await post("/mcp")).json()).error.code).toBe(-32029);
  });

  it("never limits /healthz or /readyz", async () => {
    const base = await start({ rateLimits: { register: 1, token: 1, authorize: 1, login: 1, qr: 1, qrstatus: 1, account: 1, mcp: 1 } });
    for (let i = 0; i < 20; i++) expect((await fetch(`${base}/healthz`)).status).toBe(200);
    for (let i = 0; i < 20; i++) expect((await fetch(`${base}/readyz`)).status).toBe(200);
  });

  it("lets back-to-back /readyz probes share one storage round-trip", async () => {
    const base = await start();
    const getUser = vi.spyOn(servers[servers.length - 1].storage, "getUser");
    const answers = await Promise.all(Array.from({ length: 20 }, () => fetch(`${base}/readyz`)));
    for (let i = 0; i < 20; i++) answers.push(await fetch(`${base}/readyz`));
    expect(answers.every((r) => r.status === 200)).toBe(true);
    expect(getUser.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("keeps one /readyz storage check in flight while storage is slower than the reuse window", async () => {
    const base = await start();
    const storage = servers[servers.length - 1].storage;
    const realGetUser = storage.getUser.bind(storage);
    const getUser = vi.spyOn(storage, "getUser").mockImplementation(async (id) => {
      await new Promise((r) => setTimeout(r, 1500));
      return realGetUser(id);
    });
    const first = fetch(`${base}/readyz`);
    await new Promise((r) => setTimeout(r, 1100));
    const second = fetch(`${base}/readyz`);
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
    expect(getUser).toHaveBeenCalledTimes(1);
  });

  it("answers not ready when a /readyz storage check never settles, then starts a fresh one", async () => {
    const base = await start({ readinessTimeoutMs: 200 });
    const storage = servers[servers.length - 1].storage;
    const getUser = vi.spyOn(storage, "getUser").mockImplementationOnce(() => new Promise(() => {}));
    const started = Date.now();
    const answer = await Promise.race([fetch(`${base}/readyz`), new Promise<"pending">((r) => setTimeout(() => r("pending"), 1500))]);
    expect(answer === "pending" ? answer : answer.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(1000);
    // The not-ready answer is reused for the window that starts when it settled; after that a new check runs and passes.
    await new Promise((r) => setTimeout(r, 1050));
    expect((await fetch(`${base}/readyz`)).status).toBe(200);
    expect(getUser).toHaveBeenCalledTimes(2);
  });

  it("cannot be bypassed by rotating bearer tokens", async () => {
    const base = await start({ rateLimits: { mcp: 2 } });
    const call = (token: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });
    await call("token-a"); await call("token-b");
    expect((await call("token-c")).status).toBe(429);
  });

  it("limits authorized MCP requests per valid bearer token without blocking other tokens on the same IP", async () => {
    const base = await start({ rateLimits: { mcp: 2 } });
    const storage = servers[servers.length - 1].storage;
    const now = Date.now();
    await storage.saveToken({ accessToken: "tok-valid-1", refreshToken: "rt-1", userId: "u1", clientId: "c1", scope: "iot:view", createdAt: now, expiresAt: now + 3600000 });
    await storage.saveToken({ accessToken: "tok-valid-2", refreshToken: "rt-2", userId: "u2", clientId: "c2", scope: "iot:view", createdAt: now, expiresAt: now + 3600000 });

    const call = (token: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });

    // tok-valid-1 uses its budget of 2, 3rd gets 429
    expect((await call("tok-valid-1")).status).not.toBe(429);
    expect((await call("tok-valid-1")).status).not.toBe(429);
    expect((await call("tok-valid-1")).status).toBe(429);

    // tok-valid-2 from the same client IP (e.g. shared OpenAI egress IP) has its own budget
    expect((await call("tok-valid-2")).status).not.toBe(429);
    expect((await call("tok-valid-2")).status).not.toBe(429);
    expect((await call("tok-valid-2")).status).toBe(429);
  });

  it("allows valid tokens to pass even when IP bucket is exhausted by fake tokens", async () => {
    const base = await start({ rateLimits: { mcp: 2 } });
    const storage = servers[servers.length - 1].storage;
    const now = Date.now();
    await storage.saveToken({ accessToken: "tok-valid-survivor", refreshToken: "rt-s", userId: "u-s", clientId: "c-s", scope: "iot:view", createdAt: now, expiresAt: now + 3600000 });

    const call = (token: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });

    // Exhaust IP bucket with fake tokens
    await call("fake-exhaust-1");
    await call("fake-exhaust-2");
    expect((await call("fake-exhaust-3")).status).toBe(429);

    // A valid token from the same exhausted IP still passes with its own budget
    expect((await call("tok-valid-survivor")).status).not.toBe(429);
    expect((await call("tok-valid-survivor")).status).not.toBe(429);
    expect((await call("tok-valid-survivor")).status).toBe(429);
  });

  it("negative token cache avoids repeated storage lookups for invalid tokens", async () => {
    const base = await start({ rateLimits: { mcp: 10 } });
    const storage = servers[servers.length - 1].storage;
    const getToken = vi.spyOn(storage, "getToken");

    const call = (token: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });

    await call("bad-token-lookup");
    await call("bad-token-lookup");
    await call("bad-token-lookup");

    // Only the first lookup reaches storage; subsequent ones hit negativeTokenCache
    expect(getToken).toHaveBeenCalledTimes(1);
  });

  it("caps database token lookups for rotating fake tokens from one IP", async () => {
    const base = await start({ rateLimits: { mcp: 3 }, tokenLookupLimit: 3 });
    const storage = servers[servers.length - 1].storage;
    const getToken = vi.spyOn(storage, "getToken");

    const call = (token: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });

    for (let i = 0; i < 10; i++) {
      await call(`distinct-fake-token-${i}`);
    }

    // Only the first 3 reach storage; subsequent distinct tokens are blocked once lookup & IP limits are exhausted
    expect(getToken).toHaveBeenCalledTimes(3);
  });

  it("authenticates a valid token even when tokenLookupLimit was exhausted by fake tokens", async () => {
    const base = await start({ rateLimits: { mcp: 20 }, tokenLookupLimit: 2 });
    const storage = servers[servers.length - 1].storage;
    const now = Date.now();
    await storage.saveUser({ id: "u-p", yandexUid: "u-p", createdAt: now, updatedAt: now });
    await storage.saveUserCredentials("u-p", { yandexAccessToken: "y-p", yandexRefreshToken: "r-p" });
    await storage.saveToken({ accessToken: "tok-valid-post-lookup-exhaust", refreshToken: "rt-p", userId: "u-p", clientId: "c-p", scope: "iot:view", createdAt: now, expiresAt: now + 3600000 });

    const call = (token: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });

    // Exhaust tokenLookupLimit with fake tokens
    await call("lookup-exhaust-1");
    await call("lookup-exhaust-2");
    await call("lookup-exhaust-3");

    // Valid token still authenticates because checkBearer performs its own read on fallback
    const res = await call("tok-valid-post-lookup-exhaust");
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(429);
  });

  it("handles N valid-token requests greater than tokenLookupLimit without exhausting lookup budget", async () => {
    const base = await start({ rateLimits: { mcp: 20 }, tokenLookupLimit: 2 });
    const storage = servers[servers.length - 1].storage;
    const now = Date.now();
    await storage.saveUser({ id: "u-m", yandexUid: "u-m", createdAt: now, updatedAt: now });
    await storage.saveUserCredentials("u-m", { yandexAccessToken: "y-m", yandexRefreshToken: "r-m" });
    await storage.saveToken({ accessToken: "tok-valid-many", refreshToken: "rt-m", userId: "u-m", clientId: "c-m", scope: "iot:view", createdAt: now, expiresAt: now + 3600000 });

    const call = (token: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });

    // 5 requests with valid token (> tokenLookupLimit of 2)
    for (let i = 0; i < 5; i++) {
      const res = await call("tok-valid-many");
      expect(res.status).not.toBe(429);
      expect(res.status).not.toBe(401);
    }
  });

  it("switches to token rate limiting for exact YANDEX_OAUTH_TOKEN in local mode", async () => {
    const oldEnv = process.env.YANDEX_OAUTH_TOKEN;
    process.env.YANDEX_OAUTH_TOKEN = "local-exact-secret";
    try {
      const mockStationService = {} as any;
      const base = await start({ rateLimits: { mcp: 2 }, stationService: mockStationService, oauthStorage: null as any });
      const call = (token: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });

      // Valid exact env token uses token limiter
      expect((await call("local-exact-secret")).status).not.toBe(429);
      expect((await call("local-exact-secret")).status).not.toBe(429);
      expect((await call("local-exact-secret")).status).toBe(429);
    } finally {
      if (oldEnv === undefined) delete process.env.YANDEX_OAUTH_TOKEN;
      else process.env.YANDEX_OAUTH_TOKEN = oldEnv;
    }
  });

  it("rotating y0_ tokens from one IP gets 429 in local mode", async () => {
    const base = await start({ rateLimits: { mcp: 2 } });
    const call = (token: string) => fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });
    await call("y0_fake_1");
    await call("y0_fake_2");
    expect((await call("y0_fake_3")).status).toBe(429);
  });

  it("polling /auth/qr-status does not exhaust the login bucket", async () => {
    const base = await start({ rateLimits: { login: 2, qrstatus: 50 } });
    for (let i = 0; i < 30; i++) await fetch(`${base}/auth/qr-status`);
    expect((await fetch(`${base}/auth/callback`)).status).not.toBe(429);
  });

  it("separates clients by X-Forwarded-For only when TRUST_PROXY_HOPS is set", async () => {
    const trusted = await start({ rateLimits: { register: 1 }, trustProxyHops: 1 });
    const register = (base: string, ip: string) => fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip }, body: "{}" });
    await register(trusted, "10.0.0.1");
    expect((await register(trusted, "10.0.0.1")).status).toBe(429);
    expect((await register(trusted, "10.0.0.2")).status).not.toBe(429);

    const untrusted = await start({ rateLimits: { register: 1 }, trustProxyHops: 0 });
    await register(untrusted, "10.0.0.1");
    expect((await register(untrusted, "10.0.0.2")).status).toBe(429);
  });

  it("separates clients by CLIENT_IP_HEADER only when it is configured", async () => {
    const register = (base: string, ip: string) => fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: "{}" });
    const keyed = await start({ rateLimits: { register: 1 }, clientIpHeader: "CF-Connecting-IP" });
    await register(keyed, "198.51.100.1");
    expect((await register(keyed, "198.51.100.1")).status).toBe(429);
    expect((await register(keyed, "198.51.100.2")).status).not.toBe(429);

    const unkeyed = await start({ rateLimits: { register: 1 } });
    await register(unkeyed, "198.51.100.1");
    expect((await register(unkeyed, "198.51.100.2")).status).toBe(429);
  });
});
