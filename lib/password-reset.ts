import {createHash,randomBytes} from "node:crypto";
import bcrypt from "bcryptjs";
import {db} from "./db";

const codeHash=(code:string)=>createHash("sha256").update(code).digest("hex");

export async function issueParticipantReset(userId:string){
  const code=randomBytes(24).toString("base64url");
  const expiresAt=new Date(Date.now()+30*60_000);
  const result=await db.user.updateMany({
    where:{id:userId,role:"PARTICIPANT",active:true},
    data:{passwordResetHash:codeHash(code),passwordResetExpiresAt:expiresAt},
  });
  return result.count ? {code,expiresAt} : null;
}

export async function resetParticipantPassword(code:string,password:string){
  const where={
    role:"PARTICIPANT" as const,active:true,
    passwordResetHash:codeHash(code),
    passwordResetExpiresAt:{gt:new Date()},
  };
  const user=await db.user.findFirst({where,select:{id:true}});
  if(!user)return false;

  const passwordHash=await bcrypt.hash(password,12);
  const result=await db.user.updateMany({
    where:{...where,id:user.id,passwordResetExpiresAt:{gt:new Date()}},
    data:{
      passwordHash,mustChangePassword:false,sessionVersion:{increment:1},
      passwordResetHash:null,passwordResetExpiresAt:null,
    },
  });
  return result.count===1;
}
