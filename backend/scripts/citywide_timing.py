"""Step 4: router speed on whole-city graphs, with and without a 2 km corridor.

Runs fastest and tradeoff (limits 3000, 2500, 2000, 1500, 1200, 1000, 800 m,
reset set B) on:
  - Delhi: the three short trips in data/trips_short.json, plus three
    cross-city trips (north-south, east-west, across the centre) of 15-25 km
    straight line (checked in code);
  - Lucknow: the two trips in data/lucknow/trips.json, plus one cross-city
    trip of 10-15 km.

Run:  .venv/Scripts/python backend/scripts/citywide_timing.py
"""

from __future__ import annotations

import json
import os
import sys
import time

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh import router, score  # noqa: E402
from dhundh.graph import DATA_DIR, haversine_m, load_graph  # noqa: E402

CORRIDOR_KM = 2.0

DELHI_CROSS = [
    {
        "name": "Rohini -> Saket (north to south)",
        "pickup_name": "Rohini", "pickup": [28.7150, 77.1025],
        "drop_name": "Saket", "drop": [28.5245, 77.2066],
        "range_km": (15, 25),
    },
    {
        "name": "Mayur Vihar -> Janakpuri (east to west)",
        "pickup_name": "Mayur Vihar", "pickup": [28.6096, 77.2929],
        "drop_name": "Janakpuri", "drop": [28.6213, 77.0873],
        "range_km": (15, 25),
    },
    {
        "name": "Civil Lines -> Saket (across the centre)",
        "pickup_name": "Civil Lines", "pickup": [28.6810, 77.2240],
        "drop_name": "Saket", "drop": [28.5245, 77.2066],
        "range_km": (15, 25),
    },
]

LUCKNOW_CROSS = [
    {
        "name": "Amausi (airport area) -> Gomti Nagar (cross-city)",
        "pickup_name": "Amausi (airport area)", "pickup": [26.7766, 80.8733],
        "drop_name": "Gomti Nagar (near Lohia Park)", "drop": [26.8567, 80.9850],
        "range_km": (10, 15),
    },
]


def load_trips(city):
    if city == "delhi_full":
        with open(os.path.join(DATA_DIR, "trips_short.json"), "r", encoding="utf-8") as fh:
            short = json.load(fh)["trips"]
        trips = []
        for t in short:
            trips.append({
                "name": f"short {t['id']}: {t['pickup_name']} -> {t['drop_name']}",
                "pickup_name": t["pickup_name"], "pickup": t["pickup"],
                "drop_name": t["drop_name"], "drop": t["drop"],
                "range_km": (3, 5),
            })
        trips += DELHI_CROSS
    else:
        with open(os.path.join(DATA_DIR, "lucknow", "trips.json"), "r", encoding="utf-8") as fh:
            short = json.load(fh)["trips"]
        trips = []
        for t in short:
            trips.append({
                "name": f"trip {t['id']}: {t['pickup_name']} -> {t['drop_name']}",
                "pickup_name": t["pickup_name"], "pickup": t["pickup"],
                "drop_name": t["drop_name"], "drop": t["drop"],
                "range_km": (3, 5),
            })
        trips += LUCKNOW_CROSS
    return trips


def load_stops_b(city):
    path = os.path.join(DATA_DIR, city, "stops.geojson")
    with open(path, "r", encoding="utf-8") as fh:
        doc = json.load(fh)
    stops = []
    for feat in doc["features"]:
        lon, lat = feat["geometry"]["coordinates"][:2]
        props = feat["properties"]
        if props.get("counts"):
            stops.append({"lat": float(lat), "lon": float(lon), "counts": True})
    return score.StopIndex(stops)


def same_answer(a, b):
    if len(a) != len(b):
        return False
    for x, y in zip(a, b):
        for k in ("limit", "feasible"):
            if x.get(k) != y.get(k):
                return False
        for k in ("time_s", "length_m", "longest_gap_m"):
            xv, yv = x.get(k), y.get(k)
            if xv is None or yv is None:
                if xv is not yv:
                    return False
            elif abs(xv - yv) > 1e-6:
                return False
    return True


def main():
    import argparse
    parser = argparse.ArgumentParser(description="Router timing on whole-city graphs.")
    parser.add_argument("--city", default=None, choices=["delhi_full", "lucknow_full"])
    args = parser.parse_args()
    cities = [args.city] if args.city else ["delhi_full", "lucknow_full"]
    results = []
    for city in cities:
        g = load_graph(os.path.join(DATA_DIR, city, "graph.json.gz"))
        stops_idx = load_stops_b(city)
        print(f"\n===== {city}: {len(g.nodes)} nodes, "
              f"{sum(len(a) for a in g.adj)} directed edges, "
              f"{sum(g.reset)} reset nodes (B) =====", flush=True)
        for trip in load_trips(city):
            straight = haversine_m(trip["pickup"][0], trip["pickup"][1],
                                   trip["drop"][0], trip["drop"][1]) / 1000.0
            lo, hi = trip["range_km"]
            flag = "" if lo <= straight <= hi else f"  [OUT OF RANGE {lo}-{hi} km]"
            try:
                s = g.nearest_node(*trip["pickup"])
                t = g.nearest_node(*trip["drop"])
            except ValueError as exc:
                print(f"  {trip['name']}: SNAP FAILED {exc}")
                results.append({"city": city, "trip": trip["name"], "straight_km": straight,
                                "error": str(exc)})
                continue
            print(f"\n  {trip['name']}: straight {straight:.2f} km{flag} "
                  f"(nodes {s} -> {t})", flush=True)

            t0 = time.perf_counter()
            f = router.fastest(s, t, g)
            t_fast = time.perf_counter() - t0
            if f is None:
                print("    fastest: no route")
                results.append({"city": city, "trip": trip["name"], "straight_km": straight,
                                "error": "no route"})
                continue
            gap = score.longest_gap(router.path_polyline(f["path"], g), stops_idx)
            print(f"    fastest: {f['time_s'] / 60:.1f} min, {f['length_m'] / 1000:.1f} km, "
                  f"longest gap {gap['longest_gap_m']:.0f} m ({t_fast:.2f} s)", flush=True)

            t0 = time.perf_counter()
            tr_corr = router.tradeoff(s, t, g, stops=stops_idx, corridor_km=CORRIDOR_KM)
            t_corr = time.perf_counter() - t0
            used = [e.get("corridor_used_km") for e in tr_corr if e.get("feasible")]
            print(f"    tradeoff corridor {CORRIDOR_KM} km: {t_corr:.2f} s, "
                  f"corridor used per feasible limit: {used}", flush=True)

            t0 = time.perf_counter()
            tr_plain = router.tradeoff(s, t, g, stops=stops_idx)
            t_plain = time.perf_counter() - t0
            print(f"    tradeoff no corridor: {t_plain:.2f} s", flush=True)

            same = same_answer(tr_corr, tr_plain)
            row = {
                "city": city,
                "trip": trip["name"],
                "straight_km": round(straight, 2),
                "pickup_node": s,
                "drop_node": t,
                "fastest_min": round(f["time_s"] / 60.0, 2),
                "fastest_gap_m": round(gap["longest_gap_m"], 1),
                "fastest_time_s": round(t_fast, 3),
                "tradeoff_corridor_s": round(t_corr, 3),
                "tradeoff_no_corridor_s": round(t_plain, 3),
                "same_answer": same,
                "tradeoff_corridor": tr_corr,
                "tradeoff_no_corridor": tr_plain,
            }
            results.append(row)
            feas_c = [e["limit"] for e in tr_corr if e["feasible"]]
            feas_p = [e["limit"] for e in tr_plain if e["feasible"]]
            print(f"    same answer: {same}; feasible limits corridor={feas_c}, no corridor={feas_p}",
                  flush=True)

    out_path = os.path.join(
        DATA_DIR, f"citywide_timing_{args.city}.json" if args.city else "citywide_timing.json"
    )
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=2)

    print("\n\n===== TABLE =====")
    print("city | trip | straight km | fastest min | fastest longest gap m | "
          "tradeoff s (corridor) | tradeoff s (no corridor) | same answer")
    for r in results:
        if "error" in r:
            print(f"{r['city']} | {r['trip']} | {r['straight_km']:.2f} | ERROR: {r['error']}")
            continue
        print(f"{r['city']} | {r['trip']} | {r['straight_km']:.2f} | {r['fastest_min']:.1f} | "
              f"{r['fastest_gap_m']:.0f} | {r['tradeoff_corridor_s']:.2f} | "
              f"{r['tradeoff_no_corridor_s']:.2f} | {'YES' if r['same_answer'] else 'NO'}")
    ok = [r for r in results if "tradeoff_corridor_s" in r]
    if ok:
        worst_corr = max(r["tradeoff_corridor_s"] for r in ok)
        print(f"\nTradeoff with corridor: longest time {worst_corr:.2f} s; "
              f"under 5 s for every trip: {'YES' if worst_corr < 5 else 'NO'}")
        worst_plain = max(r["tradeoff_no_corridor_s"] for r in ok)
        print(f"Tradeoff without corridor: longest time {worst_plain:.2f} s")
    print(f"Wrote {out_path}")


if __name__ == "__main__":
    main()
