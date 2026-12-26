/**
 * The contract between the skill and a model provider. Nothing here knows
 * about Yandex Dialogs, and a provider never sees a Yandex identifier: the
 * session and turn ids are random references made by the skill.
 */

export interface ProviderRequest {
  /** Random id of the conversation; not the Yandex session id. */
  sessionId: string;
  /** Unique per model call. A real provider can use it as an idempotency key. */
  turnId: string;
  /** Id of the chosen model, as registered. */
  model: string;
  /** Epoch milliseconds after which the answer will not be spoken. */
  deadlineAt: number;
  /**
   * The user's question. Never log it. The skill empties this field when it
   * stops waiting, so read it at once and keep no copy longer than needed.
   */
  text: string;
  /** Aborted at the deadline and when the user ends the session. */
  signal: AbortSignal;
}

export interface Cost {
  amount: number;
  currency: string;
}

export interface ProviderResult {
  status: "ok" | "unavailable";
  /** Empty unless status is "ok". */
  text: string;
  durationMs: number;
  /** Absent means unknown, never zero. */
  cost?: Cost;
}

export interface Provider {
  id: string;
  /** How the model is called aloud, in the nominative: «модель А». */
  name: string;
  /** Dative form: «модели А». */
  nameTo: string;
  /** Who receives the text, spoken before the first call to this provider. */
  recipient: string;
  /** Spoken choices, lower case: "а", "первая". */
  aliases: string[];
  /** Simulated answers are announced as such. */
  demo: boolean;
  ask(request: ProviderRequest): Promise<ProviderResult>;
}
