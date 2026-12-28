export type Pos = "GKP" | "DEF" | "MID" | "FWD";

export const POSITIONS: Pos[] = ["GKP", "DEF", "MID", "FWD"];
export const MAX_PER_CLUB = 3;

export type Team = { code: string; name: string };
type Last = { opp: string; venue: "H" | "A"; pts: number };
type Next = { opp: string; venue: "H" | "A"; diff: number; xp: number };
type PriceChange = { dir: -1 | 0 | 1; net: string; pct: number };
export type Player = {
  id: number; name: string; team: string; club: string; pos: Pos;
  price: number; pts: number; minutes: number; form: number; own: number; meta: number;
  status: string; chance: number | null; news: string; colour: string;
  last: Last[]; next: Next[]; pc: PriceChange;
  xp: number[]; opp: string[];
};
export type Bundle = { season: string; gw: number; gws: number[]; teams: Team[]; players: Player[] };
export type ListPlayer = Omit<Player, "xp" | "opp">;
export type ListBundle = Omit<Bundle, "players"> & { players: ListPlayer[] };
export type Landing = {
  season: string; managers: number;
  gw: number | null; avg: number | null; high: number | null;
  cap: { name: string; own: number } | null;
};
type Metrics = { n: number; mae: number; rmse: number; bias: number };
export type Week = Metrics & { gw: number; partial: boolean };
export type StatPlayer = { id: number; name: string; team: string; pos: Pos; xp: number; pts: number };
export type Stats = {
  season: string; gw: number | null; weeks: Week[]; partial: boolean;
  overall: Metrics | null; players: StatPlayer[];
};
