"""Simulated trips: what the delivery-app rule costs and changes (Part C2).

100 simulated trips per city (Delhi and Lucknow), fixed seed, between random
road points 1.5 to 6 km apart in a straight line, definition B. Pairs with no
route are counted and redrawn. Each trip is planned once; the rule is then
applied for 0, 2, 4, 6, 8 and 10 extra minutes.

Writes a small JSON file (default: src/data/fleet_policy.json) with the seed,
date and counts. Nothing is tuned.

Run:  python backend/scripts/fleet_policy.py
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime
import json
import math
import os
import random
import statistics
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.dirname(HERE)
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh.graph import haversine_m, load_graph  # noqa: E402
from dhundh.plan import NoRouteError, PlanError, plan, recommend, separate_spots  # noqa: E402

DATA_DIR = os.path.join(BACKEND_DIR, "data")
CITY_DIRS = {"delhi": "delhi_full", "lucknow": "lucknow_full"}
TRIPS_PER_CITY = 100
SEED = 20261218
STRAIGHT_MIN_M = 1500.0
STRAIGHT_MAX_M = 6000.0
LIMITS_MINUTES = [0, 2, 4, 6, 8, 10]
DEFAULT_OUT = os.path.join(os.path.dirname(BACKEND_DIR), "src", "data", "fleet_policy.json")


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


def load_city(city):
    d = os.path.join(DATA_DIR, CITY_DIRS[city])
    with open(os.path.join(d, "meta.json"), encoding="utf-8") as fh:
        meta = json.load(fh)
    graph = load_graph(os.path.join(d, "graph.json.gz"))
    with open(os.path.join(d, "reset_B.json"), encoding="utf-8") as fh:
        resets = json.load(fh)["reset_nodes"]
    stops = _parse_stops(os.path.join(d, "stops.geojson"))
    meta["definition"] = "B"
    meta["stops"] = [s for s in stops if s["counts_B"]]
    return graph, meta, resets


def _r2(x):
    v = round(x, 2)
    return 0.0 if v == 0 else v


def _percentile(values, p):
    if not values:
        return 0.0
    ordered = sorted(values)
    if len(ordered) == 1:
        return float(ordered[0])
    pos = (len(ordered) - 1) * (p / 100.0)
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return float(ordered[lo])
    return ordered[lo] + (ordered[hi] - ordered[lo]) * (pos - lo)


def _analyze(res):
    fast = res["fastest"]
    fast_spots = separate_spots(fast.get("places") or [])
    recs = {}
    for lim in LIMITS_MINUTES:
        recs[lim] = recommend(res, lim)
    broken = 0
    broken_with_backup = 0
    backup_extra = []
    for opt in res.get("options", []):
        if not opt.get("feasible"):
            continue
        if opt.get("backup_gap_m") is not None and opt["backup_gap_m"] > opt["limit_m"]:
            broken += 1
            if res.get("backup_routes"):
                broken_with_backup += 1
                backup_extra.append(res["backup_routes"][0]["extra_minutes"])
    return {
        "fastest_minutes": fast["minutes"],
        "fastest_distance_m": fast["distance_m"],
        "fastest_gap_m": fast["longest_gap_m"],
        "fastest_backup_gap_m": fast["backup_gap_m"],
        "fastest_spots": fast_spots,
        "recs": recs,
        "broken": broken,
        "broken_with_backup": broken_with_backup,
        "backup_extra": backup_extra,
    }


def _run_chunk(args):
    city, chunk_index, target, seed = args
    graph, meta, resets = load_city(city)
    rng = random.Random(seed)
    nodes = graph.nodes
    n = len(nodes)
    trips = []
    attempts = 0
    out_of_range = 0
    no_route = 0
    other_errors = 0
    max_attempts = target * 40
    while len(trips) < target and attempts < max_attempts:
        attempts += 1
        a = rng.randrange(n)
        b = rng.randrange(n)
        if a == b:
            out_of_range += 1
            continue
        straight = haversine_m(nodes[a][0], nodes[a][1], nodes[b][0], nodes[b][1])
        if straight < STRAIGHT_MIN_M or straight > STRAIGHT_MAX_M:
            out_of_range += 1
            continue
        pickup = {"lat": nodes[a][0], "lon": nodes[a][1]}
        drop = {"lat": nodes[b][0], "lon": nodes[b][1]}
        try:
            res = plan(graph, meta, resets, pickup, drop)
        except NoRouteError:
            no_route += 1
            continue
        except PlanError:
            other_errors += 1
            continue
        trips.append(_analyze(res))
    return {
        "city": city,
        "chunk": chunk_index,
        "target": target,
        "trips": trips,
        "attempts": attempts,
        "out_of_range": out_of_range,
        "no_route": no_route,
        "other_errors": other_errors,
    }


def _aggregate_city(results):
    trips = [t for r in results for t in r["trips"]]
    out = {
        "trips": len(trips),
        "redraws": sum(r["attempts"] for r in results) - len(trips),
        "no_route_pairs": sum(r["no_route"] for r in results),
        "out_of_range_draws": sum(r["out_of_range"] for r in results),
        "other_error_pairs": sum(r["other_errors"] for r in results),
        "gap_limited_routes_broken": sum(t["broken"] for t in trips),
        "broken_with_backup_route": sum(t["broken_with_backup"] for t in trips),
        "backup_extra_minutes_median": None,
        "limits": {},
    }
    extra = [x for t in trips for x in t["backup_extra"]]
    if extra:
        out["backup_extra_minutes_median"] = round(statistics.median(extra), 2)

    for lim in LIMITS_MINUTES:
        recs = [t["recs"][lim] for t in trips]
        changed = sum(1 for r in recs if r["changed"])
        gaps_before = [t["fastest_gap_m"] for t in trips]
        gaps_after = [r["longest_gap_m"] for r in recs]
        backup_before = [t["fastest_backup_gap_m"] for t in trips]
        backup_after = [r["backup_gap_m"] for r in recs]
        spots_before = [t["fastest_spots"] for t in trips]
        spots_after = [r["spots"] for r in recs]
        out["limits"][str(lim)] = {
            "changed": changed,
            "nothing_better": len(trips) - changed,
            "avg_extra_minutes": _r2(sum(r["extra_minutes"] for r in recs) / max(1, len(trips))),
            "avg_extra_km": _r2(sum(r["extra_distance_m"] for r in recs) / max(1, len(trips)) / 1000.0),
            "median_gap_before": round(statistics.median(gaps_before), 1) if gaps_before else 0.0,
            "median_gap_after": round(statistics.median(gaps_after), 1) if gaps_after else 0.0,
            "p90_gap_before": round(_percentile(gaps_before, 90), 1),
            "p90_gap_after": round(_percentile(gaps_after, 90), 1),
            "median_backup_before": round(statistics.median(backup_before), 1) if backup_before else 0.0,
            "median_backup_after": round(statistics.median(backup_after), 1) if backup_after else 0.0,
            "median_spots_before": statistics.median(spots_before) if spots_before else 0,
            "median_spots_after": statistics.median(spots_after) if spots_after else 0,
        }
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description="Simulated trips for the delivery-app rule.")
    parser.add_argument("--out", default=DEFAULT_OUT)
    parser.add_argument("--trips", type=int, default=TRIPS_PER_CITY)
    parser.add_argument("--seed", type=int, default=SEED)
    args = parser.parse_args(argv)

    # Up to 3 processes: Delhi in two chunks, Lucknow in one.
    tasks = []
    for city_index, city in enumerate(("delhi", "lucknow")):
        if city == "delhi":
            half = args.trips // 2
            chunks = [(0, half), (1, args.trips - half)]
        else:
            chunks = [(0, args.trips)]
        for chunk_index, target in chunks:
            chunk_seed = args.seed + city_index * 1000 + chunk_index
            tasks.append((city, chunk_index, target, chunk_seed))

    t0 = time.perf_counter()
    results = []
    workers = min(3, os.cpu_count() or 1)
    with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
        for res in pool.map(_run_chunk, tasks):
            print(
                f"{res['city']} chunk {res['chunk']}: {len(res['trips'])} trips, "
                f"no route {res['no_route']}, redraws {res['attempts'] - len(res['trips'])}",
                flush=True,
            )
            results.append(res)

    cities = {}
    for city in ("delhi", "lucknow"):
        cities[city] = _aggregate_city([r for r in results if r["city"] == city])

    payload = {
        "seed": args.seed,
        "date": datetime.date.today().isoformat(),
        "trips_per_city": args.trips,
        "definition": "B",
        "rule_limits_minutes": LIMITS_MINUTES,
        "cities": cities,
    }
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=1)
        fh.write("\n")

    print(f"wrote {args.out} in {time.perf_counter() - t0:.1f} s")
    for city, data in cities.items():
        print(f"\n{city}: trips {data['trips']} no_route {data['no_route_pairs']} redraws {data['redraws']}")
        print(f"  gap-limited routes broken by one closed place: {data['gap_limited_routes_broken']}, "
              f"with backup route: {data['broken_with_backup_route']}, "
              f"median extra min: {data['backup_extra_minutes_median']}")
        for lim in LIMITS_MINUTES:
            x = data["limits"][str(lim)]
            print(
                f"  +{lim:>2} min: changed {x['changed']:>3}, nothing better {x['nothing_better']:>3}, "
                f"avg extra {x['avg_extra_minutes']:.2f} min / {x['avg_extra_km']:.2f} km, "
                f"gap median {x['median_gap_before']:.0f}->{x['median_gap_after']:.0f} "
                f"p90 {x['p90_gap_before']:.0f}->{x['p90_gap_after']:.0f}, "
                f"backup median {x['median_backup_before']:.0f}->{x['median_backup_after']:.0f}, "
                f"spots median {x['median_spots_before']}->{x['median_spots_after']}"
            )


if __name__ == "__main__":
    main()
