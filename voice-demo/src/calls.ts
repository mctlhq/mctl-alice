import type { Cost, Provider, ProviderRequest, ProviderResult } from "./providers/types.ts";

export type CallStatus = "ok" | "unavailable" | "timeout" | "cancelled";

export interface ProviderTotals {
  calls: number;
  ok: number;
  unavailable: number;
  timeout: number;
  cancelled: number;
  pending: number;
  /** Answers that arrived after the skill had stopped waiting; a subset of the calls above. */
  late: number;
  /** Known amounts by currency, and how many calls have no known cost. */
  cost: { known: Record<string, number>; unknownCalls: number };
}

/** One counted call. Both steps take effect once, however often they are called. */
export interface CountedCall {
  settle(status: CallStatus, cost?: Cost): void;
  /** Completes the same call when its answer comes after the wait. */
  late(cost?: Cost): void;
}

/**
 * Running totals of model calls. The ledger keeps no list of calls: whoever
 * waits for a call holds its CountedCall, so a late cost is never lost and
 * memory follows the calls in progress, not the calls ever made.
 */
export class CallLedger {
  private readonly byProvider = new Map<string, ProviderTotals>();

  begin(provider: string): CountedCall {
    let found = this.byProvider.get(provider);
    if (!found) {
      found = {
        calls: 0, ok: 0, unavailable: 0, timeout: 0, cancelled: 0, pending: 0, late: 0,
        cost: { known: {}, unknownCalls: 0 },
      };
      this.byProvider.set(provider, found);
    }
    const totals = found;
    totals.calls++;
    totals.pending++;
    totals.cost.unknownCalls++;
    let settled = false;
    let late = false;
    let costKnown = false;
    const addCost = (cost: Cost | undefined): void => {
      if (costKnown || !isCost(cost)) return;
      const sum = (totals.cost.known[cost.currency] ?? 0) + cost.amount;
      if (!Number.isFinite(sum)) return; // Too large to add up: stays unknown rather than spoiling the total.
      costKnown = true;
      totals.cost.known[cost.currency] = sum;
      totals.cost.unknownCalls--;
    };
    return {
      settle(status, cost) {
        if (settled) return;
        settled = true;
        totals.pending--;
        totals[status]++;
        addCost(cost);
      },
      late(cost) {
        if (!settled || late) return;
        late = true;
        totals.late++;
        addCost(cost);
      },
    };
  }

  totals(): Record<string, ProviderTotals> {
    return structuredClone(Object.fromEntries(this.byProvider));
  }
}

/** A malformed cost stays unknown; it must not spoil the sum. */
function isCost(cost: Cost | undefined): cost is Cost {
  return !!cost && Number.isFinite(cost.amount) && cost.amount >= 0 && typeof cost.currency === "string" && /^[A-Z]{3}$/.test(cost.currency);
}

export interface CallOutcome {
  status: CallStatus;
  text: string;
  durationMs: number;
  cost?: Cost;
}

/**
 * Asks a provider, returns what can be spoken of its answer and stops waiting at the deadline or on cancellation,
 * whether or not the provider honours the abort signal. An answer that comes
 * afterwards is reported to `onLate` without its text and is otherwise
 * dropped.
 *
 * The request object is the only holder of the question here. Its text is
 * emptied when the wait ends, so a provider that is still working keeps a
 * request without the question.
 */
export function callWithDeadline(
  provider: Provider,
  request: Omit<ProviderRequest, "signal">,
  toSpeech: (answer: string) => string,
  cancel: AbortSignal,
  onLate: (result: Pick<ProviderResult, "status" | "cost">, durationMs: number) => void,
): Promise<CallOutcome> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const abort = new AbortController();
  const sent: ProviderRequest = Object.assign(request, { signal: abort.signal });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (status: CallStatus, text = "", cost?: Cost): void => {
      if (settled) return;
      settled = true;
      sent.text = "";
      clearTimeout(timer);
      cancel.removeEventListener("abort", onCancel);
      resolve({ status, text, durationMs: elapsed(), cost });
      if (status === "timeout" || status === "cancelled") abort.abort();
    };
    const onCancel = () => finish("cancelled");
    const timer = setTimeout(() => finish("timeout"), Math.max(0, sent.deadlineAt - Date.now()));
    cancel.addEventListener("abort", onCancel);
    if (cancel.aborted) return onCancel();

    // The async wrapper turns a synchronous throw into a rejection.
    (async () => provider.ask(sent))().then(
      (result: ProviderResult | undefined) => {
        // Providers are plugins: whatever they return, this handler must not throw.
        const text = result?.status === "ok" && typeof result.text === "string" ? toSpeech(result.text) : "";
        const status = text ? "ok" : "unavailable";
        const cost = isCost(result?.cost) ? result.cost : undefined;
        // A provider that blocks the thread holds the timer back too, so the
        // clock decides, not whichever callback happens to run first.
        if (!settled && Date.now() >= sent.deadlineAt) finish("timeout");
        if (settled) {
          const durationMs = elapsed();
          // After the caller has seen the timeout and settled the call.
          setImmediate(() => onLate({ status, cost }, durationMs));
          return;
        }
        finish(status, text, cost);
      },
      // The error itself is not kept: its message may quote the request.
      // After the wait it is not a late answer either: usually the provider has
      // just obeyed the abort signal.
      () => finish(Date.now() >= sent.deadlineAt ? "timeout" : "unavailable"),
    );
  });
}
