"""Steps 4-5: build reset-node sets A, B, C and re-run go/no-go on the short trips.

Run:  .venv/Scripts/python backend/scripts/run_experiments.py
Writes backend/data/experiments/reset_A.json, reset_B.json, reset_C.json
"""

from __future__ import annotations

import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh import router, score  # noqa: E402
from dhundh.graph import DATA_DIR, get_graph  # noqa: E402
from scripts.experiment_lib import (  # noqa: E402
    DEFINITION_LABELS,
    EXPERIMENT_LIMITS,
    EXTRA_TIME_BUDGET_S,
    HALF_GAP_FACTOR,
    counting_for,
    graph_with_reset,
    load_stops_raw,
    save_definition,
    tradeoff_limits,
)


def run_area(data_dir, trips, exp_dir, definitions=("A", "B", "C")):
    """Run definitions on the trips in `trips`; returns summary rows."""
    g = get_graph() if os.path.abspath(data_dir) == os.path.abspath(DATA_DIR) else None
    if g is None:
        from dhundh.graph import load_graph
        g = load_graph(os.path.join(data_dir, "graph.json.gz"))
    stops_raw = load_stops_raw(os.path.join(data_dir, "stops.geojson"))

    summary = {}
    for definition in definitions:
        counting, reset, path = save_definition(exp_dir, g, stops_raw, definition)
        gd = graph_with_reset(g, reset)
        stops_idx = score.StopIndex(counting)
        print(f"\n================ Definition {definition} ================")
        print(f"  {DEFINITION_LABELS[definition]}")
        by_type = {t: sum(1 for s in counting if s["type"] == t) for t in ("hospital", "fuel", "pharmacy")}
        print(f"  counting stops: {len(counting)} "
              f"(hospital {by_type['hospital']}, fuel {by_type['fuel']}, pharmacy {by_type['pharmacy']})")
        print(f"  reset nodes: {sum(reset)}")
        print(f"  saved: {path}")

        passing = []
        feasible_limits = []
        rows = []
        for trip in trips:
            s_node = trip.get("pickup_node")
            t_node = trip.get("drop_node")
            f, curve = tradeoff_limits(s_node, t_node, EXPERIMENT_LIMITS, gd, stops_idx)
            if f is None:
                print(f"\n  Trip {trip['id']} {trip['pickup_name']} -> {trip['drop_name']}: no route")
                continue
            f_gap = score.longest_gap(router.path_polyline(f["path"], gd), stops_idx)["longest_gap_m"]
            print(f"\n  Trip {trip['id']} {trip['pickup_name']} -> {trip['drop_name']}: "
                  f"fastest {f['time_s'] / 60:.1f} min, fastest longest gap {f_gap:.0f} m")
            print("    limit   feasible  extra_min  longest_gap_m")
            print("    -----   --------  ---------  -------------")
            trip_pass = []
            for c in curve:
                if c["feasible"]:
                    extra = (c["time_s"] - f["time_s"]) / 60.0
                    feasible_limits.append(c["limit"])
                    ok = (c["longest_gap_m"] <= HALF_GAP_FACTOR * f_gap
                          and c["time_s"] - f["time_s"] <= EXTRA_TIME_BUDGET_S)
                    mark = "  PASS" if ok else ""
                    print(f"    {c['limit']:>5}   yes       {extra:>+6.1f}   {c['longest_gap_m']:>8.0f}{mark}")
                    if ok:
                        trip_pass.append((c["limit"], c["longest_gap_m"], extra))
                        passing.append((trip, c["limit"], c["longest_gap_m"], extra))
                else:
                    print(f"    {c['limit']:>5}   no             -          -")
            rows.append((trip, f, f_gap, trip_pass))

        if passing:
            print("\n  PASSES (gap <= 0.55x fastest, <= 6 extra min):")
            for trip, limit, gap, extra in passing:
                print(f"    trip {trip['id']} at limit {limit} m: longest gap {gap:.0f} m, +{extra:.1f} min")
        else:
            print("\n  No definition/trip pass at these limits.")
        smallest = min(feasible_limits) if feasible_limits else None
        print(f"  Smallest limit at which at least one trip is feasible: "
              f"{smallest if smallest is not None else 'none'}")
        summary[definition] = {
            "counting_stops": len(counting),
            "reset_nodes": sum(reset),
            "passing": [
                {"trip_id": trip["id"], "limit_m": limit,
                 "longest_gap_m": round(gap, 1), "extra_min": round(extra, 1)}
                for trip, limit, gap, extra in passing
            ],
            "smallest_feasible_limit_m": smallest,
        }
    return summary


def main():
    with open(os.path.join(DATA_DIR, "trips_short.json"), "r", encoding="utf-8") as fh:
        trips = json.load(fh)["trips"]
    exp_dir = os.path.join(DATA_DIR, "experiments")
    summary = run_area(DATA_DIR, trips, exp_dir)
    out_path = os.path.join(exp_dir, "go_no_go_short_summary.json")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump({"trips": [t["id"] for t in trips], "limits": EXPERIMENT_LIMITS,
                   "half_gap_factor": HALF_GAP_FACTOR,
                   "extra_time_budget_min": EXTRA_TIME_BUDGET_S / 60.0,
                   "definitions": summary}, fh, indent=2)
    print(f"\nWrote {out_path}")


if __name__ == "__main__":
    main()
