# yaFPL

yaFPL = "Yet another FPL". Source-available, non-commercial tool to help you manage your Fantasy Premier League team.

## Prerequisites

Install [Task](https://taskfile.dev) (`go-task`). The binary is called `task`, but the package name differs per OS, because some distros ship an unrelated `task` (Taskwarrior) package.

| OS | Command |
| -- | ------- |
| Arch Linux | `sudo pacman -S go-task` |
| macOS (Homebrew) | `brew install go-task` |
| Windows | `winget install Task.Task` or `scoop install task` |
| Any Linux (snap) | `sudo snap install task --classic` |
| Any OS with Go | `go install github.com/go-task/task/v3/cmd/task@latest` |
| Any OS with npm | `npm install -g @go-task/cli` |

Also needed: [uv](https://docs.astral.sh/uv/), Go and [Bun](https://bun.sh). Run `task --list` to list the tasks with their descriptions (`task --list-all` also shows tasks without one).

## Run the app

Run from the repo root. The API reads the prediction CSVs, so build the data, train the model and predict first. Rebuild the training CSV and model after any feature change; old artefacts use the old feature scales.

```sh
task ml:build-data && task ml:train -- --no-tb   # build-data first moves the FPL-Core-Insights submodule to upstream HEAD
task ml:predict -- --horizon 6   # writes data/predictions/gw{N}_to_gw{M}.csv
task api:run                     # Go API on http://127.0.0.1:8080
task web:deps && task web:dev    # Next.js on http://localhost:3000
```

The web app reads the API from `API_URL` (default `http://127.0.0.1:8080`). `next.config.ts` sets `output: "standalone"` for a self-contained production build.

`task api:test` runs the Go tests and `task web:test` runs the frontend tests. `task web:build` only makes the production build (`next build`); it does not run tests, so run `task web:test` separately.

See [docs/operations.md](docs/operations.md) for how the API uses the prediction files.

Deploying to Kubernetes on Azure: see [docs/operations.md](docs/operations.md#kubernetes-on-azure).

## Weekly run order

All commands below run from the ML project at `src/ml`.

| Step | Command | Flags |
| ---- | ------- | ----- |
| 1. Build training rows | `uv run python -m yafpl.training_data` | none |
| 2. Train xP regressor | `uv run python -m yafpl.model` | `--append-csv <gw-rows>`: append new labeled rows to the training CSV before training; `--warm-start <model.json>`: continue from a previous artifact (fewer rounds) instead of a cold train; `--tb-dir <dir>`: TensorBoard run dir (default `data/runs/xp_<UTC timestamp>`); `--no-tb`: disable TensorBoard logging |
| 3. Predict upcoming GWs | `uv run python -m yafpl.predict` | `--gameweek N`: first GW to predict (default: next GW from the FPL API); `--horizon K`: number of GWs to predict (default: through GW38); `--season LABEL`: log-only label for the run; `--model PATH`: model artifact (default `data/models/xgb_xp.json`); `--out DIR`: output directory for the prediction CSV |

## TensorBoard

Training logs to `data/runs/xp_<UTC timestamp>` by default (`[/warm]` suffix on warm starts). View with `uv run --project src/ml tensorboard --logdir data/runs`. Scalars per round: `loss/train_rmse`, `loss/val_rmse`; final: `final/val_rmse`, `final/val_mae`, `final/baseline_rmse`, `final/best_iteration`; plus `hparams/` text, `feature_importance/gain`, and `pred/val` + `label/val` histograms.

## Telemetry

The hosted web app logs minimal, anonymous page-view telemetry (clean route paths only, without query parameters or personal data) via Azure Application Insights solely to calculate Daily Active Users (DAU) and Monthly Active Users (MAU). This is implemented in [`src/web/components/Telemetry.tsx`](src/web/components/Telemetry.tsx) and is disabled unless `APPINSIGHTS_CONNECTION_STRING` is set. No other telemetry is currently collected, though debugging telemetry may be added in the future if needed.

## License

yaFPL is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE) (`PolyForm-Noncommercial-1.0.0`). You may use, modify, and redistribute it for any non-commercial purpose; commercial use is not permitted. See [NOTICE](NOTICE) for required attribution notices.
