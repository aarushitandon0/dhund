"""Part B: measure whether adding OSM parking areas helps the route comparison.

Downloads amenity=parking and amenity=motorcycle_parking for whole Delhi and
whole Lucknow with the same OSMnx method, bounding boxes, tiles and cache as
backend/prep/prepare_citywide.py, filters out private/on-road parking, builds
two experimental reset sets inside backend/data/<city>_full/experiments/:
  P = B plus parking
  O = hospitals + fuel stations (same hours rule as B) + parking, no pharmacies
and runs the Step 3 trips and the Step 7 case counts with B, P and O.

Data and report only: no existing data file is changed and no UI/default changes.

Run:  .venv/Scripts/python backend/scripts/parking_experiment.py
"""

from __future__ import annotations

import argparse
import json
import math
import os
import statistics
import sys
import time

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREP_DIR = os.path.join(BACKEND_DIR, "prep")
for _p in (BACKEND_DIR, PREP_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from dhundh.graph import load_graph  # noqa: E402
from dhundh.plan import plan  # noqa: E402
from scripts.compare_cases import (  # noqa: E402
    CITY_DIRS,
    classify,
    compared_paths,
    parse_stops,
    preset_pairs,
)

DATA_DIR = os.path.join(BACKEND_DIR, "data")

EXCLUDED_ACCESS = {"no", "private", "permit", "residents", "employees", "staff", "delivery"}
EXCLUDED_PARKING = {"lane", "street_side", "on_kerb", "half_on_kerb", "shoulder"}
PARKING_AMENITIES = ("parking", "motorcycle_parking")

STEP3_TRIPS = [
    ("delhi", "Karol Bagh", "Connaught Place", (28.6514, 77.1907), (28.6315, 77.2167)),
    ("delhi", "Paharganj", "India Gate", (28.6448, 77.2167), (28.6129, 77.2295)),
    ("delhi", "Lajpat Nagar", "Hauz Khas", (28.5677, 77.2433), (28.5494, 77.2001)),
    ("delhi", "Karol Bagh", "India Gate", (28.6514, 77.1907), (28.6129, 77.2295)),
    ("delhi", "Connaught Place", "Lajpat Nagar", (28.6315, 77.2167), (28.5677, 77.2433)),
    ("lucknow", "Hazratganj", "Gomti Nagar (near Lohia Park)", (26.8467, 80.9462), (26.8567, 80.9850)),
    ("lucknow", "Hazratganj", "Mahanagar", (26.8467, 80.9462), (26.8760, 80.9270)),
    ("lucknow", "Hazratganj", "Charbagh", (26.8467, 80.9462), (26.8312, 80.9233)),
    ("lucknow", "Charbagh", "Alambagh", (26.8312, 80.9233), (26.8056, 80.9175)),
    ("lucknow", "Aminabad", "Aliganj", (26.8470, 80.9180), (26.8900, 80.9450)),
]


def clean_tag(value):
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        value = value[0] if value else ""
    if isinstance(value, float) and math.isnan(value):
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def download_parking(city_key, out_dir):
    """Download amenity=parking / motorcycle_parking tiles, retrying a failed tile once."""
    import osmnx as ox
    import prepare_citywide as pc

    cfg = pc.CITIES[CITY_DIRS[city_key]]
    boxes = pc.tile_boxes(cfg["bbox"], cfg["cols"], cfg["rows"], cfg["overlap"])
    ox.settings.use_cache = True
    raw = []
    failures = []
    tile_log = []
    for i, tb in enumerate(boxes, 1):
        gdf = None
        err = None
        t0 = time.perf_counter()
        for attempt in (1, 2):
            try:
                gdf = ox.features_from_bbox(tb, tags={"amenity": list(PARKING_AMENITIES)})
                err = None
                break
            except Exception as exc:  # noqa: BLE001 - report the tile failure
                err = exc
                print(f"    tile {i}/{len(boxes)} {tb} attempt {attempt} failed: "
                      f"{type(exc).__name__}: {str(exc)[:200]}", flush=True)
        sec = time.perf_counter() - t0
        if err is not None or gdf is None:
            failures.append({"tile": tb, "error": f"{type(err).__name__}: {err}"})
            tile_log.append({"tile": tb, "ok": False, "seconds": round(sec, 1)})
            continue
        count = 0
        for (element, osm_id), row in gdf.iterrows():
            geom = row.geometry
            if geom is None or geom.is_empty:
                continue
            if geom.geom_type != "Point":
                c = geom.centroid
                lat, lon = float(c.y), float(c.x)
            else:
                lat, lon = float(geom.y), float(geom.x)
            amenity = clean_tag(row.get("amenity"))
            if amenity not in PARKING_AMENITIES:
                continue
            raw.append({
                "id": f"{element}/{osm_id}",
                "amenity": amenity,
                "name": clean_tag(row.get("name")),
                "access": clean_tag(row.get("access")),
                "parking": clean_tag(row.get("parking")),
                "opening_hours": clean_tag(row.get("opening_hours")),
                "lat": round(lat, 6),
                "lon": round(lon, 6),
            })
            count += 1
        tile_log.append({"tile": tb, "ok": True, "seconds": round(sec, 1), "rows": count})
        print(f"    tile {i}/{len(boxes)} {tb}: {count} parking features, {sec:.1f} s", flush=True)
    # dedupe across overlapping tiles
    by_id = {}
    for p in raw:
        by_id[p["id"]] = p
    return list(by_id.values()), failures, tile_log


def filter_parking(raw):
    kept = []
    for p in raw:
        access = p["access"].strip().lower()
        parking = p["parking"].strip().lower()
        if access in EXCLUDED_ACCESS:
            continue
        if parking in EXCLUDED_PARKING:
            continue
        kept.append(p)
    kept.sort(key=lambda p: p["id"])
    return kept


def parking_stats(raw, kept):
    named = sum(1 for p in kept if p["name"])
    access = {"yes": 0, "customers": 0, "untagged": 0, "other": 0}
    for p in kept:
        a = p["access"].strip().lower()
        if a == "yes":
            access["yes"] += 1
        elif a == "customers":
            access["customers"] += 1
        elif a == "":
            access["untagged"] += 1
        else:
            access["other"] += 1
    by_amenity = {a: sum(1 for p in kept if p["amenity"] == a) for a in PARKING_AMENITIES}
    return {
        "downloaded_raw": len(raw),
        "left_after_filter": len(kept),
        "named": named,
        "access_yes": access["yes"],
        "access_customers": access["customers"],
        "access_untagged": access["untagged"],
        "access_other": access["other"],
        "by_amenity": by_amenity,
    }


def to_utm_transform(bbox):
    from pyproj import Transformer

    lon_mid = (bbox[0] + bbox[2]) / 2.0
    zone = int((lon_mid + 180.0) / 6.0) + 1
    return Transformer.from_crs("EPSG:4326", f"EPSG:326{zone}", always_xy=True)


def build_experiment_sets(city_key, kept):
    import prepare_area as pa

    city_dir = os.path.join(DATA_DIR, CITY_DIRS[city_key])
    exp_dir = os.path.join(city_dir, "experiments")
    os.makedirs(exp_dir, exist_ok=True)

    graph = load_graph(os.path.join(city_dir, "graph.json.gz"))
    with open(os.path.join(city_dir, "meta.json"), encoding="utf-8") as fh:
        meta = json.load(fh)
    with open(os.path.join(city_dir, "reset_B.json"), encoding="utf-8") as fh:
        reset_b_doc = json.load(fh)
    stops_raw = parse_stops(os.path.join(city_dir, "stops.geojson"))
    with open(os.path.join(city_dir, "stops.geojson"), encoding="utf-8") as fh:
        stops_doc = json.load(fh)
    hours_by_id = {}
    for feat in stops_doc.get("features", []):
        props = feat.get("properties", {})
        hours_by_id[props.get("id")] = props.get("opening_hours") or ""

    to_utm = to_utm_transform(meta["bbox"])
    node_xy = [to_utm.transform(n[1], n[0]) for n in graph.nodes]  # (x, y) from (lon, lat)

    def stop_xy(stops):
        return [to_utm.transform(s["lon"], s["lat"]) for s in stops]

    parking_stops = [
        {
            "id": p["id"],
            "name": p["name"] or "Unnamed",
            "kind": "parking",
            "lat": p["lat"],
            "lon": p["lon"],
            "hours_confirmed": p["opening_hours"] == "24/7",
            "hours_tagged_24_7": p["opening_hours"] == "24/7",
            "counts_A": False,
            "counts_B": True,
        }
        for p in kept
    ]
    b_stops = [s for s in stops_raw if s["counts_B"]]
    p_stops = b_stops + parking_stops
    o_stops = [s for s in b_stops if s["kind"] != "pharmacy"] + parking_stops

    b_check = pa.mark_reset_nodes(node_xy, stop_xy(b_stops))
    existing_b = set(reset_b_doc["reset_nodes"])
    computed_b = {i for i, r in enumerate(b_check) if r}
    b_matches = existing_b == computed_b

    p_reset = pa.mark_reset_nodes(node_xy, stop_xy(p_stops))
    o_reset = pa.mark_reset_nodes(node_xy, stop_xy(o_stops))

    def write_reset(name, definition, label, counting, reset):
        doc = {
            "definition": definition,
            "label": label,
            "counting_stops": len(counting),
            "counting_by_type": {
                t: sum(1 for s in counting if s["kind"] == t)
                for t in ("hospital", "fuel", "pharmacy", "parking")
            },
            "reset_node_count": sum(reset),
            "reset_nodes": [i for i, r in enumerate(reset) if r],
        }
        path = os.path.join(exp_dir, name)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(doc, fh, separators=(",", ":"))
        return path, doc

    _, p_doc = write_reset(
        "reset_P.json", "P", "B plus mapped parking areas (access filtered)",
        p_stops, p_reset,
    )
    _, o_doc = write_reset(
        "reset_O.json", "O", "hospitals + fuel stations (B hours rule) + parking, no pharmacies",
        o_stops, o_reset,
    )

    parking_features = []
    for p in kept:
        parking_features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [p["lon"], p["lat"]]},
            "properties": {
                "id": p["id"],
                "name": p["name"],
                "amenity": p["amenity"],
                "access": p["access"],
                "parking": p["parking"],
                "opening_hours": p["opening_hours"],
            },
        })
    with open(os.path.join(exp_dir, "parking_stops.geojson"), "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": parking_features}, fh)

    sets = {
        "B": {
            "stops": b_stops,
            "reset_nodes": reset_b_doc["reset_nodes"],
            "reset_source": "existing reset_B.json",
            "reset_node_count": reset_b_doc["reset_node_count"],
        },
        "P": {
            "stops": p_stops,
            "reset_nodes": p_doc["reset_nodes"],
            "reset_source": "experiments/reset_P.json",
            "reset_node_count": p_doc["reset_node_count"],
        },
        "O": {
            "stops": o_stops,
            "reset_nodes": o_doc["reset_nodes"],
            "reset_source": "experiments/reset_O.json",
            "reset_node_count": o_doc["reset_node_count"],
        },
    }
    return graph, meta, sets, {
        "b_reset_matches_existing": b_matches,
        "b_existing_reset_nodes": len(existing_b),
        "b_recomputed_reset_nodes": len(computed_b),
        "b_missing_from_recompute": len(existing_b - computed_b),
        "b_extra_in_recompute": len(computed_b - existing_b),
        "P_reset_nodes": p_doc["reset_node_count"],
        "O_reset_nodes": o_doc["reset_node_count"],
        "P_counting_stops": len(p_stops),
        "O_counting_stops": len(o_stops),
    }


def run_sets(city_key, graph, meta, sets):
    out = {}
    pairs = preset_pairs(meta)
    for key in ("B", "P", "O"):
        s = sets[key]
        m = dict(meta)
        m["definition"] = key
        m["stops"] = s["stops"]
        resets = s["reset_nodes"]
        slowest = 0.0
        step3 = []
        for city, pname, dname, p, d in STEP3_TRIPS:
            if city != city_key:
                continue
            t0 = time.perf_counter()
            res = plan(graph, m, resets, {"lat": p[0], "lon": p[1]}, {"lat": d[0], "lon": d[1]})
            dt = time.perf_counter() - t0
            slowest = max(slowest, dt)
            paths = compared_paths(res)
            step3.append({
                "pickup_name": pname,
                "drop_name": dname,
                "fastest_gap_m": res["fastest"]["longest_gap_m"],
                "path_count": len(paths),
                "paths": [
                    {"letter": x["letter"], "label": x["label"], "minutes": x["minutes"],
                     "longest_gap_m": x["longest_gap_m"], "places": x["places"]}
                    for x in paths
                ],
                "help_kept": len(res.get("help_routes") or []),
                "seconds": round(dt, 2),
            })
        counts = {"case1": 0, "case2": 0, "neither": 0}
        help_trips = 0
        partials = 0
        for pair in pairs:
            t0 = time.perf_counter()
            res = plan(graph, m, resets, pair["pickup"], pair["drop"])
            dt = time.perf_counter() - t0
            slowest = max(slowest, dt)
            if res.get("partial") or res.get("help_partial"):
                partials += 1
            paths = compared_paths(res)
            case, _detail = classify(paths)
            counts[case] += 1
            if res.get("help_routes"):
                help_trips += 1
        out[key] = {
            "reset_node_count": s["reset_node_count"],
            "counting_stops": len(s["stops"]),
            "step3": step3,
            "case_counts": counts,
            "pairs": len(pairs),
            "help_trips": help_trips,
            "partial_trips": partials,
            "slowest_s": round(slowest, 2),
        }
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description="Part B parking experiment.")
    parser.add_argument("--cities", nargs="+", default=["delhi", "lucknow"])
    parser.add_argument("--out", default=None)
    args = parser.parse_args(argv)
    report = {}
    for city_key in args.cities:
        print(f"\n===== {city_key} =====", flush=True)
        city_dir = os.path.join(DATA_DIR, CITY_DIRS[city_key])
        exp_dir = os.path.join(city_dir, "experiments")
        os.makedirs(exp_dir, exist_ok=True)
        raw_path = os.path.join(exp_dir, "parking_raw.json")
        kept_path = os.path.join(exp_dir, "parking_filtered.json")
        failures_path = os.path.join(exp_dir, "parking_download_failures.json")
        if os.path.exists(raw_path) and os.path.exists(kept_path):
            print("  using saved parking download", flush=True)
            with open(raw_path, encoding="utf-8") as fh:
                raw = json.load(fh)
            with open(kept_path, encoding="utf-8") as fh:
                kept = json.load(fh)
            with open(failures_path, encoding="utf-8") as fh:
                failures = json.load(fh)
            tile_log = []
        else:
            print("  downloading parking tiles from OpenStreetMap ...", flush=True)
            raw, failures, tile_log = download_parking(city_key, exp_dir)
            with open(raw_path, "w", encoding="utf-8") as fh:
                json.dump(raw, fh)
            with open(failures_path, "w", encoding="utf-8") as fh:
                json.dump(failures, fh)
            kept = filter_parking(raw)
            with open(kept_path, "w", encoding="utf-8") as fh:
                json.dump(kept, fh)
        stats = parking_stats(raw, kept)
        stats["failed_tiles"] = failures
        stats["tiles"] = tile_log
        print("  parking:", json.dumps({k: v for k, v in stats.items() if k not in ("tiles", "failed_tiles")}))
        if failures:
            print(f"  FAILED TILES: {failures}", flush=True)

        graph, meta, sets, set_info = build_experiment_sets(city_key, kept)
        stats["sets"] = set_info
        print("  sets:", json.dumps(set_info), flush=True)
        with open(os.path.join(exp_dir, "parking_summary.json"), "w", encoding="utf-8") as fh:
            json.dump(stats, fh, indent=2)

        results = run_sets(city_key, graph, meta, sets)
        report[city_key] = {"parking": stats, "runs": results}
        for key in ("B", "P", "O"):
            r = results[key]
            print(f"  [{key}] counting {r['counting_stops']}, reset nodes {r['reset_node_count']}, "
                  f"cases {r['case_counts']}, help trips {r['help_trips']}/{r['pairs']}, "
                  f"partials {r['partial_trips']}, slowest {r['slowest_s']} s")
            for t in r["step3"]:
                print(f"      {t['pickup_name']} -> {t['drop_name']}: fastest gap {t['fastest_gap_m']} m, "
                      f"{t['path_count']} paths, places {[p['places'] for p in t['paths']]}, "
                      f"minutes {[p['minutes'] for p in t['paths']]}")
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2)
        print(f"\nWrote {args.out}")


if __name__ == "__main__":
    main()
