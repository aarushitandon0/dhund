"""Upload each city's data to s3://<bucket>/<city>/ using `aws s3 cp`.

The bucket name comes from the dhundh stack's DataBucket output. Prints the total
bytes uploaded.

Run:  .venv/Scripts/python backend/scripts/upload_data.py [--stack-name dhundh]
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)
from dhundh.cities import LOCAL_CITY_DIRS  # noqa: E402

DATA_DIR = os.path.join(BACKEND_DIR, "data")
REGION = "ap-southeast-2"

CITIES = LOCAL_CITY_DIRS
FILES = (
    "graph.json.gz",
    "reset_A.json",
    "reset_B.json",
    "reset_P.json",
    "stops.geojson",
    "stops_P.geojson",
    "meta.json",
    "node_road.json.gz",
)


def stack_output(stack_name, key):
    out = subprocess.run(
        [
            "aws", "cloudformation", "describe-stacks",
            "--stack-name", stack_name,
            "--region", REGION,
            "--query", f"Stacks[0].Outputs[?OutputKey=='{key}'].OutputValue",
            "--output", "text",
        ],
        capture_output=True, text=True, check=True,
    )
    value = out.stdout.strip()
    if not value or value == "None":
        raise SystemExit(f"stack {stack_name} has no output {key}")
    return value


def main(argv=None):
    parser = argparse.ArgumentParser(description="Upload city data to S3.")
    parser.add_argument("--stack-name", default="dhundh")
    args = parser.parse_args(argv)
    bucket = stack_output(args.stack_name, "DataBucket")
    print(f"bucket: {bucket}")

    total_bytes = 0
    for city, city_dir in CITIES.items():
        for name in FILES:
            local = os.path.join(DATA_DIR, city_dir, name)
            if not os.path.isfile(local):
                raise SystemExit(f"missing file: {local}")
            dest = f"s3://{bucket}/{city}/{name}"
            subprocess.run(
                ["aws", "s3", "cp", local, dest, "--region", REGION, "--only-show-errors"],
                check=True,
            )
            size = os.path.getsize(local)
            total_bytes += size
            print(f"  {city}/{name}: {size} bytes -> {dest}")
    print(f"Total uploaded: {total_bytes} bytes ({total_bytes / (1024 * 1024):.2f} MB)")


if __name__ == "__main__":
    main()
