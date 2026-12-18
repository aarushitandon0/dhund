# Task: ship session 3c: compare the routes between two points by minutes AND by places to stop (no AWS)

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end. Correctness matters more than speed. If a check fails, find the cause and fix it before moving on, and say so in the report.

This file was written from the earlier session specs, not from your current code. **If the code differs from what this file says, trust the code, adapt, and list the difference in the report.** Never loosen a check to make it pass.

## Why (the idea; do not change it)
In thick fog a rider may need to stop, and stopping at a random point on the road risks being hit from behind. Delhi Traffic Police's fog advice is to pull into a safe place such as a local business's parking lot. So a route should have as much help along the way as possible.

Between X and Y there are several paths. Dhundh compares them:
- **Case 1:** Path A is quickest but has few places to stop. Path B takes about 5 minutes more and has many.
- **Case 2:** Path A is quickest and also has the most places to stop.

Today's router finds the quickest route for each longest-gap limit. It never looks at how many places a route passes, so a route with a shorter gap can still pass fewer places. This session closes that hole and shows the comparison.

## Rules
- No git commits. Also do not use `git stash`, `git checkout`, `git restore` or `git reset`. Run `git status --short` first and save the output, so existing uncommitted work is never lost.
- Do not import or reference anything in `ref/`.
- No AWS: do not run `aws`, `sam` or any deploy, and do not call the live API. The account is under review.
- **Do not edit the existing search functions** (`fastest`, `gap_limited`, `tradeoff`, or their current names). Every existing response field keeps its exact value. You may only add: one new search function, and new response fields.
- Definition **B** stays the default. The limits stay `[3000, 2500, 2000, 1500, 1200, 1000, 800]`.
- Never print secrets. Never edit `.env`.
- Never write in UI, README or docs: "safe route", "safer", "safest", "prevents accidents", "detects fog", "first of its kind", "AI-powered". Use "mapped place to stop" and "longest gap".
- Do not touch the ride screen or add anything a rider must read while riding.
- Do not change how the landing page (`/`) looks or reads. It shares `adaptPlan` and the saved `src/data/story.json`, which is in the OLD response format, so old-format data must keep working.
- Keep the design language. Amber (`--ember`) is only for stops and coral (`--gap`) only for the longest gap; never use them as route colours.
- Every number in the report comes from a run.

# PART A: the comparison (must finish)

## Step 1: Audit (put the answers in the report)
Read `src/data/api.ts` (`adaptPlan`, `selectRoute`, `defaultSelection`), `backend/API.md`, `backend/dhundh/plan.py`, `backend/dhundh/router.py`, `backend/lambda_src/app.py` and the planner components.
1. What does each route carry today? The spec already gave every route `stops_along` (`at_m`, `name`, `kind`, `hours_confirmed`). Is it there, and how is it computed: from the route line or from the router's nodes?
2. How does the gap reset? The spec says **every node within 100 m of a counting stop is a reset node**, so one stop resets the gap over a stretch of road, not at one point. Confirm.
3. Is `longest_gap_m` the router's node-based gap? Does it include start to first reset, and last reset to end?
4. Do stop records have a stable id, lat/lon, kind, name and hours? What does `hours_confirmed` mean for a hospital: a real hours tag, or just assumed?
5. What is the selected route stored as in the UI (a limit, an index)? What rule does `defaultSelection` use? Keep that rule.
6. Which city data folders does the handler use, and what do they contain locally?

## Step 2: Run the planner without AWS
Use an existing local server if there is one. If not, write `backend/scripts/local_server.py` (standard library, test only, bound to `127.0.0.1`):
- It serves `GET /health`, `GET /cities` and `POST /plan` through the **real handler** in `backend/lambda_src/app.py`, with API Gateway v2-shaped events.
- The handler normally loads data from S3. Replace only the loading step from inside the local script, so it reads the local city folders. Do not change `app.py` for this, and make sure no boto3 call can happen.
- In AWS, API Gateway adds CORS. So this server must answer `OPTIONS` preflight itself and allow only `http://localhost:5173`.
- Start the frontend with `VITE_API_URL` set in the shell for that one command (shell variables override `.env` in Vite). Give the exact commands for both, for this machine's shell.
- If the UI says something like "Planned in X s on AWS Lambda", it must not say that for a local run. Show the AWS wording only when `/health` reports a real AWS region; otherwise show only the time.

## Step 3: Save the "before" results first
Before any backend edit, choose the test trips and save every full response to a temporary folder outside the repo.
- Trips: the 3 Delhi trips in `backend/data/trips_short.json`, the 2 Lucknow trips in `backend/data/lucknow/trips.json`, the Lucknow story trip (Hazratganj → Mahanagar), then preset pairs until there are **at least 10 different trips, at least 4 per city**, each 8 km or less in a straight line. If a trip file is missing, use presets and say so.
- The search has a time budget, so a busy laptop could change which options finish. For this test call `plan()` with a very large `time_budget_s`, both before and after.

## Step 4: Exact places on each route (new response fields)
In `plan.py`, from the router's own node path, add to the fastest route and every feasible option:
- `near_spans`: `[[from_m, to_m], ...]`, the stretches where consecutive path nodes are reset nodes. These are exactly where the gap is zero.
- `places`: the distinct places that cause those resets. For each reset node on the path, take the counting stops within 100 m of **that node**, with the same definition and the same distance method as the reset set. Each item: `id`, `name` (or null), `kind`, `hours_tagged_24_7` (true only if the data really has that tag, also for hospitals), `lat`, `lon`, `at_m` (the nearest path node), in route order.
- Merge duplicates: OpenStreetMap often has one hospital as both a point and a building. Treat two stops as one place when they have the same kind, are within 60 m of each other, and have the same name (ignoring case and spaces) or at least one has no name. Use this for `places` only; do not change the stop data or the reset sets.

Do not use one `at_m` point per stop to check the gap. The gap resets over a stretch up to about 200 m long, so that check would fail even when everything is right.

**Checks (add as tests in `backend/tests/`, and run on all Step 3 trips):**
1. Longest gap recomputed from `near_spans` (start to first span, between spans, last span to end) equals `longest_gap_m` within 1 m. Only exception: a reported gap of 50 m or less, which is a single road piece inside a span.
2. Every span has at least one stop, and every place lies within 100 m of a reset node on the path. If a rounding edge case breaks this, report it.
3. **Nothing else changed:** after removing the new fields and the two that always vary (`computed_ms`, `cold_start`), every response equals its "before" file exactly.
4. Compare `places` with the old `stops_along` on every route, and explain any difference.

## Step 5: Look for routes with more help along the way
The gap search alone cannot find "a little slower, many more places to stop". Add one new function in `router.py`, for example `near_help(s, t, weight, ...)`:
- Plain Dijkstra with the same graph, corridor and deadline style as the existing search. Edge cost = `time` if the edge ends at a reset node, else `time * (1 + weight)`. This prefers roads near mapped places, without zigzagging to collect stops.
- Run it for weights `0.5, 1, 2, 4`, with the 2 km corridor and its own total budget of 3 s, after the existing options are done. If time runs out, keep what finished and set `help_partial: true`.
- Minutes shown are always **real travel time**, never the weighted cost. Compute distance, longest gap, `near_spans`, `places`, geometry and the other route fields with the same code as the other routes.
- Return them in a new top-level list `help_routes`, never inside `options`. Keep a route only if:
  - it is at most 8 minutes slower than the fastest route,
  - it is not the same node path as another route,
  - it has **more places than every returned route that is as quick or quicker**.
- Keep at most 2: the ones with the most places, and on a tie the quicker one. An empty list is a correct result.
- Tests on small hand-made graphs: it finds a slightly slower street with more places; it returns nothing when the fastest route already has the most; a past deadline stops it cleanly; `options` is identical with and without it.

Document all new fields in `backend/API.md` and say older deployments do not have them.

## Step 6: The comparison in the planner
**Which paths:** the fastest route, every feasible option and every help route, with exact duplicates merged (same node path; if the client only has geometry, the same coordinate list). Sort by minutes, then smaller gap; the fastest route is always first. Label them **Path A, Path B, Path C, ...**.

**Each row shows:**
- letter, minutes, and `fastest` or `+N min`
- `Longest gap 1.2 km`
- `7 mapped places to stop`
- a small breakdown by kind, leaving out zeros: `2 hospitals · 4 fuel stations · 1 pharmacy`, then `hours confirmed 24/7: 1 of 7`, counted only from `hours_tagged_24_7`
- small tags where true: `most places to stop`, `smallest gap`, `default`. On a tie, tag the quickest path.

**One line above the list, computed from the data:**
- If Path A holds both `most places to stop` and `smallest gap`: `Here the fastest route also has the most mapped places to stop and the smallest longest gap.`
- Otherwise describe the path that has both more places and a smaller gap than A for the fewest extra minutes: `Path B: +5 min, 4 more places to stop, longest gap 2.8 km → 1.2 km.` If no path beats A on both, show no line.
- If there is only one path: `At the limits Dhundh tried, it found no better trade than the fastest route.`

**Under the list:** `The best routes Dhundh found at the limits it tried, within its search area.` If `partial` or `help_partial` is true, add: `The search was cut short, so there may be others.` Then the existing definition note and: `A place counts if it is within 100 m of the road in a straight line. Its entrance and opening hours are not checked.`

**Chart:** small, existing style. x = minutes, y = longest gap, one lettered point per path, with the number of places in the tooltip. Desktop: chart above the list. 390 px: list first, chart below.

**Map:** the selected path is the thick sky line, Path A is the thin dashed mist line, and the others are faint mist lines with their letter. Highlight the selected path's `places`.

**Selection:** one shared "selected path" drives the rows, chart, slider, map, customer arrival time and Start ride.
- Moving the slider selects the path that meets that limit. Choosing a path that comes from a limit moves the slider to the tightest limit giving that path.
- A help route has no limit. When it is selected, the slider shows no active limit and its label says `Path C · chosen for more places to stop`. The slider must not jump back or change the selection by itself.
- Rows and chart points work by click, Tab, Enter and Space, with a visible focus ring and a correct selected state for screen readers.

**Old-format data** (no `places`): use the length of `stops_along`, show it as `~7`, and hide the breakdown, the `most places` tag and the top line.

## Step 7: Does it really show the idea?
Write `backend/scripts/compare_cases.py`. For each city, take the preset pairs of 1.5 to 8 km straight line, at most 40 per city, chosen with a fixed random seed. Count and report:
- **Case 1:** some path has more places AND a smaller longest gap than A, for at most 6 extra minutes.
- **Case 2:** Path A has both the most places and the smallest gap (ties count for A).
- **Neither:** a mixed trade, or it costs more than 6 minutes.
- How often a help route was kept, with its median extra minutes and extra places.

Name the two clearest trips for Case 1 and for Case 2, with every path's minutes, gap and places. Report the counts as they are. Do not tune weights, limits or rules to make them look better.

## Step 8: Verify Part A
- A table of all Step 3 trips: each path's minutes, longest gap, places and breakdown, plus merged duplicates.
- Among the fastest route and the options, no path is both slower and has a longer gap than another. Report any counterexample.
- Pick 3 routes and list their places by name and coordinates, so the user can check them on a map.
- Response time with normal budgets, before and after, for the longest Delhi trips. State the worst case: API Gateway stops at about 29 s and Lambda may be slower than this laptop.
- Browser: slider, rows and chart stay in sync; a help route can be selected; arrival time updates; Start ride works on a limit path and on a help route; slider p95 frame time stays near 17 ms.
- `/` looks the same as before. 0 console errors on `/` and `/app`. `npm run build` has no warnings. `pytest backend/tests` passes.
- Screenshots at 1440 and 390 px in `docs/screens/compare/`: the Lucknow story trip, the best Case 1 trip, the best Case 2 trip (if one exists).
- Add two sentences to the README's "What it does" section about comparing paths by minutes, longest gap and mapped places to stop. Change no other README text.

# PART B: measure parking areas (only after Part A passes; at most 30 minutes)

The police advice names a parking lot, but our data has only hospitals, fuel stations and pharmacies. Measure whether adding parking helps. **Data and report only: no UI change, no default change, no change to existing data files.**

1. Use the same OpenStreetMap method, bounding boxes, tiles and cache as the existing prep scripts to download `amenity=parking` and `amenity=motorcycle_parking` for whole Delhi and whole Lucknow. Retry a failed tile once, then report it. If the download does not work, say so and finish; Part A still counts.
2. Leave out:
   - `access` = `no`, `private`, `permit`, `residents`, `employees`, `staff` or `delivery`
   - `parking` = `lane`, `street_side`, `on_kerb`, `half_on_kerb` or `shoulder`, because these are on or beside the road
3. Per city, report how many are left, how many have a name, and how many are `access=yes`, `customers`, or untagged. Untagged means **access not confirmed**, not public.
4. With the existing reset-set code (100 m), build two experimental sets in a new `experiments/` folder inside each city folder:
   - **P** = B plus parking
   - **O** = hospitals + fuel stations (same hours rule as B) + parking, no pharmacies, because a pharmacy often has no off-road space
5. Run the Step 3 trips and the Step 7 case counts with B, P and O. Report: longest gap of the fastest route, number of paths, places per path, Case 1 and Case 2 counts, and slowest response.
6. Give a short honest reading: does parking make the comparison stronger, or so dense that every route looks the same? Do not switch anything. The user decides.

# Finish
Short report, in this order:
1. Anything in the code that differed from this file, and what you did.
2. Audit answers, and the exact commands to run it locally.
3. Check results with numbers: gap check, nothing-else-changed check, tests.
4. The Step 7 counts and the clearest trips. **Say plainly whether the app now shows Case 1 and Case 2 on real data.**
5. The trip table, response times and screenshots path.
6. Part B tables and reading.
7. Limits, including: straight-line 100 m can count a place across a divider or under a flyover, and OpenStreetMap may be missing places.
8. State that the live API does not have the new fields until the user redeploys. After checking it against `backend/DEPLOY.md`, print this command and do NOT run it:
   `sam deploy --template-file backend/template.yaml --stack-name dhundh --region ap-southeast-2 --resolve-s3 --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset --parameter-overrides ExtraOrigin=http://localhost:4173`
   Remind her that it works only once AWS reopens the account, and that the Amplify address replaces the `ExtraOrigin` value once the site is deployed.
9. `git status --short` now, compared with the start.

No commits, no AWS.