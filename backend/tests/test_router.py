"""Tests on small hand-made graphs (no OSM data)."""

import math
import time

import pytest

import dhundh.router as router_mod
from dhundh.graph import Graph, haversine_m
from dhundh.router import SearchTimeout, fastest, gap_limited, near_help
from dhundh.score import longest_gap


def make_graph():
    """A small graph with a fast long-gap road and two slower detours.

    0 (start, reset) -> 1 -> 2 -> 4 (end, reset)   fast road: 120 s, 1200 m, no resets
    0 -> 3 (reset) -> 4                             detour A: 140 s, 1000 m, meets 500 m
    0 -> 5 -> 4                                     detour B: 200 s, 600 m, meets 500 m
    """
    nodes = [
        [28.60, 77.200, 1, 0.0],  # 0 start
        [28.60, 77.210, 0, 100.0],  # 1
        [28.60, 77.220, 0, 100.0],  # 2
        [28.61, 77.200, 1, 0.0],  # 3 detour A reset
        [28.60, 77.230, 1, 0.0],  # 4 end
        [28.62, 77.200, 0, 100.0],  # 5 detour B
    ]
    adj = [
        [[1, 400.0, 40.0], [3, 500.0, 70.0], [5, 300.0, 100.0]],
        [[2, 400.0, 40.0]],
        [[4, 400.0, 40.0]],
        [[4, 500.0, 70.0]],
        [],
        [[4, 300.0, 100.0]],
    ]
    return Graph(nodes, adj)


def max_stretch_without_reset(path, g):
    """Longest run of edge lengths along a path between reset nodes (start counts as reset)."""
    gap = 0.0
    longest = 0.0
    for u, v in zip(path, path[1:]):
        length = min(e[1] for e in g.adj[u] if e[0] == v)
        gap += length
        longest = max(longest, gap)
        if g.reset[v]:
            gap = 0.0
    return longest


def test_gap_limited_never_exceeds_limit():
    g = make_graph()
    for limit in (1200, 1000, 800, 500, 300):
        res = gap_limited(0, 4, limit, g)
        if res is None:
            continue
        assert max_stretch_without_reset(res["path"], g) <= limit


def test_gap_limited_returns_quickest_feasible_path():
    g = make_graph()
    # The fastest road (120 s) has a 1200 m stretch without a reset node.
    fast = fastest(0, 4, g)
    assert fast["time_s"] == pytest.approx(120.0)
    assert fast["path"] == [0, 1, 2, 4]

    # With L = 700 the fast road is not allowed. Detour A (140 s) meets the
    # limit and detour B (200 s) also meets it: the answer must be detour A.
    res = gap_limited(0, 4, 700, g)
    assert res is not None
    assert res["path"] == [0, 3, 4]
    assert res["time_s"] == pytest.approx(140.0)
    assert res["length_m"] == pytest.approx(1000.0)
    assert max_stretch_without_reset(res["path"], g) <= 700


def test_gap_limited_returns_none_when_no_path_meets_limit():
    g = make_graph()
    # Every edge is at least 300 m, and 5 is not a reset node, so a 250 m limit
    # cannot be met (0 -> 5 -> 4 would have a 600 m stretch).
    assert gap_limited(0, 4, 250, g) is None

    # A disconnected node has no route at all.
    g2 = make_graph()
    g2.adj[4] = []
    for edges in g2.adj:
        edges[:] = [e for e in edges if e[0] != 4]
    assert gap_limited(0, 4, 10000, g2) is None
    assert fastest(0, 4, g2) is None


def test_large_limit_matches_fastest():
    g = make_graph()
    fast = fastest(0, 4, g)
    res = gap_limited(0, 4, 100000, g)
    assert res is not None
    assert res["time_s"] == pytest.approx(fast["time_s"])
    assert res["length_m"] == pytest.approx(fast["length_m"])


def test_gap_limited_reset_resets_gap():
    # 0 (reset) -> 1 (reset) -> 2 (reset), three 400 m edges, L = 400.
    nodes = [
        [28.60, 77.20, 1, 0.0],
        [28.60, 77.21, 1, 0.0],
        [28.60, 77.22, 1, 0.0],
        [28.60, 77.23, 1, 0.0],
    ]
    adj = [
        [[1, 400.0, 40.0]],
        [[2, 400.0, 40.0]],
        [[3, 400.0, 40.0]],
        [],
    ]
    g = Graph(nodes, adj)
    res = gap_limited(0, 3, 400, g)
    assert res is not None
    assert res["path"] == [0, 1, 2, 3]
    assert res["time_s"] == pytest.approx(120.0)


def _lon_for_metres(m, lat=0.0):
    """Longitude offset that gives about m metres at the given latitude."""
    metres_per_deg = haversine_m(lat, 0.0, lat, 1.0)
    return m / metres_per_deg


def test_longest_gap_straight_line():
    lat = 0.0
    length_m = 2000.0
    polyline = [[lat, 0.0], [lat, _lon_for_metres(length_m, lat)]]

    # Counting stops at 400 m, 900 m and 2000 m; a non-counting stop at 1500 m
    # that must be ignored.
    stops = [
        {"lat": lat, "lon": _lon_for_metres(400.0, lat), "counts": True},
        {"lat": lat, "lon": _lon_for_metres(900.0, lat), "counts": True},
        {"lat": lat, "lon": _lon_for_metres(1500.0, lat), "counts": False},
        {"lat": lat, "lon": _lon_for_metres(2000.0, lat), "counts": True},
    ]
    res = longest_gap(polyline, stops)

    # A point is "near a stop" within 100 m, so the near-stop stretches are
    # 300-500 m (stop at 400), 800-1000 m (stop at 900) and 1900-2000 m (stop at 2000).
    # The start counts as near a stop. The longest stretch between near-stop
    # points is 1000 m -> 1900 m = 900 m.
    # Samples are every 25 m, so allow one sample of slack either side.
    assert res["longest_gap_m"] == pytest.approx(900.0, abs=40.0)
    assert res["next_stop_m"] == pytest.approx(400.0, abs=15.0)
    gap_start_lon = res["gap_start"][1]
    gap_end_lon = res["gap_end"][1]
    assert haversine_m(lat, 0.0, lat, gap_start_lon) == pytest.approx(1000.0, abs=40.0)
    assert haversine_m(lat, 0.0, lat, gap_end_lon) == pytest.approx(1900.0, abs=40.0)


def test_longest_gap_with_no_stops_is_whole_line():
    lat = 0.0
    polyline = [[lat, 0.0], [lat, _lon_for_metres(800.0, lat)]]
    res = longest_gap(polyline, [])
    assert res["longest_gap_m"] == pytest.approx(800.0, abs=15.0)
    assert res["next_stop_m"] is None


def test_corridor_huge_matches_no_corridor():
    g = make_graph()
    plain = fastest(0, 4, g)
    wide = fastest(0, 4, g, corridor_km=1000)
    assert wide["path"] == plain["path"]
    assert wide["time_s"] == pytest.approx(plain["time_s"])
    assert wide["corridor_used_km"] == 1000

    plain_lim = gap_limited(0, 4, 700, g)
    wide_lim = gap_limited(0, 4, 700, g, corridor_km=1000)
    assert wide_lim["path"] == plain_lim["path"]
    assert wide_lim["time_s"] == pytest.approx(plain_lim["time_s"])


def test_corridor_small_is_never_better_and_respects_limit():
    g = make_graph()
    plain = fastest(0, 4, g)
    for corridor in (0.001, 0.1, 0.5, 1.0):
        res = fastest(0, 4, g, corridor_km=corridor)
        assert res is not None
        assert res["time_s"] >= plain["time_s"] - 1e-9
        assert res["corridor_used_km"] in (corridor, corridor * 2.0, None)
    for corridor in (0.001, 0.5, 1.0):
        plain_lim = gap_limited(0, 4, 700, g)
        res = gap_limited(0, 4, 700, g, corridor_km=corridor)
        if res is None:
            continue
        assert res["time_s"] >= plain_lim["time_s"] - 1e-9
        assert max_stretch_without_reset(res["path"], g) <= 700


def test_corridor_too_small_falls_back_to_no_corridor():
    g = make_graph()
    plain = gap_limited(0, 4, 700, g)
    # The 700 m route detours via node 3, about 1.1 km off the straight line.
    # A 1 m corridor misses it, doubling still misses it, so the search falls
    # back to no corridor.
    res = gap_limited(0, 4, 700, g, corridor_km=0.001)
    assert res["path"] == plain["path"]
    assert res["corridor_used_km"] is None


def test_corridor_too_small_without_no_corridor_fallback_returns_none():
    g = make_graph()
    attempts = []
    res = gap_limited(0, 4, 700, g, corridor_km=0.001, allow_no_corridor=False, attempts=attempts)
    assert res is None
    assert attempts == [0.001, 0.002]


def test_search_timeout_when_deadline_in_the_past():
    # A 3,000-node chain: the gap-limited search pops more than 2,000 labels,
    # so the deadline check fires.
    n = 3000
    nodes = [[28.60, 77.20 + i * 0.00001, 1 if i % 10 == 0 else 0, 0.0] for i in range(n)]
    adj = [[[i + 1, 100.0, 10.0]] for i in range(n - 1)] + [[]]
    g = Graph(nodes, adj)
    g.reset = [bool(node[2]) for node in nodes]

    with pytest.raises(SearchTimeout):
        gap_limited(0, n - 1, 1000, g, deadline=time.monotonic() - 1.0)

    # No deadline: the same search finishes normally.
    res = gap_limited(0, n - 1, 1000, g)
    assert res is not None
    assert res["path"][0] == 0 and res["path"][-1] == n - 1

    # A deadline far in the future also finishes normally.
    res2 = gap_limited(0, n - 1, 1000, g, deadline=time.monotonic() + 60.0)
    assert res2 is not None
    assert res2["time_s"] == pytest.approx(res["time_s"])


def test_near_help_finds_slightly_slower_street_with_more_resets():
    g = make_graph()
    # Weight 0 is plain fastest (no preference for reset nodes).
    res0 = near_help(0, 4, 0.0, g)
    assert res0["path"] == [0, 1, 2, 4]
    assert res0["time_s"] == pytest.approx(120.0)
    # With a weight it takes detour A through the reset node 3: 140 s vs 120 s.
    res = near_help(0, 4, 0.5, g)
    assert res["path"] == [0, 3, 4]
    assert res["time_s"] == pytest.approx(140.0)
    assert res["length_m"] == pytest.approx(1000.0)
    assert res["corridor_used_km"] is None


def test_near_help_corridor_style_matches_gap_limited():
    # The only road goes through node 1, about 1.1 km off the straight line 0 -> 2.
    nodes = [
        [28.60, 77.20, 1, 0.0],  # 0 start
        [28.61, 77.20, 1, 0.0],  # 1 off the straight line, a reset node
        [28.60, 77.21, 1, 0.0],  # 2 end
    ]
    adj = [[[1, 1100.0, 100.0]], [[2, 1500.0, 100.0]], []]
    g = Graph(nodes, adj)
    attempts = []
    # Outside a 1 m / 2 m corridor; no-corridor is off by default.
    res = near_help(0, 2, 0.5, g, corridor_km=0.001, attempts=attempts)
    assert res is None
    assert attempts == [0.001, 0.002]
    attempts2 = []
    res2 = near_help(0, 2, 0.5, g, corridor_km=0.001, allow_no_corridor=True, attempts=attempts2)
    assert res2 is not None
    assert res2["path"] == [0, 1, 2]
    assert res2["corridor_used_km"] is None
    assert attempts2 == [0.001, 0.002, None]


def test_near_help_past_deadline_stops_cleanly():
    n = 3000
    nodes = [[28.60, 77.20 + i * 0.00001, 1 if i % 10 == 0 else 0, 0.0] for i in range(n)]
    adj = [[[i + 1, 100.0, 10.0]] for i in range(n - 1)] + [[]]
    g = Graph(nodes, adj)
    g.reset = [bool(node[2]) for node in nodes]

    with pytest.raises(SearchTimeout):
        near_help(0, n - 1, 1.0, g, deadline=time.monotonic() - 1.0)

    # No deadline: the same search finishes normally with real travel time.
    res = near_help(0, n - 1, 1.0, g)
    assert res is not None
    assert res["path"][0] == 0 and res["path"][-1] == n - 1
    assert res["time_s"] == pytest.approx(10.0 * (n - 1))
