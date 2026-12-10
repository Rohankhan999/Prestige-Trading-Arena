import assert from "node:assert/strict";
import {NextRequest} from "next/server";
import {db} from "../lib/db";
import {POST as snapshot} from "../app/api/mt5/snapshot/route";
import {POST as login} from "../app/api/auth/login/route";
import {POST as restoreAccounts} from "../app/api/mt5/accounts/route";
import {GET as maintenance} from "../app/api/maintenance/route";

async function main(){
 const schema=new URL(process.env.DATABASE_URL??"").searchParams.get("schema");
 assert.match(schema??"",/^prestige_integration_[a-z0-9]+$/,"Use a fresh integration test schema");
 assert.equal(await db.user.count(),0,"Use an empty integration test schema");
 const secret=process.env.MT5_WEBHOOK_SECRET;
 const token=process.env.MT5_BRIDGE_API_TOKEN;
 const cronSecret=process.env.CRON_SECRET;
 assert.ok(secret&&token&&cronSecret);
 const account=await db.tradingAccount.create({data:{
  accountLogin:"12345678",server:"Test Demo",
  user:{create:{username:"test-trader",name:"Test Trader",passwordHash:"unused"}},
 }});
 const startAt=new Date(Date.now()-172_800_000);
 const active=await db.competition.create({data:{
  name:"Integration",startAt,endAt:new Date(Date.now()+60_000),status:"ACTIVE",
  participants:{create:{userId:account.userId,startingEquity:1000,qualification:"QUALIFIED"}},
 }});
 const send=async(equity:number)=>{
  const res=await snapshot(new NextRequest("http://localhost/api/mt5/snapshot",{
   method:"POST",headers:{"x-mt5-bridge-secret":secret},
   body:JSON.stringify({accountId:account.id,accountLogin:account.accountLogin,server:account.server,equity,balance:1000}),
  }));
  assert.equal(res.status,200,await res.text());
 };

 await send(1010);
 const first=await db.equitySnapshot.findFirstOrThrow();
 await db.equitySnapshot.update({where:{id:first.id},data:{recordedAt:new Date(Date.now()-61_000)}});
 await send(1020);
 assert.equal(await db.equitySnapshot.count(),2,"A recent poll must not suppress a due sample");
 await send(1030);
 assert.equal(await db.equitySnapshot.count(),2,"A recent saved sample must suppress duplicate points");

 const latest=await db.tradingAccount.findUniqueOrThrow({where:{id:account.id}});
 assert.ok(latest.lastSyncAt);
 await db.competition.update({where:{id:active.id},data:{endAt:latest.lastSyncAt}});
 await Promise.all([send(100),send(100)]);
 const result=await db.competitionParticipant.findFirstOrThrow({where:{competitionId:active.id}});
 assert.equal(result.endingEquity,1030,"Cutoff uses latest accepted equity even between stored samples");
 assert.equal(result.qualification,"QUALIFIED","Post-cutoff losses cannot disqualify");
 assert.equal(result.rank,1);

 const staleCompetition=await db.competition.create({data:{
  name:"Stale data",startAt,endAt:new Date(Date.now()+60_000),status:"ACTIVE",
  participants:{create:{userId:account.userId,startingEquity:1000,qualification:"QUALIFIED"}},
 }});
 await db.tradingAccount.update({where:{id:account.id},data:{lastSyncAt:new Date(Date.now()-7200_000)}});
 const sweep=()=>maintenance(new NextRequest("http://localhost/api/maintenance",{headers:{Authorization:`Bearer ${cronSecret}`}}));
 assert.equal((await maintenance(new NextRequest("http://localhost/api/maintenance"))).status,401);
 assert.equal((await sweep()).status,200);
 assert.equal((await sweep()).status,200);
 assert.equal(await db.adminAlert.count({where:{type:"STALE_DATA",resolved:false}}),1);
 await db.competition.update({where:{id:staleCompetition.id},data:{status:"CANCELLED"}});
 await send(1010);
 assert.equal(await db.adminAlert.count({where:{type:"STALE_DATA",resolved:false}}),0);

 const credentials=()=>JSON.stringify({username:"unknown",password:"test"});
 for(let attempt=0;attempt<11;attempt++){
  const response=await login(new NextRequest("http://localhost/api/auth/login",{method:"POST",body:credentials()}));
  assert.equal(response.status,attempt<10?401:429);
  if(attempt===10)assert.ok(response.headers.get("Retry-After"));
 }

 process.env.MT5_BRIDGE_RESTORE_ENABLED="true";
 const restore=(headers:Record<string,string>)=>restoreAccounts(new NextRequest("http://localhost/api/mt5/accounts",{method:"POST",headers}));
 assert.equal((await restore({"x-mt5-bridge-secret":secret})).status,401);
 const restored=await restore({"x-mt5-bridge-secret":secret,Authorization:`Bearer ${token}`});
 assert.equal(restored.status,200);
 assert.equal(restored.headers.get("cache-control"),"no-store");
 assert.deepEqual(await restored.json(),{accounts:[]});
 console.log("PostgreSQL integration passed: snapshot cadence, concurrent cutoff, stale alerts, login throttling and bridge restore authentication");
}

main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>db.$disconnect());
