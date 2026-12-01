"""Train + evaluate the single XGBoost xP regressor.

 Train: ``uv run python -m yafpl.model`` (from src/ml; writes data/models/xgb_xp.json).
 Weekly rerun: ``uv run python -m yafpl.model --append-csv <new-rows>`` (cold retrain on all rows).
"""

from __future__ import annotations

import argparse
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

import numpy as np
import pandas as pd
import xgboost as xgb

from yafpl.configs.model import (
    EARLY_STOPPING_ROUNDS,
    HYPERPARAMS,
    MIN_VAL_ROWS,
    N_ESTIMATORS,
)
from yafpl.paths import MODEL_PATH, RUNS_DIR, TRAINING_CSV
from yafpl.training_data import PREV_SEASON_COLS

log = logging.getLogger(__name__)

OUT_PATH = TRAINING_CSV  # alias kept for load_dataset/build callers
MODEL_OUT = MODEL_PATH


def _default_run_dir() -> Path:
    return RUNS_DIR / f"xp_{datetime.now(timezone.utc):%Y%m%d_%H%M%S}"

IDENTITY_COLS = ["season", "player_id", "web_name", "gw", "team_code"]
TARGET_COL = "label_points"

FEATURE_COLS: list[str] = [
    "n_fixtures",
    "is_dgw",
    "prev_minutes_total",
    "prev_apps",
    "prev_starts_rate",
    "avg_minutes_last5",
    "minutes_last5_sum",
    "avg_points_last5",
    "points_per_game_recomputed",
    "goals_per90",
    "assists_per90",
    "xg_per90_recomputed",
    "xa_per90",
    "xgi_per90",
    "xgc_per90",
    "bonus_per90",
    "bps_per90",
    "influence_per90",
    "creativity_per90",
    "threat_per90",
    "ict_index_per90",
    "saves_per90",
    "goals_conceded_per90",
    "clean_sheets_per90",
    *PREV_SEASON_COLS,
    "avail_flag",
    "pos_GKP",
    "pos_DEF",
    "pos_MID",
    "pos_FWD",
    "opp_gf_pg",
    "opp_ga_pg",
    "opp_xgf_pg",
    "opp_xga_pg",
    "opp_cs_rate",
    "opp_games",
    "home_frac",
    "own_gf_pg",
    "own_ga_pg",
    "own_xgf_pg",
    "own_xga_pg",
    "own_cs_rate",
    "own_games",
    "rest_days",
    "n_matches_14d",
    "is_first_match",
]


def load_dataset(path: Path = OUT_PATH) -> pd.DataFrame:
    df = pd.read_csv(path)
    missing = [c for c in FEATURE_COLS + [TARGET_COL] if c not in df.columns]
    if missing:
        raise RuntimeError(f"{path} missing columns: {missing}")
    ps = set(PREV_SEASON_COLS)  # NaN there = no PL history; XGBoost handles missing natively.
    solid = [c for c in FEATURE_COLS if c not in ps]
    if int(df[solid].isna().sum().sum()) > 0:
        raise RuntimeError(f"{path} has NaN outside prev-season columns.")
    return df


def _tail_start(sizes: pd.Series, end: int) -> int:
    """Start index of the shortest run of GWs ending before ``end`` with >= MIN_VAL_ROWS rows."""
    i, n = end, 0
    while i > 0 and n < MIN_VAL_ROWS:
        i -= 1
        n += int(sizes.iloc[i])
    return i


def split(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Time-ordered (train, val, test): test = latest GW(s), val = the GW(s) before.

    Each window grows backwards from one GW until it has MIN_VAL_ROWS rows.
    Val drives early stopping; test only scores, so its RMSE is not tuned on.
    """
    sizes = df.groupby(["season", "gw"]).size()
    t = _tail_start(sizes, len(sizes))
    v = _tail_start(sizes, t)
    if v == 0:
        raise RuntimeError("too few GWs for a train/val/test split.")
    pos = sizes.index.get_indexer(pd.MultiIndex.from_frame(df[["season", "gw"]]))
    return (df[pos < v].reset_index(drop=True), df[(pos >= v) & (pos < t)].reset_index(drop=True),
            df[pos >= t].reset_index(drop=True))


def _dmatrix(df: pd.DataFrame) -> xgb.DMatrix:
    return xgb.DMatrix(df[FEATURE_COLS], label=df[TARGET_COL], feature_names=FEATURE_COLS)


def train(
    df: pd.DataFrame,
    out: Path = MODEL_OUT,
    *,
    log_dir: Path | Literal["auto"] | None = "auto",
) -> Path:
    """Pick the round count on val, score on test, then refit on ALL rows.

    EarlyStopping keeps the best val round (save_best). The test RMSE must beat
    the train-mean baseline. The saved model is a refit on every row with that
    round count, so it includes the latest finished GW.
    """
    df_train, df_val, df_test = split(df)
    params = {**HYPERPARAMS, "eval_metric": "rmse"}
    dtrain, dval = _dmatrix(df_train), _dmatrix(df_val)
    evals_result: dict = {}
    booster = xgb.train(
        params,
        dtrain,
        num_boost_round=N_ESTIMATORS,
        evals=[(dtrain, "train"), (dval, "val")],
        evals_result=evals_result,
        callbacks=[xgb.callback.EarlyStopping(rounds=EARLY_STOPPING_ROUNDS, data_name="val",
                                              metric_name="rmse", save_best=True)],
        verbose_eval=False,
    )
    rounds = booster.num_boosted_rounds()

    y_test = df_test[TARGET_COL].to_numpy()
    preds = booster.predict(_dmatrix(df_test))
    rmse = float(np.sqrt(np.mean((preds - y_test) ** 2)))
    mae = float(np.mean(np.abs(preds - y_test)))
    mean = pd.concat([df_train, df_val])[TARGET_COL].mean()
    baseline = float(np.sqrt(np.mean((mean - y_test) ** 2)))
    log.info("train rows: %d, val rows: %d, test rows: %d, rounds: %d, test RMSE %.4f (baseline %.4f)",
             len(df_train), len(df_val), len(df_test), rounds, rmse, baseline)
    run_dir = _default_run_dir() if log_dir == "auto" else log_dir
    if run_dir is not None:
        try:
            from tensorboardX import SummaryWriter
        except ImportError:
            log.warning("tensorboardX not installed; skipping TensorBoard logging")
        else:
            writer = SummaryWriter(str(run_dir))
            try:
                for i, (t, v) in enumerate(zip(evals_result["train"]["rmse"], evals_result["val"]["rmse"])):
                    writer.add_scalar("loss/train_rmse", t, i)
                    writer.add_scalar("loss/val_rmse", v, i)
                writer.add_text("hparams/config", str({**HYPERPARAMS, "num_round": N_ESTIMATORS}))
                writer.add_scalar("final/test_rmse", rmse, 0)
                writer.add_scalar("final/test_mae", mae, 0)
                writer.add_scalar("final/baseline_rmse", baseline, 0)
                writer.add_scalar("final/best_iteration", int(booster.best_iteration), 0)
                for name, gain in booster.get_score(importance_type="gain").items():
                    writer.add_scalar(f"feature_importance/gain/{name}", gain, 0)
                writer.add_histogram("pred/test", preds, 0)
                writer.add_histogram("label/test", y_test, 0)
            finally:
                writer.flush()
                writer.close()
            log.info("TensorBoard events: %s", run_dir)
    if not rmse < baseline:
        raise RuntimeError(f"test RMSE {rmse:.4f} not below baseline {baseline:.4f}.")
    final = xgb.train(params, _dmatrix(df), num_boost_round=rounds, verbose_eval=False)
    out.parent.mkdir(parents=True, exist_ok=True)
    final.save_model(out)
    log.info("Wrote %s (%d rounds, %d rows)", out, rounds, len(df))
    return out


def build(
    append_csv: Path | None = None,
    log_dir: Path | Literal["auto"] | None = "auto",
) -> Path:
    if append_csv is not None:
        base = load_dataset()
        new_rows = pd.read_csv(append_csv)
        combined = pd.concat([base, new_rows], ignore_index=True).drop_duplicates(
            ["season", "player_id", "gw"], keep="last")
        combined.to_csv(OUT_PATH, index=False)
        log.info("Appended %d rows to %s (%d total)", len(new_rows), OUT_PATH, len(combined))
    return train(load_dataset(), log_dir=log_dir)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    parser = argparse.ArgumentParser(description="Train the XGBoost xP regressor.")
    parser.add_argument("--append-csv", type=Path, default=None)
    parser.add_argument("--tb-dir", type=Path, default=None)
    parser.add_argument("--no-tb", action="store_true")
    args = parser.parse_args()
    try:
        build(
            append_csv=args.append_csv,
            log_dir=None if args.no_tb else (args.tb_dir if args.tb_dir is not None else "auto"),
        )
    except RuntimeError as e:
        log.error("%s", e)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
