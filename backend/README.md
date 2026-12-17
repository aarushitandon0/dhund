# Dhundh backend — session 1 (laptop)

The core routing engine and the map data it runs on. Nothing here talks to AWS yet.

```
backend/
  prep/prepare_area.py       # laptop only: download OSM, build the data files
  prep/suggest_rest_point.py # laptop only: precompute the blind-spot rest-point suggestions
  prep/requirements.txt      # osmnx 2.x and pytest (laptop only)
  dhundh/graph.py            # loads the compact graph, nearest-node lookup (stdlib only)
  dhundh/router.py           # fastest search, gap-limited search, trade-off curve (stdlib only)
  dhundh/score.py            # longest-gap scorer for any polyline (stdlib only)
  scripts/go_no_go.py        # the go/no-go test on three real Delhi trips
  tests/test_router.py       # pytest on small hand-made graphs (no OSM)
  data/                      # generated files (see below)
```

Everything in `backend/dhundh/` uses only the Python standard library, so it can run
inside AWS Lambda on Python 3.13 without extra packages. Only `backend/prep/` uses
osmnx, geopandas and shapely.

## Setup

```bash
py -3.12 -m venv .venv
.venv/Scripts/python -m pip install -r backend/prep/requirements.txt
```

(`.venv/` is in `.gitignore`.)

## How to run

```bash
# 1. Download OSM and build the data files (about 1 minute, cached by osmnx)
.venv/Scripts/python backend/prep/prepare_area.py

# 2. Run the tests (small hand-made graphs, no OSM)
.venv/Scripts/python -m pytest backend/tests

# 3. Run the go/no-go test on the three trips; writes data/sample_trips.json
.venv/Scripts/python backend/scripts/go_no_go.py

# 4. Precompute the blind-spot rest-point suggestions (about 20 s)
.venv/Scripts/python backend/prep/suggest_rest_point.py
```

## What each file does

### `prep/prepare_area.py`
Downloads the OpenStreetMap `drive` network for the bounding box
`(77.15, 28.54, 77.29, 28.68)` (left, bottom, right, top — Karol Bagh to Lajpat Nagar
with margin), drops `motorway` / `motorway_link` edges, keeps one-way rules and the
largest strongly connected component, projects to UTM, and splits every edge longer
than 50 m into pieces of at most 50 m (travel time split in proportion to length).
It also downloads hospitals, fuel stations and pharmacies, marks reset nodes,
computes road distance to the nearest stop, and writes the files below.

### `dhundh/graph.py`
Loads `data/graph.json.gz` once and keeps it in module memory. `nearest_node(lat, lon)`
uses a grid index and raises a clear `ValueError` if the point is outside the bbox or
more than 300 m from any node.

### `dhundh/router.py`
- `fastest(s, t)` — plain Dijkstra on time. Returns the node path, time and length, or `None`.
- `gap_limited(s, t, L)` — the quickest path that never travels more than `L` metres
  without passing a reset node (label-setting search over `(time, gap)` labels with
  Pareto dominance; the gap is rounded up to the nearest 10 m when checking dominance).
  Returns `None` if no route meets the limit.
- `tradeoff(s, t)` — runs `fastest` and then `gap_limited` for
  `L` = 2000, 1500, 1200, 1000, 800, 600, 500, 400, 300 m. Each path is scored with
  `score.py`; a limit is skipped (reusing the previous path) when that path already
  meets it.

### `dhundh/score.py`
`longest_gap(polyline_latlon, stops)` scores any polyline, from our graph or from
another router, in exactly the same way: sample a point every 25 m, a point is near
a stop within 100 m of a counting stop (grid index), the start counts as near a stop,
and the longest stretch between near-stop points is reported with its start and end
coordinates and the distance to the first mapped stop ahead.

### `scripts/go_no_go.py`
Runs the three test trips, snaps the points (moving a point to the nearest main road
if it is more than 300 m from any node), prints the tables, applies the GO/NO-GO rule,
and writes `data/sample_trips.json`.

### `prep/suggest_rest_point.py`
Picks 300 simulated trips (seed 42) between graph nodes 3–6 km apart (straight line),
takes each trip's fastest path, finds the stretches over 800 m without a reset node,
and tests candidate nodes (primary, secondary or tertiary roads, not reset nodes)
within 100 m of an over-limit stretch. Writes `data/rest_points.json`.

## Data files in `backend/data/`

| File | What it is |
| --- | --- |
| `graph.json.gz` | `{"nodes": [[lat, lon, reset01, dist_to_stop_m], ...], "adj": [[[to, length_m, time_s], ...], ...], "meta": {...}}`. Node ids are list indexes; coordinates rounded to 6 decimals, metres and seconds to 1. `dist_to_stop_m` is road distance to the nearest reset node (ignoring one-way rules), `-1` if unreachable. |
| `stops.geojson` | All 452 places (hospitals, fuel, pharmacies) with a `counts` flag. |
| `roads_blindspot.geojson` | Every original (non-densified) road, grouped by OSM way, simplified to about 10 m, with `dist_m` = the largest distance to the nearest stop along it. |
| `node_road.json.gz` | Helper for `suggest_rest_point.py`: per node, `[highway, name]` of the road it lies on. |
| `sample_trips.json` | The three trips' full results: fastest route, Dhundh route (if one exists), trade-off curve, both routes' coordinates, stops along each route and the longest-gap segments. |
| `rest_points.json` | Top 2 rest-point suggestions, `trips_total`, `L` and `method`. |
| `LICENSE-DATA.md` | OpenStreetMap ODbL attribution. |

The map data comes from OpenStreetMap, © OpenStreetMap contributors, under the ODbL.

## Assumptions

### Two-wheeler speeds (km/h) by `highway` tag
`maxspeed` is ignored. If `highway` is a list, the first value is used. A `_link`
type uses the same speed as its parent.

| `highway` | Speed (km/h) |
| --- | --- |
| trunk | 40 |
| primary | 35 |
| secondary | 30 |
| tertiary | 25 |
| unclassified | 20 |
| residential | 18 |
| living_street | 10 |
| service | 12 |
| anything else | 18 |

### Distance settings
- **100 m** — a node is a reset node, and a point on a route is "near a stop", if it is
  within 100 m (straight line, projected metres) of a counting stop.
- **50 m** — every road is split into pieces of at most 50 m, so gap measurements are
  accurate to within 50 m.
- **25 m** — the scorer takes a point every 25 m along a route.
- **10 m** — the blind-spot road geometry is simplified to about 10 m.

## What counts as a place to stop

- Any **hospital**.
- A **fuel station** or **pharmacy** whose `opening_hours` is exactly `24/7`.
- Everything else is kept for display only, marked `hours_unknown` (`counts: false`),
  and never counts as a stop.
- Polygons use their centroid.

Counts for the test area: **167 hospitals, 8 24/7 fuel stations, 6 24/7 pharmacies**
(181 counting stops), plus **271 hours-unknown** places (452 places in total).

Graph: **92,776 nodes** and **137,603 directed edges** (18,633 original roads before
densifying).

## Go/no-go result

**VERDICT: NO-GO** at the trade-off limits (2 km down to 300 m).

| Trip | Fastest time | Fastest longest gap | Routes in the 2 km–300 m curve |
| --- | --- | --- | --- |
| 1. Karol Bagh → Lajpat Nagar | 27.5 min | 9,075 m | none meets any limit |
| 2. Paharganj → Lodhi Colony | 16.5 min | 8,081 m | none meets any limit |
| 3. Rajendra Place → Defence Colony | 26.1 min | 11,711 m | none meets any limit |

What this means: with the current OpenStreetMap coverage, counting stops are so
sparse that none of the three trips has a route with a longest gap under about 2.5 km.
The fastest routes already run 8–12 km without passing within 100 m of a counting stop,
and no alternative road does much better.

For context (not part of the verdict, because the limits are above the trade-off
curve): at a **3 km** limit trip 2 halves its longest gap to 2,950 m for +2.3 min and
trip 3 to 2,925 m for +5.4 min; trip 1 reaches 3,975 m (from 9,075 m) at a **4 km**
limit for +4.7 min. The trade-off works; the 800 m target is what the data cannot
support yet.

`tradeoff` time per trip: **0.5–0.9 s** (well under the 3 s target; no optimisation
was needed).

## Rest-point suggestion result

With the 800 m limit, **no single candidate stop fixes any of the 300 simulated trips**:
300 of 300 fastest routes have at least one stretch over 800 m, and 539 stretches in
total (median 2.7 km). One new stop can only split one stretch in two, so a stretch
longer than 1.6 km can never be brought under 800 m by a single stop. `rest_points.json`
therefore has an empty `suggestions` list.

## Limits

- **No live traffic** — travel time comes from fixed assumed speeds, not traffic.
- **OSM coverage gaps** — only stops mapped in OpenStreetMap count, and hospitals
  mapped as large polygons use their centroid, which can be far from the road.
- **Straight-line 100 m stop radius** — a stop counts if the route passes within 100 m
  in a straight line, regardless of whether the rider can actually pull over.
- **Simulated trips** — the 300 trips are random node pairs 3–6 km apart, not real
  delivery trips.
- **Densified gap accuracy** — gaps are measured on roads split every 50 m and routes
  sampled every 25 m, so gap numbers are accurate to a few tens of metres.
- **Polygon stops** — hospital and pharmacy polygons are represented by their centroid.
