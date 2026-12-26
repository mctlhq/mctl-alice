import type { Cost, Provider, ProviderRequest, ProviderResult } from "./providers/types.ts";

export type CallStatus = "ok" | "unavailable" | "timeout" | "cancelled";

interface CallRecord {
  totals: ProviderTotals;
  pending: boolean;
  late: boolean;
  costKnown: boolean;
}

/** Enough to match late answers; older finished calls live on in the totals only. */
const MAX_RECORDS = 1_000;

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
 * Counts model calls, one per turn id. A late answer completes its call
 * instead of adding one. Totals are kept as they change and only recent calls
 * are remembered, so neither memory nor reading the totals grows with use.
 */
export class CallLedger {
  private readonly records = new Map<string, CallRecord>();
  private readonly byProvider = new Map<string, ProviderTotals>();

  /** How many calls are remembered one by one. */
  get size(): number {
    return this.records.size;
  }

  /** False when this call is already recorded; the caller must not make it again. */
  begin(turnId: string, provider: string): boolean {
    if (this.records.has(turnId)) return false;
    let totals = this.byProvider.get(provider);
    if (!totals) {
      totals = {
        calls: 0, ok: 0, unavailable: 0, timeout: 0, cancelled: 0, pending: 0, late: 0,
        cost: { known: {}, unknownCalls: 0 },
      };
      this.byProvider.set(provider, totals);
    }
    totals.calls++;
    totals.pending++;
    totals.cost.unknownCalls++;
    this.records.set(turnId, { totals, pending: true, late: false, costKnown: false });
    if (this.records.size > MAX_RECORDS) {
      // A pending call ends within the wait, so the oldest finished one is near the front.
      for (const [id, record] of this.records) if (!record.pending) { this.records.delete(id); break; }
    }
    return true;
  }

  settle(turnId: string, status: CallStatus, cost?: Cost): void {
    const record = this.records.get(turnId);
    if (!record?.pending) return;
    record.pending = false;
    record.totals.pending--;
    record.totals[status]++;
    this.addCost(record, cost);
  }

  /** Returns false when the late answer of this call was already recorded, or the call is no longer remembered. */
  late(turnId: string, cost?: Cost): boolean {
    const record = this.records.get(turnId);
    if (!record || record.pending || record.late) return false;
    record.late = true;
    record.totals.late++;
    this.addCost(record, cost);
    return true;
  }

  totals(): Record<string, ProviderTotals> {
    return structuredClone(Object.fromEntries(this.byProvider));
  }

  private addCost(record: CallRecord, cost: Cost | undefined): void {
    if (!cost || record.costKnown) return;
    record.costKnown = true;
    const { known } = record.totals.cost;
    known[cost.currency] = (known[cost.currency] ?? 0) + cost.amount;
    record.totals.cost.unknownCalls--;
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
        // A provider that blocks the thread holds the timer back too, so the
        // clock decides, not whichever callback happens to run first.
        if (!settled && Date.now() >= request.deadlineAt) finish("timeout");
        if (settled) {
          const durationMs = elapsed();
          // After the caller has seen the timeout and settled the call.
          setImmediate(() => onLate({ status: result.status, cost: result.cost }, durationMs));
          return;
        }
        const ok = result.status === "ok" && typeof result.text === "string" && result.text.trim() !== "";
        finish(ok ? "ok" : "unavailable", ok ? result.text : "", result.cost);
      },
      // The error itself is not kept: its message may quote the request.
      () => { if (!settled) finish("unavailable"); },
    );
  });
}
