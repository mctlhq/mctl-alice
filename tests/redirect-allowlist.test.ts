import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { OAuthStorage } from "../src/storage/oauth-storage.js";
import { OAuthController, MetadataResponse } from "../src/auth/oauth-controller.js";
import { parseRedirectAllowlist } from "../src/auth/redirect-allowlist.js";
import { createHttpServer } from "../src/server/http-server.js";
import type { AddressInfo } from "node:net";

const list = "claude.ai,grok.com,oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-,cursor://anysphere.cursor-mcp/oauth/callback";
const google = "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-";

describe("redirect allowlist", () => {
  const allow = parseRedirectAllowlist(list)!;

  it("is off when unset or empty", () => {
    expect(parseRedirectAllowlist(undefined)).toBeUndefined();
    expect(parseRedirectAllowlist("  ")).toBeUndefined();
  });

  it("refuses to start on a malformed entry", () => {
    for (const raw of [",", "*.claude.ai", "claude.ai:443", "localhost", "https://a.example/cb#f", "https://u@a.example/cb"]) {
      expect(() => parseRedirectAllowlist(raw), raw).toThrow();
    }
  });

  it("accepts listed hosts, prefixes, exact URIs and loopback", () => {
    for (const uri of ["https://claude.ai/api/mcp/auth_callback", "https://grok.com/connectors-oauth-exchange-code/", `${google}abc`, "cursor://anysphere.cursor-mcp/oauth/callback", "http://127.0.0.1:5000/cb", "http://localhost/cb", "http://[::1]:1/cb"]) {
      expect(allow.allowsRedirect(uri), uri).toBe(true);
    }
  });

  it("refuses everything else", () => {
    for (const uri of ["https://evil.example/cb", "https://claude.ai.evil.example/cb", "https://sub.claude.ai/cb", "https://claude.ai:444/cb", "https://evil.example@claude.ai/cb", "https://evil.example\\@claude.ai/cb", "http://claude.ai/cb", `${google}x/../../other`, "https://oauth-redirect.googleusercontent.com/r/other", "cursor://anysphere.cursor-mcp/oauth/callback/x", "myapp://cb"]) {
      expect(allow.allowsRedirect(uri), uri).toBe(false);
    }
  });

  it("admits metadata documents only from whole-host entries", () => {
    expect(allow.allowsMetadataDocument("https://claude.ai/oauth/client.json")).toBe(true);
    expect(allow.allowsMetadataDocument(`${google}x`)).toBe(false);
    expect(allow.allowsMetadataDocument("https://evil.example/client.json")).toBe(false);
  });
});

describe("OAuth controller with a redirect allowlist", () => {
  let storage: OAuthStorage;
  let controller: OAuthController;
  let fetched: string[];
  const authorize = (clientId: string, redirectUri: string) =>
    controller.handleAuthorize({ client_id: clientId, redirect_uri: redirectUri, userId: "alice", scope: "iot:view", code_challenge: "a".repeat(43), code_challenge_method: "S256" });

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    storage = new OAuthStorage(":memory:");
    fetched = [];
    controller = new OAuthController({
      baseUrl: "https://alice.mctl.ai", yandexClientId: "app", storage, authRequired: true,
      redirectAllowlist: parseRedirectAllowlist("claude.ai"),
      fetchMetadataDocument: async (url): Promise<MetadataResponse> => {
        fetched.push(url);
        return { status: 200, contentType: "application/json", body: JSON.stringify({ client_id: url, client_name: "C", redirect_uris: ["https://claude.ai/cb", "https://evil.example/cb"] }) };
      },
    });
    storage.saveUser({ id: "alice", yandexUid: "alice", createdAt: Date.now(), updatedAt: Date.now() });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    storage.close();
  });

  it("registers only when every redirect URI is allowed", async () => {
    await expect(controller.registerClient({ redirect_uris: ["https://claude.ai/cb", "http://127.0.0.1/cb"] })).resolves.toHaveProperty("client_id");
    await expect(controller.registerClient({ redirect_uris: ["https://claude.ai/cb", "https://evil.example/cb"] })).rejects.toMatchObject({ code: "invalid_redirect_uri" });
  });

  it("stops a client stored before the list was narrowed", async () => {
    storage.saveClient({ clientId: "old", clientSecret: "", clientName: "Old", redirectUris: ["https://evil.example/cb"], createdAt: Date.now() });
    expect(await authorize("old", "https://evil.example/cb")).toMatchObject({ error: "invalid_request" });
  });

  it("applies to the redirect URIs of an admitted metadata document", async () => {
    const id = "https://claude.ai/client.json";
    expect(await authorize(id, "https://claude.ai/cb")).toMatchObject({ type: "consent" });
    expect(await authorize(id, "https://evil.example/cb")).toMatchObject({ error: "invalid_request" });
  });

  it("neither fetches nor trusts a cached document from an unlisted host", async () => {
    const id = "https://evil.example/client.json";
    expect(await authorize(id, "https://claude.ai/cb")).toMatchObject({ error: "invalid_request" });
    expect(fetched).toEqual([]);
    storage.saveClient({ clientId: id, clientSecret: "", clientName: "Cached", redirectUris: ["http://127.0.0.1/cb"], createdAt: Date.now() });
    expect(await authorize(id, "http://127.0.0.1/cb")).toMatchObject({ error: "invalid_request" });
  });
});

describe("OAUTH_ALLOWED_REDIRECT_HOSTS wiring", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("reaches the registration endpoint", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("OAUTH_ALLOWED_REDIRECT_HOSTS", "claude.ai");
    const storage = new OAuthStorage(":memory:");
    const server = createHttpServer(0, { oauthStorage: storage, enableSampler: false });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/oauth/register`;
    const register = (uri: string) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: [uri] }) });
    try {
      expect((await register("https://claude.ai/cb")).status).toBe(201);
      const refused = await register("https://evil.example/cb");
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ error: "invalid_redirect_uri" });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      storage.close();
    }
  });
});
