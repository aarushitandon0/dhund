"""Checks on the Step 3 trips: near_spans, places, and nothing else changed."""

import hashlib
import json
import os

import pytest

import dhundh.plan as plan_mod
from dhundh.graph import haversine_m, load_graph
from dhundh.score import StopIndex, sample_polyline

DATA_ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
CITY_DIRS = {"delhi": "delhi_full", "lucknow": "lucknow_full"}

# The 10 Step 3 trips: 5 Delhi (3 from trips_short.json + 2 preset pairs) and
# 5 Lucknow (2 from lucknow/trips.json, the second being the story trip, + 3 preset pairs).
TRIPS = [
    ("delhi-karol-bagh-to-connaught-place.json", "delhi", "Karol Bagh", "Connaught Place",
     (28.6514, 77.1907), (28.6315, 77.2167)),
    ("delhi-paharganj-to-india-gate.json", "delhi", "Paharganj", "India Gate",
     (28.6448, 77.2167), (28.6129, 77.2295)),
    ("delhi-lajpat-nagar-to-hauz-khas.json", "delhi", "Lajpat Nagar", "Hauz Khas",
     (28.5677, 77.2433), (28.5494, 77.2001)),
    ("delhi-karol-bagh-to-india-gate.json", "delhi", "Karol Bagh", "India Gate",
     (28.6514, 77.1907), (28.6129, 77.2295)),
    ("delhi-connaught-place-to-lajpat-nagar.json", "delhi", "Connaught Place", "Lajpat Nagar",
     (28.6315, 77.2167), (28.5677, 77.2433)),
    ("lucknow-hazratganj-to-gomti-nagar--near-lohia-park.json", "lucknow",
     "Hazratganj", "Gomti Nagar (near Lohia Park)", (26.8467, 80.9462), (26.8567, 80.9850)),
    ("lucknow-hazratganj-to-mahanagar.json", "lucknow", "Hazratganj", "Mahanagar",
     (26.8467, 80.9462), (26.8760, 80.9270)),
    ("lucknow-hazratganj-to-charbagh.json", "lucknow", "Hazratganj", "Charbagh",
     (26.8467, 80.9462), (26.8312, 80.9233)),
    ("lucknow-charbagh-to-alambagh.json", "lucknow", "Charbagh", "Alambagh",
     (26.8312, 80.9233), (26.8056, 80.9175)),
    ("lucknow-aminabad-to-aliganj.json", "lucknow", "Aminabad", "Aliganj",
     (26.8470, 80.9180), (26.8900, 80.9450)),
]

# sha256 of the canonical JSON of each "before" response (the same plan() call with
# time_budget_s=3600, before the new fields existed), with computed_ms and cold_start
# removed. After removing near_spans, places, help_routes and help_partial, every
# response must hash to the same value.
BEFORE_SHA256 = {
    "delhi-karol-bagh-to-connaught-place.json": "bacd4a41632e016d8b225db49c8607098b65c6c94640eebea6d8e0ae2e34db14",
    "delhi-paharganj-to-india-gate.json": "b923b14650a411034a3bde57ff06d057232f7d83afab66c2d6588f1f70d67ed1",
    "delhi-lajpat-nagar-to-hauz-khas.json": "d9995097fd8140ba6a5e8be89720d159cc14852fb3544058336edf200534a2ed",
    "delhi-karol-bagh-to-india-gate.json": "d63e0f6b831bc10f9feead60bfbc11697d41b5a6f41d734909a7ae624fd0ae07",
    "delhi-connaught-place-to-lajpat-nagar.json": "3bd27b10c75d1842d489ce05b209bcb4b224c9719a7f84410037eee06c8b687f",
    "lucknow-hazratganj-to-gomti-nagar--near-lohia-park.json": "1d713b1f0cf4dc43a554fe55cc2ce4230e4bacaaacb65e2acde3a136aba8c5bc",
    "lucknow-hazratganj-to-mahanagar.json": "188617d3af5d84b3ba038690270cbcc7a87c2e1a3a4656f596284b8773d674c6",
    "lucknow-hazratganj-to-charbagh.json": "49736c679ee8fe7c2800e13640b9a272d299d3ad1d594b516ec3fb3246222f2d",
    "lucknow-charbagh-to-alambagh.json": "f1973d934b067a91a047e09355b29fdf79910663ac6ce8934eb2eef4474f8c59",
    "lucknow-aminabad-to-aliganj.json": "8066a0d621276e6291ac4330a0b25225aec96538e585b955246c0a8bdf0b00d1",
}


def _parse_stops(path):
    with open(path, "r", encoding="utf-8") as fh:
        doc = json.load(fh)
    out = []
    for feat in doc.get("features", []):
        lon, lat = feat["geometry"]["coordinates"][:2]
        props = feat.get("properties", {})
        kind = props.get("type")
        out.append({
            "lat": float(lat), "lon": float(lon),
            "name": props.get("name") or "Unnamed", "kind": kind,
            "id": props.get("id"),
            "hours_confirmed": kind == "hospital" or props.get("opening_hours") == "24/7",
            "hours_tagged_24_7": props.get("opening_hours") == "24/7",
            "counts_B": bool(props.get("counts_B", props.get("counts"))),
        })
    return out


def _load_city(city):
    d = os.path.join(DATA_ROOT, CITY_DIRS[city])
    if not os.path.exists(os.path.join(d, "graph.json.gz")):
        pytest.skip("city data not present")
    with open(os.path.join(d, "meta.json"), encoding="utf-8") as fh:
        meta = json.load(fh)
    graph = load_graph(os.path.join(d, "graph.json.gz"))
    with open(os.path.join(d, "reset_B.json"), encoding="utf-8") as fh:
        resets = json.load(fh)["reset_nodes"]
    stops = _parse_stops(os.path.join(d, "stops.geojson"))
    meta["definition"] = "B"
    meta["stops"] = [s for s in stops if s["counts_B"]]
    return graph, meta, resets


@pytest.fixture(scope="module")
def step3_results():
    cities = {}
    out = []
    for filename, city, pname, dname, p, d in TRIPS:
        if city not in cities:
            cities[city] = _load_city(city)
        graph, meta, resets = cities[city]
        reset_mask = plan_mod._reset_mask(graph, resets)
        recorded = {"spans": {}, "places": {}, "backup": []}
        real_spans = plan_mod._near_spans
        real_places = plan_mod._route_places
        real_backup = plan_mod.backup_limited

        def wrap_backup(*args, **kwargs):
            res = real_backup(*args, **kwargs)
            if res is not None:
                recorded["backup"].append(res)
            return res

        def wrap_spans(path, graph_, reset_, cum):
            spans = real_spans(path, graph_, reset_, cum)
            key = tuple(tuple(x) for x in spans)
            recorded["spans"].setdefault(key, []).append((list(path), list(cum)))
            return spans

        def wrap_places(path, graph_, reset_, cum, stops_index, stops_meta):
            places = real_places(path, graph_, reset_, cum, stops_index, stops_meta)
            key = tuple((x["id"], x["at_m"]) for x in places)
            recorded["places"].setdefault(key, []).append((list(path), list(cum)))
            return places

        plan_mod._near_spans = wrap_spans
        plan_mod._route_places = wrap_places
        plan_mod.backup_limited = wrap_backup
        try:
            res = plan_mod.plan(graph, meta, resets, {"lat": p[0], "lon": p[1]},
                                {"lat": d[0], "lon": d[1]},
                                time_budget_s=3600.0, help_time_budget_s=3600.0)
        finally:
            plan_mod._near_spans = real_spans
            plan_mod._route_places = real_places
            plan_mod.backup_limited = real_backup
        out.append({
            "file": filename, "city": city, "pickup": pname, "drop": dname,
            "straight_m": haversine_m(p[0], p[1], d[0], d[1]),
            "res": res, "graph": graph, "meta": meta, "reset_mask": reset_mask,
            "recorded": recorded,
            "stop_index": StopIndex(meta["stops"]),
        })
    return out


def _routes(res):
    out = [("fastest", res["fastest"])]
    for o in res["options"]:
        if o.get("feasible") is True:
            out.append((f"limit-{o['limit_m']}", o))
    for i, h in enumerate(res.get("help_routes") or []):
        out.append((f"help-{i}", h))
    return out


def _pick_path(recorded_map, key, distance_m):
    paths = recorded_map.get(key) or []
    for path, cum in paths:
        if abs(cum[-1] - distance_m) <= 2.0:
            return path, cum
    return (paths[0] if paths else (None, None))


def test_step3_trips_cover_both_cities(step3_results):
    assert len(step3_results) >= 10
    delhi = sum(1 for t in step3_results if t["city"] == "delhi")
    lucknow = sum(1 for t in step3_results if t["city"] == "lucknow")
    assert delhi >= 4 and lucknow >= 4
    for t in step3_results:
        assert t["straight_m"] <= 8000.0
        assert t["res"]["partial"] is False
        assert t["res"]["help_partial"] is False


def test_check1_longest_gap_recomputed_from_near_spans(step3_results):
    for t in step3_results:
        for label, route in _routes(t["res"]):
            if route["longest_gap_m"] <= 50:
                continue  # a single road piece inside a span
            spans = route["near_spans"]
            prev_end = 0.0
            best = 0.0
            for a, b in spans:
                best = max(best, a - prev_end)
                prev_end = b
            best = max(best, route["distance_m"] - prev_end)
            assert abs(best - route["longest_gap_m"]) <= 1.0, (
                f"{t['file']} {label}: spans give {best:.1f}, reported {route['longest_gap_m']}"
            )


def test_check2_spans_have_stop_and_places_near_reset_node(step3_results):
    for t in step3_results:
        graph = t["graph"]
        reset_mask = t["reset_mask"]
        idx = t["stop_index"]
        for label, route in _routes(t["res"]):
            spans_key = tuple(tuple(x) for x in route["near_spans"])
            path, cum = _pick_path(t["recorded"]["spans"], spans_key, route["distance_m"])
            assert path is not None, f"{t['file']} {label}: no path recorded"
            reset_nodes = [(i, v) for i, v in enumerate(path) if reset_mask[v]]
            for a, b in route["near_spans"]:
                ok = False
                for i, v in reset_nodes:
                    if a - 0.06 <= cum[i] <= b + 0.06:
                        lat, lon = graph.nodes[v][0], graph.nodes[v][1]
                        if idx.near_ids(lat, lon, 100.0):
                            ok = True
                            break
                assert ok, f"{t['file']} {label}: span {[a, b]} has no stop"

            places_key = tuple((x["id"], x["at_m"]) for x in route["places"])
            path_p, cum_p = _pick_path(t["recorded"]["places"], places_key, route["distance_m"])
            assert path_p is not None, f"{t['file']} {label}: no path recorded for places"
            reset_nodes_p = [(i, v) for i, v in enumerate(path_p) if reset_mask[v]]
            for place in route["places"]:
                near = [i for i, v in reset_nodes_p
                        if haversine_m(place["lat"], place["lon"],
                                       graph.nodes[v][0], graph.nodes[v][1]) <= 100.0]
                assert near, f"{t['file']} {label}: place {place['id']} not within 100 m of a reset node"
                assert any(abs(place["at_m"] - cum_p[i]) <= 1.0 for i in near), (
                    f"{t['file']} {label}: place {place['id']} at_m {place['at_m']} is not a reset node on the path"
                )


def _strip_new(resp):
    out = json.loads(json.dumps(resp))
    out.pop("computed_ms", None)
    out.pop("cold_start", None)
    out.pop("help_routes", None)
    out.pop("help_partial", None)
    out.pop("backup_routes", None)
    out.pop("backup_partial", None)
    for r in [out["fastest"]]:
        r.pop("near_spans", None)
        r.pop("places", None)
        r.pop("backup_gap_m", None)
        r.pop("backup_worst_place_id", None)
        r.pop("place_spans", None)
    for o in out["options"]:
        o.pop("near_spans", None)
        o.pop("places", None)
        o.pop("backup_gap_m", None)
        o.pop("backup_worst_place_id", None)
        o.pop("place_spans", None)
    return out


def test_check3_nothing_else_changed(step3_results):
    for t in step3_results:
        stripped = _strip_new(t["res"])
        blob = json.dumps(stripped, sort_keys=True, separators=(",", ":")).encode()
        digest = hashlib.sha256(blob).hexdigest()
        assert digest == BEFORE_SHA256[t["file"]], f"{t['file']} changed outside the new fields"


def _norm(name):
    if name is None:
        return ""
    text = str(name).strip()
    if not text or text.lower() == "unnamed":
        return ""
    return "".join(ch for ch in text.lower() if not ch.isspace())


def test_check4_places_compared_with_stops_along(step3_results):
    """Every difference is either a merged duplicate or a stop the 10 m sampler missed."""
    for t in step3_results:
        graph = t["graph"]
        reset_mask = t["reset_mask"]
        stops_meta = t["meta"]["stops"]
        for label, route in _routes(t["res"]):
            places = route["places"]
            along = route["stops_along"]
            p_counts = {}
            for p in places:
                key = (p["kind"], _norm(p["name"]))
                p_counts[key] = p_counts.get(key, 0) + 1
            s_counts = {}
            for s in along:
                key = (s["kind"], _norm(s["name"]))
                s_counts[key] = s_counts.get(key, 0) + 1

            places_key = tuple((x["id"], x["at_m"]) for x in places)
            path, _cum = _pick_path(t["recorded"]["places"], places_key, route["distance_m"])
            reset_nodes = [(graph.nodes[v][0], graph.nodes[v][1])
                           for v in path if reset_mask[v]]

            # stops_along has more entries than places: a duplicate was merged.
            for key, count in s_counts.items():
                extra = count - p_counts.get(key, 0)
                if extra <= 0:
                    continue
                kind, name = key
                explained = False
                for p in places:
                    if p["kind"] != kind:
                        continue
                    # a stop of this kind and name within 60 m of the place, on a reset node
                    for s in stops_meta:
                        if s["kind"] != kind:
                            continue
                        if _norm(s["name"]) != name:
                            continue
                        if haversine_m(p["lat"], p["lon"], s["lat"], s["lon"]) > 60.0:
                            continue
                        if any(haversine_m(s["lat"], s["lon"], lat, lon) <= 100.0
                               for lat, lon in reset_nodes):
                            explained = True
                            break
                    if explained:
                        break
                assert explained, (
                    f"{t['file']} {label}: stops_along has {extra} extra {key}, not explained by a merged duplicate"
                )

            # places has more entries than stops_along: the 10 m sampler missed it.
            for key, count in p_counts.items():
                extra = count - s_counts.get(key, 0)
                if extra <= 0:
                    continue
                kind, name = key
                matches = [p for p in places if p["kind"] == kind and _norm(p["name"]) == name]
                assert len(matches) >= extra
                latlon = [[graph.nodes[v][0], graph.nodes[v][1]] for v in path]
                samples = sample_polyline(latlon, step=10.0)
                for p in matches[:extra]:
                    nearest = min(haversine_m(p["lat"], p["lon"], slat, slon)
                                  for slat, slon, _d in samples)
                    assert nearest > 100.0, (
                        f"{t['file']} {label}: place {p['id']} is {nearest:.1f} m from a 10 m sample, "
                        "so stops_along should have included it"
                    )
                    assert any(haversine_m(p["lat"], p["lon"], lat, lon) <= 100.0
                               for lat, lon in reset_nodes), (
                        f"{t['file']} {label}: place {p['id']} is not within 100 m of a reset node"
                    )


def _all_routes(res):
    return _routes(res) + [(f"backup-{i}", b) for i, b in enumerate(res.get("backup_routes") or [])]


def test_check5_backup_gap_and_place_spans(step3_results):
    """B3.3: backup gap >= longest gap, and recomputing it from place_spans agrees within 1 m."""
    for t in step3_results:
        for label, route in _all_routes(t["res"]):
            assert route["backup_gap_m"] >= route["longest_gap_m"], f"{t['file']} {label}"
            spans = route["place_spans"]
            place_ids = {p["id"] for p in route["places"]}
            assert set(spans) == place_ids, f"{t['file']} {label}: place_spans keys vs places"
            if route["backup_worst_place_id"] is not None:
                assert route["backup_worst_place_id"] in place_ids, f"{t['file']} {label}"
            if not spans:
                assert route["backup_gap_m"] == route["longest_gap_m"], f"{t['file']} {label}"
                continue
            worst = 0.0
            for closed in spans:
                remaining = []
                for pid, ss in spans.items():
                    if pid != closed:
                        remaining.extend(ss)
                merged = []
                for f, tt in sorted(remaining):
                    if merged and f <= merged[-1][1]:
                        merged[-1][1] = max(merged[-1][1], tt)
                    else:
                        merged.append([f, tt])
                best = max(0.0, merged[0][0]) if merged else route["distance_m"]
                prev = merged[0][1] if merged else 0.0
                for f, tt in merged[1:]:
                    best = max(best, f - prev)
                    prev = max(prev, tt)
                if merged:
                    best = max(best, route["distance_m"] - prev)
                worst = max(worst, best)
            assert abs(worst - route["backup_gap_m"]) <= 1.0, (
                f"{t['file']} {label}: spans give {worst:.1f}, reported {route['backup_gap_m']}"
            )


def test_check6_backup_routes_hold_when_each_place_is_closed(step3_results):
    """B3.2: remove each place of a backup route and recompute the gap from scratch."""
    checked = 0
    for t in step3_results:
        routes = t["res"].get("backup_routes") or []
        if not routes:
            continue
        graph = t["graph"]
        reset_mask = t["reset_mask"]
        idx = t["stop_index"]
        backup_data = plan_mod._backup_data_for(t["meta"], graph, reset_mask, t["meta"]["stops"], idx)
        node_groups = backup_data["node_groups"]
        stop_groups = backup_data["stop_key_to_group"]
        for b in routes:
            found = False
            for rec in t["recorded"]["backup"]:
                if round(rec["time_s"] / 60.0, 1) != b["minutes"]:
                    continue
                rec_gap = plan_mod.node_gap(rec["path"], graph, reset_mask)["longest_gap_m"]
                if int(round(rec_gap)) != b["longest_gap_m"]:
                    continue
                found = True
                path = rec["path"]
                for place in b["places"]:
                    closed = stop_groups[place["id"]]
                    gap = 0.0
                    best = 0.0
                    for i in range(len(path) - 1):
                        u, v = path[i], path[i + 1]
                        length = plan_mod._edge_len(graph, u, v)
                        gap += length
                        if gap > best:
                            best = gap
                        gs = node_groups.get(v, ())
                        if any(g != closed for g in gs):
                            gap = 0.0
                    assert best <= b["limit_m"] + 1e-6, (
                        f"{t['file']} backup {b['limit_m']} place {place['id']}: gap {best:.1f}"
                    )
                    checked += 1
                break
            assert found, f"{t['file']}: no recorded path for backup route {b['minutes']} min"
    assert checked > 0
