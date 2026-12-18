"""Checks for the delivery-app rule (Part C1)."""

import pytest

from dhundh.plan import InvalidInputError, recommend, separate_spots


def _places(ms):
    return [{"id": f"p{i}", "at_m": m} for i, m in enumerate(ms)]


def _route(minutes, gap, backup, places):
    return {
        "minutes": minutes,
        "distance_m": int(minutes * 500),
        "longest_gap_m": gap,
        "backup_gap_m": backup,
        "places": places,
    }


def make_result():
    fast = _route(10.0, 2000, 3000, _places([0, 500, 1200]))
    option = _route(12.5, 1200, 1800, _places([0, 400, 900, 1500]))
    help_r = _route(14.0, 1000, 1100, _places([0, 300, 800, 1400]))
    backup = _route(15.0, 900, 800, _places([0, 250, 600, 1300]))
    return {
        "fastest": fast,
        "options": [
            {"limit_m": 2000, "feasible": True, **option},
            {"limit_m": 800, "feasible": False, "minutes": None, "longest_gap_m": None,
             "backup_gap_m": None, "distance_m": None, "places": None},
        ],
        "help_routes": [help_r],
        "backup_routes": [{**backup, "limit_m": 1000}],
    }


def test_rule_picks_shortest_longest_gap_within_extra_minutes():
    res = make_result()
    rec = recommend(res, 6)
    # All four routes are within 6 min and have at least 3 spots; the backup route
    # has the shortest longest gap (900 m).
    assert rec == {
        "path": "backup-0",
        "minutes": 15.0,
        "extra_minutes": 5.0,
        "distance_m": 7500,
        "extra_distance_m": 2500,
        "longest_gap_m": 900,
        "fastest_longest_gap_m": 2000,
        "backup_gap_m": 800,
        "places": 4,
        "spots": 4,
        "changed": True,
    }

    # With 2 minutes allowed, only the 1200 m option qualifies (12.5 min = +2.5? no)
    # and the fastest route is kept.
    rec2 = recommend(res, 2)
    assert rec2["path"] == "fastest"
    assert rec2["changed"] is False
    assert rec2["extra_minutes"] == 0.0
    assert rec2["extra_distance_m"] == 0
    assert rec2["longest_gap_m"] == 2000
    assert rec2["fastest_longest_gap_m"] == 2000
    assert rec2["backup_gap_m"] == 3000
    assert rec2["places"] == 3
    assert rec2["spots"] == 3

    # 2.5 minutes reaches the option, whose longest gap beats the fastest.
    rec3 = recommend(res, 2.5)
    assert rec3["path"] == "2000"
    assert rec3["extra_minutes"] == 2.5
    assert rec3["changed"] is True


def test_rule_ties_and_spot_requirement():
    # Same longest gap: shorter backup gap wins.
    res = make_result()
    res["backup_routes"][0]["longest_gap_m"] = 1200
    res["help_routes"][0]["longest_gap_m"] = 1200
    rec = recommend(res, 6)
    assert rec["path"] == "backup-0"  # backup gap 800 < help 1100, option 1800

    # Same longest gap and backup gap: fewer minutes wins.
    res["backup_routes"][0]["longest_gap_m"] = 1200
    res["backup_routes"][0]["backup_gap_m"] = 1800
    res["help_routes"][0]["backup_gap_m"] = 1800
    rec = recommend(res, 6)
    assert rec["path"] == "2000"  # same gap and backup gap: fewer minutes wins
    # A route with fewer spots than the fastest is never chosen.
    res2 = make_result()
    res2["backup_routes"][0]["places"] = _places([0, 100, 150])  # 1 spot
    rec2 = recommend(res2, 6)
    assert rec2["path"] == "help-0"


def test_rule_keeps_fastest_when_nothing_beats_its_gap():
    res = make_result()
    res["options"][0]["longest_gap_m"] = 2000
    res["help_routes"][0]["longest_gap_m"] = 2000
    res["backup_routes"][0]["longest_gap_m"] = 2000
    rec = recommend(res, 6)
    assert rec["path"] == "fastest"
    assert rec["changed"] is False


def test_rule_validation():
    res = make_result()
    for bad in (-0.1, 15.1, "3", True, None, float("nan"), float("inf")):
        with pytest.raises(InvalidInputError):
            recommend(res, bad)
    assert recommend(res, 0)["path"] == "fastest"
    assert recommend(res, 15)["path"] == "backup-0"


def test_separate_spots_examples():
    # Same examples as scripts/test_spots.mjs (browser countSeparateSpots).
    assert separate_spots(_places([3155, 3242, 3285, 3443, 3955])) == 3
    assert separate_spots(_places([513, 513, 1214, 1541, 1726, 2018, 2066, 2707, 2803, 3537, 4314, 4887, 4887, 4936, 4936, 5226])) == 9
    assert separate_spots([]) == 0
    assert separate_spots(_places([0, 199])) == 1
    assert separate_spots(_places([0, 200])) == 2
    assert separate_spots(_places([0, 100, 199])) == 1
    assert separate_spots(_places([0, 100, 250])) == 2
    assert separate_spots(_places([3443, 3155, 3955, 3285, 3242])) == 3
