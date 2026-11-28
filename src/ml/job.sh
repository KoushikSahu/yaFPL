#!/bin/bash
# Daily ML job (runs in the ml image, cwd /app/src/ml, data in /app/data).
# Fetches the FPL-Core-Insights seasons into the data dir, then trains and predicts.
set -euo pipefail

DATA_DIR=/app/data
UPSTREAM=https://github.com/olbauday/FPL-Core-Insights.git
REPO="$DATA_DIR/FPL-Core-Insights"

# One source of truth for seasons: training_data.SEASONS.
read -r -a SEASONS <<< "$(python -c 'from yafpl.training_data import SEASONS; print(*SEASONS)')"
SEASON_DIRS=()
for season in "${SEASONS[@]}"; do
    SEASON_DIRS+=("data/$season")
done

rm -rf "$REPO"
git clone --depth 1 --filter=blob:none --sparse "$UPSTREAM" "$REPO"
git -C "$REPO" sparse-checkout set "${SEASON_DIRS[@]}"

python -m yafpl.training_data
python -m yafpl.model --no-tb
python -m yafpl.predict --horizon 6
