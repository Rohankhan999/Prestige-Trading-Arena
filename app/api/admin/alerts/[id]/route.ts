import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
import {getSession} from "@/lib/auth";
export async function PATCH(_req:NextRequest,ctx:{params:Promise<{id:string}>}){
 const actor=await getSession();if(!actor||actor.role!=="ADMIN")return NextResponse.json({error:"Forbidden"},{status:403});
 const {id}=await ctx.params;try{const alert=await db.adminAlert.update({where:{id},data:{resolved:true}});return NextResponse.json({alert});}catch{return NextResponse.json({error:"Alert not found."},{status:404});}
}
