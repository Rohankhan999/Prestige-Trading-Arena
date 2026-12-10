import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { maxParticipants } from "@/lib/risk";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getSession();
  if (!actor || actor.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const userIds: string[] = Array.isArray(body?.userIds) ? [...new Set<string>(body.userIds.map((v: unknown) => String(v)))] : [];
  if (!userIds.length || userIds.some((v: string) => !v || v.length > 100)) return NextResponse.json({ error: "Select at least one participant." }, { status: 400 });
  return db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "Competition" WHERE id=${id} FOR UPDATE`;
  const competition = await tx.competition.findUnique({ where: { id } });
  if (!competition) return NextResponse.json({ error: "Competition not found." }, { status: 404 });
  if (competition.status !== "DRAFT") return NextResponse.json({ error: "Participants can only be added while the competition is in DRAFT. Registration is locked after activation." }, { status: 409 });
  const users = await tx.user.findMany({ where: { id: { in: userIds }, role: "PARTICIPANT", active: true }, select: { id: true } });
  if (users.length !== userIds.length) return NextResponse.json({ error: "One or more selected participants are invalid or inactive." }, { status: 400 });
  const existing = await tx.competitionParticipant.findMany({ where: { competitionId: id } });
  const alreadyRegistered = new Set(existing.filter(r => r.status === "REGISTERED").map(r => r.userId));
  const newlyAdded = userIds.filter((userId: string) => !alreadyRegistered.has(userId));
  const limit = maxParticipants();
  if (alreadyRegistered.size + newlyAdded.length > limit) return NextResponse.json({ error: `A competition can have at most ${limit} participants (currently ${alreadyRegistered.size}).` }, { status: 409 });
  const result = await Promise.all(newlyAdded.map((userId: string) => tx.competitionParticipant.upsert({
    where: { competitionId_userId: { competitionId: id, userId } },
    create: { competitionId: id, userId, status: "REGISTERED", paymentStatus: "UNPAID", entryFee: competition.entryFee },
    update: { status: "REGISTERED", removedAt: null },
  })));
  return NextResponse.json({ added: result.length }, { status: 200 });
  });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getSession();
  if (!actor || actor.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const userId = String(body?.userId || "");
  if (!userId) return NextResponse.json({ error: "Participant is required." }, { status: 400 });
  return db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "Competition" WHERE id=${id} FOR UPDATE`;
  const competition = await tx.competition.findUnique({where:{id},select:{status:true}});
  if(competition?.status!=="DRAFT")return NextResponse.json({error:"Participants can only be removed while the competition is in DRAFT."},{status:409});
  const registration = await tx.competitionParticipant.findUnique({ where: { competitionId_userId: { competitionId: id, userId } } });
  if (!registration || registration.status !== "REGISTERED") return NextResponse.json({ error: "Participant is not registered in this competition." }, { status: 404 });
  await tx.competitionParticipant.update({ where: { id: registration.id }, data: { status: "REMOVED", removedAt: new Date() } });
  return NextResponse.json({ removed: true });
  });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getSession();
  if (!actor || actor.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const userId = String(body?.userId || "");
  const paymentStatus = body?.paymentStatus === "PAID" ? "PAID" : body?.paymentStatus === "UNPAID" ? "UNPAID" : null;
  if (!userId || !paymentStatus) return NextResponse.json({ error: "Invalid registration payment update." }, { status: 400 });
  return db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "Competition" WHERE id=${id} FOR UPDATE`;
  const registration = await tx.competitionParticipant.findUnique({ where: { competitionId_userId: { competitionId: id, userId } } });
  if (!registration || registration.status !== "REGISTERED") return NextResponse.json({ error: "Active registration not found." }, { status: 404 });
  const updated = await tx.competitionParticipant.update({ where: { id: registration.id }, data: { paymentStatus } });
  return NextResponse.json({ registration: updated });
  });
}
