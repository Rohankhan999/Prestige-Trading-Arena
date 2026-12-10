// Pure risk-engine logic (no database, no framework imports) so it can be unit tested.
// All drawdown maths use EQUITY, which already includes floating profit/loss.

export const DEFAULT_DAILY_DD_PCT = 15;
export const DEFAULT_MAX_DD_PCT = 30;
/** Prize money in USD for rank 1, 2, 3. */
export const PRIZES_USD = [150, 100, 50] as const;
/** Hard cap on participants per competition (override with MAX_PARTICIPANTS_PER_COMPETITION). */
export const DEFAULT_MAX_PARTICIPANTS = 30;
/** When a new trading day starts, the last equity seen is used as the day's opening equity if it is at most this old. */
export const DAY_ROLLOVER_CARRY_MS = 6 * 60 * 60 * 1000;

export type Qualification = "QUALIFIED" | "DISQUALIFIED" | "DATA_UNAVAILABLE";

export function maxParticipants(): number {
  const n = Number(process.env.MAX_PARTICIPANTS_PER_COMPETITION);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_PARTICIPANTS;
}

/** How old MT5 data may be before an account is treated as unavailable. Default 5 minutes. */
export function staleAfterMs(): number {
  const minutes = Number(process.env.MT5_STALE_MINUTES);
  return (Number.isFinite(minutes) && minutes >= 1 ? minutes : 5) * 60_000;
}

export function isFresh(lastSyncAt: Date | null | undefined, reference: Date, maxAgeMs = staleAfterMs()): boolean {
  return !!lastSyncAt && reference.getTime() - lastSyncAt.getTime() <= maxAgeMs;
}

export function pkDayKey(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function evaluateDrawdown(input: {
  equity: number; dayStartEquity: number; peakEquity: number;
  dailyLimitPct?: number; maxLimitPct?: number;
}) {
  const dailyLimit = input.dailyLimitPct ?? DEFAULT_DAILY_DD_PCT;
  const maxLimit = input.maxLimitPct ?? DEFAULT_MAX_DD_PCT;
  const dailyDd = input.dayStartEquity > 0 ? Math.max(0, (input.dayStartEquity - input.equity) / input.dayStartEquity * 100) : 0;
  const maxDd = input.peakEquity > 0 ? Math.max(0, (input.peakEquity - input.equity) / input.peakEquity * 100) : 0;
  const breached: string[] = [];
  if (dailyDd >= dailyLimit) breached.push("DAILY_DRAWDOWN");
  if (maxDd >= maxLimit) breached.push("TRAILING_MAX_DRAWDOWN");
  return { dailyDd, maxDd, breached, disqualified: breached.length > 0 };
}

/**
 * Opening equity for the current trading day (Asia/Karachi calendar day).
 * - Same day as the stored value: keep it.
 * - First snapshot of a new day: use the last equity seen before rollover (so a loss that
 *   happened before the bridge's first report of the day still counts), if that reading is recent.
 * - Otherwise fall back to the current equity.
 */
export function resolveDayStart(i: {
  storedDayKey: string | null; storedDayStart: number; todayKey: string; currentEquity: number;
  previousEquity: number | null; previousSyncAt: Date | null; now: Date;
}): number {
  if (i.storedDayKey === i.todayKey) return i.storedDayStart;
  if (i.previousEquity != null && i.previousEquity > 0 && i.previousSyncAt
    && i.now.getTime() - i.previousSyncAt.getTime() <= DAY_ROLLOVER_CARRY_MS) return i.previousEquity;
  return i.currentEquity;
}

export function returnPct(start: number | null | undefined, end: number): number {
  return start && start > 0 ? ((end - start) / start) * 100 : 0;
}

/** Standard competition ranking: equal returns share a rank. */
export function rankOf(value: number, qualifiedReturns: number[]): number {
  return qualifiedReturns.filter(v => v > value).length + 1;
}

export function prizeForRank(rank: number | null | undefined): number {
  return rank && rank >= 1 && rank <= PRIZES_USD.length ? PRIZES_USD[rank - 1] : 0;
}

/**
 * Final result of one participant at the competition cutoff (min(now, endAt)).
 * The ending equity is the last recorded equity AT OR BEFORE the cutoff, never a later one,
 * so trading after the competition ended cannot change the outcome.
 */
export function settleParticipant(i: {
  qualification: Qualification; startingEquity: number | null; fallbackStart: number;
  lastEquity: number | null; lastEquityAt: Date | null; cutoff: Date; maxAgeMs?: number;
}): { qualification: Qualification; endingEquity: number; returnPct: number } {
  const start = i.startingEquity ?? i.fallbackStart;
  const endingEquity = i.lastEquity ?? start;
  let qualification: Qualification;
  if (i.qualification === "DISQUALIFIED") qualification = "DISQUALIFIED";
  else if (i.qualification === "QUALIFIED" && i.lastEquity != null && isFresh(i.lastEquityAt, i.cutoff, i.maxAgeMs)) qualification = "QUALIFIED";
  else qualification = "DATA_UNAVAILABLE";
  return { qualification, endingEquity, returnPct: returnPct(i.startingEquity, endingEquity) };
}
