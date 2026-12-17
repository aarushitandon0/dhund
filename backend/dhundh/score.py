"""Longest-gap scorer for any polyline. Standard library only."""

from __future__ import annotations

import json
import math
import os

from .graph import DATA_DIR, haversine_m

SAMPLE_STEP_M = 10.0  # take a point every 10 m along a route (consistent with the router)
NEAR_RADIUS_M = 100.0  # ASSUMPTION: a point is near a stop within 100 m straight line
CELL_DEG = 0.002  # about 190-220 m, always larger than NEAR_RADIUS_M

DEFAULT_STOPS_PATH = os.path.join(DATA_DIR, "stops.geojson")


class StopIndex:
    """Grid index over counting stops only."""

    def __init__(self, stops):
        pts = []
        for s in stops:
            if isinstance(s, dict):
                if s.get("counts", True):
                    pts.append((float(s["lat"]), float(s["lon"])))
            elif len(s) == 2:
                pts.append((float(s[0]), float(s[1])))
        self.points = pts
        grid = {}
        cell = CELL_DEG
        for i, (lat, lon) in enumerate(pts):
            key = (int(math.floor(lat / cell)), int(math.floor(lon / cell)))
            grid.setdefault(key, []).append(i)
        self.grid = grid

    def near_ids(self, lat, lon, radius=NEAR_RADIUS_M):
        """Indexes of counting stops within radius metres of (lat, lon)."""
        cell = CELL_DEG
        cy = int(math.floor(lat / cell))
        cx = int(math.floor(lon / cell))
        out = []
        for gy in (cy - 1, cy, cy + 1):
            for gx in (cx - 1, cx, cx + 1):
                bucket = self.grid.get((gy, gx))
                if not bucket:
                    continue
                for i in bucket:
                    plat, plon = self.points[i]
                    if haversine_m(lat, lon, plat, plon) <= radius:
                        out.append(i)
        return out

    def near(self, lat, lon, radius=NEAR_RADIUS_M):
        return bool(self.near_ids(lat, lon, radius))


def load_stops(path=None):
    """Load stops from stops.geojson as dicts with lat, lon, counts."""
    with open(path or DEFAULT_STOPS_PATH, "r", encoding="utf-8") as f:
        doc = json.load(f)
    out = []
    for feat in doc.get("features", []):
        lon, lat = feat["geometry"]["coordinates"][:2]
        props = feat.get("properties", {})
        out.append(
            {
                "id": props.get("id"),
                "name": props.get("name"),
                "type": props.get("type"),
                "lat": float(lat),
                "lon": float(lon),
                "counts": bool(props.get("counts", False)),
            }
        )
    return out


_default_index = None


def get_stop_index():
    global _default_index
    if _default_index is None:
        _default_index = StopIndex(load_stops())
    return _default_index


def _as_index(stops):
    if stops is None:
        return get_stop_index()
    if isinstance(stops, StopIndex):
        return stops
    return StopIndex(stops)


def sample_polyline(polyline_latlon, step=SAMPLE_STEP_M):
    """Walk along the polyline and return (lat, lon, dist_from_start_m) every `step` metres.

    The start (distance 0) and the final point are always included.
    """
    if not polyline_latlon:
        return []
    pts = [(float(p[0]), float(p[1])) for p in polyline_latlon]
    if len(pts) == 1:
        return [(pts[0][0], pts[0][1], 0.0)]
    out = [(pts[0][0], pts[0][1], 0.0)]
    next_at = step
    travelled = 0.0
    for i in range(len(pts) - 1):
        a_lat, a_lon = pts[i]
        b_lat, b_lon = pts[i + 1]
        seg = haversine_m(a_lat, a_lon, b_lat, b_lon)
        if seg <= 0:
            continue
        seg_start = travelled
        seg_end = travelled + seg
        while next_at < seg_end:
            t = (next_at - seg_start) / seg
            out.append((a_lat + (b_lat - a_lat) * t, a_lon + (b_lon - a_lon) * t, next_at))
            next_at += step
        travelled = seg_end
    last = pts[-1]
    if travelled > 0 and out[-1][2] < travelled - 1e-9:
        out.append((last[0], last[1], travelled))
    return out


def longest_gap(polyline_latlon, stops=None):
    """Find the longest stretch of the polyline with no counting stop within 100 m.

    The polyline is sampled every 10 m; a sample is near a stop when it is within
    100 m of any counting stop. The longest run of samples with no stop (including
    the trailing run after the last stop) is reported, consistently with the router.

    Returns a dict with:
      longest_gap_m    the length of the longest stretch (metres)
      gap_start_index  sample index where the stretch starts
      gap_end_index    sample index where it ends
      gap_start        [lat, lon] at the start of the stretch
      gap_end          [lat, lon] at the end of the stretch
      next_stop_m      distance from the start to the first mapped stop ahead (or None)
      length_m         total polyline length
      samples          number of sampled points
    """
    index = _as_index(stops)
    samples = sample_polyline(polyline_latlon)
    if not samples:
        return {
            "longest_gap_m": 0.0,
            "gap_start_index": 0,
            "gap_end_index": 0,
            "gap_start": None,
            "gap_end": None,
            "gap_start_m": 0.0,
            "gap_end_m": 0.0,
            "next_stop_m": None,
            "length_m": 0.0,
            "samples": 0,
        }

    # The start counts as near a stop (the pickup is a place to start from).
    start_ids = set(index.near_ids(samples[0][0], samples[0][1]))
    near = [True]
    next_stop_m = None
    for lat, lon, dist in samples[1:]:
        ids = index.near_ids(lat, lon)
        near.append(bool(ids))
        if next_stop_m is None and ids:
            # first mapped stop that is not just the stop at the pickup
            ahead = [i for i in ids if i not in start_ids] if start_ids else ids
            if ahead:
                # distance along the route to the sample, plus straight line to the stop
                d_stop = min(haversine_m(lat, lon, *index.points[i]) for i in ahead)
                next_stop_m = dist + d_stop

    total = samples[-1][2]
    best_gap = 0.0
    best_start = 0
    best_end = 0
    last_near = 0
    for i in range(1, len(samples)):
        if near[i]:
            gap = samples[i][2] - samples[last_near][2]
            if gap > best_gap:
                best_gap = gap
                best_start = last_near
                best_end = i
            last_near = i
    # Trailing stretch from the last near-stop point to the end of the route.
    tail = total - samples[last_near][2]
    if tail > best_gap:
        best_gap = tail
        best_start = last_near
        best_end = len(samples) - 1

    return {
        "longest_gap_m": best_gap,
        "gap_start_index": best_start,
        "gap_end_index": best_end,
        "gap_start": [samples[best_start][0], samples[best_start][1]],
        "gap_end": [samples[best_end][0], samples[best_end][1]],
        "gap_start_m": samples[best_start][2],
        "gap_end_m": samples[best_end][2],
        "next_stop_m": next_stop_m,
        "length_m": total,
        "samples": len(samples),
    }
