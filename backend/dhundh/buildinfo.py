"""Build id for the Dhundh API: a short hash of the backend Python files.

The same hash is computed inside the Lambda (from the files it runs) and by
the local start script (from the source tree), so the script can tell whether
an API already listening on the port is running the current code.
Standard library only.
"""

from __future__ import annotations

import hashlib
import os


def compute_build_id(app_path, pkg_dir):
    """12 hex characters: sha256 over app.py and every dhundh/*.py, in sorted order."""
    items = [("app.py", app_path)]
    for name in sorted(os.listdir(pkg_dir)):
        if name.endswith(".py"):
            items.append((f"dhundh/{name}", os.path.join(pkg_dir, name)))
    h = hashlib.sha256()
    for rel, path in items:
        h.update(rel.encode("utf-8"))
        h.update(b"\0")
        with open(path, "rb") as fh:
            h.update(fh.read())
        h.update(b"\0")
    return h.hexdigest()[:12]
