import {createHash} from "node:crypto";
import {db} from "@/lib/db";

const windowMs=15*60_000;

export async function reserveLoginAttempt(username:string,ip:string|null){
  const limits=[{scope:`account:${username.toLowerCase()}`,max:10}];
  if(ip)limits.unshift({scope:`ip:${ip}`,max:50});
  const now=new Date();
  const resetAt=new Date(now.getTime()+windowMs);

  return db.$transaction(async tx=>{
    for(const {scope,max} of limits){
      const key=createHash("sha256").update(scope).digest("hex");
      const [bucket]=await tx.$queryRaw<{attempts:number;resetAt:Date}[]>`
        INSERT INTO "LoginAttemptLimit" ("key","attempts","resetAt")
        VALUES (${key},1,${resetAt})
        ON CONFLICT ("key") DO UPDATE SET
          "attempts"=CASE WHEN "LoginAttemptLimit"."resetAt"<=${now} THEN 1
                          ELSE LEAST("LoginAttemptLimit"."attempts"+1,${max+1}) END,
          "resetAt"=CASE WHEN "LoginAttemptLimit"."resetAt"<=${now} THEN ${resetAt}
                         ELSE "LoginAttemptLimit"."resetAt" END
        RETURNING "attempts","resetAt"`;
      if(bucket.attempts>max)return Math.max(1,Math.ceil((bucket.resetAt.getTime()-now.getTime())/1000));
    }
    return 0;
  });
}
