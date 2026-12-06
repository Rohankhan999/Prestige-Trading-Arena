import {NextRequest,NextResponse} from "next/server";
import bcrypt from "bcryptjs";
import {db} from "@/lib/db";
import {createSession} from "@/lib/auth";
export async function POST(req:NextRequest){
 try{
  const {username,password}=await req.json();
  if(typeof username!=="string"||typeof password!=="string")return NextResponse.json({error:"Enter username and password."},{status:400});
  const user=await db.user.findUnique({where:{username:username.trim()},include:{account:true}});
  if(!user||!user.active||!(await bcrypt.compare(password,user.passwordHash)))return NextResponse.json({error:"Invalid login details."},{status:401});
  await createSession(user);
  await db.user.update({where:{id:user.id},data:{lastLoginAt:new Date()}});
  await db.loginEvent.create({data:{userId:user.id,userAgent:req.headers.get("user-agent")||undefined,ip:req.headers.get("x-forwarded-for")?.split(",")[0]||undefined}});
  return NextResponse.json({role:user.role,mustChangePassword:user.mustChangePassword});
 }catch{return NextResponse.json({error:"Sign-in service error."},{status:500});}
}
