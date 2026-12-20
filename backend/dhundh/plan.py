"""One-call trip planner: everything an API request needs, without AWS. Standard library only.

`plan(graph, meta, reset_set, pickup, drop)` snaps the two points, runs the fastest
route and the gap-limited routes (large limit to small, stopping early at the first
infeasible limit), and returns a JSON-ready dict. Gap-limited options only search
within 4 km of the straight line between pickup and drop; if nothing is found there
the limit is infeasible with reason "none_near_direct_route". All options share one
time budget; when it runs out the rest come back with feasible: null and reason
"time_budget", and the response has partial: true.

Every route's longest gap is measured with the router's own node-based gap: walk the
node path, add the edge lengths, reset the running gap to 0 at every reset node (the
start node counts as a reset, because the pickup is a place to start from). This is
the same measure the gap-limited search enforces, so a Dhundh route never shows a
gap above its limit. It is not mixed with the 10 m sampled scorer in score.py.

`meta` is the city's meta.json dict plus a "stops" key: the counting stops for the
chosen definition, each a dict with lat, lon, name, kind ("hospital", "fuel" or
"pharmacy") and hours_confirmed (bool).
"""

from __future__ import annotations

import math
import time

from .access import add_road_access
from .graph import haversine_m
from .roadnames import road_name_runs
from .router import LIMITS, SearchTimeout, backup_limited, fastest, gap_limited, near_help
from .score import StopIndex, sample_polyline

CORRIDOR_KM = 2.0  # the router doubles it to 4 km; the fastest route then drops it, options do not
SNAP_M = 300.0
STOPS_ALONG_M = 100.0
STOPS_UNION_M = 150.0
SIMPLIFY_M = 5.0
SAMPLE_STEP_M = 10.0
DEFAULT_MAX_TRIP_M = 8000.0
TIME_BUDGET_S = 12.0  # total budget for all gap-limited options together
PLACES_MERGE_M = 60.0  # OSM often maps one place twice (point + building)
HELP_WEIGHTS = (0.5, 1.0, 2.0, 4.0)
HELP_TIME_BUDGET_S = 3.0  # separate total budget for the near-help searches
HELP_MAX_EXTRA_MIN = 8.0
BACKUP_TIME_BUDGET_S = 6.0  # separate total budget for the backup-limited searches
BACKUP_MAX_EXTRA_MIN = 8.0
BACKUP_MIN_GAIN = 0.25  # a backup route must cut the backup gap by at least 25%
BACKUP_MAX_ROUTES = 2
SPOT_SEPARATION_M = 200.0  # places closer than this along the route count as one spot

REASON_NONE_NEAR = "none_near_direct_route"  # no route within 4 km of the straight line
REASON_TIME_BUDGET = "time_budget"  # the options' time budget ran out before this limit


class PlanError(Exception):
    """Base error for plan(). Subclasses carry an API error code and HTTP status."""

    code = "internal"
    http_status = 500

    def __init__(self, message):
        super().__init__(message)
        self.message = message


class InvalidInputError(PlanError):
    code = "invalid_request"
    http_status = 400


class OutsideAreaError(PlanError):
    code = "outside_area"
    http_status = 422


class NoRoadNearbyError(PlanError):
    code = "no_road_nearby"
    http_status = 422


class TooFarError(PlanError):
    code = "too_far"
    http_status = 422


class NoRouteError(PlanError):
    code = "no_route"
    http_status = 422


def _parse_point(value, name):
    """Return (lat, lon) from {"lat": .., "lon": ..} or [lat, lon]. Raises InvalidInputError."""
    if isinstance(value, dict):
        if "lat" not in value or "lon" not in value:
            raise InvalidInputError(f"{name} must have lat and lon")
        lat, lon = value["lat"], value["lon"]
    elif isinstance(value, (list, tuple)) and len(value) == 2:
        lat, lon = value[0], value[1]
    else:
        raise InvalidInputError(f"{name} must be {{\"lat\": .., \"lon\": ..}} or [lat, lon]")
    for label, x in (("lat", lat), ("lon", lon)):
        if isinstance(x, bool) or not isinstance(x, (int, float)):
            raise InvalidInputError(f"{name}.{label} must be a number")
        if not math.isfinite(x):
            raise InvalidInputError(f"{name}.{label} must be a finite number")
    if not -90.0 <= lat <= 90.0:
        raise InvalidInputError(f"{name}.lat is out of range (-90 to 90)")
    if not -180.0 <= lon <= 180.0:
        raise InvalidInputError(f"{name}.lon is out of range (-180 to 180)")
    return float(lat), float(lon)


def _snap(graph, lat, lon, name, bbox):
    if bbox is not None:
        left, bottom, right, top = bbox
        if not (left <= lon <= right and bottom <= lat <= top):
            raise OutsideAreaError(f"{name} is outside the map area")
    try:
        return graph.nearest_node(lat, lon, max_m=SNAP_M)
    except ValueError as exc:
        raise NoRoadNearbyError(f"{name}: no mapped road within {SNAP_M:.0f} m") from exc


def _reset_mask(graph, reset_set):
    """Boolean list: True for reset nodes. Accepts a set/list of node ids or a bool list."""
    n = len(graph.nodes)
    if isinstance(reset_set, (list, tuple)) and len(reset_set) == n and (
        n == 0 or isinstance(reset_set[0], bool)
    ):
        return list(reset_set)
    mask = [False] * n
    for v in reset_set:
        mask[int(v)] = True
    return mask


def _edge_len(graph, u, v):
    best = None
    for e in graph.adj[u]:
        if e[0] == v and (best is None or e[1] < best):
            best = e[1]
    if best is None:
        raise ValueError(f"no edge {u} -> {v} on the path")
    return float(best)


def node_gap(path, graph, reset):
    """Longest stretch of a node path without a reset node (start counts as reset).

    Returns {longest_gap_m, start_m, end_m, start_index, end_index, length_m}.
    """
    total = 0.0
    gap = 0.0
    best = 0.0
    best_start_m = 0.0
    best_end_m = 0.0
    best_start_i = 0
    best_end_i = 0
    seg_start_i = 0
    for i in range(len(path) - 1):
        u, v = path[i], path[i + 1]
        length = _edge_len(graph, u, v)
        total += length
        gap += length
        if gap > best:
            best = gap
            best_start_m = total - gap
            best_end_m = total
            best_start_i = seg_start_i
            best_end_i = i + 1
        if reset[v]:
            gap = 0.0
            seg_start_i = i + 1
    return {
        "longest_gap_m": best,
        "start_m": best_start_m,
        "end_m": best_end_m,
        "start_index": best_start_i,
        "end_index": best_end_i,
        "length_m": total,
    }


def _simplify(coords, tol_m=SIMPLIFY_M):
    """Douglas-Peucker on [[lon, lat], ...] using a local flat projection in metres."""
    if len(coords) <= 2:
        return [list(c) for c in coords]
    lat0 = math.radians(coords[0][1])
    kx = 111320.0 * math.cos(lat0)
    ky = 110540.0
    lon0, lat_e0 = coords[0][0], coords[0][1]
    xs = [(c[0] - lon0) * kx for c in coords]
    ys = [(c[1] - lat_e0) * ky for c in coords]
    n = len(coords)
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    tol2 = tol_m * tol_m
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        ax, ay, bx, by = xs[a], ys[a], xs[b], ys[b]
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        far = -1.0
        far_i = -1
        for i in range(a + 1, b):
            if seg2 <= 0:
                d2 = (xs[i] - ax) ** 2 + (ys[i] - ay) ** 2
            else:
                t = ((xs[i] - ax) * dx + (ys[i] - ay) * dy) / seg2
                t = 0.0 if t < 0.0 else (1.0 if t > 1.0 else t)
                px = ax + t * dx
                py = ay + t * dy
                d2 = (xs[i] - px) ** 2 + (ys[i] - py) ** 2
            if d2 > far:
                far = d2
                far_i = i
        if far > tol2 and far_i > 0:
            keep[far_i] = True
            stack.append((a, far_i))
            stack.append((far_i, b))
    out = []
    for i, c in enumerate(coords):
        if keep[i]:
            pt = [round(float(c[0]), 5), round(float(c[1]), 5)]
            if not out or out[-1] != pt:
                out.append(pt)
    if not out:
        out = [[round(float(coords[0][0]), 5), round(float(coords[0][1]), 5)]]
    return out


def _node_polyline_latlon(path, graph):
    nodes = graph.nodes
    return [[nodes[v][0], nodes[v][1]] for v in path]


def _geometry(path, graph):
    lonlat = [[nodes_pt[1], nodes_pt[0]] for nodes_pt in _node_polyline_latlon(path, graph)]
    return _simplify(lonlat)


def _gap_segment(path, gap, graph):
    seg_path = path[gap["start_index"]: gap["end_index"] + 1]
    if not seg_path:
        seg_path = [path[min(gap["start_index"], len(path) - 1)]]
    nodes = graph.nodes
    lonlat = [[nodes[v][1], nodes[v][0]] for v in seg_path]
    return {
        "start_m": int(round(gap["start_m"])),
        "end_m": int(round(gap["end_m"])),
        "geometry": _simplify(lonlat),
    }


def _route_stops_along(latlon, stops_index, stops_meta, radius):
    """Counting stops within radius of the route, first time seen along it, in order."""
    if stops_index is None:
        return []
    seen = set()
    out = []
    for lat, lon, dist in sample_polyline(latlon, step=SAMPLE_STEP_M):
        for sid in stops_index.near_ids(lat, lon, radius):
            if sid in seen:
                continue
            seen.add(sid)
            s = stops_meta[sid]
            out.append(
                {
                    "at_m": int(round(dist)),
                    "name": s["name"],
                    "kind": s["kind"],
                    "hours_confirmed": bool(s["hours_confirmed"]),
                }
            )
    return out


def _stops_near(latlon, stops_index, radius):
    if stops_index is None:
        return set()
    ids = set()
    for lat, lon, _dist in sample_polyline(latlon, step=SAMPLE_STEP_M):
        ids.update(stops_index.near_ids(lat, lon, radius))
    return ids


def _corridor_out(c):
    if c is None:
        return None
    return int(c) if float(c).is_integer() else c


def _path_cum(path, graph):
    """Distance along the path to each of its nodes (metres)."""
    cum = [0.0]
    for i in range(len(path) - 1):
        cum.append(cum[-1] + _edge_len(graph, path[i], path[i + 1]))
    return cum


def _near_spans(path, graph, reset, cum):
    """Stretches where consecutive path nodes are reset nodes, as [[from_m, to_m], ...].

    An isolated reset node gives a zero-length span [at_m, at_m]. These spans are
    exactly where the gap is zero: the longest gap is the largest stretch from the
    start to the first span, between spans, or from the last span to the end.
    """
    spans = []
    run_start = None
    prev = None
    for i in range(len(path)):
        if not reset[path[i]]:
            continue
        if run_start is not None and i == prev + 1:
            prev = i
            continue
        if run_start is not None:
            spans.append((run_start, prev))
        run_start = i
        prev = i
    if run_start is not None:
        spans.append((run_start, prev))
    return [[round(cum[a], 1), round(cum[b], 1)] for a, b in spans]


def _norm_place_name(name):
    """Name ignoring case and spaces; '' means no name ('Unnamed' counts as no name)."""
    if name is None:
        return ""
    text = str(name).strip()
    if not text or text.lower() == "unnamed":
        return ""
    return "".join(ch for ch in text.lower() if not ch.isspace())


def _route_places(path, graph, reset, cum, stops_index, stops_meta):
    """Distinct mapped places that cause the resets along a node path, in route order.

    For every reset node on the path, take the counting stops within 100 m of that
    node (same radius and haversine distance as StopIndex). Duplicates (same kind,
    within 60 m, same name ignoring case and spaces or at least one unnamed) are
    merged for this list only.
    """
    if stops_index is None or not stops_meta:
        return []
    counting = [s for s in stops_meta if s.get("counts", True)]
    nodes = graph.nodes
    best = {}  # counting stop index -> (distance to node, path index)
    for i, v in enumerate(path):
        if not reset[v]:
            continue
        lat, lon = nodes[v][0], nodes[v][1]
        for sid in stops_index.near_ids(lat, lon, STOPS_ALONG_M):
            s = counting[sid]
            d = haversine_m(lat, lon, float(s["lat"]), float(s["lon"]))
            cur = best.get(sid)
            if cur is None or d < cur[0] or (d == cur[0] and i < cur[1]):
                best[sid] = (d, i)
    entries = []
    for sid, (_d, i) in best.items():
        s = counting[sid]
        name = _norm_place_name(s.get("name"))
        entries.append(
            {
                "id": s.get("id") or f"{float(s['lat']):.5f},{float(s['lon']):.5f}",
                "name": str(s["name"]).strip() if name else None,
                "kind": s["kind"],
                "hours_tagged_24_7": bool(s.get("hours_tagged_24_7", False)),
                "lat": round(float(s["lat"]), 5),
                "lon": round(float(s["lon"]), 5),
                "at_m": int(round(cum[i])),
            }
        )
    entries.sort(key=lambda x: (x["at_m"], x["id"]))
    merged = []
    for e in entries:
        target = None
        for m in merged:
            if m["kind"] != e["kind"]:
                continue
            if haversine_m(m["lat"], m["lon"], e["lat"], e["lon"]) > PLACES_MERGE_M:
                continue
            n1, n2 = _norm_place_name(m["name"]), _norm_place_name(e["name"])
            if n1 == n2 or n1 == "" or n2 == "":
                target = m
                break
        if target is None:
            merged.append(e)
        else:
            if target["name"] is None and e["name"] is not None:
                target["name"] = e["name"]
            target["hours_tagged_24_7"] = target["hours_tagged_24_7"] or e["hours_tagged_24_7"]
            if e["at_m"] < target["at_m"]:
                target["at_m"] = e["at_m"]
    merged.sort(key=lambda x: (x["at_m"], x["id"]))
    return [
        {
            "id": m["id"],
            "name": m["name"],
            "kind": m["kind"],
            "hours_tagged_24_7": m["hours_tagged_24_7"],
            "lat": m["lat"],
            "lon": m["lon"],
            "at_m": m["at_m"],
        }
        for m in merged
    ]


def _stop_key(s):
    """The id a place entry uses for a counting stop (same rule as _route_places)."""
    return s.get("id") or f"{float(s['lat']):.5f},{float(s['lon']):.5f}"


def _place_groups(counting):
    """City-wide merged place groups: connected components of the merge rule.

    Merge rule (same as places): same kind, within PLACES_MERGE_M, same name
    ignoring case and spaces or at least one unnamed. Groups are computed over
    the whole city, so they do not depend on the route.
    Returns (stop_groups, group_keys): group index per counting stop, and a
    deterministic key (smallest stop id) per group.
    """
    n = len(counting)
    cell = 0.001  # about 110 m, larger than PLACES_MERGE_M
    grid = {}
    for i, s in enumerate(counting):
        key = (
            s["kind"],
            int(math.floor(float(s["lat"]) / cell)),
            int(math.floor(float(s["lon"]) / cell)),
        )
        grid.setdefault(key, []).append(i)
    parent = list(range(n))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    for i, s in enumerate(counting):
        lat, lon = float(s["lat"]), float(s["lon"])
        cy = int(math.floor(lat / cell))
        cx = int(math.floor(lon / cell))
        n1 = _norm_place_name(s.get("name"))
        for gy in (cy - 1, cy, cy + 1):
            for gx in (cx - 1, cx, cx + 1):
                for j in grid.get((s["kind"], gy, gx), ()):
                    if j <= i:
                        continue
                    t = counting[j]
                    if haversine_m(lat, lon, float(t["lat"]), float(t["lon"])) > PLACES_MERGE_M:
                        continue
                    n2 = _norm_place_name(t.get("name"))
                    if n1 == n2 or n1 == "" or n2 == "":
                        union(i, j)

    root_to_group = {}
    stop_groups = []
    group_keys = []
    for i, s in enumerate(counting):
        r = find(i)
        if r not in root_to_group:
            root_to_group[r] = len(group_keys)
            group_keys.append(_stop_key(s))
        else:
            g = root_to_group[r]
            key = _stop_key(s)
            if key < group_keys[g]:
                group_keys[g] = key
        stop_groups.append(root_to_group[r])
    return stop_groups, group_keys


def _backup_data_for(meta, graph, reset, stops_meta, stops_index):
    """City-wide place groups and the places near every reset node (cached on meta).

    For each reset node, the groups of the counting stops within 100 m. If a
    rounding edge case leaves a reset node with no place, it gets its nearest
    counting stop.
    """
    sig = (id(graph), hash(bytes(reset)))
    cache = meta.get("_backup_cache")
    if isinstance(cache, dict) and cache.get("sig") == sig:
        return cache["data"]
    counting = [s for s in stops_meta if s.get("counts", True)]
    if not counting or stops_index is None:
        data = {"node_groups": {}, "stop_key_to_group": {}, "group_keys": []}
    else:
        stop_groups, group_keys = _place_groups(counting)
        stop_key_to_group = {}
        for i, s in enumerate(counting):
            stop_key_to_group[_stop_key(s)] = stop_groups[i]
        nodes = graph.nodes
        node_groups = {}
        for v, is_reset in enumerate(reset):
            if not is_reset:
                continue
            lat, lon = nodes[v][0], nodes[v][1]
            ids = stops_index.near_ids(lat, lon, STOPS_ALONG_M)
            gs = sorted({stop_groups[sid] for sid in ids})
            if not gs:
                best_i = -1
                best_d = math.inf
                for i, s in enumerate(counting):
                    d = haversine_m(lat, lon, float(s["lat"]), float(s["lon"]))
                    if d < best_d:
                        best_d = d
                        best_i = i
                if best_i >= 0:
                    gs = [stop_groups[best_i]]
            if gs:
                node_groups[v] = tuple(gs)
        data = {
            "node_groups": node_groups,
            "stop_key_to_group": stop_key_to_group,
            "group_keys": group_keys,
        }
    meta["_backup_cache"] = {"sig": sig, "data": data}
    return data


def report_context(graph, meta, reset_set):
    """Cached mapping used to leave reported places out of a plan.

    Uses the same city-wide merged place groups as the backup gap (same kind,
    within 60 m, same or missing name). For every reset node, the groups of
    counting stops within 100 m of that node (no nearest-stop fallback here:
    a reset node stays a reset node only if a usable place is within 100 m).
    """
    reset = _reset_mask(graph, reset_set)
    stops_meta = meta.get("stops") or []
    sig = (id(graph), hash(bytes(reset)), id(stops_meta), len(stops_meta))
    cache = meta.get("_report_ctx")
    if isinstance(cache, dict) and cache.get("sig") == sig:
        return cache["ctx"]
    counting = [s for s in stops_meta if s.get("counts", True)]
    stop_groups, group_keys = _place_groups(counting)
    stop_key_to_group = {}
    group_names = {}
    for i, s in enumerate(counting):
        key = _stop_key(s)
        g = stop_groups[i]
        stop_key_to_group[key] = g
        if g not in group_names and _norm_place_name(s.get("name")):
            group_names[g] = str(s["name"]).strip()
    node_groups = {}
    if counting:
        stops_index = StopIndex(counting)
        nodes = graph.nodes
        for v, is_reset in enumerate(reset):
            if not is_reset:
                continue
            lat, lon = nodes[v][0], nodes[v][1]
            ids = stops_index.near_ids(lat, lon, STOPS_ALONG_M)
            gs = tuple(sorted({stop_groups[sid] for sid in ids}))
            if gs:
                node_groups[v] = gs
    ctx = {
        "counting": counting,
        "stop_groups": stop_groups,
        "group_keys": group_keys,
        "stop_key_to_group": stop_key_to_group,
        "group_names": group_names,
        "node_groups": node_groups,
    }
    meta["_report_ctx"] = {"sig": sig, "ctx": ctx}
    return ctx


def apply_closed_places(graph, meta, reset_set, closed_place_ids):
    """Return (meta_for_plan, reset_set_for_plan, left_out_ids).

    closed_place_ids are ids whose latest current report is closed or no_entry.
    The merged place from the city-wide groups is removed once; a reset node
    stays a reset node only if another usable place is within 100 m. With no
    matching closed place, the original meta and reset_set are returned as is.
    """
    ids = [str(x) for x in (closed_place_ids or [])]
    if not ids:
        return meta, reset_set, []
    ctx = report_context(graph, meta, reset_set)
    closed_groups = set()
    left_out = []
    for pid in ids:
        g = ctx["stop_key_to_group"].get(pid)
        if g is None:
            continue
        if g not in closed_groups:
            closed_groups.add(g)
            left_out.append(pid)
    if not closed_groups:
        return meta, reset_set, []
    usable = [
        s for i, s in enumerate(ctx["counting"]) if ctx["stop_groups"][i] not in closed_groups
    ]
    new_meta = {k: v for k, v in meta.items() if k not in ("_backup_cache", "_report_ctx")}
    new_meta["stops"] = usable
    new_reset = [
        v
        for v, groups in ctx["node_groups"].items()
        if any(g not in closed_groups for g in groups)
    ]
    return new_meta, new_reset, left_out


def _merge_intervals(spans):
    """Sorted, merged [from_m, to_m] intervals (touching or overlapping merge)."""
    if not spans:
        return []
    ordered = sorted(spans)
    out = [list(ordered[0])]
    for f, t in ordered[1:]:
        if f <= out[-1][1]:
            if t > out[-1][1]:
                out[-1][1] = t
        else:
            out.append([f, t])
    return out


def _gap_from_spans(spans, total):
    """Longest gap when resets happen at the given (sorted, merged) spans.

    The start counts as a reset (the pickup is a place to start from).
    """
    if not spans:
        return total
    best = max(0.0, spans[0][0])
    prev_end = spans[0][1]
    for f, t in spans[1:]:
        gap = f - prev_end
        if gap > best:
            best = gap
        if t > prev_end:
            prev_end = t
    tail = total - prev_end
    if tail > best:
        best = tail
    return best


def _place_spans_on_path(path, cum, node_groups):
    """group -> list of [from_m, to_m] runs of consecutive path nodes near it."""
    idx_by_group = {}
    for i, v in enumerate(path):
        gs = node_groups.get(v)
        if not gs:
            continue
        for g in gs:
            idx_by_group.setdefault(g, []).append(i)
    spans = {}
    for g, idxs in idx_by_group.items():
        runs = []
        start = prev = idxs[0]
        for i in idxs[1:]:
            if i == prev + 1:
                prev = i
                continue
            runs.append([cum[start], cum[prev]])
            start = prev = i
        runs.append([cum[start], cum[prev]])
        spans[g] = runs
    return spans


def _route_backup(path, cum, backup_data, places, longest_gap_raw):
    """Backup gap of a path: worst longest gap when exactly one of its places is closed.

    Returns {backup_gap_m, backup_worst_place_id, place_spans, _backup_gap_raw}.
    """
    node_groups = backup_data["node_groups"]
    group_keys = backup_data["group_keys"]
    total = cum[-1] if cum else 0.0
    spans_by_group = _place_spans_on_path(path, cum, node_groups) if node_groups else {}
    place_id_by_group = {}
    for p in places:
        g = backup_data["stop_key_to_group"].get(p["id"])
        if g is not None and g not in place_id_by_group:
            place_id_by_group[g] = p["id"]

    if not spans_by_group:
        return {
            "backup_gap_m": int(round(longest_gap_raw)),
            "backup_worst_place_id": None,
            "place_spans": {},
            "_backup_gap_raw": longest_gap_raw,
        }

    worst_gap = -1.0
    worst_group = None
    for g in sorted(spans_by_group, key=lambda x: (group_keys[x] if x < len(group_keys) else "", x)):
        remaining = []
        for gg, runs in spans_by_group.items():
            if gg != g:
                remaining.extend(runs)
        gap = _gap_from_spans(_merge_intervals(remaining), total)
        if gap > worst_gap + 1e-9:
            worst_gap = gap
            worst_group = g

    place_spans = {}
    for g, runs in spans_by_group.items():
        pid = place_id_by_group.get(g, group_keys[g] if g < len(group_keys) else str(g))
        place_spans[pid] = [[round(a, 1), round(b, 1)] for a, b in runs]
    worst_pid = place_id_by_group.get(
        worst_group, group_keys[worst_group] if worst_group < len(group_keys) else str(worst_group)
    )
    return {
        "backup_gap_m": int(round(worst_gap)),
        "backup_worst_place_id": worst_pid,
        "place_spans": place_spans,
        "_backup_gap_raw": worst_gap,
    }


def separate_spots(places):
    """Separate spots along a route (the 200 m rule from 3d).

    Walk the places in order of at_m; the first place starts spot 1, and a
    place starts a new spot only when it is at least 200 m along the route
    from the place that started the current spot. Same as countSeparateSpots
    in src/data/api.ts.
    """
    if not places:
        return 0
    ordered = sorted(places, key=lambda p: p["at_m"])
    spots = 1
    spot_start = ordered[0]["at_m"]
    for p in ordered[1:]:
        if p["at_m"] - spot_start >= SPOT_SEPARATION_M:
            spots += 1
            spot_start = p["at_m"]
    return spots


def _check_max_extra_minutes(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise InvalidInputError("max_extra_minutes must be a number from 0 to 15")
    if value < 0 or value > 15:
        raise InvalidInputError("max_extra_minutes must be a number from 0 to 15")
    return float(value)


def recommend(result, max_extra_minutes):
    """Apply the delivery-app rule to a finished plan result (see API.md)."""
    limit = _check_max_extra_minutes(max_extra_minutes)
    fastest = result["fastest"]
    fast_min = fastest["minutes"]
    fast_spots = separate_spots(fastest.get("places") or [])

    entries = [{"path": "fastest", "route": fastest}]
    for o in result.get("options", []):
        if o.get("feasible"):
            entries.append({"path": str(o["limit_m"]), "route": o})
    for i, h in enumerate(result.get("help_routes", [])):
        entries.append({"path": f"help-{i}", "route": h})
    for i, b in enumerate(result.get("backup_routes", [])):
        entries.append({"path": f"backup-{i}", "route": b})

    eligible = []
    for e in entries:
        r = e["route"]
        extra = round(r["minutes"] - fast_min, 1)
        if extra > limit + 1e-9:
            continue
        if separate_spots(r.get("places") or []) < fast_spots:
            continue
        eligible.append(e)
    best = min(
        eligible,
        key=lambda e: (
            e["route"]["longest_gap_m"],
            e["route"].get("backup_gap_m", e["route"]["longest_gap_m"]),
            e["route"]["minutes"],
        ),
    )
    if best["route"]["longest_gap_m"] < fastest["longest_gap_m"]:
        chosen = best
    else:
        chosen = entries[0]
    r = chosen["route"]
    extra_minutes = round(r["minutes"] - fast_min, 1)
    places = r.get("places") or []
    return {
        "path": chosen["path"],
        "minutes": r["minutes"],
        "extra_minutes": extra_minutes,
        "distance_m": r["distance_m"],
        "extra_distance_m": r["distance_m"] - fastest["distance_m"],
        "longest_gap_m": r["longest_gap_m"],
        "fastest_longest_gap_m": fastest["longest_gap_m"],
        "backup_gap_m": r.get("backup_gap_m"),
        "places": len(places),
        "spots": separate_spots(places),
        "changed": chosen["path"] != "fastest",
    }


def plan(
    graph,
    meta,
    reset_set,
    pickup,
    drop,
    limits=LIMITS,
    max_trip_m=DEFAULT_MAX_TRIP_M,
    time_budget_s=TIME_BUDGET_S,
    help_time_budget_s=HELP_TIME_BUDGET_S,
    backup_time_budget_s=BACKUP_TIME_BUDGET_S,
    max_extra_minutes=None,
    node_road=None,
):
    """Plan a trip. Returns a JSON-ready dict; raises a PlanError subclass on bad input.

    The fastest route is computed first and is not limited by the budget. All
    gap-limited options share one budget of time_budget_s seconds: when it runs
    out, the remaining limits come back with feasible: null and
    reason: "time_budget", and the response has partial: true.

    After the options, near_help runs for each weight in HELP_WEIGHTS with its own
    budget of help_time_budget_s seconds; routes that are a little slower and pass
    more mapped places go in help_routes (never inside options). When that budget
    runs out, help_partial is true and the routes that finished are kept.
    """
    limits = list(limits)
    if max_extra_minutes is not None:
        _check_max_extra_minutes(max_extra_minutes)
    pickup_pt = _parse_point(pickup, "pickup")
    drop_pt = _parse_point(drop, "drop")

    bbox = graph.bbox
    if bbox is None and meta.get("bbox") is not None:
        bbox = tuple(meta["bbox"])
    s = _snap(graph, pickup_pt[0], pickup_pt[1], "pickup", bbox)
    t = _snap(graph, drop_pt[0], drop_pt[1], "drop", bbox)

    straight = haversine_m(pickup_pt[0], pickup_pt[1], drop_pt[0], drop_pt[1])
    if straight > max_trip_m:
        raise TooFarError(
            f"pickup and drop are {straight:.0f} m apart in a straight line; "
            f"trips longer than {max_trip_m:.0f} m are not supported"
        )

    reset = _reset_mask(graph, reset_set)
    stops_meta = meta.get("stops") or []
    stops_index = StopIndex(stops_meta) if stops_meta else None
    backup_data = _backup_data_for(meta, graph, reset, stops_meta, stops_index)

    old_reset = graph.reset
    graph.reset = reset
    try:
        fast = fastest(s, t, graph, corridor_km=CORRIDOR_KM)
        if fast is None:
            raise NoRouteError("no road route connects pickup and drop")

        fast_gap = node_gap(fast["path"], graph, reset)
        fast_minutes = round(fast["time_s"] / 60.0, 1)

        def route_fields(path, time_s, length_m, gap, corridor):
            latlon = _node_polyline_latlon(path, graph)
            cum = _path_cum(path, graph)
            places = _route_places(path, graph, reset, cum, stops_index, stops_meta)
            places, places_reachable = add_road_access(graph, path, places)
            backup = _route_backup(path, cum, backup_data, places, gap["longest_gap_m"])
            geometry = _geometry(path, graph)
            return {
                "minutes": round(time_s / 60.0, 1),
                "distance_m": int(round(length_m)),
                "longest_gap_m": int(round(gap["longest_gap_m"])),
                "geometry": geometry,
                "road_names": road_name_runs(path, graph, geometry, node_road),
                "gap_segment": _gap_segment(path, gap, graph),
                "stops_along": _route_stops_along(latlon, stops_index, stops_meta, STOPS_ALONG_M),
                "near_spans": _near_spans(path, graph, reset, cum),
                "places": places,
                "places_reachable": places_reachable,
                "backup_gap_m": backup["backup_gap_m"],
                "backup_worst_place_id": backup["backup_worst_place_id"],
                "place_spans": backup["place_spans"],
                "_backup_gap_raw": backup["_backup_gap_raw"],
                "_corridor": corridor,
                "_latlon": latlon,
                "_path": path,
            }

        fast_fields = route_fields(
            fast["path"], fast["time_s"], fast["length_m"], fast_gap, fast.get("corridor_used_km")
        )
        fastest_out = {
            "minutes": fast_fields["minutes"],
            "distance_m": fast_fields["distance_m"],
            "longest_gap_m": fast_fields["longest_gap_m"],
            "geometry": fast_fields["geometry"],
            "road_names": fast_fields["road_names"],
            "gap_segment": fast_fields["gap_segment"],
            "stops_along": fast_fields["stops_along"],
            "near_spans": fast_fields["near_spans"],
            "places": fast_fields["places"],
            "places_reachable": fast_fields["places_reachable"],
            "backup_gap_m": fast_fields["backup_gap_m"],
            "backup_worst_place_id": fast_fields["backup_worst_place_id"],
            "place_spans": fast_fields["place_spans"],
        }

        options = []
        option_routes = []  # (minutes, places count, node path) for every feasible option
        prev_gap = fast_gap
        prev_fields = fast_fields
        routes_for_stops = [fast_fields["_latlon"]]
        dead = False
        deadline = time.monotonic() + time_budget_s
        timed_out = False

        for L in limits:
            if dead:
                options.append(_infeasible_option(L, REASON_NONE_NEAR))
                continue
            if timed_out:
                options.append(_pending_option(L, REASON_TIME_BUDGET))
                continue
            if prev_gap["longest_gap_m"] <= L:
                fields = prev_fields
            else:
                if time.monotonic() > deadline:
                    timed_out = True
                    options.append(_pending_option(L, REASON_TIME_BUDGET))
                    continue
                try:
                    # Options only look within 4 km of the straight line; never the whole city.
                    res = gap_limited(
                        s, t, L, graph, corridor_km=CORRIDOR_KM, deadline=deadline, allow_no_corridor=False
                    )
                except SearchTimeout:
                    timed_out = True
                    options.append(_pending_option(L, REASON_TIME_BUDGET))
                    continue
                if res is None:
                    # A stricter limit cannot be feasible when this one is not.
                    dead = True
                    options.append(_infeasible_option(L, REASON_NONE_NEAR))
                    continue
                gap = node_gap(res["path"], graph, reset)
                fields = route_fields(
                    res["path"], res["time_s"], res["length_m"], gap, res.get("corridor_used_km")
                )
                prev_gap = gap
                prev_fields = fields
                routes_for_stops.append(fields["_latlon"])
            minutes = fields["minutes"]
            option_routes.append((minutes, len(fields["places"]), fields["_path"]))
            options.append(
                {
                    "limit_m": L,
                    "feasible": True,
                    "reason": None,
                    "minutes": minutes,
                    "extra_minutes": round(minutes - fast_minutes, 1),
                    "distance_m": fields["distance_m"],
                    "longest_gap_m": fields["longest_gap_m"],
                    "geometry": fields["geometry"],
                    "road_names": fields["road_names"],
                    "gap_segment": fields["gap_segment"],
                    "stops_along": fields["stops_along"],
                    "near_spans": fields["near_spans"],
                    "places": fields["places"],
                    "places_reachable": fields["places_reachable"],
                    "backup_gap_m": fields["backup_gap_m"],
                    "backup_worst_place_id": fields["backup_worst_place_id"],
                    "place_spans": fields["place_spans"],
                    "corridor_used_km": _corridor_out(fields["_corridor"]),
                }
            )

        # ---- near-help routes: a little slower, more mapped places to stop ----
        help_routes = []
        help_partial = False
        seen_paths = {tuple(fast["path"])}
        for _minutes, _places, path in option_routes:
            seen_paths.add(tuple(path))
        help_candidates = []
        help_deadline = time.monotonic() + help_time_budget_s
        for weight in HELP_WEIGHTS:
            if time.monotonic() > help_deadline:
                help_partial = True
                break
            try:
                res = near_help(
                    s, t, weight, graph, corridor_km=CORRIDOR_KM, deadline=help_deadline
                )
            except SearchTimeout:
                help_partial = True
                break
            if res is None:
                continue
            key = tuple(res["path"])
            if key in seen_paths:
                continue
            seen_paths.add(key)
            gap = node_gap(res["path"], graph, reset)
            fields = route_fields(
                res["path"], res["time_s"], res["length_m"], gap, res.get("corridor_used_km")
            )
            minutes = fields["minutes"]
            if minutes - fast_minutes > HELP_MAX_EXTRA_MIN + 1e-9:
                continue
            help_candidates.append(
                {
                    "fields": fields,
                    "minutes": minutes,
                    "places": len(fields["places"]),
                }
            )
        base_routes = [(fast_minutes, len(fast_fields["places"]))]
        base_routes.extend((m, p) for m, p, _path in option_routes)
        frontier = []
        for cand in sorted(help_candidates, key=lambda c: (c["minutes"], -c["places"])):
            max_places = 0
            for m, p in base_routes:
                if m <= cand["minutes"] + 1e-9 and p > max_places:
                    max_places = p
            for f in frontier:
                if f["minutes"] <= cand["minutes"] + 1e-9 and f["places"] > max_places:
                    max_places = f["places"]
            if cand["places"] > max_places:
                frontier.append(cand)
        chosen = sorted(frontier, key=lambda c: (-c["places"], c["minutes"]))[:2]
        for cand in sorted(chosen, key=lambda c: (c["minutes"], -c["places"])):
            fields = cand["fields"]
            help_routes.append(
                {
                    "minutes": fields["minutes"],
                    "extra_minutes": round(fields["minutes"] - fast_minutes, 1),
                    "distance_m": fields["distance_m"],
                    "longest_gap_m": fields["longest_gap_m"],
                    "geometry": fields["geometry"],
                    "road_names": fields["road_names"],
                    "gap_segment": fields["gap_segment"],
                    "stops_along": fields["stops_along"],
                    "near_spans": fields["near_spans"],
                    "places": fields["places"],
                    "places_reachable": fields["places_reachable"],
                    "backup_gap_m": fields["backup_gap_m"],
                    "backup_worst_place_id": fields["backup_worst_place_id"],
                    "place_spans": fields["place_spans"],
                    "corridor_used_km": _corridor_out(fields["_corridor"]),
                }
            )

        # ---- backup-limited routes: survive any one place being closed ----
        backup_routes = []
        backup_candidates = []
        candidate_by_key = {}
        backup_partial = False
        backup_deadline = time.monotonic() + backup_time_budget_s
        last_backup = None  # [path tuple, fields, limit] of the last found backup optimum
        backup_seen_paths = set(seen_paths)
        for L in limits:
            if last_backup is not None and last_backup[1]["_backup_gap_raw"] <= L + 1e-9:
                # The previous optimum already holds this limit, and a stricter
                # limit cannot have a quicker route, so it is the optimum here too.
                last_backup[2] = L
                cand = candidate_by_key.get(last_backup[0])
                if cand is not None:
                    cand["limit_m"] = L
                continue
            if time.monotonic() > backup_deadline:
                backup_partial = True
                break
            try:
                res = backup_limited(
                    s,
                    t,
                    L,
                    graph,
                    node_places=backup_data["node_groups"],
                    corridor_km=CORRIDOR_KM,
                    deadline=backup_deadline,
                    allow_no_corridor=False,
                )
            except SearchTimeout:
                backup_partial = True
                break
            if res is None:
                # A stricter limit cannot be feasible when this one is not.
                break
            key = tuple(res["path"])
            if key in backup_seen_paths:
                # Already returned as another route; it can still stand in for smaller limits.
                gap = node_gap(res["path"], graph, reset)
                fields = route_fields(
                    res["path"], res["time_s"], res["length_m"], gap, res.get("corridor_used_km")
                )
                last_backup = [key, fields, L]
                continue
            backup_seen_paths.add(key)
            gap = node_gap(res["path"], graph, reset)
            fields = route_fields(
                res["path"], res["time_s"], res["length_m"], gap, res.get("corridor_used_km")
            )
            last_backup = [key, fields, L]
            if fields["minutes"] - fast_minutes > BACKUP_MAX_EXTRA_MIN + 1e-9:
                continue
            cand = {"fields": fields, "limit_m": L, "key": key}
            backup_candidates.append(cand)
            candidate_by_key[key] = cand

        # Keep a backup route only if its backup gap is at least 25% shorter
        # than every returned path as quick or quicker, at most 2, shortest first.
        if backup_candidates:
            base_paths = [
                (fast_fields["minutes"], fast_fields["_backup_gap_raw"]),
            ]
            for opt_out in options:
                if opt_out.get("feasible"):
                    base_paths.append((opt_out["minutes"], opt_out["backup_gap_m"]))
            for h in help_routes:
                base_paths.append((h["minutes"], h["backup_gap_m"]))
            valid = []
            for cand in backup_candidates:
                f = cand["fields"]
                mine_min = f["minutes"]
                mine_gap = f["_backup_gap_raw"]
                ok = True
                for m, gap_val in base_paths:
                    if m <= mine_min + 1e-9 and mine_gap > gap_val * (1.0 - BACKUP_MIN_GAIN) + 1e-9:
                        ok = False
                        break
                if not ok:
                    continue
                for other in backup_candidates:
                    if other is cand:
                        continue
                    om = other["fields"]["minutes"]
                    og = other["fields"]["_backup_gap_raw"]
                    if om <= mine_min + 1e-9 and mine_gap > og * (1.0 - BACKUP_MIN_GAIN) + 1e-9:
                        ok = False
                        break
                if ok:
                    valid.append(cand)
            valid.sort(key=lambda c: (c["fields"]["_backup_gap_raw"], c["fields"]["minutes"]))
            for cand in valid[:BACKUP_MAX_ROUTES]:
                f = cand["fields"]
                backup_routes.append(
                    {
                        "limit_m": cand["limit_m"],
                        "minutes": f["minutes"],
                        "extra_minutes": round(f["minutes"] - fast_minutes, 1),
                        "distance_m": f["distance_m"],
                        "longest_gap_m": f["longest_gap_m"],
                        "geometry": f["geometry"],
                        "road_names": f["road_names"],
                        "gap_segment": f["gap_segment"],
                        "stops_along": f["stops_along"],
                        "near_spans": f["near_spans"],
                        "places": f["places"],
                        "places_reachable": f["places_reachable"],
                        "backup_gap_m": f["backup_gap_m"],
                        "backup_worst_place_id": f["backup_worst_place_id"],
                        "place_spans": f["place_spans"],
                        "corridor_used_km": _corridor_out(f["_corridor"]),
                    }
                )

        union_ids = set()
        for latlon in routes_for_stops:
            union_ids |= _stops_near(latlon, stops_index, STOPS_UNION_M)
        stops_out = []
        for sid in union_ids:
            st = stops_meta[sid]
            stops_out.append(
                {
                    "lat": round(float(st["lat"]), 5),
                    "lon": round(float(st["lon"]), 5),
                    "kind": st["kind"],
                    "name": st["name"],
                    "hours_confirmed": bool(st["hours_confirmed"]),
                }
            )
        stops_out.sort(key=lambda x: (x["name"] or "", x["kind"], x["lat"], x["lon"]))
    finally:
        graph.reset = old_reset

    result = {
        "city": meta.get("id"),
        "definition": meta.get("definition"),
        "definition_label": meta.get("definition_label"),
        "straight_line_m": int(round(straight)),
        "limits_m": limits,
        "fastest": fastest_out,
        "options": options,
        "stops": stops_out,
        "corridor_km_used": _corridor_out(fast_fields["_corridor"]),
        "partial": timed_out,
        "help_routes": help_routes,
        "help_partial": help_partial,
        "backup_routes": backup_routes,
        "backup_partial": backup_partial,
    }
    if max_extra_minutes is not None:
        result["recommended"] = recommend(result, max_extra_minutes)
    return result


def _infeasible_option(L, reason):
    return {
        "limit_m": L,
        "feasible": False,
        "reason": reason,
        "minutes": None,
        "extra_minutes": None,
        "distance_m": None,
        "longest_gap_m": None,
        "geometry": None,
        "gap_segment": None,
        "stops_along": None,
        "corridor_used_km": None,
    }


def _pending_option(L, reason):
    """An option the time budget did not reach: feasibility is unknown."""
    option = _infeasible_option(L, reason)
    option["feasible"] = None
    return option
