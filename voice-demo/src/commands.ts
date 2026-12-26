import type { ProviderRegistry } from "./providers/registry.ts";

export type Command =
  | { kind: "finish" | "other" | "repeat" | "newQuestion" | "help" | "abilities" | "yes" | "none" }
  | { kind: "choose"; providerId: string };

/**
 * A command is the whole phrase, not a fragment: «как закончить рассказ о
 * себе» is a question, while «закончить» ends the session. The skill speaks
 * Russian, but leaving also works in English: it must never be sent out as a
 * question.
 */
const PHRASES: Array<[Exclude<Command["kind"], "choose" | "none">, RegExp]> = [
  ["finish", /^((давай )?(завершить|заверши|завершай|завершим|закончить|закончи|закончим)( (навык|разговор|интервью|тренировку|репетицию))?|хватит|достаточно|стоп|выход|выйти|выйди|finish|stop|exit|quit|(закрой|закрыть) навык)$/],
  ["other", /^((а )?(давай |дай |покажи |хочу )?((ещ[её] )?(один )?другой (вариант|ответ)|ещ[её] (один )?вариант|другую модель|другая модель)|спроси другую модель)$/],
  ["repeat", /^((попробуй |попробовать |давай |повтори |повторить )?ещ[её] раз|повтори|повторить|повтори (ответ|вопрос))$/],
  ["newQuestion", /^((давай )?(новый|другой|следующий) вопрос|задать (новый|другой) вопрос)$/],
  ["help", /^(помощь|помоги|справка|как (тобой|этим) пользоваться)$/],
  ["abilities", /^что (ты )?(умеешь|можешь)$/],
  // This sends the question out, so only a plain answer to «Отправить?» counts:
  // «хорошо» or «давай» may be said about something else.
  ["yes", /^(да|(да )?(отправь|отправляй|отправить|согласен|согласна))$/],
];
const CHOICE = /^(?:(?:выбираю|выбери|хочу|давай|пусть будет) )?(?:модель )?(\S+)(?: модель)?$/;

export function parseCommand(raw: string, providers: ProviderRegistry): Command {
  const phrase = raw.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ").replace(/(^| )(пожалуйста|алиса)(?= |$)/g, "").trim();
  for (const [kind, pattern] of PHRASES) if (pattern.test(phrase)) return { kind };
  const choice = CHOICE.exec(phrase);
  const provider = choice && providers.byAlias(choice[1]);
  return provider ? { kind: "choose", providerId: provider.id } : { kind: "none" };
}
