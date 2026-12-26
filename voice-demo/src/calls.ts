import type { Cost, Provider, ProviderRequest, ProviderResult } from "./providers/types.ts";

export type CallStatus = "ok" | "unavailable" | "timeout" | "cancelled";

interface CallRecord {
  provider: string;
  status: CallStatus | "pending";
  late: boolean;
  cost?: Cost;
}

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

/**
 * One record per model call, keyed by turn id. A late answer completes the
 * record of its call instead of adding one, so a call is counted once.
 */
export class CallLedger {
  private readonly records = new Map<string, CallRecord>();

  /** False when this call is already recorded; the caller must not make it again. */
  begin(turnId: string, provider: string): boolean {
    if (this.records.has(turnId)) return false;
    this.records.set(turnId, { provider, status: "pending", late: false });
    return true;
  }

  settle(turnId: string, status: CallStatus, cost?: Cost): void {
    const record = this.records.get(turnId);
    if (!record || record.status !== "pending") return;
    record.status = status;
    record.cost = cost;
  }

  /** Returns false when the late answer of this call was already recorded. */
  late(turnId: string, cost?: Cost): boolean {
    const record = this.records.get(turnId);
    if (!record || record.status === "pending" || record.late) return false;
    record.late = true;
    record.cost ??= cost;
    return true;
  }

  totals(): Record<string, ProviderTotals> {
    const totals: Record<string, ProviderTotals> = {};
    for (const { provider, status, late, cost } of this.records.values()) {
      const t = totals[provider] ??= {
        calls: 0, ok: 0, unavailable: 0, timeout: 0, cancelled: 0, pending: 0, late: 0,
        cost: { known: {}, unknownCalls: 0 },
      };
      t.calls++;
      t[status]++;
      if (late) t.late++;
      if (cost) t.cost.known[cost.currency] = (t.cost.known[cost.currency] ?? 0) + cost.amount;
      else t.cost.unknownCalls++;
    }
    return totals;
  }
}

export interface CallOutcome {
  status: CallStatus;
  text: string;
  durationMs: number;
  cost?: Cost;
}

/**
 * Asks a provider and stops waiting at the deadline or on cancellation,
 * whether or not the provider honours the abort signal. An answer that comes
 * afterwards is reported to `onLate` without its text and is otherwise
 * dropped.
 */
export function callWithDeadline(
  provider: Provider,
  request: Omit<ProviderRequest, "signal">,
  cancel: AbortSignal,
  onLate: (result: Pick<ProviderResult, "status" | "cost">, durationMs: number) => void,
): Promise<CallOutcome> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const abort = new AbortController();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (status: CallStatus, text = "", cost?: Cost): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cancel.removeEventListener("abort", onCancel);
      resolve({ status, text, durationMs: elapsed(), cost });
      if (status === "timeout" || status === "cancelled") abort.abort();
    };
    const onCancel = () => finish("cancelled");
    const timer = setTimeout(() => finish("timeout"), Math.max(0, request.deadlineAt - Date.now()));
    cancel.addEventListener("abort", onCancel);
    if (cancel.aborted) return onCancel();

    // The async wrapper turns a synchronous throw into a rejection.
    (async () => provider.ask({ ...request, signal: abort.signal }))().then(
      (result) => {
        if (settled) return onLate({ status: result.status, cost: result.cost }, elapsed());
        const ok = result.status === "ok" && typeof result.text === "string" && result.text.trim() !== "";
        finish(ok ? "ok" : "unavailable", ok ? result.text : "", result.cost);
      },
      // The error itself is not kept: its message may quote the request.
      () => { if (!settled) finish("unavailable"); },
    );
  });
}
