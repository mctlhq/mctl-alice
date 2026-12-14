import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const assets = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public/assets");
const siteJs = fs.readFileSync(path.join(assets, "site.js"), "utf8");

// Runs site.js against a minimal page holding the usage strip and returns the
// text each stat element ends up with.
async function renderStats(stats: Record<string, unknown>): Promise<Record<string, string>> {
  const elements = new Map<string, { textContent: string; hidden?: boolean }>(
    ["usage-stats", "stat-calls", "stat-accounts"].map((id) => [id, { textContent: "", hidden: true }]));
  vm.runInNewContext(siteJs, {
    window: { location: { origin: "https://alice.example" } },
    document: {
      documentElement: { lang: "en", getAttribute: () => "en", setAttribute: () => {}, hasAttribute: () => true },
      getElementById: (id: string) => elements.get(id) ?? null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: async () => ({ ok: true, json: async () => stats }),
    setInterval: () => 0,
    Intl,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return Object.fromEntries([...elements].map(([id, el]) => [id, el.textContent]));
}

describe("usage strip numbers", () => {
  it.each([[0, "0"], [999, "999"], [1000, "1k"], [1999, "1k"], [176_999, "176k"], [1_234_567, "1234k"]])(
    "shows %i tool calls as %s", async (toolCalls, shown) => {
      expect((await renderStats({ toolCalls }))["stat-calls"]).toBe(shown);
    });

  it("leaves the other stats in full", async () => {
    expect((await renderStats({ connectedAccounts: 1500 }))["stat-accounts"]).toBe("1,500");
  });

  it("never wraps a value", () => {
    const css = fs.readFileSync(path.join(assets, "components.css"), "utf8");
    for (const selector of [".stat-value", ".stats-chip b"]) {
      const body = css.slice(css.indexOf(`\n${selector} {`)).match(/\{([^}]*)\}/)?.[1];
      expect(body, selector).toContain("white-space: nowrap");
    }
  });
});
