import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
import {getSession} from "@/lib/auth";
export async function PATCH(req:NextRequest,ctx:{params:Promise<{id:string}>}){
 const actor=await getSession();if(!actor||actor.role!=="ADMIN")return NextResponse.json({error:"Forbidden"},{status:403});
 const {id}=await ctx.params;const body=await req.json().catch(()=>null);
 const userIds: string[] = Array.isArray(body?.userIds)?[...new Set<string>(body.userIds.map((x:unknown)=>String(x)))]:[];
 const manager=await db.user.findUnique({where:{id},select:{id:true,role:true}});if(!manager||manager.role!=="MANAGER")return NextResponse.json({error:"Manager not found."},{status:404});
 const participants=await db.user.findMany({where:{id:{in:userIds},role:"PARTICIPANT",active:true},select:{id:true}});
 if(participants.length!==userIds.length)return NextResponse.json({error:"One or more participants are invalid or inactive."},{status:400});
 await db.$transaction([
  db.user.updateMany({where:{managedById:id,role:"PARTICIPANT"},data:{managedById:null}}),
  ...(userIds.length?[db.user.updateMany({where:{id:{in:userIds},role:"PARTICIPANT"},data:{managedById:id}})]:[])
 ]);
 return NextResponse.json({assigned:userIds.length});
}
