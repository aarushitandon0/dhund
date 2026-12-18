"""Tests for dhundh.plan on small hand-made graphs (no OSM data)."""

import math

import pytest

import dhundh.plan as plan_mod
from dhundh.graph import Graph, haversine_m
from dhundh.plan import (
    InvalidInputError,
    NoRoadNearbyError,
    OutsideAreaError,
    TooFarError,
    node_gap,
    plan,
)
from dhundh.router import gap_limited

BBOX = (77.19, 28.59, 77.24, 28.635)


def make_graph(with_far_node=False):
    """Small graph with a fast long-gap road and two slower detours.

    0 (start, reset) -> 1 -> 2 -> 4 (end, reset)   fast road: 120 s, 1200 m, no resets
    0 -> 3 (reset) -> 4                             detour A: 140 s, 1000 m, gaps 500 m
    0 -> 5 -> 4                                     detour B: 200 s, 600 m, gap 600 m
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
    bbox = BBOX
    if with_far_node:
        # A node about 9.4 km north of node 4, so a trip to it is over 8 km straight line.
        nodes.append([28.685, 77.200, 1, 0.0])
        adj[0].append([6, 9400.0, 900.0])
        adj.append([[0, 9400.0, 900.0]])
        bbox = (77.19, 28.59, 77.24, 28.70)
    return Graph(nodes, adj, bbox=bbox)


def make_meta(graph):
    stops = [
        {"id": "h1", "lat": 28.6005, "lon": 77.2100, "name": "City Hospital", "kind": "hospital",
         "hours_confirmed": True, "hours_tagged_24_7": False},  # within 100 m of node 1
        {"id": "f1", "lat": 28.6105, "lon": 77.2000, "name": "Night Fuel", "kind": "fuel",
         "hours_confirmed": True, "hours_tagged_24_7": True},  # within 100 m of node 3 (24/7 fuel)
        {"id": "p1", "lat": 28.6205, "lon": 77.2000, "name": "Corner Pharmacy", "kind": "pharmacy",
         "hours_confirmed": False, "hours_tagged_24_7": False},  # within 100 m of node 5, hours not confirmed
    ]
    return {
        "id": "testcity",
        "definition": "B",
        "definition_label": "mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)",
        "bbox": list(graph.bbox),
        "stops": stops,
    }


def reset_set_B(graph):
    """Node 0, 3, 4 are resets (plus 6 when present); 1, 2, 5 are not."""
    resets = {0, 3, 4}
    if len(graph.nodes) > 6:
        resets.add(6)
    return resets


PICKUP = {"lat": 28.60, "lon": 77.20}
DROP = {"lat": 28.60, "lon": 77.23}


def test_bad_inputs_raise_invalid_input():
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    bad_points = [
        None,
        "here",
        [],
        [28.60],
        [28.60, 77.20, 1],
        {"lat": 28.60},
        {"lon": 77.20},
        {"lat": "28.60", "lon": 77.20},
        {"lat": True, "lon": 77.20},
        {"lat": 91.0, "lon": 77.20},
        {"lat": 28.60, "lon": 181.0},
        {"lat": float("nan"), "lon": 77.20},
        {"lat": 28.60, "lon": float("inf")},
    ]
    for bad in bad_points:
        with pytest.raises(InvalidInputError):
            plan(g, meta, reset, bad, DROP)
        with pytest.raises(InvalidInputError):
            plan(g, meta, reset, PICKUP, bad)


def test_outside_area():
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    # In the Arabian Sea, far outside the bbox.
    with pytest.raises(OutsideAreaError):
        plan(g, meta, reset, {"lat": 15.0, "lon": 72.0}, DROP)
    with pytest.raises(OutsideAreaError):
        plan(g, meta, reset, PICKUP, {"lat": 28.60, "lon": 77.30})


def test_no_road_nearby():
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    # Inside the bbox, but more than 300 m from every node.
    far = {"lat": 28.633, "lon": 77.238}
    with pytest.raises(NoRoadNearbyError):
        plan(g, meta, reset, far, DROP)


def test_too_far():
    g = make_graph(with_far_node=True)
    meta = make_meta(g)
    reset = reset_set_B(g)
    near_far_node = {"lat": 28.685, "lon": 77.200}
    straight = haversine_m(near_far_node["lat"], near_far_node["lon"], DROP["lat"], DROP["lon"])
    assert straight > 8000
    with pytest.raises(TooFarError):
        plan(g, meta, reset, near_far_node, DROP)
    # A raised max_trip_m lets the same trip through.
    res = plan(g, meta, reset, near_far_node, DROP, max_trip_m=10000)
    assert res["straight_line_m"] == int(round(straight))


def test_early_stop_matches_running_every_limit(monkeypatch):
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    limits = [1200, 1000, 700, 400, 200]

    calls = []
    real_gap_limited = plan_mod.gap_limited

    def recording_gap_limited(s, t, L, graph, corridor_km=None, **kwargs):
        calls.append(L)
        return real_gap_limited(s, t, L, graph, corridor_km=corridor_km, **kwargs)

    monkeypatch.setattr(plan_mod, "gap_limited", recording_gap_limited)
    res = plan(g, meta, reset, PICKUP, DROP, limits=limits)

    # 1200 reuses the fastest path; 1000 searches; 700 reuses 1000's path;
    # 400 searches and fails; 200 is marked infeasible without searching.
    assert calls == [1000, 400]

    # Brute force: run the gap-limited search for every limit, no early stop, no reuse.
    s = g.nearest_node(PICKUP["lat"], PICKUP["lon"])
    t = g.nearest_node(DROP["lat"], DROP["lon"])
    g.reset = [v in reset for v in range(len(g.nodes))]
    fast = plan_mod.fastest(s, t, g, corridor_km=2.0)
    fast_gap = node_gap(fast["path"], g, g.reset)["longest_gap_m"]
    for opt, L in zip(res["options"], limits):
        if fast_gap <= L:
            brute_feasible = True
            brute_minutes = round(fast["time_s"] / 60.0, 1)
        else:
            r = gap_limited(s, t, L, g, corridor_km=2.0)
            brute_feasible = r is not None
            brute_minutes = None if r is None else round(r["time_s"] / 60.0, 1)
        assert opt["feasible"] == brute_feasible, f"limit {L}"
        assert opt["minutes"] == brute_minutes, f"limit {L}"
        if opt["feasible"]:
            assert opt["longest_gap_m"] <= L, f"limit {L}"


def test_options_order_and_extra_minutes():
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    limits = [1200, 1000, 700, 400, 200]
    res = plan(g, meta, reset, PICKUP, DROP, limits=limits)

    assert res["limits_m"] == limits
    assert [o["limit_m"] for o in res["options"]] == limits
    assert res["fastest"]["minutes"] == pytest.approx(2.0)  # 120 s
    assert res["fastest"]["longest_gap_m"] == 1200

    for opt in res["options"]:
        if opt["feasible"]:
            assert opt["extra_minutes"] == round(opt["minutes"] - res["fastest"]["minutes"], 1)
            assert opt["longest_gap_m"] <= opt["limit_m"]
        else:
            for k in ("minutes", "extra_minutes", "distance_m", "longest_gap_m",
                      "geometry", "gap_segment", "stops_along"):
                assert opt[k] is None

    by_limit = {o["limit_m"]: o for o in res["options"]}
    assert by_limit[1200]["minutes"] == 2.0
    assert by_limit[1200]["extra_minutes"] == 0.0
    assert by_limit[1000]["minutes"] == round(140.0 / 60.0, 1)
    assert by_limit[1000]["longest_gap_m"] == 500
    assert by_limit[700]["minutes"] == by_limit[1000]["minutes"]
    assert by_limit[400]["feasible"] is False
    assert by_limit[200]["feasible"] is False


def test_stops_along_and_union():
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    res = plan(g, meta, reset, PICKUP, DROP, limits=[1200, 1000])

    along = res["fastest"]["stops_along"]
    assert [s["name"] for s in along] == ["City Hospital"]
    assert along[0]["kind"] == "hospital"
    assert along[0]["hours_confirmed"] is True
    # The node 0 -> 1 edge is about 980 m in real geometry, even though its
    # synthetic edge length in the graph is 400 m.
    assert 900 <= along[0]["at_m"] <= 1050

    # The 1000 m option takes detour A, passing the 24/7 fuel station at node 3.
    opt1000 = res["options"][1]
    assert [s["name"] for s in opt1000["stops_along"]] == ["Night Fuel"]
    assert opt1000["stops_along"][0]["hours_confirmed"] is True

    # Union of stops within 150 m of any returned route: both routes were returned.
    names = sorted(s["name"] for s in res["stops"])
    assert names == ["City Hospital", "Night Fuel"]
    for s in res["stops"]:
        assert set(s) == {"lat", "lon", "kind", "name", "hours_confirmed"}


def test_geometry_and_gap_segment_shape():
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    res = plan(g, meta, reset, PICKUP, DROP, limits=[1200])
    fastest = res["fastest"]
    geom = fastest["geometry"]
    assert len(geom) >= 2
    for lon, lat in geom:
        assert -180 <= lon <= 180 and -90 <= lat <= 90
        assert lon == round(lon, 5) and lat == round(lat, 5)
    seg = fastest["gap_segment"]
    assert seg["start_m"] == 0
    assert seg["end_m"] == 1200
    assert len(seg["geometry"]) >= 2
    assert res["corridor_km_used"] in (2, 4, None)


def test_tiny_time_budget_returns_partial():
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    limits = [1200, 1000, 700, 400, 200]
    res = plan(g, meta, reset, PICKUP, DROP, limits=limits, time_budget_s=-1.0)

    assert res["partial"] is True
    # The fastest route is computed before the budget starts.
    assert res["fastest"]["minutes"] == pytest.approx(2.0)
    by_limit = {o["limit_m"]: o for o in res["options"]}
    # 1200 reuses the fastest path (no search needed), so it is still answered.
    assert by_limit[1200]["feasible"] is True
    assert by_limit[1200]["minutes"] == 2.0
    for L in (1000, 700, 400, 200):
        opt = by_limit[L]
        assert opt["feasible"] is None, f"limit {L}"
        assert opt["reason"] == "time_budget", f"limit {L}"
        for k in ("minutes", "extra_minutes", "distance_m", "longest_gap_m",
                  "geometry", "gap_segment", "stops_along", "corridor_used_km"):
            assert opt[k] is None, f"limit {L} field {k}"


def test_normal_plan_is_not_partial():
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    res = plan(g, meta, reset, PICKUP, DROP, limits=[1200, 1000, 400])
    assert res["partial"] is False
    assert res["options"][0]["reason"] is None
    assert res["options"][2]["feasible"] is False
    assert res["options"][2]["reason"] == "none_near_direct_route"


def test_impossible_limit_never_runs_a_no_corridor_search(monkeypatch):
    import dhundh.router as router_mod

    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)

    no_corridor_calls = []
    real_once = router_mod._gap_limited_once

    def recording_once(s, t, L, graph, inside, deadline=None):
        if inside is None:
            no_corridor_calls.append(L)
        return real_once(s, t, L, graph, inside, deadline=deadline)

    monkeypatch.setattr(router_mod, "_gap_limited_once", recording_once)
    res = plan(g, meta, reset, PICKUP, DROP, limits=[1200, 1000, 400, 200])

    by_limit = {o["limit_m"]: o for o in res["options"]}
    assert by_limit[1000]["feasible"] is True
    assert by_limit[400]["feasible"] is False
    assert by_limit[400]["reason"] == "none_near_direct_route"
    # A stricter limit after an infeasible one is infeasible with the same reason.
    assert by_limit[200]["feasible"] is False
    assert by_limit[200]["reason"] == "none_near_direct_route"
    # No search ever ran without a corridor.
    assert no_corridor_calls == []
    assert res["partial"] is False


def test_same_answers_as_before_the_4km_cap_on_real_cities():
    """Session 2 answers on real city data must not change where they were feasible.

    Expected values were measured with the code before the 4 km corridor cap and
    the time budget. Minutes must agree within 0.1, longest gaps within 5 m, and
    limits that were infeasible must still be infeasible.
    """
    import json
    import os

    from dhundh.graph import load_graph

    data_root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
    if not os.path.exists(os.path.join(data_root, "delhi_full", "graph.json.gz")):
        pytest.skip("city data not present")

    # (city, pickup, drop, straight_line_m, expected) where expected maps
    # limit_m -> (feasible, minutes, longest_gap_m).
    cases = [
        (
            "lucknow", "Hazratganj", "Mahanagar", 3774,
            {3000: (True, 8.4, 2811), 2500: (True, 9.0, 2209), 2000: (True, 9.6, 1962),
             1500: (True, 13.1, 1223), 1200: (True, 14.2, 1119), 1000: (True, 14.2, 958),
             800: (False, None, None)},
        ),
        (
            "lucknow", "Hazratganj", "Gomti Nagar (near Lohia Park)", 4007,
            {3000: (True, 10.3, 1568), 2500: (True, 10.3, 1568), 2000: (True, 10.3, 1568),
             1500: (True, 27.4, 1223), 1200: (True, 28.5, 1119), 1000: (True, 32.8, 958),
             800: (False, None, None)},
        ),
        (
            "delhi", "Karol Bagh", "Connaught Place", 3367,
            {3000: (True, 10.2, 938), 2500: (True, 10.2, 938), 2000: (True, 10.2, 938),
             1500: (True, 10.2, 938), 1200: (True, 10.2, 938), 1000: (True, 10.2, 938),
             800: (True, 11.7, 621)},
        ),
        (
            "delhi", "Paharganj", "India Gate", 3761,
            {3000: (True, 9.5, 2380), 2500: (True, 9.5, 2380), 2000: (True, 9.6, 1839),
             1500: (False, None, None), 1200: (False, None, None), 1000: (False, None, None),
             800: (False, None, None)},
        ),
    ]

    loaded = {}
    for city, pickup_name, drop_name, straight_m, expected in cases:
        if city not in loaded:
            d = os.path.join(data_root, f"{city}_full")
            with open(os.path.join(d, "meta.json"), encoding="utf-8") as fh:
                meta = json.load(fh)
            meta["definition"] = "B"
            with open(os.path.join(d, "stops.geojson"), encoding="utf-8") as fh:
                doc = json.load(fh)
            stops = []
            for feat in doc.get("features", []):
                lon, lat = feat["geometry"]["coordinates"][:2]
                props = feat.get("properties", {})
                kind = props.get("type")
                stops.append({
                    "lat": float(lat), "lon": float(lon),
                    "name": props.get("name") or "Unnamed", "kind": kind,
                    "hours_confirmed": kind == "hospital" or props.get("opening_hours") == "24/7",
                    "counts_B": bool(props.get("counts_B", props.get("counts"))),
                })
            meta["stops"] = [s for s in stops if s["counts_B"]]
            with open(os.path.join(d, "reset_B.json"), encoding="utf-8") as fh:
                resets = json.load(fh)["reset_nodes"]
            loaded[city] = (load_graph(os.path.join(d, "graph.json.gz")), meta, resets)
        graph, meta, resets = loaded[city]
        presets = {p["name"]: p for p in meta["presets"]}
        pickup = {"lat": presets[pickup_name]["lat"], "lon": presets[pickup_name]["lon"]}
        drop = {"lat": presets[drop_name]["lat"], "lon": presets[drop_name]["lon"]}
        res = plan(graph, meta, resets, pickup, drop)

        assert res["straight_line_m"] == straight_m, f"{city} {pickup_name}->{drop_name}"
        assert res["partial"] is False
        by_limit = {o["limit_m"]: o for o in res["options"]}
        for L, (was_feasible, minutes, gap_m) in expected.items():
            opt = by_limit[L]
            label = f"{city} {pickup_name}->{drop_name} limit {L}"
            if was_feasible:
                assert opt["feasible"] is True, label
                assert opt["minutes"] == pytest.approx(minutes, abs=0.1), label
                assert opt["longest_gap_m"] == pytest.approx(gap_m, abs=5), label
            else:
                assert opt["feasible"] is False, label
                assert opt["reason"] == "none_near_direct_route", label


def test_reset_set_changes_gap():
    g = make_graph()
    meta = make_meta(g)
    # With every node a reset, the fastest path has no gap above 400 m.
    res = plan(g, meta, set(range(6)), PICKUP, DROP, limits=[400])
    assert res["fastest"]["longest_gap_m"] == 400
    assert res["options"][0]["feasible"] is True
    assert res["options"][0]["minutes"] == 2.0


def test_help_route_fields_and_options_unchanged():
    g = make_graph()
    meta = make_meta(g)
    reset = reset_set_B(g)
    # 1200 reuses the fastest path and 400 is infeasible, so the detour through
    # node 3 is not already an option and can come back as a help route.
    limits = [1200, 400]
    res = plan(g, meta, reset, PICKUP, DROP, limits=limits)
    assert res["partial"] is False
    assert res["help_partial"] is False
    assert len(res["help_routes"]) == 1
    h = res["help_routes"][0]
    assert h["minutes"] == round(140.0 / 60.0, 1)
    assert h["extra_minutes"] == round(h["minutes"] - 2.0, 1)
    assert h["distance_m"] == 1000
    assert h["longest_gap_m"] == 500
    assert h["corridor_used_km"] == 2
    assert h["near_spans"] == [[0.0, 1000.0]]
    assert [p["name"] for p in h["places"]] == ["Night Fuel"]
    place = h["places"][0]
    assert set(place) == {"id", "name", "kind", "hours_tagged_24_7", "lat", "lon", "at_m", "road_access_m"}
    assert place["id"] == "f1"
    assert place["kind"] == "fuel"
    assert place["hours_tagged_24_7"] is True
    assert place["at_m"] == 500
    # The fastest route passes no reset node with a stop, so it has no places.
    assert res["fastest"]["places"] == []
    assert res["fastest"]["near_spans"] == [[0.0, 0.0], [1200.0, 1200.0]]

    # Options are identical with and without the help searches.
    res_no_help = plan(g, meta, reset, PICKUP, DROP, limits=limits, help_time_budget_s=-1.0)
    assert res_no_help["help_routes"] == []
    assert res_no_help["help_partial"] is True
    assert res_no_help["options"] == res["options"]
    assert res_no_help["fastest"] == res["fastest"]
    assert res_no_help["partial"] == res["partial"]


def test_no_help_routes_when_fastest_already_has_the_most_places():
    g = make_graph()
    meta = make_meta(g)
    # Every node is a reset node, so the fastest path wins at every weight and
    # near_help only returns the same node path; it is not repeated in help_routes.
    res = plan(g, meta, set(range(6)), PICKUP, DROP, limits=[1200, 1000])
    assert res["help_routes"] == []
    assert res["help_partial"] is False
    # City Hospital (node 1) is on the fastest path here.
    assert [p["name"] for p in res["fastest"]["places"]] == ["City Hospital"]
    # A hospital is not 24/7-tagged just because hours_confirmed is true.
    assert res["fastest"]["places"][0]["hours_tagged_24_7"] is False


def test_places_merge_duplicates_within_60m():
    g = make_graph()
    meta = make_meta(g)
    # Two pharmacy points and one hospital point, all near node 3 (reset).
    meta["stops"] = [
        {"id": "p1", "lat": 28.6105, "lon": 77.2000, "name": "Night Meds", "kind": "pharmacy",
         "hours_confirmed": False, "hours_tagged_24_7": False},
        {"id": "p2", "lat": 28.6106, "lon": 77.2001, "name": "night  meds", "kind": "pharmacy",
         "hours_confirmed": True, "hours_tagged_24_7": True},
        {"id": "p3", "lat": 28.6105, "lon": 77.2002, "name": "Unnamed", "kind": "pharmacy",
         "hours_confirmed": False, "hours_tagged_24_7": False},
        {"id": "p4", "lat": 28.6105, "lon": 77.2000, "name": "Night Meds", "kind": "hospital",
         "hours_confirmed": True, "hours_tagged_24_7": False},
    ]
    res = plan(g, meta, reset_set_B(g), PICKUP, DROP, limits=[1000], help_time_budget_s=-1.0)
    opt = res["options"][0]
    assert opt["feasible"] is True
    places = opt["places"]
    # p1, p2 and p3 merge into one pharmacy; the hospital stays separate (different kind).
    assert sorted(p["kind"] for p in places) == ["hospital", "pharmacy"]
    pharm = [p for p in places if p["kind"] == "pharmacy"][0]
    assert pharm["id"] == "p1"
    assert pharm["name"] == "Night Meds"
    assert pharm["hours_tagged_24_7"] is True  # p2 carried the 24/7 tag
    # The stop data and stops_along are not merged.
    assert len(opt["stops_along"]) >= 3
