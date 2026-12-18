import {getSession} from "@/lib/auth";
import {redirect} from "next/navigation";
import {db} from "@/lib/db";
import {isFresh,prizeForRank,staleAfterMs} from "@/lib/risk";
import {getLeaderboard} from "@/lib/leaderboard";
import ArenaWorkspace from "@/components/arena-workspace";
export const dynamic = "force-dynamic";
export default async function ParticipantDashboard(){
 const user=await getSession();
 if(!user) redirect("/login");
 if(user.mustChangePassword) redirect("/change-password");
 if(user.role==="ADMIN") redirect("/admin");
 if(user.role==="MANAGER") redirect("/manager");
 const [account,payment,snapshots,trades,registration]=await Promise.all([
  db.tradingAccount.findUnique({where:{userId:user.id},select:{id:true,broker:true,platform:true,accountLogin:true,status:true,lastSyncAt:true,balance:true,equity:true,floatingPnl:true,margin:true,freeMargin:true,leverage:true,currency:true,openPositions:true,qualification:true,profit:true,totalTrades:true,wins:true,dailyDdPct:true,maxDdPct:true,peakEquity:true,dayStartEquity:true,positions:true}}),
  db.payment.findUnique({where:{userId:user.id}}),
  db.equitySnapshot.findMany({where:{userId:user.id},orderBy:{recordedAt:"desc"},take:720,select:{recordedAt:true,equity:true}}),
  db.trade.findMany({where:{userId:user.id,closedAt:{not:null}},orderBy:{closedAt:"desc"}}),
  db.competitionParticipant.findFirst({where:{userId:user.id,status:"REGISTERED",competition:{status:{in:["ACTIVE","COMPLETED"]}}},orderBy:{competition:{startAt:"desc"}},include:{competition:{select:{name:true,status:true,startAt:true,endAt:true,dailyDdPct:true,maxDdPct:true}}}}),
 ]);
 const equityPoints=snapshots.filter(s=>!registration?.competition.startAt||s.recordedAt>=registration.competition.startAt).reverse().map(s=>({t:s.recordedAt.toISOString(),equity:s.equity}));
 const leaderboard=await getLeaderboard(user.id).catch(()=>({competition:null,rows:[]}));
 const fresh=account?.status==="CONNECTED"&&isFresh(account.lastSyncAt,new Date());
 const entry=registration?{startingEquity:registration.startingEquity,name:registration.competition.name,status:registration.competition.status,startAt:registration.competition.startAt,endAt:registration.competition.endAt,dailyDdPct:registration.competition.dailyDdPct,maxDdPct:registration.competition.maxDdPct,qualification:registration.qualification,disqualificationReason:registration.disqualificationReason,rank:registration.rank,returnPct:registration.returnPct,prize:registration.competition.status==="COMPLETED"&&registration.qualification==="QUALIFIED"?prizeForRank(registration.rank):0}:null;
 const displayAccount=account?{...account,status:fresh?"CONNECTED":"DATA_UNAVAILABLE"}:null;
 return <ArenaWorkspace staleMs={staleAfterMs()} role="PARTICIPANT" userName={user.name} username={user.username} participantData={{account:displayAccount,payment,snapshots:equityPoints,trades,entry,leaderboard}}/>;
}
