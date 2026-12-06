import {db} from "@/lib/db";
export async function finalizeExpiredCompetitions(){
 const now=new Date();
 const expired=await db.competition.findMany({where:{status:"ACTIVE",endAt:{lte:now}},select:{id:true,startingBalance:true}});
 for(const competition of expired){
  const entries=await db.competitionParticipant.findMany({where:{competitionId:competition.id,status:"REGISTERED"},include:{user:{include:{account:true}}}});
  const results=entries.map(p=>{
   const account=p.user.account;
   const fresh=!!account?.lastSyncAt&&now.getTime()-account.lastSyncAt.getTime()<300000;
   const qualification: "DISQUALIFIED" | "QUALIFIED" | "DATA_UNAVAILABLE" = p.qualification==="DISQUALIFIED"?"DISQUALIFIED":fresh&&p.qualification==="QUALIFIED"?"QUALIFIED":"DATA_UNAVAILABLE";
   const endingEquity=account?.equity??p.startingEquity??competition.startingBalance;
   return {id:p.id,qualification,endingEquity,returnPct:p.startingEquity&&p.startingEquity>0?((endingEquity-p.startingEquity)/p.startingEquity)*100:0};
  });
  const qualified=results.filter(p=>p.qualification==="QUALIFIED").sort((a,b)=>b.returnPct-a.returnPct);
  await db.$transaction([
   ...results.map(p=>db.competitionParticipant.update({where:{id:p.id},data:{endingEquity:p.endingEquity,returnPct:p.returnPct,qualification:p.qualification,rank:p.qualification!=="QUALIFIED"?null:qualified.filter(q=>q.returnPct>p.returnPct).length+1}})),
   db.competition.updateMany({where:{id:competition.id,status:"ACTIVE"},data:{status:"COMPLETED"}})
  ]);
 }
 return expired.length;
}
