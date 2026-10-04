"""Minimal live FPL API client (stdlib only).

Run: ``uv run python -m openfpl.fpl_api`` (repo root, needs network).
"""

from __future__ import annotations

import datetime
import json
import logging
import time
import urllib.error
import urllib.request
from pathlib import Path

log = logging.getLogger(__name__)

# Repo root: this file is <root>/src/openfpl/fpl_api.py, so
# parents[0]=openfpl, parents[1]=src, parents[2]=root.
ROOT = Path(__file__).resolve().parents[2]

BASE = "https://fantasy.premierleague.com/api"
HEADERS = {"User-Agent": "Mozilla/5.0 (openfpl)"}


def _get_json(path: str, *, tries: int = 3, backoff_s: float = 1.0) -> dict | list:
    """GET ``BASE + path`` and parse the JSON body.

    Retries ``tries`` times with exponential backoff (``backoff_s * 2**attempt``).
    Blocking ``sleep`` is safe here: every caller is a single-threaded CLI, so
    there is no event loop or worker pool to stall.
    """
    url = BASE + path
    last: Exception | None = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (urllib.error.URLError, urllib.error.HTTPError) as e:
            last = e
            if attempt < tries - 1:
                time.sleep(backoff_s * 2**attempt)
    raise RuntimeError(f"GET {url} failed after {tries} tries: {last}")


def get_bootstrap(cache: Path | None = None) -> dict:
    """GET /bootstrap-static/, cache raw JSON, return parsed."""
    if cache is None:
        cache = ROOT / "data" / "cache" / f"bootstrap_{datetime.date.today().isoformat()}.json"
    elif cache.suffix != ".json":
        cache = cache / f"bootstrap_{datetime.date.today().isoformat()}.json"
    data = _get_json("/bootstrap-static/")
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(data), encoding="utf-8")
    return data


def get_event_live(gw: int) -> dict:
    """GET /event/{gw}/live/ (all players' per-GW stats)."""
    return _get_json(f"/event/{gw}/live/")  # type: ignore[return-value]


def get_fixtures(event: int | None = None) -> list[dict]:
    """GET /fixtures/ (all 380) or /fixtures/?event={gw}."""
    path = "/fixtures/" if event is None else f"/fixtures/?event={event}"
    return _get_json(path)  # type: ignore[return-value]


def resolve_next_gw(bootstrap: dict) -> int:
    """First events entry with is_next True, else RuntimeError."""
    for ev in bootstrap.get("events", []):
        if ev.get("is_next"):
            return int(ev["id"])
    raise RuntimeError("--gameweek required")


def main() -> None:
    """Smoke check: fetch bootstrap + resolve next GW (``python -m openfpl.fpl_api``)."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    try:
        bootstrap = get_bootstrap()
        gw = resolve_next_gw(bootstrap)
        log.info("next gameweek: %s", gw)
    except RuntimeError as e:
        log.error("%s", e)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
