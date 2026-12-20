"""Checks for DHUNDH_LOCAL_DATA_DIR, the sam-local health label and max_extra_minutes."""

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
        "body": body,
    }


@pytest.fixture(autouse=True)
def _clean_caches(monkeypatch):
    lambda_app._cities.clear()
    lambda_app._meta_cache.clear()
    lambda_app._p_available_cache.clear()
    lambda_app._served.clear()
    lambda_app._conditions_cache.clear()
    yield
    lambda_app._cities.clear()
    lambda_app._meta_cache.clear()
    lambda_app._p_available_cache.clear()


def test_local_data_dir_reads_files_and_never_calls_s3(monkeypatch):
    monkeypatch.setenv("DHUNDH_LOCAL_DATA_DIR", DATA_DIR)
    monkeypatch.setenv("DATA_BUCKET", "not-used")
    monkeypatch.delenv("AWS_SAM_LOCAL", raising=False)

    def no_s3():
        raise AssertionError("S3 must not be called when DHUNDH_LOCAL_DATA_DIR is set")

    monkeypatch.setattr(lambda_app, "_s3", no_s3)

    health = lambda_app.handler(_event("GET", "/health"), None)
    assert health["statusCode"] == 200
    body = json.loads(health["body"])
    assert body["ok"] is True
    assert body["runtime"] == "aws-lambda"  # not sam local

    cities = lambda_app.handler(_event("GET", "/cities"), None)
    assert cities["statusCode"] == 200
    names = [c["id"] for c in json.loads(cities["body"])["cities"]]
    assert names == ["delhi", "lucknow", "navi_mumbai"]
    assert json.loads(cities["body"])["cities"][1]["definitions"] == ["A", "B", "P"]

    plan_res = lambda_app.handler(_event("POST", "/plan", json.dumps(LUCKNOW_TRIP)), None)
    assert plan_res["statusCode"] == 200
    plan_body = json.loads(plan_res["body"])
    assert plan_body["city"] == "lucknow"
    assert "backup_routes" in plan_body
    assert "recommended" not in plan_body

    p_body = dict(LUCKNOW_TRIP, definition="P")
    p_res = lambda_app.handler(_event("POST", "/plan", json.dumps(p_body)), None)
    assert p_res["statusCode"] == 200
    assert json.loads(p_res["body"])["definition"] == "P"


def test_without_local_data_dir_the_s3_path_is_used(monkeypatch, tmp_path):
    monkeypatch.delenv("DHUNDH_LOCAL_DATA_DIR", raising=False)
    monkeypatch.setattr(lambda_app.tempfile, "gettempdir", lambda: str(tmp_path))
    calls = []

    class FakeS3:
        def download_file(self, bucket, key, path):
            calls.append((bucket, key))
            with open(path, "w", encoding="utf-8") as fh:
                fh.write("{}")

    monkeypatch.setattr(lambda_app, "_s3", lambda: FakeS3())
    paths = lambda_app._ensure_files("delhi", ("meta.json",))
    assert calls == [("", "delhi/meta.json")]
    assert paths["meta.json"] == os.path.join(str(tmp_path), "delhi", "meta.json")
    assert os.path.exists(paths["meta.json"])


def test_sam_local_runtime_label(monkeypatch):
    monkeypatch.setenv("AWS_SAM_LOCAL", "true")
    monkeypatch.delenv("DHUNDH_LOCAL_DATA_DIR", raising=False)
    health = lambda_app.handler(_event("GET", "/health"), None)
    body = json.loads(health["body"])
    assert body["runtime"] == "sam-local"
    assert "region" in body


def test_max_extra_minutes_validation_and_recommended(monkeypatch):
    monkeypatch.setenv("DHUNDH_LOCAL_DATA_DIR", DATA_DIR)
    for bad in (-1, 16, 100, "6", True, None, [6]):
        body = dict(LUCKNOW_TRIP, max_extra_minutes=bad)
        res = lambda_app.handler(_event("POST", "/plan", json.dumps(body)), None)
        assert res["statusCode"] == 400, f"max_extra_minutes={bad!r}"
        assert json.loads(res["body"])["error"] == "invalid_request"

    ok = dict(LUCKNOW_TRIP, max_extra_minutes=6)
    res = lambda_app.handler(_event("POST", "/plan", json.dumps(ok)), None)
    assert res["statusCode"] == 200
    body = json.loads(res["body"])
    rec = body["recommended"]
    assert set(rec) == {
        "path", "minutes", "extra_minutes", "distance_m", "extra_distance_m",
        "longest_gap_m", "fastest_longest_gap_m", "backup_gap_m", "places", "spots", "changed",
    }
    assert rec["fastest_longest_gap_m"] == body["fastest"]["longest_gap_m"]
    assert rec["minutes"] >= body["fastest"]["minutes"]
    assert isinstance(rec["changed"], bool)
    if not rec["changed"]:
        assert rec["path"] == "fastest"
        assert rec["extra_minutes"] == 0.0
