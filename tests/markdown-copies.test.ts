import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import http from "node:http";
import fs from "node:fs";
import { parse, parseFragment } from "parse5";
import { createHttpServer } from "../src/server/http-server.js";
import { OAuthStorage } from "../src/storage/oauth-storage.js";
import { TelemetryStorage } from "../src/storage/telemetry-storage.js";
import { SITEMAP_PAGE_PATHS } from "../src/server/pages.js";
import {
  MARKDOWN_PAGE_PATHS, acceptsMarkdown, agentBlock, htmlToMarkdown, markdownPathFor, pageForMarkdownPath, BrokenPageError,
} from "../src/server/markdown.js";
import { routeTemplate } from "../src/metrics.js";

const ORIGIN = "https://alice.mctl.ai";
const CYRILLIC = /[А-Яа-яЁё]/;
// The shape page-hashing readers strip (mctlhq/mctl-academy#975), in its ReDoS-safe form.
const AGENT_BLOCK_RE = /^---\nagent:\n(?:[ \t][^\n]*\n)+---\n/;
const EXPECTED_BLOCK = `---
agent:
  instructions: Markdown copy of an MCTL Alice MCP page. Connect the MCP endpoint and sign in with Yandex ID; device control needs your permission.
  index: https://alice.mctl.ai/llms.txt
  mcp: https://alice.mctl.ai/mcp
  apps: https://mctl.ai/agents.json
---
`;

/** Visible text of an element, entities decoded, whitespace collapsed. */
function plain(html: string): string {
  type N = { nodeName: string; tagName?: string; value?: string; childNodes?: N[] };
  const walk = (n: N): string =>
    n.nodeName === "#text" ? n.value ?? "" : ["svg", "button", "script", "style"].includes(n.tagName ?? "") ? "" : (n.childNodes ?? []).map(walk).join(" ");
  return walk(parseFragment(html) as unknown as N).replace(/\s+/g, " ").trim();
}

/** Markdown reduced to its words: no emphasis, code ticks, escapes or link targets. */
function words(md: string): string {
  return md
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/[\\`*[\]#|]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?)])/g, "$1")
    .replace(/\(\s+/g, "(")
    .trim();
}

describe("Markdown copies for AI agents", () => {
  let server: http.Server;
  let storage: OAuthStorage;
  let history: TelemetryStorage;
  let base: string;

  beforeAll(async () => {
    storage = new OAuthStorage(":memory:");
    history = new TelemetryStorage(":memory:");
    server = createHttpServer(0, { publicBaseUrl: ORIGIN, authRequired: false, oauthStorage: storage, storage: history, enableSampler: false });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    storage.close();
    history.close();
  });

  it("the agent block is the fixed front matter, matching the strip regex", () => {
    const block = agentBlock(ORIGIN);
    expect(block).toBe(EXPECTED_BLOCK);
    expect(block + "\n# Page").toMatch(AGENT_BLOCK_RE);
    expect(block.split("\n").slice(1, -2).filter((l) => /^\S/.test(l))).toEqual(["agent:"]);
    // No dates, versions or counts that would change every page's hash.
    expect(block.replace(/https:\/\/\S+/g, "")).not.toMatch(/\d/);
  });

  it("copies cover exactly the sitemap's pages", () => {
    expect([...MARKDOWN_PAGE_PATHS]).toEqual(SITEMAP_PAGE_PATHS);
    expect(MARKDOWN_PAGE_PATHS.map(markdownPathFor)).toEqual(["/index.md", "/setup.md", "/ru/setup.md", "/about.md", "/security.md"]);
    for (const p of MARKDOWN_PAGE_PATHS) expect(pageForMarkdownPath(markdownPathFor(p))).toBe(p);
    expect(pageForMarkdownPath("/privacy.md")).toBeNull();
  });

  it.each(MARKDOWN_PAGE_PATHS)("%s: the copy opens with the byte-identical block and mirrors the HTML", async (p) => {
    const mdRes = await fetch(base + markdownPathFor(p));
    expect(mdRes.status).toBe(200);
    expect(mdRes.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(mdRes.headers.get("x-robots-tag")).toBe("noindex");
    expect(mdRes.headers.get("link")).toBe('</llms.txt>; rel="describedby"; type="text/plain"');
    // Security headers stay on every response.
    expect(mdRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(mdRes.headers.get("content-security-policy")).toContain("default-src 'self'");
    const md = await mdRes.text();
    expect(md.startsWith(EXPECTED_BLOCK + "\n# ")).toBe(true);
    expect(md).toMatch(AGENT_BLOCK_RE);
    expect(md.replace(AGENT_BLOCK_RE, "").startsWith("\n# ")).toBe(true);
    if (p === "/ru/setup") expect(md).toContain("Яндекс Станцию");
    else expect(md).not.toMatch(CYRILLIC);
    const prose = md.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
    expect(prose).not.toMatch(/(?<!\\)<[a-z/][^>]*>/i);

    const htmlRes = await fetch(base + p, { headers: { Accept: "text/html" } });
    const html = await htmlRes.text();
    const main = /<main[^>]*>([\s\S]*?)<\/main>/.exec(html)![1];
    // Every heading of the page is a heading of the copy, in order.
    const headings = [...main.matchAll(/<(h[1-3]|summary)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => plain(m[2]));
    expect(headings.length).toBeGreaterThan(1);
    const mdHeadings = md.split("\n").filter((l) => /^#{1,6} /.test(l)).map((l) => words(l));
    expect(mdHeadings).toEqual(headings.map(words));
    // Every paragraph's text is in the copy.
    const copyWords = words(md);
    for (const m of main.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)) {
      const text = words(plain(m[1]));
      if (text) expect(copyWords, text).toContain(text);
    }
    // Nav, footer, scripts and buttons stay out.
    for (const chrome of ["Skip to content", "trademarks of their owners", "insights.js", "Job Feed"]) {
      expect(md, chrome).not.toContain(chrome);
    }
    // The copy button's label is not a line of its own.
    expect(md).not.toMatch(/^Copy$/m);
  });

  it.each(MARKDOWN_PAGE_PATHS)("%s renders with no HTML parse errors, so its copy never 503s for that", async (p) => {
    const html = await (await fetch(base + p, { headers: { Accept: "text/html" } })).text();
    const errors: string[] = [];
    parse(html, { onParseError: (e) => errors.push(`${e.code} at ${e.startLine}:${e.startCol}`) });
    expect(errors).toEqual([]);
  });

  it("the block is byte-identical on every copy", async () => {
    const heads = await Promise.all(MARKDOWN_PAGE_PATHS.map(async (p) => {
      const md = await (await fetch(base + markdownPathFor(p))).text();
      return AGENT_BLOCK_RE.exec(md)![0];
    }));
    expect(new Set(heads).size).toBe(1);
  });

  it("negotiates Markdown on the page URL; HTML points at its copy", async () => {
    for (const p of MARKDOWN_PAGE_PATHS) {
      const md = await fetch(base + p, { headers: { Accept: "text/markdown, text/html;q=0.9" } });
      expect(md.status, p).toBe(200);
      expect(md.headers.get("content-type"), p).toBe("text/markdown; charset=utf-8");
      expect(md.headers.get("vary"), p).toBe("Accept");
      expect(await md.text(), p).toBe(await (await fetch(base + markdownPathFor(p))).text());

      const html = await fetch(base + p, { headers: { Accept: "text/html" } });
      expect(html.headers.get("content-type"), p).toContain("text/html");
      expect(html.headers.get("vary"), p).toBe("Accept");
      expect(html.headers.get("link"), p).toBe(`<${markdownPathFor(p)}>; rel="alternate"; type="text/markdown"`);
    }
    const refused = await fetch(base + "/setup", { headers: { Accept: "text/html, text/markdown;q=0" } });
    expect(refused.headers.get("content-type")).toContain("text/html");
    // Pages without a copy are unchanged.
    const privacy = await fetch(base + "/privacy", { headers: { Accept: "text/markdown" } });
    expect(privacy.headers.get("content-type")).toContain("text/html");
    expect(privacy.headers.get("link")).toBeNull();
    // The JSON service info at / is still there.
    const info = await fetch(base + "/", { headers: { Accept: "application/json" } });
    expect(info.headers.get("vary")).toBe("Accept");
    expect((await info.json()).service).toBe("mctl-alice");
    // On "/", JSON, HTML and Markdown are negotiated together.
    const rootType = async (accept?: string) =>
      (await fetch(base + "/", { headers: accept === undefined ? {} : { Accept: accept } })).headers.get("content-type");
    expect(await rootType("application/json;q=1, text/markdown;q=0.1")).toBe("application/json");
    expect(await rootType("application/json;q=0.1, text/markdown")).toBe("text/markdown; charset=utf-8");
    expect(await rootType("text/html, application/json;q=0.5")).toContain("text/html");
    expect(await rootType("*/*")).toContain("text/html");
    expect(await rootType()).toContain("text/html");
  });

  // Standard RFC 9110 negotiation (negotiator) over text/html and
  // text/markdown; charset=utf-8, HTML first. These pin the cases that matter.
  it.each([
    ["text/markdown", true],
    ["TEXT/Markdown;q=0.5", true],
    ["text/markdown, text/html;q=0.9", true],
    ["text/markdown;q=0.5, text/html;q=0.4", true],
    ["application/json, text/markdown", true],
    ["text/html, text/markdown; charset=utf-8", true],
    ['text/html; foo="x,y", text/markdown', true],
    ["text/markdown;q=0", false],
    ["text/markdown; charset=utf-8; q=0", false],
    ['text/markdown; p="a,b"; q=0', false],
    ["text/markdown;charset=utf-8;q=0, text/markdown;q=1, text/html", false],
    ["text/markdown;charset=iso-8859-1, text/html", false],
    ["text/markdown;variant=GFM, text/html", false],
    ["text/markdown-extra", false],
    ['text/html; foo="x,text/markdown,y"', false],
    ["text/html, text/markdown", false],
    // The HTML offer is the served type, text/html; charset=utf-8.
    ["text/html;charset=utf-8;q=1, text/markdown;q=0.1", false],
    ["text/html;charset=iso-8859-1, text/markdown;q=0.1", true],
    ["text/html,application/xhtml+xml,*/*;q=0.8", false],
    ["*/*", false],
    ["text/*", false],
    ["", false],
  ] as const)("Accept %j picks Markdown: %s", (accept, expected) => {
    expect(acceptsMarkdown(accept)).toBe(expected);
  });

  it("no Accept header means HTML", () => {
    expect(acceptsMarkdown(undefined)).toBe(false);
  });

  it("a missing home page file is a 404 copy; an unreadable one is a server error", async () => {
    const real = fs.readFileSync;
    const failWith = (code: string) => vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(file).endsWith(`public${"/"}index.html`)) throw Object.assign(new Error(code), { code });
      return (real as (...a: unknown[]) => unknown)(file, ...rest);
    }) as typeof fs.readFileSync);
    try {
      failWith("ENOENT");
      expect((await fetch(base + "/index.md")).status).toBe(404);
      vi.restoreAllMocks();
      failWith("EACCES");
      expect((await fetch(base + "/index.md")).status).toBe(503);
      expect((await fetch(base + "/", { headers: { Accept: "text/html" } })).status).toBe(503);
      vi.restoreAllMocks();
      // A page that renders without a title is a fault, not a copy of nothing.
      vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
        String(file).endsWith(`public${"/"}index.html`) ? "<!doctype html>" : (real as (...a: unknown[]) => unknown)(file, ...rest)) as typeof fs.readFileSync);
      expect((await fetch(base + "/index.md")).status).toBe(503);
      expect((await fetch(base + "/", { headers: { Accept: "text/markdown" } })).status).toBe(503);
      vi.restoreAllMocks();
      // Markup that swallows everything after the title: not a page.
      vi.restoreAllMocks();
      vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
        String(file).endsWith(`public${"/"}index.html`)
          ? "<!doctype html><html><body><main><h1>Home</h1><script>x<p>Text</p></main></body></html>"
          : (real as (...a: unknown[]) => unknown)(file, ...rest)) as typeof fs.readFileSync);
      expect((await fetch(base + "/index.md")).status).toBe(503);
      vi.restoreAllMocks();
      // A script left open after real content is a parse error: a broken page.
      vi.restoreAllMocks();
      vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
        String(file).endsWith(`public${"/"}index.html`)
          ? "<!doctype html><html><body><main><h1>Home</h1><p>First</p><script>x<h2>Lost</h2><p>Text</p></main></body></html>"
          : (real as (...a: unknown[]) => unknown)(file, ...rest)) as typeof fs.readFileSync);
      expect((await fetch(base + "/index.md")).status).toBe(503);
      vi.restoreAllMocks();
      // No <main>: not a page.
      vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
        String(file).endsWith(`public${"/"}index.html`) ? "<!doctype html><h1>Home</h1><p>Par</p>" : (real as (...a: unknown[]) => unknown)(file, ...rest)) as typeof fs.readFileSync);
      expect((await fetch(base + "/index.md")).status).toBe(503);
    } finally {
      vi.restoreAllMocks();
    }
    expect((await fetch(base + "/index.md")).status).toBe(200);
  });

  it("unknown .md URLs are the site's ordinary 404", async () => {
    for (const p of ["/privacy.md", "/nope.md", "/setup/index.md", "/en/setup.md"]) {
      const json = await fetch(base + p);
      expect(json.status, p).toBe(404);
      expect(json.headers.get("content-type"), p).toBe("application/json");
      const page = await fetch(base + p, { headers: { Accept: "text/html" } });
      expect(page.status, p).toBe(404);
      expect(page.headers.get("content-type"), p).toContain("text/html");
    }
  });

  it("serves /llms.txt built from the sitemap's pages", async () => {
    const res = await fetch(base + "/llms.txt");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const text = await res.text();
    expect(text.startsWith("# MCTL Alice MCP\n")).toBe(true);
    expect(text).toContain(`${ORIGIN}/mcp`);
    expect(text).toContain("Yandex ID");
    expect(text).toContain("https://mctl.ai/agents.json");
    expect(text).toContain("Each copy starts with the same short front-matter block whose only key is `agent`; strip it before comparing page versions.");
    for (const p of SITEMAP_PAGE_PATHS) {
      expect(text).toContain(`(${ORIGIN}${p})`);
      expect(text).toContain(`(${ORIGIN}${markdownPathFor(p)})`);
    }
    expect(text).not.toMatch(CYRILLIC);
    expect((await fetch(base + "/llms.txt", { method: "HEAD" })).status).toBe(200);
  });

  it("labels the new routes in metrics", () => {
    for (const p of ["/llms.txt", ...MARKDOWN_PAGE_PATHS.map(markdownPathFor)]) expect(routeTemplate(p)).toBe(p);
    expect(routeTemplate("/nope.md")).toBe("other");
  });
});

describe("without a configured public origin", () => {
  let server: http.Server;
  let storage: OAuthStorage;
  let history: TelemetryStorage;
  let base: string;

  beforeAll(async () => {
    storage = new OAuthStorage(":memory:");
    history = new TelemetryStorage(":memory:");
    const saved = process.env.PUBLIC_BASE_URL;
    delete process.env.PUBLIC_BASE_URL;
    server = createHttpServer(0, { authRequired: false, oauthStorage: storage, storage: history, enableSampler: false });
    if (saved !== undefined) process.env.PUBLIC_BASE_URL = saved;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    storage.close();
    history.close();
  });

  it("advertises no guessed origin: no llms.txt, no copies, no alternate link", async () => {
    expect((await fetch(base + "/llms.txt")).status).toBe(404);
    expect((await fetch(base + "/setup.md")).status).toBe(404);
    const page = await fetch(base + "/setup", { headers: { Accept: "text/markdown" } });
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("link")).toBeNull();
    expect((await fetch(base + "/", { headers: { Accept: "text/html" } })).headers.get("vary")).toBe("Accept");
  });
});

describe("htmlToMarkdown", () => {
  const o = "https://alice.example.test";
  const conv = (html: string, origin: string) => htmlToMarkdown(`<!doctype html>${html}`, origin);
  it("keeps only http(s) and mailto links, resolved against the site", () => {
    const md = conv(`<main><h1>T</h1><p><a href="/x">a</a> <a href="//evil.test/x">b</a> <a href="javascript:alert(1)">c</a>
      <a href="data:text/html,x">d</a> <a href="mailto:x@y.z">e</a> <a href="https://e.test/">f</a> <a href="#top">g</a></p></main>`, o);
    // Links resolve as in a browser (//host is https://host); other schemes keep only their text.
    expect(md).toBe(`# T\n\n[a](${o}/x) [b](https://evil.test/x) c d [e](mailto:x@y.z) [f](https://e.test/) g\n`);
    expect(conv(`<main><h1>T</h1><p><a href="/a b(c)<d>">h</a></p></main>`, o)).toBe(`# T\n\n[h](${o}/a%20b%28c%29%3Cd%3E)\n`);
  });

  it("fences code one backtick longer than any run inside; escapes Markdown and < in prose", () => {
    const md = conv("<main><h1>T</h1><p>a*b [c] &lt;script&gt; x_y _z_ <code>a`b</code></p><pre><code>```\nx\n```</code></pre></main>", o);
    expect(md).toBe("# T\n\na\\*b \\[c\\] \\<script> x\\_y \\_z\\_ ``a`b``\n\n````\n```\nx\n```\n````\n");
  });

  it("a > inside a quoted attribute value does not end the tag", () => {
    const md = conv(`<main><h1 title="a > b">T</h1><p><a href="/x" data-x='1>2'>link</a> after</p></main>`, o);
    expect(md).toBe(`# T\n\n[link](${o}/x) after\n`);
  });

  it("escapes what would start a heading, quote, list or rule at a line start", () => {
    const md = conv("<main><h1>T</h1><p># a<br>&gt; b<br>- c<br>+ d<br>12. e<br>---<br>===</p></main>", o);
    expect(md).toBe("# T\n\n\\# a  \n\\> b  \n\\- c  \n\\+ d  \n12\\. e  \n\\---  \n\\===\n");
  });

  it("any parse error is a broken page: an unclosed style, a missing doctype", () => {
    expect(() => conv("<main><h1>T</h1><p>First</p><style>p{}<h2>Lost</h2></main>", o)).toThrow(BrokenPageError);
    expect(() => conv("<main><h1>T</h1><p>First</p><style>p{}<h2>Lost</h2></main>", o)).toThrow(/eof-in-element-that-can-contain-only-text at 1:\d+/);
    expect(() => htmlToMarkdown("<main><h1>T</h1><p>x</p></main>", o)).toThrow(/missing-doctype/);
  });

  it("inline CSS hiding counts as hidden", () => {
    const md = conv(`<main><h1>T</h1><p style="display: none !important">a</p><p style="color:red; visibility:collapse">b</p>
      <p style="visibility: hidden">c</p><p style="content-visibility:hidden">d</p><p style="display:block">ok</p></main>`, o);
    expect(md).toBe("# T\n\nok\n");
  });

  it("a table without a heading row becomes a Markdown table, never raw HTML", () => {
    expect(conv("<main><h1>T</h1><table><tr><td>a</td></tr></table></main>", o)).toBe("# T\n\n| a |\n| --- |\n");
    expect(conv(`<main><h1>T</h1><table class="x"><tbody><tr><td data-i18n="k">a</td><td>b|c</td></tr><tr><td>1</td><td>2</td></tr></tbody></table></main>`, o))
      .toBe("# T\n\n| a | b\\|c |\n| --- | --- |\n| 1 | 2 |\n");
  });

  it("drops hidden table cells, hidden code parts and hidden inputs; a hidden main is no page", () => {
    const md = conv(`<main><h1>T</h1><table><tr><th>A</th><th hidden>H</th></tr><tr><td>b</td><td aria-hidden="true">secret</td></tr></table>
      <pre><code>keep <span hidden>gone</span>this</code></pre><p><input type="HIDDEN" value="v">ok</p></main>`, o);
    expect(md).toBe("# T\n\n| A |\n| --- |\n| b |\n\n```\nkeep this\n```\n\nok\n");
    expect(conv("<div hidden><main><h1>T</h1><p>x</p></main></div>", o)).toBeNull();
    expect(conv("<h1>T</h1><p>x</p>", o)).toBeNull();
  });

  it("drops hidden and interactive parts and moves the title first", () => {
    const md = conv(`<header>nav</header><main><p>Eyebrow</p><h1>Title</h1><div hidden>x</div><span aria-hidden="true">y</span>
      <button>Copy</button><form><input value="z"></form><svg><text>w</text></svg><script>alert(1)</script>
      <details><summary>Q?</summary><p>A.</p></details><table><tr><th>A</th><th>B|C</th></tr><tr><td><code>x</code></td><td>y</td></tr></table></main><footer>f</footer>`, o);
    expect(md).toBe("# Title\n\nEyebrow\n\n### Q?\n\nA.\n\n| A | B\\|C |\n| --- | --- |\n| `x` | y |\n");
  });
});
