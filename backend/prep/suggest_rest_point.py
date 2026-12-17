"""Suggest up to two new rider rest points from simulated trips (precomputed).

Run:  .venv/Scripts/python backend/prep/suggest_rest_point.py
Writes backend/data/rest_points.json

Method: pick 300 simulated trips (fixed seed) between graph nodes 3-6 km apart,
take each trip's fastest path, find the stretches where it goes more than 800 m
without a reset node, and find the candidate nodes (on primary, secondary or
tertiary roads, not already reset nodes) that would fix the most trips if a
stop were added there.
"""

from __future__ import annotations

import gzip
import json
import math
import os
import random
import sys
import time

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh import router, score  # noqa: E402
from dhundh.graph import DATA_DIR, get_graph, haversine_m  # noqa: E402

SEED = 42
N_TRIPS = 300
MIN_TRIP_M = 3000.0
MAX_TRIP_M = 6000.0
GAP_LIMIT_M = 800.0
CANDIDATE_RADIUS_M = 100.0
CANDIDATE_ROADS = ("primary", "secondary", "tertiary")
CELL_DEG = 0.002  # about 190-220 m, larger than CANDIDATE_RADIUS_M


def load_node_roads():
    path = os.path.join(DATA_DIR, "node_road.json.gz")
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return json.load(f)


def pick_trips(g, n=N_TRIPS, seed=SEED):
    rng = random.Random(seed)
    nodes = g.nodes
    total = len(nodes)
    trips = []
    seen = set()
    attempts = 0
    while len(trips) < n and attempts < n * 200:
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


def path_distances(path, adj):
    """Cumulative distance along a node path. Returns (node list, cum distances, edge lengths)."""
    cum = [0.0]
    for u, v in zip(path, path[1:]):
        length = min(e[1] for e in adj[u] if e[0] == v)
        cum.append(cum[-1] + length)
    return path, cum


def over_limit_stretches(path, cum, reset, limit):
    """Return list of (start_pos, end_pos, start_i, end_i) stretches longer than limit."""
    # Positions along the path where the gap resets: the start, every reset node.
    stops = [0.0]
    for i in range(1, len(path)):
        if reset[path[i]]:
            stops.append(cum[i])
    stops.append(cum[-1])
    out = []
    for a, b in zip(stops, stops[1:]):
        if b - a > limit:
            # find node indexes for a and b
            ia = max(i for i, c in enumerate(cum) if c <= a + 1e-6)
            ib = min(i for i, c in enumerate(cum) if c >= b - 1e-6)
            out.append((a, b, ia, ib))
    return out


def build_candidate_grid(candidates, nodes):
    grid = {}
    for idx in candidates:
        lat, lon = nodes[idx][0], nodes[idx][1]
        key = (int(math.floor(lat / CELL_DEG)), int(math.floor(lon / CELL_DEG)))
        grid.setdefault(key, []).append(idx)
    return grid


def candidates_near(grid, nodes, lat, lon, radius=CANDIDATE_RADIUS_M):
    cy = int(math.floor(lat / CELL_DEG))
    cx = int(math.floor(lon / CELL_DEG))
    out = []
    for gy in (cy - 1, cy, cy + 1):
        for gx in (cx - 1, cx, cx + 1):
            for idx in grid.get((gy, gx), ()):
                n = nodes[idx]
                if haversine_m(lat, lon, n[0], n[1]) <= radius:
                    out.append(idx)
    return out


def fixes_trip(trip, cand, nodes, reset, limit):
    """True if adding a stop at cand makes the trip's fastest path meet the limit."""
    path, cum = trip
    last = 0.0
    clat, clon = nodes[cand][0], nodes[cand][1]
    for i in range(1, len(path)):
        v = path[i]
        n = nodes[v]
        if reset[v] or haversine_m(n[0], n[1], clat, clon) <= CANDIDATE_RADIUS_M:
            if cum[i] - last > limit:
                return False
            last = cum[i]
    return cum[-1] - last <= limit


def main():
    t_start = time.perf_counter()
    g = get_graph()
    nodes = g.nodes
    reset = g.reset
    adj = g.adj
    node_roads = load_node_roads()

    candidates = [
        i for i, r in enumerate(node_roads)
        if r[0] in CANDIDATE_ROADS and not reset[i]
    ]
    print(f"Candidates on primary/secondary/tertiary roads, not reset nodes: {len(candidates)}")

    trips = pick_trips(g)
    print(f"Simulated trips: {len(trips)}")

    # Fastest paths and over-limit stretches.
    trip_paths = []
    stretch_list = []  # (trip_id, start_i, end_i)
    trips_with_stretch = set()
    for tid, (s, t) in enumerate(trips):
        f = router.fastest(s, t, g)
        if f is None:
            continue
        path, cum = path_distances(f["path"], adj)
        trip_paths.append((path, cum))
        stretches = over_limit_stretches(path, cum, reset, GAP_LIMIT_M)
        for a, b, ia, ib in stretches:
            stretch_list.append((len(trip_paths) - 1, ia, ib))
            trips_with_stretch.add(len(trip_paths) - 1)

    print(f"Trips with an over-800 m stretch on the fastest path: {len(trips_with_stretch)}")
    print(f"Over-limit stretches: {len(stretch_list)}")

    grid = build_candidate_grid(candidates, nodes)

    # Node-to-trips index: candidate -> set of trip ids with a stretch within 100 m.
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

    # Test each candidate only on the trips it is near.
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
    if first is None:
        suggestions = []
    else:
        first_fixed = fixed[first]
        # Second: with the first added, count trips fixed by either one.
        best_second = None
        best_union = 0
        for c in sorted(fixed.keys()):
            if c == first:
                continue
            union = len(first_fixed | fixed[c])
            if union > best_union:
                best_second = c
                best_union = union
        suggestions = [(first, first_count)]
        if best_second is not None:
            suggestions.append((best_second, len(fixed[best_second])))

    out_suggestions = []
    for node, count in suggestions:
        n = nodes[node]
        name = node_roads[node][1] or "Unnamed"
        out_suggestions.append(
            {
                "lat": round(n[0], 6),
                "lon": round(n[1], 6),
                "road_name": name,
                "trips_fixed": count,
            }
        )

    doc = {
        "suggestions": out_suggestions,
        "trips_total": len(trips),
        "L": int(GAP_LIMIT_M),
        "method": "300 simulated trips, fastest routes, 800 m limit",
    }
    path = os.path.join(DATA_DIR, "rest_points.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=2)

    print("\nTop rest-point suggestions:")
    for s in out_suggestions:
        print(f"  ({s['lat']:.4f}, {s['lon']:.4f})  {s['road_name']}  fixes {s['trips_fixed']} trips")
    print(f"\nWrote {path}")
    print(f"Total time: {time.perf_counter() - t_start:.1f} s")


if __name__ == "__main__":
    main()
