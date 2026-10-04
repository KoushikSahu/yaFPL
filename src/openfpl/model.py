"""Train + evaluate the single XGBoost xP regressor.

Cold train: ``uv run python -m openfpl.model`` (writes data/models/xgb_xp.json).
Weekly rerun: ``uv run python -m openfpl.model --append-csv <new-rows> --warm-start data/models/xgb_xp.json``.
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

from openfpl.model_config import (
    EARLY_STOPPING_ROUNDS,
    HYPERPARAMS,
    MIN_VAL_ROWS,
    N_ESTIMATORS,
    WARM_START_ROUNDS,
)

log = logging.getLogger(__name__)

# File is <root>/src/openfpl/model.py: parents[0]=openfpl, [1]=src, [2]=root.
ROOT = Path(__file__).resolve().parents[2]
OUT_PATH = ROOT / "data" / "training" / "xp_training.csv"
MODEL_OUT = ROOT / "data" / "models" / "xgb_xp.json"


def _default_run_dir(warm: bool = False) -> Path:
    run = ROOT / "data" / "runs" / f"xp_{datetime.now(timezone.utc):%Y%m%d_%H%M%S}"
    return run / "warm" if warm else run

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
    "now_cost",
    "avail_flag",
    "selected_by_percent",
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
    "own_strength_attack",
    "own_strength_defence",
    "own_elo",
    "opp_strength_attack",
    "opp_strength_defence",
    "opp_elo",
    "rest_days",
    "n_matches_14d",
    "is_first_match",
]


def load_dataset(path: Path = OUT_PATH) -> pd.DataFrame:
    df = pd.read_csv(path)
    missing = [c for c in FEATURE_COLS + [TARGET_COL] if c not in df.columns]
    if missing:
        raise RuntimeError(f"{path} missing columns: {missing}")
    if int(df[FEATURE_COLS].isna().sum().sum()) > 0:
        raise RuntimeError(f"{path} has NaN in feature columns.")
    return df


def train_val_split(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    max_season = str(df["season"].max())
    latest = df[df["season"] == max_season]
    max_gw = int(latest["gw"].max())
    val = latest[latest["gw"] == max_gw]
    if len(val) < MIN_VAL_ROWS:
        val = latest[latest["gw"] >= max_gw - 2]
    val_min_gw = int(val["gw"].min())
    # Everything before the validation window trains: all older seasons plus the
    # latest season's earlier GWs. No leakage: val GWs are strictly after train.
    train = df[(df["season"] != max_season) | (df["gw"] < val_min_gw)]
    return train.reset_index(drop=True), val.reset_index(drop=True)


def train(
    df_train: pd.DataFrame,
    df_val: pd.DataFrame,
    out: Path = MODEL_OUT,
    warm_start: Path | None = None,
    *,
    log_dir: Path | Literal["auto"] | None = "auto",
) -> Path:
    """Fit on df_train, early-stop on df_val RMSE, save the best iteration.

    EarlyStopping(rounds=N) ends training when validation RMSE has not improved
    for N consecutive rounds and truncates the booster to the best iteration.
    Cold train starts from scratch (up to N_ESTIMATORS rounds); a warm start
    continues from the previous artifact (WARM_START_ROUNDS extra rounds), so
    the weekly refit adapts rather than relearning history.
    """
    dtrain = xgb.DMatrix(df_train[FEATURE_COLS].to_numpy(), label=df_train[TARGET_COL].to_numpy())
    dval = xgb.DMatrix(df_val[FEATURE_COLS].to_numpy(), label=df_val[TARGET_COL].to_numpy())
    y_train = df_train[TARGET_COL].to_numpy()
    y_val = df_val[TARGET_COL].to_numpy()

    num_round = N_ESTIMATORS
    xgb_model: Path | None = None
    if warm_start is not None:
        if not warm_start.exists():
            raise RuntimeError(f"warm-start model not found: {warm_start}")
        num_round = WARM_START_ROUNDS
        xgb_model = warm_start
    params = {**HYPERPARAMS, "eval_metric": "rmse"}
    evals_result: dict = {}
    booster = xgb.train(
        params,
        dtrain,
        num_boost_round=num_round,
        evals=[(dtrain, "train"), (dval, "val")],
        evals_result=evals_result,
        callbacks=[xgb.callback.EarlyStopping(rounds=EARLY_STOPPING_ROUNDS, data_name="val", metric_name="rmse")],
        xgb_model=xgb_model,
        verbose_eval=False,
    )

    preds = booster.predict(dval)
    rmse = float(np.sqrt(np.mean((preds - y_val) ** 2)))
    mae = float(np.mean(np.abs(preds - y_val)))
    baseline = float(np.sqrt(np.mean((y_train.mean() - y_val) ** 2)))
    log.info("train rows: %d, val rows: %d", len(df_train), len(df_val))
    run_dir = _default_run_dir(warm=warm_start is not None) if log_dir == "auto" else log_dir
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
                writer.add_text("hparams/config", str({**HYPERPARAMS, "num_round": num_round, "warm_start": str(warm_start)}))
                writer.add_scalar("final/val_rmse", rmse, 0)
                writer.add_scalar("final/val_mae", mae, 0)
                writer.add_scalar("final/baseline_rmse", baseline, 0)
                writer.add_scalar("final/best_iteration", int(booster.best_iteration), 0)
                for name, gain in booster.get_score(importance_type="gain").items():
                    writer.add_scalar(f"feature_importance/gain/{name}", gain, 0)
                writer.add_histogram("pred/val", preds, 0)
                writer.add_histogram("label/val", y_val, 0)
            finally:
                writer.flush()
                writer.close()
            log.info("TensorBoard events: %s", run_dir)
    if not rmse < baseline:
        raise RuntimeError(f"val RMSE {rmse:.4f} not below baseline {baseline:.4f}.")
    out.parent.mkdir(parents=True, exist_ok=True)
    booster.save_model(out)
    log.info("Wrote %s", out)
    return out


def build(
    append_csv: Path | None = None,
    warm_start: Path | None = None,
    log_dir: Path | Literal["auto"] | None = "auto",
) -> Path:
    if append_csv is not None:
        base = load_dataset()
        new_rows = pd.read_csv(append_csv)
        combined = pd.concat([base, new_rows], ignore_index=True)
        combined.to_csv(OUT_PATH, index=False)
        log.info("Appended %d rows to %s (%d total)", len(new_rows), OUT_PATH, len(combined))
    df = load_dataset()
    df_train, df_val = train_val_split(df)
    return train(df_train, df_val, warm_start=warm_start, log_dir=log_dir)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    parser = argparse.ArgumentParser(description="Train the XGBoost xP regressor.")
    parser.add_argument("--append-csv", type=Path, default=None)
    parser.add_argument("--warm-start", type=Path, default=None)
    parser.add_argument("--tb-dir", type=Path, default=None)
    parser.add_argument("--no-tb", action="store_true")
    args = parser.parse_args()
    try:
        build(
            append_csv=args.append_csv,
            warm_start=args.warm_start,
            log_dir=None if args.no_tb else (args.tb_dir if args.tb_dir is not None else "auto"),
        )
    except RuntimeError as e:
        log.error("%s", e)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
