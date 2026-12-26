import type { Player } from "./types";

export type Fitness = { badge: string; news: string; bg: string; border: string; hover: string; pill: string; text: string };

const LABELS: Record<string, string> = { d: "Doubtful", i: "Injured", s: "Suspended", u: "Unavailable" };

const AMBER = {
  bg: "bg-[#fff8e6]",
  border: "border-[#e0b04a]",
  hover: "hover:border-[#c9952c]",
  pill: "text-[#8a5a00] border-[#e0b04a] bg-white",
  text: "text-[#8a5a00]",
};

const RED = {
  bg: "bg-[#fdf1f1]",
  border: "border-[#d98b8b]",
  hover: "hover:border-[#c57373]",
  pill: "text-[#a33b3b] border-[rgba(163,59,59,0.3)] bg-white",
  text: "text-[#a33b3b]",
};

export function fitnessOf(p: Pick<Player, "status" | "chance" | "news">): Fitness | null {
  if (p.status === "a") return null;
  const label = LABELS[p.status] ?? "Unfit";
  const badge = `${label}${p.chance !== null ? ` · ${p.chance}%` : ""}`;
  return { badge, news: p.news.trim(), ...(p.status === "d" ? AMBER : RED) };
}
