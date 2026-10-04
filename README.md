# OpenFPL

Open source tool to help you manage your Fantasy Premier League team.

## TODOs

- [ ] Explore all the FPL related APIs available online
- [ ] Train model to get expected points, expected goals and expected clean sheet chances
- [ ] Write APIs to get the information that needs to be shown on UI
- [ ] Write the UI

## Weekly run order

| Step | Command | Flags |
| ---- | ------- | ----- |
| 1. Build training rows | `uv run python -m openfpl.training_data` | none |
| 2. Train xP regressor | `uv run python -m openfpl.model` | `--append-csv <gw-rows>`: append new labeled rows to the training CSV before training; `--warm-start <model.json>`: continue from a previous artifact (fewer rounds) instead of a cold train |
| 3. Predict upcoming GWs | `uv run python -m openfpl.predict` | `--gameweek N`: first GW to predict (default: next GW from the FPL API); `--horizon K`: number of GWs to predict (default: through GW38); `--season LABEL`: log-only label for the run; `--model PATH`: model artifact (default `data/models/xgb_xp.json`); `--out DIR`: output directory for the prediction CSV |
