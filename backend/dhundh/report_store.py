"""Rider reports storage on Amazon DynamoDB (DynamoDB Local in local development).

Three functions: save a report, list current reports for a city, delete test reports.
Table name and endpoint come from environment variables:

  DHUNDH_REPORTS_TABLE        table name; when unset the feature is off
  DHUNDH_DYNAMODB_ENDPOINT    optional endpoint URL (e.g. http://host.docker.internal:8000)

Each item holds only: city (partition key), place_id (sort key), status, time
(ISO 8601 UTC) and expiry (epoch seconds, DynamoDB time-to-live). No name,
phone, location, address or device id is stored. A report counts for 3 hours;
expiry is checked in code too because TTL deletion is not immediate.
"""

from __future__ import annotations

import datetime
import os
import time

TABLE_ENV = "DHUNDH_REPORTS_TABLE"
ENDPOINT_ENV = "DHUNDH_DYNAMODB_ENDPOINT"
REPORT_TTL_S = 3 * 60 * 60
REPEAT_WINDOW_S = 30
VALID_STATUSES = ("open", "closed", "no_entry")

_client_cache = {}


class ReportStorageError(Exception):
    """The reports store is off, unreachable or returned an error."""


class RepeatReportError(Exception):
    """The same place was reported less than 30 seconds ago."""


def configured():
    """True when a reports table is configured."""
    return bool(os.environ.get(TABLE_ENV, "").strip())


def _table_name():
    name = os.environ.get(TABLE_ENV, "").strip()
    if not name:
        raise ReportStorageError("reports storage is not configured")
    return name


def _client():
    endpoint = os.environ.get(ENDPOINT_ENV, "").strip() or None
    region = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-southeast-2"
    key = (endpoint, region)
    client = _client_cache.get(key)
    if client is None:
        try:
            import boto3
            from botocore.config import Config
        except Exception as exc:  # noqa: BLE001 - boto3 is in the Lambda runtime only
            raise ReportStorageError("boto3 is not available") from exc
        kwargs = {
            "region_name": region,
            "config": Config(
                connect_timeout=0.4,
                read_timeout=0.4,
                retries={"max_attempts": 1},
            ),
        }
        if endpoint:
            kwargs["endpoint_url"] = endpoint
        try:
            client = boto3.client("dynamodb", **kwargs)
        except Exception as exc:  # noqa: BLE001
            raise ReportStorageError("could not create the DynamoDB client") from exc
        _client_cache[key] = client
    return client


def _iso(ts):
    return datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_iso(value):
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        dt = datetime.datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.timezone.utc)
    return dt.timestamp()


def _string(item, key):
    value = item.get(key) if isinstance(item, dict) else None
    if isinstance(value, dict):
        return value.get("S")
    return None


def save_report(city, place_id, status, now=None):
    """Store the latest report for (city, place_id). Returns {place_id, status, time}."""
    if status not in VALID_STATUSES:
        raise ValueError("status must be open, closed or no_entry")
    table = _table_name()
    client = _client()
    ts = time.time() if now is None else float(now)
    iso = _iso(ts)
    try:
        existing = client.get_item(
            TableName=table,
            Key={"city": {"S": city}, "place_id": {"S": place_id}},
            ConsistentRead=True,
        )
    except Exception as exc:  # noqa: BLE001
        raise ReportStorageError("could not read reports storage") from exc
    item = existing.get("Item") if isinstance(existing, dict) else None
    if item:
        old_ts = _parse_iso(_string(item, "time"))
        old_expiry = _string(item, "expiry")
        try:
            old_exp = float(old_expiry) if old_expiry is not None else None
        except ValueError:
            old_exp = None
        still_current = old_exp is None or old_exp > ts
        old_status = _string(item, "status")
        if (
            old_ts is not None
            and still_current
            and old_status == status
            and ts - old_ts < REPEAT_WINDOW_S
        ):
            raise RepeatReportError("the same report for this place was sent less than 30 seconds ago")
    new_item = {
        "city": {"S": city},
        "place_id": {"S": place_id},
        "status": {"S": status},
        "time": {"S": iso},
        "expiry": {"N": str(int(ts + REPORT_TTL_S))},
    }
    try:
        client.put_item(TableName=table, Item=new_item)
    except Exception as exc:  # noqa: BLE001
        raise ReportStorageError("could not save the report") from exc
    return {"place_id": place_id, "status": status, "time": iso}


def list_reports(city, now=None):
    """Current reports for a city: latest report per place, as [{place_id, status, time}]."""
    table = _table_name()
    client = _client()
    ts = time.time() if now is None else float(now)
    kwargs = {
        "TableName": table,
        "KeyConditionExpression": "city = :c",
        "ExpressionAttributeValues": {":c": {"S": city}},
    }
    items = []
    try:
        while True:
            res = client.query(**kwargs)
            items.extend(res.get("Items") or [])
            last = res.get("LastEvaluatedKey")
            if not last:
                break
            kwargs["ExclusiveStartKey"] = last
    except Exception as exc:  # noqa: BLE001
        raise ReportStorageError("could not read reports storage") from exc
    out = []
    for item in items:
        place_id = _string(item, "place_id")
        status = _string(item, "status")
        time_s = _string(item, "time")
        if not place_id or status not in VALID_STATUSES or not time_s:
            continue
        expiry_s = _string(item, "expiry")
        try:
            expiry = float(expiry_s) if expiry_s is not None else None
        except ValueError:
            expiry = None
        if expiry is not None and expiry <= ts:
            continue
        reported_ts = _parse_iso(time_s)
        if reported_ts is None or ts - reported_ts >= REPORT_TTL_S:
            continue
        out.append({"place_id": place_id, "status": status, "time": time_s})
    out.sort(key=lambda r: r["place_id"])
    return out


def delete_test_reports(city=None):
    """Delete reports (all, or one city). Returns the number of items deleted."""
    table = _table_name()
    client = _client()
    kwargs = {"TableName": table}
    if city is not None:
        kwargs["FilterExpression"] = "city = :c"
        kwargs["ExpressionAttributeValues"] = {":c": {"S": city}}
    deleted = 0
    try:
        while True:
            res = client.scan(**kwargs)
            items = res.get("Items") or []
            for item in items:
                key = {
                    "city": item["city"],
                    "place_id": item["place_id"],
                }
                client.delete_item(TableName=table, Key=key)
                deleted += 1
            last = res.get("LastEvaluatedKey")
            if not last:
                break
            kwargs["ExclusiveStartKey"] = last
    except Exception as exc:  # noqa: BLE001
        raise ReportStorageError("could not delete reports") from exc
    return deleted
