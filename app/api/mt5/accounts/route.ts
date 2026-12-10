import {createHash,timingSafeEqual} from "node:crypto";
import {NextRequest,NextResponse} from "next/server";
import {bridgeAccounts} from "@/lib/bridge-accounts";

function matches(actual:string|null,expected:string){
  const hash=(value:string)=>createHash("sha256").update(value).digest();
  return actual!==null&&timingSafeEqual(hash(actual),hash(expected));
}

export async function POST(req:NextRequest){
  const token=process.env.MT5_BRIDGE_API_TOKEN;
  const secret=process.env.MT5_WEBHOOK_SECRET;
  if(process.env.MT5_BRIDGE_RESTORE_ENABLED!=="true"||!token||!secret||
    !matches(req.headers.get("authorization"),`Bearer ${token}`)||
    !matches(req.headers.get("x-mt5-bridge-secret"),secret)){
    return NextResponse.json({error:"Unauthorized bridge"},{status:401});
  }
  const accounts=await bridgeAccounts();
  return NextResponse.json({accounts},{headers:{"Cache-Control":"no-store"}});
}
