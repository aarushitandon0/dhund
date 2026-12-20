"""Checks for the backup gap and the backup-limited search (Part B)."""

import heapq
import random
import time

import pytest

import dhundh.router as router_mod
from dhundh.graph import Graph
from dhundh.plan import plan, separate_spots
from dhundh.router import SearchTimeout, backup_limited, fastest


# ---------------------------------------------------------------------------
# Brute force: keeps a separate distance for "nothing closed" and for each
# closed place, over the full state (node, gap_none, gap_p1, ...).
# ---------------------------------------------------------------------------

def brute_force_backup_time(s, t, L, g, node_places):
    all_places = sorted({p for v in node_places.values() for p in v})
    scenarios = [None] + all_places
    if s == t:
        return 0.0
    start_gaps = (0.0,) * len(scenarios)
    heap = [(0.0, s, start_gaps)]
    settled = [[] for _ in g.nodes]
    while heap:
        tm, v, gaps = heapq.heappop(heap)
        if any(
            t2 <= tm and all(a <= b + 1e-12 for a, b in zip(g2, gaps))
            for t2, g2 in settled[v]
        ):
            continue
        settled[v].append((tm, gaps))
        if v == t:
            return tm
        for w, length, edge_time in g.adj[v]:
            ng = []
            ok = True
            pl = node_places.get(w, ())
            for sc, gg in zip(scenarios, gaps):
                nv = gg + length
                if nv > L + 1e-9:
                    ok = False
                    break
                if (sc is None and pl) or (sc is not None and any(p != sc for p in pl)):
                    nv = 0.0
                ng.append(nv)
            if ok:
                heapq.heappush(heap, (tm + edge_time, w, tuple(ng)))
    return None


def _random_graph(rng):
    n = rng.randint(5, 8)
    nodes = [[28.6 + 0.001 * i, 77.2, 0, 0] for i in range(n)]
    adj = [[] for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i != j and rng.random() < 0.28:
                adj[i].append([j, float(rng.randint(10, 40)), float(rng.randint(5, 30))])
    g = Graph(nodes, adj)
    places = [f"p{k}" for k in range(rng.randint(1, 3))]
    node_places = {}
    for v in range(n):
        if rng.random() < 0.45:
            node_places[v] = tuple(rng.sample(places, rng.randint(1, min(2, len(places)))))
    return g, node_places


def test_backup_search_matches_brute_force_on_600_random_graphs():
    rng = random.Random(20261218)
    compared = 0
    for case in range(600):
        g, node_places = _random_graph(rng)
        s, t = 0, len(g.nodes) - 1
        for L in (15.0, 25.0, 40.0, 1000.0):
            res = backup_limited(s, t, L, g, node_places=node_places)
            got = None if res is None else res["time_s"]
            expected = brute_force_backup_time(s, t, L, g, node_places)
            compared += 1
            assert (got is None) == (expected is None), f"case {case} L {L}"
            if got is not None:
                assert got == pytest.approx(expected), f"case {case} L {L}"
    assert compared >= 500 * 4


def test_backup_route_holds_when_each_place_is_closed():
    rng = random.Random(777)
    found = 0
    for _ in range(300):
        g, node_places = _random_graph(rng)
        s, t = 0, len(g.nodes) - 1
        for L in (25.0, 40.0):
            res = backup_limited(s, t, L, g, node_places=node_places)
            if res is None:
                continue
            found += 1
            path = res["path"]
            # All places met along the path, by their canonical group id.
            route_places = sorted({p for v in path for p in node_places.get(v, ())})
            # Closing nothing: gap must be within L.
            for closed in [None] + route_places:
                gap = 0.0
                best = 0.0
                for u, v in zip(path, path[1:]):
                    length = min(e[1] for e in g.adj[u] if e[0] == v)
                    gap += length
                    best = max(best, gap)
                    pl = node_places.get(v, ())
                    if closed is None:
                        reset_here = bool(pl)
                    else:
                        reset_here = any(p != closed for p in pl)
                    if reset_here:
                        gap = 0.0
                assert best <= L + 1e-6, f"closed {closed}: gap {best} > L {L}"
    assert found > 20


def test_huge_limit_matches_fastest_and_past_deadline_stops_cleanly():
    nodes = [
        [28.60, 77.200, 1, 0.0],
        [28.60, 77.210, 0, 100.0],
        [28.60, 77.220, 0, 100.0],
        [28.61, 77.200, 1, 0.0],
        [28.60, 77.230, 1, 0.0],
        [28.62, 77.200, 0, 100.0],
    ]
    adj = [
        [[1, 400.0, 40.0], [3, 500.0, 70.0], [5, 300.0, 100.0]],
        [[2, 400.0, 40.0]],
        [[4, 400.0, 40.0]],
        [[4, 500.0, 70.0]],
        [],
        [[4, 300.0, 100.0]],
    ]
    g = Graph(nodes, adj)
    node_places = {0: (1,), 3: (2,), 4: (3,)}
    fast = fastest(0, 4, g)
    res = backup_limited(0, 4, 1_000_000.0, g, node_places=node_places)
    assert res is not None
    assert res["time_s"] == pytest.approx(fast["time_s"])
    assert res["length_m"] == pytest.approx(fast["length_m"])

    # A 3,000-node chain: the search pops more than 2,000 labels, so the
    # deadline check fires.
    n = 3000
    nodes = [[28.60, 77.20 + i * 0.00001, 1 if i % 10 == 0 else 0, 0.0] for i in range(n)]
    adj = [[[i + 1, 100.0, 10.0]] for i in range(n - 1)] + [[]]
    g2 = Graph(nodes, adj)
    np2 = {i: (1, 2) for i in range(n)}
    with pytest.raises(SearchTimeout):
        backup_limited(0, n - 1, 1000, g2, node_places=np2, deadline=time.monotonic() - 1.0)
    res2 = backup_limited(0, n - 1, 1000, g2, node_places=np2, deadline=time.monotonic() + 60.0)
    assert res2 is not None
    assert res2["path"][0] == 0 and res2["path"][-1] == n - 1


# ---------------------------------------------------------------------------
# Plan-level backup gap, place_spans and backup routes on a small graph
# ---------------------------------------------------------------------------

def make_backup_graph():
    """0->1->2 fast (2 x 600 m, 100 s) with one place at node 1.
    0->3->4->2 detour (3 x 300 m, 180 s) with two places at nodes 3 and 4.

    Fast path: longest gap 600 m, backup gap 1200 m (closing its only place).
    Detour: longest gap 300 m, backup gap 600 m (closing either place leaves the other).
    """
    nodes = [
        [28.60, 77.200, 1, 0.0],  # 0 start
        [28.60, 77.202, 1, 0.0],  # 1 place A
        [28.60, 77.204, 1, 0.0],  # 2 end
        [28.602, 77.200, 1, 0.0],  # 3 place B
        [28.604, 77.200, 1, 0.0],  # 4 place C
    ]
    adj = [
        [[1, 600.0, 50.0], [3, 300.0, 60.0]],
        [[2, 600.0, 50.0]],
        [],
        [[4, 300.0, 60.0]],
        [[2, 300.0, 60.0]],
    ]
    g = Graph(nodes, adj, bbox=(77.19, 28.59, 77.22, 28.62))
    stops = [
        {"id": "A", "lat": 28.60, "lon": 77.202, "name": "Place A", "kind": "hospital",
         "hours_confirmed": True, "hours_tagged_24_7": False},
        {"id": "B", "lat": 28.602, "lon": 77.200, "name": "Place B", "kind": "fuel",
         "hours_confirmed": False, "hours_tagged_24_7": False},
        {"id": "C", "lat": 28.604, "lon": 77.200, "name": "Place C", "kind": "pharmacy",
         "hours_confirmed": False, "hours_tagged_24_7": False},
    ]
    meta = {
        "id": "testcity",
        "definition": "B",
        "definition_label": "mapped place to stop",
        "bbox": list(g.bbox),
        "stops": stops,
    }
    resets = {1, 3, 4}  # only nodes with a place within 100 m
    return g, meta, resets


def test_backup_gap_and_place_spans_recompute():
    g, meta, resets = make_backup_graph()
    res = plan(g, meta, resets, {"lat": 28.60, "lon": 77.200}, {"lat": 28.60, "lon": 77.204},
               limits=[1200, 900, 600], help_time_budget_s=-1.0, backup_time_budget_s=10.0)
    fast = res["fastest"]
    assert fast["longest_gap_m"] == 600
    assert fast["backup_gap_m"] == 1200
    assert fast["backup_worst_place_id"] == "A"
    assert fast["place_spans"] == {"A": [[600.0, 600.0]]}

    # Every route: backup gap >= longest gap, and recomputing from place_spans agrees.
    routes = [fast] + [o for o in res["options"] if o["feasible"]] + res["help_routes"] + res["backup_routes"]
    for r in routes:
        assert r["backup_gap_m"] >= r["longest_gap_m"]
        spans = r["place_spans"]
        assert set(spans) == {p["id"] for p in r["places"]}
        if spans:
            worst = 0.0
            for closed in spans:
                remaining = []
                for pid, ss in spans.items():
                    if pid != closed:
                        remaining.extend(ss)
                merged = []
                for f, t in sorted(remaining):
                    if merged and f <= merged[-1][1]:
                        merged[-1][1] = max(merged[-1][1], t)
                    else:
                        merged.append([f, t])
                best = max(0.0, merged[0][0]) if merged else r["distance_m"]
                prev = merged[0][1] if merged else 0.0
                for f, t in merged[1:]:
                    best = max(best, f - prev)
                    prev = max(prev, t)
                if merged:
                    best = max(best, r["distance_m"] - prev)
                worst = max(worst, best)
            assert abs(worst - r["backup_gap_m"]) <= 1.0
        else:
            assert r["backup_gap_m"] == r["longest_gap_m"]


def test_backup_route_is_returned_and_holds_its_limit():
    g, meta, resets = make_backup_graph()
    res = plan(g, meta, resets, {"lat": 28.60, "lon": 77.200}, {"lat": 28.60, "lon": 77.204},
               limits=[1200, 900, 600], help_time_budget_s=-1.0, backup_time_budget_s=10.0)
    assert res["backup_partial"] is False
    assert len(res["backup_routes"]) == 1
    b = res["backup_routes"][0]
    assert b["minutes"] == pytest.approx(3.0)
    assert b["extra_minutes"] == pytest.approx(1.3, abs=0.1)
    assert b["longest_gap_m"] == 300
    assert b["backup_gap_m"] == 600
    assert b["limit_m"] == 600  # tightened to the smallest limit it holds
    assert b["backup_worst_place_id"] in {"B", "C"}
    assert b["backup_gap_m"] <= b["limit_m"]
    assert set(b["place_spans"]) == {"B", "C"}
    # Same fields as other routes plus limit_m and the backup fields.
    assert set(b) == {
        "limit_m", "minutes", "extra_minutes", "distance_m", "longest_gap_m",
        "geometry", "road_names", "gap_segment", "stops_along", "near_spans", "places",
        "places_reachable", "backup_gap_m", "backup_worst_place_id", "place_spans",
        "corridor_used_km",
    }


def test_backup_partial_when_budget_is_used_up():
    g, meta, resets = make_backup_graph()
    res = plan(g, meta, resets, {"lat": 28.60, "lon": 77.200}, {"lat": 28.60, "lon": 77.204},
               limits=[1200, 900, 600], help_time_budget_s=-1.0, backup_time_budget_s=-1.0)
    assert res["backup_partial"] is True
    assert res["backup_routes"] == []


def test_no_recommended_without_max_extra_minutes():
    g, meta, resets = make_backup_graph()
    res = plan(g, meta, resets, {"lat": 28.60, "lon": 77.200}, {"lat": 28.60, "lon": 77.204},
               limits=[1200, 900, 600], help_time_budget_s=-1.0)
    assert "recommended" not in res


def test_separate_spots_matches_the_browser_examples():
    # Same examples as scripts/test_spots.mjs.
    def at(ms):
        return [{"at_m": x} for x in ms]

    assert separate_spots(at([3155, 3242, 3285, 3443, 3955])) == 3
    assert separate_spots(at([513, 513, 1214, 1541, 1726, 2018, 2066, 2707, 2803, 3537, 4314, 4887, 4887, 4936, 4936, 5226])) == 9
    assert separate_spots([]) == 0
    assert separate_spots(at([0, 199])) == 1
    assert separate_spots(at([0, 200])) == 2
    assert separate_spots(at([0, 100, 199])) == 1
    assert separate_spots(at([0, 100, 250])) == 2
    assert separate_spots(at([3443, 3155, 3955, 3285, 3242])) == 3
