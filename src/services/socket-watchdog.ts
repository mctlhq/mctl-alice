/**
 * Keeps one operator-configured smart socket switched on and publishes what it
 * saw. A socket that powers an always-on host does not come back by itself
 * after a power cut or a stray "off", and the host cannot report its own loss.
 *
 * It only ever sends "on". A failed or unintelligible read is "unknown": no
 * state is published for that check and nothing is sent.
 */
import type { YandexIoTClient } from "../client/yandex-api.js";
import type { YandexDeviceDetail } from "../client/types.js";
import { hostedIoTClient } from "../client/hosted-iot-client.js";
import type { IStorage } from "../storage/storage-interface.js";
import { registerWatchdogSource, watchdogChecks, watchdogTurnOns, type WatchdogSnapshot } from "../metrics.js";
import { logEvent } from "../log.js";

export type WatchdogMode = "observe" | "keep-on";

export interface WatchdogConfig {
  mode: WatchdogMode;
  userId: string;
  deviceId: string;
  intervalMs: number;
}

const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 10_000;
const MAX_INTERVAL_MS = 3_600_000;
const ON_OFF = "devices.capabilities.on_off";

/**
 * The configuration from the environment, or null when the watchdog is off. A
 * partial or invalid configuration is logged and leaves it off; it never stops
 * the server. Values are not logged: two of them identify a person's account
 * and device.
 */
export function watchdogConfigFromEnv(env: NodeJS.ProcessEnv = process.env): WatchdogConfig | null {
  const mode = (env.DEVICE_WATCHDOG_MODE || "").trim();
  if (mode === "" || mode === "off") return null;
  const userId = (env.DEVICE_WATCHDOG_USER_ID || "").trim();
  const deviceId = (env.DEVICE_WATCHDOG_DEVICE_ID || "").trim();
  const rawInterval = (env.DEVICE_WATCHDOG_INTERVAL_MS || "").trim();
  const intervalMs = rawInterval === "" ? DEFAULT_INTERVAL_MS : /^\d+$/.test(rawInterval) ? Number(rawInterval) : NaN;
  const invalid: string[] = [];
  if (mode !== "observe" && mode !== "keep-on") invalid.push("DEVICE_WATCHDOG_MODE");
  if (!userId) invalid.push("DEVICE_WATCHDOG_USER_ID");
  if (!deviceId) invalid.push("DEVICE_WATCHDOG_DEVICE_ID");
  if (!Number.isInteger(intervalMs) || intervalMs < MIN_INTERVAL_MS || intervalMs > MAX_INTERVAL_MS) invalid.push("DEVICE_WATCHDOG_INTERVAL_MS");
  if (invalid.length) {
    logEvent("error", "watchdog_disabled_invalid_config", { invalid });
    return null;
  }
  return { mode: mode as WatchdogMode, userId, deviceId, intervalMs };
}

export interface DeviceReading {
  online: boolean;
  /** Undefined when the answer did not say, which is the usual case for an offline device. */
  on?: boolean;
  powerWatts?: number;
}

class ReadingError extends Error {
  constructor(readonly reason: string) { super(reason); this.name = "ReadingError"; }
}

/** Turns a device answer into a reading; anything that does not say what it must is an error. */
export function readSocket(device: YandexDeviceDetail): DeviceReading {
  // Only sockets: a mistyped device id must never switch on a heater.
  if (typeof device?.type !== "string" || !/^devices\.types\.socket(\.|$)/.test(device.type)) throw new ReadingError("not_a_socket");
  if (device.state !== "online" && device.state !== "offline") throw new ReadingError("no_connectivity_state");
  const online = device.state === "online";
  const value = device.capabilities?.find((c) => c.type === ON_OFF)?.state?.value;
  const on = typeof value === "boolean" ? value : undefined;
  if (online && on === undefined) throw new ReadingError("no_on_off_state");
  // An offline device reports its last known values, which are not a reading.
  if (!online) return { online };
  const power = device.properties?.find((p) => (p.state?.instance ?? p.parameters?.instance) === "power")?.state?.value;
  return { online, on, powerWatts: typeof power === "number" && Number.isFinite(power) ? power : undefined };
}

type WatchdogClient = Pick<YandexIoTClient, "getDevice" | "sendDeviceActions">;

export interface SocketWatchdogOptions {
  /** Delay before the first check, so a scrape sees the zeroed counters first (default 45 s). */
  initialDelayMs?: number;
  clientFactory?: () => Promise<WatchdogClient>;
  now?: () => number;
}

export class SocketWatchdog {
  private startTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;
  private reading: DeviceReading | undefined;
  private lastSuccessMs = 0;
  private lastProblem = "";
  private unregister: (() => void) | null = null;

  constructor(
    private readonly config: WatchdogConfig,
    private readonly storage: Pick<IStorage, "getUser" | "getUserByYandexUid" | "getUserCredentials" | "saveUserCredentials">,
    private readonly options: SocketWatchdogOptions = {},
  ) {}

  snapshot(): WatchdogSnapshot {
    return { mode: this.config.mode, lastSuccessSeconds: this.lastSuccessMs / 1000, ...this.reading };
  }

  start(): void {
    if (this.timer || this.startTimer) return;
    this.stopped = false;
    for (const result of ["ok", "error"]) {
      watchdogChecks.inc({ result }, 0);
      watchdogTurnOns.inc({ result }, 0);
    }
    this.unregister = registerWatchdogSource(() => this.snapshot());
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      void this.check();
      this.timer = setInterval(() => void this.check(), this.config.intervalMs);
      this.timer.unref();
    }, this.options.initialDelayMs ?? 45_000);
    this.startTimer.unref();
    logEvent("info", "watchdog_started", { mode: this.config.mode, interval_ms: this.config.intervalMs });
  }

  stop(): void {
    this.stopped = true;
    if (this.startTimer) clearTimeout(this.startTimer);
    if (this.timer) clearInterval(this.timer);
    this.startTimer = this.timer = null;
    this.unregister?.();
    this.unregister = null;
  }

  private async client(): Promise<WatchdogClient> {
    if (this.options.clientFactory) return this.options.clientFactory();
    // The configured ID is the one an account owner can see (account page,
    // alice_get_my_identity): the Yandex account ID, not the storage key.
    const account = await this.storage.getUserByYandexUid(this.config.userId);
    if (!account) throw new ReadingError("account_not_found");
    const userId = account.id;
    const creds = await this.storage.getUserCredentials(userId);
    if (!creds?.yandexAccessToken) throw new ReadingError("account_not_connected");
    return hostedIoTClient(this.storage, userId, creds);
  }

  /** One check; never throws and never overlaps with another. */
  async check(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      let client: WatchdogClient;
      let reading: DeviceReading;
      try {
        client = await this.client();
        reading = readSocket(await client.getDevice(this.config.deviceId));
      } catch (err) {
        this.reading = undefined;
        watchdogChecks.inc({ result: "error" });
        this.report("watchdog_check_failed", problem(err));
        return;
      }
      this.reading = reading;
      this.lastSuccessMs = (this.options.now ?? Date.now)();
      watchdogChecks.inc({ result: "ok" });
      if (reading.online && reading.on) {
        if (this.lastProblem) logEvent("info", "watchdog_recovered");
        this.lastProblem = "";
        return;
      }
      if (this.config.mode !== "keep-on" || this.stopped) {
        this.report("watchdog_socket_not_on", reading.online ? "off" : "offline");
        return;
      }
      // Sent to an offline socket too: its connectivity state can lag, and
      // "on" is harmless to repeat.
      try {
        await this.turnOn(client);
        watchdogTurnOns.inc({ result: "ok" });
        logEvent("warn", "watchdog_turned_on", { was: reading.online ? "off" : "offline" });
        this.lastProblem = "turned_on";
      } catch (err) {
        watchdogTurnOns.inc({ result: "error" });
        this.report("watchdog_turn_on_failed", problem(err));
      }
    } finally {
      this.running = false;
    }
  }

  private async turnOn(client: WatchdogClient): Promise<void> {
    const response = await client.sendDeviceActions([
      { id: this.config.deviceId, actions: [{ type: ON_OFF, state: { instance: "on", value: true } }] },
    ]);
    const device = response.devices?.find((d) => d.id === this.config.deviceId);
    const result = device?.capabilities?.find((c) => c.type === ON_OFF)?.state?.action_result ?? device?.action_result;
    if (response.status !== "ok" || result?.status !== "DONE") {
      throw new ReadingError(/^[A-Z_]{2,40}$/.test(result?.error_code ?? "") ? result!.error_code! : "action_not_done");
    }
  }

  /** Logs a problem when it first appears or changes, not on every check. */
  private report(msg: string, reason: string): void {
    const key = `${msg}:${reason}`;
    if (key === this.lastProblem) return;
    this.lastProblem = key;
    logEvent("warn", msg, { reason });
  }
}

/** A fixed-vocabulary description: an upstream message can carry identifiers. */
function problem(err: unknown): string {
  if (err instanceof ReadingError) return err.reason;
  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  const name = err instanceof Error ? err.name : "unknown";
  return typeof status === "number" ? `${name}_${status}` : name;
}
