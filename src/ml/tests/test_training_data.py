"""Spot-checks for the xP training dataset (moved out of training_data.build)."""

import pandas as pd
import pytest

from yafpl.training_data import (
    REQUIRED_PLAYERSTAT_COLS,
    finished_prem_rows,
    gw_dir,
    match_totals,
    rolling_form,
    team_key_map,
    team_match_log,
)

LEAKY_MARKERS = ("per_90", "rank", "form", "ep_next", "ep_this",
                 "points_per_game", "value_form", "value_season")


def test_required_cols_exclude_leaky_sources():
    assert not [c for c in REQUIRED_PLAYERSTAT_COLS
                if "per_90" in c or "rank" in c or c in LEAKY_MARKERS]


def test_raw_snapshot_leaky_cols_never_enter_build():
    ps = pd.read_csv(gw_dir("2025-2026", 1) / "playerstats.csv", nrows=0)
    leaky_present = [c for c in ps.columns
                     if "per_90" in c or "rank" in c or c in LEAKY_MARKERS]
    assert leaky_present  # raw snapshots DO ship them...
    assert not set(leaky_present) & set(REQUIRED_PLAYERSTAT_COLS)  # ...we don't take them


def test_finished_prem_rows_excludes_unfinished():
    m = pd.DataFrame({
        "match_id": ["26-27-prem-a-vs-b", "26-27-prem-c-vs-d", "cup-1"],
        "finished": [True, False, True],
        "home_team": [1, 3, 5],
        "away_team": [2, 4, 6],
    })
    pr = finished_prem_rows(m)
    assert len(pr) == 1
    assert pr.iloc[0]["match_id"] == "26-27-prem-a-vs-b"


def test_team_key_covers_gw1_prem_values():
    for season in ("2025-2026", "2026-2027"):
        teams = pd.read_csv(gw_dir(season, 1) / "teams.csv")
        matches = pd.read_csv(gw_dir(season, 1) / "matches.csv")
        key_map = team_key_map(teams)
        pr = finished_prem_rows(matches)
        vals = set(pr["home_team"].dropna().astype(int)) | set(
            pr["away_team"].dropna().astype(int))
        assert vals <= set(key_map)


def test_match_totals_reproduce_fpl_snapshot():
    """2024-25 rebuilds snapshot stats from playermatchstats; the exact ones must
    equal FPL's cumulative values where both sources exist (2025-26 GW1-20)."""
    pms = pd.concat([pd.read_csv(gw_dir("2025-2026", g) / "playermatchstats.csv").assign(gw=g)
                     for g in range(1, 21)])
    got = match_totals(pms).query("gw == 20").set_index("player_id")
    truth = pd.read_csv(gw_dir("2025-2026", 20) / "playerstats.csv").set_index("id")
    j = truth.join(got, rsuffix="_r", how="inner")
    assert len(j) > 400
    for c in ("minutes", "goals_scored", "assists", "saves"):
        assert (j[c] == j[c + "_r"]).all(), c


def test_rolling_form_uses_only_last_window_before_cutoff():
    """Form must ignore matches at/after the cutoff (leakage) and older than the window."""
    rows = [{"match_id": f"25-26-prem-{i}", "finished": True, "home_team": 1, "away_team": 2,
             "kickoff_time": f"2025-08-{i + 1:02d}T15:00:00Z", "home_score": i, "away_score": 0,
             "home_expected_goals_xg": float(i), "away_expected_goals_xg": 0.5} for i in range(12)]
    log = team_match_log({1: pd.DataFrame(rows)})
    form = rolling_form(log, pd.Timestamp("2025-08-11T15:00:00Z"))  # matches 0..9 are before
    assert form.at[1, "games"] == 8  # FORM_WINDOW
    assert form.at[1, "gf_pg"] == pytest.approx(sum(range(2, 10)) / 8)
    assert form.at[2, "xga_pg"] == pytest.approx(sum(range(2, 10)) / 8)
    assert form.at[2, "cs_rate"] == pytest.approx(0.0)  # match 0 (team 2 kept a CS) is out of window


from yafpl.paths import TRAINING_CSV as OUT
needs_csv = pytest.mark.skipif(not OUT.exists(), reason="run build() first")


@needs_csv
def test_haaland_gw38_xg_per90():
    df = pd.read_csv(OUT)
    h = df[(df.season == "2025-2026") & (df.gw == 38) & (df.web_name == "Haaland")]
    assert len(h) == 1
    assert abs(float(h["xg_per90_recomputed"].iloc[0]) - 0.777) < 0.01


@needs_csv
def test_dgw_labels_match_event_points():
    df = pd.read_csv(OUT)
    dgw = df[(df.season == "2025-2026") & (df.gw == 26) & (df.n_fixtures == 2)]
    assert len(dgw) > 0
    ps26 = pd.read_csv(gw_dir("2025-2026", 26) / "playerstats.csv",
                       usecols=["id", "event_points"])
    lbl = dgw.merge(ps26, left_on="player_id", right_on="id", how="left")
    assert bool((lbl["label_points"] == lbl["event_points"]).all())
