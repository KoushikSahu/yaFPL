"""Training hyperparameters + constants for the XGBoost xP regressor.

Single home for every tunable so weekly retunes touch one file. Imported by
``openfpl.model``; nothing here is read at prediction time.
"""

from __future__ import annotations

# Squared error: labels are continuous expected points (0-19 observed), the
# leaderboard metric is RMSE, and large misses (e.g. benching a hauler) hurt
# more than linearly, so penalising squared residuals matches the use case.
# Robust alternatives (absolute error / Huber) matter when labels have heavy
# outliers; FPL points are bounded and roughly Poisson-ish per GW, so plain
# squared error is the boring, standard choice.
HYPERPARAMS: dict = {
    "objective": "reg:squarederror",
    "max_depth": 6,  # depth 6 captures feature interactions (form x fixture);
    # deeper trees overfit ~2 seasons of weekly rows.
    "eta": 0.05,  # small step size: needs more rounds but generalises better
    # than the 0.3 default on this small tabular set.
    "subsample": 0.8,  # row subsample per tree: decorrelates trees, mild regulariser.
    "colsample_bytree": 0.8,  # column subsample per tree: same reason as above.
    "lambda": 1.0,  # L2 on leaf weights: keeps single-GW outlier rows from
    # pulling leaves too far.
    "seed": 42,  # deterministic training runs.
    "nthread": -1,  # use all cores; training is an offline batch job.
}

# Upper bound on boosting rounds; early stopping (below) almost always fires
# first. 800 is generous headroom for the eta=0.05 learning rate.
N_ESTIMATORS = 800
# Stop adding trees when validation RMSE has not improved for 50 rounds; the
# kept model is truncated to the best iteration (see model.train).
EARLY_STOPPING_ROUNDS = 50
# Weekly refit starting from the previous artifact needs far fewer rounds than
# a cold train: the trees already encode history, 200 rounds adapt to new GWs.
WARM_START_ROUNDS = 200
# A single GW has ~600 player rows; below 300 the validation RMSE is too noisy
# to trust, so fall back to the last 3 GWs of the latest season.
MIN_VAL_ROWS = 300
