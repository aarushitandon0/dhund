"""Warm the live Dhundh API and print timings (run it a minute before recording).

Calls GET /health and POST /plan for both hero trips:
  Lucknow: Hazratganj -> Mahanagar
  Delhi:   Karol Bagh -> Connaught Place
twice each (first call may be a cold start), and prints the response times and
the headline numbers so you can see the API is awake.

API address: --api, else the `ApiUrl` output of the `dhundh` CloudFormation stack,
else the default live address below. Standard library only.

Run:  .venv/Scripts/python scripts/warm_lambda.py
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.request

REGION = "ap-southeast-2"
STACK = "dhundh"
DEFAULT_API = "https://dafyy72tr9.execute-api.ap-southeast-2.amazonaws.com"

TRIPS = {
    "Lucknow (Hazratganj -> Mahanagar)": {
        "city": "lucknow",
        "pickup": {"lat": 26.8467, "lon": 80.9462},
        "drop": {"lat": 26.8760, "lon": 80.9270},
        "definition": "B",
        "max_extra_minutes": 6,
    },
    "Delhi (Karol Bagh -> Connaught Place)": {
        "city": "delhi",
        "pickup": {"lat": 28.6514, "lon": 77.1907},
        "drop": {"lat": 28.6315, "lon": 77.2167},
        "definition": "B",
        "max_extra_minutes": 6,
    },
}


def stack_api_url():
    try:
        out = subprocess.run(
            ["aws", "cloudformation", "describe-stacks", "--stack-name", STACK, "--region", REGION,
             "--query", "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue", "--output", "text"],
            capture_output=True, text=True, check=True, timeout=30,
        ).stdout.strip()
        return out if out and out != "None" else None
    except Exception:  # noqa: BLE001 - fall back to the default address
        return None


def call(url, body=None, timeout=45):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        url, data=data, method="POST" if body is not None else "GET",
        headers={"Content-Type": "application/json"} if body is not None else {},
    )
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=timeout) as res:
        payload = json.loads(res.read().decode("utf-8"))
    return payload, time.perf_counter() - t0


def main(argv=None):
    parser = argparse.ArgumentParser(description="Warm the live Dhundh API and print timings.")
    parser.add_argument("--api", default=None)
    args = parser.parse_args(argv)
    api = (args.api or stack_api_url() or DEFAULT_API).rstrip("/")
    print(f"API {api}")

    health, secs = call(f"{api}/health")
    print(f"GET  /health                 {secs:5.2f} s  cold={health.get('cold_start')} runtime={health.get('runtime')} build={health.get('build_id')}")
    if not health.get("ok"):
        print("health did not return ok", file=sys.stderr)
        return 1

    for label, body in TRIPS.items():
        for attempt in ("first", "second"):
            try:
                plan, secs = call(f"{api}/plan", body)
            except Exception as exc:  # noqa: BLE001
                print(f"POST /plan {label} ({attempt}) FAILED: {exc}", file=sys.stderr)
                return 1
            f = plan["fastest"]
            rec = plan.get("recommended") or {}
            print(
                f"POST /plan {label} ({attempt})  {secs:5.2f} s  cold={plan.get('cold_start')} "
                f"fastest={f['minutes']} min / gap {f['longest_gap_m']} m / {f['distance_m']} m / {len(f['places'])} places"
                + (f"  recommended={rec.get('minutes')} min / gap {rec.get('longest_gap_m')} m / {rec.get('places')} places"
                   if rec else "")
            )
    print("API is warm.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
