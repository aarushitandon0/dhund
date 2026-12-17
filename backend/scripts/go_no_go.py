"""The go/no-go test: run the Dhundh router on three real Delhi trips.

Run:  .venv/Scripts/python backend/scripts/go_no_go.py
Writes backend/data/sample_trips.json and prints the tables and verdict.
"""

from __future__ import annotations

import gzip
import json
import os
import sys
import time
from datetime import date

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh import router, score  # noqa: E402
from dhundh.graph import DATA_DIR, get_graph, haversine_m  # noqa: E402

TRIPS = [
    {"id": 1, "pickup_name": "Karol Bagh", "pickup": (28.6514, 77.1907),
     "drop_name": "Lajpat Nagar", "drop": (28.5677, 77.2433)},
    {"id": 2, "pickup_name": "Paharganj", "pickup": (28.6448, 77.2167),
     "drop_name": "Lodhi Colony", "drop": (28.5866, 77.2187)},
    {"id": 3, "pickup_name": "Rajendra Place", "pickup": (28.6425, 77.1780),
     "drop_name": "Defence Colony", "drop": (28.5733, 77.2310)},
]

DHUNDH_LIMIT = 800  # default gap limit for "Dhundh's route" in the sample data
EXTRA_TIME_BUDGET_S = 6 * 60.0  # at most 6 extra minutes
HALF_GAP_FACTOR = 0.55  # "about half the fastest's or less"


def load_node_roads():
    path = os.path.join(DATA_DIR, "node_road.json.gz")
    if not os.path.exists(path):
        return None
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return json.load(f)


def snap_point(g, lat, lon, node_roads):
    """Snap to nearest node; if more than 300 m away, move to the nearest main road inside the bbox."""
    try:
        node = g.nearest_node(lat, lon)
        return node, False
    except ValueError as err:
        if "outside the map area" in str(err):
            left, bottom, right, top = g.bbox
            lat = min(max(lat, bottom), top)
            lon = min(max(lon, left), right)
        # Brute-force nearest node on a primary, secondary or tertiary road.
        best = -1
        best_d = float("inf")
        for i, n in enumerate(g.nodes):
            if node_roads is not None:
                hw = node_roads[i][0]
                if hw not in ("primary", "secondary", "tertiary"):
                    continue
            d = haversine_m(lat, lon, n[0], n[1])
            if d < best_d:
                best_d = d
                best = i
        n = g.nodes[best]
        print(
            f"  point ({lat:.4f}, {lon:.4f}) was more than 300 m from any node; "
            f"moved to nearest main road node at ({n[0]:.4f}, {n[1]:.4f}), "
            f"{node_roads[best][0] if node_roads else ''} {node_roads[best][1] if node_roads else ''}".rstrip()
        )
        return best, True


def stops_along(polyline, stop_index, stops):
    """Counting stops within 100 m of the polyline, with distance along the route."""
    seen = {}
    for lat, lon, dist in score.sample_polyline(polyline):
        for i in stop_index.near_ids(lat, lon):
            if i not in seen:
                seen[i] = dist
    out = []
    for i, dist in sorted(seen.items(), key=lambda kv: kv[1]):
        s = stops[i]
        out.append(
            {
                "id": s["id"],
                "name": s["name"],
                "type": s["type"],
                "lat": s["lat"],
                "lon": s["lon"],
                "dist_along_m": round(dist, 1),
            }
        )
    return out


def route_record(res, g, stop_index, stops):
    polyline = router.path_polyline(res["path"], g)
    sc = score.longest_gap(polyline, stop_index)
    return {
        "time_s": round(res["time_s"], 1),
        "length_m": round(res["length_m"], 1),
        "longest_gap_m": round(sc["longest_gap_m"], 1),
        "next_stop_m": round(sc["next_stop_m"], 1) if sc["next_stop_m"] is not None else None,
        "gap_segment": {
            "start": sc["gap_start"],
            "end": sc["gap_end"],
            "start_m": round(sc["gap_start_m"], 1),
            "end_m": round(sc["gap_end_m"], 1),
        },
        "path_latlon": [[round(p[0], 6), round(p[1], 6)] for p in polyline],
        "stops": stops_along(polyline, stop_index, stops),
    }


def fmt_min(seconds):
    return f"{seconds / 60.0:.1f}"


def main():
    g = get_graph()
    stops = score.load_stops()
    stop_index = score.StopIndex(stops)
    node_roads = load_node_roads()

    sample_trips = []
    verdict_rows = []
    timings = []

    for trip in TRIPS:
        print(f"\n=== Trip {trip['id']}: {trip['pickup_name']} -> {trip['drop_name']} ===")
        s_node, moved_s = snap_point(g, *trip["pickup"], node_roads)
        t_node, moved_t = snap_point(g, *trip["drop"], node_roads)
        s_ll = g.latlon(s_node)
        t_ll = g.latlon(t_node)
        print(f"  pickup node {s_node} ({s_ll[0]:.4f}, {s_ll[1]:.4f})"
              + ("  [moved to main road]" if moved_s else ""))
        print(f"  drop node   {t_node} ({t_ll[0]:.4f}, {t_ll[1]:.4f})"
              + ("  [moved to main road]" if moved_t else ""))

        f = router.fastest(s_node, t_node, g)
        if f is None:
            print("  no route found")
            continue
        f_poly = router.path_polyline(f["path"], g)
        f_score = score.longest_gap(f_poly, stop_index)

        t0 = time.perf_counter()
        curve = router.tradeoff(s_node, t_node, g, stop_index)
        elapsed = time.perf_counter() - t0
        timings.append((trip["id"], elapsed))

        print(f"\n  Fastest: {fmt_min(f['time_s'])} min, {f['length_m'] / 1000:.2f} km, "
              f"longest gap {f_score['longest_gap_m']:.0f} m")
        print("  limit    time     extra    longest gap")
        print("  -----    -----    -----    -----------")
        for c in curve:
            if c["feasible"]:
                extra = (c["time_s"] - f["time_s"]) / 60.0
                print(f"  {c['limit']:>5} m  {fmt_min(c['time_s']):>5} min  {extra:>+5.1f} min  "
                      f"{c['longest_gap_m']:>7.0f} m")
            else:
                print(f"  {c['limit']:>5} m  no route meets this limit")
        print(f"  tradeoff time: {elapsed:.2f} s")

        # Best route for the go/no-go rule.
        best_ok = None
        for c in curve:
            if not c["feasible"]:
                continue
            if c["longest_gap_m"] <= HALF_GAP_FACTOR * f_score["longest_gap_m"]:
                extra = c["time_s"] - f["time_s"]
                if extra <= EXTRA_TIME_BUDGET_S and (best_ok is None or extra < best_ok[0]):
                    best_ok = (extra, c)
        verdict_rows.append((trip, f_score["longest_gap_m"], best_ok))

        # For information only: does a larger limit meet the half-gap rule?
        note = None
        if best_ok is None:
            for L in (3000, 4000, 5000, 6000):
                r = router.gap_limited(s_node, t_node, L, g)
                if r is None:
                    continue
                sc = score.longest_gap(router.path_polyline(r["path"], g), stop_index)
                extra = r["time_s"] - f["time_s"]
                if (sc["longest_gap_m"] <= HALF_GAP_FACTOR * f_score["longest_gap_m"]
                        and extra <= EXTRA_TIME_BUDGET_S):
                    note = (L, sc["longest_gap_m"], extra / 60.0)
                    break
            if note is not None:
                print(f"  note: at a {note[0]} m limit the longest gap is {note[1]:.0f} m "
                      f"for +{note[2]:.1f} min (above the trade-off limits, not counted in the verdict)")
        verdict_rows[-1] = (trip, f_score["longest_gap_m"], best_ok, note)

        # Dhundh's route for the sample file: the 800 m route if it exists,
        # otherwise the smallest limit in the trade-off curve that is feasible.
        feasible_limits = [c["limit"] for c in curve if c["feasible"]]
        if DHUNDH_LIMIT in feasible_limits:
            dhundh_limit = DHUNDH_LIMIT
        elif feasible_limits:
            dhundh_limit = min(feasible_limits)
        else:
            dhundh_limit = None
        dhundh_rec = None
        if dhundh_limit is not None:
            dhundh_res = router.gap_limited(s_node, t_node, dhundh_limit, g)
            if dhundh_res is not None:
                dhundh_rec = route_record(dhundh_res, g, stop_index, stops)
                dhundh_rec["limit"] = dhundh_limit
        if dhundh_rec is None:
            print(f"  Dhundh route: no route meets the 800 m limit (or any limit in the curve)")

        fastest_rec = route_record(f, g, stop_index, stops)

        # Enrich the curve with extra minutes.
        curve_out = []
        for c in curve:
            row = dict(c)
            row["extra_min"] = (
                round((c["time_s"] - f["time_s"]) / 60.0, 1) if c["feasible"] else None
            )
            row["time_s"] = round(c["time_s"], 1) if c["time_s"] is not None else None
            row["length_m"] = round(c["length_m"], 1) if c["length_m"] is not None else None
            row["longest_gap_m"] = (
                round(c["longest_gap_m"], 1) if c["longest_gap_m"] is not None else None
            )
            curve_out.append(row)

        sample_trips.append(
            {
                "id": trip["id"],
                "pickup": {
                    "name": trip["pickup_name"],
                    "requested": {"lat": trip["pickup"][0], "lon": trip["pickup"][1]},
                    "snapped": {"lat": round(s_ll[0], 6), "lon": round(s_ll[1], 6), "node": s_node},
                    "moved_to_main_road": moved_s,
                },
                "drop": {
                    "name": trip["drop_name"],
                    "requested": {"lat": trip["drop"][0], "lon": trip["drop"][1]},
                    "snapped": {"lat": round(t_ll[0], 6), "lon": round(t_ll[1], 6), "node": t_node},
                    "moved_to_main_road": moved_t,
                },
                "fastest": fastest_rec,
                "dhundh": dhundh_rec,
                "tradeoff": curve_out,
            }
        )

    # ---- verdict
    go = any(best_ok is not None for _trip, _fg, best_ok, _note in verdict_rows)
    print("\n================ GO / NO-GO ================")
    print(f"Rule: GO if at least one trip has a route whose longest gap is about half "
          f"(<= {HALF_GAP_FACTOR:.2f}x) the fastest's or less, for at most "
          f"{EXTRA_TIME_BUDGET_S / 60:.0f} extra minutes.")
    for trip, fgap, best_ok, note in verdict_rows:
        if best_ok is None:
            line = (f"  Trip {trip['id']} ({trip['pickup_name']} -> {trip['drop_name']}): "
                    f"fastest longest gap {fgap:.0f} m; no route meets the rule")
            if note is not None:
                line += (f" (at a {note[0]} m limit: {note[1]:.0f} m, +{note[2]:.1f} min)")
            print(line)
        else:
            extra, c = best_ok
            print(f"  Trip {trip['id']} ({trip['pickup_name']} -> {trip['drop_name']}): "
                  f"fastest longest gap {fgap:.0f} m -> {c['longest_gap_m']:.0f} m at limit "
                  f"{c['limit']} m, +{extra / 60.0:.1f} min")
    print(f"\nVERDICT: {'GO' if go else 'NO-GO'}")
    if go:
        print("Reason: at least one trip cuts its longest gap to about half or less within 6 extra minutes.")
    else:
        print("Reason: no trip cuts its longest gap to about half or less within 6 extra minutes "
              "at the trade-off limits (2 km down to 300 m).")

    print("\ntradeoff time per trip:")
    for tid, el in timings:
        print(f"  trip {tid}: {el:.2f} s")

    # ---- sample_trips.json
    out = {
        "generated": date.today().isoformat(),
        "note": "Real router output on OpenStreetMap data for the Delhi test area. "
                "Map data (c) OpenStreetMap contributors, ODbL.",
        "dhundh_limit_m": DHUNDH_LIMIT,
        "verdict": "GO" if go else "NO-GO",
        "trips": sample_trips,
    }
    path = os.path.join(DATA_DIR, "sample_trips.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, separators=(",", ":"))
    print(f"\nWrote {path} ({os.path.getsize(path) / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
