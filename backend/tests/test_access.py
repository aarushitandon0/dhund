"""Tests for the road access check on small hand-made graphs."""

from dhundh.access import add_road_access, road_access_m
from dhundh.graph import Graph


def graph_of(nodes, adj, bbox=(77.19, 28.59, 77.24, 28.64)):
    """nodes: [(lat, lon), ...]; adj: {u: [(v, length_m), ...]} (time = length)."""
    node_rows = [[lat, lon, 0, 0.0] for lat, lon in nodes]
    adj_rows = [[] for _ in nodes]
    for u, edges in adj.items():
        adj_rows[u] = [[v, length, length / 5.0] for v, length in edges]
    return Graph(node_rows, adj_rows, bbox=bbox)


def test_place_beside_the_road():
    # Path 0 -> 1 -> 2; the place is about 30 m off node 1.
    g = graph_of(
        [(28.600, 77.200), (28.601, 77.200), (28.602, 77.200)],
        {0: [(1, 111.0)], 1: [(2, 111.0)]},
    )
    d = road_access_m(g, 28.601, 77.2003, [0, 1, 2])
    assert d == 0.0


def test_place_across_a_divided_road_with_a_far_u_turn():
    # Path goes north on the west carriageway 0 -> 1; the place is on the east
    # side, nearest to node 2 on the other carriageway. The only way there is
    # north to the U-turn (3) and back south: 150 + 260 = 410 m, over 400 m.
    g = graph_of(
        [
            (28.600, 77.200),  # 0 west carriageway
            (28.601, 77.200),  # 1 west carriageway, 20 m from the place
            (28.601, 77.2003),  # 2 east carriageway, 5 m from the place
            (28.603, 77.200),  # 3 U-turn north
        ],
        {0: [(1, 111.0)], 1: [(3, 222.0)], 3: [(2, 260.0)]},
    )
    # 1 is within 100 m of the place (about 25 m), but reaching the nearest
    # road point (2) by road takes 482 m, so it is over the 400 m limit.
    assert road_access_m(g, 28.601, 77.20025, [0, 1]) is None


def test_place_across_a_divided_road_with_a_near_u_turn():
    # Same shape, but the U-turn and the way back fit inside 400 m: 150 + 140.
    g = graph_of(
        [
            (28.600, 77.200),  # 0
            (28.601, 77.200),  # 1
            (28.601, 77.2003),  # 2 nearest to the place
            (28.602, 77.200),  # 3 U-turn
        ],
        {0: [(1, 111.0)], 1: [(3, 111.0)], 3: [(2, 140.0)]},
    )
    d = road_access_m(g, 28.601, 77.20025, [0, 1])
    assert d is not None
    assert abs(d - 251.0) < 1.0


def test_one_way_street_blocks_the_short_way():
    # The place is next to node 2. The path passes node 1, which is within
    # 100 m of the place, but the street is one-way from 2 to 1, so there is
    # no road from the path to node 2.
    g = graph_of(
        [(28.600, 77.200), (28.601, 77.200), (28.601, 77.2006)],
        {2: [(1, 60.0)]},
    )
    assert road_access_m(g, 28.601, 77.2006, [0, 1]) is None


def test_one_way_street_lets_the_rider_through():
    # The same street in the direction the rider can use: 1 -> 2 is 60 m.
    g = graph_of(
        [(28.600, 77.200), (28.601, 77.200), (28.601, 77.2006)],
        {1: [(2, 60.0)]},
    )
    d = road_access_m(g, 28.601, 77.2006, [0, 1])
    assert d is not None
    assert abs(d - 60.0) < 1.0


def test_place_at_the_end_of_the_route():
    # Path 0 -> 1 -> 2; the place is nearest to node 3, just past the end of
    # the route. Node 2 is within 100 m of the place, so the rider reaches it
    # by carrying on 60 m from the end.
    g = graph_of(
        [(28.600, 77.200), (28.601, 77.200), (28.602, 77.200), (28.602, 77.2006)],
        {0: [(1, 111.0)], 1: [(2, 111.0)], 2: [(3, 60.0)]},
    )
    d = road_access_m(g, 28.602, 77.2006, [0, 1, 2])
    assert d is not None
    assert abs(d - 60.0) < 1.0


def test_add_road_access_counts_places_within_300_m():
    g = graph_of(
        [(28.600, 77.200), (28.601, 77.200), (28.602, 77.200), (28.602, 77.2006)],
        {0: [(1, 111.0)], 1: [(2, 111.0)], 2: [(3, 60.0)]},
    )
    places = [
        {"id": "a", "lat": 28.601, "lon": 77.2003, "name": "Beside", "kind": "hospital",
         "hours_tagged_24_7": False, "at_m": 100},
        {"id": "b", "lat": 28.602, "lon": 77.2006, "name": "End", "kind": "fuel",
         "hours_tagged_24_7": True, "at_m": 222},
    ]
    out, reachable = add_road_access(g, [0, 1, 2], places)
    assert [p["road_access_m"] for p in out] == [0, 60]
    assert reachable == 2
    assert "road_access_m" not in places[0]  # input dicts are not changed
