"""Step 3: verify and save the three short trips (3-5 km straight line, <= 7 km by road).

Run:  .venv/Scripts/python backend/scripts/make_short_trips.py
Writes backend/data/trips_short.json
"""

from __future__ import annotations

import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh import router  # noqa: E402
from dhundh.graph import DATA_DIR, get_graph, haversine_m  # noqa: E402
from scripts.go_no_go import load_node_roads, snap_point  # noqa: E402

CANDIDATES = [
    {"id": 1, "pickup_name": "Karol Bagh", "pickup": (28.6514, 77.1907),
     "drop_name": "Connaught Place", "drop": (28.6315, 77.2167)},
    {"id": 2, "pickup_name": "Paharganj", "pickup": (28.6448, 77.2167),
     "drop_name": "India Gate", "drop": (28.6129, 77.2295)},
    {"id": 3, "pickup_name": "Lajpat Nagar", "pickup": (28.5677, 77.2433),
     "drop_name": "Hauz Khas", "drop": (28.5494, 77.2001)},
]


def main():
    g = get_graph()
    node_roads = load_node_roads()
    out = []
    for trip in CANDIDATES:
        straight = haversine_m(*trip["pickup"], *trip["drop"])
        s_node, moved_s = snap_point(g, *trip["pickup"], node_roads)
        t_node, moved_t = snap_point(g, *trip["drop"], node_roads)
        f = router.fastest(s_node, t_node, g)
        road = f["length_m"] if f else None
        ok = 3000.0 <= straight <= 5000.0 and road is not None and road <= 7000.0
        print(f"Trip {trip['id']} {trip['pickup_name']} -> {trip['drop_name']}: "
              f"straight {straight:.0f} m, fastest road {road:.0f} m, "
              f"{f['time_s'] / 60:.1f} min, "
              f"nodes {s_node} -> {t_node}"
              + (" [moved]" if (moved_s or moved_t) else "")
              + f"  => {'OK' if ok else 'FAILS RULE'}")
        if not ok:
            raise SystemExit(f"Trip {trip['id']} fails the distance rule; replace it.")
        rec = dict(trip)
        rec["pickup"] = list(trip["pickup"])
        rec["drop"] = list(trip["drop"])
        rec["straight_line_m"] = round(straight, 1)
        rec["fastest_road_m"] = round(road, 1)
        rec["fastest_time_s"] = round(f["time_s"], 1)
        rec["pickup_node"] = s_node
        rec["drop_node"] = t_node
        out.append(rec)

    path = os.path.join(DATA_DIR, "trips_short.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"note": "Three short Delhi trips, straight line 3-5 km, fastest road route <= 7 km.",
                   "trips": out}, fh, indent=2)
    print(f"\nWrote {path}")


if __name__ == "__main__":
    main()
