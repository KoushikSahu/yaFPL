import { useEffect, useRef } from "react";
import type { Pos, Team } from "@/lib/types";

const POSITIONS: Pos[] = ["GKP", "DEF", "MID", "FWD"];
const FOCUS = "focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2";
const GROUP = "border-t border-border pt-[18px] flex flex-col gap-3";
const LABEL = "text-[11px] font-semibold tracking-[0.06em] uppercase text-muted";
const SWITCH_TRACK = [
  "absolute inset-0 bg-[rgba(17,17,17,0.2)] rounded-full transition-colors duration-200 pointer-events-none",
  "peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-accent peer-focus-visible:outline-offset-2",
  "after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:w-[18px] after:h-[18px] after:bg-white after:rounded-full",
  "after:shadow-[0_1px_2px_rgba(0,0,0,0.2)] after:transition-[left] after:duration-200 peer-checked:after:left-[21px]",
].join(" ");

function toggle<T>(xs: T[], x: T): T[] {
  return xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x];
}

type Props = {
  open: boolean;
  teams: Team[];
  pos: Pos[]; setPos: (v: Pos[]) => void;
  clubs: string[]; setClubs: (v: string[]) => void;
  PMIN: number; PMAX: number;
  maxPrice: number; setMaxPrice: (v: number) => void;
  fitOnly: boolean; setFitOnly: (v: boolean) => void;
  diffOnly: boolean; setDiffOnly: (v: boolean) => void;
  onReset: () => void;
  onApply: () => void;
  onClose: () => void;
};

export function PlayerFilters(props: Props) {
  const { open, teams, pos, setPos, clubs, setClubs, PMIN, PMAX, maxPrice, setMaxPrice, fitOnly, setFitOnly, diffOnly, setDiffOnly, onReset, onApply, onClose } = props;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) closeRef.current?.focus(); }, [open]);
  return (
    <aside
      id="players-filters"
      aria-label="Player filters"
      role={open ? "dialog" : undefined}
      aria-modal={open || undefined}
      className={`bg-white border border-border rounded-2xl flex flex-col min-h-0 overflow-hidden max-[1020px]:fixed max-[1020px]:inset-0 max-[1020px]:z-50 max-[1020px]:rounded-none max-[1020px]:border-0 max-[1020px]:overscroll-contain ${open ? "" : "max-[1020px]:hidden"}`}
    >
      <div className="flex-1 min-h-0 overflow-y-auto p-[22px] flex flex-col gap-[22px]">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-[17px] font-bold tracking-[-0.01em]">Filters</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onReset}
              className={`bg-transparent border-none text-muted text-[13px] font-semibold tracking-[0.02em] cursor-pointer underline underline-offset-[3px] hover:text-fg ${FOCUS}`}
            >
              Reset all
            </button>
            <button
              type="button"
              aria-label="Close filters"
              ref={closeRef}
              onClick={onClose}
              className={`hidden max-[1020px]:inline-flex w-10 h-10 items-center justify-center rounded-full text-2xl leading-none text-fg cursor-pointer hover:bg-surface ${FOCUS}`}
            >
              ×
            </button>
          </div>
        </div>

        <div className={GROUP}>
          <span className={LABEL}>Position</span>
          <div className="grid grid-cols-4 gap-2">
            {POSITIONS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={pos.includes(p)}
                onClick={() => setPos(toggle(pos, p))}
                className={`border border-border bg-surface rounded-[10px] py-2.5 px-1 max-[1020px]:min-h-10 text-[13px] font-semibold text-muted cursor-pointer text-center transition-all duration-150 aria-pressed:bg-fg aria-pressed:border-fg aria-pressed:text-white ${FOCUS}`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className={GROUP}>
          <span className={LABEL}>Club</span>
          <div className="flex flex-col gap-0.5 max-h-[228px] overflow-auto pr-1">
            {teams.map((t) => (
              <label key={t.code} className="flex items-center gap-2.5 py-[7px] px-2 max-[1020px]:min-h-10 rounded-lg cursor-pointer text-sm text-fg hover:bg-surface">
                <input
                  type="checkbox"
                  checked={clubs.includes(t.code)}
                  onChange={() => setClubs(toggle(clubs, t.code))}
                  className={`accent-accent w-4 h-4 ${FOCUS}`}
                />
                <span>{t.name}</span>
                <span className="ml-auto font-display text-xs text-muted">{t.code}</span>
              </label>
            ))}
          </div>
        </div>

        <div className={GROUP}>
          <span className={LABEL}>Max price</span>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={PMIN}
              max={PMAX}
              step={0.5}
              value={maxPrice}
              onChange={(e) => setMaxPrice(Number(e.target.value))}
              aria-label="Maximum price"
              className={`flex-1 accent-accent ${FOCUS}`}
            />
            <span className="font-display text-sm font-semibold min-w-[52px] text-right">£{maxPrice.toFixed(1)}</span>
          </div>
        </div>

        <div className={GROUP}>
          <label className="flex items-center justify-between text-sm font-medium">
            <span>Fit players only</span>
            <span className="relative w-[42px] h-6 flex-none">
              <input
                type="checkbox"
                checked={fitOnly}
                onChange={(e) => setFitOnly(e.target.checked)}
                className="peer absolute inset-0 w-full h-full m-0 opacity-0 cursor-pointer"
              />
              <span className={SWITCH_TRACK} />
            </span>
          </label>
          <label className="flex items-center justify-between text-sm font-medium">
            <span>Under 20% owned (differentials)</span>
            <span className="relative w-[42px] h-6 flex-none">
              <input
                type="checkbox"
                checked={diffOnly}
                onChange={(e) => setDiffOnly(e.target.checked)}
                className="peer absolute inset-0 w-full h-full m-0 opacity-0 cursor-pointer"
              />
              <span className={SWITCH_TRACK} />
            </span>
          </label>
        </div>
      </div>

      <div className="flex-none border-t border-border p-[22px]">
        <button
          type="button"
          onClick={onApply}
          className={`w-full bg-accent text-white border border-accent rounded-xl p-[13px] text-sm font-semibold tracking-[0.02em] cursor-pointer min-h-12 transition-colors duration-200 ${FOCUS}`}
        >
          Show players
        </button>
      </div>
    </aside>
  );
}
