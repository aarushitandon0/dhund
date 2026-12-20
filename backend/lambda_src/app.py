"""Dhundh API Lambda handler (API Gateway HTTP API, payload format 2.0).

Routes:
  GET  /health
  GET  /cities
  GET  /conditions?city=<city id from dhundh/cities.py>
  POST /plan

City data lives in S3 (bucket in env var DATA_BUCKET) under <city>/ and is copied
into /tmp/<city>/ on first use: Delhi at module level (Lambda's init phase has extra
CPU), the other cities lazily on their first request. Loaded cities stay in a
module dict. The city list is dhundh/cities.py.

This is the only file in the backend that imports boto3 (it is built into the
Lambda runtime). dhundh/ stays standard library only.
"""

from __future__ import annotations

import base64
import datetime
import gzip
import json
import logging
import math
import os
import sys
import tempfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs

import boto3

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.dirname(HERE)
for _p in (HERE, BACKEND_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import dhundh as _dhundh_pkg  # noqa: E402
from dhundh import report_store  # noqa: E402
from dhundh.buildinfo import compute_build_id  # noqa: E402
from dhundh.cities import CITY_IDS, CONDITION_CITIES, LOCAL_CITY_DIRS  # noqa: E402
from dhundh.graph import load_graph  # noqa: E402
from dhundh.metar import humidity_from_temp_dewpoint, parse_metar_raw  # noqa: E402
from dhundh.plan import (  # noqa: E402
    InvalidInputError,
    PlanError,
    _norm_place_name,
    _stop_key,
    apply_closed_places,
    plan,
)

REGION = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-southeast-2"
# Hash of the backend Python files this handler is running (see dhundh/buildinfo.py).
BUILD_ID = compute_build_id(
    os.path.abspath(__file__), os.path.dirname(os.path.abspath(_dhundh_pkg.__file__))
)
DATA_BUCKET = os.environ.get("DATA_BUCKET", "")
# When DHUNDH_LOCAL_DATA_DIR is set (e.g. under `sam local`), city files are read
# from this folder (<dir> inside it) and S3 is never called. City ids, data
# folders and airport stations come from the one shared list in dhundh/cities.py.
MAX_BODY_BYTES = 4096
MAX_TRIP_M = 8000
PAUSE_LIMITS = (50, 200, 500, 1000)
DISPATCH_MAX_AGE_S = 90 * 60
REPORTS_READ_TIMEOUT_S = 1.0

CITY_FILES = (
    "graph.json.gz",
    "reset_A.json",
    "reset_B.json",
    "stops.geojson",
    "meta.json",
    "node_road.json.gz",
)

# Definition P (optional parking areas) is loaded only on first use. Its files are
# optional: if they are missing, the city simply does not list "P" and A/B work as before.
P_FILES = ("reset_P.json", "stops_P.geojson")
P_DEFINITION_LABEL = (
    "mapped place to stop (hospital, fuel station, pharmacy or parking area; "
    "hours and access not confirmed)"
)

# Area conditions (information only): measured airport visibility from NOAA AWC.
# The station per city is fixed in dhundh/cities.py; user input never reaches the outgoing URL.
CONDITIONS_URL = "https://aviationweather.gov/api/data/metar?ids={station}&format=json&hours=2"
CONDITIONS_TIMEOUT_S = 3.0
CONDITIONS_CACHE_S = 600.0
CONDITIONS_UA = "Dhundh/1.0 (fog-stop trip planner; airport METAR conditions)"
MAX_CONDITIONS_BYTES = 1_000_000

logger = logging.getLogger("dhundh")
logger.setLevel(logging.INFO)

_s3_client = None
_meta_cache = {}
_cities = {}
_served = set()
_conditions_cache = {}
_p_available_cache = {}
_place_ids_cache = {}


def _s3():
    global _s3_client
    if _s3_client is None:
        _s3_client = boto3.client("s3", region_name=REGION)
    return _s3_client


def _local_data_dir():
    return os.environ.get("DHUNDH_LOCAL_DATA_DIR", "").strip()


def _ensure_files(city, names):
    """Return {name: path} for the city files.

    With DHUNDH_LOCAL_DATA_DIR set, read them from that folder and never call S3.
    Otherwise download missing files from S3 into /tmp/<city>/.
    """
    local = _local_data_dir()
    if local:
        folder = LOCAL_CITY_DIRS.get(city)
        if folder is None:
            raise KeyError(f"no local data folder for city {city!r}")
        base = os.path.join(local, folder)
        paths = {}
        for name in names:
            path = os.path.join(base, name)
            if not os.path.exists(path):
                raise FileNotFoundError(f"missing local city file: {path}")
            paths[name] = path
        return paths
    base = os.path.join(tempfile.gettempdir(), city)
    os.makedirs(base, exist_ok=True)
    paths = {}
    for name in names:
        path = os.path.join(base, name)
        if not os.path.exists(path):
            _s3().download_file(DATA_BUCKET, f"{city}/{name}", path)
        paths[name] = path
    return paths


def _load_meta(city):
    if city not in _meta_cache:
        paths = _ensure_files(city, ("meta.json",))
        with open(paths["meta.json"], "r", encoding="utf-8") as fh:
            _meta_cache[city] = json.load(fh)
    return _meta_cache[city]


def _parse_stops(path):
    with open(path, "r", encoding="utf-8") as fh:
        doc = json.load(fh)
    out = []
    for feat in doc.get("features", []):
        lon, lat = feat["geometry"]["coordinates"][:2]
        props = feat.get("properties", {})
        kind = props.get("type")
        out.append(
            {
                "lat": float(lat),
                "lon": float(lon),
                "name": props.get("name") or "Unnamed",
                "kind": kind,
                "id": props.get("id"),
                "hours_confirmed": kind == "hospital" or props.get("opening_hours") == "24/7",
                "hours_tagged_24_7": props.get("opening_hours") == "24/7",
                "counts_A": bool(props.get("counts_A")),
                "counts_B": bool(props.get("counts_B", props.get("counts"))),
            }
        )
    return out


def _load_city(city):
    if city in _cities:
        return _cities[city]
    paths = _ensure_files(city, CITY_FILES)
    meta = _load_meta(city)
    graph = load_graph(paths["graph.json.gz"])
    resets = {}
    for letter in ("A", "B"):
        with open(paths[f"reset_{letter}.json"], "r", encoding="utf-8") as fh:
            resets[letter] = json.load(fh)["reset_nodes"]
    stops = _parse_stops(paths["stops.geojson"])
    node_road = None
    try:
        with gzip.open(paths["node_road.json.gz"], "rt", encoding="utf-8") as fh:
            node_road = json.load(fh)
    except Exception:  # noqa: BLE001 - road names are optional; plans work without them
        node_road = None
    entry = {
        "graph": graph,
        "meta": meta,
        "resets": resets,
        "stops": stops,
        "node_road": node_road,
        "plan_meta": {},
        "p_resets": None,
        "p_stops": None,
        "p_tried": False,
    }
    _cities[city] = entry
    return entry


def _p_available(city):
    """True when the optional P files exist for this city (no contents read)."""
    if city in _p_available_cache:
        return _p_available_cache[city]
    ok = False
    if _local_data_dir():
        try:
            paths = _ensure_files(city, P_FILES)
            ok = all(os.path.exists(p) for p in paths.values())
        except Exception:  # noqa: BLE001 - missing P files are normal
            ok = False
    elif DATA_BUCKET:
        try:
            for name in P_FILES:
                _s3().head_object(Bucket=DATA_BUCKET, Key=f"{city}/{name}")
            ok = True
        except Exception:  # noqa: BLE001 - missing P files are normal
            ok = False
    else:
        try:
            paths = _ensure_files(city, P_FILES)
            ok = all(os.path.exists(p) for p in paths.values())
        except Exception:  # noqa: BLE001 - missing P files are normal
            ok = False
    _p_available_cache[city] = ok
    return ok


def _ensure_p(entry, city):
    """Load the optional P reset set and stops on first use. False if unavailable."""
    if entry.get("p_tried"):
        return entry.get("p_stops") is not None
    entry["p_tried"] = True
    try:
        paths = _ensure_files(city, P_FILES)
        with open(paths["reset_P.json"], "r", encoding="utf-8") as fh:
            p_resets = json.load(fh)["reset_nodes"]
        p_stops = _parse_stops(paths["stops_P.geojson"])
    except Exception:  # noqa: BLE001 - missing P files are normal
        entry["p_resets"] = None
        entry["p_stops"] = None
        _p_available_cache[city] = False
        return False
    entry["p_resets"] = p_resets
    entry["p_stops"] = p_stops
    _p_available_cache[city] = True
    return True


def _definitions(city):
    """Definitions this city really has: A and B always, P only when its files exist."""
    out = ["A", "B"]
    if _p_available(city):
        out.append("P")
    return out


def _plan_meta(entry, definition):
    """City meta with the counting stops for the chosen definition."""
    if definition not in entry["plan_meta"]:
        meta = dict(entry["meta"])
        meta["definition"] = definition
        if definition == "P":
            meta["stops"] = entry["p_stops"] or []
            meta["definition_label"] = P_DEFINITION_LABEL
        else:
            key = "counts_A" if definition == "A" else "counts_B"
            meta["stops"] = [s for s in entry["stops"] if s[key]]
        entry["plan_meta"][definition] = meta
    return entry["plan_meta"][definition]


def _mark_cold(key):
    """True on the first request this execution environment serves for `key`."""
    if key in _served:
        return False
    _served.add(key)
    return True


def _json(status, payload):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(payload, separators=(",", ":")),
    }


def _error(status, code, message):
    return _json(status, {"error": code, "message": message})


def _elapsed_ms(t0):
    return int(round((time.perf_counter() - t0) * 1000))


def _null_conditions():
    return {
        "station": None,
        "station_name": None,
        "observed_at": None,
        "visibility_m": None,
        "at_least": None,
        "weather": None,
        "temperature_c": None,
        "dewpoint_c": None,
        "humidity_pct": None,
    }


def _number(value):
    """A finite number from the AWC reply, or None (booleans are not numbers)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(float(value)):
        return None
    return float(value)


_WX_WORDS = {"FG": "fog", "BR": "mist", "HZ": "haze", "FU": "smoke"}


def _weather_from_wx_string(wx):
    """Fallback plain-words weather from the AWC wxString code (e.g. "-FG", "FU")."""
    if not isinstance(wx, str):
        return None
    for tok in wx.upper().split():
        tok = tok.lstrip("+-").replace("VC", "")
        for code in ("FG", "BR", "HZ", "FU"):
            if tok.endswith(code):
                return _WX_WORDS[code]
    return None


def _observed_iso(item):
    obs = item.get("obsTime")
    if isinstance(obs, (int, float)) and not isinstance(obs, bool):
        try:
            dt = datetime.datetime.fromtimestamp(float(obs), tz=datetime.timezone.utc)
            return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
        except (OverflowError, OSError, ValueError):
            pass
    rt = item.get("reportTime")
    if isinstance(rt, str) and rt.strip():
        try:
            dt = datetime.datetime.fromisoformat(rt.strip().replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=datetime.timezone.utc)
            return dt.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        except ValueError:
            return None
    return None


def _fetch_conditions(city):
    station, station_name = CONDITION_CITIES[city]
    url = CONDITIONS_URL.format(station=station)
    req = urllib.request.Request(url, headers={"User-Agent": CONDITIONS_UA, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=CONDITIONS_TIMEOUT_S) as resp:
            raw = resp.read(MAX_CONDITIONS_BYTES)
        items = json.loads(raw.decode("utf-8"))
    except Exception:  # noqa: BLE001 - any upstream failure returns null values
        return _null_conditions()
    if not isinstance(items, list) or not items:
        return _null_conditions()
    best = None
    for item in items:
        if not isinstance(item, dict):
            continue
        if str(item.get("icaoId") or "").upper() != station:
            continue
        iso = _observed_iso(item)
        if iso is None:
            continue
        if best is None or iso > best[0]:
            best = (iso, item)
    if best is None:
        return _null_conditions()
    observed_at, item = best
    visibility_m, at_least, weather = parse_metar_raw(item.get("rawOb"))
    if weather is None:
        weather = _weather_from_wx_string(item.get("wxString"))
    temp_c = _number(item.get("temp"))
    dewp_c = _number(item.get("dewp"))
    return {
        "station": station,
        "station_name": station_name,
        "observed_at": observed_at,
        "visibility_m": visibility_m,
        "at_least": at_least,
        "weather": weather,
        "temperature_c": temp_c,
        "dewpoint_c": dewp_c,
        "humidity_pct": humidity_from_temp_dewpoint(temp_c, dewp_c),
    }


def _conditions_for(city):
    now = time.monotonic()
    hit = _conditions_cache.get(city)
    if hit is not None and now - hit[0] < CONDITIONS_CACHE_S:
        return hit[1]
    payload = _fetch_conditions(city)
    # Cache a real observation for 10 minutes; a failed fetch is retried next time.
    if payload.get("observed_at") is not None:
        _conditions_cache[city] = (now, payload)
    return payload


def _query_param(event, name):
    qs = event.get("queryStringParameters")
    if isinstance(qs, dict) and name in qs:
        return qs.get(name)
    raw = event.get("rawQueryString")
    if isinstance(raw, str) and raw:
        values = parse_qs(raw).get(name)
        if values:
            return values[0]
    return None


def _handle_conditions(event):
    city = _query_param(event, "city")
    if not isinstance(city, str) or city not in CONDITION_CITIES:
        return _error(400, "invalid_request", f"city must be one of: {', '.join(CITY_IDS)}")
    try:
        payload = _conditions_for(city)
    except Exception:  # noqa: BLE001 - never a 500 for conditions
        logger.error("conditions failed city=%s", city)
        payload = _null_conditions()
    return _json(200, payload)


def _run_with_timeout(fn, timeout_s):
    executor = ThreadPoolExecutor(max_workers=1)
    future = executor.submit(fn)
    try:
        return future.result(timeout=timeout_s)
    finally:
        executor.shutdown(wait=False, cancel_futures=True)


def _reports_available():
    """True only when reports storage is configured and answers a small query."""
    if not report_store.configured():
        return False
    try:
        _run_with_timeout(lambda: report_store.list_reports("delhi"), REPORTS_READ_TIMEOUT_S)
        return True
    except Exception:  # noqa: BLE001 - storage down or table missing
        return False


def _place_ids(city):
    """All mapped place ids in a city (definitions A, B and P when present)."""
    if city in _place_ids_cache:
        return _place_ids_cache[city]
    paths = _ensure_files(city, ("stops.geojson",))
    stops = _parse_stops(paths["stops.geojson"])
    if _p_available(city):
        try:
            ppaths = _ensure_files(city, ("stops_P.geojson",))
            stops = stops + _parse_stops(ppaths["stops_P.geojson"])
        except Exception:  # noqa: BLE001 - P stops are optional
            pass
    ids = {_stop_key(s) for s in stops}
    _place_ids_cache[city] = ids
    return ids


def _dispatch_for(city, limit):
    """Fog pause rule for one limit; never changes the routes."""
    try:
        cond = _conditions_for(city)
    except Exception:  # noqa: BLE001 - never a 500 for conditions
        cond = _null_conditions()
    vis = cond.get("visibility_m")
    obs = cond.get("observed_at")
    status = "unknown"
    if isinstance(vis, (int, float)) and not isinstance(vis, bool) and isinstance(obs, str) and obs:
        try:
            dt = datetime.datetime.fromisoformat(obs.strip().replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=datetime.timezone.utc)
            age = (datetime.datetime.now(datetime.timezone.utc) - dt).total_seconds()
            if age <= DISPATCH_MAX_AGE_S:
                status = "hold" if float(vis) < limit else "go"
        except ValueError:
            status = "unknown"
    return {
        "status": status,
        "pause_below_m": limit,
        "visibility_m": vis,
        "station_name": cond.get("station_name"),
        "observed_at": obs,
    }


def _json_body(event):
    body = event.get("body")
    if body is None:
        raise InvalidInputError("request body is required")
    if event.get("isBase64Encoded"):
        try:
            raw = base64.b64decode(body)
        except Exception as exc:
            raise InvalidInputError("request body is not valid base64") from exc
    else:
        raw = body.encode("utf-8") if isinstance(body, str) else bytes(body)
    if len(raw) > MAX_BODY_BYTES:
        raise InvalidInputError("request body is larger than 4 KB")
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise InvalidInputError("request body must be valid JSON") from exc
    if not isinstance(data, dict):
        raise InvalidInputError("request body must be a JSON object")
    return data


def _handle_reports_get(event):
    city = _query_param(event, "city")
    if not isinstance(city, str) or city not in CITY_IDS:
        return _error(400, "invalid_request", f"city must be one of: {', '.join(CITY_IDS)}")
    if not report_store.configured():
        return _error(503, "reports_unavailable", "reports are not enabled")
    try:
        reports = report_store.list_reports(city)
    except report_store.ReportStorageError:
        return _error(503, "reports_unavailable", "reports storage is not available")
    return _json(200, {"city": city, "reports": reports})


def _handle_reports_post(event):
    data = _json_body(event)
    allowed = {"city", "place_id", "status"}
    extra = sorted(set(data.keys()) - allowed)
    if extra:
        raise InvalidInputError(f"unexpected field: {extra[0]}")
    for field in ("city", "place_id", "status"):
        if field not in data:
            raise InvalidInputError(f"{field} is required")
        if not isinstance(data[field], str) or not data[field].strip():
            raise InvalidInputError(f"{field} must be a non-empty string")
    city = data["city"]
    place_id = data["place_id"]
    status = data["status"]
    if status not in report_store.VALID_STATUSES:
        raise InvalidInputError("status must be open, closed or no_entry")
    if city not in CITY_IDS:
        return _error(404, "unknown_city", f"no city called {city}; choose one of: {', '.join(CITY_IDS)}")
    if place_id not in _place_ids(city):
        raise InvalidInputError("place_id is not a mapped place in this city")
    if not report_store.configured():
        return _error(503, "reports_unavailable", "reports are not enabled")
    try:
        saved = report_store.save_report(city, place_id, status)
    except report_store.RepeatReportError:
        return _error(409, "repeat_report", "a report for this place was sent less than 30 seconds ago")
    except report_store.ReportStorageError:
        return _error(503, "reports_unavailable", "reports storage is not available")
    return _json(200, {"city": city, **saved})


def _handle_plan(event, req_id):
    data = _json_body(event)

    city = data.get("city")
    if not isinstance(city, str) or not city:
        raise InvalidInputError("city must be a string")
    definition = data.get("definition", "B")
    if definition not in ("A", "B", "P"):
        raise InvalidInputError('definition must be "A", "B" or "P"')
    if "pickup" not in data or "drop" not in data:
        raise InvalidInputError("pickup and drop are required")
    # Validated in plan(): when present it must be a number from 0 to 15 (else 400).
    max_extra = data.get("max_extra_minutes") if "max_extra_minutes" in data else None
    if "max_extra_minutes" in data and max_extra is None:
        raise InvalidInputError("max_extra_minutes must be a number from 0 to 15")
    pause_below = None
    if "pause_below_m" in data:
        value = data.get("pause_below_m")
        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(value)
            or value not in PAUSE_LIMITS
        ):
            raise InvalidInputError("pause_below_m must be one of 50, 200, 500 or 1000")
        pause_below = int(value)
    if city not in CITY_IDS:
        return _error(404, "unknown_city", f"no city called {city}; choose one of: {', '.join(CITY_IDS)}")

    cold = _mark_cold(city)
    entry = _load_city(city)
    if definition == "P":
        if not _p_available(city) or not _ensure_p(entry, city):
            raise InvalidInputError('definition "P" is not available for this city')
        resets = entry["p_resets"]
    else:
        resets = entry["resets"][definition]
    meta = _plan_meta(entry, definition)
    reports = []
    reports_unavailable = False
    if report_store.configured():
        try:
            reports = _run_with_timeout(
                lambda: report_store.list_reports(city), REPORTS_READ_TIMEOUT_S
            )
        except Exception:  # noqa: BLE001 - plan without reports when storage fails or is slow
            reports = []
            reports_unavailable = True
    reports_by_id = {r["place_id"]: r for r in reports if isinstance(r, dict) and r.get("place_id")}
    closed_ids = sorted(
        pid for pid, rec in reports_by_id.items() if rec.get("status") in ("closed", "no_entry")
    )
    plan_meta, plan_resets = meta, resets
    left_out_ids = []
    if closed_ids:
        plan_meta, plan_resets, left_out_ids = apply_closed_places(
            entry["graph"], meta, resets, closed_ids
        )
    t_plan = time.perf_counter()
    result = plan(
        entry["graph"],
        plan_meta,
        plan_resets,
        data["pickup"],
        data["drop"],
        max_trip_m=meta.get("max_trip_m", MAX_TRIP_M),
        max_extra_minutes=max_extra,
        node_road=entry.get("node_road"),
    )
    computed_ms = _elapsed_ms(t_plan)
    result["computed_ms"] = computed_ms
    result["cold_start"] = cold
    stop_names = {}
    for stop in meta.get("stops") or []:
        key = _stop_key(stop)
        if key not in stop_names:
            name = stop.get("name")
            stop_names[key] = str(name).strip() if _norm_place_name(name) else None
    places_left_out = []
    for pid in left_out_ids:
        rec = reports_by_id.get(pid) or {}
        places_left_out.append(
            {
                "id": pid,
                "name": stop_names.get(pid),
                "status": rec.get("status"),
                "time": rec.get("time"),
            }
        )
    result["places_left_out"] = places_left_out
    if reports_unavailable:
        result["reports_unavailable"] = True
    if pause_below is not None:
        result["dispatch"] = _dispatch_for(city, pause_below)
    logger.info(
        "plan ok city=%s definition=%s straight_m=%s computed_ms=%s cold_start=%s request_id=%s",
        city, definition, result.get("straight_line_m"), computed_ms, cold, req_id,
    )
    return _json(200, result)


def _cities_payload():
    out = []
    for city in CITY_IDS:
        meta = _load_meta(city)
        out.append(
            {
                "id": meta["id"],
                "name": meta["name"],
                "bbox": meta["bbox"],
                "center": meta["center"],
                "definition_label": meta["definition_label"],
                "definitions": _definitions(city),
                "limits_m": meta["limits_m"],
                "presets": meta["presets"],
                "default_trip": meta["default_trip"],
                "max_trip_m": meta["max_trip_m"],
                "blindspot_summary": meta["blindspot_summary"],
            }
        )
    return out


def handler(event, context):
    t0 = time.perf_counter()
    req_id = getattr(context, "aws_request_id", None) or ""
    if not req_id:
        req_id = ((event.get("requestContext") or {}).get("requestId")) or ""
    raw_path = event.get("rawPath") or event.get("path") or "/"
    method = ((event.get("requestContext") or {}).get("http") or {}).get("method") or event.get("httpMethod") or "GET"
    method = method.upper()
    if method == "OPTIONS":
        # CORS preflight. API Gateway adds the access-control-* headers from the
        # HTTP API's CorsConfiguration; the handler returns no body and no headers.
        # (HTTP APIs only allow proxy integrations, so preflight reaches the Lambda.)
        return {"statusCode": 204, "headers": {}, "body": ""}
    try:
        if raw_path == "/health" and method == "GET":
            health = {
                "ok": True,
                "region": REGION,
                "build_id": BUILD_ID,
                "cities_loaded": sorted(_cities.keys()),
                "features": (["conditions"] + (["reports"] if _reports_available() else [])),
                "computed_ms": _elapsed_ms(t0),
                "cold_start": _mark_cold("_warm"),
            }
            if os.environ.get("AWS_SAM_LOCAL", "").strip().lower() == "true":
                health["runtime"] = "sam-local"
            else:
                health["runtime"] = "aws-lambda"
            return _json(200, health)
        if raw_path == "/conditions" and method == "GET":
            return _handle_conditions(event)
        if raw_path == "/cities" and method == "GET":
            return _json(
                200,
                {
                    "cities": _cities_payload(),
                    "computed_ms": _elapsed_ms(t0),
                    "cold_start": _mark_cold("_warm"),
                },
            )
        if raw_path == "/plan" and method == "POST":
            return _handle_plan(event, req_id)
        if raw_path == "/reports" and method == "GET":
            return _handle_reports_get(event)
        if raw_path == "/reports" and method == "POST":
            return _handle_reports_post(event)
        if raw_path in ("/health", "/cities", "/plan", "/conditions", "/reports"):
            return _error(405, "method_not_allowed", f"{method} is not allowed on {raw_path}")
        return _error(404, "not_found", f"no route {raw_path}")
    except PlanError as exc:
        logger.info("plan error code=%s request_id=%s", exc.code, req_id)
        return _error(exc.http_status, exc.code, exc.message)
    except Exception as exc:  # noqa: BLE001
        logger.error("internal error type=%s request_id=%s", type(exc).__name__, req_id)
        return _error(500, "internal", "something went wrong while planning the trip")


if DATA_BUCKET:
    try:
        _load_city("delhi")
    except Exception as exc:  # noqa: BLE001
        logger.error("preload failed city=delhi type=%s", type(exc).__name__)
