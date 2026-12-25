"""Build the xP training dataset.

One row per (season, player_id, gw) for every fully finished GW ``x``.
All features are sourced strictly from before GW ``x`` (history from the GW
``x-1`` snapshot, team form from matches kicked off before GW ``x``, previous
season totals); the label is ``event_points`` from the GW ``x`` snapshot. Deterministic: no randomness,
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
DAY_NS = 86_400 * 10**9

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

# Previous-season end totals per player_code (stable across seasons). They give
# GW1 and early GWs a prior. A player with no PL history (new signing, promoted
# squad, or a season with no curated prior) is MISSING, not zero: zero reads as
# a known benchwarmer, so those rows carry NaN and XGBoost learns the branch.
PREV_SEASON_PER90 = {"expected_goals": "ps_xg_per90", "expected_assists": "ps_xa_per90",
                     "bps": "ps_bps_per90", "expected_goals_conceded": "ps_xgc_per90",
                     "saves": "ps_saves_per90"}
PREV_SEASON_COLS = ("ps_minutes", "ps_points_per_game", *PREV_SEASON_PER90.values())
PREV_SEASON_MISSING = {c: float("nan") for c in PREV_SEASON_COLS}


def num(v) -> float:
    """float(v), mapping NaN/None/NaT to 0.0 (NaN is truthy, so `or 0.0` is unsafe)."""
    return float(v) if pd.notna(v) else 0.0


def per90_col(base: str) -> str:
    return "xg_per90_recomputed" if base == "xg" else f"{base}_per90"


def kickoff_to_ns(v) -> int | None:
    """A kickoff timestamp -> int64 nanoseconds, None if missing/unparseable."""
    try:
        t = pd.Timestamp(v)
    except (ValueError, TypeError):
        return None
    if pd.isna(t):
        return None
    try:
        return int(t.as_unit("ns").value)
    except (ValueError, TypeError, AttributeError):
        return None


def rest_days_from_timeline(arr: np.ndarray, target_ko_ns: int | None) -> tuple[float, int, int]:
    """Rest features for a fixture at ``target_ko_ns`` given past kickoffs ``arr``.

    ``arr``: sorted int64-ns kickoffs of all competitions played so far.
    Returns (rest_days, n_matches_14d, is_first_match); unknown kickoff ->
    season-start defaults.
    """
    if target_ko_ns is None:
        return FIRST_MATCH_REST_DAYS, 0, 1
    i = int(np.searchsorted(arr, target_ko_ns, side="left"))
    if i > 0:
        rest_days = float((target_ko_ns - int(arr[i - 1])) / DAY_NS)
        n14 = int(i - int(np.searchsorted(arr, target_ko_ns - 14 * DAY_NS, side="left")))
        return rest_days, n14, 0
    return FIRST_MATCH_REST_DAYS, 0, 1


def gw_dir(season: str, gw: int) -> Path:
    return SUBMODULE / season / "By Gameweek" / f"GW{gw}"


def prem_rows(matches: pd.DataFrame) -> pd.DataFrame:
    return matches[matches["match_id"].str.contains(PREM_MARKER, na=False)].copy()


def team_key_map(teams: pd.DataFrame) -> dict[int, int]:
    """teams.code -> teams.code; prem home/away values are codes (verified)."""
    codes = teams["code"].astype(int)
    return dict(zip(codes, codes))


def finished_rows(matches: pd.DataFrame) -> pd.DataFrame:
    """Raw match rows with a final score (prem and cup alike)."""
    return matches[matches["finished"].fillna(False).astype(bool)].copy()


def finished_prem_rows(matches: pd.DataFrame) -> pd.DataFrame:
    """Prem rows with a final score. Partially finished GWs contribute only
    their finished matches; unfinished rows (NaN scores) are excluded."""
    return prem_rows(finished_rows(matches))


def fully_finished(matches: pd.DataFrame) -> bool:
    """True when every prem match of the GW has a final score (label is complete)."""
    pr = prem_rows(matches)
    return len(pr) > 0 and bool(pr["finished"].fillna(False).astype(bool).all())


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


def flat_team_history(pms: pd.DataFrame, matches: dict[int, pd.DataFrame], ps: pd.DataFrame,
                      players: pd.DataFrame) -> pd.DataFrame:
    """(player_id, gw, team_code) for seasons without team_history.

    Per PL match the side is the end-of-season team when it played, else the side
    whose concession equals the player's team_goals_conceded (decided games only).
    Gaps take the last known team, then the end-of-season team.
    """
    ms = pd.concat(matches.values()).drop_duplicates("match_id")[
        ["match_id", "home_team", "away_team", "home_score", "away_score"]]
    m = pms[pms["match_id"].str.contains(PREM_MARKER, na=False)].drop_duplicates(
        ["player_id", "match_id"]).merge(ms, on="match_id")
    end_team = players.set_index("player_id")["team_code"]
    end = m["player_id"].map(end_team)
    by_score = np.where(m["team_goals_conceded"] == m["away_score"], m["home_team"], m["away_team"])
    team = np.where(end == m["home_team"], m["home_team"], np.where(
        end == m["away_team"], m["away_team"],
        np.where(m["home_score"] != m["away_score"], by_score, np.nan)))
    seen = pd.DataFrame({"player_id": m["player_id"], "gw": m["gw"], "team_code": team}).dropna(
        ).drop_duplicates(["player_id", "gw"])
    th = ps[["id", "gw"]].rename(columns={"id": "player_id"}).merge(
        seen, on=["player_id", "gw"], how="left").sort_values(["player_id", "gw"])
    th["team_code"] = th.groupby("player_id")["team_code"].ffill().fillna(th["player_id"].map(end_team))
    return th.dropna().astype({"team_code": int}).reset_index(drop=True)


def _read_flat(season: str) -> tuple[dict, dict, dict, pd.DataFrame, pd.DataFrame]:
    """Seasons without ``By Gameweek`` (2024-25): one playerstats file with a
    ``gw`` column that lacks minutes/starts/goals/assists/saves/conceded/clean
    sheets/web_name (rebuilt via match_totals and players.csv), one teams.csv,
    and no team_history (rebuilt via flat_team_history)."""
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
    th = flat_team_history(pms, matches, ps, players)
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
    finished_matches: dict[int, pd.DataFrame] = {}
    finished_prem: dict[int, pd.DataFrame] = {}
    finished_gws: list[int] = []
    for gw in sorted(all_m):
        m = all_m[gw]
        fin = finished_rows(m)
        fm = prem_rows(fin)
        if len(fm) == 0:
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
        finished_matches[gw] = fin
        finished_prem[gw] = fm
        finished_gws.append(gw)
    if not finished_gws:
        raise RuntimeError(f"No finished GWs found for season {season}.")

    # Team join key is teams.code (verified against both seasons' GW1 prem
    # values; pulse_id/id do not cover). Re-check coverage every GW.
    key_map = team_key_map(teams[finished_gws[0]])
    for gw in finished_gws:
        fp = finished_prem[gw]
        vals = set(fp["home_team"].dropna().astype(int)) | set(
            fp["away_team"].dropna().astype(int)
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
        "finished_matches": finished_matches,
        "finished_prem": finished_prem,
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
    base = base.sort_values(["id", "gw"])
    src_stats = [c for c in CUMULATIVE_STATS if c not in ("minutes", "starts")]
    gw_minutes = base.groupby("id", sort=False)["minutes"].diff()
    # First observed snapshot is the season start: all cumulative minutes were
    # earned in that GW (exact, keeps prev_minutes_total == minutes @ x-1).
    gw_minutes = gw_minutes.fillna(base["minutes"])
    base["gw_minutes"] = gw_minutes
    base["_app"] = (base["gw_minutes"] > 0).astype(int)
    grp = base.groupby("id", sort=False)
    # Count of prior GWs with minutes > 0 (per-player cumsum minus current).
    base["prev_apps"] = grp["_app"].cumsum() - base["_app"]
    prev = grp[[
        "minutes", "starts", "total_points", "event_points",
        "status", "chance_of_playing_next_round", "gw_minutes", *src_stats,
    ]].shift(1)
    base["prev_minutes_total"] = prev["minutes"].fillna(0)
    base["prev_total_points"] = prev["total_points"].fillna(0)
    base["prev_total_starts"] = prev["starts"].fillna(0)

    base["prev_starts_rate"] = np.where(
        base["prev_apps"] > 0, base["prev_total_starts"] / base["prev_apps"], 0.0
    )
    base["points_per_game_recomputed"] = np.where(
        base["prev_apps"] > 0, base["prev_total_points"] / base["prev_apps"], 0.0
    )
    rolled = prev[["gw_minutes", "event_points"]].groupby(
        base["id"], sort=False).rolling(5, min_periods=1)
    means = rolled.mean().droplevel(0).reindex(base.index)
    sums = rolled.sum().droplevel(0).reindex(base.index)
    base["avg_minutes_last5"] = means["gw_minutes"]
    base["minutes_last5_sum"] = sums["gw_minutes"]
    base["avg_points_last5"] = means["event_points"]

    for src in src_stats:
        prev_total = prev[src].fillna(0)
        base[per90_col(CUMULATIVE_STATS[src])] = np.where(
            base["prev_minutes_total"] > 0,
            prev_total * 90.0 / base["prev_minutes_total"],
            0.0,
        )

    # Carry pre-deadline availability from the x-1 snapshot only. A first
    # snapshot has no earlier status (its own is post-GW: leaky), so it is
    # treated as available.
    prev_status = prev["status"]
    base["avail_flag"] = np.where(
        prev_status.isna() | (prev_status == "a"),
        100.0,
        prev["chance_of_playing_next_round"].fillna(0.0),
    )
    return base


def season_history(data: dict) -> pd.DataFrame:
    """player_history_features over every loaded snapshot of one season."""
    base = pd.concat([data["playerstats"][gw][REQUIRED_PLAYERSTAT_COLS].assign(season=data["season"])
                      for gw in data["finished_gws"]], ignore_index=True)
    return player_history_features(base)


def season_end_features(hist: pd.DataFrame, players: pd.DataFrame) -> dict[int, dict[str, float]]:
    """player_code -> PREV_SEASON_COLS from the season's last snapshot."""
    if hist.empty:
        return {}
    last = hist.loc[hist.groupby("id")["gw"].idxmax()].set_index("id")
    mins = last["minutes"]
    apps = last["prev_apps"] + last["_app"]
    tab = pd.DataFrame({
        "ps_minutes": mins,
        "ps_points_per_game": np.where(apps > 0, last["total_points"] / apps.where(apps > 0, 1), 0.0),
        **{dst: np.where(mins > 0, last[src] * 90.0 / mins.where(mins > 0, 1), 0.0)
           for src, dst in PREV_SEASON_PER90.items()},
    }, index=last.index)
    tab.index = tab.index.map(players.set_index("player_id")["player_code"])
    tab = tab[tab.index.notna()]
    tab.index = tab.index.astype(int)
    return tab[~tab.index.duplicated()].to_dict("index")


# Team form = means over each team's last FORM_WINDOW PL matches. The window
# crosses the season start, so last season's form is the early-GW prior and
# fades as new matches arrive; promoted teams have no PL rows (games = 0).
FORM_WINDOW = 8
FORM_COLS = ("gf_pg", "ga_pg", "xgf_pg", "xga_pg", "cs_rate", "games")


def team_match_log(matches: dict[int, pd.DataFrame],
                   finished: dict[int, pd.DataFrame] | None = None) -> pd.DataFrame:
    """One row per team per finished PL match: kickoff, goals and xG for/against."""
    if finished is None:
        finished = {gw: finished_prem_rows(m) for gw, m in matches.items()}
    pr = pd.concat(list(finished.values()))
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
    finished = data.get("finished_matches")
    frames = []
    for gw in data["finished_gws"]:
        m = finished[gw] if finished is not None else finished_rows(data["matches"][gw])
        ko = pd.to_datetime(m["kickoff_time"], utc=True, errors="coerce")
        m = m[ko.notna()]
        ko = ko[ko.notna()]
        for side in ("home_team", "away_team"):
            vals = m[side].dropna()
            codes = vals.astype(int).map(data["key_map"]).dropna()
            if len(codes):
                frames.append(pd.DataFrame({
                    "snap_gw": gw, "team": codes.astype(int),
                    "kickoff": ko.loc[codes.index], "match_id": m.loc[codes.index, "match_id"],
                }))
    cols = ["snap_gw", "team", "kickoff", "match_id"]
    tl = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame(columns=cols)
    tl = tl.drop_duplicates(subset=["match_id", "team"])
    return tl.sort_values(["team", "kickoff"]).reset_index(drop=True)


def _prem_fixtures_by_team(
    prx: pd.DataFrame,
) -> tuple[dict[int, list[dict]], pd.Timestamp]:
    """GW-x prem fixtures -> {team: [{opp, home, ko}]}, min kickoff."""
    fixtures: dict[int, list[dict]] = {}
    for h, a, ko in zip(prx["home_team_code"], prx["away_team_code"], prx["kickoff_time"]):
        h, a = int(h), int(a)
        fixtures.setdefault(h, []).append({"opp": a, "home": 1, "ko": ko})
        fixtures.setdefault(a, []).append({"opp": h, "home": 0, "ko": ko})
    return fixtures, prx["kickoff_time"].min()


def _row_history_features(h) -> dict[str, float]:
    return {
        "prev_minutes_total": num(h["prev_minutes_total"]),
        "prev_apps": int(h["prev_apps"]),
        "prev_starts_rate": num(h["prev_starts_rate"]),
        "avg_minutes_last5": num(h["avg_minutes_last5"]),
        "minutes_last5_sum": num(h["minutes_last5_sum"]),
        "avg_points_last5": num(h["avg_points_last5"]),
        "points_per_game_recomputed": num(h["points_per_game_recomputed"]),
        **{per90_col(b): num(h[per90_col(b)]) for b in PER90_BASES},
        "avail_flag": num(h["avail_flag"]),
    }


def _form_row(form: pd.DataFrame, promoted: pd.Series, code: int) -> pd.Series:
    return form.loc[code] if code in form.index else promoted


def _team_gw_features(
    team: int, fix: list[dict], round_ref, form: pd.DataFrame, league_avg: pd.Series,
    promoted: pd.Series, kos_arr: np.ndarray,
) -> tuple[dict[str, int], dict[str, float]]:
    """Per-team GW features: (n_fixtures/is_dgw, form/home/rest features)."""
    own = _form_row(form, promoted, team)
    n_fix = len(fix)
    if n_fix:
        opp_rows = [_form_row(form, promoted, f["opp"]) for f in fix]
        opp_feat = {f"opp_{c}": float(np.mean([r[c] for r in opp_rows])) for c in FORM_COLS}
        home_frac = float(np.mean([f["home"] for f in fix]))
        kos = [f["ko"] for f in fix if pd.notna(f["ko"])]
        x_ko = min(kos) if kos else round_ref
    else:
        opp_feat = {f"opp_{c}": float(league_avg[c]) for c in FORM_COLS}
        home_frac = 0.0
        x_ko = round_ref
    rest = rest_days_from_timeline(kos_arr, kickoff_to_ns(x_ko))
    return (
        {"n_fixtures": n_fix, "is_dgw": int(n_fix == 2)},
        {**opp_feat, "home_frac": home_frac,
         **{f"own_{c}": float(own[c]) for c in FORM_COLS},
         "rest_days": rest[0], "n_matches_14d": rest[1], "is_first_match": rest[2]},
    )


def build_gw_rows(data: dict, x: int, hist: pd.DataFrame, timeline: pd.DataFrame,
                  form_log: pd.DataFrame, prev_season: dict[int, dict[str, float]]) -> pd.DataFrame:
    season = data["season"]
    snap = data["playerstats"][x]
    th = data["team_history"]
    thx = th[th["gw"] == x].set_index("player_id")["team_code"]
    players = data["players"].set_index("player_id")
    players_pos, end_team, player_code = players["position"], players["team_code"], players["player_code"]

    # --- fixtures of GW x (finished prem matches only; unfinished rows excluded) ---
    fp = data.get("finished_prem")
    prx = fp[x] if fp is not None else finished_prem_rows(data["matches"][x])
    prx = prx.dropna(subset=["home_team", "away_team"])
    prx = map_teams(prx, data["key_map"])
    prx["kickoff_time"] = pd.to_datetime(prx["kickoff_time"], utc=True, errors="coerce")
    fixtures, round_ref = _prem_fixtures_by_team(prx)

    # --- team form from matches kicked off before GW x ---
    form = rolling_form(form_log, round_ref)
    league_avg = form[form.index.isin(data["key_map"])].mean()  # this season's teams only
    promoted = league_avg.copy()  # no PL rows yet: league mean, 0 games
    promoted["games"] = 0.0

    # --- rest timeline from snapshots <= x-1 ---
    tl = timeline[timeline["snap_gw"] <= x - 1]
    team_arrs: dict[int, np.ndarray] = {}
    for t, g in tl.groupby("team"):
        # int64 NANOSECONDS (source is datetime64[us, UTC]; astype(int64) would be micros).
        ns = pd.to_datetime(g["kickoff"], utc=True).dt.tz_convert("UTC").dt.tz_localize(None).astype("datetime64[ns]").astype("int64")
        team_arrs[int(t)] = np.asarray(sorted(ns.tolist()), dtype=np.int64)
    no_kos = np.array([], dtype=np.int64)
    team_cache: dict[int, tuple[dict, dict]] = {}

    def team_feats(team: int) -> tuple[dict, dict]:
        if team not in team_cache:
            team_cache[team] = _team_gw_features(
                team, fixtures.get(team, []), round_ref, form, league_avg, promoted,
                team_arrs.get(team, no_kos),
            )
        return team_cache[team]

    # --- assemble rows: every player in the GW-x snapshot ---
    hx = hist[(hist["season"] == season) & (hist["gw"] == x)].set_index("id")
    hx_rows = hx.to_dict("index")
    out_rows = []
    for pid_v, web_name, event_points in zip(
            snap["id"], snap["web_name"], snap["event_points"]):
        pid = int(pid_v)
        team = int(thx.get(pid, end_team.get(pid, 0)))
        hist_feat = _row_history_features(hx_rows[pid])
        pre_feat, shape_feat = team_feats(team)
        code = player_code.get(pid)
        prev_feat = prev_season.get(int(code), PREV_SEASON_MISSING) if pd.notna(code) else PREV_SEASON_MISSING
        pos = POSITIONS.get(str(players_pos.get(pid, "")), None)
        out_rows.append({
            "season": season, "player_id": pid, "web_name": web_name,
            "gw": x, "team_code": team,
            **pre_feat, **hist_feat, **prev_feat,
            **{f"pos_{v}": int(pos == v) for v in ("GKP", "DEF", "MID", "FWD")},
            **shape_feat,
            "label_points": int(event_points),
        })
    return pd.DataFrame(out_rows)


def build() -> pd.DataFrame:
    all_frames = []
    expected_counts: dict[str, int] = {}
    prev_log: pd.DataFrame | None = None
    prev_season: dict[int, dict[str, float]] = {}
    for season in SEASONS:
        data = load_season(season)
        hist = season_history(data)
        timeline = rest_entries(data)
        # Label only complete GWs: a partly played GW has missing points and
        # fixtures. GW1 is labeled: previous-season features are its prior.
        labeled = [gw for gw in data["finished_gws"] if fully_finished(data["matches"][gw])]
        log = team_match_log(data["matches"], finished=data["finished_prem"])
        form_log = log if prev_log is None else pd.concat([prev_log, log], ignore_index=True)
        frames = [build_gw_rows(data, x, hist, timeline, form_log, prev_season) for x in labeled]
        prev_log = log
        prev_season = season_end_features(hist, data["players"])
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
    # NaN stays only in PREV_SEASON_COLS (no PL history); every other column
    # must be complete, so stray NaN there is filled and asserted away.
    non_ps = [c for c in df.columns if c not in PREV_SEASON_COLS]
    df[non_ps] = df[non_ps].fillna(0)
    assert int(df[non_ps].isna().sum().sum()) == 0, "NaNs remain after fill."

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(OUT_PATH, index=False)
    for season, n in expected_counts.items():
        print(f"{season}: {n} rows")
    print(f"Rows without prev-season data: {int(df['ps_minutes'].isna().sum())}")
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

