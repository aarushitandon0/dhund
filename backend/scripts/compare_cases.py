"""Step 7: do the compared paths really show the two cases on real preset pairs?

For each city, take the preset pairs 1.5-8 km straight line (at most 40 per
city, chosen with a fixed random seed) and count:
  Case 1  some path has more places AND a smaller longest gap than Path A,
          for at most 6 extra minutes.
  Case 2  Path A has both the most places and the smallest gap (ties count for A).
  Neither a mixed trade, or a path that costs more than 6 minutes.
Also reports how often a help route was kept, with its median extra minutes and
extra places, and names the two clearest trips for each case.

Run:  .venv/Scripts/python backend/scripts/compare_cases.py
"""

from __future__ import annotations

import argparse
import json
import os
import random
import statistics
import sys
import time

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh.cities import LOCAL_CITY_DIRS  # noqa: E402
from dhundh.graph import haversine_m, load_graph  # noqa: E402
from dhundh.plan import plan  # noqa: E402

DATA_DIR = os.path.join(BACKEND_DIR, "data")
CITY_DIRS = LOCAL_CITY_DIRS
SEED = 20261218
MAX_PAIRS = 40
MIN_STRAIGHT_M = 1500.0
MAX_STRAIGHT_M = 8000.0
CASE1_MAX_EXTRA_MIN = 6.0


def parse_stops(path):
    """Same parsing as lambda_src/app.py (definition B counting stops included)."""
    with open(path, "r", encoding="utf-8") as fh:
        doc = json.load(fh)
    out = []
    for feat in doc.get("features", []):
        lon, lat = feat["geometry"]["coordinates"][:2]
        props = feat.get("properties", {})
        kind = props.get("type")
        out.append({
            "lat": float(lat),
            "lon": float(lon),
            "name": props.get("name") or "Unnamed",
            "kind": kind,
            "id": props.get("id"),
            "hours_confirmed": kind == "hospital" or props.get("opening_hours") == "24/7",
            "hours_tagged_24_7": props.get("opening_hours") == "24/7",
            "counts_A": bool(props.get("counts_A")),
            "counts_B": bool(props.get("counts_B", props.get("counts"))),
        })
    return out


def load_city(city):
    d = os.path.join(DATA_DIR, CITY_DIRS[city])
    with open(os.path.join(d, "meta.json"), encoding="utf-8") as fh:
        meta = json.load(fh)
    graph = load_graph(os.path.join(d, "graph.json.gz"))
    with open(os.path.join(d, "reset_B.json"), encoding="utf-8") as fh:
        resets = json.load(fh)["reset_nodes"]
    stops = parse_stops(os.path.join(d, "stops.geojson"))
    meta["definition"] = "B"
    meta["stops"] = [s for s in stops if s["counts_B"]]
    return graph, meta, resets


def preset_pairs(meta):
    """Unordered preset pairs 1.5-8 km straight line, at most 40, fixed seed."""
    presets = meta["presets"]
    pairs = []
    for i in range(len(presets)):
        for j in range(i + 1, len(presets)):
            a, b = presets[i], presets[j]
            straight = haversine_m(a["lat"], a["lon"], b["lat"], b["lon"])
            if MIN_STRAIGHT_M <= straight <= MAX_STRAIGHT_M:
                pairs.append({
                    "pickup_name": a["name"], "drop_name": b["name"],
                    "pickup": {"lat": a["lat"], "lon": a["lon"]},
                    "drop": {"lat": b["lat"], "lon": b["lon"]},
                    "straight_m": straight,
                })
    pairs.sort(key=lambda p: (p["pickup_name"], p["drop_name"]))
    if len(pairs) > MAX_PAIRS:
        rng = random.Random(SEED)
        pairs = rng.sample(pairs, MAX_PAIRS)
    return pairs


def geometry_key(route):
    return tuple((round(c[0], 5), round(c[1], 5)) for c in route["geometry"])


def compared_paths(res):
    """Path A (fastest), every feasible option and every help route, exact duplicates merged."""
    raw = [("fastest", res["fastest"])]
    for o in res["options"]:
        if o.get("feasible") is True:
            raw.append((f"limit-{o['limit_m']}", o))
    for i, h in enumerate(res.get("help_routes") or []):
        raw.append((f"help-{i}", h))
    entries = []
    seen = {}
    for label, r in raw:
        key = geometry_key(r)
        if key in seen:
            e = seen[key]
            if label.startswith("limit-"):
                e["limits"].append(int(label.split("-", 1)[1]))
            continue
        e = {
            "key": key,
            "label": label,
            "minutes": r["minutes"],
            "longest_gap_m": r["longest_gap_m"],
            "places": len(r["places"]),
            "is_fastest": label == "fastest",
            "is_help": label.startswith("help-"),
            "limits": [int(label.split("-", 1)[1])] if label.startswith("limit-") else [],
        }
        seen[key] = e
        entries.append(e)
    fastest = [e for e in entries if e["is_fastest"]]
    rest = [e for e in entries if not e["is_fastest"]]
    rest.sort(key=lambda e: (e["minutes"], e["longest_gap_m"]))
    ordered = fastest + rest
    for i, e in enumerate(ordered):
        e["letter"] = chr(ord("A") + i)
    return ordered


def classify(paths):
    """Return (case, detail). case is 'case1', 'case2' or 'neither'."""
    a = paths[0]
    a_places = a["places"]
    a_gap = a["longest_gap_m"]
    case1_paths = [
        p for p in paths[1:]
        if p["places"] > a_places
        and p["longest_gap_m"] < a_gap
        and p["minutes"] - a["minutes"] <= CASE1_MAX_EXTRA_MIN + 1e-9
    ]
    if case1_paths:
        best = sorted(
            case1_paths,
            key=lambda p: (-(p["places"] - a_places), -(a_gap - p["longest_gap_m"]), p["minutes"] - a["minutes"]),
        )[0]
        return "case1", best
    if a_places >= max(p["places"] for p in paths) and a_gap <= min(p["longest_gap_m"] for p in paths):
        return "case2", a
    return "neither", None


def analyze_city(city, time_budget_s=None, help_time_budget_s=None):
    graph, meta, resets = load_city(city)
    pairs = preset_pairs(meta)
    trips = []
    slowest = 0.0
    partial_count = 0
    help_partial_count = 0
    for pair in pairs:
        kwargs = {}
        if time_budget_s is not None:
            kwargs["time_budget_s"] = time_budget_s
        if help_time_budget_s is not None:
            kwargs["help_time_budget_s"] = help_time_budget_s
        t0 = time.perf_counter()
        res = plan(graph, meta, resets, pair["pickup"], pair["drop"], **kwargs)
        dt = time.perf_counter() - t0
        slowest = max(slowest, dt)
        if res.get("partial"):
            partial_count += 1
        if res.get("help_partial"):
            help_partial_count += 1
        paths = compared_paths(res)
        case, detail = classify(paths)
        trips.append({
            "city": city,
            "pickup_name": pair["pickup_name"],
            "drop_name": pair["drop_name"],
            "straight_m": int(round(pair["straight_m"])),
            "seconds": round(dt, 2),
            "case": case,
            "clear_path": detail["letter"] if detail is not None and case == "case1" else None,
            "paths": [
                {
                    "letter": p["letter"],
                    "label": p["label"],
                    "minutes": p["minutes"],
                    "longest_gap_m": p["longest_gap_m"],
                    "places": p["places"],
                }
                for p in paths
            ],
            "help_kept": len(res.get("help_routes") or []),
            "partial": bool(res.get("partial")),
            "help_partial": bool(res.get("help_partial")),
        })
    counts = {"case1": 0, "case2": 0, "neither": 0}
    for t in trips:
        counts[t["case"]] += 1
    help_trips = [t for t in trips if t["help_kept"] > 0]
    help_extra_min = []
    help_extra_places = []
    for t in help_trips:
        a = t["paths"][0]
        for p in t["paths"]:
            if p["label"].startswith("help-"):
                help_extra_min.append(round(p["minutes"] - a["minutes"], 1))
                help_extra_places.append(p["places"] - a["places"])
    case1_trips = sorted(
        [t for t in trips if t["case"] == "case1"],
        key=lambda t: (
            -max(p["places"] for p in t["paths"]) + t["paths"][0]["places"],
            -(t["paths"][0]["longest_gap_m"] - min(p["longest_gap_m"] for p in t["paths"])),
            t["paths"][0]["minutes"] - min(p["minutes"] for p in t["paths"]),
            t["pickup_name"], t["drop_name"],
        ),
    )
    case2_trips = sorted(
        [t for t in trips if t["case"] == "case2"],
        key=lambda t: (
            -(min((p["places"] - t["paths"][0]["places"]) for p in t["paths"][1:]) if len(t["paths"]) > 1 else 99),
            -((min((p["longest_gap_m"] - t["paths"][0]["longest_gap_m"]) for p in t["paths"][1:])) if len(t["paths"]) > 1 else 9999),
            t["pickup_name"], t["drop_name"],
        ),
    )
    return {
        "city": city,
        "pairs_available": len(pairs),
        "trips": trips,
        "counts": counts,
        "help_trips": len(help_trips),
        "help_routes_kept": len(help_extra_min),
        "help_median_extra_min": statistics.median(help_extra_min) if help_extra_min else None,
        "help_median_extra_places": statistics.median(help_extra_places) if help_extra_places else None,
        "slowest_s": round(slowest, 2),
        "partial_count": partial_count,
        "help_partial_count": help_partial_count,
        "clearest_case1": case1_trips[:2],
        "clearest_case2": case2_trips[:2],
    }


def _print_trip(t):
    a = t["paths"][0]
    print(f"  {t['pickup_name']} -> {t['drop_name']} ({t['straight_m']} m straight, case={t['case']})")
    for p in t["paths"]:
        extra = "" if p["letter"] == "A" else f" (+{round(p['minutes'] - a['minutes'], 1)} min)"
        print(f"    Path {p['letter']} [{p['label']}]: {p['minutes']} min{extra}, "
              f"longest gap {p['longest_gap_m']} m, {p['places']} places")


def print_report(results):
    for r in results:
        print(f"\n=== {r['city']} ({len(r['trips'])} trips, slowest {r['slowest_s']} s) ===")
        print(f"  Case 1: {r['counts']['case1']}  Case 2: {r['counts']['case2']}  "
              f"Neither: {r['counts']['neither']}")
        print(f"  help route kept on {r['help_trips']} trips ({r['help_routes_kept']} routes); "
              f"median extra {r['help_median_extra_min']} min, "
              f"{r['help_median_extra_places']} extra places")
        print(f"  partial: {r['partial_count']}, help_partial: {r['help_partial_count']}")
        print("  Clearest Case 1 trips:")
        for t in r["clearest_case1"]:
            _print_trip(t)
        if not r["clearest_case1"]:
            print("    (none)")
        print("  Clearest Case 2 trips:")
        for t in r["clearest_case2"]:
            _print_trip(t)
        if not r["clearest_case2"]:
            print("    (none)")


def main(argv=None):
    parser = argparse.ArgumentParser(description="Step 7 case counts on preset pairs.")
    parser.add_argument("--cities", nargs="+", default=["delhi", "lucknow"])
    parser.add_argument("--time-budget", type=float, default=None)
    parser.add_argument("--help-time-budget", type=float, default=None)
    parser.add_argument("--out", default=None)
    args = parser.parse_args(argv)
    results = [
        analyze_city(c, time_budget_s=args.time_budget, help_time_budget_s=args.help_time_budget)
        for c in args.cities
    ]
    print_report(results)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(results, fh, indent=2)
        print(f"\nWrote {args.out}")


if __name__ == "__main__":
    main()
