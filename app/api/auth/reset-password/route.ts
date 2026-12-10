import {NextRequest,NextResponse} from "next/server";
import {resetParticipantPassword} from "@/lib/password-reset";

export async function POST(req:NextRequest){
  const body=await req.json().catch(()=>null);
  const code=typeof body?.code==="string"?body.code.trim():"";
  const password=body?.password;
  if(typeof password!=="string"||password.length<12||Buffer.byteLength(password,"utf8")>72){
    return NextResponse.json({error:"Use at least 12 characters and no more than 72 UTF-8 bytes."},{status:400});
  }
  if(!/^[A-Za-z0-9_-]{32}$/.test(code)||!await resetParticipantPassword(code,password)){
    return NextResponse.json({error:"This reset code is invalid or has expired. Ask Prestige Admin for a new code."},{status:400});
  }
  return NextResponse.json({ok:true},{headers:{"Cache-Control":"no-store"}});
}
