"""Road access check: can a rider reach a place by road from the route?

A place counts on a route when the path passes within 100 m of it in a straight
line. That does not mean a rider can get there: the place may be across a
divided road, under a flyover or on a one-way street. This module measures the
shortest road distance, following the graph's directed edges (one-way rules),
from any path node within reach (100 m) of the place to the graph node nearest
to the place. The search is a bounded multi-source Dijkstra that stops at
400 m; over that it returns None. Standard library only.
"""

from __future__ import annotations

import heapq
import math

from .graph import haversine_m

REACH_M = 100.0  # a path node is "within reach" of a place at this distance
MAX_ROAD_M = 400.0  # stop searching beyond this road distance
REACHABLE_M = 300.0  # a place is reachable when road_access_m is at most this


def road_access_m(graph, lat, lon, path, reach_m=REACH_M, max_m=MAX_ROAD_M):
    """Shortest road distance from the path to the road point nearest the place.

    Sources: every node of `path` within `reach_m` (straight line) of the place,
    all at distance 0. Target: the graph node nearest to the place. Edges are
    followed in their direction only (one-way rules) and their length in metres
    is the cost. Returns the distance in metres (a float), or None when the
    target is not reached within `max_m`.
    """
    try:
        target = graph.nearest_node(lat, lon, max_m=1000.0)
    except ValueError:
        return None
    nodes = graph.nodes
    sources = set()
    for v in path:
        n = nodes[v]
        if haversine_m(lat, lon, n[0], n[1]) <= reach_m:
            sources.add(v)
    if not sources:
        return None
    if target in sources:
        return 0.0
    adj = graph.adj
    dist = {}
    heap = []
    for s in sources:
        dist[s] = 0.0
        heapq.heappush(heap, (0.0, s))
    while heap:
        d, v = heapq.heappop(heap)
        if d > dist.get(v, math.inf):
            continue
        if d > max_m:
            break
        if v == target:
            return d
        for w, length, _time in adj[v]:
            nd = d + length
            if nd > max_m:
                continue
            if nd < dist.get(w, math.inf):
                dist[w] = nd
                heapq.heappush(heap, (nd, w))
    return None


def add_road_access(graph, path, places, reach_m=REACH_M, max_m=MAX_ROAD_M):
    """Add road_access_m to each place and return (places, places_reachable).

    A new list of place dicts is returned; the input dicts are not changed.
    `places_reachable` counts places with road_access_m at most REACHABLE_M.
    """
    out = []
    reachable = 0
    for p in places:
        d = road_access_m(graph, float(p["lat"]), float(p["lon"]), path, reach_m=reach_m, max_m=max_m)
        q = dict(p)
        q["road_access_m"] = None if d is None else int(round(d))
        if d is not None and d <= REACHABLE_M + 1e-9:
            reachable += 1
        out.append(q)
    return out, reachable
