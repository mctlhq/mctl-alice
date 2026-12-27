import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { SCENARIO, dialogsRequest, playScenario } from "../src/exchange.ts";
import { CallLedger } from "../src/calls.ts";
import { parseCommand, understand } from "../src/commands.ts";
import { InterviewSkill } from "../src/skill.ts";
import { parseTurn } from "../src/dialogs.ts";
import { logLine } from "../src/log.ts";
import { demoProviders } from "../src/providers/demo.ts";
import { NAME_LIMIT, ProviderRegistry, RECIPIENT_LIMIT } from "../src/providers/registry.ts";
import { isLocalHost } from "../src/server.ts";
import { QUESTION, deferred, fake, ok, stand, until } from "./support.ts";
import type { ProviderRequest, ProviderResult } from "../src/providers/types.ts";

test("the full scenario matches the saved example and ends the session", async () => {
  const played = await playScenario();
  const saved = JSON.parse(await readFile(new URL("../examples/full-exchange.json", import.meta.url), "utf8"));
  assert.deepEqual(played, saved);
  assert.equal(played.length, SCENARIO.length);
  assert.deepEqual(played.map((e) => e.response.response.end_session), [false, false, false, false, true]);
  assert.match(played[2].response.response.text, /^Демонстрационный ответ модели А\./);
  assert.match(played[3].response.response.text, /^Демонстрационный ответ модели Б\./);
});

test("the provider gets the ids, the model, the deadline and the question; model B gets the same question", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => ok("ответ б"));
  const s = await stand([a, b]);
  t.after(s.close);
  await s.enter();
  const before = Date.now();
  await s.say(QUESTION, 2);
  await s.say("Другой вариант", 3);
  const [first] = a.requests;
  const [second] = b.requests;
  assert.equal(first.text, QUESTION);
  assert.equal(second.text, QUESTION);
  assert.equal(first.model, "demo-a");
  assert.equal(second.model, "demo-b");
  assert.equal(first.sessionId, second.sessionId);
  assert.notEqual(first.turnId, second.turnId);
  assert.ok(first.deadlineAt - before > 2_500 && first.deadlineAt - before <= 3_100);
  // Yandex identifiers stay in the skill.
  assert.doesNotMatch(JSON.stringify([first, second]), /demo-session-1|demo-application-1/);
});

test("the recipient of each model is named in a reply before the first call to it", async (t) => {
  const order: string[] = [];
  const a = fake("a", () => { order.push("call a"); return ok("ответ а"); });
  const b = fake("b", () => { order.push("call b"); return ok("ответ б"); });
  const s = await stand([a, b]);
  t.after(s.close);
  await s.say("", 0);
  const chosen = await s.say("модель а", 1);
  assert.deepEqual(order, []);
  assert.ok(chosen.text.includes(a.recipient) && chosen.text.includes(b.recipient));
  const answered = await s.say(QUESTION, 2);
  assert.deepEqual(order, ["call a"]);
  assert.ok(answered.text.includes(b.recipient));
  await s.say("другой вариант", 3);
  assert.deepEqual(order, ["call a", "call b"]);
});

test("a recipient named in a reply that was lost does not count as named", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => ok("ответ б"));
  const s = await stand([a, b]);
  t.after(s.close);
  await s.say("", 0);
  const choose = parseTurn(dialogsRequest("Модель А", 1))!;
  await s.skill.handle(choose); // Processed, but the reply is never handed over.
  assert.match((await s.say(QUESTION, 2)).text, /Получатель: .*сервис А.*Отправить\?/);
  assert.equal(a.requests.length, 0);
  assert.match((await s.say("да", 3)).text, /ответ а/);

  // The same message delivered again brings the lost reply, and then it counts.
  await s.say("", 0, { session: "again" });
  await s.skill.handle(parseTurn(dialogsRequest("Модель А", 1, { session: "again" }))!);
  await s.say("Модель А", 1, { session: "again" });
  assert.match((await s.say(QUESTION, 2, { session: "again" })).text, /ответ а/);
});

test("«да» counts only after the question about consent was handed over", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.say("", 0);
  await s.skill.handle(parseTurn(dialogsRequest("Модель А", 1))!); // Lost.
  await s.skill.handle(parseTurn(dialogsRequest(QUESTION, 2))!); // The question about consent is lost too.
  assert.match((await s.say("да", 3)).text, /Отправить\?/);
  assert.equal(a.requests.length, 0);
  assert.match((await s.say("да", 4)).text, /ответ а/);
});

test("while consent to one provider is awaited, no other one gets the question", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => ({ status: "unavailable", text: "", durationMs: 1 }));
  const c = { ...fake("a", () => ok("ответ в")), id: "demo-c", name: "модель В", nameTo: "модели В", recipient: "сервис В", aliases: ["в"] };
  const s = await stand([a, b, c]);
  t.after(s.close);
  const lost = (phrase: string, id: number) => s.skill.handle(parseTurn(dialogsRequest(phrase, id))!);
  await s.enter(); // Names A and B.
  await lost("Модель В", 2); // Would name C and A, but is lost.
  assert.match((await s.say(QUESTION, 3)).text, /сервис В.*Отправить\?/);
  for (const [i, phrase] of ["другой вариант", "повтори", "другой вариант"].entries()) {
    assert.match((await s.say(phrase, 4 + i)).text, /сервис В.*Отправить\?/);
  }
  assert.deepEqual([a.requests.length, b.requests.length, c.requests.length], [0, 0, 0]);
});

test("consent asked for an earlier question does not cover a new one", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  const lost = (phrase: string, id: number) => s.skill.handle(parseTurn(dialogsRequest(phrase, id))!);
  await s.say("", 0);
  await lost("Модель А", 1);
  assert.match((await s.say("какой первый вопрос", 2)).text, /Отправить\?/); // Delivered.
  await lost("Модель А", 3);
  await lost("какой второй вопрос", 4); // Asks for consent, but the reply is lost.
  assert.match((await s.say("какой первый вопрос", 2)).text, /устарел/); // The old request, delivered again.
  assert.match((await s.say("да", 5)).text, /Отправить\?/);
  assert.equal(a.requests.length, 0);
  await s.say("да", 6);
  assert.deepEqual(a.requests.map((r) => r.text), ["какой второй вопрос"]);
});

test("a reply delivered after a newer message does not name anyone any more", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => ok("ответ б"));
  const s = await stand([a, b]);
  t.after(s.close);
  await s.say("", 0);
  const choose = parseTurn(dialogsRequest("Модель А", 1))!;
  const chosen = await s.skill.handle(choose); // Names both models, but is stuck on the way.
  await s.say(QUESTION, 2);
  // The answer that names model B is lost as well.
  await s.skill.handle(parseTurn(dialogsRequest("да", 3))!);
  assert.match((await s.say("другой вариант", 4)).text, /сервис Б.*Отправить\?/);
  s.skill.delivered(choose, chosen);
  assert.match((await s.say("другой вариант", 5)).text, /Отправить\?/);
  assert.equal(b.requests.length, 0);
  assert.match((await s.say("да", 6)).text, /ответ б/);
});

test("a different reply under the same message id does not count as the question about consent", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  const lost = (phrase: string, id: number) => s.skill.handle(parseTurn(dialogsRequest(phrase, id))!);
  await s.say("", 0);
  await lost("Модель А", 1);
  await lost(QUESTION, 2); // Asks for consent; the reply is lost.
  assert.match((await s.say("другая фраза", 2)).text, /Не разобрала/); // Delivered instead of it.
  assert.match((await s.say("да", 3)).text, /Отправить\?/);
  assert.equal(a.requests.length, 0);
});

test("after leaving, nothing holds the question while the model is still working", async (t) => {
  const gate = deferred<ProviderResult>();
  let held: ProviderRequest | undefined;
  const a = fake("a", (request) => { held = request; return gate.promise; });
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const ask = (): WeakRef<object> => {
    const turn = parseTurn(dialogsRequest(QUESTION, 2))!;
    void s.skill.handle(turn);
    return new WeakRef(turn);
  };
  const turn = ask();
  a.requests.length = 0; // The test's own copy of the question.
  assert.equal(held?.text, QUESTION);
  await s.say("завершить", 3);
  assert.equal(held?.text, "");
  for (let i = 0; i < 20 && turn.deref(); i++) {
    await sleep(5);
    collect();
  }
  assert.equal(turn.deref(), undefined);
  // The answer is still counted when it comes.
  gate.resolve(ok("поздно", { amount: 1, currency: "USD" }));
  await until(() => s.totals()["demo-a"].late === 1);
});

test("entering again during a call aborts it and keeps nothing of it", async (t) => {
  const gate = deferred<ProviderResult>();
  const a = fake("a", () => gate.promise);
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  const pending = s.say(QUESTION, 2);
  await until(() => a.requests.length === 1);
  const again = dialogsRequest("", 3);
  again.session.new = true;
  assert.match(((await (await s.post(JSON.stringify(again))).json()) as any).response.text, /^Здравствуйте/);
  assert.equal(a.requests[0].signal.aborted, true);
  const old = await pending;
  assert.match(old.text, /устарел/);
  assert.equal(old.end_session, false);
  gate.resolve(ok("старый ответ"));
  await until(() => s.totals()["demo-a"].late === 1);
  for (const [phrase, id] of [[QUESTION, 2], ["повтори", 4]] as const) assert.doesNotMatch((await s.say(phrase, id)).text, /старый ответ/);
  // The new entry works as usual, a call of its own included.
  await s.say("Модель Б", 5);
  assert.match((await s.say(QUESTION, 6)).text, /ответ б/);
  assert.equal(a.requests.length, 1);
});

test("a third provider needs no change in the skill and is not called before consent", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => ({ status: "unavailable", text: "", durationMs: 1 }));
  const c = { ...fake("a", () => ok("ответ в")), id: "demo-c", name: "модель В", nameTo: "модели В", recipient: "сервис В", aliases: ["в", "третья"] };
  const s = await stand([a, b, c]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  await s.say("другой вариант", 3); // B is down, so its reply does not name C.
  const asked = await s.say("другой вариант", 4);
  assert.match(asked.text, /Получатель: сервис В\. Отправить\?/);
  assert.equal(c.requests.length, 0);
  assert.match((await s.say("да", 5)).text, /ответ в/);
  assert.equal(c.requests.length, 1);
});

test("two users at the same time do not get each other's answers", async (t) => {
  const gates = new Map<string, ReturnType<typeof deferred<ProviderResult>>>();
  const a = fake("a", (r) => { const gate = deferred<ProviderResult>(); gates.set(r.text, gate); return gate.promise; });
  const b = fake("b", (r) => ok(`второе мнение для ${r.text}`));
  const s = await stand([a, b]);
  t.after(s.close);
  // The same session id on purpose: the user's device is part of the key.
  const anna = { session: "same", application: "app-anna" };
  const boris = { session: "same", application: "app-boris" };
  await Promise.all([s.enter(anna), s.enter(boris)]);
  const forAnna = s.say("какой вопрос анны", 2, anna);
  const forBoris = s.say("какой вопрос бориса", 2, boris);
  await until(() => gates.size === 2);
  // Answered in the reverse order.
  gates.get("какой вопрос бориса")!.resolve(ok("ответ борису"));
  gates.get("какой вопрос анны")!.resolve(ok("ответ анне"));
  const [annaHeard, borisHeard] = await Promise.all([forAnna, forBoris]);
  assert.match(annaHeard.text, /ответ анне/);
  assert.doesNotMatch(annaHeard.text, /борис/);
  assert.match(borisHeard.text, /ответ борису/);
  assert.doesNotMatch(borisHeard.text, /анн/);
  assert.notEqual(a.requests[0].sessionId, a.requests[1].sessionId);

  // One leaving does not affect the other.
  assert.equal((await s.say("завершить", 3, anna)).end_session, true);
  assert.match((await s.say("другой вариант", 3, boris)).text, /второе мнение для какой вопрос бориса/);
});

test("a repeated delivery during and after the call gets the same reply and one call", async (t) => {
  const gate = deferred<ProviderResult>();
  const a = fake("a", () => gate.promise);
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  const first = s.say(QUESTION, 2);
  await until(() => a.requests.length === 1);
  const during = s.say(QUESTION, 2);
  await until(() => s.lines.some((l) => l.includes("duplicate")));
  gate.resolve(ok("единственный ответ"));
  const replies = [...await Promise.all([first, during]), await s.say(QUESTION, 2)];
  assert.match(replies[0].text, /единственный ответ/);
  assert.deepEqual(replies[1], replies[0]);
  assert.deepEqual(replies[2], replies[0]);
  assert.equal(a.requests.length, 1);
  assert.equal(s.totals()["demo-a"].calls, 1);

  // The same holds for the second model.
  assert.deepEqual(await s.say("другой вариант", 3), await s.say("другой вариант", 3));
  assert.equal(s.totals()["demo-a"].calls, 1);
  assert.equal(s.totals()["demo-b"].calls, 1);
});

test("a reused message id with another phrase is neither answered with the old reply nor sent out", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  assert.match((await s.say("совсем другой вопрос", 2)).text, /Не разобрала/);
  assert.equal(a.requests.length, 1);
});

for (const [name, ask] of [
  ["reports that it is unavailable", () => ({ status: "unavailable", text: "", durationMs: 1 })],
  ["rejects", () => Promise.reject(new Error(`UPSTREAM_DETAIL ${QUESTION}`))],
  ["throws", () => { throw new Error(`UPSTREAM_DETAIL ${QUESTION}`); }],
  ["answers with nothing", () => ok("  ")],
] as Array<[string, () => ProviderResult | Promise<ProviderResult>]>) {
  test(`a model that ${name} leaves the user with a retry and the other model`, async (t) => {
    const s = await stand([fake("a", ask), fake("b", () => ok("ответ б"))]);
    t.after(s.close);
    await s.enter();
    const reply = await s.say(QUESTION, 2);
    assert.equal(reply.text, "Модель А сейчас недоступна. Скажите «повтори» или «другой вариант».");
    assert.equal(reply.end_session, false);
    assert.match((await s.say("другой вариант", 3)).text, /ответ б/);
    assert.equal(s.totals()["demo-a"].unavailable, 1);
    assert.doesNotMatch(s.lines.join("\n"), /собеседовании|UPSTREAM_DETAIL/);
  });
}

test("the wait stops at three seconds and the late answer is never spoken, with the real limits", { timeout: 15_000 }, async (t) => {
  const s = await stand(demoProviders({ a: "slow" }));
  t.after(s.close);
  await s.enter();
  const started = performance.now();
  const reply = await s.say(QUESTION, 2);
  const took = performance.now() - started;
  assert.ok(took >= 2_900 && took < 4_000, `took ${Math.round(took)} ms`);
  assert.equal(reply.text, "Модель А не успела ответить. Скажите «повтори» или «другой вариант».");
  await until(() => s.totals()["demo-a"].late === 1, 3_000);
  const next = await s.say("помощь", 3);
  assert.doesNotMatch(next.text, /Начните с причины/);
  const { calls, timeout, ok: answered, late, cost } = s.totals()["demo-a"];
  assert.deepEqual({ calls, timeout, answered, late }, { calls: 1, timeout: 1, answered: 0, late: 1 });
  assert.deepEqual(cost, { known: {}, unknownCalls: 1 });
});

test("a late answer adds its cost to the same call, and a retry is a separate call", async (t) => {
  const gates = [deferred<ProviderResult>(), deferred<ProviderResult>()];
  let n = 0;
  const a = fake("a", () => gates[n++].promise);
  const s = await stand([a, fake("b", () => ok("ответ б"))], { modelWaitMs: 400 });
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  assert.equal(a.requests[0].signal.aborted, true);
  const retry = s.say("повтори", 3);
  await until(() => a.requests.length === 2);
  // The first call's answer arrives while the second is being waited for.
  gates[0].resolve(ok("опоздавший ответ", { amount: 2, currency: "USD" }));
  gates[1].resolve(ok("свежий ответ", { amount: 3, currency: "USD" }));
  const heard = await retry;
  assert.match(heard.text, /свежий ответ/);
  assert.doesNotMatch(heard.text, /опоздавший/);
  assert.doesNotMatch((await s.say("повтори", 4)).text, /опоздавший/);
  const totals = s.totals()["demo-a"];
  assert.equal(totals.calls, 2);
  assert.equal(totals.late, 1);
  assert.deepEqual(totals.cost, { known: { USD: 5 }, unknownCalls: 0 });
});

test("finishing removes the context, also while a model is still answering", async (t) => {
  const gate = deferred<ProviderResult>();
  const a = fake("a", () => gate.promise);
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  const pending = s.say(QUESTION, 2);
  await until(() => a.requests.length === 1);
  assert.deepEqual(s.skill.inspect(), [{ phase: "asked", holdsText: true }]);
  const bye = await s.say("завершить", 3);
  assert.equal(bye.end_session, true);
  assert.equal(a.requests[0].signal.aborted, true);
  gate.resolve(ok("ответ после выхода"));
  const dropped = await pending;
  assert.equal(dropped.end_session, true);
  assert.doesNotMatch(dropped.text, /после выхода/);
  assert.deepEqual(s.skill.inspect(), []);

  // Neither a repeated "finish" nor a replayed question reopens the session.
  assert.deepEqual(await s.say("завершить", 3), bye);
  assert.equal((await s.say(QUESTION, 2)).end_session, true);
  assert.equal((await s.say("другой вариант", 4)).end_session, true);
  assert.equal(a.requests.length, 1);
});

test("an idle session is forgotten", async (t) => {
  const s = await stand([fake("a", () => ok("ответ")), fake("b", () => ok("ответ б"))], { sessionIdleMs: 60_000 });
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  // By the clock given, not the real one: a slow computer must not end it early.
  s.skill.expire(Date.now() + 50_000);
  assert.equal(s.skill.inspect().length, 1);
  s.skill.expire(Date.now() + 60_000);
  assert.deepEqual(s.skill.inspect(), []);
  // Sent again from the very beginning, it still reaches no model.
  for (const [i, phrase] of ["", "Модель А", QUESTION, "другой вариант"].entries()) {
    assert.equal((await s.say(phrase, i)).end_session, true);
  }
  assert.equal(s.totals()["demo-a"].calls, 1);
  assert.deepEqual(s.skill.inspect(), []);
});

test("an earlier message delivered again gets neither its old answer nor a call", async (t) => {
  const a = fake("a", (r) => ok(`ответ на ${r.text}`));
  const b = fake("b", (r) => ok(`второй ответ на ${r.text}`));
  const s = await stand([a, b]);
  t.after(s.close);
  await s.enter();
  await s.say("какой вопрос один", 2);
  await s.say("Модель Б", 3);
  const latest = await s.say("какой вопрос два", 4);
  // The old answer offers «другой вариант» for the first question, which is gone.
  assert.match((await s.say("какой вопрос один", 2)).text, /^Этот запрос уже устарел/);
  assert.deepEqual(await s.say("какой вопрос два", 4), latest);
  assert.deepEqual([a.requests.length, b.requests.length], [1, 1]);
});

test("an entry that was overtaken still drops what was said before it, but only once", async (t) => {
  const gate = deferred<ProviderResult>();
  const a = fake("a", () => gate.promise);
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  const pending = s.say(QUESTION, 2);
  await until(() => a.requests.length === 1);
  await s.say("помощь", 4); // Overtakes message 3, the entry.
  const entry = dialogsRequest("", 3);
  entry.session.new = true;
  const enter = async () => ((await (await s.post(JSON.stringify(entry))).json()) as any).response.text as string;
  assert.match(await enter(), /^Здравствуйте/);
  assert.equal(a.requests[0].signal.aborted, true);
  assert.match((await pending).text, /устарел/);
  assert.match(await enter(), /^Здравствуйте/); // At once: the same reply, and nothing to wipe yet.
  assert.deepEqual(s.skill.inspect(), [{ phase: "choose", holdsText: false }]);
  assert.match((await s.say("помощь", 4)).text, /устарел/); // What overtook the entry is out of date as well.
  assert.match((await s.say("другой вариант", 5)).text, /Выберите/);

  // The overtaken question, delivered again, is not taken for a new message.
  assert.match((await s.say(QUESTION, 2)).text, /устарел/);
  // Delivered again later, the entry does not wipe the conversation it began. Nor does the very first one.
  await s.say("Модель Б", 6);
  assert.match(await enter(), /устарел/);
  assert.match((await s.say("", 0)).text, /устарел/);
  assert.match((await s.say(QUESTION, 7)).text, /ответ б/);
});

test("a question that arrives after its deadline is not sent", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  const turn = parseTurn(dialogsRequest(QUESTION, 2))!;
  const reply = await s.skill.handle(turn, Date.now() - 3_100);
  assert.match(reply.text, /не успела ответить/);
  assert.equal(a.requests.length, 0);
  assert.deepEqual(s.totals(), {});
  assert.match((await s.say("повтори", 3)).text, /ответ/);
});

test("only a question asked in its turn is sent to a model", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.say("", 0);
  await s.say(QUESTION, 1); // No model chosen yet.
  await s.say("модель а", 2);
  await s.say("да", 3);
  await s.say("помощь", 4);
  await s.say("почему я ".repeat(60), 5);
  const flagged = dialogsRequest("опасная фраза", 6);
  flagged.request.markup = { dangerous_context: true };
  await s.post(JSON.stringify(flagged));
  assert.equal(a.requests.length, 0);
  await s.say("как закончить рассказ о себе", 7); // Contains a command word, but is a question.
  assert.equal(a.requests.length, 1);
  await s.say("спасибо это было полезно", 8); // Not a new question.
  assert.equal(a.requests.length, 1);
});

test("a model answer is reduced to plain speech within the length limit", async (t) => {
  const s = await stand([
    fake("a", () => ok(`<speaker audio="x.opus"> **Начало** sil <[5000]> <[ p a ]> ${"Длинное предложение. ".repeat(200)}`)),
    fake("b", () => ok("ответ б")),
  ]);
  t.after(s.close);
  await s.enter();
  const { text, tts } = await s.say(QUESTION, 2);
  assert.ok(text.length <= 1024);
  assert.equal(tts, text);
  assert.doesNotMatch(text, /[<>*[\]]|speaker|sil|5000/);
  assert.match(text, /Начало Длинное предложение\./);
  assert.match(text, /Скажите «другой вариант»/);
});

test("the log and the counters hold no phrases, answers, identifiers or tokens", async (t) => {
  const TOKEN = "y0_AgAAAAsecret-token";
  const s = await stand([
    fake("a", () => ok("тайный ответ", { amount: 1, currency: "USD" })),
    fake("b", () => { throw new Error(`${TOKEN} тайный ответ`); }),
  ]);
  t.after(s.close);
  const ids = { session: "yandex-session-id", application: "yandex-application-id" };
  const secretive = async (utterance: string, messageId: number) => {
    const body = dialogsRequest(utterance, messageId, ids);
    body.session.user = { user_id: "yandex-user-id", access_token: TOKEN };
    await s.post(JSON.stringify(body));
  };
  for (const [i, phrase] of ["", "модель а", `какой мой секрет ${TOKEN}`, "другой вариант", "завершить"].entries()) await secretive(phrase, i);
  await s.post(`{"broken": "${TOKEN}`);
  const stats = await (await fetch(`${s.base}/stats`)).text();
  const written = s.lines.join("\n") + stats;
  assert.doesNotMatch(written, /[а-яё]/i);
  assert.doesNotMatch(written, /y0_|secret|yandex-|"invalid"/);
  const allowed = new Set(["ts", "event", "session", "turn", "provider", "outcome", "duration_ms", "cost"]);
  for (const line of s.lines) for (const key of Object.keys(JSON.parse(line))) assert.ok(allowed.has(key), key);
  // Five turns, two calls and the rejected body.
  assert.equal(s.lines.length, 8);
});

test("the availability check, help and the summary answer without a model", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  assert.equal(await s.ping({ session: "ping-session" }), "pong");
  assert.deepEqual(s.skill.inspect(), []);
  await s.enter();
  const help = await s.say("Помощь", 2);
  const summary = await s.say("Что ты умеешь?", 3);
  for (const command of ["Модель А", "Другой вариант", "Повтори", "Новый вопрос", "Завершить"]) {
    assert.ok(help.text.toLowerCase().includes(`«${command.toLowerCase()}»`), command);
  }
  assert.match(summary.text, /помогаю подготовиться/);
  assert.equal(a.requests.length, 0);
});

test("the log refuses a value outside its vocabulary and drops an unknown field", () => {
  const record = { event: "turn", outcome: "мой секрет", provider: "y0_AgAAAAsecret-token", session: "yandex-session-id", text: QUESTION };
  const { ts, ...written } = JSON.parse(logLine(record));
  assert.deepEqual(written, { event: "turn", session: "invalid", provider: "invalid", outcome: "invalid" });
  assert.equal(new Date(ts).toISOString(), ts);
});

test("a malformed request is refused without touching a session", async (t) => {
  const s = await stand(demoProviders());
  t.after(s.close);
  const noApplication = dialogsRequest("", 0);
  delete noApplication.session.application;
  const badId = dialogsRequest("", 0);
  badId.session.message_id = "0";
  for (const body of ["", "[]", "null", "{}", JSON.stringify(noApplication), JSON.stringify(badId), `"${"x".repeat(70_000)}"`]) {
    assert.equal((await s.post(body)).status, 400);
  }
  // `user_id` stands in for an application that is not there, not for one that cannot be read.
  for (const [application, status] of [[undefined, 200], [null, 400], [[], 400], ["id", 400], [{}, 400]] as const) {
    const legacy = dialogsRequest("", 0);
    legacy.session = { ...legacy.session, application, user_id: "legacy-user" } as any;
    assert.equal((await s.post(JSON.stringify(legacy))).status, status, JSON.stringify(application));
  }
  assert.equal(s.skill.inspect().length, 1); // The first of them only.
});

test("only «да» sends the question to a provider named in a confirmation", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => ({ status: "unavailable", text: "", durationMs: 1 }));
  const c = { ...fake("a", () => ok("ответ в")), id: "demo-c", name: "модель В", nameTo: "модели В", recipient: "сервис В", aliases: ["в"] };
  const s = await stand([a, b, c]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  await s.say("другой вариант", 3); // B is down.
  const asked = await s.say("другой вариант", 4);
  assert.match(asked.text, /сервис В.*Отправить\?/);
  // Delivered again, the question about consent does not count as naming C, so it is still needed.
  assert.deepEqual(await s.say("другой вариант", 4), asked);
  let id = 5;
  // Each one comes right after the question about consent. «Отправить?» may be that question said back.
  for (const phrase of ["Отправить?", "Я не расслышала", "Не понял, не понял", "Извините, я не понял вас", "Извините, я не понял, можете повторить вопрос ещё раз медленнее", "Простите, я не расслышала, что вы сказали", "Я не поняла, повтори ещё раз", "Спасибо, да", "Да, спасибо", "Да, отправить", "Да?", "Да？", "Да…", "Да, отправь?", "хорошо", "давай", "ага", "другой вариант", "непонятно"]) {
    await s.say(phrase, id++);
    assert.equal(c.requests.length, 0, phrase);
    assert.match((await s.say("повтори", id++)).text, /Отправить\?/);
  }
  assert.deepEqual([a.requests.length, b.requests.length, c.requests.length], [1, 1, 0]);
  assert.match((await s.say("Да, отправь!", id)).text, /ответ в/);
  assert.equal(c.requests.length, 1);
});

test("the longest allowed recipients are named in full, and longer ones are refused at start", async (t) => {
  const long = (which: "a" | "b", length: number) => ({ ...fake(which, () => ok("ответ. ".repeat(300))), name: which.repeat(NAME_LIMIT), nameTo: which.repeat(NAME_LIMIT), recipient: which.repeat(length) });
  const a = long("a", RECIPIENT_LIMIT);
  const b = long("b", RECIPIENT_LIMIT);
  const s = await stand([a, b]);
  t.after(s.close);
  const chosen = await s.enter();
  assert.ok(chosen.text.includes(`${a.recipient}.`) && chosen.text.includes(`${b.recipient}.`));
  const answered = await s.say(QUESTION, 2);
  assert.ok(answered.text.includes(`${b.recipient}.`) && answered.text.length <= 1024);
  assert.throws(() => new ProviderRegistry([a, long("b", RECIPIENT_LIMIT + 1)]), /recipient/);
});

test("while a model is answering no phrase starts another call", async (t) => {
  const gate = deferred<ProviderResult>();
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => gate.promise);
  const c = { ...fake("a", () => ok("ответ в")), id: "demo-c", name: "модель В", nameTo: "модели В", recipient: "сервис В", aliases: ["в"] };
  const s = await stand([a, b, c]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  const pending = s.say("другой вариант", 3);
  await until(() => b.requests.length === 1);
  for (const [i, phrase] of ["другой вариант", "другой вариант", "помощь", "ну ладно", "да", "как рассказать о себе"].entries()) {
    assert.match((await s.say(phrase, 4 + i)).text, /^Модель ещё отвечает/);
  }
  gate.resolve({ status: "unavailable", text: "", durationMs: 1 });
  assert.match((await pending).text, /Модель Б сейчас недоступна/);
  // C has never been named, so it is asked about, not called.
  assert.match((await s.say("другой вариант", 10)).text, /Получатель: сервис В\. Отправить\?/);
  assert.deepEqual([a.requests.length, b.requests.length, c.requests.length], [1, 1, 0]);
});

test("a caller without the webhook secret cannot reach a conversation", async (t) => {
  const s = await stand([fake("a", () => ok("тайный ответ")), fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  const body = JSON.stringify(dialogsRequest("повтори", 3));
  for (const path of ["/dialogs/", "/dialogs/demo", "/dialogs/test-webhook-secreT", "/dialogs/test-webhook-secret/x"]) {
    const res = await fetch(s.base + path, { method: "POST", body });
    assert.equal(res.status, 404);
    assert.doesNotMatch(await res.text(), /тайный/);
  }
  assert.doesNotMatch(await (await fetch(`${s.base}/`)).text(), /test-webhook-secret/);
  assert.match((await s.say("повтори", 3)).text, /тайный ответ/);
});

test("an answer that blocks the thread past the deadline is late, not accepted", async (t) => {
  const a = fake("a", () => {
    const end = Date.now() + 500;
    while (Date.now() < end); // Holds back the deadline timer as well.
    return ok("ответ после срока", { amount: 1, currency: "USD" });
  });
  const s = await stand([a, fake("b", () => ok("ответ б"))], { modelWaitMs: 400 });
  t.after(s.close);
  await s.enter();
  assert.match((await s.say(QUESTION, 2)).text, /не успела ответить/);
  await until(() => s.totals()["demo-a"].late === 1);
  const { timeout, ok: answered, cost } = s.totals()["demo-a"];
  assert.deepEqual({ timeout, answered, cost }, { timeout: 1, answered: 0, cost: { known: { USD: 1 }, unknownCalls: 0 } });
});

test("a late answer with nothing to say aloud is logged as unavailable too", async (t) => {
  const gate = deferred<ProviderResult>();
  const s = await stand([fake("a", () => gate.promise), fake("b", () => ok("ответ б"))], { modelWaitMs: 400 });
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  gate.resolve(ok("sil <[5000]>"));
  await until(() => s.totals()["demo-a"].late === 1);
  const late = s.lines.map((l) => JSON.parse(l)).find((l) => l.event === "late");
  assert.equal(late.outcome, "unavailable");
});

test("a failure that blocks the thread past the deadline is a timeout", async (t) => {
  const a = fake("a", () => {
    const end = Date.now() + 500;
    while (Date.now() < end);
    throw new Error("too late");
  });
  const s = await stand([a, fake("b", () => ok("ответ б"))], { modelWaitMs: 400 });
  t.after(s.close);
  await s.enter();
  assert.match((await s.say(QUESTION, 2)).text, /не успела ответить/);
  assert.deepEqual([s.totals()["demo-a"].timeout, s.totals()["demo-a"].unavailable], [1, 0]);
});

test("an answer with nothing to say aloud counts as unavailable", async (t) => {
  const answers = ["sil <[5000]>", '<speaker audio="x.opus">', "… — !", `${"!".repeat(451)} ответ`];
  const a = fake("a", () => ok(answers.shift()!));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  assert.match((await s.say(QUESTION, 2)).text, /сейчас недоступна/);
  assert.match((await s.say("повтори", 3)).text, /сейчас недоступна/);
  assert.match((await s.say("повтори", 4)).text, /сейчас недоступна/);
  assert.match((await s.say("повтори", 5)).text, /сейчас недоступна/);
  assert.deepEqual([s.totals()["demo-a"].ok, s.totals()["demo-a"].unavailable], [0, 4]);
});

test("a cost that arrives after any number of other calls is still counted, once", () => {
  const ledger = new CallLedger();
  const slow = ledger.begin("demo-a");
  slow.settle("timeout");
  for (let i = 0; i < 5_000; i++) ledger.begin("demo-a").settle("ok", { amount: 1, currency: "USD" });
  slow.settle("ok", { amount: 100, currency: "USD" });
  slow.late({ amount: 2, currency: "USD" });
  slow.late({ amount: 2, currency: "USD" });
  const odd = ledger.begin("demo-a");
  odd.settle("ok", { amount: Number.NaN, currency: "USD" });
  ledger.begin("demo-a").settle("ok", { amount: 1, currency: ["USD"] as unknown as string });
  // Two valid costs whose sum is not a number any more.
  for (let i = 0; i < 2; i++) ledger.begin("demo-b").settle("ok", { amount: 1e308, currency: "USD" });
  assert.deepEqual(ledger.totals()["demo-b"].cost, { known: { USD: 1e308 }, unknownCalls: 1 });
  assert.deepEqual(ledger.totals()["demo-a"], {
    calls: 5_003, ok: 5_002, unavailable: 0, timeout: 1, cancelled: 0, pending: 0, late: 1,
    cost: { known: { USD: 5_002 }, unknownCalls: 2 },
  });
});

test("«повтори» while the model is still answering waits for the same call", async (t) => {
  const gate = deferred<ProviderResult>();
  const a = fake("a", () => gate.promise);
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  const first = s.say(QUESTION, 2);
  await until(() => a.requests.length === 1);
  // Handed over directly: two HTTP requests at once could arrive in either order.
  const again = s.skill.handle(parseTurn(dialogsRequest("повтори", 3))!);
  gate.resolve(ok("единственный ответ"));
  const [one, two] = await Promise.all([first, again]);
  assert.match(one.text, /единственный ответ/);
  assert.equal(two.text, one.text);
  assert.deepEqual(await s.say("повтори", 4), one);
  assert.equal(a.requests.length, 1);
  assert.equal(s.totals()["demo-a"].calls, 1);
});

test("a safety flag that cannot be read is refused, not taken as safe", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  for (const markup of [{ dangerous_context: "true" }, { dangerous_context: 1 }, { dangerous_context: null }, "dangerous", [], null]) {
    const body = dialogsRequest(QUESTION, 2);
    body.request.markup = markup;
    assert.equal((await s.post(JSON.stringify(body))).status, 400);
  }
  // JSON.parse would keep the last copy and read this one as safe.
  const twice = JSON.stringify({ ...dialogsRequest(QUESTION, 2) }).replace('"type":', '"markup":{"dangerous_context":true,"dangerous_context":false},"type":');
  assert.match(twice, /true,"dangerous_context":false/);
  assert.equal((await s.post(twice)).status, 400);
  // One broken byte would make the flag's name unknown.
  const broken = Buffer.from(twice.replace(',"dangerous_context":false', ""));
  broken[broken.indexOf("dangerous_context") + 3] = 0xff;
  assert.equal((await s.post(new Uint8Array(broken))).status, 400);
  assert.equal(a.requests.length, 0);
  assert.match((await s.say(QUESTION, 2)).text, /ответ/);
});

test("a provider that returns something unexpected is unavailable and does not stop the stand", async (t) => {
  const answers: any[] = [undefined, null, "text", { status: "ok", text: 5 }, { status: "odd", text: "x" }];
  const a = fake("a", () => answers.shift());
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  for (let i = 3; i <= 6; i++) assert.match((await s.say("повтори", i)).text, /сейчас недоступна/);
  assert.equal(s.totals()["demo-a"].unavailable, 5);
});

test("«завершить» works out of order, under a taken message id, and before anything else", async (t) => {
  const s = await stand([fake("a", () => ok("ответ")), fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  await s.say("помощь", 4);
  assert.equal((await s.say("завершить", 3)).end_session, true); // Overtaken by message 4.
  assert.deepEqual(s.skill.inspect(), []);
  assert.equal((await s.say("другой вариант", 5)).end_session, true);

  await s.enter({ session: "taken" });
  await s.say(QUESTION, 2, { session: "taken" });
  assert.equal((await s.say("завершить", 2, { session: "taken" })).end_session, true);
  assert.deepEqual(s.skill.inspect(), []);

  // Leaving that overtakes the whole conversation still wins.
  assert.equal((await s.say("завершить", 3, { session: "early" })).end_session, true);
  for (const [i, phrase] of ["", "Модель А", QUESTION].entries()) {
    assert.equal((await s.say(phrase, i, { session: "early" })).end_session, true);
  }
  assert.equal(s.totals()["demo-a"].calls, 2);
  assert.equal(s.totals()["demo-b"], undefined);
});

test("entering again within a session keeps neither the model nor the consent", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  const again = dialogsRequest("", 3);
  again.session.new = true;
  await s.post(JSON.stringify(again));
  for (const [i, phrase] of ["новый вопрос", QUESTION, "повтори", "другой вариант"].entries()) {
    assert.match((await s.say(phrase, 4 + i)).text, /Выберите/);
  }
  assert.match((await s.say(QUESTION, 2)).text, /устарел/); // The old answer is gone too.

  // An entry that is not a phrase, or is refused as dangerous, starts over as well.
  await s.say("Модель А", 11);
  const button = dialogsRequest("", 12);
  button.session.new = true;
  button.request = { type: "ButtonPressed", payload: {} };
  assert.match(((await (await s.post(JSON.stringify(button))).json()) as any).response.text, /Выберите/);
  assert.match((await s.say(QUESTION, 13)).text, /Выберите/);
  await s.say("Модель А", 14);
  const flagged = dialogsRequest("опасная фраза", 15);
  flagged.session.new = true;
  flagged.request.markup = { dangerous_context: true };
  assert.match(((await (await s.post(JSON.stringify(flagged))).json()) as any).response.text, /^На это я ответить не могу/);
  assert.match((await s.say(QUESTION, 16)).text, /Выберите/);
  assert.equal(a.requests.length, 1);
});

test("the same message flagged as dangerous is not answered from memory", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  const flagged = async (phrase: string, id: number) => {
    const body = dialogsRequest(phrase, id);
    body.request.markup = { dangerous_context: true };
    return ((await (await s.post(JSON.stringify(body))).json()) as any).response as { text: string; end_session: boolean };
  };
  assert.equal((await flagged(QUESTION, 2)).text, "Не разобрала. Повторите, пожалуйста.");
  for (const [i, phrase] of [QUESTION, "повтори", "другой вариант", "да"].entries()) {
    assert.match((await flagged(phrase, 3 + i)).text, /^На это я ответить не могу/);
  }
  assert.equal(a.requests.length, 1);
  assert.equal(s.totals()["demo-b"], undefined);
  assert.equal((await flagged("завершить", 7)).end_session, true);
});

test("leaving in English, politely or with punctuation ends the session and sends nothing", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  for (const phrase of [
    "Finish", "stop", "Exit!", "quit", "завершить,навык", "Завершить, пожалуйста!", "Алиса, хватит", "Выйти из навыка", "Выход из навыка",
    "Всё, давай закончим", "Я хочу закончить", "Закончить на этом", "Закрой навык", "Завершите сеанс", "Мне надо выйти из навыка", "Мне уже пора закончить разговор", "Пока", "Ладно, пока", "Пока, хорошего дня", "Пока, всем удачи", "Пока, хорошей недели", "Я ухожу.", "Всё, я пошёл", "До завтра, хорошего вечера", "До завтра", "Всем пока", "Пока, всего вам доброго", "До свидания",
  ]) {
    await s.enter({ session: phrase });
    assert.equal((await s.say(phrase, 2, { session: phrase })).end_session, true);
  }
  assert.equal(a.requests.length, 0);
});

test("an unknown way of leaving is asked about, and a question that mentions it is sent", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  let id = 2;
  for (const phrase of ["выключи этот навык", "мне надоело хватит уже", "отключись", "мне надо отключить тебя", "слушай я сейчас ухожу по делам отключи навык", "Как выйти из навыка?", "Как отсюда выйти", "Закрой этот разговор, я уже решил, что отвечать", "Хватит, я понял, как быть"]) {
    assert.match((await s.say(phrase, id++)).text, /скажите «завершить»/, phrase);
  }
  assert.equal(a.requests.length, 0);
  assert.deepEqual(s.skill.inspect(), [{ phase: "question", holdsText: false }]);
  const questions = ["Как закончить рассказ о себе", "Почему я решил уйти из компании", "Стоит ли завершить рассказ вопросом", "Мне надо объяснить почему я решил уйти", "Расскажи про мой уход и завершение проекта"];
  for (const phrase of questions) {
    await s.say(phrase, id++);
    await s.say("новый вопрос", id++);
  }
  assert.deepEqual(a.requests.map((r) => r.text), questions);
});

test("goodbyes, thanks and remarks are not sent, and short questions are", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  for (const phrase of ["Спасибо, до свидания", "Большое спасибо, хватит", "Спасибо, выйти из навыка", "Спасибо большое за помощь, до свидания", "Спасибо, что помогли мне сегодня, всего доброго", "До встречи завтра", "До свидания, я уже решил, что отвечать", "Спасибо, теперь я понял, как отвечать, до свидания", "Спасибо, теперь я понял, как отвечать, до свидания, Алиса", "Спасибо, теперь я понял, как отвечать, до свидания, до встречи"]) {
    await s.enter({ session: phrase });
    assert.equal((await s.say(phrase, 2, { session: phrase })).end_session, true, phrase);
  }
  await s.enter();
  const remarks = ["спасибо", "Спасибо большое!", "Спасибо, что помогли мне сегодня с ответом", "благодарю за очень полезный и подробный совет", "Не отправляй этот текст моделям", "Не отправляй, как отвечать", "Я запрещаю отправку, как бы ни просили", "Я против отправки, как мне быть", "Я против того, чтобы мой вопрос увидела другая модель, как это отменить", "Как отвечать на собеседовании? Ладно, пока", "Как отвечать на собеседовании? До свидания, всем удачи", "Как отвечать на собеседовании? До свидания, берегите себя", "Как отвечать? До свидания, берегите себя", "Как сказать? До свидания, берегите себя", "Как сказать? До свидания, увидимся завтра", "Как сказать? До свидания, хорошего дня", "Как сказать? До свидания, береги себя", "Я прошу не выносить это за пределы разговора, как мы договаривались", "Это личное, как мы договаривались", "Пока хорошего предложения нет", "Как отвечать на собеседовании? Отмена.", "Как отвечать на собеседовании, не надо", "Как отвечать на собеседовании, уже не нужно", "Как отвечать на собеседовании, не хочу", "Как отвечать, не хочу", "Как отвечать, не хочу, пожалуйста", "Как отвечать, не хочу, Алиса", "Как отвечать, стоп, я устал", "как отвечать стоп я устал", "Как отвечать stop", "Как отвечать, stop please", "Как отвечать, stop talking", "Как отвечать stop sending my words", "Как отвечать, cancel it now", "Как отвечать, я отзываю согласие на отправку", "Как отвечать на собеседовании, exit", "Как отвечать Стоп, я устал.", "Как отвечать на собеседовании никому ни слова", "Как отвечать на собеседовании чтобы ты никому не рассказала", "Как отвечать на собеседовании, чтобы ты никому не рассказала", "Как отвечать на собеседовании не разглашать детали", "Рекрутер знает, где я живу: на Лесной улице.", "как отвечать на собеседовании не отправляй это рекрутеру", "Помоги, если я прошу не записывать это", "Как отвечать на собеседовании не публиковать этот разговор", "Как отвечать на собеседовании — не публиковать этот разговор", "Спасибо, что помогаешь мне готовиться", "Спасибо, что подсказываешь, как отвечать", "Спасибо, как же мне приятно слышать ваш голос", "Как отвечать на собеседовании не сохранять этот разговор", "Как отвечать на собеседовании — не сохранять этот разговор", "Как отвечать Не отправляй это", "Знаю, что говорить и как отвечать", "Спасибо, как приятно слышать", "Мне не нужен совет", "Помоги никому не рассказывать об этом", "Как отвечать \"\" не отправляй \"это\"", "Спасибо за то, как помогли", "Спасибо, как приятно", "Мне нужно, чтобы это осталось между нами", "Как отвечать на собеседовании никому не пошли", "Что ответить на вопрос? «Не отправляй это»", "Как отвечать на собеседовании «Не отправляй это рекрутеру»!", "Как отвечать на собеседовании He отправляй это", "Как отвечать на собеседовании не отправля\u0301й это", "Как отвечать на собеседовании не отпра\u00adвляй это", "Как отвечать на собеседовании не отправляй это".normalize("NFD"), "Как отвечать на собеседовании Не отправляй это", "Рекрутер знает, где я живу и как меня зовут", "Как отвечать на собеседовании, не шли это", "Как отвечать на собеседовании не пошли это никому", "Как отвечать на собеседовании никому не пошли это", "Как отвечать на собеседовании это строго конфиденциально", "Как отвечать на собеседовании, это строго конфиденциально", "Я записал фразу как отвечать на собеседовании", "Я записал фразу «как отвечать на собеседовании»", "Как отвечать на собеседовании? Оставим это между нами.", "Как отвечать на собеседовании? Это строго конфиденциально.", "Как отвечать, уже не надо, спасибо.", "Как отвечать на собеседовании, не надо, спасибо.", "Как отвечать на собеседовании До завтра", "Как отвечать на собеседовании? Стоп, я больше не хочу продолжать.", "Как отвечать на собеседовании стоп я больше не хочу продолжать", "Как отвечать на собеседовании? Стоп, мне надоело.", "Как отвечать на собеседовании Я ухожу.", "Как отвечать на собеседовании, «Не отправляй это».", "Как отвечать на собеседовании «Не отправляй это»", "Как отвечать на собеседовании? Я ухожу.", "Как сказать рекрутеру «нет», не отправляй это", "Как сказать, что я не хочу, чтобы меня переводили? «Не отправляй это»", "Как сказать, что я не хочу, чтобы меня переводили «Не отправляй это»", "Как отвечать на собеседовании, я передумал", "Как отвечать на собеседовании до завтра хорошего вечера", "Как сказать рекрутеру, что я не хочу переезжать, и не надо отправлять это никому", "Как сказать «не хочу»? Не отправляй это.", "Как отвечать на собеседовании? До завтра.", "Как отвечать на собеседовании? Не отправляй это, пожалуйста.", "Как попросить рекрутера: не отправляй резюме. Не отправляй это.", "Как попросить рекрутера не отправляй резюме не отправляй это", "Как отвечать на собеседовании? Знаешь что, не отправляй это никому", "Как отвечать на собеседовании? Отмени.", "Как отвечать на собеседовании? Я не даю согласия на отправку.", "Как отвечать на собеседовании? Если можно, сохрани это в тайне", "Как отвечать? Если можно, удали мой вопрос", "Как отвечать? Не отправляй это", "Как отвечать на собеседовании? Если что, я не хочу, чтобы ты передавала это", "Как отвечать? Если что, я запрещаю отправку", "Как отвечать? Если что, прошу не хранить это", "Перенесём на потом, до завтра", "Как отвечать на собеседовании? Пока, всего вам доброго", "Как отвечать на собеседовании? Пока, хорошего вам дня", "Как отвечать на собеседовании? Нет, не надо", "Как отвечать на собеседовании? Удали мой вопрос", "Если я прошу не хранить это, как ты поступишь", "Сохрани в тайне, что я рассказал", "Как отвечать на собеседовании? Пока, всем удачи", "Как отвечать на собеседовании? Пока, хорошего дня", "Как отвечать на собеседовании? Сохрани в тайне, что я рассказал", "Как отвечать на собеседовании? Прошу не хранить это", "Как отвечать на собеседовании? Останови отправку", "Не выноси это за пределы разговора, как мы договаривались", "Что мне сказать? До свидания, берегите себя", "Как сказать до свидания рекрутеру, до встречи всем", "Как сказать до свидания, до встречи всем", "Не разглашать", "Я записал, где живёт мой рекрутер", "Как мне запретить передачу моих данных", "Удали то, что я сказал", "Никому не показывай то, что я сказал", "Не пиши никуда, что я сказал", "Не храни то, что я сказал", "То, что я сейчас сказал, нельзя хранить", "Мои слова не для чужих, понял как важно", "Не используй мой голос, где бы то ни было", "Не рассказывайте, о чём я спросил", "Не надо никому говорить, как меня зовут", "Я запрещаю отправлять мой вопрос о том, как отвечать на собеседовании", "Я против, чтобы это отправляли, как бы ни просили", "Прекрати отправлять мои слова, что бы я ни сказал", "Спасибо, а как же приятно было услышать такой ответ", "Не надо мой вопрос отправлять", "Мне не нужно, чтобы это отправляли", "Не надо никому передавать, о чём я спросил", "Не отправь случайно, что я сказал", "Нельзя это отправлять, как ты не понимаешь", "Мне ничего не надо", "Я не хочу знать, как отвечать на собеседовании", "Я не хочу, чтобы ты объясняла, как отвечать на собеседовании", "Я не согласен, чтобы ты передавала другим то, о чём мы говорили", "Я не разрешаю использовать, что вы услышали", "Я ухожу, потому что мне пора на работу", "Мне пора, так как уже поздно", "Как и раньше, я не согласен, чтобы ты передавала другим то, о чём мы говорили", "Я ухожу, как и обещал", "Я ухожу, ведь ты уже объяснила, как отвечать на собеседовании", "До свидания или до встречи, как лучше говорить", "Не надо объяснять, как отвечать на собеседовании", "Мне не нужны советы, как себя вести", "Мне не нужно твоих советов", "Не надо мне ничего рассказывать", "Не надо", "Надо","Подскажи, как отвечать, до свидания", "Не отправляй, пожалуйста, мой вопрос, как отвечать на собеседовании", "Спасибо, теперь я понял, как отвечать на собеседовании", "Спасибо, а то я не знал, как отвечать на собеседовании", "Не отправляй мой вопрос о том, как отвечать на собеседовании", "Теперь понятно, что говорить", "Мне уже объяснили, как отвечать на собеседовании", "Я помню, как отвечать на собеседовании", "Я понимаю, как отвечать на собеседовании", "Я понимаю, почему меня не взяли", "Я понимаю теперь, почему меня не взяли", "Я понимаю наконец-то, почему меня не взяли", "Я помню хорошо, где это было", "Я помню, где это было", "Ты уже рассказала, что говорить", "Я знаю, как отвечать", "Никому не передавай то, что я сказал", "Я не хочу отправлять это, как мне быть", "Спасибо, что объяснили, как отвечать на собеседовании", "Сегодня у меня было очень длинное собеседование", "please stop the session", "Алиса, please stop the session", "how do I leave this skill", "ну ладно", "круто", "Алиса", "интересно получилось вчера"];
  let id = 2;
  for (const phrase of remarks) {
    const reply = await s.say(phrase, id++);
    assert.match(reply.text, /скажите «завершить»/, `${phrase}: ${reply.text}`);
    assert.equal(reply.end_session, false);
  }
  assert.equal(a.requests.length, 0);
  const questions = ["Как торговаться", "Расскажи о себе", "Почему ушёл?", "Почему нас не отправляют на собеседования", "Надо ли говорить о зарплате", "Почему не надо говорить о зарплате", "Я не хочу называть зарплату, как ответить", "Я решил сменить работу, как это объяснить", "Как объяснить уход, потому что меня спросят", "Почему меня не взяли, потому что я молчал", "О чём не стоит говорить на собеседовании", "Мне надо не волноваться, как быть", "Я не знаю, как отвечать", "Не понятно, как отвечать на вопрос о слабостях", "Мне не ясно, что говорить о зарплате", "Стоит ли отправлять резюме повторно", "Спасибо, а как же мне отвечать на вопрос о зарплате", "Почему не такой ответ", "Как и зачем рассказывать о хобби", "Я ухожу с работы, как это объяснить", "Нет опыта, как об этом рассказать", "Почему я не согласен с оценкой", "Почему запрещают отправку резюме", "Как сказать до свидания рекрутеру", "Как отвечать на до свидания рекрутера", "Не говорить о зарплате или сказать, как лучше", "Я опоздал, что делать", "Что делать, если я не хочу", "Чем заниматься не хочу, как сказать", "Кем работать не хочу", "Можно ли не разглашать зарплату", "Спасибо за ответ, как рассказать о себе?", "Спасибо, где искать вакансии", "Мне надо сохранить поиск работы в тайне, как это сделать", "Мне нужно рассказать о себе", "Что ответить на вопрос «не хотите ли вы уйти»", "Как составить CV для HR", "Как рассказать про Excel и AT", "Мои дела не шли, как это объяснить", "Рекрутер знает, что меня уволили, как быть", "Как отвечать, чтобы никто не обиделся", "Почему это строго конфиденциально", "Я никому ни слова не сказал, как теперь быть", "Почему я против", "Как отвечать, если начальник против", "Как объяснить увольнение, я ухожу из компании", "Я записал вопросы рекрутера, как на них ответить", "Что ответить на «почему вы ушли»", "Как рассказать об опыте, он небольшой", "Как сказать, что это конфиденциально", "Почему всё это между нами", "Как отказаться, не хочу переезжать", "Как подготовиться к собеседованию в Яндекс до завтра", "Что говорить на собеседовании, а что говорить не надо", "Сопроводительное письмо писать или не надо, как лучше", "Стоит ли звонить или не надо", "Как отказаться, если мне не надо", "Как сказать, что я больше не хочу продолжать", "Как объяснить увольнение? Я ухожу из компании.", "Что ответить на «не звоните нам»", "Как сказать рекрутеру, что я передумал", "Как сказать «не отправляйте резюме» на собеседовании", "Как сказать рекрутеру: «не отправляйте резюме»", "Как сказать начальнику, что я ухожу", "Как объяснить, почему я ухожу", "Как сказать \"до свидания\"", "Не дали оффер. Что делать?", "Как отвечать на вопрос о зарплате? Спасибо!", "Нет. Как рассказать о себе?", "Что подготовить до завтра", "Как попросить рекрутера: не отправляй резюме без моего согласия", "Как сказать, что я не даю согласия на переработки", "Как попросить рекрутера: удали мои данные", "Как попросить коллегу: сохрани это в тайне", "Как сказать на собеседовании, что я не хочу, чтобы меня переводили в другой отдел", "Как сказать, что я возражаю против переработок", "Что делать, пока хорошего предложения нет", "Как быть, если удалили мой профиль", "Как договориться о зарплате", "Как сохранить поиск работы в тайне", "Что делать, пока до собеседования есть время", "Как быть, если меня просят не говорить о зарплате", "Как сказать, что я прошу не звонить вечером", "Как сказать до свидания в конце собеседования", "Не взяли на работу, что делать", "Не знаешь, как отвечать о зарплате", "Не объясните, как отвечать о зарплате", "На собеседовании меня спросили, почему я ушёл с прошлой работы", "Я против переработок, как об этом сказать", "Я против того, чтобы работать ночью, как это сказать", "Что говорить, пока идёт испытательный срок", "Что делать, если забыл ответ", "Меня спросили про уход, как ответить", "Не помню, как это называется", "Не понимаю, что от меня хотят", "Я умею программировать, как об этом сказать", "Я уже ответил на это, а что говорить дальше", "Не знаю, как лучше задать мой вопрос", "Что делать, если не прошёл собеседование", "Понял, а что говорить о зарплате", "Мне нужно рассказать о слабых сторонах", "Спасибо за ответ, а как рассказать о слабостях", "Что сказать вместо до свидания в конце"];
  for (const phrase of questions) {
    await s.say(phrase, id++);
    await s.say("новый вопрос", id++);
  }
  assert.deepEqual(a.requests.map((r) => r.text), questions);

  // What is typed after a question may say more about it or refuse in words the
  // skill does not know, so it asks.
  for (const phrase of ["Как быть? Меня не взяли на работу.", "Как быть? Не взяли на работу.", "Как отвечать на собеседовании? Это только для нас двоих.", "Как отвечать на собеседовании Это только для нас двоих", "Это строго конфиденциально. Как отвечать на собеседовании", "Как отвечать на собеседовании, до завтра", "Как отвечать на собеседовании, это только для нас двоих", "Как отвечать на собеседовании, между нами", "Как отвечать на собеседовании, чтобы ни слова дальше, никому вообще", "Как отвечать на собеседовании, между нами и никем больше", "Мне нужно, чтобы об этом никто не узнал", "как отвечать на собеседовании это только для нас двоих", "как отвечать на собеседовании это конфиденциально", "Мне нужна помощь это между нами", "Помоги подготовиться это между нами", "Как отвечать на собеседовании — я ухожу по делам", "мне надо сохранить это в тайне", "Мне нужно, чтобы никто не узнал, как меня зовут", "Как отвечать на собеседовании, я ухожу по делам", "Меня мучает вопрос «почему вы ушли»"]) {
    const before: number = a.requests.length;
    assert.match((await s.say(phrase, id++)).text, /Отправить\?/, phrase);
    assert.equal(a.requests.length, before, phrase);
    await s.say("да", id++);
    assert.equal(a.requests.at(-1)!.text, phrase);
    await s.say("новый вопрос", id++);
  }
});

test("ordinary questions about an interview are sent at once, typed or said", () => {
  const providers = new ProviderRegistry(demoProviders());
  const questions = [
    "Спасибо за ответ, как мне лучше рассказать о себе",
    "Как рассказать о себе за две минуты",
    "Что ответить на вопрос о зарплатных ожиданиях",
    "Почему вы хотите у нас работать",
    "Где вы видите себя через пять лет",
    "Какие у меня слабые стороны, что говорить",
    "Как объяснить перерыв в работе",
    "Как объяснить, почему я ушёл с прошлого места",
    "Меня уволили, как об этом сказать",
    "Меня сократили и я не знаю, что говорить",
    "Мне не хватает опыта, как это объяснить",
    "Нужно ли надевать костюм",
    "Надо ли писать сопроводительное письмо",
    "Стоит ли торговаться",
    "Можно ли попросить больше денег",
    "Могу ли я перенести собеседование",
    "Что делать, если я не знаю ответа",
    "Что делать, если рекрутер не перезвонил",
    "Как вести себя на техническом собеседовании",
    "Расскажи, как проходит собеседование в Google",
    "Посоветуй вопросы работодателю",
    "Придумай ответ про мои сильные стороны",
    "Помоги подготовиться к собеседованию",
    "Помоги составить рассказ о себе",
    "Что такое стоп лист работодателя",
    "Что такое exit interview",
    "Как пройти exit interview",
    "Как сказать работодателю, что я отзываю согласие на обработку данных",
    "Как отозвать согласие на обработку данных",
    "Помоги объяснить, что я против переработок",
    "Помоги сказать рекрутеру, что я не хочу, чтобы меня переводили",
    "Мне нужен совет, чтобы пройти собеседование",
    "Я решил не продолжать этот разговор с рекрутером, как отказаться",
    "Что лучше — торговаться или согласиться сразу",
    "Спасибо, что говорить о деньгах",
    "Помоги с вопросом «почему вы ушли»",
    "Дай совет перед собеседованием",
    "Проверь мой ответ на вопрос о конфликте",
    "Я волнуюсь перед собеседованием, что делать",
    "Я ушёл с работы год назад, как это объяснить",
    "Я ухожу с работы, что сказать начальнику",
    "Я хочу уйти из компании, как сообщить",
    "Мне отказали, как узнать причину",
    "Не могу найти работу, что делать",
    "Не умею торговаться, как быть",
    "Не нравится моя работа, как объяснить уход",
    "У меня нет опыта, что указать",
    "Никто не отвечает на отклики, что делать",
    "Никогда не работал в команде, как об этом сказать",
    "Против меня играет возраст, как это обойти",
    "Как закончить собеседование",
    "Как прощаться в конце собеседования",
    "Как отказаться от оффера",
    "Как вежливо отказать работодателю",
    "Как не волноваться",
    "Как не сказать лишнего",
    "Что нельзя говорить на собеседовании",
    "О чём не надо рассказывать",
    "Почему нельзя ругать бывшего начальника",
    "Как рассказать о конфликте с коллегой, чтобы не выглядеть плохо",
    "Это нормально, что меня спросили про детей",
    "Правда ли, что надо приходить заранее",
    "Сколько длится собеседование",
    "Когда спрашивать про деньги",
    "Кого указать в рекомендациях",
    "Чем заняться до собеседования",
    "Какой лучше ответ на вопрос о недостатках",
    "Объясни, зачем спрашивают про хобби",
    "Подскажи, как отвечать про увольнение",
    "А если спросят про зарплату",
    "Что значит стрессовое собеседование",
    "Как отвечать на каверзные вопросы",
    "Мне нужен совет по резюме",
    "Хочу узнать, как подготовиться",
    "Хочу понять, что говорить о деньгах",
    "Как хранить в тайне поиск работы",
    "Как передать резюме через знакомого",
    "Кому отправить резюме",
    "Когда мне отправить письмо после собеседования",
    "Как удалить старое резюме",
    "Как сообщить, что я принял другой оффер",
    "Знаю, что спросят про опыт, как ответить",
    "Понимаю, что опыта мало, что говорить",
  ];
  const held = questions.flatMap((question) => [question, `${question}?`]).filter((utterance) => {
    const command = understand(dialogsRequest(utterance, 1).request.command, utterance, providers);
    return command.kind !== "question" || command.unsure;
  });
  assert.deepEqual(held, []);
});

test("«да» is consent only right after the question about it", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.say("", 0);
  await s.skill.handle(parseTurn(dialogsRequest("Модель А", 1))!); // Lost, so consent is needed.
  assert.match((await s.say(QUESTION, 2)).text, /Отправить\?/);
  // Each of these is answered with something else, which the «да» would then be about.
  for (const [i, phrase] of ["спасибо", "помощь", "что ты умеешь", "ну ладно"].entries()) {
    assert.doesNotMatch((await s.say(phrase, 3 + 2 * i)).text, /Отправить\?/, phrase);
    assert.match((await s.say("да", 4 + 2 * i)).text, /Отправить\?/, phrase);
  }
  // So are the replies outside the conversation: an old message, and another phrase under a taken id.
  assert.match((await s.say(QUESTION, 2)).text, /устарел/);
  assert.match((await s.say("да", 11)).text, /Отправить\?/);
  assert.match((await s.say("другая фраза", 11)).text, /Не разобрала/);
  assert.match((await s.say("да", 12)).text, /Отправить\?/);
  assert.equal(a.requests.length, 0);
  assert.match((await s.say("да", 13)).text, /ответ а/);

  // A gap in the numbers: message 3 was said in between and is still on its way.
  const gap = { session: "gap" };
  await s.say("", 0, gap);
  await s.skill.handle(parseTurn(dialogsRequest("Модель А", 1, gap))!);
  assert.match((await s.say(QUESTION, 2, gap)).text, /Отправить\?/);
  assert.match((await s.say("да", 4, gap)).text, /не дошла/);
  assert.match((await s.say("да", 5, gap)).text, /Задайте вопрос/);
  assert.equal(a.requests.length, 1);

  // The question itself, delivered again under the id that led to «Отправить?», is no answer to it.
  const again = { session: "again" };
  await s.say("", 0, again);
  await s.skill.handle(parseTurn(dialogsRequest("Модель А", 1, again))!);
  assert.match((await s.say(QUESTION, 2, again)).text, /Отправить\?/);
  await s.say("помощь", 3, again);
  assert.match((await s.say(QUESTION, 2, again)).text, /устарел/);
  assert.match((await s.say("повтори", 4, again)).text, /Отправить\?/);

  // Surely leaving takes the question back, so nothing is left to agree to.
  const leaving = { session: "leaving" };
  await s.say("", 0, leaving);
  await s.skill.handle(parseTurn(dialogsRequest("Модель А", 1, leaving))!);
  assert.match((await s.say(QUESTION, 2, leaving)).text, /Отправить\?/);
  assert.match((await s.say("отключись", 3, leaving)).text, /скажите «завершить»/);
  assert.match((await s.say("да", 4, leaving)).text, /Задайте вопрос/);
  assert.equal(a.requests.length, 1);
});

test("a model is chosen by its button, its name or an alias, however many words they have", async (t) => {
  const a = { ...fake("a", () => ok("ответ а")), name: "модель Альфа-Плюс", aliases: ["альфа", "самая первая"] };
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  const entry = await (await s.post(JSON.stringify(dialogsRequest("", 0)))).json() as any;
  const buttons = entry.response.buttons.map((b: { title: string }) => b.title);
  assert.deepEqual(buttons, ["Модель Альфа-Плюс", "Модель Б"]);
  const phrases = [buttons[0], "альфа", "Выбираю модель Альфа Плюс", "давай самая первая модель", "альфа плюс"];
  for (const [i, phrase] of phrases.entries()) assert.match((await s.say(phrase, 1 + i)).text, /^Выбрана модель Альфа-Плюс/, phrase);
  assert.match((await s.say(buttons[1], 20)).text, /^Выбрана модель Б/);
  const demo = new ProviderRegistry(demoProviders());
  for (const [phrase, id] of [["Модель b", "demo-b"], ["Выбираю b", "demo-b"], ["Модель a", "demo-a"], ["Выбираю A", "demo-a"]] as const) {
    assert.deepEqual(parseCommand(phrase, demo), { kind: "choose", providerId: id }, phrase);
  }
  const latin = new ProviderRegistry([{ ...demoProviders()[0], name: "Echo", aliases: ["Top"] }, demoProviders()[1]]);
  for (const phrase of ["Echo", "модель Echo", "выбираю Echo", "top", "модель top"]) {
    assert.deepEqual(parseCommand(phrase, latin), { kind: "choose", providerId: "demo-a" }, phrase);
  }
  // A name may begin like a phrase of choice, but may not be a command.
  const alpha = { ...demoProviders()[0], name: "Давай Альфа", aliases: ["первая"] };
  const beta = { ...demoProviders()[1], name: "Альфа", aliases: ["бета"] };
  const names = new ProviderRegistry([alpha, beta]);
  for (const [phrase, id] of [["Давай Альфа", "demo-a"], ["Альфа", "demo-b"], ["давай бета", "demo-b"]] as const) {
    assert.deepEqual(parseCommand(phrase, names), { kind: "choose", providerId: id });
  }
  for (const aliases of [["да"], ["стоп"], ["другой вариант"]]) {
    assert.throws(() => new InterviewSkill({ providers: new ProviderRegistry([alpha, { ...beta, aliases }]) }), /cannot be chosen/);
  }
  // Two models that sound the same are refused at start, by name or by alias.
  const [first, second] = demoProviders();
  for (const clash of [{ name: "модель Первая" }, { name: "Модель А" }, { aliases: ["ПЕРВАЯ"] }, { aliases: ["модель а"] }, { aliases: ["…"] }, { id: first.id }]) {
    assert.throws(() => new ProviderRegistry([first, { ...second, ...clash }]), JSON.stringify(clash));
  }
});

test("a refusal makes the skill forget the question, in the middle of consent as well", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  for (const refusal of ["Нет", "Нет, спасибо", "Спасибо, не надо", "Отмена, спасибо", "Да нет", "Нет, я передумал", "Нет, мне уже объяснили, как отвечать на собеседовании", "Алиса, нет, мне уже объяснили, как отвечать", "Спасибо, нет, мне уже объяснили, как отвечать на собеседовании", "Пожалуй, не сейчас", "Я передумал, оставь мой вопрос при себе", "Пусть это останется между нами", "Забудь", "Я не понял, не отправляй", "Не расслышала, но нет", "Я не понял, я против", "Извините, я не понял вас, повторите, это только для нас двоих", "Я не понял, повтори, я запрещаю отправку", "Отказываюсь", "Я не понял, повтори, я запрещаю отправлять это", "Я не понял, я не хочу, чтобы ты отправляла это, повтори", "Не понял вас, пусть это останется у меня", "Ни в коем случае", "Знаешь, лучше всё-таки не стоит", "Как мы договорились, я не согласен, чтобы ты передавала это другим", "Не надо", "Нет, не отправляй", "Не хочу", "Отмена", "Никому не показывай то, что я сказал"]) {
    const ids = { session: refusal };
    await s.say("", 0, ids);
    await s.skill.handle(parseTurn(dialogsRequest("Модель А", 1, ids))!); // Lost, so consent is needed.
    assert.match((await s.say(QUESTION, 2, ids)).text, /Отправить\?/);
    assert.match((await s.say(refusal, 3, ids)).text, /никуда не отправляю/, refusal);
    for (const [i, phrase] of ["повтори", "да", "другой вариант"].entries()) {
      assert.match((await s.say(phrase, 4 + i, ids)).text, /Задайте вопрос/, `${refusal}, ${phrase}`);
    }
  }
  assert.equal(a.requests.length, 0);
  assert.ok(s.skill.inspect().every((held) => !held.holdsText));
});

test("«забудь» after an answer drops the question, so that no other model gets it", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => ok("ответ б"));
  const s = await stand([a, b]);
  t.after(s.close);
  for (const phrase of ["Забудь", "Забудь мой вопрос", "Я отзываю своё согласие", "Отказываюсь", "Я против", "Ни в коем случае", "Ни за что", "Никому ни слова", "Между нами", "Не разглашать", "Никому не говорить", "Не выноси это за пределы разговора", "Не выноси это за пределы разговора, как мы договаривались", "Пусть это останется между нами", "Прошу не выносить это", "Сохрани в тайне, что я рассказал", "Останови отправку", "Пожалуйста, немедленно останови отправку", "Хватит отвечать", "Я очень прошу тебя не выносить это, как бы ни просили", "Не храните это", "Я передумал, оставь мой вопрос при себе", "Оставь мой вопрос при себе", "Ну всё, сотри это", "Удали", "Не надо", "Нет, спасибо"]) {
    const ids = { session: phrase };
    await s.enter(ids);
    await s.say(QUESTION, 2, ids);
    assert.match((await s.say(phrase, 3, ids)).text, /вопрос не храню/, phrase);
    assert.match((await s.say("другой вариант", 4, ids)).text, /Задайте вопрос/, phrase);
    assert.match((await s.say("повтори", 5, ids)).text, /Задайте вопрос/, phrase);
  }
  assert.equal(b.requests.length, 0);
  assert.ok(s.skill.inspect().every((held) => !held.holdsText));
});

test("after something not understood the question goes to no other model without «да»", async (t) => {
  const gate = deferred<ProviderResult>();
  const a = fake("a", (request) => (request.text.includes("долго") ? gate.promise : ok("ответ а")));
  const b = fake("b", () => ok("ответ б"));
  const s = await stand([a, b]);
  t.after(s.close);
  for (const phrase of ["Это только для нас двоих", "Не очень", "Это очень личное дело", "Как мне сохранить это в тайне"]) {
    const ids = { session: phrase };
    await s.enter(ids);
    assert.match((await s.say(QUESTION, 2, ids)).text, /ответ а/);
    await s.say(phrase, 3, ids);
    // The answer said again names the other model, which settles nothing.
    assert.match((await s.say("повтори", 4, ids)).text, /ответ а/);
    assert.match((await s.say("другой вариант", 5, ids)).text, /Отправить\?/, phrase);
    assert.equal(b.requests.length, 0, phrase);
    assert.match((await s.say("нет", 6, ids)).text, /вопрос не храню/, phrase);
  }
  // Said while the first model is still working.
  const ids = { session: "during" };
  await s.enter(ids);
  const awaited = s.say("Как долго искать работу", 2, ids);
  await until(() => a.requests.length === 5);
  await s.say("Это только для нас двоих", 3, ids);
  gate.resolve(ok("ответ а"));
  assert.match((await awaited).text, /ответ а/);
  assert.match((await s.say("другой вариант", 4, ids)).text, /Отправить\?/);
  assert.equal(b.requests.length, 0);
  await s.say("да", 5, ids);
  assert.equal(b.requests.length, 1);
});

test("«повтори вопрос» after a failure asks before sending, «повтори» does not", async (t) => {
  const a = fake("a", () => ({ status: "unavailable", text: "", durationMs: 1 }));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  await s.say("повтори", 3);
  assert.equal(a.requests.length, 2);
  assert.match((await s.say("повтори вопрос", 4)).text, /Отправить\?/);
  assert.equal(a.requests.length, 2);
  await s.say("да", 5);
  assert.equal(a.requests.length, 3);
});

test("a refusal takes the question back even under a message id that is taken or out of date", async (t) => {
  const b = fake("b", () => ok("ответ б"));
  const s = await stand([fake("a", () => ok("ответ а")), b]);
  t.after(s.close);
  for (const [name, id, reply] of [["taken", 2, /Не разобрала/], ["out of date", 1, /устарел/]] as const) {
    const ids = { session: name };
    await s.enter(ids);
    assert.match((await s.say(QUESTION, 2, ids)).text, /ответ а/);
    assert.match((await s.say("помощь", id, ids)).text, reply); // Not a refusal, so nothing is taken back.
    assert.match((await s.say("повтори", 3, ids)).text, /ответ а/, name);
    assert.match((await s.say("не отправляй", id + 1, ids)).text, reply);
    assert.match((await s.say("повтори", 3, ids)).text, /устарел/, name); // The answer is gone as well.
    assert.match((await s.say("другой вариант", 4, ids)).text, /Задайте вопрос/, name);
  }
  // Something unclear there needs a new «да».
  const unclear = { session: "unclear" };
  await s.enter(unclear);
  await s.say(QUESTION, 2, unclear);
  assert.match((await s.say("Это только для нас двоих", 2, unclear)).text, /Не разобрала/);
  assert.match((await s.say("другой вариант", 3, unclear)).text, /Отправить\?/);
  // Under the id of «Отправить?» itself it is an answer to that.
  assert.match((await s.say("Пожалуй, не сейчас", 3, unclear)).text, /Не разобрала/);
  assert.match((await s.say("повтори", 4, unclear)).text, /Задайте вопрос/);
  assert.match((await s.say("да", 5, unclear)).text, /Задайте вопрос/);
  // So it is after something harmless, while the question itself delivered again is not.
  const later = { session: "later" };
  await s.enter(later);
  await s.say(QUESTION, 2, later);
  await s.say("Это только для нас двоих", 3, later);
  assert.match((await s.say("другой вариант", 4, later)).text, /Отправить\?/);
  await s.say("помощь", 5, later);
  assert.match((await s.say(QUESTION, 2, later)).text, /устарел/);
  assert.match((await s.say("повтори", 6, later)).text, /Отправить\?/);
  await s.say("повтори", 7, later);
  assert.match((await s.say("Пожалуй, не сейчас", 6, later)).text, /устарел/);
  assert.match((await s.say("повтори", 8, later)).text, /Задайте вопрос/);
  // A refusal of an older question, delivered again, leaves the new one alone.
  const old = { session: "old" };
  await s.enter(old);
  await s.say(QUESTION, 2, old);
  await s.say("нет", 3, old);
  await s.say("Как вести себя", 4, old);
  assert.match((await s.say("нет", 3, old)).text, /устарел/);
  assert.match((await s.say("повтори", 5, old)).text, /ответ а/);
  assert.equal(b.requests.length, 0);
});

test("a flagged refusal takes the question back, and «да» has to be said as well as understood", async (t) => {
  const b = fake("b", () => ok("ответ б"));
  const s = await stand([fake("a", () => ok("ответ а")), b]);
  t.after(s.close);
  for (const [phrase, reply] of [["Не отправляй", /Задайте вопрос/], ["Это только для нас двоих", /Отправить\?/]] as const) {
    const ids = { session: phrase };
    await s.enter(ids);
    await s.say(QUESTION, 2, ids);
    const flagged = dialogsRequest(phrase, 3, ids);
    flagged.request.markup = { dangerous_context: true };
    assert.match(((await (await s.post(JSON.stringify(flagged))).json()) as any).response.text, /ответить не могу/);
    assert.match((await s.say("другой вариант", 4, ids)).text, reply, phrase);
  }
  // A refusal in the command counts even if the utterance repeats the question.
  for (const [command, reply] of [["не отправляй", /Задайте вопрос/], ["как это не отдавать другим", /Задайте вопрос/], [dialogsRequest(QUESTION, 2).request.command, /Задайте вопрос/], ["", /Задайте вопрос/]] as const) {
    const odd = { session: `odd ${command}` };
    await s.enter(odd);
    await s.say(QUESTION, 2, odd);
    await s.say("повтори", 3, odd);
    const before = b.requests.length;
    const repeated = dialogsRequest(QUESTION, 3, odd);
    repeated.request.command = command;
    repeated.request.markup = { dangerous_context: true };
    await s.post(JSON.stringify(repeated));
    assert.match((await s.say("другой вариант", 4, odd)).text, reply, command);
    b.requests.length = before;
  }
  // Still about the last one: a command that does not match what was said is no consent.
  const mixed = dialogsRequest("нет", 5, { session: "Это только для нас двоих" });
  mixed.request.command = "да";
  assert.match(((await (await s.post(JSON.stringify(mixed))).json()) as any).response.text, /вопрос не храню/);
  assert.match((await s.say("Да!", 6, { session: "Это только для нас двоих" })).text, /Задайте вопрос/);
  // The same under the id of «Отправить?» itself.
  const late = { session: "late" };
  await s.enter(late);
  await s.say(QUESTION, 2, late);
  await s.say("Не очень", 3, late);
  assert.match((await s.say("другой вариант", 4, late)).text, /Отправить\?/);
  const mixedLate = dialogsRequest("нет", 4, late);
  mixedLate.request.command = "да";
  assert.match(((await (await s.post(JSON.stringify(mixedLate))).json()) as any).response.text, /Не разобрала/);
  assert.match((await s.say("повтори", 5, late)).text, /Задайте вопрос/);
  // A question in the command only is not sent either.
  for (const [i, [utterance, reply]] of ([["Завершить", /^Чтобы выйти, скажите/], ["Хорошая погода", /Отправить\?/]] as const).entries()) {
    const other = dialogsRequest(utterance, 6 + i, late);
    other.request.command = "как отвечать";
    assert.match(((await (await s.post(JSON.stringify(other))).json()) as any).response.text, reply, utterance);
  }
  // Nor does a command send anything when the utterance is a no or a goodbye.
  for (const [command, utterance, reply] of [["другой вариант", "Не отправляй", /вопрос не храню/], ["повтори", "Завершить", /^Прежний вопрос удалён/], ["другой вариант", "До свидания, я ухожу", /^Прежний вопрос удалён/]] as const) {
    const two = { session: `two ${command} ${utterance}` };
    await s.enter(two);
    await s.say(QUESTION, 2, two);
    const turn = dialogsRequest(utterance, 3, two);
    turn.request.command = command;
    assert.match(((await (await s.post(JSON.stringify(turn))).json()) as any).response.text, reply, utterance);
    assert.match((await s.say("другой вариант", 4, two)).text, /Задайте вопрос/, utterance);
  }
  // Anything else in it needs a «да».
  const unlike = { session: "unlike" };
  await s.enter(unlike);
  await s.say(QUESTION, 2, unlike);
  const vague = dialogsRequest("Это только для нас двоих", 3, unlike);
  vague.request.command = "другой вариант";
  assert.match(((await (await s.post(JSON.stringify(vague))).json()) as any).response.text, /Отправить\?/);
  // The question itself, flagged this time, goes to nobody else.
  for (const id of [2, 1]) {
    const same = { session: `same ${id}` };
    await s.enter(same);
    await s.say(QUESTION, 2, same);
    const nowFlagged = dialogsRequest(QUESTION, id, same);
    nowFlagged.request.markup = { dangerous_context: true };
    await s.post(JSON.stringify(nowFlagged));
    assert.match((await s.say("другой вариант", 3, same)).text, /Задайте вопрос/);
  }
  assert.equal(b.requests.length, 0);
});

test("a huge phrase is turned away without looking into it", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => ok("ответ б"));
  const s = await stand([a, b]);
  t.after(s.close);
  await s.enter();
  for (const [i, word] of ["не ", "никому ", "отправить ", "как "].entries()) {
    const huge = word.repeat(Math.floor(10_000 / word.length));
    // Not looked into: «как» would make it a question otherwise.
    assert.equal(parseCommand(huge, new ProviderRegistry([a, b])).kind, "other_phrase", word);
    assert.match((await s.say(huge, 2 + i)).text, /слишком длинным/, word);
  }
  assert.equal(a.requests.length, 0);
  // After an answer it may be a refusal, like anything not understood.
  await s.say(QUESTION, 6);
  await s.say("не ".repeat(3_000), 7);
  assert.match((await s.say("другой вариант", 8)).text, /Отправить\?/);
  await s.say("не ".repeat(3_000), 9);
  assert.match((await s.say("да", 10)).text, /Задайте вопрос/);
  assert.equal(b.requests.length, 0);
});

test("a new question, another model or a refusal during a call aborts it and is not lost", async (t) => {
  for (const [phrase, reply, model] of [["Новый вопрос", /Задайте новый вопрос/, "а"], ["Модель Б", /Выбрана модель Б/, "б"], ["Не отправляй", /никуда не отправляю/, "а"], ["Останови отправку", /никуда не отправляю/, "а"], ["Я ухожу, потому что мне пора на работу", /Прежний вопрос удалён.*скажите «завершить»/, "а"], ["Стоп, мне надоело", /скажите «завершить»/, "а"], ["Как отвечать на собеседовании? До завтра.", /скажите «завершить»/, "а"], ["Как отвечать на собеседовании До завтра.", /скажите «завершить»/, "а"], [`Как отвечать на собеседовании? До завтра${"!".repeat(1_500)}`, /скажите «завершить»/, "а"], [`Как отвечать на собеседовании Не отправляй это${"!".repeat(950)}`, /никуда не отправляю/, "а"], ["Как отвечать на собеседовании Я ухожу.", /скажите «завершить»/, "а"], ["Как отвечать на собеседовании до скорого", /скажите «завершить»/, "а"]] as const) {
    const gate = deferred<ProviderResult>();
    let first = true;
    const a = fake("a", () => { if (!first) return ok("ответ а"); first = false; return gate.promise; });
    const s = await stand([a, fake("b", () => ok("ответ б"))]);
    t.after(s.close);
    await s.enter();
    const pending = s.say(QUESTION, 2);
    await until(() => a.requests.length === 1);
    assert.match((await s.say(phrase, 3)).text, reply);
    assert.equal(a.requests[0].signal.aborted, true);
    assert.match((await pending).text, /устарел/);
    gate.resolve(ok("старый ответ"));
    await until(() => s.totals()["demo-a"].late === 1);
    assert.match((await s.say("другой вариант", 4)).text, /Задайте вопрос/, phrase);
    assert.match((await s.say("Как вести себя", 5)).text, new RegExp(`ответ ${model}`), phrase);
  }
});

test("every reply has buttons unless a model is still working", async (t) => {
  const gate = deferred<ProviderResult>();
  const a = fake("a", () => gate.promise);
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  const buttons = async (phrase: string, id: number) =>
    ((await (await s.post(JSON.stringify(dialogsRequest(phrase, id)))).json()) as any).response.buttons.length as number;
  for (const [i, phrase] of ["", "помощь", "ну ладно", "Модель А", "что ты умеешь", "повтори", "отключись"].entries()) {
    assert.ok(await buttons(phrase, i) > 0, phrase);
  }
  const pending = buttons(QUESTION, 7);
  await until(() => a.requests.length === 1);
  assert.equal(await buttons("помощь", 8), 0);
  assert.equal(await buttons("ну ладно", 9), 0);
  gate.resolve(ok("ответ а"));
  assert.ok(await pending > 0);
  assert.ok(await buttons("помощь", 11) > 0); // After a gap as well.
  assert.equal(await buttons("завершить", 12), 0);

  // After an answer they still offer to compare it.
  const after = { session: "after" };
  const s2 = await stand([fake("a", () => ok("ответ а")), fake("b", () => ok("ответ б"))]);
  t.after(s2.close);
  await s2.enter(after);
  await s2.say(QUESTION, 2, after);
  assert.deepEqual((await s2.say("помощь", 3, after) as any).buttons.map((b: any) => b.title), ["Другой вариант", "Завершить"]);
  await s2.say("Это только для нас двоих", 4, after);
  assert.match((await s2.say("другой вариант", 5, after)).text, /Отправить\?/);
  assert.deepEqual((await s2.say("помощь", 6, after) as any).buttons.map((b: any) => b.title), ["Повтори", "Завершить"]);
  const failed = await stand([fake("a", () => ({ status: "unavailable", text: "", durationMs: 1 })), fake("b", () => ok("ответ б"))]);
  t.after(failed.close);
  await failed.enter(after);
  await failed.say(QUESTION, 2, after);
  assert.deepEqual((await failed.say("помощь", 3, after) as any).buttons.map((b: any) => b.title), ["Повтори", "Другой вариант", "Завершить"]);
});

test("a gap drops the old question at once, whatever phrase shows it", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  await s.say(QUESTION, 2);
  assert.deepEqual(s.skill.inspect(), [{ phase: "asked", holdsText: true }]);
  await s.say("помощь", 4); // Overtakes message 3, «новый вопрос».
  assert.deepEqual(s.skill.inspect(), [{ phase: "question", holdsText: false }]);
  assert.match((await s.say("новый вопрос", 3)).text, /устарел/);
  assert.match((await s.say(QUESTION, 2)).text, /устарел/);
  assert.match((await s.say("повтори", 5)).text, /не дошла/);
  assert.equal(a.requests.length, 1);
});

test("the warning about a gap counts only once it has been handed over", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  // Message 2, «Модель Б», is missing, and the warning about it is lost too.
  await s.skill.handle(parseTurn(dialogsRequest(QUESTION, 3))!);
  assert.match((await s.say(QUESTION, 4)).text, /не дошла/);
  assert.equal(a.requests.length, 0);
  assert.match((await s.say(QUESTION, 5)).text, /ответ а/);
});

test("after a gap even «повтори» does not bring the answer to the old question", async (t) => {
  const gate = deferred<ProviderResult>();
  const a = fake("a", () => gate.promise);
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  await s.enter();
  const pending = s.say(QUESTION, 2);
  await until(() => a.requests.length === 1);
  assert.match((await s.say("повтори", 4)).text, /не дошла/); // Overtakes message 3, «новый вопрос».
  assert.equal(a.requests[0].signal.aborted, true);
  gate.resolve(ok("старый ответ"));
  assert.match((await pending).text, /устарел/);
  assert.match((await s.say("повтори", 5)).text, /Задайте вопрос/);
});

test("after a gap in the numbers nothing is sent, because another model may have been chosen", async (t) => {
  const a = fake("a", () => ok("ответ а"));
  const b = fake("b", () => ok("ответ б"));
  const s = await stand([a, b]);
  t.after(s.close);
  await s.enter();
  // «Модель Б» is message 3, and the question overtakes it.
  await s.say("помощь", 2);
  const asked = await (await s.post(JSON.stringify(dialogsRequest(QUESTION, 4)))).json() as any;
  const reply = asked.response;
  // The buttons are the next step, and tell the simulator that older answers are history.
  assert.deepEqual(reply.buttons.map((b: { title: string }) => b.title), ["Модель А", "Модель Б", "Завершить"]);
  assert.match(reply.text, /не дошла.*Сейчас выбрана модель А/);
  assert.match((await s.say("Модель Б", 3)).text, /устарел/);
  assert.deepEqual([a.requests.length, b.requests.length], [0, 0]);
  assert.match((await s.say(QUESTION, 5)).text, /ответ а/);
  assert.match((await s.say("другой вариант", 7)).text, /не дошла/);
  // «Новый вопрос» may be what was missed, so the old question is gone and cannot be sent on.
  assert.match((await s.say("другой вариант", 8)).text, /Задайте вопрос/);
  assert.match((await s.say("повтори", 9)).text, /Задайте вопрос/);
  assert.deepEqual([a.requests.length, b.requests.length], [1, 0]);

  // The gap is remembered through a phrase that sends nothing, until the user is told or chooses a model.
  const calls = () => a.requests.length + b.requests.length;
  const before = calls();
  await s.say("помощь", 11);
  await s.say("новый вопрос", 12);
  assert.match((await s.say(QUESTION, 13)).text, /не дошла/);
  assert.equal(calls(), before);
  await s.say("помощь", 15);
  await s.say("Модель Б", 16);
  assert.match((await s.say(QUESTION, 17)).text, /ответ б/);
});

test("a full stand turns new users away and keeps the conversations it has", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))], { maxSessions: 2 });
  t.after(s.close);
  await s.enter({ session: "left" });
  await s.say(QUESTION, 2, { session: "left" });
  await s.say("завершить", 3, { session: "left" });
  await s.enter({ session: "active" });
  await s.enter({ session: "second" }); // The finished one takes no place.
  for (let i = 0; i < 5; i++) {
    const turned = await s.say("", 0, { session: `extra-${i}` });
    assert.match(turned.text, /Попробуйте позже/);
    assert.equal(turned.end_session, true);
  }
  // The finished conversation is still closed, so its replay calls nobody.
  for (const [i, phrase] of ["", "Модель А", QUESTION].entries()) {
    assert.equal((await s.say(phrase, i, { session: "left" })).end_session, true);
  }
  assert.equal(a.requests.length, 1);
  assert.match((await s.say(QUESTION, 2, { session: "active" })).text, /ответ/);
  assert.equal(await s.ping({ session: "probe" }), "pong");
  // Once there is room, a user who was turned away has to enter anew: the old requests stay ended.
  await s.say("завершить", 3, { session: "active" });
  for (const [i, phrase] of ["", "Модель А", QUESTION].entries()) {
    assert.equal((await s.say(phrase, i, { session: "extra-0" })).end_session, true);
  }
  assert.equal(a.requests.length, 2);
  assert.match((await s.enter({ session: "anew" })).text, /Выбрана модель А/);
});

test("replayed requests of a forgotten conversation do not lead to a call", async (t) => {
  const a = fake("a", () => ok("ответ"));
  const s = await stand([a, fake("b", () => ok("ответ б"))]);
  t.after(s.close);
  assert.match((await s.say("Модель А", 1)).text, /Начнём сначала/);
  assert.match((await s.say(QUESTION, 2)).text, /Выберите/);
  assert.equal(a.requests.length, 0);
});

test("the word ping said by a user is an ordinary phrase", async (t) => {
  const s = await stand(demoProviders());
  t.after(s.close);
  await s.enter();
  // Even in the form of the availability check, within a conversation it is a turn of that conversation.
  const entry = dialogsRequest("ping", 2);
  Object.assign(entry.request, { command: "", markup: { dangerous_context: true } });
  entry.session.new = true;
  assert.match(((await (await s.post(JSON.stringify(entry))).json()) as any).response.text, /^На это я ответить не могу/);
  assert.match((await s.say(QUESTION, 3)).text, /Выберите/);
  await s.say("завершить", 4);
  assert.equal((await s.say("ping", 5)).end_session, true);
  assert.notEqual(await s.ping({ session: "demo-session-1" }), "pong");
});

test("a reused message id after leaving still ends the session", async (t) => {
  const s = await stand(demoProviders());
  t.after(s.close);
  await s.enter();
  await s.say("завершить", 2);
  assert.equal((await s.say("другая фраза", 2)).end_session, true);
});

test("a request under another host name is refused on every route", async (t) => {
  const s = await stand(demoProviders());
  t.after(s.close);
  const { port } = new URL(s.base);
  const status = (host: string, path: string) => new Promise<number | undefined>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path, headers: { host } }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject);
  });
  for (const path of ["/", "/stats", "/pilot", "/report"]) {
    assert.equal(await status(`evil.example:${port}`, path), 403);
    assert.equal(await status(`localhost:${port}`, path), 200);
  }
  // The default port is left out by browsers; no other port may be.
  assert.deepEqual([isLocalHost("127.0.0.1", 80), isLocalHost("localhost:80", 80), isLocalHost("localhost", 8787), isLocalHost("evil.example", 80), isLocalHost(undefined, 80)], [true, true, false, false, false]);
});
