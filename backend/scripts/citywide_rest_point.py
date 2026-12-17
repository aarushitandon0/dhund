"""Step 6: rest-point check for whole-city Delhi under definition B, 1500 m limit.

300 simulated trips of 3-5 km straight-line (seed 42) on delhi_full, fastest
routes, definition B reset nodes (the graph's default), 1500 m limit.
Report only; writes backend/data/delhi_full/rest_points_B_1500_short.json.

Run:  .venv/Scripts/python backend/scripts/citywide_rest_point.py
"""

from __future__ import annotations

import gzip
import json
import os
import random
import sys
import time

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREP_DIR = os.path.join(BACKEND_DIR, "prep")
for _p in (BACKEND_DIR, PREP_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from dhundh import router  # noqa: E402
from dhundh.graph import DATA_DIR, haversine_m, load_graph  # noqa: E402
from suggest_rest_point import (  # noqa: E402
    CANDIDATE_RADIUS_M,
    CANDIDATE_ROADS,
    SEED,
    build_candidate_grid,
    candidates_near,
    fixes_trip,
    over_limit_stretches,
    path_distances,
)

N_TRIPS = 300
MIN_TRIP_M = 3000.0
MAX_TRIP_M = 5000.0
GAP_LIMIT_M = 1500.0


def pick_trips(g, n=N_TRIPS, seed=SEED):
    rng = random.Random(seed)
    nodes = g.nodes
    total = len(nodes)
    trips = []
    seen = set()
    attempts = 0
    while len(trips) < n and attempts < n * 400:
        attempts += 1
        a = rng.randrange(total)
        b = rng.randrange(total)
        if a == b:
            continue
        key = (a, b) if a < b else (b, a)
        if key in seen:
            continue
        d = haversine_m(nodes[a][0], nodes[a][1], nodes[b][0], nodes[b][1])
        if MIN_TRIP_M <= d <= MAX_TRIP_M:
            seen.add(key)
            trips.append((a, b))
    return trips


def main():
    t_start = time.perf_counter()
    city_dir = os.path.join(DATA_DIR, "delhi_full")
    g = load_graph(os.path.join(city_dir, "graph.json.gz"))
    nodes = g.nodes
    adj = g.adj
    reset = g.reset  # definition B
    with gzip.open(os.path.join(city_dir, "node_road.json.gz"), "rt", encoding="utf-8") as fh:
        node_roads = json.load(fh)

    candidates = [
        i for i, r in enumerate(node_roads)
        if r[0] in CANDIDATE_ROADS and not reset[i]
    ]
    print(f"Delhi whole city, definition B: reset nodes {sum(reset)}")
    print(f"Candidates on primary/secondary/tertiary roads, not reset nodes: {len(candidates)}")

    trips = pick_trips(g)
    print(f"Simulated trips 3-5 km straight-line (seed {SEED}): {len(trips)}")

    trip_paths = []
    stretch_list = []
    trips_with_stretch = set()
    for idx, (s, t) in enumerate(trips):
        f = router.fastest(s, t, g)
        if f is None:
            continue
        path, cum = path_distances(f["path"], adj)
        trip_paths.append((path, cum))
        stretches = over_limit_stretches(path, cum, reset, GAP_LIMIT_M)
        for a, b, ia, ib in stretches:
            stretch_list.append((len(trip_paths) - 1, ia, ib))
            trips_with_stretch.add(len(trip_paths) - 1)
        if (idx + 1) % 50 == 0:
            print(f"  routed {idx + 1}/{len(trips)} trips, {time.perf_counter() - t_start:.1f} s",
                  flush=True)

    print(f"Trips with an over-{int(GAP_LIMIT_M)} m stretch on the fastest path: "
          f"{len(trips_with_stretch)} of {len(trip_paths)}")
    print(f"Over-limit stretches: {len(stretch_list)}")

    grid = build_candidate_grid(candidates, nodes)
    cand_trips: dict[int, set[int]] = {}
    for tid, ia, ib in stretch_list:
        path, _cum = trip_paths[tid]
        for i in range(ia, ib + 1):
            v = path[i]
            lat, lon = nodes[v][0], nodes[v][1]
            for cand in candidates_near(grid, nodes, lat, lon):
                s_set = cand_trips.get(cand)
                if s_set is None:
                    cand_trips[cand] = {tid}
                else:
                    s_set.add(tid)
    print(f"Candidates near an over-limit stretch: {len(cand_trips)}")

    fixed: dict[int, set[int]] = {}
    for cand, tids in cand_trips.items():
        fixed_set = {tid for tid in tids if fixes_trip(trip_paths[tid], cand, nodes, reset, GAP_LIMIT_M)}
        if fixed_set:
            fixed[cand] = fixed_set
    print(f"Candidates that fix at least one trip: {len(fixed)}")

    best = None
    best_count = 0
    for c in sorted(fixed):
        count = len(fixed[c])
        if count > best_count:
            best = c
            best_count = count

    best_info = None
    if best is not None:
        n = nodes[best]
        best_info = {
            "lat": round(n[0], 6),
            "lon": round(n[1], 6),
            "road_name": node_roads[best][1] or "Unnamed",
            "road_type": node_roads[best][0],
            "trips_fixed": best_count,
            "share_of_trips": round(best_count / len(trip_paths), 4) if trip_paths else 0.0,
        }

    doc = {
        "definition": "B",
        "label": "mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)",
        "best_candidate": best_info,
        "trips_total": len(trips),
        "trips_routed": len(trip_paths),
        "trips_with_over_limit_stretch": len(trips_with_stretch),
        "over_limit_stretches": len(stretch_list),
        "L": int(GAP_LIMIT_M),
        "method": "300 simulated trips (seed 42), 3-5 km straight line, fastest routes, "
                  "definition B reset nodes, 1500 m limit, whole-city Delhi graph",
    }
    out_path = os.path.join(city_dir, "rest_points_B_1500_short.json")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=2)

    print("\nBest candidate:")
    if best_info is None:
        print("  none")
    else:
        print(f"  ({best_info['lat']:.4f}, {best_info['lon']:.4f})  "
              f"{best_info['road_type']} {best_info['road_name']}  "
              f"fixes {best_info['trips_fixed']} of {len(trip_paths)} trips "
              f"({best_info['share_of_trips'] * 100:.1f}%)")
    print(f"Wrote {out_path}")
    print(f"Total time: {time.perf_counter() - t_start:.1f} s")


if __name__ == "__main__":
    main()
