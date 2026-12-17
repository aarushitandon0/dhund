# Task: backend session 1c — whole-city Delhi and Lucknow (time-box: 90 minutes)

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end.

This runs after sessions 1 and 1b. It does not replace any existing data file.

## Rules
- Do NOT make any git commits.
- Do NOT touch the frontend. Do NOT import or reference anything in `ref/`.
- `backend/dhundh/` stays stdlib-only (`heapq, math, json, gzip, bisect` and similar). Only `backend/prep/` and `backend/scripts/` may use osmnx, matplotlib and so on.
- Do NOT overwrite the existing central-Delhi or Lucknow-box data. Write new data to `backend/data/delhi_full/` and `backend/data/lucknow_full/`.
- Everything in the report must come from a run. Never write a number you did not measure.
- Never use the words "safe route", "safer" or "detects fog" in any file you write.

## Decisions from session 1b (apply them)
- The default definition of a place to stop is now **B**: every hospital, plus every fuel station or pharmacy that is not tagged with hours that rule out early morning (hours unknown or 24/7). Its label everywhere is: **"mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)"**.
- Keep **A** (strict: hospital, or fuel/pharmacy tagged `24/7`) as a second, stricter set. Keep **C** only if cheap. Save reset sets as `reset_B.json` (default), `reset_A.json`, and optionally `reset_C.json`.
- The gap limits we now use are `[3000, 2500, 2000, 1500, 1200, 1000, 800]` metres. The 800 m limit is expected to be infeasible on many trips; that is fine and must be reported, not hidden.
- Cities: Delhi (whole city) and Lucknow (whole city).

## Step 0 — Fix the gap scorer
In session 1b the 25 m scorer missed a stop whose 100 m window along the route was shorter than 25 m, which made one reported gap larger than the router's own gap.
- Change `dhundh/score.py` so that the gap of a route is computed consistently with the router: sample the polyline every 10 m, treat a sample as near a stop if it is within 100 m of any stop, and compute the longest run of samples with no stop (plus the start/end runs). Keep the function names and signatures.
- Add tests: a route that grazes a stop circle for less than 25 m is counted as passing the stop; scoring a router route gives a longest gap within 20 m of the router's own value for 20 random trips.
- Re-run all tests. Existing tests must still pass.

## Step 1 — Whole-city data
For each city:
- Delhi: whole National Capital Territory, bounding box `(76.84, 28.40, 77.35, 28.88)`.
- Lucknow: whole city, bounding box `(80.82, 26.74, 81.08, 26.98)`. Adjust once if the graph is clearly outside the city, and say what you changed.
Use `prepare_area.py --area --bbox` (already supports it). Download in tiles (Delhi 2 × 2, Lucknow 1 × 2) with a small overlap and osmnx caching, then merge and drop duplicate nodes and edges. Retry a failed tile once, then report it. Same network settings as before (drive network, no motorways, two-wheeler speeds, 50 m densifying).
Print for each city: nodes, edges, roads before densifying, download time per tile, total prep time.

## Step 2 — Stops and reset sets
Same extraction for each whole city. Print counts: hospitals, 24/7 fuel, 24/7 pharmacies, hours-unknown fuel, hours-unknown pharmacies, total stops under A and under B, reset nodes under A and B, and stops per km² for both. Write `graph.json.gz`, `stops.geojson`, `node_road.json.gz`, `reset_A.json`, `reset_B.json` to each city's folder. Print every file size.

## Step 3 — Loading cost (what Lambda will feel)
With the standard library only, measure for each city's graph and for the old central-Delhi graph: time to read and parse into the router's structure (3 runs), and peak memory afterwards (say which method). State plainly whether the whole-city Delhi graph fits comfortably in a 1024 MB Lambda and whether the cold load is under 5 s.

## Step 4 — Router speed, with a corridor option
Add an optional `corridor_km` argument to `dhundh/router.py` without changing default behaviour:
- When given, only expand nodes `n` with `dist(origin, n) + dist(n, destination) <= dist(origin, destination) + 2 * corridor_km` (straight-line metres).
- If no feasible route is found, retry once with the corridor doubled, then with none; record which was used.
- Tests: with a huge corridor the result equals the no-corridor result; with a small corridor the result is never better than the no-corridor result and still respects the gap limit.
Then time `fastest` and `tradeoff` (limits above, using reset set B) on:
- Delhi: the three short trips in `backend/data/trips_short.json`, plus three cross-city trips of about 15–25 km (north to south, east to west, across the centre; check the straight-line distance in code),
- Lucknow: the two trips in `backend/data/lucknow/trips.json`, plus one cross-city trip of 10–15 km.
Run each with `corridor_km = 2` and with no corridor. Print a table: city, trip, straight km, fastest min, fastest longest gap (new scorer), tradeoff time with corridor, tradeoff time without, same answer or not.
State whether `tradeoff` stays under 5 s with the corridor, and the longest time seen.

## Step 5 — Blind-spot map at city scale
For each city, build the blind-spot roads (whole OSM ways, 5-decimal coordinates, simplify about 10 m), coloured by distance to the nearest counting stop under definition B, and split into tiles: Delhi 4 × 4, Lucknow 2 × 2, under `<city>/blindspot/` with an `index.json` of tile bounds and file names. Print each tile's size, the total, and the largest tile. Aim for no tile above about 1.5 MB gzipped; split or simplify further if needed and say what you did.
Write `blindspot_summary.json` per city: share of road length within 300 / 800 / 1500 / 3000 m of a counting stop, and the 10 longest roads with no counting stop within 3 km (name, length, lat/lon of the middle). Computed, never estimated.

## Step 6 — Rest-point check (report only)
For Delhi under B at limit 1500 m, on 300 simulated trips of 3–5 km (seed 42), report how many trips are over the limit, the best candidate, and the share of trips it fixes. Do not build a feature from it.

## Step 7 — Pictures
Make `city_overview.png` for each city (dark background, faint roads, counting stops amber, roads farther than 1500 m from a stop in red). They are for us to look at, not for the website.

## Step 8 — Tests
`pytest backend/tests` must pass, including the new scorer and corridor tests.

## Finish
Report (short, tables are fine):
1. Graph sizes and prep times for Delhi and Lucknow, whole city.
2. Stop counts and stops per km² per city, A vs B.
3. Cold-load time and peak memory per city. Does whole-city Delhi fit in a 1024 MB Lambda? Yes or no.
4. The router timing table, and any case where the corridor changed the answer.
5. Blind-spot tile sizes and summary numbers per city.
6. The rest-point result.
7. Your honest read, one paragraph: is whole-city Delhi and Lucknow practical on Lambda, what memory setting you would use, which gap limit the real data supports (smallest limit at which most short trips are feasible), and what you would cut if time runs short.
8. Anything that failed, was skipped or deviated from this file.
Do not make the go/no-go decision. That is made after the report.