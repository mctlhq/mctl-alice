import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { CallLedger, callWithDeadline } from "./calls.ts";
import { parseCommand, turnsDown, understand, type Command } from "./commands.ts";
import { TEXT_LIMIT, shorten, speakable, type Reply, type Turn } from "./dialogs.ts";
import { logLine, type LogSink } from "./log.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import type { Provider } from "./providers/types.ts";

/** Dialogs allows 4.5 s for the whole exchange; the rest is left for the network and the reply. */
export const MODEL_WAIT_MS = 3_000;
const SESSION_IDLE_MS = 10 * 60_000;
const MAX_SESSIONS = 1_000;
/** Ended conversations remembered, about 10 MB at most; the oldest go first. */
const MAX_ENDED = 100_000;
const QUESTION_LIMIT = 500;
/** About half a minute of speech. */
const ANSWER_LIMIT = 450;
/** More than enough to find ANSWER_LIMIT characters of speech; keeps clean-up of a huge answer quick. */
const RAW_ANSWER_LIMIT = 10_000;

type Phase = "choose" | "question" | "confirm" | "asked" | "closed";

interface StoredTurn {
  messageId: number;
  fingerprint: string;
  reply: Promise<Reply>;
  /** The reply itself once it is ready; tells it from any other reply under the same message id. */
  ready?: Reply;
}

interface Session {
  key: string;
  /** Random; stands for the session in the log and in provider requests. */
  ref: string;
  phase: Phase;
  touchedAt: number;
  latestMessageId: number;
  /** The message that last entered the skill; see `handle`. */
  entryMessageId: number;
  /**
   * The latest message and its reply, so a repeated delivery gets the same
   * reply without a second call. Earlier replies are not kept: what they
   * suggest saying next no longer fits the conversation.
   */
  last?: StoredTurn;
  selected?: Provider;
  /** A message number was skipped and the user has not been told yet, nor chosen a model since. */
  missed: boolean;
  /** The provider waiting for the user's «да» in the confirm phase. */
  pending?: Provider;
  /**
   * The message whose reply asked for consent to send this question to
   * `pending`, and whether that very reply has been handed over. An earlier
   * request for consent, delivered again, was about another question.
   */
  consent?: { messageId: number; asked: boolean };
  /** The message that first led to «Отправить?» about this question; whatever comes after it may answer that. */
  consentId: number;
  question?: string;
  /** The message that asked it, and its command: with both the same it is the question delivered again. */
  questionId: number;
  questionCommand?: string;
  /** Something was said about this question that the skill did not understand; only «да» sends it now. */
  doubted: boolean;
  lastAsked?: Provider;
  /**
   * The model call the skill is waiting for, at most one per session. After
   * the wait the provider is told to stop, but it may go on for a while; a
   * «повтори» then is a new call and is counted as one. Until the wait ends, only
   * leaving, entering again, a refusal, a new question or another model changes
   * the conversation, and each of them aborts it, so an answer always meets the state
   * it was asked in.
   */
  inFlight?: Promise<Outcome>;
  /** The last reply with a model answer, for «повтори»; empty after a failure. */
  lastAnswer?: Reply;
  answeredBy: Set<string>;
  /** Providers named in a reply that was handed over, see `delivered`. */
  disclosed: Set<string>;
  cancel: AbortController;
}

interface Outcome {
  reply: Reply;
  /** Fixed vocabulary; goes to the log and the counters. */
  outcome: string;
}

export interface SkillOptions {
  providers: ProviderRegistry;
  log?: LogSink;
  modelWaitMs?: number;
  sessionIdleMs?: number;
  maxSessions?: number;
}

const BYE = "Тренировка закончена, вопрос и ответы удалены из памяти навыка. До свидания!";
const BUSY = "Сейчас слишком много разговоров сразу. Попробуйте позже.";
const OUTDATED = "Этот запрос уже устарел. Продолжим с последнего шага.";
const INTRO = "Здравствуйте! Это «Пробное интервью», демонстрационная версия. "
  + "Задайте вопрос о собеседовании, а потом сравните ответы двух моделей.";

/** Words, commas and at most a full stop or an exclamation mark at the end. */
const PLAIN_ANSWER = /^[\p{L}\s,]+[.!]?\s*$/u;

/** What will be heard of an answer: "" when only punctuation is left after markup is removed and the text is cut. */
function toSpeech(answer: string): string {
  const spoken = shorten(speakable(answer.slice(0, RAW_ANSWER_LIMIT)), ANSWER_LIMIT);
  return /[\p{L}\p{N}]/u.test(spoken) ? spoken : "";
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Covers everything a turn says, so a repeated delivery is one that differs in nothing. */
function fingerprint({ conversationKey: _key, messageId: _id, ...content }: Turn): string {
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export class InterviewSkill {
  private readonly providers: ProviderRegistry;
  private readonly log: LogSink;
  private readonly modelWaitMs: number;
  private readonly sessionIdleMs: number;
  private readonly maxSessions: number;
  private readonly sessions = new Map<string, Session>();
  /**
   * Marks of conversations that finished or expired. Dialogs never reuses a
   * session id, so a request for one of them is an old one sent again: it gets
   * the farewell and reaches no model. A mark is a keyed hash; with the key
   * gone at exit, it says nothing about the user.
   */
  private readonly ended = new Set<string>();
  private readonly markKey = randomBytes(32);
  private readonly outcomes = new Map<string, number>();
  readonly ledger = new CallLedger();

  constructor(options: SkillOptions) {
    this.providers = options.providers;
    // A name that is also a command, or is understood as another model, would
    // do something else when its button is pressed.
    for (const p of this.providers.list) {
      for (const name of [p.name, ...p.aliases]) {
        const command = parseCommand(name, this.providers);
        if (command.kind !== "choose" || command.providerId !== p.id) throw new Error(`provider ${p.id}: a name or alias cannot be chosen by voice`);
      }
    }
    this.log = options.log ?? (() => {});
    this.modelWaitMs = options.modelWaitMs ?? MODEL_WAIT_MS;
    this.sessionIdleMs = options.sessionIdleMs ?? SESSION_IDLE_MS;
    this.maxSessions = options.maxSessions ?? MAX_SESSIONS;
  }

  /** `receivedAt` is when the request arrived, so a slow body does not extend the wait. */
  handle(turn: Turn, receivedAt = Date.now()): Promise<Reply> {
    this.expire(receivedAt);
    if (this.ended.has(this.mark(turn.conversationKey))) {
      this.recordOutside(turn, "after_end");
      return Promise.resolve(this.bye());
    }
    let session = this.sessions.get(turn.conversationKey);
    // The Dialogs availability check: original_utterance is "ping", command is
    // empty. It belongs to no conversation, so it opens none and no limit
    // applies. Within a conversation the same request is a turn like any other.
    if (!session && !turn.dangerous && turn.isPhrase && turn.command === "" && turn.utterance === "ping") {
      this.recordOutside(turn, "ping");
      return Promise.resolve(this.say("pong"));
    }
    // Leaving works at any moment: during a call, out of order, or under a
    // message id that is already taken.
    if (parseCommand(turn.command, this.providers).kind === "finish") {
      if (session) this.record(session, turn, "finished");
      else this.recordOutside(turn, "finished");
      this.end(turn.conversationKey, session);
      return Promise.resolve(this.bye());
    }
    const known = session?.last?.messageId === turn.messageId ? session.last : undefined;
    const print = fingerprint(turn);
    if (session && known) {
      session.touchedAt = receivedAt;
      // The same reply once more changes nothing. That goes for an overtaken
      // entry too, as long as its greeting is the last thing that happened.
      if (known.fingerprint === print) {
        this.record(session, turn, "duplicate");
        return known.reply;
      }
      return Promise.resolve(this.interject(session, turn, "conflict", "Не разобрала. Повторите, пожалуйста."));
    }
    // The latest message itself was handled above, unless an entry has replaced
    // it since. An overtaken message is out of date, except an entry not seen before:
    // it still has to drop what was said before it. An entry delivered again
    // must not, or it would wipe the conversation it began.
    const newEntry = turn.isNew && turn.messageId > (session?.entryMessageId ?? -1);
    if (session && turn.messageId <= session.latestMessageId && !newEntry) {
      return Promise.resolve(this.interject(session, turn, "stale", OUTDATED));
    }
    if (!session && this.sessions.size >= this.maxSessions) {
      // Dropping another session would cut off its user. The reply ends this
      // one, so it is marked like any other that ended.
      this.recordOutside(turn, "busy");
      this.end(turn.conversationKey, undefined);
      return Promise.resolve({ text: BUSY, endSession: true, buttons: [] });
    }
    session ??= this.open(turn.conversationKey, receivedAt);
    session.touchedAt = receivedAt;
    // Dialogs numbers messages one by one. After a gap something said earlier is
    // still on its way or lost, for example the choice of another model or a new
    // question. The old question goes at once, with the answer being written to it.
    if (turn.messageId > session.latestMessageId + 1) {
      session.missed = true;
      this.abandonCall(session);
      this.forgetQuestion(session);
      session.phase = session.selected ? "question" : "choose";
    }
    session.latestMessageId = Math.max(session.latestMessageId, turn.messageId);
    if (newEntry) session.entryMessageId = turn.messageId;

    const started = performance.now();
    const current = session;
    const reply = this.respond(current, turn, receivedAt + this.modelWaitMs).then(({ reply, outcome }) => {
      this.record(current, turn, outcome, Math.round(performance.now() - started));
      // Only a reply given while a model is still working has no buttons. That
      // is how the simulator knows that the answer to come is awaited.
      if (reply.buttons.length || reply.endSession || current.inFlight) return reply;
      return { ...reply, buttons: this.offers(current) };
    });
    if (!this.isClosed(current)) {
      const stored: StoredTurn = { messageId: turn.messageId, fingerprint: print, reply };
      current.last = stored;
      void reply.then((ready) => { stored.ready = ready; });
    }
    return reply;
  }

  /**
   * A reply outside the course of the conversation. It may be the last thing
   * the user hears, so a «да» after it is not consent. What was said is not
   * acted upon, except that taking the question back works at any moment, like
   * leaving does.
   */
  private interject(session: Session, turn: Turn, outcome: string, text: string): Reply {
    session.consent = undefined;
    if (this.heed(session, turn) && session.last) {
      // The latest reply may be the answer to that question. It is not kept
      // for another delivery either.
      session.last.reply = Promise.resolve(this.say(OUTDATED));
      session.last.ready = undefined;
    }
    this.record(session, turn, outcome);
    return this.say(text);
  }

  /**
   * The reply to this turn has been handed over to the connection. Only now do
   * the recipients it names count as named, a warning in it as given, and may
   * «да» follow its question.
   *
   * No HTTP server can learn more than this: a response is not acknowledged.
   * The rest is a guarantee of the platform. When a reply does not reach
   * Dialogs within 4.5 seconds, Dialogs ends the session, so a later message
   * in the same session means that Dialogs had the reply:
   * https://yandex.ru/dev/dialogs/alice/doc/ru/wait-response
   */
  delivered(turn: Turn, reply: Reply): void {
    const session = this.sessions.get(turn.conversationKey);
    // Another reply under the same id, such as «Не разобрала», says nothing
    // about the one that was asked for.
    if (!session || session.last?.messageId !== turn.messageId || session.last.ready !== reply) return;
    // Once a newer message is here, the user spoke without this reply. Counting
    // it late could turn a question about consent into consent.
    if (turn.messageId !== session.latestMessageId) return;
    for (const id of reply.names ?? []) session.disclosed.add(id);
    if (reply.warnsOfGap) session.missed = false;
    if (session.consent?.messageId === turn.messageId) session.consent.asked = true;
  }

  /** Aggregates only: no texts, no users, no sessions. */
  stats(): object {
    return { turns: Object.fromEntries(this.outcomes), providers: this.ledger.totals() };
  }

  /** For tests: what is still held in memory about conversations. */
  inspect(): Array<{ phase: Phase; holdsText: boolean }> {
    return [...this.sessions.values()].map((s) => ({ phase: s.phase, holdsText: s.question !== undefined || s.questionCommand !== undefined || s.lastAnswer !== undefined }));
  }

  private open(key: string, now: number): Session {
    const session: Session = {
      key, ref: randomUUID(), phase: "choose", touchedAt: now, latestMessageId: -1, entryMessageId: -1, missed: false, doubted: false, questionId: -1, consentId: -1,
      answeredBy: new Set(), disclosed: new Set(), cancel: new AbortController(),
    };
    this.sessions.set(key, session);
    return session;
  }

  /** Also called by the server on a timer, so context goes away without new traffic. */
  expire(now = Date.now()): void {
    for (const session of this.sessions.values()) {
      if (now - session.touchedAt < this.sessionIdleMs) continue;
      this.end(session.key, session);
      this.log(logLine({ event: "session_expired", session: session.ref }));
    }
  }

  /** Drops everything known about the conversation except that it ended. */
  private end(key: string, session: Session | undefined): void {
    this.sessions.delete(key);
    this.ended.add(this.mark(key));
    if (this.ended.size > MAX_ENDED) this.ended.delete(this.ended.values().next().value!);
    if (!session) return;
    session.phase = "closed";
    this.forgetAll(session);
    session.cancel.abort();
  }

  /** Entering again keeps nothing: neither the replies, nor the model, nor who has been named. */
  private startOver(session: Session): void {
    this.abandonCall(session);
    session.missed = false;
    session.phase = "choose";
    this.forgetAll(session);
  }

  private abandonCall(session: Session): void {
    session.cancel.abort();
    session.cancel = new AbortController();
    session.inFlight = undefined;
  }

  /**
   * What can be said next when a reply does not say it itself. After an answer
   * or a failure it is still about that question: the simulator knows by these
   * buttons that the question has not gone.
   */
  private offers(session: Session): string[] {
    if (session.phase === "confirm") return ["Повтори", "Завершить"];
    if (session.phase !== "asked" || !session.lastAsked) return ["Завершить"];
    if (session.lastAnswer) return session.lastAnswer.buttons;
    return ["Повтори", ...(this.providers.next(session.lastAsked.id, session.answeredBy) ? ["Другой вариант"] : []), "Завершить"];
  }

  /** A no to «Отправить?», in the command or, should the two not say the same, in the utterance. */
  private declines(turn: Turn, said: Command): boolean {
    return turnsDown(turn.command, said.kind) || turnsDown(turn.utterance, parseCommand(turn.utterance, this.providers).kind);
  }

  /**
   * What a phrase that is not acted upon still means for the question held:
   * a refusal or a flag on the question itself takes it back (true), something unclear needs a new «да».
   */
  private heed(session: Session, turn: Turn): boolean {
    if (session.question === undefined) return false;
    const again = turn.utterance.trim() === session.question;
    // A question that Dialogs flags this time goes to nobody else, whichever message it comes under.
    if (again && turn.dangerous) {
      this.takeBack(session);
      return true;
    }
    // Otherwise only what was said after the question is about it: an old refusal
    // delivered again must not take back a newer question, nor must the question itself.
    if (turn.messageId < session.questionId) return false;
    if (again && turn.command === session.questionCommand) return false;
    const said = understand(turn.command, turn.utterance, this.providers);
    // Under the id of «Отправить?» or a later one it may be the answer to that,
    // and there most of what is not a yes is a no.
    const declined = session.phase === "confirm" && turn.messageId >= session.consentId && this.declines(turn, said);
    if (declined || said.kind === "refuse" || (said.kind === "leaving" && said.surely)) {
      this.takeBack(session);
      return true;
    }
    if (["question", "leaving", "other_phrase"].includes(said.kind)) session.doubted = true;
    return false;
  }

  /** The question is not to be sent any more, nor its answer waited for. A question is only held after a choice. */
  private takeBack(session: Session): void {
    this.abandonCall(session);
    this.forgetQuestion(session);
    session.phase = "question";
  }

  private forgetAll(session: Session): void {
    session.last = undefined;
    session.disclosed.clear();
    session.selected = undefined;
    this.forgetQuestion(session);
  }

  private mark(key: string): string {
    return createHmac("sha256", this.markKey).update(key).digest("base64url");
  }

  private forgetQuestion(session: Session): void {
    session.pending = session.consent = session.question = session.questionCommand = session.lastAsked = session.lastAnswer = undefined;
    session.doubted = false;
    session.answeredBy.clear();
  }

  private async respond(session: Session, turn: Turn, deadlineAt: number): Promise<Outcome> {
    // Before anything that may refuse the turn, so that a refused entry does
    // not continue the old conversation.
    if (turn.isNew) this.startOver(session);
    if (!turn.isPhrase) return { reply: this.say(this.hint(session)), outcome: "unsupported_type" };
    if (turn.dangerous) {
      this.heed(session, turn);
      return { reply: this.say(`На это я ответить не могу и никуда это не отправила. ${this.hint(session)}`), outcome: "refused" };
    }
    if (turn.isNew) {
      return { reply: this.say(`${INTRO} ${this.askChoice()}`, this.choiceButtons()), outcome: "started" };
    }
    const said = understand(turn.command, turn.utterance, this.providers);
    // «Отправить?» is waiting for an answer, and most of what is not a yes is a no.
    const command = session.phase === "confirm" && this.declines(turn, said) ? { kind: "refuse" as const } : said;
    if (session.missed && session.selected && ["question", "other", "repeat", "yes"].includes(command.kind)) {
      // `missed` is cleared in `delivered`: until the user can have heard the
      // warning, the next question gets it as well.
      return {
        reply: {
          ...this.say(`Предыдущая реплика до меня не дошла, поэтому я ничего не отправила. Сейчас выбрана ${session.selected.name}. Задайте вопрос заново или выберите модель.`, [...this.choiceButtons(), "Завершить"]),
          warnsOfGap: true,
        },
        outcome: "gap",
      };
    }
    // What was not understood may well have been a refusal: «это только
    // для нас двоих». No list of those is complete, so from here on the
    // question goes nowhere without a new «да», whoever has been named.
    if (session.question !== undefined && ["question", "leaving", "other_phrase"].includes(command.kind)) session.doubted = true;
    // Nor does it go on a command that the utterance does not bear out.
    if ((command.kind === "other" || command.kind === "repeat") && parseCommand(turn.utterance, this.providers).kind !== command.kind) session.doubted = true;
    // Who is surely leaving wants neither the answer nor the question kept, even
    // if the skill still has to hear «завершить» to end the conversation.
    if (command.kind === "leaving" && command.surely && session.question !== undefined) {
      this.takeBack(session);
      return {
        reply: this.say("Прежний вопрос удалён из памяти навыка, ответа на него не будет. Чтобы выйти, скажите «завершить». Если вы хотели что-то спросить, скажите это полнее."),
        outcome: "leaving_unclear",
      };
    }
    // «Повтори вопрос» may ask to hear it, so it sends nothing without «да».
    if (command.kind === "repeat" && command.ofQuestion && session.question !== undefined && !session.lastAnswer && !session.inFlight) session.doubted = true;
    // Of what is said during a call only this changes the conversation, and it
    // aborts the call: its answer would no longer be the one asked for.
    if (session.inFlight && ["choose", "newQuestion", "refuse"].includes(command.kind)) this.abandonCall(session);
    if (session.inFlight) {
      if (command.kind === "repeat") return session.inFlight.then(({ reply }) => ({ reply, outcome: "answer_awaited" }));
      return { reply: this.say("Модель ещё отвечает. Скажите «повтори», чтобы услышать ответ, «новый вопрос» или «завершить»."), outcome: "still_answering" };
    }
    // A session this process does not know: the stand was restarted. It starts from
    // the beginning whatever was said, so it takes a new choice and a new
    // question to reach a model.
    if (!session.last) {
      return { reply: this.say(`Начнём сначала: прежний разговор не сохранился. ${this.askChoice()}`, this.choiceButtons()), outcome: "context_lost" };
    }
    // While consent is awaited, only «да» sends the question. These two would
    // otherwise send it to a provider that has been named earlier.
    if (session.phase === "confirm" && (command.kind === "other" || command.kind === "repeat")) {
      return this.askConsent(session, turn, session.pending!);
    }
    switch (command.kind) {
      // Worded as a statement: a «да» to it must have nothing to agree to.
      case "leaving":
        return {
          reply: this.say("Чтобы выйти, скажите «завершить». Если это вопрос, скажите его полнее: пока я никуда его не отправила."),
          outcome: "leaving_unclear",
        };
      // Moderation expects a summary for the first and a list of commands for the second.
      case "abilities":
        return {
          reply: this.say("Я помогаю подготовиться к собеседованию: вы задаёте вопрос, одна модель отвечает, вторая предлагает другой вариант. "
            + `Перед отправкой я говорю, кому уйдёт текст. ${this.hint(session)}`),
          outcome: "abilities",
        };
      case "help":
        return {
          reply: this.say(`Скажите ${this.providers.list.map((p) => `«${p.name}»`).join(" или ")}, чтобы выбрать модель, а потом задайте вопрос. `
            + "«Другой вариант» отправит этот же вопрос второй модели. «Повтори» повторит ответ. «Новый вопрос» начнёт сначала. "
            + "«Завершить» закончит разговор и удалит его. " + this.hint(session)),
          outcome: "help",
        };
      case "choose": return this.choose(session, this.providers.get(command.providerId));
      case "newQuestion": return this.newQuestion(session);
      case "refuse": return this.refuse(session);
      case "other": return this.other(session, turn, deadlineAt);
      case "repeat": return this.repeat(session, turn, deadlineAt);
      case "yes":
        if (session.phase === "confirm") {
          // «Да» answers the reply just before it, so its number has to be the
          // next one. A gap means that something else was said in between and
          // has not arrived yet. Otherwise consent is asked for again.
          // The command has lost its punctuation, so the utterance decides:
          // «да?» or «да…» does not agree to anything.
          // It also has to say the same as the command.
          const answersConsent = PLAIN_ANSWER.test(turn.utterance) && parseCommand(turn.utterance, this.providers).kind === "yes" && session.consent?.asked && turn.messageId === session.consent.messageId + 1;
          if (!answersConsent) return this.askConsent(session, turn, session.pending!);
          session.disclosed.add(session.pending!.id);
          session.doubted = false;
          return this.ask(session, turn, session.pending!, deadlineAt);
        }
        return { reply: this.say(this.hint(session)), outcome: "not_understood" };
    }
    if (session.phase !== "question") return { reply: this.say(this.hint(session)), outcome: "not_understood" };

    const question = turn.utterance.trim();
    if (!question) return { reply: this.say(this.hint(session)), outcome: "not_understood" };
    if (question.length > QUESTION_LIMIT) {
      return { reply: this.say("Вопрос получился слишком длинным, я никуда его не отправила. Скажите короче."), outcome: "too_long" };
    }
    if (command.kind !== "question") {
      return { reply: this.say("Не похоже на вопрос, поэтому я никуда это не отправила. Начните, например, со слова «как» или скажите «завершить»."), outcome: "not_a_question" };
    }
    session.question = question;
    session.questionId = turn.messageId;
    session.questionCommand = turn.command;
    session.doubted = !!command.unsure;
    return this.ask(session, turn, session.selected!, deadlineAt);
  }

  private choose(session: Session, provider: Provider): Outcome {
    session.missed = false;
    session.selected = provider;
    session.phase = "question";
    this.forgetQuestion(session);
    const next = this.providers.next(provider.id, new Set());
    const text = `Выбрана ${provider.name}. ${this.recipientOf(provider, "Ваш вопрос")}`
      + (next ? ` Если потом скажете «другой вариант», ${this.recipientOf(next, "этот же вопрос", false)}` : "")
      + " Задайте вопрос о собеседовании.";
    return { reply: { ...this.say(text, ["Завершить"]), names: [provider.id, ...(next ? [next.id] : [])] }, outcome: "model_chosen" };
  }

  /** «Нет», «не отправляй»: the question goes, so that no later phrase can send it after all. */
  private refuse(session: Session): Outcome {
    this.forgetQuestion(session);
    session.phase = session.selected ? "question" : "choose";
    const next = session.selected ? "Задайте другой вопрос" : this.askChoice().replace(/\.$/, "");
    return { reply: this.say(`Хорошо, никуда не отправляю и вопрос не храню. ${next} или скажите «завершить».`, ["Завершить"]), outcome: "refused_by_user" };
  }

  private newQuestion(session: Session): Outcome {
    if (!session.selected) return { reply: this.say(this.askChoice(), this.choiceButtons()), outcome: "not_understood" };
    session.phase = "question";
    this.forgetQuestion(session);
    return {
      reply: { ...this.say(`Задайте новый вопрос. ${this.recipientOf(session.selected, "Он")}`, ["Завершить"]), names: [session.selected.id] },
      outcome: "new_question",
    };
  }

  private other(session: Session, turn: Turn, deadlineAt: number): Outcome | Promise<Outcome> {
    if (session.question === undefined || !session.lastAsked) return { reply: this.say(this.hint(session)), outcome: "not_understood" };
    const next = this.providers.next(session.lastAsked.id, session.answeredBy);
    if (!next) {
      const retry = session.lastAnswer ? "" : "«повтори», ";
      return {
        reply: this.say(`Других вариантов нет. Скажите ${retry}«новый вопрос» или «завершить».`, ["Новый вопрос", "Завершить"]),
        outcome: "no_other_model",
      };
    }
    return this.ask(session, turn, next, deadlineAt);
  }

  private repeat(session: Session, turn: Turn, deadlineAt: number): Outcome | Promise<Outcome> {
    if (session.lastAnswer) return { reply: session.lastAnswer, outcome: "answer_repeated" };
    if (session.question === undefined || !session.lastAsked) return { reply: this.say(this.hint(session)), outcome: "not_understood" };
    return this.ask(session, turn, session.lastAsked, deadlineAt);
  }

  /**
   * The only place that sends text out. A provider the user has not been told
   * about in an earlier reply is named first, and nothing is sent until «да».
   * The same goes for a question the user has said something unclear about.
   */
  private ask(session: Session, turn: Turn, provider: Provider, deadlineAt: number): Outcome | Promise<Outcome> {
    if (session.doubted || !session.disclosed.has(provider.id)) return this.askConsent(session, turn, provider);
    session.phase = "asked";
    session.pending = session.consent = undefined;
    session.lastAsked = provider;
    session.lastAnswer = undefined;
    // The request itself took too long to arrive: sending the question now
    // would only pay for an answer nobody hears.
    if (Date.now() >= deadlineAt) return { reply: this.failed(session, provider, "не успела ответить"), outcome: "no_time_to_ask" };
    const answer = this.call(session, turn, provider, deadlineAt).finally(() => {
      if (session.inFlight === answer) session.inFlight = undefined;
    });
    session.inFlight = answer;
    return answer;
  }

  /** Naming the recipient here is a question: only «да» counts as consent. */
  private askConsent(session: Session, turn: Turn, provider: Provider): Outcome {
    if (session.phase !== "confirm") session.consentId = turn.messageId;
    session.phase = "confirm";
    session.pending = provider;
    session.consent = { messageId: turn.messageId, asked: false };
    return { reply: this.say(`${this.recipientOf(provider, "Вопрос")} Отправить?`, ["Да", "Нет", "Завершить"]), outcome: "consent_asked" };
  }

  /** Makes one model call. A turn gets here at most once: a repeated delivery is answered in `handle`. */
  private async call(session: Session, turn: Turn, provider: Provider, deadlineAt: number): Promise<Outcome> {
    // The callback for a late answer may live long after the user has left, so
    // it must not hold the turn, which contains the question.
    const { ref } = session;
    const { messageId } = turn;
    const turnId = `${ref}:${messageId}`;
    const counted = this.ledger.begin(provider.id);
    const call = await callWithDeadline(
      provider,
      { sessionId: ref, turnId, model: provider.id, deadlineAt, text: session.question! },
      toSpeech,
      session.cancel.signal,
      (late, durationMs) => {
        // The text is gone already; only the fact and the cost are kept.
        counted.late(late.cost);
        this.log(logLine({ event: "late", session: ref, turn: messageId, provider: provider.id, outcome: late.status, duration_ms: durationMs, cost: late.cost ? "known" : "unknown" }));
      },
    );
    const { status, text: spoken } = call;
    counted.settle(status, call.cost);
    this.log(logLine({ event: "call", session: ref, turn: messageId, provider: provider.id, outcome: status, duration_ms: call.durationMs, cost: call.cost ? "known" : "unknown" }));

    // The user left or moved on while the model was thinking. Unless they left,
    // the session lives on, so the old request must not end it.
    if (status === "cancelled") return { reply: this.isClosed(session) ? this.bye() : this.say(OUTDATED), outcome: "answer_dropped" };

    if (status !== "ok") {
      return { reply: this.failed(session, provider, status === "timeout" ? "не успела ответить" : "сейчас недоступна"), outcome: `model_${status}` };
    }
    session.answeredBy.add(provider.id);
    const next = this.providers.next(provider.id, session.answeredBy);
    const head = provider.demo ? `Демонстрационный ответ ${provider.nameTo}.` : `Отвечает нейросеть, ${provider.name}.`;
    const tail = next
      ? `Скажите «другой вариант», и ${this.recipientOf(next, "этот же вопрос", false)} Или скажите «завершить».`
      : "Скажите «новый вопрос» или «завершить».";
    // The limits on names and on the answer keep the whole reply under TEXT_LIMIT.
    const reply: Reply = {
      ...this.say(`${head} ${spoken} ${tail}`, [next ? "Другой вариант" : "Новый вопрос", "Завершить"]),
      names: next ? [next.id] : [],
    };
    session.lastAnswer = reply;
    return { reply, outcome: "model_ok" };
  }

  private failed(session: Session, provider: Provider, why: string): Reply {
    const next = this.providers.next(provider.id, session.answeredBy);
    return this.say(
      `${capitalise(provider.name)} ${why}. Скажите «повтори»${next ? " или «другой вариант»" : " или «завершить»"}.`,
      ["Повтори", ...(next ? ["Другой вариант"] : []), "Завершить"],
    );
  }

  private isClosed(session: Session): boolean {
    return session.phase === "closed";
  }

  /** The registry bounds these names, so no reply that contains them is cut. */
  private recipientOf(provider: Provider, subject: string, capital = true): string {
    return `${capital ? capitalise(subject) : subject} уйдёт ${provider.nameTo}. Получатель: ${provider.recipient}.`;
  }

  private hint(session: Session): string {
    switch (session.phase) {
      case "choose": return this.askChoice();
      case "question": return "Задайте вопрос о собеседовании или скажите «завершить».";
      // Not «да»: after this hint it would no longer answer the question about consent.
      case "confirm": return "Скажите «повтори», чтобы снова услышать, кому уйдёт вопрос, или «завершить».";
      default: return "Скажите «другой вариант», «повтори», «новый вопрос» или «завершить».";
    }
  }

  private askChoice(): string {
    return `Выберите: ${this.providers.list.map((p) => p.name).join(" или ")}.`;
  }

  private choiceButtons(): string[] {
    return this.providers.list.map((p) => capitalise(p.name));
  }

  private say(text: string, buttons: string[] = []): Reply {
    return { text: shorten(text, TEXT_LIMIT), endSession: false, buttons };
  }

  private bye(): Reply {
    return { text: BYE, endSession: true, buttons: [] };
  }

  private record(session: Session, turn: Turn, outcome: string, durationMs = 0): void {
    this.count(outcome);
    this.log(logLine({ event: "turn", session: session.ref, turn: turn.messageId, outcome, duration_ms: durationMs }));
  }

  /** For a turn that has no session. */
  private recordOutside(turn: Turn, outcome: string): void {
    this.count(outcome);
    this.log(logLine({ event: "turn", turn: turn.messageId, outcome }));
  }

  private count(outcome: string): void {
    this.outcomes.set(outcome, (this.outcomes.get(outcome) ?? 0) + 1);
  }
}
