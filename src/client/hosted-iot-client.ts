import { YandexIoTClient } from "./yandex-api.js";
import { userRef } from "./upstream.js";
import type { IStorage, UserCredentials } from "../storage/storage-interface.js";

/**
 * The IoT client of one hosted account. A refreshed token is written back only
 * if the account still exists and its connection has not changed since `creds`
 * was read.
 */
export function hostedIoTClient(
  storage: Pick<IStorage, "getUser" | "getUserCredentials" | "saveUserCredentials">,
  userId: string,
  creds: UserCredentials,
): YandexIoTClient {
  return new YandexIoTClient(creds.yandexAccessToken, {
    credentialsMode: "hosted", refreshToken: creds.yandexRefreshToken, userRef: userRef(userId),
    onRefresh: async (accessToken, refreshToken, expiresIn) => {
      if (!await storage.getUser(userId)) throw new Error("Account deleted");
      const current = await storage.getUserCredentials(userId);
      if (!current || current.yandexAccessToken !== creds.yandexAccessToken) throw new Error("Connection changed; retry");
      await storage.saveUserCredentials(userId, { ...current, yandexAccessToken: accessToken,
        yandexRefreshToken: refreshToken || undefined,
        yandexExpiresAt: expiresIn ? Date.now() + expiresIn * 1000 : undefined });
    },
  });
}
