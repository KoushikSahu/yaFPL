"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { ListBundle, ListPlayer, Pos } from "@/lib/types";
import { Header } from "@/components/nav/Header";
import { PlayerFilters } from "./PlayerFilters";
import { PlayerRow } from "./PlayerRow";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2";
const ICON_BTN = `w-10 h-10 rounded-full border border-border bg-white flex items-center justify-center cursor-pointer text-muted transition-colors duration-200 hover:border-[rgba(17,17,17,0.4)] hover:text-fg ${FOCUS}`;
const PILL = "inline-flex items-center gap-2 text-[13px] font-semibold bg-[rgba(17,17,17,0.05)] border border-[rgba(17,17,17,0.15)] text-fg rounded-full py-1.5 pl-3 pr-1.5";
const PILL_X = `border-none bg-fg text-[#f5f3ef] w-5 h-5 rounded-full cursor-pointer text-xs leading-none flex items-center justify-center ${FOCUS}`;
const GHOST = `border border-border bg-white rounded-full px-[18px] py-[9px] text-[13px] font-semibold tracking-[0.02em] text-fg cursor-pointer min-h-11 hover:border-fg hover:bg-surface mt-4 ${FOCUS}`;

const SORTS = {
  "meta-desc": { label: "Meta rating ↓", cmp: (a: ListPlayer, b: ListPlayer) => b.meta - a.meta },
  "points-desc": { label: "Total points ↓", cmp: (a: ListPlayer, b: ListPlayer) => b.pts - a.pts },
  "form-desc": { label: "Form ↓", cmp: (a: ListPlayer, b: ListPlayer) => b.form - a.form },
  "price-desc": { label: "Price ↓", cmp: (a: ListPlayer, b: ListPlayer) => b.price - a.price },
  "price-asc": { label: "Price ↑", cmp: (a: ListPlayer, b: ListPlayer) => a.price - b.price },
  "own-desc": { label: "Ownership ↓", cmp: (a: ListPlayer, b: ListPlayer) => b.own - a.own },
};
type SortKey = keyof typeof SORTS;

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Slider bounds: the price range of the pool, rounded out to half-million steps.
function priceBounds(players: ListPlayer[]) {
  if (players.length === 0) return { PMIN: 0, PMAX: 0 };
  const prices = players.map((p) => p.price);
  return {
    PMIN: Math.floor(Math.min(...prices) * 2) / 2,
    PMAX: Math.ceil(Math.max(...prices) * 2) / 2,
  };
}

function SearchIcon({ size, strokeWidth, className }: { size: number; strokeWidth: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  );
}

export function PlayerCentre({ data }: { data: ListBundle | null }) {
  const players = useMemo(() => data?.players ?? [], [data]);
  const teams = data?.teams ?? [];
  const { PMIN, PMAX } = useMemo(() => priceBounds(players), [players]);

  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query);
  const [sort, setSort] = useState<SortKey>("meta-desc");
  const [pos, setPos] = useState<Pos[]>([]);
  const [clubs, setClubs] = useState<string[]>([]);
  const [maxPrice, setMaxPrice] = useState(PMAX);
  const [fitOnly, setFitOnly] = useState(false);
  const [diffOnly, setDiffOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    const trigger = filterBtnRef.current;
    const wide = window.matchMedia("(min-width:1021px)");
    if (!filtersOpen || wide.matches) return;
    const close = () => setFiltersOpen(false);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", esc);
    wide.addEventListener("change", close);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", esc);
      wide.removeEventListener("change", close);
      trigger?.focus();
    };
  }, [filtersOpen]);

  const list = useMemo(() => {
    const needle = norm(search.trim());
    return players
      .filter((p) =>
        (!needle || norm(p.name).includes(needle) || norm(p.team).includes(needle)) &&
        (pos.length === 0 || pos.includes(p.pos)) &&
        (clubs.length === 0 || clubs.includes(p.club)) &&
        p.price <= maxPrice + 1e-9 &&
        (!fitOnly || p.fit) &&
        (!diffOnly || p.own < 20),
      )
      .sort(SORTS[sort].cmp);
  }, [players, search, pos, clubs, maxPrice, fitOnly, diffOnly, sort]);

  const resetFilters = () => {
    setPos([]);
    setClubs([]);
    setMaxPrice(PMAX);
    setFitOnly(false);
    setDiffOnly(false);
  };

  const pills = [
    ...pos.map((p) => ({ key: `pos-${p}`, label: p, clear: () => setPos(pos.filter((x) => x !== p)) })),
    ...clubs.map((c) => ({ key: `club-${c}`, label: c, clear: () => setClubs(clubs.filter((x) => x !== c)) })),
    ...(maxPrice < PMAX ? [{ key: "price", label: `≤ £${maxPrice.toFixed(1)}`, clear: () => setMaxPrice(PMAX) }] : []),
    ...(fitOnly ? [{ key: "fit", label: "Fit only", clear: () => setFitOnly(false) }] : []),
    ...(diffOnly ? [{ key: "diff", label: "<20% owned", clear: () => setDiffOnly(false) }] : []),
  ];

  return (
    <div className="min-h-dvh flex flex-col min-[1021px]:h-dvh min-[1021px]:overflow-hidden">
      <Header inert={filtersOpen}>
        <button type="button" aria-label="Search" onClick={() => searchRef.current?.focus()} className={ICON_BTN}>
          <SearchIcon size={18} strokeWidth={1.8} />
        </button>
      </Header>

      <main className="max-w-[1280px] w-full mx-auto px-8 pt-4 pb-4 flex-1 min-h-0 flex flex-col max-[599px]:px-[18px] max-[599px]:pt-4 max-[599px]:pb-4">
        <div inert={filtersOpen} className="flex flex-none items-center gap-4 flex-wrap mb-3">
          <span className="inline-flex items-center gap-2.5 text-xs font-semibold tracking-[0.08em] uppercase text-muted before:content-[''] before:w-[3px] before:h-[18px] before:bg-accent before:rounded-sm">
            {data ? `FPL ${data.season} · Gameweek ${data.gw}` : "FPL"}
          </span>
          <h1 className="font-display font-bold text-[28px] leading-[1.1] tracking-[-0.02em] text-fg">Player Centre</h1>
          <p className="basis-full text-base leading-[1.6] text-muted max-w-[62ch]">Every Premier League player as its own card — price, total points, form and ownership, plus the last three games, the next five fixtures, and one OpenFPL Meta rating to guide picks.</p>
        </div>

        <div inert={filtersOpen} className="flex-none flex flex-wrap gap-3 items-center bg-white border border-border rounded-[14px] p-3 mb-3">
          <label className="flex-1 min-w-[220px] max-[1020px]:basis-full min-h-11 flex items-center gap-2.5 border border-border rounded-full px-4 py-2.5 bg-surface">
            <SearchIcon size={16} strokeWidth={2} className="text-muted flex-none" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search players or clubs — try “Saka” or “Arsenal”"
              autoComplete="off"
              className="border-none bg-transparent outline-none w-full text-sm text-fg placeholder:text-muted"
            />
          </label>
          <label className="flex items-center gap-2.5 text-[13px] text-muted font-medium">
            <span className="max-[599px]:sr-only">Sort</span>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              className={`text-sm font-semibold text-fg border border-border rounded-full px-4 py-2.5 min-h-11 bg-white cursor-pointer ${FOCUS}`}
            >
              {Object.entries(SORTS).map(([value, s]) => (
                <option key={value} value={value}>{s.label}</option>
              ))}
            </select>
          </label>
          <button
            ref={filterBtnRef}
            type="button"
            aria-expanded={filtersOpen}
            aria-controls="players-filters"
            onClick={() => setFiltersOpen((o) => !o)}
            className={`hidden max-[1020px]:inline-flex min-h-11 items-center border border-border bg-white rounded-full px-[18px] py-2.5 text-sm font-semibold text-fg cursor-pointer ${FOCUS}`}
          >
            {pills.length > 0 ? `Filters (${pills.length})` : "Filters"}
          </button>
          <span aria-live="polite" className="text-[13px] font-semibold tracking-[0.02em] text-muted ml-auto whitespace-nowrap">
            <strong className="text-fg">{list.length}</strong> players
          </span>
        </div>

        <div inert={filtersOpen} className="flex flex-wrap gap-2 mb-3 empty:hidden">
          {pills.map((pill) => (
            <span key={pill.key} className={PILL}>
              {pill.label}
              <button type="button" aria-label={`Remove ${pill.label}`} onClick={pill.clear} className={PILL_X}>×</button>
            </span>
          ))}
        </div>

      <div className="grid grid-cols-[minmax(0,1fr)_320px] max-[1020px]:grid-cols-1 max-[1020px]:flex-none gap-6 items-start min-[1021px]:items-stretch min-[1021px]:grid-rows-[minmax(0,1fr)] flex-1 min-h-0 min-[1021px]:overflow-hidden">
          <section ref={listRef} inert={filtersOpen} className="flex flex-col gap-3.5 min-h-0 scroll-mt-20 min-[1021px]:overflow-y-auto min-[1021px]:pr-2">
            {list.map((p) => (
              <PlayerRow key={p.id} player={p} />
            ))}
            {list.length === 0 && (
              <div className="py-14 px-6 text-center text-muted">
                <h3 className="font-display text-xl text-fg mb-2 tracking-[-0.01em]">
                  {data ? "No players match those filters" : "Player data unavailable"}
                </h3>
                <p>
                  {data
                    ? "Loosen the price cap or clear a position to see more of the pool."
                    : "Start the API with task api:run and make sure a predictions CSV exists, then reload."}
                </p>
                {data && (
                  <button
                    type="button"
                    className={GHOST}
                    onClick={() => {
                      setQuery("");
                      resetFilters();
                    }}
                  >
                    Clear all filters
                  </button>
                )}
              </div>
            )}
          </section>

          <PlayerFilters
            open={filtersOpen}
            teams={teams}
            pos={pos} setPos={setPos}
            clubs={clubs} setClubs={setClubs}
            PMIN={PMIN} PMAX={PMAX}
            maxPrice={maxPrice} setMaxPrice={setMaxPrice}
            fitOnly={fitOnly} setFitOnly={setFitOnly}
            diffOnly={diffOnly} setDiffOnly={setDiffOnly}
            onReset={resetFilters}
            onClose={() => setFiltersOpen(false)}
            onApply={() => {
              setFiltersOpen(false);
              if (window.innerWidth >= 1021) listRef.current?.scrollTo({ top: 0 });
              else listRef.current?.scrollIntoView({ block: "start" });
            }}
          />
        </div>
      </main>
    </div>
  );
}
