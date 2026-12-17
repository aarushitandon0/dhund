"""Tests for the 10 m gap scorer, including checks against the router."""

import random

import pytest

from dhundh import router, score
from dhundh.graph import DEFAULT_GRAPH_PATH, haversine_m, load_graph

METRES_PER_DEG_LAT = haversine_m(0.0, 0.0, 1.0, 0.0)


def _lon_for_metres(m, lat=0.0):
    return m / haversine_m(lat, 0.0, lat, 1.0)


def test_short_graze_under_25m_counts_as_passing_stop():
    # A straight 1000 m route with counting stops at both ends. A third stop sits
    # 99.5 m beside the route at the 500 m mark, so the route is within 100 m of
    # it for only about 20 m (less than the old 25 m sample step).
    lat = 0.0
    polyline = [[lat, 0.0], [lat, _lon_for_metres(1000.0, lat)]]
    end_stops = [
        {"lat": lat, "lon": 0.0, "counts": True},
        {"lat": lat, "lon": _lon_for_metres(1000.0, lat), "counts": True},
    ]
    grazing_stop = {
        "lat": 99.5 / METRES_PER_DEG_LAT,
        "lon": _lon_for_metres(500.0, lat),
        "counts": True,
    }

    without = score.longest_gap(polyline, end_stops)
    # The end stops cover 100 m of the route at each end, so the gap is 800 m.
    assert without["longest_gap_m"] == pytest.approx(800.0, abs=20.0)

    with_graze = score.longest_gap(polyline, end_stops + [grazing_stop])
    # The grazing stop splits the gap in two: about 400 m each side.
    assert with_graze["longest_gap_m"] == pytest.approx(400.0, abs=20.0)


def _router_gap(path, g):
    """Longest stretch along a node path between reset nodes (start counts as reset)."""
    gap = 0.0
    longest = 0.0
    for u, v in zip(path, path[1:]):
        length = min(e[1] for e in g.adj[u] if e[0] == v)
        gap += length
        longest = max(longest, gap)
        if g.reset[v]:
            gap = 0.0
    return longest


def test_scorer_never_reports_more_than_router_on_random_trips():
    # The router only resets the gap at nodes (spaced up to 50 m), while the
    # scorer treats every 10 m sample within 100 m of a stop as near, so the
    # scorer can report a somewhat smaller gap than the router, never a larger
    # one: the old 25 m scorer could miss a short near-stop window and report
    # more than the router's own gap.
    g = load_graph(DEFAULT_GRAPH_PATH)
    stops = [s for s in score.load_stops(score.DEFAULT_STOPS_PATH) if s["counts"]]
    index = score.StopIndex(stops)
    rng = random.Random(7)
    n = len(g.nodes)
    checked = 0
    while checked < 20:
        s = rng.randrange(n)
        t = rng.randrange(n)
        if s == t:
            continue
        res = router.fastest(s, t, g)
        if res is None:
            continue
        router_gap = _router_gap(res["path"], g)
        scored = score.longest_gap(router.path_polyline(res["path"], g), index)
        assert scored["longest_gap_m"] <= router_gap + 20.0, (
            s,
            t,
            router_gap,
            scored["longest_gap_m"],
        )
        checked += 1
