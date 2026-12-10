import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { sweepStaleAccounts } from "@/lib/monitor";

export const dynamic = "force-dynamic";

export async function GET() {
  const actor = await getSession();
  if (!actor || actor.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  await sweepStaleAccounts().catch(() => 0);
  const [users, competitions, payments, accounts, alerts] = await Promise.all([
    db.user.findMany({ where: { role: "PARTICIPANT" }, orderBy: { createdAt: "desc" }, select: { id:true, name:true, username:true, active:true, createdAt:true, account: { select: { id:true, accountLogin:true, server:true, accountType:true, status:true, balance:true, equity:true, floatingPnl:true, margin:true, freeMargin:true, leverage:true, currency:true, openPositions:true, dailyDdPct:true, maxDdPct:true, lastSyncAt:true, qualification:true, positions:true } }, payment: { select: { id:true, amount:true, status:true, paidAt:true, note:true } } } }),
    db.competition.findMany({ orderBy: { createdAt: "desc" } }),
    db.payment.findMany({ orderBy: { paidAt: "desc" }, select: { id:true, amount:true, status:true, paidAt:true, note:true, user: { select: { id: true, name: true, username: true } } } }),
    db.tradingAccount.findMany({ orderBy: { lastSyncAt: "desc" }, select: { id:true, accountLogin:true, server:true, accountType:true, status:true, balance:true, equity:true, floatingPnl:true, margin:true, freeMargin:true, leverage:true, currency:true, openPositions:true, dailyDdPct:true, maxDdPct:true, lastSyncAt:true, qualification:true, positions:true, user: { select: { id: true, name: true, username: true } } } }),
    db.adminAlert.findMany({ where: { resolved: false }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  const activeRegs = await db.competitionParticipant.findMany({ where: { status: "REGISTERED", competition: { status: "ACTIVE" } }, select: { userId: true, competition: { select: { dailyDdPct: true, maxDdPct: true } } } });
  const limitsByUser = new Map(activeRegs.map(r => [r.userId, { dailyDdPct: r.competition.dailyDdPct, maxDdPct: r.competition.maxDdPct }]));
  const accountsWithLimits = accounts.map(a => ({ ...a, limits: limitsByUser.get(a.user.id) ?? null }));
  const managers = await db.user.findMany({ where: { role: "MANAGER", active: true }, select: { id: true, name: true, username: true, createdAt: true, participants:{where:{role:"PARTICIPANT",active:true},select:{id:true}} } });
  return NextResponse.json({
    users: users, competitions, payments, accounts: accountsWithLimits, managers, alerts,
    counts: {
      participants: users.length,
      competitions: competitions.length,
      activeCompetitions: competitions.filter(c => c.status === "ACTIVE").length,
      connectedAccounts: accounts.filter(a => a.status === "CONNECTED").length,
      unavailableAccounts: accounts.filter(a => a.status !== "CONNECTED").length,
      paid: payments.filter(p => p.status === "PAID").length,
      unpaid: payments.filter(p => p.status === "UNPAID").length,
    },
  });
}
