import type { Metadata } from "next";
import { MyTeam } from "@/components/my-team/MyTeam";
import { getPlayers } from "@/lib/api";
import type { Bundle } from "@/lib/types";

export const metadata: Metadata = { title: "My Team" };

export default async function MyTeamPage() {
  let data: Bundle | null;
  try {
    data = await getPlayers();
  } catch {
    data = null;
  }
  return <MyTeam data={data} />;
}

export const dynamic = "force-dynamic";
