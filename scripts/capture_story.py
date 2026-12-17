#!/usr/bin/env python3
"""Capture the landing-page story data from the live Dhundh API.

Calls GET /cities and POST /plan for two trips (Lucknow story trip and the
Delhi trip used for the scale mention), then writes src/data/story.json so the
landing page can read real data without any runtime network calls.

Usage: python scripts/capture_story.py
"""
from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = ROOT / ".env"
OUT_PATH = ROOT / "src" / "data" / "story.json"

STORY = {
    "key": "story",
    "city": "lucknow",
    "pickup": "Hazratganj",
    "drop": "Mahanagar",
}
DELHI = {
    "key": "delhi",
    "city": "delhi",
    "pickup": "Karol Bagh",
    "drop": "Connaught Place",
}


def read_env(name: str) -> str:
    if not ENV_PATH.exists():
        raise SystemExit(f".env not found at {ENV_PATH}")
    for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        if k.strip() == name:
            return v.strip().strip('"').strip("'")
    raise SystemExit(f"{name} is not set in .env")


def request_json(url: str, body: dict | None = None, timeout: int = 60):
    data = None
    headers = {"accept": "application/json"}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["content-type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if body is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            payload = res.read().decode("utf-8")
            return json.loads(payload)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")
        raise SystemExit(f"{url} -> HTTP {e.code}: {detail}") from e


def preset_coords(city: dict, name: str) -> dict:
    for p in city.get("presets", []):
        if p.get("name") == name:
            return {"lat": p["lat"], "lon": p["lon"]}
    raise SystemExit(f"preset {name!r} not found in city {city.get('id')!r}")


def capture_trip(api: str, city: dict, spec: dict) -> dict:
    pickup = preset_coords(city, spec["pickup"])
    drop = preset_coords(city, spec["drop"])
    plan = request_json(
        f"{api}/plan",
        {"city": spec["city"], "pickup": pickup, "drop": drop, "definition": "B"},
    )
    return {
        "city": spec["city"],
        "pickup_name": spec["pickup"],
        "drop_name": spec["drop"],
        "pickup": pickup,
        "drop": drop,
        "plan": plan,
    }


def round_trip_check(story_plan: dict) -> bool:
    fastest = story_plan["fastest"]
    f_gap = fastest["longest_gap_m"]
    ok = False
    for o in story_plan.get("options", []):
        if not o.get("feasible"):
            continue
        extra = o.get("extra_minutes")
        gap = o.get("longest_gap_m")
        if extra is None or gap is None:
            continue
        if 1 <= extra <= 6 and gap <= 0.55 * f_gap:
            ok = True
            break
    if not ok:
        print(
            "WARNING: story trip round-trip check failed: expected a feasible option with "
            "1 <= extra_minutes <= 6 and longest_gap_m <= 0.55 x fastest longest_gap_m "
            f"(fastest gap {f_gap} m).",
            file=sys.stderr,
        )
    return ok


def main() -> int:
    api = read_env("VITE_API_URL").strip().rstrip("/")
    host = urlparse(api).hostname or ""
    print(f"capturing from {host}")

    cities_res = request_json(f"{api}/cities")
    cities = {c["id"]: c for c in cities_res.get("cities", [])}
    for spec in (STORY, DELHI):
        if spec["city"] not in cities:
            raise SystemExit(f"city {spec['city']!r} missing from GET /cities")

    story_trip = capture_trip(api, cities[STORY["city"]], STORY)
    delhi_trip = capture_trip(api, cities[DELHI["city"]], DELHI)

    check_ok = round_trip_check(story_trip["plan"])

    out = {
        "meta": {
            "captured_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "api_host": host,
            "note": "captured from the live router",
            "story_round_trip_check": check_ok,
        },
        "cities": cities_res,
        "trips": {
            "story": story_trip,
            "delhi": delhi_trip,
        },
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    p = story_trip["plan"]
    print(f"wrote {OUT_PATH.relative_to(ROOT)}")
    print(
        "story: fastest {:.1f} min / {} m gap; default candidate options: {}".format(
            p["fastest"]["minutes"],
            p["fastest"]["longest_gap_m"],
            ", ".join(
                f"{o['limit_m']}m:+{o['extra_minutes']}min/{o['longest_gap_m']}m"
                for o in p["options"]
                if o.get("feasible") and 1 <= (o.get("extra_minutes") or 0) <= 5
            ),
        ),
    )
    print(f"round-trip check: {'PASS' if check_ok else 'FAIL'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
