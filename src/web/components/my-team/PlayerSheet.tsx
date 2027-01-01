import { type Dispatch, useEffect, useRef } from "react";
import { fitnessOf } from "@/lib/fitness";
import type { Player } from "@/lib/types";
import { FOCUS, SHIRT } from "./Slot";
import { type Action, type Role, oppAt, xpAt } from "./state";

const BTN = `min-h-11 w-full cursor-pointer rounded-xl border border-[#111] bg-white px-4 py-2.5 text-left text-sm font-semibold aria-pressed:bg-[#111] aria-pressed:text-white disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;

type Props = {
  p: Player;
  role: Role;
  captain: boolean;
  vice: boolean;
  gi: number;
  selGw: number;
  dispatch: Dispatch<Action>;
  onReplace: (id: number) => void;
  onClose: () => void;
};

// Mounted only while open; the native dialog handles Escape, focus and the inert page.
export function PlayerSheet({ p, role, captain, vice, gi, selGw, dispatch, onReplace, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const done = (fn: () => void) => () => {
    ref.current?.close();
    fn();
    onClose();
  };
  const starter = role === "S";
  const f = fitnessOf(p);

  return (
    <dialog
      ref={ref}
      aria-label={p.name}
      onCancel={(e) => {
        e.preventDefault();
        ref.current?.close();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          ref.current?.close();
          onClose();
        }
      }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-full overflow-y-auto rounded-t-2xl border-0 bg-white p-0 text-[#111] backdrop:bg-black/40"
    >
      <div className="grid gap-2.5 p-5">
        <div className="flex items-center gap-3">
          <svg viewBox="0 0 40 36" className="h-11 w-11 flex-none" aria-hidden="true">
            <path d={SHIRT} fill={p.colour} stroke="rgba(0,0,0,0.18)" strokeWidth={1} />
          </svg>
          <div className="min-w-0">
            <div className="truncate font-display text-lg font-bold tracking-[-0.01em]">{p.name}</div>
            <div className="text-xs font-semibold text-muted">{`${p.team} · ${p.pos} · £${p.price.toFixed(1)}m`}</div>
            <div className="text-xs font-semibold text-muted">{`GW${selGw} vs ${oppAt(p, gi)} · ${xpAt(p, gi).toFixed(1)} xP · Meta ${p.meta.toFixed(1)}`}</div>
          </div>
        </div>
        {f && (
          <div className={`rounded-xl border p-3 ${f.bg} ${f.border}`}>
            <span className={`inline-block text-[11px] font-semibold tracking-[0.02em] border rounded-full px-[9px] py-0.5 whitespace-nowrap ${f.pill}`}>{f.badge}</span>
            {f.news && <p className={`mt-1.5 text-xs font-medium break-words ${f.text}`}>{f.news}</p>}
          </div>
        )}
        <button type="button" aria-pressed={captain} disabled={!starter} onClick={done(() => dispatch({ type: "lead", id: p.id, which: "C" }))} className={BTN}>
          Make captain
        </button>
        <button type="button" aria-pressed={vice} disabled={!starter} onClick={done(() => dispatch({ type: "lead", id: p.id, which: "V" }))} className={BTN}>
          Make vice-captain
        </button>
        {!starter && <p className="text-xs text-muted">Captain and vice-captain must be starters.</p>}
        <button type="button" onClick={done(() => dispatch({ type: "swap", id: p.id }))} className={BTN}>
          {`Swap with a ${starter ? "bench" : p.pos === "GKP" ? "starting" : "starting or bench"} player`}
        </button>
        <button type="button" onClick={done(() => dispatch({ type: "drop", id: p.id, to: starter ? "B" : "S" }))} className={BTN}>
          {starter ? "Move to bench" : "Move to XI"}
        </button>
        <button type="button" onClick={done(() => onReplace(p.id))} className={BTN}>
          {`Replace with another ${p.pos}`}
        </button>
        <button type="button" onClick={done(() => dispatch({ type: "remove", id: p.id }))} className={`${BTN} !border-[#f0c6c6] text-[#a33b3b]`}>
          Remove from squad
        </button>
      </div>
    </dialog>
  );
}
