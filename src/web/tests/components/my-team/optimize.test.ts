import { describe, expect, test } from "bun:test";
import { optimizeGw } from "@/components/my-team/optimize";
import { type Role, type Row, QUOTA, countPos, initialState, makeReducer, spentOf, xiIssues } from "@/components/my-team/state";
import { MAX_PER_CLUB, POSITIONS, type Player, type Pos } from "@/lib/types";

const mk = (
  id: number,
  pos: Pos,
  club: string,
  price: number,
  xp: number[],
  meta = 5,
  minutes = 900,
): Player => ({
  id,
  name: `P${id}`,
  team: club,
  club,
  pos,
  price,
  pts: 0,
  minutes,
  form: 0,
  own: 0,
  meta,
  status: "a",
  chance: null,
  news: "",
  colour: "#000",
  last: [],
  next: [],
  pc: { dir: 0, net: "0", pct: 0 },
  xp,
  opp: xp.map(() => "OPP"),
});

function buildLeague(): Player[] {
  const clubs = ["ARS", "AVL", "BHA", "BOU", "BRE", "CHE", "CRY", "EVE", "FUL", "LIV", "MCI", "MUN", "NEW", "NFO", "TOT", "WHU", "WOL", "IPS", "LEI", "SOU"];
  const ps: Player[] = [];
  let id = 1;
  // GKPs: some premium, some cheap fillers
  for (let i = 0; i < 12; i++) {
    ps.push(mk(id++, "GKP", clubs[i % clubs.length], i < 4 ? 5.5 - i * 0.2 : 4.0, [i < 4 ? 5.5 - i * 0.4 : 1.0, 3.0]));
  }
  // DEFs
  for (let i = 0; i < 20; i++) {
    ps.push(mk(id++, "DEF", clubs[i % clubs.length], i < 6 ? 6.5 - i * 0.3 : 4.0, [i < 6 ? 6.2 - i * 0.4 : 1.2, 3.0]));
  }
  // MIDs
  for (let i = 0; i < 20; i++) {
    ps.push(mk(id++, "MID", clubs[i % clubs.length], i < 6 ? 12.0 - i * 1.0 : 4.5, [i < 6 ? 9.5 - i * 0.7 : 1.5, 4.0]));
  }
  // FWDs
  for (let i = 0; i < 15; i++) {
    ps.push(mk(id++, "FWD", clubs[i % clubs.length], i < 5 ? 14.0 - i * 1.5 : 4.5, [i < 5 ? 10.5 - i * 1.0 : 1.5, 4.5]));
  }
  return ps;
}

function assertValidSquad(entries: { id: number; role: Role }[], byId: Map<number, Player>, budget?: number) {
  expect(entries).toHaveLength(15);
  const ps = entries.map((e) => byId.get(e.id)!);
  expect(new Set(ps.map((p) => p.id)).size).toBe(15);
  for (const pos of POSITIONS) expect(countPos(ps, pos)).toBe(QUOTA[pos]);

  const xi = entries.filter((e) => e.role === "S").map((e) => byId.get(e.id)!);
  const bench = entries.filter((e) => e.role === "B").map((e) => byId.get(e.id)!);
  expect(xi).toHaveLength(11);
  expect(bench).toHaveLength(4);
  expect(xiIssues(xi)).toEqual([]);
  expect(bench[0].pos).toBe("GKP");

  if (budget !== undefined) {
    expect(spentOf(ps)).toBeLessThanOrEqual(budget + 1e-9);
    const clubs = new Map<string, number>();
    for (const p of ps) clubs.set(p.club, (clubs.get(p.club) ?? 0) + 1);
    for (const n of clubs.values()) expect(n).toBeLessThanOrEqual(MAX_PER_CLUB);
  }
}

describe("optimizeGw", () => {
  test("complete squad promotes best bench player, sets C/V, orders bench keeper first, and detects already optimal", () => {
    const squad: Player[] = [
      mk(1, "GKP", "C1", 5.0, [4.5]),
      mk(2, "GKP", "C2", 4.0, [2.0]),
      mk(3, "DEF", "C3", 6.0, [5.5]),
      mk(4, "DEF", "C4", 5.5, [5.0]),
      mk(5, "DEF", "C5", 5.0, [4.5]),
      mk(6, "DEF", "C6", 4.5, [2.5]),
      mk(7, "DEF", "C7", 4.0, [1.5]),
      mk(8, "MID", "C8", 12.0, [9.0]), // best player, currently benched!
      mk(9, "MID", "C9", 9.0, [7.5]),
      mk(10, "MID", "C10", 8.0, [6.5]),
      mk(11, "MID", "C11", 7.0, [6.0]),
      mk(12, "MID", "C12", 5.0, [3.0]),
      mk(13, "FWD", "C13", 10.0, [8.0]),
      mk(14, "FWD", "C14", 8.0, [6.2]),
      mk(15, "FWD", "C15", 5.0, [2.0]),
    ];
    // Suboptimal initial lineup: id 8 on bench, id 1 (GKP) as captain
    const initialRows: Row[] = [
      { p: squad[0], role: "S" },
      { p: squad[2], role: "S" },
      { p: squad[3], role: "S" },
      { p: squad[4], role: "S" },
      { p: squad[5], role: "S" },
      { p: squad[8], role: "S" },
      { p: squad[9], role: "S" },
      { p: squad[10], role: "S" },
      { p: squad[11], role: "S" },
      { p: squad[12], role: "S" },
      { p: squad[13], role: "S" },
      { p: squad[1], role: "B" },
      { p: squad[6], role: "B" },
      { p: squad[7], role: "B" }, // id 8 benched
      { p: squad[14], role: "B" },
    ];
    const byId = new Map(squad.map((p) => [p.id, p]));
    const res = optimizeGw({ players: squad, rows: initialRows, budget: 100, gi: 0, captain: 1, vice: 3 });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    assertValidSquad(res.entries, byId);
    expect(res.added).toBe(0);
    expect(res.changed).toBe(true);
    expect(res.captain).toBe(8);
    expect(res.vice).toBe(13);

    // Same 15 players (membership unchanged)
    expect(res.entries.map((e) => e.id).sort((a, b) => a - b)).toEqual(squad.map((p) => p.id));

    // Bench: keeper (2) first, then outfield bench ordered by xP desc: 12 (3.0), 6 (2.5), 15 (2.0), wait - check 3-4-3 vs 3-5-2!
    // Top 1 GKP: 1 (4.5). Top 3 DEF: 3 (5.5), 4 (5.0), 5 (4.5).
    // Remaining 4 outfield slots among DEF(2.5, 1.5), MID(9.0, 7.5, 6.5, 6.0, 3.0), FWD(8.0, 6.2, 2.0):
    // 3-5-2 has MID: 9.0, 7.5, 6.5, 6.0, 3.0 (sum 32.0) + FWD: 8.0, 6.2 (sum 14.2) = 46.2
    // 3-4-3 has MID: 9.0, 7.5, 6.5, 6.0 (sum 29.0) + FWD: 8.0, 6.2, 2.0 (sum 16.2) = 45.2
    // So 3-5-2 wins! Bench outfield = 6 (2.5), 15 (2.0), 7 (1.5).
    const benchIds = res.entries.filter((e) => e.role === "B").map((e) => e.id);
    expect(benchIds).toEqual([2, 6, 15, 7]);
    expect(res.total).toBeCloseTo(4.5 + 5.5 + 5.0 + 4.5 + 9.0 + 7.5 + 6.5 + 6.0 + 3.0 + 8.0 + 6.2 + 9.0, 6);

    // Re-running on the optimized lineup reports already optimal
    const optRows: Row[] = res.entries.map((e) => ({ p: byId.get(e.id)!, role: e.role }));
    const again = optimizeGw({ players: squad, rows: optRows, budget: 100, gi: 0, captain: res.captain, vice: res.vice });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.changed).toBe(false);
  });

  test("complete over-budget and over-club squad still optimizes existing 15", () => {
    const squad: Player[] = [
      mk(1, "GKP", "ARS", 10, [5.0]),
      mk(2, "GKP", "ARS", 10, [2.0]),
      mk(3, "DEF", "ARS", 10, [6.0]),
      mk(4, "DEF", "ARS", 10, [5.0]), // 4 ARS players & £150m total!
      mk(5, "DEF", "CHE", 10, [4.0]),
      mk(6, "DEF", "CHE", 10, [3.0]),
      mk(7, "DEF", "CHE", 10, [2.0]),
      mk(8, "MID", "LIV", 10, [8.0]),
      mk(9, "MID", "LIV", 10, [7.0]),
      mk(10, "MID", "LIV", 10, [6.0]),
      mk(11, "MID", "MCI", 10, [5.0]),
      mk(12, "MID", "MCI", 10, [4.0]),
      mk(13, "FWD", "MCI", 10, [9.0]),
      mk(14, "FWD", "TOT", 10, [6.0]),
      mk(15, "FWD", "TOT", 10, [1.0]),
    ];
    const rows: Row[] = squad.map((p, i) => ({ p, role: i < 11 ? "S" : "B" }));
    const res = optimizeGw({ players: squad, rows, budget: 100, gi: 0, captain: 1, vice: 2 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.added).toBe(0);
    expect(res.captain).toBe(13);
    expect(res.vice).toBe(8);
  });

  test("incomplete squad fills only missing slots, keeps existing players, and respects budget & club limits", () => {
    const league = buildLeague();
    const byId = new Map(league.map((p) => [p.id, p]));
    // Pick 10 existing players (missing 1 GKP, 1 DEF, 2 MID, 1 FWD), including 3 ARS players so no more ARS can be added.
    const existing = [
      league.find((p) => p.pos === "GKP" && p.club === "ARS")!,
      league.find((p) => p.pos === "DEF" && p.club === "ARS")!,
      league.find((p) => p.pos === "MID" && p.club === "ARS")!,
      league.find((p) => p.pos === "DEF" && p.club === "FUL")!,
      league.find((p) => p.pos === "DEF" && p.club === "LIV")!,
      league.find((p) => p.pos === "DEF" && p.club === "MCI")!,
      league.find((p) => p.pos === "MID" && p.club === "FUL")!,
      league.find((p) => p.pos === "MID" && p.club === "LIV")!,
      league.find((p) => p.pos === "FWD" && p.club === "FUL")!,
      league.find((p) => p.pos === "FWD" && p.club === "LIV")!,
    ];
    const rows: Row[] = existing.map((p) => ({ p, role: "S" }));
    const res = optimizeGw({ players: league, rows, budget: 100, gi: 0 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.added).toBe(5);
    assertValidSquad(res.entries, byId, 100);
    const ids = new Set(res.entries.map((e) => e.id));
    for (const p of existing) expect(ids.has(p.id)).toBe(true);
  });

  test("empty squad fills all 15 legally and invests budget in starters rather than bench", () => {
    const league = buildLeague();
    const byId = new Map(league.map((p) => [p.id, p]));
    const res = optimizeGw({ players: league, rows: [], budget: 100, gi: 0 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.added).toBe(15);
    assertValidSquad(res.entries, byId, 100);
    // Bench players should be cheap fillers so starter budget is maximized
    const bench = res.entries.filter((e) => e.role === "B").map((e) => byId.get(e.id)!);
    expect(spentOf(bench)).toBeLessThanOrEqual(18);
  });

  test("error cases: over-budget, over-club, and impossible budget on incomplete squad", () => {
    const league = buildLeague();
    // 1. Existing squad over budget
    const overBudgetRows: Row[] = [
      { p: mk(901, "MID", "ARS", 60, [8]), role: "S" },
      { p: mk(902, "FWD", "CHE", 50, [8]), role: "S" },
    ];
    expect(optimizeGw({ players: league, rows: overBudgetRows, budget: 100, gi: 0 }).ok).toBe(false);

    // 2. Existing squad already has 4 players from ARS
    const overClubRows: Row[] = [
      { p: mk(911, "GKP", "ARS", 4, [3]), role: "S" },
      { p: mk(912, "DEF", "ARS", 4, [3]), role: "S" },
      { p: mk(913, "MID", "ARS", 4, [3]), role: "S" },
      { p: mk(914, "FWD", "ARS", 4, [3]), role: "S" },
    ];
    expect(optimizeGw({ players: league, rows: overClubRows, budget: 100, gi: 0 }).ok).toBe(false);

    // 3. Budget too small to legally complete an empty squad (min 15 players cost > £60m)
    expect(optimizeGw({ players: league, rows: [], budget: 40, gi: 0 }).ok).toBe(false);
  });

  test("deterministic tie-breaking: xP -> Meta -> Minutes -> lower player ID", () => {
    // 15-player squad where top starters tie on xP, testing Meta -> Minutes -> ID
    const squad: Player[] = [
      mk(1, "GKP", "C1", 5, [4.0], 5, 900),
      mk(2, "GKP", "C2", 4, [2.0], 4, 900),
      mk(3, "DEF", "C3", 5, [5.0], 5, 900),
      mk(4, "DEF", "C4", 5, [5.0], 5, 900),
      mk(5, "DEF", "C5", 5, [5.0], 5, 900),
      mk(6, "DEF", "C6", 5, [3.0], 5, 900),
      mk(7, "DEF", "C7", 5, [2.0], 5, 900),
      // Four MIDs tied at 8.0 xP:
      // id 20: meta 7.5, minutes 500 -> should be Captain (highest Meta)
      // id 30: meta 7.0, minutes 800 -> should be Vice (same Meta as 10 & 40, higher Minutes)
      // id 10: meta 7.0, minutes 600 -> beats id 40 by lower ID
      // id 40: meta 7.0, minutes 600 -> 4th
      mk(20, "MID", "C8", 8, [8.0], 7.5, 500),
      mk(30, "MID", "C9", 8, [8.0], 7.0, 800),
      mk(40, "MID", "C10", 8, [8.0], 7.0, 600),
      mk(10, "MID", "C11", 8, [8.0], 7.0, 600),
      // Bench tie-break: same xP (3.0) & Meta (5.0), different minutes
      mk(50, "MID", "C12", 5, [3.0], 5.0, 1200),
      mk(13, "FWD", "C13", 8, [6.0], 6, 900),
      mk(14, "FWD", "C14", 8, [6.0], 6, 900),
      mk(15, "FWD", "C15", 5, [3.0], 5.0, 400),
    ];
    const rows: Row[] = squad.map((p, i) => ({ p, role: i < 11 ? "S" : "B" }));
    const res = optimizeGw({ players: squad, rows, budget: 100, gi: 0 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.captain).toBe(20);
    expect(res.vice).toBe(30);
    // Outfield bench: 6 (3.0, 900m) vs 15 (3.0, 400m) vs 7 (2.0); 50 (3.0, 1200m) starts in 3-5-2 or 3-4-3?
    // Wait: 3-4-3 vs 3-5-2 both have 3.0 as the 11th starter -> fixed formation order picks 3-4-3 first!
    // In 3-4-3, FWD 15 (3.0, 400m) starts, and bench outfield is 50 (3.0, 1200m), 6 (3.0, 900m), 7 (2.0).
    const benchIds = res.entries.filter((e) => e.role === "B").map((e) => e.id);
    expect(benchIds).toEqual([2, 50, 6, 7]);
  });

  test("tight budget with cheap players clustered in 3 clubs finds a legal squad without false error", () => {
    const ps: Player[] = [];
    let id = 1;
    const cheapClubs = ["AAA", "BBB", "CCC"];
    const otherClubs = ["DDD", "EEE", "FFF", "GGG", "HHH"];
    // Cluster 12 cheap £4.0m players per position in only 3 clubs (at most 9 total can be picked)
    for (const pos of POSITIONS) {
      for (let i = 0; i < 12; i++) ps.push(mk(id++, pos, cheapClubs[i % 3], 4.0, [2.0]));
      // Add slightly pricier £5.0m players across 5 other clubs so a £66m legal squad exists
      for (let i = 0; i < 5; i++) ps.push(mk(id++, pos, otherClubs[i], 5.0, [3.0]));
    }
    const byId = new Map(ps.map((p) => [p.id, p]));
    const res = optimizeGw({ players: ps, rows: [], budget: 66, gi: 0 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    assertValidSquad(res.entries, byId, 66);
  });

  test("reducer optimize action atomically updates squad, leaders, clears swapArm, and sets optimizeMsg", () => {
    const league = buildLeague();
    const byId = new Map(league.map((p) => [p.id, p]));
    const reduce = makeReducer(byId);
    const res = optimizeGw({ players: league, rows: [], budget: 100, gi: 0 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const start = { ...initialState(1), swapArm: 99 };
    const next = reduce(start, {
      type: "optimize",
      squad: res.entries,
      captain: res.captain,
      vice: res.vice,
      message: "Filled 15 slots and optimized for GW1 · 70.0 xPts",
    });
    expect(next.squad).toEqual(res.entries);
    expect(next.captain).toBe(res.captain);
    expect(next.vice).toBe(res.vice);
    expect(next.swapArm).toBeNull();
    expect(next.flash).toEqual({ where: "optimizeMsg", text: "Filled 15 slots and optimized for GW1 · 70.0 xPts" });

    // Error / message-only dispatch leaves squad untouched
    const unchanged = reduce(next, { type: "optimize", message: "Already optimal for GW1." });
    expect(unchanged.squad).toBe(next.squad);
    expect(unchanged.captain).toBe(next.captain);
    expect(unchanged.vice).toBe(next.vice);
    expect(unchanged.flash).toEqual({ where: "optimizeMsg", text: "Already optimal for GW1." });
  });
});
