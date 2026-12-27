import { normalise, type ProviderRegistry } from "./providers/registry.ts";

export type Command =
  | { kind: "finish" | "other" | "newQuestion" | "help" | "abilities" | "yes" | "refuse" | "other_phrase" }
  /** `unsure`: it may be a refusal, or something typed around it may. */
  | { kind: "question"; unsure?: true }
  /** `surely`: «я ухожу, потому что…» and not just «спасибо». */
  | { kind: "leaving"; surely?: true }
  /** `ofQuestion`: «повтори вопрос» may mean asking it again or saying it back. */
  | { kind: "repeat"; ofQuestion?: true }
  | { kind: "choose"; providerId: string };

/**
 * A command is the whole phrase, not a fragment: «как закончить рассказ о
 * себе» is a question, while «закончить» ends the session. The skill speaks
 * Russian, but leaving also works in English: it must never be sent out as a
 * question.
 */
const PHRASES: Array<[Exclude<Command["kind"], "choose" | "refuse" | "question" | "leaving" | "other_phrase">, RegExp]> = [
  ["finish", new RegExp("^(ну )?(вс[её] )?((давай(те)?|(я )?хочу|можно|(мне )?(уже )?(пора|надо|нужно)) )?("
    + "(заверш|законч)(и|ить|ай|айте|им|ите)|выйти|выйди|выход|выходи|выходим|закрой|закрыть|прекрати|прекратить|останови|остановись"
    + ")( на этом)?( (из |этот |эту |это )?(навыка?|разговора?|интервью|тренировк[уи]|репетици[юи]|диалога?|сесси[юи]|сеанса?|работу)?)?$"
    + "|^(ну |вс[её] )?(хватит|достаточно|стоп|пока|до свидания|finish|stop|exit|quit)$")],
  ["other", /^((а )?(давай |дай |покажи |хочу )?((ещ[её] )?(один )?другой (вариант|ответ)|ещ[её] (один )?вариант|другую модель|другая модель)|спроси другую модель)$/],
  ["repeat", /^((попробуй |попробовать |давай |повтори |повторить )?ещ[её] раз|повтори|повторить|повтори ответ)$/],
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
 * is five words. A question told as a story, «меня спросили, почему я ушёл»,
 * does ask: it is what people come to rehearse. A phrase that refuses, speaks of leaving the skill or ends
 * with a farewell is never sent, whatever other words it has.
 */
/**
 * Twice the longest question. Nobody says more in one phrase, and the patterns
 * below take time that grows with the square of the length.
 */
const PHRASE_LIMIT = 1_000;
const SENDING = "(отправ(ля)?|отсыла|отосла|посыла|посла|пересыла|пересла|переда(ва)?)(й|йте|ть|ь|ьте|ить|ли|ляли)";
/** Not sending one's own words is always meant for the skill, however it is put: «я запрещаю отправлять мой вопрос…». */
const ABOUT_SENDING = new RegExp(`(^| )(запрещаю|запрещено|против|отказываюсь|возражаю)( |$).*${SENDING}( |$)|(^| )${SENDING} (.* )?(мой|этот|мои|эти|свой) (вопрос|текст|слова|запрос|данные)( |$)`);
/** «Не отправляй», or «не надо», «не хочу» and the like with sending anywhere after it. */
const REFUSING = new RegExp(`(^| )(не|нельзя) (((это|этого|мой|мои|ничего|никуда|никому) )*|(надо|нужно|хочу|стоит|смей|вздумай) (.* )?)${SENDING}( |$)|(^| )нельзя (.* )?${SENDING}( |$)`);
/** Telling the skill not to do something with one's words, by any verb: «никому не показывай то, что я сказал»; «я никому не сказал» tells. */
const FORBIDDING = /(^| )(не (\S+ )?(\S*(ай|яй|уй)|говори|покажи|расскажи|сообщи|делись)(те|тесь|ся)?|никому (\S+ )*не(?! (?!(по)?шли( |$))\S+л[аи]?( |$))|не (\S+ )*никому)( |$)/;
/**
 * No list of such verbs is complete, so a negation next to the user's own words
 * forbids too, whatever the verb: «то, что я сказал, никуда не пиши». Not
 * knowing or understanding something forbids nothing.
 */
const NEGATION = /(^| )(не (?!знаю|понимаю|понятно|ясно|уверена?( |$))|нельзя( |$)|против( |$)|запретить( |$)|никому( |$)|никуда( |$))/;
const OWN_WORDS = /(^| )((что|о ч[её]м|как) я (\S+ )?(сказала?|говорила?|говорю|спросила?|спрашивала?|спрашиваю|рассказала?)|(мои|моих|моими) (слова|слов|словами|данные|данных)|(мой|моего) (вопрос|вопроса|текст|текста|голос|голоса))( |$)/;
const ASKING_WORD = "(как|что|чем|чего|о ч[её]м|почему|зачем|когда|где|куда|кто|кого|кому|кем|какой|какая|какое|какие|каким|каких|какую|сколько|ли|стоит|(расскажи|объясни|подскажи|посоветуй|придумай|опиши|составь|сформулируй|покажи|ответь|помоги|проверь|оцени|потренируй|назови|перечисли|научи)(те)?|дай(те)? (мне )?(совет|пример|подсказку|идею))";
const ASKING = new RegExp(`(^| )${ASKING_WORD}( |$)`);
/** «Не надо объяснять, как отвечать» turns the answer down; «почему не надо…» asks, by a word before it. */
const DECLINING = /(^| )не (надо|нужно|нужны|нужен|нужна|стоит|требуется|согласен|согласна|разрешаю|позволяю|даю|давал|давала|(хочу|желаю|буду) (это |ничего |больше )*(чтобы|знать|узнавать|слышать|слушать|спрашивать|обсуждать))( |$)/;
/** An order to stop is for the skill, whatever is added to it: «закрой этот разговор, я уже решил, что отвечать». */
const ORDER_TO_STOP = /^(ну |вс[её] |давай )*(закрой|заверши|закончи|прекрати|останови|выключи|отключи|хватит|стоп|достаточно)(те|сь|тесь)?( |$)/;
/** «Не разглашать», «не выноси это за пределы разговора»: an order, unless something is asked. */
const NOT_TO = /^((ничего|никому|никуда|это|этого|прошу|просьба|тебя|вас|только|но|и) )*не (?!(мои|твои|свои|наши|ваши|эти|они|если|или|почти|очень|теперь|здесь|есть|весь|только)( |$)|\S+ли(сь)?( |$))\S+(и|ите|ь|ьте)(ся|сь)?( |$)/;
/**
 * An imperative alone is one whatever is added to it: «не выноси это, как мы
 * договаривались». «Не говорить о зарплате или…» and «не взяли на работу, что
 * делать» are not imperatives, and «не объясните, как…» asks politely.
 */
const DO_NOT = new RegExp(NOT_TO.source.replace("\\S+(", "(?!(объясн|подскаж|напомн|науч)|\\S*(ть|ти|чь|шь|ться|тись|чься|шься|ли|лись)( |$))\\S+("));
/** «Я очень прошу не выносить это…, как мы договаривались»: a plea is an order too, unless it is only told about. */
const PLEA = /(^| )(прошу|попрошу|просьба|умоляю|требую) (\S+ ){0,3}не( |$)/;
/** «Сохрани в тайне, что я рассказал»: secrecy asked of the skill, after a question too. «Как сохранить это в тайне» asks for advice. */
const SECRET = /(^| )((сохрани|храни|держи|оставь|пусть|оставим|сохраним|осталось|останется|оставалось)(те)?) (\S+ ){0,6}(в тайне|втайне|в секрете|при себе|между нами|конфиденциальн\S*)( |$)/;
/** «Это строго между нами», said as a whole. */
const BETWEEN_US = /^((это|вс[её] это) (\S+ ){0,2}(между нами|секрет|тайна|конфиденциально)|((строго|только|исключительно) )?(между нами|конфиденциально|по секрету)|(об этом )?(никому ни (слова|звука)|ни слова (никому|никому больше)))$/;
/** The same after a question; «я никому ни слова не сказал» only tells. */
const NOT_A_WORD = /(^| )(никому ни (слова|звука)|ни слова никому)(?! не )( |$)/;
/** «Как отвечать на собеседовании это строго конфиденциально». */
const IN_CONFIDENCE = /(^| )(это |(?<!(^| )это )(?=\S))(строго|только|исключительно|сугубо|совершенно) (между нами|конфиденциально|секретно)$/;
/** «Как отвечать на собеседовании не разглашать детали», but not «можно ли не разглашать зарплату». */
const NOT_TO_TELL = /(?<!(^| )(ли|как|можно|или|чтобы|лучше|почему|зачем|что))(^| )не (разглаша|распространя|пересказыва|выноси|выдава|сохраня|храни|запомина)(ть|й|йте|те)?( |$)/;
/** «Не шли это»: the verb looks like the past tense, so what is not to be sent decides. */
const NOT_SEND = /(^| )не (по|пере|ото|вы)?шли(те)? (это|этого|этот|эти|мой|мои|мо[её]|никому|никуда|дальше|модел\S*)( |$)/;
/** «…не публиковать этот разговор», whatever the verb: it is about what is said here. «Я решил не продолжать этот разговор» tells. */
const NOT_THIS_TALK = /(?<!(^| )(ли|как|можно|или|чтобы|лучше|почему|зачем|что|\S+л[аи]?))(^| )не \S+(ть|ти|чь)(ся)? (этот|этого|наш|мой|эту|нашу|мои|эти) (разговор|разговора|диалог|вопрос|запрос|текст|беседу|слова|данные)( |$)/;
/** «Чтобы ты никому не рассказала»: a wish about the skill. */
const SO_THAT_YOU = /(^| )чтобы (ты|вы) (\S+ ){0,3}не /;
/** «Останови отправку» is about the question on its way, not about leaving; an order wherever it stands. */
const STOP_SENDING = /(^(ну |вс[её] |давай )*(заверши|закончи|хватит|стоп|достаточно)|(^| )(прекрати|прекращай|останови))(те)? (\S+ ){0,2}(отправ|переда|пересыл|посыл|запрос|вопрос|ответ|отвеч|модел)/;
/** «А если спросят про зарплату», «мне нужен совет по резюме». */
const REQUEST = /^(а|и) (если|вдруг) |(^| )(?<!(^| )не )(нужен|нужна|нужны) (\S+ )?(совет|советы|помощь|пример|примеры|подсказка|идеи)( |$)/;
/** «Не надо» needs nothing, while «мне надо…» does. */
const NEEDING = /(^| )(?<!(^| )не )(нужно|надо) /;
/** What is needed may be something of the skill rather than advice: «мне нужно, чтобы…», «мне надо сохранить это в тайне». */
const WISH_FOR_SKILL = /(^| )(нужно|надо) (.* )?(чтобы|в тайне|втайне|в секрете|между нами|конфиденциальн\S*|никому|никто)( |$)/;
/** «Мне нужна помощь, это между нами», whatever is asked for. «Почему всё это между нами» asks about it. */
const IN_SECRET = /(^| )(?<!(^| )(почему|зачем|что) (вс[её] )?это (\S+ )?)(между нами|по секрету|конфиденциально|секретно|(только )?для нас двоих|только для нас|не для (чужих|посторонних))( |$)/;
const LEAVING = /(^| )(заверш|законч|выйти|выйд|выход|закрой|закрыть|хватит|стоп|прекра|останов|уйти|ухожу|выхожу|отключ|выключ|до завтра|пока( |$)|спасибо|благодар)/;
/** «Я ухожу, ведь ты уже объяснила, как…» is about leaving; «я ухожу с работы, как…» is not. */
const I_AM_LEAVING = /^(ну |вс[её] |ладно )*(я )?(уже )?(ухожу|пошла?|пош[её]л|выхожу)( (?!с |со |из |от |в |на )|$)/;
/** Said on parting only, so without a question it ends the conversation, whatever else is said. */
const FAREWELL = /(^| )(до свидания|до встречи|прощай(те)?|всего (доброго|хорошего))(?= |$)/;
/**
 * At the end of a phrase a farewell is about leaving even next to a question
 * word: «теперь я понял, как отвечать, до свидания». It may still be a
 * question about farewells, so the user is asked rather than let go. «Пока» is
 * a farewell only there or before a wish, elsewhere it means «while». «До
 * завтра» is one only on its own: «что подготовить до завтра» sounds the same
 * as a question with a goodbye after it, unless it was typed: see `understand`.
 * The same goes for a
 * farewell with nothing asked before it, and for any other one that is not the
 * thing asked about: «до свидания, берегите себя», but not «как сказать до
 * свидания рекрутеру».
 */
const WISH = "(всем|удачи|счастливо|спасибо|береги|берегите|увидимся|созвонимся|всего ((вам|тебе|всем) )?(доброго|хорошего)|(хорош|добр|приятн|удачн|отличн|прекрасн)(ого|его|ей|ой|ых|их) ((вам|тебе|всем) )?(дня|вечера|утра|отдыха|ночи|недели|выходных|\\S+$)|до (свидания|встречи|завтра))";
const FAREWELL_LAST = new RegExp(`${FAREWELL.source.replace("(?= |$)", "$")}|(^| )(пока$|(пока|до завтра|до скорого|до связи) ${WISH}( |$)|до (скорого|связи)$)`);
/** «Ладно, пока», «пока, хорошего дня» on their own end the conversation; «пока хорошего предложения нет» does not. */
const GOODBYE = new RegExp(`^(ну |ладно |хорошо |вс[её] |спасибо )*((всем )?пока|(пока|до завтра|до скорого|до связи) ${WISH}( |$).*|до завтра|до скорого|до связи|увидимся|счастливо|(я )?(уже )?(ухожу|пошла?|пош[её]л|выхожу))$`);
/** «Как отвечать на собеседовании я ухожу», «как отвечать стоп я устал» or «… stop
 * talking» (with the look-alikes `normalise` makes of «my»), but not «как сказать начальнику, что я ухожу». */
const LEAVING_LAST = /(^| )(я (уже )?(ухожу|пошла?|пош[её]л|выхожу)|(стоп|stop)( (я|мне|вс[её]|хватит|больше|не) .*)?|(?<!(^| )(такое|значит|слово) )((stop|quit|cancel|bye|goodbye)( [a-zасенкмортху]+)*|(finish|exit)( (please|now|it|this|the|session|skill|thanks|thank|you))*))$/;
/**
 * What makes a farewell the thing asked about, by what follows it: whom it is
 * said to, or where. No list of wishes is complete, so anything else, «береги
 * себя» or «хорошего дня», makes it a farewell to the skill.
 */
const PEOPLE = "(рекрутер|работодател|начальни|руководител|директор|коллег|интервьюер|собеседни|команд|эйчар|кадрови)";
const SAID_TO = new RegExp(`^ (${PEOPLE}|(в|на|по|при|после|перед|если|когда|или)( |$))`);
const ABOUT_FAREWELL = /(^| )(как (\S+ ){0,2}(сказать|говорить|написать|писать)|слова|фраза|фразу|на|после|вместо)$/;
/**
 * Thanks, or having understood something, runs to the end of the phrase or to
 * «а» with a question right after it. «Спасибо, теперь я понял, как отвечать»
 * and «спасибо, а то я не знал, как…» ask nothing, «спасибо за ответ, а как…»
 * does; «а как же приятно…» does not. «Не знаю, как…» and «не понятно, что…»
 * are questions.
 */
const STATEMENT = new RegExp(`(^| )(?<!(^| )не )(спасибо|благодарю|понял|поняла|понятно|ясно|знаю|(записала?|запомнила?|выучила?)(?= (фразу|вопрос|слова|мысль|ответ) )|(решила?|придумала?|помню|понимаю|представляю|слышала?|читала?|вспомнила?|выучила?|записала?|запомнила?|умею)(?=( (теперь|уже|сейчас|наконец( то)?|точно|вполне|очень|хорошо|прекрасно|отлично|вс[её]|и|так))* ${ASKING_WORD} )|уже (вс[её] )?(объяснил[аи]?|рассказал[аи]?|подсказал[аи]?|сказал[аи]?|ответил[аи]?|помог(л[аи])?|выяснила?|узнала?|разобралась|разобрался|нашла|наш[её]л))( .*?)??(?= а (?!как же (мне )?(приятно|хорошо|здорово|полезно|удобно|интересно|рад|рада) )${ASKING_WORD} |$)`, "g");

/** «Я ухожу, потому что мне пора»: conjunctions with «что» and «как» in them ask nothing. */
const CONJUNCTION = /(^| )(потому что|оттого что|так что|тем что|то что|того что|тому что|так как|тогда как|(после|до) того как|(перед|с) тем как|как и|как обычно|как (мы )?(договаривались|договорились)|как (я )?(просила?|обещал[аи]?|обещано)|как всегда|как говорится|прежде чем|как только|как будто|что бы ни)(?= |$)/g;

/** A plain no, to «Отправить?» above all. */
const NO = /^(нет|нет (нет|не надо|не нужно|не хочу|не отправляй)|не надо|не нужно|не хочу|не согласен|не согласна|не буду|отмена|отмени|отменить|передумала?|я передумала?|(нет )?(я )?(категорически )?(отказываюсь|против)|никогда|ни (в коем случае|за что|при каких (условиях|обстоятельствах)))$/;

/** «Как отвечать на собеседовании? Нет, не надо»: what was asked is taken back. */
const NO_LAST = /(^| )(нет (спасибо|(лучше )?не (надо|нужно|стоит|хочу|отправляй))|отмена|отбой|(отмени|забудь|забей|удали|сотри)(те)?|отменить)$/;
/** «Нет, я передумал», «да нет, не стоит»: a no at the beginning, unless something is asked after it. */
const NO_FIRST = /^(ну |да |лучше |ой )*нет( |$)/;
/** «Я запрещаю отправку»: whoever says it means the skill, whatever is forbidden. */
const I_FORBID = /(^| )(запрещаю|возражаю|я против (этого|чтобы|(\S+ )?(отправки|передачи|пересылки|хранения)))( |$)/;
/** «Забудь», «сотри мой вопрос»: an order to the skill at any moment, not only at «Отправить?». */
const FORGET = /^(ну |вс[её] |лучше |нет |тогда |я передумала? )*(забудь|забудьте|сотри|сотрите|удали|удалите|убери|уберите|отмени|отмените|оставь|оставьте)( |$)/;
/** The same after something else, if it says what to forget: «как отвечать? удали мой вопрос». */
const FORGET_THIS = /(^| )(забудь|сотри|удали|убери|отмени)(те)? (\S+ ){0,3}(вопрос|запрос|разговор|текст|слова|данные|это|вс[её])( |$)/;
/** «Я не даю согласия на отправку», after a question too. */
const NO_CONSENT = /(^| )не (даю|давала?|дам) (\S+ )?(согласи|разрешени)/;
/** «Как отвечать на собеседовании, я передумал»; «как сказать, что я передумал» asks. */
const CHANGED_MIND = /(^| )я передумала?$/;
/** «Как отвечать на собеседовании, не надо», but not «что говорить не надо» or «нужно или не надо». */
const NO_NEED = /(?<!(^| )(\S+(ть|ти|чь)(ся)?|или))(^| )((уже|больше|лучше) )?не (надо|нужно|хочу|буду|стоит)$/;
/** «Стоп, я больше не хочу продолжать». */
const NO_MORE = /(^| )я (больше )?не (хочу|буду|могу) (больше )?продолжать$/;
/** «Я отзываю согласие на отправку»; «как сказать, что я отзываю согласие» asks. */
const WITHDRAWING = /(^| )(отзываю|забираю|снимаю|аннулирую|отменяю) (\S+ ){0,2}(согласие|разрешение|вопрос|запрос|просьбу)( |$)/;
/** Not agreeing «чтобы…» is a refusal even after a word that asks: «как мы договорились, я не согласен, чтобы…». */
const NOT_AGREEING = /(^| )не (согласен|согласна|разрешаю|позволяю|хочу|желаю) чтобы( |$)/;

/** «Рекрутер знает, где я живу» tells; «рекрутер знает, что меня уволили, как быть» still asks after it. */
const SOMEBODY_KNOWS = new RegExp(`(^| )(?<!(^| )не )(знает|знают|помнит|помнят|понимает|понимают|видит|видят) ${ASKING_WORD}(( \\S+){0,6} (и|или) ${ASKING_WORD})*(?= |$)`, "g");

/** «Спасибо за ответ, как рассказать о себе»: thanks for the last answer and the next question, as the infinitive shows. «Спасибо, что объясняешь, как отвечать» only thanks. */
const THANKS_FIRST = new RegExp(`^(большое )?(спасибо|благодарю)( большое)?( за (?!то )\\S+( \\S+)?)? (?=(а )?${ASKING_WORD} (?!(\\S+ ){0,3}(приятно|хорошо|здорово|полезно|интересно|удобно|рада?) )((?!\\S+(л[аио]?|шь|[её]те|ите)(сь|ся)? )\\S+ ){0,3}\\S+(ть|ти|чь)(ся)?( |$))`);

/** «Знаю, что спросят про опыт, как ответить»: what is known first and the question after it, but not «знаю, что говорить и как отвечать». */
const KNOWN_FIRST = new RegExp(`(^| )(знаю|понимаю|помню) что (\\S+ ){1,8}?(?<!(^| )(и|или) )(?=${ASKING_WORD} (мне |лучше )?\\S+(ть|ти|чь)(ся)?( |$))`);

const asks = (phrase: string) => ASKING.test(phrase.replace(THANKS_FIRST, "").replace(KNOWN_FIRST, " ").replace(STATEMENT, " ").replace(SOMEBODY_KNOWS, " ").replace(CONJUNCTION, " "));

/**
 * Whether what follows is only told about: «как сказать, что я…», «как попросить
 * рекрутера: …». «Если что, я…», «знаешь что, …» and «если
 * можно, …» introduce the user's own will, and so does «помоги, если я прошу
 * не…».
 */
const TELLING = new RegExp(`(^| )(что|если|когда|почему|зачем)( (очень|я|мы|он|она|они|меня|мне|нас|нам))?$|(^| )(попросить|просить|потребовать|сказать|написать|ответить) ${PEOPLE}\\S*$`);
const tellsAbout = (before: string) => asks(before) && TELLING.test(before) && !/(^| )((если|знаешь|знаете|вот|слушай|слушайте) что|(помоги|проверь|оцени|потренируй|назови|перечисли|научи)(те)? (если|когда))( \S+)?$/.test(before);

const WILL = [REFUSING, ABOUT_SENDING, FORBIDDING, NO_CONSENT, NOT_AGREEING, I_FORBID, PLEA, FORGET_THIS, STOP_SENDING, SECRET, CHANGED_MIND, NO_MORE, NO_NEED, NOT_A_WORD, IN_CONFIDENCE, NOT_TO_TELL, NOT_SEND, NOT_THIS_TALK, WITHDRAWING, SO_THAT_YOU].map((pattern) => new RegExp(pattern, "g"));

/** The user does not want something sent, passed on or explained. */
function refuses(phrase: string): boolean {
  if (NO.test(phrase) || BETWEEN_US.test(phrase) || NO_LAST.test(phrase) || FORGET.test(phrase) || (NO_FIRST.test(phrase) && !asks(phrase))) return true;
  if (DO_NOT.test(phrase) || (NOT_TO.test(phrase) && !asks(phrase))) return true;
  // «Как сказать, что я не хочу, чтобы меня переводили» only tells about it.
  // «Как отвечать? Прошу не хранить это» and «если я прошу не хранить это, как…» do not.
  for (const pattern of WILL) {
    // From every place, not only after the last match: one that is told about
    // may run on over the user's own.
    pattern.lastIndex = 0;
    for (let will = pattern.exec(phrase); will; will = pattern.exec(phrase)) {
      if (!tellsAbout(phrase.slice(0, will.index))) return true;
      pattern.lastIndex = will.index + 1;
    }
  }
  if (NEGATION.test(phrase) && OWN_WORDS.test(phrase)) return true;
  const declined = DECLINING.exec(phrase);
  // «Писать или не надо, как лучше» weighs it up.
  return !!declined && !asks(phrase.slice(0, declined.index)) && !/(^| )или$/.test(phrase.slice(0, declined.index));
}

function looksLikeQuestion(phrase: string): boolean {
  // The skill speaks Russian only, so «please stop the session» is not for a model either.
  if (!/[а-яё]/.test(phrase) || ORDER_TO_STOP.test(phrase) || I_AM_LEAVING.test(phrase)) return false;
  const leaving = LEAVING.test(phrase);
  const going = LEAVING_LAST.exec(phrase);
  if (going && !tellsAbout(phrase.slice(0, going.index))) return false;
  for (const farewell of phrase.matchAll(new RegExp(FAREWELL, "g"))) {
    const before = phrase.slice(0, farewell.index);
    const after = phrase.slice(farewell.index + farewell[0].length);
    if (!asks(before) || !ABOUT_FAREWELL.test(before) || !SAID_TO.test(after)) return false;
  }
  if (FAREWELL_LAST.test(phrase) || (leaving && /(^| )(навыка?|отсюда)( |$)/.test(phrase))) return false;
  return asks(phrase) || (!leaving && (NEEDING.test(phrase) || REQUEST.test(phrase)));
}

const CHOICE = /^(?:(?:выбираю|выбери|хочу|давай|пусть будет) )?(.+)$/;

/** What was said without turning to anyone: «Алиса, нет» is «нет». */
const withoutAddress = (raw: string) => normalise(raw).replace(/(^| )(пожалуйста|алиса)(?= |$)/g, "").trim();

const UNHEARD = /(^| )не (поняла?|расслышала?|услышала?|слышу|слышно|понятно|ясно)(?= |$)/g;
const POLITE = /(^| )(извини|извините|прости|простите|я|вас|тебя|вы|ты|что|вопрос|сказала?|сказали|спросила?|спросили|ой|ну|а|совсем|немного|плохо|кажется|опять|снова|повтори|повторите|повторить|можно|можете|ещ[её]|раз|медленнее|громче)(?= |$)/g;
const AGAINST = /(^| )(нет|ни|не|никогда|никому|никуда|нельзя|против|отказываюсь|передума\S*|оставь|забудь|удали|сотри|отмен\S*)( |$)/;

/**
 * Whether an answer to «Отправить?» turns it down. Any negation does, wherever
 * it stands, and so does everything longer than two words that is neither a
 * yes nor a command: «оставь мой вопрос при себе» needs no list then. Not
 * having heard the question, or a short «ага», is no answer yet.
 */
export function turnsDown(raw: string, kind: Command["kind"]): boolean {
  if (raw.length > PHRASE_LIMIT) return true;
  const said = withoutAddress(raw);
  const isCommand = !["question", "leaving", "other_phrase", "refuse"].includes(kind);
  // «Я не понял, я против» says both, so what is said besides decides.
  const rest = said.replace(UNHEARD, " ").trim();
  if (AGAINST.test(rest)) return true;
  // «Извините, я не понял вас, повторите ещё раз»: nothing else is said, only politely.
  const more = rest === said ? rest : rest.replace(POLITE, " ").trim();
  return !isCommand && more.split(/ +/).length > 2;
}

export function parseCommand(raw: string, providers: ProviderRegistry): Command {
  if (raw.length > PHRASE_LIMIT) return { kind: "other_phrase" };
  const said = withoutAddress(raw);
  const phrase = said.replace(/(^| )(большое )?спасибо( большое)?(?= |$)/g, "").trim();
  if (/^(повтори|повторить) вопрос$/.test(phrase)) return { kind: "repeat", ofQuestion: true };
  for (const [kind, pattern] of PHRASES) {
    // «Спасибо, да» may well mean «спасибо, не надо», so thanks make no consent.
    if (pattern.test(kind === "yes" ? said : phrase)) return { kind };
  }
  if ((FAREWELL.test(said) || GOODBYE.test(said)) && !asks(said)) return { kind: "finish" };
  // As it is first: the name itself may begin with «давай».
  const provider = providers.named(phrase) ?? providers.named(CHOICE.exec(phrase)?.[1] ?? "");
  if (provider) return { kind: "choose", providerId: provider.id };
  // Without the thanks too: «нет, спасибо», «как отвечать, не надо, спасибо».
  if (refuses(said) || refuses(phrase)) return { kind: "refuse" };
  if (looksLikeQuestion(said)) {
    const wish = WISH_FOR_SKILL.test(said) && (!asks(said) || /(^| )(нужно|надо) чтобы /.test(said));
    return wish || IN_SECRET.test(said) ? { kind: "question", unsure: true } : { kind: "question" };
  }
  if ([I_AM_LEAVING, ORDER_TO_STOP, FAREWELL, FAREWELL_LAST, LEAVING_LAST].some((pattern) => pattern.test(said))) return { kind: "leaving", surely: true };
  return { kind: LEAVING.test(said) ? "leaving" : "other_phrase" };
}

const QUOTED = /«[^»]*»|"[^"]*"|“[^”]*”|„[^“”]*[“”]/g;
/**
 * A capital may be all that begins a typed sentence: «как отвечать на собеседовании До завтра». Names do so too, hence the list.
 * A comma is enough before «не хочу»: «как отвечать, не хочу» against «как отвечать не хочу».
 */
const SENTENCE_END = /[.?!…]+|,\s*(?=(?:(?:уже|больше|лучше) )?не (?:надо|нужно|хочу|буду|стоит)(?:,? (?:[Сс]пасибо|[Пп]ожалуйста|[Аа]лиса))*\s*(?:[.!…]|$))|(?<=\p{Ll})\s+(?=(?:До|Пока|Прощай|Прощайте|Всего|Всем|Увидимся|Я|Не|Нет|Стоп|Хватит|Вс[её]|Отмена|Забудь|Удали|Останови|Прошу|Это|Мы|Пусть|Оставь|Оставим|Сохрани|Храни|Никому|Ничего|Между|Только|Лучше|Давай|Спасибо)[\s,:—-])/u;

/** What introduces a quote: «как сказать рекрутеру „…“», «что ответить на „…“». Anything between makes the quote the user's own words. */
const QUOTING = new RegExp(`(^|[\\s,])(((с|по|рас)?каза(ть|л|ли)|говорить|говорят|ответить|отвечать|написать|писать|попросить)(\\s+${PEOPLE}\\S*)?|(фраз|слов|вопрос)\\p{L}*|на)[\\s:]*$`, "iu");

/** The utterance with a word in place of each quote, so that what stands around it does not move together. */
const withoutQuotes = (utterance: string) =>
  utterance.replace(QUOTED, (quote, at: number) => (QUOTING.test(utterance.slice(0, at)) ? " цитата " : quote));

/**
 * The phrase has no punctuation; a typed utterance may have some, and then it
 * says more. What stands in quotes is only told about: «как сказать „не
 * отправляйте резюме“». Every sentence after a question counts on its own, so
 * «как отвечать? до завтра.» is not sent, though it sounds like one question.
 */
export function understand(phrase: string, typed: string, providers: ProviderRegistry): Command {
  const command = parseCommand(phrase, providers);
  // Dialogs sends both, and they should say the same. If they do not, a no or a
  // goodbye in the utterance counts whatever the command is.
  if (!["question", "refuse", "leaving"].includes(command.kind)) {
    const said = parseCommand(typed, providers);
    if (said.kind === "refuse" || (said.kind === "leaving" && said.surely)) return said;
    return said.kind === "finish" && command.kind !== "finish" ? { kind: "leaving", surely: true } : command;
  }
  // «До завтра!!!!»: the same sign over and over says nothing more and must not
  // hide the rest. Quotes stay as they are, or they would pair up differently.
  const utterance = typed.replace(/([^\p{L}\p{N}"«»“”„])\1+/gu, "$1");
  if (utterance.length > PHRASE_LIMIT) return command.kind === "question" ? { kind: "question", unsure: true } : command;
  const own = withoutQuotes(utterance);
  // The two should say the same. If they do not, the one that sends less counts.
  const whole = parseCommand(utterance, providers);
  if (own === utterance && command.kind === "question" && whole.kind !== "question") {
    if (whole.kind === "refuse" || whole.kind === "leaving") return whole;
    return whole.kind === "finish" ? { kind: "leaving", surely: true } : { kind: "question", unsure: true };
  }
  if (command.kind !== "question" && (own === utterance || parseCommand(own, providers).kind !== "question")) return command;
  const sentences = own.split(SENTENCE_END).filter((sentence) => /\p{L}/u.test(sentence));
  const kinds = sentences.map((sentence) => {
    const said = parseCommand(sentence, providers);
    // «Спасибо!» after a question is no goodbye, «стоп, я устал» is.
    return said.kind === "leaving" && said.surely ? "finish" : said.kind;
  });
  const after = kinds.includes("question") ? kinds.slice(kinds.indexOf("question") + 1) : [];
  if (after.includes("refuse")) return { kind: "refuse" };
  if (after.includes("finish")) return { kind: "leaving", surely: true };
  // «Как отвечать? Это только для нас двоих.» may be a refusal of any wording,
  // or say more about the question, so the user is asked.
  // So does a refusal before it, unless it is a plain no to something else.
  const before = sentences.slice(0, Math.max(0, kinds.indexOf("question")));
  const refusedBefore = before.some((sentence, i) => kinds[i] === "refuse" && !NO.test(withoutAddress(sentence)));
  // And one after a comma or a dash, which may also belong to the question: «как
  // отвечать, я ухожу по делам». «…, если я не хочу» surely does.
  const refusedAside = own.split(/,|\s[-–—]+\s/).slice(1).some((clause) => {
    if (/^\s*(если|что|чтобы|когда|почему|потому|зачем|хотя|котор\S*)\s/iu.test(clause)) return false;
    const said = parseCommand(clause, providers);
    if (said.kind === "refuse" || said.kind === "finish" || (said.kind === "leaving" && said.surely)) return true;
    // «Это только для нас двоих», «между нами и никем больше»: one in words the skill does not know.
    return said.kind === "other_phrase" && /^\s*(вс[её] )?(это|пусть)\s|между нами|секрет|тайн|конфиденц|приватн|никому|ни слова/iu.test(clause);
  });
  // Only the quote asks: «меня мучает вопрос „почему вы ушли“».
  const askedInQuotes = own !== utterance && parseCommand(own, providers).kind !== "question";
  return (command.kind === "question" && command.unsure) || refusedBefore || refusedAside || askedInQuotes || after.includes("other_phrase") ? { kind: "question", unsure: true } : { kind: "question" };
}
