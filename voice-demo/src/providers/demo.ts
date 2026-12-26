/**
 * Two deterministic stand-ins for model providers. They make no network
 * calls, need no key and answer from fixed text. Their cost is left out,
 * which the skill reports as unknown.
 */
import { setTimeout as sleep } from "node:timers/promises";
import type { Provider, ProviderRequest, ProviderResult } from "./types.ts";

/** ok: answers in time. slow: answers after the skill has stopped waiting. down: unavailable. */
export type DemoMode = "ok" | "slow" | "down";
export const DEMO_MODES: readonly DemoMode[] = ["ok", "slow", "down"];

const CAREER_CHANGE = /професси|сфер|карьер/i;

interface Script {
  career: string;
  other: string;
}

const SCRIPT_A: Script = {
  career: "Начните с причины, а не с оправдания. Скажите, что вас привлекло в новой профессии, "
    + "приведите один результат на прежнем месте и покажите, как этот опыт поможет здесь.",
  other: "Ответьте по схеме: ситуация, ваше действие, результат. Уложитесь в минуту и закончите тем, что это даёт работодателю.",
};

const SCRIPT_B: Script = {
  career: "Расскажите короткую историю из трёх частей: чем вы занимались, в какой момент поняли, что хотите другого, "
    + "и что уже сделали для перехода. Не критикуйте прошлую работу.",
  other: "Скажите главный тезис первой фразой, подкрепите его одним примером и спросите собеседника, нужны ли подробности.",
};

function demoProvider(
  base: Pick<Provider, "id" | "name" | "nameTo" | "recipient" | "aliases">,
  script: Script,
  latencyMs: number,
  mode: DemoMode,
): Provider {
  return {
    ...base,
    demo: true,
    async ask(request: ProviderRequest): Promise<ProviderResult> {
      const started = performance.now();
      const done = (status: ProviderResult["status"], text: string): ProviderResult =>
        ({ status, text, durationMs: Math.round(performance.now() - started) });
      if (mode === "down") return done("unavailable", "");
      const answer = CAREER_CHANGE.test(request.text) ? script.career : script.other;
      // The slow mode ignores the abort signal on purpose: a real provider may
      // finish, and charge for, a call the skill has already given up on.
      await sleep(mode === "slow" ? request.deadlineAt - Date.now() + 1_500 : latencyMs, undefined, { ref: false });
      return done("ok", answer);
    },
  };
}

export function demoProviders(modes: { a?: DemoMode; b?: DemoMode } = {}): Provider[] {
  return [
    demoProvider({
      id: "demo-a",
      name: "модель А",
      nameTo: "модели А",
      recipient: "демонстрационный сервис А, это имитация внутри стенда",
      aliases: ["а", "a", "первая", "первую", "1"],
    }, SCRIPT_A, 300, modes.a ?? "ok"),
    demoProvider({
      id: "demo-b",
      name: "модель Б",
      nameTo: "модели Б",
      recipient: "демонстрационный сервис Б, это имитация внутри стенда",
      aliases: ["б", "b", "бэ", "би", "вторая", "вторую", "2"],
    }, SCRIPT_B, 500, modes.b ?? "ok"),
  ];
}
