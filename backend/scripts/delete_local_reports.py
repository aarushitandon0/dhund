"""Delete all rider reports from the local DynamoDB Local table (standard library only).

Used after a demo or test to leave no test reports behind. Uses the DynamoDB JSON
API directly with the same fake local credentials as create_local_reports_table.py,
so no AWS CLI, no boto3 and no AWS account are needed.

Run:  python backend/scripts/delete_local_reports.py
"""

from __future__ import annotations

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from create_local_reports_table import TABLE, _call  # noqa: E402


def main():
    deleted = 0
    last_key = None
    while True:
        payload = {"TableName": TABLE, "ProjectionExpression": "city, place_id"}
        if last_key is not None:
            payload["ExclusiveStartKey"] = last_key
        scan = _call("Scan", payload)
        if "__error__" in scan:
            raise SystemExit(f"could not scan {TABLE}: {scan}")
        items = scan.get("Items") or []
        for item in items:
            key = {"city": item["city"], "place_id": item["place_id"]}
            res = _call("DeleteItem", {"TableName": TABLE, "Key": key})
            if "__error__" in res:
                raise SystemExit(f"could not delete {key}: {res}")
            deleted += 1
        last_key = scan.get("LastEvaluatedKey")
        if not last_key:
            break
    print(f"{TABLE}: deleted {deleted} report(s)")


if __name__ == "__main__":
    main()
