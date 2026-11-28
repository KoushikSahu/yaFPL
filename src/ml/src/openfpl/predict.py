"""Per-gameweek xP prediction engine.

One row per player per remaining gameweek: history features are frozen at the
last finished GW (recomputed from event-live per-GW rows with the same
shift/last-5/per90 math as `player_history_features`), fixture features are
recomputed per target GW from `/fixtures/`, and only `avg_points_last5` rolls
forward (actuals first, then earlier predictions of the same run).

Model persistence uses the native xgboost API (`xgb.Booster.save_model` /
`load_model`): `XGBRegressor` requires scikit-learn, which the plan excludes.

Run: ``uv run python -m openfpl.predict --gameweek N`` (from src/ml, needs network).
"""

from __future__ import annotations

import argparse
import logging
from collections.abc import Sequence
from pathlib import Path

import numpy as np
import pandas as pd
import xgboost as xgb

from openfpl import fpl_api
from openfpl.model import FEATURE_COLS
from openfpl.paths import MODEL_PATH, PREDICTIONS_DIR
from openfpl.training_data import (
    CUMULATIVE_STATS,
    FIRST_MATCH_REST_DAYS,
    PER90_BASES,
    POSITIONS,
    _num,
    per90_col,
    zscore_strength,
)

MODEL_DEFAULT = MODEL_PATH  # alias kept for --model default
PREDICTIONS_DEFAULT = PREDICTIONS_DIR
LAST_GW = 38

ELEMENT_TYPE_POS = {1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}
POS_ORDER = list(POSITIONS.values())
IDENTITY_COLS = ["player_id", "web_name", "team_code"]

# team_aux columns we consume (indexed by team code). Supplied by
# build_team_aux; a synthetic frame may carry any subset, the rest fall back.
AUX_COLS = (
    "gf_pg", "ga_pg", "xgf_pg", "xga_pg", "cs_rate", "games",
    "elo", "rest_days", "n_matches_14d", "is_first_match",
)
AUX2OPP = {"gf_pg": "opp_gf_pg", "ga_pg": "opp_ga_pg", "xgf_pg": "opp_xgf_pg",
           "xga_pg": "opp_xga_pg", "cs_rate": "opp_cs_rate", "games": "opp_games"}
STRENGTH_COLS = ("strength_attack_home", "strength_attack_away",
                 "strength_defence_home", "strength_defence_away")
OVERALL_COLS = ("strength_overall_home", "strength_overall_away")


def _mean(xs: Sequence[float], default: float = 0.0) -> float:
    return float(sum(xs) / len(xs)) if xs else default


def kickoff_to_ns(v) -> int | None:
    """A kickoff timestamp -> int64 nanoseconds, None if missing/unparseable.

    Same units as the sorted kickoff timelines the rest-day math searchsorts
    over (mirrors the units in training_data.build_gw_rows).
    """
    try:
        t = pd.Timestamp(v)
    except (ValueError, TypeError):
        return None
    if pd.isna(t):
        return None
    try:
        return int(t.as_unit("ns").value)
    except (ValueError, TypeError, AttributeError):
        return None


def rest_days_from_timeline(arr: np.ndarray, target_ko_ns: int | None) -> tuple[float, int, int]:
    """Rest features for a fixture at ``target_ko_ns`` given past kickoffs ``arr``.

    ``arr``: sorted int64-ns kickoffs of all competitions played so far.
    Returns (rest_days, n_matches_14d, is_first_match); unknown kickoff ->
    season-start defaults, matching training_data.build_gw_rows.
    """
    if target_ko_ns is None:
        return FIRST_MATCH_REST_DAYS, 0, 1
    i = int(np.searchsorted(arr, target_ko_ns, side="left"))
    if i > 0:
        rest_days = float((target_ko_ns - int(arr[i - 1])) / 86_400_000_000_000)
        n14 = int(i - int(np.searchsorted(arr, target_ko_ns - 14 * 86_400_000_000_000, side="left")))
        return rest_days, n14, 0
    return FIRST_MATCH_REST_DAYS, 0, 1


def actual_points_by_player(lives: dict[int, dict]) -> dict[int, list[float]]:
    """GW-ordered per-player event points from event-live payloads."""
    per: dict[int, list[float]] = {}
    for gw in sorted(lives, key=lambda g: int(g)):
        for e in ((lives[gw] or {}).get("elements", []) or []):
            try:
                pid = int(e.get("id"))
            except (TypeError, ValueError):
                continue
            stats = e.get("stats") or {}
            per.setdefault(pid, []).append(_num(stats.get("total_points", e.get("total_points"))))
    return per


def rollforward_avg_last5(actual: Sequence[float], preds: Sequence[float]) -> float:
    """Mean of the last <=5 values of actuals followed by earlier predictions."""
    tail = [*list(actual), *list(preds)][-5:]
    return float(sum(tail) / len(tail)) if tail else 0.0


def _per_gw_values(lives: dict[int, dict]) -> dict[int, dict[str, list[float]]]:
    """Per-player per-GW stats from event-live payloads, in GW order.

    Event-live rows are already per-GW (one entry per finished GW), unlike the
    cumulative snapshots training diffs -- so no differencing is needed. Each
    player's lists (minutes, goals, xG, ..., event_points) line up with the
    sorted finished GWs and feed _history_from_values below.
    """
    per: dict[int, dict[str, list[float]]] = {}
    for gw in sorted(lives, key=lambda g: int(g)):
        for e in ((lives[gw] or {}).get("elements", []) or []):
            try:
                pid = int(e.get("id"))
            except (TypeError, ValueError):
                continue
            stats = e.get("stats") or {}
            entry = per.setdefault(
                pid, {src: [] for src in CUMULATIVE_STATS} | {"event_points": []})
            for src in CUMULATIVE_STATS:
                entry[src].append(_num(stats.get(src)))
            entry["event_points"].append(_num(stats.get("total_points", e.get("total_points"))))
    return per


def aux_stat_for_team(aux: pd.DataFrame, code: int, col: str):
    """Opponent/Elo stat for one team, accepting the stored alias columns.

    team_aux stores own-team columns (gf_pg, ..., elo); prediction features
    need them as opponent columns (opp_gf_pg, ...) or own_elo, so accept both
    spellings: ``col`` itself plus the ``opp_<col>`` / ``own_elo`` alias.
    """
    cands = [col]
    if col == "elo":
        cands.append("own_elo")
    else:
        cands.append("opp_" + col)
    for c in cands:
        if c in aux.columns:
            try:
                v = aux.at[code, c]
            except KeyError:
                return None
            return float(v) if v is not None and pd.notna(v) else float("nan")
    return None


def _history_from_values(
    vals: dict[str, list[float]], cost: float, avail: float, selected: float,
) -> dict[str, float]:
    """Same quantities as player_history_features, from per-GW sums.

    Training derives gw_minutes by diffing cumulative snapshots (first snapshot
    counts fully), so cumulative-through-x-1 == sum of per-GW values; the
    shift/last-5/per90 math below matches it exactly, evaluated after the last
    finished GW.
    """
    mins = vals["minutes"]
    apps = sum(1 for m in mins if m > 0)
    prev_minutes = float(sum(mins))
    prev_starts = float(sum(vals["starts"]))
    pts = vals["event_points"]
    last5_pts, last5_min = pts[-5:], mins[-5:]
    feat: dict[str, float] = {
        "prev_minutes_total": prev_minutes,
        "prev_apps": int(apps),
        "prev_starts_rate": float(prev_starts / apps) if apps else 0.0,
        "avg_minutes_last5": _mean(last5_min),
        "minutes_last5_sum": float(sum(last5_min)),
        "avg_points_last5": _mean(last5_pts),
        "points_per_game_recomputed": float(sum(pts) / apps) if apps else 0.0,
    }
    for src, b in CUMULATIVE_STATS.items():
        if b in ("minutes", "starts"):
            continue
        cum = float(sum(vals[src]))
        feat[per90_col(b)] = cum * 90.0 / prev_minutes if prev_minutes > 0 else 0.0
    # Current cost/availability/ownership are the pre-deadline signals, i.e. the
    # bootstrap row (training reads them off the x-1 snapshot for the same reason).
    feat.update({"now_cost": cost, "avail_flag": avail, "selected_by_percent": selected})
    return feat


def debutant_history(cost: float, avail: float, selected: float) -> dict[str, float]:
    """History features for a player with no finished GWs yet (new signing/debutant).

    Mirrors the no-prior-snapshot branch of training_data.build_gw_rows: all
    form features are 0 and only the current price/availability/ownership carry
    signal. Season starts (GW1, nobody has history) hit the same branch in
    training -- it does NOT carry last season's aggregates forward, so
    prediction matches training by construction. Mid-season debutants (new
    signings, promoted youths) take the same zero-history path.
    """
    return {
        "prev_minutes_total": 0.0, "prev_apps": 0, "prev_starts_rate": 0.0,
        "avg_minutes_last5": 0.0, "minutes_last5_sum": 0.0,
        "avg_points_last5": 0.0, "points_per_game_recomputed": 0.0,
        **{per90_col(b): 0.0 for b in PER90_BASES},
        "now_cost": cost,
        "avail_flag": avail,
        "selected_by_percent": selected,
    }


def _strength_table(bootstrap: dict) -> tuple[dict[int, dict[str, float]], float, float]:
    """Bootstrap team strengths with strength_snapshot degeneracy.

    All-zero/blank attack/defence column -> overall-strength means -> 0;
    otherwise NaN -> column mean. Elo is NOT synthesized here (it comes from
    team_aux); league means cover the blank-GW branch.
    """
    rows = []
    for t in bootstrap.get("teams", []) or []:
        try:
            code = int(t.get("code"))
        except (TypeError, ValueError):
            continue
        row: dict[str, float] = {"code": code}
        for c in STRENGTH_COLS + OVERALL_COLS:
            try:
                v = t.get(c)
                row[c] = float(v) if v is not None and pd.notna(v) else float("nan")
            except (TypeError, ValueError):
                row[c] = float("nan")
        rows.append(row)
    if not rows:
        return {}, 0.0, 0.0
    s = pd.DataFrame(rows).set_index("code")
    for c in STRENGTH_COLS:
        col_mean = float(s[c].mean()) if c in s.columns else float("nan")
        if pd.isna(col_mean) or col_mean == 0.0:
            avail = [o for o in OVERALL_COLS if o in s.columns]
            ov = s[avail].mean(axis=1) if avail else pd.Series(0.0, index=s.index)
            fill = ov.where(ov.notna() & (ov != 0), 0.0)
            s[c] = s[c].where(s[c].notna() & (s[c] != 0), fill).fillna(0.0)
        else:
            s[c] = s[c].fillna(col_mean)
    s = zscore_strength(s)
    att = [c for c in STRENGTH_COLS if "attack" in c]
    dfn = [c for c in STRENGTH_COLS if "defence" in c]
    league_att = float(s[att].mean().mean()) if att else 0.0
    league_def = float(s[dfn].mean().mean()) if dfn else 0.0
    table = {int(code): {c: float(s.at[code, c]) for c in STRENGTH_COLS} for code in s.index}
    return table, league_att if pd.notna(league_att) else 0.0, league_def if pd.notna(league_def) else 0.0


def _normalize_aux(team_aux: pd.DataFrame | None) -> dict[int, dict[str, float]]:
    """team_aux rows -> {team code: {stat: value}}, NaN where unknown.

    team_aux is best-effort (the match-stats source may be absent or stale);
    anything unusable becomes {} and every consumer falls back to league means,
    so predictions still ship. Never raises on bad input.
    """
    if team_aux is None or len(team_aux) == 0:
        return {}
    try:
        aux = team_aux.copy()
        aux.index = aux.index.astype(int)
    except (ValueError, TypeError, KeyError, AttributeError):
        return {}
    out: dict[int, dict[str, float]] = {}
    for code in aux.index:
        row = {}
        for c in AUX_COLS:
            try:
                v = aux_stat_for_team(aux, int(code), c)
            except (TypeError, ValueError, KeyError):
                v = float("nan")
            row[c] = v if v is not None and pd.notna(v) else float("nan")
        out[int(code)] = row
    return out


def build_prediction_frame(
    *,
    bootstrap: dict,
    lives: dict[int, dict],
    fixtures_all: list[dict],
    team_aux: pd.DataFrame | None,
    target_gw: int,
    avg_last5_override: dict[int, float] | None = None,
) -> pd.DataFrame:
    """One row per bootstrap player for ``target_gw`` (FEATURE_COLS + identities).

    History features come from event-live per-GW rows through the last finished
    GW (see _history_from_values; players with no finished GWs get
    debutant_history zeros, which is also the GW1 path when nobody has
    history). Fixture/strength/rest features come from ``fixtures_all`` for the
    target GW plus ``team_aux``. Blank GWs (no fixture: blanks, or DGW teams
    outside the target) are NOT dropped -- they get one row with n_fixtures=0
    and league-average opponent features, because the model needs a prediction
    for every owned player. ``avg_last5_override`` replaces avg_points_last5
    for horizon GWs beyond the first (rollforward of actuals + earlier
    predictions); history is otherwise frozen at the last finished GW.
    """
    lives = lives or {}
    fixtures_all = fixtures_all or []
    override = avg_last5_override or {}

    # Live id -> code ONLY via bootstrap.teams matched on id (never pulse_id).
    id_to_code: dict[int, int] = {}
    for t in bootstrap.get("teams", []) or []:
        try:
            id_to_code[int(t["id"])] = int(t["code"])
        except (TypeError, ValueError, KeyError):
            continue

    # --- fixtures of the target GW ---
    team_fix: dict[int, list[dict]] = {}
    for f in fixtures_all:
        try:
            ev = int(f["event"]) if f.get("event") is not None else None
        except (TypeError, ValueError):
            continue
        if ev != target_gw:
            continue
        try:
            h_id, a_id = int(f["team_h"]), int(f["team_a"])
        except (TypeError, ValueError, KeyError):
            continue
        h, a = id_to_code.get(h_id), id_to_code.get(a_id)
        if h is None or a is None:
            continue
        ko = pd.to_datetime(f.get("kickoff_time"), utc=True, errors="coerce")
        team_fix.setdefault(h, []).append({"opp": a, "home": 1, "ko": ko})
        team_fix.setdefault(a, []).append({"opp": h, "home": 0, "ko": ko})
    gw_kos = [f["ko"] for fix in team_fix.values() for f in fix if pd.notna(f["ko"])]
    xko_gw_ns = kickoff_to_ns(min(gw_kos)) if gw_kos else None

    # --- submodule-only features (opp xG/elo/rest); absent -> league/PL fallbacks ---
    aux = _normalize_aux(team_aux)
    with_games = [r for r in aux.values()
                  if pd.isna(r["games"]) or r["games"] > 0] or list(aux.values())
    league_avg = {opp: _mean([r[src] for r in with_games if pd.notna(r[src])])
                  for opp, src in [(AUX2OPP[c], c) for c in
                                   ("gf_pg", "ga_pg", "xgf_pg", "xga_pg", "cs_rate", "games")]}
    league_elo = _mean([r["elo"] for r in aux.values() if pd.notna(r["elo"])])
    strength, league_att, league_def = _strength_table(bootstrap)

    # PL-only kickoff timeline fallback (used when team_aux lacks the team).
    fb_kos: dict[int, list[int]] = {}
    for f in fixtures_all:
        try:
            h_id, a_id = int(f["team_h"]), int(f["team_a"])
        except (TypeError, ValueError, KeyError):
            continue
        h, a = id_to_code.get(h_id), id_to_code.get(a_id)
        if h is None or a is None:
            continue
        ns = kickoff_to_ns(f.get("kickoff_time"))
        if ns is None:
            continue
        fb_kos.setdefault(h, []).append(ns)
        fb_kos.setdefault(a, []).append(ns)
    for v in fb_kos.values():
        v.sort()
    fb_arr = {code: np.array(kos, dtype=np.int64) for code, kos in fb_kos.items()}

    def team_features(code: int) -> dict[str, float]:
        fix = team_fix.get(code, [])
        n_fix = len(fix)
        if n_fix:
            opps = [f["opp"] for f in fix]
            opp_feat = {}
            for src, opp_col in AUX2OPP.items():
                vals = [aux[o][src] if o in aux and pd.notna(aux[o][src]) else league_avg[opp_col]
                        for o in opps]
                opp_feat[opp_col] = _mean(vals, default=league_avg[opp_col])
            home_frac = _mean([f["home"] for f in fix])
            att, dfn, oatt, odfn = [], [], [], []
            for f in fix:
                s_own = strength.get(code)
                s_opp = strength.get(f["opp"])
                side = "home" if f["home"] else "away"
                oside = "away" if f["home"] else "home"
                att.append(s_own[f"strength_attack_{side}"] if s_own else league_att)
                dfn.append(s_own[f"strength_defence_{side}"] if s_own else league_def)
                oatt.append(s_opp[f"strength_attack_{oside}"] if s_opp else league_att)
                odfn.append(s_opp[f"strength_defence_{oside}"] if s_opp else league_def)
            own_elo = aux[code]["elo"] if code in aux and pd.notna(aux[code]["elo"]) else league_elo
            opp_elo = _mean([aux[o]["elo"] if o in aux and pd.notna(aux[o]["elo"]) else league_elo
                             for o in opps], default=league_elo)
            str_feat = {
                "own_strength_attack": _mean(att, default=league_att),
                "own_strength_defence": _mean(dfn, default=league_def),
                "own_elo": own_elo,
                "opp_strength_attack": _mean(oatt, default=league_att),
                "opp_strength_defence": _mean(odfn, default=league_def),
                "opp_elo": opp_elo,
            }
        else:  # blank GW: league-average opponent features, home_frac 0.0
            opp_feat = dict(league_avg)
            home_frac = 0.0
            str_feat = {
                "own_strength_attack": league_att, "own_strength_defence": league_def,
                "own_elo": league_elo, "opp_strength_attack": league_att,
                "opp_strength_defence": league_def, "opp_elo": league_elo,
            }
        if code in aux and all(pd.notna(aux[code][c])
                               for c in ("rest_days", "n_matches_14d", "is_first_match")):
            rest = (float(aux[code]["rest_days"]), int(aux[code]["n_matches_14d"]),
                    int(aux[code]["is_first_match"]))
        else:
            kos = [f["ko"] for f in fix if pd.notna(f["ko"])]
            xko = kickoff_to_ns(min(kos)) if kos else xko_gw_ns
            rest = rest_days_from_timeline(fb_arr.get(code, np.array([], dtype=np.int64)), xko)
        return {
            "n_fixtures": n_fix, "is_dgw": int(n_fix == 2),
            **opp_feat, "home_frac": home_frac, **str_feat,
            "rest_days": rest[0], "n_matches_14d": rest[1], "is_first_match": rest[2],
        }

    team_cache: dict[int, dict[str, float]] = {}
    per_gw = _per_gw_values(lives)
    out_rows = []
    for e in bootstrap.get("elements", []) or []:
        try:
            pid = int(e.get("id"))
        except (TypeError, ValueError):
            continue
        try:
            code = id_to_code.get(int(e.get("team")), int(e.get("team_code", 0)))
        except (TypeError, ValueError):
            code = 0
        cost = _num(e.get("now_cost")) / 10  # API tenths -> £m (training scale)
        avail = 100.0 if e.get("status") == "a" else _num(e.get("chance_of_playing_next_round"))
        selected = _num(e.get("selected_by_percent"))
        hist = (_history_from_values(per_gw[pid], cost, avail, selected)
                if pid in per_gw else debutant_history(cost, avail, selected))
        if pid in override:
            hist["avg_points_last5"] = float(override[pid])
        if code not in team_cache:
            team_cache[code] = team_features(code)
        pos = ELEMENT_TYPE_POS.get(e.get("element_type"))
        out_rows.append({
            "player_id": pid, "web_name": e.get("web_name"), "team_code": code,
            **hist,
            **{f"pos_{v}": int(pos == v) for v in POS_ORDER},
            **team_cache[code],
        })
    frame = pd.DataFrame(out_rows, columns=IDENTITY_COLS + FEATURE_COLS).sort_values(
        "player_id").reset_index(drop=True)
    return frame[FEATURE_COLS + IDENTITY_COLS]


def load_model(path: Path) -> xgb.Booster:
    """Load a native-Booster artifact written by openfpl.model.train."""
    bst = xgb.Booster()
    bst.load_model(path)
    return bst


def predict_gw(model: xgb.Booster, frame: pd.DataFrame) -> pd.DataFrame:
    """Add clipped `pred_points` ([0, 24]: observed label max; DGW max 19)."""
    dmat = xgb.DMatrix(frame[FEATURE_COLS].to_numpy(dtype=float))
    out = frame.copy()
    out["pred_points"] = np.clip(np.asarray(model.predict(dmat), dtype=float), 0.0, 24.0)
    return out


def build_team_aux() -> pd.DataFrame | None:
    """Curated team features (opponent xG/rest/elo) at the freshest finished GW.

    Returns None (with a warning) when the curated match-stats source is
    absent -- callers fall back to league means / PL-only kickoffs.
    """
    from openfpl.training_data import (
        SEASONS,
        finished_prem_rows,
        load_season,
        opponent_table,
        rest_entries,
        strength_snapshot,
    )

    try:
        data = None
        for season in reversed(SEASONS):
            try:
                data = load_season(season)
                break
            except (RuntimeError, OSError, FileNotFoundError):
                continue
        if data is None:
            logging.getLogger(__name__).warning(
                "curated team data unavailable; team_aux=None (league-mean fallbacks).")
            return None
        latest = int(max(data["finished_gws"]))
        agg, _ = opponent_table(data, latest)
        elo_gw = latest
        for gw in sorted(data["teams"], reverse=True):
            if gw > latest:
                continue
            elo = data["teams"][gw].get("elo")
            if elo is not None and bool(elo.notna().any()):
                elo_gw = int(gw)
                break
        if elo_gw < latest:
            logging.getLogger(__name__).warning(
                "elo ratings trail at GW%d (latest finished GW%d); using GW%d.",
                elo_gw, latest, elo_gw)
        strength = strength_snapshot(data, elo_gw)
        timeline = rest_entries(data)
        prx = finished_prem_rows(data["matches"][latest])
        kos = pd.to_datetime(prx["kickoff_time"], utc=True, errors="coerce").dropna()
        round_ref_ns = kickoff_to_ns(kos.min()) if len(kos) else None
        team_kos: dict[int, list[int]] = {}
        for t, g in timeline.groupby("team"):
            ns = (pd.to_datetime(g["kickoff"], utc=True).dt.tz_convert("UTC")
                  .dt.tz_localize(None).astype("datetime64[ns]").astype("int64"))
            team_kos[int(t)] = sorted(ns.tolist())
        rows = []
        for code in sorted(set(int(c) for c in agg.index) | set(int(c) for c in strength.index)):
            a = agg.loc[code] if code in agg.index else None
            rest = rest_days_from_timeline(np.array(team_kos.get(code, []), dtype=np.int64), round_ref_ns)
            rows.append({
                "code": code,
                "gf_pg": float(a["gf_pg"]) if a is not None else 0.0,
                "ga_pg": float(a["ga_pg"]) if a is not None else 0.0,
                "xgf_pg": float(a["xgf_pg"]) if a is not None else 0.0,
                "xga_pg": float(a["xga_pg"]) if a is not None else 0.0,
                "cs_rate": float(a["cs_rate"]) if a is not None else 0.0,
                "games": float(a["games"]) if a is not None else 0.0,
                "elo": float(strength.at[code, "elo"]) if code in strength.index else 0.0,
                "rest_days": rest[0], "n_matches_14d": rest[1], "is_first_match": rest[2],
            })
        return pd.DataFrame(rows).set_index("code")
    except Exception as e:  # best-effort loader: predictions still ship on fallbacks
        logging.getLogger(__name__).warning("team_aux build failed (%s); using league-mean fallbacks.", e)
        return None


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    log = logging.getLogger(__name__)
    try:
        parser = argparse.ArgumentParser(description="Predict per-player xP for the remaining GWs.")
        parser.add_argument("--gameweek", type=int, default=None)
        parser.add_argument("--horizon", type=int, default=None)
        parser.add_argument("--season", type=str, default=None)
        parser.add_argument("--model", type=Path, default=MODEL_DEFAULT)
        parser.add_argument("--out", type=Path, default=PREDICTIONS_DEFAULT)
        args = parser.parse_args()
        if args.horizon is not None and args.horizon < 1:
            raise RuntimeError("--horizon must be >= 1")
        bootstrap = fpl_api.get_bootstrap()
        gw = args.gameweek if args.gameweek is not None else fpl_api.resolve_next_gw(bootstrap)
        horizon = args.horizon if args.horizon is not None else max(1, LAST_GW - gw + 1)
        if not Path(args.model).exists():
            raise RuntimeError(f"model not found: {args.model}")
        try:
            model = load_model(Path(args.model))
        except Exception as e:
            raise RuntimeError(f"could not load model {args.model}: {e}")

        finished = sorted(int(e["id"]) for e in bootstrap.get("events", [])
                          if e.get("finished") and int(e["id"]) < gw)
        lives = {g: fpl_api.get_event_live(g) for g in finished}
        fixtures_all = fpl_api.get_fixtures()
        team_aux = build_team_aux()
        if args.season is not None:
            log.info("season label: %s", args.season)

        pids = [int(e["id"]) for e in bootstrap.get("elements", []) if e.get("id") is not None]
        actuals = actual_points_by_player(lives)
        preds_by_player: dict[int, list[float]] = {}
        matrices = []
        for k in range(horizon):
            target = gw + k
            override = ({pid: rollforward_avg_last5(actuals.get(pid, []),
                                                    preds_by_player.get(pid, []))
                         for pid in pids} if k > 0 else None)
            frame = build_prediction_frame(
                bootstrap=bootstrap, lives=lives, fixtures_all=fixtures_all,
                team_aux=team_aux, target_gw=target, avg_last5_override=override)
            pred = predict_gw(model, frame)
            pos = np.where(frame["pos_GKP"] == 1, "GKP", np.where(
                frame["pos_DEF"] == 1, "DEF", np.where(frame["pos_MID"] == 1, "MID", "FWD")))
            m = pd.DataFrame({
                "player_id": pred["player_id"], "web_name": pred["web_name"],
                "team_code": pred["team_code"], "target_gw": target, "pos": pos,
                "n_fixtures": pred["n_fixtures"], "home_frac": pred["home_frac"],
                "pred_points": pred["pred_points"],
            })
            matrices.append(m)
            for pid, pts in zip(pred["player_id"], pred["pred_points"]):
                preds_by_player.setdefault(int(pid), []).append(float(pts))

        matrix = pd.concat(matrices, ignore_index=True)[
            ["player_id", "web_name", "team_code", "target_gw",
             "pos", "n_fixtures", "home_frac", "pred_points"]]
        out_dir = Path(args.out)
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / f"gw{gw}_to_gw{gw + horizon - 1}.csv"
        matrix.to_csv(out_path, index=False)
        for target, n in matrix.groupby("target_gw").size().items():
            log.info("GW%s: %s rows", target, n)
        first = matrix[matrix["target_gw"] == gw].nlargest(10, "pred_points")
        log.info("top-10 GW%s by pred_points:", gw)
        for _, r in first.iterrows():
            log.info("  %s (%s): %.2f", r['web_name'], r['team_code'], float(r['pred_points']))
        log.info("Wrote %s (%d rows, %d cols)", out_path, len(matrix), len(matrix.columns))
    except RuntimeError as e:
        log.error("%s", e)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
