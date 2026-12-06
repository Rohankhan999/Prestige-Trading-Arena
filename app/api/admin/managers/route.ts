import {NextRequest,NextResponse} from "next/server";
import bcrypt from "bcryptjs";
import {db} from "@/lib/db";
import {getSession} from "@/lib/auth";
export async function POST(req:NextRequest){
 const actor=await getSession();if(!actor||actor.role!=="ADMIN")return NextResponse.json({error:"Forbidden"},{status:403});
 const body=await req.json().catch(()=>null);if(!body)return NextResponse.json({error:"Invalid request."},{status:400});
 const name=String(body.name||"").trim(),username=String(body.username||"").trim(),password=String(body.password||"");
 if(!name||name.length>80||!/^[a-zA-Z0-9._-]{3,32}$/.test(username)||password.length<12)return NextResponse.json({error:"Enter name, valid username and a password of at least 12 characters."},{status:400});
 try{const manager=await db.user.create({data:{name,username,passwordHash:await bcrypt.hash(password,12),role:"MANAGER",mustChangePassword:true}});return NextResponse.json({manager:{id:manager.id,name:manager.name,username:manager.username,role:manager.role}},{status:201});}
 catch{return NextResponse.json({error:"Username already exists or manager could not be created."},{status:409});}
}
