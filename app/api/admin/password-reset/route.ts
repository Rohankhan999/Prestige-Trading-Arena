import {NextRequest,NextResponse} from "next/server";
import {getSession} from "@/lib/auth";
import {issueParticipantReset} from "@/lib/password-reset";

export async function POST(req:NextRequest){
  const admin=await getSession();
  if(!admin||admin.role!=="ADMIN"||admin.mustChangePassword){
    return NextResponse.json({error:"Forbidden"},{status:403});
  }

  if(!req.headers.get("content-type")?.startsWith("application/json")){
    return NextResponse.json({error:"Expected JSON."},{status:415});
  }
  const body=await req.json().catch(()=>null);
  if(typeof body?.userId!=="string"||!body.userId||body.userId.length>100){
    return NextResponse.json({error:"Select a participant."},{status:400});
  }

  const reset=await issueParticipantReset(body.userId);
  if(!reset)return NextResponse.json({error:"Active participant not found."},{status:404});
  return NextResponse.json(reset,{headers:{"Cache-Control":"no-store"}});
}
