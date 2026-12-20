"""Road-name runs along a route, from the per-node OpenStreetMap names.

`prepare_citywide.py` keeps, for every graph node, `[highway, name]` of the OSM
road it lies on in `node_road.json.gz`. This module turns those node names into
runs along a route's simplified coordinates (the `geometry` in `/plan`):

    [{"from_index": 0, "to_index": 12, "name": "Palm Beach Road"}, ...]

A run covers the geometry segments from `from_index` to `to_index - 1`, so
`geometry[from_index]` is where the named road starts and `geometry[to_index]`
is where it ends. Segments with no name are simply not covered by any run.
Names are only reported where the mapped nodes carry one; nothing is guessed.
Standard library only.
"""

from __future__ import annotations

from .graph import haversine_m


def _name_of(node_road, v):
    if 0 <= v < len(node_road):
        entry = node_road[v]
        if entry and len(entry) > 1 and entry[1]:
            name = str(entry[1]).strip()
            if name:
                return name
    return None


def _match_vertices(path, graph, geometry):
    """Path index for each geometry vertex (geometry is the simplified node path)."""
    nodes = graph.nodes
    lookup = {}
    for idx, v in enumerate(path):
        n = nodes[v]
        lookup.setdefault((round(n[0], 5), round(n[1], 5)), []).append(idx)
    out = []
    cursor = 0
    for point in geometry:
        lon, lat = point[0], point[1]
        key = (round(lat, 5), round(lon, 5))
        cands = lookup.get(key)
        if cands:
            pick = next((c for c in cands if c >= cursor), cands[0])
        else:
            # Rounding edge case: fall back to the nearest path node.
            pick = min(
                range(len(path)),
                key=lambda i: haversine_m(lat, lon, nodes[path[i]][0], nodes[path[i]][1]),
            )
        out.append(pick)
        cursor = pick
    return out


def _segment_name(node_road, path, a, b):
    """Most common non-empty name on the path nodes between a and b (b excluded)."""
    if b < a:
        a, b = b, a
    if a == b:
        return _name_of(node_road, path[a])
    counts = {}
    order = []
    for i in range(a, b):
        name = _name_of(node_road, path[i])
        if not name:
            continue
        if name not in counts:
            counts[name] = 0
            order.append(name)
        counts[name] += 1
    if not counts:
        return None
    # Unnamed nodes are missing names, not a different road, so the most common
    # mapped name on the segment wins; ties go to the first one seen.
    return max(order, key=lambda n: (counts[n], -order.index(n)))


def road_name_runs(path, graph, geometry, node_road):
    """List of {from_index, to_index, name} runs along `geometry` (see module docstring)."""
    if not node_road or not geometry or len(geometry) < 2 or len(path) < 2:
        return []
    matched = _match_vertices(path, graph, geometry)
    runs = []
    for i in range(len(geometry) - 1):
        end = matched[i + 1]
        if i == len(geometry) - 2:
            end += 1  # the last segment includes the destination node's road
        name = _segment_name(node_road, path, matched[i], end)
        if not name:
            continue
        if runs and runs[-1]["name"] == name and runs[-1]["to_index"] == i:
            runs[-1]["to_index"] = i + 1
        else:
            runs.append({"from_index": i, "to_index": i + 1, "name": name})
    return runs
