export function evaluateDrawdown(input: {
  equity:number; dayStartEquity:number; peakEquity:number;
  dailyLimitPct?:number; maxLimitPct?:number;
}) {
  const dailyLimit = input.dailyLimitPct ?? 15;
  const maxLimit = input.maxLimitPct ?? 30;
  const dailyDd = input.dayStartEquity > 0 ? Math.max(0,(input.dayStartEquity-input.equity)/input.dayStartEquity*100) : 0;
  const maxDd = input.peakEquity > 0 ? Math.max(0,(input.peakEquity-input.equity)/input.peakEquity*100) : 0;
  const breached: string[] = [];
  if (dailyDd >= dailyLimit) breached.push("DAILY_DRAWDOWN");
  if (maxDd >= maxLimit) breached.push("TRAILING_MAX_DRAWDOWN");
  return {dailyDd,maxDd,breached,disqualified:breached.length>0};
}
export function pkDayKey(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Karachi",year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
}
