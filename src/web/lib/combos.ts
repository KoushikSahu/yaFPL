import { MAX_PER_CLUB, type Player, type Pos } from "./types";

export type Combo = { picks: Player[]; cost: number; meta: number };

const POOL = 14;
const TOP = 5;
export const MAX_SLOTS_FOR_SEARCH = 6;
const EPS = 1e-9;

// Best affordable sets of players for the empty slots `need`, each slot one position.
// `squad` counts toward the 3-per-club limit and is excluded from the pool.
// With more than 6 empty slots, returns the best single player per needed position instead.
export function computeCombos(players: Player[], squad: Player[], need: Pos[], budget: number): Combo[] {
  if (need.length === 0) return [];
  const inSquad = new Set(squad.map((p) => p.id));
  const clubs = new Map<string, number>();
  for (const p of squad) clubs.set(p.club, (clubs.get(p.club) ?? 0) + 1);

  const pools = new Map<Pos, Player[]>();
  for (const pos of need) {
    if (pools.has(pos)) continue;
    pools.set(
      pos,
      players
        .filter((p) => p.pos === pos && !inSquad.has(p.id) && p.price <= budget + EPS && (clubs.get(p.club) ?? 0) < MAX_PER_CLUB)
        .sort((a, b) => b.meta - a.meta)
        .slice(0, POOL),
    );
  }

  if (need.length > MAX_SLOTS_FOR_SEARCH) {
    return [...pools.values()].flatMap((pool) => (pool[0] ? [{ picks: [pool[0]], cost: pool[0].price, meta: pool[0].meta }] : []));
  }

  const maxRem = Array<number>(need.length + 1).fill(0);
  for (let i = need.length - 1; i >= 0; i--) maxRem[i] = maxRem[i + 1] + (pools.get(need[i])?.[0]?.meta ?? 0);
  const top: Combo[] = [];
  const chosen: Player[] = [];
  const dfs = (i: number, start: number, cost: number, meta: number) => {
    if (cost > budget + EPS) return;
    if (i === need.length) {
      if (top.length === TOP && meta <= top[TOP - 1].meta) return;
      let k = top.length;
      while (k > 0 && top[k - 1].meta < meta) k--;
      top.splice(k, 0, { picks: chosen.slice(), cost, meta });
      if (top.length > TOP) top.pop();
      return;
    }
    if (top.length === TOP && meta + maxRem[i] <= top[TOP - 1].meta - EPS) return;
    const pool = pools.get(need[i])!;
    // Same position as the previous slot: only later indices, so each set appears once.
    const j0 = i > 0 && need[i] === need[i - 1] ? start : 0;
    for (let j = j0; j < pool.length; j++) {
      const p = pool[j];
      const count = (clubs.get(p.club) ?? 0) + 1;
      if (count > MAX_PER_CLUB) continue;
      clubs.set(p.club, count);
      chosen.push(p);
      dfs(i + 1, j + 1, cost + p.price, meta + p.meta);
      chosen.pop();
      clubs.set(p.club, count - 1);
    }
  };
  dfs(0, 0, 0, 0);
  return top;
}

export type CombosBadge = { label: string; tone: "ready" | "muted" };

export function combosBadge(
  needCount: number,
  combosCount: number,
  transfersCount: number,
): CombosBadge | null {
  if (needCount === 0) {
    return transfersCount > 0
      ? { label: `${transfersCount} swap${transfersCount === 1 ? "" : "s"}`, tone: "ready" }
      : null;
  }
  if (needCount <= MAX_SLOTS_FOR_SEARCH) {
    return combosCount > 0 ? { label: String(combosCount), tone: "ready" } : null;
  }
  return combosCount > 0 ? { label: "Picks", tone: "muted" } : null;
}

export type Transfer = { out: Player; in: Player; gain: number };

// Full squad: like-for-like swaps ranked by Meta gain, top 5, each player out or in at most once.
export function computeTransfers(players: Player[], squad: Player[], budget: number): Transfer[] {
  const inSquad = new Set(squad.map((p) => p.id));
  const clubs = new Map<string, number>();
  for (const p of squad) clubs.set(p.club, (clubs.get(p.club) ?? 0) + 1);
  const all: Transfer[] = [];
  for (const out of squad) {
    // Only the best 5 incoming players per outgoing player can ever be selected: at most 4
    // earlier transfers can block their incoming players before a 6th would be reached.
    const best: Player[] = [];
    for (const p of players) {
      if (p.pos !== out.pos || inSquad.has(p.id) || p.meta <= out.meta || p.price > budget + out.price + EPS) continue;
      if ((clubs.get(p.club) ?? 0) - (p.club === out.club ? 1 : 0) >= MAX_PER_CLUB) continue;
      let k = best.length;
      while (k > 0 && best[k - 1].meta < p.meta) k--;
      if (k >= TOP) continue;
      best.splice(k, 0, p);
      if (best.length > TOP) best.pop();
    }
    for (const p of best) all.push({ out, in: p, gain: p.meta - out.meta });
  }
  all.sort((a, b) => b.gain - a.gain);
  const usedOut = new Set<number>();
  const usedIn = new Set<number>();
  const top: Transfer[] = [];
  for (const t of all) {
    if (usedOut.has(t.out.id) || usedIn.has(t.in.id)) continue;
    usedOut.add(t.out.id);
    usedIn.add(t.in.id);
    top.push(t);
    if (top.length === TOP) break;
  }
  return top;
}
