/**
 * Markdown copies of the public pages, and /llms.txt, for AI agents.
 *
 * A copy is converted from the very HTML the page serves (same renderers,
 * same translations), so it cannot drift from what people see. Only the
 * <main> element is converted; scripts, forms, buttons, SVG and hidden parts
 * are dropped.
 *
 * Every copy starts with the agent block below. Keep it STABLE: citation
 * systems hash whole pages, so a block that changes (a date, a version, a
 * count, the page URL) makes every page look changed although its text did
 * not. It is the same on every page, changes only when an endpoint changes,
 * and its only top-level key is `agent`: readers strip front matter of
 * exactly that shape before hashing (mctlhq/mctl-academy#975).
 */
import Negotiator from "negotiator";
import { parse, serialize } from "parse5";
import TurndownService from "turndown";
import { tables } from "turndown-plugin-gfm";
import { SITEMAP_PAGE_PATHS } from "./pages.js";

/** The agent front matter, byte-identical on every copy of one site. */
export function agentBlock(origin: string): string {
  return [
    "---",
    "agent:",
    "  instructions: Markdown copy of an MCTL Alice MCP page. Connect the MCP endpoint and sign in with Yandex ID; device control needs your permission.",
    `  index: ${origin}/llms.txt`,
    `  mcp: ${origin}/mcp`,
    "  apps: https://mctl.ai/agents.json",
    "---",
    "",
  ].join("\n");
}

/** Pages with a Markdown copy: the indexable pages, the sitemap's list. */
export const MARKDOWN_PAGE_PATHS: readonly string[] = SITEMAP_PAGE_PATHS;

/**
 * Page URLs have no trailing slash, so a copy is the page URL plus `.md`;
 * the home page is a directory URL and gets `/index.md`.
 */
export function markdownPathFor(pagePath: string): string {
  return pagePath === "/" ? "/index.md" : `${pagePath}.md`;
}

/** The page a Markdown URL is the copy of, or null. */
export function pageForMarkdownPath(pathname: string): string | null {
  return MARKDOWN_PAGE_PATHS.find((p) => markdownPathFor(p) === pathname) ?? null;
}

/**
 * What a page URL can serve, each exactly the Content-Type it is served
 * with, HTML first: ties and *\/* go to HTML.
 */
const OFFERS = ["text/html; charset=utf-8", "text/markdown; charset=utf-8"];
const JSON_OFFER = "application/json";

/**
 * Whether an Accept header picks the Markdown copy, by standard RFC 9110
 * proactive negotiation (the `negotiator` package, as in Express) over the
 * two offers. No Accept header means HTML.
 */
export function acceptsMarkdown(accept: string | undefined): boolean {
  return negotiatePage(accept, { markdown: true }) === "markdown";
}

export type PageRepresentation = "html" | "markdown" | "json";

/**
 * The representation a page URL serves, by the same negotiation over the
 * offers the URL has: HTML first, then the Markdown copy, then (on /) the
 * JSON service info. No Accept header means HTML.
 */
export function negotiatePage(accept: string | undefined, { markdown = false, json = false }: { markdown?: boolean; json?: boolean }): PageRepresentation {
  if (!accept) return "html";
  const offers = [OFFERS[0], ...(markdown ? [OFFERS[1]] : []), ...(json ? [JSON_OFFER] : [])];
  const pick = new Negotiator({ headers: { accept } }).mediaType(offers);
  return pick === OFFERS[1] ? "markdown" : pick === JSON_OFFER ? "json" : "html";
}

// --- HTML to Markdown ---
//
// parse5 reads the page as a browser does (an unclosed <script>, <style>,
// <textarea> or <title> swallows what follows, exactly as on screen). The
// tree is cleaned first: what a reader cannot see or use is dropped and links
// are resolved. turndown then writes the Markdown and does the escaping, list
// nesting, code fencing and (with the GFM plugin) tables.

type HtmlNode = {
  nodeName: string;
  tagName?: string;
  value?: string;
  attrs?: { name: string; value: string }[];
  childNodes?: HtmlNode[];
  parentNode?: HtmlNode | null;
  namespaceURI?: string;
};

/** Never meaningful outside the browser. */
const SKIP = new Set(["script", "style", "template", "noscript", "svg", "canvas", "button", "input",
  "textarea", "select", "form", "dialog", "nav", "footer", "img", "video", "iframe", "object", "embed", "title"]);
/** Call-to-action buttons (sign-in flows, links listed in llms.txt) and the skip link. */
const SKIP_CLASS = ["mx-hero-actions", "skip-link"];
const INLINE = new Set(["a", "abbr", "b", "bdi", "cite", "code", "em", "i", "kbd", "mark", "q", "s",
  "small", "span", "strong", "sub", "sup", "time", "u", "var"]);
const PREFORMATTED = new Set(["pre", "code", "kbd", "samp"]);

const attrsOf = (node: HtmlNode): Record<string, string> =>
  Object.fromEntries((node.attrs ?? []).map((a) => [a.name, a.value]));
const textNode = (value: string, parentNode: HtmlNode): HtmlNode => ({ nodeName: "#text", value, parentNode });

function hidden(node: HtmlNode): boolean {
  const a = attrsOf(node);
  const classes = (a.class || "").split(/\s+/);
  const style = (a.style || "").toLowerCase().replace(/\s+/g, "");
  return "hidden" in a || "inert" in a || a["aria-hidden"] === "true" ||
    (a.type || "").trim().toLowerCase() === "hidden" ||
    /(^|;)(display:none|visibility:hidden|visibility:collapse|content-visibility:hidden)(!important)?(;|$)/.test(style) ||
    SKIP_CLASS.some((name) => classes.includes(name));
}

function find(node: HtmlNode, tag: string): HtmlNode | null {
  if (node.tagName === tag) return node;
  for (const child of node.childNodes ?? []) {
    const hit = find(child, tag);
    if (hit) return hit;
  }
  return null;
}

/**
 * Resolves a link against the site. Only http(s) and mailto links survive;
 * any other scheme loses its link and keeps its text. Characters that could
 * end or break a Markdown destination are percent-encoded.
 */
export function linkTarget(href: string | undefined, origin: string): string | null {
  if (!href || href.trim().startsWith("#")) return null;
  let url: URL;
  try { url = new URL(href.trim(), `${origin}/`); } catch { return null; }
  if (!["http:", "https:", "mailto:"].includes(url.protocol)) return null;
  return url.href.replace(/[()<>\\\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

/** Cleans the tree in place. Inside code the markup is kept as it is, spacing included. */
function clean(node: HtmlNode, origin: string, preformatted = false): void {
  const out: HtmlNode[] = [];
  for (const child of node.childNodes ?? []) {
    if (!child.tagName) {
      if (child.nodeName === "#text") out.push(child);
      continue;
    }
    if (hidden(child) || SKIP.has(child.tagName)) continue;
    clean(child, origin, preformatted || PREFORMATTED.has(child.tagName));
    if (child.tagName === "a") {
      const target = linkTarget(attrsOf(child).href, origin);
      if (!target) {
        out.push(...(child.childNodes ?? []).map((c) => Object.assign(c, { parentNode: node })));
        continue;
      }
      child.attrs = [{ name: "href", value: target }];
    }
    out.push(child);
  }
  // Two inline elements side by side read as separate words on screen
  // (through CSS); keep a space between them, except inside code.
  node.childNodes = preformatted ? out : out.flatMap((child, i) => {
    const next = out[i + 1];
    return child.tagName && INLINE.has(child.tagName) && next?.tagName && INLINE.has(next.tagName)
      ? [child, textNode(" ", node)]
      : [child];
  });
}

/** The few DOM members turndown's nodes are used for here (no DOM lib in this build). */
type DomNode = { nodeName: string; parentNode?: DomNode | null; childNodes: ArrayLike<DomNode>; querySelector(selector: string): DomNode | null };
const isCell = (c: DomNode) => c.nodeName === "TH" || c.nodeName === "TD";

/** The GFM plugin's test for a heading row: in <thead>, or a first row of <th> cells only. */
function hasHeadingRow(table: TurndownService.Node): boolean {
  const row = (table as unknown as DomNode).querySelector("tr");
  if (!row) return false;
  if (row.parentNode?.nodeName === "THEAD") return true;
  const cells = Array.from(row.childNodes).filter(isCell);
  return cells.length > 0 && cells.every((c) => c.nodeName === "TH");
}

function service(): TurndownService {
  const td = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-", emDelimiter: "*", hr: "---" });
  td.use(tables);
  // A "|" or a line break in a cell would break the GFM table row.
  td.addRule("tableCell", {
    filter: ["th", "td"],
    replacement: (content, node) => {
      const index = Array.prototype.indexOf.call(node.parentNode?.childNodes ?? [], node);
      const text = content.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
      return `${index === 0 ? "| " : " "}${text} |`;
    },
  });
  // turndown leaves "<" alone; escape it so page text never reads as an HTML tag.
  const escape = td.escape.bind(td);
  td.escape = (text: string) => escape(text).split("<").join("\\<");
  // An FAQ question as a heading under its section.
  td.addRule("summary", {
    filter: "summary",
    replacement: (content) => {
      const text = content.replace(/\s+/g, " ").trim();
      return text ? `\n\n### ${text}\n\n` : "";
    },
  });
  // A table without a heading row: the GFM plugin would keep it as raw HTML.
  // This rule wins over the plugin's keep rule and makes the first row the header.
  td.addRule("headerlessTable", {
    filter: (node) => node.nodeName === "TABLE" && !hasHeadingRow(node),
    replacement: (content, node) => {
      const rows = content.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("|"));
      if (!rows.length) return "";
      const first = (node as unknown as DomNode).querySelector("tr");
      const width = first ? Array.from(first.childNodes).filter(isCell).length : 1;
      return `\n\n${[rows[0], `|${" --- |".repeat(Math.max(width, 1))}`, ...rows.slice(1)].join("\n")}\n\n`;
    },
  });
  td.addRule("term", {
    filter: "dt",
    replacement: (content) => (content.trim() ? `\n\n**${content.trim()}**\n\n` : ""),
  });
  // A line break inside a heading would end the ATX heading early.
  td.addRule("headingBreak", {
    filter: (node) => node.nodeName === "BR" && /^H[1-6]$/.test(node.parentNode?.nodeName ?? ""),
    replacement: () => " ",
  });
  return td;
}

/**
 * The page's <main> as Markdown, starting with its H1, or null when the page
 * has no visible <main>.
 */
export class BrokenPageError extends Error {
  override name = "BrokenPageError";
}

export function htmlToMarkdown(html: string, origin: string): string | null {
  // The source is this server's own markup, so any parse error is a broken page.
  const errors: string[] = [];
  const doc = parse(html, { onParseError: (e) => errors.push(`${e.code} at ${e.startLine}:${e.startCol}`) }) as unknown as HtmlNode;
  if (errors.length) throw new BrokenPageError(`invalid HTML: ${errors.slice(0, 5).join(", ")}`);
  const main = find(doc, "main");
  if (!main) return null;
  // The container, or anything around it, may be hidden, not only what it holds.
  for (let node: HtmlNode | null | undefined = main; node?.tagName; node = node.parentNode) if (hidden(node)) return null;
  clean(main, origin);
  // An eyebrow line above the title moves below it: a copy opens with "# ".
  const h1 = find(main, "h1");
  if (h1 && h1.parentNode) {
    const parent = h1.parentNode;
    parent.childNodes = (parent.childNodes ?? []).filter((c) => c !== h1);
    h1.parentNode = main;
    main.childNodes = [h1, ...(main.childNodes ?? [])];
  }
  const markdown = service().turndown(serialize(main as never)).trim();
  return `${markdown}\n`;
}

/**
 * The copy served for a page. A render with no <main>, no title or nothing
 * but a title is a server fault, never a successful copy of nothing.
 */
export function markdownPage(html: string, origin: string): string {
  const body = htmlToMarkdown(html, origin);
  if (body === null) throw new BrokenPageError("no visible main element");
  if (!body.startsWith("# ")) throw new BrokenPageError("no title");
  if (!/\n\n\S/.test(body.trimEnd())) throw new BrokenPageError("nothing but a title");
  return `${agentBlock(origin)}\n${body}`;
}

const PAGE_TITLES: Record<string, string> = {
  "/": "Home",
  "/setup": "Setup guide",
  "/ru/setup": "Setup guide in Russian",
  "/about": "About",
  "/security": "Security",
};

/** /llms.txt: what the service is, how to connect, and where the copies are. */
export function renderLlmsTxt(origin: string): string {
  const title = (p: string) => PAGE_TITLES[p] ?? p;
  return [
    "# MCTL Alice MCP",
    "",
    "> Hosted Model Context Protocol (MCP) server that connects ChatGPT, Claude and other AI assistants to Yandex Station speakers and Yandex Smart Home devices.",
    "",
    `MCP endpoint: ${origin}/mcp`,
    "",
    "## Access",
    "",
    "- Add the MCP endpoint to your AI assistant and sign in with Yandex ID (OAuth 2.1 with PKCE).",
    "- The consent page lists the permissions you can grant: `iot:view` (see devices), `iot:control` (control them), `quasar` (speech and text commands on speakers). Device control needs your permission.",
    "- The Quasar connection is optional. Quasar is an unofficial internal API used by the Yandex web interface; it needs your Yandex web session, Yandex does not support it for third-party services, and it can stop working without notice. Everything else works without it.",
    "- mctl-alice is an independent MCTL project, not affiliated with Yandex.",
    "",
    "## Pages",
    "",
    ...MARKDOWN_PAGE_PATHS.map((p) => `- [${title(p)}](${origin}${p})`),
    "",
    "## Markdown copies",
    "",
    ...MARKDOWN_PAGE_PATHS.map((p) => `- [${title(p)}](${origin}${markdownPathFor(p)})`),
    "",
    "Every page above also answers `Accept: text/markdown` with its Markdown copy. Each copy starts with the same short front-matter block whose only key is `agent`; strip it before comparing page versions.",
    "",
    "## More MCTL apps",
    "",
    "- [MCTL apps for agents](https://mctl.ai/agents.json)",
    "",
  ].join("\n");
}
