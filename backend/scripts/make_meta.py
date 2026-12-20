"""Write meta.json for each city in the shared city list (dhundh/cities.py).

Reads the city's graph (for bbox and snapping) and blindspot_summary.json, checks
that every preset snaps to a graph node within 300 m (drops any that does not and
says which), and writes backend/data/<city_dir>/meta.json.

Run:  .venv/Scripts/python backend/scripts/make_meta.py
"""

from __future__ import annotations

import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh.cities import CITIES as CITY_LIST  # noqa: E402
from dhundh.graph import DATA_DIR, MAX_SNAP_M, haversine_m, load_graph  # noqa: E402
from dhundh.router import LIMITS  # noqa: E402

DEFINITION_LABEL = "mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)"
MAX_TRIP_M = 8000

# Preset coordinates come from the repo's trip files:
#   Delhi: data/trips_short.json (Karol Bagh, Connaught Place, Paharganj, India Gate,
#          Lajpat Nagar, Hauz Khas) and scripts/citywide_timing.py (Rohini, Saket,
#          Mayur Vihar, Janakpuri, Civil Lines).
#   Lucknow: data/lucknow/trips.json (Hazratganj, Mahanagar, Gomti Nagar near Lohia
#          Park), scripts/lucknow_experiments.py (Charbagh, Alambagh, Aminabad,
#          University of Lucknow, Daliganj, Aliganj) and scripts/citywide_timing.py
#          (Amausi).
CITIES = {
    "delhi": {
        "dir": "delhi_full",
        "name": "Delhi",
        "presets": [
            ("Karol Bagh", 28.6514, 77.1907),
            ("Connaught Place", 28.6315, 77.2167),
            ("Paharganj", 28.6448, 77.2167),
            ("India Gate", 28.6129, 77.2295),
            ("Lajpat Nagar", 28.5677, 77.2433),
            ("Hauz Khas", 28.5494, 77.2001),
            ("Rohini", 28.7150, 77.1025),
            ("Saket", 28.5245, 77.2066),
            ("Mayur Vihar", 28.6096, 77.2929),
            ("Janakpuri", 28.6213, 77.0873),
        ],
        "default_trip": {"pickup": "Karol Bagh", "drop": "Connaught Place"},
    },
    "lucknow": {
        "dir": "lucknow_full",
        "name": "Lucknow",
        "presets": [
            ("Hazratganj", 26.8467, 80.9462),
            ("Mahanagar", 26.8760, 80.9270),
            ("Gomti Nagar (near Lohia Park)", 26.8567, 80.9850),
            ("Amausi", 26.7766, 80.8733),
            ("Charbagh", 26.8312, 80.9233),
            ("Alambagh", 26.8056, 80.9175),
            ("Aminabad", 26.8470, 80.9180),
            ("University of Lucknow", 26.8675, 80.9420),
            ("Daliganj", 26.8750, 80.9380),
            ("Aliganj", 26.8900, 80.9450),
        ],
        "default_trip": {"pickup": "Hazratganj", "drop": "Mahanagar"},
    },
    "navi_mumbai": {
        "dir": "navi_mumbai_full",
        "name": "Navi Mumbai",
        # Positions from OpenStreetMap (Nominatim), one per named area.
        "presets": [
            ("Panvel Station", 18.98917, 73.12122),
            ("Kharghar", 19.02577, 73.05918),
            ("Vashi", 19.06325, 72.99880),
            ("Nerul", 19.03359, 73.01816),
            ("CBD Belapur", 19.01902, 73.03906),
            ("Airoli", 19.15851, 72.99940),
            ("Ghansoli", 19.11638, 73.00699),
            ("Kamothe", 19.01643, 73.08066),
            ("Kalamboli", 19.03447, 73.11497),
            ("Ulwe", 18.97114, 73.01249),
        ],
        "default_trip": {"pickup": "Panvel Station", "drop": "Kalamboli"},
    },
}

# The presets and shared city list must name the same cities.
assert tuple(CITIES.keys()) == tuple(CITY_LIST.keys()), (tuple(CITIES.keys()), tuple(CITY_LIST.keys()))


def main():
    for city_id, cfg in CITIES.items():
        city_dir = os.path.join(DATA_DIR, cfg["dir"])
        g = load_graph(os.path.join(city_dir, "graph.json.gz"))
        bbox = list(g.bbox)
        left, bottom, right, top = bbox
        presets = []
        for name, lat, lon in cfg["presets"]:
            try:
                v = g.nearest_node(lat, lon, max_m=MAX_SNAP_M)
            except ValueError as exc:
                print(f"{city_id}: DROPPED preset {name!r}: {exc}")
                continue
            d = haversine_m(lat, lon, g.nodes[v][0], g.nodes[v][1])
            print(f"{city_id}: preset {name}: snaps to node {v}, {d:.0f} m away")
            presets.append({"name": name, "lat": lat, "lon": lon})
        names = {p["name"] for p in presets}
        for role, name in cfg["default_trip"].items():
            if name not in names:
                raise SystemExit(f"{city_id}: default_trip {role} {name!r} is not a preset")

        with open(os.path.join(city_dir, "blindspot_summary.json"), "r", encoding="utf-8") as fh:
            blindspot_summary = json.load(fh)

        meta = {
            "id": city_id,
            "name": cfg["name"],
            "bbox": bbox,
            "center": {"lat": round((bottom + top) / 2.0, 6), "lon": round((left + right) / 2.0, 6)},
            "definition_label": DEFINITION_LABEL,
            "limits_m": list(LIMITS),
            "presets": presets,
            "default_trip": cfg["default_trip"],
            "max_trip_m": MAX_TRIP_M,
            "blindspot_summary": blindspot_summary,
        }
        out_path = os.path.join(city_dir, "meta.json")
        with open(out_path, "w", encoding="utf-8") as fh:
            json.dump(meta, fh, indent=2)
        print(f"{city_id}: wrote {out_path} ({len(presets)} presets)")


if __name__ == "__main__":
    main()
