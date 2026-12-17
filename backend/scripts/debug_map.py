"""Step 2: map picture of the three existing fastest routes plus stop counts along them.

Run:  .venv/Scripts/python backend/scripts/debug_map.py
Writes backend/data/debug_trip_map.png
"""

from __future__ import annotations

import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from dhundh import router, score  # noqa: E402
from dhundh.graph import DATA_DIR, get_graph  # noqa: E402
from scripts.experiment_lib import load_stops_raw, stop_counts_within  # noqa: E402
from scripts.go_no_go import TRIPS, load_node_roads, snap_point  # noqa: E402


def main():
    g = get_graph()
    stops_path = os.path.join(DATA_DIR, "stops.geojson")
    raw_stops = load_stops_raw(stops_path)
    counting_stops = [s for s in raw_stops if s["counts"]]
    unknown_stops = [s for s in raw_stops if not s["counts"]]
    stop_index = score.StopIndex(counting_stops)
    node_roads = load_node_roads()

    fig, ax = plt.subplots(figsize=(11, 12), facecolor="#0e1116")
    ax.set_facecolor("#0e1116")

    ax.scatter([s["lon"] for s in unknown_stops], [s["lat"] for s in unknown_stops],
               s=10, c="#6b7280", label="hours-unknown place", zorder=1)
    ax.scatter([s["lon"] for s in counting_stops], [s["lat"] for s in counting_stops],
               s=18, c="#f59e0b", label="counting stop (definition A)", zorder=2)

    colors = ["#38bdf8", "#a78bfa", "#34d399"]
    for trip, color in zip(TRIPS, colors):
        s_node, _ = snap_point(g, *trip["pickup"], node_roads)
        t_node, _ = snap_point(g, *trip["drop"], node_roads)
        f = router.fastest(s_node, t_node, g)
        poly = router.path_polyline(f["path"], g)
        sc = score.longest_gap(poly, stop_index)

        lats = [p[0] for p in poly]
        lons = [p[1] for p in poly]
        ax.plot(lons, lats, color=color, linewidth=1.4, alpha=0.85,
                label=f"trip {trip['id']} fastest ({trip['pickup_name']} -> {trip['drop_name']})", zorder=3)

        # Largest gap section in red.
        samples = score.sample_polyline(poly)
        gap_pts = [(lat, lon) for lat, lon, d in samples
                   if sc["gap_start_m"] - 1e-6 <= d <= sc["gap_end_m"] + 1e-6]
        if gap_pts:
            ax.plot([p[1] for p in gap_pts], [p[0] for p in gap_pts],
                    color="#ef4444", linewidth=3.0, alpha=0.95,
                    label=f"trip {trip['id']} largest gap ({sc['longest_gap_m']:.0f} m)", zorder=4)

        # Reset nodes on the route as bright dots.
        reset_nodes = [v for v in f["path"] if g.reset[v]]
        ax.scatter([g.nodes[v][1] for v in reset_nodes], [g.nodes[v][0] for v in reset_nodes],
                   s=34, c="#fef08a", edgecolors="#ffffff", linewidths=0.4, zorder=5,
                   label=f"trip {trip['id']} reset nodes" if trip["id"] == 1 else None)

        counts = stop_counts_within(poly, counting_stops, radii=(100.0, 200.0, 300.0))
        print(f"\nTrip {trip['id']} ({trip['pickup_name']} -> {trip['drop_name']}), "
              f"fastest {f['length_m']:.0f} m, longest gap {sc['longest_gap_m']:.0f} m")
        print("  radius  hospital  fuel  pharmacy  total(counting)")
        for r in (100.0, 200.0, 300.0):
            c = counts[r]
            tot = sum(c.values())
            print(f"  {int(r):>4} m  {c['hospital']:>8}  {c['fuel']:>4}  {c['pharmacy']:>8}  {tot:>15}")
        # Also hours-unknown places, for context.
        unc = stop_counts_within(poly, unknown_stops, radii=(100.0, 200.0, 300.0))
        print("  hours-unknown places within 100/200/300 m: "
              + " / ".join(str(sum(unc[r].values())) for r in (100.0, 200.0, 300.0)))

    ax.set_title("Delhi test area: counting stops, hours-unknown places and the three fastest routes",
                 color="#e5e7eb", fontsize=12)
    ax.set_xlabel("longitude", color="#9ca3af")
    ax.set_ylabel("latitude", color="#9ca3af")
    ax.tick_params(colors="#9ca3af")
    for spine in ax.spines.values():
        spine.set_color("#374151")
    ax.grid(color="#1f2937", linewidth=0.5)
    ax.legend(facecolor="#111827", edgecolor="#374151", labelcolor="#e5e7eb",
              loc="upper right", fontsize=8)
    ax.set_aspect(1.0 / 0.893)  # cos(28.6 deg) correction for lat/lon
    fig.tight_layout()
    out_path = os.path.join(DATA_DIR, "debug_trip_map.png")
    fig.savefig(out_path, dpi=150, facecolor=fig.get_facecolor())
    print(f"\nWrote {out_path}")


if __name__ == "__main__":
    main()
