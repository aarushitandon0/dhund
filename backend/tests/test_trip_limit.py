"""Trip-length limit: 8,000 m straight line, checked before routing."""

import json
import os

import pytest

from dhundh.graph import haversine_m
from dhundh.plan import DEFAULT_MAX_TRIP_M, TooFarError, plan
from tests.test_plan import DROP, make_graph, make_meta, reset_set_B

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_default_trip_limit_is_8000_m():
    assert DEFAULT_MAX_TRIP_M == 8000.0
    for city in ("delhi_full", "lucknow_full"):
        with open(os.path.join(BACKEND, "data", city, "meta.json"), encoding="utf-8") as fh:
            meta = json.load(fh)
        assert meta["max_trip_m"] == 8000


def test_trip_over_limit_is_rejected_and_at_limit_allowed():
    g = make_graph(with_far_node=True)
    meta = make_meta(g)
    reset = reset_set_B(g)
    far = {"lat": 28.685, "lon": 77.200}
    straight = haversine_m(far["lat"], far["lon"], DROP["lat"], DROP["lon"])
    assert straight > 8000
    with pytest.raises(TooFarError) as exc:
        plan(g, meta, reset, far, DROP)
    assert "trips longer than 8000 m" in exc.value.message
    # Exactly at the measured straight-line distance is allowed.
    res = plan(g, meta, reset, far, DROP, max_trip_m=straight)
    assert res["straight_line_m"] == int(round(straight))
    # One metre below it is rejected.
    with pytest.raises(TooFarError):
        plan(g, meta, reset, far, DROP, max_trip_m=straight - 1)
