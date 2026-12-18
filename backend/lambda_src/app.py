"""Dhundh API Lambda handler (API Gateway HTTP API, payload format 2.0).

Routes:
  GET  /health
  GET  /cities
  GET  /conditions?city=delhi|lucknow
  POST /plan

City data lives in S3 (bucket in env var DATA_BUCKET) under <city>/ and is copied
into /tmp/<city>/ on first use: Delhi at module level (Lambda's init phase has extra
CPU), Lucknow lazily on its first request. Loaded cities stay in a module dict.

This is the only file in the backend that imports boto3 (it is built into the
Lambda runtime). dhundh/ stays standard library only.
"""

from __future__ import annotations

import base64
import datetime
import json
import logging
import os
import sys
import tempfile
import time
import urllib.request
from urllib.parse import parse_qs

import boto3

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.dirname(HERE)
for _p in (HERE, BACKEND_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from dhundh.graph import load_graph  # noqa: E402
from dhundh.metar import parse_metar_raw  # noqa: E402
from dhundh.plan import InvalidInputError, PlanError, plan  # noqa: E402

REGION = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-southeast-2"
DATA_BUCKET = os.environ.get("DATA_BUCKET", "")
# Optional: when set (e.g. under `sam local`), city files are read from this folder
# (delhi_full/ and lucknow_full/ inside it) and S3 is never called.
LOCAL_CITY_DIRS = {"delhi": "delhi_full", "lucknow": "lucknow_full"}
CITY_IDS = ("delhi", "lucknow")
MAX_BODY_BYTES = 4096
MAX_TRIP_M = 8000

CITY_FILES = (
    "graph.json.gz",
    "reset_A.json",
    "reset_B.json",
    "stops.geojson",
    "meta.json",
)

# Definition P (optional parking areas) is loaded only on first use. Its files are
# optional: if they are missing, the city simply does not list "P" and A/B work as before.
P_FILES = ("reset_P.json", "stops_P.geojson")
P_DEFINITION_LABEL = (
    "mapped place to stop (hospital, fuel station, pharmacy or parking area; "
    "hours and access not confirmed)"
)

# Area conditions (information only): measured airport visibility from NOAA AWC.
# The station is fixed in code; user input never reaches the outgoing URL.
CONDITION_CITIES = {
    "delhi": ("VIDP", "Delhi airport (Palam)"),
    "lucknow": ("VILK", "Lucknow airport"),
}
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
    entry = {
        "graph": graph,
        "meta": meta,
        "resets": resets,
        "stops": stops,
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
    }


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
    return {
        "station": station,
        "station_name": station_name,
        "observed_at": observed_at,
        "visibility_m": visibility_m,
        "at_least": at_least,
        "weather": weather,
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
        return _error(400, "invalid_request", "city must be one of: delhi, lucknow")
    try:
        payload = _conditions_for(city)
    except Exception:  # noqa: BLE001 - never a 500 for conditions
        logger.error("conditions failed city=%s", city)
        payload = _null_conditions()
    return _json(200, payload)


def _handle_plan(event, req_id):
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
    t_plan = time.perf_counter()
    result = plan(
        entry["graph"],
        meta,
        resets,
        data["pickup"],
        data["drop"],
        max_trip_m=meta.get("max_trip_m", MAX_TRIP_M),
        max_extra_minutes=max_extra,
    )
    computed_ms = _elapsed_ms(t_plan)
    result["computed_ms"] = computed_ms
    result["cold_start"] = cold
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
                "cities_loaded": sorted(_cities.keys()),
                "features": ["conditions"],
                "computed_ms": _elapsed_ms(t0),
                "cold_start": _mark_cold("_warm"),
            }
            if os.environ.get("AWS_SAM_LOCAL", "").strip().lower() == "true":
                health["runtime"] = "sam-local"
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
        if raw_path in ("/health", "/cities", "/plan", "/conditions"):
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
