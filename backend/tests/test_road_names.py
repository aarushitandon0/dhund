"""Road-name runs along a route from the per-node OSM road names."""

from __future__ import annotations

from dhundh.graph import Graph
from dhundh.roadnames import road_name_runs


def _line_graph(n):
    """n nodes about 20 m apart, due north, all connected in a line."""
    nodes = [[28.60 + i * 0.00018, 77.20, 0, 0.0] for i in range(n)]
    adj = [[] for _ in range(n)]
    for i in range(n - 1):
        adj[i].append([i + 1, 20.0, 3.0])
        adj[i + 1].append([i, 20.0, 3.0])
    return Graph(nodes, adj)


def _geometry(graph, indices):
    return [[graph.nodes[i][1], graph.nodes[i][0]] for i in indices]


def test_named_runs_merge_and_cover_the_right_segments():
    g = _line_graph(10)
    path = list(range(10))
    node_road = [
        ["residential", "Old Road"],
        ["residential", "Old Road"],
        ["residential", "Old Road"],
        ["tertiary", "New Road"],
        ["tertiary", "New Road"],
        ["tertiary", "New Road"],
        ["tertiary", "New Road"],
        ["", ""],
        ["", ""],
        ["secondary", "End Road"],
    ]
    geometry = _geometry(g, [0, 3, 7, 9])
    runs = road_name_runs(path, g, geometry, node_road)
    assert runs == [
        {"from_index": 0, "to_index": 1, "name": "Old Road"},
        {"from_index": 1, "to_index": 2, "name": "New Road"},
        {"from_index": 2, "to_index": 3, "name": "End Road"},
    ]


def test_unnamed_segments_have_no_run_and_names_are_never_guessed():
    g = _line_graph(6)
    path = list(range(6))
    node_road = [["", ""] for _ in range(6)]
    node_road[2] = ["residential", "Side Lane"]
    geometry = _geometry(g, [0, 2, 5])
    # Segment 0 (nodes 0..1) has no mapped name; segment 1 (nodes 2..4) has one
    # named node, and unnamed nodes are missing names, not a different road.
    runs = road_name_runs(path, g, geometry, node_road)
    assert runs == [{"from_index": 1, "to_index": 2, "name": "Side Lane"}]
    assert road_name_runs(path, g, geometry, None) == []
    assert road_name_runs(path, g, [[77.20, 28.60]], node_road) == []


def test_most_common_name_wins_on_a_segment():
    g = _line_graph(8)
    path = list(range(8))
    node_road = [["", ""] for _ in range(8)]
    for i in (0, 1, 2, 3, 4):
        node_road[i] = ["trunk", "Flyover"]
    node_road[3] = ["trunk_link", "Ramp"]
    geometry = _geometry(g, [0, 6])
    runs = road_name_runs(path, g, geometry, node_road)
    assert runs == [{"from_index": 0, "to_index": 1, "name": "Flyover"}]


def test_runs_skip_rounding_edge_cases_with_nearest_node():
    g = _line_graph(5)
    path = list(range(5))
    node_road = [["residential", "Main Road"] for _ in range(5)]
    # Geometry points nudged slightly so they do not match the rounded node key.
    geometry = [[g.nodes[0][1] + 0.00001, g.nodes[0][0]], [g.nodes[4][1], g.nodes[4][0] - 0.00001]]
    runs = road_name_runs(path, g, geometry, node_road)
    assert runs == [{"from_index": 0, "to_index": 1, "name": "Main Road"}]
