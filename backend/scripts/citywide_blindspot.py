"""Step 5: city-scale blind-spot map tiles and summary.

Reads <city>/roads_blindspot_B.geojson.gz (whole OSM ways, ~10 m simplified,
5-decimal coordinates, dist_m = road distance to nearest counting stop under
definition B), splits it into tiles, writes gzipped GeoJSON tiles under
<city>/blindspot/ with index.json, and writes <city>/blindspot_summary.json.

Tiles larger than 1.5 MB gzipped are split further (up to two extra levels).

Run:  .venv/Scripts/python backend/scripts/citywide_blindspot.py --city delhi_full
      .venv/Scripts/python backend/scripts/citywide_blindspot.py --city lucknow_full
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import os
import sys

from shapely.geometry import box, shape

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh.cities import CITIES as SHARED_CITIES  # noqa: E402
from dhundh.graph import DATA_DIR, haversine_m  # noqa: E402

# city dir -> initial tile grid, from the one shared city list.
CITY_TILES = {cfg["dir"]: tuple(cfg["blindspot_tiles"]) for cfg in SHARED_CITIES.values()}
CITY_DIR_BY_ID = {cid: cfg["dir"] for cid, cfg in SHARED_CITIES.items()}
MAX_TILE_GZ_BYTES = int(1.5 * 1024 * 1024)
THRESHOLDS = (300, 800, 1500, 3000)


def line_length(coords):
    total = 0.0
    for i in range(len(coords) - 1):
        lon1, lat1 = coords[i][:2]
        lon2, lat2 = coords[i + 1][:2]
        total += haversine_m(lat1, lon1, lat2, lon2)
    return total


def geom_length(geom):
    if geom["type"] == "LineString":
        return line_length(geom["coordinates"])
    if geom["type"] == "MultiLineString":
        return sum(line_length(c) for c in geom["coordinates"])
    return 0.0


def midpoint_latlon(geom):
    """Point halfway along the geometry (by length), returns (lat, lon)."""
    lines = [geom["coordinates"]] if geom["type"] == "LineString" else geom["coordinates"]
    lens = [line_length(c) for c in lines]
    total = sum(lens)
    if total <= 0:
        c = lines[0][0]
        return c[1], c[0]
    target = total / 2.0
    for coords, length in zip(lines, lens):
        if target > length:
            target -= length
            continue
        acc = 0.0
        for i in range(len(coords) - 1):
            lon1, lat1 = coords[i][:2]
            lon2, lat2 = coords[i + 1][:2]
            seg = haversine_m(lat1, lon1, lat2, lon2)
            if seg <= 0:
                continue
            if acc + seg >= target:
                t = (target - acc) / seg
                return lat1 + (lat2 - lat1) * t, lon1 + (lon2 - lon1) * t
            acc += seg
        return coords[-1][1], coords[-1][0]
    c = lines[-1][-1]
    return c[1], c[0]


def round_coords(obj):
    if isinstance(obj, (list, tuple)) and obj and isinstance(obj[0], (int, float)):
        return [round(float(obj[0]), 5), round(float(obj[1]), 5)]
    return [round_coords(x) for x in obj]


def clip_feature(feat, tile_geom):
    shp = shape(feat["geometry"])
    if not shp.intersects(tile_geom):
        return None
    clipped = shp.intersection(tile_geom)
    if clipped.is_empty:
        return None
    parts = list(clipped.geoms) if clipped.geom_type.startswith("Multi") else [clipped]
    lines = []
    for p in parts:
        if p.geom_type == "LineString" and len(p.coords) >= 2:
            lines.append([[round(lon, 5), round(lat, 5)] for lon, lat in p.coords])
    if not lines:
        return None
    if len(lines) == 1:
        geom = {"type": "LineString", "coordinates": lines[0]}
    else:
        geom = {"type": "MultiLineString", "coordinates": lines}
    return {"type": "Feature", "geometry": geom, "properties": feat["properties"]}


def write_tile(bounds, feats, path, depth=0, tiles_out=None, prefix="tile"):
    left, bottom, right, top = bounds
    tile_geom = box(left, bottom, right, top)
    clipped = []
    for f in feats:
        c = clip_feature(f, tile_geom)
        if c is not None:
            clipped.append(c)
    doc = {"type": "FeatureCollection", "features": clipped}
    raw = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    gz = gzip.compress(raw, compresslevel=9)
    if len(gz) > MAX_TILE_GZ_BYTES and depth < 2:
        # Split this tile into four sub-tiles.
        mid_lon = (left + right) / 2.0
        mid_lat = (bottom + top) / 2.0
        subs = [
            (left, bottom, mid_lon, mid_lat, "sw"),
            (mid_lon, bottom, right, mid_lat, "se"),
            (left, mid_lat, mid_lon, top, "nw"),
            (mid_lon, mid_lat, right, top, "ne"),
        ]
        for l, b, r, t, tag in subs:
            write_tile((l, b, r, t), clipped, f"{prefix}_{tag}.geojson.gz",
                       depth=depth + 1, tiles_out=tiles_out, prefix=f"{prefix}_{tag}")
        return
    with open(path, "wb") as fh:
        fh.write(gz)
    tiles_out.append({
        "file": os.path.basename(path),
        "bounds": [left, bottom, right, top],
        "features": len(clipped),
        "raw_bytes": len(raw),
        "gzip_bytes": len(gz),
        "split_depth": depth,
    })
    print(f"  {os.path.basename(path)}: {len(clipped)} features, "
          f"{len(gz) / 1024:.0f} KB gzipped ({len(raw) / 1024:.0f} KB raw)", flush=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Blind-spot tiles and summary for a city.")
    parser.add_argument("--city", default="delhi_full", choices=sorted(CITY_TILES))
    args = parser.parse_args(argv)
    city = args.city
    city_dir = os.path.join(DATA_DIR, city)
    src = os.path.join(city_dir, "roads_blindspot_B.geojson.gz")
    with gzip.open(src, "rt", encoding="utf-8") as fh:
        doc = json.load(fh)
    feats = doc["features"]
    print(f"{city}: {len(feats)} whole-way features from {os.path.basename(src)}", flush=True)

    # ---- summary
    total_len = 0.0
    within_len = {t: 0.0 for t in THRESHOLDS}
    no_stop_3km = []
    for f in feats:
        length = geom_length(f["geometry"])
        total_len += length
        dist = f["properties"].get("dist_m", -1.0)
        for t in THRESHOLDS:
            if 0 <= dist <= t:
                within_len[t] += length
        if dist < 0 or dist > 3000:
            lat, lon = midpoint_latlon(f["geometry"])
            no_stop_3km.append({
                "name": f["properties"].get("name", "") or "Unnamed",
                "highway": f["properties"].get("highway", ""),
                "length_m": round(length, 1),
                "dist_m": dist,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
            })
    no_stop_3km.sort(key=lambda r: -r["length_m"])
    share = {str(t): (within_len[t] / total_len if total_len > 0 else 0.0) for t in THRESHOLDS}
    summary = {
        "city": city,
        "definition": "B",
        "label": "mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)",
        "total_road_length_m": round(total_len, 1),
        "share_within_m": {k: round(v, 4) for k, v in share.items()},
        "roads_with_no_counting_stop_within_3km": len(no_stop_3km),
        "longest_roads_no_stop_within_3km": no_stop_3km[:10],
    }
    sum_path = os.path.join(city_dir, "blindspot_summary.json")
    with open(sum_path, "w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=2)

    print(f"Total road length: {total_len / 1000:.1f} km")
    for t in THRESHOLDS:
        print(f"  share of road length within {t} m of a counting stop: {share[str(t)] * 100:.1f}%")
    print(f"  roads with no counting stop within 3 km: {len(no_stop_3km)}")
    print("  10 longest roads with no counting stop within 3 km:")
    for r in no_stop_3km[:10]:
        print(f"    {r['name']} ({r['highway']}): {r['length_m'] / 1000:.2f} km at "
              f"({r['lat']:.5f}, {r['lon']:.5f})")

    # ---- tiles
    cols, rows = CITY_TILES[city]
    bbox = None
    # Use the graph meta bbox for the tile grid.
    graph_path = os.path.join(city_dir, "graph.json.gz")
    with gzip.open(graph_path, "rt", encoding="utf-8") as fh:
        meta_head = fh.read(4096)
    import re
    m = re.search(r'"bbox":\[([^\]]+)\]', meta_head)
    bbox = tuple(float(x) for x in m.group(1).split(",")) if m else None
    if bbox is None:
        lons = [c[0] for f in feats for c in (f["geometry"]["coordinates"] if f["geometry"]["type"] == "LineString" else [p for part in f["geometry"]["coordinates"] for p in part])]
        lats = [c[1] for f in feats for c in (f["geometry"]["coordinates"] if f["geometry"]["type"] == "LineString" else [p for part in f["geometry"]["coordinates"] for p in part])]
        bbox = (min(lons), min(lats), max(lons), max(lats))
    left, bottom, right, top = bbox
    w = (right - left) / cols
    h = (top - bottom) / rows
    out_dir = os.path.join(city_dir, "blindspot")
    os.makedirs(out_dir, exist_ok=True)
    for name in os.listdir(out_dir):
        if name.endswith(".geojson.gz") or name == "index.json":
            os.remove(os.path.join(out_dir, name))
    tiles_out = []
    print(f"Writing {cols}x{rows} tiles to {out_dir} ...", flush=True)
    for r in range(rows):
        for c in range(cols):
            b = (round(left + c * w, 6), round(bottom + r * h, 6),
                 round(left + (c + 1) * w, 6), round(bottom + (r + 1) * h, 6))
            fname = f"tile_r{r}_c{c}.geojson.gz"
            write_tile(b, feats, os.path.join(out_dir, fname),
                       tiles_out=tiles_out, prefix=f"tile_r{r}_c{c}")
    index = {
        "city": city,
        "grid": [cols, rows],
        "bbox": [left, bottom, right, top],
        "definition": "B",
        "tiles": tiles_out,
    }
    idx_path = os.path.join(out_dir, "index.json")
    with open(idx_path, "w", encoding="utf-8") as fh:
        json.dump(index, fh, indent=2)
    total_gz = sum(t["gzip_bytes"] for t in tiles_out)
    largest = max(tiles_out, key=lambda t: t["gzip_bytes"])
    print(f"Tiles: {len(tiles_out)}, total gzipped {total_gz / (1024 * 1024):.2f} MB; "
          f"largest {largest['file']} {largest['gzip_bytes'] / 1024:.0f} KB gzipped")
    summary["tiles"] = {
        "count": len(tiles_out),
        "total_gzip_bytes": total_gz,
        "largest_file": largest["file"],
        "largest_gzip_bytes": largest["gzip_bytes"],
    }
    with open(sum_path, "w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=2)
    print(f"Wrote {sum_path} and {idx_path}")


if __name__ == "__main__":
    main()
