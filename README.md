# OpenFPL

Open source tool to help you manage your Fantasy Premier League team.

## TODOs

- [ ] Explore all the FPL related APIs available online
- [ ] Train model to get expected points, expected goals and expected clean sheet chances
- [ ] Write APIs to get the information that needs to be shown on UI
- [ ] Write the UI

## Weekly run order

All commands below run from the ML project at `src/ml`.

| Step | Command | Flags |
| ---- | ------- | ----- |
| 1. Build training rows | `uv run python -m openfpl.training_data` | none |
| 2. Train xP regressor | `uv run python -m openfpl.model` | `--append-csv <gw-rows>`: append new labeled rows to the training CSV before training; `--warm-start <model.json>`: continue from a previous artifact (fewer rounds) instead of a cold train; `--tb-dir <dir>`: TensorBoard run dir (default `data/runs/xp_<UTC timestamp>`); `--no-tb`: disable TensorBoard logging |
| 3. Predict upcoming GWs | `uv run python -m openfpl.predict` | `--gameweek N`: first GW to predict (default: next GW from the FPL API); `--horizon K`: number of GWs to predict (default: through GW38); `--season LABEL`: log-only label for the run; `--model PATH`: model artifact (default `data/models/xgb_xp.json`); `--out DIR`: output directory for the prediction CSV |

## TensorBoard

Training logs to `data/runs/xp_<UTC timestamp>` by default (`[/warm]` suffix on warm starts). View with `uv run --project src/ml tensorboard --logdir data/runs`. Scalars per round: `loss/train_rmse`, `loss/val_rmse`; final: `final/val_rmse`, `final/val_mae`, `final/baseline_rmse`, `final/best_iteration`; plus `hparams/` text, `feature_importance/gain`, and `pred/val` + `label/val` histograms.
