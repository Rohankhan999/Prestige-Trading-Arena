import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";

export async function POST(req: NextRequest) {
  const actor = await getSession();
  if (!actor || actor.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const body = await req.json();
    const name = String(body.name || "").trim();
    const startingBalance = Number(body.startingBalance ?? 1000);
    const entryFee = Number(body.entryFee ?? 30);
    const dailyDdPct = Number(body.dailyDdPct ?? 15);
    const maxDdPct = Number(body.maxDdPct ?? 30);
    const leverage = Number(body.leverage ?? 1000);
    const startAt = body.startAt ? new Date(body.startAt) : null;
    const endAt = body.endAt ? new Date(body.endAt) : null;
    if (!name || name.length > 100 || ![startingBalance, entryFee, dailyDdPct, maxDdPct, leverage].every(Number.isFinite) || startingBalance <= 0 || entryFee < 0 || dailyDdPct <= 0 || maxDdPct <= 0 || dailyDdPct > 100 || maxDdPct > 100 || leverage < 1 || leverage > 2000 || !Number.isInteger(leverage) || (startAt && Number.isNaN(+startAt)) || (endAt && Number.isNaN(+endAt)) || (startAt && endAt && endAt <= startAt)) {
      return NextResponse.json({ error: "Please check the competition details and date range." }, { status: 400 });
    }
    const competition = await db.competition.create({ data: { name, startingBalance, entryFee, dailyDdPct, maxDdPct, leverage, startAt, endAt, status: "DRAFT" } });
    return NextResponse.json({ competition }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Could not create competition." }, { status: 400 });
  }
}
