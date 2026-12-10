import {db} from "@/lib/db";
import {rankOf,settleParticipant} from "@/lib/risk";

/**
 * Finalise one ACTIVE competition: freeze each participant's result at min(now, endAt)
 * using the last recorded equity at or before that moment, then rank and mark COMPLETED.
 * Used both by the automatic end-of-competition check and the admin "complete" action,
 * so both always produce identical results.
 */
export async function finalizeCompetition(competitionId:string,now=new Date()){
 const competition=await db.competition.findUnique({where:{id:competitionId},select:{id:true,status:true,startingBalance:true,endAt:true}});
 if(!competition||competition.status!=="ACTIVE")return false;
 const cutoff=competition.endAt&&competition.endAt<now?competition.endAt:now;
 const entries=await db.competitionParticipant.findMany({where:{competitionId:competition.id,status:"REGISTERED"}});
 const results=await Promise.all(entries.map(async p=>{
  const last=await db.equitySnapshot.findFirst({where:{userId:p.userId,recordedAt:{lte:cutoff}},orderBy:{recordedAt:"desc"},select:{equity:true,recordedAt:true}});
  const settled=settleParticipant({qualification:p.qualification,startingEquity:p.startingEquity,fallbackStart:competition.startingBalance,lastEquity:last?.equity??null,lastEquityAt:last?.recordedAt??null,cutoff});
  return {id:p.id,...settled};
 }));
 const qualifiedReturns=results.filter(r=>r.qualification==="QUALIFIED").map(r=>r.returnPct);
 await db.$transaction([
  ...results.map(r=>db.competitionParticipant.update({where:{id:r.id},data:{endingEquity:r.endingEquity,returnPct:r.returnPct,qualification:r.qualification,rank:r.qualification==="QUALIFIED"?rankOf(r.returnPct,qualifiedReturns):null}})),
  db.competition.updateMany({where:{id:competition.id,status:"ACTIVE"},data:{status:"COMPLETED"}})
 ]);
 return true;
}

export async function finalizeExpiredCompetitions(){
 const now=new Date();
 const expired=await db.competition.findMany({where:{status:"ACTIVE",endAt:{lte:now}},select:{id:true}});
 let done=0;
 for(const c of expired){if(await finalizeCompetition(c.id,now))done++;}
 return done;
}
