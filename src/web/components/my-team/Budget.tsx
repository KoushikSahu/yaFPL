import { type Dispatch, useState } from "react";
import type { Action, Row } from "./state";
import { MAX_PER_CLUB, POSITIONS, QUOTA, countPos, leftOf, spentOf } from "./state";

const STAT = "rounded-xl border border-border bg-bg px-3 py-1.5";
const STAT_VALUE = "font-display text-[18px] font-bold tracking-[-0.01em] whitespace-nowrap max-[599px]:text-base";
const STAT_LABEL = "text-[11px] font-semibold tracking-[0.08em] text-muted uppercase";
const CHIP = "rounded-full border px-2 py-0.5 text-center text-[11px] font-semibold";
const OK = "border-[#bfe5d2] bg-[#e7f6ee] text-[#0d6c46]";
const BAD = "border-[#f0c6c6] bg-[#fdeaea] text-[#a33b3b]";

export function Budget({ rows, budget, dispatch }: { rows: Row[]; budget: number; dispatch: Dispatch<Action> }) {
  const [draft, setDraft] = useState<string | null>(null); // typed text, committed on blur/Enter
  const ps = rows.map((r) => r.p);
  const spent = spentOf(ps);
  const left = leftOf(ps, budget);
  const over = spent > budget + 1e-9;
  const meta = ps.reduce((sum, p) => sum + p.meta, 0);

  const clubs = new Map<string, number>();
  for (const p of ps) clubs.set(p.club, (clubs.get(p.club) ?? 0) + 1);
  const overClubs = [...clubs].filter(([, n]) => n > MAX_PER_CLUB).map(([club]) => club);

  return (
    <section className="mb-2 flex-none">
      <div className="mb-2 grid grid-cols-[repeat(4,1fr)] gap-2 max-[1020px]:grid-cols-2">
        <div className={STAT}>
          <div className={STAT_VALUE}>
            £{spent.toFixed(1)}m
            <small className="text-sm font-semibold text-muted"> of £</small>
            <input
              type="number"
              min={0}
              step={0.5}
              aria-label="Total budget in £m"
              title="Adjust the total team value"
              value={draft ?? budget}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                if (draft !== null) dispatch({ type: "budget", value: parseFloat(draft) });
                setDraft(null);
              }}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
              className="w-[3.4rem] max-[599px]:w-12 rounded-md border border-border bg-white px-1 text-sm font-semibold"
            />
            <small className="text-sm font-semibold text-muted">m</small>
          </div>
          <div className={STAT_LABEL}>Squad value / budget</div>
        </div>
        <div className={STAT}>
          <div className={STAT_VALUE}>£{left.toFixed(1)}m</div>
          <div className={STAT_LABEL}>In the bank</div>
        </div>
        <div className={STAT}>
          <div className={STAT_VALUE}>
            {ps.length}
            <small className="text-sm font-semibold text-muted"> / 15</small>
          </div>
          <div className={STAT_LABEL}>Players</div>
        </div>
        <div className={STAT}>
          <div className={STAT_VALUE}>{meta.toFixed(1)}</div>
          <div className={STAT_LABEL}>Squad Meta total</div>
        </div>
      </div>
      <div className={`mb-2 h-1.5 overflow-hidden rounded-full bg-[#ececec] ${over ? "[&>div]:bg-[#cf3a3a]" : ""}`}>
        <div className="h-full rounded-full bg-green transition-[width] duration-300" style={{ width: `${Math.min(100, (spent / (budget || 1)) * 100)}%` }} />
      </div>
      <div className="grid grid-cols-6 gap-1.5 max-[1020px]:grid-cols-3">
        {POSITIONS.map((pos) => {
          const n = countPos(ps, pos);
          return (
            <div key={pos} className={`${CHIP} ${n === QUOTA[pos] ? OK : n > QUOTA[pos] ? BAD : "border-border bg-bg text-muted"}`}>
              {`${pos} ${n}/${QUOTA[pos]}`}
            </div>
          );
        })}
        <div className={`${CHIP} ${overClubs.length ? BAD : OK}`}>
          {overClubs.length ? `Over 3: ${overClubs.join(", ")}` : "3-per-club OK"}
        </div>
        <div className={`${CHIP} ${over ? BAD : OK}`}>{over ? "Over budget" : `£${left.toFixed(1)}m in bank`}</div>
      </div>
    </section>
  );
}
