import { BrowserTransactions } from "../storage/browser-transactions.js";
import { CredentialDecryptionError, type OAuthTokenRecord } from "../storage/storage-interface.js";
import { getEncryptionKey, getKeyring, secretLookupKeys } from "../storage/crypto.js";
import { VERSION } from "../version.js";
import { isLocalOrigin } from "./origin.js";
import { FORM_BODY_LIMIT, MCP_BODY_LIMIT, PayloadTooLargeError, parseRequestBody, readRequestBody, sendPayloadTooLarge } from "./request-body.js";
import { DIALOGS_PREFIX, handleDialogs, type DialogsOptions } from "../dialogs/handler.js";
import { statusSourceFromEnv } from "../dialogs/mctl-status.js";
import { parseSkillsConfig } from "../dialogs/skill.js";
import { RateLimiter, clientAddress, rateLimitBucket, resolveRateLimits, trustProxyHopsFromEnv, clientIpHeaderFromEnv, type RateLimitBucket } from "./rate-limit.js";
import { UpstreamCancelledError, UpstreamError, UpstreamTimeoutError, userRef } from "../client/upstream.js";
import { authFailures, guideSteps, guideStorageErrors, rateLimited, recordHttpRequest, registerSseStreamsSource, routeTemplate } from "../metrics.js";
import { parseRedirectAllowlist } from "../auth/redirect-allowlist.js";
import { QUIET_ROUTES, logEvent, requestId, toolLabel, uaFamily } from "../log.js";

export { isLocalOrigin };
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, randomBytes, hkdfSync, createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { ALICE_TOOLS } from "../tools/definitions.js";
import { handleToolCall, checkScope, validScope, TOOL_SCOPES, type ToolCallContext } from "../tools/handlers.js";
import { StationService } from "../services/station-service.js";
import { YandexIoTClient } from "../client/yandex-api.js";
import { QuasarClient } from "../client/quasar-client.js";
import { hostedIoTClient } from "../client/hosted-iot-client.js";
import { SocketWatchdog, watchdogConfigFromEnv, type WatchdogConfig } from "../services/socket-watchdog.js";
import {
  buildOAuthUrl,
  exchangeCodeForToken,
  saveTokenToEnvFile,
  saveRefreshTokenToEnvFile,
  saveTokenToKeychain,
  getTokenFromKeychain,
  saveCookieToEnvFile,
  saveCookieToKeychain,
  getCookieFromKeychain,
} from "../auth/token-storage.js";
import { getOpenApiSpec } from "./openapi.js";
import { TelemetryStorage, ITelemetryStorage } from "../storage/telemetry-storage.js";
import { TelemetrySampler } from "../services/telemetry-sampler.js";
import { TelemetryRetention, TelemetryRetentionOptions } from "../services/telemetry-retention.js";
import { ExpiredRecordPruner, ExpiredRecordPrunerOptions } from "../services/expired-records.js";
import { IStorage, createStorage, createTelemetryStorage, OAuthStorage } from "../storage/index.js";
import { OAuthController, OAuthError } from "../auth/oauth-controller.js";
import { initQrAuth, checkQrAuthStatus } from "../auth/yandex-qr-auth.js";
import { fetchYandexProfile } from "../auth/oauth-helper.js";
import { loadTranslations, localizePage, legacyEnPath, type Translations } from "./localize.js";
import { renderAboutPage, renderPrivacyPage, renderTermsPage, renderSecurityPage, renderSetupPage, renderNotFoundPage, renderRobotsTxt, renderSitemapXml } from "./pages.js";
import { renderAccountPage } from "./account-page.js";
import { BrokenPageError, MARKDOWN_PAGE_PATHS, negotiatePage, markdownPage, markdownPathFor, pageForMarkdownPath, renderLlmsTxt } from "./markdown.js";
import { PublicStatsCache, publicStatsRefreshMs } from "./public-stats.js";
import { type GuideSource, UserRecord, guardedStorage, StorageUnavailableError } from "../storage/storage-interface.js";

/** Maximum JSON-RPC batch length accepted per request. */
const MAX_RPC_BATCH = 20;

const DEFAULT_CLIENT_ID = "c0ebe342af7d48fbbbfcf2d2eedb8f9e";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDirCandidates = [
  path.resolve(process.cwd(), "public"),
  path.resolve(__dirname, "../../public"),
  path.resolve(__dirname, "../public"),
];
const publicDir = publicDirCandidates.find((d) => fs.existsSync(d)) || publicDirCandidates[0];

const translationsCache = new Map<string, Translations>();
/** The string table of public/assets/site.js, read once per origin. */
function translations(origin: string): Translations {
  let table = translationsCache.get(origin);
  if (!table) {
    table = loadTranslations(path.join(publicDir, "assets", "site.js"), origin);
    translationsCache.set(origin, table);
  }
  return table;
}

const STATIC_MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

/**
 * Static HTML names its asset suffix `?v=__VERSION__` and its absolute URLs
 * (canonical, og:url, og:image) `__BASE_URL__`, both filled in at serve time
 * so a self-hosted instance does not point crawlers at alice.mctl.ai. Without
 * a configured public origin the <link>/<meta> tags naming `__BASE_URL__` are
 * dropped (a canonical guessed as localhost would de-index the page), with the
 * og:image details and twitter:card that describe the dropped image. The strip
 * is by tag, so a placeholder anywhere else is left visible, not silently cut.
 */
function withAssetVersion(html: string, siteUrl = ""): string {
  const versioned = html.replaceAll("?v=__VERSION__", `?v=${VERSION}`);
  // A function replacement: "$&" in an operator's PUBLIC_BASE_URL stays literal.
  if (siteUrl) return versioned.replaceAll("__BASE_URL__", () => escapeHtml(siteUrl));
  return versioned.replace(/^[ \t]*<(?:link|meta)\b[^>]*(?:__BASE_URL__|property="og:image:|name="twitter:card")[^>]*>[ \t]*\n?/gm, "");
}

function serveStaticFile(
  reqPath: string,
  res: http.ServerResponse,
  fallbackContentType = "application/octet-stream",
  siteUrl = "",
  transformHtml: (html: string) => string = (html) => html
): boolean {
  let decoded = reqPath;
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Bad Request");
    return true;
  }

  // Prevent directory traversal attacks
  const safePath = path.normalize(decoded).replace(/^[/\\]+/, "");
  const filePath = path.resolve(publicDir, safePath);

  if (!filePath.startsWith(publicDir + path.sep) && filePath !== publicDir) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("Forbidden");
    return true;
  }

  if (!fs.existsSync(filePath)) {
    return false;
  }

  try {
    const stats = fs.statSync(filePath);
    if (stats.isDirectory()) {
      const indexPath = path.join(filePath, "index.html");
      if (fs.existsSync(indexPath)) {
        const content = withAssetVersion(transformHtml(fs.readFileSync(indexPath, "utf8")), siteUrl);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(content);
        return true;
      }
      return false;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = STATIC_MIME_TYPES[ext] || fallbackContentType;
    const content = ext === ".html" ? withAssetVersion(transformHtml(fs.readFileSync(filePath, "utf8")), siteUrl) : fs.readFileSync(filePath);

    // Font files never change in place (a new font gets a new file name), so
    // they are cached for a week instead of revalidated every minute.
    const isFont = ext === ".woff2";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": isFont ? "public, max-age=604800" : "public, max-age=60, stale-while-revalidate=300",
    });
    res.end(content);
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderAuthPage({
  title,
  titleKey,
  description,
  descriptionKey,
  contentHtml,
  scriptHtml = "",
  canonical,
  indexable = false,
  robotsDirective,
  withAnalytics = false,
  documentPage = false,
  russianGuide = false,
}: {
  title: string;
  titleKey?: string;
  description?: string;
  descriptionKey?: string;
  contentHtml: string;
  scriptHtml?: string;
  /** The page's absolute URL, given only when a public origin is configured. */
  canonical?: { siteUrl: string; path: string };
  /** Public pages: indexable even without a canonical; everything else is noindex. */
  indexable?: boolean;
  /** Custom robots meta directive (e.g. "noindex, follow"). Defaults to "noindex" if not indexable. */
  robotsDirective?: string;
  /** Public content pages: load privacy-friendly analytics script. Omitted on auth/sensitive pages. */
  withAnalytics?: boolean;
  /** A page of text (setup, privacy, terms): the shared document look instead of a card. */
  documentPage?: boolean;
  russianGuide?: boolean;
}): string {
  const canonicalUrl = canonical ? canonical.siteUrl + canonical.path : "";
  const alternates = canonical && ["/setup", "/ru/setup"].includes(canonical.path)
    ? `<link rel="alternate" hreflang="en" href="${escapeHtml(canonical.siteUrl)}/setup">
<link rel="alternate" hreflang="ru" href="${escapeHtml(canonical.siteUrl)}/ru/setup">
<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical.siteUrl)}/setup">`
    : "";
  const breadcrumbs = canonical && canonical.path && canonical.path !== "/"
    ? `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    {
      "@type": "ListItem",
      "position": 1,
      "name": "MCTL",
      "item": "https://mctl.ai"
    },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "Alice MCP",
      "item": "https://alice.mctl.ai"
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "${escapeHtml(title.replace(/^mctl-alice — /, ""))}",
      "item": "${escapeHtml(canonicalUrl)}"
    }
  ]
}
</script>`
    : "";
  const defaultRobots = indexable ? "" : `<meta name="robots" content="${escapeHtml(robotsDirective || "noindex")}">`;
  const indexing = canonical
    ? indexable
      ? `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">
${alternates}
<meta property="og:type" content="website">
<meta property="og:site_name" content="mctl-alice">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:url" content="${escapeHtml(canonicalUrl)}">
<meta property="og:image" content="${escapeHtml(canonical.siteUrl + "/og-image.png")}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">`
      : `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">
<meta name="robots" content="${escapeHtml(robotsDirective || "noindex, follow")}">`
    : defaultRobots;
  const descMeta = description
    ? `\n<meta name="description" content="${escapeHtml(description)}"${descriptionKey ? ` data-page-description-key="${escapeHtml(descriptionKey)}"` : ""}>
<meta property="og:description" content="${escapeHtml(description)}">
<meta name="twitter:description" content="${escapeHtml(description)}">`
    : "";
  const page = `<!doctype html>
<html lang="ru" class="mx-site"${titleKey ? ` data-page-title-key="${escapeHtml(titleKey)}"` : ""}${descriptionKey ? ` data-page-description-key="${escapeHtml(descriptionKey)}"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script src="/assets/theme-init.js?v=${VERSION}"></script>
<title>${escapeHtml(title)}</title>${descMeta}
${indexing}
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "name": "mctl-alice",
  "applicationCategory": "DeveloperApplication",
  "operatingSystem": "Cloud",
  "url": "https://alice.mctl.ai",
  "description": "Алиса MCP: Model Context Protocol сервер для колонок Яндекс Станция и умного дома",
  "provider": {
    "@type": "Organization",
    "@id": "https://mctl.ai/#organization",
    "name": "MCTL",
    "url": "https://mctl.ai"
  }
}
</script>
${breadcrumbs}
<link rel="icon" type="image/svg+xml" href="/favicon.svg?v=${VERSION}">
<link rel="icon" href="/favicon.ico?v=${VERSION}" sizes="any">
<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=${VERSION}">
<link rel="stylesheet" href="/assets/fonts.css?v=${VERSION}">
<link rel="stylesheet" href="/assets/tokens.css?v=${VERSION}">
<link rel="stylesheet" href="/assets/site.css?v=${VERSION}">
<link rel="stylesheet" href="/assets/components.css?v=${VERSION}">
<link rel="stylesheet" href="/assets/pages.css?v=${VERSION}">
<link rel="stylesheet" href="/assets/ecosystem.css?v=${VERSION}">
<link rel="stylesheet" href="/assets/alice.css?v=${VERSION}">
</head>
<body>
<a class="skip-link" href="#main" data-i18n="skip_link">Перейти к содержимому</a>
<header class="mx-head">
  <div class="mx-bar" id="mx-bar">
    <a class="mx-logo" href="https://mctl.ai/" aria-label="Главная MCTL" data-i18n-aria-label="nav_mctl_home"><span>M</span>CTL</a>
    <nav class="mx-links" aria-label="MCTL">
      <button type="button" popovertarget="mx-apps" class="mx-wide" aria-label="Apps — приложения" data-i18n-aria-label="nav_apps">Apps <svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>
      <a class="mx-fallback" href="#mx-apps" data-i18n="nav_menu_label">Меню</a>
      <div id="mx-apps" class="mx-picker" popover="auto">
        <a class="mx-fallback" href="#mx-bar" data-i18n="nav_close_menu">Закрыть меню</a>
        <a href="https://tg.mctl.ai/">Telegram</a>
<a href="/" aria-current="true">Alice</a>
<a href="https://jf.mctl.ai/">Job Feed</a>
<a href="https://academy.mctl.ai/">Academy</a>
      </div>
    </nav>
    <div class="mx-tools">
    </div>
        <button type="button" popovertarget="mx-apps" class="mx-menu" aria-label="Меню MCTL" data-i18n-aria-label="nav_mctl_menu"><svg width="22" height="22" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h18M3 12h18M3 17h18"/></svg></button>
  </div>
</header>
<div class="mx-sub">
  <nav class="mx-sub-bar" aria-label="Alice">
    <a class="mx-sub-name" href="/">Alice</a>
    <div class="mx-sub-links">
      <a href="/setup" data-i18n="nav_setup">Настройка</a>
      <a href="/account" data-i18n="nav_account">Доступ</a>
      <a href="/auth/cookie" data-i18n="nav_cookie">Quasar Cookie</a>
    </div>
    <a class="mx-button" href="/auth/login"><span class="mx-long" data-i18n="nav_login">Войти через Яндекс</span><span class="mx-short" data-i18n="nav_login_short">Войти</span></a>
  </nav>
</div>
<main class="wrap${documentPage ? " mx-doc" : ""}" id="main" tabindex="-1">
${documentPage ? contentHtml : `  <div class="form-card">
    ${contentHtml}
  </div>`}
</main>
<footer class="mx-foot">
  <nav aria-label="Alice footer">
    <a href="https://github.com/mctlhq/mctl-alice">GitHub</a>
    <a href="https://mctl.ai/contact/" data-i18n="footer_support">Поддержка</a>
    <a href="/privacy" data-i18n="footer_privacy">Конфиденциальность</a>
    <a href="/terms" data-i18n="footer_terms">Условия</a>
    <a href="/security" data-i18n="footer_security">Безопасность</a>
    <a href="/about" data-i18n="footer_about">О сервисе</a>
  </nav>
  <div class="mx-legal">
    <p data-i18n="footer_part">Независимый проект MCTL, не связанный с Яндексом. «Яндекс», «Алиса» и «Яндекс Станция» — товарные знаки их владельцев.</p>
  </div>
</footer>
${withAnalytics ? '<script defer src="https://stats.mctl.ai/insights.js" data-website-id="b1a11ce0-8b07-4d27-98e6-0b611eeaa707" data-domains="alice.mctl.ai"></script>\n' : ""}<script src="/assets/apps-menu.js?v=${VERSION}"></script>
<script src="/assets/site.js?v=${VERSION}"></script>
${scriptHtml}
</body>
</html>`;
  if (russianGuide) return page;
  return localizePage(page, {
    path: canonical?.path ?? "",
    dict: translations(canonical?.siteUrl || "https://alice.mctl.ai").en,
  });
}

// Literal markup, so the i18n coverage test sees every key.
const CONSENT_SCOPES: Record<string, string> = {
  "iot:view": '<span data-i18n="oauth_scope_view">Просмотр списка комнат, устройств, датчиков и их состояния</span>',
  "iot:control": '<span data-i18n="oauth_scope_control">Управление устройствами: включение и выключение, свет, громкость, медиа, запуск сценариев</span>',
  "quasar": '<span data-i18n="oauth_scope_quasar">Колонки: произнести фразу или выполнить голосовую команду (нужна подключённая cookie Quasar)</span>',
};

// One checkbox per requested scope, described in plain language; the raw
// scope name stays visible for users who compare it with the client's request.
function renderConsentScope(scope: string): string {
  const safeScope = escapeHtml(scope);
  const description = Object.hasOwn(CONSENT_SCOPES, scope) ? CONSENT_SCOPES[scope] + " " : "";
  return `<li><label><input form="consent" type="checkbox" name="scope_${safeScope}" value="yes" checked> ${description}<code>${safeScope}</code></label></li>`;
}

// The Yandex account the signed-in browser session belongs to, as Yandex
// reported it at login, so the user can tell which home they are granting.
function renderConsentAccount(user: UserRecord): string {
  const name = user.displayName || user.login || `Yandex ID ${user.yandexUid}`;
  const login = user.login && user.login !== name ? ` <span class="consent-account-login">${escapeHtml(user.login)}</span>` : "";
  return `
        <div class="card s-874b5b consent-account">
          <div class="s-818cd7" data-i18n="oauth_account_label">Аккаунт Яндекса (умный дом, к которому выдаётся доступ):</div>
          <div class="consent-account-name"><span class="s-e694bb">${escapeHtml(name)}</span>${login}</div>
          <div class="consent-account-hint" data-i18n-html="oauth_account_switch">Не тот аккаунт? Выйдите в <a href="/account" target="_blank" rel="noopener">личном кабинете</a> и начните подключение в ИИ-клиенте заново.</div>
        </div>`;
}

// Pages ship no inline script or style: scripts and styles are files under
// /assets (inline style attributes became classes in pages.css).
export function contentSecurityPolicy(formActionExtra?: string): string {
  return [
    "default-src 'self'",
    "script-src 'self' https://stats.mctl.ai",
    "script-src-attr 'none'",
    "connect-src 'self' https://stats.mctl.ai",
    "style-src 'self'",
    "style-src-attr 'none'",
    "font-src 'self'",
    "img-src 'self' data: https:",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    `form-action 'self'${formActionExtra ? ` ${formActionExtra}` : ""}`,
  ].join("; ");
}

const UNSAFE_FORM_ACTION_SCHEMES = new Set(["javascript:", "data:", "blob:", "file:", "vbscript:", "filesystem:"]);

/**
 * The CSP source a consent form needs so that the redirect back to the client
 * after POST /oauth/authorize is not blocked by form-action. Returns undefined
 * for anything that does not parse into a plain origin or scheme source.
 */
export function formActionSourceFor(redirectUri: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(redirectUri);
  } catch {
    return undefined;
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return /^https?:\/\/[A-Za-z0-9.\-\[\]:]+$/.test(parsed.origin) ? parsed.origin : undefined;
  }
  if (UNSAFE_FORM_ACTION_SCHEMES.has(parsed.protocol)) return undefined;
  return /^[a-z][a-z0-9+.\-]*:$/.test(parsed.protocol) ? parsed.protocol : undefined;
}

/**
 * Sends the browser back to the OAuth client after the consent form was
 * submitted. Browsers apply the consent page's form-action to every redirect
 * that follows the form submission, and a client callback may redirect onward
 * to a host of its own that the page cannot know about (a hosted agent's
 * callback relays to the agent's host). Answering the POST with a redirect
 * would let the browser stop at that second hop, so for http(s) callbacks the
 * POST gets a page that moves on as a new navigation instead. Other schemes
 * (native app callbacks) keep the plain redirect: a refresh to a custom scheme
 * is not reliably followed.
 */
function sendClientRedirect(res: http.ServerResponse, redirectUrl: string, signingIn = false): void {
  let protocol = "";
  try {
    protocol = new URL(redirectUrl).protocol;
  } catch {
    // Falls through to the plain redirect below.
  }
  if (protocol !== "http:" && protocol !== "https:") {
    res.writeHead(302, { Location: redirectUrl });
    res.end();
    return;
  }
  setSecurityHeaders(res);
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    Refresh: `0;url=${redirectUrl}`,
  });
  res.end(renderAuthPage({
    title: signingIn ? "Sign in with Yandex ID" : "mctl-alice — Возврат в приложение",
    titleKey: signingIn ? undefined : "oauth_continue_title",
    contentHtml: `
            ${signingIn ? `
            <h2>Sign in with Yandex ID</h2>
            <p class="s-de799f">If Yandex ID does not open, use the button to continue.</p>` : `
            <h2 data-i18n="oauth_continue_title">Возврат в приложение</h2>
            <p class="s-de799f" data-i18n="oauth_continue_lead">Сейчас вы вернётесь в приложение. Если этого не произошло, нажмите кнопку.</p>`}
            <p><a href="${escapeHtml(redirectUrl)}" class="mx-button" rel="noreferrer" data-i18n="oauth_continue_link">Продолжить</a></p>
          `,
  }));
}

function setSecurityHeaders(res: http.ServerResponse, formActionExtra?: string): void {
  res.setHeader("Content-Security-Policy", contentSecurityPolicy(formActionExtra));
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
}

// Paths that only programs call. An unknown route under them answers in JSON
// even when the client sends a browser-like Accept header.
const MACHINE_PATHS = /^\/(?:mcp|sse|messages|api|oauth|\.well-known|openapi)(?:[/.]|$)/;

/** Whether an unmatched request should get the HTML 404 page instead of JSON. */
export function wantsHtmlNotFound(req: http.IncomingMessage, pathname: string): boolean {
  if (req.method !== "GET") return false;
  if (MACHINE_PATHS.test(pathname)) return false;
  return String(req.headers.accept || "").includes("text/html");
}

// Browser-facing MCP, OAuth and REST endpoints are bearer-authenticated, so
// they may be called cross-origin. Cookie-authenticated pages (/account,
// /auth/*, the consent page) get no CORS headers at all.
const CORS_EXACT_PATHS = new Set([
  "/", "/mcp", "/sse", "/messages", "/mcp/sse", "/mcp/messages",
  "/oauth/register", "/oauth/token", "/oauth/revoke",
  "/openapi.json", "/openapi.yaml",
]);

export function isCorsPath(pathname: string): boolean {
  return CORS_EXACT_PATHS.has(pathname)
    || pathname.startsWith("/.well-known/")
    || pathname.startsWith("/mcp/.well-known/")
    || pathname.startsWith("/api/");
}

const CORS_ALLOW_HEADERS = "Authorization, Content-Type, Accept, Last-Event-ID, Mcp-Session-Id, Mcp-Protocol-Version";
const CORS_EXPOSE_HEADERS = "Mcp-Session-Id, WWW-Authenticate";

// Read only a closed set of optional labels, including on the QR flow.
// Malformed analytics input must never interfere with sign-in.
// A confirmation sent before withdrawal must expire before withdrawal
// is acknowledged, even if its tab closes or a proxy delays delivery.
// Stay inside the browser's 750ms event budget.
const GUIDE_WINDOW_MS = 500;

export function guideSource(cookie = ""): GuideSource | undefined {
  if (/(?:^|;\s*)__Host-alice_guide_stop=1(?=;|$)/.test(cookie)) return undefined;
  const value = /(?:^|;\s*)__Host-alice_guide_v2=((?:ru|en)-(?:google|other|unknown))(?:\.[a-f0-9-]{36})?(?=;|$)/.exec(cookie)?.[1];
  return value as GuideSource | undefined;
}

async function guideDeadline<T>(pending: T | Promise<T>, ms = 250): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([pending, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Guide storage timed out")), ms);
    })]);
  } finally { clearTimeout(timer); }
}

// Retry short periods of pool contention on the two non-repeatable
// sign-in navigations. Never retry an absent or already consumed form.
async function guideFormOperation<T>(run: () => T | Promise<T>): Promise<T> {
  const until = Date.now() + 250;
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await guideDeadline(run(), Math.max(1, until - Date.now()));
      // A delete may have committed before we lost the response. A miss
      // after an error is ambiguous and cannot establish replay.
      if (attempt && result === null) throw new Error("Unconfirmed guide form consumption");
      return result;
    }
    catch (error) {
      if (attempt >= 2 || until - Date.now() < 50) throw error;
      await new Promise(resolve => setTimeout(resolve, 25));
      if (Date.now() >= until) throw error;
    }
  }
}

export function confirmedGuideSource(confirmed: GuideSource | undefined, cookie?: string): GuideSource | undefined {
  return confirmed && confirmed === guideSource(cookie) ? confirmed : undefined;
}

// Only server-built same-origin paths are accepted. A blocked script
// follows the ordinary sign-in path without forwarding any guide label.
function sendGuideCheck(res: http.ServerResponse, target: string, flow: string): void {
  const fallback = escapeHtml(target + "&skip_guide=1");
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
    "Referrer-Policy": "origin", "X-Robots-Tag": "noindex" });
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Yandex ID</title>
    <noscript><meta http-equiv="refresh" content="0;url=${fallback}"></noscript></head><body>
    <form id="guide-login" data-flow="${flow}" method="post" action="${escapeHtml(target)}&amp;guide_submit=1&amp;guide_flow=${flow}"></form>
    <div id="continue-login" data-fallback="${fallback}">
      <script src="/assets/guide-login.js?v=${VERSION}"></script>
      <a href="${fallback}">Yandex ID →</a>
    </div></body></html>`);
}

function parseCookies(req: http.IncomingMessage): Record<string, string> {
  const list: Record<string, string> = {};
  const rc = req.headers.cookie;
  if (!rc) return list;
  rc.split(";").forEach((cookie) => {
    const parts = cookie.split("=");
    const key = parts.shift()?.trim();
    if (key) {
      list[key] = decodeURIComponent(parts.join("=").trim());
    }
  });
  return list;
}

async function getSessionUser(req: http.IncomingMessage, storage: IStorage): Promise<UserRecord | null> {
  const cookies = parseCookies(req);
  const sessionId = cookies["mctl_session"];
  if (!sessionId) return null;
  const session = await storage.getWebSession(sessionId);
  if (!session?.userId || ["legacy_user", "usr_local"].includes(session.userId)) return null;
  return storage.getUser(session.userId);
}


export class CookieAccountMismatchError extends Error {
  constructor() {
    super("This Yandex cookie belongs to a different account than the one you signed in with. Sign in to Yandex with the same account and try again.");
  }
}

/**
 * Hosted mode: a Quasar cookie may only be attached to the user whose Yandex
 * UID was verified through OAuth; anything else would let one account drive
 * another account's home.
 */
export async function assertCookieOwnedBy(cookie: string, user: UserRecord | null): Promise<void> {
  const uid = await new QuasarClient({ credentialsMode: "hosted", cookie, useKeychain: false, persistEnv: false }).getAccountUid();
  if (!uid || !user?.yandexUid || uid !== user.yandexUid) throw new CookieAccountMismatchError();
}

export type AuthResult =
  | { authenticated: true; mode: "hosted"; service: StationService; scope: string; userId: string; clientId: string }
  | { authenticated: true; mode: "local"; service: StationService; scope: "*"; userId?: never; clientId?: never }
  | { authenticated: false; service?: never; status: number; error?: "invalid_token" | "invalid_request" | "temporarily_unavailable"; errorMessage: string; reason: AuthFailureReason };

/** The fixed label values of mctl_alice_auth_failures_total for a rejected bearer request. */
export type AuthFailureReason =
  | "missing_token" | "cookie_header" | "malformed" | "invalid_token" | "invalid_grant" | "reconnect_required" | "storage_unavailable";

const admittedTokens = new WeakMap<http.IncomingMessage, OAuthTokenRecord | null>();
const negativeTokenCache = new Map<string, number>();
const NEGATIVE_TOKEN_TTL_MS = 60_000;

function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function recordNegativeToken(rawToken: string, now = Date.now()): void {
  const tokenHash = hashToken(rawToken);
  if (negativeTokenCache.size >= 10_000) {
    for (const [k, exp] of negativeTokenCache) {
      if (exp <= now) negativeTokenCache.delete(k);
    }
    if (negativeTokenCache.size >= 10_000) {
      for (const k of negativeTokenCache.keys()) {
        negativeTokenCache.delete(k);
        if (negativeTokenCache.size < 5_000) break;
      }
    }
  }
  negativeTokenCache.set(tokenHash, now + NEGATIVE_TOKEN_TTL_MS);
}

export function buildWwwAuthenticate(baseUrl: string, error?: string): string {
  const metadataUrl = `${baseUrl.replace(/\/+$/, "")}/.well-known/oauth-protected-resource/mcp`;
  return `Bearer realm="mctl-alice", resource_metadata="${metadataUrl}"${error ? `, error="${error}"` : ""}`;
}

export async function authenticateRequest(
  req: http.IncomingMessage,
  defaultService?: StationService,
  defaultQuasar?: QuasarClient,
  oauthStorage?: IStorage,
  telemetryStorage?: ITelemetryStorage,
  authRequired = false
): Promise<AuthResult> {
  const result = await checkBearer(req, defaultService, defaultQuasar, oauthStorage, telemetryStorage, authRequired);
  if (!result.authenticated) authFailures.inc({ reason: result.reason });
  return result;
}

async function checkBearer(
  req: http.IncomingMessage,
  defaultService: StationService | undefined,
  defaultQuasar: QuasarClient | undefined,
  oauthStorage: IStorage | undefined,
  telemetryStorage: ITelemetryStorage | undefined,
  authRequired: boolean,
): Promise<AuthResult> {
  const fail = (reason: AuthFailureReason, errorMessage: string, status = 401): AuthResult => ({
    authenticated: false, status, error: status === 503 ? "temporarily_unavailable" : "invalid_token", errorMessage, reason,
  });
  if (req.headers["x-yandex-cookie"]) return fail("cookie_header", "Cookie headers are not supported");
  const header = req.headers.authorization;
  if (!header) {
    if (!authRequired && defaultService) return { authenticated: true, mode: "local", service: defaultService, scope: "*" };
    return { authenticated: false, status: 401, errorMessage: "authentication required", reason: "missing_token" };
  }
  const match = /^Bearer +([a-zA-Z0-9._~+/-]+=*)$/i.exec(header);
  if (!match) return fail("malformed", "Bearer token required");
  const rawToken = match[1];
  try {
    const cached = admittedTokens.get(req);
    admittedTokens.delete(req);
    const record = cached !== undefined ? cached : await oauthStorage?.getToken(rawToken);
    if (record) {
      if (!authRequired && defaultService && record.expiresAt > Date.now() &&
          (!record.userId || ["legacy_user", "usr_local"].includes(record.userId))) {
        return { authenticated: true, mode: "local", service: defaultService, scope: "*" };
      }
      const userId = record.userId;
      if (!userId || ["legacy_user", "usr_local"].includes(userId) || !record.clientId ||
          !Number.isFinite(record.expiresAt) || record.expiresAt <= Date.now() || !validScope(record.scope) ||
          !await oauthStorage!.getUser(userId)) return fail("invalid_grant", "Invalid token owner or grant");
      const creds = await oauthStorage!.getUserCredentials(userId);
      if (!creds || (!creds.yandexAccessToken && !creds.quasarCookie)) return fail("reconnect_required", "Reconnect your Yandex account");
      const client = creds.yandexAccessToken ? hostedIoTClient(oauthStorage!, userId, creds) : undefined;
      const scopes = record.scope.split(/\s+/);
      const cookieClient = () => creds.quasarCookie
        ? new QuasarClient({ credentialsMode: "hosted", cookie: creds.quasarCookie, userId, storage: oauthStorage,
          onCookieRefresh: async cookie => {
            const current = await oauthStorage!.getUserCredentials(userId);
            if (!current || current.quasarCookie !== creds.quasarCookie || !await oauthStorage!.getUser(userId)) throw new Error("Quasar connection changed; reconnect");
            await oauthStorage!.saveUserCredentials(userId, { ...current, quasarCookie: cookie });
            creds.quasarCookie = cookie;
          },
        }) : undefined;
      // Only `quasar` puts the cookie behind every tool. An `iot:control`
      // grant gets it for alice_play_music, alice_set_volume and
      // alice_media_control alone, which send nothing but a fixed command
      // (plus a validated query or level) (#213 decision D1, #218, #221).
      const quasar = scopes.includes("quasar") ? cookieClient() : undefined;
      const narrowQuasar = quasar ?? (scopes.includes("iot:control") ? cookieClient() : undefined);
      return { authenticated: true, mode: "hosted", userId, clientId: record.clientId, scope: record.scope,
        service: new StationService(client, quasar, telemetryStorage?.forUser(userId), "hosted", narrowQuasar) };
    }
    if (!authRequired && defaultService) {
      if (rawToken === process.env.YANDEX_OAUTH_TOKEN) return { authenticated: true, mode: "local", service: defaultService, scope: "*" };
      if (/^(y0_|y1_|AQAAAA)/.test(rawToken)) return { authenticated: true, mode: "local", scope: "*",
        service: new StationService(new YandexIoTClient(rawToken, { useKeychain: false, persistEnv: false }), defaultQuasar, telemetryStorage) };
    }
    return fail("invalid_token", "Invalid access token");
  } catch {
    return fail("storage_unavailable", "Credential storage unavailable", 503);
  }
}

export async function getAuthenticatedService(
  req: http.IncomingMessage, defaultService?: StationService, defaultQuasar?: QuasarClient,
  oauthStorage?: IStorage, telemetryStorage?: ITelemetryStorage, authRequired = false
): Promise<StationService> {
  const auth = await authenticateRequest(req, defaultService, defaultQuasar, oauthStorage, telemetryStorage, authRequired);
  if (!auth.authenticated) throw new Error(auth.errorMessage);
  return auth.service;
}

/** The id each in-flight request is logged under, so a tool_call line can be tied to its http line. */
const requestIds = new WeakMap<http.IncomingMessage, string>();

/**
 * One line per finished request, emitted from the response's "close" event so
 * it carries the final status and the full duration, including early
 * refusals (403, 429) that return before any routing. The route is the
 * template from metrics.ts, never the raw path or query. status is 0 and
 * aborted true when the client went away before headers were written.
 */
function logHttpRequest(req: http.IncomingMessage, rid: string, status: number, headersSent: boolean, durationMs: number): void {
  let pathname = "";
  try { pathname = new URL(req.url || "/", "http://localhost").pathname; } catch { /* unparsable: logged as "other" */ }
  const route = routeTemplate(pathname);
  if (QUIET_ROUTES.has(route)) return;
  logEvent("info", "http", {
    request_id: rid,
    method: req.method,
    route,
    status: headersSent ? status : 0,
    aborted: !headersSent,
    duration_ms: Math.round(durationMs),
    ua: uaFamily(req.headers["user-agent"]),
  });
}

/**
 * The caller context a tool call gets. Only a hosted request has a real
 * account behind its access token; for any other request the account read
 * answers null and alice_get_my_identity returns an error. `current` is asked
 * on every read, so a long-lived session answers for the authentication that
 * admitted the call being served, not for the one that opened the session.
 */
function toolCallContext(current: () => { mode: "hosted" | "local"; userId?: string }, storage: Pick<IStorage, "getUser">): ToolCallContext {
  return {
    getAccount: async () => {
      const auth = current();
      const userId = auth.mode === "hosted" ? auth.userId : undefined;
      return userId ? storage.getUser(userId) : null;
    },
  };
}

export function createMcpServer(
  service: StationService | (() => StationService | Promise<StationService>),
  scope: string = "*",
  context?: ToolCallContext
): Server {
  const getService = typeof service === "function" ? service : () => service;
  const server = new Server(
    {
      name: "mctl-alice",
      version: VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: ALICE_TOOLS.filter(tool => checkScope(tool.name, scope)),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const started = performance.now();
    const logTool = (isError: boolean) => logEvent("info", "tool_call", {
      transport: "sse", tool: toolLabel(name), is_error: isError, duration_ms: Math.round(performance.now() - started),
    });
    try {
      const result = await handleToolCall(name, args, await getService(), scope, context);
      logTool(!!(result as { isError?: boolean }).isError);
      return result;
    }
    catch (error) { logTool(true); return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Access check failed" }] }; }
  });

  return server;
}

function isUpstreamFailure(err: unknown): err is UpstreamTimeoutError | UpstreamCancelledError | UpstreamError {
  return err instanceof UpstreamTimeoutError || err instanceof UpstreamCancelledError || err instanceof UpstreamError;
}

/** 504/502 for a failed Yandex call, otherwise `fallback`. */
function upstreamStatus(err: unknown, fallback: number): number {
  return isUpstreamFailure(err) ? err.statusCode : fallback;
}

export interface HttpServerOptions {
  clientId?: string;
  clientSecret?: string;
  publicBaseUrl?: string;
  /** Options for pruning expired storage rows, or false to turn it off. Off by default under the test runner. */
  expiredRecordPruning?: ExpiredRecordPrunerOptions | false;
  storage?: ITelemetryStorage;
  enableSampler?: boolean;
  /** Socket watchdog; defaults to DEVICE_WATCHDOG_* (off under Vitest), `false` turns it off. Hosted mode only. */
  watchdog?: WatchdogConfig | false;
  /** Retention schedule for telemetry samples; runs in every mode. `false` turns it off (the default under Vitest). */
  retention?: TelemetryRetentionOptions | false;
  oauthStorage?: IStorage;
  yandexCallbackUri?: string;
  authRequired?: boolean;
  /** Per-bucket requests per minute, over RATE_LIMIT_<BUCKET> and the defaults. */
  rateLimits?: Partial<Record<RateLimitBucket, number>>;
  /** Per-IP limit on database token lookups per minute for unknown bearer tokens; defaults to rateLimits.mcp. */
  tokenLookupLimit?: number;
  /** Number of trusted proxy hops in X-Forwarded-For; defaults to TRUST_PROXY_HOPS or 0. */
  trustProxyHops?: number;
  /** Header that carries the client address (e.g. cf-connecting-ip); defaults to CLIENT_IP_HEADER, unset = off. */
  clientIpHeader?: string;
  /** Overall deadline for Quasar scenario cleanup on account deletion/disconnect (default 20 s). */
  cleanupDeadlineMs?: number;
  /** Deadline for one /readyz storage check; past it the probe answers not ready (default 3 s). */
  readinessTimeoutMs?: number;
  /** Yandex Dialogs skills (#246); defaults to DIALOGS_SKILLS and DIALOGS_MCTL_TOKEN. */
  dialogs?: DialogsOptions;
}

const CLEANUP_DEADLINE_MS = 20_000;
const READINESS_TIMEOUT_MS = 3_000;
const DEFAULT_TOKEN_LOOKUP_LIMIT = 100;

/** /oauth/token error codes as auth-failure reasons; an unlisted code counts as token_other. */
const TOKEN_ERROR_REASONS: Record<string, string> = {
  invalid_grant: "token_invalid_grant",
  invalid_request: "token_invalid_request",
  invalid_client: "token_invalid_client",
  invalid_target: "token_invalid_target",
  invalid_redirect_uri: "token_invalid_redirect_uri",
  unsupported_grant_type: "token_unsupported_grant_type",
};

export function createHttpServer(
  port = 8080,
  options: HttpServerOptions = {}
): http.Server {
  const authRequired =
    options.authRequired ?? (process.env.AUTH_REQUIRED === "true");
  const baseUrl = options.publicBaseUrl || process.env.PUBLIC_BASE_URL || `http://localhost:${port}`;
  const siteUrl = baseUrl.replace(/\/+$/, "");
  // Canonical URLs, og:* and the sitemap need the real public origin; the
  // localhost fallback above is not one.
  const publicSiteUrl = options.publicBaseUrl || process.env.PUBLIC_BASE_URL ? siteUrl : "";
  const canonicalFor = (pagePath: string) => (publicSiteUrl ? { siteUrl: publicSiteUrl, path: pagePath } : undefined);
  if (authRequired && !publicSiteUrl) {
    // Hosted without an origin: no canonical or sitemap, and the account forms'
    // Origin check fails. Say so at startup rather than only in user reports.
    console.warn(`⚠️  [mctl-alice] PUBLIC_BASE_URL is not set: pages carry no canonical URL, /sitemap.xml is off, and form posts are only accepted from ${new URL(baseUrl).origin}`);
  }
  const clientId =
    options.clientId ||
    process.env.YANDEX_CLIENT_ID ||
    getTokenFromKeychain("mctl-alice-client-id") ||
    DEFAULT_CLIENT_ID;
  const clientSecret =
    options.clientSecret ||
    process.env.YANDEX_CLIENT_SECRET ||
    getTokenFromKeychain("mctl-alice-client-secret") ||
    undefined;
  const redirectUri = `${baseUrl}/auth/callback`;
  const yandexCallbackUri =
    options.yandexCallbackUri ||
    process.env.YANDEX_CALLBACK_URL ||
    redirectUri;

  // An inconsistent ENCRYPTION_KEYS / ENCRYPTION_KEY_ID stops startup here
  // rather than on the first credential write.
  getKeyring();
  const oauthStorage = guardedStorage(options.oauthStorage || createStorage());
  const telemetryStorage = options.storage || createTelemetryStorage();
  const oauthController = new OAuthController({
    baseUrl,
    yandexClientId: clientId,
    yandexClientSecret: clientSecret,
    storage: oauthStorage,
    yandexCallbackUri,
    authRequired,
    redirectAllowlist: parseRedirectAllowlist(process.env.OAUTH_ALLOWED_REDIRECT_HOSTS),
  });

  let quasarClient = authRequired ? undefined : new QuasarClient();
  let stationService = authRequired ? undefined : new StationService(undefined, quasarClient, telemetryStorage);

  let sampler: TelemetrySampler | null = null;
  if (!authRequired && stationService && options.enableSampler !== false) {
    try {
      sampler = new TelemetrySampler(stationService, stationService.getStorage());
      sampler.start();
    } catch (err: any) {
      console.warn(`⚠️ [mctl-alice] Telemetry sampler initialization skipped: ${err.message}`);
    }
  }
  // Not tied to the sampler: hosted mode samples nothing (2.2.2), yet rows
  // recorded earlier must still age out of the retention period.
  // Under the test runner it runs only when a test asks for it, so a suite run
  // never prunes a real ./data/telemetry.db or TELEMETRY_DB_PATH.
  // NODE_ENV=test is what Vitest sets unless NODE_ENV is already set;
  // VITEST covers a run started with NODE_ENV=production.
  const underTest = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
  const retentionOptions = options.retention ?? (underTest ? false : {});
  const retention = retentionOptions === false ? null : new TelemetryRetention(telemetryStorage, retentionOptions);
  retention?.start();
  const pruningOptions = options.expiredRecordPruning ?? (underTest ? false : {});
  const expiredRecords = pruningOptions === false ? null : new ExpiredRecordPruner(oauthStorage, pruningOptions);
  expiredRecords?.start();
  // Hosted only: it acts with one stored account's credentials, named by the operator.
  const watchdogConfig = options.watchdog ?? (underTest ? false : authRequired ? watchdogConfigFromEnv() : false);
  const watchdog = watchdogConfig ? new SocketWatchdog(watchdogConfig, oauthStorage) : null;
  watchdog?.start();

  // Keep track of active legacy SSE transports
  const sseTransports = new Map<string, SSEServerTransport>();

  const publicStats = new PublicStatsCache(oauthStorage, () => sseTransports.size);
  // A suite run samples only when a test sets PUBLIC_STATS_REFRESH_MS itself.
  publicStats.start(publicStatsRefreshMs(underTest));
  const unregisterSseStreams = registerSseStreamsSource(() => sseTransports.size);

  const browserTransactions = new BrowserTransactions<{ browser: string; expires: number }>(oauthStorage, "consent");
  const pendingRegistration = new BrowserTransactions<{
    expires: number; createdAt: number; userId: string; flow: string; guide: GuideSource; grantId?: string;
  }>(oauthStorage, "guide-registration");
  const loginTransactions = new BrowserTransactions<{ browser: string; expires: number; returnTo: string; flow?: string; guide?: GuideSource; grantId?: string }>(oauthStorage, "login");
  /** The unexpired sign-in `state` names, if this browser started it. */
  async function liveLoginTransaction(state: string | null | undefined, req: http.IncomingMessage) {
    const transaction = state ? await loginTransactions.get(state) : undefined;
    return transaction && transaction.expires > Date.now() && transaction.browser === parseCookies(req).mctl_login ? transaction : undefined;
  }
  const qrOwners = new BrowserTransactions<{ userId: string; browser: string; expires: number }>(oauthStorage, "qr-owner");
  const browserId = (req: http.IncomingMessage) => parseCookies(req).mctl_session || "";
  const sseOwners = new Map<string, { userId?: string; clientId?: string; fingerprint: string }>();
  const fingerprint = (req: http.IncomingMessage) => createHash("sha256").update((req.headers.authorization || "").replace(/^Bearer +/i, "")).digest("hex");
  // Skills given in code pass the same checks as DIALOGS_SKILLS (unique ids
  // and secrets, valid names and aliases).
  // A status source built here from the environment is owned here, and is
  // closed with the server (a source given in options belongs to the caller).
  const ownedStatusSource = options.dialogs ? undefined : statusSourceFromEnv();
  const dialogs: DialogsOptions = options.dialogs
    ? { ...options.dialogs, skills: parseSkillsConfig(JSON.stringify(options.dialogs.skills)) }
    : { skills: parseSkillsConfig(process.env.DIALOGS_SKILLS), statusSource: ownedStatusSource };
  const limits = resolveRateLimits(options.rateLimits);
  const limiters = Object.fromEntries(
    (Object.keys(limits) as RateLimitBucket[]).map((bucket) => [bucket, new RateLimiter({ limit: limits[bucket], windowMs: 60_000 })]),
  ) as Record<RateLimitBucket, RateLimiter>;
  // Only grant issuance or an authenticated status read populates this
  // bounded fast path. It controls request capacity, never authorization.
  const sessionLifetime = 30 * 86400 * 1000;
  // A signed capacity hint survives a rolling restart or cache eviction.
  // It never authenticates a request. The original session is still
  // checked in storage on every status read and revocation.
  const capacityCookie = "__Host-alice_session_capacity";
  function capacityKey(kind: "session" | "grant") {
    const ring = getKeyring();
    const key = ring.activeId ? ring.keys.get(ring.activeId)! : getEncryptionKey();
    return Buffer.from(hkdfSync("sha256", key, "", "alice:guide-capacity:v1:" + kind, 32));
  }
  function capacityTag(id: string, expires: string) {
    return createHmac("sha256", capacityKey("session")).update(JSON.stringify([id, expires])).digest("hex");
  }
  // Carry the admission hint inside the existing 36-character grant so
  // even pending withdrawals work on another replica without a new cookie.
  // The tag only selects a limiter. Storage still enforces consent.
  function grantTag(prefix: string) {
    return createHmac("sha256", capacityKey("grant")).update(prefix).digest("hex").slice(0, 16);
  }
  function hasGrantCapacity(id: string) {
    if (!/^[a-f0-9]{36}$/.test(id) || parseInt(id.slice(0, 8), 16) * 1000 <= Date.now()) return false;
    try { return timingSafeEqual(Buffer.from(id.slice(20)), Buffer.from(grantTag(id.slice(0, 20)))); }
    catch { return false; }
  }
  function issueCapacity(res: http.ServerResponse, id: string) {
    if (!authRequired) return;
    try {
      const expires = String(Date.now() + sessionLifetime);
      const value = expires + "." + capacityTag(id, expires);
      res.appendHeader("Set-Cookie", capacityCookie + "=" + value + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000");
    } catch { /* Optional limiter hints never block authentication. */ }
  }
  function hasCapacity(req: http.IncomingMessage, id: string): boolean {
    try {
      const value = parseCookies(req)[capacityCookie] || "";
      const match = /^(\d{13})\.([a-f0-9]{64})$/.exec(value);
      return !!match && Number(match[1]) > Date.now() &&
        timingSafeEqual(Buffer.from(match[2]), Buffer.from(capacityTag(id, match[1])));
    } catch { return false; }
  }
  const sessionTargets = new Map<string, number>();
  const grantTargets = new Map<string, number>();
  function rememberTarget(key: string) {
    const session = key.startsWith("session:");
    const withdrawalTargets = session ? sessionTargets : grantTargets;
    withdrawalTargets.delete(key);
    if (withdrawalTargets.size >= 10000) withdrawalTargets.delete(withdrawalTargets.keys().next().value!);
    withdrawalTargets.set(key, Date.now() + (session ? sessionLifetime : 1800000));
  }
  // One independent startup read warms the limiter after a rollout.
  // Arbitrary withdrawal requests can never schedule database lookups
  // before admission. These are capacity hints, never authentication.
  const startupExpiry = Date.now() + sessionLifetime;
  let warming = true;
  let retryWarmup: ReturnType<typeof setTimeout> | undefined;
  async function warmHints(delay = 1000): Promise<Set<string> | null> {
    if (!authRequired || !oauthStorage.guideCapacitySnapshot) return new Set();
    try {
      return await guideDeadline(oauthStorage.guideCapacitySnapshot(), 1000);
    } catch {
      if (warming && delay <= 30000 && Date.now() + delay < startupExpiry) {
        retryWarmup = setTimeout(() => {
          startupHints = warmHints(delay * 2);
        }, delay);
        retryWarmup.unref();
      }
      return null;
    }
  }
  let startupHints = warmHints();
  const tokenLookupLimit = options.tokenLookupLimit ?? (Number.parseInt(process.env.RATE_LIMIT_TOKEN_LOOKUP || "", 10) || DEFAULT_TOKEN_LOOKUP_LIMIT);
  // Bound aggregate work even if one client mints many valid grants.
  const guideFormsByIp = new RateLimiter({ limit: limits.guide * 2 });
  const guideEventsByIp = new RateLimiter({ limit: limits.guide * 2 });
  const statusLookups = new RateLimiter({ limit: Math.max(120, limits.guideStatus * 2) });
  const tokenLookupLimiter = new RateLimiter({ limit: tokenLookupLimit, windowMs: 60_000 });
  const proxyHops = options.trustProxyHops ?? trustProxyHopsFromEnv();
  const ipHeader = (options.clientIpHeader ?? clientIpHeaderFromEnv()).toLowerCase();
  const clearSessionCookie = `mctl_session=; Path=/; HttpOnly; SameSite=Lax; ${authRequired ? "Secure; " : ""}Max-Age=0`;
  // /readyz is never rate limited (probes), so concurrent and back-to-back
  // probes share one storage round-trip: at most one in flight, and a settled
  // answer is reused for a second. `at` is stamped when the check settles, so
  // slow storage cannot make probes pile up behind it, and the check has its
  // own deadline, so a storage call that never returns cannot pin every later
  // probe to it: past the deadline it answers not ready and the next probe
  // starts a fresh check.
  const readinessTimeoutMs = options.readinessTimeoutMs ?? READINESS_TIMEOUT_MS;
  let readiness: { at: number; ok: Promise<boolean> } | undefined;
  const storageReady = (): Promise<boolean> => {
    if (!readiness || Date.now() - readiness.at >= 1000) {
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), readinessTimeoutMs);
        timer.unref();
      });
      const probe = (async () => {
        try {
          await oauthStorage.getUser("__readiness_probe__");
          await telemetryStorage.ping();
          return true;
        } catch {
          return false;
        }
      })();
      const check = {
        at: Number.POSITIVE_INFINITY,
        ok: Promise.race([probe, deadline]).finally(() => clearTimeout(timer)),
      };
      void check.ok.then(() => { check.at = Date.now(); });
      readiness = check;
    }
    return readiness.ok;
  };
  async function closeSessions(userId: string, clientId?: string) {
    for (const [id, owner] of sseOwners) {
      if (owner.userId === userId && (!clientId || owner.clientId === clientId)) {
        await sseTransports.get(id)?.close();
        sseOwners.delete(id);
        sseTransports.delete(id);
      }
    }
  }

  // Helper for pure stateless MCP response (supports JSON and SSE format)
  function sendMcpResponse(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    data: any,
    statusCode = 200
  ) {
    const sessionId = (req.headers["mcp-session-id"] as string) || randomUUID();
    res.setHeader("mcp-session-id", sessionId);

    if (statusCode === 202 || data === undefined || data === null) {
      res.writeHead(202);
      res.end();
      return;
    }

    const acceptsSse = req.headers.accept?.includes("text/event-stream");
    if (acceptsSse) {
      res.writeHead(statusCode, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`event: message\ndata: ${JSON.stringify(data)}\n\n`);
      res.end();
    } else {
      res.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(data));
    }
  }

  /**
   * A tool call re-checks the bearer token so a grant revoked while a long request or batch runs is
   * not honoured. The check that admitted the request itself is milliseconds old, so a call within
   * this window reuses it instead of repeating the three storage reads.
   */
  const REAUTH_AFTER_MS = 1000;

  async function handleSingleRpc(
    rpcReq: any,
    req: http.IncomingMessage,
    svc?: StationService,
    scope?: string,
    admitted?: { auth: AuthResult; at: number },
  ): Promise<any | null> {
    if (!rpcReq || typeof rpcReq !== "object") {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request" },
      };
    }

    const id = rpcReq.id;
    const method = rpcReq.method;

    // Notifications have no id (e.g. notifications/initialized)
    if (id === undefined || id === null) {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: rpcReq.params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "mctl-alice", version: VERSION },
        },
      };
    }

    if (method === "ping") {
      return {
        jsonrpc: "2.0",
        id,
        result: {},
      };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: ALICE_TOOLS.filter(tool => checkScope(tool.name, scope)) },
      };
    }

    if (method === "tools/call") {
      const { name, arguments: args } = rpcReq.params || {};
      const toolStarted = performance.now();
      const logTool = (isError: boolean, extra: Record<string, unknown> = {}) => logEvent("info", "tool_call", {
        request_id: requestIds.get(req), tool: toolLabel(name), is_error: isError,
        duration_ms: Math.round(performance.now() - toolStarted), ...extra,
      });
      try {
        const fresh = admitted && Date.now() - admitted.at < REAUTH_AFTER_MS
          ? admitted.auth
          : await authenticateRequest(req, stationService, quasarClient, oauthStorage, telemetryStorage, authRequired);
        if (!fresh.authenticated) {
          logTool(true, { reason: "unauthenticated" });
          return { jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: fresh.errorMessage }] } };
        }
        const activeSvc = fresh.service;
        scope = fresh.scope;
        const result = await handleToolCall(name, args, activeSvc, scope, toolCallContext(() => fresh, oauthStorage));
        logTool(!!(result as { isError?: boolean }).isError);
        // Counted off the response path; a failed write must never fail the call.
        // alice_get_my_identity is not counted: it promises to write nothing.
        if (fresh.mode === "hosted" && !(result as { isError?: boolean }).isError && name !== "alice_get_my_identity") {
          Promise.resolve(oauthStorage.recordToolCall(fresh.userId)).catch(() => {});
        }
        return {
          jsonrpc: "2.0",
          id,
          result,
        };
      } catch (err: any) {
        logTool(true, { error: typeof err?.name === "string" ? err.name : "Error" });
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32000,
            message: err.message || "Tool execution failed",
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  /**
   * The public pages as served: one renderer per path, used for the HTML and
   * for its Markdown copy alike. Null when the page cannot be rendered.
   */
  const PUBLIC_PAGES: Record<string, { headers?: Record<string, string>; render: () => string | null }> = {
    "/": {
      headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" },
      render: () => {
        let raw: string;
        try {
          raw = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
        } catch (err) {
          // Only a missing file means "no page" (GET / then answers JSON, /index.md 404s).
          // Anything else, such as a permission error, is a server fault: it goes
          // to the request's error path, which logs it and answers 503.
          const code = (err as NodeJS.ErrnoException).code;
          if (code === "ENOENT" || code === "ENOTDIR") return null;
          throw err;
        }
        // "__BASE_URL__" is the static file's own placeholder: filled in, or
        // stripped together with the canonical when no public origin is set.
        // publicPageHtml() puts the English text in, as for every page.
        return withAssetVersion(raw, publicSiteUrl);
      },
    },
    "/ru/setup": {
      render: () => renderAuthPage({
        title: "Как подключить ChatGPT и Claude к Яндекс Станции через Алису и MCP",
        description: "Подключите Яндекс Станцию к ChatGPT, Claude или Codex. Скопируйте адрес MCP, войдите через Яндекс ID и проверьте список устройств без разрешения на управление.",
        contentHtml: renderSetupPage(siteUrl, true),
        documentPage: true,
        russianGuide: true,
        canonical: canonicalFor("/ru/setup"),
        indexable: true,
        withAnalytics: true,
      }),
    },
    "/setup": {
      render: () => renderAuthPage({
        title: "Как подключить Алису к ChatGPT и Claude через MCP | mctl-alice",
        titleKey: "setup_page_title",
        description: "Пошагово: добавьте MCP-адрес в ChatGPT или Claude, войдите через Яндекс ID, выберите разрешения и проверьте список устройств «Дома с Алисой».",
        descriptionKey: "setup_page_description",
        contentHtml: renderSetupPage(siteUrl),
        documentPage: true,
        canonical: canonicalFor("/setup"),
        indexable: true,
        withAnalytics: true,
      }),
    },
    "/about": {
      render: () => renderAuthPage({
        title: "mctl-alice — О сервисе",
        titleKey: "about_title",
        description: "mctl-alice — открытый облачный MCP-сервер для интеграции умного дома Яндекса и колонок с Алисой в современные LLM-ассистенты.",
        descriptionKey: "about_page_description",
        contentHtml: renderAboutPage(baseUrl),
        documentPage: true,
        canonical: canonicalFor("/about"),
        indexable: true,
        withAnalytics: true,
      }),
    },
    "/privacy": {
      headers: { "X-Robots-Tag": "noindex, follow" },
      render: () => renderAuthPage({
        title: "mctl-alice — Политика конфиденциальности",
        titleKey: "privacy_title",
        contentHtml: renderPrivacyPage(baseUrl),
        documentPage: true,
        canonical: canonicalFor("/privacy"),
        indexable: false,
        robotsDirective: "noindex, follow",
        withAnalytics: true,
      }),
    },
    "/terms": {
      headers: { "X-Robots-Tag": "noindex, follow" },
      render: () => renderAuthPage({
        title: "mctl-alice — Условия использования",
        titleKey: "terms_title",
        contentHtml: renderTermsPage(baseUrl),
        documentPage: true,
        canonical: canonicalFor("/terms"),
        indexable: false,
        robotsDirective: "noindex, follow",
        withAnalytics: true,
      }),
    },
    "/security": {
      render: () => renderAuthPage({
        title: "mctl-alice — Безопасность",
        titleKey: "security_title",
        description: "Архитектура безопасности mctl-alice: авторизация OAuth 2.1, шифрование токенов, отсутствие хранения истории устройств и прямой вызов API Яндекса.",
        descriptionKey: "security_page_description",
        contentHtml: renderSecurityPage(baseUrl),
        documentPage: true,
        canonical: canonicalFor("/security"),
        indexable: true,
        withAnalytics: true,
      }),
    },
  };
  const publicPageHtml = (pagePath: string): string | null => {
    const page = Object.hasOwn(PUBLIC_PAGES, pagePath) ? PUBLIC_PAGES[pagePath] : undefined;
    if (!page) return null;
    const html = page.render();
    if (html === null || pagePath === "/ru/setup") return html;
    return localizePage(html, { path: pagePath, dict: translations(siteUrl).en });
  };

  const server = http.createServer(async (req, res) => {
    const startedAt = performance.now();
    const rid = requestId(req.headers["cf-ray"]);
    requestIds.set(req, rid);
    res.setHeader("X-Request-Id", rid);
    res.once("close", () => {
      recordHttpRequest(req.url, req.method, res.statusCode, res.headersSent);
      logHttpRequest(req, rid, res.statusCode, res.headersSent, performance.now() - startedAt);
    });
    try {
    const url = new URL(req.url || "/", baseUrl);
    if (req.method === "POST" && (url.pathname.startsWith("/account/") || ["/oauth/authorize", "/auth/save-cookie", "/auth/save-token"].includes(url.pathname))) {
      // State-changing forms. Hosted: exactly our origin. Self-hosted: these
      // need no session and rewrite the stored Yandex credentials, so neither
      // a cross-site text/plain form nor an Origin-less non-browser request
      // may reach them; a browser always sends Origin on POST.
      const origin = req.headers.origin;
      const allowed = authRequired ? origin === new URL(baseUrl).origin : origin !== undefined && isLocalOrigin(origin, baseUrl);
      if (!allowed) {
        res.writeHead(403); res.end("Invalid origin"); return;
      }
    }

    setSecurityHeaders(res);
    // Only this host: no includeSubDomains, since other mctl.ai hosts are not ours to pin from here.
    if (baseUrl.startsWith("https://")) res.setHeader("Strict-Transport-Security", "max-age=31536000");

    const corsPath = isCorsPath(url.pathname);
    // Without auth any page the operator visits could drive the local server
    // through CORS, so only this server's own origin or a loopback one may.
    if (!authRequired && corsPath && !isLocalOrigin(req.headers.origin, baseUrl)) {
      res.writeHead(403); res.end("Invalid origin"); return;
    }
    if (corsPath) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS, HEAD");
      res.setHeader("Access-Control-Allow-Headers", CORS_ALLOW_HEADERS);
      res.setHeader("Access-Control-Expose-Headers", CORS_EXPOSE_HEADERS);
      res.setHeader("Access-Control-Max-Age", "600");
    }

    if (req.method === "OPTIONS") {
      res.writeHead(corsPath ? 204 : 405, corsPath ? {} : { Allow: "GET, POST, HEAD" });
      res.end();
      return;
    }

    const grantId = /(?:^|;\s*)__Host-alice_guide_v2=(?:ru|en)-(?:google|other|unknown)\.([a-f0-9-]{36})(?=;|$)/.exec(req.headers.cookie || "")?.[1];
    const pendingGrant = /(?:^|;\s*)__Host-alice_guide_pending=([a-f0-9-]{36})(?=;|$)/.exec(req.headers.cookie || "")?.[1];
    async function activeSource() {
      const label = guideSource(req.headers.cookie);
      if (!label || !grantId || pendingGrant) return undefined;
      const raw = await guideDeadline(oauthStorage.getBrowserTransaction("guide-grant:" + grantId));
      const grant = raw && JSON.parse(raw);
      if (grant && grant.expires > Date.now() && grant.label === label) return label;
      return undefined;
    }
    function guideFormBinding(flow: string, returnTo: string) {
      return createHash("sha256").update(JSON.stringify([flow, returnTo, grantId, guideSource(req.headers.cookie)])).digest("hex");
    }
    function loginReturnPath() {
      const requested = url.searchParams.get("return_to") || "/account";
      return requested.startsWith("/oauth/authorize?") ? requested : "/account";
    }
    // This HTML interstitial creates no login transaction. Charge only the
    // eventual POST or fallback GET to the login bucket. When analytics
    // is throttled, proceed through normal rate-limited sign-in directly.
    if (url.pathname === "/auth/login" && req.method === "GET" && authRequired && clientSecret &&
        req.headers.accept?.includes("text/html") && !url.searchParams.has("skip_guide") &&
        grantId && !pendingGrant && guideSource(req.headers.cookie) && hasGrantCapacity(grantId) &&
        limiters.guide.hit("form:" + hashToken(grantId)).allowed &&
        guideFormsByIp.hit(clientAddress(req, proxyHops, ipHeader)).allowed) {
      // Browser history can replay a native form without re-running JS.
      // Issue a short-lived nonce and consume it atomically, across replicas.
      const flow = randomUUID();
      const returnTo = loginReturnPath();
      const expires = Date.now() + 60000;
      try {
        await guideFormOperation(() => oauthStorage.saveBrowserTransaction("guide-form:" + flow,
          JSON.stringify({ binding: guideFormBinding(flow, returnTo), expires }), expires));
      } catch { guideStorageErrors.inc({ operation: "issue_form" }); }
      sendGuideCheck(res, "/auth/login?return_to=" + encodeURIComponent(returnTo), flow);
      return;
    }

    // The browser snapshots its own grant before dispatch. A newer
    // cookie attached in transit must not supersede this explicit target.
    const prior = req.headers["x-guide-grant"];
    const withdrawalIds = new Set(prior === undefined ? [grantId, pendingGrant] :
      typeof prior === "string" && /^[a-f0-9-]{36}$/.test(prior) ? [prior] : []);
    // Bind the status shown in this tab to the exact HttpOnly session,
    // without exposing its ID or a stable cross-page identifier. This
    // check supplements the live session lookup and never authorizes it.
    function accountSnapshot(salt: string, session: string) {
      return salt + "." + hashToken(JSON.stringify(["guide-status", salt, session]));
    }
    if (url.pathname === "/guide-status" || url.pathname === "/guide-event") {
      if (req.method !== "POST") { res.writeHead(405); res.end(); return; }
      if (!authRequired || req.headers.origin !== new URL(baseUrl).origin || (url.pathname === "/guide-status") !== (req.headers["x-guide-step"] === "status")) {
        res.writeHead(403); res.end(); return;
      }
      if (req.headers["transfer-encoding"] !== undefined || (req.headers["content-length"] ?? "0") !== "0") {
        res.writeHead(400, { Connection: "close" }); res.end(); return;
      }
      const step = req.headers["x-guide-step"];
      if (typeof step !== "string" || !["status", "withdraw", "grant", "login_confirm",
          "registration", "registration_confirm", "view", "copy", "manual_copy"].includes(step)) {
        res.writeHead(400); res.end(); return;
      }
      if (step === "grant") {
        const label = req.headers["x-guide-source"];
        if (pendingGrant || grantId || typeof label !== "string" || !/^(en|ru)-(google|other|unknown)$/.test(label)) {
          res.writeHead(400); res.end(); return;
        }
      } else if (step !== "status" && step !== "withdraw" &&
                 (!grantId || pendingGrant || !guideSource(req.headers.cookie))) {
        res.writeHead(403); res.end(); return;
      }
    }
    // The binding is independent of status storage and contains no
    // account state. An exhausted read budget must not disable withdrawal.
    if (authRequired && url.pathname === "/guide-status" && req.method === "POST" &&
        req.headers.origin === new URL(baseUrl).origin && req.headers["x-guide-step"] === "status" &&
        !req.headers["transfer-encoding"] && (req.headers["content-length"] ?? "0") === "0") {
      const session = browserId(req);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Guide-Account", session ? accountSnapshot(randomUUID(), session) : "browser");
    }
    let withdrawalSession = browserId(req);
    let switchedAccount = false;
    let limitedWithdrawal = 0;
    let unknownCapacity = false;
    // Reject malformed withdrawals before charging the shared IP budget.
    if (url.pathname === "/guide-event" && req.headers["x-guide-step"] === "withdraw") {
      if (prior !== undefined && prior !== "none" && (typeof prior !== "string" || !/^[a-f0-9-]{36}$/.test(prior))) {
        res.writeHead(400); res.end(); return;
      }
      const snapshot = req.headers["x-guide-account"];
      const salt = typeof snapshot === "string" ? snapshot.split(".")[0] : "";
      switchedAccount = withdrawalSession
        ? !/^[a-f0-9-]{36}$/.test(salt) || snapshot !== accountSnapshot(salt, withdrawalSession)
        : !!snapshot && snapshot !== "browser";
      if (switchedAccount) withdrawalSession = "";
      if (!withdrawalSession && !Array.from(withdrawalIds).some(Boolean)) {
        if (switchedAccount) { res.writeHead(409); res.end(); return; }
        // No row to mutate. No database work, delay or withdrawal budget.
        res.writeHead(204, { "X-Guide-Withdrawal": "browser" }); res.end(); return;
      }
    }
    const bucket = rateLimitBucket(url.pathname, req.method, String(req.headers.accept || ""), String(req.headers["x-guide-step"] || ""));
    if (bucket) {
      const authHeader = req.headers.authorization;
      const match = authHeader ? /^Bearer\s+([a-zA-Z0-9._~+/-]+=*)$/i.exec(authHeader.trim()) : null;
      const rawToken = match ? match[1] : null;

      const ipKey = `ip:${clientAddress(req, proxyHops, ipHeader)}`;

      // Only switch to token-only keying after the bearer token resolves to an active, unexpired session in storage
      // (or an exact match on YANDEX_OAUTH_TOKEN in local mode). Unauthenticated callers or rotating fake tokens
      // remain charged to the IP bucket so the limit cannot be bypassed.
      let validTokenKey: string | null = null;
      if (bucket === "mcp" && rawToken) {
        if (!authRequired && stationService && process.env.YANDEX_OAUTH_TOKEN && rawToken === process.env.YANDEX_OAUTH_TOKEN) {
          validTokenKey = `token:${hashToken(rawToken)}`;
        } else if (oauthStorage) {
          const tokenHash = hashToken(rawToken);
          const now = Date.now();
          const isKnownNegative = (negativeTokenCache.get(tokenHash) || 0) > now;
          if (isKnownNegative) {
            admittedTokens.set(req, null);
          } else {
            // Bound database lookups for unknown tokens per IP so rotating fake tokens cannot flood storage.
            // On lookup-budget exhaustion, do not set admittedTokens to null: fall back to IP keying and let checkBearer do its own read.
            const lookupVerdict = tokenLookupLimiter.peek(ipKey, now);
            if (lookupVerdict.allowed) {
              try {
                const tokenRecord = await oauthStorage.getToken(rawToken);
                if (tokenRecord && Number.isFinite(tokenRecord.expiresAt) && tokenRecord.expiresAt > now) {
                  validTokenKey = `token:${tokenHash}`;
                  admittedTokens.set(req, tokenRecord);
                } else {
                  tokenLookupLimiter.hit(ipKey, now);
                  recordNegativeToken(rawToken, now);
                  admittedTokens.set(req, null);
                }
              } catch {
                // storage error falls back to IP rate limiting
              }
            }
          }
        }
      }

      const limiter = limiters[bucket];
      if (bucket === "withdraw") {
        const hints = Date.now() < startupExpiry ? await startupHints : new Set<string>();
        // Each independently revocable target owns its admission decision.
        // Unknown targets share one IP charge per request.
        const decisions = new Map<string, boolean>();
        function admit(kind: "session" | "grant", id: string) {
          const key = kind + ":" + hashToken(id);
          const secret = kind === "session" ? id : "guide-grant:" + id;
          const known = (kind === "session" ? hasCapacity(req, id) : hasGrantCapacity(id)) ||
            ((kind === "session" ? sessionTargets : grantTargets).get(key) || 0) > Date.now() ||
            secretLookupKeys(secret).some(k => hints?.has(kind + ":" + hashToken(k)));
          const charge = known ? key : ipKey;
          if (!decisions.has(charge)) {
            const decision = limiter.hit(charge);
            decisions.set(charge, decision.allowed);
            if (!decision.allowed) {
              limitedWithdrawal = Math.max(limitedWithdrawal, decision.retryAfterSec);
              if (!known && !hints) unknownCapacity = true;
            }
          }
          return decisions.get(charge);
        }
        if (withdrawalSession && !admit("session", withdrawalSession)) withdrawalSession = "";
        for (const id of withdrawalIds) if (id && !admit("grant", id)) withdrawalIds.delete(id);
      }
      const statusSession = bucket === "guideStatus" && browserId(req);
      if (bucket === "guideStatus") {
        validTokenKey = statusSession ? "session:" + hashToken(statusSession) : "guest:" + ipKey;
      }
      if (bucket === "guide") {
        validTokenKey = req.headers["x-guide-step"] === "grant" ? "issue:" + ipKey :
          grantId && hasGrantCapacity(grantId) ? "grant:" + hashToken(grantId) : "lookup:" + ipKey;
      }
      let verdict = bucket === "withdraw" ? undefined : limiter.hit(validTokenKey || ipKey);
      if (bucket === "guide" && verdict?.allowed && validTokenKey?.startsWith("grant:")) {
        verdict = guideEventsByIp.hit(ipKey);
      }
      if (statusSession && verdict?.allowed) {
        // A repeated stale session spends only its own quota. Keep a
        // separate bound on rotating unknown cookies before DB access.
        const hints = Date.now() < startupExpiry ? await startupHints : undefined;
        if (!hasCapacity(req, statusSession) && (sessionTargets.get(validTokenKey!) || 0) <= Date.now() &&
            !secretLookupKeys(statusSession).some(k => hints?.has("session:" + hashToken(k)))) {
          verdict = statusLookups.hit(ipKey);
        }
      }
      if (verdict && !verdict.allowed) {
        rateLimited.inc({ bucket });
        res.writeHead(429, { "Content-Type": "application/json; charset=utf-8", "Retry-After": String(verdict.retryAfterSec), "Cache-Control": "no-store" });
        res.end(JSON.stringify(
          bucket === "mcp" && req.method === "POST" && !url.searchParams.has("sessionId")
            ? { jsonrpc: "2.0", id: null, error: { code: -32029, message: "Rate limit exceeded" } }
            : { error: "too_many_requests" },
        ));
        return;
      }
    }

    // A declared oversize body is refused before anything reads it.
    if (req.method === "POST") {
      const declared = req.headers["content-length"];
      const limit = bucket === "mcp" ? MCP_BODY_LIMIT : FORM_BODY_LIMIT;
      if (declared !== undefined && Number(declared) > limit) { sendPayloadTooLarge(res); return; }
    }

    if ((url.pathname === "/guide-event" || url.pathname === "/guide-status") && req.method === "POST") {
      const step = req.headers["x-guide-step"];
      const started = Date.now();
      if (req.headers["transfer-encoding"] !== undefined || (req.headers["content-length"] ?? "0") !== "0") {
        res.writeHead(400, { Connection: "close" }); res.end(); return;
      }
      let source: GuideSource | undefined;
      if (authRequired && req.headers.origin === new URL(baseUrl).origin &&
          step !== "withdraw" && step !== "status" && step !== "grant") {
        try { source = await activeSource(); }
        catch { res.writeHead(503); res.end(); return; }
      }
      if (!authRequired || req.headers.origin !== new URL(baseUrl).origin ||
          (url.pathname === "/guide-status") !== (step === "status") ||
          (!source && step !== "withdraw" && step !== "status" && step !== "grant")) {
        res.writeHead(403);
      } else if (step === "status") {
        // Only expose whether the current account retains attribution.
        res.setHeader("Cache-Control", "private, no-store");
        try {
          const session = browserId(req);
          if (session && !oauthStorage.guideStatus) throw new Error("Guide status unavailable");
          const status = session ? await guideDeadline(oauthStorage.guideStatus!(session)) : "signed-out";
          if (session && status !== "signed-out") {
            rememberTarget("session:" + hashToken(session));
            if (!hasCapacity(req, session)) issueCapacity(res, session);
          }
          res.writeHead(204, { "X-Guide-Status": status });
        } catch {
          res.writeHead(503);
        }
      } else if (step === "grant") {
        const label = req.headers["x-guide-source"];
        if (pendingGrant || grantId || typeof label !== "string" || !/^(en|ru)-(google|other|unknown)$/.test(label)) {
          res.writeHead(400);
        } else {
          const expires = Date.now() + 1800000;
          try {
            const prefix = Math.ceil(expires / 1000).toString(16).padStart(8, "0") + randomBytes(6).toString("hex");
            const id = prefix + grantTag(prefix);
            await guideDeadline(oauthStorage.saveBrowserTransaction("guide-grant:" + id,
              JSON.stringify({ label, expires }), expires));
            rememberTarget("grant:" + hashToken(id));
            res.writeHead(204, { "Cache-Control": "no-store", "X-Guide-Grant": id });
          } catch { res.writeHead(503); }
        }
      } else if (step === "withdraw") {
        try {
          // Attempt every target independently, including after a lock
          // timeout. Only acknowledge when every operation completed.
          let incomplete = false;
          for (const id of withdrawalIds) {
            if (!id) continue;
            try { await guideDeadline(oauthStorage.deleteBrowserTransaction("guide-grant:" + id)); }
            catch { incomplete = true; }
          }
          const session = withdrawalSession;
          const revoked = session && await guideDeadline(oauthStorage.revokeGuideAttribution(session), 3200);
          // A revoked row cannot be claimed again. Expiry also removes the
          // temporary registration if this best-effort cleanup fails.
          if (revoked) void pendingRegistration.delete(session).catch(() => {});
          if (limitedWithdrawal) {
            rateLimited.inc({ bucket: "withdraw" });
            res.writeHead(incomplete || unknownCapacity ? 503 : 429, { "Retry-After": String(limitedWithdrawal), "Cache-Control": "no-store" });
            res.end();
            return;
          }
          if (incomplete) throw Error("Grant removal incomplete");
          if (switchedAccount) { res.writeHead(409); res.end(); return; }
          // No transaction or database connection is held during the drain.
          await new Promise(resolve => setTimeout(resolve, GUIDE_WINDOW_MS + 300));
          res.writeHead(204, { "X-Guide-Withdrawal": revoked ? "account" : "browser" });
        } catch {
          res.writeHead(503);
        }
      } else if (source && step === "login_confirm") {
        const receipt = req.headers["x-guide-flow"];
        const until = started + 400;
        try {
          if (!oauthStorage.consumeGuideForm) throw Error("Guide receipt consumption unavailable");
          const raw = typeof receipt === "string" && /^[a-f0-9-]{36}$/.test(receipt) &&
            await guideDeadline(oauthStorage.consumeGuideForm("event:" + receipt));
          const event = raw && JSON.parse(raw);
          if (event && event.source === source && event.grantId === grantId &&
              Date.now() < Math.min(event.expires, until) && !res.destroyed && !req.aborted &&
              (event.observation === "oauth_start" || event.observation === "oauth_lookup_error")) {
            guideSteps.inc({ source, step: event.observation });
            res.writeHead(204);
          } else res.writeHead(403);
        } catch { res.writeHead(503); }
      } else if (source && (step === "registration" || step === "registration_confirm")) {
        if (!oauthStorage.attributeRegistration) {
          res.writeHead(503); res.end(); return;
        }
        // SQLite claims synchronously in one registration request. Only
        // storage with a prepare phase accepts a separate confirmation.
        if (step === "registration_confirm" && !oauthStorage.prepareRegistration) {
          res.writeHead(400);
          res.end();
          return;
        }
        // Keep the entire claim inside the browser's 750 ms consent lock.
        // A stalled read must never resume a write after the request ends.
        let until = started + 400;
        const remaining = () => {
          if (res.destroyed || req.aborted || Date.now() >= until) throw new Error("Expired guide event");
          return Math.max(1, until - Date.now());
        };
        try {
          const session = browserId(req);
          const pending = session && await guideDeadline(pendingRegistration.get(session), remaining());
          if (!pending || pending.expires <= Date.now() || pending.guide !== source || pending.grantId !== grantId ||
              pending.flow !== req.headers["x-guide-flow"] ||
              (await guideDeadline(oauthStorage.getWebSession(session, until), remaining()))?.userId !== pending.userId) {
            res.writeHead(403);
          } else {
            until = Math.min(until, pending.expires);
            const ms = remaining();
            if (step === "registration" && oauthStorage.prepareRegistration) {
              const prepared = await guideDeadline(
                oauthStorage.prepareRegistration(pending.userId, pending.createdAt, until, pending.expires), ms);
              res.writeHead(prepared ? 202 : 409);
              res.end();
              return;
            }
            const attached = await guideDeadline(oauthStorage.attributeRegistration(
              pending.userId, pending.createdAt, source, until, () => !res.destroyed && !req.aborted), ms);
            if (attached) {
              // The conditional UPDATE is the one-time claim. A cleanup
              // failure cannot overwrite that source on a subsequent request.
              void pendingRegistration.delete(session).catch(() => {});
            }
            res.writeHead(attached ? 204 : 409);
          }
        } catch {
          if (res.destroyed) return;
          res.writeHead(503);
        }
      } else if (source && (step === "view" || step === "copy" || step === "manual_copy")) {
        // The lookup may have started before a concurrent withdrawal.
        if (Date.now() - started >= GUIDE_WINDOW_MS || res.destroyed || req.aborted) res.writeHead(403);
        else {
          guideSteps.inc({ source, step });
          res.writeHead(204);
        }
      } else {
        res.writeHead(400);
      }
      res.end();
      return;
    }

    if (url.pathname.startsWith(DIALOGS_PREFIX)) {
      await handleDialogs(req, res, url.pathname, dialogs);
      return;
    }

    if (url.pathname === "/readyz" && !(await storageReady())) {
      res.writeHead(503); res.end(JSON.stringify({ status: "unavailable" })); return;
    }
    // Health check for Kubernetes probes
    if (url.pathname === "/healthz" || url.pathname === "/readyz") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", service: "mctl-alice", version: VERSION }));
      return;
    }

    // Static assets
    if (url.pathname.startsWith("/assets/") && req.method === "GET") {
      const served = serveStaticFile(url.pathname, res);
      if (served) return;
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    if (
      (url.pathname === "/favicon.svg" ||
        url.pathname === "/favicon.ico" ||
        url.pathname === "/apple-touch-icon.png" ||
        url.pathname === "/icon-192.png" ||
        url.pathname === "/og-image.png") &&
      (req.method === "GET" || req.method === "HEAD")
    ) {
      const served = serveStaticFile(url.pathname, res);
      if (served) return;
    }

    // English had its own URLs under /en/ while the site was bilingual.
    if (req.method === "GET" || req.method === "HEAD") {
      const moved = legacyEnPath(url.pathname);
      if (moved) {
        res.writeHead(301, { Location: moved + url.search });
        res.end();
        return;
      }
    }

    // robots.txt and the sitemap name absolute URLs, so they are built from
    // the configured public origin rather than shipped as static files.
    if (url.pathname === "/robots.txt" && (req.method === "GET" || req.method === "HEAD")) {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" });
      res.end(req.method === "HEAD" ? "" : renderRobotsTxt(publicSiteUrl));
      return;
    }

    // The index for AI agents; it lists the Markdown copies of the pages.
    // Like the sitemap, only with a configured public origin: a guessed one is never advertised.
    if (url.pathname === "/llms.txt" && (req.method === "GET" || req.method === "HEAD") && publicSiteUrl) {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" });
      res.end(req.method === "HEAD" ? "" : renderLlmsTxt(publicSiteUrl));
      return;
    }

    if (url.pathname === "/sitemap.xml" && (req.method === "GET" || req.method === "HEAD") && publicSiteUrl) {
      res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
      res.end(req.method === "HEAD" ? "" : renderSitemapXml(publicSiteUrl));
      return;
    }

    // OpenAPI 3.1 schema for ChatGPT Actions and external integrators
    if (url.pathname === "/openapi.json" || url.pathname === "/openapi.yaml") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(getOpenApiSpec(baseUrl), null, 2));
      return;
    }

    // RFC 9728 Protected Resource Metadata (PRM)
    if (
      (url.pathname === "/.well-known/oauth-protected-resource" ||
        url.pathname === "/.well-known/oauth-protected-resource/mcp" ||
        url.pathname === "/mcp/.well-known/oauth-protected-resource") &&
      req.method === "GET"
    ) {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      });
      res.end(JSON.stringify(oauthController.getProtectedResourceMetadata(), null, 2));
      return;
    }

    // RFC 8414 Authorization Server Metadata (ASM) & OIDC Discovery
    if (
      (url.pathname === "/.well-known/oauth-authorization-server" ||
        url.pathname === "/.well-known/oauth-authorization-server/mcp" ||
        url.pathname === "/.well-known/openid-configuration") &&
      req.method === "GET"
    ) {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      });
      res.end(JSON.stringify(oauthController.getAuthorizationServerMetadata(), null, 2));
      return;
    }

    // RFC 7591 Dynamic Client Registration
    if (url.pathname === "/oauth/register" && req.method === "POST") {
      try {
        const body = await parseRequestBody(req);
        const clientInfo = await oauthController.registerClient(body);
        res.writeHead(201, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(clientInfo));
      } catch (err: any) {
        if (err instanceof PayloadTooLargeError) throw err;
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: err instanceof OAuthError ? err.code : "invalid_request", error_description: err.message }));
      }
      return;
    }

    // OAuth: Authorize Endpoint (GET: Consent screen or auto-approve redirect)
    if (url.pathname === "/oauth/authorize" && req.method === "GET") {
      const sessionIdParam = url.searchParams.get("session_id");
      const actionParam = url.searchParams.get("action");

      // Direct approval / denial via GET query params if session_id is present
      if (sessionIdParam && actionParam && !authRequired) {
        try {
          if (actionParam === "deny") {
            const result = await oauthController.denyAuthorization(sessionIdParam);
            res.writeHead(302, { Location: result.redirectUrl });
            res.end();
            return;
          }
          const user = await getSessionUser(req, oauthStorage);
          const result = await oauthController.approveAuthorization(sessionIdParam, user?.id);
          res.writeHead(302, { Location: result.redirectUrl });
          res.end();
          return;
        } catch (err: any) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(renderAuthPage({
            title: "mctl-alice — Ошибка сессии",
            contentHtml: `
              <h2>Сессия авторизации не найдена или истекла</h2>
              <p class="s-de799f">${escapeHtml(err.message)}</p>
              <p><a href="/" class="mx-button mx-button--quiet">Вернуться на главную</a></p>
            `,
          }));
          return;
        }
      }

      const clientId = url.searchParams.get("client_id") || "";
      const redirectUri = url.searchParams.get("redirect_uri") || "";
      const state = url.searchParams.get("state") || "";
      const autoApprove = url.searchParams.get("auto_approve") === "true";
      const prompt = url.searchParams.get("prompt") || undefined;

      const consentUser = await getSessionUser(req, oauthStorage);
      if (authRequired && !consentUser) {
        res.writeHead(302, { Location: "/auth/login?return_to=" + encodeURIComponent(url.pathname + url.search) }); res.end(); return;
      }
      const result = await oauthController.handleAuthorize({
        userId: consentUser?.id,
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: url.searchParams.get("response_type") || undefined,
        state: state || undefined,
        code_challenge: url.searchParams.get("code_challenge") || undefined,
        code_challenge_method: url.searchParams.get("code_challenge_method") || undefined,
        scope: url.searchParams.get("scope") || undefined,
        auto_approve: autoApprove,
        prompt,
        resource: url.searchParams.get("resource") ?? undefined,
      });

      if ("error" in result) {
        res.writeHead(result.status || 400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: result.error, error_description: result.description }));
        return;
      }

      if (result.type === "redirect") {
        res.writeHead(302, { Location: result.redirectUrl });
        res.end();
        return;
      }

      if (authRequired) await browserTransactions.set(result.sessionId, { browser: browserId(req), expires: Date.now() + 600000 });
      setSecurityHeaders(res, formActionSourceFor(result.redirectUri));
      // Render Consent Page
      const clientName = escapeHtml(result.clientName);
      const safeClientId = escapeHtml(result.clientId);
      const safeRedirectUri = escapeHtml(result.redirectUri);
      const sessionId = escapeHtml(result.sessionId);

      const content = `
        <div class="s-4fe212">
          <div class="s-8931b9">
            <svg class="s-b68d49" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            </svg>
          </div>
          <h2 class="s-6e1a2b" data-i18n="oauth_consent_title">Авторизация приложения</h2>
          <p class="s-1ebcf8" data-i18n="oauth_consent_lead">Приложение запрашивает доступ к вашему серверу Alice MCP</p>
        </div>

        <div class="card s-874b5b">
          <div class="s-096cd3">
            <span class="s-818cd7" data-i18n="oauth_app_name">Приложение:</span>
            <span class="s-e694bb">${clientName}</span>
          </div>
          <div class="s-c4e802">
            <span class="s-67130d">${safeClientId}</span>
          </div>
          <div class="s-e8b790">
            <span data-i18n="oauth_redirect_uri">Redirect URI:</span> <span class="s-67130d">${safeRedirectUri}</span>
          </div>
        </div>

        ${consentUser ? renderConsentAccount(consentUser) : ""}

        <div class="s-eb4739">
          <div class="s-cd2ba0" data-i18n="oauth_scopes_title">Запрашиваемые права доступа:</div>
          <ul class="consent-scopes">${result.scope.split(/\s+/).map(renderConsentScope).join("")}</ul>
        </div>

        <div class="alert alert-warning s-63b8a5">
          <span data-i18n="oauth_whole_home">Доступ выдаётся ко всему дому: ко всем устройствам, комнатам, сценариям и колонкам этого аккаунта Яндекса, включая добавленные позже. Выбрать отдельные устройства нельзя.</span>
        </div>

        <div class="consent-retention">
          <div class="s-cd2ba0" data-i18n="oauth_retention_title">Что сохраняется</div>
          <ul class="s-a0190f">
            <li data-i18n="oauth_retention_tokens">Приложение получит токен MCP на 30 дней; мы храним только его SHA-256 хеш.</li>
            <li data-i18n="oauth_retention_yandex">Ваши токены Яндекса (и cookie Quasar, если вы её подключили) хранятся зашифрованными AES-256-GCM, пока вы не удалите аккаунт.</li>
            <li data-i18n="oauth_retention_revoke">Отозвать доступ приложения или удалить аккаунт можно в любой момент в личном кабинете; резервные копии хранятся около 14 дней.</li>
          </ul>
          <p class="consent-links">
            <a href="/privacy" target="_blank" rel="noopener" data-i18n="footer_privacy">Конфиденциальность</a> ·
            <a href="/terms" target="_blank" rel="noopener" data-i18n="footer_terms">Условия</a> ·
            <a href="/account" target="_blank" rel="noopener" data-i18n="footer_account">Личный кабинет</a>
          </p>
        </div>

        <form class="s-a8904c" id="consent" method="POST" action="/oauth/authorize">
          <input type="hidden" name="session_id" value="${sessionId}">
          <button type="submit" name="action" value="deny" class="mx-button mx-button--quiet s-634a28" data-i18n="oauth_btn_deny">Отклонить</button>
          <button type="submit" name="action" value="approve" class="mx-button s-08ec4a" data-i18n="oauth_btn_approve">Разрешить доступ</button>
        </form>
      `;

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderAuthPage({
        title: "mctl-alice — Авторизация приложения",
        titleKey: "oauth_consent_title",
        contentHtml: content,
      }));
      return;
    }

    // OAuth: Authorize POST Endpoint (Approve / Deny)
    if (url.pathname === "/oauth/authorize" && req.method === "POST") {
      try {
        const body = await parseRequestBody(req);
        const sessionId = body?.session_id || "";
        const action = body?.action || "approve";

        if (!sessionId) {
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "invalid_request", error_description: "session_id is required" }));
          return;
        }

        if (authRequired) {
          const transaction = await browserTransactions.get(sessionId);
          const user = await getSessionUser(req, oauthStorage);
          if (!user || !transaction || transaction.expires <= Date.now() || transaction.browser !== browserId(req)) throw new Error("Invalid browser transaction");
          await browserTransactions.delete(sessionId);
        }
        if (action === "deny") {
          const result = await oauthController.denyAuthorization(sessionId);
          sendClientRedirect(res, result.redirectUrl);
          return;
        }

        const user = await getSessionUser(req, oauthStorage);
        const result = await oauthController.approveAuthorization(sessionId, user?.id, authRequired ? ["iot:view", "iot:control", "quasar"].filter(scope => body[`scope_${scope}`] === "yes").join(" ") : undefined);
        sendClientRedirect(res, result.redirectUrl);
        return;
      } catch (err: any) {
        if (err instanceof PayloadTooLargeError) throw err;
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderAuthPage({
          title: "mctl-alice — Ошибка сессии",
          contentHtml: `
            <h2>Сессия авторизации не найдена или истекла</h2>
            <p class="s-de799f">${escapeHtml(err.message)}</p>
            <p><a href="/" class="mx-button mx-button--quiet">Вернуться на главную</a></p>
          `,
        }));
        return;
      }
    }

    // OAuth: Yandex Callback Endpoint
    if (url.pathname === "/oauth/yandex/callback" && req.method === "GET") {
      if (authRequired) { res.writeHead(400); res.end("Use the browser-bound /auth/login flow"); return; }
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const error = url.searchParams.get("error");
      const errorDescription = url.searchParams.get("error_description");

      try {
        const result = await oauthController.handleYandexCallback({
          code: code || undefined,
          state: state || undefined,
          error: error || undefined,
          error_description: errorDescription || undefined,
        });
        res.writeHead(302, { Location: result.redirectUrl });
        res.end();
      } catch (err: any) {
        res.writeHead(err instanceof StorageUnavailableError ? 503 : 500, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!DOCTYPE html>
<html lang="ru">
<head><meta charset="utf-8"><title>OAuth Error</title><link rel="stylesheet" href="/assets/pages.css?v=${VERSION}">
<link rel="stylesheet" href="/assets/ecosystem.css?v=${VERSION}">
<link rel="stylesheet" href="/assets/alice.css?v=${VERSION}"></head>
<body class="s-b84785">
  <h2 class="s-f892ee">Ошибка авторизации Яндекс</h2>
  <p class="s-128036">${escapeHtml(err.message)}</p>
  <p><a class="s-518b09" href="${baseUrl}/auth/login">Попробовать снова</a></p>
</body>
</html>`);
      }
      return;
    }

    // OAuth: Token Endpoint (Authorization Code + PKCE & Refresh Token)
    if (url.pathname === "/oauth/token" && req.method === "POST") {
      try {
        const body = await parseRequestBody(req);
        const tokens = await oauthController.handleToken(body);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          Pragma: "no-cache",
        });
        res.end(JSON.stringify(tokens));
      } catch (err: any) {
        if (err instanceof PayloadTooLargeError) throw err;
        // An unreadable stored grant is a server fault: answering invalid_grant would make
        // clients drop it and re-authorize over ciphertext a corrected key could still read.
        const unavailable = err instanceof StorageUnavailableError || err instanceof CredentialDecryptionError;
        // handleToken rejects a bad grant with a plain Error; any other class
        // (TypeError, ...) is a server fault. The response stays invalid_grant
        // either way, but the label keeps the two apart.
        authFailures.inc({ reason: unavailable ? "token_unavailable"
          : err instanceof OAuthError ? (Object.hasOwn(TOKEN_ERROR_REASONS, err.code) ? TOKEN_ERROR_REASONS[err.code] : "token_other")
          : err?.constructor === Error ? "token_invalid_grant" : "token_error" });
        res.writeHead(unavailable ? 503 : 400, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(unavailable
          ? { error: "temporarily_unavailable", error_description: "Authorization storage is temporarily unavailable" }
          : { error: err instanceof OAuthError ? err.code : "invalid_grant", error_description: err.message }));
      }
      return;
    }

    // OAuth: Revocation Endpoint (RFC 7009 - Disconnect in ChatGPT)
    if (url.pathname === "/oauth/revoke" && req.method === "POST") {
      try {
        const body = await parseRequestBody(req);
        const token = body?.token || url.searchParams.get("token") || "";
        const record = await oauthStorage.getToken(token) || await oauthStorage.getTokenByRefreshToken(token);
        await oauthController.handleRevoke(token);
        if (record?.userId) await closeSessions(record.userId, record.clientId);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ status: "ok" }));
      } catch (bodyErr) {
        if (bodyErr instanceof PayloadTooLargeError) throw bodyErr;
        res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "temporarily_unavailable" }));
      }
      return;
    }

    // Helper to send 401 Unauthorized with RFC 9728 WWW-Authenticate
    const sendUnauthorized = (authError?: string, message = "authentication required", status = 401) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        ...(status === 401 ? { "WWW-Authenticate": buildWwwAuthenticate(baseUrl, authError) } : {}),
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ error: authError || message }));
    };

    // Pure Stateless MCP JSON-RPC endpoint (for ChatGPT Connectors, Claude, Streamable HTTP & direct JSON-RPC)
    const isMcpPost =
      (url.pathname === "/mcp" ||
        url.pathname === "/" ||
        url.pathname === "/sse" ||
        url.pathname === "/mcp/sse") &&
      req.method === "POST" && !url.searchParams.has("sessionId");

    if (isMcpPost) {
      const auth = await authenticateRequest(req, stationService, quasarClient, oauthStorage, telemetryStorage, authRequired);
      if (!auth.authenticated) {
        sendUnauthorized(auth.error, auth.errorMessage, auth.status);
        return;
      }
      const activeSvc = auth.service;
      const admitted = { auth, at: Date.now() };

      const body = await readRequestBody(req, { limit: MCP_BODY_LIMIT });
      {
        try {
          if (!body.trim()) {
            sendMcpResponse(req, res, null, 204);
            return;
          }
          const rpcData = JSON.parse(body);
          if (Array.isArray(rpcData)) {
            if (rpcData.length > MAX_RPC_BATCH) {
              sendMcpResponse(
                req,
                res,
                {
                  jsonrpc: "2.0",
                  id: null,
                  error: { code: -32600, message: `Invalid Request: batch exceeds ${MAX_RPC_BATCH} elements` },
                },
                400
              );
              return;
            }
            const results = [];
            for (const item of rpcData) {
              const resItem = await handleSingleRpc(item, req, activeSvc, auth.scope, admitted);
              if (resItem !== null) {
                results.push(resItem);
              }
            }
            if (results.length === 0) {
              sendMcpResponse(req, res, null, 202);
            } else {
              sendMcpResponse(req, res, results);
            }
          } else {
            const result = await handleSingleRpc(rpcData, req, activeSvc, auth.scope, admitted);
            if (result === null) {
              sendMcpResponse(req, res, null, 202);
            } else {
              sendMcpResponse(req, res, result);
            }
          }
        } catch (err: any) {
          sendMcpResponse(
            req,
            res,
            {
              jsonrpc: "2.0",
              error: { code: -32700, message: "Parse error: " + err.message },
            },
            400
          );
        }
      }
      return;
    }

    // MCP SSE endpoint for ChatGPT Connectors / remote MCP clients
    // Only upgrade to SSE if:
    // 1) Explicit SSE endpoint path (/sse, /mcp/sse), OR
    // 2) Accept header contains text/event-stream on /mcp or /
    const isExplicitSsePath = url.pathname === "/sse" || url.pathname === "/mcp/sse";
    const acceptsSse = Boolean(req.headers.accept?.includes("text/event-stream"));
    const isSseRequest =
      (isExplicitSsePath || ((url.pathname === "/mcp" || url.pathname === "/") && acceptsSse)) &&
      req.method === "GET";

    if (isSseRequest) {
      const auth = await authenticateRequest(req, stationService, quasarClient, oauthStorage, telemetryStorage, authRequired);
      if (!auth.authenticated) {
        sendUnauthorized(auth.error, auth.errorMessage, auth.status);
        return;
      }

      try {
        const svc = auth.service;
        const transport = new SSEServerTransport("/messages", res);
        const sessionId = transport.sessionId;
        sseTransports.set(sessionId, transport);
        sseOwners.set(sessionId, { userId: auth.userId, clientId: auth.clientId, fingerprint: fingerprint(req) });

        transport.onclose = () => {
          sseTransports.delete(sessionId);
          sseOwners.delete(sessionId);
        };

        // Re-authenticated before every call; the identity tool reads the latest.
        let latest: { mode: "hosted" | "local"; userId?: string } = auth;
        const mcpServer = createMcpServer(async () => {
          const fresh = await authenticateRequest(req, stationService, quasarClient, oauthStorage, telemetryStorage, authRequired);
          if (!fresh.authenticated) throw new Error(fresh.errorMessage);
          if (fresh.scope !== auth.scope) throw new Error("Grant changed; reconnect");
          latest = fresh;
          return fresh.service;
        }, auth.scope, toolCallContext(() => latest, oauthStorage));
        await mcpServer.connect(transport);
      } catch (err: any) {
        if (!res.headersSent) {
          res.writeHead(err instanceof StorageUnavailableError ? 503 : 500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "error", message: err.message }));
        }
      }
      return;
    }

    // Standard HTTP GET /mcp (not SSE, e.g. RFC 9728 discovery probe, ping, or client info check)
    if (url.pathname === "/mcp" && req.method === "GET") {
      const auth = await authenticateRequest(req, stationService, quasarClient, oauthStorage, telemetryStorage, authRequired);
      if (!auth.authenticated) {
        sendUnauthorized(auth.error, auth.errorMessage, auth.status);
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        JSON.stringify({
          service: "mctl-alice",
          endpoint: "/mcp",
          status: "ready",
          transport: "streamable-http",
          protocolVersion: "2024-11-05",
        })
      );
      return;
    }

    // MCP messages endpoint for SSE transport
    const isMessagePost =
      (url.pathname === "/messages" ||
        url.pathname === "/mcp/messages" ||
        (url.pathname === "/mcp" && url.searchParams.has("sessionId"))) &&
      req.method === "POST";

    if (isMessagePost) {
      const sessionId = url.searchParams.get("sessionId");
      const transport = sessionId ? sseTransports.get(sessionId) : undefined;
      if (!transport) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Session not found or expired" }));
        return;
      }
      const auth = await authenticateRequest(req, stationService, quasarClient, oauthStorage, telemetryStorage, authRequired);
      if (!auth.authenticated) { sendUnauthorized(auth.error, auth.errorMessage, auth.status); return; }
      const owner = sseOwners.get(sessionId!);
      if (!owner || owner.userId !== auth.userId || owner.clientId !== auth.clientId || owner.fingerprint !== fingerprint(req)) {
        authFailures.inc({ reason: "session_mismatch" });
        sendUnauthorized("invalid_token", "Session owner mismatch"); return;
      }
      const raw = await readRequestBody(req, { limit: MCP_BODY_LIMIT });
      let parsed: unknown = raw;
      try { parsed = JSON.parse(raw); } catch { /* the transport answers 400 for an unparsable body */ }
      try {
        await transport.handlePostMessage(req, res, parsed ?? raw);
      } catch (err: any) {
        if (!res.headersSent) {
          res.writeHead(err instanceof StorageUnavailableError ? 503 : 500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: err.message }));
        }
      }
      return;
    }

    const restTools: Record<string, string> = {
      "/api/devices": "alice_list_devices", "/api/say": "alice_say_phrase", "/api/command": "alice_send_command",
      "/api/volume": "alice_set_volume", "/api/media": "alice_media_control", "/api/scenarios/trigger": "alice_trigger_scenario",
    };
    async function getRestService(): Promise<StationService> {
      const auth = await authenticateRequest(req, stationService, quasarClient, oauthStorage, telemetryStorage, authRequired);
      if (!auth.authenticated) {
        if (auth.status === 401) res.setHeader("WWW-Authenticate", buildWwwAuthenticate(baseUrl, auth.error));
        throw Object.assign(new Error(auth.errorMessage), { statusCode: auth.status });
      }
      const tool = restTools[url.pathname];
      if (tool && !checkScope(tool, auth.scope)) {
        authFailures.inc({ reason: "insufficient_scope" });
        res.setHeader("WWW-Authenticate", buildWwwAuthenticate(baseUrl, "insufficient_scope") + `, scope="${TOOL_SCOPES[tool].join(" ")}"`);
        throw Object.assign(new Error("insufficient_scope"), { statusCode: 403 });
      }
      return auth.service;
    }
    if (url.pathname === "/api/stats" && (req.method === "GET" || req.method === "HEAD")) {
      const snap = publicStats.snapshot();
      if (!snap) {
        // Never a zero-filled body before the first sample.
        res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Retry-After": "30", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ error: "stats_unavailable" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=60" });
      res.end(req.method === "HEAD" ? undefined : JSON.stringify(snap));
      return;
    }

    // Reject unauthorized requests before reading their body. Each operation
    // revalidates after reading it, using this same hosted access policy.
    if (url.pathname.startsWith("/api/") && url.pathname !== "/api/info") {
      try { await getRestService(); } catch (error) {
        const err = error as Error & { statusCode?: number };
        res.writeHead(err.statusCode || 503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message })); return;
      }
    }

    // REST API: List Devices
    if (url.pathname === "/api/devices" && req.method === "GET") {
      try {
        const onlySpeakers = url.searchParams.get("only_speakers") === "true";
        const svc = await getRestService();
        const result = await svc.listDevices(onlySpeakers);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok", ...result }));
      } catch (err: any) {
        const status = err.statusCode || 500;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", message: err.message }));
      }
      return;
    }

    // REST API: Speak Phrase (TTS)
    if (url.pathname === "/api/say" && req.method === "POST") {
      try {
        const body = await parseRequestBody(req, { limit: MCP_BODY_LIMIT });
        const phrase = String(body?.phrase || "").trim();
        if (!phrase) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "error", message: "Parameter 'phrase' is required" }));
          return;
        }
        const svc = await getRestService();
        const result = await svc.sayPhrase(phrase, body.device);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...result }));
      } catch (err: any) {
        if (err instanceof PayloadTooLargeError) throw err;
        const status = err.statusCode || 500;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", message: err.message }));
      }
      return;
    }

    // REST API: Send Voice Command
    if (url.pathname === "/api/command" && req.method === "POST") {
      try {
        const body = await parseRequestBody(req, { limit: MCP_BODY_LIMIT });
        const command = String(body?.command || "").trim();
        if (!command) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "error", message: "Parameter 'command' is required" }));
          return;
        }
        const svc = await getRestService();
        const result = await svc.sendCommand(command, body.device);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...result }));
      } catch (err: any) {
        if (err instanceof PayloadTooLargeError) throw err;
        const status = err.statusCode || 500;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", message: err.message }));
      }
      return;
    }

    // REST API: Set Volume
    if (url.pathname === "/api/volume" && req.method === "POST") {
      try {
        const body = await parseRequestBody(req, { limit: MCP_BODY_LIMIT });
        const level = Number(body?.level);
        if (isNaN(level) || level < 1 || level > 10) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: "error",
              message: "Parameter 'level' must be an integer between 1 and 10",
            })
          );
          return;
        }
        const svc = await getRestService();
        const result = await svc.setVolume(level, body.device);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...result }));
      } catch (err: any) {
        if (err instanceof PayloadTooLargeError) throw err;
        const status = err.statusCode || 500;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", message: err.message }));
      }
      return;
    }

    // REST API: Media Control
    if (url.pathname === "/api/media" && req.method === "POST") {
      try {
        const body = await parseRequestBody(req, { limit: MCP_BODY_LIMIT });
        const action = body?.action as any;
        if (!action || !["play", "pause", "stop", "next", "prev"].includes(action)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: "error",
              message: "Parameter 'action' must be one of: play, pause, stop, next, prev",
            })
          );
          return;
        }
        const svc = await getRestService();
        const result = await svc.mediaControl(action, body.device);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...result }));
      } catch (err: any) {
        if (err instanceof PayloadTooLargeError) throw err;
        const status = err.statusCode || 500;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", message: err.message }));
      }
      return;
    }

    // REST API: Trigger Scenario
    if (url.pathname === "/api/scenarios/trigger" && req.method === "POST") {
      try {
        const body = await parseRequestBody(req, { limit: MCP_BODY_LIMIT });
        const scenario = String(body?.scenario || "").trim();
        if (!scenario) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "error", message: "Parameter 'scenario' is required" }));
          return;
        }
        const svc = await getRestService();
        const result = await svc.triggerScenario(scenario);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...result }));
      } catch (err: any) {
        if (err instanceof PayloadTooLargeError) throw err;
        const status = err.statusCode || 500;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", message: err.message }));
      }
      return;
    }

    // Public pages, and their Markdown copies for AI agents (src/server/markdown.ts).
    if (req.method === "GET" || req.method === "HEAD") {
      // Copies name absolute URLs, so they need the configured public origin too.
      const copyOf = publicSiteUrl ? pageForMarkdownPath(url.pathname) : null;
      const accept = String(req.headers.accept || "");
      const hasCopy = Boolean(publicSiteUrl) && MARKDOWN_PAGE_PATHS.includes(url.pathname);
      // "/" also offers the JSON service info, negotiated together with the rest.
      const wanted = negotiatePage(accept, { markdown: hasCopy, json: url.pathname === "/" });
      const html = copyOf
        ? publicPageHtml(copyOf)
        : wanted === "markdown"
          ? publicPageHtml(url.pathname)
          : null;
      if (html !== null) {
        // Converted before the headers go out: a broken render throws into the error path.
        let copy: string;
        try {
          copy = markdownPage(html, publicSiteUrl);
        } catch (err) {
          // Which page is broken, and where: the request log only names the error class.
          if (err instanceof BrokenPageError) logEvent("error", "markdown_copy_broken_page", { request_id: rid, page: copyOf ?? url.pathname, error: err.message });
          throw err;
        }
        res.writeHead(200, {
          "Content-Type": "text/markdown; charset=utf-8",
          "Cache-Control": "no-cache",
          "X-Robots-Tag": "noindex",
          Link: '</llms.txt>; rel="describedby"; type="text/plain"',
          ...(copyOf ? {} : { Vary: "Accept" }),
        });
        res.end(copy);
        return;
      }
      const page = Object.hasOwn(PUBLIC_PAGES, url.pathname) ? PUBLIC_PAGES[url.pathname] : undefined;
      // On "/", a JSON win is the service info below.
      if (page && wanted !== "json") {
        const body = publicPageHtml(url.pathname);
        if (body !== null) {
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            ...page.headers,
            // "/" also answers JSON by Accept, with or without a copy.
            ...(hasCopy || url.pathname === "/" ? { Vary: "Accept" } : {}),
            ...(hasCopy ? { Link: `<${markdownPathFor(url.pathname)}>; rel="alternate"; type="text/markdown"` } : {}),
          });
          res.end(body);
          return;
        }
      }
    }

    // Account Management Dashboard
    if (url.pathname === "/account" && req.method === "GET") {
      const user = await getSessionUser(req, oauthStorage);
      let creds = null;
      let credentialError = false;
      if (user) {
        try { creds = await oauthStorage.getUserCredentials(user.id); }
        catch (error) { if (!(error instanceof CredentialDecryptionError)) throw error; credentialError = true; }
      }
      const grants = user && oauthStorage.listUserGrants ? await oauthStorage.listUserGrants(user.id) : [];

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        renderAuthPage({
          title: "mctl-alice — Личный кабинет",
          titleKey: "account_title",
          contentHtml: (credentialError ? '<div class="alert alert-error">Saved credentials cannot be decrypted. <a href="/auth/login">Reconnect your Yandex account</a>.</div>' : '') + renderAccountPage({
            user,
            creds,
            grants,
            escapeHtml,
            baseUrl,
          }),
        })
      );
      return;
    }

    // "/account/delete-all" is what account pages rendered before 2.2.3 post to.
    // Deletes the proxy scenarios this user created in their Yandex account.
    // Returns false when that could not be done, so the caller can say so.
    const removeProxyScenarios = async (userId: string): Promise<boolean> => {
      let cookie: string | undefined;
      try { cookie = (await oauthStorage.getUserCredentials(userId))?.quasarCookie; }
      catch (error) { if (!(error instanceof CredentialDecryptionError)) throw error; }
      if (!cookie) return (await oauthStorage.listQuasarScenarios(userId)).length === 0;
      try {
        await new QuasarClient({ credentialsMode: authRequired ? "hosted" : "local", cookie, userId, storage: oauthStorage, useKeychain: false, persistEnv: false, signal: AbortSignal.timeout(options.cleanupDeadlineMs ?? CLEANUP_DEADLINE_MS) }).cleanupAllProxyScenarios();
        return true;
      } catch (error) {
        if (error instanceof StorageUnavailableError) throw error;
        console.warn(`[Account] Could not remove proxy scenarios for ${userId}:`, (error as Error).message);
        return false;
      }
    };

    if ((url.pathname === "/account/delete" || url.pathname === "/account/delete-all") && req.method === "POST") {
      const user = await getSessionUser(req, oauthStorage);
      let scenariosLeft = false;
      if (user) {
        scenariosLeft = !(await removeProxyScenarios(user.id));
        await telemetryStorage.forUser(user.id).deleteOwnerSamples();
        await oauthStorage.deleteUser(user.id);
        await closeSessions(user.id);
      }
      res.writeHead(302, {
        "Set-Cookie": [clearSessionCookie, capacityCookie + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0"],
        Location: scenariosLeft ? "/?deleted=true&scenarios_left=true" : "/?deleted=true",
      });
      res.end();
      return;
    }

    if (url.pathname === "/account/logout" && req.method === "POST") {
      const sessionId = parseCookies(req)["mctl_session"];
      if (sessionId) await oauthStorage.deleteWebSession(sessionId);
      res.writeHead(302, { "Set-Cookie": [clearSessionCookie, capacityCookie + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0"], Location: "/" });
      res.end();
      return;
    }

    if (url.pathname === "/account/disconnect-quasar" && req.method === "POST") {
      const user = await getSessionUser(req, oauthStorage);
      let scenariosLeft = false;
      if (user) {
        scenariosLeft = !(await removeProxyScenarios(user.id));
        let creds = null;
        try { creds = await oauthStorage.getUserCredentials(user.id); }
        catch (error) { if (!(error instanceof CredentialDecryptionError)) throw error; }
        if (creds) {
          await oauthStorage.saveUserCredentials(user.id, {
            ...creds,
            quasarCookie: undefined,
            quasarUpdatedAt: undefined,
          });
        }
        // On failure keep the recorded ids, so a later reconnect can still
        // find and remove the scenarios that were left behind.
        if (!scenariosLeft) await oauthStorage.deleteQuasarScenarios(user.id);
      }
      res.writeHead(302, { Location: scenariosLeft ? "/account?quasar_disconnected=true&scenarios_left=true" : "/account?quasar_disconnected=true" });
      res.end();
      return;
    }

    if (url.pathname === "/account/revoke-grant" && req.method === "POST") {
      const user = await getSessionUser(req, oauthStorage);
      const body = await parseRequestBody(req);
      const clientIdParam = body?.client_id;
      if (user && clientIdParam) {
        await oauthStorage.revokeUserGrant(user.id, clientIdParam);
        await closeSessions(user.id, clientIdParam);
      }
      res.writeHead(302, { Location: "/account?grant_revoked=true" });
      res.end();
      return;
    }

    // Auth login redirect
    if (url.pathname === "/auth/login") {
      const responseType = clientSecret ? "code" : "token";
      if (authRequired && !clientSecret) { res.writeHead(503); res.end("OAuth application not configured"); return; }
      // Every sign-in is a transaction bound to this browser, self-hosted
      // too: there the callback writes the server's own credentials, so a
      // page that sends the operator's browser to /auth/callback with its
      // own code or #access_token must not be able to complete one.
      const state = randomUUID();
      const browser = randomUUID();
      const returnTo = loginReturnPath();
      // Carry a provisional claim only. The event endpoints perform the
      // authoritative grant read and can return a retryable 503. A login
      // or callback cannot be replayed when optional storage is busy.
      const candidate = authRequired && grantId && !pendingGrant && req.method === "POST"
        ? guideSource(req.headers.cookie) : undefined;
      const flow = url.searchParams.get("guide_flow") ?? "";
      const guidedPost = req.method === "POST" && req.headers.origin === new URL(baseUrl).origin &&
        url.searchParams.get("guide_submit") === "1";
      let source: GuideSource | undefined;
      const scriptedLogin = guidedPost && req.headers["x-guide-login"] === "start";
      // Only positive confirmation of a single-use form can carry signup
      // attribution. Keep sign-in and storage error reporting independent.
      let formUnavailable = false;
      if (candidate && scriptedLogin && /^[a-f0-9-]{36}$/.test(flow)) {
        try {
          if (!oauthStorage.consumeGuideForm) throw Error("Guide form consumption unavailable");
          const raw = await guideFormOperation(() => oauthStorage.consumeGuideForm!(flow));
          const form = raw && JSON.parse(raw);
          if (form && form.expires > Date.now() && form.binding === guideFormBinding(flow, returnTo)) {
            source = candidate;
          }
        } catch {
          formUnavailable = returnTo.startsWith("/oauth/authorize?");
          guideStorageErrors.inc({ operation: "consume_form" });
        }
      }
      const signup = source;
      await loginTransactions.set(state, { browser, expires: Date.now() + 600000, returnTo, guide: signup, grantId: signup ? grantId : undefined, flow: signup ? flow : undefined });
      let observation: "oauth_start" | "oauth_lookup_error" | undefined = formUnavailable ? "oauth_lookup_error" : undefined;
      if (source && returnTo.startsWith("/oauth/authorize?")) {
        // Only count well-formed starts for a known client. Never resolve
        // remote metadata before login just to collect a metric.
        // In hosted mode isAllowedRedirectUri checks the allowlist and
        // storage.getClient only. The timeout bounds the redirect wait,
        // not the underlying local database read.
        const params = new URL(returnTo, baseUrl).searchParams;
        const clientId = params.get("client_id");
        const redirectUri = params.get("redirect_uri");
        const challenge = params.get("code_challenge") ?? "";
        if (source && clientId && redirectUri && new Set(params.keys()).size === params.size &&
            params.get("response_type") === "code" &&
            params.get("code_challenge_method") === "S256" &&
            challenge.length === 43 && Buffer.from(challenge, "base64url").toString("base64url") === challenge &&
            (!params.has("resource") || oauthController.isOwnResource(params.get("resource")!)) &&
            (!params.has("scope") || validScope(params.get("scope")!))) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const allowed = await Promise.race([
              (async () => {
                const session = browserId(req);
                const deadline = Date.now() + 200;
                if (session && await oauthStorage.getWebSession(session, deadline)) return false;
                const remaining = deadline - Date.now();
                if (remaining <= 0) throw new Error("Guide lookup expired");
                return oauthController.isAllowedRedirectUri(redirectUri, clientId, remaining);
              })(),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error("Guide lookup timed out")), 250);
              }),
            ]);
            if (allowed && !res.destroyed && !req.aborted) {
              observation = "oauth_start";
            }
          } catch {
            // Distinguish missing observations from rejected requests.
            if (!res.destroyed && !req.aborted) observation = "oauth_lookup_error";
          } finally {
            clearTimeout(timer);
          }
        }
      }
      res.setHeader("Set-Cookie", `mctl_login=${browser}; Path=/; ${baseUrl.startsWith("https:") ? "Secure; " : ""}HttpOnly; SameSite=Lax; Max-Age=600`);
      const oauthUrl = buildOAuthUrl(clientId, redirectUri, responseType, state);
      if (scriptedLogin) {
        // A late transaction completion is not evidence of a live grant.
        // Only a browser that received this response can confirm the event.
        let receipt: string | undefined;
        if (observation && candidate && oauthStorage.consumeGuideForm) {
          const id = randomUUID();
          const expires = Date.now() + GUIDE_WINDOW_MS;
          try {
            await guideDeadline(oauthStorage.saveBrowserTransaction("guide-form:event:" + id,
              JSON.stringify({ source: candidate, observation, expires, grantId }), expires));
            receipt = id;
          } catch { guideStorageErrors.inc({ operation: "issue_receipt" }); }
        }
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ url: oauthUrl, receipt }));
        return;
      }
      if (guidedPost) {
        // A fresh navigation avoids applying the form's same-origin CSP to
        // Yandex's redirects. Never retry a slow sign-in as another login.
        sendClientRedirect(res, oauthUrl, true);
        return;
      }
      res.writeHead(302, { Location: oauthUrl });
      res.end();
      return;
    }

    // Auth callback HTML / Code exchange
    if (url.pathname === "/auth/callback") {
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");
      let loginReturnTo: string | undefined;
      let loginFlow: string | undefined;
      let loginGuide: GuideSource | undefined;
      // Self-hosted, the implicit flow returns its state in the fragment, so
      // only a code is checked here; /auth/save-token checks the fragment's.
      if (authRequired || (code && !(state && await oauthStorage.getPendingAuth(state)))) {
        const transaction = await liveLoginTransaction(state, req);
        if (!transaction) {
          authFailures.inc({ reason: "login_state" });
          res.writeHead(400); res.end("Invalid login transaction; sign in again"); return;
        }
        await loginTransactions.delete(state!);
        loginReturnTo = transaction.returnTo;
        loginFlow = transaction.flow;
        loginGuide = authRequired && grantId && !pendingGrant && transaction.grantId === grantId
          ? confirmedGuideSource(transaction.guide, req.headers.cookie) : undefined;
      }
      const isPending = Boolean(state && await oauthStorage.getPendingAuth(state));

      if (state && await oauthStorage.getPendingAuth(state)) {
        try {
          const result = await oauthController.handleYandexCallback({
            code: code || undefined,
            state,
            error: error || undefined,
            error_description: url.searchParams.get("error_description") || undefined,
          });
          res.writeHead(302, { Location: result.redirectUrl });
          res.end();
          return;
        } catch (err: any) {
          authFailures.inc({ reason: "login_failed" });
          res.writeHead(err instanceof StorageUnavailableError ? 503 : 500, { "Content-Type": "text/html; charset=utf-8" });
          const content = `
            <h1 class="page-title" data-i18n="callback_error_title">Ошибка авторизации Яндекс</h1>
            <div class="alert alert-error">${escapeHtml(err.message)}</div>
            <div class="s-4ef6bf">
              <a href="${baseUrl}/auth/login" class="mx-button" data-i18n="callback_btn_retry">Попробовать снова</a>
              <a href="/" class="mx-button mx-button--quiet" data-i18n="callback_btn_home">На главную</a>
            </div>
          `;
          res.end(renderAuthPage({ title: "mctl-alice — Ошибка авторизации", titleKey: "callback_error_page_title", contentHtml: content }));
          return;
        }
      }

      if (code && clientSecret) {
        try {
          const tokens = await exchangeCodeForToken({
            code,
            clientId,
            clientSecret,
            redirectUri,
          });

          // Verify with Yandex API
          const client = new YandexIoTClient(tokens.access_token, {
            credentialsMode: authRequired ? "hosted" : "local",
            useKeychain: false,
            persistEnv: false,
            refreshToken: tokens.refresh_token,
            clientId,
            clientSecret,
          });
          const userService = new StationService(client, undefined, undefined, authRequired ? "hosted" : "local");
          const devices = await userService.listDevices(true);
          const speakerNames = devices.speakers.map((s) => `${s.name} (${s.room})`);

          // Single-user (local) mode only, like the token, QR and cookie
          // handlers: with AUTH_REQUIRED the credentials belong to one user
          // and are stored per user below, so they must not become the
          // process-wide default service or land in a shared .env file
          // (which is also read-only in the cluster).
          if (!authRequired) {
            stationService = userService;
            saveTokenToEnvFile(tokens.access_token);
            saveTokenToKeychain(tokens.access_token, "mctl-alice");

            if (tokens.refresh_token) {
              saveRefreshTokenToEnvFile(tokens.refresh_token);
              saveTokenToKeychain(tokens.refresh_token, "mctl-alice-refresh-token");
            }
          }

          let userId = "usr_local";
          let registeredAt: number | undefined;
          try {
            const profile = await fetchYandexProfile(tokens.access_token, authRequired);
            userId = profile.id;
            const now = Date.now();
            const user = { id: userId, yandexUid: profile.yandexUid, login: profile.login,
              displayName: profile.displayName, createdAt: now, updatedAt: now };
            // Never write a source from the callback request. Only a new
            // insert can qualify for a fresh browser check after sign-in.
            if (loginGuide) {
              try {
                if (await guideDeadline(oauthStorage.insertNewUser?.(user))) registeredAt = now;
              } catch { /* Fall back to the ordinary, idempotent account upsert. */ }
            }
            if (registeredAt === undefined) {
              const inserted = await oauthStorage.saveUser(user);
              if (loginGuide && inserted === true) registeredAt = now;
            }
          } catch {
            if (authRequired) throw new Error("Yandex profile verification failed; reconnect");
            await oauthStorage.saveUser({
              id: userId,
              yandexUid: "local_uid",
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          }

          // Only a newly verified Yandex login may replace unreadable credentials.
          try { await oauthStorage.getUserCredentials(userId); }
          catch (error) {
            if (!(error instanceof CredentialDecryptionError)) throw error;
            await oauthStorage.deleteUserCredentials(userId);
          }
          await oauthStorage.saveUserCredentials(userId, {
            yandexAccessToken: tokens.access_token,
            yandexRefreshToken: tokens.refresh_token,
            yandexExpiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
          });

          const webSessionId = randomUUID();
          await oauthStorage.saveWebSession(webSessionId, userId, Date.now() + 30 * 86400 * 1000);
          rememberTarget("session:" + hashToken(webSessionId));
          res.appendHeader("Set-Cookie", `mctl_session=${webSessionId}; Path=/; HttpOnly; SameSite=Lax; ${authRequired ? "Secure; " : ""}Max-Age=2592000`);
          issueCapacity(res, webSessionId);
          if (loginFlow && loginGuide && registeredAt && loginReturnTo && oauthStorage.attributeRegistration) {
            try {
              await guideDeadline(pendingRegistration.set(webSessionId, {
                // Start before sending the page, strictly before the browser
                // can acquire its 750 ms lock. Both network legs consume this
                // budget, without trusting a browser clock or request header.
                expires: Date.now() + 700, userId, createdAt: registeredAt, guide: loginGuide, flow: loginFlow, grantId,
              }));
              const next = escapeHtml(loginReturnTo);
              res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
                "Referrer-Policy": "origin", "X-Robots-Tag": "noindex" });
              res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Alice</title>
                <meta http-equiv="refresh" content="2;url=${next}"></head><body>
                <a id="continue-login" data-flow="${escapeHtml(loginFlow)}" href="${next}">Alice →</a>
                <script src="/assets/guide-login.js?v=${VERSION}"></script></body></html>`);
              return;
            } catch { /* An unavailable analytics store must not fail login. */ }
          }

          if (loginReturnTo) { res.writeHead(302, { Location: loginReturnTo }); res.end(); return; }
          const speakerHtml =
            speakerNames.length > 0
              ? `<div class="speakers s-c57e59"><strong data-i18n="callback_speakers_found">Найденные колонки:</strong><br>${speakerNames.map((s) => "• " + escapeHtml(s)).join("<br>")}</div>`
              : `<div class="speakers s-02b10e"><em data-i18n="callback_no_speakers">Колонки не найдены в умном доме, но токен успешно получен и сохранен.</em></div>`;

          const content = `
            <h1 class="page-title" data-i18n="callback_success_title">mctl-alice — Успешный вход</h1>
            <div class="alert alert-success" role="status" data-i18n="callback_success_msg">Аккаунт Яндекса подключён: mctl-alice получил доступ к вашему Умному дому. Вернитесь в AI-ассистента и попросите, например, показать список устройств.</div>
            ${speakerHtml}
            <div class="s-4ef6bf">
              <a href="/" class="mx-button" data-i18n="callback_btn_home">На главную</a>
              <a href="/auth/cookie" class="mx-button mx-button--quiet" data-i18n="callback_btn_cookie">Настроить Quasar Cookie</a>
            </div>
          `;
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(renderAuthPage({ title: "mctl-alice — Авторизация успешна", titleKey: "callback_success_page_title", contentHtml: content }));
          return;
        } catch (err: any) {
          authFailures.inc({ reason: "login_failed" });
          res.writeHead(err instanceof StorageUnavailableError ? 503 : 500, { "Content-Type": "text/html; charset=utf-8" });
          const content = `
            <h1 class="page-title" data-i18n="callback_error_title">mctl-alice — Ошибка авторизации</h1>
            <div class="alert alert-error">Ошибка обмена кода: ${escapeHtml(err.message)}</div>
            <div class="s-4ef6bf">
              <a href="${baseUrl}/auth/login" class="mx-button" data-i18n="callback_btn_retry">Попробовать снова</a>
              <a href="/" class="mx-button mx-button--quiet" data-i18n="callback_btn_home">На главную</a>
            </div>
          `;
          res.end(renderAuthPage({ title: "mctl-alice — Ошибка", titleKey: "callback_error_page_title", contentHtml: content }));
          return;
        }
      }

      const content = `
        <h1 class="page-title" data-i18n="callback_success_title">mctl-alice — Успешный вход</h1>
        <div id="status" class="alert alert-info" data-i18n="callback_status_obtaining">Получение токена...</div>
        <div id="speakers" class="speakers s-fdd932"></div>
        <div class="s-ce02ff" id="actions">
          <a href="/" class="mx-button" data-i18n="callback_btn_home">На главную</a>
          <a href="/auth/cookie" class="mx-button mx-button--quiet" data-i18n="callback_btn_cookie">Настроить Quasar Cookie</a>
        </div>
      `;
      const script = `<script src="/assets/auth-callback.js?v=${VERSION}"></script>`;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderAuthPage({ title: "mctl-alice — Авторизация", titleKey: "callback_success_page_title", contentHtml: content, scriptHtml: script }));
      return;

    }

    // Save token endpoint
    if (url.pathname === "/auth/save-token" && req.method === "POST") {
      const body = await readRequestBody(req, { limit: FORM_BODY_LIMIT });
      {
        try {
          const data = JSON.parse(body);
          const token = data.token?.trim();
          const refreshToken = data.refreshToken?.trim();
          if (!token) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ status: "error", message: "Token missing" }));
            return;
          }
          // The token must come back through a sign-in this browser started:
          // the callback page posts the fragment's state alongside it.
          const state = typeof data.state === "string" ? data.state : undefined;
          const savedLogin = await liveLoginTransaction(state, req);
          if (!savedLogin) {
            res.writeHead(403, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ status: "error", message: "Invalid login transaction; sign in again" }));
            return;
          }
          await loginTransactions.delete(state!);

          // Verify with Yandex API
          const client = new YandexIoTClient(token, { credentialsMode: authRequired ? "hosted" : "local", useKeychain: false, persistEnv: false });
          const userService = new StationService(client, authRequired ? undefined : quasarClient, undefined, authRequired ? "hosted" : "local");
          const devices = await userService.listDevices(true);
          const speakerNames = devices.speakers.map((s) => `${s.name} (${s.room})`);

          if (!authRequired) {
            stationService = userService;
            saveTokenToEnvFile(token);
            saveTokenToKeychain(token, "mctl-alice");

            if (refreshToken) {
              saveRefreshTokenToEnvFile(refreshToken);
              saveTokenToKeychain(refreshToken, "mctl-alice-refresh-token");
            }
          }

          let userId = "usr_local";
          try {
            const profile = await fetchYandexProfile(token, authRequired);
            userId = profile.id;
            await oauthStorage.saveUser({
              id: userId,
              yandexUid: profile.yandexUid,
              // The fragment flow has no fresh local consent check. Omit attribution.
              login: profile.login,
              displayName: profile.displayName,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          } catch {
            if (authRequired) throw new Error("Yandex profile verification failed; reconnect");
            await oauthStorage.saveUser({
              id: userId,
              yandexUid: "local_uid",
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          }

          await oauthStorage.saveUserCredentials(userId, {
            yandexAccessToken: token,
            yandexRefreshToken: refreshToken,
            yandexExpiresAt: Date.now() + 30 * 86400 * 1000,
          });

          const webSessionId = randomUUID();
          await oauthStorage.saveWebSession(webSessionId, userId, Date.now() + 30 * 86400 * 1000);
          rememberTarget("session:" + hashToken(webSessionId));
          res.appendHeader("Set-Cookie", `mctl_session=${webSessionId}; Path=/; HttpOnly; SameSite=Lax; ${authRequired ? "Secure; " : ""}Max-Age=2592000`);
          issueCapacity(res, webSessionId);

          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "ok", speakers: speakerNames }));
        } catch (err: any) {
          res.writeHead(err instanceof StorageUnavailableError ? 503 : upstreamStatus(err, 500), { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "error", message: err.message }));
        }
      }
      return;
    }

    // Quasar Cookie Setup Page
    if (url.pathname === "/auth/cookie" && req.method === "GET") {
      if (authRequired) {
        const user = await getSessionUser(req, oauthStorage);
        if (!user) {
          res.writeHead(302, { Location: "/auth/login" });
          res.end();
          return;
        }
      }

      const content = `
        <h2 data-i18n="cookie_title">mctl-alice — Настройка Quasar (Динамический голос и команды)</h2>
        <p class="s-fe289b" data-i18n-html="cookie_lead">
          Официальный IoT API Яндекса не позволяет произвольно воспроизводить текст (TTS) или выполнять динамические текстовые команды на колонках Алиса без заранее созданных вручную сценариев.<br>
          Quasar API подключается через веб-сессию Яндекса и разблокирует прямой синтез речи и произвольные команды на всех ваших колонках.
        </p>

        <div class="qr-card">
          <h3 class="s-49f975" data-i18n="cookie_qr_title">Быстрая настройка через QR-код (Рекомендуется)</h3>
          <p class="s-855e12" data-i18n="cookie_qr_desc">
            Отсканируйте QR-код камерой телефона или приложением Яндекс. Сессия будет настроена автоматически без ручного поиска кук.
          </p>
          <div class="alert alert-warning s-15aa3d qr-scope-note">
            <strong data-i18n="cookie_qr_scope_title">Вход по QR даёт больше прав, чем вход через OAuth</strong><br>
            <span data-i18n="cookie_qr_scope_desc">OAuth даёт сервису доступ только к API умного дома. При входе по QR сервис получает cookie веб-сессии вашего аккаунта Яндекса (Session_id) и использует её для неофициального Quasar API: синтез речи и команды на колонках. Cookie хранится зашифрованной, пока вы не отключите Quasar или не удалите аккаунт.</span>
          </div>
          <button id="qr-start-btn" type="button" class="mx-button" data-i18n="cookie_qr_start">Показать QR-код для входа</button>
          <div class="qr-frame" id="qr-frame" hidden>
            <div class="qr-spinner" id="qr-spinner"></div>
          </div>
          <div id="qr-status" class="alert alert-info s-15aa3d" data-i18n="cookie_qr_waiting" hidden>
            Ожидание сканирования QR-кода...
          </div>
          <div class="s-8cb777">
            <a id="qr-mobile-btn" href="#" target="_blank" rel="noopener" class="mx-button s-5790ff" data-i18n="cookie_qr_mobile_btn">Открыть в приложении Яндекс</a>
            <button id="qr-refresh-btn" type="button" class="mx-button mx-button--quiet s-5790ff" data-i18n="cookie_qr_refresh">Обновить QR-код</button>
            <a id="qr-home-btn" href="/" class="mx-button s-5790ff" data-i18n="cookie_btn_home">Вернуться на главную</a>
          </div>
        </div>

        <details class="faq-item s-339f95">
          <summary class="s-81a067" data-i18n="cookie_manual_toggle">Или настроить вручную через DevTools...</summary>
          <div class="s-4c0544">
            <h4 class="s-49f975" data-i18n="cookie_instructions_title">Инструкция по настройке:</h4>
            <ol class="steps s-05854e">
              <li data-i18n-html="cookie_step1">Откройте <a href="https://yandex.ru/iot" target="_blank" rel="noopener">yandex.ru/iot</a> или <a href="https://yandex.ru" target="_blank" rel="noopener">yandex.ru</a> в браузере под вашим аккаунтом Яндекса.</li>
              <li data-i18n-html="cookie_step2">Откройте консоль разработчика DevTools (нажмите <code>F12</code> или <code>Cmd + Option + I</code> на Mac).</li>
              <li data-i18n-html="cookie_step3">Перейдите на вкладку <strong>Application</strong> (или <strong>Storage</strong>) → <strong>Cookies</strong> → <code>https://yandex.ru</code>.</li>
              <li data-i18n-html="cookie_step4">Найдите строку с куки <code>Session_id</code> и скопируйте её значение (или скопируйте всю строку заголовка Cookie).</li>
              <li data-i18n-html="cookie_step5">Вставьте в поле ввода ниже и нажмите <strong>Сохранить и проверить</strong>.</li>
            </ol>
            <div class="alert alert-warning s-5380fd">
              <strong data-i18n="cookie_scenario_heading">Важно о приватности и хранении команд:</strong><br>
              <span data-i18n="cookie_scenario_disclosure">
                Воспроизведение произвольного текста (TTS) и выполнение голосовых команд через Quasar происходит путём создания сценариев в вашем умном доме Яндекс. Текст и параметры команды передаются на серверы Яндекса и сохраняются в истории сценариев вашего аккаунта. mctl-alice создаёт по одному сценарию mctl-* на колонку и переиспользует его. Сервис удаляет сценарии, когда вы отключаете Quasar или удаляете аккаунт. Если Яндекс не выполнит удаление, сценарий останется в вашем Умном доме, и его можно удалить там вручную.
              </span>
              <div class="s-e5a6d3">
                <label class="s-d3ef24">
                  <input class="s-2d067f" type="checkbox" id="scenarioAckCheckbox" required>
                  <span data-i18n="cookie_scenario_ack">Я понимаю, что команды Quasar сохраняются в истории сценариев Яндекс</span>
                </label>
              </div>
            </div>
            <form class="s-4c0544" id="cookieForm">
              <label class="s-d81573" for="cookieInput" data-i18n="cookie_label">Значение Cookie (Session_id):</label>
              <textarea id="cookieInput" class="form-textarea" placeholder="Session_id=3:17... или значение Session_id" data-i18n-placeholder="cookie_placeholder" required spellcheck="false"></textarea>
              <div class="s-b12d12">
                <button type="submit" id="saveBtn" class="mx-button" data-i18n="cookie_btn_save">Сохранить и проверить</button>
                <a href="/" class="mx-button mx-button--quiet" data-i18n="cookie_btn_home">Вернуться на главную</a>
              </div>
            </form>
            <div id="status" class="alert s-46936a"></div>
          </div>
        </details>
      `;

      const script = `<script src="/assets/auth-cookie.js?v=${VERSION}"></script>`;

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderAuthPage({ title: "mctl-alice — Настройка Quasar Cookie", titleKey: "cookie_page_title", contentHtml: content, scriptHtml: script }));
      return;
    }

    // QR Code generation endpoint
    if (url.pathname === "/auth/qr-code" && req.method === "GET") {
      try {
        const user = await getSessionUser(req, oauthStorage);
        if (authRequired && !user) { res.writeHead(401); res.end("Sign in required"); return; }
        const qrData = await initQrAuth(authRequired ? oauthStorage : undefined);
        if (authRequired && user) await qrOwners.set(qrData.sessionId, { userId: user.id, browser: browserId(req), expires: Date.now() + 600000 });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok", ...qrData }));
      } catch (err: any) {
        res.writeHead(err instanceof StorageUnavailableError ? 503 : upstreamStatus(err, 500), { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", message: err.message }));
      }
      return;
    }

    // QR Code status check endpoint
    if (url.pathname === "/auth/qr-status" && req.method === "GET") {
      const sessionId = url.searchParams.get("sessionId");
      if (!sessionId) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", message: "sessionId missing" }));
        return;
      }
      try {
        if (authRequired) {
          const owner = await qrOwners.get(sessionId);
          const user = await getSessionUser(req, oauthStorage);
          if (!owner || owner.expires <= Date.now() || !user || user.id !== owner.userId || browserId(req) !== owner.browser) {
            res.writeHead(401); res.end("Invalid QR owner"); return;
          }
        }
        const result = await checkQrAuthStatus(sessionId, authRequired ? oauthStorage : undefined);
        if (result.status === "ok" && result.cookie) {
          const cookie = result.cookie;
          await qrOwners.delete(sessionId);

          const user = await getSessionUser(req, oauthStorage);
          if (authRequired) await assertCookieOwnedBy(cookie, user);
          if (user) {
            const existingCreds = (await oauthStorage.getUserCredentials(user.id)) || { yandexAccessToken: "" };
            await oauthStorage.saveUserCredentials(user.id, {
              ...existingCreds,
              quasarCookie: cookie,
              quasarUpdatedAt: Date.now(),
            });
          }

          if (!authRequired) {
            saveCookieToEnvFile(cookie);
            saveCookieToKeychain(cookie);

            quasarClient = new QuasarClient({ cookie, useKeychain: true, persistEnv: true, userId: user?.id, storage: oauthStorage });
            stationService = new StationService(undefined, quasarClient);
          }
        }
        const { cookie: _unused, ...safeResult } = result;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(safeResult));
      } catch (err: any) {
        res.writeHead(err instanceof StorageUnavailableError ? 503 : err instanceof CookieAccountMismatchError ? 403 : upstreamStatus(err, 500), { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", message: err.message }));
      }
      return;
    }

    // Save Quasar Cookie Endpoint
    if (url.pathname === "/auth/save-cookie" && req.method === "POST") {
      const body = await readRequestBody(req, { limit: FORM_BODY_LIMIT });
      {
        try {
          const user = await getSessionUser(req, oauthStorage);
          if (authRequired && !user) {
            res.writeHead(401, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ status: "error", message: "Unauthorized: Web session required" }));
            return;
          }

          const data = JSON.parse(body);
          const cookie = data.cookie?.trim();
          if (!cookie) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ status: "error", message: "Cookie missing" }));
            return;
          }

          // Test verification with Quasar
          const testQuasar = new QuasarClient({ credentialsMode: authRequired ? "hosted" : "local", cookie, useKeychain: false, persistEnv: false, userId: user?.id, storage: oauthStorage });
          await testQuasar.getCsrfToken();
          if (authRequired) await assertCookieOwnedBy(cookie, user);

          if (!authRequired) {
            saveCookieToEnvFile(cookie);
            saveCookieToKeychain(cookie);

            quasarClient = new QuasarClient({ credentialsMode: authRequired ? "hosted" : "local", cookie, useKeychain: false, persistEnv: false, userId: user?.id, storage: oauthStorage });
            stationService = new StationService(undefined, quasarClient);
          }

          if (user) {
            const existingCreds = (await oauthStorage.getUserCredentials(user.id)) || { yandexAccessToken: "" };
            await oauthStorage.saveUserCredentials(user.id, {
              ...existingCreds,
              quasarCookie: cookie,
              quasarUpdatedAt: Date.now(),
            });
          }

          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "ok", message: "Cookie saved and verified successfully" }));
        } catch (err: any) {
          res.writeHead(err instanceof StorageUnavailableError ? 503 : err instanceof CookieAccountMismatchError ? 403 : upstreamStatus(err, 500), { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "error", message: err.message }));
        }
      }
      return;
    }

    // Default info (JSON) for root / or /api/info
    if (url.pathname === "/" || url.pathname === "/api/info") {
      // "/" also serves HTML and Markdown, chosen by Accept.
      res.writeHead(200, { "Content-Type": "application/json", ...(url.pathname === "/" ? { Vary: "Accept" } : {}) });
      res.end(
        JSON.stringify({
          service: "mctl-alice",
          description: "Yandex Alice Smart Speaker MCP & REST Server for ChatGPT",
          version: VERSION,
          endpoints: {
            openapi: "/openapi.json",
            sse: "/sse",
            messages: "/messages",
            mcp: "/mcp",
            healthz: "/healthz",
            oauth_prm: "/.well-known/oauth-protected-resource",
            oauth_asm: "/.well-known/oauth-authorization-server",
            auth: "/auth/login",
            auth_cookie: "/auth/cookie",
            api: {
              devices: "GET /api/devices",
              say: "POST /api/say",
              command: "POST /api/command",
              volume: "POST /api/volume",
              media: "POST /api/media",
              triggerScenario: "POST /api/scenarios/trigger",
            },
          },
        })
      );
      return;
    }

    // 404 Not Found for any unmatched route: a page for browsers, JSON for
    // API, MCP and OAuth clients.
    if (wantsHtmlNotFound(req, url.pathname)) {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderAuthPage({ title: "mctl-alice — Страница не найдена", titleKey: "notfound_page_title", contentHtml: renderNotFoundPage(), documentPage: true, withAnalytics: true }));
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found", message: "Route not found" }));
    } catch (err) {
      if (err instanceof PayloadTooLargeError) { sendPayloadTooLarge(res); return; }
      if (isUpstreamFailure(err)) {
        if (!res.headersSent) { res.writeHead(err.statusCode, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "upstream_error", message: err.message })); }
        else res.end();
        return;
      }
      // The only record of why a request ended in a 503: the class of the error, never its message.
      logEvent("error", "request_failed", { request_id: rid, error: err instanceof Error ? err.name : "unknown" });
      if (!res.headersSent) { res.writeHead(503, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "temporarily_unavailable" })); }
      else res.end();
    }
  });

  server.on("close", () => {
    for (const transport of sseTransports.values()) void transport.close();
    if (sampler) sampler.stop();
    publicStats.stop();
    unregisterSseStreams();
    retention?.stop();
    warming = false;
    clearTimeout(retryWarmup);
    expiredRecords?.stop();
    watchdog?.stop();
    if (!options.storage) void telemetryStorage.close();
  });

  server.on("close", () => {
    void (ownedStatusSource as { close?: () => Promise<void> } | undefined)?.close?.().catch(() => {});
  });
  return server;
}
