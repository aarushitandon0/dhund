"""Step 7: city_overview.png for each whole city (for us to look at, not the website).

Dark background, faint roads, counting stops under definition B in amber,
roads farther than 1500 m from a counting stop in red.

Run:  .venv/Scripts/python backend/scripts/citywide_overview.py
"""

from __future__ import annotations

import gzip
import json
import math
import os
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.collections import LineCollection  # noqa: E402

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)
from dhundh.cities import CITIES as SHARED_CITIES  # noqa: E402,E402

DATA_DIR = os.path.join(BACKEND_DIR, "data")
CITIES = {cfg["dir"]: cfg["bbox"] for cfg in SHARED_CITIES.values()}


def main():
    for city, bbox in CITIES.items():
        city_dir = os.path.join(DATA_DIR, city)
        with gzip.open(os.path.join(city_dir, "roads_blindspot_B.geojson.gz"), "rt", encoding="utf-8") as fh:
            doc = json.load(fh)
        faint, red = [], []
        for f in doc["features"]:
            geom = f["geometry"]
            dist = f["properties"].get("dist_m", -1.0)
            lines = [geom["coordinates"]] if geom["type"] == "LineString" else geom["coordinates"]
            target = red if (dist < 0 or dist > 1500) else faint
            for line in lines:
                target.append([(lon, lat) for lon, lat in line])

        with open(os.path.join(city_dir, "stops.geojson"), "r", encoding="utf-8") as fh:
            stops_doc = json.load(fh)
        sx, sy = [], []
        for f in stops_doc["features"]:
            if f["properties"].get("counts"):
                lon, lat = f["geometry"]["coordinates"][:2]
                sx.append(lon)
                sy.append(lat)

        lat_mid = (bbox[1] + bbox[3]) / 2.0
        aspect = 1.0 / math.cos(math.radians(lat_mid))
        fig, ax = plt.subplots(figsize=(10, 10 * (bbox[3] - bbox[1]) * aspect / (bbox[2] - bbox[0])))
        fig.patch.set_facecolor("#0b0d12")
        ax.set_facecolor("#0b0d12")
        if faint:
            ax.add_collection(LineCollection(faint, colors="#3a3f4a", linewidths=0.25, alpha=0.8))
        if red:
            ax.add_collection(LineCollection(red, colors="#e03131", linewidths=0.5, alpha=0.95))
        ax.scatter(sx, sy, s=2.5, c="#ffb000", linewidths=0, zorder=5)
        ax.set_xlim(bbox[0], bbox[2])
        ax.set_ylim(bbox[1], bbox[3])
        ax.set_aspect(aspect)
        ax.set_xticks([])
        ax.set_yticks([])
        for spine in ax.spines.values():
            spine.set_visible(False)
        out_path = os.path.join(city_dir, "city_overview.png")
        fig.savefig(out_path, dpi=150, facecolor=fig.get_facecolor(), bbox_inches="tight", pad_inches=0.05)
        plt.close(fig)
        print(f"{city}: {len(faint)} faint lines, {len(red)} red lines, {len(sx)} counting stops -> {out_path}")


if __name__ == "__main__":
    main()
