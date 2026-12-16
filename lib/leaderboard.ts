import { db } from "@/lib/db";
import { PRIZES_USD, isFresh } from "@/lib/risk";

export type LeaderboardRow = {
  rank: number;
  name: string;
  returnPct: number;
  prize: number | null;
  isMe: boolean;
};

/**
 * Live standings of the ACTIVE competition for a logged-in participant.
 * Same ranking rules as the /leaderboard page: only QUALIFIED accounts with
 * fresh MT5 data are ranked, ordered by return from the verified starting equity.
 * Other participants' balance, equity and profit are intentionally NOT returned.
 */
export async function getLeaderboard(viewerId: string) {
  const competition = await db.competition.findFirst({
    where: { status: "ACTIVE" },
    orderBy: { startAt: "asc" },
    select: { id: true, name: true, endAt: true },
  });
  if (!competition) return { competition: null, rows: [] as LeaderboardRow[] };

  const entries = await db.competitionParticipant.findMany({
    where: { competitionId: competition.id, status: "REGISTERED", qualification: "QUALIFIED" },
    include: { user: { include: { account: true } } },
  });

  const now = new Date();
  const rows: LeaderboardRow[] = entries
    .filter(
      (p) =>
        p.user.account?.status === "CONNECTED" &&
        isFresh(p.user.account.lastSyncAt, now) &&
        p.startingEquity &&
        p.startingEquity > 0
    )
    .map((p) => ({
      userId: p.userId,
      name: p.user.name,
      returnPct: ((p.user.account!.equity - p.startingEquity!) / p.startingEquity!) * 100,
    }))
    .sort((a, b) => b.returnPct - a.returnPct)
    .map((r, i) => ({
      rank: i + 1,
      name: r.name,
      returnPct: r.returnPct,
      prize: i < PRIZES_USD.length ? PRIZES_USD[i] : null,
      isMe: r.userId === viewerId,
    }));

  return {
    competition: { name: competition.name, endAt: competition.endAt?.toISOString() ?? null },
    rows,
  };
}
