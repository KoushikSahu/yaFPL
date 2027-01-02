import { describe, expect, test } from "bun:test";
import { MAX_SLOTS_FOR_SEARCH, combosBadge, computeCombos, computeTransfers } from "@/lib/combos";
import type { Player, Pos } from "@/lib/types";

const player = (id: number, pos: Pos, club: string, price: number, meta: number): Player => ({
  id, name: `P${id}`, team: club, club, pos, price, pts: 0, minutes: 0, form: 0, own: 0, meta,
  status: "a", chance: null, news: "", colour: "#000", last: [], next: [], pc: { dir: 0, net: "0", pct: 0 }, xp: [], opp: [],
});

describe("combosBadge", () => {
  test("full squad: transfer counts with singular and plural labels", () => {
    expect(combosBadge(0, 0, 0)).toBeNull();
    expect(combosBadge(0, 0, 1)).toEqual({ label: "1 swap", tone: "ready" });
    expect(combosBadge(0, 0, 3)).toEqual({ label: "3 swaps", tone: "ready" });
  });

  test("1..MAX_SLOTS_FOR_SEARCH empty slots: numeric combo count or null", () => {
    for (let needCount = 1; needCount <= MAX_SLOTS_FOR_SEARCH; needCount++) {
      expect(combosBadge(needCount, 2, 0)).toEqual({ label: "2", tone: "ready" });
      expect(combosBadge(needCount, 0, 0)).toBeNull();
    }
  });

  test("more than MAX_SLOTS_FOR_SEARCH empty slots: Picks badge or null", () => {
    const needCount = MAX_SLOTS_FOR_SEARCH + 1;
    expect(combosBadge(needCount, 4, 0)).toEqual({ label: "Picks", tone: "muted" });
    expect(combosBadge(needCount, 0, 0)).toBeNull();
  });
});

describe("computeCombos", () => {
  test("two slots of the same position: no set appears twice in a different order", () => {
    const pool = [1, 2, 3, 4, 5, 6].map((id) => player(id, "MID", `C${id}`, 5, 10 - id));
    const combos = computeCombos(pool, [], ["MID", "MID"], 100);
    const keys = combos.map((c) => c.picks.map((p) => p.id).sort().join(","));
    expect(new Set(keys).size).toBe(keys.length);
    expect(combos.length).toBe(5);
  });

  test("every combo is within budget, and no club exceeds 3 including the squad", () => {
    const squad = [player(90, "DEF", "ARS", 5, 1), player(91, "MID", "ARS", 5, 1)];
    const pool = [
      player(1, "DEF", "ARS", 4.5, 8),
      player(2, "DEF", "CHE", 6, 7),
      player(3, "MID", "ARS", 7, 9),
      player(4, "MID", "LIV", 8, 6),
      player(5, "FWD", "MCI", 9, 5),
      player(6, "FWD", "TOT", 5.5, 4),
    ];
    const budget = 20;
    const combos = computeCombos(pool, squad, ["DEF", "MID", "FWD"], budget);
    expect(combos.length).toBeGreaterThan(0);
    for (const c of combos) {
      expect(c.cost).toBeLessThanOrEqual(budget + 1e-9);
      const clubs = new Map<string, number>();
      for (const p of [...squad, ...c.picks]) clubs.set(p.club, (clubs.get(p.club) ?? 0) + 1);
      for (const n of clubs.values()) expect(n).toBeLessThanOrEqual(3);
    }
  });

  test("at most 5 results, sorted by meta desc", () => {
    const pool = Array.from({ length: 12 }, (_, i) => player(i + 1, "FWD", `C${i}`, 5, (i * 37) % 11));
    const combos = computeCombos(pool, [], ["FWD", "FWD"], 100);
    expect(combos.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < combos.length; i++) expect(combos[i - 1].meta).toBeGreaterThanOrEqual(combos[i].meta);
  });
});

describe("computeTransfers", () => {
  test("respects budget and club cap, best swap per player, max 5", () => {
    const squad = [
      player(1, "MID", "ARS", 5, 1), player(2, "MID", "ARS", 5, 1), player(3, "MID", "ARS", 5, 1),
      ...[4, 5, 6, 7, 8, 9].map((id) => player(id, "DEF", `D${id}`, 5, 1)),
    ];
    const pool = [
      ...squad,
      player(20, "MID", "ARS", 5, 9), // 4th Arsenal after a swap with a non-Arsenal: blocked; swapping an Arsenal MID is fine
      player(21, "MID", "LIV", 9, 8), // unaffordable at 0 budget
      ...[30, 31, 32, 33, 34, 35].map((id) => player(id, "DEF", `X${id}`, 5, id - 25)),
    ];
    const t = computeTransfers(pool, squad, 0);
    expect(t.length).toBe(5);
    expect(t.every((x) => x.in.price <= x.out.price)).toBe(true);
    expect(t.every((x) => x.in.id !== 21)).toBe(true);
    expect(t.map((x) => x.gain)).toEqual([...t.map((x) => x.gain)].sort((a, b) => b - a));
    expect(new Set(t.map((x) => x.in.id)).size).toBe(5);
  });
});
