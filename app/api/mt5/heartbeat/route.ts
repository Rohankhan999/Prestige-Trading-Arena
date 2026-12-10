import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
export async function POST(req:NextRequest){
 const secret=process.env.MT5_WEBHOOK_SECRET;
 if(!secret||req.headers.get("x-mt5-bridge-secret")!==secret)return NextResponse.json({error:"Unauthorized bridge"},{status:401});
 const body=await req.json().catch(()=>null);
 if(!body?.accountId||!body?.accountLogin||!body?.server)return NextResponse.json({error:"Invalid heartbeat"},{status:400});
 return db.$transaction(async tx=>{
 const id=String(body.accountId);
 await tx.$queryRaw`SELECT id FROM "TradingAccount" WHERE id=${id} FOR UPDATE`;
 const account=await tx.tradingAccount.findUnique({where:{id}});
 if(!account||account.accountLogin!==String(body.accountLogin)||String(account.server||"").trim().toLowerCase()!==String(body.server).trim().toLowerCase())return NextResponse.json({error:"Account identity mismatch"},{status:404});
 await tx.tradingAccount.update({where:{id:account.id},data:{status:"DATA_UNAVAILABLE"}});
 const existing=await tx.adminAlert.findFirst({where:{type:"MT5_CONNECTION_ERROR",userId:account.userId,resolved:false}});
 const message=`MT5 connection unavailable for ${account.accountLogin}: ${String(body.error||"Unknown bridge error").slice(0,240)}`;
 if(!existing)await tx.adminAlert.create({data:{type:"MT5_CONNECTION_ERROR",userId:account.userId,message}});
 else if(existing.message!==message)await tx.adminAlert.update({where:{id:existing.id},data:{message}});
 return NextResponse.json({ok:true});
 });
}
