"""Tests for the xP XGBoost model + prediction engine (plan Step 5).

Depends on the sibling slices: ``openfpl.model`` (FEATURE_COLS/TARGET_COL)
and ``openfpl.predict`` (build_prediction_frame/rollforward_avg_last5) as
specified in the plan contract. Synthetic live-API payloads are built inline
so no network or CSV is needed except for the schema-drift test.
"""

from __future__ import annotations

from pathlib import Path

import pandas as pd
import pytest

from openfpl.model import FEATURE_COLS, TARGET_COL
from openfpl.training_data import CUMULATIVE_STATS

from openfpl.predict import build_prediction_frame, rollforward_avg_last5

OUT = Path("data/training/xp_training.csv")
needs_csv = pytest.mark.skipif(not OUT.exists(), reason="run training_data.build() first")

IDENTITY_COLS = ["season", "player_id", "web_name", "gw", "team_code"]

TEAM_CODES = {1: 101, 2: 202, 3: 303}
TARGET_GW = 3


def _live_stats(minutes: float, total_points: float) -> dict:
    """Per-GW event-live stats covering every cumulative source key."""
    stats = {k: 0.0 for k in CUMULATIVE_STATS}
    stats["minutes"] = float(minutes)
    stats["starts"] = 1.0 if minutes else 0.0
    stats["total_points"] = float(total_points)
    return stats


def _element(pid: int, name: str, team: int, etype: int) -> dict:
    return {
        "id": pid, "web_name": name, "team": team,
        "team_code": TEAM_CODES[team], "element_type": etype,
        "now_cost": 55, "status": "a", "chance_of_playing_next_round": None,
        "selected_by_percent": "10.0",
        **{k: 0.0 for k in CUMULATIVE_STATS},
        "total_points": 0, "event_points": 0,
    }

def _bootstrap() -> dict:
    return {
        "teams": [{"id": i, "code": TEAM_CODES[i], "name": f"Team{i}",
                   "short_name": f"T{i}"} for i in (1, 2, 3)],
        "elements": [
            _element(11, "FwdOne", 1, 4),
            _element(12, "MidOne", 1, 3),
            _element(21, "DefOne", 2, 2),
        ],
        "element_types": [{"id": i, "singular_name": n} for i, n in
                          ((1, "Goalkeeper"), (2, "Defender"),
                           (3, "Midfielder"), (4, "Forward"))],
    }


def _lives(points11: tuple[float, float] = (2.0, 5.0)) -> dict[int, dict]:
    """Two finished GWs; player 11 scores `points11`, others fixed points."""
    other = {12: (3.0, 1.0), 21: (6.0, 2.0)}
    lives = {}
    for gw in (1, 2):
        elements = []
        for pid in (11, 12, 21):
            pts = points11[gw - 1] if pid == 11 else other[pid][gw - 1]
            elements.append({"id": pid, "stats": _live_stats(90.0, pts),
                             "explain": [], "total_points": pts})
        lives[gw] = {"elements": elements}
    return lives


def _fixture(event: int, home: int, away: int) -> dict:
    return {
        "event": event, "team_h": home, "team_a": away,
        "team_h_difficulty": 3, "team_a_difficulty": 3,
        "kickoff_time": "2026-08-23T14:00:00Z", "finished": False, "pulse_id": 0,
    }


@needs_csv
def test_feature_cols_cover_csv():
    header = list(pd.read_csv(OUT, nrows=0).columns)
    assert set(FEATURE_COLS + IDENTITY_COLS + [TARGET_COL]) == set(header)
    assert len(FEATURE_COLS) == len(header) - len(IDENTITY_COLS) - 1

def test_rollforward_avg_last5():
    assert rollforward_avg_last5([2.0, 5.0], [4.0, 6.0]) == pytest.approx(4.25)
    assert rollforward_avg_last5([1.0, 2.0, 3.0, 4.0, 5.0, 6.0], [7.0]) == pytest.approx(5.0)

    kwargs = {"bootstrap": _bootstrap(), "lives": _lives(),
              "fixtures_all": [], "team_aux": None, "target_gw": TARGET_GW}
    frozen = build_prediction_frame(**kwargs).set_index("player_id")
    rolled = rollforward_avg_last5([2.0, 5.0], [4.0, 6.0])
    over = build_prediction_frame(**kwargs,
                                  avg_last5_override={11: rolled}).set_index("player_id")
    assert float(over.loc[11, "avg_points_last5"]) == pytest.approx(rolled)
    others = [c for c in FEATURE_COLS if c != "avg_points_last5"]
    assert frozen.loc[11, others].equals(over.loc[11, others])
    for pid in (12, 21):
        assert frozen.loc[pid, FEATURE_COLS].equals(over.loc[pid, FEATURE_COLS])

def test_blank_gw_row():
    frame = build_prediction_frame(bootstrap=_bootstrap(), lives=_lives(),
                                   fixtures_all=[], team_aux=None, target_gw=TARGET_GW)
    assert len(frame) == 3  # one row per player even with no fixtures
    own = frame[frame["team_code"] == TEAM_CODES[1]]
    assert len(own) == 2
    assert bool((own["n_fixtures"] == 0).all())
    assert bool((own["home_frac"] == 0.0).all())
    opp_cols = [c for c in frame.columns if c.startswith("opp_")]
    assert opp_cols  # league-mean fallback columns exist...
    for col in opp_cols:  # ...and are identical for every blank row
        assert frame[col].notna().all()
        assert frame[col].nunique() == 1
    assert bool(frame[FEATURE_COLS].notna().all().all())


def test_dgw_single_row():
    fixtures = [_fixture(TARGET_GW, 1, 2), _fixture(TARGET_GW, 3, 1)]
    frame = build_prediction_frame(bootstrap=_bootstrap(), lives=_lives(),
                                   fixtures_all=fixtures, team_aux=None,
                                   target_gw=TARGET_GW)
    assert len(frame) == 3  # DGW stays one row per player, no join fan-out
    dgw = frame[frame["team_code"] == TEAM_CODES[1]]
    assert len(dgw) == 2
    assert bool((dgw["n_fixtures"] == 2).all())
    assert bool((dgw["is_dgw"] == 1).all())
    assert dgw["home_frac"].iloc[0] == pytest.approx(0.5)
    sgw = frame[frame["team_code"] == TEAM_CODES[2]]
    assert len(sgw) == 1
    assert int(sgw["n_fixtures"].iloc[0]) == 1
    assert int(sgw["is_dgw"].iloc[0]) == 0
