import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { encryptMt5Secret } from "@/lib/crypto";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Admin-only. Edits one participant. Every field is optional; only the fields
 * that are sent are changed. Secrets are never returned.
 *
 * name, username, password (temporary, min 12), mt5Login, mt5Server,
 * mt5InvestorPassword, active (true/false)
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await getSession();
  if (!admin || admin.role !== "ADMIN" || admin.mustChangePassword) return fail("Forbidden", 403);
  if (!req.headers.get("content-type")?.startsWith("application/json")) return fail("Expected JSON.", 415);

  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return fail("Invalid request.", 400);

  const user = await db.user.findFirst({
    where: { id, role: "PARTICIPANT" },
    include: { account: true },
  });
  if (!user) return fail("Participant not found.", 404);

  const has = (k: string) => body[k] !== undefined && body[k] !== null && String(body[k]) !== "";

  // ---- validate whatever was sent -------------------------------------
  const userData: Record<string, unknown> = {};
  if (has("name")) {
    const name = String(body.name).trim();
    if (!name || name.length > 80) return fail("Name must be 1–80 characters.", 400);
    if (name !== user.name) userData.name = name;
  }
  if (has("username")) {
    const username = String(body.username).trim();
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      return fail("Username must be 3–32 characters: letters, numbers, dot, dash, underscore.", 400);
    }
    if (username !== user.username) {
      userData.username = username;
      userData.sessionVersion = { increment: 1 }; // signs the participant out
    }
  }
  if (has("password")) {
    const password = String(body.password);
    if (password.length < 12 || password.length > 128) {
      return fail("Temporary password must be 12–128 characters.", 400);
    }
    userData.passwordHash = await bcrypt.hash(password, 12);
    userData.mustChangePassword = true;
    userData.sessionVersion = { increment: 1 };
    userData.passwordResetHash = null;
    userData.passwordResetExpiresAt = null;
  }

  if (typeof body.active === "boolean" && body.active !== user.active) {
    userData.active = body.active;
    userData.sessionVersion = { increment: 1 };
  }

  const newLogin = has("mt5Login") ? String(body.mt5Login).trim() : undefined;
  const newServer = has("mt5Server") ? String(body.mt5Server).trim() : undefined;
  const newInvestor = has("mt5InvestorPassword") ? String(body.mt5InvestorPassword) : undefined;

  if (newLogin !== undefined && !/^\d{5,20}$/.test(newLogin)) {
    return fail("XM MT5 login must contain 5–20 digits.", 400);
  }
  if (newServer !== undefined && (!newServer || newServer.length > 100)) {
    return fail("XM MT5 server must be 1–100 characters.", 400);
  }
  if (newInvestor !== undefined && (newInvestor.length < 6 || newInvestor.length > 128)) {
    return fail("MT5 investor password must be 6–128 characters.", 400);
  }

  const account = user.account;
  const loginChanged = newLogin !== undefined && newLogin !== account?.accountLogin;
  const serverChanged = newServer !== undefined && newServer !== account?.server;
  const investorChanged = newInvestor !== undefined;
  const mt5Touched = loginChanged || serverChanged || investorChanged;

  if (!account && mt5Touched && (newLogin === undefined || newServer === undefined || newInvestor === undefined)) {
    return fail("This participant has no MT5 account yet. Send login, server and investor password together.", 400);
  }

  // History and drawdown belong to one MT5 login, so it must not change mid-competition.
  if (account && loginChanged) {
    const live = await db.competitionParticipant.count({
      where: { userId: id, status: "REGISTERED", competition: { status: "ACTIVE" } },
    });
    if (live > 0) {
      return fail(
        "This participant is in an ACTIVE competition. The MT5 login cannot be changed until it ends. Server and investor password can still be changed.",
        409
      );
    }
  }
  if (loginChanged || !account) {
    const clash = await db.tradingAccount.findFirst({
      where: { accountLogin: newLogin!, NOT: { userId: id } },
      select: { id: true },
    });
    if (clash) return fail("Another participant already uses this MT5 login.", 409);
  }

  let encryptedSecret: string | undefined;
  if (newInvestor !== undefined) {
    try {
      encryptedSecret = encryptMt5Secret(newInvestor);
    } catch (e: any) {
      return fail(e?.message || "Credential encryption is not configured.", 500);
    }
  }

  if (!Object.keys(userData).length && !mt5Touched) {
    return NextResponse.json({ ok: true, changed: [], needsBridgeSync: false });
  }

  // ---- write -----------------------------------------------------------
  try {
    await db.$transaction(async (tx) => {
      if (Object.keys(userData).length) {
        await tx.user.update({ where: { id }, data: userData });
      }
      if (mt5Touched) {
        if (!account) {
          await tx.tradingAccount.create({
            data: {
              userId: id,
              accountLogin: newLogin!,
              server: newServer!,
              accountType: "DEMO",
              investorSecretEncrypted: encryptedSecret!,
              status: "DATA_UNAVAILABLE",
              qualification: "DATA_UNAVAILABLE",
            },
          });
        } else {
          await tx.tradingAccount.update({
            where: { userId: id },
            data: {
              ...(loginChanged ? { accountLogin: newLogin!, lastSyncAt: null } : {}),
              ...(serverChanged ? { server: newServer! } : {}),
              ...(encryptedSecret ? { investorSecretEncrypted: encryptedSecret } : {}),
              status: "DATA_UNAVAILABLE",
            },
          });
        }
      }
    });
  } catch (e: any) {
    if (e?.code === "P2002") return fail("That username is already taken.", 409);
    return fail("Could not save changes.", 500);
  }

  const changed = [
    ...("name" in userData ? ["name"] : []),
    ...("username" in userData ? ["username"] : []),
    ...("passwordHash" in userData ? ["temporary password"] : []),
    ...("active" in userData ? [userData.active ? "re-activated" : "deactivated"] : []),
    ...(loginChanged || !account ? ["MT5 login"] : []),
    ...(serverChanged || !account ? ["MT5 server"] : []),
    ...(investorChanged ? ["MT5 investor password"] : []),
  ];
  return NextResponse.json(
    { ok: true, changed, needsBridgeSync: mt5Touched },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * Admin-only.
 *   DELETE /api/admin/users/<id>              -> deactivate (safe, reversible, keeps all history)
 *   DELETE /api/admin/users/<id>?permanent=1  -> erase, only if the participant has no competition
 *                                                history and no trades; otherwise refused.
 */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await getSession();
  if (!admin || admin.role !== "ADMIN" || admin.mustChangePassword) return fail("Forbidden", 403);

  const { id } = await ctx.params;
  const permanent = req.nextUrl.searchParams.get("permanent") === "1";

  const user = await db.user.findFirst({ where: { id, role: "PARTICIPANT" }, select: { id: true, active: true } });
  if (!user) return fail("Participant not found.", 404);

  const live = await db.competitionParticipant.count({
    where: { userId: id, status: "REGISTERED", competition: { status: "ACTIVE" } },
  });
  if (live > 0) {
    return fail("This participant is in an ACTIVE competition. Remove them from it or wait until it ends.", 409);
  }

  if (!permanent) {
    await db.user.update({ where: { id }, data: { active: false, sessionVersion: { increment: 1 } } });
    return NextResponse.json(
      { ok: true, mode: "deactivated", needsBridgeSync: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const [entries, trades] = await Promise.all([
    db.competitionParticipant.count({ where: { userId: id } }),
    db.trade.count({ where: { userId: id } }),
  ]);
  if (entries > 0 || trades > 0) {
    return fail(
      "This participant has competition or trade history, so it cannot be erased. Use Deactivate instead; history stays intact.",
      409
    );
  }

  try {
    await db.$transaction(async (tx) => {
      await tx.equitySnapshot.deleteMany({ where: { userId: id } });
      await tx.loginEvent.deleteMany({ where: { userId: id } });
      await tx.calendarEvent.deleteMany({ where: { ownerId: id } });
      await tx.payment.deleteMany({ where: { userId: id } });
      await tx.tradingAccount.deleteMany({ where: { userId: id } }); // positions cascade
      await tx.user.delete({ where: { id } });
    });
  } catch {
    return fail("Could not erase this participant because other records still reference it. Use Deactivate instead.", 409);
  }

  return NextResponse.json(
    { ok: true, mode: "erased", needsBridgeSync: true },
    { headers: { "Cache-Control": "no-store" } }
  );
}
