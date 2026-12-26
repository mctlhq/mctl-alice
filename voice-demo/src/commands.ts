import type { ProviderRegistry } from "./providers/registry.ts";

export type Command =
  | { kind: "finish" | "other" | "repeat" | "newQuestion" | "help" | "abilities" | "yes" | "question" | "leaving" | "other_phrase" }
  | { kind: "choose"; providerId: string };

/**
 * A command is the whole phrase, not a fragment: «как закончить рассказ о
 * себе» is a question, while «закончить» ends the session. The skill speaks
 * Russian, but leaving also works in English: it must never be sent out as a
 * question.
 */
const PHRASES: Array<[Exclude<Command["kind"], "choose" | "question" | "leaving" | "other_phrase">, RegExp]> = [
  ["finish", new RegExp("^(ну )?(вс[её] )?((давай(те)?|(я )?хочу|можно|(мне )?(уже )?(пора|надо|нужно)) )?("
    + "(заверш|законч)(и|ить|ай|айте|им|ите)|выйти|выйди|выход|выходи|выходим|закрой|закрыть|прекрати|прекратить|останови|остановись"
    + ")( на этом)?( (из |этот |эту |это )?(навыка?|разговора?|интервью|тренировк[уи]|репетици[юи]|диалога?|сесси[юи]|сеанса?|работу)?)?$"
    + "|^(ну |вс[её] )?(хватит|достаточно|стоп|пока|до свидания|finish|stop|exit|quit)$")],
  ["other", /^((а )?(давай |дай |покажи |хочу )?((ещ[её] )?(один )?другой (вариант|ответ)|ещ[её] (один )?вариант|другую модель|другая модель)|спроси другую модель)$/],
  ["repeat", /^((попробуй |попробовать |давай |повтори |повторить )?ещ[её] раз|повтори|повторить|повтори (ответ|вопрос))$/],
  ["newQuestion", /^((давай )?(новый|другой|следующий) вопрос|задать (новый|другой) вопрос)$/],
  ["help", /^(помощь|помоги|справка|как (тобой|этим) пользоваться)$/],
  ["abilities", /^что (ты )?(умеешь|можешь)$/],
  // This sends the question out, so only a plain answer to «Отправить?» counts:
  // «хорошо» or «давай» may be said about something else, and «отправить» alone
  // may be the question said back.
  ["yes", /^(да|(да )?(отправь|отправляй|согласен|согласна))$/],
];
/**
 * What may be sent to a model. There is no complete list of ways to say
 * goodbye, thank you or never mind, and one that is missing above must not go
 * out as a question. So a phrase is sent only if it asks or requests
 * something. How long it is proves nothing: «не отправляй этот текст моделям»
 * is five words. A phrase that refuses, speaks of leaving the skill or ends
 * with a farewell is never sent, whatever other words it has.
 */
const SENDING = "(отправ(ля)?|отсыла|отосла|посыла|посла|пересыла|пересла|переда(ва)?)(й|йте|ть|ь|ьте|ить|ли|ляли)";
/** «Не отправляй», or «не надо», «не хочу» and the like with sending anywhere after it. */
const REFUSING = new RegExp(`(^| )(не|нельзя) (((это|этого|мой|мои|ничего|никуда|никому) )*|(надо|нужно|хочу|стоит|смей|вздумай) (.* )?)${SENDING}( |$)|(^| )нельзя (.* )?${SENDING}( |$)`);
const ASKING_WORD = "(как|что|чем|чего|о ч[её]м|почему|зачем|когда|где|куда|кто|кому|какой|какая|какое|какие|каким|каких|какую|сколько|ли|стоит|(расскажи|объясни|подскажи|посоветуй|придумай|опиши|составь|сформулируй|покажи|ответь)(те)?)";
const ASKING = new RegExp(`(^| )${ASKING_WORD}( |$)`);
/** «Не надо» needs nothing, while «мне надо…» does. */
const NEEDING = /(^| )(?<!(^| )не )(нужно|надо) /;
const LEAVING = /(^| )(заверш|законч|выйти|выйд|выход|закрой|закрыть|хватит|стоп|прекра|останов|уйти|ухожу|отключ|выключ|до завтра|пока( |$)|спасибо|благодар)/;
/** Said on parting only, so without a question it ends the conversation, whatever else is said. */
const FAREWELL = /(^| )(до свидания|до встречи|прощай(те)?|всего (доброго|хорошего))( |$)/;
/**
 * At the end of a phrase a farewell is about leaving even next to a question
 * word: «теперь я понял, как отвечать, до свидания». It may still be a
 * question about farewells, so the user is asked rather than let go.
 */
const FAREWELL_LAST = new RegExp(FAREWELL.source.replace("( |$)", "$"));
/**
 * Thanks, or having understood something, runs to the end of the phrase or to
 * «а» with a question right after it. «Спасибо, теперь я понял, как отвечать»
 * and «спасибо, а то я не знал, как…» ask nothing, «спасибо за ответ, а как…»
 * does. «Не знаю, как…» is a question.
 */
const STATEMENT = new RegExp(`(^| )(спасибо|благодарю|понял|поняла|понятно|ясно|(?<!(^| )не )знаю)( .*?)??(?= а ${ASKING_WORD} |$)`, "g");

const asks = (phrase: string) => ASKING.test(phrase.replace(STATEMENT, " "));

function looksLikeQuestion(phrase: string): boolean {
  // The skill speaks Russian only, so «please stop the session» is not for a model either.
  if (!/[а-яё]/.test(phrase) || REFUSING.test(phrase)) return false;
  const leaving = LEAVING.test(phrase);
  if (FAREWELL_LAST.test(phrase) || (leaving && /(^| )(навыка?|отсюда)( |$)/.test(phrase))) return false;
  return asks(phrase) || (!leaving && NEEDING.test(phrase));
}

const CHOICE = /^(?:(?:выбираю|выбери|хочу|давай|пусть будет) )?(.+)$/;
const MODEL = /^модель | модель$/g;

/** As Dialogs sends a command: lower case, words only, one space between them. */
const normalise = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** By an alias or by the full name, which is what the buttons say. */
function findProvider(phrase: string, providers: ProviderRegistry) {
  const chosen = (CHOICE.exec(phrase)?.[1] ?? "").replace(MODEL, "");
  return chosen ? providers.byAlias(chosen) ?? providers.list.find((p) => normalise(p.name).replace(MODEL, "") === chosen) : undefined;
}

export function parseCommand(raw: string, providers: ProviderRegistry): Command {
  const said = normalise(raw).replace(/(^| )(пожалуйста|алиса)(?= |$)/g, "").trim();
  const phrase = said.replace(/(^| )(большое )?спасибо( большое)?(?= |$)/g, "").trim();
  for (const [kind, pattern] of PHRASES) {
    // «Спасибо, да» may well mean «спасибо, не надо», so thanks make no consent.
    if (pattern.test(kind === "yes" ? said : phrase)) return { kind };
  }
  if (FAREWELL.test(said) && !asks(said)) return { kind: "finish" };
  const provider = findProvider(phrase, providers);
  if (provider) return { kind: "choose", providerId: provider.id };
  return { kind: looksLikeQuestion(said) ? "question" : LEAVING.test(said) || FAREWELL.test(said) ? "leaving" : "other_phrase" };
}
