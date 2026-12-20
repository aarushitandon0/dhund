"""Fill backend/.build/local/ for `sam local` (git-ignored build folder).

Copies the handler (dhundh/ and lambda_src/app.py) and the city files it needs,
including definition P, into one folder. `sam local` mounts the function's code
folder into the container, so the data must be inside it. The local template
sets DHUNDH_LOCAL_DATA_DIR=/var/task/data, which is this folder's data/ inside
the container.

No data is fetched from AWS and no AWS command is run.

Run:  python backend/scripts/build_local.py
"""

from __future__ import annotations

import os
import shutil
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)
from dhundh.cities import LOCAL_CITY_DIRS  # noqa: E402

SRC_PKG = os.path.join(BACKEND_DIR, "dhundh")
SRC_APP = os.path.join(BACKEND_DIR, "lambda_src", "app.py")
DATA_SRC = os.path.join(BACKEND_DIR, "data")
BUILD_DIR = os.path.join(BACKEND_DIR, ".build", "local")

CITY_DIRS = LOCAL_CITY_DIRS
CITY_FILES = (
    "graph.json.gz",
    "meta.json",
    "reset_A.json",
    "reset_B.json",
    "reset_P.json",
    "stops.geojson",
    "stops_P.geojson",
)


def main():
    if os.path.isdir(BUILD_DIR):
        shutil.rmtree(BUILD_DIR)
    pkg_out = os.path.join(BUILD_DIR, "dhundh")
    os.makedirs(pkg_out)
    for name in sorted(os.listdir(SRC_PKG)):
        if name.endswith(".py"):
            shutil.copy2(os.path.join(SRC_PKG, name), os.path.join(pkg_out, name))
    shutil.copy2(SRC_APP, os.path.join(BUILD_DIR, "app.py"))

    data_out = os.path.join(BUILD_DIR, "data")
    for city, folder in CITY_DIRS.items():
        src = os.path.join(DATA_SRC, folder)
        dst = os.path.join(data_out, folder)
        os.makedirs(dst, exist_ok=True)
        for name in CITY_FILES:
            path = os.path.join(src, name)
            if not os.path.exists(path):
                raise FileNotFoundError(f"missing city file: {path}")
            shutil.copy2(path, os.path.join(dst, name))

    total = 0
    count = 0
    for root, _dirs, files in os.walk(BUILD_DIR):
        for name in files:
            total += os.path.getsize(os.path.join(root, name))
            count += 1
    print(f"{BUILD_DIR}: {count} files, {total} bytes ({total / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
