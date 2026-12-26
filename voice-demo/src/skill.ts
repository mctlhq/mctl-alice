import { createHash, randomUUID } from "node:crypto";
import { CallLedger, callWithDeadline } from "./calls.ts";
import { parseCommand } from "./commands.ts";
import { TEXT_LIMIT, shorten, speakable, type Reply, type Turn } from "./dialogs.ts";
import { logLine, type LogRecord, type LogSink } from "./log.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import type { Provider } from "./providers/types.ts";

/** Dialogs allows 4.5 s for the whole exchange; the rest is left for the network and the reply. */
export const MODEL_WAIT_MS = 3_000;
const SESSION_IDLE_MS = 10 * 60_000;
const MAX_SESSIONS = 1_000;
const MAX_TURNS = 50;
const QUESTION_LIMIT = 500;
/** About half a minute of speech. */
const ANSWER_LIMIT = 450;

type Phase = "choose" | "question" | "confirm" | "asked" | "closed";

interface StoredTurn {
  fingerprint: string;
  reply: Promise<Reply>;
}

interface Session {
  /** Random; stands for the session in the log and in provider requests. */
  ref: string;
  phase: Phase;
  touchedAt: number;
  latestMessageId: number;
  /** Replies by message id, so a repeated delivery gets the same reply without a second call. */
  turns: Map<number, StoredTurn>;
  selected?: Provider;
  /** The provider waiting for the user's «да» in the confirm phase. */
  pending?: Provider;
  question?: string;
  lastAsked?: Provider;
  /** The last reply with a model answer, for «повтори»; empty after a failure. */
  lastAnswer?: Reply;
  answeredBy: Set<string>;
  /** Providers the user has been told about in an earlier reply. */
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
}

const BYE = "Тренировка закончена, вопрос и ответы удалены из памяти навыка. До свидания!";
const OUTDATED = "Этот запрос уже устарел. Продолжим с последнего шага.";
const INTRO = "Здравствуйте! Это «Пробное интервью», демонстрационная версия. "
  + "Задайте вопрос о собеседовании, а потом сравните ответы двух моделей.";

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const fingerprint = (turn: Turn) =>
  createHash("sha256").update(JSON.stringify([turn.isPhrase, turn.command, turn.utterance])).digest("hex");

export class InterviewSkill {
  private readonly providers: ProviderRegistry;
  private readonly log: LogSink;
  private readonly modelWaitMs: number;
  private readonly sessionIdleMs: number;
  private readonly sessions = new Map<string, Session>();
  private readonly outcomes = new Map<string, number>();
  readonly ledger = new CallLedger();

  constructor(options: SkillOptions) {
    this.providers = options.providers;
    this.log = options.log ?? (() => {});
    this.modelWaitMs = options.modelWaitMs ?? MODEL_WAIT_MS;
    this.sessionIdleMs = options.sessionIdleMs ?? SESSION_IDLE_MS;
  }

  /** `receivedAt` is when the request arrived, so a slow body does not extend the wait. */
  handle(turn: Turn, receivedAt = Date.now()): Promise<Reply> {
    this.expire(receivedAt);
    let session = this.sessions.get(turn.conversationKey);
    const known = session?.turns.get(turn.messageId);
    const print = fingerprint(turn);
    if (session && known) {
      session.touchedAt = receivedAt;
      if (known.fingerprint === print) {
        this.record(session, turn, "duplicate");
        return known.reply;
      }
      this.record(session, turn, "conflict");
      return Promise.resolve(this.say("Не разобрала. Повторите, пожалуйста."));
    }
    if (session?.phase === "closed") {
      this.record(session, turn, "after_close");
      return Promise.resolve(this.bye());
    }
    if (session && turn.messageId < session.latestMessageId) {
      this.record(session, turn, "stale");
      return Promise.resolve(this.say(OUTDATED));
    }
    session ??= this.open(turn.conversationKey, receivedAt);
    session.touchedAt = receivedAt;
    session.latestMessageId = turn.messageId;

    const started = performance.now();
    const current = session;
    const reply = this.respond(current, turn, receivedAt + this.modelWaitMs).then(({ reply, outcome }) => {
      this.record(current, turn, outcome, Math.round(performance.now() - started));
      return reply;
    });
    // Closing the session has already dropped the stored turns; only this
    // last reply is kept, and it holds nothing the user said.
    current.turns.set(turn.messageId, { fingerprint: print, reply });
    if (current.turns.size > MAX_TURNS) current.turns.delete(current.turns.keys().next().value!);
    return reply;
  }

  /** Aggregates only: no texts, no users, no sessions. */
  stats(): object {
    return { turns: Object.fromEntries(this.outcomes), providers: this.ledger.totals() };
  }

  /** For tests: what is still held in memory about conversations. */
  inspect(): Array<{ phase: Phase; holdsText: boolean }> {
    return [...this.sessions.values()].map((s) => ({ phase: s.phase, holdsText: s.question !== undefined || s.lastAnswer !== undefined }));
  }

  private open(key: string, now: number): Session {
    if (this.sessions.size >= MAX_SESSIONS) {
      let oldest: string | undefined;
      for (const [k, s] of this.sessions) if (oldest === undefined || s.touchedAt < this.sessions.get(oldest)!.touchedAt) oldest = k;
      this.sessions.get(oldest!)!.cancel.abort();
      this.sessions.delete(oldest!);
    }
    const session: Session = {
      ref: randomUUID(), phase: "choose", touchedAt: now, latestMessageId: -1, turns: new Map(),
      answeredBy: new Set(), disclosed: new Set(), cancel: new AbortController(),
    };
    this.sessions.set(key, session);
    return session;
  }

  /** Also called by the server on a timer, so context goes away without new traffic. */
  expire(now = Date.now()): void {
    for (const [key, session] of this.sessions) {
      if (now - session.touchedAt < this.sessionIdleMs) continue;
      session.cancel.abort();
      this.sessions.delete(key);
      if (session.phase !== "closed") this.log(logLine({ event: "session_expired", session: session.ref }));
    }
  }

  private close(session: Session): Outcome {
    session.phase = "closed";
    session.turns.clear();
    session.disclosed.clear();
    session.selected = undefined;
    this.forgetQuestion(session);
    session.cancel.abort();
    return { reply: this.bye(), outcome: "finished" };
  }

  private forgetQuestion(session: Session): void {
    session.pending = session.question = session.lastAsked = session.lastAnswer = undefined;
    session.answeredBy.clear();
  }

  private async respond(session: Session, turn: Turn, deadlineAt: number): Promise<Outcome> {
    if (!turn.isPhrase) return { reply: this.say(this.hint(session)), outcome: "unsupported_type" };
    // The Dialogs availability check: original_utterance is "ping", command is empty.
    if (turn.utterance.trim().toLowerCase() === "ping") return { reply: this.say("pong"), outcome: "ping" };
    if (turn.isNew) {
      this.forgetQuestion(session);
      session.phase = "choose";
      return { reply: this.say(`${INTRO} ${this.askChoice()}`, this.choiceButtons()), outcome: "started" };
    }
    const command = parseCommand(turn.command, this.providers);
    if (command.kind === "finish") return this.close(session);
    // A session this process does not know: restarted, or idle for too long.
    if (session.turns.size === 0 && command.kind !== "choose") {
      return { reply: this.say(`Начнём сначала: прежний разговор не сохранился. ${this.askChoice()}`, this.choiceButtons()), outcome: "context_lost" };
    }
    switch (command.kind) {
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
      case "other": return this.other(session, turn, deadlineAt);
      case "repeat": return this.repeat(session, turn, deadlineAt);
      case "yes":
        if (session.phase === "confirm") {
          session.disclosed.add(session.pending!.id);
          return this.ask(session, turn, session.pending!, deadlineAt);
        }
        return { reply: this.say(this.hint(session)), outcome: "not_understood" };
    }
    if (session.phase !== "question") return { reply: this.say(this.hint(session)), outcome: "not_understood" };

    if (turn.dangerous) {
      return { reply: this.say("На это я ответить не могу и никуда это не отправила. Задайте вопрос о собеседовании или скажите «завершить»."), outcome: "refused" };
    }
    const question = turn.utterance.trim();
    if (!question) return { reply: this.say(this.hint(session)), outcome: "not_understood" };
    if (question.length > QUESTION_LIMIT) {
      return { reply: this.say("Вопрос получился слишком длинным, я никуда его не отправила. Скажите короче."), outcome: "too_long" };
    }
    session.question = question;
    return this.ask(session, turn, session.selected!, deadlineAt);
  }

  private choose(session: Session, provider: Provider): Outcome {
    session.selected = provider;
    session.phase = "question";
    this.forgetQuestion(session);
    const next = this.providers.next(provider.id, new Set());
    const text = `Выбрана ${provider.name}. ${this.disclose(session, provider, "Ваш вопрос")}`
      + (next ? ` Если потом скажете «другой вариант», ${this.disclose(session, next, "этот же вопрос", false)}` : "")
      + " Задайте вопрос о собеседовании.";
    return { reply: this.say(text, ["Завершить"]), outcome: "model_chosen" };
  }

  private newQuestion(session: Session): Outcome {
    if (!session.selected) return { reply: this.say(this.askChoice(), this.choiceButtons()), outcome: "not_understood" };
    session.phase = "question";
    this.forgetQuestion(session);
    return {
      reply: this.say(`Задайте новый вопрос. ${this.disclose(session, session.selected, "Он")}`, ["Завершить"]),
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
   */
  private async ask(session: Session, turn: Turn, provider: Provider, deadlineAt: number): Promise<Outcome> {
    if (!session.disclosed.has(provider.id)) {
      session.phase = "confirm";
      session.pending = provider;
      // Naming the recipient here is a question: only «да» counts as consent.
      return { reply: this.say(`${this.recipientOf(provider, "Вопрос")} Отправить?`, ["Да", "Завершить"]), outcome: "consent_asked" };
    }
    session.phase = "asked";
    session.pending = undefined;
    session.lastAsked = provider;
    session.lastAnswer = undefined;

    const turnId = `${session.ref}:${turn.messageId}`;
    if (!this.ledger.begin(turnId, provider.id)) return { reply: this.say(this.hint(session)), outcome: "duplicate_call" };
    const call = await callWithDeadline(
      provider,
      { sessionId: session.ref, turnId, model: provider.id, deadlineAt, text: session.question! },
      session.cancel.signal,
      (late, durationMs) => {
        // The text is gone already; only the fact and the cost are kept.
        if (this.ledger.late(turnId, late.cost)) {
          this.log(logLine({ event: "late", session: session.ref, turn: turn.messageId, provider: provider.id, outcome: late.status, duration_ms: durationMs, cost: late.cost ? "known" : "unknown" }));
        }
      },
    );
    // An answer made only of markup or punctuation has nothing to say aloud.
    const spoken = call.status === "ok" ? speakable(call.text) : "";
    const status = call.status === "ok" && !/[\p{L}\p{N}]/u.test(spoken) ? "unavailable" : call.status;
    this.ledger.settle(turnId, status, call.cost);
    this.log(logLine({ event: "call", session: session.ref, turn: turn.messageId, provider: provider.id, outcome: status, duration_ms: call.durationMs, cost: call.cost ? "known" : "unknown" }));

    // The user may have ended the session while the model was thinking.
    if (status === "cancelled" || this.isClosed(session)) return { reply: this.bye(), outcome: "answer_dropped" };
    // Or said something newer: that turn owns the conversation now, and an
    // answer to the older one must not be heard.
    if (session.latestMessageId !== turn.messageId) return { reply: this.say(OUTDATED), outcome: "answer_superseded" };

    if (status !== "ok") {
      const next = this.providers.next(provider.id, session.answeredBy);
      const why = status === "timeout" ? "не успела ответить" : "сейчас недоступна";
      const reply = this.say(
        `${capitalise(provider.name)} ${why}. Скажите «повтори»${next ? " или «другой вариант»" : " или «завершить»"}.`,
        ["Повтори", ...(next ? ["Другой вариант"] : []), "Завершить"],
      );
      return { reply, outcome: `model_${status}` };
    }
    session.answeredBy.add(provider.id);
    const next = this.providers.next(provider.id, session.answeredBy);
    const head = provider.demo ? `Демонстрационный ответ ${provider.nameTo}.` : `Отвечает нейросеть, ${provider.name}.`;
    const tail = next
      ? `Скажите «другой вариант», и ${this.disclose(session, next, "этот же вопрос", false)} Или скажите «завершить».`
      : "Скажите «новый вопрос» или «завершить».";
    const room = Math.min(ANSWER_LIMIT, TEXT_LIMIT - head.length - tail.length - 2);
    const answer = shorten(spoken, room);
    const reply = this.say(`${head} ${answer} ${tail}`, [next ? "Другой вариант" : "Новый вопрос", "Завершить"]);
    session.lastAnswer = reply;
    return { reply, outcome: "model_ok" };
  }

  private isClosed(session: Session): boolean {
    return session.phase === "closed";
  }

  /** Names the recipient and remembers that the user has been told. */
  private disclose(session: Session, provider: Provider, subject: string, capital = true): string {
    session.disclosed.add(provider.id);
    return this.recipientOf(provider, subject, capital);
  }

  /** The registry bounds these names, so no reply that contains them is cut. */
  private recipientOf(provider: Provider, subject: string, capital = true): string {
    return `${capital ? capitalise(subject) : subject} уйдёт ${provider.nameTo}. Получатель: ${provider.recipient}.`;
  }

  private hint(session: Session): string {
    switch (session.phase) {
      case "choose": return this.askChoice();
      case "question": return "Задайте вопрос о собеседовании или скажите «завершить».";
      case "confirm": return "Скажите «да», чтобы отправить вопрос, или «завершить».";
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
    this.outcomes.set(outcome, (this.outcomes.get(outcome) ?? 0) + 1);
    const record: LogRecord = { event: "turn", session: session.ref, turn: turn.messageId, outcome, duration_ms: durationMs };
    this.log(logLine(record));
  }
}
