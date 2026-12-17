"""Step 6: blind-spot rest-point suggestion under definition B, limit 1500 m,
on 300 simulated trips of 3-5 km straight-line (same seed 42).

Run:  .venv/Scripts/python backend/scripts/rest_point_B.py
Writes backend/data/experiments/rest_points_B_1500_short.json
"""

from __future__ import annotations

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
from dhundh.graph import DATA_DIR, get_graph, haversine_m  # noqa: E402
from scripts.experiment_lib import (  # noqa: E402
    build_reset,
    counting_for,
    graph_with_reset,
    load_stops_raw,
)
from suggest_rest_point import (  # noqa: E402
    CANDIDATE_RADIUS_M,
    CANDIDATE_ROADS,
    SEED,
    build_candidate_grid,
    candidates_near,
    fixes_trip,
    load_node_roads,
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
    g = get_graph()
    nodes = g.nodes
    adj = g.adj
    node_roads = load_node_roads()
    stops_raw = load_stops_raw(os.path.join(DATA_DIR, "stops.geojson"))
    counting = counting_for(stops_raw, "B")
    reset = build_reset(g, counting)
    gd = graph_with_reset(g, reset)

    candidates = [
        i for i, r in enumerate(node_roads)
        if r[0] in CANDIDATE_ROADS and not reset[i]
    ]
    print(f"Definition B: counting stops {len(counting)}, reset nodes {sum(reset)}")
    print(f"Candidates on primary/secondary/tertiary roads, not reset nodes: {len(candidates)}")

    trips = pick_trips(gd)
    print(f"Simulated trips 3-5 km straight-line (seed {SEED}): {len(trips)}")

    trip_paths = []
    stretch_list = []
    trips_with_stretch = set()
    for s, t in trips:
        f = router.fastest(s, t, gd)
        if f is None:
            continue
        path, cum = path_distances(f["path"], adj)
        trip_paths.append((path, cum))
        stretches = over_limit_stretches(path, cum, reset, GAP_LIMIT_M)
        for a, b, ia, ib in stretches:
            stretch_list.append((len(trip_paths) - 1, ia, ib))
            trips_with_stretch.add(len(trip_paths) - 1)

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
                s = cand_trips.get(cand)
                if s is None:
                    cand_trips[cand] = {tid}
                else:
                    s.add(tid)
    print(f"Candidates near an over-limit stretch: {len(cand_trips)}")

    fixed: dict[int, set[int]] = {}
    for cand, tids in cand_trips.items():
        fixed_set = {tid for tid in tids if fixes_trip(trip_paths[tid], cand, nodes, reset, GAP_LIMIT_M)}
        if fixed_set:
            fixed[cand] = fixed_set
    print(f"Candidates that fix at least one trip: {len(fixed)}")
    print(f"Elapsed so far: {time.perf_counter() - t_start:.1f} s")

    def pick(cands):
        best = None
        best_count = 0
        for c in sorted(cands):
            count = len(fixed.get(c, ()))
            if count > best_count:
                best = c
                best_count = count
        return best, best_count

    first, first_count = pick(fixed.keys())
    suggestions = []
    if first is not None:
        first_fixed = fixed[first]
        best_second = None
        best_union = 0
        for c in sorted(fixed.keys()):
            if c == first:
                continue
            union = len(first_fixed | fixed[c])
            if union > best_union:
                best_second = c
                best_union = union
        suggestions.append((first, first_count))
        if best_second is not None:
            suggestions.append((best_second, len(fixed[best_second])))

    out_suggestions = []
    for node, count in suggestions:
        n = nodes[node]
        out_suggestions.append(
            {
                "lat": round(n[0], 6),
                "lon": round(n[1], 6),
                "road_name": node_roads[node][1] or "Unnamed",
                "road_type": node_roads[node][0],
                "trips_fixed": count,
                "share_of_trips": round(count / len(trip_paths), 4),
            }
        )

    total_trips = len(trips)
    doc = {
        "definition": "B",
        "label": "mapped fuel station or pharmacy, hours not confirmed",
        "suggestions": out_suggestions,
        "trips_total": total_trips,
        "trips_routed": len(trip_paths),
        "trips_with_over_limit_stretch": len(trips_with_stretch),
        "over_limit_stretches": len(stretch_list),
        "L": int(GAP_LIMIT_M),
        "method": "300 simulated trips (seed 42), 3-5 km straight line, fastest routes, "
                  "definition B reset nodes, 1500 m limit",
    }
    out_path = os.path.join(DATA_DIR, "experiments", "rest_points_B_1500_short.json")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=2)

    print("\nTop rest-point suggestions:")
    if not out_suggestions:
        print("  none")
    for s in out_suggestions:
        print(f"  ({s['lat']:.4f}, {s['lon']:.4f})  {s['road_type']} {s['road_name']}  "
              f"fixes {s['trips_fixed']} of {total_trips} trips ({s['share_of_trips'] * 100:.1f}%)")
    print(f"\nWrote {out_path}")
    print(f"Total time: {time.perf_counter() - t_start:.1f} s")


if __name__ == "__main__":
    main()
