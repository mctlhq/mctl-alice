import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const script = readFileSync(new URL("../public/assets/site.js", import.meta.url), "utf8");

it.each(["allowed", "ignored", "throws", "unreadable"])("guide consent reflects %s cookie storage", mode => {
  let cookie = "";
  let change!: () => void;
  const input = {
    checked: false,
    addEventListener: (_event: string, handler: () => void) => { change = handler; },
  };
  const guide = { hidden: true, querySelector: () => input };
  const document = {
    referrer: "https://www.google.ru/search?q=private",
    documentElement: { lang: "ru" },
    getElementById: (id: string) => id === "guide-attribution" ? guide : null,
    querySelectorAll: () => [],
    addEventListener() {},
    get cookie() {
      if (mode === "unreadable") throw new Error("blocked");
      return cookie;
    },
    set cookie(value: string) {
      if (mode === "throws") throw new Error("blocked");
      if (mode === "allowed") cookie = value.includes("Max-Age=0") ? "" : value.split(";")[0];
    },
  };
  const window = { location: { origin: "https://alice.mctl.ai" }, addEventListener() {} };
  vm.runInNewContext(script, { window, document, URL });
  expect(cookie).toBe("");
  expect(guide.hidden).toBe(mode === "unreadable");
  input.checked = true;
  change();
  expect(input.checked).toBe(mode === "allowed");
  expect(cookie).toBe(mode === "allowed" ? "__Host-alice_guide=ru-google" : "");
  input.checked = false;
  change();
  expect(cookie).toBe("");
});
