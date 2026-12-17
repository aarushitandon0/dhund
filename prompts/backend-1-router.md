# Task: Dhundh backend, session 1 — map data, router and the go/no-go test

Read `prompts/frontend.md` first for the product and the wording rules. This session builds the core engine and runs it on your laptop. Nothing goes to AWS yet. AWS comes in session 2.

## The whole backend (for context; build only Part A–E below)

```
Laptop (once)                     AWS (session 2)                   Browser
prep script ──► data files ──► S3 bucket ──► Lambda (router) ──► API Gateway ──► frontend
(OpenStreetMap)                                (pure Python)        (HTTP API)      (Amplify)
```

- **Session 1 (this one):** prepare the map data, build the router, run the go/no-go test, and precompute the blind-spot map.
- **Session 2:** S3, Lambda and API Gateway through AWS SAM, and the frontend switched from sample data to the live API.
- **Session 3:** the Amazon Location map key, the fastest-route check with Amazon Location Routes, and deploying on Amplify.

## Folder layout

Create this inside the repo:

```
backend/
  prep/prepare_area.py      # runs on the laptop: downloads OSM, builds data files
  prep/requirements.txt     # osmnx and friends (laptop only)
  dhundh/graph.py           # loads the compact graph, nearest-node lookup
  dhundh/router.py          # fastest search, gap-limited search, trade-off curve
  dhundh/score.py           # longest-gap scorer for any polyline
  dhundh/__init__.py
  scripts/go_no_go.py       # the test you run today
  tests/test_router.py      # pytest, small hand-made graphs
  data/                     # generated files (see below)
  README.md
```

**Hard rule:** everything in `backend/dhundh/` must use only the Python standard library (`heapq`, `math`, `json`, `gzip`, `bisect`). It will run inside AWS Lambda on Python 3.13 with no extra packages. Only `backend/prep/` may use osmnx, geopandas and similar.

Use a virtual environment: `python -m venv .venv`, then `pip install -r backend/prep/requirements.txt` (osmnx 2.x and pytest). Add `.venv/` to `.gitignore`.

## Part A: prepare the area (`prep/prepare_area.py`)

### Area
- Bounding box, in osmnx 2.x order `(left, bottom, right, top)`: `(77.15, 28.54, 77.29, 28.68)`. This covers Karol Bagh to Lajpat Nagar with margin. Keep it as one constant at the top of the file.
- Use `ox.settings.use_cache = True`.

### Roads
- `G = ox.graph_from_bbox(bbox, network_type="drive", simplify=True)`. Check the installed osmnx version's signature before calling.
- Remove edges with `highway` = `motorway` or `motorway_link`.
- Keep one-way rules. Keep only the largest strongly connected component.
- **Two-wheeler speeds** (km/h), from the edge's `highway` tag (if a list, take the first): trunk 40, primary 35, secondary 30, tertiary 25, unclassified 20, residential 18, living_street 10, service 12, every `_link` type the same as its parent, anything else 18. Ignore `maxspeed`. Write this table at the top of the file and in the README, labelled as an assumption.
- **Densify:** project the graph to UTM with `ox.project_graph`. Split every edge longer than 50 m into pieces of at most 50 m along its geometry (or a straight line if it has none), adding intermediate nodes. Split travel time in proportion to length. This makes every gap measurement accurate to within 50 m.

### Places to stop
- `ox.features_from_bbox(bbox, tags={"amenity": ["hospital", "fuel", "pharmacy"]})`. For polygons, use the centroid.
- A stop **counts** if it is a hospital, or a fuel station or pharmacy whose `opening_hours` is exactly `24/7`.
- Keep the others too, marked `hours_unknown`, for display only. They never count as stops.
- Save each stop with its id, name (or "Unnamed"), type, lat, lon and `counts` (true or false).
- **Print the counts:** hospitals, 24/7 fuel, 24/7 pharmacies, and hours-unknown places.

### Reset nodes
A node is a **reset node** if it lies within 100 m (straight line, projected metres) of any counting stop. Use a simple grid bucket index, not a loop over all pairs.

### Distance to the nearest stop (for the blind-spot map)
Run a multi-source Dijkstra by road length from all reset nodes, ignoring one-way rules. Every node gets its road distance to the nearest stop.

### Output files in `backend/data/`
- `graph.json.gz`: a compact graph, `{"nodes": [[lat, lon, reset01, dist_to_stop_m], ...], "adj": [[[to, length_m, time_s], ...], ...]}`, with node ids as list indexes and numbers rounded (coordinates to 6 decimals, metres and seconds to 1). Also `"meta"` with the bbox, speed table, creation date and an ODbL note.
- `stops.geojson`: all places, with their `counts` flag.
- `roads_blindspot.geojson`: every original (non-densified) road as a LineString with `dist_m` = the largest distance to the nearest stop along it. Simplify geometry to about 10 m, so the file stays under about 5 MB.
- Print the file sizes and the node and edge counts.

Add a `backend/data/LICENSE-DATA.md` saying the data comes from OpenStreetMap, © OpenStreetMap contributors, under the ODbL.

## Part B: the router (`dhundh/`)

### `graph.py`
- Load `graph.json.gz` once and keep it in module memory.
- `nearest_node(lat, lon)`: use a grid index. Raise a clear error if the point is outside the bbox or over 300 m from any node.

### `router.py`

**`fastest(s, t)`:** plain Dijkstra on time. It returns the node path, time and length, or `None`.

**`gap_limited(s, t, L)`:** the quickest path that never travels more than `L` metres without passing a reset node. Use this label-setting search exactly:

```
labels at a node: (time, gap)  where gap = metres since the last reset node
start: (0, 0) at s           # the pickup counts as a place to start from
heap ordered by (time, gap)
settled[v] = list of non-dominated (time, gap) already popped at v

pop (tm, g, v):
    if any (t2, g2) in settled[v] with t2 <= tm and g2 <= g: skip
    add (tm, g) to settled[v]
    if v == t: rebuild path from parents and return
    for each edge (v -> w, length, time):
        ng = g + length
        if ng > L: skip                  # the stretch before reaching w is too long
        if reset[w]: ng = 0
        nt = tm + time
        if dominated by settled[w]: skip
        push (nt, ng, w) with parent pointer
return None                               # no route meets the limit
```

- Round `gap` up to the nearest 10 m when checking dominance, to keep labels from exploding.
- Store parent pointers in a flat list of label records, not in tuples copied along.
- Pareto pruning is safe here because the heap pops by time first, so the first time `t` is popped is the quickest valid path.

**`tradeoff(s, t)`:** run `fastest` and then `gap_limited` for `L` in `[2000, 1500, 1200, 1000, 800, 600, 500, 400, 300]`. Score every path with `score.py` and return a list of `{limit, time_s, length_m, longest_gap_m, feasible}`. Skip a limit if the previous path already meets it, reusing that path.

### `score.py`
`longest_gap(polyline_latlon, stops)` works on any polyline, from our graph or from another router:
1. Walk along the polyline and take a point every 25 m.
2. A point is "near a stop" if it is within 100 m of a counting stop (grid index).
3. The start counts as near a stop.
4. Return the longest stretch between near-stop points, where it starts and ends (as indexes and coordinates), and the distance from the start to the first stop ahead ("next mapped stop").

Use `score.py` for **both** routes when reporting, so they are measured in exactly the same way.

### Speed
Load once, reuse. Report the time for one `tradeoff` call on the go/no-go trips. It must be under 3 s on the laptop. If it is slower, profile first. Then try integer arrays, fewer limits, or a narrower bbox, and report what you changed.

## Part C: tests (`tests/test_router.py`, pytest)

On small hand-made graphs (no OSM), prove that:
1. `gap_limited` never returns a path with a stretch over `L`.
2. It returns the quickest such path, not just any (build a case where a slower detour is needed and a slower-still one exists).
3. It returns `None` when no path meets the limit.
4. With a very large `L`, it gives the same time as `fastest`.
5. `longest_gap` gives the right number on a straight line with stops at known positions.

All tests must pass.

## Part D: the go/no-go test (`scripts/go_no_go.py`)

Use these three trips (pickup → drop, as lat, lon):
1. Karol Bagh (28.6514, 77.1907) → Lajpat Nagar (28.5677, 77.2433)
2. Paharganj (28.6448, 77.2167) → Lodhi Colony (28.5866, 77.2187)
3. Rajendra Place (28.6425, 77.1780) → Defence Colony (28.5733, 77.2310)

If a point snaps more than 300 m away, move it to the nearest main road inside the bbox, and print the change.

For each trip, print a table: fastest time, fastest longest gap, and for each limit the time, extra minutes and longest gap.

**Rule:** the result is **GO** if at least one trip has a route whose longest gap is about half the fastest's or less, for at most 6 extra minutes. Otherwise it is **NO-GO**. Print the verdict and the reason.

Also write `backend/data/sample_trips.json` with the three trips' full results, including both routes' coordinates, stops along each route, longest-gap segments, and the trade-off curve. Session 2 will switch the frontend to the live API, but this file means the frontend can already show real numbers.

## Part E: blind-spot suggestion (precomputed, in `prep/`)

Add `prep/suggest_rest_point.py`:
1. With a fixed random seed, pick 300 trips between graph nodes 3–6 km apart (straight line).
2. Compute each trip's fastest path and its longest-gap stretches with `L = 800`.
3. The candidates are nodes on `primary`, `secondary` or `tertiary` roads that are not reset nodes.
4. A candidate "fixes" a trip if adding a stop there makes the trip's fastest path meet 800 m. Only test candidates within 100 m of some over-limit stretch, using a node-to-trips index. It must run in under 5 minutes.
5. Pick the candidate that fixes the most trips. Then pick a second the same way, with the first added.
6. Save `backend/data/rest_points.json` with the top 2 suggestions (lat, lon, nearest road name, trips fixed), plus `trips_total`, `L` and a `method` string: "300 simulated trips, fastest routes, 800 m limit".

## README (`backend/README.md`)
Explain in plain words:
- What each file does and how to run each script
- The speed table and the 100 m, 50 m and 25 m settings, as assumptions
- What counts as a place to stop
- What the go/no-go result was
- The limits: no live traffic, OSM coverage gaps, straight-line 100 m stop radius, simulated trips

## Final report (only when everything is done)
- The stop counts, and the node and edge counts
- The go/no-go table and verdict, with one line on what it means
- The `tradeoff` time per trip
- The test results
- The top rest-point suggestion
- Anything you could not do, or any setting you changed and why

Do not touch the frontend in this session. Do not make any git commits. Never import or reference files in `ref/`.