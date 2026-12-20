"""The one shared list of cities Dhundh covers.

Every backend script, the Lambda handler, the data pipeline and the tests read
this list. Adding a city means adding it here and in make_meta.py (presets),
then running the same pipeline: prepare_citywide.py -> citywide_blindspot.py
-> make_meta.py -> build_place_index.py -> upload_data.py.

Standard library only (dhundh/ stays importable without third-party packages).
"""

from __future__ import annotations

# bbox is (west, south, east, north) = (min_lon, min_lat, max_lon, max_lat).
# tiles/overlap are for prepare_citywide.py (whole-city OSM download).
# blindspot_tiles is the initial grid for citywide_blindspot.py (tiles over
# 1.5 MB gzipped are split further automatically).
# condition_station / condition_name are the nearest airport that publishes
# METAR reports; condition_name is shown in the app, including the distance.
CITIES = {
    "delhi": {
        "id": "delhi",
        "dir": "delhi_full",
        "name": "Delhi",
        "bbox": (76.84, 28.40, 77.35, 28.88),
        "tiles": (2, 2),
        "overlap": 0.005,
        "blindspot_tiles": (4, 4),
        "condition_station": "VIDP",
        "condition_name": "Delhi airport (Palam)",
    },
    "lucknow": {
        "id": "lucknow",
        "dir": "lucknow_full",
        "name": "Lucknow",
        "bbox": (80.82, 26.74, 81.08, 26.98),
        "tiles": (1, 2),
        "overlap": 0.005,
        "blindspot_tiles": (2, 2),
        "condition_station": "VILK",
        "condition_name": "Lucknow airport",
    },
    # Navi Mumbai including Panvel. The box comes from the real positions of
    # Airoli, Ghansoli, Kopar Khairane, Vashi, Sanpada, Nerul, Seawoods, CBD
    # Belapur, Kharghar, Kamothe, Kalamboli, New Panvel, Panvel and Ulwe
    # (lon 72.9988-73.1237, lat 18.9711-19.1585) with about 2.5 km margin.
    # It deliberately stops at the creek and does not cover the rest of Mumbai.
    # VABB (Mumbai CSMIA) is the nearest airport that publishes METAR; the
    # distance is from the middle of this box.
    "navi_mumbai": {
        "id": "navi_mumbai",
        "dir": "navi_mumbai_full",
        "name": "Navi Mumbai",
        "bbox": (72.97, 18.945, 73.15, 19.185),
        "tiles": (2, 2),
        "overlap": 0.005,
        "blindspot_tiles": (2, 2),
        "condition_station": "VABB",
        "condition_name": "Mumbai airport (CSMIA), about 20 km away",
    },
}

CITY_IDS = tuple(CITIES.keys())
LOCAL_CITY_DIRS = {cid: cfg["dir"] for cid, cfg in CITIES.items()}
CONDITION_CITIES = {
    cid: (cfg["condition_station"], cfg["condition_name"]) for cid, cfg in CITIES.items()
}
