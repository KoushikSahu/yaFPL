"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Header } from "@/components/nav/Header";
import { DisclaimerFooter } from "@/components/DisclaimerFooter";
import { combosBadge, computeCombos, computeTransfers } from "@/lib/combos";
import type { Bundle } from "@/lib/types";
import { Budget } from "./Budget";
import { Combos } from "./Combos";
import { GwSelector } from "./GwSelector";
import { Picker } from "./Picker";
import { Pitch } from "./Pitch";
import { PlayerSheet } from "./PlayerSheet";
import { FOCUS } from "./Slot";
import { optimizeGw } from "./optimize";
import { type Role, initialState, loadSaved, makeReducer, missingSlots, saveSquad, spentOf, starters, toRows, xpAt } from "./state";
import "./my-team.css";

export function MyTeam({ data }: { data: Bundle | null }) {
  const players = useMemo(() => data?.players ?? [], [data]);
  const gws = data?.gws ?? [];
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const reducer = useMemo(() => makeReducer(byId), [byId]);
  const [state, dispatch] = useReducer(reducer, gws[0] ?? 0, initialState);

  const [dragId, setDragId] = useState<number | null>(null);
  const drag = dragId === null ? null : (byId.get(dragId) ?? null);
  const [sheetId, setSheetId] = useState<number | null>(null);
  const [replaceId, setReplaceId] = useState<number | null>(null);
  const [asideTab, setAsideTab] = useState<"picker" | "combos">("picker");
  const pendingPitchScroll = useRef(false);
  const pickerTabRef = useRef<HTMLButtonElement>(null);
  const combosTabRef = useRef<HTMLButtonElement>(null);

  const onDrop = useCallback((id: number, to: Role, withId?: number) => {
    setDragId(null);
    dispatch({ type: "drop", id, to, withId });
  }, [dispatch]);

  // Restore needs the player list to rebuild rows; until then nothing is saved, so a stored team is never overwritten.
  useEffect(() => {
    if (data && !state.hydrated) dispatch({ type: "restore", saved: loadSaved(data.season) });
  }, [data, state.hydrated]);

  useEffect(() => {
    if (data && state.hydrated) saveSquad(data.season, state.squad, state.captain, state.vice, state.budget);
  }, [data, state.hydrated, state.squad, state.captain, state.vice, state.budget]);

  useEffect(() => {
    if (!state.flash) return;
    const t = setTimeout(() => dispatch({ type: "clearFlash" }), 4500);
    return () => clearTimeout(t);
  }, [state.flash]);

  const rows = useMemo(() => toRows(state.squad, byId), [state.squad, byId]);
  // Membership only: role changes must not rerun the combo search.
  const squadKey = useMemo(() => rows.map((r) => r.p.id).sort((a, b) => a - b).join(","), [rows]);
  const squad = useMemo(
    () => squadKey.split(",").flatMap((id) => (id ? (byId.get(Number(id)) ?? []) : [])),
    [squadKey, byId],
  );
  const spent = useMemo(() => spentOf(rows.map((r) => r.p)), [rows]);
  const left = +(state.budget - spent).toFixed(1);
  const gi = gws.indexOf(state.selGw);
  const need = useMemo(() => missingSlots(squad), [squad]);
  const transfers = useMemo(
    () => (data && need.length === 0 ? computeTransfers(players, squad, left) : []),
    [data, players, squad, need, left],
  );
  const combos = useMemo(
    () => (data ? computeCombos(players, squad, need, left) : []),
    [data, players, squad, need, left],
  );
  const badge = useMemo(
    () => (data ? combosBadge(need.length, combos.length, transfers.length) : null),
    [data, need.length, combos.length, transfers.length],
  );

  const captain = rows.find((r) => r.p.id === state.captain)?.p;
  const total = data
    ? starters(rows).reduce((sum, r) => sum + xpAt(r.p, gi), 0) + (captain ? xpAt(captain, gi) : 0)
    : null;

  const sheetRow = rows.find((r) => r.p.id === sheetId) ?? null;
  const replacing = rows.find((r) => r.p.id === replaceId)?.p ?? null;

  const selectAsideTab = useCallback((tab: "picker" | "combos") => {
    setAsideTab(tab);
    if (tab === "combos") setReplaceId(null);
  }, []);
  const onReplace = useCallback((id: number) => {
    setReplaceId(id);
    setAsideTab("picker");
    document.getElementById("team-tools")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  const onDone = useCallback(() => setReplaceId(null), []);
  const onApplyCombo = useCallback((ids: number[]) => {
    if (ids.length === 0) return;
    setReplaceId(null);
    pendingPitchScroll.current = true;
    dispatch({ type: "applyCombo", ids });
  }, [dispatch]);
  const onApplyTransfer = useCallback((out: number, incoming: number) => {
    setReplaceId(null);
    pendingPitchScroll.current = true;
    dispatch({ type: "transfer", out, in: incoming });
  }, [dispatch]);

  useEffect(() => {
    if (!pendingPitchScroll.current) return;
    pendingPitchScroll.current = false;
    if (state.flash?.where === "comboMsg" && state.flash.tone !== "info") return;
    if (window.matchMedia("(max-width: 1020px)").matches) {
      document.getElementById("pitch")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [state.squad, state.flash]);

  const canOptimize = Boolean(data && state.hydrated && gi >= 0 && players.some((p) => gi < p.xp.length));
  const onOptimize = useCallback(() => {
    if (!canOptimize) return;
    const res = optimizeGw({ players, rows, budget: state.budget, gi, captain: state.captain, vice: state.vice });
    if (!res.ok) {
      dispatch({
        type: "optimize",
        message: `Cannot optimize for GW${state.selGw} — no legal squad fits the current budget and club limits.`,
      });
      return;
    }
    if (!res.changed) {
      dispatch({ type: "optimize", message: `Already optimal for GW${state.selGw}.` });
      return;
    }
    setReplaceId(null);
    setSheetId(null);
    dispatch({
      type: "optimize",
      squad: res.entries,
      captain: res.captain,
      vice: res.vice,
      message:
        res.added > 0
          ? `Filled ${res.added} slot${res.added === 1 ? "" : "s"} and optimized for GW${state.selGw} · ${res.total.toFixed(1)} xPts`
          : `Optimized for GW${state.selGw} · ${res.total.toFixed(1)} xPts`,
    });
  }, [canOptimize, players, rows, state.budget, gi, state.captain, state.vice, state.selGw]);

  return (
    <div className="flex min-h-dvh flex-col min-[1021px]:h-dvh min-[1021px]:overflow-hidden">
      <Header>
        <span className="text-[13px] font-semibold text-muted">{`£${left.toFixed(1)}m left`}</span>
      </Header>

      <main className="mx-auto min-h-0 w-full max-w-[1280px] flex-1 px-8 py-3 max-[599px]:px-[18px]">
        <div className="grid h-full grid-cols-[minmax(0,1fr)_360px] gap-5 max-[1020px]:h-auto max-[1020px]:grid-cols-1">
          <div className="flex min-h-0 min-w-0 flex-col">
            <Budget rows={rows} budget={state.budget} spent={spent} left={left} dispatch={dispatch} />
            <GwSelector
              gws={gws}
              selGw={state.selGw}
              total={total}
              hasCaptain={!!captain}
              canOptimize={canOptimize}
              onOptimize={onOptimize}
              optimizeMsg={state.flash?.where === "optimizeMsg" ? state.flash.text : null}
              dispatch={dispatch}
            />
            <Pitch rows={rows} gi={gi} state={state} drag={drag} dispatch={dispatch} setDragId={setDragId} onDrop={onDrop} onOpen={setSheetId} />
          </div>
          <aside id="team-tools" className="flex min-h-0 scroll-mt-20 flex-col gap-3">
            {data && (
              <div
                role="tablist"
                aria-label="Squad tools"
                className="hidden max-[1020px]:grid grid-cols-2 gap-1 rounded-2xl border border-border bg-white p-1.5"
                onKeyDown={(e) => {
                  let next: "picker" | "combos" | null = null;
                  if (e.key === "ArrowLeft" || e.key === "ArrowRight") next = asideTab === "picker" ? "combos" : "picker";
                  else if (e.key === "Home") next = "picker";
                  else if (e.key === "End") next = "combos";
                  if (!next) return;
                  e.preventDefault();
                  selectAsideTab(next);
                  (next === "picker" ? pickerTabRef : combosTabRef).current?.focus();
                }}
              >
                <button
                  ref={pickerTabRef}
                  type="button"
                  role="tab"
                  id="tab-picker"
                  aria-controls="picker"
                  aria-selected={asideTab === "picker"}
                  tabIndex={asideTab === "picker" ? 0 : -1}
                  onClick={() => selectAsideTab("picker")}
                  className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold transition-colors ${asideTab === "picker" ? "bg-[#111] text-white" : "text-muted hover:text-fg"} ${FOCUS}`}
                >
                  Player picker
                </button>
                <button
                  ref={combosTabRef}
                  type="button"
                  role="tab"
                  id="tab-combos"
                  aria-controls="combos"
                  aria-selected={asideTab === "combos"}
                  tabIndex={asideTab === "combos" ? 0 : -1}
                  onClick={() => selectAsideTab("combos")}
                  className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold transition-colors ${asideTab === "combos" ? "bg-[#111] text-white" : "text-muted hover:text-fg"} ${FOCUS}`}
                >
                  <span>Smart combos</span>
                  {badge && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                        badge.tone === "ready"
                          ? asideTab === "combos"
                            ? "bg-[#0d8a5c] text-white"
                            : "bg-[#e7f6ee] text-[#0d6c46]"
                          : asideTab === "combos"
                            ? "bg-white/20 text-white"
                            : "bg-bg text-muted"
                      }`}
                    >
                      {badge.label}
                    </span>
                  )}
                </button>
              </div>
            )}
            <Picker
              setDragId={setDragId}
              players={players}
              rows={rows}
              left={left}
              budget={state.budget}
              gi={gi}
              selGw={state.selGw}
              available={!!data}
              flash={state.flash}
              dispatch={dispatch}
              replacing={replacing}
              onDone={onDone}
              mobileHidden={!!data && asideTab !== "picker"}
            />
            <Combos
              available={!!data}
              need={need}
              combos={combos}
              transfers={transfers}
              budget={left}
              flash={state.flash}
              dispatch={dispatch}
              mobileHidden={asideTab !== "combos"}
              onApplyCombo={onApplyCombo}
              onApplyTransfer={onApplyTransfer}
            />
          </aside>
        </div>
      </main>

      <DisclaimerFooter />

      {sheetRow && (
        <PlayerSheet
          key={sheetRow.p.id}
          p={sheetRow.p}
          role={sheetRow.role}
          captain={state.captain === sheetRow.p.id}
          vice={state.vice === sheetRow.p.id}
          gi={gi}
          selGw={state.selGw}
          dispatch={dispatch}
          onReplace={onReplace}
          onClose={() => setSheetId(null)}
        />
      )}
    </div>
  );
}
