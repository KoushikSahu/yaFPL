import { memo, useMemo, useState, type Dispatch } from "react";
import { fitnessOf } from "@/lib/fitness";
import { initials } from "@/lib/format";
import { POSITIONS, type Player, type Pos } from "@/lib/types";
import { FOCUS } from "./Slot";
import { type Action, type Flash, type Row, squadIssue, xpAt } from "./state";

const SHOWN = 80; // rendering all ~670 rows is slow; search or a position filter narrows the rest
const NOTE = "rounded-xl border border-dashed border-border bg-bg p-3.5 text-[13px] text-muted";
const POS_BTN = `cursor-pointer rounded-full border border-border bg-bg px-[13px] py-[7px] text-xs font-semibold text-muted aria-pressed:border-[#111] aria-pressed:bg-[#111] aria-pressed:text-white max-[1020px]:min-h-9 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;

type Props = {
  setDragId: (id: number | null) => void;
  players: Player[];
  rows: Row[];
  left: number;
  budget: number;
  gi: number;
  selGw: number;
  available: boolean;
  flash: Flash | null;
  dispatch: Dispatch<Action>;
  replacing: Player | null;
  onDone: () => void;
  mobileHidden?: boolean;
};

export const Picker = memo(function Picker({ setDragId, players, rows, left, budget, gi, selGw, available, flash, dispatch, replacing, onDone, mobileHidden }: Props) {
  const [pos, setPos] = useState<Pos | "ALL">("ALL");
  const posF = replacing ? replacing.pos : pos;
  const [query, setQuery] = useState("");
  const [team, setTeam] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const teams = useMemo(() => [...new Set(players.map((p) => p.team))].sort(), [players]);
  const squad = useMemo(() => rows.map((r) => r.p), [rows]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const inSquad = new Set(squad.map((p) => p.id));
    const cap = maxPrice === "" ? Infinity : Number(maxPrice);
    return players
      .filter((p) => !inSquad.has(p.id) && (!team || p.team === team) && p.price <= cap && (posF === "ALL" || p.pos === posF) && (!replacing || !squadIssue(rows, p, replacing, budget)) && (!q || p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q)))
      .sort((a, b) => b.meta - a.meta);
  }, [players, squad, posF, query, team, maxPrice, rows, replacing, budget]);

  const pickMsg = flash?.where === "pickMsg" ? flash.text : null;

  const replacingRole = rows.find((r) => r.p.id === replacing?.id)?.role;
  const replaceWith = (p: Player) => {
    if (!replacing || !replacingRole) return;
    dispatch({ type: "drop", id: p.id, to: replacingRole, withId: replacing.id });
    onDone();
    document.getElementById("pitch")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <section id="picker" className={`flex min-h-0 flex-1 flex-col scroll-mt-20 rounded-2xl border border-border bg-white p-3.5 max-[1020px]:h-[75dvh] ${mobileHidden ? "max-[1020px]:hidden" : ""}`}>
      {replacing && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-[#ffd54a] px-3 py-2 text-xs font-semibold text-[#111]">
          <span>{`Replacing ${replacing.name} — pick a ${replacing.pos}`}</span>
          <button type="button" onClick={onDone} className={`cursor-pointer rounded-full border border-[#111] px-3 py-1 ${FOCUS}`}>
            Cancel
          </button>
        </div>
      )}
      <h2 className="mb-2 flex items-baseline justify-between font-display text-base font-bold tracking-[-0.01em]">
        Player picker
        <span title="Drag onto a pitch card to replace that player, or onto the pitch/bench to add" className="text-xs font-semibold text-muted">{`${list.length} · £${left.toFixed(1)}m left`}</span>
      </h2>
      <input
        type="search"
        placeholder="Search picker…"
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className={`mb-2 w-full rounded-full border border-border bg-bg px-4 py-1.5 text-sm max-[1020px]:min-h-10 ${FOCUS}`}
      />
      <div className="mb-2 flex flex-wrap gap-1.5">
        {(["ALL", ...POSITIONS] as const).map((p) => (
          <button key={p} type="button" aria-pressed={posF === p} disabled={!!replacing} onClick={() => setPos(p)} className={POS_BTN}>
            {p === "ALL" ? "All" : p}
          </button>
        ))}
      </div>
      <div className="mb-2 flex gap-2">
        <select aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value)} className={`min-w-0 flex-1 rounded-full border border-border bg-bg px-3 py-1.5 text-xs font-semibold max-[1020px]:min-h-10 ${FOCUS}`}>
          <option value="">All teams</option>
          {teams.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <input
          type="number"
          aria-label="Max price"
          placeholder="Max £m"
          min={4}
          step={0.1}
          value={maxPrice}
          onChange={(e) => setMaxPrice(e.target.value)}
          className={`w-24 rounded-full border border-border bg-bg px-3 py-1.5 text-xs font-semibold max-[1020px]:min-h-10 ${FOCUS}`}
        />
      </div>
      {pickMsg && <p className="mb-2.5 text-xs font-semibold text-[#a33b3b]">{pickMsg}</p>}
      {!available ? (
        <p className={NOTE}>Player data unavailable — start the API with task api:run, then reload.</p>
      ) : list.length === 0 ? (
        <p className={NOTE}>No players match.</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
          {list.slice(0, SHOWN).map((p) => {
            const issue = replacing ? null : squadIssue(rows, p, undefined, budget);
            const f = fitnessOf(p);
            return (
            <div
              key={p.id}
              draggable
              onDragStart={(e) => { e.dataTransfer.setData("text/plain", String(p.id)); e.dataTransfer.effectAllowed = "copy"; setDragId(p.id); }}
              onDragEnd={() => setDragId(null)}
              className={`flex flex-none cursor-grab flex-col gap-2 rounded-xl border p-[9px_10px] active:cursor-grabbing ${f ? `${f.bg} ${f.border}` : "border-border"}`}
            >
              <div className="flex items-center gap-2.5">
              <div
                className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-[9px] font-display text-[11px] font-bold text-white"
                style={{ background: p.colour }}
              >
                {initials(p.name)}
              </div>
              <div className="min-w-0">
                <div className="text-[13px] leading-[1.3] font-semibold">{p.name}</div>
                <div className="text-[11px] text-muted">{`${p.team} · ${p.pos} · £${p.price.toFixed(1)}m · GW${selGw} ${xpAt(p, gi).toFixed(1)} xPts`}</div>
                {f && <span className={`inline-block mt-0.5 text-[11px] font-semibold tracking-[0.02em] border rounded-full px-[9px] py-0.5 whitespace-nowrap ${f.pill}`}>{f.badge}</span>}
              </div>
              <div className="ml-auto flex-none rounded-lg bg-[#111] px-[9px] py-1 font-display text-sm font-bold text-white">{p.meta.toFixed(1)}</div>
              <button
                type="button"
                onClick={() => (replacing ? replaceWith(p) : dispatch({ type: "add", id: p.id, where: "pickMsg" }))}
                className={`min-h-9 max-[1020px]:min-h-10 flex-none cursor-pointer rounded-full border border-[#111] bg-white px-[13px] py-[7px] text-xs font-semibold enabled:hover:bg-[#111] enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
                disabled={!!issue}
                title={issue ?? undefined}
              >
                {replacing ? "Replace" : "Add"}
              </button>
              </div>
              {f?.news && <p className={`text-[11px] font-medium break-words ${f.text}`}>{f.news}</p>}
              <div className="grid grid-cols-5 gap-1" title="Next 5 fixtures · expected points">
                {p.next.map((g, i) => (
                  <div key={i} className="rounded-md bg-bg px-1 py-0.5 text-center leading-tight">
                    <div className="text-[10px] text-muted">{`${g.opp}${g.venue === "H" ? "" : "*"}`}</div>
                    <div className="font-display text-xs font-semibold">{g.xp.toFixed(1)}</div>
                  </div>
                ))}
              </div>
            </div>
            );
          })}
        </div>
      )}
    </section>
  );
});
