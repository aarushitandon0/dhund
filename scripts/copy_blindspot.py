"""Copy each city's blind-spot tiles and index.json into public/data/blindspot/<city>/.

Usage (from the repo root):
    .venv/Scripts/python scripts/copy_blindspot.py

Reads  backend/data/<city>_full/blindspot/*
Writes public/data/blindspot/<city>/*
Prints the total size copied.
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
from dhundh.cities import LOCAL_CITY_DIRS  # noqa: E402

CITIES = list(LOCAL_CITY_DIRS.keys())


def main() -> int:
    total = 0
    total_files = 0
    for city in CITIES:
        src = ROOT / "backend" / "data" / LOCAL_CITY_DIRS[city] / "blindspot"
        dst = ROOT / "public" / "data" / "blindspot" / city
        if not src.is_dir():
            print(f"missing source: {src}", file=sys.stderr)
            return 1
        if dst.exists():
            shutil.rmtree(dst)
        dst.mkdir(parents=True, exist_ok=True)
        city_bytes = 0
        city_files = 0
        for f in sorted(src.iterdir()):
            if not f.is_file():
                continue
            if f.name != "index.json" and not f.name.endswith(".geojson.gz"):
                continue
            target = dst / f.name
            shutil.copy2(f, target)
            size = target.stat().st_size
            city_bytes += size
            city_files += 1
        total += city_bytes
        total_files += city_files
        print(f"{city}: {city_files} files, {city_bytes / (1024 * 1024):.2f} MB -> {dst.relative_to(ROOT)}")
    print(f"total: {total_files} files, {total} bytes ({total / (1024 * 1024):.2f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
