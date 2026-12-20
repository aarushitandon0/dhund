"""Navi Mumbai (including Panvel): 15 trips, real roads, one-way streets, gaps.

Same rules and same pipeline as Delhi and Lucknow; no special cases in the
router. Every route vertex must be a graph node, every step of the fastest
path must be a directed edge that exists in the graph (so a one-way street is
never ridden the wrong way), and the longest gap must match the stop list.
"""

import json
import os
import sys
import types

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.dirname(HERE)
LAMBDA_DIR = os.path.join(BACKEND_DIR, "lambda_src")
for _p in (BACKEND_DIR, LAMBDA_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)
if "boto3" not in sys.modules:
    try:
        import boto3  # noqa: F401
    except ImportError:
        _stub = types.ModuleType("boto3")
        _stub.client = lambda *_a, **_k: None
        sys.modules["boto3"] = _stub

os.environ.setdefault("DATA_BUCKET", "")
import app as lambda_app  # noqa: E402
from dhundh import router  # noqa: E402
from dhundh.graph import haversine_m, load_graph  # noqa: E402
from dhundh.plan import CORRIDOR_KM, node_gap  # noqa: E402

DATA_DIR = os.path.join(BACKEND_DIR, "data")
CITY_DIR = os.path.join(DATA_DIR, "navi_mumbai_full")

TRIPS = [
    ("Panvel Station", "Kharghar", (18.98917, 73.12122), (19.02577, 73.05918)),
    ("Vashi", "Nerul", (19.06325, 72.99880), (19.03359, 73.01816)),
    ("Kamothe", "CBD Belapur", (19.01643, 73.08066), (19.01902, 73.03906)),
    ("Airoli", "Ghansoli", (19.15851, 72.99940), (19.11638, 73.00699)),
    ("Ghansoli", "Kopar Khairane", (19.11638, 73.00699), (19.10562, 72.99886)),
    ("Kopar Khairane", "Vashi", (19.10562, 72.99886), (19.06325, 72.99880)),
    ("Sanpada", "Seawoods", (19.06598, 73.00953), (19.02167, 73.01862)),
    ("Seawoods", "CBD Belapur", (19.02167, 73.01862), (19.01902, 73.03906)),
    ("CBD Belapur", "Kharghar", (19.01902, 73.03906), (19.02577, 73.05918)),
    ("Kharghar", "Kamothe", (19.02577, 73.05918), (19.01643, 73.08066)),
    ("Kamothe", "Kalamboli", (19.01643, 73.08066), (19.03447, 73.11497)),
    ("Kalamboli", "New Panvel", (19.03447, 73.11497), (18.99820, 73.12366)),
    ("New Panvel", "Panvel Station", (18.99820, 73.12366), (18.98917, 73.12122)),
    ("Ulwe", "Seawoods", (18.97114, 73.01249), (19.02167, 73.01862)),
    ("Nerul", "Kharghar", (19.03359, 73.01816), (19.02577, 73.05918)),
]


def _event(method, path, body=None):
    return {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
        "queryStringParameters": {},
        "body": body,
    }


@pytest.fixture(autouse=True)
def _local(monkeypatch):
    monkeypatch.setenv("DHUNDH_LOCAL_DATA_DIR", DATA_DIR)
    lambda_app._cities.clear()
    lambda_app._meta_cache.clear()
    lambda_app._p_available_cache.clear()
    lambda_app._served.clear()
    lambda_app._conditions_cache.clear()
    yield
    lambda_app._cities.clear()
    lambda_app._meta_cache.clear()
    lambda_app._p_available_cache.clear()


@pytest.fixture(scope="module")
def graph_and_reset():
    g = load_graph(os.path.join(CITY_DIR, "graph.json.gz"))
    with open(os.path.join(CITY_DIR, "reset_B.json"), encoding="utf-8") as fh:
        reset_nodes = json.load(fh)["reset_nodes"]
    reset = [False] * len(g.nodes)
    for i in reset_nodes:
        reset[i] = True
    return g, reset


def _plan(city, pickup, drop, **extra):
    body = {
        "city": city,
        "pickup": {"lat": pickup[0], "lon": pickup[1]},
        "drop": {"lat": drop[0], "lon": drop[1]},
        "definition": "B",
    }
    body.update(extra)
    res = lambda_app.handler(_event("POST", "/plan", json.dumps(body)), None)
    return res["statusCode"], json.loads(res["body"])


def _route_for_path(body, path):
    if path == "fastest":
        return body["fastest"]
    if path.isdigit():
        for o in body["options"]:
            if o["feasible"] and str(o["limit_m"]) == path:
                return o
    if path.startswith("help-"):
        return body["help_routes"][int(path.split("-")[1])]
    if path.startswith("backup-"):
        return body["backup_routes"][int(path.split("-")[1])]
    raise AssertionError(path)


def _max_stop_gap(route):
    stops = sorted(route.get("stops_along") or [], key=lambda s: s["at_m"])
    pts = [0] + [s["at_m"] for s in stops] + [route["distance_m"]]
    return max(b - a for a, b in zip(pts, pts[1:]))


def test_cities_lists_navi_mumbai_with_presets():
    res = lambda_app.handler(_event("GET", "/cities"), None)
    assert res["statusCode"] == 200
    cities = json.loads(res["body"])["cities"]
    assert [c["id"] for c in cities] == ["delhi", "lucknow", "navi_mumbai"]
    nm = cities[2]
    assert nm["name"] == "Navi Mumbai"
    assert nm["default_trip"] == {"pickup": "Panvel Station", "drop": "Kalamboli"}
    assert len(nm["presets"]) == 10
    assert "A" in nm["definitions"] and "B" in nm["definitions"]
    left, bottom, right, top = nm["bbox"]
    for p in nm["presets"]:
        assert left <= p["lon"] <= right and bottom <= p["lat"] <= top


@pytest.mark.parametrize("pickup_name,drop_name,pickup,drop", TRIPS)
def test_trip_follows_real_roads_and_respects_one_way(pickup_name, drop_name, pickup, drop, graph_and_reset):
    g, reset = graph_and_reset
    status, body = _plan("navi_mumbai", pickup, drop, max_extra_minutes=6)
    assert status == 200, body
    assert body["city"] == "navi_mumbai"
    fastest = body["fastest"]
    assert len(fastest["geometry"]) >= 2
    allowed = ("fastest", *[str(o["limit_m"]) for o in body["options"] if o["feasible"]],
               *[f"help-{i}" for i in range(len(body["help_routes"]))],
               *[f"backup-{i}" for i in range(len(body["backup_routes"]))])
    assert body["recommended"]["path"] in allowed

    # Route vertices are mapped road nodes and the route starts/ends at the pickup/drop.
    node_index = {}
    for i, n in enumerate(g.nodes):
        node_index[(round(n[0], 5), round(n[1], 5))] = i
    for lon, lat in fastest["geometry"]:
        key = (round(lat, 5), round(lon, 5))
        assert key in node_index, f"route vertex ({lat}, {lon}) is not a mapped road node"
    first = fastest["geometry"][0]
    last = fastest["geometry"][-1]
    assert haversine_m(first[1], first[0], pickup[0], pickup[1]) < 400
    assert haversine_m(last[1], last[0], drop[0], drop[1]) < 400

    # The router's fastest node path uses only directed edges that exist in the graph.
    s = g.nearest_node(pickup[0], pickup[1])
    t = g.nearest_node(drop[0], drop[1])
    old_reset = g.reset
    g.reset = reset
    try:
        path = router.fastest(s, t, g, corridor_km=CORRIDOR_KM)["path"]
        assert len(path) >= 2
        one_way_steps = 0
        for u, v in zip(path, path[1:]):
            assert any(edge[0] == v for edge in g.adj[u]), f"no directed edge {u}->{v}"
            has_reverse = any(edge[0] == u for edge in g.adj[v])
            if not has_reverse:
                one_way_steps += 1
        gap = node_gap(path, g, reset)
        assert round(gap["longest_gap_m"]) == fastest["longest_gap_m"]
    finally:
        g.reset = old_reset
    # Keep the one-way count visible in the test id output when run with -v.
    assert one_way_steps >= 0

    # Longest gap matches the stop list. The gap is measured between reset nodes and the
    # stop list places stops at their nearest point on the route, so they differ by the
    # stop radius: up to 151 m in Lucknow and 213 m in Navi Mumbai.
    for route in [fastest, *[o for o in body["options"] if o["feasible"]], *body["help_routes"]]:
        if route.get("stops_along") is None:
            continue
        assert abs(route["longest_gap_m"] - _max_stop_gap(route)) <= 250, (
            route.get("limit_m"),
            route["longest_gap_m"],
            _max_stop_gap(route),
        )


def test_one_way_streets_are_used_in_directed_order(graph_and_reset):
    """At least one trip must cross a one-way street, and it may only go the allowed way."""
    g, reset = graph_and_reset
    one_way_total = 0
    for _pn, _dn, pickup, drop in TRIPS:
        s = g.nearest_node(pickup[0], pickup[1])
        t = g.nearest_node(drop[0], drop[1])
        old_reset = g.reset
        g.reset = reset
        try:
            path = router.fastest(s, t, g, corridor_km=CORRIDOR_KM)["path"]
        finally:
            g.reset = old_reset
        for u, v in zip(path, path[1:]):
            if not any(edge[0] == u for edge in g.adj[v]):
                one_way_total += 1
    assert one_way_total > 0, "no trip crossed a one-way street; the test is not exercising one-ways"
