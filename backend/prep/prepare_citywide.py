"""Prepare whole-city Dhundh map data (every city in dhundh/cities.py) in tiles.

Downloads the OpenStreetMap drive network and amenities tile by tile (with a
small overlap), merges the tiles, drops duplicate nodes and edges, then applies
the same settings as prepare_area.py: no motorways, largest strongly connected
component, two-wheeler speeds, 50 m densifying.

Writes into backend/data/<city>/: graph.json.gz, stops.geojson,
node_road.json.gz, reset_A.json, reset_B.json, reset_C.json,
roads_blindspot_B.geojson.gz and LICENSE-DATA.md.

Run:  .venv/Scripts/python backend/prep/prepare_citywide.py --city delhi
      .venv/Scripts/python backend/prep/prepare_citywide.py --city lucknow
      .venv/Scripts/python backend/prep/prepare_citywide.py --city navi_mumbai

Downloads are polite: one tile at a time, a pause between requests, a named
User-Agent, and one retry per tile.
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

import networkx as nx
import osmnx as ox
from pyproj import Transformer
from shapely.geometry import LineString
from shapely.ops import unary_union

import prepare_area as pa

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
from dhundh.cities import CITIES as SHARED_CITIES  # noqa: E402

DATA_DIR = BACKEND_DIR / "data"

# Whole-city boxes, (left, bottom, right, top) = (west, south, east, north),
# all from the one shared city list in backend/dhundh/cities.py.
CITIES = {
    cid: {
        "bbox": cfg["bbox"],
        "cols": cfg["tiles"][0],
        "rows": cfg["tiles"][1],
        "overlap": cfg["overlap"],
        "name": cfg["name"],
        "dir": cfg["dir"],
    }
    for cid, cfg in SHARED_CITIES.items()
}

USER_AGENT = "DhundhPlaceIndex/1.0 (fog-stop route planner; place search index; contact: aarushitandon15@gmail.com)"
REQUEST_PAUSE_S = 4.0
# Overpass mirrors tried in order. maps.mail.ru answers when overpass-api.de is busy;
# the same user agent and form-encoded POST as build_place_index.py are used.
OVERPASS_ENDPOINTS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
OVERPASS_TIMEOUT_S = 180

_EARTH_R = 6371008.8


def haversine_m(lat1, lon1, lat2, lon2):
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * _EARTH_R * math.asin(min(1.0, math.sqrt(a)))


LABEL_A = "strict: hospital, or fuel/pharmacy with opening_hours == '24/7'"
LABEL_B = "mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)"
LABEL_C = "fuel and hospital only, any hours (ignores pharmacies)"


def tile_boxes(bbox, cols, rows, overlap):
    left, bottom, right, top = bbox
    w = (right - left) / cols
    h = (top - bottom) / rows
    boxes = []
    for r in range(rows):
        for c in range(cols):
            l = max(left, left + c * w - overlap)
            b = max(bottom, bottom + r * h - overlap)
            rr = min(right, left + (c + 1) * w + overlap)
            tt = min(top, bottom + (r + 1) * h + overlap)
            boxes.append((round(l, 6), round(b, 6), round(rr, 6), round(tt, 6)))
    return boxes


def polite_overpass_request(data):
    """Form-encoded Overpass POST with fallback mirrors (osmnx's own GET gets 403)."""
    query = data.get("data") if isinstance(data, dict) else None
    if not query:
        raise ValueError("overpass request needs a data query")
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_err = None
    for endpoint in OVERPASS_ENDPOINTS:
        for attempt in (1, 2):
            t0 = time.perf_counter()
            try:
                req = urllib.request.Request(
                    endpoint,
                    data=body,
                    method="POST",
                    headers={
                        "User-Agent": USER_AGENT,
                        "Content-Type": "application/x-www-form-urlencoded",
                        "Accept": "application/json",
                    },
                )
                with urllib.request.urlopen(req, timeout=OVERPASS_TIMEOUT_S) as res:
                    raw = res.read()
                obj = json.loads(raw)
                if "elements" not in obj:
                    raise RuntimeError(f"unexpected reply keys: {list(obj)[:5]}")
                print(f"    overpass {endpoint.split('/')[2]}: {len(obj['elements'])} elements in "
                      f"{time.perf_counter() - t0:.1f} s", flush=True)
                return obj
            except Exception as exc:  # noqa: BLE001 - try the next mirror
                last_err = exc
                print(f"    overpass {endpoint.split('/')[2]} attempt {attempt} failed: "
                      f"{type(exc).__name__}: {str(exc)[:160]}", flush=True)
                time.sleep(REQUEST_PAUSE_S * attempt)
    raise last_err


def download_tile(bbox, what):
    """Download one tile, retrying once. Returns (result, seconds, error)."""
    last_err = None
    for attempt in (1, 2):
        if attempt == 2:
            time.sleep(REQUEST_PAUSE_S * 2)
        t0 = time.perf_counter()
        try:
            if what == "roads":
                res = ox.graph_from_bbox(bbox, network_type="drive", simplify=True)
            else:
                res = ox.features_from_bbox(bbox, tags={"amenity": ["hospital", "fuel", "pharmacy"]})
            return res, time.perf_counter() - t0, None
        except Exception as exc:  # noqa: BLE001 - report the tile failure
            last_err = exc
            print(f"    tile {bbox} ({what}) attempt {attempt} failed: "
                  f"{type(exc).__name__}: {str(exc)[:200]}", flush=True)
    return None, 0.0, last_err


def rows_to_stops(gdf):
    stops = []
    for (element, osm_id), row in gdf.iterrows():
        geom = row.geometry
        if geom is None or geom.is_empty:
            continue
        if geom.geom_type != "Point":
            c = geom.centroid
            lat, lon = float(c.y), float(c.x)
        else:
            lat, lon = float(geom.y), float(geom.x)
        amenity = pa.first_tag(row.get("amenity"))
        if isinstance(amenity, (list, tuple)):
            amenity = amenity[0] if amenity else None
        if amenity not in ("hospital", "fuel", "pharmacy"):
            continue
        name = row.get("name")
        if name is None or (isinstance(name, float) and math.isnan(name)) or str(name).strip() == "":
            name = "Unnamed"
        hours = row.get("opening_hours")
        if hours is None or (isinstance(hours, float) and math.isnan(hours)):
            hours = ""
        hours = str(hours).strip()
        stops.append(
            {
                "id": f"{element}/{osm_id}",
                "name": str(name),
                "type": amenity,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "opening_hours": hours,
            }
        )
    return stops


def merge_graphs(graphs):
    """Merge tile graphs and drop duplicate edges (same u, v and OSM id)."""
    G = nx.compose_all(graphs)
    seen = {}
    drop = []
    for u, v, k, data in G.edges(keys=True, data=True):
        osmid = data.get("osmid")
        if isinstance(osmid, list):
            osmid = tuple(osmid)
        key = (u, v, osmid)
        if key in seen:
            drop.append((u, v, k))
        else:
            seen[key] = (u, v, k)
    for e in drop:
        G.remove_edge(*e)
    print(f"  merged: {len(G.nodes)} nodes, {len(G.edges)} edges "
          f"({len(drop)} duplicate edges dropped)", flush=True)
    return G


def counting_flags(stop):
    typ = stop["type"]
    hours = (stop.get("opening_hours") or "").strip()
    a = typ == "hospital" or (typ in ("fuel", "pharmacy") and hours == "24/7")
    b = typ == "hospital" or (typ in ("fuel", "pharmacy") and hours in ("", "24/7"))
    c = typ in ("hospital", "fuel")
    return a, b, c


def write_reset_file(path, definition, label, counting, reset):
    doc = {
        "definition": definition,
        "label": label,
        "counting_stops": len(counting),
        "counting_by_type": {
            t: sum(1 for s in counting if s["type"] == t)
            for t in ("hospital", "fuel", "pharmacy")
        },
        "reset_node_count": sum(reset),
        "reset_nodes": [i for i, r in enumerate(reset) if r],
    }
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, separators=(",", ":"))
    return path


def build_blindspot_features(orig_edges, dist_b, to_ll):
    """Whole OSM ways, simplified to about 10 m, 5-decimal coords, with dist_m."""
    groups = {}
    for e in orig_edges:
        if len(e["pts"]) >= 2:
            groups.setdefault((e["osmid"], e["highway"], e["name"]), []).append(e)

    def to_ll_coords(coords_xy):
        out = []
        for x, y in coords_xy:
            lon, lat = to_ll.transform(x, y)
            out.append([round(lon, 5), round(lat, 5)])
        return out

    features = []
    for (_osmid, hw, name), edges in groups.items():
        lines = [LineString(e["pts"]) for e in edges if LineString_len(e) > 0]
        if not lines:
            continue
        merged = unary_union(lines).simplify(pa.SIMPLIFY_M, preserve_topology=False)
        if merged.is_empty:
            continue
        parts = list(merged.geoms) if merged.geom_type.startswith("Multi") else [merged]
        parts = [p for p in parts if p.geom_type == "LineString" and len(p.coords) >= 2]
        if not parts:
            continue
        dist_m = max(dist_b[n] for e in edges for n in e["nodes"])
        if not math.isfinite(dist_m):
            dist_m = -1.0
        props = {"dist_m": round(dist_m, 1), "highway": hw}
        if name:
            props["name"] = name
        if len(parts) == 1:
            geom = {"type": "LineString", "coordinates": to_ll_coords(parts[0].coords)}
        else:
            geom = {"type": "MultiLineString",
                    "coordinates": [to_ll_coords(p.coords) for p in parts]}
        features.append({"type": "Feature", "geometry": geom, "properties": props})
    return features


def LineString_len(e):
    return LineString(e["pts"]).length


def prepare_city(city_key):
    cfg = CITIES[city_key]
    bbox = cfg["bbox"]
    out_dir = DATA_DIR / cfg["dir"]
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"\n===== {cfg['name']} ({city_key}), bbox {bbox}, output {out_dir} =====", flush=True)

    t_city = time.perf_counter()
    ox.settings.use_cache = True
    ox.settings.http_user_agent = USER_AGENT
    ox.settings.overpass_rate_limit = False
    ox.settings.requests_timeout = OVERPASS_TIMEOUT_S
    # Use our own polite form-encoded POST with mirror fallback for every Overpass call.
    from osmnx import _overpass  # noqa: E402

    _overpass._overpass_request = polite_overpass_request
    boxes = tile_boxes(bbox, cfg["cols"], cfg["rows"], cfg["overlap"])

    # ---- download tiles (one at a time, a pause between requests)
    graphs = []
    stop_by_id = {}
    tile_times = []
    for i, tb in enumerate(boxes, 1):
        if i > 1:
            time.sleep(REQUEST_PAUSE_S)
        G_tile, sec, err = download_tile(tb, "roads")
        if err is not None:
            raise SystemExit(f"Tile {i} {tb} failed twice: {err}")
        print(f"  tile {i}/{len(boxes)} {tb}: {len(G_tile.nodes)} nodes, "
              f"{len(G_tile.edges)} edges, {sec:.1f} s", flush=True)
        graphs.append(G_tile)
        time.sleep(REQUEST_PAUSE_S)
        gdf, sec_s, err_s = download_tile(tb, "stops")
        if err_s is not None:
            raise SystemExit(f"Tile {i} {tb} stops failed twice: {err_s}")
        st = rows_to_stops(gdf)
        for s in st:
            stop_by_id[s["id"]] = s
        tile_times.append((tb, sec, sec_s))
        print(f"    stops: {len(st)} downloaded ({len(stop_by_id)} unique so far), {sec_s:.1f} s",
              flush=True)

    total_tile_s = sum(t[1] for t in tile_times)
    total_stop_s = sum(t[2] for t in tile_times)
    print(f"  download time: roads {total_tile_s:.1f} s, stops {total_stop_s:.1f} s", flush=True)

    G = merge_graphs(graphs)
    graphs = None
    del graphs
    G = pa.drop_motorways(G)
    G = pa.largest_scc(G)
    roads_before = len(G.edges)

    ll_of = {nid: (float(d["y"]), float(d["x"])) for nid, d in G.nodes(data=True)}
    Gp = ox.project_graph(G)
    crs = Gp.graph["crs"]
    to_ll = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    to_utm = Transformer.from_crs("EPSG:4326", crs, always_xy=True)

    coords, latlon, adj, orig_edges = pa.densify(Gp, ll_of)
    for i in range(len(coords)):
        if latlon[i] is None:
            lon, lat = to_ll.transform(coords[i][0], coords[i][1])
            latlon[i] = (lat, lon)

    stops = sorted(stop_by_id.values(), key=lambda s: s["id"])
    h = sum(1 for s in stops if s["type"] == "hospital")
    f24 = sum(1 for s in stops if s["type"] == "fuel" and s["opening_hours"] == "24/7")
    p24 = sum(1 for s in stops if s["type"] == "pharmacy" and s["opening_hours"] == "24/7")
    f_unk = sum(1 for s in stops if s["type"] == "fuel" and s["opening_hours"] == "")
    p_unk = sum(1 for s in stops if s["type"] == "pharmacy" and s["opening_hours"] == "")
    f_other = sum(1 for s in stops if s["type"] == "fuel" and s["opening_hours"] not in ("", "24/7"))
    p_other = sum(1 for s in stops if s["type"] == "pharmacy" and s["opening_hours"] not in ("", "24/7"))
    counting_a, counting_b, counting_c = [], [], []
    for s in stops:
        a, b, c = counting_flags(s)
        if a:
            counting_a.append(s)
        if b:
            counting_b.append(s)
        if c:
            counting_c.append(s)
    print(f"Stops: {h} hospitals, {f24} 24/7 fuel, {p24} 24/7 pharmacies, "
          f"{f_unk} hours-unknown fuel, {p_unk} hours-unknown pharmacies, "
          f"{f_other} limited-hours fuel, {p_other} limited-hours pharmacies", flush=True)
    print(f"  total stops: A={len(counting_a)}, B={len(counting_b)}, C={len(counting_c)}", flush=True)

    def stop_xy_for(counting):
        out = []
        for s in counting:
            x, y = to_utm.transform(s["lon"], s["lat"])
            out.append((x, y))
        return out

    reset_a = pa.mark_reset_nodes(coords, stop_xy_for(counting_a))
    reset_b = pa.mark_reset_nodes(coords, stop_xy_for(counting_b))
    reset_c = pa.mark_reset_nodes(coords, stop_xy_for(counting_c))
    print(f"  reset nodes: A={sum(reset_a)}, B={sum(reset_b)}, C={sum(reset_c)} "
          f"of {len(coords)}", flush=True)

    mid_lat = (bbox[1] + bbox[3]) / 2.0
    mid_lon = (bbox[0] + bbox[2]) / 2.0
    area_km2 = (
        haversine_m(mid_lat, bbox[0], mid_lat, bbox[2])
        * haversine_m(bbox[1], mid_lon, bbox[3], mid_lon)
        / 1e6
    )
    print(f"  area: {area_km2:.1f} km2; stops per km2: A={len(counting_a) / area_km2:.2f}, "
          f"B={len(counting_b) / area_km2:.2f}", flush=True)

    print("  Computing road distance to nearest stop (definition B) ...", flush=True)
    dist_b = pa.dist_to_nearest_stop(adj, reset_b)

    node_road = [["", ""] for _ in coords]
    for e in orig_edges:
        for n in e["nodes"]:
            if not node_road[n][0]:
                node_road[n][0] = e["highway"]
            if not node_road[n][1] and e["name"]:
                node_road[n][1] = e["name"]

    # ---- graph.json.gz (default definition is B)
    nodes_out = [
        [
            round(latlon[i][0], 6),
            round(latlon[i][1], 6),
            1 if reset_b[i] else 0,
            round(dist_b[i], 1) if math.isfinite(dist_b[i]) else -1.0,
        ]
        for i in range(len(coords))
    ]
    adj_out = [[[w, round(length, 1), round(t, 1)] for w, length, t in edges] for edges in adj]
    graph_doc = {
        "meta": {
            "bbox": list(bbox),
            "bbox_order": "left, bottom, right, top (lon, lat)",
            "city": city_key,
            "reset_definition": "B",
            "reset_label": LABEL_B,
            "speed_kmh": pa.SPEED_KMH,
            "default_speed_kmh": pa.DEFAULT_SPEED_KMH,
            "speed_note": "ASSUMPTION: two-wheeler speeds by highway tag; maxspeed ignored",
            "stop_radius_m": pa.STOP_RADIUS_M,
            "densify_max_m": pa.DENSIFY_MAX_M,
            "created": date.today().isoformat(),
            "odbl": pa.ODBL_NOTE,
        },
        "nodes": nodes_out,
        "adj": adj_out,
    }
    graph_path = out_dir / "graph.json.gz"
    with gzip.open(graph_path, "wt", encoding="utf-8") as f:
        json.dump(graph_doc, f, separators=(",", ":"))

    road_path = out_dir / "node_road.json.gz"
    with gzip.open(road_path, "wt", encoding="utf-8") as f:
        json.dump(node_road, f, separators=(",", ":"))

    # ---- stops.geojson
    stop_features = []
    for s in stops:
        a, b, c = counting_flags(s)
        props = {
            "id": s["id"],
            "name": s["name"],
            "type": s["type"],
            "counts": b,          # default definition is B
            "counts_A": a,
            "counts_B": b,
            "counts_C": c,
            "opening_hours": s["opening_hours"],
        }
        if b and s["type"] in ("fuel", "pharmacy") and s["opening_hours"] == "":
            props["label"] = LABEL_B
        stop_features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [s["lon"], s["lat"]]},
                "properties": props,
            }
        )
    stops_path = out_dir / "stops.geojson"
    stops_path.write_text(
        json.dumps({"type": "FeatureCollection", "features": stop_features}, ensure_ascii=False),
        encoding="utf-8",
    )

    reset_a_path = write_reset_file(out_dir / "reset_A.json", "A", LABEL_A, counting_a, reset_a)
    reset_b_path = write_reset_file(out_dir / "reset_B.json", "B", LABEL_B, counting_b, reset_b)
    reset_c_path = write_reset_file(out_dir / "reset_C.json", "C", LABEL_C, counting_c, reset_c)

    # ---- blind-spot roads under definition B (whole ways, simplified ~10 m)
    print("  Writing blind-spot roads (definition B) ...", flush=True)
    t_bs = time.perf_counter()
    bs_features = build_blindspot_features(orig_edges, dist_b, to_ll)
    bs_path = out_dir / "roads_blindspot_B.geojson.gz"
    with gzip.open(bs_path, "wt", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": bs_features}, f, separators=(",", ":"))
    print(f"  blind-spot roads: {len(bs_features)} ways, {time.perf_counter() - t_bs:.1f} s",
          flush=True)

    lic = out_dir / "LICENSE-DATA.md"
    lic.write_text(
        "# Data licence\n\n"
        "The map data in this folder comes from OpenStreetMap.\n\n"
        "© OpenStreetMap contributors, available under the Open Database License (ODbL). "
        "See https://www.openstreetmap.org/copyright\n",
        encoding="utf-8",
    )

    n_edges = sum(len(a) for a in adj)
    total_prep = time.perf_counter() - t_city
    print(f"\n  Nodes: {len(nodes_out)}")
    print(f"  Directed edges: {n_edges}")
    print(f"  Roads before densifying: {roads_before} (after SCC; raw original ways: {len(orig_edges)})")
    print("  Output files:")
    for p in (graph_path, road_path, stops_path, reset_a_path, reset_b_path, reset_c_path, bs_path, lic):
        size = p.stat().st_size
        print(f"    {p.name}: {size / 1024:.0f} KB ({size / (1024 * 1024):.2f} MB)")
    print(f"  Total prep time: {total_prep:.1f} s", flush=True)
    return {
        "city": city_key,
        "nodes": len(nodes_out),
        "edges": n_edges,
        "roads_before_densify": roads_before,
        "original_ways": len(orig_edges),
        "tile_times": tile_times,
        "total_prep_s": total_prep,
        "stops": {
            "hospitals": h, "fuel_24_7": f24, "pharmacy_24_7": p24,
            "fuel_hours_unknown": f_unk, "pharmacy_hours_unknown": p_unk,
            "fuel_limited_hours": f_other, "pharmacy_limited_hours": p_other,
            "total_A": len(counting_a), "total_B": len(counting_b), "total_C": len(counting_c),
        },
        "reset_nodes": {"A": sum(reset_a), "B": sum(reset_b), "C": sum(reset_c)},
        "area_km2": area_km2,
        "stops_per_km2": {"A": len(counting_a) / area_km2, "B": len(counting_b) / area_km2},
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="Prepare whole-city Dhundh map data.")
    parser.add_argument("--city", default="delhi", choices=sorted(CITIES))
    args = parser.parse_args(argv)
    summary = prepare_city(args.city)
    out = DATA_DIR / CITIES[args.city]["dir"] / "prep_summary.json"
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=2)
    print(f"\nWrote {out}", flush=True)


if __name__ == "__main__":
    main()
