"""Per-gameweek xP prediction engine.

One row per player per remaining gameweek: history features are frozen at the
last finished GW (recomputed from event-live per-GW rows with the same
shift/last-5/per90 math as `player_history_features`), previous-season
features come from the newest complete season, fixture and rest features are
recomputed per target GW from `/fixtures/` plus the all-competitions kickoff
timeline, and only `avg_points_last5` rolls forward (actuals first, then
earlier predictions of the same run).

Model persistence uses the native xgboost API (`xgb.Booster.save_model` /
`load_model`): `XGBRegressor` requires scikit-learn, which the plan excludes.

Run: ``uv run python -m yafpl.predict --gameweek N`` (from src/ml, needs network).
"""

from __future__ import annotations

import argparse
import logging
from collections.abc import Sequence
from pathlib import Path

import numpy as np
import pandas as pd
import xgboost as xgb

from yafpl import fpl_api
from yafpl.model import FEATURE_COLS
from yafpl.paths import MODEL_PATH, PREDICTIONS_DIR
from yafpl.training_data import (
    CUMULATIVE_STATS,
    FIRST_MATCH_REST_DAYS,
    FORM_COLS,
    PER90_BASES,
    POSITIONS,
    PREV_SEASON_MISSING,
    SEASONS,
    _num,
    fully_finished,
    load_season,
    per90_col,
    rest_entries,
    rolling_form,
    season_end_features,
    season_history,
    season_matches,
    team_match_log,
)

MODEL_DEFAULT = MODEL_PATH  # alias kept for --model default
PREDICTIONS_DEFAULT = PREDICTIONS_DIR
LAST_GW = 38
DAY_NS = 86_400_000_000_000
# Kickoffs older than this before the first fixture belong to last season;
# training timelines never cross a season, so prediction drops them too.
SEASON_START_MARGIN_NS = 30 * DAY_NS

ELEMENT_TYPE_POS = {1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}
POS_ORDER = list(POSITIONS.values())
IDENTITY_COLS = ["player_id", "web_name", "team_code"]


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
        rest_days = float((target_ko_ns - int(arr[i - 1])) / DAY_NS)
        n14 = int(i - int(np.searchsorted(arr, target_ko_ns - 14 * DAY_NS, side="left")))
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


def _history_from_values(
    vals: dict[str, list[float]], avail: float,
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
    # Current availability is the pre-deadline signal, i.e. the bootstrap row
    # (training reads it off the x-1 snapshot for the same reason).
    feat["avail_flag"] = avail
    return feat


def debutant_history(avail: float) -> dict[str, float]:
    """History features for a player with no finished GWs yet (GW1, new signing).

    Matches training rows whose x-1 snapshot has no earlier GWs: all in-season
    form features are 0 and only availability (plus previous-season features,
    added by the caller) carries signal.
    """
    return {
        "prev_minutes_total": 0.0, "prev_apps": 0, "prev_starts_rate": 0.0,
        "avg_minutes_last5": 0.0, "minutes_last5_sum": 0.0,
        "avg_points_last5": 0.0, "points_per_game_recomputed": 0.0,
        **{per90_col(b): 0.0 for b in PER90_BASES},
        "avail_flag": avail,
    }


def _normalize_aux(team_aux: pd.DataFrame | None) -> dict[int, dict]:
    """team_aux rows -> {team code: {FORM_COLS..., "kickoffs": [ns, ...]}}."""
    if team_aux is None or len(team_aux) == 0:
        raise RuntimeError("team_aux is required: curated team data (FPL-Core-Insights) missing.")
    return {int(code): row for code, row in team_aux.to_dict("index").items()}


def build_prediction_frame(
    *,
    bootstrap: dict,
    lives: dict[int, dict],
    fixtures_all: list[dict],
    team_aux: pd.DataFrame,
    target_gw: int,
    prev_season: dict[int, dict[str, float]] | None = None,
    avg_last5_override: dict[int, float] | None = None,
) -> pd.DataFrame:
    """One row per bootstrap player for ``target_gw`` (FEATURE_COLS + identities).

    History features come from event-live per-GW rows through the last finished
    GW (see _history_from_values; players with no finished GWs get
    debutant_history zeros). ``prev_season`` maps player ``code`` to
    PREV_SEASON_COLS (NaN when absent, i.e. no PL history). Team form comes from ``team_aux``;
    rest features come from each team's own target kickoff against its
    ``team_aux`` kickoff timeline plus all PL fixtures before it. Blank GWs are
    NOT dropped -- they get one row with n_fixtures=0 and league-average
    opponent features. ``avg_last5_override`` replaces avg_points_last5 for
    horizon GWs beyond the first; history is otherwise frozen.
    """
    lives = lives or {}
    fixtures_all = fixtures_all or []
    override = avg_last5_override or {}
    prev_season = prev_season or {}
    aux = _normalize_aux(team_aux)

    # Live id -> code ONLY via bootstrap.teams matched on id (never pulse_id).
    id_to_code: dict[int, int] = {}
    for t in bootstrap.get("teams", []) or []:
        try:
            id_to_code[int(t["id"])] = int(t["code"])
        except (TypeError, ValueError, KeyError):
            continue

    # --- fixtures of the target GW + PL kickoffs of every fixture ---
    team_fix: dict[int, list[dict]] = {}
    kos_by_team: dict[int, set[int]] = {}
    for f in fixtures_all:
        try:
            h, a = id_to_code.get(int(f["team_h"])), id_to_code.get(int(f["team_a"]))
        except (TypeError, ValueError, KeyError):
            continue
        if h is None or a is None:
            continue
        ns = kickoff_to_ns(f.get("kickoff_time"))
        if ns is not None:
            kos_by_team.setdefault(h, set()).add(ns)
            kos_by_team.setdefault(a, set()).add(ns)
        try:
            ev = int(f["event"]) if f.get("event") is not None else None
        except (TypeError, ValueError):
            continue
        if ev != target_gw:
            continue
        ko = pd.to_datetime(f.get("kickoff_time"), utc=True, errors="coerce")
        team_fix.setdefault(h, []).append({"opp": a, "home": 1, "ko": ko})
        team_fix.setdefault(a, []).append({"opp": h, "home": 0, "ko": ko})
    gw_kos = [f["ko"] for fix in team_fix.values() for f in fix if pd.notna(f["ko"])]
    xko_gw_ns = kickoff_to_ns(min(gw_kos)) if gw_kos else None

    # Rest timeline: all-competition kickoffs played so far + every PL fixture,
    # so later horizon GWs also count the fixtures before them.
    season_start = min((k for v in kos_by_team.values() for k in v), default=None)
    for code, r in aux.items():
        kos_by_team.setdefault(code, set()).update(
            k for k in r["kickoffs"] if season_start is None or k >= season_start - SEASON_START_MARGIN_NS)
    timelines = {c: np.array(sorted(v), dtype=np.int64) for c, v in kos_by_team.items()}
    no_kos = np.array([], dtype=np.int64)

    known = [r for r in aux.values() if pd.notna(r["games"]) and r["games"] > 0]
    league_avg = {c: _mean([r[c] for r in known if pd.notna(r[c])]) for c in FORM_COLS}
    promoted = {**league_avg, "games": 0.0}  # no PL rows yet, as in training

    def form(code: int) -> dict[str, float]:
        r = aux.get(code)
        return ({c: r[c] for c in FORM_COLS} if r and pd.notna(r["games"]) and r["games"] > 0
                else promoted)

    def team_features(code: int) -> dict[str, float]:
        fix = team_fix.get(code, [])
        n_fix = len(fix)
        opp = [form(f["opp"]) for f in fix]  # blank GW: league mean, home_frac 0.0
        opp_feat = {f"opp_{c}": _mean([r[c] for r in opp], default=league_avg[c]) for c in FORM_COLS}
        kos = [f["ko"] for f in fix if pd.notna(f["ko"])]
        xko = kickoff_to_ns(min(kos)) if kos else xko_gw_ns
        rest = rest_days_from_timeline(timelines.get(code, no_kos), xko)
        return {
            "n_fixtures": n_fix, "is_dgw": int(n_fix == 2),
            **opp_feat, "home_frac": _mean([f["home"] for f in fix]),
            **{f"own_{c}": v for c, v in form(code).items()},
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
        avail = 100.0 if e.get("status") == "a" else _num(e.get("chance_of_playing_next_round"))
        hist = _history_from_values(per_gw[pid], avail) if pid in per_gw else debutant_history(avail)
        if pid in override:
            hist["avg_points_last5"] = float(override[pid])
        if code not in team_cache:
            team_cache[code] = team_features(code)
        pos = ELEMENT_TYPE_POS.get(e.get("element_type"))
        out_rows.append({
            "player_id": pid, "web_name": e.get("web_name"), "team_code": code,
            **hist, **prev_season.get(e.get("code"), PREV_SEASON_MISSING),
            **{f"pos_{v}": int(pos == v) for v in POS_ORDER},
            **team_cache[code],
        })
    frame = pd.DataFrame(out_rows, columns=IDENTITY_COLS + FEATURE_COLS).sort_values(
        "player_id").reset_index(drop=True)
    return frame[FEATURE_COLS + IDENTITY_COLS]


def load_model(path: Path) -> xgb.Booster:
    """Load a native-Booster artifact written by yafpl.model.train."""
    bst = xgb.Booster()
    bst.load_model(path)
    return bst


def predict_gw(model: xgb.Booster, frame: pd.DataFrame) -> pd.DataFrame:
    """Add clipped `pred_points` ([0, 24]: observed label max; DGW max 19)."""
    dmat = xgb.DMatrix(frame[FEATURE_COLS].astype(float), feature_names=FEATURE_COLS)
    out = frame.copy()
    out["pred_points"] = np.clip(np.asarray(model.predict(dmat), dtype=float), 0.0, 24.0)
    return out


def _latest_season() -> dict:
    for season in reversed(SEASONS):
        try:
            return load_season(season)
        except (RuntimeError, OSError):
            continue
    raise RuntimeError("curated team data unavailable (FPL-Core-Insights).")


def build_team_aux() -> pd.DataFrame:
    """Per team code: rolling form after the latest finished matches + the
    sorted int64-ns all-competition kickoff timeline (``kickoffs``).

    Form uses this season's plus last season's PL matches, as in training.
    """
    data = _latest_season()
    i = SEASONS.index(data["season"])
    log = pd.concat([team_match_log(season_matches(s)) for s in SEASONS[max(i - 1, 0):i]]
                    + [team_match_log(data["matches"])], ignore_index=True)
    form = rolling_form(log, pd.Timestamp.now(tz="UTC"))
    team_kos: dict[int, list[int]] = {}
    for t, g in rest_entries(data).groupby("team"):
        ns = (pd.to_datetime(g["kickoff"], utc=True).dt.tz_convert("UTC")
              .dt.tz_localize(None).astype("datetime64[ns]").astype("int64"))
        team_kos[int(t)] = sorted(ns.tolist())
    return pd.DataFrame([{
        "code": code,
        **{c: float(form.at[code, c]) if code in form.index else float("nan") for c in FORM_COLS},
        "kickoffs": team_kos.get(code, []),
    } for code in sorted(data["key_map"])]).set_index("code")


def prev_season_table() -> dict[int, dict[str, float]]:
    """PREV_SEASON_COLS per player_code from the newest season finished through GW38."""
    for season in reversed(SEASONS):
        try:
            data = load_season(season)
        except (RuntimeError, OSError):
            continue
        if max(data["finished_gws"]) == LAST_GW and fully_finished(data["matches"][LAST_GW]):
            return season_end_features(season_history(data), data["players"])
    raise RuntimeError("no complete season found for previous-season features.")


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
        prev_season = prev_season_table()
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
                team_aux=team_aux, target_gw=target, prev_season=prev_season,
                avg_last5_override=override)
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
