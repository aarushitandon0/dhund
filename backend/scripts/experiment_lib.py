"""Shared helpers for the session 1b experiments (definitions A/B/C, custom trade-off)."""

from __future__ import annotations

import copy
import json
import math
import os

from dhundh import router, score
from dhundh.graph import Graph, haversine_m

EXPERIMENT_LIMITS = [4000, 3000, 2000, 1500, 1000, 800, 600, 500]
HALF_GAP_FACTOR = 0.55
EXTRA_TIME_BUDGET_S = 6 * 60.0

DEFINITION_LABELS = {
    "A": "strict, current: hospital, or fuel/pharmacy with opening_hours == '24/7'",
    "B": "open-unless-closed: A plus fuel/pharmacy with unknown hours "
         "(label: mapped fuel station or pharmacy, hours not confirmed)",
    "C": "fuel and hospital only, any hours (ignores pharmacies)",
}


def load_stops_raw(path):
    """Load stops.geojson keeping opening_hours and type."""
    with open(path, "r", encoding="utf-8") as f:
        doc = json.load(f)
    out = []
    for feat in doc.get("features", []):
        lon, lat = feat["geometry"]["coordinates"][:2]
        props = feat.get("properties", {})
        out.append(
            {
                "id": props.get("id"),
                "name": props.get("name"),
                "type": props.get("type"),
                "lat": float(lat),
                "lon": float(lon),
                "opening_hours": props.get("opening_hours", "") or "",
                "counts": bool(props.get("counts", False)),
            }
        )
    return out


def counting_for(stops, definition):
    """Return the list of stops that count under definition A, B or C (with counts=True)."""
    out = []
    for s in stops:
        typ = s["type"]
        hours = (s.get("opening_hours") or "").strip()
        if definition == "A":
            ok = typ == "hospital" or (typ in ("fuel", "pharmacy") and hours == "24/7")
        elif definition == "B":
            ok = (
                typ == "hospital"
                or (typ in ("fuel", "pharmacy") and (hours == "24/7" or hours == ""))
            )
        elif definition == "C":
            ok = typ in ("hospital", "fuel")
        else:
            raise ValueError(f"unknown definition {definition}")
        if ok:
            d = dict(s)
            d["counts"] = True
            if definition == "B" and typ in ("fuel", "pharmacy") and hours == "":
                d["label"] = "mapped fuel station or pharmacy, hours not confirmed"
            out.append(d)
    return out


def build_reset(g, counting_stops):
    """Reset flag per node: within 100 m (haversine) of any counting stop."""
    idx = score.StopIndex(counting_stops)
    return [idx.near(n[0], n[1], 100.0) for n in g.nodes]


def graph_with_reset(g, reset):
    g2 = copy.copy(g)
    g2.reset = list(reset)
    g2._grid = None
    return g2


def save_definition(out_dir, g, stops, definition):
    counting = counting_for(stops, definition)
    reset = build_reset(g, counting)
    os.makedirs(out_dir, exist_ok=True)
    doc = {
        "definition": definition,
        "label": DEFINITION_LABELS[definition],
        "counting_stops": len(counting),
        "counting_by_type": {
            t: sum(1 for s in counting if s["type"] == t)
            for t in ("hospital", "fuel", "pharmacy")
        },
        "reset_node_count": sum(reset),
        "reset_nodes": [i for i, r in enumerate(reset) if r],
    }
    path = os.path.join(out_dir, f"reset_{definition}.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, separators=(",", ":"))
    return counting, reset, path


def tradeoff_limits(s, t, limits, g, stops):
    """Same logic as router.tradeoff but with the given limit list."""
    f = router.fastest(s, t, g)
    if f is None:
        return f, [
            {"limit": L, "time_s": None, "length_m": None, "longest_gap_m": None, "feasible": False}
            for L in limits
        ]
    last_path = f["path"]
    last_time = f["time_s"]
    last_len = f["length_m"]
    last_score = score.longest_gap(router.path_polyline(last_path, g), stops)
    out = []
    for L in limits:
        if last_score["longest_gap_m"] <= L:
            out.append({"limit": L, "time_s": last_time, "length_m": last_len,
                        "longest_gap_m": last_score["longest_gap_m"], "feasible": True})
            continue
        res = router.gap_limited(s, t, L, g)
        if res is None:
            out.append({"limit": L, "time_s": None, "length_m": None,
                        "longest_gap_m": None, "feasible": False})
            continue
        sc = score.longest_gap(router.path_polyline(res["path"], g), stops)
        last_path = res["path"]
        last_time = res["time_s"]
        last_len = res["length_m"]
        last_score = sc
        out.append({"limit": L, "time_s": res["time_s"], "length_m": res["length_m"],
                    "longest_gap_m": sc["longest_gap_m"], "feasible": True})
    return f, out


def stop_counts_within(polyline, stops, radii=(100.0, 200.0, 300.0)):
    """Count stops of each type within each radius (straight line) of a polyline."""
    samples = score.sample_polyline(polyline)
    out = {}
    for r in radii:
        found = set()
        for lat, lon, _d in samples:
            for i, s in enumerate(stops):
                if haversine_m(lat, lon, s["lat"], s["lon"]) <= r:
                    found.add(i)
        by_type = {"hospital": 0, "fuel": 0, "pharmacy": 0}
        for i in found:
            by_type[stops[i]["type"]] += 1
        out[r] = by_type
    return out
