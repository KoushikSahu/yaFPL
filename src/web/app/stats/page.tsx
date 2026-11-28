import type { Metadata } from "next";
import { StatsForNerds } from "@/components/stats/StatsForNerds";
import { getStats } from "@/lib/api";
import type { Stats } from "@/lib/types";

export const metadata: Metadata = { title: "Stats" };

export default async function StatsPage() {
  let data: Stats | null = null;
  try {
    data = await getStats();
  } catch (err) {
    console.error("getStats failed:", err);
  }
  return <StatsForNerds data={data} />;
}

export const dynamic = "force-dynamic";
