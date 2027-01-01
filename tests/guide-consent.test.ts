import { webcrypto as crypto } from "node:crypto";
import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const script = readFileSync(new URL("../public/assets/site.js", import.meta.url), "utf8");

it.each(["allowed", "ignored", "throws", "unreadable", "quota"])("guide consent reflects %s cookie storage", async mode => {
  let cookie = "";
  let revokeOnRead = false;
  let change!: () => void;
  const input = {
    checked: false,
    addEventListener: (_event: string, handler: () => void) => { change = handler; },
  };
  const guide = { dataset: { consentVersion: "2" }, hidden: true, querySelector: () => input };
  const warning = { hidden: true };
  const document = {
    referrer: "https://www.google.ru/search?q=private",
    documentElement: { lang: "ru" },
    getElementById: (id: string) => id === "guide-attribution" ? guide : id === "guide-withdraw-warning" ? warning : null,
    querySelectorAll: () => [],
    addEventListener() {},
    get cookie() {
      if (mode === "unreadable") throw new Error("blocked");
      if (revokeOnRead) withdrawal = crypto.randomUUID();
      return cookie;
    },
    set cookie(value: string) {
      if (value.includes("Max-Age=0") && value.startsWith("__Host-alice_guide_v2=")) deletes++;
      if (value.includes("Max-Age=0") && intent) deleteBeforeCancellation = true;
      if (refuseDelete) return;
      if (mode === "throws") throw new Error("blocked");
      // Expiring the grant must not delete the separate retry cookie.
      if (value.includes("Max-Age=0") && !cookie.startsWith(value.split("=")[0] + "=")) return;
      if (mode === "allowed" || mode === "quota") cookie = value.includes("Max-Age=0") ? "" : value.split(";")[0];
    },
  };
  let tick!: () => void;
  let revision = "0";
  let intent = "";
  let withdrawal = "";
  let deleteBeforeCancellation = false;
  let deletes = 0;
  let refuseDelete = false;
  let withdrawals = 0;
  let exclusive = 0;
  let admittedAtQueue = "";
  let versionAtQueue = "";
  let queued: (() => Promise<void>) | undefined;
  let defer = false;
  const window = {
    navigator: { locks: { request: (_: string, fn: any, run?: (lock: object) => Promise<void>) => {
      if (fn.mode === "exclusive") {
        admittedAtQueue = revision;
        exclusive++;
        versionAtQueue = withdrawal;
        return run!({});
      }
      return run ? run({}) : defer ? (queued = fn, Promise.resolve()) : fn();
    } } },
    location: { origin: "https://alice.mctl.ai" }, addEventListener() {},
    BroadcastChannel: class { postMessage() {} },
    fetch: async (_: string, opts: { headers: Record<string, string> }) => { if (opts.headers["X-Guide-Step"] === "withdraw") withdrawals++; return { status: 204, headers: { get: (key: string) => key === "X-Guide-Withdrawal" ? "browser" : "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" } }; },
    setInterval(fn: () => void) { tick = fn; },
    localStorage: {
      removeItem: (k: string) => { if (k.endsWith("-intent")) intent = ""; else revision = ""; },
      getItem: (key: string) => key.endsWith("-intent") ? intent : key.endsWith("-withdrawal") ? withdrawal : revision,
      setItem(_: string, value: string) {
        if (mode === "quota") throw Error("quota");
        if (_.endsWith("-intent")) intent = value;
        else if (_.endsWith("-withdrawal")) {
          withdrawal = value;
        }
        else revision = value;
      },
    },
  };
  vm.runInNewContext(script, { AbortController, setTimeout, clearTimeout, crypto, window, document, URL });
  expect(cookie).toBe("");
  expect(guide.hidden).toBe(false);
  if (mode === "unreadable") expect(warning.hidden).toBe(false);
  input.checked = true;
  await change();
  expect(input.checked).toBe(mode === "allowed");
  expect(cookie).toBe(mode === "allowed" ? "__Host-alice_guide_v2=ru-google.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" : "");
  expect(cookie).not.toContain("__Host-alice_guide=");
  if (mode === "allowed") {
    cookie = "";
    tick();
    expect(input.checked).toBe(false);
    input.checked = true;
    await change();
    expect(input.checked).toBe(true);
    refuseDelete = true;
    input.checked = false;
    await change();
    tick();
    expect(input.checked).toBe(false);
    // A closing tab may never execute the queued exclusive callback.
    expect(admittedAtQueue).toBe("");
    expect(withdrawals).toBe(1);
    expect(warning.hidden).toBe(false);
    refuseDelete = false;
    cookie = "";
    const beforeAbsentWithdrawal = deletes;
    await change();
    expect(deletes).toBe(beforeAbsentWithdrawal);
    defer = true;
    input.checked = true;
    await change();
    expect(queued).toBeDefined();
    expect(intent).not.toBe("");
    input.checked = false;
    await change();
    expect(intent).toBe("");
    expect(deleteBeforeCancellation).toBe(false);
    expect(withdrawals).toBe(3);
    expect(exclusive).toBe(4);
    expect(versionAtQueue).toBe(withdrawal);
    expect(versionAtQueue).not.toBe("");
    await queued!();
    defer = false;
    revokeOnRead = true;
    input.checked = true;
    await change();
    revokeOnRead = false;
    expect(cookie).toBe("");
    expect(input.checked).toBe(false);
  }
  if (mode === "quota") cookie = "__Host-alice_guide_v2=ru-google.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  input.checked = false;
  await change();
  expect(cookie).not.toContain("__Host-alice_guide_v2=");
  if (mode !== "quota") expect(cookie).toBe("");
  else expect(cookie).toContain("__Host-alice_retry=");
});

it.each(["success", "offline", "server error", "pending"])("dispatches each copy independently and never replays views (%s)", async mode => {
  const events: unknown[] = [];
  let manual!: (event: { isTrusted: boolean }) => void;
  let show!: () => void;
  let selected = "";
  const field = { textContent: "", contains: (node: unknown) => node === field };
  let change!: () => void;
  let click!: () => Promise<void>;
  let denied = true;
  const input = { checked: false, addEventListener: (_: string, f: () => void) => { change = f; } };
  const guide = { dataset: { consentVersion: "2" }, hidden: true, querySelector: () => input };
  const button = { addEventListener: (_: string, f: () => Promise<void>) => { click = f; } };
  const help = { hidden: true };
  const nodes: Record<string, unknown> = { "mcp-url": field, "guide-attribution": guide, "copy-url": button, "copy-help": help };
  const document = {
    cookie: "__Host-alice_guide=ru-google", referrer: "https://google.com/search?q=secret", documentElement: { lang: "ru" },
    getElementById: (id: string) => nodes[id], querySelectorAll: () => [], addEventListener(type: string, fn: typeof manual) { if (type === "copy") manual = fn; },
  };
  let shared = "0";
  let intent = "";
  let withdrawal = "";
  let savedCookie = document.cookie;
  let invalidateOnRead = false;
  Object.defineProperty(document, "cookie", {
    get() {
      if (invalidateOnRead) shared = withdrawal + ":" + crypto.randomUUID();
      return savedCookie;
    },
    set(value: string) { savedCookie = value.includes("Max-Age=0") ? "" : value; },
  });
  let swapOnDispatch = true;
  let skippedView = false;
  const window = {
    navigator: { locks: { request: (_: string, fn: any, run?: (lock: object) => Promise<void>) => {
      if (!run) return fn();
      if (fn.ifAvailable) skippedView = true;
      if (swapOnDispatch) shared = withdrawal + ":" + crypto.randomUUID();
      return run({});
    } } },
    localStorage: { removeItem: (k: string) => { if (k.endsWith("-intent")) intent = ""; else shared = ""; }, getItem: (key: string) => key.endsWith("-intent") ? intent : key.endsWith("-withdrawal") ? withdrawal : shared, setItem: (key: string, value: string) => { if (key.endsWith("-intent")) intent = value; else if (key.endsWith("-withdrawal")) withdrawal = value; else shared = value; } },
    location: { origin: "https://alice.mctl.ai" },
    addEventListener(type: string, fn: () => void) { if (type === "pageshow") show = fn; },
    getSelection: () => ({ anchorNode: field, focusNode: field, toString: () => selected, selectAllChildren() {} }),
    fetch: async (path: string, opts: unknown) => {
      if ((opts as { headers: Record<string, string> }).headers["X-Guide-Step"] === "grant") {
        return { status: 204, headers: { get: () => "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" } };
      }
      if ((opts as { headers: Record<string, string> }).headers["X-Guide-Step"] === "withdraw") return { status: 204, headers: { get: () => "browser" } };
      events.push([path, opts]);
      if (mode === "pending") return new Promise(() => {});
      if (mode === "offline") throw Error("offline");
      return { status: mode === "server error" ? 503 : 204 };
    },
  };
  const navigator = { clipboard: { writeText: async () => { if (denied) throw Error("denied"); } } };
  vm.runInNewContext(script, { AbortController, clearTimeout, crypto, document, window, navigator, URL, setTimeout: () => 0 });
  expect(events).toEqual([]);
  expect(input.checked).toBe(false);
  denied = false;
  const beforeConsent = click();
  input.checked = true;
  await change();
  await beforeConsent;
  await new Promise(resolve => setImmediate(resolve));
  expect(events).toHaveLength(0);
  swapOnDispatch = false;
  show();
  await new Promise(resolve => setImmediate(resolve));
  expect(events).toHaveLength(1);
  const interrupted = click();
  input.checked = false;
  await change();
  input.checked = true;
  await change();
  await interrupted;
  const fromAnotherTab = click();
  shared = withdrawal + ":" + crypto.randomUUID(); // Same cookie, storage events still queued.
  await fromAnotherTab;
  const raced = click();
  invalidateOnRead = true;
  await raced;
  invalidateOnRead = false;
  expect(skippedView).toBe(false);
  swapOnDispatch = true;
  await click();
  await new Promise(resolve => setImmediate(resolve));
  swapOnDispatch = false;
  denied = true;
  await click();
  expect(help.hidden).toBe(false);
  expect(events).toHaveLength(1);
  selected = "partial";
  manual({ isTrusted: true });
  selected = field.textContent;
  manual({ isTrusted: false });
  manual({ isTrusted: true });
  show();
  denied = false;
  await click();
  await click();
  expect(help.hidden).toBe(true);
  await new Promise(resolve => setImmediate(resolve));
  input.checked = false;
  await change();
  await click();
  manual({ isTrusted: true });
  const attempts = ["view", "manual_copy", "copy", "copy"];
  expect(events).toEqual(attempts.map(step => ["/guide-event", {
    method: "POST", headers: { "X-Guide-Step": step }, signal: expect.any(AbortSignal),
    referrerPolicy: "origin", credentials: "same-origin",
  }]));
});

it.each(["active", "pending", "fallback", "withdrawn", "blocked", "busy", "renewed", "revoked-at-response"])("login checks %s consent under lock", async mode => {
  const actions: string[] = [];
  let locked = false;
  let revoked = false;
  let hiddenAtLock: boolean | undefined;
  const window = {
    navigator: { locks: { request: async (_: string, _opts: object, run: (lock: object | null) => Promise<void>) => {
      hiddenAtLock = next.hidden;
      locked = true;
      await run(mode === "busy" ? null : {});
      locked = false;
    } } },
    addEventListener() {},
    sessionStorage: { setItem() {} },
    localStorage: { getItem(key: string) {
      if (key === "alice-withdrawal") return mode === "pending" ? "!pending" : null;
      if (mode === "blocked") throw Error("blocked");
      if (mode === "withdrawn" || revoked) return null;
      return mode === "renewed" && locked ? ":new" : ":local";
    } },
    location: { replace: (href: string) => actions.push(href) },
    fetch: async () => {
      actions.push(locked ? "locked" : "unlocked");
      revoked = mode === "revoked-at-response";
      return { ok: true, json: async () => ({ url: "https://oauth.yandex.ru/authorize", receipt: "one" }) };
    },
  };
  const next = { dataset: { fallback: "skip" }, hidden: false };
  const document = { cookie: mode === "fallback" ? "__Host-alice_retry=!test" : "", getElementById: (id: string) => id === "continue-login" ? next : ({ dataset: { flow: "flow" }, submit: () => actions.push(locked && next.hidden ? "submit" : "unlocked") }) };
  await vm.runInNewContext(readFileSync(new URL("../public/assets/guide-login.js", import.meta.url), "utf8"),
    { window, document, setTimeout, clearTimeout, AbortController, URL });
  if (hiddenAtLock !== undefined) expect(hiddenAtLock).toBe(true);
  expect(actions).toEqual(mode === "revoked-at-response" ? ["locked", "https://oauth.yandex.ru/authorize"] : mode === "active" ? ["locked", "locked", "https://oauth.yandex.ru/authorize"] : ["skip"]);
});

it.each([":marker", ":renewed", null])("post-registration attribution checks the original grant (%s)", async marker => {
  const steps: string[] = [];
  const window = {
    navigator: { locks: { request: (_: string, _opts: object, run: (lock: object) => Promise<void>) => run({}) } },
    sessionStorage: { getItem: () => "flow::marker", removeItem() {} },
    localStorage: { getItem: (key: string) => key === "alice-guide-consent-revision" ? marker : null },
    location: { replace: (href: string) => steps.push(href) },
    fetch: async (_: string, opts: { headers: Record<string, string> }) => { steps.push(opts.headers["X-Guide-Step"]); return { status: steps.length === 1 ? 503 : steps.length <= 4 ? 409 : steps.length === 5 ? 202 : 204 }; },
  };
  const document = { cookie: "", getElementById: (id: string) => id === "guide-login" ? null : { href: "continue", dataset: { flow: "flow" } } };
  await vm.runInNewContext(readFileSync(new URL("../public/assets/guide-login.js", import.meta.url), "utf8"), { window, document, setTimeout, clearTimeout, AbortController });
  expect(steps).toEqual(marker === ":marker" ? [...Array(5).fill("registration"), "registration_confirm", "continue"] : ["continue"]);
});

it.each([false, true])("keeps the failed attempt separate from another account and never replays it (quota %s)", async quota => {
  const cookies = new Map<string, string>();
  const data = new Map<string, string>();
  const requests: string[] = [];
  let account = "A";
  let signedOut = false;
  let bound = "";
  let mismatch = false;
  let unavailable = false;
  let success = false;
  let slow = false;
  let complete!: () => void;
  let blocked = false;
  let blockedGrant = false;
  let race = false;
  let triggerRace = false;
  function openTab() {
    const handlers: Record<string, () => Promise<void>> = {};
    const input = { checked: false, addEventListener: (key: string, fn: () => Promise<void>) => { handlers[key] = fn; } };
    const warning = { hidden: true };
    const state = { textContent: "" };
    const current = { hidden: true, addEventListener: (_: string, fn: () => Promise<void>) => { handlers.current = fn; } };
    const result = { hidden: true, textContent: "" };
    const nodes: Record<string, unknown> = {
      "guide-attribution": { dataset: { consentVersion: "2" }, querySelector: () => input },
      "guide-status-refresh": { addEventListener: (_: string, fn: () => Promise<void>) => { handlers.refresh = fn; } },
      "guide-withdraw-current": current, "guide-withdraw-warning": warning, "guide-account-state": state, "guide-withdraw-status": result,
    };
    const document = {
      get cookie() { return [...cookies.values()].join("; "); },
      set cookie(value: string) {
        const name = value.split("=")[0];
        if (value.includes("Max-Age=0")) cookies.delete(name);
        else cookies.set(name, value.split(";")[0]);
      }, documentElement: { lang: "ru" }, getElementById: (id: string) => nodes[id],
      querySelectorAll: () => [], addEventListener() {} };
    const window = {
      localStorage: { getItem: (k: string) => { if (race && k === "alice-guide-consent-revision") {
          race = false;
          data.set("alice-withdrawal", "!another-tab");
        }
        if (blocked || (blockedGrant && k === "alice-guide-consent-revision")) throw Error("unreadable"); return data.get(k); }, removeItem: (k: string) => data.delete(k),
        setItem: (k: string, value: string) => { if (quota) throw Error("full"); data.set(k, value); } },
      location: { origin: "https://alice.mctl.ai" },
      addEventListener: (key: string, fn: () => Promise<void>) => { handlers[key] = fn; },
      fetch: async (url: string, options: { headers: Record<string, string> }) => {
        if (url === "/guide-status" && unavailable) return { status: 503, headers: { get: () => "offline-binding" } };
        if (url === "/guide-status") return { status: 204, headers: { get: (key: string) => key === "X-Guide-Account" ? "binding-" + account : signedOut ? "signed-out" : account === "A" ? "active" : "revoked" } };
        bound = options.headers["X-Guide-Account"];
        requests.push(account);
        if (mismatch) return { status: 409 };
        if (triggerRace) race = true;
        if (success) return { status: 204, headers: { get: () => signedOut ? "browser" : "account" } };
        if (slow) {
          await new Promise<void>(resolve => { complete = resolve; });
          return { status: 204 };
        }
        return { status: 503 };
      },
    };
    vm.runInNewContext(script, { window, document, crypto, URL, setTimeout, clearTimeout, AbortController });
    return { handlers, warning, state, result, input, current };
  }
  if (quota) {
    data.set("alice-withdrawal", "!1234567890123456");
  }
  const oldId = crypto.randomUUID();
  cookies.set("__Host-alice_guide_v2", "__Host-alice_guide_v2=ru-google." + oldId);
  const first = openTab();
  await first.handlers.pageshow();
  await first.handlers.blur();
  await first.handlers.change();
  expect(bound).toBe("binding-A");
  expect(first.warning.hidden).toBe(false);
  expect(cookies.has("__Host-alice_guide_v2")).toBe(false);
  expect(cookies.get("__Host-alice_guide_pending")).toBe("__Host-alice_guide_pending=" + oldId);
  expect(openTab().warning.hidden).toBe(false);
  cookies.clear();
  unavailable = true;
  const offline = openTab();
  await offline.handlers.pageshow();
  expect(offline.warning.hidden).toBe(false);
  unavailable = false;
  const reloaded = openTab();
  await reloaded.handlers.pageshow();
  expect(reloaded.state.textContent).toContain("отзовите согласие");
  account = "B";
  await first.handlers.focus();
  expect(first.state.textContent).toContain("удалён");
  const switched = openTab();
  await switched.handlers.pageshow();
  expect(switched.warning.hidden).toBe(false);
  expect(switched.warning).toMatchObject({ textContent: expect.stringContaining("исходный аккаунт") });
  expect(first.warning.hidden).toBe(false);
  await first.handlers.online?.();
  expect(requests).toEqual(["A"]);
  mismatch = true;
  await first.handlers.refresh();
  await first.handlers.change();
  expect(bound).toBe("binding-A");
  expect(first.warning).toMatchObject({ textContent: expect.stringContaining("Аккаунт сменился") });
  mismatch = false;
  blocked = true;
  success = true;
  const unreadable = openTab();
  expect(unreadable.warning.hidden).toBe(false);
  await unreadable.handlers.change();
  expect(requests).toEqual(["A", "B", "B"]);
  expect(unreadable.result.hidden).toBe(true);
  expect(unreadable.warning.hidden).toBe(false);
  blocked = false;
  blockedGrant = true;
  const partial = openTab();
  await partial.handlers.change();
  expect(partial.result.hidden).toBe(true);
  expect(partial.warning.hidden).toBe(false);
  blockedGrant = false;
  triggerRace = true;
  const interrupted = openTab();
  await interrupted.handlers.change();
  expect(interrupted.warning.hidden).toBe(false);
  expect(interrupted.result.hidden).toBe(true);
  triggerRace = false;
  data.delete("alice-withdrawal");
  success = false;
  slow = true;
  const stale = first.handlers.change();
  slow = false;
  await first.handlers.change();
  complete();
  await stale;
  expect(first.warning.hidden).toBe(false);
  success = true;
  const other = openTab();
  await other.handlers.change();
  expect(other.warning.hidden).toBe(false);
  expect(other.warning).toMatchObject({ textContent: expect.stringContaining("исходный аккаунт") });
  await first.handlers.focus();
  expect(first.warning.hidden).toBe(false);
  cookies.clear();
  const afterExpiry = openTab();
  await afterExpiry.handlers.pageshow();
  expect(afterExpiry.warning.hidden).toBe(!data.get("alice-withdrawal"));
  expect(afterExpiry.state.textContent).toContain("удалён");
  signedOut = true;
  await other.handlers.change();
  await other.handlers.focus();
  expect(other.result.hidden).toBe(false);
  expect(other.result.textContent).toContain("войдите и повторите отзыв");
  // A second tab opts back in while this one is in the background.
  success = false;
  const pendingTab = openTab();
  await pendingTab.handlers.change();
  const fallback = cookies.get("__Host-alice_retry")?.split("=")[1];
  const baseline = (data.get("alice-withdrawal") || "") + (fallback ? "~" + fallback : "");
  data.set("alice-guide-consent-revision", baseline + ":" + crypto.randomUUID());
  cookies.set("__Host-alice_guide_v2", "__Host-alice_guide_v2=ru-google." + crypto.randomUUID());
  await other.handlers.focus();
  await pendingTab.handlers.focus();
  expect(pendingTab.input.checked).toBe(true);
  await unreadable.handlers.focus();
  expect(unreadable.input.checked).toBe(true);
  await first.handlers.focus();
  expect(first.input.checked).toBe(true);
  expect(first.result.hidden).toBe(true);
  expect(other.input.checked).toBe(true);
  expect(other.result.hidden).toBe(true);
  mismatch = true;
  first.input.checked = false;
  await first.handlers.change();
  expect(bound).toBe("binding-A");
  blocked = unavailable = true;
  const early = openTab();
  await early.handlers.change();
  expect(bound).toBe("browser");
  await early.handlers.refresh();
  expect(early.current.hidden).toBe(false);
  expect(early.warning.textContent).toContain("Аккаунт сменился");
  mismatch = false;
  await early.handlers.current();
  expect(bound).toBe("offline-binding");
});

it.each(["active", "revoked"])("reads current account state after fallback cookies expire (%s)", async status => {
  const handlers: Record<string, () => void> = {};
  const account = { textContent: "retry" };
  let refresh!: () => Promise<void>;
  const warning = { hidden: true };
  const nodes: Record<string, unknown> = {
    "guide-attribution": { dataset: { consentVersion: "2" }, querySelector: () => ({ addEventListener() {} }) },
    "guide-account-state": account, "guide-withdraw-warning": warning,
    "guide-status-refresh": { addEventListener: (_: string, fn: () => Promise<void>) => { refresh = fn; } },
  };
  const document = { cookie: "", documentElement: { lang: "en" }, getElementById: (id: string) => nodes[id],
    querySelectorAll: () => [], addEventListener() {} };
  const calls: string[] = [];
  const window = {
    location: { origin: "https://alice.mctl.ai" },
    localStorage: { getItem: (key: string) => status === "revoked" && key === "alice-withdrawal" ? "!previous" : null },
    addEventListener: (key: string, fn: () => void) => { handlers[key] = fn; },
    fetch: async (url: string) => { calls.push(url); return { status: 204, headers: { get: () => status } }; },
  };
  vm.runInNewContext(script, { window, document, crypto, URL, setTimeout, clearTimeout, AbortController });
  handlers.pageshow();
  await new Promise(resolve => setImmediate(resolve));
  expect(calls).toEqual(["/guide-status"]);
  expect(account.textContent).toContain(status === "active" ? "Withdraw consent" : "cleared");
  expect(account.textContent).toContain("last check");
  handlers.blur();
  expect(account.textContent).toBe("retry");
  await refresh();
  expect(calls).toEqual(["/guide-status", "/guide-status"]);
  expect(account.textContent).toContain("last check");
  expect(warning.hidden).toBe(status !== "revoked");
});
