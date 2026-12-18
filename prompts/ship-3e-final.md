# Task: ship session 3e (final): AWS SAM locally, routes that survive one closed place, the delivery-app rule, a spoken briefing

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end. Correctness matters more than speed. **If the code differs from this file, trust the code, adapt, and list the difference.** Never loosen a check to make it pass.

Do the parts in order: A, B, C, D. Finish and verify each one before the next. If time runs out, drop D first, then C3. Never leave a half-built part in the app. This is the last feature session: add nothing that is not written here.

## Why
- **A:** the AWS account is under review. The hackathon accepts local builds that use an AWS open-source tool, and lists SAM CLI. So Dhundh must run on `sam local`.
- **B:** our biggest weakness is that opening hours are mostly not confirmed. One closed pharmacy can break a planned route. So Dhundh should measure this, and find routes that still work if any one place turns out to be closed.
- **C:** a rider will not compare paths at 6 AM. The delivery app sets one rule and gets one route.
- **D:** the rider should hear the plan before leaving, and read nothing while riding.

## Rules
- No git commits. Do not use `git stash`, `git checkout`, `git restore` or `git reset`. Run `git status --short` first and save it.
- Do not import or reference anything in `ref/`. Never print secrets. Never edit `.env`.
- The AWS account is blocked: never run `sam deploy`, `sam sync`, `sam package`, any `aws` command or an upload script. Allowed: `sam build` and `sam local ...`.
- Do not edit the existing search functions, weights, limits, `defaultSelection` or data files. New searches are new functions. Every existing response field keeps its exact value.
- Do not touch the landing page or the ride screen.
- Never write in UI, README or docs: "safe route", "safer", "safest", "prevents accidents", "detects fog", "first of its kind", "AI-powered", "guaranteed". Do not name a real delivery company in the app.
- Every number comes from a run.

# PART A: run on AWS SAM locally (must finish)
1. Check `docker version` (Docker must be running) and `sam --version`. If Docker is missing or not running, do not install it. Say so at the top of the report with the exact step the user needs, use the existing local server, and continue with B.
2. The handler loads city data from S3. Add one optional variable, `DHUNDH_LOCAL_DATA_DIR`. If set, read the same file names from that folder and make no S3 call. If not set, behaviour is exactly as now. Test both.
3. Add `backend/template.local.yaml`: the same handler, runtime, memory, timeout and proxy route as the real template, with that variable and no bucket. Do not change the real template.
4. Add a script that fills a git-ignored build folder with the handler code and the needed city files, including set P. `sam local` mounts the function's code folder into the container, so the data must be inside it.
5. Run `sam build`, then `sam local start-api --warm-containers EAGER` on a free port. If Delhi runs out of memory, report what Docker allows and what is needed.
6. Test an `OPTIONS` preflight and a `POST /plan` from the browser. If the local gateway does not answer CORS correctly, add a development-only Vite proxy. Do not weaken CORS in the real template.
7. Honest label: `sam local` sets `AWS_SAM_LOCAL=true`, and its region variable can look like a real region. When it is set, `/health` returns `"runtime": "sam-local"` and the planner shows `Planned in X s · AWS Lambda, run locally with AWS SAM`.
8. Verify through SAM: `/health`, `/cities`, `/plan` for both cities, `/plan` with `P`, `/conditions`. On the 10 test trips the answers equal the existing local server's, ignoring timing and cold-start fields. Report first-call and warm times per city.
9. Write `docs/RUN_LOCAL_AWS.md`: exact PowerShell commands from a fresh clone, and how to stop it. Follow it once yourself.

Repeat step 8 at the very end, after B, C and D.

# PART B: what if one place is closed? (must finish)

The same question is asked for electric cars when a charger may be unavailable. Our base problem is also known in research: the weight-constrained shortest path problem with replenishment (Smith, Boland and Waterer, Computers & Operations Research, 2012). Cite that paper in the README as related work. Do not claim that we invented the problem.

## B1: Measure it on every path
**Backup gap** of a path = the worst longest gap over every case where exactly one of its places is closed.
- A "place" is the merged place from 3c (same kind, within 60 m, same or missing name), because one hospital mapped twice closes once. Make the merge give the same groups for the whole city, independent of the route. If that would change any existing `places` list, keep the old lists unchanged and report it.
- For each reset node, find which places are within 100 m. A reset node near two places still works when one closes. If a rounding edge case leaves a reset node with no place, give it its nearest stop.
- Add to every returned route: `backup_gap_m`, `backup_worst_place_id`, and `place_spans` (for each place id, the `[from_m, to_m]` stretches where the path is within reach of it).
- Use the same start, end and arrival rules as `longest_gap_m`.

## B2: Find routes that survive it
Add a new function in `router.py`: the quickest path that stays within limit `L` **even if any one place is closed**. Planning first and checking afterwards is not enough; the search itself must enforce it.

State per label: `(time, g1, p, g2)`
- `g1` = metres since the last place
- `p` = that place, or `None` if the last reset node had two or more places
- `g2` = metres since the last place other than `p`

```python
def step(g1, p, g2, length, places):        # places = place ids near the new node
    g1 += length; g2 += length
    if not places:        return g1, p, g2
    if len(places) >= 2:  return 0, None, 0
    q = places[0]
    if q == p:            return 0, p, g2   # same place again: the backup distance keeps growing
    return 0, q, g1                         # new place: the backup is whatever came before it

# Start: (0, None, 0). Only take an edge if g2 + length <= L (checked on arrival, before any reset).

def dominates(a, b):      # a, b = (g1, p, g2) at the same node; a was popped earlier, so a is not slower
    return a[2] <= b[0] or (a[1] == b[1] and a[0] <= b[0] and a[2] <= b[2])
```

This logic was checked outside the repo: on 4,000 small random graphs it agreed every time with a separate search that tracks every possible closed place on its own. Do not simplify the dominance rule.

- Run it after the existing searches, with the same 2 km then 4 km corridor, the same deadline style, and its own 6 s total budget. Try the limits from large to small; once one has no route, the smaller ones have none either. If time runs out, keep what finished and set `backup_partial: true`.
- Return a new top-level list `backup_routes`, with the same fields as other routes plus `limit_m`. Keep a route only if it is at most 8 minutes slower than the fastest, is not the same path as another route, and its backup gap is at least 25% shorter than that of every path as quick or quicker. Keep at most 2, with the shortest backup gaps. An empty list is a correct result.

## B3: Checks (as tests, and on the 10 trips)
1. Repeat the comparison in the repo: at least 500 small random graphs, against a brute-force search that keeps a separate distance for "nothing closed" and for each closed place.
2. For every backup route, remove each of its places one by one, recompute the gap from scratch, and confirm it stays within `limit_m`.
3. For every route, `backup_gap_m >= longest_gap_m`, and recomputing it from `place_spans` agrees within 1 m (except inside one 50 m piece).
4. With a huge limit the result takes the same time as the fastest route. A past deadline stops it cleanly.
5. Without the new fields, old responses are identical to before.
6. Report the response time before and after for both cities, median and worst.

## B4: Show it
- **Rows:** add `If any one place is closed: 2.9 km` under the longest gap. Backup routes join the list as normal paths with a tag that always includes their limit, for example `holds 2.0 km if one place is closed`. Use the existing shared selection, and treat them like help routes on the slider.
- **Try it:** in the selected path's list of places, each has a small button `Pretend it's closed`, one at a time, with `Undo`. The place turns grey on the map, and the longest gap and its red stretch update at once, calculated in the browser from `place_spans`. Add one button, `Close the most important one`, which uses `backup_worst_place_id`. It is only a preview: it changes no plan or ranking, and it resets when the path or trip changes.
- Helper line: `This checks one closed place at a time, not several.`
- With old-format data, hide all of this.

# PART C: the delivery-app rule

## C1: One rule in, one route out
Add an **optional** field to `POST /plan`: `max_extra_minutes` (0 to 15; anything else is the usual 400 error). When present, add `recommended`:
- Look at all returned paths, including help and backup routes. Keep those within the allowed extra minutes and with at least as many separate spots as the fastest (the 200 m rule from 3d).
- Choose the shortest longest gap. On a tie: shorter backup gap, then fewer minutes. If nothing beats the fastest route's longest gap, choose the fastest.
- Return which path it is, `minutes`, `extra_minutes`, `distance_m`, `extra_distance_m`, `longest_gap_m`, `fastest_longest_gap_m`, `backup_gap_m`, `places`, `spots` and `changed`.
- Test the Python and browser spot counts with the same examples.

## C2: What the rule costs and changes
Write `backend/scripts/fleet_policy.py`: 100 simulated trips per city, fixed seed, between random road points, 1.5 to 6 km in a straight line, set B. Redraw and count pairs with no route. Run up to 3 processes. Plan each trip once, then apply the rule for 0, 2, 4, 6, 8 and 10 minutes. Per city and limit, report:
- trips whose route changed, and trips where nothing better existed
- average extra minutes and extra km over **all** trips
- median and 90th-percentile longest gap, before and after; median backup gap and spots, before and after

Also report how many gap-limited routes break their own limit when one place is closed, and for how many of those a backup route exists and at what extra time. Save a small JSON file with the seed, date and counts. Do not tune anything.

## C3: A "For delivery apps" tab in `/app`
1. Title: `One rule for the app. One route for the rider.`
2. Slider `Extra minutes allowed on a foggy morning`: 0, 2, 4, 6, 8, 10, starting at 6.
3. Four numbers for the chosen city from the JSON file: `Trips with a better route`, `Average extra time per trip`, `Average extra distance per trip`, `Typical longest gap: before → after`. Always visible under them: `100 simulated trips per city, not real orders. Measured without parking areas.`
4. Three short cards for the current trip under the same rule: **App** (sends pickup, drop and the limit), **Rider** (gets one route before leaving: minutes, longest gap, spots), **Customer** (sees the new arrival time from the start, for example `Arriving 6:27 · +5 min for the fog route`). If the fastest route is kept, say so.
5. A closed section `See the API call` with the real request and the real `recommended` answer, shortened, not invented.

# PART D: a spoken briefing before leaving
One button in the planner's rider tab: `Listen before you leave`, with a choice of `हिन्दी` or `English`. It uses the browser's own speech (`speechSynthesis`): no service, no key, no recording.
- Always show the same text on screen, so it works without sound. If there is no voice for the language, keep the text and say `No Hindi voice on this device`.
- It never starts by itself, is not on the ride screen, and stops when the ride starts or the trip changes.
- Fixed templates filled only with the selected path's numbers. Leave out a sentence when its value is missing. Handle a path with no places.

English: `This route takes about {min} minutes. It passes {spots} separate spots where you could stop. The longest stretch with no mapped place to stop is about {gap} kilometres. It starts {start} kilometres after you leave. The last place before it is {name}. Opening hours are not confirmed. If the fog is very thick, wait before you leave.`

Hindi: `यह रास्ता लगभग {min} मिनट का है। रास्ते में रुकने की {spots} अलग-अलग जगहें हैं। सबसे लंबा हिस्सा, जहाँ नक्शे पर रुकने की कोई जगह नहीं है, लगभग {gap} किलोमीटर का है। यह हिस्सा निकलने के {start} किलोमीटर बाद शुरू होता है। उससे पहले की आख़िरी जगह {name} है। जगहें खुली हैं या नहीं, इसकी पुष्टि नहीं है। अगर कोहरा बहुत घना हो, तो निकलने से पहले इंतज़ार करें।`

Put both texts in the report so the user can check the Hindi.

# Verify everything
- `pytest backend/tests` passes, `npm run build` has no warnings, 0 console errors on `/` and `/app`. Old-format API data still loads.
- Planner, rows, slider, chart, conditions, parking switch, arrival time and Start ride still work, with parking on and off. `/` looks the same. Slider p95 stays near 17 ms.
- The new parts work at 1440 and 390 px and by keyboard.
- Screenshots in `docs/screens/3e/`: the SAM terminal and label; a path before and after `Close the most important one`; a backup route with the same place closed; the delivery-app tab in both cities; the briefing in Hindi.
- `backend/API.md`: the new fields. `README.md`: running with AWS SAM (short, linking to the new doc); at most four sentences on the new features with measured numbers; the related-work citation; limits (one closed place at a time; simulated trips; hours and entrances not checked). Where the README says the backend is deployed, make it true today: built for AWS Lambda, API Gateway and S3, running locally on AWS SAM while the account is under review. Change nothing else.

# Finish
Short report, in this order:
1. Docker and SAM status, and the exact commands to start everything for the video.
2. Differences from this file.
3. Part A checks and times.
4. Part B: test results, response times, and for each of the 10 trips every path's longest gap and backup gap. **Name the 3 clearest trips where the normal path breaks when one place closes and a backup route holds**, with minutes, gaps and the name of the place.
5. Part C: the full table and an honest reading, including where the idea does not help.
6. Part D: both texts for the demo trip.
7. Tests, screenshots, limits, and `git status --short` now against the start.

No commits. No AWS account use.