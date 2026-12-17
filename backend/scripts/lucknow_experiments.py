"""Step 7: Lucknow counts and two trips under definitions A, B and C.

Run:  .venv/Scripts/python backend/scripts/lucknow_experiments.py
Reads backend/data/lucknow/ (built by prepare_area.py --area lucknow).
"""

from __future__ import annotations

import gzip
import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh import router  # noqa: E402
from dhundh.graph import DATA_DIR, haversine_m, load_graph  # noqa: E402
from scripts.experiment_lib import (  # noqa: E402
    EXPERIMENT_LIMITS,
    counting_for,
    load_stops_raw,
)
from scripts.go_no_go import snap_point  # noqa: E402
from scripts.run_experiments import run_area  # noqa: E402

LUCKNOW_DIR = os.path.join(DATA_DIR, "lucknow")

# Hazratganj start; destinations near Charbagh, Gomti Nagar, Alambagh, Aminabad.
CANDIDATES = [
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Charbagh", "drop": (26.8312, 80.9233)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Alambagh", "drop": (26.8056, 80.9175)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Gomti Nagar (near Lohia Park)", "drop": (26.8567, 80.9850)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Gomti Nagar (near Patrakarpuram)", "drop": (26.8600, 80.9950)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Aminabad", "drop": (26.8470, 80.9180)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "University of Lucknow", "drop": (26.8675, 80.9420)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Mahanagar", "drop": (26.8760, 80.9270)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Daliganj", "drop": (26.8750, 80.9380)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Aliganj", "drop": (26.8900, 80.9450)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Gomti Nagar (Viraj Khand)", "drop": (26.8580, 80.9850)},
    {"pickup_name": "Hazratganj", "pickup": (26.8467, 80.9462),
     "drop_name": "Chowk", "drop": (26.8600, 80.9200)},
]


def bbox_area_km2(bbox):
    left, bottom, right, top = bbox
    width = haversine_m((bottom + top) / 2, left, (bottom + top) / 2, right)
    height = haversine_m(bottom, left, top, left)
    return width * height / 1e6


def main():
    graph_path = os.path.join(LUCKNOW_DIR, "graph.json.gz")
    g = load_graph(graph_path)
    with gzip.open(os.path.join(LUCKNOW_DIR, "node_road.json.gz"), "rt", encoding="utf-8") as fh:
        node_roads = json.load(fh)
    stops_raw = load_stops_raw(os.path.join(LUCKNOW_DIR, "stops.geojson"))

    h = sum(1 for s in stops_raw if s["type"] == "hospital")
    f24 = sum(1 for s in stops_raw if s["type"] == "fuel" and s["opening_hours"] == "24/7")
    p24 = sum(1 for s in stops_raw if s["type"] == "pharmacy" and s["opening_hours"] == "24/7")
    unknown = sum(1 for s in stops_raw if not (s["type"] == "hospital" or s["opening_hours"] == "24/7"))
    n_edges = sum(len(a) for a in g.adj)
    counting = counting_for(stops_raw, "A")
    from scripts.experiment_lib import build_reset
    reset = build_reset(g, counting)
    print("=== Lucknow (strict definition A) ===")
    print(f"  hospitals: {h}, 24/7 fuel: {f24}, 24/7 pharmacies: {p24}, "
          f"hours-unknown places: {unknown}")
    print(f"  counting stops: {len(counting)}, nodes: {len(g.nodes)}, edges: {n_edges}, "
          f"reset nodes: {sum(reset)}")
    print(f"  bbox: {g.bbox}")

    # Area density comparison (bbox area).
    delhi_bbox = (77.15, 28.54, 77.29, 28.68)
    delhi_stops = load_stops_raw(os.path.join(DATA_DIR, "stops.geojson"))
    delhi_counting = counting_for(delhi_stops, "A")
    la = bbox_area_km2(g.bbox)
    da = bbox_area_km2(delhi_bbox)
    print(f"  bbox area: Lucknow {la:.1f} km2, Delhi {da:.1f} km2")
    print(f"  counting stops per km2: Lucknow {len(counting) / la:.2f}, Delhi {len(delhi_counting) / da:.2f}")
    print(f"  all mapped places per km2: Lucknow {len(stops_raw) / la:.2f}, Delhi {len(delhi_stops) / da:.2f}")

    print("\n=== Candidate trips (straight-line 3-5 km) ===")
    chosen = []
    for cand in CANDIDATES:
        straight = haversine_m(*cand["pickup"], *cand["drop"])
        try:
            s_node, moved_s = snap_point(g, *cand["pickup"], node_roads)
            t_node, moved_t = snap_point(g, *cand["drop"], node_roads)
            f = router.fastest(s_node, t_node, g)
            road = f["length_m"] if f else None
            tmin = f["time_s"] / 60 if f else None
        except ValueError as err:
            print(f"  {cand['pickup_name']} -> {cand['drop_name']}: straight {straight:.0f} m; "
                  f"snap failed: {err}")
            continue
        ok = 3000.0 <= straight <= 5000.0 and f is not None
        print(f"  {cand['pickup_name']} -> {cand['drop_name']}: straight {straight:.0f} m, "
              f"road {road:.0f} m, {tmin:.1f} min"
              + (" [moved]" if (moved_s or moved_t) else "")
              + ("  => OK" if ok else "  => fails 3-5 km rule"))
        if ok:
            rec = dict(cand)
            rec["pickup"] = list(cand["pickup"])
            rec["drop"] = list(cand["drop"])
            rec["straight_line_m"] = round(straight, 1)
            rec["fastest_road_m"] = round(road, 1)
            rec["fastest_time_s"] = round(f["time_s"], 1)
            rec["pickup_node"] = s_node
            rec["drop_node"] = t_node
            chosen.append(rec)

    if len(chosen) < 2:
        raise SystemExit(f"Only {len(chosen)} Lucknow candidate trips fit 3-5 km straight line.")

    trips = []
    for i, rec in enumerate(chosen[:2], start=1):
        rec = dict(rec)
        rec["id"] = i
        trips.append(rec)

    with open(os.path.join(LUCKNOW_DIR, "trips.json"), "w", encoding="utf-8") as fh:
        json.dump({"trips": trips}, fh, indent=2)
    print("\nChosen trips:")
    for t in trips:
        print(f"  Trip {t['id']} {t['pickup_name']} -> {t['drop_name']}: "
              f"straight {t['straight_line_m']:.0f} m, fastest road {t['fastest_road_m']:.0f} m")

    exp_dir = os.path.join(LUCKNOW_DIR, "experiments")
    summary = run_area(LUCKNOW_DIR, trips, exp_dir)
    with open(os.path.join(exp_dir, "go_no_go_summary.json"), "w", encoding="utf-8") as fh:
        json.dump({"trips": [t["id"] for t in trips], "limits": EXPERIMENT_LIMITS,
                   "definitions": summary}, fh, indent=2)


if __name__ == "__main__":
    main()
