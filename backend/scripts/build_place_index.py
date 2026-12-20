"""Build a searchable place index for every city in dhundh/cities.py from OpenStreetMap.

Fetches named places inside each city's router bounding box from an Overpass
API endpoint (one request per city, with a polite User-Agent and a pause
between cities), keeps the name, English and Hindi names, alternative names,
type, nearest locality and coordinates, and writes a compressed static file:

    public/data/places/delhi.json.gz
    public/data/places/lucknow.json.gz

Data © OpenStreetMap contributors, ODbL.

Run:  .venv/Scripts/python backend/scripts/build_place_index.py --city lucknow
      .venv/Scripts/python backend/scripts/build_place_index.py --city delhi
      .venv/Scripts/python backend/scripts/build_place_index.py --city all
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BACKEND_DIR = os.path.join(ROOT, "backend")
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)
from dhundh.cities import CITIES as SHARED_CITIES  # noqa: E402

OUT_DIR = os.path.join(ROOT, "public", "data", "places")
CACHE_DIR = os.path.join(ROOT, "cache")

# (west, south, east, north) — the same boxes the router covers, from the one shared city list.
CITIES = {cid: {"name": cfg["name"], "bbox": cfg["bbox"]} for cid, cfg in SHARED_CITIES.items()}

# Overpass mirrors tried in order. maps.mail.ru answers when overpass-api.de is busy.
ENDPOINTS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
USER_AGENT = "DhundhPlaceIndex/1.0 (fog-stop route planner; place search index; contact: aarushitandon15@gmail.com)"
OVERPASS_TIMEOUT_S = 240
HTTP_TIMEOUT_S = 300

EARTH_R = 6371008.8


def haversine_m(lat1, lon1, lat2, lon2):
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_R * math.asin(min(1.0, math.sqrt(a)))


def overpass_query(bbox):
    w, s, e, n = bbox
    box = f"({s},{w},{n},{e})"
    parts = [
        f'nwr["name"]["place"~"^(suburb|neighbourhood|quarter|village|town|city|hamlet|locality)$"]{box};',
        f'nwr["name"]["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian)$"]{box};',
        f'nwr["name"]["railway"~"^(station|halt|subway_entrance|tram_stop)$"]{box};',
        f'nwr["name"]["public_transport"~"^(station|stop_position)$"]{box};',
        f'nwr["name"]["amenity"~"^(hospital|pharmacy|fuel|school|college|university|marketplace|market|restaurant|cafe|fast_food|bank|cinema|theatre|library|place_of_worship|bus_station|police|post_office|townhall|courthouse|community_centre|clinic|doctors|dentist)$"]{box};',
        f'nwr["name"]["shop"]{box};',
        f'nwr["name"]["office"]{box};',
        f'nwr["name"]["leisure"~"^(park|garden|stadium|sports_centre|playground)$"]{box};',
        f'nwr["name"]["historic"]{box};',
        f'nwr["name"]["tourism"~"^(attraction|museum|hotel|viewpoint|gallery|zoo|theme_park|guest_house)$"]{box};',
    ]
    return f"[out:json][timeout:{OVERPASS_TIMEOUT_S}];\n(\n  " + "\n  ".join(parts) + "\n);\nout center tags;"


def fetch_raw(city, bbox, use_cache=True):
    os.makedirs(CACHE_DIR, exist_ok=True)
    cache_path = os.path.join(CACHE_DIR, f"places_raw_{city}.json")
    if use_cache and os.path.isfile(cache_path) and os.path.getsize(cache_path) > 1000:
        print(f"[{city}] using cached Overpass reply {cache_path}", flush=True)
        return cache_path
    query = overpass_query(bbox)
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_err = None
    for endpoint in ENDPOINTS:
        for attempt in (1, 2):
            t0 = time.time()
            try:
                print(f"[{city}] POST {endpoint} (attempt {attempt}) ...", flush=True)
                req = urllib.request.Request(
                    endpoint,
                    data=body,
                    method="POST",
                    headers={
                        "User-Agent": USER_AGENT,
                        "Content-Type": "application/x-www-form-urlencoded",
                        "Accept": "application/json",
                    },
                )
                with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT_S) as res:
                    raw = res.read()
                obj = json.loads(raw)
                if "elements" not in obj:
                    raise RuntimeError(f"unexpected reply keys: {list(obj)[:5]}")
                with open(cache_path, "wb") as fh:
                    fh.write(raw)
                print(
                    f"[{city}] got {len(obj['elements'])} elements, {len(raw) / 1e6:.1f} MB in {time.time() - t0:.1f} s",
                    flush=True,
                )
                return cache_path
            except Exception as exc:  # noqa: BLE001 - try the next mirror
                last_err = exc
                print(f"[{city}] {endpoint} failed: {type(exc).__name__}: {str(exc)[:180]}", flush=True)
                time.sleep(3 * attempt)
        time.sleep(2)
    raise SystemExit(f"could not download the place index for {city}: {last_err}")


def first_tag(row, key):
    v = row.get(key)
    if isinstance(v, (list, tuple)):
        return str(v[0]).strip() if v else ""
    return str(v).strip() if v is not None else ""


def classify(tags):
    """Return (type_label, importance, is_locality) from OSM tags."""
    place = first_tag(tags, "place")
    if place:
        imp = {
            "city": 100,
            "town": 95,
            "suburb": 86,
            "quarter": 78,
            "neighbourhood": 76,
            "village": 62,
            "hamlet": 55,
            "locality": 60,
        }.get(place, 55)
        label = "neighbourhood" if place in ("suburb", "quarter", "neighbourhood") else "locality"
        return label, imp, True

    if first_tag(tags, "railway") in ("station", "halt", "tram_stop") or first_tag(tags, "public_transport") == "station":
        station = first_tag(tags, "station")
        if station in ("subway", "metro") or first_tag(tags, "railway") == "subway_entrance":
            return "metro station", 90, False
        if "metro" in first_tag(tags, "name").lower():
            return "metro station", 90, False
        return "railway station", 86, False
    if first_tag(tags, "railway") == "subway_entrance":
        return "metro station", 82, False
    if first_tag(tags, "amenity") == "bus_station":
        return "bus station", 64, False

    amenity = first_tag(tags, "amenity")
    if amenity == "hospital" or first_tag(tags, "healthcare") == "hospital":
        return "hospital", 80, False
    if amenity == "pharmacy" or first_tag(tags, "healthcare") == "pharmacy":
        return "pharmacy", 42, False
    if amenity == "fuel":
        return "fuel station", 44, False
    if amenity == "college":
        return "college", 76, False
    if amenity == "university":
        return "college", 80, False
    if amenity == "school":
        return "school", 64, False
    if amenity in ("marketplace", "market"):
        return "market", 72, False
    if amenity == "restaurant":
        return "restaurant", 46, False
    if amenity in ("cafe", "fast_food"):
        return "cafe", 40, False
    if amenity == "bank":
        return "bank", 42, False
    if amenity in ("cinema", "theatre"):
        return "cinema", 50, False
    if amenity == "library":
        return "library", 52, False
    if amenity == "place_of_worship":
        religion = first_tag(tags, "religion")
        return {
            "hindu": "temple",
            "muslim": "mosque",
            "christian": "church",
            "sikh": "gurdwara",
            "buddhist": "temple",
            "jain": "temple",
            "jain": "temple",
        }.get(religion, "place of worship"), 56, False
    if amenity in ("police", "post_office", "townhall", "courthouse", "community_centre"):
        return "public office", 46, False
    if amenity in ("clinic", "doctors", "dentist"):
        return "clinic", 46, False

    if first_tag(tags, "shop") == "mall":
        return "mall", 76, False
    if first_tag(tags, "shop") == "department_store":
        return "mall", 68, False
    if first_tag(tags, "shop") == "supermarket":
        return "shop", 46, False
    if first_tag(tags, "shop"):
        return "shop", 28, False

    if first_tag(tags, "leisure") in ("park", "garden"):
        return "park", 60, False
    if first_tag(tags, "leisure") in ("stadium", "sports_centre", "playground"):
        return "sports ground", 50, False

    if first_tag(tags, "tourism") == "hotel" or first_tag(tags, "tourism") == "guest_house":
        return "hotel", 54, False
    if first_tag(tags, "tourism") in ("museum", "gallery"):
        return "museum", 62, False
    if first_tag(tags, "tourism") in ("attraction", "viewpoint", "zoo", "theme_park"):
        return "attraction", 60, False

    if first_tag(tags, "historic"):
        return "monument", 64, False

    if first_tag(tags, "office"):
        return "office", 32, False

    highway = first_tag(tags, "highway")
    if highway:
        imp = {
            "motorway": 84,
            "trunk": 80,
            "primary": 76,
            "secondary": 70,
            "tertiary": 62,
            "unclassified": 40,
            "residential": 36,
            "living_street": 32,
            "pedestrian": 38,
        }.get(highway, 34)
        return "road", imp, False

    return "place", 25, False


def build_places(elements, bbox):
    w, s, e, n = bbox
    raw = []
    for el in elements:
        tags = el.get("tags") or {}
        name = first_tag(tags, "name")
        if not name:
            continue
        if el.get("type") == "node":
            lat, lon = el.get("lat"), el.get("lon")
        else:
            c = el.get("center") or {}
            lat, lon = c.get("lat"), c.get("lon")
        if lat is None or lon is None:
            continue
        lat, lon = float(lat), float(lon)
        if not (w <= lon <= e and s <= lat <= n):
            continue
        type_label, importance, is_locality = classify(tags)
        en = first_tag(tags, "name:en")
        hi = first_tag(tags, "name:hi")
        alts = []
        for key in ("alt_name", "short_name", "old_name", "int_name", "loc_name", "official_name", "name:en", "name:hi"):
            val = first_tag(tags, key)
            if val and val.lower() != name.lower() and val not in alts:
                alts.append(val)
        raw.append(
            {
                "name": name,
                "en": en if en.lower() != name.lower() else "",
                "hi": hi if hi.lower() != name.lower() else "",
                "alts": alts,
                "type": type_label,
                "importance": importance,
                "is_locality": is_locality,
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "osm": f"{el.get('type')}/{el.get('id')}",
            }
        )

    # Dedupe: same name (case-insensitive) within 80 m, keep the more important one.
    raw.sort(key=lambda p: (-p["importance"], p["name"]))
    kept = []
    grid = {}
    cell = 0.001  # ~110 m
    for p in raw:
        gx = int(math.floor(p["lon"] / cell))
        gy = int(math.floor(p["lat"] / cell))
        key_name = p["name"].strip().lower()
        dup = False
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for q in grid.get((gx + dx, gy + dy), ()):
                    if q["_key"] == key_name and haversine_m(p["lat"], p["lon"], q["lat"], q["lon"]) <= 80:
                        dup = True
                        break
                if dup:
                    break
            if dup:
                break
        if dup:
            continue
        p["_key"] = key_name
        grid.setdefault((gx, gy), []).append(p)
        kept.append(p)

    # Nearest locality for every place (grid of ~2 km cells; search rings outwards).
    localities = [p for p in kept if p["is_locality"]]
    loc_cell = 0.02
    loc_grid = {}
    for p in localities:
        loc_grid.setdefault((int(math.floor(p["lon"] / loc_cell)), int(math.floor(p["lat"] / loc_cell))), []).append(p)

    def nearest_locality(p, skip_self=False):
        best = None
        best_d = 12000.0
        gx = int(math.floor(p["lon"] / loc_cell))
        gy = int(math.floor(p["lat"] / loc_cell))
        for ring in range(0, 4):
            for dy in range(-ring, ring + 1):
                for dx in range(-ring, ring + 1):
                    if max(abs(dx), abs(dy)) != ring:
                        continue
                    for q in loc_grid.get((gx + dx, gy + dy), ()):
                        if skip_self and q is p:
                            continue
                        d = haversine_m(p["lat"], p["lon"], q["lat"], q["lon"])
                        if d < best_d:
                            best_d = d
                            best = q
            if best is not None and ring >= 1:
                break
        return best["name"] if best else ""

    for p in kept:
        p["locality"] = nearest_locality(p, skip_self=p["is_locality"])
        if not p["locality"]:
            p["locality"] = ""
        p.pop("_key", None)

    kept.sort(key=lambda p: (-p["importance"], p["name"]))
    return kept


def write_index(city, places, out_dir=OUT_DIR):
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"{city}.json.gz")
    rows = [
        [
            p["name"],
            p["type"],
            p["locality"],
            p["lat"],
            p["lon"],
            p["importance"],
            p["en"],
            p["hi"],
            "|".join(p["alts"]),
        ]
        for p in places
    ]
    doc = {
        "city": city,
        "name": CITIES[city]["name"],
        "attribution": "© OpenStreetMap contributors, ODbL",
        "generated": date.today().isoformat(),
        "count": len(rows),
        "columns": ["name", "type", "locality", "lat", "lon", "rank", "nameEn", "nameHi", "altNames"],
        "places": rows,
    }
    raw = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.GzipFile(out_path, "wb", compresslevel=9, mtime=0) as gz:
        gz.write(raw)
    print(
        f"[{city}] wrote {len(rows)} places -> {out_path} "
        f"({os.path.getsize(out_path) / 1024:.0f} KB gzip, {len(raw) / 1024:.0f} KB raw)",
        flush=True,
    )
    return out_path


def main(argv=None):
    parser = argparse.ArgumentParser(description="Build the OpenStreetMap place search index.")
    parser.add_argument("--city", choices=[*CITIES.keys(), "all"], default="all")
    parser.add_argument("--no-cache", action="store_true", help="always fetch a fresh Overpass reply")
    parser.add_argument("--out", default=OUT_DIR)
    args = parser.parse_args(argv)
    cities = list(CITIES.keys()) if args.city == "all" else [args.city]
    for i, city in enumerate(cities):
        if i > 0:
            time.sleep(5)  # polite pause between cities
        meta = CITIES[city]
        raw_path = fetch_raw(city, meta["bbox"], use_cache=not args.no_cache)
        with open(raw_path, encoding="utf-8") as fh:
            doc = json.load(fh)
        places = build_places(doc.get("elements", []), meta["bbox"])
        write_index(city, places, args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
