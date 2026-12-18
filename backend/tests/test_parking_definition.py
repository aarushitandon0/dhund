"""Checks for the optional P definition (parking areas) in the Lambda handler."""

import os
import sys
import types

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


def test_p_label_is_exact():
    assert lambda_app.P_DEFINITION_LABEL == (
        "mapped place to stop (hospital, fuel station, pharmacy or parking area; "
        "hours and access not confirmed)"
    )


def test_definitions_with_p_files_present(monkeypatch):
    def fake_ensure(city, names):
        base = os.path.join(BACKEND_DIR, "data", "delhi_full")
        return {n: os.path.join(base, n) for n in names}

    monkeypatch.setattr(lambda_app, "_ensure_files", fake_ensure)
    lambda_app._p_available_cache.clear()
    try:
        assert lambda_app._definitions("delhi") == ["A", "B", "P"]
    finally:
        lambda_app._p_available_cache.clear()


def test_definitions_with_p_files_missing(monkeypatch):
    def missing(city, names):
        raise FileNotFoundError("no P files")

    monkeypatch.setattr(lambda_app, "_ensure_files", missing)
    lambda_app._p_available_cache.clear()
    try:
        assert lambda_app._p_available("delhi") is False
        assert lambda_app._definitions("delhi") == ["A", "B"]
    finally:
        lambda_app._p_available_cache.clear()
