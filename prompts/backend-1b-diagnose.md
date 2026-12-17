# Task: backend session 1b — diagnose the NO-GO (time-box: 45 minutes)

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end.

## Rules
- Do NOT make any git commits.
- Do NOT touch the frontend. Do NOT import or reference anything in `ref/`.
- `backend/dhundh/` stays stdlib-only. Only `backend/prep/` and new scripts under `backend/scripts/` may use extra libraries (matplotlib is allowed for the picture, install it in the existing venv).
- Do NOT change the default definition of a counting stop in `prepare_area.py` or in the saved data files. The new definitions below are experiments, run in separate scripts and output to separate files.
- Never print or save a made-up number. Everything in the report must come from a run.

## Background
Session 1 result: 181 counting stops (167 hospitals, 8 24/7 fuel, 6 24/7 pharmacies), 271 places with unknown hours, and every fastest route has a longest gap of 8–12 km. The three trips turned out to be 8–13 km, not 3–5 km. Verdict was NO-GO, but the curve stopped at 2 km, and at a 3 km limit two trips already roughly halved their gap. We need to know whether the gaps are real or a data/code problem.

## Step 1 — Sanity-check the gap code
For each of the three existing trips, for the fastest route only, print a table:
`order · cumulative metres · node id · lat,lon · is reset node · distance since last reset`
showing every reset node on the route and the largest gap with its start and end coordinates.
Then confirm by hand-check on the largest gap: write the start/end lat,lon and the straight-line distance between them. State whether that distance is at least as large as the reported gap. If anything looks wrong (for example, the origin node being treated as a gap start when a stop is right beside it, or a hospital point not snapping to the road), say exactly what and fix it only if it is a clear bug. Re-run the tests after any fix.

## Step 2 — Map picture
Make `backend/data/debug_trip_map.png` (matplotlib, dark background, no tiles needed):
- all counting stops as amber dots, hours-unknown places as grey dots,
- the three existing fastest routes as lines, with their largest gap section in red,
- reset nodes on the routes as bright dots.
Also write the counts: how many stops of each type lie within 100 m, 200 m and 300 m of each route.

## Step 3 — Three correct trips
Create three new trips whose STRAIGHT-LINE distance is 3–5 km and whose fastest road route is at most 7 km. Start from these pairs and check the distances in code before using them:
1. Karol Bagh (28.6514, 77.1907) → Connaught Place (28.6315, 77.2167)
2. Paharganj (28.6448, 77.2167) → India Gate (28.6129, 77.2295)
3. Lajpat Nagar (28.5677, 77.2433) → Hauz Khas (28.5494, 77.2001)
If a pair misses the distance rule, replace it with a nearby pair that fits and say which. Save them as `backend/data/trips_short.json`.

## Step 4 — Three definitions of "a place to stop" (experiment only)
Build the reset-node set three ways, each saved to its own file in `backend/data/experiments/`:
- **A (strict, current):** hospital, or fuel/pharmacy with `opening_hours == "24/7"`.
- **B (open-unless-closed):** A plus any fuel station or pharmacy whose hours are unknown (not tagged with limited hours that rule out early morning). Label: "mapped fuel station or pharmacy, hours not confirmed".
- **C (fuel and hospital only, any hours):** every hospital and every fuel station, ignoring pharmacies.
For each definition print: number of counting stops, number of reset nodes.

## Step 5 — Re-run go/no-go on the short trips
For each of A, B, C and each of the three new trips, run `fastest` and then `tradeoff` with limits `[4000, 3000, 2000, 1500, 1000, 800, 600, 500]`. Print one table per definition:
`trip · fastest min · fastest longest gap · for each limit: feasible? extra minutes · longest gap`
Apply the same rule as before (a pair passes if its longest gap is at most 0.55× the fastest's, within 6 extra minutes), and print which definition and trip passes at which limit. Also print, per definition, the smallest limit at which at least one trip is feasible.

## Step 6 — Blind-spot suggestion under B
Re-run the rest-point suggestion with definition B and limit 1500 m, on the same 300 simulated trips but cut to trips of 3–5 km straight-line. Report whether it finds a useful suggestion and what share of trips it would fix. If it finds none, say so.

## Step 7 — Second city (Lucknow), counts and two trips only
Goal: see whether a second fog-affected city is viable, without building the whole pipeline twice.
- Make `prepare_area.py` take an area name and bounding box as arguments (keep Delhi as the default, unchanged output). Write the new area's files under `backend/data/lucknow/` with the same file names and the same strict definition A.
- Start with bounding box `(80.90, 26.80, 81.02, 26.90)` (left, bottom, right, top). If the graph is clearly empty or tiny, say so and adjust once.
- Print the same counts as Delhi: hospitals, 24/7 fuel, 24/7 pharmacies, hours-unknown places, nodes, edges, reset nodes.
- Pick two trips with straight-line distance 3–5 km, for example starting at Hazratganj (26.8467, 80.9462) and ending near Gomti Nagar or Charbagh; check the distances in code.
- Run `fastest` and `tradeoff` (same limits as Step 5) under definitions A, B and C, and print the same table.
- Do not build the blind-spot GeoJSON or the rest-point suggestion for Lucknow. Time-box this step to 15 minutes; if the OSM download fails or takes too long, say so and stop.
- In the report, say whether Lucknow has more or fewer counting stops per square kilometre than Delhi, and whether its trips pass the rule.

## Finish
Report (short, tables are fine):
1. Was there a bug in the gap code? Yes or no, with the evidence.
2. The map image path and the stop counts within 100/200/300 m of the routes.
3. The three new trips with their real road distances.
4. The go/no-go tables for A, B, C.
5. The rest-point result under B.
6. Your honest one-paragraph read: is the data too sparse for a compelling demo, and at what limit does the story start to work?
Do not pick the verdict yourself beyond item 6; the decision is made after the report.