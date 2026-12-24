import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OAuthStorage } from "../src/storage/oauth-storage.js";
import { REFRESH_TOKEN_TTL_MS } from "../src/storage/storage-interface.js";

const DAY = 24 * 60 * 60 * 1000;

describe("refresh token lifetime", () => {
  let storage: OAuthStorage;
  const start = Date.parse("2027-01-01T00:00:00Z");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(start);
    storage = new OAuthStorage(":memory:");
  });

  afterEach(() => vi.useRealTimers());

  const save = (refreshExpiresAt?: number) => storage.saveToken({
    accessToken: "at", refreshToken: "rt", clientId: "client", userId: "alice",
    yandexAccessToken: "upstream", scope: "iot:view",
    createdAt: start, expiresAt: start + 30 * DAY, refreshExpiresAt,
  });

  it("outlives the access token and survives pruning", () => {
    save(start + REFRESH_TOKEN_TTL_MS);
    vi.setSystemTime(start + 31 * DAY);
    storage.pruneExpired();
    expect(storage.getToken("at")).toBeNull();
    expect(storage.getTokenByRefreshToken("rt")).toMatchObject({ clientId: "client" });
  });

  it("expires and is pruned after its own lifetime", () => {
    save(start + REFRESH_TOKEN_TTL_MS);
    vi.setSystemTime(start + REFRESH_TOKEN_TTL_MS + 1);
    expect(storage.getTokenByRefreshToken("rt")).toBeNull();
    storage.pruneExpired();
    vi.setSystemTime(start);
    expect(storage.getTokenByRefreshToken("rt")).toBeNull();
  });

  it("falls back to the access expiry for a row without its own", () => {
    save(undefined);
    vi.setSystemTime(start + 31 * DAY);
    expect(storage.getTokenByRefreshToken("rt")).toBeNull();
  });
});
