"""Build the xP training dataset.

One row per (season, player_id, gw) for every labeled GW ``x`` (gw > 1).
All features are sourced strictly from before GW ``x`` (history from the GW
``x-1`` snapshot, team form from matches kicked off before GW ``x``); the label is
``event_points`` from the GW ``x`` snapshot. Deterministic: no randomness,
sorted output. pandas only.

Run: ``uv run python -m yafpl.training_data`` (from src/ml).
"""

from __future__ import annotations

import re

import numpy as np
import pandas as pd

from yafpl.paths import SUBMODULE_DATA, TRAINING_CSV

SUBMODULE = SUBMODULE_DATA  # alias kept for tests importing gw_dir internals
OUT_PATH = TRAINING_CSV

SEASONS = ("2024-2025", "2025-2026", "2026-2027")
PREM_MARKER = "-prem-"
FIRST_MATCH_REST_DAYS = 99.0

# Snapshot column -> canonical per-90 base name (cumulative through GW x).
CUMULATIVE_STATS = {
    "minutes": "minutes",
    "starts": "starts",
    "goals_scored": "goals",
    "assists": "assists",
    "expected_goals": "xg",
    "expected_assists": "xa",
    "expected_goal_involvements": "xgi",
    "expected_goals_conceded": "xgc",
    "bonus": "bonus",
    "bps": "bps",
    "influence": "influence",
    "creativity": "creativity",
    "threat": "threat",
    "ict_index": "ict_index",
    "saves": "saves",
    "goals_conceded": "goals_conceded",
    "clean_sheets": "clean_sheets",
}
PER90_BASES = [
    "goals", "assists", "xg", "xa", "xgi", "xgc", "bonus", "bps",
    "influence", "creativity", "threat", "ict_index",
    "saves", "goals_conceded", "clean_sheets",
]

POSITIONS = {"Goalkeeper": "GKP", "Defender": "DEF", "Midfielder": "MID", "Forward": "FWD"}

REQUIRED_PLAYERSTAT_COLS = list(dict.fromkeys(
    ["id", "gw", "web_name", "minutes", "starts", "event_points", "total_points",
     "status", "chance_of_playing_next_round"]
    + list(CUMULATIVE_STATS)
))

def _num(v) -> float:
    """float(v), mapping NaN/None/NaT to 0.0 (NaN is truthy, so `or 0.0` is unsafe)."""
    return float(v) if pd.notna(v) else 0.0


def per90_col(base: str) -> str:
    return "xg_per90_recomputed" if base == "xg" else f"{base}_per90"


def gw_dir(season: str, gw: int) -> Path:
    return SUBMODULE / season / "By Gameweek" / f"GW{gw}"


def discover_gws(season: str) -> list[int]:
    base = SUBMODULE / season / "By Gameweek"
    gws = []
    for child in base.iterdir():
        m = re.fullmatch(r"GW(\d+)", child.name)
        if m and child.is_dir():
            gws.append(int(m.group(1)))
    return sorted(gws)


def prem_rows(matches: pd.DataFrame) -> pd.DataFrame:
    return matches[matches["match_id"].str.contains(PREM_MARKER, na=False)].copy()


def team_key_map(teams: pd.DataFrame) -> dict[int, int]:
    """teams.code -> teams.code; prem home/away values are codes (verified)."""
    codes = teams["code"].astype(int)
    return dict(zip(codes, codes))


def finished_prem_rows(matches: pd.DataFrame) -> pd.DataFrame:
    """Prem rows with a final score. Partially finished GWs contribute only
    their finished matches; unfinished rows (NaN scores) are excluded."""
    pr = prem_rows(matches)
    return pr[pr["finished"].fillna(False).astype(bool)].copy()



def season_matches(season: str) -> dict[int, pd.DataFrame]:
    """GW -> matches.csv for either submodule layout."""
    base = SUBMODULE / season
    d = base / "By Gameweek" if (base / "By Gameweek").is_dir() else base / "matches"
    return {int(p.name[2:]): pd.read_csv(p / "matches.csv")
            for p in d.iterdir() if re.fullmatch(r"GW\d+", p.name)}


def _read_by_gameweek(season: str) -> tuple[dict, dict, dict, pd.DataFrame, pd.DataFrame]:
    """Per-GW snapshots from the ``By Gameweek/GW{n}`` layout."""
    matches = season_matches(season)
    playerstats = {gw: pd.read_csv(gw_dir(season, gw) / "playerstats.csv") for gw in matches}
    teams = {gw: pd.read_csv(gw_dir(season, gw) / "teams.csv") for gw in matches}
    base = SUBMODULE / season
    return (playerstats, matches, teams,
            pd.read_csv(base / "team_history.csv"), pd.read_csv(base / "players.csv"))


def match_totals(pms: pd.DataFrame) -> pd.DataFrame:
    """Cumulative per-(player_id, gw) snapshot stats from per-match rows (``gw`` column).

    PL matches only. minutes/goals/assists/saves match FPL exactly (checked
    against 2025-26 snapshots). The rest are approximations, because the rows
    carry no lineup or goal times: starts = top-22 minutes in the match,
    goals_conceded = full-match team conceded scaled by minutes/90,
    clean_sheets = 60+ minutes and the team conceded none.
    """
    m = pms[pms["match_id"].str.contains(PREM_MARKER, na=False)].drop_duplicates(["player_id", "match_id"])
    m = m.sort_values(["match_id", "minutes_played", "player_id"], ascending=[True, False, True])
    tgc = m["team_goals_conceded"]
    per = pd.DataFrame({
        "player_id": m["player_id"], "gw": m["gw"],
        "minutes": m["minutes_played"], "goals_scored": m["goals"],
        "assists": m["assists"], "saves": m["saves"],
        "starts": (m.groupby("match_id").cumcount() < 22).astype(int),
        "goals_conceded": (tgc * (m["minutes_played"] / 90).clip(upper=1)).fillna(0),
        "clean_sheets": ((m["minutes_played"] >= 60) & (tgc == 0)).astype(int),
    })
    g = per.groupby(["player_id", "gw"]).sum()
    full = g.reindex(pd.MultiIndex.from_product(g.index.levels), fill_value=0)
    return full.groupby(level="player_id").cumsum().reset_index()


def _read_flat(season: str) -> tuple[dict, dict, dict, pd.DataFrame, pd.DataFrame]:
    """Seasons without ``By Gameweek`` (2024-25): one playerstats file with a
    ``gw`` column that lacks minutes/starts/goals/assists/saves/conceded/clean
    sheets/web_name (rebuilt via match_totals and players.csv), one teams.csv,
    and no team_history (players.csv team_code is used)."""
    base = SUBMODULE / season
    matches = season_matches(season)
    pms = pd.concat([pd.read_csv(p).assign(gw=int(p.parent.name[2:]))
                     for p in (base / "playermatchstats").glob("GW*/playermatchstats.csv")])
    players = pd.read_csv(base / "players" / "players.csv")
    ps = pd.read_csv(base / "playerstats" / "playerstats.csv")
    ps = ps.merge(match_totals(pms).rename(columns={"player_id": "id"}), on=["id", "gw"], how="left")
    ps = ps.fillna({c: 0 for c in ("minutes", "starts", "goals_scored", "assists", "saves",
                                   "goals_conceded", "clean_sheets")})
    ps["web_name"] = ps["id"].map(players.set_index("player_id")["web_name"])
    teams = pd.read_csv(base / "teams" / "teams.csv")
    th = pd.DataFrame({"player_id": pd.Series(dtype=int), "gw": pd.Series(dtype=int),
                       "team_code": pd.Series(dtype=int)})
    return ({gw: ps[ps["gw"] == gw] for gw in matches}, matches,
            {gw: teams for gw in matches}, th, players)


def load_season(season: str) -> dict:
    """Read all GW snapshots with >=1 finished prem match (read-only).

    GWs whose prem matches are all unfinished have empty playerstats (0 rows)
    and NaN scores, so they carry no usable signal and are skipped. Partially
    finished GWs contribute only through per-match finished filtering in
    team_match_log/rest_entries/build_gw_rows.
    """
    by_gw = (SUBMODULE / season / "By Gameweek").is_dir()
    all_ps, all_m, all_t, team_history, players = (_read_by_gameweek if by_gw else _read_flat)(season)
    playerstats: dict[int, pd.DataFrame] = {}
    matches: dict[int, pd.DataFrame] = {}
    teams: dict[int, pd.DataFrame] = {}
    finished_gws: list[int] = []
    for gw in sorted(all_m):
        m = all_m[gw]
        if len(finished_prem_rows(m)) == 0:
            print(f"NOTE: skipping {season} GW{gw} (no finished prem matches).")
            continue
        ps = all_ps[gw]
        # Allowlist select below: raw snapshots ship untrusted per-90/rank/
        # form columns, but only REQUIRED_PLAYERSTAT_COLS ever enter the
        # build (guarded by test_required_cols_exclude_leaky_sources).
        missing = [c for c in REQUIRED_PLAYERSTAT_COLS if c not in ps.columns]
        if missing:
            raise RuntimeError(f"{season} GW{gw} playerstats missing cols: {missing}")
        playerstats[gw] = ps
        matches[gw] = m
        teams[gw] = all_t[gw]
        finished_gws.append(gw)
    if not finished_gws:
        raise RuntimeError(f"No finished GWs found for season {season}.")

    # Team join key is teams.code (verified against both seasons' GW1 prem
    # values; pulse_id/id do not cover). Re-check coverage every GW.
    key_map = team_key_map(teams[finished_gws[0]])
    for gw in finished_gws:
        vals = set(finished_prem_rows(matches[gw])["home_team"].dropna().astype(int)) | set(
            finished_prem_rows(matches[gw])["away_team"].dropna().astype(int)
        )
        if not vals <= set(key_map):
            raise RuntimeError(
                f"Team join key 'code' does not cover {season} GW{gw} values "
                f"{sorted(vals - set(key_map))}; aborting."
            )
    print(f"{season}: team join key = code; finished GWs = {finished_gws}")

    if set(team_history["team_code"].unique()) - set(
        teams[finished_gws[0]]["code"].astype(int).unique()
    ):
        raise RuntimeError(f"{season}: team_history codes outside teams.csv code domain.")
    return {
        "season": season,
        "finished_gws": finished_gws,
        "playerstats": playerstats,
        "matches": matches,
        "teams": teams,
        "key_map": key_map,
        "team_history": team_history,
        "players": players,
    }


def map_teams(df: pd.DataFrame, key_map: dict[int, int], cols=("home_team", "away_team")) -> pd.DataFrame:
    df = df.copy()
    for c in cols:
        df[c + "_code"] = df[c].astype(int).map(key_map)
    return df


def player_history_features(base: pd.DataFrame) -> pd.DataFrame:
    """Strictly-GW<x features are derived by shifting, so each row only ever
    sees cumulative snapshots from earlier GWs."""
    base = base.sort_values(["id", "gw"]).copy()
    grp = base.groupby("id", sort=False)

    gw_minutes = grp["minutes"].diff()
    # First observed snapshot is the season start: all cumulative minutes were
    # earned in that GW (exact, keeps prev_minutes_total == minutes @ x-1).
    gw_minutes = gw_minutes.fillna(base["minutes"])
    base["gw_minutes"] = gw_minutes
    base["_app"] = (base["gw_minutes"] > 0).astype(int)
    # Count of prior GWs with minutes > 0 (per-player cumsum minus current).
    base["prev_apps"] = grp["_app"].cumsum() - base["_app"]
    base["prev_minutes_total"] = grp["minutes"].shift(1).fillna(0)
    base["prev_total_points"] = grp["total_points"].shift(1).fillna(0)
    base["prev_total_starts"] = grp["starts"].shift(1).fillna(0)

    base["prev_starts_rate"] = np.where(
        base["prev_apps"] > 0, base["prev_total_starts"] / base["prev_apps"], 0.0
    )
    base["points_per_game_recomputed"] = np.where(
        base["prev_apps"] > 0, base["prev_total_points"] / base["prev_apps"], 0.0
    )
    base["avg_minutes_last5"] = grp["gw_minutes"].transform(
        lambda s: s.shift(1).rolling(5, min_periods=1).mean()
    )
    base["minutes_last5_sum"] = grp["gw_minutes"].transform(
        lambda s: s.shift(1).rolling(5, min_periods=1).sum()
    )
    base["avg_points_last5"] = grp["event_points"].transform(
        lambda s: s.shift(1).rolling(5, min_periods=1).mean()
    )

    for src, b in CUMULATIVE_STATS.items():
        if b in ("minutes", "starts"):
            continue
        prev_total = grp[src].shift(1).fillna(0)
        base[per90_col(b)] = np.where(
            base["prev_minutes_total"] > 0,
            prev_total * 90.0 / base["prev_minutes_total"],
            0.0,
        )

    # Carry pre-deadline availability from the x-1 snapshot only.
    for col in ("status", "chance_of_playing_next_round"):
        base["prev_" + col] = grp[col].shift(1)
        base["prev_" + col] = base["prev_" + col].fillna(base[col])
    base["avail_flag"] = np.where(
        base["prev_status"] == "a",
        100.0,
        base["prev_chance_of_playing_next_round"].fillna(0.0),
    )
    return base


# Team form = means over each team's last FORM_WINDOW PL matches. The window
# crosses the season start, so last season's form is the early-GW prior and
# fades as new matches arrive; promoted teams have no PL rows (games = 0).
FORM_WINDOW = 8
FORM_COLS = ("gf_pg", "ga_pg", "xgf_pg", "xga_pg", "cs_rate", "games")


def team_match_log(matches: dict[int, pd.DataFrame]) -> pd.DataFrame:
    """One row per team per finished PL match: kickoff, goals and xG for/against."""
    pr = pd.concat([finished_prem_rows(m) for m in matches.values()])
    pr = pr.dropna(subset=["home_team", "away_team"]).drop_duplicates("match_id")
    ko = pd.to_datetime(pr["kickoff_time"], utc=True, errors="coerce")
    log = pd.concat([pd.DataFrame({
        "team": pr[f"{a}_team"].astype(int), "kickoff": ko,
        "gf": pr[f"{a}_score"], "ga": pr[f"{b}_score"],
        "xgf": pr[f"{a}_expected_goals_xg"], "xga": pr[f"{b}_expected_goals_xg"],
    }) for a, b in (("home", "away"), ("away", "home"))]).fillna({"gf": 0, "ga": 0, "xgf": 0, "xga": 0})
    log["cs"] = (log["ga"] == 0).astype(int)
    return log.dropna(subset=["kickoff"]).sort_values("kickoff", kind="stable").reset_index(drop=True)


def rolling_form(log: pd.DataFrame, before) -> pd.DataFrame:
    """FORM_COLS per team code over its last FORM_WINDOW matches kicked off before ``before``."""
    g = log[log["kickoff"] < before].groupby("team").tail(FORM_WINDOW).groupby("team")
    return pd.DataFrame({"gf_pg": g["gf"].mean(), "ga_pg": g["ga"].mean(),
                         "xgf_pg": g["xgf"].mean(), "xga_pg": g["xga"].mean(),
                         "cs_rate": g["cs"].mean(), "games": g.size().astype(float)})


def rest_entries(data: dict) -> pd.DataFrame:
    """Finished-match (team, kickoff) timeline entries per snapshot GW, deduped."""
    recs = []
    for gw in data["finished_gws"]:
        m = data["matches"][gw].copy()
        m = m[m["finished"].fillna(False).astype(bool)]
        m["kickoff_time"] = pd.to_datetime(m["kickoff_time"], utc=True, errors="coerce")
        m = m.dropna(subset=["kickoff_time"])
        for _, r in m.iterrows():
            for side in ("home_team", "away_team"):
                if pd.isna(r[side]):
                    continue  # cup opponent outside teams.csv
                code = data["key_map"].get(int(r[side]))
                if code is None:
                    continue
                recs.append({
                    "snap_gw": gw, "team": code,
                    "kickoff": r["kickoff_time"], "match_id": r["match_id"],
                })
    tl = pd.DataFrame(recs).drop_duplicates(subset=["match_id", "team"])
    return tl.sort_values(["team", "kickoff"]).reset_index(drop=True)


def build_gw_rows(data: dict, x: int, hist: pd.DataFrame, timeline: pd.DataFrame,
                  form_log: pd.DataFrame) -> pd.DataFrame:
    season = data["season"]
    snap = data["playerstats"][x]
    th = data["team_history"]
    thx = th[th["gw"] == x].set_index("player_id")["team_code"]
    players_pos = data["players"].set_index("player_id")["position"]

    # --- fixtures of GW x (finished prem matches only; unfinished rows excluded) ---
    prx = finished_prem_rows(data["matches"][x]).copy()
    prx = prx.dropna(subset=["home_team", "away_team"])
    prx = map_teams(prx, data["key_map"])
    prx["kickoff_time"] = pd.to_datetime(prx["kickoff_time"], utc=True, errors="coerce")
    fixtures: dict[int, list[dict]] = {}
    for _, r in prx.iterrows():
        h, a = int(r["home_team_code"]), int(r["away_team_code"])
        ko = r["kickoff_time"]
        fixtures.setdefault(h, []).append({"opp": a, "home": 1, "ko": ko})
        fixtures.setdefault(a, []).append({"opp": h, "home": 0, "ko": ko})

    round_ref = prx["kickoff_time"].min()

    # --- team form from matches kicked off before GW x ---
    form = rolling_form(form_log, round_ref)
    league_avg = form[form.index.isin(data["key_map"])].mean()  # this season's teams only
    promoted = league_avg.copy()  # no PL rows yet: league mean, 0 games
    promoted["games"] = 0.0
    team_cache: dict[int, tuple[dict, dict]] = {}

    def form_row(code: int) -> pd.Series:
        return form.loc[code] if code in form.index else promoted

    def team_feats(team: int, fix: list[dict]) -> tuple[dict, dict]:
        """(own_*, opp_*) form features; opp_* = mean over fixtures, league mean on a blank."""
        if team not in team_cache:
            opp = pd.concat([form_row(f["opp"]) for f in fix], axis=1).mean(axis=1) if fix else league_avg
            team_cache[team] = ({f"own_{c}": float(form_row(team)[c]) for c in FORM_COLS},
                                {f"opp_{c}": float(opp[c]) for c in FORM_COLS})
        return team_cache[team]

    # --- rest timeline from snapshots <= x-1 ---
    tl = timeline[timeline["snap_gw"] <= x - 1]
    assert int(tl["snap_gw"].max()) <= x - 1
    team_kos: dict[int, list[int]] = {}
    for t, g in tl.groupby("team"):
        # int64 NANOSECONDS (source is datetime64[us, UTC]; astype(int64) would be micros).
        ns = pd.to_datetime(g["kickoff"], utc=True).dt.tz_convert("UTC").dt.tz_localize(None).astype("datetime64[ns]").astype("int64")
        team_kos[int(t)] = sorted(ns.tolist())

    # --- assemble rows: every player in the GW-x snapshot ---
    hx = hist[(hist["season"] == season) & (hist["gw"] == x)].set_index("id")
    out_rows = []
    for _, r in snap.iterrows():
        pid = int(r["id"])
        team = int(thx.get(pid, data["players"].set_index("player_id")["team_code"].get(pid, 0)))
        h = hx.loc[pid] if pid in hx.index else None
        fix = fixtures.get(team, [])
        n_fix = len(fix)
        own_feat, opp_feat = team_feats(team, fix)
        if n_fix:
            home_frac = float(np.mean([f["home"] for f in fix]))
            kos = [f["ko"] for f in fix if pd.notna(f["ko"])]
            x_ko = min(kos) if kos else round_ref
        else:  # blank GW
            home_frac = 0.0
            x_ko = round_ref
        arr = np.array(team_kos.get(team, []), dtype=np.int64)
        x_ko_ns = int(pd.Timestamp(x_ko).as_unit("ns").value) if pd.notna(x_ko) else int(pd.Timestamp(round_ref).as_unit("ns").value)
        i = int(np.searchsorted(arr, x_ko_ns, side="left"))
        if i > 0:
            rest_days = float((x_ko_ns - int(arr[i - 1])) / 86_400_000_000_000)
            n14 = int(i - int(np.searchsorted(arr, x_ko_ns - 14 * 86_400_000_000_000, side="left")))
            first = 0
        else:
            rest_days, n14, first = FIRST_MATCH_REST_DAYS, 0, 1

        if h is None:  # no prior snapshot: zero history, carry current values
            hist_feat = {
                "prev_minutes_total": 0.0, "prev_apps": 0, "prev_starts_rate": 0.0,
                "avg_minutes_last5": 0.0, "minutes_last5_sum": 0.0,
                "avg_points_last5": 0.0, "points_per_game_recomputed": 0.0,
                **{per90_col(b): 0.0 for b in PER90_BASES},
                "avail_flag": 100.0 if r["status"] == "a" else _num(
                    r["chance_of_playing_next_round"]),
            }
        else:
            hist_feat = {
                "prev_minutes_total": _num(h["prev_minutes_total"]),
                "prev_apps": int(h["prev_apps"]),
                "prev_starts_rate": _num(h["prev_starts_rate"]),
                "avg_minutes_last5": _num(h["avg_minutes_last5"]),
                "minutes_last5_sum": _num(h["minutes_last5_sum"]),
                "avg_points_last5": _num(h["avg_points_last5"]),
                "points_per_game_recomputed": _num(h["points_per_game_recomputed"]),
                **{per90_col(b): _num(h[per90_col(b)]) for b in PER90_BASES},
                "avail_flag": _num(h["avail_flag"]),
            }
        pos = POSITIONS.get(str(players_pos.get(pid, "")), None)
        row = {
            "season": season, "player_id": pid, "web_name": r["web_name"],
            "gw": x, "team_code": team,
            "n_fixtures": n_fix, "is_dgw": int(n_fix == 2),
            **hist_feat,
            **{f"pos_{v}": int(pos == v) for v in ("GKP", "DEF", "MID", "FWD")},
            **opp_feat, "home_frac": home_frac, **own_feat,
            "rest_days": rest_days, "n_matches_14d": n14,
            "is_first_match": first,
            "label_points": int(r["event_points"]),
        }
        out_rows.append(row)
    return pd.DataFrame(out_rows)


def build() -> pd.DataFrame:
    all_frames = []
    expected_counts: dict[str, int] = {}
    prev_log: pd.DataFrame | None = None
    for season in SEASONS:
        data = load_season(season)
        base_parts = []
        for gw in data["finished_gws"]:
            ps = data["playerstats"][gw][REQUIRED_PLAYERSTAT_COLS].copy()
            ps["season"] = season
            base_parts.append(ps)
        base = pd.concat(base_parts, ignore_index=True)
        hist = player_history_features(base)
        timeline = rest_entries(data)
        labeled = [gw for gw in data["finished_gws"] if gw > 1]
        log = team_match_log(data["matches"])
        form_log = log if prev_log is None else pd.concat([prev_log, log], ignore_index=True)
        frames = [build_gw_rows(data, x, hist, timeline, form_log) for x in labeled]
        prev_log = log
        season_df = pd.concat(frames, ignore_index=True)
        # build_gw_rows emits one row per GW-x snapshot player; any silent
        # drop (bad team join, fixture miss) shows up here as a count mismatch.
        expected_counts[season] = sum(len(data["playerstats"][gw]) for gw in labeled)
        assert len(season_df) == expected_counts[season], (
            f"{season}: rows {len(season_df)} != expected {expected_counts[season]}"
        )
        all_frames.append(season_df)

    df = pd.concat(all_frames, ignore_index=True)
    # Deterministic CSV order (stable diffs, grouped reads); shuffling for
    # xgboost happens at train time, not in the dataset.
    df = df.sort_values(["season", "gw", "player_id"]).reset_index(drop=True)
    df["is_dgw"] = df["is_dgw"].astype(int)
    df["n_fixtures"] = df["n_fixtures"].astype(int)
    df = df.fillna(0)
    assert int(df.isna().sum().sum()) == 0, "NaNs remain after fill."

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(OUT_PATH, index=False)
    for season, n in expected_counts.items():
        print(f"{season}: {n} rows")
    print(f"NaN count after fill: {int(df.isna().sum().sum())}")
    print(f"Wrote {OUT_PATH} ({len(df)} rows, {len(df.columns)} cols)")
    return df


def main() -> None:
    try:
        build()
    except RuntimeError as e:
        print(f"ERROR: {e}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()

