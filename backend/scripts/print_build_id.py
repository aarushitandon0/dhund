"""Print the build id of the backend source tree (same hash the API reports in /health).

Run:  python backend/scripts/print_build_id.py
"""

from __future__ import annotations

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.dirname(HERE)
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh.buildinfo import compute_build_id  # noqa: E402


def main():
    app_path = os.path.join(BACKEND_DIR, "lambda_src", "app.py")
    pkg_dir = os.path.join(BACKEND_DIR, "dhundh")
    print(compute_build_id(app_path, pkg_dir))


if __name__ == "__main__":
    main()
