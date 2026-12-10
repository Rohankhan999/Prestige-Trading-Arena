import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
import {evaluateDrawdown,pkDayKey,resolveDayStart} from "@/lib/risk";
import {finalizeExpiredCompetitions} from "@/lib/competition";
import {resolveConnectionAlerts,sweepStaleAccounts} from "@/lib/monitor";

const SNAPSHOT_INTERVAL_MS=Math.max(15,Number(process.env.EQUITY_SNAPSHOT_INTERVAL_SECONDS)||60)*1000;
export async function POST(req:NextRequest){
 const secret=process.env.MT5_WEBHOOK_SECRET;
 if(!secret||req.headers.get("x-mt5-bridge-secret")!==secret)return NextResponse.json({error:"Unauthorized bridge"},{status:401});
 try{
  const body=await req.json().catch(()=>null);
  if(!body)return NextResponse.json({error:"Invalid snapshot"},{status:400});
  // Close finished competitions first so trading after the end time can never affect risk checks.
  await finalizeExpiredCompetitions();
  const nowAt=new Date();
  const account=await db.tradingAccount.findUnique({where:{id:String(body.accountId||"")},include:{user:{include:{competitions:{where:{status:"REGISTERED",competition:{status:"ACTIVE",OR:[{endAt:null},{endAt:{gt:nowAt}}]}},include:{competition:true}}}}}});
  if(!account||account.accountLogin!==String(body.accountLogin)||String(account.server||"").trim().toLowerCase()!==String(body.server).trim().toLowerCase())return NextResponse.json({error:"Account identity mismatch"},{status:404});
  const now=new Date(),key=pkDayKey(now),equity=Number(body.equity),balance=Number(body.balance),floatingPnl=Number(body.floatingPnl||0);
  if(![equity,balance,floatingPnl].every(Number.isFinite)||equity<0||balance<0)return NextResponse.json({error:"Invalid snapshot"},{status:400});
  const dayStart=resolveDayStart({storedDayKey:account.dayKey,storedDayStart:account.dayStartEquity,todayKey:key,currentEquity:equity,previousEquity:account.lastSyncAt?account.equity:null,previousSyncAt:account.lastSyncAt,now});
  const peak=Math.max(account.peakEquity,equity);
  const activeRegs=account.user.competitions;
  const dailyLimit=activeRegs.length?Math.min(...activeRegs.map(r=>r.competition.dailyDdPct)):0;
  const maxLimit=activeRegs.length?Math.min(...activeRegs.map(r=>r.competition.maxDdPct)):0;
  const dd=activeRegs.length?evaluateDrawdown({equity,dayStartEquity:dayStart,peakEquity:peak,dailyLimitPct:dailyLimit,maxLimitPct:maxLimit}):{dailyDd:0,maxDd:0,breached:[],disqualified:false};
  const qualification=activeRegs.length?(account.qualification==="DISQUALIFIED"||dd.disqualified?"DISQUALIFIED":"QUALIFIED"):"DATA_UNAVAILABLE";
  const reason=dd.breached.join(",");
  await db.tradingAccount.update({where:{id:account.id},data:{balance,equity,floatingPnl,margin:Number(body.margin||0),freeMargin:Number(body.freeMargin||0),leverage:Number(body.leverage||0),currency:String(body.currency||"USD").slice(0,10),openPositions:Number(body.openPositions||0),dayStartEquity:dayStart,dayKey:key,peakEquity:peak,dailyDdPct:dd.dailyDd,maxDdPct:dd.maxDd,status:"CONNECTED",lastSyncAt:now,profit:Number(body.closedProfit90d||0),totalTrades:Number(body.totalTrades90d||0),wins:Number(body.wins90d||0),qualification,disqualifiedAt:qualification==="DISQUALIFIED"?(account.disqualifiedAt||now):null,disqualificationReason:reason||account.disqualificationReason}});
  // One stored equity point per interval (default 60s) keeps the table small; breaches are still evaluated on every report.
  if(!account.lastSyncAt||now.getTime()-account.lastSyncAt.getTime()>=SNAPSHOT_INTERVAL_MS||dd.disqualified)await db.equitySnapshot.create({data:{userId:account.userId,accountId:account.id,balance,equity,floatingPnl}});
  await resolveConnectionAlerts(account.userId);
  const positions=Array.isArray(body.positions)?body.positions:[];
  const validPositions=positions.filter((p:any)=>p&&String(p.ticket||"").length<=40&&String(p.symbol||"").length<=40&&[p.volume,p.openPrice,p.currentPrice,p.profit].every((v:any)=>Number.isFinite(Number(v)))&&Number.isFinite(Date.parse(String(p.openedAt||""))));
  const closedTrades=Array.isArray(body.closedTrades)?body.closedTrades.slice(0,5000):[];
  const validClosedTrades=closedTrades.filter((t:any)=>
   t&&String(t.ticket||"").length>0&&String(t.ticket||"").length<=40&&
   String(t.symbol||"").length>0&&String(t.symbol||"").length<=40&&
   ["BUY","SELL"].includes(String(t.side))&&
   [t.volume,t.openPrice,t.closePrice,t.profit].every((v:any)=>Number.isFinite(Number(v)))&&
   Number(t.volume)>0&&Number.isFinite(Date.parse(String(t.openedAt||"")))&&
   Number.isFinite(Date.parse(String(t.closedAt||"")))
  );
  await db.$transaction([
    ...validPositions.map((p:any)=>db.tradingPosition.upsert({where:{accountId_ticket:{accountId:account.id,ticket:String(p.ticket)}},create:{accountId:account.id,ticket:String(p.ticket),symbol:String(p.symbol),side:String(p.side)==="SELL"?"SELL":"BUY",volume:Number(p.volume),openPrice:Number(p.openPrice),currentPrice:Number(p.currentPrice),profit:Number(p.profit),openedAt:new Date(p.openedAt)},update:{symbol:String(p.symbol),side:String(p.side)==="SELL"?"SELL":"BUY",volume:Number(p.volume),openPrice:Number(p.openPrice),currentPrice:Number(p.currentPrice),profit:Number(p.profit),openedAt:new Date(p.openedAt)}})),
    db.tradingPosition.deleteMany({where:{accountId:account.id,...(validPositions.length?{ticket:{notIn:validPositions.map((p:any)=>String(p.ticket))}}:{})}}),
    ...validClosedTrades.map((t:any)=>db.trade.upsert({
     where:{userId_ticket:{userId:account.userId,ticket:String(t.ticket)}},
     create:{
      userId:account.userId,
      ticket:String(t.ticket),
      symbol:String(t.symbol),
      side:String(t.side),
      volume:Number(t.volume),
      openPrice:Number(t.openPrice),
      closePrice:Number(t.closePrice),
      profit:Number(t.profit),
      openedAt:new Date(t.openedAt),
      closedAt:new Date(t.closedAt)
     },
     update:{
      symbol:String(t.symbol),
      side:String(t.side),
      volume:Number(t.volume),
      openPrice:Number(t.openPrice),
      closePrice:Number(t.closePrice),
      profit:Number(t.profit),
      openedAt:new Date(t.openedAt),
      closedAt:new Date(t.closedAt)
     }
    }))
  ]);
  for (const registration of activeRegs) {
    const start = registration.startingEquity || registration.competition.startingBalance;
    const breached = dd.disqualified || registration.qualification === "DISQUALIFIED";
    await db.competitionParticipant.update({where:{id:registration.id},data:{returnPct:start>0?((equity-start)/start)*100:0,qualification:breached?"DISQUALIFIED":"QUALIFIED",disqualifiedAt:breached?(registration.disqualifiedAt||now):null,disqualificationReason:dd.breached.join(",")||registration.disqualificationReason}});
  }
  if(dd.disqualified){const existing=await db.adminAlert.findFirst({where:{type:"DRAWDOWN_BREACH",userId:account.userId,resolved:false}});if(!existing)await db.adminAlert.create({data:{type:"DRAWDOWN_BREACH",userId:account.userId,message:`${account.accountLogin} breached ${reason} at equity ${equity}.`}});}
  await sweepStaleAccounts(now);
  return NextResponse.json({ok:true,qualification,dailyDdPct:dd.dailyDd,maxDdPct:dd.maxDd,breaches:dd.breached});
 }catch(e){console.error("[mt5/snapshot] failed",e);return NextResponse.json({error:"Snapshot processing failed"},{status:500});}
}
