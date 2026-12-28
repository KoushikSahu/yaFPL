import { MAX_PER_CLUB, POSITIONS, type Player, type Pos } from "@/lib/types";
import { BUDGET, type Entry, MAX_XI, QUOTA, type Row, XI_MIN, countPos, missingSlots, spentOf, starters, xpAt } from "./state";

const EPS = 1e-9;
const TOP_XP = 8;
const TOP_VALUE = 3;
const CHEAP_BUFFER = 4;
const NODE_LIMIT = 4_000;
const TOTAL_NODE_LIMIT = 15_000;

type Formation = readonly [number, number, number, number];
type Cand = { p: Player; xp: number; cost: number; posIdx: number; clubIdx: number };

const POS_COUNT = POSITIONS.length;
const POS_INDEX: Record<Pos, number> = { GKP: 0, DEF: 1, MID: 2, FWD: 3 };
const QUOTA_ARR = [QUOTA.GKP, QUOTA.DEF, QUOTA.MID, QUOTA.FWD] as const;
const FORMATIONS: Formation[] = (() => {
  const out: Formation[] = [];
  for (let d = XI_MIN.DEF; d <= QUOTA.DEF; d++) {
    for (let m = XI_MIN.MID; m <= QUOTA.MID; m++) {
      const f = MAX_XI - XI_MIN.GKP - d - m;
      if (f >= XI_MIN.FWD && f <= QUOTA.FWD) out.push([XI_MIN.GKP, d, m, f]);
    }
  }
  return out;
})();

const costTenths = (price: number) => Math.max(0, Math.floor(price * 10 + 1e-6));

function cmpCand(a: Cand, b: Cand): number {
  if (Math.abs(b.xp - a.xp) > EPS) return b.xp - a.xp;
  if (Math.abs(b.p.meta - a.p.meta) > EPS) return b.p.meta - a.p.meta;
  const dm = (b.p.minutes ?? 0) - (a.p.minutes ?? 0);
  if (dm !== 0) return dm;
  return a.p.id - b.p.id;
}

function cmpCheap(a: Cand, b: Cand): number {
  if (Math.abs(a.p.price - b.p.price) > EPS) return a.p.price - b.p.price;
  return cmpCand(a, b);
}

function prefixXp(list: readonly Cand[]): number[] {
  const pref = [0];
  for (let i = 0; i < list.length; i++) pref.push(pref[i] + list[i].xp);
  return pref;
}

function score15(byPos: readonly Cand[][]): { total: number; formation: Formation } {
  const [gkps, defs, mids, fwds] = byPos;
  const capXp = Math.max(gkps[0].xp, defs[0].xp, mids[0].xp, fwds[0].xp);
  const gkpXp = gkps[0].xp;
  const defPref = prefixXp(defs);
  const midPref = prefixXp(mids);
  const fwdPref = prefixXp(fwds);

  let bestTotal = -Infinity;
  let bestF: Formation = FORMATIONS[0];
  for (const f of FORMATIONS) {
    const [, defCount, midCount, fwdCount] = f;
    const total = gkpXp + defPref[defCount] + midPref[midCount] + fwdPref[fwdCount] + capXp;
    if (total > bestTotal + EPS) {
      bestTotal = total;
      bestF = f;
    }
  }
  return { total: bestTotal, formation: bestF };
}

function buildLineup(byPos: readonly Cand[][]): { entries: Entry[]; captain: number; vice: number; total: number } {
  const { total, formation } = score15(byPos);
  const xi: Cand[] = [];
  const benchOut: Cand[] = [];

  for (let pi = 0; pi < POS_COUNT; pi++) {
    const cut = formation[pi];
    for (let i = 0; i < byPos[pi].length; i++) {
      if (i < cut) xi.push(byPos[pi][i]);
      else if (pi !== POS_INDEX.GKP) benchOut.push(byPos[pi][i]);
    }
  }

  const leaders = xi.slice().sort(cmpCand);
  benchOut.sort(cmpCand);

  const entries: Entry[] = [
    ...xi.map((c): Entry => ({ id: c.p.id, role: "S" })),
    { id: byPos[POS_INDEX.GKP][1].p.id, role: "B" },
    ...benchOut.map((c): Entry => ({ id: c.p.id, role: "B" })),
  ];
  return { entries, captain: leaders[0].p.id, vice: leaders[1].p.id, total };
}

function isSameLineup(
  rows: Row[],
  captain: number | null,
  vice: number | null,
  entries: Entry[],
  nextCap: number,
  nextVice: number,
): boolean {
  if (captain !== nextCap || vice !== nextVice) return false;
  const curStarters = new Set(starters(rows).map((r) => r.p.id));
  const nextStarters = entries.filter((e) => e.role === "S");
  if (curStarters.size !== nextStarters.length) return false;
  for (const e of nextStarters) if (!curStarters.has(e.id)) return false;

  const curBench = rows
    .filter((r) => r.role === "B")
    .map((r) => r.p)
    .sort((a, b) => Number(a.pos !== "GKP") - Number(b.pos !== "GKP"))
    .map((p) => p.id);
  const nextBench = entries.filter((e) => e.role === "B").map((e) => e.id);
  return curBench.length === nextBench.length && curBench.every((id, i) => id === nextBench[i]);
}

function buildStarterPool(eligible: Cand[], cheap: Cand[], needCount: number): Cand[] {
  const seen = new Set<number>();
  const out: Cand[] = [];
  const add = (c: Cand) => {
    if (seen.has(c.p.id)) return;
    seen.add(c.p.id);
    out.push(c);
  };

  for (let i = 0; i < Math.min(TOP_XP, eligible.length); i++) add(eligible[i]);

  const byValue = eligible.slice().sort((a, b) => {
    const va = a.xp / Math.max(a.p.price, 0.1);
    const vb = b.xp / Math.max(b.p.price, 0.1);
    if (Math.abs(vb - va) > EPS) return vb - va;
    return cmpCand(a, b);
  });
  for (let i = 0; i < Math.min(TOP_VALUE, byValue.length); i++) add(byValue[i]);

  // Include enough cheap club-diverse fillers so tight-budget feasible squads stay reachable.
  const cheapTarget = needCount + CHEAP_BUFFER;
  const clubSeen = new Map<number, number>();
  let cheapAdded = 0;
  for (let i = 0; i < cheap.length && cheapAdded < cheapTarget; i++) {
    const c = cheap[i];
    const n = clubSeen.get(c.clubIdx) ?? 0;
    if (n >= MAX_PER_CLUB) continue;
    clubSeen.set(c.clubIdx, n + 1);
    add(c);
    cheapAdded++;
  }

  out.sort(cmpCand);
  return out;
}

// Fast cheapest legal completion over the full cheap pools to seed bestByPos and prove feasibility.
function findFeasibleSeed(
  existingByPos: Cand[][],
  cheapPool: Cand[][],
  needPos: number[],
  clubCounts: Int8Array,
  remFloatBudget: number,
): Cand[][] | null {
  const slots: number[] = [];
  for (let pi = 0; pi < POS_COUNT; pi++) for (let i = 0; i < needPos[pi]; i++) slots.push(pi);
  const N = slots.length;
  const minRem = new Float64Array(N + 1);
  for (let i = N - 1; i >= 0; i--) minRem[i] = minRem[i + 1] + (cheapPool[slots[i]][0]?.p.price ?? Infinity);
  if (minRem[0] > remFloatBudget + EPS) return null;

  const picked: Cand[] = [];
  let nodes = 0;
  const dfs = (s: number, start: number, rem: number): boolean => {
    if (s === N) return true;
    if (minRem[s] > rem + EPS || nodes >= 5_000) return false;
    nodes++;
    const pi = slots[s];
    const pool = cheapPool[pi];
    const j0 = s > 0 && slots[s] === slots[s - 1] ? start : 0;
    const nextMin = minRem[s + 1];
    for (let j = j0; j < pool.length; j++) {
      const c = pool[j];
      if (c.p.price + nextMin > rem + EPS) break;
      if (clubCounts[c.clubIdx] >= MAX_PER_CLUB) continue;
      clubCounts[c.clubIdx]++;
      picked.push(c);
      if (dfs(s + 1, j + 1, rem - c.p.price)) {
        clubCounts[c.clubIdx]--;
        return true;
      }
      picked.pop();
      clubCounts[c.clubIdx]--;
    }
    return false;
  };

  if (!dfs(0, 0, remFloatBudget)) return null;
  const out: Cand[][] = [
    existingByPos[0].slice(),
    existingByPos[1].slice(),
    existingByPos[2].slice(),
    existingByPos[3].slice(),
  ];
  for (let i = 0; i < picked.length; i++) out[picked[i].posIdx].push(picked[i]);
  for (let pi = 0; pi < POS_COUNT; pi++) out[pi].sort(cmpCand);
  return out;
}

export type OptimizeInput = {
  players: Player[];
  rows: Row[];
  budget?: number;
  gi: number;
  captain?: number | null;
  vice?: number | null;
};

export type OptimizeResult =
  | { ok: true; entries: Entry[]; captain: number; vice: number; added: number; total: number; changed: boolean }
  | { ok: false; error: string };

export function optimizeGw({ players, rows, budget = BUDGET, gi, captain = null, vice = null }: OptimizeInput): OptimizeResult {
  const existing = rows.map((r) => r.p);
  const need = missingSlots(existing);

  const clubMap = new Map<string, number>();
  const clubOf = (club: string) => {
    let id = clubMap.get(club);
    if (id === undefined) {
      id = clubMap.size;
      clubMap.set(club, id);
    }
    return id;
  };
  const toCand = (p: Player): Cand => ({
    p,
    xp: xpAt(p, gi),
    cost: costTenths(p.price),
    posIdx: POS_INDEX[p.pos],
    clubIdx: clubOf(p.club),
  });

  // Complete squad: optimize XI, captain, vice and bench order from the existing 15 only.
  if (need.length === 0) {
    if (POSITIONS.some((pos) => countPos(existing, pos) !== QUOTA[pos])) {
      return { ok: false, error: "invalid_squad" };
    }
    const byPos: Cand[][] = [[], [], [], []];
    for (const p of existing) byPos[POS_INDEX[p.pos]].push(toCand(p));
    for (const group of byPos) group.sort(cmpCand);
    const lineup = buildLineup(byPos);
    const changed = !isSameLineup(rows, captain, vice, lineup.entries, lineup.captain, lineup.vice);
    return { ok: true, ...lineup, added: 0, changed };
  }

  // Incomplete squad: validate existing constraints before filling missing quota slots.
  if (POSITIONS.some((pos) => countPos(existing, pos) > QUOTA[pos])) {
    return { ok: false, error: "invalid_squad" };
  }
  const existingSpent = spentOf(existing);
  if (existingSpent > budget + EPS) {
    return { ok: false, error: "over_budget" };
  }

  const existingByPos: Cand[][] = [[], [], [], []];
  const inSquad = new Set<number>();
  for (const p of existing) {
    const c = toCand(p);
    existingByPos[c.posIdx].push(c);
    inSquad.add(p.id);
  }
  for (const group of existingByPos) group.sort(cmpCand);

  // Register all player clubs upfront so Int8Array covers every candidate.
  const allEligible: Cand[][] = [[], [], [], []];
  for (const p of players) {
    if (inSquad.has(p.id)) continue;
    allEligible[POS_INDEX[p.pos]].push(toCand(p));
  }

  const clubCounts = new Int8Array(clubMap.size);
  for (let pi = 0; pi < POS_COUNT; pi++) {
    for (const c of existingByPos[pi]) {
      clubCounts[c.clubIdx]++;
      if (clubCounts[c.clubIdx] > MAX_PER_CLUB) return { ok: false, error: "over_club_limit" };
    }
  }

  const needPos = [0, 0, 0, 0];
  const cheapPool: Cand[][] = [[], [], [], []];
  const starterPool: Cand[][] = [[], [], [], []];
  for (let pi = 0; pi < POS_COUNT; pi++) {
    needPos[pi] = QUOTA_ARR[pi] - existingByPos[pi].length;
    if (needPos[pi] === 0) continue;
    const avail = allEligible[pi].filter((c) => clubCounts[c.clubIdx] < MAX_PER_CLUB);
    if (avail.length < needPos[pi]) return { ok: false, error: "no_legal_squad" };
    avail.sort(cmpCand);
    const cheapAll = avail.slice().sort(cmpCheap);
    const cheap: Cand[] = [];
    const perClub = new Map<number, number>();
    for (let i = 0; i < cheapAll.length && cheap.length < 18; i++) {
      const c = cheapAll[i];
      const n = perClub.get(c.clubIdx) ?? 0;
      if (n >= MAX_PER_CLUB) continue;
      perClub.set(c.clubIdx, n + 1);
      cheap.push(c);
    }
    cheapPool[pi] = cheap;
    starterPool[pi] = buildStarterPool(avail, cheap, needPos[pi]);
  }

  const remBudgetTenths = Math.floor((budget - existingSpent) * 10 + 1e-6);
  if (remBudgetTenths < 0) return { ok: false, error: "over_budget" };

  let maxPossibleStarterCost = 0;
  for (let pi = 0; pi < POS_COUNT; pi++) {
    if (needPos[pi] === 0) continue;
    const byCostDesc = starterPool[pi].map((c) => c.cost).sort((a, b) => b - a);
    for (let i = 0; i < Math.min(needPos[pi], byCostDesc.length); i++) maxPossibleStarterCost += byCostDesc[i];
  }
  const dpBudget = Math.min(remBudgetTenths, maxPossibleStarterCost);

  // Per-position exact 0/1 DP: posDP[pi][c][b] = max xP of picking c distinct candidates from starterPool[pi] with cost <= b.
  const posDP: Float64Array[][] = [[], [], [], []];
  const posMinCost: number[][] = [[], [], [], []];
  const posMaxXp = [0, 0, 0, 0];
  const minBenchCost: number[][] = [[], [], [], []];

  for (let pi = 0; pi < POS_COUNT; pi++) {
    const maxC = needPos[pi];
    const dp: Float64Array[] = Array.from({ length: maxC + 1 }, () => new Float64Array(dpBudget + 1).fill(-Infinity));
    dp[0].fill(0);
    const pool = starterPool[pi];
    posMaxXp[pi] = pool.length > 0 ? pool[0].xp : 0;

    for (let j = 0; j < pool.length; j++) {
      const c = pool[j];
      const cost = c.cost;
      const xp = c.xp;
      const cHi = Math.min(j + 1, maxC);
      for (let cnt = cHi; cnt >= 1; cnt--) {
        const cur = dp[cnt];
        const prev = dp[cnt - 1];
        for (let b = dpBudget; b >= cost; b--) {
          const v = prev[b - cost] + xp;
          if (v > cur[b]) cur[b] = v;
        }
      }
    }
    posDP[pi] = dp;

    const costsAsc = pool.map((c) => c.cost).sort((a, b) => a - b);
    const mins = [0];
    for (let i = 0; i < maxC; i++) mins.push(mins[i] + (costsAsc[i] ?? Infinity));
    posMinCost[pi] = mins;

    const bMins = [0];
    for (let i = 0; i < maxC; i++) bMins.push(bMins[i] + (cheapPool[pi][i]?.cost ?? Infinity));
    minBenchCost[pi] = bMins;
  }

  type Task = {
    k: [number, number, number, number];
    benchNeed: [number, number, number, number];
    minBench: number;
    existingStarterXp: number;
    existingMaxXp: number;
    ubXp: number;
  };
  const tasks: Task[] = [];

  for (const f of FORMATIONS) {
    const lo = POSITIONS.map((_, pi) => Math.max(0, f[pi] - existingByPos[pi].length));
    const hi = POSITIONS.map((_, pi) => Math.min(needPos[pi], f[pi]));
    for (let k0 = lo[0]; k0 <= hi[0]; k0++) {
      for (let k1 = lo[1]; k1 <= hi[1]; k1++) {
        for (let k2 = lo[2]; k2 <= hi[2]; k2++) {
          for (let k3 = lo[3]; k3 <= hi[3]; k3++) {
            const k: [number, number, number, number] = [k0, k1, k2, k3];
            const benchNeed: [number, number, number, number] = [
              needPos[0] - k0,
              needPos[1] - k1,
              needPos[2] - k2,
              needPos[3] - k3,
            ];
            const minBench =
              minBenchCost[0][benchNeed[0]] +
              minBenchCost[1][benchNeed[1]] +
              minBenchCost[2][benchNeed[2]] +
              minBenchCost[3][benchNeed[3]];
            const minStarter =
              posMinCost[0][k0] + posMinCost[1][k1] + posMinCost[2][k2] + posMinCost[3][k3];
            if (minBench + minStarter > remBudgetTenths) continue;
            const sBudget = Math.min(remBudgetTenths - minBench, dpBudget);
            let existingStarterXp = 0;
            let existingMaxXp = 0;
            let remSingleMax = 0;
            let posUbSum = 0;
            let feasible = true;
            for (let pi = 0; pi < POS_COUNT; pi++) {
              const exCount = f[pi] - k[pi];
              for (let i = 0; i < exCount; i++) {
                const xp = existingByPos[pi][i].xp;
                existingStarterXp += xp;
                if (xp > existingMaxXp) existingMaxXp = xp;
              }
              if (k[pi] > 0 && posMaxXp[pi] > remSingleMax) remSingleMax = posMaxXp[pi];
              const maxBForPos = Math.min(sBudget - (minStarter - posMinCost[pi][k[pi]]), dpBudget);
              const v = maxBForPos >= 0 ? posDP[pi][k[pi]][maxBForPos] : -Infinity;
              if (!Number.isFinite(v)) {
                feasible = false;
                break;
              }
              posUbSum += v;
            }
            if (!feasible) continue;
            const ubXp = existingStarterXp + posUbSum + Math.max(existingMaxXp, remSingleMax);
            tasks.push({ k, benchNeed, minBench, existingStarterXp, existingMaxXp, ubXp });
          }
        }
      }
    }
  }

  tasks.sort((a, b) => b.ubXp - a.ubXp);

  const seed = findFeasibleSeed(existingByPos, cheapPool, needPos, clubCounts, budget - existingSpent);
  let bestByPos: Cand[][] | null = seed;
  let bestTotal = seed ? score15(seed).total : -Infinity;
  const pickedStarters: Cand[] = [];
  const pickedBench: Cand[] = [];
  const pickedIds = new Set<number>();
  let totalNodes = 0;

  for (const task of tasks) {
    if (bestByPos !== null && task.ubXp <= bestTotal + EPS) break;
    if (totalNodes >= TOTAL_NODE_LIMIT) break;

    const slots: number[] = [];
    const benchSlots: number[] = [];
    for (let pi = 0; pi < POS_COUNT; pi++) {
      for (let i = 0; i < task.k[pi]; i++) slots.push(pi);
      for (let i = 0; i < task.benchNeed[pi]; i++) benchSlots.push(pi);
    }
    const M = slots.length;
    const sBudget = Math.min(remBudgetTenths - task.minBench, dpBudget);

    // Exact distinct-player 0/1 backward DP: remUB[s][b] = max xP for starter slots s..M-1 with cost <= b.
    const remUB: Float64Array[] = new Array(M + 1);
    remUB[M] = new Float64Array(sBudget + 1);
    let tail = remUB[M];
    let slotEnd = M;
    for (let pi = POS_COUNT - 1; pi >= 0; pi--) {
      const cnt = task.k[pi];
      if (cnt === 0) continue;
      const pool = starterPool[pi];
      const dp: Float64Array[] = new Array(cnt + 1);
      dp[0] = tail;
      for (let c = 1; c <= cnt; c++) dp[c] = new Float64Array(sBudget + 1).fill(-Infinity);
      for (let j = 0; j < pool.length; j++) {
        const cand = pool[j];
        const cost = cand.cost;
        const xp = cand.xp;
        const cHi = Math.min(j + 1, cnt);
        for (let c = cHi; c >= 1; c--) {
          const cur = dp[c];
          const prev = dp[c - 1];
          for (let b = sBudget; b >= cost; b--) {
            const v = prev[b - cost] + xp;
            if (v > cur[b]) cur[b] = v;
          }
        }
      }
      for (let c = 1; c <= cnt; c++) remUB[slotEnd - c] = dp[c];
      tail = dp[cnt];
      slotEnd -= cnt;
    }

    const remMinCost = new Int32Array(M + 1);
    const remMaxXp = new Float64Array(M + 1);
    for (let s = M - 1; s >= 0; s--) {
      const pi = slots[s];
      const pool = starterPool[pi];
      let minC = Infinity;
      for (let j = 0; j < pool.length; j++) if (pool[j].cost < minC) minC = pool[j].cost;
      remMinCost[s] = remMinCost[s + 1] + minC;
      remMaxXp[s] = Math.max(remMaxXp[s + 1], posMaxXp[pi]);
    }

    const benchMinRem = new Float64Array(benchSlots.length + 1);
    for (let bi = benchSlots.length - 1; bi >= 0; bi--) {
      benchMinRem[bi] = benchMinRem[bi + 1] + (cheapPool[benchSlots[bi]][0]?.p.price ?? Infinity);
    }
    let benchNodes = 0;
    const fillBench = (bi: number, start: number, remFloat: number): boolean => {
      if (bi === benchSlots.length) return true;
      if (benchMinRem[bi] > remFloat + EPS || benchNodes >= 200) return false;
      benchNodes++;
      const pi = benchSlots[bi];
      const pool = cheapPool[pi];
      const j0 = bi > 0 && benchSlots[bi] === benchSlots[bi - 1] ? start : 0;
      const nextMin = benchMinRem[bi + 1];
      for (let j = j0; j < pool.length; j++) {
        const c = pool[j];
        if (c.p.price + nextMin > remFloat + EPS) break;
        if (pickedIds.has(c.p.id) || clubCounts[c.clubIdx] >= MAX_PER_CLUB) continue;
        clubCounts[c.clubIdx]++;
        pickedIds.add(c.p.id);
        pickedBench.push(c);
        if (fillBench(bi + 1, j + 1, remFloat - c.p.price)) {
          clubCounts[c.clubIdx]--;
          pickedIds.delete(c.p.id);
          return true;
        }
        pickedBench.pop();
        pickedIds.delete(c.p.id);
        clubCounts[c.clubIdx]--;
      }
      return false;
    };

    let nodes = 0;
    const dfs = (s: number, start: number, remB: number, spentFloat: number, curXp: number, curMaxXp: number) => {
      if (nodes >= NODE_LIMIT || totalNodes >= TOTAL_NODE_LIMIT) return;
      nodes++;
      totalNodes++;

      if (s === M) {
        pickedBench.length = 0;
        benchNodes = 0;
        const remFloat = budget - existingSpent - spentFloat;
        if (remFloat < benchMinRem[0] - EPS) return;
        if (!fillBench(0, 0, remFloat)) return;

        const candByPos: Cand[][] = [
          existingByPos[0].slice(),
          existingByPos[1].slice(),
          existingByPos[2].slice(),
          existingByPos[3].slice(),
        ];
        for (let i = 0; i < pickedStarters.length; i++) candByPos[pickedStarters[i].posIdx].push(pickedStarters[i]);
        for (let i = 0; i < pickedBench.length; i++) candByPos[pickedBench[i].posIdx].push(pickedBench[i]);
        for (let pi = 0; pi < POS_COUNT; pi++) candByPos[pi].sort(cmpCand);

        const { total } = score15(candByPos);
        if (total > bestTotal + EPS) {
          bestTotal = total;
          bestByPos = candByPos;
        }
        return;
      }

      const availForStarters = remB - task.minBench;
      if (availForStarters < remMinCost[s]) return;
      const ub = remUB[s][Math.min(availForStarters, sBudget)];
      if (!Number.isFinite(ub)) return;
      if (bestByPos !== null && curXp + ub + Math.max(curMaxXp, remMaxXp[s]) <= bestTotal + EPS) return;

      const pi = slots[s];
      const pool = starterPool[pi];
      const j0 = s > 0 && slots[s] === slots[s - 1] ? start : 0;
      const nextMinCost = remMinCost[s + 1];

      for (let j = j0; j < pool.length; j++) {
        const c = pool[j];
        if (availForStarters - c.cost < nextMinCost) continue;
        if (clubCounts[c.clubIdx] >= MAX_PER_CLUB) continue;
        clubCounts[c.clubIdx]++;
        pickedIds.add(c.p.id);
        pickedStarters.push(c);
        dfs(s + 1, j + 1, remB - c.cost, spentFloat + c.p.price, curXp + c.xp, c.xp > curMaxXp ? c.xp : curMaxXp);
        pickedStarters.pop();
        pickedIds.delete(c.p.id);
        clubCounts[c.clubIdx]--;
        if (nodes >= NODE_LIMIT || totalNodes >= TOTAL_NODE_LIMIT) return;
      }
    };

    dfs(0, 0, remBudgetTenths, 0, task.existingStarterXp, task.existingMaxXp);
  }

  if (!bestByPos) return { ok: false, error: "no_legal_squad" };
  const lineup = buildLineup(bestByPos);
  return { ok: true, ...lineup, added: need.length, changed: true };
}
