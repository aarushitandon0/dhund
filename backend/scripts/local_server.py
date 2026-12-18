"""Local test server for the Dhundh API (standard library only, no AWS).

Serves GET /health, GET /cities, GET /conditions and POST /plan through the real handler in
backend/lambda_src/app.py, using API Gateway HTTP API (payload format 2.0)
shaped events. The handler normally downloads city data from S3; from this
script only app._ensure_files is replaced so it reads backend/data/<city>_full/
instead. app.py is not changed and boto3 can never be called (boto3 is replaced
by a stub that raises, and app._s3 is patched to raise as well).

In AWS, API Gateway adds the CORS headers. This server answers OPTIONS itself
and allows only http://localhost:5173.

Run:  .venv/Scripts/python backend/scripts/local_server.py
Then start the frontend with the API URL set for that one command:
  PowerShell: $env:VITE_API_URL='http://127.0.0.1:8787'; npm run dev
  Git Bash:   VITE_API_URL=http://127.0.0.1:8787 npm run dev
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import types
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.dirname(HERE)
DATA_DIR = os.path.join(BACKEND_DIR, "data")
LAMBDA_DIR = os.path.join(BACKEND_DIR, "lambda_src")
for _p in (BACKEND_DIR, LAMBDA_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

LOCAL_CITY_DIRS = {"delhi": "delhi_full", "lucknow": "lucknow_full"}
ALLOWED_ORIGIN = "http://localhost:5173"
LOCAL_REGION = "local"

# The handler imports boto3 at module level. Make sure that import cannot reach AWS.
try:
    import boto3  # noqa: F401
except ImportError:
    _stub = types.ModuleType("boto3")

    def _no_client(*_args, **_kwargs):
        raise RuntimeError("boto3 is disabled in the local server")

    _stub.client = _no_client
    sys.modules["boto3"] = _stub

# The handler reads REGION and DATA_BUCKET at import time.
os.environ["AWS_REGION"] = LOCAL_REGION
os.environ["AWS_DEFAULT_REGION"] = LOCAL_REGION
os.environ["DATA_BUCKET"] = ""

import app as lambda_app  # noqa: E402


def _local_ensure_files(city, names):
    """Read city files from backend/data/<city>_full/ instead of S3."""
    folder = LOCAL_CITY_DIRS.get(city)
    if folder is None:
        raise KeyError(f"no local data folder for city {city!r}")
    base = os.path.join(DATA_DIR, folder)
    paths = {}
    for name in names:
        path = os.path.join(base, name)
        if not os.path.exists(path):
            raise FileNotFoundError(f"missing local city file: {path}")
        paths[name] = path
    return paths


def _no_s3():
    raise RuntimeError("boto3 is disabled in the local server")


lambda_app._ensure_files = _local_ensure_files
lambda_app._s3 = _no_s3
lambda_app.REGION = LOCAL_REGION
lambda_app.DATA_BUCKET = ""


def make_event(method, path, body=None, headers=None, query=None, raw_query=""):
    """API Gateway HTTP API (payload format 2.0) event shape."""
    method = method.upper()
    lower_headers = {str(k).lower(): str(v) for k, v in (headers or {}).items()}
    return {
        "version": "2.0",
        "routeKey": f"{method} {path}",
        "rawPath": path,
        "rawQueryString": raw_query,
        "queryStringParameters": query or {},
        "headers": lower_headers,
        "requestContext": {
            "accountId": "local",
            "apiId": "local",
            "domainName": "127.0.0.1",
            "http": {
                "method": method,
                "path": path,
                "protocol": "HTTP/1.1",
                "sourceIp": "127.0.0.1",
                "userAgent": lower_headers.get("user-agent", "local"),
            },
            "requestId": uuid.uuid4().hex,
            "routeKey": f"{method} {path}",
            "stage": "$default",
            "timeEpoch": int(time.time() * 1000),
        },
        "body": body,
        "isBase64Encoded": False,
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "DhundhLocal/1.0"

    def _send(self, status, body_bytes, content_type="application/json", origin=None):
        self.send_response(status)
        if content_type:
            self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body_bytes)))
        if origin == ALLOWED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Vary", "Origin")
        self.end_headers()
        if body_bytes:
            self.wfile.write(body_bytes)

    def _preflight(self):
        origin = self.headers.get("Origin")
        self.send_response(204)
        if origin == ALLOWED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "content-type")
            self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _dispatch(self, method):
        if method == "OPTIONS":
            self._preflight()
            return
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length > 0 else b""
        body = raw.decode("utf-8") if raw else None
        headers = {k: v for k, v in self.headers.items()}
        path = self.path.split("?", 1)[0]
        raw_query = self.path.split("?", 1)[1] if "?" in self.path else ""
        query = {k: v[0] for k, v in parse_qs(raw_query).items() if v}
        event = make_event(method, path, body=body, headers=headers, query=query, raw_query=raw_query)
        result = lambda_app.handler(event, None)
        status = int(result.get("statusCode", 500))
        out_headers = result.get("headers") or {}
        content_type = out_headers.get("Content-Type") or out_headers.get("content-type") or "application/json"
        payload = result.get("body") or ""
        if isinstance(payload, str):
            payload = payload.encode("utf-8")
        origin = self.headers.get("Origin")
        self._send(status, payload, content_type=content_type, origin=origin)

    def do_OPTIONS(self):  # noqa: N802
        self._dispatch("OPTIONS")

    def do_GET(self):  # noqa: N802
        self._dispatch("GET")

    def do_POST(self):  # noqa: N802
        self._dispatch("POST")

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[local] {self.address_string()} {fmt % args}\n")


def main(argv=None):
    parser = argparse.ArgumentParser(description="Local Dhundh API server (no AWS).")
    parser.add_argument("--port", type=int, default=8787)
    args = parser.parse_args(argv)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Dhundh local API on http://127.0.0.1:{args.port} (data: backend/data/*_full)", flush=True)
    print(f"Allowed origin: {ALLOWED_ORIGIN}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
