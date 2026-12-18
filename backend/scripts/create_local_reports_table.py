"""Create the local reports table in DynamoDB Local (standard library only).

Uses the DynamoDB JSON API directly with fake local credentials, so no AWS CLI,
no boto3 and no AWS account are needed. Safe to run more than once.

Run:  python backend/scripts/create_local_reports_table.py
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request

ENDPOINT = os.environ.get("DHUNDH_DYNAMODB_ENDPOINT", "http://127.0.0.1:8000").rstrip("/")
TABLE = os.environ.get("DHUNDH_REPORTS_TABLE", "dhundh-reports")
FAKE_AUTH = (
    "AWS4-HMAC-SHA256 Credential=local/local/ap-southeast-2/dynamodb/aws4_request, "
    "SignedHeaders=host;x-amz-date;x-amz-target, Signature=00"
)


def _call(target, payload):
    req = urllib.request.Request(
        ENDPOINT + "/",
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={
            "Content-Type": "application/x-amz-json-1.0",
            "X-Amz-Target": f"DynamoDB_20120810.{target}",
            "X-Amz-Date": "20261218T000000Z",
            "Authorization": FAKE_AUTH,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as res:
            body = res.read().decode("utf-8")
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            data = json.loads(raw)
        except ValueError:
            data = {}
        return {"__error__": data.get("__type", str(exc.code)), "message": data.get("message") or data.get("Message") or raw}
    except Exception as exc:  # noqa: BLE001
        raise SystemExit(f"could not reach DynamoDB Local at {ENDPOINT}: {exc}") from exc


def main():
    deadline = time.time() + 30
    listed = None
    while True:
        try:
            listed = _call("ListTables", {})
            if "__error__" not in listed:
                break
        except SystemExit:
            if time.time() > deadline:
                raise
        if time.time() > deadline:
            raise SystemExit(f"DynamoDB Local ListTables failed: {listed}")
        time.sleep(0.5)
    if TABLE in (listed.get("TableNames") or []):
        print(f"{TABLE}: already exists at {ENDPOINT}")
    else:
        created = _call(
            "CreateTable",
            {
                "TableName": TABLE,
                "BillingMode": "PAY_PER_REQUEST",
                "KeySchema": [
                    {"AttributeName": "city", "KeyType": "HASH"},
                    {"AttributeName": "place_id", "KeyType": "RANGE"},
                ],
                "AttributeDefinitions": [
                    {"AttributeName": "city", "AttributeType": "S"},
                    {"AttributeName": "place_id", "AttributeType": "S"},
                ],
            },
        )
        if "__error__" in created and "ResourceInUse" not in str(created["__error__"]):
            raise SystemExit(f"DynamoDB Local CreateTable failed: {created}")
        print(f"{TABLE}: created at {ENDPOINT}")
    ttl = _call(
        "UpdateTimeToLive",
        {
            "TableName": TABLE,
            "TimeToLiveSpecification": {"AttributeName": "expiry", "Enabled": True},
        },
    )
    if "__error__" in ttl and "already enabled" not in str(ttl.get("message", "")).lower():
        print(f"{TABLE}: time-to-live not updated: {ttl}", file=sys.stderr)
        return 1
    print(f"{TABLE}: time-to-live on expiry enabled")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
