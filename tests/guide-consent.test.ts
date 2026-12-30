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

it.each(["success", "offline", "server error", "pending failure", "pending success", "withdrawn"])("counts opted-in copies without referrer paths and retries failed delivery (%s)", async mode => {
  const events: unknown[] = [];
  let finish!: (response: { status: number }) => void;
  const pending = mode.startsWith("pending") || mode === "withdrawn";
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
    fetch: async (path: string, opts: unknown) => {
      events.push([path, opts]);
      if (events.length === 2 && pending) return new Promise(resolve => { finish = resolve; });
      if (events.length === 2 && mode === "offline") throw Error("offline");
      return { status: events.length === 2 && mode === "server error" ? 503 : 204 };
    },
  };
  const navigator = { clipboard: { writeText: async () => { if (denied) throw Error("denied"); } } };
  vm.runInNewContext(script, { document, window, navigator, URL, setTimeout: () => 0 });
  expect(events).toEqual([]);
  input.checked = true;
  change();
  await click();
  expect(help.hidden).toBe(false);
  expect(events).toHaveLength(1);
  await new Promise(resolve => setImmediate(resolve));
  denied = false;
  await click();
  await click();
  expect(help.hidden).toBe(true);
  if (pending) {
    expect(events).toHaveLength(2);
    if (mode === "withdrawn") {
      input.checked = false;
      change();
    }
    finish({ status: mode === "pending success" ? 204 : 503 });
  }
  await new Promise(resolve => setImmediate(resolve));
  if (pending) expect(events).toHaveLength(mode === "pending failure" ? 3 : 2);
  await click();
  const attempts = ["success", "pending success", "withdrawn"].includes(mode) ? ["view", "copy"] : ["view", "copy", "copy"];
  expect(events).toEqual(attempts.map(step => ["/guide-event", {
    method: "POST", headers: { "X-Guide-Step": step }, keepalive: true,
    referrerPolicy: "origin", credentials: "same-origin",
  }]));
});
