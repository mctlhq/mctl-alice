import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

describe("Internationalization (i18n) Coverage", () => {
  const siteJsPath = path.join(rootDir, "public", "assets", "site.js");
  const siteJsContent = fs.readFileSync(siteJsPath, "utf-8");

  const enMatch = siteJsContent.match(/en:\s*\{([\s\S]*?)\n\s*\}\s*\};/);
  expect(enMatch).not.toBeNull();
  // Extract strict keys (keys formatted as "      key_name:")
  const keys = new Set(Array.from(enMatch![1].matchAll(/^\s{6}(\w+):/gm), (m) => m[1]));

  it("has English text for every data-i18n key used in HTML and TS templates", () => {
    expect(keys.size).toBeGreaterThan(150);
    const attrRegex = /data-i18n(?:-html|-placeholder|-aria-label)?=["']([^"'\s]+)["']/g;
    const missing = ["public/index.html", "src/server/account-page.ts", "src/server/pages.ts", "src/server/http-server.ts"]
      .flatMap((file) => [...fs.readFileSync(path.join(rootDir, file), "utf-8").matchAll(attrRegex)].map((m) => ({ key: m[1], file })))
      .filter(({ key }) => !keys.has(key));
    expect(missing).toEqual([]);
  });

  it("leaves no call to the removed language helpers in the page scripts", () => {
    const assets = path.join(rootDir, "public", "assets");
    for (const file of fs.readdirSync(assets).filter((name) => name.endsWith(".js"))) {
      expect(fs.readFileSync(path.join(assets, file), "utf-8"), file).not.toMatch(/\b(lang|getI18n|applyLanguage)\(/);
    }
  });
});
