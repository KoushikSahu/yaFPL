"use client";

import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { Header } from "@/components/nav/Header";
import { computeCombos, computeTransfers } from "@/lib/combos";
import type { Bundle } from "@/lib/types";
import { Budget } from "./Budget";
import { Combos } from "./Combos";
import { GwSelector } from "./GwSelector";
import { Picker } from "./Picker";
import { Pitch } from "./Pitch";
import { PlayerSheet } from "./PlayerSheet";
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

  const captain = rows.find((r) => r.p.id === state.captain)?.p;
  const total = data
    ? starters(rows).reduce((sum, r) => sum + xpAt(r.p, gi), 0) + (captain ? xpAt(captain, gi) : 0)
    : null;

  const sheetRow = rows.find((r) => r.p.id === sheetId) ?? null;
  const replacing = rows.find((r) => r.p.id === replaceId)?.p ?? null;

  const onReplace = useCallback((id: number) => {
    setReplaceId(id);
    document.getElementById("picker")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  const onDone = useCallback(() => setReplaceId(null), []);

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
          <aside className="flex min-h-0 flex-col gap-3">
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
            />
            <Combos available={!!data} need={need} combos={combos} transfers={transfers} budget={left} flash={state.flash} dispatch={dispatch} />
          </aside>
        </div>
      </main>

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
