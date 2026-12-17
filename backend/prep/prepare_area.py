"""Prepare Dhundh map data for one area (runs on the laptop).

Downloads the OpenStreetMap drive network and amenities for the bounding box,
densifies roads to 50 m pieces, marks reset nodes, computes road distance to the
nearest stop, and writes the compact data files into backend/data/.

Run:  .venv/Scripts/python backend/prep/prepare_area.py
"""

from __future__ import annotations

import argparse
import gzip
import heapq
import json
import math
from datetime import date
from pathlib import Path

import networkx as nx
import osmnx as ox
from pyproj import Transformer
from shapely.geometry import LineString
from shapely.ops import unary_union

# Bounding box in osmnx 2.x order: (left, bottom, right, top) = (west, south, east, north)
BBOX = (77.15, 28.54, 77.29, 28.68)
# Named areas; Delhi is the default and keeps writing into backend/data/ itself.
AREAS = {
    "delhi": BBOX,
    "lucknow": (80.90, 26.80, 81.02, 26.90),
}

# ASSUMPTION: two-wheeler speeds in km/h by OSM `highway` tag. Ignored `maxspeed`.
SPEED_KMH = {
    "trunk": 40,
    "primary": 35,
    "secondary": 30,
    "tertiary": 25,
    "unclassified": 20,
    "residential": 18,
    "living_street": 10,
    "service": 12,
}
DEFAULT_SPEED_KMH = 18

# ASSUMPTION: a place to stop is within 100 m (straight line) of a node.
STOP_RADIUS_M = 100.0
# ASSUMPTION: roads are split into pieces of at most 50 m.
DENSIFY_MAX_M = 50.0
# Blind-spot road geometry is simplified to about 10 m.
SIMPLIFY_M = 10.0

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

ODBL_NOTE = (
    "Map data (c) OpenStreetMap contributors, available under the Open Database License (ODbL). "
    "See https://www.openstreetmap.org/copyright"
)


def speed_for(highway: str | None) -> float:
    if not highway:
        return float(DEFAULT_SPEED_KMH)
    h = highway.strip().lower()
    if h.endswith("_link"):
        h = h[: -len("_link")]
    if h in SPEED_KMH:
        return float(SPEED_KMH[h])
    return float(DEFAULT_SPEED_KMH)


def first_tag(value):
    if isinstance(value, (list, tuple)):
        return value[0] if value else None
    return value


# --------------------------------------------------------------------------- roads


def download_roads(bbox=BBOX):
    ox.settings.use_cache = True
    print("Downloading drive network from OpenStreetMap ...", flush=True)
    G = ox.graph_from_bbox(bbox, network_type="drive", simplify=True)
    print(f"  downloaded: {len(G.nodes)} nodes, {len(G.edges)} edges", flush=True)
    return G


def drop_motorways(G):
    drop = []
    for u, v, k, data in G.edges(keys=True, data=True):
        hw = first_tag(data.get("highway"))
        if hw in ("motorway", "motorway_link"):
            drop.append((u, v, k))
    for e in drop:
        G.remove_edge(*e)
    G.remove_nodes_from(list(nx.isolates(G)))
    print(f"  after removing motorways: {len(G.nodes)} nodes, {len(G.edges)} edges", flush=True)
    return G


def largest_scc(G):
    comps = nx.strongly_connected_components(G)
    best = max(comps, key=len)
    keep = set(best)
    H = G.subgraph(keep).copy()
    print(f"  largest strongly connected component: {len(H.nodes)} nodes, {len(H.edges)} edges", flush=True)
    return H


def split_polyline(coords, max_len):
    """Return points along the polyline so every piece is <= max_len.

    Points are sampled at equal spacing along the line, so the result keeps the
    shape of the geometry and each piece has the same length.
    """
    seg_lens = [
        math.hypot(coords[i + 1][0] - coords[i][0], coords[i + 1][1] - coords[i][1])
        for i in range(len(coords) - 1)
    ]
    total = sum(seg_lens)
    if total <= max_len or len(coords) < 2:
        return [coords[0], coords[-1]], total, 1
    n = max(1, math.ceil(total / max_len))
    step = total / n
    out = [coords[0]]
    seg_i = 0
    seg_start = 0.0
    for k in range(1, n):
        target = k * step
        while seg_i < len(seg_lens) - 1 and seg_start + seg_lens[seg_i] < target:
            seg_start += seg_lens[seg_i]
            seg_i += 1
        seg_len = seg_lens[seg_i]
        t = 0.0 if seg_len == 0 else (target - seg_start) / seg_len
        x0, y0 = coords[seg_i]
        x1, y1 = coords[seg_i + 1]
        out.append((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t))
    out.append(coords[-1])
    return out, total, n


def densify(H, ll_of):
    """Turn the projected osmnx graph into plain lists, splitting long edges."""
    node_ids = list(H.nodes)
    index = {nid: i for i, nid in enumerate(node_ids)}

    coords = []  # node index -> (x_utm, y_utm)
    latlon = []  # node index -> (lat, lon)
    for nid in node_ids:
        d = H.nodes[nid]
        coords.append((float(d["x"]), float(d["y"])))
        latlon.append(ll_of[nid])

    adj: list[list[list]] = [[] for _ in node_ids]
    orig_edges = []  # one per original edge, for the blind-spot map

    for u, v, _k, data in H.edges(keys=True, data=True):
        if u not in index or v not in index:
            continue
        hw = first_tag(data.get("highway"))
        if hw in ("motorway", "motorway_link"):
            continue
        hw = hw or "unclassified"
        name = data.get("name") or ""
        if isinstance(name, list):
            name = name[0] if name else ""
        speed_ms = speed_for(hw) * 1000.0 / 3600.0

        geom = data.get("geometry")
        if geom is not None and len(geom.coords) >= 2:
            pts = [(float(x), float(y)) for x, y in geom.coords]
        else:
            pts = [coords[index[u]], coords[index[v]]]

        pieces, total_len, n_pieces = split_polyline(pts, DENSIFY_MAX_M)
        if total_len <= 0:
            continue

        seq = [index[u]]
        for k in range(1, len(pieces)):
            px, py = pieces[k]
            if k == len(pieces) - 1:
                w = index[v]
            else:
                w = len(coords)
                coords.append((px, py))
                # UTM -> lat/lon is filled in later; placeholder now
                latlon.append(None)
                adj.append([])
            piece_len = total_len / n_pieces
            piece_time = piece_len / speed_ms
            seq.append(w)
            adj[seq[-2]].append([w, piece_len, piece_time])

        osmid = data.get("osmid")
        if isinstance(osmid, (list, tuple)):
            osmid = tuple(osmid)
        orig_edges.append(
            {
                "pts": pts,
                "highway": hw,
                "name": name,
                "nodes": seq,
                "osmid": osmid,
            }
        )

    print(
        f"  densified: {len(coords)} nodes, {sum(len(a) for a in adj)} directed edges",
        flush=True,
    )
    return coords, latlon, adj, orig_edges


# --------------------------------------------------------------------------- stops


def download_stops(bbox=BBOX):
    print("Downloading hospitals, fuel and pharmacies ...", flush=True)
    gdf = ox.features_from_bbox(bbox, tags={"amenity": ["hospital", "fuel", "pharmacy"]})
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
        amenity = first_tag(row.get("amenity"))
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
        counts = amenity == "hospital" or hours == "24/7"
        stops.append(
            {
                "id": f"{element}/{osm_id}",
                "name": str(name),
                "type": amenity,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "counts": bool(counts),
                "opening_hours": hours,
            }
        )
    return stops


def print_stop_counts(stops):
    h = sum(1 for s in stops if s["type"] == "hospital")
    f24 = sum(1 for s in stops if s["type"] == "fuel" and s["counts"])
    p24 = sum(1 for s in stops if s["type"] == "pharmacy" and s["counts"])
    unknown = sum(1 for s in stops if not s["counts"])
    print(f"Stops: {h} hospitals, {f24} 24/7 fuel, {p24} 24/7 pharmacies, {unknown} hours-unknown")
    print(f"  counting stops: {h + f24 + p24}, total places: {len(stops)}")
    return h, f24, p24, unknown


# --------------------------------------------------------------------------- spatial helpers


def build_grid(points_xy, cell):
    grid: dict[tuple[int, int], list[int]] = {}
    for i, (x, y) in enumerate(points_xy):
        key = (int(math.floor(x / cell)), int(math.floor(y / cell)))
        grid.setdefault(key, []).append(i)
    return grid


def within_radius(grid, points_xy, x, y, radius, cell):
    """Return True if any indexed point is within radius of (x, y)."""
    cx, cy = int(math.floor(x / cell)), int(math.floor(y / cell))
    for gx in (cx - 1, cx, cx + 1):
        for gy in (cy - 1, cy, cy + 1):
            for i in grid.get((gx, gy), ()):
                px, py = points_xy[i]
                if math.hypot(px - x, py - y) <= radius:
                    return True
    return False


def mark_reset_nodes(coords, stop_xy, radius=STOP_RADIUS_M):
    cell = radius
    grid = build_grid(stop_xy, cell)
    reset = [False] * len(coords)
    if not stop_xy:
        return reset
    for i, (x, y) in enumerate(coords):
        reset[i] = within_radius(grid, stop_xy, x, y, radius, cell)
    return reset


def dist_to_nearest_stop(adj, reset):
    """Multi-source Dijkstra by road length from all reset nodes, ignoring one-way rules."""
    n = len(adj)
    rev: list[list[tuple[int, float]]] = [[] for _ in range(n)]
    for u, edges in enumerate(adj):
        for w, length, _t in edges:
            rev[w].append((u, length))
    dist = [math.inf] * n
    heap = []
    for i, r in enumerate(reset):
        if r:
            dist[i] = 0.0
            heap.append((0.0, i))
    heapq.heapify(heap)
    while heap:
        d, v = heapq.heappop(heap)
        if d > dist[v]:
            continue
        for w, length, _t in adj[v]:
            nd = d + length
            if nd < dist[w]:
                dist[w] = nd
                heapq.heappush(heap, (nd, w))
        for w, length in rev[v]:
            nd = d + length
            if nd < dist[w]:
                dist[w] = nd
                heapq.heappush(heap, (nd, w))
    return dist


# --------------------------------------------------------------------------- main


def main(argv=None):
    parser = argparse.ArgumentParser(description="Prepare Dhundh map data for one area.")
    parser.add_argument(
        "--area", default="delhi",
        help="area name: delhi (default), lucknow, or any name together with --bbox",
    )
    parser.add_argument(
        "--bbox", nargs=4, type=float, metavar=("LEFT", "BOTTOM", "RIGHT", "TOP"), default=None,
        help="bounding box in lon/lat order; defaults to the named area's box",
    )
    args = parser.parse_args(argv)
    bbox = tuple(args.bbox) if args.bbox else AREAS.get(args.area, BBOX)
    area = args.area
    is_delhi = area == "delhi" and bbox == BBOX
    data_dir = DATA_DIR if is_delhi else DATA_DIR / area
    data_dir.mkdir(parents=True, exist_ok=True)
    print(f"Area: {area}, bbox {bbox}, output {data_dir}", flush=True)

    G = download_roads(bbox)
    G = drop_motorways(G)
    G = largest_scc(G)

    # Remember WGS84 lat/lon before projecting to UTM.
    ll_of = {nid: (float(d["y"]), float(d["x"])) for nid, d in G.nodes(data=True)}

    Gp = ox.project_graph(G)
    crs = Gp.graph["crs"]
    to_ll = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    to_utm = Transformer.from_crs("EPSG:4326", crs, always_xy=True)

    coords, latlon, adj, orig_edges = densify(Gp, ll_of)
    for i in range(len(coords)):
        if latlon[i] is None:
            lon, lat = to_ll.transform(coords[i][0], coords[i][1])
            latlon[i] = (lat, lon)

    stops = download_stops(bbox)
    print_stop_counts(stops)

    counting = [s for s in stops if s["counts"]]
    stop_xy = []
    for s in counting:
        x, y = to_utm.transform(s["lon"], s["lat"])
        stop_xy.append((x, y))

    reset = mark_reset_nodes(coords, stop_xy)
    print(f"Reset nodes: {sum(reset)} of {len(coords)}", flush=True)

    print("Computing road distance to nearest stop ...", flush=True)
    dist = dist_to_nearest_stop(adj, reset)

    # Road type and name per node, for the blind-spot suggestion script.
    node_road = [["", ""] for _ in coords]
    for e in orig_edges:
        for n in e["nodes"]:
            if not node_road[n][0]:
                node_road[n][0] = e["highway"]
            if not node_road[n][1] and e["name"]:
                node_road[n][1] = e["name"]

    # ---- graph.json.gz
    nodes_out = [
        [
            round(latlon[i][0], 6),
            round(latlon[i][1], 6),
            1 if reset[i] else 0,
            round(dist[i], 1) if math.isfinite(dist[i]) else -1.0,
        ]
        for i in range(len(coords))
    ]
    adj_out = [
        [[w, round(length, 1), round(t, 1)] for w, length, t in edges]
        for edges in adj
    ]
    graph_doc = {
        "meta": {
            "bbox": list(bbox),
            "bbox_order": "left, bottom, right, top (lon, lat)",
            "speed_kmh": SPEED_KMH,
            "default_speed_kmh": DEFAULT_SPEED_KMH,
            "speed_note": "ASSUMPTION: two-wheeler speeds by highway tag; maxspeed ignored",
            "stop_radius_m": STOP_RADIUS_M,
            "densify_max_m": DENSIFY_MAX_M,
            "created": date.today().isoformat(),
            "odbl": ODBL_NOTE,
        },
        "nodes": nodes_out,
        "adj": adj_out,
    }
    graph_path = data_dir / "graph.json.gz"
    with gzip.open(graph_path, "wt", encoding="utf-8") as f:
        json.dump(graph_doc, f, separators=(",", ":"))

    road_path = data_dir / "node_road.json.gz"
    with gzip.open(road_path, "wt", encoding="utf-8") as f:
        json.dump(node_road, f, separators=(",", ":"))

    # ---- stops.geojson
    stop_features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [s["lon"], s["lat"]]},
            "properties": {
                "id": s["id"],
                "name": s["name"],
                "type": s["type"],
                "counts": s["counts"],
                "opening_hours": s["opening_hours"],
            },
        }
        for s in stops
    ]
    stops_path = data_dir / "stops.geojson"
    stops_path.write_text(
        json.dumps({"type": "FeatureCollection", "features": stop_features}, ensure_ascii=False),
        encoding="utf-8",
    )

    # ---- roads_blindspot.geojson
    # Delhi only: Lucknow (and other extra areas) skip the blind-spot road file.
    roads_path = None
    road_features = []
    if area == "delhi":
        # Group the intersection-split edges back into whole OSM roads (by way id),
        # union them, and simplify the result to about 10 m.
        print("Writing blind-spot roads ...", flush=True)
        groups: dict[tuple, list[dict]] = {}
        for e in orig_edges:
            if len(e["pts"]) >= 2:
                groups.setdefault((e["osmid"], e["highway"], e["name"]), []).append(e)

        def to_ll_coords(coords_xy):
            out = []
            for x, y in coords_xy:
                lon, lat = to_ll.transform(x, y)
                # 5 decimals is about 1 m, enough for a map simplified to 10 m
                out.append([round(lon, 5), round(lat, 5)])
            return out

        for (_osmid, hw, name), edges in groups.items():
            lines = [LineString(e["pts"]) for e in edges if LineString(e["pts"]).length > 0]
            if not lines:
                continue
            merged = unary_union(lines).simplify(SIMPLIFY_M, preserve_topology=False)
            if merged.is_empty:
                continue
            parts = list(merged.geoms) if merged.geom_type.startswith("Multi") else [merged]
            parts = [p for p in parts if p.geom_type == "LineString" and len(p.coords) >= 2]
            if not parts:
                continue
            dist_m = max(dist[n] for e in edges for n in e["nodes"])
            if not math.isfinite(dist_m):
                dist_m = -1.0
            props = {"dist_m": round(dist_m, 1), "highway": hw}
            if name:
                props["name"] = name
            if len(parts) == 1:
                geom = {"type": "LineString", "coordinates": to_ll_coords(parts[0].coords)}
            else:
                geom = {
                    "type": "MultiLineString",
                    "coordinates": [to_ll_coords(p.coords) for p in parts],
                }
            road_features.append({"type": "Feature", "geometry": geom, "properties": props})
        roads_path = data_dir / "roads_blindspot.geojson"
        roads_path.write_text(
            json.dumps({"type": "FeatureCollection", "features": road_features}, separators=(",", ":")),
            encoding="utf-8",
        )

    # ---- licence note
    lic = data_dir / "LICENSE-DATA.md"
    lic.write_text(
        "# Data licence\n\n"
        "The map data in this folder comes from OpenStreetMap.\n\n"
        "© OpenStreetMap contributors, available under the Open Database License (ODbL). "
        "See https://www.openstreetmap.org/copyright\n",
        encoding="utf-8",
    )

    # ---- report
    n_edges = sum(len(a) for a in adj)
    print("\nOutput files:")
    for p in (graph_path, road_path, stops_path, lic, roads_path):
        if p is None:
            continue
        size = p.stat().st_size
        print(f"  {p.name}: {size / 1024:.0f} KB ({size / (1024 * 1024):.2f} MB)")
    print(f"\nNodes: {len(nodes_out)}")
    print(f"Directed edges: {n_edges}")
    if area == "delhi":
        print(f"Original (non-densified) roads: {len(road_features)}")


if __name__ == "__main__":
    main()
