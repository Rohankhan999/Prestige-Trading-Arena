import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getSession();
  if (!actor || actor.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (body.status !== "PAID" && body.status !== "UNPAID") return NextResponse.json({ error: "Invalid payment status." }, { status: 400 });
  try {
    const payment = await db.$transaction(async tx => {
      const row = await tx.payment.update({ where: { id }, data: { status: body.status, paidAt: body.status === "PAID" ? new Date() : null } });
      // Keep the participant's open competition registrations in step with this payment.
      await tx.competitionParticipant.updateMany({
        where: { userId: row.userId, status: "REGISTERED", competition: { status: { in: ["DRAFT", "ACTIVE"] } } },
        data: { paymentStatus: body.status },
      });
      return row;
    });
    return NextResponse.json({ payment });
  } catch { return NextResponse.json({ error: "Payment record not found." }, { status: 404 }); }
}
