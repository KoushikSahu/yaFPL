import { describe, expect, test } from "bun:test";
import type { Player, Pos } from "@/lib/types";
import { type Row, type Role, STORAGE_KEY, type Saved, dropIssue, dropNoop, makeReducer, initialState, loadSaved, xiIssues } from "@/components/my-team/state";

let next = 1;
const mk = (pos: Pos, price = 5, club = `C${next}`): Player =>
  ({ id: next++, name: `P${next}`, club, team: club, pos, price, meta: 5, xp: [], opp: [] }) as unknown as Player;
const rows = (...xs: [Player, Role][]): Row[] => xs.map(([p, role]) => ({ p, role }));

// A full, valid 1-4-4-2 XI of 11 players.
const xi11 = () => [mk("GKP"), ...[1, 2, 3, 4].map(() => mk("DEF")), ...[1, 2, 3, 4].map(() => mk("MID")), mk("FWD"), mk("FWD")];

describe("dropIssue", () => {
  test("a full XI rejects any new starter", () => {
    const xi = xi11();
    const squad = rows(...xi.map((p): [Player, Role] => [p, "S"]));
    expect(dropIssue(squad, mk("FWD"), "S")).toMatch(/full|room/);
  });

  test("swapping the only starting keeper for an outfield bench player is blocked", () => {
    const xi = xi11();
    const bench = mk("DEF");
    const squad = rows(...xi.map((p): [Player, Role] => [p, "S"]), [bench, "B"]);
    expect(dropIssue(squad, bench, "S", xi[0].id)).toMatch(/keeper/);
  });

  test("with the keeper benched the XI can have no GKP, and DEF↔FWD swaps are allowed", () => {
    const xi = [...[1, 2, 3, 4].map(() => mk("DEF")), ...[1, 2, 3, 4].map(() => mk("MID")), mk("FWD"), mk("FWD")]; // 10 starters, no keeper
    const fwd = mk("FWD");
    const squad = rows(...xi.map((p): [Player, Role] => [p, "S"]), [mk("GKP"), "B"], [fwd, "B"]);
    expect(dropIssue(squad, fwd, "S", xi[0].id)).toBeNull();
  });

  test("a starter cannot be benched while the XI is full, but can swap with a bench card", () => {
    const xi = xi11();
    const b = mk("MID");
    const squad = rows(...xi.map((p): [Player, Role] => [p, "S"]), [b, "B"]);
    expect(dropIssue(squad, xi[5], "B")).toMatch(/stay at 11/);
    expect(dropIssue(squad, xi[5], "B", b.id)).toBeNull();
  });

  test("bench reorder swaps outfield players but never moves the keeper", () => {
    const [g, d1, d2] = [mk("GKP"), mk("DEF"), mk("DEF")];
    const squad = rows([g, "B"], [d1, "B"], [d2, "B"]);
    expect(dropNoop(squad, d1, "B", d2.id)).toBe(false);
    expect(dropIssue(squad, d1, "B", d2.id)).toBeNull();
    expect(dropIssue(squad, d1, "B", g.id)).toMatch(/keeper/);
    expect(dropNoop(squad, d1, "B")).toBe(true);
  });

  test("a picker player replaces only the same position within budget and club limit", () => {
    const squad = rows([mk("DEF", 5, "AAA"), "S"], [mk("MID", 5, "AAA"), "S"]);
    const [def, mid] = squad.map((r) => r.p);
    expect(dropIssue(squad, mk("FWD"), "S", def.id)).toMatch(/can only replace/);
    expect(dropIssue(squad, mk("DEF", 106), "S", def.id)).toMatch(/budget/);
    expect(dropIssue(squad, mk("DEF", 5, "AAA"), "S", def.id)).toBeNull(); // frees its own club slot
    expect(dropIssue(squad, mk("DEF", 5), "S", def.id)).toBeNull();
    expect(dropIssue(squad, mk("MID", 6), "S", mid.id)).toBeNull();
    expect(dropIssue(squad, mk("MID", 6), "S", mid.id, 9)).toMatch(/budget/); // 5 + 6 > 9
    expect(dropIssue(squad, mk("MID", 6), "S", mid.id, 12)).toBeNull();
  });
});

describe("drop reducer", () => {
  test("a replacement inherits the captaincy", () => {
    const a = mk("MID");
    const incoming = mk("MID");
    const byId = new Map([a, incoming].map((p) => [p.id, p]));
    const reduce = makeReducer(byId);
    let s = reduce({ ...initialState(1), squad: [{ id: a.id, role: "S" }], captain: a.id }, { type: "drop", id: incoming.id, to: "S", withId: a.id });
    expect(s.squad).toEqual([{ id: incoming.id, role: "S" }]);
    expect(s.captain).toBe(incoming.id);
    s = reduce(s, { type: "drop", id: a.id, to: "B" }); // add the old player to the bench
    expect(s.squad.map((e) => e.role)).toEqual(["S", "B"]);
  });
});

describe("swap reducer", () => {
  test("swapping two outfield bench players reorders them on the bench", () => {
    const xi = xi11();
    const [bgk, d1, m1, f1] = [mk("GKP"), mk("DEF"), mk("MID"), mk("FWD")];
    const all = [...xi, bgk, d1, m1, f1];
    const reduce = makeReducer(new Map(all.map((p) => [p.id, p])));
    const init = {
      ...initialState(1),
      squad: [...xi.map((p) => ({ id: p.id, role: "S" as const })), ...[bgk, d1, m1, f1].map((p) => ({ id: p.id, role: "B" as const }))],
      captain: xi[1].id,
      vice: xi[2].id,
    };
    let s = reduce(init, { type: "swap", id: d1.id });
    expect(s.swapArm).toBe(d1.id);
    s = reduce(s, { type: "swap", id: f1.id });
    expect(s.swapArm).toBeNull();
    expect(s.flash).toBeNull();
    expect(s.squad.filter((e) => e.role === "B").map((e) => e.id)).toEqual([bgk.id, f1.id, m1.id, d1.id]);
    expect(s.captain).toBe(xi[1].id);
    expect(s.vice).toBe(xi[2].id);
  });

  test("swapping an outfield bench player with the bench keeper is blocked in either direction", () => {
    const [bgk, d1, m1] = [mk("GKP"), mk("DEF"), mk("MID")];
    const reduce = makeReducer(new Map([bgk, d1, m1].map((p) => [p.id, p])));
    const init = { ...initialState(1), squad: [bgk, d1, m1].map((p) => ({ id: p.id, role: "B" as const })) };

    let s = reduce(reduce(init, { type: "swap", id: d1.id }), { type: "swap", id: bgk.id });
    expect(s.swapArm).toBeNull();
    expect(s.flash?.where).toBe("pitchMsg");
    expect(s.flash?.text).toMatch(/keeper/);
    expect(s.squad.map((e) => e.id)).toEqual([bgk.id, d1.id, m1.id]);

    s = reduce(reduce(init, { type: "swap", id: bgk.id }), { type: "swap", id: d1.id });
    expect(s.swapArm).toBeNull();
    expect(s.flash?.where).toBe("pitchMsg");
    expect(s.flash?.text).toMatch(/keeper/);
    expect(s.squad.map((e) => e.id)).toEqual([bgk.id, d1.id, m1.id]);
  });

  test("swapping two starters is a no-op that clears swapArm", () => {
    const xi = xi11();
    const reduce = makeReducer(new Map(xi.map((p) => [p.id, p])));
    const init = { ...initialState(1), squad: xi.map((p) => ({ id: p.id, role: "S" as const })) };
    const s = reduce(reduce(init, { type: "swap", id: xi[1].id }), { type: "swap", id: xi[2].id });
    expect(s.swapArm).toBeNull();
    expect(s.flash).toBeNull();
    expect(s.squad).toEqual(init.squad);
  });
});

describe("add reducer", () => {
  test("a starter that would leave the XI unable to meet its minimums goes to the bench", () => {
    const players = [mk("GKP", 4), ...[1, 2, 3, 4, 5].map(() => mk("MID", 4)), ...[1, 2, 3].map(() => mk("FWD", 4)), ...[1, 2, 3, 4, 5].map(() => mk("DEF", 4)), mk("GKP", 4)];
    const reduce = makeReducer(new Map(players.map((p) => [p.id, p])));
    const s = players.reduce((st, p) => reduce(st, { type: "add", id: p.id, where: "pickMsg" }), initialState(1));
    const xi = s.squad.filter((e) => e.role === "S").map((e) => players.find((p) => p.id === e.id)!);
    expect(s.squad.length).toBe(15);
    expect(s.squad.filter((e) => e.role === "B").length).toBe(4);
    expect(xi.length).toBe(11);
    expect(xiIssues(xi)).toEqual([]);
    expect(s.squad.find((e) => e.id === players[8].id)?.role).toBe("B"); // third forward leaves no room for the 3 defenders
  });
});

describe("restore", () => {
  const stored = (o: unknown) => {
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => (k === STORAGE_KEY ? JSON.stringify(o) : null) };
  };

  test("drops entries that break the quota or count rules", () => {
    const [g1, g2, g3] = [mk("GKP"), mk("GKP"), mk("GKP")];
    const [c1, c2, c3, c4] = [mk("DEF", 5, "X"), mk("DEF", 5, "X"), mk("DEF", 5, "X"), mk("DEF", 5, "X")];
    const byId = new Map([g1, g2, g3, c1, c2, c3, c4].map((p) => [p.id, p]));
    const saved: Saved = { season: "s", s: [[g1.id, "S"], [g2.id, "B"], [g3.id, "S"], [c1.id, "S"], [c2.id, "B"], [c3.id, "S"], [c4.id, "B"]], c: null, v: null, b: null };
    const s = makeReducer(byId)(initialState(1), { type: "restore", saved });
    expect(s.squad.map((e) => e.id)).toEqual([g1.id, g2.id, c1.id, c2.id, c3.id, c4.id]); // 3rd keeper dropped; 4th X defender kept
  });

  test("keeps over-budget players on restore", () => {
    const pricey = mk("MID", 150);
    const byId = new Map([[pricey.id, pricey]]);
    const s = makeReducer(byId)(initialState(1), { type: "restore", saved: { season: "s", s: [[pricey.id, "S"]], c: null, v: null, b: 100 } });
    expect(s.squad.map((e) => e.id)).toEqual([pricey.id]);
  });

  test("a team saved under another season is not restored", () => {
    const p = mk("MID");
    stored({ season: "2025", s: [[p.id, "S"]], c: null, v: null, b: null });
    expect(loadSaved("2026")).toBeNull();
    expect(loadSaved("2025")?.s).toEqual([[p.id, "S"]]);
  });
});
