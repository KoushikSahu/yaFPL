"use client";

import { useId, useMemo, useState } from "react";
import { buildChart, linePath } from "@/lib/chart";
import type { StatPlayer, Stats, Week } from "@/lib/types";
import { Header } from "@/components/nav/Header";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2";
const LABEL = "text-[11px] font-semibold tracking-[0.06em] uppercase text-muted";
const CARD = "bg-white border border-border rounded-2xl p-5";
const TH = `sticky top-0 z-10 bg-white px-3 py-2.5 border-b border-border ${LABEL}`;
const TD = "px-3 py-2.5 border-b border-border whitespace-nowrap tabular-nums";

const BOX = { width: 640, height: 280, left: 44, right: 620, top: 16, bottom: 244 };
const SERIES = [
  { key: "mae", label: "MAE", colour: "#111" },
  { key: "rmse", label: "RMSE", colour: "#0d8a5c" },
] as const;

type SortKey = "xp" | "pts" | "err";
type Sort = { key: SortKey; dir: 1 | -1 };
const GETTERS: Record<SortKey, (p: StatPlayer) => number> = { xp: (p) => p.xp, pts: (p) => p.pts, err: (p) => p.xp - p.pts };

// Rounds away tiny values so that -0.001 prints as 0.00, not -0.00.
const signed = (v: number) => {
  const r = Math.abs(v) < 0.005 ? 0 : v;
  return `${r > 0 ? "+" : ""}${r.toFixed(2)}`;
};

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="text-muted flex-none" aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  );
}

function MetricCard({ label, value, hint, all, note }: { label: string; value: string; hint?: string; all: string; note: string }) {
  return (
    <div className={`${CARD} flex flex-col gap-1.5`}>
      <span className={LABEL}>{label}</span>
      <span className="font-display text-[28px] font-bold leading-[1.1] tracking-[-0.02em] text-fg">{value}</span>
      {hint && <span className="text-xs font-semibold text-fg">{hint}</span>}
      <span className="text-xs font-semibold text-muted">All weeks: {all}</span>
      <p className="text-xs text-muted">{note}</p>
    </div>
  );
}

function ErrorChart({ weeks }: { weeks: Week[] }) {
  const id = useId();
  const chart = buildChart(weeks.map((w) => w.gw), weeks.flatMap((w) => [w.mae, w.rmse]), BOX);
  const first = weeks[0].gw;
  const last = weeks[weeks.length - 1].gw;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 className="font-display text-xl font-bold tracking-[-0.01em] text-fg">Error per gameweek</h2>
        <ul className="flex flex-wrap gap-4 text-[13px] font-semibold text-fg">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-2">
              <span aria-hidden="true" className="w-3.5 h-[3px] rounded-sm" style={{ background: s.colour }} />
              {s.label}
            </li>
          ))}
          {weeks.some((w) => w.partial) && (
            <li className="flex items-center gap-2 text-muted font-medium">
              <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true">
                <circle cx={6} cy={6} r={4} fill="#fff" stroke="currentColor" strokeWidth={2} />
              </svg>
              * in progress
            </li>
          )}
        </ul>
      </div>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${BOX.width} ${BOX.height}`} role="img" aria-labelledby={`${id}-t ${id}-d`} className="w-full h-auto min-w-[560px]">
          <title id={`${id}-t`}>MAE and RMSE per finished gameweek</title>
          <desc id={`${id}-d`}>{`Error in points from GW ${first} to GW ${last}. Lower is better.`}</desc>
          {chart.yTicks.map((t) => (
            <g key={t}>
              <line x1={BOX.left} x2={BOX.right} y1={chart.y(t)} y2={chart.y(t)} stroke="rgba(17,17,17,0.08)" />
              <text x={BOX.left - 8} y={chart.y(t)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px]">{t}</text>
            </g>
          ))}
          {weeks.map((w) => (
            <text key={w.gw} x={chart.x(w.gw)} y={BOX.bottom + 20} textAnchor="middle" className="fill-muted text-[11px]">{w.gw}</text>
          ))}
          {SERIES.map((s) => {
            const pts = weeks.map((w): [number, number] => [chart.x(w.gw), chart.y(w[s.key])]);
            return (
              <g key={s.key}>
                <path d={linePath(pts)} fill="none" stroke={s.colour} strokeWidth={2} strokeLinejoin="round" />
                {weeks.map((w, i) => (
                  <circle key={w.gw} cx={pts[i][0]} cy={pts[i][1]} r={3.5} fill={w.partial ? "#fff" : s.colour} stroke={s.colour} strokeWidth={2}>
                    <title>{`GW ${w.gw}${w.partial ? " (in progress)" : ""} ${s.label}: ${w[s.key].toFixed(2)}`}</title>
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function SortHeader({ label, k, sort, onSort }: { label: string; k: SortKey; sort: Sort; onSort: (k: SortKey) => void }) {
  const active = sort.key === k;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className={`${TH} text-right`}>
      <button type="button" onClick={() => onSort(k)} className={`inline-flex items-center gap-1 ${LABEL} ${FOCUS}`}>
        {label}
        <span aria-hidden="true" className={active ? "" : "opacity-40"}>{active ? (sort.dir === 1 ? "↑" : "↓") : "↕"}</span>
      </button>
    </th>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className={`${CARD} py-14 px-6 text-center text-muted`}>
      <h2 className="font-display text-xl text-fg mb-2 tracking-[-0.01em]">{title}</h2>
      <p>{body}</p>
    </div>
  );
}

export function StatsForNerds({ data }: { data: Stats | null }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>({ key: "xp", dir: -1 });

  // Delivered order is xp desc, so the default sort matches the API.
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const get = GETTERS[sort.key];
    return (data?.players ?? [])
      .filter((p) => !needle || p.name.toLowerCase().includes(needle))
      .sort((a, b) => (get(a) - get(b)) * sort.dir);
  }, [data, query, sort]);

  const onSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: -1 }));

  const last = data?.weeks.at(-1);
  const overall = data?.overall;
  // Asterisks flag figures from a gameweek that is still in progress.
  const star = data?.partial ? "*" : "";
  const allStar = data?.weeks.some((w) => w.partial) ? "*" : "";

  return (
    <div className="min-h-dvh flex flex-col">
      <Header />

      <main className="max-w-[1280px] w-full mx-auto px-8 pt-4 pb-10 flex-1 flex flex-col gap-4 max-[599px]:px-[18px]">
        <div className="flex flex-none items-center gap-4 flex-wrap mb-3">
          <span className="inline-flex items-center gap-2.5 text-xs font-semibold tracking-[0.08em] uppercase text-muted before:content-[''] before:w-[3px] before:h-[18px] before:bg-accent before:rounded-sm">
            {data ? `FPL ${data.season}${data.gw != null ? ` · Gameweek ${data.gw}` : ""}` : "FPL"}
          </span>
          <h1 className="font-display font-bold text-[28px] leading-[1.1] tracking-[-0.02em] text-fg">Stats For Nerds</h1>
        </div>

        {!data && (
          <Empty
            title="Stats unavailable"
            body="Start the API with task api:run and make sure a predictions CSV exists, then reload."
          />
        )}
        {data && (!last || !overall) && (
          <Empty title="No finished gameweek has predictions yet." body="Stats appear once a gameweek finishes." />
        )}

        {data && last && overall && (
          <>
            <div>
              <h2 className={`${LABEL} mb-2`}>Gameweek {last.gw}</h2>
              <div className="grid grid-cols-2 min-[900px]:grid-cols-4 gap-3">
                <MetricCard label="MAE" value={`${last.mae.toFixed(2)}${star}`} all={`${overall.mae.toFixed(2)}${allStar}`} note="Average size of a miss. Direction is ignored." />
                <MetricCard label="RMSE" value={`${last.rmse.toFixed(2)}${star}`} all={`${overall.rmse.toFixed(2)}${allStar}`} note="Like MAE, but large misses count more." />
                <MetricCard label="Bias" value={`${signed(last.bias)}${star}`} hint={last.bias > 0 ? "over-predicting" : last.bias < 0 ? "under-predicting" : "no bias"} all={`${signed(overall.bias)}${allStar}`} note="Average of xP minus points. Above zero means the model is too high." />
                <MetricCard label="Players" value={`${last.n}${star}`} all={`${overall.n}${allStar}`} note={data.partial ? "Players with a finished fixture in the gameweek." : "Players with a fixture in the gameweek."} />
              </div>
              {data.partial && (
                <p className="mt-2 text-xs text-muted">* Gameweek {last.gw} is not complete yet; figures are partial.</p>
              )}
            </div>

            <section className={CARD}>
              <ErrorChart weeks={data.weeks} />
            </section>

            <section className={CARD}>
              <div className="flex flex-wrap items-center gap-3 mb-4">
                <h2 className="font-display text-xl font-bold tracking-[-0.01em] text-fg">Gameweek {last.gw} players{data.partial ? " *partial" : ""}</h2>
                <label className="ml-auto min-w-[220px] flex items-center gap-2.5 border border-border rounded-full px-4 py-2 bg-surface">
                  <SearchIcon />
                  <input
                    type="search"
                    aria-label="Search players"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search players"
                    autoComplete="off"
                    className="border-none bg-transparent outline-none w-full text-sm text-fg placeholder:text-muted"
                  />
                </label>
              </div>
              <div className="max-h-[480px] overflow-auto rounded-xl border border-border">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr>
                      <th scope="col" className={`${TH} text-left max-[599px]:left-0 max-[599px]:z-20`}>Player</th>
                      <th scope="col" className={`${TH} text-left`}>Team</th>
                      <th scope="col" className={`${TH} text-left`}>Pos</th>
                      <SortHeader label="Expected" k="xp" sort={sort} onSort={onSort} />
                      <SortHeader label="Actual" k="pts" sort={sort} onSort={onSort} />
                      <SortHeader label="Error" k="err" sort={sort} onSort={onSort} />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => (
                      <tr key={p.id} className="hover:bg-surface">
                        <td className={`${TD} font-semibold text-fg max-[599px]:sticky max-[599px]:left-0 max-[599px]:bg-white`}>{p.name}</td>
                        <td className={TD}>{p.team}</td>
                        <td className={TD}>{p.pos}</td>
                        <td className={`${TD} text-right`}>{p.xp.toFixed(2)}</td>
                        <td className={`${TD} text-right`}>{p.pts}</td>
                        <td className={`${TD} text-right`}>{signed(p.xp - p.pts)}</td>
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-muted">
                          {query ? `No players match “${query}”.` : "No player rows for this gameweek."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
