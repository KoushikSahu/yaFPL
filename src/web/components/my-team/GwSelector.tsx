import type { Dispatch } from "react";
import { FOCUS } from "./Slot";
import type { Action } from "./state";

type Props = {
  gws: number[];
  selGw: number;
  total: number | null;
  hasCaptain: boolean;
  canOptimize: boolean;
  onOptimize: () => void;
  optimizeMsg: string | null;
  dispatch: Dispatch<Action>;
};

export function GwSelector({ gws, selGw, total, hasCaptain, canOptimize, onOptimize, optimizeMsg, dispatch }: Props) {
  return (
    <div className="mb-2 flex-none">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">Gameweek</span>
        <div role="group" aria-label="Gameweek selector" className="inline-flex gap-1 rounded-full border border-border bg-white p-1 max-[1020px]:max-w-full max-[1020px]:overflow-x-auto">
          {gws.map((gw) => (
            <button
              key={gw}
              data-gw={gw}
              type="button"
              aria-pressed={gw === selGw}
              onClick={() => dispatch({ type: "gw", gw })}
              className={`cursor-pointer rounded-full px-3.5 py-1 text-[13px] font-semibold text-muted aria-pressed:bg-[#111] aria-pressed:text-white max-[1020px]:min-h-10 max-[1020px]:px-4 max-[1020px]:py-2 ${FOCUS}`}
            >
              {`GW${gw}`}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <div className="font-display text-base font-bold">
            {total === null ? (
              "—"
            ) : (
              <>
                {`GW${selGw} · ${total.toFixed(1)}`}
                <small className="text-xs font-semibold text-muted">{` xPts${hasCaptain ? " incl. C" : ""}`}</small>
              </>
            )}
          </div>
          <button
            type="button"
            disabled={!canOptimize}
            onClick={onOptimize}
            className={`cursor-pointer rounded-full border border-[#111] bg-[#111] px-3.5 py-1.5 text-[13px] font-semibold text-white hover:bg-black disabled:cursor-not-allowed disabled:opacity-40 max-[1020px]:min-h-10 max-[1020px]:px-4 max-[1020px]:py-2 ${FOCUS}`}
          >
            Optimize GW
          </button>
        </div>
      </div>
      {optimizeMsg && (
        <p role="status" className={`mt-1.5 text-xs font-semibold ${optimizeMsg.startsWith("Cannot optimize") ? "text-[#a33b3b]" : "text-muted"}`}>
          {optimizeMsg}
        </p>
      )}
    </div>
  );
}
