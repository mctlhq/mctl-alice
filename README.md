# mctl-alice

Model Context Protocol (MCP) server for controlling **Yandex Station (Алиса)** smart speakers and smart home devices through the official Yandex Smart Home API and, optionally, the unofficial Quasar API.

Enables AI assistants (Claude, ChatGPT, Codex, Antigravity, OpenClaw, Cursor, etc.) to speak through your Alice speakers, send voice commands, control volume and playback, and manage your smart home.

---

## Deployment Modes

### 1. Hosted Multi-Tenant SaaS (Recommended)
You can connect your AI assistant directly to our hosted cloud gateway at **`https://alice.mctl.ai`**:

1. Open **`https://alice.mctl.ai`** in your browser.
2. Click **Войти через Яндекс ID** to authenticate your Yandex Smart Home.
3. Configure **Quasar Cookie** (via QR code) if you wish to control smart speakers with TTS phrases.
4. Add the MCP endpoint to your client:
   - **Claude Desktop / Codex / ChatGPT MCP**: `https://alice.mctl.ai/mcp`
   - Complete the standard OAuth 2.1 consent screen in your client.

### 2. Self-Hosted (Docker)
You can deploy your own instance of `mctl-alice` using Docker:

```bash
docker run -d \
  --name mctl-alice \
  -p 8080:8080 \
  -v $(pwd)/data:/app/data \
  -e AUTH_REQUIRED=true \
  -e PUBLIC_BASE_URL=https://your-domain.com \
  -e ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef \
  -e YANDEX_CLIENT_ID=your_yandex_client_id \
  -e YANDEX_CLIENT_SECRET=your_yandex_client_secret \
  ghcr.io/mctlhq/mctl-alice:<version>   # e.g. 2.2.7, see Releases
```

Set `PUBLIC_BASE_URL` to the exact origin browsers use to reach the server. With `AUTH_REQUIRED=true`, the account pages, the consent form and the credential forms accept a `POST` only from that origin. Without auth, they and browser requests to `/mcp` and `/api/*` are accepted only from that origin or from a loopback host (`localhost`, `127.0.0.1`, `[::1]`). Pages still load from any name, but a server reached as `http://nas.local:3000` without a matching `PUBLIC_BASE_URL` rejects its own forms and requests with 403.

### Request limits

With `AUTH_REQUIRED=true` any client may register by default. Set `OAUTH_ALLOWED_REDIRECT_HOSTS` to a comma-separated list to limit this. An entry is a host (`claude.ai`: any https redirect on it, and client metadata documents served from it), a host with a path prefix (`example.com/r/custom-`: redirects only), or a full redirect URI matched exactly (`cursor://anysphere.cursor-mcp/oauth/callback`). Loopback `http` redirects are always accepted. The list is also applied at authorization, so an already registered client outside it can no longer start a new authorization; issued tokens keep refreshing. A malformed entry stops startup.

Bodies are capped at 64 KiB (forms) and 1 MiB (MCP/REST JSON, `MAX_MCP_BODY_BYTES`), and OAuth, sign-in and MCP routes are rate limited per client (`RATE_LIMIT_REGISTER|TOKEN|AUTHORIZE|LOGIN|QR|QRSTATUS|ACCOUNT|MCP|DIALOGS`, requests per minute). Behind a reverse proxy set `CLIENT_IP_HEADER` to a header the proxy overwrites with the client address (`cf-connecting-ip` behind Cloudflare), or `TRUST_PROXY_HOPS` to the number of trusted proxies so the address is taken from `X-Forwarded-For`; set either only behind a proxy you control, since otherwise clients can spoof their rate-limit key. See `SECURITY.md` for the defaults.

### Telemetry retention

Telemetry samples older than `TELEMETRY_RETENTION_DAYS` (default `30`) are deleted in every mode, whether or not this instance samples: one minute after start and then every 6 hours, in batches of 5,000 rows. Each run logs one line with the number of rows deleted and the duration.

### Socket watchdog

Hosted mode only, off by default. It keeps one smart socket of one account switched on, for a socket that powers an always-on host. Set `DEVICE_WATCHDOG_MODE` to `keep-on` (or `observe` to publish readings without sending anything, for maintenance), `DEVICE_WATCHDOG_USER_ID` to the account ID shown on the account page (the one `alice_get_my_identity` returns), `DEVICE_WATCHDOG_DEVICE_ID` to the socket's device ID, and optionally `DEVICE_WATCHDOG_INTERVAL_MS` (default 60000, 10000 to 3600000). It reads the socket with the account's stored Yandex credentials and, when it is not confirmed on, sends "on"; it never sends "off", and it ignores any device that is not a socket. A failed read publishes no state. While the socket has no power or network, commands cannot reach it. Metrics: `mctl_alice_watchdog_info`, `_last_success_timestamp_seconds`, `_socket_online`, `_socket_on`, `_socket_power_watts`, `_checks_total` and `_turn_on_total`.

### Yandex Dialogs skills

Off unless configured. `POST /dialogs/<skill_id>/<secret>` answers Yandex Dialogs webhooks for private skills: release and service status read from the mctl API, help, and a greeting. Set `DIALOGS_SKILLS` to a JSON array of skills, each with `skillId`, `secretSha256` (hex SHA-256 of the secret path segment, for example `printf %s "$SECRET" | shasum -a 256`), `team` (the mctl team whose services it reports), `defaultService` (reported when a phrase names none), and optional `aliases` (spoken name fragment in lower case → service name; configured service names are recognised too, as whole words, and the longest configured match wins, the one said first between equally long ones; a service that is not configured is never guessed from the phrase, the default is reported instead). Each skill needs its own secret. A malformed value stops startup with an error that names the entry and field, never the value. Status comes from `mctl_get_service_status` on `DIALOGS_MCTL_MCP_URL` (default `https://api.mctl.ai/mcp`; it must be `https`, or `http` only to localhost, or startup stops) with the read-only bearer token in `DIALOGS_MCTL_TOKEN`; without a token, status questions get a "not available" reply. Dialogs requests are not signed: the secret in the path is the only credential, compared as a hash (the user id inside a request is written by the caller, so it is not used for access control; keep the skill private in the Dialogs console), and a wrong secret, an unknown skill or a `session.skill_id` that does not match the path answers `404`. Replies are built from fixed templates: only known health and sync states, a checked version and the requested service name are spoken, never text returned by the status source; a status answer is trusted only with the fields the mctl API sends and only for the asked service and its ArgoCD application (anything else, including an unknown field or a repeated key, is reported as unavailable, not as a missing service), and a "Healthy" that comes with an ArgoCD health message is spoken as unknown. One MCP client is kept connected; it is rebuilt only when the connection itself fails, not after an error answer from the server. The status lookup gets 2.5 s of the 4.5 s Dialogs allows; past it the skill says it did not get the status in time. Metrics labels and the request log use the route template `/dialogs/*`; the per-request `dialogs` log line records the skill id (the public half of the URL) and never the secret.

### Metrics

Set `METRICS_PORT` (for example `9464`) to serve Prometheus metrics at `GET /metrics` on a separate listener; unset, no metrics are served. The application port never answers `/metrics`. The metrics listener binds all interfaces and has no authentication, so expose only the application port through your proxy and firewall the metrics port (on a host-network or plain Docker install, do not publish it). A metrics port that cannot be bound is logged and leaves the application running without metrics. Metrics: `mctl_alice_http_requests_total` (route template, method, status class), `mctl_alice_auth_failures_total` (reason), `mctl_alice_rate_limited_total` (bucket), `mctl_alice_upstream_requests_total` and `mctl_alice_upstream_request_duration_seconds` (Yandex upstream and outcome), and `mctl_alice_build_info`. Label values come from fixed sets; no path, query string or token reaches a label.

---

## Available MCP Tools

| Tool Name | Scope | Description |
| :--- | :--- | :--- |
| `alice_list_devices` | `iot:view` | Lists speakers, rooms, smart home devices and scenarios. |
| `alice_get_device_state` | `iot:view` | Returns the current state, capabilities and sensor values of a device. |
| `alice_get_home_summary` | `iot:view` | Returns a readable overview of rooms and devices. |
| `alice_get_device_history` | `iot:view` | Returns stored telemetry samples. The hosted service does not sample telemetry and answers that no history is recorded. |
| `alice_get_my_identity` | `iot:view` | Returns the stable ID of the mctl-alice account the token belongs to (the ID shown on the account page) and nothing else. Hosted service only. |
| `alice_control_device` | `iot:control` | Turns a device on or off and sets temperature or mode. |
| `alice_set_light` | `iot:control` | Sets a light's power, brightness, color temperature or scene. |
| `alice_control_room` | `iot:control` | Controls every device of a category in a room or the whole home, e.g. all lights off. |
| `alice_trigger_scenario` | `iot:control` | Runs a scenario defined in Yandex Smart Home. |
| `alice_set_volume` | `iot:control` | Sets speaker volume (1 to 10). |
| `alice_media_control` | `iot:control` | Playback commands: play, pause, stop, next, previous. |
| `alice_play_music` | `iot:control` | Starts music on one speaker, named by its exact ID, from a short text query (artist, track, genre). Not a free-form command. |
| `alice_say_phrase` | `quasar` | Makes a speaker say arbitrary text (TTS). |
| `alice_send_command` | `quasar` | Sends a text command as if spoken, e.g. "Включи джаз". |

The read-only tools also accept a token with only `iot:control`. `quasar` tools need the Quasar connection described below.

The write tools refuse a value they cannot set as asked: a volume, brightness, color temperature or temperature outside the range the device reports, a scene or mode the device does not list, or a setting the device has no capability for. The error names the allowed range and nothing is sent to Yandex. `alice_list_devices` also returns `structuredContent.devices` with the ID, name, room, household and raw type of every device.

The full tool surface is committed in [`docs/tool-descriptors.json`](docs/tool-descriptors.json) and kept equal to the code by a test. Changing a tool that another service pins needs a matching update there: see [the tool surface runbook](docs/runbooks/tool-surface.md).

## How data flows

```mermaid
flowchart LR
  C[AI client] -- "MCP + OAuth 2.1 token (iot:view / iot:control / quasar)" --> S[mctl-alice]
  S -- "official Smart Home API, your Yandex OAuth token" --> Y[Yandex Smart Home]
  S -. "unofficial Quasar API, your Yandex web session (optional)" .-> Q[Yandex Quasar]
  Q -- "mctl-* scenario per speaker" --> SP[Your speakers]
  Y --> D[Your devices]
  S --- DB[(PostgreSQL: encrypted Yandex credentials, hashed client tokens)]
```

- **Official API.** Device listing, state and control use the documented Yandex Smart Home API with the OAuth token you grant at sign-in.
- **Unofficial API.** Speech and text commands use Quasar, the internal API of the Yandex web interface, with your Yandex web session cookie. Yandex does not support it for third parties and may change it without notice, and the session grants broader access than OAuth. It is off until you connect it, and disconnecting removes the cookie and the `mctl-*` scenarios.
- **What is stored, where and for how long** is listed on the [privacy page](https://alice.mctl.ai/privacy).

## Not affiliated with Yandex

mctl-alice is an independent project. It is not affiliated with, endorsed or supported by Yandex. Yandex, Alice (Алиса) and Yandex Station are trademarks of their respective owners.

---

## Security Architecture & Threat Model

- **Multi-Tenant Cryptographic Isolation**: All upstream access tokens, refresh tokens, and Quasar session cookies are encrypted at rest using **AES-256-GCM**. The `userId` is passed as Additional Authenticated Data (AAD), cryptographically binding ciphertext to the user's record.
- **Hashed Bearer Secrets**: MCP access and refresh tokens, authorization codes, browser session ids and login-transaction keys are stored only as SHA-256 digests. Rows written by versions before 2.2.3 are rewritten on PostgreSQL in a second step, see [Upgrading to hashed secrets](#upgrading-to-hashed-secrets).
- **Granular Scopes**: AI client grants are scoped to `iot:view`, `iot:control`, and `quasar`.
- **Operator Trust Boundary**: Because `mctl-alice` acts as an MCP proxy to Yandex Cloud, upstream tokens must be held in process memory at the moment of request dispatch. We transparently disclose that the infrastructure operator has access to the runtime environment, and envelope encryption protects data-at-rest.
- **Data Erasure**: Users can revoke AI client access and permanently delete all stored data with a single click at `/account`.


### Upgrading to hashed secrets

Pods from before 2.2.3 look secrets up by their raw value, so on a shared PostgreSQL database the rewrite is a separate, operator-triggered step:

1. Deploy the new version without `REHASH_STORED_SECRETS`. New secrets are stored hashed, old rows keep working through a raw-value fallback, and each start logs how many stored secrets are still in clear text.
2. Once no pre-2.2.3 pod serves traffic, set `REHASH_STORED_SECRETS=true`. The next start rewrites the remaining rows in one transaction and logs the count.
3. Unset the variable again once the log reports no clear-text rows; leaving it set only repeats a no-op scan on every start.

SQLite deployments run a single process, so they rehash on start without a flag.

### Rotating the encryption key

`ENCRYPTION_KEY` alone encrypts everything in the unversioned `v1` envelope. For rotation, configure named keys: `ENCRYPTION_KEYS` lists `id:key` pairs separated by commas (each key 32 bytes as 64 hex or 44 standard base64 characters, e.g. `openssl rand -base64 32`; no passphrases; ids of `[A-Za-z0-9_-]`), and `ENCRYPTION_KEY_ID` names the one new values are encrypted under, as `v2:<id>:iv:tag:ct`; without it, new values stay `v1`. Every listed key decrypts values written under its id; a value under an id that is not listed fails closed (HTTP 503), it is never treated as plaintext. An inconsistent configuration stops the server at startup.

1. **Deploy this version first.** Releases before key ids treat a `v2` value as plaintext and would send ciphertext upstream as a token. Set `ENCRYPTION_KEY_ID` only once no older pod serves traffic, as a separate change after the version rollout, also with a single replica.
2. **Add the new key.** List it next to the current one, e.g. `ENCRYPTION_KEYS=k2:<new>` while keeping `ENCRYPTION_KEY` for existing `v1` values (or `ENCRYPTION_KEYS=k1:<old>,k2:<new>` when rotating away from a named key). With more than one replica, first roll out the list without changing `ENCRYPTION_KEY_ID`, so every pod can read the new key before any pod writes with it; then set `ENCRYPTION_KEY_ID=k2`.
3. **Re-encrypt.** Set `REENCRYPT_STORED_CREDENTIALS=true` and restart. Shortly after start, a background pass rewrites stored credentials that are not under the active key, one conditional update per value (a value changed by a request in the meantime is left alone, it already uses the active key), and logs how many were stale, rewritten and undecryptable. Without the flag the pass only reports. On PostgreSQL the server does not wait for the pass; on SQLite it runs during start. Either way a failed pass is logged, the server keeps serving, and the pass runs again on the next start.
4. **Retire the old key.** Once a start reports `0` stale (or only values reported as undecryptable, which no configured key opens and which you decide to drop), unset `REENCRYPT_STORED_CREDENTIALS`, then wait at least 10 minutes (login, consent and QR transactions are encrypted too, are not counted, and live 10 minutes) and remove the old key (`ENCRYPTION_KEY` or its `ENCRYPTION_KEYS` entry). Keep a copy of it until the backups taken before step 3 have aged out: they still need it (a point-in-time restore within the 14-day backup retention needs the key that was active at the target time; see [the restore runbook](docs/runbooks/restore-database.md)).

---

## License

Apache-2.0. See [LICENSE](LICENSE) for details.
