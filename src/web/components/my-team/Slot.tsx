import type { Dispatch } from "react";
import { fitnessOf } from "@/lib/fitness";
import type { Player } from "@/lib/types";
import type { Action } from "./state";

export const SHIRT = "M10 3 L3 7 L6 13 L9 11.5 L9 33 L31 33 L31 11.5 L34 13 L37 7 L30 3 Q25 7 20 7 Q15 7 10 3 Z";
export const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d8a5c]";

type Props = {
  p: Player;
  captain: boolean;
  vice: boolean;
  armed: boolean;
  bench?: boolean;
  xp: number;
  opp: string;
  selGw: number;
  dispatch: Dispatch<Action>;
  setDragId: (id: number | null) => void;
  onTap: () => void;
};

export function Slot({ p, captain, vice, armed, bench = false, xp, opp, selGw, dispatch, setDragId, onTap }: Props) {
  const f = fitnessOf(p);
  const benchOutfield = bench && p.pos !== "GKP";
  return (
    <div
      data-pid={p.id}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", String(p.id)); e.dataTransfer.effectAllowed = "move"; setDragId(p.id); }}
      onDragEnd={() => setDragId(null)}
      className={`relative h-full max-h-[118px] w-[112px] cursor-grab rounded-xl border-2 px-2 py-1.5 text-center transition-[border-color,transform] duration-150 hover:-translate-y-0.5 max-[1020px]:h-auto max-[1020px]:max-h-none max-[1020px]:w-auto max-[1020px]:min-w-0 max-[1020px]:max-w-[80px] max-[1020px]:flex-1 max-[1020px]:px-0.5 max-[1020px]:py-1 ${f ? f.bg : "bg-white"} ${armed ? "border-[#ffd54a] shadow-[0_0_0_3px_rgba(255,213,74,0.55)]" : f ? f.border : "border-transparent"}`}
    >
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); dispatch({ type: "lead", id: p.id, which: "C" }); }}
        aria-label={`Make ${p.name} captain`}
        aria-pressed={captain}
        title="Make captain (starters only)"
        className={`absolute -top-2 -left-2 h-[22px] w-[22px] rounded-full border-none text-[11px] leading-none font-bold text-[#111] max-[1020px]:hidden ${captain ? "bg-[#ffd54a]" : "bg-white"} ${FOCUS}`}
      >
        C
      </button>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); dispatch({ type: "lead", id: p.id, which: "V" }); }}
        aria-label={`Make ${p.name} vice-captain`}
        aria-pressed={vice}
        title="Make vice-captain (starters only)"
        className={`absolute -bottom-2 -left-2 min-w-[22px] rounded-[11px] border border-[#111] px-1 text-[10px] leading-none font-bold h-[22px] max-[1020px]:hidden ${vice ? "bg-[#111] text-white" : "bg-white text-[#111]"} ${FOCUS}`}
      >
        V
      </button>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); dispatch({ type: "remove", id: p.id }); }}
        aria-label={`Remove ${p.name}`}
        className={`absolute -top-2 -right-2 h-[22px] w-[22px] rounded-full border-none bg-[#111] text-[13px] leading-none text-white max-[1020px]:hidden ${FOCUS}`}
      >
        ×
      </button>
      {(captain || vice) && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-0 -left-0.5 hidden h-4 w-4 items-center justify-center rounded-full text-[10px] leading-none font-bold max-[1020px]:flex ${captain ? "bg-[#ffd54a] text-[#111]" : "bg-[#111] text-white"}`}
        >
          {captain ? "C" : "V"}
        </span>
      )}
      <div className={`flex justify-center ${f ? "min-[1021px]:hidden" : ""}`}>
        <svg viewBox="0 0 40 36" className="block h-[clamp(18px,3.4vh,30px)] w-[clamp(18px,3.4vh,30px)] max-[1020px]:h-4 max-[1020px]:w-4" aria-hidden="true">
          <path d={SHIRT} fill={p.colour} stroke="rgba(0,0,0,0.18)" strokeWidth={1} />
        </svg>
      </div>
      <button
        type="button"
        onClick={onTap}
        aria-label={`Select ${p.name}`}
        className={`block w-full cursor-pointer truncate rounded-sm text-xs leading-[1.3] font-semibold max-[1020px]:text-[11px] ${FOCUS}`}
      >
        {p.name}
      </button>
      {f && (
        <div title={`${f.badge}${f.news ? ` — ${f.news}` : ""}`} className={`text-[10px] leading-[1.3] font-semibold truncate max-[1020px]:whitespace-normal max-[1020px]:break-words ${f.text}`}>
          {f.badge}
        </div>
      )}
      <div className="text-[10px] font-semibold tracking-[0.03em] text-muted uppercase [@media(max-height:800px)]:hidden max-[1020px]:hidden">{`${p.club} £${p.price.toFixed(1)} · vs ${opp}`}</div>
      <div className="mt-0.5 flex items-center justify-center gap-1.5 max-[1020px]:gap-1">
        <span className="rounded-[7px] bg-[#111] px-1.5 py-px font-display text-xs font-bold text-white max-[1020px]:px-1 max-[1020px]:text-[11px]">{p.meta.toFixed(1)}</span>
        <span title={`GW${selGw} expected points`} className="text-[11px] font-bold text-green">
          {xp.toFixed(1)}
          <span className="max-[599px]:hidden">{" xP"}</span>
        </span>
      </div>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); dispatch({ type: "swap", id: p.id }); }}
        aria-label={benchOutfield ? `Swap ${p.name} with a starter or another bench player` : `Swap ${p.name} between starters and bench`}
        title={benchOutfield ? "Swap starter / reorder bench" : "Swap starter / bench"}
        className={`absolute -right-2 -bottom-2 h-[22px] w-[22px] rounded-full border border-[#111] bg-white text-[11px] leading-none font-bold text-[#111] max-[1020px]:hidden ${FOCUS}`}
      >
        ⇄
      </button>
    </div>
  );
}

export function EmptySlot({ label }: { label: string }) {
  return (
    <div className="flex h-full max-h-[118px] w-[112px] flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-white/55 bg-white/[0.14] px-2 text-center text-white max-[1020px]:h-auto max-[1020px]:max-h-none max-[1020px]:min-h-[60px] max-[1020px]:w-auto max-[1020px]:min-w-0 max-[1020px]:max-w-[80px] max-[1020px]:flex-1 max-[1020px]:px-0.5">
      <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.22] text-lg font-semibold max-[1020px]:h-5 max-[1020px]:w-5 max-[1020px]:text-sm">+</div>
      <div className="text-xs font-semibold max-[1020px]:text-[11px]">{label}</div>
    </div>
  );
}
