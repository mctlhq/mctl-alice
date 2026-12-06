/**
 * Operator allowlist of OAuth client hosts (OAUTH_ALLOWED_REDIRECT_HOSTS).
 * When configured, it bounds both ways a client can introduce itself: the
 * redirect URIs of dynamic registration and of client metadata documents, and
 * the host a client metadata document is served from.
 *
 * An entry is one of:
 * - a host (`claude.ai`): any https URL on exactly that host and default port;
 *   only these entries also admit a client metadata document from the host;
 * - a host with a path prefix (`example.com/r/custom-`): https redirects on
 *   that host whose path starts with the prefix;
 * - a full URI (`cursor://app/callback`): that redirect URI, byte for byte.
 *
 * Loopback http redirects are always accepted (RFC 8252 section 7.3).
 */
export interface RedirectAllowlist {
  allowsRedirect(uri: string): boolean;
  allowsMetadataDocument(clientId: string): boolean;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const HOST_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function parse(uri: string): URL | undefined {
  if (uri.includes("\\")) return undefined;
  try {
    const u = new URL(uri);
    return u.username || u.password ? undefined : u;
  } catch {
    return undefined;
  }
}

/**
 * Returns undefined when the variable is unset or empty (no restriction).
 * A malformed entry throws, so a typo stops startup instead of silently
 * narrowing or widening the list.
 */
export function parseRedirectAllowlist(raw: string | undefined): RedirectAllowlist | undefined {
  if (!raw?.trim()) return undefined;
  const hosts = new Set<string>();
  const prefixes: { host: string; path: string }[] = [];
  const exact = new Set<string>();
  for (const entry of raw.split(",").map((e) => e.trim()).filter(Boolean)) {
    if (entry.includes("*")) throw new Error(`OAUTH_ALLOWED_REDIRECT_HOSTS: wildcards are not supported: ${entry}`);
    if (entry.includes("://")) {
      const u = parse(entry);
      if (!u || u.hash) throw new Error(`OAUTH_ALLOWED_REDIRECT_HOSTS: invalid URI entry: ${entry}`);
      exact.add(entry);
      continue;
    }
    const slash = entry.indexOf("/");
    const host = (slash < 0 ? entry : entry.slice(0, slash)).toLowerCase();
    if (!HOST_RE.test(host)) throw new Error(`OAUTH_ALLOWED_REDIRECT_HOSTS: invalid host entry: ${entry}`);
    if (slash < 0) hosts.add(host);
    else prefixes.push({ host, path: entry.slice(slash) });
  }
  if (!hosts.size && !prefixes.length && !exact.size) throw new Error("OAUTH_ALLOWED_REDIRECT_HOSTS names no entry");

  return {
    allowsRedirect(uri) {
      if (exact.has(uri)) return true;
      const u = parse(uri);
      if (!u) return false;
      if (u.protocol === "http:") return LOOPBACK_HOSTS.has(u.hostname);
      if (u.protocol !== "https:" || u.port) return false;
      // u.pathname has dot segments resolved, as the redirect itself will.
      return hosts.has(u.hostname) || prefixes.some((p) => p.host === u.hostname && u.pathname.startsWith(p.path));
    },
    allowsMetadataDocument(clientId) {
      const u = parse(clientId);
      return !!u && u.protocol === "https:" && !u.port && hosts.has(u.hostname);
    },
  };
}

/** The host of a refused URI, reduced to a safe token for the log. */
export function refusedHost(uri: string): string {
  const host = parse(uri)?.hostname ?? "";
  return /^[a-z0-9.-]{1,253}$/.test(host) ? host : "other";
}
