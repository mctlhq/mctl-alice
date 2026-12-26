import type { ProviderRegistry } from "./providers/registry.ts";

export type Command =
  | { kind: "finish" | "other" | "repeat" | "newQuestion" | "help" | "abilities" | "yes" | "unclear" | "none" }
  | { kind: "choose"; providerId: string };

/**
 * A command is the whole phrase, not a fragment: «как закончить рассказ о
 * себе» is a question, while «закончить» ends the session. The skill speaks
 * Russian, but leaving also works in English: it must never be sent out as a
 * question.
 */
const PHRASES: Array<[Exclude<Command["kind"], "choose" | "unclear" | "none">, RegExp]> = [
  ["finish", new RegExp("^(ну )?(вс[её] )?((давай(те)?|я хочу|хочу|можно|пора) )?("
    + "(заверш|законч)(и|ить|ай|айте|им|ите)|выйти|выйди|выход|выходи|выходим|закрой|закрыть|прекрати|прекратить|останови|остановись"
    + ")( на этом)?( (из |этот |эту |это )?(навыка?|разговора?|интервью|тренировк[уи]|репетици[юи]|диалога?|сесси[юи]|сеанса?|работу)?)?$"
    + "|^(ну |вс[её] )?(хватит|достаточно|стоп|пока|до свидания|finish|stop|exit|quit)$")],
  ["other", /^((а )?(давай |дай |покажи |хочу )?((ещ[её] )?(один )?другой (вариант|ответ)|ещ[её] (один )?вариант|другую модель|другая модель)|спроси другую модель)$/],
  ["repeat", /^((попробуй |попробовать |давай |повтори |повторить )?ещ[её] раз|повтори|повторить|повтори (ответ|вопрос))$/],
  ["newQuestion", /^((давай )?(новый|другой|следующий) вопрос|задать (новый|другой) вопрос)$/],
  ["help", /^(помощь|помоги|справка|как (тобой|этим) пользоваться)$/],
  ["abilities", /^что (ты )?(умеешь|можешь)$/],
  // This sends the question out, so only a plain answer to «Отправить?» counts:
  // «хорошо» or «давай» may be said about something else.
  ["yes", /^(да|(да )?(отправь|отправляй|отправить|согласен|согласна))$/],
];
/**
 * A short phrase that mentions leaving but is not a known command: there is
 * no complete list of ways to say goodbye, and one that is missing here must
 * not be sent to a model as a question. A question about, say, how to finish a
 * story has a question word or is longer.
 */
const LEAVING = /(^| )(заверш|законч|выйти|выйд|выход|закры|закро|хватит|стоп|прекра|останов|уйти|ухожу|отключ|выключ)/;
const ASKING = /(^| )(как|что|чем|о ч[её]м|почему|зачем|когда|где|кто|кому|какой|какая|какое|какие|каким|какую|сколько|ли|стоит|нужно|надо)( |$)/;

const CHOICE = /^(?:(?:выбираю|выбери|хочу|давай|пусть будет) )?(?:модель )?(\S+)(?: модель)?$/;

export function parseCommand(raw: string, providers: ProviderRegistry): Command {
  const phrase = raw.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ").replace(/(^| )(пожалуйста|алиса)(?= |$)/g, "").trim();
  for (const [kind, pattern] of PHRASES) if (pattern.test(phrase)) return { kind };
  const choice = CHOICE.exec(phrase);
  const provider = choice && providers.byAlias(choice[1]);
  if (provider) return { kind: "choose", providerId: provider.id };
  const unclear = phrase.split(" ").length <= 5 && LEAVING.test(phrase) && !ASKING.test(phrase);
  return { kind: unclear ? "unclear" : "none" };
}
