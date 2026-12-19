import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const assets = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public/assets");
const themeInit = fs.readFileSync(path.join(assets, "theme-init.js"), "utf8");

function run(systemDark: boolean, stored: Record<string, string> = {}) {
  const attrs: Record<string, string> = {};
  let onChange: (() => void) | undefined;
  const query = {
    matches: systemDark,
    addEventListener: (_type: string, listener: () => void) => { onChange = listener; },
  };
  vm.runInNewContext(themeInit, {
    matchMedia: () => query,
    localStorage: { getItem: (key: string) => stored[key] ?? null },
    document: {
      documentElement: {
        setAttribute: (name: string, value: string) => { attrs[name] = value; },
        hasAttribute: (name: string) => name in attrs,
      },
    },
  });
  return {
    attrs,
    changeSystem(dark: boolean) {
      query.matches = dark;
      onChange!();
    },
  };
}

describe("theme follows the system setting only", () => {
  it("ignores a choice saved by the removed switch", () => {
    expect(run(false, { "alice-theme": "dark" }).attrs["data-theme"]).toBe("light");
    expect(run(true, { "alice-theme": "light" }).attrs["data-theme"]).toBe("dark");
  });

  it("follows a system change while the page is open", () => {
    const page = run(false);
    page.changeSystem(true);
    expect(page.attrs["data-theme"]).toBe("dark");
    page.changeSystem(false);
    expect(page.attrs["data-theme"]).toBe("light");
  });

  it("ignores a language saved by the bilingual version", () => {
    expect(run(false, { "alice-lang": "en" }).attrs.lang).toBeUndefined();
  });

  it("site.js neither reads nor sets a theme", () => {
    expect(fs.readFileSync(path.join(assets, "site.js"), "utf8")).not.toMatch(/alice-theme|data-theme|mxTheme|dataset\.theme/);
  });
});
