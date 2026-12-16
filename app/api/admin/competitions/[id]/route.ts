import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { finalizeCompetition } from "@/lib/competition";
import { isFresh, pkDayKey, staleAfterMs } from "@/lib/risk";

const allowed = ["DRAFT", "ACTIVE", "COMPLETED", "CANCELLED"] as const;
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getSession();
  if (!actor || actor.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const status = String(body?.status || "");
  if (!allowed.includes(status as any)) return NextResponse.json({ error: "Invalid competition status." }, { status: 400 });
  return db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "Competition" WHERE id=${id} FOR UPDATE`;
  if(status==="ACTIVE"){
    await tx.$queryRaw`SELECT a.id FROM "TradingAccount" a
      JOIN "CompetitionParticipant" p ON p."userId"=a."userId"
      WHERE p."competitionId"=${id} AND p.status='REGISTERED'
      ORDER BY a.id FOR UPDATE OF a`;
  }
  const current = await tx.competition.findUnique({ where: { id }, include: { participants: { where: { status: "REGISTERED" }, include: { user: { include: { account: true, payment: true } } } } } });
  if (!current) return NextResponse.json({ error: "Competition not found." }, { status: 404 });
  if (current.status === "COMPLETED" || current.status === "CANCELLED") return NextResponse.json({ error: "A completed or cancelled competition cannot be changed." }, { status: 409 });
  if (status === "ACTIVE" && current.status !== "DRAFT") return NextResponse.json({error:"Only a DRAFT competition can be activated."},{status:409});
  if (status === "DRAFT" && current.status === "ACTIVE") return NextResponse.json({error:"An active competition cannot be moved back to draft."},{status:409});
  if (status === "COMPLETED" && current.status !== "ACTIVE") return NextResponse.json({error:"Only an ACTIVE competition can be completed."},{status:409});
  if (status === "ACTIVE") {
    if (!current.startAt || !current.endAt) return NextResponse.json({ error: "Set the competition start and end dates before activating it." }, { status: 400 });
    if (current.endAt <= current.startAt) return NextResponse.json({ error: "Competition end must be after its start." }, { status: 400 });
    if (current.startAt > new Date()) return NextResponse.json({error:"The scheduled start time has not arrived yet."},{status:409});
    if (current.endAt <= new Date()) return NextResponse.json({error:"The scheduled end time has already passed."},{status:409});
    const durationMs = current.endAt.getTime() - current.startAt.getTime();
    if (Math.abs(durationMs - 7 * 24 * 60 * 60 * 1000) > 60 * 1000) return NextResponse.json({ error: "Prestige weekly competitions must run for exactly 7 days." }, { status: 400 });
    if (current.participants.length === 0) return NextResponse.json({ error: "Add at least one participant before activating this competition." }, { status: 400 });
    const notReady = current.participants.filter(p => !p.user.account || p.user.account.status !== "CONNECTED" || Math.abs(p.user.account.balance-current.startingBalance)>0.01 || p.user.account.leverage!==current.leverage);
    if (notReady.length) return NextResponse.json({ error: `All participants must have a connected XM Demo account with balance ${current.startingBalance} and leverage 1:${current.leverage}. Not ready: ${notReady.map(p=>p.user.username).join(", ")}` }, { status: 409 });
    const unpaid = current.participants.filter(p => p.paymentStatus !== "PAID" && p.user.payment?.status !== "PAID");
    if (unpaid.length) return NextResponse.json({ error: `Entry fee not marked PAID for: ${unpaid.map(p=>p.user.username).join(", ")}. Mark them paid or remove them before activating.` }, { status: 409 });
    const activationNow = new Date();
    const staleAccounts = current.participants.filter(p => !isFresh(p.user.account?.lastSyncAt, activationNow));
    if (staleAccounts.length) return NextResponse.json({ error: `MT5 data is older than ${Math.round(staleAfterMs()/60000)} minutes for: ${staleAccounts.map(p=>p.user.username).join(", ")}. Check the bridge and sync again, then activate (starting equity must be fresh).` }, { status: 409 });
    const alreadyActive = await tx.competitionParticipant.findFirst({where:{userId:{in:current.participants.map(p=>p.userId)},status:"REGISTERED",competition:{status:"ACTIVE"}}});
    if (alreadyActive) return NextResponse.json({error:"A participant is already registered in another active competition. Finish that competition before starting this one."},{status:409});
    const today = pkDayKey();
    await Promise.all([
      ...current.participants.map(p=>tx.competitionParticipant.update({where:{id:p.id},data:{startingEquity:p.user.account!.equity,endingEquity:null,returnPct:0,rank:null,qualification:"QUALIFIED",disqualifiedAt:null,disqualificationReason:null}})),
      ...current.participants.map(p=>tx.tradingAccount.update({where:{id:p.user.account!.id},data:{peakEquity:p.user.account!.equity,dayStartEquity:p.user.account!.equity,dayKey:today,dailyDdPct:0,maxDdPct:0,qualification:"QUALIFIED",disqualifiedAt:null,disqualificationReason:null}}))
    ]);
  }
  if (status === "COMPLETED") {
    await finalizeCompetition(id,new Date(),tx);
    const completed = await tx.competition.findUnique({ where: { id } });
    return NextResponse.json({ competition: completed });
  }
  const updated = await tx.competition.update({ where: { id }, data: { status: status as any } });
  return NextResponse.json({ competition: updated });
  },{timeout:30_000});
}
