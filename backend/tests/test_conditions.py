"""Tests for GET /conditions and the raw METAR visibility parser."""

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

# boto3 is built into the Lambda runtime but may not be installed for local tests.
if "boto3" not in sys.modules:
    try:
        import boto3  # noqa: F401
    except ImportError:
        _stub = types.ModuleType("boto3")
        _stub.client = lambda *_a, **_k: None
        sys.modules["boto3"] = _stub

os.environ.setdefault("DATA_BUCKET", "")
import app as lambda_app  # noqa: E402


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("VILK 160830Z 29004KT 2500 HZ NSC 17/05 Q1019 NOSIG", (2500, False, "haze")),
        ("METAR VIDP 181230Z 26005KT 4000 HZ NSC 17/05 Q1019 NOSIG", (4000, False, "haze")),
        ("METAR VIDP 041500Z COR 09004KT 2400 HZ FEW100 18/12 Q1016 NOSIG", (2400, False, "haze")),
        ("METAR VIDP 041500Z AUTO 09004KT 1200 BR NSC 18/12 Q1016", (1200, False, "mist")),
        ("VIDP 160830Z 28004KT 9999 SKC 17/05 Q1019", (10000, True, None)),
        ("VIDP 160830Z 28004KT CAVOK 17/05 Q1019", (10000, True, None)),
        ("VIDP 160830Z 28004KT 280V340 1500 FG 17/05 Q1019", (1500, False, "fog")),
        ("VIDP 160830Z 28004KT 0800SW FG 17/05 Q1019", (800, False, "fog")),
        ("VIDP 160830Z 28004KT 4000 R28/0600 HZ 17/05 Q1019", (4000, False, "haze")),
        ("VIDP 160830Z 28004KT R28/0600 HZ 17/05 Q1019", (None, None, "haze")),
        ("VIDP 160830Z 28004KT 5000 BECMG 0600 0800 FG", (5000, False, None)),
        ("VIDP 160830Z 28004KT 5000 TEMPO 1500 FG", (5000, False, None)),
        ("VIDP 160830Z 28004KT 5000 RMK VIS 0800 FG", (5000, False, None)),
        ("VIDP 160830Z 28004KT 3000 -BR NSC 17/05 Q1019", (3000, False, "mist")),
        ("VIDP 160830Z 28004KT 3000 FU NSC 17/05 Q1019", (3000, False, "smoke")),
        ("VIDP 160830Z 28004KT 3000 +HZ NSC 17/05 Q1019", (3000, False, "haze")),
        ("VIDP 160830Z 28004KT 3000 VCFG NSC 17/05 Q1019", (3000, False, "fog")),
        ("VIDP 160830Z 28004KT 3000 NSC 17/05 Q1019", (3000, False, None)),
        ("VIDP 160830Z 28004KT 1/2SM FG 17/05 Q1019", (None, None, "fog")),
        ("VIDP 160830Z 28004KT //// NSC 17/05 Q1019", (None, None, None)),
        ("", (None, None, None)),
        (None, (None, None, None)),
    ],
)
def test_parse_metar_raw(raw, expected):
    assert lambda_app.parse_metar_raw(raw) == expected


def _event(path, method="GET", query=None):
    return {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
        "queryStringParameters": query,
        "rawQueryString": "",
    }


def _body(result):
    return json.loads(result["body"])


@pytest.fixture(autouse=True)
def clear_conditions_cache():
    lambda_app._conditions_cache.clear()
    yield
    lambda_app._conditions_cache.clear()


def test_conditions_success_and_cache(monkeypatch):
    calls = []

    def fake_urlopen(req, timeout=None):
        calls.append((req.full_url, req.get_header("User-agent"), timeout))

        class Resp:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self, n=-1):
                return json.dumps(
                    [
                        {
                            "icaoId": "VILK",
                            "obsTime": 1797597000,
                            "temp": 17,
                            "dewp": 5,
                            "wxString": "HZ",
                            "rawOb": "VILK 160830Z 29004KT 2500 HZ NSC 17/05 Q1019 NOSIG",
                        }
                    ]
                ).encode()

        return Resp()

    monkeypatch.setattr(lambda_app.urllib.request, "urlopen", fake_urlopen)
    r1 = lambda_app.handler(_event("/conditions", query={"city": "lucknow"}), None)
    r2 = lambda_app.handler(_event("/conditions", query={"city": "lucknow"}), None)
    assert r1["statusCode"] == 200 and r2["statusCode"] == 200
    body = _body(r1)
    assert body == {
        "station": "VILK",
        "station_name": "Lucknow airport",
        "observed_at": "2026-12-18T12:30:00Z",
        "visibility_m": 2500,
        "at_least": False,
        "weather": "haze",
        "temperature_c": 17.0,
        "dewpoint_c": 5.0,
        "humidity_pct": 45,
    }
    assert len(calls) == 1  # second call served from the 10-minute cache
    url, ua, timeout = calls[0]
    assert "ids=VILK" in url and "lucknow" not in url
    assert ua and "Dhundh" in ua
    assert timeout == 3.0


def test_conditions_failure_returns_200_nulls(monkeypatch):
    def boom(*_a, **_k):
        raise OSError("network down")

    monkeypatch.setattr(lambda_app.urllib.request, "urlopen", boom)
    res = lambda_app.handler(_event("/conditions", query={"city": "delhi"}), None)
    assert res["statusCode"] == 200
    assert _body(res) == lambda_app._null_conditions()


def test_conditions_failure_is_not_cached(monkeypatch):
    calls = {"n": 0}

    def flaky(*_a, **_k):
        calls["n"] += 1
        if calls["n"] == 1:
            raise OSError("temporary")

        class Resp:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self, n=-1):
                return json.dumps(
                    [{"icaoId": "VIDP", "obsTime": 1797597000, "rawOb": "VIDP 160830Z 28004KT 4000 HZ NSC 17/05 Q1019"}]
                ).encode()

        return Resp()

    monkeypatch.setattr(lambda_app.urllib.request, "urlopen", flaky)
    r1 = lambda_app.handler(_event("/conditions", query={"city": "delhi"}), None)
    r2 = lambda_app.handler(_event("/conditions", query={"city": "delhi"}), None)
    assert _body(r1) == lambda_app._null_conditions()
    assert _body(r2)["visibility_m"] == 4000
    assert calls["n"] == 2


def test_conditions_bad_city_is_400_and_no_fetch(monkeypatch):
    def boom(*_a, **_k):
        raise AssertionError("must not fetch")

    monkeypatch.setattr(lambda_app.urllib.request, "urlopen", boom)
    res = lambda_app.handler(_event("/conditions", query={"city": "mumbai"}), None)
    assert res["statusCode"] == 400
    res2 = lambda_app.handler(_event("/conditions"), None)
    assert res2["statusCode"] == 400


def test_conditions_query_from_raw_query_string(monkeypatch):
    seen = {}

    def fake_urlopen(req, timeout=None):
        seen["url"] = req.full_url

        class Resp:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self, n=-1):
                return b"[]"

        return Resp()

    monkeypatch.setattr(lambda_app.urllib.request, "urlopen", fake_urlopen)
    ev = _event("/conditions")
    ev["rawQueryString"] = "city=delhi"
    res = lambda_app.handler(ev, None)
    assert res["statusCode"] == 200
    assert "ids=VIDP" in seen["url"]


def test_health_lists_conditions_feature():
    res = lambda_app.handler(_event("/health"), None)
    assert res["statusCode"] == 200
    assert "conditions" in _body(res)["features"]


def test_humidity_from_temp_and_dewpoint():
    from dhundh.metar import humidity_from_temp_dewpoint

    # Mumbai example: 30 C, dew point 18 C -> 49%
    assert humidity_from_temp_dewpoint(30, 18) == 49
    # Saturated air: dew point equals temperature -> 100%
    assert humidity_from_temp_dewpoint(20, 20) == 100
    # Dry air
    assert humidity_from_temp_dewpoint(30, 5) == 21
    # Missing or odd values never invent a number
    assert humidity_from_temp_dewpoint(None, 18) is None
    assert humidity_from_temp_dewpoint(30, None) is None
    assert humidity_from_temp_dewpoint(True, 18) is None
    assert humidity_from_temp_dewpoint(float("nan"), 18) is None
    assert humidity_from_temp_dewpoint(999, 18) is None


def test_conditions_without_temperature_fields_returns_nulls(monkeypatch):
    class Resp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self, n=-1):
            return json.dumps(
                [{"icaoId": "VABB", "obsTime": 1797597000, "wxString": "FU", "rawOb": "VABB 160830Z 29004KT 2800 NSC 30/18 Q1013"}]
            ).encode()

    monkeypatch.setattr(lambda_app.urllib.request, "urlopen", lambda *a, **k: Resp())
    res = lambda_app.handler(_event("/conditions", query={"city": "navi_mumbai"}), None)
    body = _body(res)
    assert body["weather"] == "smoke"  # wxString fallback when raw has no weather token
    assert body["temperature_c"] is None
    assert body["dewpoint_c"] is None
    assert body["humidity_pct"] is None
