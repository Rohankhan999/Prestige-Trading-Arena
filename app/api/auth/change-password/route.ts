import {NextRequest,NextResponse} from "next/server";
import bcrypt from "bcryptjs";
import {db} from "@/lib/db";
import {getSession} from "@/lib/auth";
export async function POST(req:NextRequest){
 const session=await getSession();if(!session)return NextResponse.json({error:"Sign in again to continue."},{status:401});
 const body=await req.json().catch(()=>null);const current=String(body?.currentPassword||""),next=String(body?.newPassword||"");
 if(next.length<12||next.length>128)return NextResponse.json({error:"New password must be 12–128 characters."},{status:400});
 const user=await db.user.findUnique({where:{id:session.id}});if(!user||!(await bcrypt.compare(current,user.passwordHash)))return NextResponse.json({error:"Current password is incorrect."},{status:400});
 const updated=await db.user.updateMany({where:{id:user.id,passwordHash:user.passwordHash},data:{passwordHash:await bcrypt.hash(next,12),mustChangePassword:false,passwordResetHash:null,passwordResetExpiresAt:null}});
 if(!updated.count)return NextResponse.json({error:"Credentials changed. Sign in again."},{status:409});
 return NextResponse.json({ok:true,role:user.role});
}
