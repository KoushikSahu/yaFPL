"""Spot-checks for the xP training dataset (moved out of training_data.build)."""

import pandas as pd
import pytest

from openfpl.training_data import (
    REQUIRED_PLAYERSTAT_COLS,
    finished_prem_rows,
    gw_dir,
    team_key_map,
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


OUT = __import__("pathlib").Path("data/training/xp_training.csv")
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
