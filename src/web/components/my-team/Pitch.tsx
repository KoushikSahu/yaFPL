import { memo, type DragEvent, type Dispatch, useMemo, useState } from "react";
import type { Player } from "@/lib/types";
import { EmptySlot, FOCUS, Slot } from "./Slot";
import { type Action, type Role, type Row, type State, countPos, dropIssue, dropNoop, oppAt, starters, xiIssues, xpAt } from "./state";

const LINES = ["DEF", "MID", "FWD"] as const;
const TEMPLATE = { DEF: 4, MID: 4, FWD: 2 };
const MAXF = { DEF: 5, MID: 5, FWD: 3 };
const ZONE = "inline-block rounded-full border border-white/40 px-3 py-0.5 text-[10px] font-bold tracking-[0.08em] text-white/85 uppercase";
const ROW = "relative z-[1] mb-2 flex min-h-0 flex-1 flex-nowrap items-center justify-center gap-3.5 max-[1020px]:mb-1.5 max-[1020px]:flex-none max-[1020px]:gap-1.5";

type Props = {
  rows: Row[]; gi: number; state: State; drag: Player | null; dispatch: Dispatch<Action>;
  setDragId: (id: number | null) => void;
  onDrop: (id: number, to: Role, withId?: number) => void;
  onOpen: (id: number) => void;
};

// Slots shown per line: real starters first, then empties toward 4-4-2, then toward the position maxima.
function lineSlots(xi: Player[]) {
  const f = { DEF: countPos(xi, "DEF"), MID: countPos(xi, "MID"), FWD: countPos(xi, "FWD") };
  let free = 10 - f.DEF - f.MID - f.FWD;
  for (const cap of [TEMPLATE, MAXF]) {
    for (const pos of ["DEF", "MID", "FWD"] as const) {
      const add = Math.min(Math.max(cap[pos] - f[pos], 0), free);
      f[pos] += add;
      free -= add;
    }
  }
  return f;
}

export const Pitch = memo(function Pitch({ rows, gi, state, drag, dispatch, setDragId, onDrop, onOpen }: Props) {
  const xi = starters(rows).map((r) => r.p);
  const gk = xi.find((p) => p.pos === "GKP");
  const slots = lineSlots(xi);
  const bench = rows
    .filter((r) => r.role === "B")
    .map((r) => r.p)
    .sort((a, b) => Number(a.pos !== "GKP") - Number(b.pos !== "GKP"));
  const n = xi.length;
  const bad = n === 11 ? xiIssues(xi) : [];
  const formation = n > 0 ? `${countPos(xi, "DEF")}-${countPos(xi, "MID")}-${countPos(xi, "FWD")}` : "—";
  const pitchMsg = state.flash?.where === "pitchMsg" ? state.flash.text : null;

  // Touch: a tap opens the player sheet unless a swap is already armed, in which case it completes the swap.
  const tap = (id: number) => {
    if (state.swapArm === null && window.matchMedia("(max-width: 1020px)").matches) onOpen(id);
    else dispatch({ type: "swap", id });
  };
  const armedRow = rows.find((r) => r.p.id === state.swapArm) ?? null;

  const card = (p: Player, benchSlot = false) => (
    <Slot
      key={p.id}
      p={p}
      captain={state.captain === p.id}
      vice={state.vice === p.id}
      bench={benchSlot}
      armed={state.swapArm === p.id}
      xp={xpAt(p, gi)}
      opp={oppAt(p, gi)}
      selGw={state.selGw}
      dispatch={dispatch}
      setDragId={setDragId}
      onTap={() => tap(p.id)}
    />
  );
  const empties = (count: number, label: string) =>
    Array.from({ length: count }, (_, i) => <EmptySlot key={`${label}${i}`} label={label} />);
  const line = (pos: (typeof LINES)[number]) => {
    const ps = xi.filter((p) => p.pos === pos).sort((a, b) => b.meta - a.meta);
    return (
      <div key={pos} className={ROW}>
        {ps.map((p) => card(p))}
        {empties(slots[pos] - ps.length, pos)}
      </div>
    );
  };

  // Drop zone: highlights red when the drag cannot land there, gold when it can.
  const [over, setOver] = useState<{ zone: Role; ok: boolean } | null>(null);
  const target = (t: EventTarget) => {
    const id = (t as HTMLElement).closest("[data-pid]")?.getAttribute("data-pid");
    return id ? Number(id) : undefined;
  };
  // Validity for every card (and the zone background) only changes with the drag, rows or budget — not on each dragOver event.
  const drops = useMemo(() => {
    if (!drag) return null;
    const mapZone = (to: Role) => {
      const m = new Map<number | undefined, { zone: Role; ok: boolean } | null>();
      const check = (w?: number) =>
        dropNoop(rows, drag, to, w) ? null : { zone: to, ok: !dropIssue(rows, drag, to, w, state.budget) };
      m.set(undefined, check());
      for (const r of rows) m.set(r.p.id, check(r.p.id));
      return m;
    };
    return { S: mapZone("S"), B: mapZone("B") };
  }, [drag, rows, state.budget]);
  const zone = (to: Role) => ({
    onDragOver: (e: DragEvent) => {
      if (!drag || !drops) return;
      e.preventDefault();
      setOver(drops[to].get(target(e.target)) ?? null);
    },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(null);
      if (drag) onDrop(drag.id, to, target(e.target));
    },
  });
  const zoneCls = (to: Role) =>
    !drag || over?.zone !== to ? "" : over.ok ? "bg-[#ffd54a]/20 outline-2 outline-[#ffd54a]" : "bg-red-600/55 outline-2 outline-red-300";

  return (
    <section id="pitch" className="flex min-h-0 flex-1 flex-col scroll-mt-20 max-[1020px]:flex-none">
      <div className="my-team-pitch relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[20px] border border-[rgba(17,17,17,0.15)] bg-[linear-gradient(180deg,#14663f_0%,#0f5a37_100%)] px-[22px] pt-3 pb-4 max-[1020px]:flex-none max-[1020px]:px-2 max-[1020px]:pt-2.5 max-[1020px]:pb-2.5">
        <div className="pointer-events-none absolute top-1/2 left-1/2 h-[100px] w-[100px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/35" />
        <div className="relative z-[1] mb-2 flex flex-none items-center justify-between gap-3 max-[599px]:flex-wrap">
          <span className={ZONE}>{`Formation · ${formation}`}</span>
          <span className={`text-xs font-semibold max-[599px]:order-last max-[599px]:basis-full ${bad.length ? "text-[#ffd54a]" : "text-white/85"}`}>
            {pitchMsg ??
              (n < 11
                ? `XI ${n}/11 — pick ${11 - n} more`
                : bad.length
                  ? `Invalid XI — needs ${bad.join(", ")}.`
                  : "Valid XI ✓")}
          </span>
          <button
            type="button"
            onClick={() => dispatch({ type: "clear" })}
            className={`cursor-pointer rounded-full border border-white bg-white px-3 py-1 text-xs font-semibold text-[#111] ${FOCUS}`}
          >
            Clear squad
          </button>
        </div>
        {armedRow && (
          <div className="relative z-[1] mb-2 flex flex-none items-center justify-between gap-3 rounded-xl bg-[#ffd54a] px-3 py-2 text-xs font-semibold text-[#111]">
            <span>{`Swapping ${armedRow.p.name} — tap a ${armedRow.role === "S" ? "bench" : armedRow.p.pos === "GKP" ? "starting" : "starting or bench"} player`}</span>
            <button type="button" onClick={() => dispatch({ type: "swap", id: armedRow.p.id })} className={`cursor-pointer rounded-full border border-[#111] px-3 py-1 ${FOCUS}`}>
              Cancel
            </button>
          </div>
        )}
        <div className={`relative z-[1] flex min-h-0 flex-[4] flex-col rounded-xl p-1 transition-colors max-[1020px]:flex-none ${zoneCls("S")}`} {...zone("S")}>
          <div className={ROW}>{gk ? card(gk) : empties(1, "GKP")}</div>
          {LINES.map(line)}
        </div>
        <div className={`${ROW} mt-1 !mb-0 rounded-xl border border-white/25 bg-black/[0.22] px-3 py-2 transition-colors max-[599px]:flex-wrap max-[1020px]:px-1.5 max-[1020px]:py-1.5 ${zoneCls("B")}`} {...zone("B")}>
          <span className="self-center text-[11px] font-semibold tracking-[0.08em] text-white/85 uppercase max-[599px]:basis-full">{`Bench ${bench.length}/4`}</span>
          {bench.map((p) => card(p, true))}
          {empties(4 - bench.length, "Bench")}
        </div>
      </div>
    </section>
  );
});
