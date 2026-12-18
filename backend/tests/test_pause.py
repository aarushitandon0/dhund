"""Tests for the optional fog pause rule (pause_below_m and dispatch)."""

import datetime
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
from dhundh import report_store  # noqa: E402

DATA_DIR = os.path.join(BACKEND_DIR, "data")
LUCKNOW_TRIP = {
    "city": "lucknow",
    "pickup": {"lat": 26.8675, "lon": 80.942},
    "drop": {"lat": 26.875, "lon": 80.938},
    "definition": "B",
}


def _event(method, path, body=None):
    return {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
        "queryStringParameters": {},
        "rawQueryString": "",
        "body": body,
    }


def _body(res):
    return json.loads(res["body"])


def _iso(seconds_ago):
    dt = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=seconds_ago)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def _cond(visibility_m, seconds_ago=600, station_name="Lucknow airport"):
    return {
        "station": "VILK",
        "station_name": station_name,
        "observed_at": _iso(seconds_ago) if seconds_ago is not None else None,
        "visibility_m": visibility_m,
        "at_least": False,
        "weather": None,
    }


@pytest.mark.parametrize(
    "visibility,limit,expected",
    [
        (100, 200, "hold"),
        (199, 200, "hold"),
        (200, 200, "go"),  # exactly the limit is go
        (201, 200, "go"),
        (49, 50, "hold"),
        (50, 50, "go"),
        (1000, 1000, "go"),
        (999, 1000, "hold"),
        (2500, 500, "go"),
    ],
)
def test_dispatch_hold_and_go(monkeypatch, visibility, limit, expected):
    monkeypatch.setattr(lambda_app, "_conditions_for", lambda city: _cond(visibility))
    d = lambda_app._dispatch_for("lucknow", limit)
    assert d["status"] == expected
    assert d["pause_below_m"] == limit
    assert d["visibility_m"] == visibility
    assert d["station_name"] == "Lucknow airport"
    assert d["observed_at"] is not None


def test_dispatch_old_report_is_unknown(monkeypatch):
    monkeypatch.setattr(lambda_app, "_conditions_for", lambda city: _cond(100, seconds_ago=91 * 60))
    d = lambda_app._dispatch_for("lucknow", 500)
    assert d["status"] == "unknown"
    assert d["visibility_m"] == 100
    assert d["observed_at"] is not None


def test_dispatch_at_90_minutes_is_still_used(monkeypatch):
    monkeypatch.setattr(lambda_app, "_conditions_for", lambda city: _cond(100, seconds_ago=90 * 60 - 5))
    assert lambda_app._dispatch_for("lucknow", 500)["status"] == "hold"


def test_dispatch_no_report_is_unknown(monkeypatch):
    null_cond = {
        "station": None,
        "station_name": None,
        "observed_at": None,
        "visibility_m": None,
        "at_least": None,
        "weather": None,
    }
    monkeypatch.setattr(lambda_app, "_conditions_for", lambda city: null_cond)
    d = lambda_app._dispatch_for("delhi", 1000)
    assert d == {
        "status": "unknown",
        "pause_below_m": 1000,
        "visibility_m": None,
        "station_name": None,
        "observed_at": None,
    }


@pytest.mark.parametrize("bad", [0, 49, 100, 1000.5, "200", True, None, [], 99999])
def test_pause_below_bad_value_returns_400(monkeypatch, bad):
    monkeypatch.setenv("DHUNDH_LOCAL_DATA_DIR", DATA_DIR)
    body = dict(LUCKNOW_TRIP, pause_below_m=bad)
    res = lambda_app.handler(_event("POST", "/plan", json.dumps(body)), None)
    assert res["statusCode"] == 400
    assert _body(res)["error"] == "invalid_request"


def test_pause_does_not_change_routes(monkeypatch):
    monkeypatch.setenv("DHUNDH_LOCAL_DATA_DIR", DATA_DIR)
    monkeypatch.setattr(report_store, "configured", lambda: False)
    monkeypatch.setattr(lambda_app, "_conditions_for", lambda city: _cond(2500))
    lambda_app._cities.pop("lucknow", None)
    lambda_app._meta_cache.pop("lucknow", None)
    lambda_app._p_available_cache.pop("lucknow", None)

    plain_res = lambda_app.handler(_event("POST", "/plan", json.dumps(LUCKNOW_TRIP)), None)
    assert plain_res["statusCode"] == 200
    plain = _body(plain_res)
    assert "dispatch" not in plain

    with_pause = dict(LUCKNOW_TRIP, pause_below_m=500)
    paused_res = lambda_app.handler(_event("POST", "/plan", json.dumps(with_pause)), None)
    assert paused_res["statusCode"] == 200
    paused = _body(paused_res)
    assert paused["dispatch"]["status"] == "go"
    for key in ("fastest", "options", "help_routes", "backup_routes", "stops", "limits_m"):
        assert paused[key] == plain[key]
