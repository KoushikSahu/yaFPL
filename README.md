# OpenFPL

Open source tool to help you manage your Fantasy Premier League team.

## TODOs

- [ ] Explore all the FPL related APIs available online
- [ ] Train model to get expected points, expected goals and expected clean sheet chances
- [ ] Write APIs to get the information that needs to be shown on UI
- [ ] Write the UI

## Weekly run order

`uv run python -m openfpl.training_data` → `uv run python -m openfpl.model [--append-csv <gw-rows> --warm-start data/models/xgb_xp.json]` → `uv run python -m openfpl.predict [--gameweek N]`
