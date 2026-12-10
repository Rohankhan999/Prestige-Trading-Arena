import type {Prisma} from "@prisma/client";
import {db} from "@/lib/db";
import {rankOf,settleParticipant} from "@/lib/risk";

/**
 * Finalise one ACTIVE competition: freeze each participant's result at min(now, endAt)
 * using the last recorded equity at or before that moment, then rank and mark COMPLETED.
 * Used both by the automatic end-of-competition check and the admin "complete" action,
 * so both always produce identical results.
 */
export async function finalizeCompetition(competitionId:string,now=new Date(),transaction?:Prisma.TransactionClient){
 const settle=async (tx:Prisma.TransactionClient)=>{
  await tx.$queryRaw`SELECT id FROM "Competition" WHERE id=${competitionId} FOR UPDATE`;
  const competition=await tx.competition.findUnique({where:{id:competitionId},select:{id:true,status:true,startingBalance:true,startAt:true,endAt:true}});
  if(!competition||competition.status!=="ACTIVE")return false;
  const cutoff=competition.endAt&&competition.endAt<now?competition.endAt:now;
  const entries=await tx.competitionParticipant.findMany({
   where:{competitionId:competition.id,status:"REGISTERED"},
   include:{user:{select:{account:{select:{id:true,equity:true,lastSyncAt:true}}}}}
  });
  const results=await Promise.all(entries.map(async p=>{
   const account=p.user.account;
   const earliest=competition.startAt??p.joinedAt;
   const currentAt=account?.lastSyncAt;
   const latest=currentAt&&currentAt>=earliest&&currentAt<=cutoff
    ? {equity:account.equity,recordedAt:currentAt}
    : account ? await tx.equitySnapshot.findFirst({
       where:{userId:p.userId,accountId:account.id,recordedAt:{gte:earliest,lte:cutoff}},
       orderBy:{recordedAt:"desc"},select:{equity:true,recordedAt:true}
      }) : null;
   const settled=settleParticipant({qualification:p.qualification,startingEquity:p.startingEquity,fallbackStart:competition.startingBalance,lastEquity:latest?.equity??null,lastEquityAt:latest?.recordedAt??null,cutoff});
   return {id:p.id,...settled};
  }));
  const qualifiedReturns=results.filter(r=>r.qualification==="QUALIFIED").map(r=>r.returnPct);
  await Promise.all(results.map(r=>tx.competitionParticipant.update({where:{id:r.id},data:{endingEquity:r.endingEquity,returnPct:r.returnPct,qualification:r.qualification,rank:r.qualification==="QUALIFIED"?rankOf(r.returnPct,qualifiedReturns):null}})));
  await tx.competition.update({where:{id:competition.id},data:{status:"COMPLETED"}});
  return true;
 };
 return transaction?settle(transaction):db.$transaction(settle,{timeout:30_000});
}

export async function finalizeExpiredCompetitions(){
 const now=new Date();
 const expired=await db.competition.findMany({where:{status:"ACTIVE",endAt:{lte:now}},select:{id:true}});
 let done=0;
 for(const c of expired){if(await finalizeCompetition(c.id,now))done++;}
 return done;
}
