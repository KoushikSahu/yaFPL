"""Train + evaluate the single XGBoost xP regressor.

Cold train: ``uv run python -m openfpl.model`` (writes data/models/xgb_xp.json).
Weekly rerun: ``uv run python -m openfpl.model --append-csv <new-rows> --warm-start data/models/xgb_xp.json``.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
import xgboost as xgb

ROOT = Path(__file__).resolve().parents[2]
OUT_PATH = ROOT / "data" / "training" / "xp_training.csv"
MODEL_OUT = ROOT / "data" / "models" / "xgb_xp.json"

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

HYPERPARAMS: dict = {
    "objective": "reg:squarederror",
    "max_depth": 6,
    "eta": 0.05,
    "subsample": 0.8,
    "colsample_bytree": 0.8,
    "lambda": 1.0,
    "seed": 42,
    "nthread": -1,
}
N_ESTIMATORS = 800
EARLY_STOPPING_ROUNDS = 50
WARM_START_ROUNDS = 200
MIN_VAL_ROWS = 300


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
    train = df[(df["season"] != max_season) | (df["gw"] < val_min_gw)]
    return train.reset_index(drop=True), val.reset_index(drop=True)


def train(
    df_train: pd.DataFrame,
    df_val: pd.DataFrame,
    out: Path = MODEL_OUT,
    warm_start: Path | None = None,
) -> Path:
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
    booster = xgb.train(
        params,
        dtrain,
        num_boost_round=num_round,
        evals=[(dval, "val")],
        callbacks=[xgb.callback.EarlyStopping(rounds=EARLY_STOPPING_ROUNDS)],
        xgb_model=xgb_model,
        verbose_eval=False,
    )

    preds = booster.predict(dval)
    rmse = float(np.sqrt(np.mean((preds - y_val) ** 2)))
    mae = float(np.mean(np.abs(preds - y_val)))
    baseline = float(np.sqrt(np.mean((y_train.mean() - y_val) ** 2)))
    print(f"train rows: {len(df_train)}, val rows: {len(df_val)}")
    print(f"val RMSE: {rmse:.4f}, val MAE: {mae:.4f}, mean-baseline RMSE: {baseline:.4f}")
    if not rmse < baseline:
        raise RuntimeError(f"val RMSE {rmse:.4f} not below baseline {baseline:.4f}.")

    out.parent.mkdir(parents=True, exist_ok=True)
    booster.save_model(out)
    print(f"Wrote {out}")
    return out


def build(append_csv: Path | None = None, warm_start: Path | None = None) -> Path:
    if append_csv is not None:
        base = load_dataset()
        new_rows = pd.read_csv(append_csv)
        combined = pd.concat([base, new_rows], ignore_index=True)
        combined.to_csv(OUT_PATH, index=False)
        print(f"Appended {len(new_rows)} rows to {OUT_PATH} ({len(combined)} total)")
    df = load_dataset()
    df_train, df_val = train_val_split(df)
    return train(df_train, df_val, warm_start=warm_start)


def main() -> None:
    parser = argparse.ArgumentParser(description="Train the XGBoost xP regressor.")
    parser.add_argument("--append-csv", type=Path, default=None)
    parser.add_argument("--warm-start", type=Path, default=None)
    args = parser.parse_args()
    try:
        build(append_csv=args.append_csv, warm_start=args.warm_start)
    except RuntimeError as e:
        print(f"ERROR: {e}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
