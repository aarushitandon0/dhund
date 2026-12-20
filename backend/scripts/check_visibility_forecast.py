"""Check whether Open-Meteo's hourly visibility forecast is good enough to show.

Standard library only. For VIDP (Delhi, Palam) and VILK (Lucknow):
  1. Fetch the last 14 days of METARs from NOAA AWC in chunks under 400 entries.
  2. Fetch Open-Meteo hourly visibility at the airport's coordinates (past_days=14,
     timezone Asia/Kolkata).
  3. Compare the hours 5 to 9 AM IST. Match each hour to the METAR nearest in time,
     within 30 minutes. "Low" means under 1000 m.
  4. Apply the fixed decision rule per city: show the forecast only if there were at
     least 10 low hours, at least 60% were caught, and at most 40% of the "low"
     forecasts were false alarms. Otherwise that city gets no forecast.

Note: `past_days` uses recent model runs, so a real day-ahead forecast would do worse.

Run:  .venv/Scripts/python backend/scripts/check_visibility_forecast.py
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import sys
import urllib.parse
import urllib.request

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_DIR = os.path.dirname(BACKEND_DIR)
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh.metar import parse_metar_raw  # noqa: E402

STATIONS = {
    "delhi": {"station": "VIDP", "name": "Delhi airport (Palam)", "lat": 28.5665, "lon": 77.1031},
    "lucknow": {"station": "VILK", "name": "Lucknow airport", "lat": 26.7606, "lon": 80.8893},
    "navi_mumbai": {"station": "VABB", "name": "Mumbai airport (CSMIA)", "lat": 19.0887, "lon": 72.8679},
}
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
DAYS = 14
CHUNK_HOURS = 72  # ~144 entries per answer for a half-hourly station: well under 400
COMPARE_HOURS_IST = (5, 6, 7, 8, 9)
MATCH_WINDOW = datetime.timedelta(minutes=30)
LOW_M = 1000.0
MIN_LOW_HOURS = 10
MIN_CAUGHT_RATE = 0.60
MAX_FALSE_ALARM_RATE = 0.40
UA = "Dhundh/1.0 (fog-stop trip planner; visibility forecast check)"
METAR_URL = "https://aviationweather.gov/api/data/metar"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"


def _get_json(url, params, timeout=30.0):
    full = f"{url}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(full, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_metars(station, now_utc):
    """Last DAYS days of METARs for one station, fetched in chunks under 400 entries."""
    start = now_utc - datetime.timedelta(days=DAYS)
    by_time = {}
    end = now_utc
    chunks = []
    while end > start:
        params = {
            "ids": station,
            "format": "json",
            "date": end.strftime("%Y%m%d_%H%M"),
            "hours": CHUNK_HOURS,
        }
        items = _get_json(METAR_URL, params)
        if not isinstance(items, list):
            items = []
        chunks.append(len(items))
        if len(items) >= 400:
            raise RuntimeError(f"chunk returned {len(items)} entries (limit 400)")
        for item in items:
            if not isinstance(item, dict):
                continue
            if str(item.get("icaoId") or "").upper() != station:
                continue
            rt = item.get("reportTime")
            if not isinstance(rt, str):
                continue
            try:
                ts = datetime.datetime.fromisoformat(rt.strip().replace("Z", "+00:00"))
            except ValueError:
                continue
            by_time[ts.astimezone(datetime.timezone.utc)] = item.get("rawOb")
        end -= datetime.timedelta(hours=CHUNK_HOURS)
    return by_time, chunks


def fetch_forecast_visibility(lat, lon):
    """Hourly Open-Meteo visibility (m) keyed by naive IST datetime."""
    params = {
        "latitude": lat,
        "longitude": lon,
        "hourly": "visibility",
        "timezone": "Asia/Kolkata",
        "past_days": DAYS,
        "forecast_days": 1,
    }
    data = _get_json(FORECAST_URL, params)
    hourly = data.get("hourly") or {}
    times = hourly.get("time") or []
    values = hourly.get("visibility") or []
    out = {}
    for t, v in zip(times, values):
        try:
            dt = datetime.datetime.strptime(t, "%Y-%m-%dT%H:%M").replace(tzinfo=IST)
        except (TypeError, ValueError):
            continue
        out[dt] = v if isinstance(v, (int, float)) else None
    return out


def check_city(city_key, now_utc):
    cfg = STATIONS[city_key]
    now_ist = now_utc.astimezone(IST)
    start_ist = now_ist - datetime.timedelta(days=DAYS)

    metars, chunks = fetch_metars(cfg["station"], now_utc)
    metar_times = sorted(metars.keys())
    forecast = fetch_forecast_visibility(cfg["lat"], cfg["lon"])

    candidate_hours = []
    day = start_ist.replace(hour=0, minute=0, second=0, microsecond=0)
    end_day = now_ist.replace(hour=0, minute=0, second=0, microsecond=0)
    while day <= end_day:
        for hour in COMPARE_HOURS_IST:
            t_ist = day.replace(hour=hour)
            if start_ist <= t_ist <= now_ist:
                candidate_hours.append(t_ist)
        day += datetime.timedelta(days=1)

    missing_metar = 0
    missing_metar_vis = 0
    missing_forecast = 0
    compared = 0
    observed_low = 0
    caught = 0
    false_alarms = 0

    for t_ist in candidate_hours:
        t_utc = t_ist.astimezone(datetime.timezone.utc)
        # nearest METAR in time, within 30 minutes
        nearest = None
        for mt in metar_times:
            d = abs((mt - t_utc).total_seconds())
            if d <= MATCH_WINDOW.total_seconds():
                if nearest is None or d < nearest[0]:
                    nearest = (d, mt)
        if nearest is None:
            missing_metar += 1
            continue
        vis_m, _at_least, _weather = parse_metar_raw(metars[nearest[1]])
        if vis_m is None:
            missing_metar_vis += 1
            continue
        f_vis = forecast.get(t_ist)
        if f_vis is None:
            missing_forecast += 1
            continue
        compared += 1
        obs_low = vis_m < LOW_M
        fc_low = f_vis < LOW_M
        if obs_low:
            observed_low += 1
            if fc_low:
                caught += 1
        elif fc_low:
            false_alarms += 1

    caught_rate = (caught / observed_low) if observed_low else 0.0
    forecast_low = caught + false_alarms
    false_alarm_rate = (false_alarms / forecast_low) if forecast_low else 0.0
    passed = (
        observed_low >= MIN_LOW_HOURS
        and caught_rate >= MIN_CAUGHT_RATE
        and false_alarm_rate <= MAX_FALSE_ALARM_RATE
    )
    return {
        "city": city_key,
        "station": cfg["station"],
        "station_name": cfg["name"],
        "metar_chunks": chunks,
        "metar_reports": len(metars),
        "candidate_hours": len(candidate_hours),
        "missing_metar_hours": missing_metar,
        "missing_metar_visibility_hours": missing_metar_vis,
        "missing_forecast_hours": missing_forecast,
        "hours_compared": compared,
        "hours_observed_low": observed_low,
        "caught": caught,
        "false_alarms": false_alarms,
        "forecast_low_hours": forecast_low,
        "caught_rate": round(caught_rate, 3),
        "false_alarm_rate": round(false_alarm_rate, 3),
        "passed": bool(passed),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="Check Open-Meteo visibility forecast against METARs.")
    parser.add_argument("--cities", nargs="+", default=list(STATIONS), choices=list(STATIONS))
    parser.add_argument(
        "--out",
        default=os.path.join(REPO_DIR, "src", "data", "visibility_check.json"),
        help="JSON file the UI reads (only passing cities are written)",
    )
    args = parser.parse_args(argv)

    now_utc = datetime.datetime.now(datetime.timezone.utc)
    results = {}
    for city in args.cities:
        res = check_city(city, now_utc)
        results[city] = res
        print(
            f"{city} ({res['station']}): compared {res['hours_compared']} hours, "
            f"observed low {res['hours_observed_low']}, caught {res['caught']}, "
            f"false alarms {res['false_alarms']} (forecast low {res['forecast_low_hours']}), "
            f"caught rate {res['caught_rate']:.1%}, false alarm rate {res['false_alarm_rate']:.1%}, "
            f"missing: metar {res['missing_metar_hours']}, metar vis {res['missing_metar_visibility_hours']}, "
            f"forecast {res['missing_forecast_hours']} -> {'PASS' if res['passed'] else 'FAIL'}",
            flush=True,
        )

    doc = {
        "checked": now_utc.astimezone(IST).strftime("%Y-%m-%d"),
        "window_days": DAYS,
        "rule": "at least 10 low hours, at least 60% caught, at most 40% of low forecasts false alarms",
        "cities": {
            city: {
                "station": res["station"],
                "station_name": res["station_name"],
                "hours_compared": res["hours_compared"],
                "hours_observed_low": res["hours_observed_low"],
                "caught": res["caught"],
                "false_alarms": res["false_alarms"],
            }
            for city, res in results.items()
            if res["passed"]
        },
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=2)
        fh.write("\n")
    print(f"Wrote {args.out} (passing cities: {', '.join(doc['cities']) or 'none'})")


if __name__ == "__main__":
    main()
