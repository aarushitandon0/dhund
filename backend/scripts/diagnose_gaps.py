"""Step 1: sanity-check the gap code on the three existing trips (fastest routes only).

Run:  .venv/Scripts/python backend/scripts/diagnose_gaps.py
Prints, for each trip, every node on the fastest route with cumulative metres,
reset flag and distance since the last reset node, then hand-checks the largest gap.
"""

from __future__ import annotations

import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh import router, score  # noqa: E402
from dhundh.graph import get_graph, haversine_m  # noqa: E402
from scripts.go_no_go import TRIPS, load_node_roads, snap_point  # noqa: E402


def edge_length(g, u, v):
    return min(e[1] for e in g.adj[u] if e[0] == v)


def main():
    g = get_graph()
    stops = score.load_stops()
    stop_index = score.StopIndex(stops)
    node_roads = load_node_roads()

    for trip in TRIPS:
        print(f"\n================ Trip {trip['id']}: {trip['pickup_name']} -> {trip['drop_name']} ================")
        s_node, _ = snap_point(g, *trip["pickup"], node_roads)
        t_node, _ = snap_point(g, *trip["drop"], node_roads)
        f = router.fastest(s_node, t_node, g)
        path = f["path"]
        poly = router.path_polyline(path, g)
        sc = score.longest_gap(poly, stop_index)

        print(f"fastest: {f['time_s'] / 60:.1f} min, {f['length_m']:.1f} m, "
              f"longest gap {sc['longest_gap_m']:.1f} m "
              f"({sc['gap_start_m']:.1f} -> {sc['gap_end_m']:.1f} m)")
        print(f"gap start {sc['gap_start'][0]:.6f},{sc['gap_start'][1]:.6f}  "
              f"gap end {sc['gap_end'][0]:.6f},{sc['gap_end'][1]:.6f}")

        # Every reset node on the route.
        reset_positions = []
        cum = 0.0
        since_reset = 0.0
        largest_reset_gap = (0.0, None, None, None, None)
        last_reset_pos = (0.0, s_node, g.latlon(s_node))
        rows = []
        for i, v in enumerate(path):
            if i > 0:
                ln = edge_length(g, path[i - 1], v)
                cum += ln
                since_reset += ln
            is_reset = g.reset[v]
            rows.append((i, cum, v, g.latlon(v), is_reset, since_reset))
            if is_reset and i > 0:
                reset_positions.append((i, cum, v, g.latlon(v), since_reset))
                if since_reset > largest_reset_gap[0]:
                    largest_reset_gap = (since_reset, last_reset_pos, (cum, v, g.latlon(v)), None, None)
                since_reset = 0.0
                last_reset_pos = (cum, v, g.latlon(v))

        print("\n  order  cum_m      node    lat,lon             reset  since_reset_m")
        print("  -----  ---------  ------  ------------------  -----  -------------")
        for i, c, v, (lat, lon), is_reset, sr in rows:
            print(f"  {i:>5}  {c:>9.1f}  {v:>6}  {lat:.6f},{lon:.6f}  {'YES' if is_reset else 'no ':>5}  {sr:>13.1f}")

        print(f"\n  Reset nodes on route (excluding origin): {len(reset_positions)}")
        for i, c, v, (lat, lon), sr in reset_positions:
            print(f"    order {i:>4}  cum {c:>8.1f} m  node {v:>6}  ({lat:.6f},{lon:.6f})  gap before {sr:.1f} m")

        # Hand-check the largest gap reported by the scorer.
        a = sc["gap_start"]
        b = sc["gap_end"]
        straight = haversine_m(a[0], a[1], b[0], b[1])
        print(f"\n  Hand-check largest scorer gap:")
        print(f"    start ({a[0]:.6f}, {a[1]:.6f})  end ({b[0]:.6f}, {b[1]:.6f})")
        print(f"    straight-line distance = {straight:.1f} m")
        print(f"    reported gap           = {sc['longest_gap_m']:.1f} m")
        print(f"    straight-line >= reported gap? {'YES' if straight >= sc['longest_gap_m'] - 1e-6 else 'NO'}")

        # What stops are near the route at all?
        near_counts = {100: set(), 200: set(), 300: set()}
        for lat, lon, _d in score.sample_polyline(poly):
            for r in near_counts:
                near_counts[r].update(stop_index.near_ids(lat, lon, radius=r))
        print("  counting stops within 100/200/300 m of route: "
              f"{len(near_counts[100])} / {len(near_counts[200])} / {len(near_counts[300])}")

        # Check the origin and destination: is there a counting stop within 100 m?
        for label, node in (("origin", s_node), ("destination", t_node)):
            lat, lon = g.latlon(node)
            ids = stop_index.near_ids(lat, lon, radius=100.0)
            nearest = min(
                ((haversine_m(lat, lon, s["lat"], s["lon"]), s) for s in stops if s["counts"]),
                key=lambda x: x[0],
            )
            print(f"  {label} node {node} ({lat:.6f},{lon:.6f}): {len(ids)} counting stops within 100 m; "
                  f"nearest counting stop {nearest[0]:.1f} m ({nearest[1]['type']} {nearest[1]['name']})")


if __name__ == "__main__":
    main()
