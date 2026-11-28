import type { Metadata } from "next";
import { PlayerCentre } from "@/components/players/PlayerCentre";
import { getPlayers } from "@/lib/api";
import type { Bundle, ListBundle, ListPlayer } from "@/lib/types";

export const metadata: Metadata = { title: "Player Centre" };

// The player list never reads xp/opp (My Team-only, per-gameweek arrays), so drop them before serialising to the client.
function toListBundle({ players, ...rest }: Bundle): ListBundle {
  return {
    ...rest,
    players: players.map(({ id, name, team, club, pos, price, pts, form, own, meta, fit, colour, last, next, pc }): ListPlayer => ({
      id, name, team, club, pos, price, pts, form, own, meta, fit, colour, last, next, pc,
    })),
  };
}

export default async function PlayersPage() {
  let data: ListBundle | null = null;
  try {
    data = toListBundle(await getPlayers());
  } catch (err) {
    console.error("getPlayers failed:", err);
  }
  return <PlayerCentre data={data} />;
}

export const dynamic = "force-dynamic";
