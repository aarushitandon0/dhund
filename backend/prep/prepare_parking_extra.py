"""Build the optional definition P files for one city: reset_P.json and stops_P.geojson.

P = definition B (hospital, fuel station, pharmacy) plus mapped parking areas
(amenity=parking or motorcycle_parking), with private and on-road parking
filtered out by the same rules as backend/scripts/parking_experiment.py.

Downloads parking features from OpenStreetMap one tile at a time through the
polite Overpass helper in prepare_citywide.py (named User-Agent, pause between
requests, mirror fallback).

Run:  .venv/Scripts/python backend/prep/prepare_parking_extra.py --city navi_mumbai
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.parse
import urllib.request

import prepare_area as pa
import prepare_citywide as pc
from pyproj import Transformer

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)
from dhundh.cities import CITIES as SHARED_CITIES  # noqa: E402
from dhundh.graph import load_graph  # noqa: E402

DATA_DIR = os.path.join(BACKEND_DIR, "data")
EXCLUDED_ACCESS = {"no", "private", "permit", "residents", "employees", "staff", "delivery"}
EXCLUDED_PARKING = {"lane", "street_side", "on_kerb", "half_on_kerb", "shoulder"}
PARKING_AMENITIES = ("parking", "motorcycle_parking")


def clean(value):
    if value is None:
        return ""
    if isinstance(value, list):
        value = value[0] if value else ""
    return str(value).strip()


def fetch_parking(bbox):
    s, w, n, e = bbox[1], bbox[0], bbox[3], bbox[2]
    query = (
        f"[out:json][timeout:{pc.OVERPASS_TIMEOUT_S}];"
        f'(nwr["amenity"~"^(parking|motorcycle_parking)$"]({s},{w},{n},{e}););'
        "out center tags;"
    )
    obj = pc.polite_overpass_request({"data": query})
    out = []
    for el in obj.get("elements", []):
        lat = el.get("lat") or (el.get("center") or {}).get("lat")
        lon = el.get("lon") or (el.get("center") or {}).get("lon")
        if lat is None or lon is None:
            continue
        tags = el.get("tags") or {}
        amenity = clean(tags.get("amenity"))
        if amenity not in PARKING_AMENITIES:
            continue
        access = clean(tags.get("access")).lower()
        parking = clean(tags.get("parking")).lower()
        if access in EXCLUDED_ACCESS or parking in EXCLUDED_PARKING:
            continue
        out.append(
            {
                "id": f"{el['type']}/{el['id']}",
                "name": clean(tags.get("name")),
                "type": "parking",
                "lat": round(float(lat), 6),
                "lon": round(float(lon), 6),
                "opening_hours": clean(tags.get("opening_hours")),
            }
        )
    # dedupe by id (nodes can appear once; ways/relations via center)
    by_id = {p["id"]: p for p in out}
    return list(by_id.values())


def main(argv=None):
    parser = argparse.ArgumentParser(description="Build definition P files for one city.")
    parser.add_argument("--city", default="navi_mumbai", choices=sorted(SHARED_CITIES))
    args = parser.parse_args(argv)
    cfg = SHARED_CITIES[args.city]
    city_dir = os.path.join(DATA_DIR, cfg["dir"])

    parking = fetch_parking(cfg["bbox"])
    print(f"{args.city}: {len(parking)} parking areas after filtering", flush=True)

    stops_doc = json.load(open(os.path.join(city_dir, "stops.geojson"), encoding="utf-8"))
    features = []
    counting = []
    for feat in stops_doc.get("features", []):
        props = dict(feat.get("properties", {}))
        if props.get("counts_B") or props.get("counts"):
            lon, lat = feat["geometry"]["coordinates"][:2]
            counting.append({**props, "lon": lon, "lat": lat})
            features.append(feat)
    for p in parking:
        props = {
            "id": p["id"],
            "name": p["name"],
            "type": "parking",
            "counts": False,
            "counts_A": False,
            "counts_B": True,
            "counts_C": False,
            "opening_hours": p["opening_hours"],
        }
        counting.append({**props, "lon": p["lon"], "lat": p["lat"]})
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [p["lon"], p["lat"]]},
                "properties": props,
            }
        )
    with open(os.path.join(city_dir, "stops_P.geojson"), "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": features}, fh, ensure_ascii=False)

    graph = load_graph(os.path.join(city_dir, "graph.json.gz"))
    bbox = cfg["bbox"]
    to_utm = Transformer.from_crs("EPSG:4326", f"+proj=utm +zone={int((bbox[0] + bbox[2]) / 2 / 6) + 31} +datum=WGS84 +units=m +no_defs", always_xy=True)
    node_xy = [to_utm.transform(n[1], n[0]) for n in graph.nodes]
    stop_xy = [to_utm.transform(float(s["lon"]), float(s["lat"])) for s in counting]
    reset = pa.mark_reset_nodes(node_xy, stop_xy)
    doc = {
        "definition": "P",
        "label": "B plus mapped parking areas (access filtered)",
        "counting_stops": len(counting),
        "counting_by_type": {
            t: sum(1 for s in counting if s["type"] == t)
            for t in ("hospital", "fuel", "pharmacy", "parking")
        },
        "reset_node_count": sum(reset),
        "reset_nodes": [i for i, r in enumerate(reset) if r],
    }
    with open(os.path.join(city_dir, "reset_P.json"), "w", encoding="utf-8") as fh:
        json.dump(doc, fh, separators=(",", ":"))
    print(f"{args.city}: stops_P {len(counting)} stops ({len(parking)} parking), reset_P {sum(reset)} reset nodes")


if __name__ == "__main__":
    main()
