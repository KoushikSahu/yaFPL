import { memo, type Dispatch } from "react";
import { MAX_SLOTS_FOR_SEARCH, type Combo, type Transfer } from "@/lib/combos";
import { POSITIONS, type Pos } from "@/lib/types";
import { FOCUS } from "./Slot";
import type { Action, Flash } from "./state";

const NOTE = "rounded-xl border border-dashed border-border bg-bg p-3.5 text-[13px] text-muted";

type Props = {
  available: boolean;
  need: Pos[];
  combos: Combo[];
  transfers: Transfer[];
  budget: number;
  flash: Flash | null;
  dispatch: Dispatch<Action>;
  mobileHidden?: boolean;
  onApplyCombo: (ids: number[]) => void;
  onApplyTransfer: (out: number, incoming: number) => void;
};

function TransferList({ transfers, onApplyTransfer }: { transfers: Transfer[]; onApplyTransfer: (out: number, incoming: number) => void }) {
  if (transfers.length === 0) return <p className={NOTE}>Squad complete and no affordable transfer raises Meta.</p>;
  return (
    <>
      {transfers.map((t) => (
        <div key={t.out.id} className="mb-2.5 rounded-xl border border-border bg-bg p-3 last:mb-0">
          <div className="mb-2 flex items-center justify-between text-[13px]">
            <span className="font-display font-bold">{`${t.out.name} → ${t.in.name}`}</span>
            <span className="text-xs font-semibold text-green">{`+${t.gain.toFixed(1)} Meta`}</span>
          </div>
          <div className="mb-2.5 text-[13px] text-muted">{`${t.in.pos} · £${t.out.price.toFixed(1)}m → £${t.in.price.toFixed(1)}m`}</div>
          <button
            type="button"
            onClick={() => onApplyTransfer(t.out.id, t.in.id)}
            className={`min-h-[42px] w-full cursor-pointer rounded-[10px] border border-[#111] bg-[#111] px-2.5 py-2.5 text-[13px] font-semibold text-white hover:bg-black ${FOCUS}`}
          >
            Apply transfer
          </button>
        </div>
      ))}
    </>
  );
}

function SinglesList({ need, combos, budget, dispatch }: { need: Pos[]; combos: Combo[]; budget: number; dispatch: Dispatch<Action> }) {
  const bestOf = (pos: Pos) => combos.find((c) => c.picks[0].pos === pos)?.picks[0];
  return (
    <>
      <p className={NOTE}>
        {`Fill down to 6 or fewer empty slots to unlock full combination search. Best single values under £${budget.toFixed(1)}m:`}
      </p>
      {POSITIONS.filter((pos) => need.includes(pos)).map((pos) => {
        const best = bestOf(pos);
        return best ? (
          <div key={pos} className="mt-2.5 rounded-xl border border-border bg-bg p-3">
            <div className="mb-2 font-display text-[13px] font-bold">{`Best ${pos}`}</div>
            <button
              type="button"
              onClick={() => dispatch({ type: "add", id: best.id, where: "comboMsg" })}
              className={`w-full cursor-pointer rounded-[10px] border border-[#111] bg-[#111] px-2.5 py-2.5 text-[13px] font-semibold text-white hover:bg-black ${FOCUS}`}
            >
              {`Add ${best.name} · ${best.meta.toFixed(1)} Meta · £${best.price.toFixed(1)}m`}
            </button>
          </div>
        ) : null;
      })}
    </>
  );
}

function ComboList({ combos, onApplyCombo }: { combos: Combo[]; onApplyCombo: (ids: number[]) => void }) {
  return (
    <>
      {combos.map((c, i) => (
        <div key={c.picks.map((p) => p.id).join("-")} className="mb-2.5 rounded-xl border border-border bg-bg p-3 last:mb-0">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-display text-[13px] font-bold">{`Combo ${i + 1}`}</span>
            <span className="text-xs font-semibold text-green">{`${c.meta.toFixed(1)} Meta · £${c.cost.toFixed(1)}m`}</span>
          </div>
          <ul className="mb-2.5 flex list-none flex-col gap-1 p-0">
            {c.picks.map((p) => (
              <li key={p.id} className="flex justify-between gap-2 text-[13px]">
                <span>{p.name}</span>
                <span className="font-display font-semibold text-muted">{`${p.pos} · £${p.price.toFixed(1)}m`}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => onApplyCombo(c.picks.map((p) => p.id))}
            className={`min-h-[42px] w-full cursor-pointer rounded-[10px] border border-[#111] bg-[#111] px-2.5 py-2.5 text-[13px] font-semibold text-white hover:bg-black ${FOCUS}`}
          >
            {`Apply combo ${i + 1}`}
          </button>
        </div>
      ))}
    </>
  );
}

export const Combos = memo(function Combos({ available, need, combos, transfers, budget, flash, dispatch, mobileHidden, onApplyCombo, onApplyTransfer }: Props) {
  if (!available) return null;
  const comboMsg = flash?.where === "comboMsg" ? flash.text : null;
  const singles = need.length > MAX_SLOTS_FOR_SEARCH;

  let body;
  if (need.length === 0) body = <TransferList transfers={transfers} onApplyTransfer={onApplyTransfer} />;
  else if (singles) body = <SinglesList need={need} combos={combos} budget={budget} dispatch={dispatch} />;
  else if (combos.length === 0) body = <p className={NOTE}>{`No combination of ${need.length} fits £${budget.toFixed(1)}m — remove a pricier pick first.`}</p>;
  else body = <ComboList combos={combos} onApplyCombo={onApplyCombo} />;

  return (
    <section id="combos" className={`flex min-h-0 flex-1 flex-col rounded-2xl border border-border bg-white p-3.5 ${mobileHidden ? "max-[1020px]:hidden" : ""}`}>
      <h2 title="Best total Meta for the exact slots you still need, inside the money you have left. Top 5 shown." className="mb-2 flex items-baseline justify-between gap-2 font-display text-base font-bold tracking-[-0.01em]">
        <span>Smart combinations</span>
        <span className="text-xs font-semibold text-muted">{need.length === 0 ? `Transfers · £${budget.toFixed(1)}m left` : `${need.length} left · £${budget.toFixed(1)}m`}</span>
      </h2>
      {comboMsg && <p role="status" className={`mb-2.5 text-xs font-semibold ${flash?.tone === "info" ? "text-[#0d6c46]" : "text-[#a33b3b]"}`}>{comboMsg}</p>}
      <div className="min-h-0 flex-1 overflow-auto max-[1020px]:overflow-visible">{body}</div>
    </section>
  );
});
