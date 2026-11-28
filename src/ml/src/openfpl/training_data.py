"""Build the xP training dataset.

One row per (season, player_id, gw) for every labeled GW ``x`` (gw > 1).
All features are sourced strictly from GW ``< x`` (history / opponent /
strength from the GW ``x-1`` snapshot or earlier); the label is
``event_points`` from the GW ``x`` snapshot. Deterministic: no randomness,
sorted output. pandas only.

Run: ``uv run python -m openfpl.training_data`` (from src/ml).
"""

from __future__ import annotations

import re

import numpy as np
import pandas as pd

from openfpl.paths import SUBMODULE_DATA, TRAINING_CSV

SUBMODULE = SUBMODULE_DATA  # alias kept for tests importing gw_dir internals
OUT_PATH = TRAINING_CSV

SEASONS = ("2025-2026", "2026-2027")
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
     "now_cost", "status", "chance_of_playing_next_round", "selected_by_percent"]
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



def load_season(season: str) -> dict:
    """Read all GW snapshots with >=1 finished prem match (read-only).

    GWs whose prem matches are all unfinished have empty playerstats (0 rows)
    and NaN scores, so they carry no usable signal and are skipped. Partially
    finished GWs contribute only through per-match finished filtering in
    opponent_table/rest_entries/build_gw_rows.
    """
    gws = discover_gws(season)
    playerstats: dict[int, pd.DataFrame] = {}
    matches: dict[int, pd.DataFrame] = {}
    teams: dict[int, pd.DataFrame] = {}
    finished_gws: list[int] = []
    for gw in gws:
        d = gw_dir(season, gw)
        m = pd.read_csv(d / "matches.csv")
        if len(finished_prem_rows(m)) == 0:
            print(f"NOTE: skipping {season} GW{gw} (no finished prem matches).")
            continue
        ps = pd.read_csv(d / "playerstats.csv")
        # Allowlist select below: raw snapshots ship untrusted per-90/rank/
        # form columns, but only REQUIRED_PLAYERSTAT_COLS ever enter the
        # build (guarded by test_required_cols_exclude_leaky_sources).
        missing = [c for c in REQUIRED_PLAYERSTAT_COLS if c not in ps.columns]
        if missing:
            raise RuntimeError(f"{season} GW{gw} playerstats missing cols: {missing}")
        playerstats[gw] = ps
        matches[gw] = m
        teams[gw] = pd.read_csv(d / "teams.csv")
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

    team_history = pd.read_csv(SUBMODULE / season / "team_history.csv")
    if set(team_history["team_code"].unique()) - set(
        teams[finished_gws[0]]["code"].astype(int).unique()
    ):
        raise RuntimeError(f"{season}: team_history codes outside teams.csv code domain.")
    players = pd.read_csv(SUBMODULE / season / "players.csv")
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

    # Carry pre-deadline availability/cost signals from the x-1 snapshot only.
    for col in ("now_cost", "status", "chance_of_playing_next_round", "selected_by_percent"):
        base["prev_" + col] = grp[col].shift(1)
        base["prev_" + col] = base["prev_" + col].fillna(base[col])
    base["avail_flag"] = np.where(
        base["prev_status"] == "a",
        100.0,
        base["prev_chance_of_playing_next_round"].fillna(0.0),
    )
    base["prev_now_cost"] = base["prev_now_cost"].astype(float)
    base["prev_selected_by_percent"] = base["prev_selected_by_percent"].astype(float)
    return base


def opponent_table(
    data: dict, up_to_gw: int
) -> tuple[pd.DataFrame, list[int]]:
    """Season-to-date prem aggregates per team from snapshots 1..up_to_gw."""
    frames = []
    used: list[int] = []
    for gw in data["finished_gws"]:
        if gw > up_to_gw:
            break
        pr = finished_prem_rows(data["matches"][gw]).copy()
        pr = pr.dropna(subset=["home_team", "away_team"])
        pr = map_teams(pr, data["key_map"])
        pr["gw_snap"] = gw
        frames.append(pr)
        used.append(gw)
    allm = pd.concat(frames, ignore_index=True)
    rows = []
    for _, r in allm.iterrows():
        rows.append({
            "team": int(r["home_team_code"]),
            "gf": _num(r["home_score"]), "ga": _num(r["away_score"]),
            "xgf": _num(r["home_expected_goals_xg"]),
            "xga": _num(r["away_expected_goals_xg"]),
            "cs": 1 if _num(r["away_score"]) == 0 else 0,
        })
        rows.append({
            "team": int(r["away_team_code"]),
            "gf": _num(r["away_score"]), "ga": _num(r["home_score"]),
            "xgf": _num(r["away_expected_goals_xg"]),
            "xga": _num(r["home_expected_goals_xg"]),
            "cs": 1 if _num(r["home_score"]) == 0 else 0,
        })
    t = pd.DataFrame(rows)
    agg = t.groupby("team").agg(
        games=("gf", "size"), gf=("gf", "sum"), ga=("ga", "sum"),
        xgf=("xgf", "sum"), xga=("xga", "sum"), cs=("cs", "sum"),
    )
    agg["gf_pg"] = agg["gf"] / agg["games"]
    agg["ga_pg"] = agg["ga"] / agg["games"]
    agg["xgf_pg"] = agg["xgf"] / agg["games"]
    agg["xga_pg"] = agg["xga"] / agg["games"]
    agg["cs_rate"] = agg["cs"] / agg["games"]
    return agg, used


STRENGTH_Z_COLS = ["elo", "strength_attack_home", "strength_attack_away",
                   "strength_defence_home", "strength_defence_away"]


def zscore_strength(t: pd.DataFrame) -> pd.DataFrame:
    """Z-score per snapshot: seasons ship elo ~1800 / strength 1000-1400 vs 1-5 scales."""
    c = [x for x in STRENGTH_Z_COLS if x in t.columns]
    sd = t[c].std(ddof=0).replace(0.0, 1.0).fillna(1.0)
    t[c] = (t[c] - t[c].mean()) / sd
    return t


def strength_snapshot(data: dict, gw: int) -> pd.DataFrame:
    t = data["teams"][gw].copy()
    t["code"] = t["code"].astype(int)
    elo_mean = t["elo"].mean()
    if pd.isna(elo_mean):
        # 26-27 snapshots ship blank elo: fall back to overall strength, else 0.
        means = t[["strength_overall_home", "strength_overall_away"]].mean(axis=1)
        t["elo"] = means.fillna(0.0)
    else:
        t["elo"] = t["elo"].fillna(elo_mean)
    for c in ("strength_attack_home", "strength_attack_away",
              "strength_defence_home", "strength_defence_away"):
        col_mean = t[c].mean()
        if pd.isna(col_mean) or float(col_mean) == 0.0:
            # All-zero/blank column (26-27): fall back to overall means, else 0.
            overall = t[["strength_overall_home", "strength_overall_away"]].mean(axis=1)
            fill = overall.where(overall.notna() & (overall != 0), 0.0)
            t[c] = t[c].where(t[c].notna() & (t[c] != 0), fill)
        else:
            t[c] = t[c].fillna(col_mean)
    return zscore_strength(t).set_index("code")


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


def build_gw_rows(data: dict, x: int, hist: pd.DataFrame, timeline: pd.DataFrame) -> pd.DataFrame:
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

    # --- opponent aggregates through x-1 (leakage-tracked) ---
    agg, used_gws = opponent_table(data, x - 1)
    assert used_gws and max(used_gws) == x - 1, (
        f"{season} GW{x}: opponent source max {max(used_gws) if used_gws else None} != x-1"
    )
    league_avg = agg[agg["games"] > 0][["gf_pg", "ga_pg", "xgf_pg", "xga_pg", "cs_rate", "games"]].mean()

    # --- strength from the x-1 snapshot ---
    strength = strength_snapshot(data, x - 1)
    league_elo = float(strength["elo"].mean())
    league_att = float(strength[["strength_attack_home", "strength_attack_away"]].mean().mean())
    league_def = float(strength[["strength_defence_home", "strength_defence_away"]].mean().mean())

    # --- rest timeline from snapshots <= x-1 ---
    tl = timeline[timeline["snap_gw"] <= x - 1]
    assert int(tl["snap_gw"].max()) <= x - 1
    team_kos: dict[int, list[int]] = {}
    for t, g in tl.groupby("team"):
        # int64 NANOSECONDS (source is datetime64[us, UTC]; astype(int64) would be micros).
        ns = pd.to_datetime(g["kickoff"], utc=True).dt.tz_convert("UTC").dt.tz_localize(None).astype("datetime64[ns]").astype("int64")
        team_kos[int(t)] = sorted(ns.tolist())
    round_ref = prx["kickoff_time"].min()

    # --- assemble rows: every player in the GW-x snapshot ---
    hx = hist[(hist["season"] == season) & (hist["gw"] == x)].set_index("id")
    out_rows = []
    for _, r in snap.iterrows():
        pid = int(r["id"])
        team = int(thx.get(pid, data["players"].set_index("player_id")["team_code"].get(pid, 0)))
        h = hx.loc[pid] if pid in hx.index else None
        fix = fixtures.get(team, [])
        n_fix = len(fix)
        if n_fix:
            opps = [f["opp"] for f in fix]
            sub = agg.reindex(opps)
            opp_feat = {
                "opp_gf_pg": float(sub["gf_pg"].mean()),
                "opp_ga_pg": float(sub["ga_pg"].mean()),
                "opp_xgf_pg": float(sub["xgf_pg"].mean()),
                "opp_xga_pg": float(sub["xga_pg"].mean()),
                "opp_cs_rate": float(sub["cs_rate"].mean()),
                "opp_games": float(sub["games"].mean()),
            }
            home_frac = float(np.mean([f["home"] for f in fix]))
            att, dfn, elos, oatt, odfn, oelos = [], [], [], [], [], []
            for f in fix:
                s_own, s_opp = strength.loc[team], strength.loc[f["opp"]]
                side = "home" if f["home"] else "away"
                att.append(float(s_own[f"strength_attack_{side}"]))
                dfn.append(float(s_own[f"strength_defence_{side}"]))
                elos.append(float(s_own["elo"]))
                oside = "away" if f["home"] else "home"
                oatt.append(float(s_opp[f"strength_attack_{oside}"]))
                odfn.append(float(s_opp[f"strength_defence_{oside}"]))
                oelos.append(float(s_opp["elo"]))
            str_feat = {
                "own_strength_attack": float(np.mean(att)),
                "own_strength_defence": float(np.mean(dfn)),
                "own_elo": float(np.mean(elos)),
                "opp_strength_attack": float(np.mean(oatt)),
                "opp_strength_defence": float(np.mean(odfn)),
                "opp_elo": float(np.mean(oelos)),
            }
            kos = [f["ko"] for f in fix if pd.notna(f["ko"])]
            x_ko = min(kos) if kos else round_ref
        else:  # blank GW: league-average opponent features
            opp_feat = {
                "opp_gf_pg": float(league_avg["gf_pg"]),
                "opp_ga_pg": float(league_avg["ga_pg"]),
                "opp_xgf_pg": float(league_avg["xgf_pg"]),
                "opp_xga_pg": float(league_avg["xga_pg"]),
                "opp_cs_rate": float(league_avg["cs_rate"]),
                "opp_games": float(league_avg["games"]),
            }
            home_frac = 0.0
            str_feat = {
                "own_strength_attack": league_att, "own_strength_defence": league_def,
                "own_elo": league_elo, "opp_strength_attack": league_att,
                "opp_strength_defence": league_def, "opp_elo": league_elo,
            }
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
                "now_cost": _num(r["now_cost"]),
                "avail_flag": 100.0 if r["status"] == "a" else _num(
                    r["chance_of_playing_next_round"]),
                "selected_by_percent": _num(r["selected_by_percent"]),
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
                "now_cost": _num(h["prev_now_cost"]),
                "avail_flag": _num(h["avail_flag"]),
                "selected_by_percent": _num(h["prev_selected_by_percent"]),
            }
        pos = POSITIONS.get(str(players_pos.get(pid, "")), None)
        row = {
            "season": season, "player_id": pid, "web_name": r["web_name"],
            "gw": x, "team_code": team,
            "n_fixtures": n_fix, "is_dgw": int(n_fix == 2),
            **hist_feat,
            **{f"pos_{v}": int(pos == v) for v in ("GKP", "DEF", "MID", "FWD")},
            **opp_feat, "home_frac": home_frac, **str_feat,
            "rest_days": rest_days, "n_matches_14d": n14,
            "is_first_match": first,
            "label_points": int(r["event_points"]),
        }
        out_rows.append(row)
    return pd.DataFrame(out_rows)


def build() -> pd.DataFrame:
    all_frames = []
    expected_counts: dict[str, int] = {}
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
        frames = [build_gw_rows(data, x, hist, timeline) for x in labeled]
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

