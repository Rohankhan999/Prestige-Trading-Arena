
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { decryptMt5Secret } from "@/lib/crypto";

export const dynamic = "force-dynamic";
// Building the first terminal copies for several accounts can take a while.
export const maxDuration = 60;

function normalizeMt5Server(server: string) {
  return server.trim();
}

export async function POST() {
  const actor = await getSession();

  if (!actor || actor.role !== "ADMIN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const base = (process.env.MT5_BRIDGE_URL || "").replace(/\/$/, "");
  const token = process.env.MT5_BRIDGE_API_TOKEN || "";

  if (!base || !token) {
    return NextResponse.json(
      {
        error:
          "Configure MT5_BRIDGE_URL and MT5_BRIDGE_API_TOKEN in the Arena .env, then restart Next.js.",
      },
      { status: 503 }
    );
  }

  try {
    const rows = await db.tradingAccount.findMany({
      where: {
        accountType: "DEMO",
        investorSecretEncrypted: { not: null },
      },
      select: {
        id: true,
        accountLogin: true,
        server: true,
        investorSecretEncrypted: true,
      },
    });

    const accounts = rows.map((account) => ({
      accountId: account.id,
      login: account.accountLogin,
      server: normalizeMt5Server(account.server || ""),
      password: decryptMt5Secret(account.investorSecretEncrypted!),
    }));

    if (
      accounts.some(
        (account) =>
          !/^\d{5,20}$/.test(account.login) || !account.server
      )
    ) {
      return NextResponse.json(
        {
          error:
            "One or more registered MT5 accounts have an invalid login or missing server.",
        },
        { status: 400 }
      );
    }

    const response = await fetch(
      `${base}/api/mt5/accounts/register`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ accounts }),
        cache: "no-store",
        signal: AbortSignal.timeout(55000),
      }
    );

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      return NextResponse.json(
        {
          error:
            payload.detail ||
            payload.error ||
            `Bridge returned HTTP ${response.status}.`,
        },
        { status: 502 }
      );
    }

    const failed = Array.isArray(payload.failed)
      ? payload.failed.map((f: any) => ({
          login: String(f?.login ?? ""),
          error: String(f?.error ?? "Unknown error").slice(0, 240),
        }))
      : [];

    return NextResponse.json({
      ok: true,
      registered: payload.registered || 0,
      total: payload.total ?? (payload.registered || 0) + failed.length,
      failed,
      pollIntervalSeconds: payload.pollIntervalSeconds,
      mode: payload.mode,
    });
  } catch (e: any) {
    return NextResponse.json(
      {
        error:
          e?.name === "TimeoutError"
            ? "Bridge did not answer in time. Check that Uvicorn and the Cloudflare tunnel are running. If this is the first sync of new accounts the bridge may still be building their terminals: wait a minute and press Sync again."
            : e?.message || "Could not register accounts with the MT5 bridge.",
      },
      { status: 502 }
    );
  }
}
