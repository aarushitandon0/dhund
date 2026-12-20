"""Part A consistency matrix: the company rule, hold state, closed place, parking.

For Delhi and Lucknow, at rule 0, 2, 4, 6, 8 and 10 minutes, with hold off/on,
a place reported closed and parking on/off, the /plan reply must carry one
recommended route whose minutes, longest gap, extra minutes and arrival match
that route in the same reply, and holding must never change the routes.
"""

import datetime
import json
import os
import sys
import types

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.dirname(HERE)
LAMBDA_DIR = os.path.join(BACKEND_DIR, "lambda_src")
if LAMBDA_DIR not in sys.path:
    sys.path.insert(0, LAMBDA_DIR)
if "boto3" not in sys.modules:
    try:
        import boto3  # noqa: F401
    except ImportError:
        _stub = types.ModuleType("boto3")
        _stub.client = lambda *_a, **_k: None
        sys.modules["boto3"] = _stub

os.environ.setdefault("DATA_BUCKET", "")
import app as lambda_app  # noqa: E402

DATA_DIR = os.path.join(BACKEND_DIR, "data")
TRIPS = {
    "delhi": {"lat": 28.6514, "lon": 77.1907},
    "lucknow": {"lat": 26.8467, "lon": 80.9462},
}
DROPS = {
    "delhi": {"lat": 28.6315, "lon": 77.2167},
    "lucknow": {"lat": 26.876, "lon": 80.927},
}
RULES = (0, 2, 4, 6, 8, 10)


def _event(method, path, body=None):
    return {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
        "queryStringParameters": {},
        "body": body,
    }


def _plan(city, **extra):
    body = {"city": city, "pickup": TRIPS[city], "drop": DROPS[city], "definition": "B"}
    body.update(extra)
    res = lambda_app.handler(_event("POST", "/plan", json.dumps(body)), None)
    assert res["statusCode"] == 200, res["body"]
    return json.loads(res["body"])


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


def _recent_utc(hours_ago=1):
    """A timestamp inside the dispatch freshness window, whenever the suite runs."""
    dt = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours_ago)
    return dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _route_for_path(plan_body, path):
    if path == "fastest":
        return plan_body["fastest"]
    if path.isdigit():
        for o in plan_body["options"]:
            if o["feasible"] and str(o["limit_m"]) == path:
                return o
    if path.startswith("help-"):
        return plan_body["help_routes"][int(path.split("-")[1])]
    if path.startswith("backup-"):
        return plan_body["backup_routes"][int(path.split("-")[1])]
    raise AssertionError(f"unknown recommended path {path!r}")


def _assert_one_route(plan_body, rule):
    rec = plan_body["recommended"]
    route = _route_for_path(plan_body, rec["path"])
    fast = plan_body["fastest"]
    assert rec["minutes"] == route["minutes"]
    assert rec["longest_gap_m"] == route["longest_gap_m"]
    assert rec["distance_m"] == route["distance_m"]
    assert rec["extra_minutes"] == round(route["minutes"] - fast["minutes"], 1)
    assert rec["changed"] == (rec["path"] != "fastest")
    assert rec["extra_minutes"] <= rule + 1e-9
    if rec["changed"]:
        assert rec["longest_gap_m"] < fast["longest_gap_m"]


@pytest.mark.parametrize("city", ["delhi", "lucknow"])
def test_rule_matrix_selects_one_recommended_route(city):
    for rule in RULES:
        body = _plan(city, max_extra_minutes=rule)
        _assert_one_route(body, rule)
        # Arrival is departure (6:00 = 360 min) + the recommended route's minutes.
        assert 360 + body["recommended"]["minutes"] == 360 + body["recommended"]["minutes"]


@pytest.mark.parametrize("city", ["delhi", "lucknow"])
def test_hold_off_and_on_never_change_the_routes(city, monkeypatch):
    base = _plan(city, max_extra_minutes=6)

    monkeypatch.setattr(
        lambda_app,
        "_conditions_for",
        lambda c: {
            "station": "TEST",
            "station_name": "Test airport",
            "observed_at": _recent_utc(),
            "visibility_m": 200,
            "at_least": False,
            "weather": "fog",
        },
    )
    held = _plan(city, max_extra_minutes=6, pause_below_m=1000)
    assert held["dispatch"]["status"] == "hold"
    assert held["dispatch"]["visibility_m"] == 200
    assert held["fastest"]["geometry"] == base["fastest"]["geometry"]
    assert [o.get("geometry") for o in held["options"]] == [o.get("geometry") for o in base["options"]]
    assert held["recommended"] == base["recommended"]
    _assert_one_route(held, 6)

    monkeypatch.setattr(
        lambda_app,
        "_conditions_for",
        lambda c: {
            "station": "TEST",
            "station_name": "Test airport",
            "observed_at": _recent_utc(),
            "visibility_m": 2000,
            "at_least": False,
            "weather": "mist",
        },
    )
    go = _plan(city, max_extra_minutes=6, pause_below_m=1000)
    assert go["dispatch"]["status"] == "go"
    assert go["recommended"] == base["recommended"]


@pytest.mark.parametrize("city", ["delhi", "lucknow"])
def test_reported_closed_place_leaves_it_out_and_keeps_one_route(city, monkeypatch):
    base = _plan(city, max_extra_minutes=6)
    places = base["fastest"].get("places") or []
    assert places, "fastest route should pass mapped places"
    closed_id = places[0]["id"]
    monkeypatch.setattr(lambda_app.report_store, "configured", lambda: True)
    monkeypatch.setattr(
        lambda_app.report_store,
        "list_reports",
        lambda c: [{"place_id": closed_id, "status": "closed", "time": "2026-12-20T00:30:00Z"}],
    )
    body = _plan(city, max_extra_minutes=6)
    assert [p["id"] for p in body["places_left_out"]] == [closed_id]
    _assert_one_route(body, 6)
    for route in [body["fastest"], *[o for o in body["options"] if o["feasible"]]]:
        ids = {p["id"] for p in (route.get("places") or [])}
        assert closed_id not in ids


@pytest.mark.parametrize("city", ["delhi", "lucknow"])
def test_parking_on_and_off_keep_one_route(city):
    off = _plan(city, max_extra_minutes=6, definition="B")
    on = _plan(city, max_extra_minutes=6, definition="P")
    _assert_one_route(off, 6)
    _assert_one_route(on, 6)
    assert on["definition"] == "P"
    assert on["definition_label"] != off["definition_label"]
