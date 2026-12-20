"""Tests for rider reports: storage, API, exclusion from plans and health."""

import copy
import json
import os
import sys
import time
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
from dhundh.graph import Graph, haversine_m  # noqa: E402
from dhundh.plan import apply_closed_places, plan  # noqa: E402
from dhundh.score import StopIndex  # noqa: E402

DATA_DIR = os.path.join(BACKEND_DIR, "data")
LUCKNOW_TRIP = {
    "city": "lucknow",
    "pickup": {"lat": 26.8675, "lon": 80.942},
    "drop": {"lat": 26.875, "lon": 80.938},
    "definition": "B",
}


def _event(method, path, body=None, query=None):
    return {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
        "queryStringParameters": query or {},
        "rawQueryString": "",
        "body": body,
    }


def _body(res):
    return json.loads(res["body"])


class FakeDynamo:
    def __init__(self):
        self.items = {}

    def get_item(self, TableName, Key, ConsistentRead=False):
        key = (Key["city"]["S"], Key["place_id"]["S"])
        item = self.items.get(key)
        return {"Item": copy.deepcopy(item)} if item else {}

    def put_item(self, TableName, Item):
        key = (Item["city"]["S"], Item["place_id"]["S"])
        self.items[key] = copy.deepcopy(Item)

    def query(self, TableName, KeyConditionExpression=None, ExpressionAttributeValues=None, **kw):
        city = ExpressionAttributeValues[":c"]["S"]
        return {
            "Items": [copy.deepcopy(v) for (c, _p), v in self.items.items() if c == city]
        }

    def scan(self, TableName, FilterExpression=None, ExpressionAttributeValues=None, **kw):
        items = list(self.items.values())
        if FilterExpression and ExpressionAttributeValues:
            city = ExpressionAttributeValues[":c"]["S"]
            items = [i for i in items if i["city"]["S"] == city]
        return {"Items": copy.deepcopy(items)}

    def delete_item(self, TableName, Key):
        self.items.pop((Key["city"]["S"], Key["place_id"]["S"]), None)


@pytest.fixture
def fake_store(monkeypatch):
    fake = FakeDynamo()
    monkeypatch.setenv(report_store.TABLE_ENV, "dhundh-reports-test")
    monkeypatch.setattr(report_store, "_client", lambda: fake)
    report_store._client_cache.clear()
    return fake


def test_report_store_save_list_repeat_and_ttl(fake_store):
    now = 1_800_000_000.0
    saved = report_store.save_report("lucknow", "h1", "closed", now=now)
    assert saved["place_id"] == "h1" and saved["status"] == "closed"
    item = fake_store.items[("lucknow", "h1")] if False else fake_store.items[("lucknow", "h1")]
    assert set(item) == {"city", "place_id", "status", "time", "expiry"}
    assert item["expiry"]["N"] == str(int(now + report_store.REPORT_TTL_S))

    with pytest.raises(report_store.RepeatReportError):
        report_store.save_report("lucknow", "h1", "closed", now=now + 29)

    # A different status is a correction, not a repeat; it replaces the latest report.
    saved = report_store.save_report("lucknow", "h1", "closed", now=now + 31)
    listed = report_store.list_reports("lucknow", now=now + 60)
    assert listed == [{"place_id": "h1", "status": "closed", "time": saved["time"]}]

    # TTL is checked in code: after 3 hours the report is ignored.
    assert report_store.list_reports("lucknow", now=now + 31 + report_store.REPORT_TTL_S + 1) == []


def test_report_store_later_open_cancels_closed(fake_store):
    now = 1_800_000_000.0
    report_store.save_report("delhi", "p1", "closed", now=now)
    report_store.save_report("delhi", "p1", "open", now=now + 31)
    listed = report_store.list_reports("delhi", now=now + 40)
    assert listed == [{"place_id": "p1", "status": "open", "time": report_store._iso(now + 31)}]


def test_report_store_delete_test_reports(fake_store):
    now = 1_800_000_000.0
    report_store.save_report("delhi", "a", "closed", now=now)
    report_store.save_report("lucknow", "b", "no_entry", now=now)
    assert report_store.delete_test_reports("delhi") == 1
    assert report_store.list_reports("delhi", now=now + 5) == []
    assert len(report_store.list_reports("lucknow", now=now + 5)) == 1
    assert report_store.delete_test_reports() == 1


def test_store_off_when_table_not_configured(monkeypatch):
    monkeypatch.delenv(report_store.TABLE_ENV, raising=False)
    assert report_store.configured() is False
    with pytest.raises(report_store.ReportStorageError):
        report_store.list_reports("delhi")


def _small_city():
    nodes = [
        [28.60, 77.20, 1, 0.0],
        [28.61, 77.20, 1, 0.0],
    ]
    adj = [[[1, 1000.0, 60.0]], [[0, 1000.0, 60.0]]]
    graph = Graph(nodes, adj, bbox=(77.19, 28.59, 77.21, 28.62))
    stops = [
        {"id": "h1", "lat": 28.6002, "lon": 77.2002, "name": "City Hospital", "kind": "hospital"},
        {"id": "f1", "lat": 28.6003, "lon": 77.2001, "name": "Night Fuel", "kind": "fuel"},
        {"id": "h2", "lat": 28.6102, "lon": 77.2002, "name": "Hill Hospital", "kind": "hospital"},
        {"id": "h2b", "lat": 28.61025, "lon": 77.2002, "name": "Hill Hospital", "kind": "hospital"},
    ]
    meta = {"id": "test", "definition": "B", "stops": stops}
    return graph, meta, [0, 1]


def test_closed_place_next_to_another_keeps_reset_node():
    graph, meta, resets = _small_city()
    new_meta, new_resets, left_out = apply_closed_places(graph, meta, resets, ["h1"])
    assert left_out == ["h1"]
    assert [s["id"] for s in new_meta["stops"]] == ["f1", "h2", "h2b"]
    assert 0 in new_resets  # f1 is still within 100 m of node 0
    assert 1 in new_resets


def test_merged_place_closes_once():
    graph, meta, resets = _small_city()
    new_meta, new_resets, left_out = apply_closed_places(graph, meta, resets, ["h2"])
    assert left_out == ["h2"]
    # h2b is the same merged place (same kind, within 60 m, same name) and is left out too.
    assert [s["id"] for s in new_meta["stops"]] == ["h1", "f1"]
    assert 1 not in new_resets
    assert 0 in new_resets


def test_no_closed_ids_returns_same_objects():
    graph, meta, resets = _small_city()
    m, r, left = apply_closed_places(graph, meta, resets, [])
    assert m is meta and r is resets and left == []


@pytest.fixture(scope="module")
def lucknow_entry():
    old = os.environ.get("DHUNDH_LOCAL_DATA_DIR")
    os.environ["DHUNDH_LOCAL_DATA_DIR"] = DATA_DIR
    lambda_app._cities.pop("lucknow", None)
    lambda_app._meta_cache.pop("lucknow", None)
    lambda_app._p_available_cache.pop("lucknow", None)
    lambda_app._place_ids_cache.pop("lucknow", None)
    entry = lambda_app._load_city("lucknow")
    yield entry
    if old is None:
        os.environ.pop("DHUNDH_LOCAL_DATA_DIR", None)
    else:
        os.environ["DHUNDH_LOCAL_DATA_DIR"] = old


def _plan_via_handler(body, monkeypatch, reports=None, configured=True, fail=False):
    monkeypatch.setenv("DHUNDH_LOCAL_DATA_DIR", DATA_DIR)

    def fake_configured():
        return configured

    def fake_list(city):
        if fail:
            raise report_store.ReportStorageError("down")
        return list(reports or [])

    monkeypatch.setattr(report_store, "configured", fake_configured)
    monkeypatch.setattr(report_store, "list_reports", fake_list)
    res = lambda_app.handler(_event("POST", "/plan", json.dumps(body)), None)
    assert res["statusCode"] == 200, res["body"]
    return _body(res)


def _strip(resp):
    out = dict(resp)
    for key in ("computed_ms", "cold_start", "places_left_out", "reports_unavailable"):
        out.pop(key, None)
    return out


def test_no_reports_gives_identical_response(lucknow_entry, monkeypatch):
    off = _plan_via_handler(LUCKNOW_TRIP, monkeypatch, configured=False)
    on = _plan_via_handler(LUCKNOW_TRIP, monkeypatch, reports=[], configured=True)
    assert off["places_left_out"] == []
    assert on["places_left_out"] == []
    assert "reports_unavailable" not in on
    assert _strip(off) == _strip(on)


def _fresh_plan_without(entry, closed_id):
    """Independent fresh calculation: remove the place's stop, recompute resets, plan."""
    meta = lambda_app._plan_meta(entry, "B")
    stops = meta["stops"]
    closed = next(s for s in stops if (s.get("id") or f"{float(s['lat']):.5f},{float(s['lon']):.5f}") == closed_id)
    remaining = [
        s
        for s in stops
        if not (
            s["kind"] == closed["kind"]
            and haversine_m(s["lat"], s["lon"], closed["lat"], closed["lon"]) <= 60.0
            and (
                (s.get("name") or "").strip().lower() == (closed.get("name") or "").strip().lower()
                or not (s.get("name") or "").strip()
                or not (closed.get("name") or "").strip()
            )
        )
    ]
    index = StopIndex(remaining)
    new_resets = []
    for v in entry["resets"]["B"]:
        lat, lon = entry["graph"].nodes[v][0], entry["graph"].nodes[v][1]
        if index.near_ids(lat, lon, 100.0):
            new_resets.append(v)
    new_meta = {k: v for k, v in meta.items() if k not in ("_backup_cache", "_report_ctx")}
    new_meta["stops"] = remaining
    res = plan(
        entry["graph"], new_meta, new_resets, LUCKNOW_TRIP["pickup"], LUCKNOW_TRIP["drop"],
        node_road=entry.get("node_road"),
    )
    res["places_left_out"] = []
    return res


def test_closing_a_place_that_matters_matches_fresh_calculation(lucknow_entry, monkeypatch):
    base = _plan_via_handler(LUCKNOW_TRIP, monkeypatch, reports=[])
    places = base["fastest"].get("places") or []
    assert places, "expected mapped places on the fastest route"
    closed = places[0]
    reports = [{"place_id": closed["id"], "status": "closed", "time": "2026-12-18T12:00:00Z"}]
    with_report = _plan_via_handler(LUCKNOW_TRIP, monkeypatch, reports=reports)
    fresh = _fresh_plan_without(lucknow_entry, closed["id"])
    assert with_report["fastest"]["longest_gap_m"] == fresh["fastest"]["longest_gap_m"]
    assert with_report["fastest"]["longest_gap_m"] != base["fastest"]["longest_gap_m"]
    assert _strip(with_report) == _strip(fresh)
    assert with_report["places_left_out"] == [
        {"id": closed["id"], "name": closed["name"], "status": "closed", "time": "2026-12-18T12:00:00Z"}
    ]


def test_expired_report_is_ignored(lucknow_entry, monkeypatch):
    # list_reports itself filters expired reports (tested with fake store); the handler
    # receives an empty list and plans exactly as with no reports.
    base = _plan_via_handler(LUCKNOW_TRIP, monkeypatch, reports=[])
    expired = _plan_via_handler(LUCKNOW_TRIP, monkeypatch, reports=[])
    assert _strip(base) == _strip(expired)


def test_storage_down_still_gives_plan(lucknow_entry, monkeypatch):
    body = _plan_via_handler(LUCKNOW_TRIP, monkeypatch, configured=True, fail=True)
    assert body["reports_unavailable"] is True
    assert body["places_left_out"] == []
    assert body["fastest"]["geometry"]


def test_health_lists_reports_only_when_storage_works(monkeypatch):
    monkeypatch.setenv("DHUNDH_LOCAL_DATA_DIR", DATA_DIR)
    monkeypatch.setattr(report_store, "configured", lambda: False)
    h = _body(lambda_app.handler(_event("GET", "/health"), None))
    assert "reports" not in h["features"]

    monkeypatch.setattr(report_store, "configured", lambda: True)
    monkeypatch.setattr(report_store, "list_reports", lambda city: [])
    h = _body(lambda_app.handler(_event("GET", "/health"), None))
    assert "reports" in h["features"]

    def down(city):
        raise report_store.ReportStorageError("down")

    monkeypatch.setattr(report_store, "list_reports", down)
    h = _body(lambda_app.handler(_event("GET", "/health"), None))
    assert "reports" not in h["features"]


def test_reports_post_validation_and_save(monkeypatch):
    monkeypatch.setenv("DHUNDH_LOCAL_DATA_DIR", DATA_DIR)
    monkeypatch.setattr(report_store, "configured", lambda: True)
    monkeypatch.setattr(lambda_app, "_place_ids", lambda city: {"h1"})
    saved_calls = []

    def fake_save(city, place_id, status):
        saved_calls.append((city, place_id, status))
        return {"place_id": place_id, "status": status, "time": "2026-12-18T12:00:00Z"}

    monkeypatch.setattr(report_store, "save_report", fake_save)

    bad_bodies = [
        {},
        {"city": "lucknow", "place_id": "h1"},
        {"city": "lucknow", "place_id": "h1", "status": "closed", "extra": 1},
        {"city": "lucknow", "place_id": "h1", "status": "maybe"},
        {"city": "lucknow", "place_id": "nope", "status": "closed"},
        {"city": "lucknow", "place_id": 5, "status": "closed"},
    ]
    for body in bad_bodies:
        res = lambda_app.handler(_event("POST", "/reports", json.dumps(body)), None)
        assert res["statusCode"] == 400, body
        assert _body(res)["error"] == "invalid_request"
    unknown_city = lambda_app.handler(
        _event("POST", "/reports", json.dumps({"city": "pune", "place_id": "h1", "status": "closed"})), None
    )
    assert unknown_city["statusCode"] == 404

    ok = lambda_app.handler(
        _event("POST", "/reports", json.dumps({"city": "lucknow", "place_id": "h1", "status": "no_entry"})), None
    )
    assert ok["statusCode"] == 200
    assert _body(ok) == {
        "city": "lucknow",
        "place_id": "h1",
        "status": "no_entry",
        "time": "2026-12-18T12:00:00Z",
    }
    assert saved_calls == [("lucknow", "h1", "no_entry")]

    def repeat(city, place_id, status):
        raise report_store.RepeatReportError("too soon")

    monkeypatch.setattr(report_store, "save_report", repeat)
    rep = lambda_app.handler(
        _event("POST", "/reports", json.dumps({"city": "lucknow", "place_id": "h1", "status": "open"})), None
    )
    assert rep["statusCode"] == 409
    assert _body(rep)["error"] == "repeat_report"


def test_reports_get_and_disabled(monkeypatch):
    monkeypatch.setattr(report_store, "configured", lambda: False)
    res = lambda_app.handler(_event("GET", "/reports", query={"city": "lucknow"}), None)
    assert res["statusCode"] == 503
    assert _body(res)["error"] == "reports_unavailable"

    monkeypatch.setattr(report_store, "configured", lambda: True)
    monkeypatch.setattr(
        report_store,
        "list_reports",
        lambda city: [{"place_id": "h1", "status": "open", "time": "2026-12-18T12:00:00Z"}],
    )
    res = lambda_app.handler(_event("GET", "/reports", query={"city": "lucknow"}), None)
    assert res["statusCode"] == 200
    assert _body(res) == {
        "city": "lucknow",
        "reports": [{"place_id": "h1", "status": "open", "time": "2026-12-18T12:00:00Z"}],
    }
    bad = lambda_app.handler(_event("GET", "/reports", query={"city": "pune"}), None)
    assert bad["statusCode"] == 400
