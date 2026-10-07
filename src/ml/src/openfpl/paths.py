"""Single home for repo + ml filesystem roots.

Depth map for ``src/ml/src/openfpl/<mod>.py``: parent 0=openfpl, 1=src,
2=ml project dir, 3=src, 4=repo root. Every module MUST import these
instead of walking up on its own (that broke when the project moved).

Convention: filesystem roots live here at the package root; ``configs/``
holds tunable hyperparameters, not environment-derived locations.
"""

from __future__ import annotations

from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[2]  # ml/ project dir
REPO_ROOT = Path(__file__).resolve().parents[4]  # repo root

DATA_DIR = REPO_ROOT / "data"
CACHE_DIR = DATA_DIR / "cache"
TRAINING_CSV = DATA_DIR / "training" / "xp_training.csv"
MODEL_PATH = DATA_DIR / "models" / "xgb_xp.json"
PREDICTIONS_DIR = DATA_DIR / "predictions"
RUNS_DIR = DATA_DIR / "runs"
SUBMODULE_DATA = DATA_DIR / "FPL-Core-Insights" / "data"
