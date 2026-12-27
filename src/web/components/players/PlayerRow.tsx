import { memo, type ReactNode } from "react";
import { fitnessOf } from "@/lib/fitness";
import { initials } from "@/lib/format";
import type { ListPlayer } from "@/lib/types";

const CHIP = "inline-flex items-center gap-1.5 text-xs font-semibold border border-border rounded-lg px-[9px] py-1 text-fg bg-white whitespace-nowrap";
const LABEL = "text-[10px] font-semibold tracking-[0.06em] uppercase text-muted";
const DIFF_DOT: Record<number, string> = { 1: "bg-[#0a6b47]", 2: "bg-green", 3: "bg-[#d9a406]", 4: "bg-[#e07b00]", 5: "bg-[#cf3a3a]" };
const DIR_TEXT = { up: "text-green", down: "text-[#cf3a3a]", flat: "text-muted font-medium" };
const DIR_BAR = { up: "bg-green", down: "bg-[#cf3a3a]", flat: "bg-muted" };
const META_TITLE = "yaFPL Meta rating: weighted expected points over the next 5 gameweeks (0–10)";

function ptsClass(pts: number) {
  if (pts >= 5) return "bg-fg border-fg text-bg";
  return `bg-surface border-border ${pts <= 2 ? "text-muted" : ""}`;
}

function Metric({ k, v, extra }: { k: string; v: string; extra?: ReactNode }) {
  return (
    <div className="flex flex-col gap-px min-w-0">
      <span className={LABEL}>{k}</span>
      <span className="font-display text-[15px] font-semibold text-fg">{v}</span>
      {extra}
    </div>
  );
}

function PlayerRowImpl({ player: p }: { player: ListPlayer }) {
  const dir = p.pc.dir > 0 ? "up" : p.pc.dir < 0 ? "down" : "flat";
  const tip = `${p.pc.pct}% towards a price ${dir === "up" ? "rise" : dir === "down" ? "fall" : "change"} · Net transfers ${p.pc.net}`;
  const pdText = dir === "flat" ? "No change due" : `${dir === "up" ? "↑" : "↓"} £0.1 · ${p.pc.pct}%`;
  const f = fitnessOf(p);

  return (
    <article className={`border rounded-2xl pt-[18px] px-5 pb-4 flex flex-col gap-3.5 transition-colors duration-150 ${f ? `${f.bg} ${f.border} ${f.hover}` : "bg-white border-border hover:border-[rgba(17,17,17,0.25)]"}`}>
      <div className="flex items-center gap-3 max-[640px]:flex-wrap">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            aria-hidden="true"
            style={{ background: p.colour }}
            className="w-11 h-11 rounded-xl flex-none flex items-center justify-center font-display font-bold text-sm tracking-[-0.01em] text-white"
          >
            {initials(p.name)}
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold text-fg leading-[1.3] whitespace-nowrap overflow-hidden text-ellipsis">{p.name}</div>
            <div className="text-xs text-muted tracking-[0.01em]">{`${p.team} · ${p.pos} · £${p.price.toFixed(1)}`}</div>
          </div>
          {f && (
            <span className={`text-[11px] font-semibold tracking-[0.02em] border rounded-full px-[9px] py-0.5 whitespace-nowrap ${f.pill}`}>
              {f.badge}
            </span>
          )}
        </div>
        <div title={META_TITLE} className="flex-none flex flex-col items-center bg-fg text-white rounded-xl px-[13px] py-[7px] min-w-[74px] max-[640px]:ml-auto">
          <span className="text-[10px] font-semibold tracking-[0.08em] uppercase opacity-[0.72]">Meta</span>
          <span className="font-display font-bold text-[22px] leading-[1.1] tracking-[-0.01em]">{p.meta.toFixed(1)}</span>
        </div>
      </div>

      {f?.news && <p className={`text-xs font-medium break-words ${f.text}`}>{f.news}</p>}

      <div className="grid grid-cols-4 gap-2.5 bg-surface border border-border rounded-xl px-3.5 py-[11px] max-[640px]:grid-cols-2 max-[640px]:gap-y-3">
        <Metric
          k="Price"
          v={`£${p.price.toFixed(1)}`}
          extra={
            <>
              <span title={tip} className={`text-[11px] font-semibold mt-[3px] tracking-[0.01em] ${DIR_TEXT[dir]}`}>{pdText}</span>
              <div title={tip} className="h-1 rounded-sm bg-[rgba(17,17,17,0.08)] mt-[5px] overflow-hidden">
                <i className={`block h-full rounded-sm ${DIR_BAR[dir]}`} style={{ width: `${Math.max(0, Math.min(100, p.pc.pct))}%` }} />
              </div>
            </>
          }
        />
        <Metric k="Total pts" v={String(p.pts)} />
        <Metric k="Form" v={p.form.toFixed(1)} />
        <Metric k="Owned" v={`${p.own.toFixed(1)}%`} />
      </div>

      <div className="grid grid-cols-2 gap-3 border-t border-border pt-3 max-[640px]:grid-cols-1">
        <div className="flex flex-col gap-2 min-w-0">
          <span className={LABEL}>Last 3 · points</span>
          <div className="flex gap-1.5 flex-wrap">
            {p.last.map((g, i) => (
              <span key={i} className={CHIP}>
                <span className="font-display text-xs">{`${g.opp} (${g.venue})`}</span>
                <span className={`font-display text-xs rounded-md px-1.5 py-px border ${ptsClass(g.pts)}`}>{g.pts} pts</span>
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2 min-w-0">
          <span className={LABEL}>Next 5 · difficulty · xP</span>
          <div className="flex gap-1.5 flex-wrap">
            {p.next.map((g, i) => (
              <span key={i} className={CHIP}>
                <i aria-hidden="true" className={`w-[9px] h-[9px] rounded-[3px] inline-block flex-none ${DIFF_DOT[g.diff] ?? ""}`} />
                <span className="font-display text-xs">{`${g.opp} (${g.venue})`}</span>
                <span className="font-display text-xs text-muted">{g.xp.toFixed(1)}</span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}

export const PlayerRow = memo(PlayerRowImpl);
