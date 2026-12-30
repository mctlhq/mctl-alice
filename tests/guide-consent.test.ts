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

it("counts one opt-in view and one successful copy without sending the referrer path or query", async () => {
  const events: unknown[] = [];
  let change!: () => void;
  let click!: () => Promise<void>;
  let denied = true;
  const input = { checked: false, addEventListener: (_: string, f: () => void) => { change = f; } };
  const guide = { hidden: true, querySelector: () => input };
  const button = { addEventListener: (_: string, f: () => Promise<void>) => { click = f; } };
  const help = { hidden: true };
  const nodes: Record<string, unknown> = { "guide-attribution": guide, "copy-url": button, "copy-help": help };
  const document = {
    cookie: "", referrer: "https://google.com/search?q=secret", documentElement: { lang: "ru" },
    getElementById: (id: string) => nodes[id], querySelectorAll: () => [], addEventListener() {},
  };
  const window = {
    location: { origin: "https://alice.mctl.ai" }, addEventListener() {},
    fetch: async (path: string, opts: unknown) => { events.push([path, opts]); },
  };
  const navigator = { clipboard: { writeText: async () => { if (denied) throw Error("denied"); } } };
  vm.runInNewContext(script, { document, window, navigator, URL, setTimeout: () => 0 });
  expect(events).toEqual([]);
  input.checked = true;
  change();
  await click();
  expect(help.hidden).toBe(false);
  expect(events).toHaveLength(1);
  denied = false;
  await click();
  await click();
  expect(help.hidden).toBe(true);
  expect(events).toEqual(["view", "copy"].map(step => ["/guide-event", {
    method: "POST", headers: { "X-Guide-Step": step }, keepalive: true,
    referrerPolicy: "origin", credentials: "same-origin",
  }]));
});
