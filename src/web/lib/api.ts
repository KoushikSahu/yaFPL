import type { Bundle, Landing, Stats } from "./types";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${process.env.API_URL ?? "http://127.0.0.1:8080"}${path}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  return res.json();
}

export const getPlayers = () => get<Bundle>("/api/players");
export const getLanding = () => get<Landing>("/api/landing");
export const getStats = () => get<Stats>("/api/stats");
