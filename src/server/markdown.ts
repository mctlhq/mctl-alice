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
 * Splits a header value on `sep` outside quoted strings: a comma or semicolon
 * inside `"…"` (with backslash escapes) belongs to a parameter value.
 */
function splitUnquoted(value: string, sep: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quoted && ch === "\\" && i + 1 < value.length) {
      current += ch + value[++i];
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (ch === sep && !quoted) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

/**
 * Whether an Accept header asks for Markdown. Only ranges naming exactly
 * text/markdown count (not text/markdown-extra, nor one quoted inside another
 * range's parameter). The copy is `text/markdown; charset=utf-8`, so a range
 * applies to it only if each of its parameters besides q is charset=utf-8; a
 * range with another charset, a `variant`, or a malformed parameter does not.
 * Of the ranges that apply, the most specific one (most parameters) sets the
 * quality (RFC 9110, 12.5.1), and q=0 refuses.
 */
export function acceptsMarkdown(accept: string | undefined): boolean {
  if (!accept) return false;
  let best: { specificity: number; q: number } | null = null;
  for (const range of splitUnquoted(accept, ",")) {
    const [type, ...rawParams] = splitUnquoted(range, ";");
    if (type.trim().toLowerCase() !== "text/markdown") continue;
    let q = 1;
    let specificity = 0;
    let applies = true;
    for (const param of rawParams) {
      if (!param.trim()) continue;
      const eq = param.indexOf("=");
      if (eq < 0) { applies = false; break; }
      const name = param.slice(0, eq).trim().toLowerCase();
      const value = param.slice(eq + 1).trim().replace(/^"(.*)"$/, "$1");
      if (name === "q") {
        q = value ? Number(value) : NaN;
        if (!Number.isFinite(q)) { applies = false; break; }
      } else if (name === "charset" && value.toLowerCase() === "utf-8") {
        specificity++;
      } else {
        applies = false;
        break;
      }
    }
    if (!applies) continue;
    if (!best || specificity > best.specificity || (specificity === best.specificity && q > best.q)) best = { specificity, q };
  }
  return best !== null && best.q > 0;
}

// --- A small HTML reader. The input is this server's own markup. ---

type Element = { tag: string; attrs: Record<string, string>; children: Node[] };
type Node = Element | string;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "textarea", "title"]);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    attrs[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

export function parseHtml(html: string): Element {
  const root: Element = { tag: "#root", attrs: {}, children: [] };
  const stack: Element[] = [root];
  const re = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g;
  let last = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m.index > last) stack[stack.length - 1].children.push(decode(html.slice(last, m.index)));
    last = re.lastIndex;
    if (!m[2]) continue; // comment or doctype
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.map((e) => e.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const el: Element = { tag, attrs: parseAttrs(m[3]), children: [] };
    stack[stack.length - 1].children.push(el);
    if (RAW.has(tag)) {
      const close = html.toLowerCase().indexOf(`</${tag}`, last);
      const end = close < 0 ? html.length : close;
      el.children.push(html.slice(last, end));
      const gt = close < 0 ? html.length : html.indexOf(">", close);
      last = gt < 0 ? html.length : gt + 1;
      re.lastIndex = last;
      continue;
    }
    if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) stack.push(el);
  }
  if (last < html.length) stack[stack.length - 1].children.push(decode(html.slice(last)));
  return root;
}

function find(node: Element, tag: string): Element | null {
  if (node.tag === tag) return node;
  for (const child of node.children) {
    if (typeof child === "string") continue;
    const hit = find(child, tag);
    if (hit) return hit;
  }
  return null;
}

// --- HTML to Markdown ---

/** Never meaningful outside the browser. */
const SKIP = new Set(["script", "style", "template", "noscript", "svg", "canvas", "button", "input",
  "textarea", "select", "form", "dialog", "nav", "img", "video", "iframe", "title"]);
/** Call-to-action buttons: their targets are listed in llms.txt or are sign-in flows. */
const SKIP_CLASS = ["mx-hero-actions", "skip-link"];
const BLOCK = new Set(["p", "div", "section", "article", "main", "details", "summary", "ul", "ol", "li",
  "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "table", "dl", "dt", "dd", "figure",
  "figcaption", "aside", "header", "footer"]);
const BR = "\u0000";

function hidden(el: Element): boolean {
  const classes = (el.attrs.class || "").split(/\s+/);
  return "hidden" in el.attrs || "inert" in el.attrs || el.attrs["aria-hidden"] === "true" ||
    SKIP_CLASS.some((name) => classes.includes(name));
}

const skipped = (el: Element) => SKIP.has(el.tag) || hidden(el);
const isBlock = (node: Node) => typeof node !== "string" && (BLOCK.has(node.tag) && !skipped(node));

function textOf(node: Node): string {
  if (typeof node === "string") return node;
  if (SKIP.has(node.tag) && node.tag !== "title") return "";
  return node.children.map(textOf).join("");
}

/** Escapes Markdown syntax and raw-HTML openers in page text. */
function escapeText(text: string): string {
  return text
    .replace(/[\\`*[\]<]/g, "\\$&")
    .replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, "\\_");
}

/** Escapes what would start a heading, quote, list or rule at the start of a line. */
function escapeLineStarts(text: string): string {
  return text
    .replace(/^(\d+)([.)])(?=\s|$)/gm, "$1\\$2")
    .replace(/^([#>+=-])/gm, "\\$1");
}

function longestRun(text: string): number {
  return Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
}

function codeSpan(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "";
  const fence = "`".repeat(longestRun(t) + 1);
  const pad = t.startsWith("`") || t.endsWith("`") ? " " : "";
  return fence + pad + t + pad + fence;
}

function codeBlock(text: string): string {
  const body = text.replace(/^\n/, "").replace(/\s+$/, "");
  const fence = "`".repeat(Math.max(3, longestRun(body) + 1));
  return `${fence}\n${body}\n${fence}`;
}

/** Keeps http(s), mailto and site-relative links; anything else is dropped. */
function linkTarget(href: string | undefined, origin: string): string | null {
  if (!href) return null;
  if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href;
  if (href.startsWith("/") && !href.startsWith("//")) return origin + href;
  return null;
}

function collapse(text: string): string {
  return text
    .replace(/[ \t\r\n\f]+/g, " ")
    .replace(/ ?\u0000 ?/g, BR)
    .replace(/^\u0000+|\u0000+$/g, "")
    .replace(/\u0000+/g, "\n")
    .trim();
}

function inline(node: Node, origin: string): string {
  if (typeof node === "string") return escapeText(node);
  if (skipped(node)) return "";
  const inner = () => joinInline(node.children, origin);
  switch (node.tag) {
    case "br": return BR;
    case "code": case "kbd": return codeSpan(textOf(node));
    case "strong": case "b": { const t = collapse(inner()).replace(/\n/g, " "); return t ? `**${t}**` : ""; }
    case "em": case "i": { const t = collapse(inner()).replace(/\n/g, " "); return t ? `*${t}*` : ""; }
    case "a": {
      const t = collapse(inner()).replace(/\n/g, " ");
      const href = linkTarget(node.attrs.href, origin);
      return t && href && href !== t ? `[${t}](${href})` : t;
    }
    default: return inner();
  }
}

/** Neighbouring elements are separate words on screen; keep a space between them. */
function joinInline(children: Node[], origin: string): string {
  let out = "";
  let previousElement = false;
  for (const child of children) {
    const part = inline(child, origin);
    if (!part) continue;
    const element = typeof child !== "string";
    if (element && previousElement && out && !/\s$/.test(out) && !/^[\s.,;:!?)]/.test(part)) out += " ";
    out += part;
    previousElement = element;
  }
  return out;
}

function tableBlock(table: Element, origin: string): string[] {
  const rows: string[][] = [];
  const walk = (el: Element) => {
    for (const child of el.children) {
      if (typeof child === "string" || skipped(child)) continue;
      if (child.tag === "tr") {
        rows.push(child.children
          .filter((c): c is Element => typeof c !== "string" && (c.tag === "td" || c.tag === "th"))
          .map((cell) => collapse(joinInline(cell.children, origin)).replace(/\n/g, " ").replace(/\|/g, "\\|")));
      } else walk(child);
    }
  };
  walk(table);
  if (!rows.length) return [];
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ")} |`;
  return [[line(rows[0]), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(line)].join("\n")];
}

function blocks(node: Node, origin: string): string[] {
  if (typeof node === "string" || skipped(node)) return [];
  const tag = node.tag;
  const heading = /^h([1-6])$/.exec(tag);
  if (heading) {
    const t = collapse(inline(node, origin)).replace(/\n/g, " ");
    return t ? [`${"#".repeat(Number(heading[1]))} ${t}`] : [];
  }
  if (tag === "summary") {
    const t = collapse(joinInline(node.children, origin)).replace(/\n/g, " ");
    return t ? [`### ${t}`] : [];
  }
  if (tag === "pre") return [codeBlock(textOf(node))];
  if (tag === "table") return tableBlock(node, origin);
  if (tag === "ul" || tag === "ol") {
    const items = node.children.filter((c): c is Element => typeof c !== "string" && c.tag === "li" && !hidden(c));
    const lines = items.map((li, i) => {
      const marker = tag === "ol" ? `${i + 1}.` : "-";
      const indent = " ".repeat(marker.length + 1);
      const body = blocks({ ...li, tag: "div" }, origin).join("\n\n");
      return body ? `${marker} ${body.split("\n").map((l, n) => (n && l ? indent + l : l)).join("\n")}` : "";
    }).filter(Boolean);
    return lines.length ? [lines.join("\n")] : [];
  }
  if (tag === "dt") {
    const t = collapse(inline(node, origin));
    return t ? [`**${t}**`] : [];
  }
  if (!node.children.some(isBlock)) {
    const t = escapeLineStarts(collapse(inline(node, origin)));
    return t ? [t] : [];
  }
  // Mixed content: runs of inline children become paragraphs.
  const out: string[] = [];
  let run: Node[] = [];
  const flush = () => {
    const t = escapeLineStarts(collapse(joinInline(run, origin)));
    if (t) out.push(t);
    run = [];
  };
  for (const child of node.children) {
    if (isBlock(child)) {
      flush();
      out.push(...blocks(child, origin));
    } else run.push(child);
  }
  flush();
  return out;
}

/** The page's <main> as Markdown, starting with its H1. */
export function htmlToMarkdown(html: string, origin: string): string {
  const doc = parseHtml(html);
  const main = find(doc, "main") ?? find(doc, "body") ?? doc;
  const out = blocks({ ...main, tag: "div" }, origin);
  // An eyebrow line above the title moves below it: a copy opens with "# ".
  const h1 = out.findIndex((b) => b.startsWith("# "));
  if (h1 > 0) out.unshift(...out.splice(h1, 1));
  return `${out.join("\n\n")}\n`;
}

/**
 * The copy served for a page. A page without a title (a truncated or broken
 * render) is a server fault, never a successful copy of nothing.
 */
export function markdownPage(html: string, origin: string): string {
  // A cut-off render (a truncated file) is not a page: it must close <main> and the document.
  if (!/<\/main>[\s\S]*<\/html>\s*$/i.test(html)) throw new Error("page render is incomplete");
  const body = htmlToMarkdown(html, origin);
  if (!body.startsWith("# ")) throw new Error("page render has no title");
  return `${agentBlock(origin)}\n${body}`;
}

const PAGE_TITLES: Record<string, string> = {
  "/": "Home",
  "/setup": "Setup guide",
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
