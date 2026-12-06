import {getSession} from "@/lib/auth";
import {redirect} from "next/navigation";
import {db} from "@/lib/db";
import ArenaWorkspace from "@/components/arena-workspace";
export const dynamic = "force-dynamic";
export default async function ParticipantDashboard(){
 const user=await getSession();
 if(!user) redirect("/login");
 if(user.mustChangePassword) redirect("/change-password");
 if(user.role==="ADMIN") redirect("/admin");
 if(user.role==="MANAGER") redirect("/manager");
 const [account,payment,snapshots,trades]=await Promise.all([
  db.tradingAccount.findUnique({where:{userId:user.id},select:{id:true,broker:true,platform:true,accountLogin:true,status:true,lastSyncAt:true,balance:true,equity:true,floatingPnl:true,margin:true,freeMargin:true,leverage:true,currency:true,openPositions:true,qualification:true,profit:true,totalTrades:true,wins:true,dailyDdPct:true,maxDdPct:true,positions:true}}),
  db.payment.findUnique({where:{userId:user.id}}),
  db.equitySnapshot.findMany({where:{userId:user.id},orderBy:{recordedAt:"desc"},take:20}),
  db.trade.findMany({where:{userId:user.id,closedAt:{not:null}},orderBy:{closedAt:"desc"}}),
 ]);
 const fresh=account?.status==="CONNECTED"&&account.lastSyncAt&&Date.now()-new Date(account.lastSyncAt).getTime()<180000;
 const displayAccount=account?{...account,status:fresh?"CONNECTED":"DATA_UNAVAILABLE"}:null;
 return <ArenaWorkspace role="PARTICIPANT" userName={user.name} username={user.username} participantData={{account:displayAccount,payment,snapshots,trades}}/>;
}
