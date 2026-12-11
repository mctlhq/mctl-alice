# Changelog

Versions follow semantic versioning; tags carry no `v` prefix. Full notes for
every version are on the [Releases page](https://github.com/mctlhq/mctl-alice/releases).

## [2.23.0](https://github.com/mctlhq/mctl-alice/compare/2.22.1...2.23.0) (2026-12-11)


### Features

* **setup:** list Codex among the tested clients ([5db32f1](https://github.com/mctlhq/mctl-alice/commit/5db32f106d4c283d2b55d611eab625d28bae07c2))
* **setup:** list Codex among the tested clients ([f99422b](https://github.com/mctlhq/mctl-alice/commit/f99422b57c62b4cd00f8b33cf82fe6c81f00c283))

## [2.22.1](https://github.com/mctlhq/mctl-alice/compare/2.22.0...2.22.1) (2026-12-04)


### Bug Fixes

* **watchdog:** look the account up by its Yandex account ID ([44b0318](https://github.com/mctlhq/mctl-alice/commit/44b0318b44d15821335c0ac30c3119d5c6088423))
* **watchdog:** look the account up by its Yandex account ID ([d0c2ee4](https://github.com/mctlhq/mctl-alice/commit/d0c2ee4c5ffdd03398d511e1d03430b71a485a47)), closes [#230](https://github.com/mctlhq/mctl-alice/issues/230)

## [2.22.0](https://github.com/mctlhq/mctl-alice/compare/2.21.0...2.22.0) (2026-12-04)


### Features

* watchdog that keeps a configured smart socket on ([2816463](https://github.com/mctlhq/mctl-alice/commit/28164635bfca861d6b4323cebb4f5a60358bc575))
* watchdog that keeps a configured smart socket on ([c687c39](https://github.com/mctlhq/mctl-alice/commit/c687c39abaf6d487ddc7bb37855c7506d02d8f51))

## [2.21.0](https://github.com/mctlhq/mctl-alice/compare/2.20.3...2.21.0) (2026-12-03)


### Features

* **auth:** optional allowlist for OAuth client hosts ([53079dd](https://github.com/mctlhq/mctl-alice/commit/53079ddd1a85f9d6d05b3413aeb3d81ac139ab9a))
* **auth:** optional allowlist for OAuth client hosts ([31c35ea](https://github.com/mctlhq/mctl-alice/commit/31c35eaeddfeca90deeae9bab2653f39df2f0c93))

## [2.20.3](https://github.com/mctlhq/mctl-alice/compare/2.20.2...2.20.3) (2026-11-29)


### Bug Fixes

* check playback actions against commandMap own keys ([b383fa4](https://github.com/mctlhq/mctl-alice/commit/b383fa4c95f68e3c835124ec166edeb83097b86c))
* send alice_media_control through the narrow Quasar path ([19d512a](https://github.com/mctlhq/mctl-alice/commit/19d512a9cf62b47a9f38f1dc1ccc98c1e51b28f3))
* send alice_media_control through the narrow Quasar path ([b8b2326](https://github.com/mctlhq/mctl-alice/commit/b8b23269bd8f0b9a85f70919683da05b877b0b2e))

## [2.20.2](https://github.com/mctlhq/mctl-alice/compare/2.20.1...2.20.2) (2026-11-28)


### Bug Fixes

* give alice_set_volume the narrow Quasar path under iot:control ([b9b7d14](https://github.com/mctlhq/mctl-alice/commit/b9b7d144acda5a12d351408cb5812637f8692ed3))
* give alice_set_volume the narrow Quasar path under iot:control ([244ee6f](https://github.com/mctlhq/mctl-alice/commit/244ee6f378e11be82775535ce1d559c4a485c846)), closes [#218](https://github.com/mctlhq/mctl-alice/issues/218)

## [2.20.1](https://github.com/mctlhq/mctl-alice/compare/2.20.0...2.20.1) (2026-11-27)


### Bug Fixes

* give iot:control grants the Quasar path for play_music only ([718d850](https://github.com/mctlhq/mctl-alice/commit/718d850f6ab61a5dd85aa28d909aebcaa36eba86))
* give iot:control grants the Quasar path for play_music only ([69b3810](https://github.com/mctlhq/mctl-alice/commit/69b38104a195a4a0b39f775b0eae95c426170c59)), closes [#213](https://github.com/mctlhq/mctl-alice/issues/213)

## [2.20.0](https://github.com/mctlhq/mctl-alice/compare/2.19.0...2.20.0) (2026-11-27)


### Features

* play music through the Quasar scenario when IoT has no text_action ([42db525](https://github.com/mctlhq/mctl-alice/commit/42db525274400e5d0952bb8fc27aacd265d26fb4))
* play music through the Quasar scenario when IoT has no text_action ([ba8d983](https://github.com/mctlhq/mctl-alice/commit/ba8d983be3a2f96a2621597f04e8783d23726f20)), closes [#213](https://github.com/mctlhq/mctl-alice/issues/213)

## [2.19.0](https://github.com/mctlhq/mctl-alice/compare/2.18.0...2.19.0) (2026-11-24)


### Features

* **tools:** add alice_play_music, list every device, refuse bad values ([04df5b3](https://github.com/mctlhq/mctl-alice/commit/04df5b355f892e50c4e5058f029ea0b2bec066b9))
* **tools:** alice_play_music, ids for every device, refuse instead of clamp ([5f6755b](https://github.com/mctlhq/mctl-alice/commit/5f6755b7ae9e8764952dad4e5cb7eaabc78ca48c))


### Bug Fixes

* **tools:** compare alice_play_music query words in one script and form ([ac28a08](https://github.com/mctlhq/mctl-alice/commit/ac28a0851648b3b098be27334f16501c71c50b0e))
* **tools:** keep a second request out of the alice_play_music query ([6bd033f](https://github.com/mctlhq/mctl-alice/commit/6bd033fc72940acd60bd4297957dd59ac49f5e71))

## [2.18.0](https://github.com/mctlhq/mctl-alice/compare/2.17.1...2.18.0) (2026-11-24)


### Features

* **tools:** add read-only alice_get_my_identity tool ([148cab1](https://github.com/mctlhq/mctl-alice/commit/148cab11f31c870f9905d2085731cae3c1124454))
* **tools:** add read-only alice_get_my_identity tool ([53ab30a](https://github.com/mctlhq/mctl-alice/commit/53ab30a8f44045a13c0a0b102d5a4bb346e16ae1))
* **tools:** commit the tool surface and guard the PA pin ([6252c50](https://github.com/mctlhq/mctl-alice/commit/6252c5084b8b32ad0fff6fbffd89e27ed5c6bea8)), closes [#191](https://github.com/mctlhq/mctl-alice/issues/191)
* **tools:** tool-surface descriptor and PA pin drift guard ([7163af5](https://github.com/mctlhq/mctl-alice/commit/7163af5e2b8b15734b441a77e1585b7121d6cfc1))


### Bug Fixes

* **tools:** keep annotation key order stable for pinned tools ([673729c](https://github.com/mctlhq/mctl-alice/commit/673729c530052db4cba336b4e1516bf5819acb41))

## [2.17.1](https://github.com/mctlhq/mctl-alice/compare/2.17.0...2.17.1) (2026-11-23)


### Bug Fixes

* **oauth:** leave the consent form through a refresh, not a redirect ([99522a5](https://github.com/mctlhq/mctl-alice/commit/99522a5d8cddeec795646a3e85efccbd0e5578cf))
* **oauth:** leave the consent form through a refresh, not a redirect ([28b8b4e](https://github.com/mctlhq/mctl-alice/commit/28b8b4e5c3161a5881c6e3c42d26d70b71589900)), closes [#197](https://github.com/mctlhq/mctl-alice/issues/197)

## [2.17.0](https://github.com/mctlhq/mctl-alice/compare/2.16.0...2.17.0) (2026-11-23)


### Features

* **seo:** add FAQ and setup guide for ChatGPT and Yandex Station integration ([3d005e1](https://github.com/mctlhq/mctl-alice/commit/3d005e198349307c23c6689254d7e2b258fc9fc5))
* **seo:** add FAQ and setup guide for ChatGPT and Yandex Station integration ([2adcb67](https://github.com/mctlhq/mctl-alice/commit/2adcb67bfb80eae48884e7ce057ff2434c234524))


### Bug Fixes

* **seo:** dynamic slot for MCP URL in setup guide copy ([47e05f9](https://github.com/mctlhq/mctl-alice/commit/47e05f9df0fee061cd9d1f525013fd17eedf6039))

## [2.16.0](https://github.com/mctlhq/mctl-alice/compare/2.15.1...2.16.0) (2026-11-21)


### Features

* **logging:** one JSON line per request and per tool call ([a1428cc](https://github.com/mctlhq/mctl-alice/commit/a1428cc043c894425a1b5371f1c97d48b2bbe248))
* **logging:** one JSON line per request and per tool call ([a096cbe](https://github.com/mctlhq/mctl-alice/commit/a096cbe6041461b5267984b05487fa75ec938f4b))
* **tools:** annotate all 12 tools; keep the history tool off the portal ([efa0f93](https://github.com/mctlhq/mctl-alice/commit/efa0f93e6cd23c692031402270d6ccf6a9a809f3))
* **tools:** annotate all 12 tools; keep the history tool off the portal ([ed24424](https://github.com/mctlhq/mctl-alice/commit/ed24424dd695af677f0e84cea0f245f7b0a1e9d2))

## [2.15.1](https://github.com/mctlhq/mctl-alice/compare/2.15.0...2.15.1) (2026-11-18)


### Bug Fixes

* **a11y:** contrast of the BETA chip on a light OS and the footer link ([8f0c9b7](https://github.com/mctlhq/mctl-alice/commit/8f0c9b781006e091c5df8fc3f24068c8f27a3901))
* **a11y:** contrast of the BETA chip on a light OS and the footer link ([65d360a](https://github.com/mctlhq/mctl-alice/commit/65d360a4975f58d4d6f763e6ac14128fac5c74cc))

## [2.15.0](https://github.com/mctlhq/mctl-alice/compare/2.14.0...2.15.0) (2026-11-18)


### Features

* **site:** English gets its own crawlable URLs under /en/ ([61da081](https://github.com/mctlhq/mctl-alice/commit/61da0818af79f07e1e1490b2e94cd315357ffd13))


### Bug Fixes

* **web:** trim home meta description to under 160 chars ([cbaeb41](https://github.com/mctlhq/mctl-alice/commit/cbaeb41604adb7a35a1a81dbfbac2c0f5df7c543))
* **web:** trim home meta description to under 160 chars ([7a0d3ff](https://github.com/mctlhq/mctl-alice/commit/7a0d3ff965e1c1329678fe77b60aff4409cbf2e9))

## 2.11.2 (2026-11-06)

- Say that backups last about 14 days rather than at most 14 days (#160).

## 2.11.1 (2026-11-06)

- Name the operator and a contact address on the privacy page (#158).

## 2.11.0 (2026-11-06)

- Correct public claims about analytics, tenant isolation and scenario removal, and remove pictographs from the site (#153).
- Send HSTS on https deployments, delete expired records on a 6-hour schedule, and publish a Safe Harbor scope; the about page now lists contacts only (#155).

## 2.10.0 (2026-11-06)

- Make the bilingual Alice setup guide describe its smart-home connection intent, prerequisites and first read-only check (#152).

## 2.9.0 (2026-11-05)

- Add bilingual contextual links to Telegram MCP, the MCTL platform and platform documentation (#150).
- Align the embedded site version and asset cache keys with the release tag.

## 2.8.0 (2026-11-05)

- Support crawler HEAD requests for robots.txt and sitemap.xml (#149).

## 2.7.0 (2026-11-05)

- Add cookieless Umami tracking on public marketing and setup pages with strict CSP (#144).

## 2.6.0 (2026-11-01)

- The home-page strip counts only accounts that hold credentials and have
  connected at least one MCP client, and shows how many connected through
  ChatGPT, Claude or another client. The family comes from the client name
  given at registration, so it is a self-reported label (#142).

## 2.5.0 (2026-11-01)

- The home page shows live usage numbers (tool calls, connected accounts,
  active in the last 30 days, sessions online), served from `GET /api/stats`
  as aggregates only. A new table `tool_call_daily` is created on start; the
  call counter begins at the release (#137).
- A storage failure now logs the method, error class and code before it is
  answered 503, so an outage such as the one on 2026-10-31 names its cause
  (#138).
- The ChatGPT setup steps describe the current flow (Plugins, add a custom MCP
  server); the Developer mode path is gone (#139).
- The open-streams gauge sums one source per server and drops a closed
  server's share (#140).

## 2.4.0 (2026-11-01)

- New gauge `mctl_alice_sse_streams_open` (legacy SSE streams currently open),
  read at scrape time so a missed close cannot make it drift (#129).
- Calls answered 429, or redirected to a captcha page, now count under a new
  `blocked` upstream outcome, so Yandex throttling an egress IP can be told
  apart from Yandex being down (#134).
- `getUserInfo` shares one 15 s budget between the Yandex IoT call and the
  Quasar fallback; a hung IoT call no longer adds a further 10 s (#135).
- `/readyz` checks storage with `SELECT 1` instead of a statistics scan
  (#128), and a tool call re-checks the user's credentials at most once per
  second instead of twice, cutting database reads from 6 to 3 (#130).

## 2.3.0 (2026-11-01)

- A failed or timed-out call to Yandex now writes one `[upstream-failure]`
  log line with the upstream, outcome, elapsed time, error class, the network
  cause code (for example `ECONNRESET`) and an 8-hex tag of the user, so
  `MctlAliceUpstreamErrorRatioHigh` can be traced to a cause and to a user
  count. Messages, URLs, headers and bodies are never logged (#126).
- The landing page targets a quick-win search query and carries FAQ and
  breadcrumb structured data (#125); ecosystem services are cross-linked and
  the application schema is added (#124).

## 2.2.15 (2026-10-31)

- The landing and account pages take their design tokens from
  `@mctlhq/css` 0.19.0 (was 0.5.0); `scripts/sync-tokens.mjs` now lives in
  this repository (`npm run sync:tokens` / `check:tokens`). No visual change
  (#122).
- Dependency updates: `@hono/node-server` 2.1.5, `@modelcontextprotocol/sdk`
  1.32.2, `dotenv` 18.0.9, `body-parser` 2.4.0, `fast-uri` 3.1.9
  (#113, #114, #118, #119, #121).

## 2.2.14 (2026-10-25)

- An owner's Quasar proxy scenario keeps its own voice trigger on every
  update, so speech and text commands no longer fail with "the activation
  phrase is already in use" next to a proxy created before ownership was
  recorded (#115).

## 2.2.13 (2026-10-25)

- Quasar reads its CSRF token from `yandex.ru/iot/`: since 2026-10-23
  `yandex.ru/quasar` resets every connection, which broke speech, text
  commands and scenarios through the web session. The cookie setup guide
  links the working page (#111).

## 2.2.12 (2026-10-23)

- Runs on Node 24 LTS (base image, CI and `@types/node`) (#107).
- TypeScript 7 for builds; emitted JavaScript is unchanged (#88).
- `/readyz` runs one storage check at a time with a 3 s deadline
  (`readinessTimeoutMs`); a stalled check answers 503 instead of hanging (#108).
- Cancelled upstream calls are counted as `cancelled`, not `timeout`, and
  answer 504; Passport error bodies are always sanitised; Quasar error bodies
  are read only up to 4 KiB (#108).
- Tests never reach the network or write `./data/` (#108).

## 2.2.11 (2026-10-23)

- Telemetry retention runs in every mode, hosted included, and prunes rows of
  all owners in small batches; device history answers with a clear error in
  hosted mode (#98).
- Review follow-ups (#99): a caller's deadline is reported as a cancellation,
  not an upstream timeout; Yandex response bodies are read inside the request
  deadline (504 on a stall); Smart Home API timeouts answer 504; `/account/*`
  has its own rate-limit bucket (`RATE_LIMIT_ACCOUNT`); `/readyz` probes share
  one storage check per second; a metrics listener bind failure no longer
  stops the app and `METRICS_PORT` accepts digits only; public pages answer
  HEAD and stay indexable without a canonical URL; font URLs carry a content
  hash; hosted mode warns at startup when `PUBLIC_BASE_URL` is unset.
- Tests use a private in-memory telemetry database (#105).
- Dependencies: MCP SDK 1.32.1, zod 4.6.7, pg 8.23.1, dotenv 18.0.8,
  hono 4.13.13, ip-address 10.7.4; Vitest 5 for tests; GitHub Actions bumps
  and the reviewer workflow pin (#80-#89, #100-#104).

## 2.2.10 (2026-10-22)

- The OAuth consent page names the Yandex account being connected, explains
  each permission in plain language, warns that access covers the whole home
  and summarises retention; QR sign-in starts only on request and explains the
  broader session it grants (#92).
- Reusing a spent authorization code or a rotated refresh token revokes the
  tokens issued from that grant; client metadata fetches have an overall
  deadline; an ambiguous room in the home summary is an error (#96).
- Prometheus metrics on a separate listener (`METRICS_PORT`): HTTP status
  classes, auth failures, rate-limit hits and Yandex upstream outcomes (#93).
- Site: `/setup` guide, tested clients, data export and revocation steps,
  self-hosted fonts, og:image, sitemap, canonical links, HTML 404 for
  browsers and an accessibility pass (#95).
- Tests for code and refresh replay, concurrent refresh, client metadata
  fetch guards, ambiguous names and concurrent users (#94).

## 2.2.9 (2026-10-22)

- `CLIENT_IP_HEADER` keys rate limits by a single-valued header the proxy
  overwrites (`cf-connecting-ip` behind Cloudflare), so anonymous clients
  behind a shared ingress no longer share one budget (#90).

## 2.2.8 (2026-10-22)

- Request bodies are capped (64 KiB for forms, 1 MiB for MCP, 413 above),
  sign-in, OAuth and MCP endpoints are rate limited (429 with `Retry-After`),
  JSON-RPC batches are bounded, and every Yandex call has a timeout (504) with
  sanitized error text (502) (#75, closes #74).
- Honest data-flow and privacy text, a data inventory with retention, a
  non-affiliation disclaimer, corrected README tool list (#78).

## 2.2.7 (2026-10-22)

- Database restore runbook and the read-only `restore-check` tool (#73).

## 2.2.6 (2026-10-21)

- Self-hosted mode accepts browser requests and form posts only from its own
  origin or a loopback host; every sign-in is a one-time transaction bound to
  the browser that started it; the CLI auth helper listens on 127.0.0.1 only.

## 2.2.5 (2026-10-21)

- Encryption key ids (`ENCRYPTION_KEYS`, `ENCRYPTION_KEY_ID`) and an opt-in
  re-encryption pass for key rotation (#68).

## 2.2.4 (2026-10-21)

- Content-Security-Policy without `unsafe-inline`, CORS limited to the API
  endpoints, no shell in the local CLI, fail-closed decryption (#65).

## 2.2.3 (2026-10-21)

- Bearer secrets hashed at rest, OAuth clients bound to their redirect URIs,
  Quasar cookies bound to their account, explicit ownership of proxy
  scenarios; account deletion and logout fixed.

## 2.2.2 (2026-10-21)

- Security fix for hosted mode: requests are served only with the
  authenticated owner's credentials
  ([GHSA-xfcm-34qh-f2qg](https://github.com/mctlhq/mctl-alice/security/advisories/GHSA-xfcm-34qh-f2qg)).
