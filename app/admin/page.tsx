import {staleAfterMs} from "@/lib/risk";
import {getSession} from "@/lib/auth";
import {redirect} from "next/navigation";
import {db} from "@/lib/db";
import {finalizeExpiredCompetitions} from "@/lib/competition";
import ArenaWorkspace from "@/components/arena-workspace";
export const dynamic = "force-dynamic";
export default async function AdminPage(){
 const user=await getSession();
 if(!user) redirect("/login");
 if(user.mustChangePassword) redirect("/change-password");
 if(user.role!=="ADMIN") redirect("/manager");
 await finalizeExpiredCompetitions();
 const [users,competitions,payments,accounts,managers,alerts]=await Promise.all([
  db.user.findMany({where:{role:"PARTICIPANT"},orderBy:{createdAt:"desc"},select:{id:true,name:true,username:true,active:true,createdAt:true,account:{select:{id:true,accountLogin:true,server:true,status:true,balance:true,equity:true,floatingPnl:true,margin:true,freeMargin:true,leverage:true,currency:true,openPositions:true,lastSyncAt:true,qualification:true,positions:true}},payment:{select:{id:true,amount:true,status:true,paidAt:true,note:true}}}}),
  db.competition.findMany({orderBy:{createdAt:"desc"},include:{participants:{where:{status:"REGISTERED"},include:{user:{select:{id:true,name:true,username:true,account:{select:{accountLogin:true,server:true,status:true}},payment:{select:{status:true}}}}}}}}),
  db.payment.findMany({orderBy:{paidAt:"desc"},select:{id:true,amount:true,status:true,paidAt:true,note:true,user:{select:{id:true,name:true,username:true}}}}),
  db.tradingAccount.findMany({orderBy:{lastSyncAt:"desc"},select:{id:true,accountLogin:true,server:true,status:true,balance:true,equity:true,floatingPnl:true,margin:true,freeMargin:true,leverage:true,currency:true,openPositions:true,dailyDdPct:true,maxDdPct:true,lastSyncAt:true,qualification:true,positions:true,user:{select:{id:true,name:true,username:true}}}}),
  db.user.findMany({where:{role:"MANAGER",active:true},select:{id:true,name:true,username:true,createdAt:true,participants:{where:{role:"PARTICIPANT",active:true},select:{id:true}}}}),
  db.adminAlert.findMany({where:{resolved:false},orderBy:{createdAt:"desc"},take:20}),
 ]);
 const fresh=(a:any)=>a?.status==="CONNECTED"&&a.lastSyncAt&&Date.now()-new Date(a.lastSyncAt).getTime()<180000;
 const displayUsers=users.map(u=>({...u,account:u.account?{...u.account,status:fresh(u.account)?"CONNECTED":"DATA_UNAVAILABLE"}:null}));
 const displayAccounts=accounts.map(a=>({...a,status:fresh(a)?"CONNECTED":"DATA_UNAVAILABLE"}));
 const counts={participants:users.length,competitions:competitions.length,activeCompetitions:competitions.filter(c=>c.status==="ACTIVE").length,connectedAccounts:displayAccounts.filter(a=>a.status==="CONNECTED").length,unavailableAccounts:displayAccounts.filter(a=>a.status!=="CONNECTED").length,paid:payments.filter(p=>p.status==="PAID").length,unpaid:payments.filter(p=>p.status==="UNPAID").length};
 return <ArenaWorkspace staleMs={staleAfterMs()} role="ADMIN" userName={user.name} username={user.username} data={{users:displayUsers,competitions,payments,accounts:displayAccounts,managers,alerts,counts}}/>;
}
