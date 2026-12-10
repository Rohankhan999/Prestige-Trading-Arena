import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDrawdown, resolveDayStart, settleParticipant, rankOf, prizeForRank, isFresh, returnPct } from "../lib/risk";

const T = (s: string) => new Date(s);

test("daily drawdown uses equity incl. floating loss and disqualifies at the limit", () => {
  const ok = evaluateDrawdown({ equity: 860, dayStartEquity: 1000, peakEquity: 1000 });
  assert.equal(ok.disqualified, false);
  const hit = evaluateDrawdown({ equity: 850, dayStartEquity: 1000, peakEquity: 1000 }); // exactly 15%
  assert.deepEqual(hit.breached, ["DAILY_DRAWDOWN"]);
  assert.equal(hit.disqualified, true);
});

test("trailing max drawdown is measured from peak equity", () => {
  const r = evaluateDrawdown({ equity: 1400, dayStartEquity: 1400, peakEquity: 2000 }); // 30% below peak
  assert.deepEqual(r.breached, ["TRAILING_MAX_DRAWDOWN"]);
});

test("both limits can breach together; profits never count as drawdown", () => {
  assert.deepEqual(evaluateDrawdown({ equity: 600, dayStartEquity: 1000, peakEquity: 1000 }).breached, ["DAILY_DRAWDOWN", "TRAILING_MAX_DRAWDOWN"]);
  const up = evaluateDrawdown({ equity: 1500, dayStartEquity: 1000, peakEquity: 1000 });
  assert.equal(up.dailyDd, 0); assert.equal(up.maxDd, 0);
});

test("custom limits are respected", () => {
  assert.equal(evaluateDrawdown({ equity: 940, dayStartEquity: 1000, peakEquity: 1000, dailyLimitPct: 5, maxLimitPct: 10 }).disqualified, true);
});

test("day start: same day keeps stored value", () => {
  assert.equal(resolveDayStart({ storedDayKey: "2026-12-10", storedDayStart: 1000, todayKey: "2026-12-10", currentEquity: 900, previousEquity: 950, previousSyncAt: T("2026-12-10T10:00:00Z"), now: T("2026-12-10T11:00:00Z") }), 1000);
});

test("day start: new day carries last equity so overnight losses are not hidden", () => {
  const v = resolveDayStart({ storedDayKey: "2026-12-09", storedDayStart: 1000, todayKey: "2026-12-10", currentEquity: 800, previousEquity: 980, previousSyncAt: T("2026-12-09T18:30:00Z"), now: T("2026-12-09T22:00:00Z") });
  assert.equal(v, 980);
});

test("day start: long outage carries the last observed equity", () => {
  const v = resolveDayStart({ storedDayKey: "2026-12-05", storedDayStart: 1000, todayKey: "2026-12-10", currentEquity: 800, previousEquity: 980, previousSyncAt: T("2026-12-05T20:00:00Z"), now: T("2026-12-10T08:00:00Z") });
  assert.equal(v, 980);
});

test("settle: equity after the cutoff is ignored and stale/missing data is unavailable", () => {
  const cutoff = T("2026-12-17T00:00:00Z");
  const good = settleParticipant({ qualification: "QUALIFIED", startingEquity: 1000, fallbackStart: 1000, lastEquity: 1200, lastEquityAt: T("2026-12-16T23:59:30Z"), cutoff });
  assert.equal(good.qualification, "QUALIFIED"); assert.equal(good.returnPct, 20);
  const stale = settleParticipant({ qualification: "QUALIFIED", startingEquity: 1000, fallbackStart: 1000, lastEquity: 1200, lastEquityAt: T("2026-12-16T23:40:00Z"), cutoff });
  assert.equal(stale.qualification, "DATA_UNAVAILABLE");
  const late = settleParticipant({ qualification: "QUALIFIED", startingEquity: 1000, fallbackStart: 1000, lastEquity: 1800, lastEquityAt: T("2026-12-17T00:00:01Z"), cutoff });
  assert.equal(late.qualification, "DATA_UNAVAILABLE"); assert.equal(late.endingEquity, 1000);
  const none = settleParticipant({ qualification: "QUALIFIED", startingEquity: 1000, fallbackStart: 1000, lastEquity: null, lastEquityAt: null, cutoff });
  assert.equal(none.qualification, "DATA_UNAVAILABLE"); assert.equal(none.returnPct, 0);
  const dq = settleParticipant({ qualification: "DISQUALIFIED", startingEquity: 1000, fallbackStart: 1000, lastEquity: 500, lastEquityAt: T("2026-12-10T00:00:00Z"), cutoff });
  assert.equal(dq.qualification, "DISQUALIFIED");
});

test("ranking shares ranks on ties and prizes follow 150/100/50", () => {
  const rs = [20, 20, 10, 5];
  assert.deepEqual(rs.map(r => rankOf(r, rs)), [1, 1, 3, 4]);
  assert.deepEqual([1, 2, 3, 4, null].map(r => prizeForRank(r)), [150, 100, 50, 0, 0]);
});

test("freshness and return helpers", () => {
  assert.equal(isFresh(T("2026-12-10T10:00:00Z"), T("2026-12-10T10:04:00Z")), true);
  assert.equal(isFresh(T("2026-12-10T10:00:00Z"), T("2026-12-10T10:06:00Z")), false);
  assert.equal(isFresh(null, new Date()), false);
  assert.equal(returnPct(0, 100), 0);
});
