import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { db } from "./db";
const cookieName = "prestige_session";
function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET must be at least 32 characters.");
  return new TextEncoder().encode(s);
}
export async function createSession(user: {id:string; role:string; username:string; sessionVersion:number}) {
  const token = await new SignJWT({ role:user.role, username:user.username, sv:user.sessionVersion })
    .setProtectedHeader({alg:"HS256"}).setSubject(user.id)
    .setIssuedAt().setExpirationTime("8h").sign(secret());
  const jar = await cookies();
  jar.set(cookieName, token, {httpOnly:true, secure:process.env.NODE_ENV==="production", sameSite:"lax", path:"/", maxAge:60*60*8});
}
export async function getSession() {
  try {
    const jar = await cookies();
    const token = jar.get(cookieName)?.value;
    if (!token) return null;
    const {payload} = await jwtVerify(token, secret());
    const userId = String(payload.sub || "");
    if (!userId) return null;
    const user = await db.user.findUnique({where:{id:userId}, select:{id:true,username:true,name:true,role:true,active:true,mustChangePassword:true,sessionVersion:true}});
    return user?.active && (payload.sv ?? 0) === user.sessionVersion ? user : null;
  } catch { return null; }
}
export async function requireRole(...roles:string[]) {
  const user = await getSession();
  if (!user || !roles.includes(user.role)) throw new Error("FORBIDDEN");
  return user;
}
export async function destroySession() {
  const jar = await cookies(); jar.delete(cookieName);
}
