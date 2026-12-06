import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SocketWatchdog, readSocket, watchdogConfigFromEnv, type WatchdogConfig } from "../src/services/socket-watchdog.js";
import { renderMetrics, watchdogChecks, watchdogTurnOns } from "../src/metrics.js";
import { OAuthStorage } from "../src/storage/oauth-storage.js";
import { createHttpServer } from "../src/server/http-server.js";
import { YandexIoTClient } from "../src/client/yandex-api.js";

const DEVICE = "device-secret-id";
const USER = "user-secret-id";
const config: WatchdogConfig = { mode: "keep-on", userId: USER, deviceId: DEVICE, intervalMs: 60_000 };

const socket = (over: Record<string, unknown> = {}, on: unknown = true, watts: unknown = 12) => ({
  id: DEVICE, name: "s", type: "devices.types.socket", state: "online",
  capabilities: [{ type: "devices.capabilities.on_off", state: { instance: "on", value: on } }],
  properties: [{ type: "devices.properties.float", state: { instance: "power", value: watts } }],
  ...over,
}) as any;

const done = { status: "ok", request_id: "r", devices: [{ id: DEVICE, capabilities: [
  { type: "devices.capabilities.on_off", state: { instance: "on", action_result: { status: "DONE" } } }] }] } as any;

function setup(device: () => Promise<any>, action: () => Promise<any> = async () => done, over: Partial<WatchdogConfig> = {}) {
  const client = { getDevice: vi.fn(device), sendDeviceActions: vi.fn(action) };
  const watchdog = new SocketWatchdog({ ...config, ...over }, {} as any, {
    clientFactory: async () => client, now: () => 5_000_000, initialDelayMs: 3_600_000,
  });
  watchdog.start();
  return { client, watchdog };
}

const count = (c: typeof watchdogChecks, result: string) => c.get({ result });
const running: SocketWatchdog[] = [];

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  running.splice(0).forEach((w) => w.stop());
  vi.restoreAllMocks();
});
const tracked = (...args: Parameters<typeof setup>) => { const s = setup(...args); running.push(s.watchdog); return s; };

describe("socket watchdog", () => {
  it("leaves a socket that is on alone and publishes the reading", async () => {
    const { client, watchdog } = tracked(async () => socket());
    await watchdog.check();
    expect(client.sendDeviceActions).not.toHaveBeenCalled();
    const text = renderMetrics();
    expect(text).toContain("mctl_alice_watchdog_socket_online 1");
    expect(text).toContain("mctl_alice_watchdog_socket_on 1");
    expect(text).toContain("mctl_alice_watchdog_socket_power_watts 12");
    expect(text).toContain("mctl_alice_watchdog_last_success_timestamp_seconds 5000");
    expect(text).not.toContain("secret-id");
  });

  it.each([
    ["off", socket({}, false, 0)],
    ["offline", socket({ state: "offline" }, true, 12)],
  ])("sends exactly one 'on' to a socket that is %s", async (_name, device) => {
    const before = count(watchdogTurnOns, "ok");
    const { client, watchdog } = tracked(async () => device);
    await watchdog.check();
    expect(client.sendDeviceActions).toHaveBeenCalledTimes(1);
    expect(client.sendDeviceActions).toHaveBeenCalledWith([{ id: DEVICE, actions: [
      { type: "devices.capabilities.on_off", state: { instance: "on", value: true } }] }]);
    expect(count(watchdogTurnOns, "ok")).toBe(before + 1);
  });

  it("publishes no stale values for an offline socket", async () => {
    const { watchdog } = tracked(async () => socket({ state: "offline" }, true, 12));
    await watchdog.check();
    const text = renderMetrics();
    expect(text).toContain("mctl_alice_watchdog_socket_online 0");
    expect(text).not.toMatch(/^mctl_alice_watchdog_socket_on /m);
    expect(text).not.toMatch(/^mctl_alice_watchdog_socket_power_watts /m);
  });

  it("only observes in observe mode", async () => {
    const { client, watchdog } = tracked(async () => socket({}, false), undefined, { mode: "observe" });
    await watchdog.check();
    expect(client.sendDeviceActions).not.toHaveBeenCalled();
    expect(renderMetrics()).toContain("mctl_alice_watchdog_socket_on 0");
  });

  it("treats a failed read as unknown: no state, no command, no success", async () => {
    let fail = false;
    const { client, watchdog } = tracked(async () => { if (fail) throw new Error(`boom ${DEVICE}`); return socket(); });
    await watchdog.check();
    fail = true;
    const before = count(watchdogChecks, "error");
    await watchdog.check();
    expect(count(watchdogChecks, "error")).toBe(before + 1);
    expect(client.sendDeviceActions).not.toHaveBeenCalled();
    const text = renderMetrics();
    expect(text).not.toMatch(/^mctl_alice_watchdog_socket_(online|on|power_watts) /m);
    expect(text).toContain("mctl_alice_watchdog_last_success_timestamp_seconds 5000");
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("secret-id");
  });

  it("never commands a device that is not a socket or does not say its state", async () => {
    for (const device of [socket({ type: "devices.types.thermostat.heater" }, false), socket({ capabilities: [] }), socket({ state: undefined }, false)]) {
      const { client, watchdog } = tracked(async () => device);
      await watchdog.check();
      expect(client.sendDeviceActions).not.toHaveBeenCalled();
      expect(() => readSocket(device)).toThrow();
    }
  });

  it("counts a refused command as a failed turn-on", async () => {
    const before = count(watchdogTurnOns, "error");
    const { watchdog } = tracked(async () => socket({}, false), async () => ({ status: "ok", request_id: "r", devices: [
      { id: DEVICE, action_result: { status: "ERROR", error_code: "DEVICE_UNREACHABLE" } }] }));
    await watchdog.check();
    expect(count(watchdogTurnOns, "error")).toBe(before + 1);
  });

  it("does not overlap checks", async () => {
    let release!: (d: any) => void;
    const { client, watchdog } = tracked(() => new Promise((r) => { release = r; }));
    const first = watchdog.check();
    await watchdog.check();
    await new Promise((r) => setImmediate(r));
    release(socket());
    await first;
    expect(client.getDevice).toHaveBeenCalledTimes(1);
  });

  it("reports a missing account as unknown, using stored credentials", async () => {
    const watchdog = new SocketWatchdog(config, new OAuthStorage(":memory:"), { initialDelayMs: 3_600_000 });
    running.push(watchdog);
    watchdog.start();
    await watchdog.check();
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).toContain("account_not_found");
    expect(renderMetrics()).toContain("mctl_alice_watchdog_last_success_timestamp_seconds 0");
  });

  it("finds the account by the ID its owner sees, not by the storage key", async () => {
    const storage = new OAuthStorage(":memory:");
    storage.saveUser({ id: "usr_internal", yandexUid: USER, createdAt: 1, updatedAt: 1 });
    storage.saveUserCredentials("usr_internal", { yandexAccessToken: "token" });
    const getDevice = vi.spyOn(YandexIoTClient.prototype, "getDevice").mockResolvedValue(socket());
    const ok = count(watchdogChecks, "ok");
    const watchdog = new SocketWatchdog(config, storage, { initialDelayMs: 3_600_000 });
    running.push(watchdog);
    watchdog.start();
    await watchdog.check();
    expect(getDevice).toHaveBeenCalledWith(DEVICE);
    expect(count(watchdogChecks, "ok")).toBe((ok ?? 0) + 1);
  });

  it("counts an answer without an action result as a failed turn-on", async () => {
    const { watchdog } = tracked(async () => socket({}, false), async () => ({ status: "ok", request_id: "r", devices: [
      { id: DEVICE, capabilities: [{ type: "devices.capabilities.on_off" }] }] }));
    await watchdog.check();
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).toContain("action_not_done");
  });

  it("publishes nothing once stopped", () => {
    const { watchdog } = setup(async () => socket());
    watchdog.stop();
    expect(renderMetrics()).not.toContain("mctl_alice_watchdog_");
  });
});

describe("watchdog configuration", () => {
  const env = { DEVICE_WATCHDOG_MODE: "keep-on", DEVICE_WATCHDOG_USER_ID: USER, DEVICE_WATCHDOG_DEVICE_ID: DEVICE };
  it("is off unless asked for", () => {
    expect(watchdogConfigFromEnv({})).toBeNull();
    expect(watchdogConfigFromEnv({ ...env, DEVICE_WATCHDOG_MODE: "off" })).toBeNull();
    expect(watchdogConfigFromEnv(env)).toEqual(config);
  });
  it.each([
    { DEVICE_WATCHDOG_MODE: "keepon" }, { DEVICE_WATCHDOG_USER_ID: "" }, { DEVICE_WATCHDOG_DEVICE_ID: " " },
    { DEVICE_WATCHDOG_INTERVAL_MS: "100" }, { DEVICE_WATCHDOG_INTERVAL_MS: "60s" },
  ])("stays off on an invalid value %o and does not log identifiers", (over) => {
    expect(watchdogConfigFromEnv({ ...env, ...over })).toBeNull();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret-id");
  });
});

describe("watchdog wiring", () => {
  it("runs with the hosted server and stops with it", async () => {
    const server = createHttpServer(0, { authRequired: true, publicBaseUrl: "https://x.example", oauthStorage: new OAuthStorage(":memory:"), watchdog: config });
    expect(renderMetrics()).toContain('mctl_alice_watchdog_info{mode="keep-on"} 1');
    await new Promise<void>((resolve) => server.listen(0, () => server.close(() => resolve())));
    expect(renderMetrics()).not.toContain("mctl_alice_watchdog_");
  });
});
