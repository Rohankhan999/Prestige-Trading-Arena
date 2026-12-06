import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";

const allowed = ["DRAFT", "ACTIVE", "COMPLETED", "CANCELLED"] as const;
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getSession();
  if (!actor || actor.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const status = String(body?.status || "");
  if (!allowed.includes(status as any)) return NextResponse.json({ error: "Invalid competition status." }, { status: 400 });
  const current = await db.competition.findUnique({ where: { id }, include: { participants: { where: { status: "REGISTERED" }, include: { user: { include: { account: true } } } } } });
  if (!current) return NextResponse.json({ error: "Competition not found." }, { status: 404 });
  if (current.status === "COMPLETED" || current.status === "CANCELLED") return NextResponse.json({ error: "A completed or cancelled competition cannot be changed." }, { status: 409 });
  if (status === "ACTIVE" && current.status !== "DRAFT") return NextResponse.json({error:"Only a DRAFT competition can be activated."},{status:409});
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
    const alreadyActive = await db.competitionParticipant.findFirst({where:{userId:{in:current.participants.map(p=>p.userId)},status:"REGISTERED",competition:{status:"ACTIVE"}}});
    if (alreadyActive) return NextResponse.json({error:"A participant is already registered in another active competition. Finish that competition before starting this one."},{status:409});
    const today = new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Karachi",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    await db.$transaction([
      ...current.participants.map(p=>db.competitionParticipant.update({where:{id:p.id},data:{startingEquity:p.user.account!.equity,endingEquity:null,returnPct:0,rank:null,qualification:"QUALIFIED",disqualifiedAt:null,disqualificationReason:null}})),
      ...current.participants.map(p=>db.tradingAccount.update({where:{id:p.user.account!.id},data:{peakEquity:p.user.account!.equity,dayStartEquity:p.user.account!.equity,dayKey:today,dailyDdPct:0,maxDdPct:0,qualification:"QUALIFIED",disqualifiedAt:null,disqualificationReason:null}}))
    ]);
  }
  const updated = await db.competition.update({ where: { id }, data: { status: status as any } });
  if (status === "COMPLETED") {
    const entries = await db.competitionParticipant.findMany({where:{competitionId:id,status:"REGISTERED"},include:{user:{include:{account:true}}}});
    const now=new Date();
    const ranked = entries.map(p=>{const account=p.user.account;const fresh=!!account?.lastSyncAt&&now.getTime()-account.lastSyncAt.getTime()<300000;const qualification: "DISQUALIFIED" | "QUALIFIED" | "DATA_UNAVAILABLE" = p.qualification==="DISQUALIFIED"?"DISQUALIFIED":fresh&&p.qualification==="QUALIFIED"?"QUALIFIED":"DATA_UNAVAILABLE";const endingEquity=account?.equity??p.startingEquity??current.startingBalance;return {id:p.id,endingEquity,qualification,returnPct:p.startingEquity&&p.startingEquity>0?((endingEquity-p.startingEquity)/p.startingEquity)*100:0};}).sort((a,b)=>b.returnPct-a.returnPct);
    const qualified=ranked.filter(p=>p.qualification==="QUALIFIED");
    await db.$transaction(ranked.map(p=>db.competitionParticipant.update({where:{id:p.id},data:{endingEquity:p.endingEquity,returnPct:p.returnPct,qualification:p.qualification,rank:p.qualification!=="QUALIFIED"?null:qualified.filter(x=>x.returnPct>p.returnPct).length+1}})));
  }
  return NextResponse.json({ competition: updated });
}
