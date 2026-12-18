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

from .graph import haversine_m
from .router import LIMITS, SearchTimeout, fastest, gap_limited, near_help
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
            return {
                "minutes": round(time_s / 60.0, 1),
                "distance_m": int(round(length_m)),
                "longest_gap_m": int(round(gap["longest_gap_m"])),
                "geometry": _geometry(path, graph),
                "gap_segment": _gap_segment(path, gap, graph),
                "stops_along": _route_stops_along(latlon, stops_index, stops_meta, STOPS_ALONG_M),
                "near_spans": _near_spans(path, graph, reset, cum),
                "places": _route_places(path, graph, reset, cum, stops_index, stops_meta),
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
            "gap_segment": fast_fields["gap_segment"],
            "stops_along": fast_fields["stops_along"],
            "near_spans": fast_fields["near_spans"],
            "places": fast_fields["places"],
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
                    "gap_segment": fields["gap_segment"],
                    "stops_along": fields["stops_along"],
                    "near_spans": fields["near_spans"],
                    "places": fields["places"],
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
                    "gap_segment": fields["gap_segment"],
                    "stops_along": fields["stops_along"],
                    "near_spans": fields["near_spans"],
                    "places": fields["places"],
                    "corridor_used_km": _corridor_out(fields["_corridor"]),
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

    return {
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
    }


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
