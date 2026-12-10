import type {Prisma} from "@prisma/client";
import {db} from "@/lib/db";
import {staleAfterMs} from "@/lib/risk";

let lastSweepAt=0;
let lastPruneAt=0;
const SWEEP_EVERY_MS=60_000;
const PRUNE_EVERY_MS=6*60*60_000;
const SNAPSHOT_RETENTION_MS=14*24*60*60_000;

/**
 * Flags participants of an ACTIVE competition whose MT5 account has stopped reporting.
 * They are marked DATA_UNAVAILABLE (never disqualified: a bridge outage is not the trader's fault)
 * and the admin gets one STALE_DATA alert per participant until data resumes.
 * Throttled to once a minute per server instance; call it from any frequent request.
 */
export async function sweepStaleAccounts(now=new Date(),force=false){
 if(!force&&now.getTime()-lastSweepAt<SWEEP_EVERY_MS)return 0;
 lastSweepAt=now.getTime();
 const cutoff=new Date(now.getTime()-staleAfterMs());
 const regs=await db.competitionParticipant.findMany({
  where:{status:"REGISTERED",competition:{status:"ACTIVE",startAt:{lte:now},endAt:{gt:now}},user:{account:{OR:[{lastSyncAt:null},{lastSyncAt:{lt:cutoff}}]}}},
  select:{userId:true,user:{select:{username:true,account:{select:{id:true,accountLogin:true,lastSyncAt:true,status:true}}}}}
 });
 let flagged=0;
 for(const reg of regs){
  const account=reg.user.account;
  if(!account)continue;
  flagged+=await db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM "TradingAccount" WHERE id=${account.id} FOR UPDATE`;
   const current=await tx.tradingAccount.findUnique({where:{id:account.id},select:{lastSyncAt:true,status:true}});
   if(!current||(current.lastSyncAt&&current.lastSyncAt>=cutoff))return 0;
   if(current.status==="CONNECTED")await tx.tradingAccount.update({where:{id:account.id},data:{status:"DATA_UNAVAILABLE"}});
   const existing=await tx.adminAlert.findFirst({where:{type:"STALE_DATA",userId:reg.userId,resolved:false}});
   if(existing)return 0;
   const minutes=current.lastSyncAt?Math.round((now.getTime()-current.lastSyncAt.getTime())/60000):null;
   await tx.adminAlert.create({data:{type:"STALE_DATA",userId:reg.userId,message:`No MT5 data from ${account.accountLogin} (${reg.user.username}) ${minutes===null?"since registration":`for ${minutes} min`}. The account is treated as unavailable until the bridge reports again.`}});
   return 1;
  });
 }
 if(now.getTime()-lastPruneAt>PRUNE_EVERY_MS){
  lastPruneAt=now.getTime();
  await db.loginAttemptLimit.deleteMany({where:{resetAt:{lt:now}}});
  await db.equitySnapshot.deleteMany({where:{recordedAt:{lt:new Date(now.getTime()-SNAPSHOT_RETENTION_MS)}}});
 }
 return flagged;
}

/** Called when a good snapshot arrives: connection/stale alerts for that participant no longer apply. */
export async function resolveConnectionAlerts(userId:string,tx:Prisma.TransactionClient=db){
 await tx.adminAlert.updateMany({where:{userId,resolved:false,type:{in:["MT5_CONNECTION_ERROR","STALE_DATA"]}},data:{resolved:true}});
}
