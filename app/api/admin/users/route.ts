import {NextRequest,NextResponse} from "next/server";
import bcrypt from "bcryptjs";
import {db} from "@/lib/db";
import {getSession} from "@/lib/auth";
import { encryptMt5Secret } from "@/lib/crypto";
export async function POST(req:NextRequest){
 const actor=await getSession();if(!actor||actor.role!=="ADMIN")return NextResponse.json({error:"Forbidden"},{status:403});
 const body=await req.json().catch(()=>null);
 if(!body)return NextResponse.json({error:"Invalid request."},{status:400});
 const name=String(body.name||"").trim();const username=String(body.username||"").trim();const password=String(body.password||"");const role=String(body.role||"PARTICIPANT");
 if(!name||name.length>80||! /^[a-zA-Z0-9._-]{3,32}$/.test(username)||password.length<12||role!=="PARTICIPANT")return NextResponse.json({error:"Enter a name, a 3–32 character username, a password of at least 12 characters and a PARTICIPANT role only."},{status:400});
 const passwordHash=await bcrypt.hash(password,12);
 try{
  const mt5Login=String(body.mt5Login||"").trim();
  const mt5Server=String(body.mt5Server||"").trim();
  const mt5InvestorPassword=String(body.mt5InvestorPassword||"");
  const accountType=String(body.accountType||"DEMO");
  if(!/^\d{5,20}$/.test(mt5Login))return NextResponse.json({error:"XM MT5 login is required and must contain 5–20 digits."},{status:400});
  if(!mt5Server||mt5Server.length>100)return NextResponse.json({error:"XM MT5 server is required."},{status:400});
  if(mt5InvestorPassword.length<6||mt5InvestorPassword.length>128)return NextResponse.json({error:"MT5 investor password is required (6–128 characters)."},{status:400});
  if(accountType!=="DEMO")return NextResponse.json({error:"Only XM Demo accounts are permitted."},{status:400});
  let encryptedSecret:string;try{encryptedSecret=encryptMt5Secret(mt5InvestorPassword);}catch(e:any){return NextResponse.json({error:e.message||"Credential encryption is not configured."},{status:500});}
  const user=await db.$transaction(async tx=>{
   const created=await tx.user.create({data:{name,username,passwordHash,role:"PARTICIPANT",mustChangePassword:true}});
   await tx.payment.create({data:{userId:created.id,amount:30,status:"UNPAID"}});
   await tx.tradingAccount.create({data:{userId:created.id,accountLogin:mt5Login,server:mt5Server,accountType,investorSecretEncrypted:encryptedSecret,status:"DATA_UNAVAILABLE",qualification:"DATA_UNAVAILABLE"}});
   return created;
  });
  return NextResponse.json({user:{id:user.id,name:user.name,username:user.username,role:user.role,active:user.active}}, {status:201});
 }catch{return NextResponse.json({error:"Username already exists or could not create user."},{status:409});}
}
