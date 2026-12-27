/** The part of the Yandex Dialogs webhook protocol the skill uses. */

export const TEXT_LIMIT = 1024;

export interface Turn {
  /** Identifies the conversation across users and devices; never logged. */
  conversationKey: string;
  messageId: number;
  isNew: boolean;
  /** Normalised by Yandex: lower case, no punctuation. Used to match commands. */
  command: string;
  /** As recognised. Used as the question text. */
  utterance: string;
  /** False for buttons with a payload, purchases and other non-phrase requests. */
  isPhrase: boolean;
  /** Yandex marks phrases about self-harm, threats and the like. */
  dangerous: boolean;
}

export interface Reply {
  text: string;
  endSession: boolean;
  buttons: string[];
  /** Providers this reply names as recipients. They count as named once the reply has been handed over. */
  names?: string[];
  /** This reply warns that a message was missed. The warning counts once it has been handed over. */
  warnsOfGap?: boolean;
}

const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 256;

/** Returns null for a body that is not a well-formed Dialogs request. */
export function parseTurn(body: unknown): Turn | null {
  if (!isObject(body) || !isObject(body.session) || !isObject(body.request)) return null;
  const { session, request } = body;
  if (!isId(session.session_id) || !isId(session.skill_id)) return null;
  if (!Number.isSafeInteger(session.message_id) || session.message_id < 0) return null;
  // application_id is always present; user_id only for a signed-in user, and
  // session.user_id is its deprecated predecessor. One that is there but cannot
  // be read is a malformed request, not an old one.
  const application = session.application === undefined ? session.user_id : isObject(session.application) && session.application.application_id;
  if (!isId(application)) return null;
  if (typeof session.new !== "boolean" || typeof request.type !== "string") return null;
  // The safety flag is present only when it applies. One that cannot be read
  // is a malformed request, not a safe phrase.
  const markup = request.markup === undefined ? {} : request.markup;
  if (!isObject(markup) || !["boolean", "undefined"].includes(typeof markup.dangerous_context)) return null;
  const isPhrase = request.type === "SimpleUtterance";
  if (isPhrase && (typeof request.command !== "string" || typeof request.original_utterance !== "string")) return null;
  return {
    // JSON keeps the parts apart whatever characters they contain.
    conversationKey: JSON.stringify([session.skill_id, application, session.session_id]),
    messageId: session.message_id,
    isNew: session.new,
    command: isPhrase ? request.command : "",
    utterance: isPhrase ? request.original_utterance : "",
    isPhrase,
    dangerous: markup.dangerous_context === true,
  };
}

export function renderReply(reply: Reply): object {
  return {
    response: {
      text: reply.text,
      tts: reply.text,
      buttons: reply.buttons.map((title) => ({ title, hide: true })),
      end_session: reply.endSession,
    },
    version: "1.0",
  };
}

/**
 * Model output is untrusted text that goes to a speech synthesiser: tags
 * (<speaker audio=…>), pauses and phonemes (sil <[500]>, <[…]>), markdown and
 * control characters are removed, so it can only be read out as words.
 */
export function speakable(text: string): string {
  return text
    .replace(/sil\s*<\[[^\]]*\]>/gi, " ")
    .replace(/<\[[^\]]*\]>/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/[<>*_#`~|[\]{}\\]/g, " ")
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim();
}

/** Cuts at the last sentence end that fits, else at a word, adding an ellipsis. */
export function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const head = text.slice(0, limit);
  const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  if (sentence > limit / 2) return head.slice(0, sentence + 1);
  const room = head.slice(0, limit - 1);
  const word = room.lastIndexOf(" ");
  return `${(word > 0 ? room.slice(0, word) : room).replace(/[\s,;:.–—-]+$/, "")}…`;
}
