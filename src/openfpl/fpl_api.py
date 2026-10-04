"""Minimal live FPL API client (stdlib only).

Run: ``uv run python -m openfpl.fpl_api`` (repo root, needs network).
"""

from __future__ import annotations

import datetime
import json
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

BASE = "https://fantasy.premierleague.com/api"
HEADERS = {"User-Agent": "Mozilla/5.0 (openfpl)"}


def _get_json(path: str) -> dict | list:
    """GET ``BASE + path`` and parse the JSON body, one retry then RuntimeError."""
    url = BASE + path
    last: Exception | None = None
    for _ in range(2):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (urllib.error.URLError, urllib.error.HTTPError) as e:
            last = e
    raise RuntimeError(f"GET {url} failed: {last}")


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
    try:
        bootstrap = get_bootstrap()
        gw = resolve_next_gw(bootstrap)
        print(f"next gameweek: {gw}")
    except RuntimeError as e:
        print(f"ERROR: {e}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
