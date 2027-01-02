import { MAX_PER_CLUB, POSITIONS, type Player, type Pos } from "@/lib/types";
import { MAX_SLOTS_FOR_SEARCH } from "@/lib/combos";

export const STORAGE_KEY = "yafpl.myteam.v1";
export const BUDGET = 100;
export const QUOTA: Record<Pos, number> = { GKP: 2, DEF: 5, MID: 5, FWD: 3 };
const SQUAD_SIZE = Object.values(QUOTA).reduce((a, b) => a + b, 0);
const NO_FIXTURE = "—";

export const MAX_XI = 11;
const MAX_BENCH = 4;
export const XI_MIN: Record<Pos, number> = { GKP: 1, DEF: 3, MID: 2, FWD: 1 };

export type Role = "S" | "B";
export type Entry = { id: number; role: Role };
export type Row = { p: Player; role: Role };
export type Flash = { where: "pitchMsg" | "pickMsg" | "comboMsg" | "optimizeMsg"; text: string; tone?: "error" | "info" };
export type Saved = { season: string; s: [number, Role][]; c: number | null; v: number | null; b: number | null };
export type State = {
  squad: Entry[];
  captain: number | null;
  vice: number | null;
  swapArm: number | null;
  selGw: number;
  flash: Flash | null;
  hydrated: boolean;
  budget: number;
};

export type Action =
  | { type: "restore"; saved: Saved | null }
  | { type: "add"; id: number; where: "pickMsg" | "comboMsg" | "pitchMsg" }
  | { type: "drop"; id: number; to: Role; withId?: number }
  | { type: "budget"; value: number }
  | { type: "remove"; id: number }
  | { type: "swap"; id: number }
  | { type: "lead"; id: number; which: "C" | "V" }
  | { type: "applyCombo"; ids: number[] }
  | { type: "transfer"; out: number; in: number }
  | { type: "gw"; gw: number }
  | { type: "optimize"; squad?: Entry[]; captain?: number | null; vice?: number | null; message: string }
  | { type: "clear" }
  | { type: "clearFlash" };

export const initialState = (selGw: number): State => ({
  squad: [], captain: null, vice: null, swapArm: null, selGw, flash: null, hydrated: false, budget: BUDGET,
});

export const countPos = (ps: Player[], pos: Pos) => ps.filter((p) => p.pos === pos).length;
export const starters = (rows: Row[]) => rows.filter((r) => r.role === "S");
export const spentOf = (ps: Player[]) => ps.reduce((sum, p) => sum + p.price, 0);
export const xpAt = (p: Player, gi: number) => p.xp[gi] ?? 0;
export const oppAt = (p: Player, gi: number) => p.opp[gi] ?? NO_FIXTURE;

// Empty slots still needed to reach each position's minimum (defaults to the quota).
export function missingSlots(ps: Player[], need: Record<Pos, number> = QUOTA): Pos[] {
  const out: Pos[] = [];
  for (const pos of POSITIONS) for (let i = countPos(ps, pos); i < need[pos]; i++) out.push(pos);
  return out;
}

// Rule violations for a starting XI of 11; empty means valid.
export function xiIssues(xi: Player[]): string[] {
  const out: string[] = [];
  if (countPos(xi, "GKP") !== 1) out.push("exactly 1 starting keeper");
  if (countPos(xi, "DEF") < XI_MIN.DEF) out.push("at least 3 defenders");
  if (countPos(xi, "MID") < XI_MIN.MID) out.push("at least 2 midfielders");
  if (countPos(xi, "FWD") < XI_MIN.FWD) out.push("at least 1 forward");
  return out;
}

const benchFull = (rows: Row[]) => rows.length - starters(rows).length >= MAX_BENCH;

// Why `p` cannot join the XI (null = it fits).
function starterIssue(rows: Row[], p: Player): string | null {
  const xi = starters(rows).map((r) => r.p);
  if (xi.length >= MAX_XI) return "The XI is full — drop onto a starter to swap.";
  if (p.pos === "GKP" && countPos(xi, "GKP") >= 1) return "The XI has no room for another GKP.";
  // Every starter must leave enough slots for the minimums still unmet.
  const needs = missingSlots([...xi, p], XI_MIN);
  if (needs.length > MAX_XI - xi.length - 1) return `No room left in the XI — it would still need ${needs.join(", ")}.`;
  return null;
}

const BENCH_GKP_MSG = "The bench keeper always stays first.";

function swapIssue(rows: Row[], a: Row, b: Row): string | null {
  if (a.role === "B" && b.role === "B") {
    return a.p.pos === "GKP" || b.p.pos === "GKP" ? BENCH_GKP_MSG : null;
  }
  const [out, inc] = a.role === "S" ? [a.p, b.p] : [b.p, a.p];
  const xi = [...starters(rows).map((r) => r.p).filter((q) => q.id !== out.id), inc];
  if (countPos(xi, "GKP") !== countPos(starters(rows).map((r) => r.p), "GKP")) {
    return "That swap would change the starting keeper count — keepers swap with keepers.";
  }
  const bad = xi.length === MAX_XI ? xiIssues(xi) : [];
  return bad.length ? `Swap blocked — the XI would need ${bad.join(", ")}.` : null;
}

// Swaps roles and array positions, so a promoted player takes the demoted one's bench slot (same role = bench reorder).
const swapRoles = (rows: Row[], a: Row, b: Row): Row[] => {
  const next = rows.map((r) => (r === a ? { ...r, role: b.role } : r === b ? { ...r, role: a.role } : r));
  const i = rows.indexOf(a), j = rows.indexOf(b);
  [next[i], next[j]] = [next[j], next[i]];
  return next;
};

// Row under the cursor in the target zone (never the dragged player itself).
const dropTarget = (rows: Row[], p: Player, to: Role, withId?: number) =>
  rows.find((r) => r.p.id === withId && r.role === to && r.p.id !== p.id);

// Dropping inside the zone the player already sits in does nothing — except onto another bench card (reorder).
export const dropNoop = (rows: Row[], p: Player, to: Role, withId?: number) =>
  rows.find((r) => r.p.id === p.id)?.role === to && !(to === "B" && dropTarget(rows, p, to, withId));

// Why `p` cannot join the squad (replacing `out`, if given); null = it can.
export function squadIssue(rows: Row[], p: Player, out?: Player, budget = BUDGET): string | null {
  const rest = rows.filter((r) => r.p.id !== out?.id).map((r) => r.p);
  if (countPos(rest, p.pos) >= QUOTA[p.pos]) return `You already have ${QUOTA[p.pos]} ${p.pos} — drop him onto a ${p.pos} to replace.`;
  const over = spentOf(rest) + p.price - budget;
  if (over > 1e-9) return `Over budget by £${over.toFixed(1)}m.`;
  if (rest.filter((q) => q.club === p.club).length >= MAX_PER_CLUB) return `Max ${MAX_PER_CLUB} players from ${p.club}.`;
  return null;
}

// Why dropping `p` in zone `to` (optionally on the card `withId`) is blocked; null = allowed.
export function dropIssue(rows: Row[], p: Player, to: Role, withId?: number, budget = BUDGET): string | null {
  const cur = rows.find((r) => r.p.id === p.id);
  const other = dropTarget(rows, p, to, withId);
  if (cur) {
    if (cur.role === to) return other && (cur.p.pos === "GKP" || other.p.pos === "GKP") ? BENCH_GKP_MSG : null;
    if (other) return swapIssue(rows, cur, other);
    if (to === "B") {
      if (starters(rows).length === MAX_XI) return "The XI must stay at 11 — drop onto a bench player to swap.";
      return benchFull(rows) ? "The bench is full (4/4) — drop onto a bench player to swap." : null;
    }
    return starterIssue(rows, p);
  }
  if (other) return other.p.pos === p.pos ? squadIssue(rows, p, other.p, budget) : `A ${p.pos} can only replace a ${p.pos}.`;
  return squadIssue(rows, p, undefined, budget) ?? (to === "B" ? (benchFull(rows) ? "The bench is full (4/4)." : null) : starterIssue(rows, p));
}

function addRow(rows: Row[], p: Player, budget: number): { rows: Row[]; error: string | null } {
  if (rows.some((r) => r.p.id === p.id)) return { rows, error: null };
  const issue = squadIssue(rows, p, undefined, budget);
  if (issue) return { rows, error: issue };
  if (!starterIssue(rows, p)) return { rows: [...rows, { p, role: "S" }], error: null };
  if (benchFull(rows)) return { rows, error: "No room under the count rules — the XI is full and the bench is 4/4." };
  return { rows: [...rows, { p, role: "B" }], error: null };
}

// Promote the best-rated fitting bench players until the XI is full.
function promoteBench(rows: Row[]): Row[] {
  let out = rows;
  let count = starters(rows).length;
  for (let guard = 0; guard < 20 && count < MAX_XI; guard++) {
    const cands = out.filter((r) => r.role === "B" && !starterIssue(out, r.p)).sort((a, b) => b.p.meta - a.p.meta);
    if (!cands.length) break;
    const id = cands[0].p.id;
    out = out.map((r) => (r.p.id === id ? { ...r, role: "S" } : r));
    count++;
  }
  return out;
}

// Captain and vice must be starters; anything else is cleared.
function keepLeaders(rows: Row[], captain: number | null, vice: number | null) {
  const starterIds = new Set(starters(rows).map((r) => r.p.id));
  return {
    captain: captain !== null && starterIds.has(captain) ? captain : null,
    vice: vice !== null && starterIds.has(vice) ? vice : null,
  };
}

// Stored team for `season` only; a team saved under another season is ignored.
export function loadSaved(season: string): Saved | null {
  try {
    const o = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!o || o.season !== season || !Array.isArray(o.s)) return null;
    const s = o.s.filter(
      (e: unknown): e is [number, Role] => Array.isArray(e) && typeof e[0] === "number" && (e[1] === "S" || e[1] === "B"),
    );
    const b = typeof o.b === "number" && o.b >= 0 ? o.b : null;
    return { season, s, c: typeof o.c === "number" ? o.c : null, v: typeof o.v === "number" ? o.v : null, b };
  } catch {
    return null;
  }
}

export function saveSquad(season: string, squad: Entry[], captain: number | null, vice: number | null, budget: number) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ season, s: squad.map((e) => [e.id, e.role]), c: captain, v: vice, b: budget }));
  } catch {
    // Storage full or disabled: the squad simply isn't persisted.
  }
}

export function toRows(squad: Entry[], byId: Map<number, Player>): Row[] {
  return squad.flatMap((e) => {
    const p = byId.get(e.id);
    return p ? [{ p, role: e.role }] : [];
  });
}

export function makeReducer(byId: Map<number, Player>) {
  const rowsOf = (state: State): Row[] => toRows(state.squad, byId);
  const toEntries = (rows: Row[]): Entry[] => rows.map((r) => ({ id: r.p.id, role: r.role }));

  return function reduce(state: State, action: Action): State {
    switch (action.type) {
      case "restore": {
        const budget = action.saved?.b ?? state.budget;
        let rows: Row[] = [];
        for (const [id, role] of action.saved?.s ?? []) {
          const p = byId.get(id);
          if (!p || rows.some((r) => r.p.id === id)) continue;
          // Restore enforces only position quota and XI/bench counts; budget and club limits may be exceeded by a saved team.
          const placed = ([role, role === "S" ? "B" : "S"] as Role[]).find((r) => (r === "S" ? !starterIssue(rows, p) : !benchFull(rows)));
          if (placed && countPos(rows.map((r) => r.p), p.pos) < QUOTA[p.pos]) rows = [...rows, { p, role: placed }];
        }
        const promoted = promoteBench(rows);
        return {
          ...state,
          squad: toEntries(promoted),
          ...keepLeaders(promoted, action.saved?.c ?? null, action.saved?.v ?? null),
          budget,
          hydrated: true,
        };
      }

      case "add": {
        const p = byId.get(action.id);
        if (!p) return state;
        const r = addRow(rowsOf(state), p, state.budget);
        if (r.error) return { ...state, flash: { where: action.where, text: r.error, tone: "error" } };
        if (action.where === "comboMsg") {
          const rem = SQUAD_SIZE - r.rows.length;
          return {
            ...state,
            squad: toEntries(r.rows),
            flash: {
              where: "comboMsg",
              tone: "info",
              text: rem === 0 ? `Added ${p.name} — squad complete.` : rem <= MAX_SLOTS_FOR_SEARCH ? `Added ${p.name} — full combinations unlocked.` : `Added ${p.name} — ${rem} slot${rem === 1 ? "" : "s"} left.`,
            },
          };
        }
        return { ...state, squad: toEntries(r.rows) };
      }

      case "remove": {
        const rows = promoteBench(rowsOf(state).filter((r) => r.p.id !== action.id));
        return {
          ...state,
          squad: toEntries(rows),
          captain: state.captain === action.id ? null : state.captain,
          vice: state.vice === action.id ? null : state.vice,
          swapArm: state.swapArm === action.id ? null : state.swapArm,
        };
      }

      case "swap": {
        if (state.swapArm === null || state.swapArm === action.id) {
          return { ...state, swapArm: state.swapArm === action.id ? null : action.id };
        }
        const rows = rowsOf(state);
        const armed = rows.find((r) => r.p.id === state.swapArm);
        const clicked = rows.find((r) => r.p.id === action.id);
        const base = { ...state, swapArm: null };
        if (!armed || !clicked || (armed.role === "S" && clicked.role === "S")) return base;
        const issue = swapIssue(rows, armed, clicked);
        if (issue) return { ...base, flash: { where: "pitchMsg", text: issue } };
        const swapped = swapRoles(rows, armed, clicked);
        return { ...base, squad: toEntries(swapped), ...keepLeaders(swapped, state.captain, state.vice) };
      }

      case "lead": {
        const row = rowsOf(state).find((r) => r.p.id === action.id);
        if (row?.role !== "S") {
          const who = action.which === "C" ? "Captain" : "Vice-captain";
          return { ...state, flash: { where: "pitchMsg", text: `${who} must be a starter — swap them onto the pitch first.` } };
        }
        if (action.which === "C") {
          return { ...state, captain: action.id, vice: state.vice === action.id ? null : state.vice };
        }
        return { ...state, vice: action.id, captain: state.captain === action.id ? null : state.captain };
      }

      case "applyCombo": {
        let rows = rowsOf(state);
        let refused = 0;
        let added = 0;
        for (const id of action.ids) {
          const p = byId.get(id);
          if (!p) continue;
          const prevLen = rows.length;
          const r = addRow(rows, p, state.budget);
          if (r.error) refused++;
          else if (r.rows.length > prevLen) added++;
          rows = r.rows;
        }
        return {
          ...state,
          squad: toEntries(rows),
          swapArm: null,
          flash: refused > 0
            ? { where: "comboMsg", text: `${refused} pick${refused > 1 ? "s" : ""} blocked by the count rules.`, tone: "error" }
            : added > 0
              ? { where: "pitchMsg", text: `Applied combo — added ${added} player${added === 1 ? "" : "s"}.`, tone: "info" }
              : state.flash,
        };
      }

      case "transfer": {
        const p = byId.get(action.in);
        const outPlayer = rowsOf(state).find((r) => r.p.id === action.out)?.p;
        if (!p || !outPlayer) return state;
        const rows = rowsOf(state).map((r) => (r.p.id === action.out ? { p, role: r.role } : r));
        const heir = (id: number | null) => (id === action.out ? p.id : id);
        return {
          ...state,
          squad: toEntries(rows),
          swapArm: null,
          flash: { where: "pitchMsg", text: `Transferred ${outPlayer.name} → ${p.name}.`, tone: "info" },
          ...keepLeaders(rows, heir(state.captain), heir(state.vice)),
        };
      }

      case "gw":
        return { ...state, selGw: action.gw };

      case "drop": {
        const p = byId.get(action.id);
        if (!p) return state;
        const rows = rowsOf(state);
        if (dropNoop(rows, p, action.to, action.withId)) return state;
        const issue = dropIssue(rows, p, action.to, action.withId, state.budget);
        if (issue) return { ...state, flash: { where: "pitchMsg", text: issue } };
        const cur = rows.find((r) => r.p.id === p.id);
        const other = dropTarget(rows, p, action.to, action.withId);
        const next = cur
          ? other
            ? swapRoles(rows, cur, other)
            : rows.map((r) => (r === cur ? { ...r, role: action.to } : r))
          : other
            ? rows.map((r) => (r === other ? { p, role: r.role } : r))
            : [...rows, { p, role: action.to }];
        const heir = (id: number | null) => (!cur && other && id === other.p.id ? p.id : id);
        return {
          ...state, squad: toEntries(next), swapArm: null,
          ...keepLeaders(next, heir(state.captain), heir(state.vice)),
        };
      }

      case "budget":
        return Number.isFinite(action.value) ? { ...state, budget: Math.max(0, action.value) } : state;

      case "clear":
        return { ...state, squad: [], captain: null, vice: null, swapArm: null };

      case "optimize":
        return action.squad
          ? { ...state, squad: action.squad, captain: action.captain ?? null, vice: action.vice ?? null, swapArm: null, flash: { where: "optimizeMsg", text: action.message } }
          : { ...state, flash: { where: "optimizeMsg", text: action.message } };

      case "clearFlash":
        return { ...state, flash: null };
    }
  };
}
