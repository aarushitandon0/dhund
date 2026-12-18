"""Dhundh router: fastest search, gap-limited search and trade-off curve. Standard library only."""

from __future__ import annotations

import heapq
import math
import time as _time

from .graph import get_graph, haversine_m
from .score import longest_gap

# Gap limits in metres, tried in this order by tradeoff().
LIMITS = [3000, 2500, 2000, 1500, 1200, 1000, 800]

GAP_ROUND_M = 10.0  # round gap up to the nearest 10 m when checking dominance
DEADLINE_CHECK_POPS = 2000  # how often the gap-limited search checks its deadline


class SearchTimeout(Exception):
    """Raised by the gap-limited search when its deadline passes."""


def _round_up_gap(gap):
    return math.ceil(gap / GAP_ROUND_M) * GAP_ROUND_M


def _rebuild(prev_node, prev_edge_len, t):
    path = []
    v = t
    while v != -1:
        path.append(v)
        v = prev_node[v]
    path.reverse()
    length = 0.0
    for v in path[1:]:
        length += prev_edge_len[v]
    return path, length


def _corridor_checker(g, s, t, corridor_km):
    """Return a function node -> bool for the straight-line corridor around s-t.

    A node n is inside the corridor when
    dist(s, n) + dist(n, t) <= dist(s, t) + 2 * corridor_km (straight-line metres).
    Returns None when no corridor is set.
    """
    if corridor_km is None:
        return None
    nodes = g.nodes
    slat, slon = nodes[s][0], nodes[s][1]
    tlat, tlon = nodes[t][0], nodes[t][1]
    direct = haversine_m(slat, slon, tlat, tlon)
    slack = 2.0 * corridor_km * 1000.0

    def inside(v):
        nlat, nlon = nodes[v][0], nodes[v][1]
        return haversine_m(slat, slon, nlat, nlon) + haversine_m(nlat, nlon, tlat, tlon) <= direct + slack

    return inside


def _fastest_once(s, t, g, inside):
    adj = g.adj
    n = len(g.nodes)
    dist = [math.inf] * n
    prev = [-1] * n
    edge_len = [0.0] * n
    dist[s] = 0.0
    heap = [(0.0, s)]
    while heap:
        tm, v = heapq.heappop(heap)
        if tm > dist[v]:
            continue
        if v == t:
            path, length = _rebuild(prev, edge_len, t)
            return {"path": path, "time_s": tm, "length_m": length}
        if inside is not None and not inside(v):
            continue  # only expand nodes inside the corridor
        for w, length, time in adj[v]:
            nt = tm + time
            if nt < dist[w]:
                dist[w] = nt
                prev[w] = v
                edge_len[w] = length
                heapq.heappush(heap, (nt, w))
    return None


def fastest(s, t, g=None, corridor_km=None):
    """Plain Dijkstra on time. Returns {path, time_s, length_m, corridor_used_km} or None.

    With corridor_km, only nodes inside the straight-line corridor around s-t are
    expanded. If that finds nothing, the corridor is doubled once, then dropped
    (corridor_used_km is then 2 * corridor_km or None).
    """
    if g is None:
        g = get_graph()
    attempts = [corridor_km, corridor_km * 2.0 if corridor_km is not None else None, None]
    tried = []
    for c in attempts:
        if c in tried:
            continue
        tried.append(c)
        res = _fastest_once(s, t, g, _corridor_checker(g, s, t, c))
        if res is not None:
            res["corridor_used_km"] = c
            return res
    return None


def _gap_limited_once(s, t, L, g, inside, deadline=None):
    adj = g.adj
    reset = g.reset
    n = len(g.nodes)

    if s == t:
        return {"path": [s], "time_s": 0.0, "length_m": 0.0}

    # Flat label records. Parent pointers are indexes into these lists.
    rec_time = []
    rec_gap = []
    rec_node = []
    rec_parent = []
    rec_len = []  # total length from start to this label

    heap = []

    def push(tm, gap, v, parent, length):
        idx = len(rec_node)
        rec_time.append(tm)
        rec_gap.append(gap)
        rec_node.append(v)
        rec_parent.append(parent)
        rec_len.append(length)
        heapq.heappush(heap, (tm, gap, idx))

    # start: (0, 0) at s, because the pickup counts as a place to start from
    push(0.0, 0.0, s, -1, 0.0)
    settled = [None] * n  # node -> list of non-dominated (time, gap_rounded)
    pops = 0

    while heap:
        pops += 1
        if deadline is not None and pops % DEADLINE_CHECK_POPS == 0 and _time.monotonic() > deadline:
            raise SearchTimeout("gap-limited search ran past its deadline")
        tm, gap, idx = heapq.heappop(heap)
        v = rec_node[idx]
        gq = _round_up_gap(gap)
        sv = settled[v]
        if sv is not None:
            dominated = False
            for t2, g2 in sv:
                if t2 <= tm and g2 <= gq:
                    dominated = True
                    break
            if dominated:
                continue
            sv.append((tm, gq))
        else:
            settled[v] = [(tm, gq)]

        if v == t:
            path = []
            i = idx
            while i != -1:
                path.append(rec_node[i])
                i = rec_parent[i]
            path.reverse()
            return {"path": path, "time_s": tm, "length_m": rec_len[idx]}

        if inside is not None and not inside(v):
            continue  # only expand nodes inside the corridor

        base_len = rec_len[idx]
        for w, length, time in adj[v]:
            ng = gap + length
            if ng > L:
                continue  # the stretch before reaching w is too long
            if reset[w]:
                ng = 0.0
            nt = tm + time
            sw = settled[w]
            if sw is not None:
                ngq = _round_up_gap(ng)
                dominated = False
                for t2, g2 in sw:
                    if t2 <= nt and g2 <= ngq:
                        dominated = True
                        break
                if dominated:
                    continue
            push(nt, ng, w, idx, base_len + length)
    return None


def gap_limited(s, t, L, g=None, corridor_km=None, deadline=None, allow_no_corridor=True, attempts=None):
    """Quickest path that never travels more than L metres without passing a reset node.

    Label-setting search over (time, gap) labels, with Pareto dominance.
    Returns {path, time_s, length_m, corridor_used_km} or None if no route meets
    the limit. With corridor_km, only nodes inside the straight-line corridor
    around s-t are expanded; if no route is found the corridor is doubled once,
    then dropped (dropping is skipped when allow_no_corridor is False).
    With a deadline (a time.monotonic() value), the search checks it every
    DEADLINE_CHECK_POPS label pops and raises SearchTimeout when it has passed.
    If a list is passed as `attempts`, each corridor tried is appended to it.
    """
    if g is None:
        g = get_graph()
    attempts_list = [corridor_km, corridor_km * 2.0 if corridor_km is not None else None]
    if allow_no_corridor:
        attempts_list.append(None)
    tried = []
    for c in attempts_list:
        if c in tried:
            continue
        tried.append(c)
        if attempts is not None:
            attempts.append(c)
        res = _gap_limited_once(s, t, L, g, _corridor_checker(g, s, t, c), deadline=deadline)
        if res is not None:
            res["corridor_used_km"] = c
            return res
    return None


def _near_help_once(s, t, weight, g, inside, deadline=None):
    """Dijkstra where an edge ending at a reset node costs time, else time * (1 + weight)."""
    adj = g.adj
    reset = g.reset
    n = len(g.nodes)

    if s == t:
        return {"path": [s], "time_s": 0.0, "length_m": 0.0, "weighted_cost": 0.0}

    dist = [math.inf] * n
    prev = [-1] * n
    prev_len = [0.0] * n
    prev_time = [0.0] * n
    dist[s] = 0.0
    heap = [(0.0, s)]
    pops = 0

    while heap:
        pops += 1
        if deadline is not None and pops % DEADLINE_CHECK_POPS == 0 and _time.monotonic() > deadline:
            raise SearchTimeout("near-help search ran past its deadline")
        cost, v = heapq.heappop(heap)
        if cost > dist[v]:
            continue
        if v == t:
            path = []
            u = t
            while u != -1:
                path.append(u)
                u = prev[u]
            path.reverse()
            time_s = 0.0
            length = 0.0
            for u in path[1:]:
                time_s += prev_time[u]
                length += prev_len[u]
            return {"path": path, "time_s": time_s, "length_m": length, "weighted_cost": cost}
        if inside is not None and not inside(v):
            continue  # only expand nodes inside the corridor
        for w, length, time in adj[v]:
            edge_cost = time if reset[w] else time * (1.0 + weight)
            nc = cost + edge_cost
            if nc < dist[w]:
                dist[w] = nc
                prev[w] = v
                prev_len[w] = length
                prev_time[w] = time
                heapq.heappush(heap, (nc, w))
    return None


def near_help(s, t, weight, g=None, corridor_km=None, deadline=None, allow_no_corridor=False, attempts=None):
    """Plain Dijkstra that prefers roads near mapped places (reset nodes).

    Edge cost is `time` when the edge ends at a reset node, else `time * (1 + weight)`.
    The corridor and deadline style match gap_limited: corridor_km, then 2 * corridor_km,
    and no corridor only when allow_no_corridor is True. The deadline (a time.monotonic()
    value) is checked every DEADLINE_CHECK_POPS pops and raises SearchTimeout.
    Returns {path, time_s, length_m, weighted_cost, corridor_used_km} or None; time_s is
    real travel time, not the weighted cost.
    """
    if g is None:
        g = get_graph()
    attempts_list = [corridor_km, corridor_km * 2.0 if corridor_km is not None else None]
    if allow_no_corridor:
        attempts_list.append(None)
    tried = []
    for c in attempts_list:
        if c in tried:
            continue
        tried.append(c)
        if attempts is not None:
            attempts.append(c)
        res = _near_help_once(s, t, weight, g, _corridor_checker(g, s, t, c), deadline=deadline)
        if res is not None:
            res["corridor_used_km"] = c
            return res
    return None


def path_polyline(path, g=None):
    """Lat/lon points for a node path."""
    if g is None:
        g = get_graph()
    nodes = g.nodes
    return [[nodes[v][0], nodes[v][1]] for v in path]


def tradeoff(s, t, g=None, stops=None, corridor_km=None):
    """Fastest path, then gap_limited for each limit in LIMITS.

    Returns a list of {limit, time_s, length_m, longest_gap_m, feasible,
    corridor_used_km}. A limit is skipped (reusing the previous path) when that
    path already meets it. corridor_km is passed to fastest and gap_limited.
    """
    if g is None:
        g = get_graph()
    f = fastest(s, t, g, corridor_km=corridor_km)
    if f is None:
        return [
            {
                "limit": L,
                "time_s": None,
                "length_m": None,
                "longest_gap_m": None,
                "feasible": False,
                "corridor_used_km": None,
            }
            for L in LIMITS
        ]
    last_path = f["path"]
    last_time = f["time_s"]
    last_len = f["length_m"]
    last_score = longest_gap(path_polyline(last_path, g), stops)
    last_corridor = f.get("corridor_used_km")

    out = []
    for L in LIMITS:
        if last_score["longest_gap_m"] <= L:
            out.append(
                {
                    "limit": L,
                    "time_s": last_time,
                    "length_m": last_len,
                    "longest_gap_m": last_score["longest_gap_m"],
                    "feasible": True,
                    "corridor_used_km": last_corridor,
                }
            )
            continue
        res = gap_limited(s, t, L, g, corridor_km=corridor_km)
        if res is None:
            out.append(
                {
                    "limit": L,
                    "time_s": None,
                    "length_m": None,
                    "longest_gap_m": None,
                    "feasible": False,
                    "corridor_used_km": None,
                }
            )
            continue
        sc = longest_gap(path_polyline(res["path"], g), stops)
        last_path = res["path"]
        last_time = res["time_s"]
        last_len = res["length_m"]
        last_score = sc
        last_corridor = res.get("corridor_used_km")
        out.append(
            {
                "limit": L,
                "time_s": res["time_s"],
                "length_m": res["length_m"],
                "longest_gap_m": sc["longest_gap_m"],
                "feasible": True,
                "corridor_used_km": last_corridor,
            }
        )
    return out
