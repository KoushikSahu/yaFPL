# Operations

Running and deploying OpenFPL. Add new operational notes here as sections.

## Prediction files

`task ml:predict` writes `data/predictions/gw{N}_to_gw{M}.csv`. The Go API reads this directory (`-predictions-dir` / `PREDICTIONS_DIR`, default `../../data/predictions`) and caches the built payloads for `CACHE_TTL` (default 10m).

- The players and landing data use the freshest CSV that covers the current GW.
- `GET /api/stats` compares xP with actual points for each finished GW, plus the ongoing GW as a partial week (teams with a finished fixture only). It uses the CSV made *before* each GW, so keep past `gw*_to_gw*.csv` files. The error history grows only from the files you keep.

`data/predictions/` is git-ignored, so the files are runtime data, not source.
