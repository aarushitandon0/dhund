"""Load the compact Dhundh graph and find the nearest node. Standard library only."""

from __future__ import annotations

import gzip
import json
import math
import os

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
DEFAULT_GRAPH_PATH = os.path.join(DATA_DIR, "graph.json.gz")

MAX_SNAP_M = 300.0
CELL_DEG = 0.002  # about 220 m north-south, 195 m east-west in Delhi
_EARTH_R = 6371008.8


def haversine_m(lat1, lon1, lat2, lon2):
    """Straight-line distance in metres between two lat/lon points."""
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * _EARTH_R * math.asin(min(1.0, math.sqrt(a)))


class Graph:
    """Compact graph: nodes are [lat, lon, reset01, dist_to_stop_m]; adj is per-node edge lists."""

    def __init__(self, nodes, adj, bbox=None, meta=None):
        self.nodes = nodes
        self.adj = adj
        self.bbox = tuple(bbox) if bbox else None
        self.meta = meta or {}
        self.reset = [bool(n[2]) for n in nodes]
        self._grid = None

    def __len__(self):
        return len(self.nodes)

    def latlon(self, v):
        n = self.nodes[v]
        return n[0], n[1]

    def _build_grid(self):
        grid = {}
        cell = CELL_DEG
        for i, n in enumerate(self.nodes):
            key = (int(math.floor(n[0] / cell)), int(math.floor(n[1] / cell)))
            bucket = grid.get(key)
            if bucket is None:
                grid[key] = [i]
            else:
                bucket.append(i)
        self._grid = grid

    def nearest_node(self, lat, lon, max_m=MAX_SNAP_M):
        """Return the nearest node index, or raise ValueError if too far or outside the bbox."""
        if self.bbox is not None:
            left, bottom, right, top = self.bbox
            if not (left <= lon <= right and bottom <= lat <= top):
                raise ValueError(
                    f"point ({lat}, {lon}) is outside the map area "
                    f"(bbox left={left}, bottom={bottom}, right={right}, top={top})"
                )
        if self._grid is None:
            self._build_grid()
        grid = self._grid
        cell = CELL_DEG
        cy = int(math.floor(lat / cell))
        cx = int(math.floor(lon / cell))
        reach = int(math.ceil(max_m / (cell * 110000.0))) + 1
        best = -1
        best_d = math.inf
        for gy in range(cy - reach, cy + reach + 1):
            for gx in range(cx - reach, cx + reach + 1):
                bucket = grid.get((gy, gx))
                if not bucket:
                    continue
                for i in bucket:
                    n = self.nodes[i]
                    d = haversine_m(lat, lon, n[0], n[1])
                    if d < best_d:
                        best_d = d
                        best = i
        if best < 0 or best_d > max_m:
            raise ValueError(
                f"no graph node within {max_m:.0f} m of ({lat}, {lon})"
                + (f" (nearest is {best_d:.0f} m away)" if best >= 0 else "")
            )
        return best


def load_graph(path=None):
    path = path or DEFAULT_GRAPH_PATH
    with gzip.open(path, "rt", encoding="utf-8") as f:
        doc = json.load(f)
    meta = doc.get("meta", {})
    return Graph(doc["nodes"], doc["adj"], bbox=meta.get("bbox"), meta=meta)


_graph = None


def get_graph():
    """Load the default graph once and keep it in module memory."""
    global _graph
    if _graph is None:
        _graph = load_graph()
    return _graph


def nearest_node(lat, lon):
    """Nearest node in the default graph. Raises ValueError if outside the bbox or over 300 m away."""
    return get_graph().nearest_node(lat, lon)
