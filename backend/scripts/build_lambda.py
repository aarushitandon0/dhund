"""Copy dhundh/ and lambda_src/app.py into a clean backend/.build/lambda/ folder.

No data, no tests, no __pycache__. The SAM template's CodeUri points at this folder.
Prints the folder size.

Run:  .venv/Scripts/python backend/scripts/build_lambda.py
"""

from __future__ import annotations

import os
import shutil

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_PKG = os.path.join(BACKEND_DIR, "dhundh")
SRC_APP = os.path.join(BACKEND_DIR, "lambda_src", "app.py")
BUILD_DIR = os.path.join(BACKEND_DIR, ".build", "lambda")


def main():
    if os.path.isdir(BUILD_DIR):
        shutil.rmtree(BUILD_DIR)
    pkg_out = os.path.join(BUILD_DIR, "dhundh")
    os.makedirs(pkg_out)
    for name in sorted(os.listdir(SRC_PKG)):
        if name.endswith(".py"):
            shutil.copy2(os.path.join(SRC_PKG, name), os.path.join(pkg_out, name))
    shutil.copy2(SRC_APP, os.path.join(BUILD_DIR, "app.py"))

    total = 0
    count = 0
    for root, _dirs, files in os.walk(BUILD_DIR):
        for name in files:
            total += os.path.getsize(os.path.join(root, name))
            count += 1
    print(f"{BUILD_DIR}: {count} files, {total} bytes ({total / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
