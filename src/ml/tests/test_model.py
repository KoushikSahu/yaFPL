"""Tests for the xP XGBoost model + prediction engine.

Synthetic live-API payloads are built inline so no network or CSV is needed
except for the schema-drift test.
"""

from __future__ import annotations

import pandas as pd
import pytest

from openfpl.model import FEATURE_COLS, TARGET_COL
from openfpl.training_data import CUMULATIVE_STATS, zscore_strength

from openfpl.predict import build_prediction_frame, rollforward_avg_last5

from openfpl.paths import TRAINING_CSV as OUT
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
                   "short_name": f"T{i}", "strength": s, **st}
                  for i, s, st in TEAM_STRENGTHS],
        "elements": [
            _element(11, "FwdOne", 1, 4),
            _element(12, "MidOne", 1, 3),
            _element(21, "DefOne", 2, 2),
        ],
        "element_types": [{"id": i, "singular_name": n} for i, n in
                          ((1, "Goalkeeper"), (2, "Defender"),
                           (3, "Midfielder"), (4, "Forward"))],
    }

# Raw bootstrap strengths: distinct per team/side so z-scoring is observable.
TEAM_STRENGTHS = [
    (1, 4, {"strength_attack_home": 1100.0, "strength_attack_away": 1050.0,
            "strength_defence_home": 1200.0, "strength_defence_away": 1150.0,
            "strength_overall_home": 1300.0, "strength_overall_away": 1250.0}),
    (2, 3, {"strength_attack_home": 1000.0, "strength_attack_away": 1020.0,
            "strength_defence_home": 1250.0, "strength_defence_away": 1120.0,
            "strength_overall_home": 1150.0, "strength_overall_away": 1100.0}),
    (3, 2, {"strength_attack_home": 1300.0, "strength_attack_away": 1280.0,
            "strength_defence_home": 1080.0, "strength_defence_away": 1190.0,
            "strength_overall_home": 1400.0, "strength_overall_away": 1350.0}),
]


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

def test_zscore_strength():
    t = pd.DataFrame({"strength_attack_home": [1.0, 2.0, 6.0], "elo": [1800.0] * 3})
    out = zscore_strength(t.copy())
    assert out["strength_attack_home"].mean() == pytest.approx(0.0, abs=1e-9)
    assert out["strength_attack_home"].std(ddof=0) == pytest.approx(1.0)
    assert (out["elo"] == 0.0).all()

def test_strength_columns_zscored():
    teams = {t["code"]: t for t in _bootstrap()["teams"]}

    def z(field: str) -> dict[int, float]:
        vals = [t[field] for t in teams.values()]
        mean = sum(vals) / len(vals)
        sd = (sum((v - mean) ** 2 for v in vals) / len(vals)) ** 0.5
        return {code: (t[field] - mean) / sd for code, t in teams.items()}

    # Team 1 hosts team 2 in TARGET_GW: own = home side, opp = away side.
    frame = build_prediction_frame(bootstrap=_bootstrap(), lives=_lives(),
                                   fixtures_all=[_fixture(TARGET_GW, 1, 2)],
                                   team_aux=None, target_gw=TARGET_GW).set_index("player_id")
    assert float(frame.loc[11, "own_strength_attack"]) == pytest.approx(
        z("strength_attack_home")[TEAM_CODES[1]])
    assert float(frame.loc[11, "opp_strength_attack"]) == pytest.approx(
        z("strength_attack_away")[TEAM_CODES[2]])
    assert float(frame.loc[21, "own_strength_attack"]) == pytest.approx(
        z("strength_attack_away")[TEAM_CODES[2]])
    assert float(frame.loc[21, "opp_strength_defence"]) == pytest.approx(
        z("strength_defence_home")[TEAM_CODES[1]])

def test_blank_gw_row():
    frame = build_prediction_frame(bootstrap=_bootstrap(), lives=_lives(),
                                   fixtures_all=[], team_aux=None, target_gw=TARGET_GW)
    assert len(frame) == 3  # one row per player even with no fixtures
    assert float(frame.set_index("player_id").loc[11, "now_cost"]) == pytest.approx(5.5)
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


def test_train_tensorboard_logging_and_gate(tmp_path, monkeypatch):
    """TB logging writes events; log_dir=None needs no TB import; RMSE gate intact."""
    import sys

    import numpy as np
    import xgboost as xgb

    from openfpl.model import train

    rng = np.random.default_rng(0)
    i_avg = FEATURE_COLS.index("avg_points_last5")
    i_g = FEATURE_COLS.index("goals_per90")

    def _frame(n: int, constant: bool = False) -> pd.DataFrame:
        x = rng.normal(size=(n, len(FEATURE_COLS)))
        df = pd.DataFrame(x, columns=FEATURE_COLS)
        df[TARGET_COL] = 5.0 if constant else 3.0 + 1.5 * x[:, i_avg] + 0.5 * x[:, i_g] + rng.normal(scale=0.5, size=n)
        return df

    df_train, df_val = _frame(300), _frame(80)
    tb_dir = tmp_path / "tb"
    out_tb = tmp_path / "m1.json"
    assert train(df_train, df_val, out=out_tb, log_dir=tb_dir) == out_tb
    assert list(tb_dir.rglob("events*"))  # fails if TB logging silently no-ops

    monkeypatch.setitem(sys.modules, "tensorboardX", None)  # any TB import now raises
    out_plain = tmp_path / "m2.json"
    assert train(df_train, df_val, out=out_plain, log_dir=None) == out_plain
    b1, b2 = xgb.Booster(), xgb.Booster()
    b1.load_model(out_tb)
    b2.load_model(out_plain)
    dval = xgb.DMatrix(df_val[FEATURE_COLS].to_numpy())
    assert np.allclose(b1.predict(dval), b2.predict(dval))  # logging never alters training

    with pytest.raises(RuntimeError):  # constant labels: RMSE can't beat a zero baseline
        train(_frame(50, constant=True), _frame(20, constant=True),
              out=tmp_path / "bad.json", log_dir=tmp_path / "tb-bad")
