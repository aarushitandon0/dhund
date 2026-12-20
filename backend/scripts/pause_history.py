"""What the fog pause rule would have meant over the last 14 days.

For VIDP (Delhi, Palam) and VILK (Lucknow), read the last 14 days of airport
reports from NOAA AWC (the same reader as the 3d visibility check) and look at
the hours 5 to 9 AM IST (5, 6, 7, 8, 9). Each hour is matched to the nearest
METAR within 30 minutes; a measured visibility below a limit counts as under it
(exactly the limit is not under it, same as the API rule).

For each limit it saves: how many hours were under it, how many mornings were
affected (with the dates), and how much data was missing.

Run:  .venv/Scripts/python backend/scripts/pause_history.py
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_DIR = os.path.dirname(BACKEND_DIR)
SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
for _p in (BACKEND_DIR, SCRIPTS_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from check_visibility_forecast import (  # noqa: E402
    COMPARE_HOURS_IST,
    DAYS,
    IST,
    MATCH_WINDOW,
    STATIONS,
    fetch_metars,
)
from dhundh.metar import parse_metar_raw  # noqa: E402

LIMITS = (50, 200, 500, 1000)


def city_history(city_key, now_utc):
    cfg = STATIONS[city_key]
    now_ist = now_utc.astimezone(IST)
    start_ist = now_ist - datetime.timedelta(days=DAYS)

    metars, chunks = fetch_metars(cfg["station"], now_utc)
    metar_times = sorted(metars.keys())

    candidate_hours = []
    day = start_ist.replace(hour=0, minute=0, second=0, microsecond=0)
    end_day = now_ist.replace(hour=0, minute=0, second=0, microsecond=0)
    while day <= end_day:
        for hour in COMPARE_HOURS_IST:
            t_ist = day.replace(hour=hour)
            if start_ist <= t_ist <= now_ist:
                candidate_hours.append(t_ist)
        day += datetime.timedelta(days=1)

    readings = []  # (t_ist, visibility_m or None)
    missing = 0
    for t_ist in candidate_hours:
        t_utc = t_ist.astimezone(datetime.timezone.utc)
        nearest = None
        for mt in metar_times:
            d = abs((mt - t_utc).total_seconds())
            if d <= MATCH_WINDOW.total_seconds():
                if nearest is None or d < nearest[0]:
                    nearest = (d, mt)
        if nearest is None:
            missing += 1
            readings.append((t_ist, None))
            continue
        vis_m, _at_least, _weather = parse_metar_raw(metars[nearest[1]])
        if vis_m is None:
            missing += 1
            readings.append((t_ist, None))
            continue
        readings.append((t_ist, vis_m))

    limits = {}
    for limit in LIMITS:
        under = [(t, v) for t, v in readings if v is not None and v < limit]
        dates = sorted({t.date().isoformat() for t, _v in under})
        limits[str(limit)] = {
            "under_hours": len(under),
            "mornings_affected": len(dates),
            "dates": dates,
        }

    all_dates = sorted({t.date().isoformat() for t in candidate_hours})
    return {
        "station": cfg["station"],
        "station_name": cfg["name"],
        "metar_chunks": chunks,
        "metar_reports": len(metars),
        "hours_total": len(candidate_hours),
        "hours_with_reading": len(candidate_hours) - missing,
        "missing_hours": missing,
        "mornings_total": len(all_dates),
        "limits": limits,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="Fog pause history from airport reports.")
    parser.add_argument(
        "--out",
        default=os.path.join(REPO_DIR, "src", "data", "pause_history.json"),
        help="JSON file the app reads",
    )
    args = parser.parse_args(argv)
    now_utc = datetime.datetime.now(datetime.timezone.utc)
    out = {
        "generated_at": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "days": DAYS,
        "hours_ist": list(COMPARE_HOURS_IST),
        "limits_m": list(LIMITS),
        "cities": {},
    }
    from check_visibility_forecast import STATIONS  # noqa: E402

    for city in STATIONS:
        out["cities"][city] = city_history(city, now_utc)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=2)
        fh.write("\n")
    for city, data in out["cities"].items():
        row = ", ".join(
            f"<{lim} m: {data['limits'][str(lim)]['under_hours']}/{data['hours_total']} hours, "
            f"{data['limits'][str(lim)]['mornings_affected']} mornings"
            for lim in LIMITS
        )
        print(
            f"{city} ({data['station']}): {data['hours_total']} hours, "
            f"{data['missing_hours']} missing; {row}"
        )
    print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
