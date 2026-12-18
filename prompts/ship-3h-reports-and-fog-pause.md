# Task: ship session 3h: rider reports that change the next route, and a fog pause rule

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end. Correctness matters more than speed. **If the code differs, trust the code, adapt, and list the difference.** Finish and verify Part 1 before Part 2. If a part cannot be finished, remove it completely and say so. Add nothing that is not written here.

## Why
- **Reports:** truck drivers solved "is that stop really usable?" by telling each other. Dhundh's weakest data is opening hours. One rider's report should protect the next rider's plan.
- **Fog pause:** gig workers in India asked platforms to stop service in heavy fog. Sometimes the right route is no route yet. The company should set that rule, not the rider.

## Rules
- No git commits, no `git stash`, `checkout`, `restore` or `reset`. Run `git status --short` first and save it.
- No AWS account use: no deploy, upload or `aws` command. Never edit `.env`. Nothing from `ref/`. Never print secrets.
- Do not edit the search functions, weights, limits, default selection or data files. **With no reports and no new request fields, every response must be identical to today.**
- Do not touch the landing page or the ride screen. Nothing may ask a rider to tap or read while riding.
- Amber only for places to stop, coral only for the longest gap.
- Never write: "safe route", "safer", "safest", "prevents accidents", "detects fog", "guaranteed", "AI-powered", "first of its kind". Name no real delivery company in the app.
- **No invented reports.** Ship with zero reports. Test data must never appear in screenshots or docs without the label `TEST REPORT`.
- Every number comes from a run.

# PART 1: rider reports (at most 2 hours)

## 1a. Storage
Use Amazon DynamoDB, through **DynamoDB Local** (the official `amazon/dynamodb-local` Docker image) on this laptop.
- One small module with three functions: save a report, list current reports for a city, delete test reports. Table name and endpoint come from environment variables. With no table configured, the feature is off and the app works exactly as before.
- Add the table (on-demand billing, time-to-live on) and the smallest needed permissions to the real `backend/template.yaml`, without deploying. Add the local settings to `backend/template.local.yaml` and the start script. The Lambda container must reach DynamoDB Local (on Docker Desktop, test `host.docker.internal`). Use obviously fake local credentials.
- If DynamoDB Local does not work after 30 minutes, stop Part 1, remove it, and report why.

## 1b. API
- `POST /reports` with `city`, `place_id` and `status` (`open`, `closed`, `no_entry`). The place must exist in that city. Any other field is an error.
- `GET /reports?city=` returns the latest report for each place: status and time.
- Store only city, place id, status, time and expiry. **No name, phone, location, address or device id.**
- A report counts for 3 hours. Check the time in code as well, because time-to-live deletion is not immediate. The latest report for a place wins.
- Reject a repeated report for the same place within 30 seconds. Errors use the existing style.
- `/health` lists `reports` in `features` only when storage works.

## 1c. Reports change the plan
- When planning, treat a place whose latest current report is `closed` or `no_entry` as not there. Use the merged place from 3e, so a hospital mapped twice closes once. A reset node stays a reset node only if another usable place is within 100 m.
- Pass this smaller reset set and stop list to the **existing** searches. Change no search code. The gap, places, spots, backup gap and recommended route must all use it.
- Add `places_left_out` to the response: id, name, status, time of report. An empty list when there are none.
- If reading reports fails or takes over 1 second, plan without them and set `reports_unavailable: true`.
- Tests: no reports gives identical responses; closing a place that matters changes the gap exactly as a fresh calculation does; a place next to another place changes nothing; an expired report is ignored; a later `open` cancels a `closed`; storage down still gives a plan.

## 1d. Screen
- In the planner's place list, each place gets a small `Report` button with `Open`, `Closed` and `Could not enter`. Helper line: `Report before or after a ride, never while riding.`
- After a report, plan the same trip again and show one clear line: `1 place left out: {name}, reported closed 2 min ago.` Show such places greyed out on the map with that time.
- A current `open` report shows `Reported open 12 min ago`.
- Keep `Pretend it's closed`. It stays a private preview, and the wording must make the difference clear.
- Under the list: `Reports are not verified. A real launch would need rider sign-in.`

# PART 2: the fog pause rule (at most 1 hour)

## 2a. Rule
Add an **optional** field to `POST /plan`: `pause_below_m` (50, 200, 500 or 1000). When present, add `dispatch`:
- `hold` if the latest airport visibility is under that number, `go` if it is not, `unknown` if there is no report or it is over 90 minutes old.
- Include the measured value, the station name and the time. A measured visibility of exactly the limit is `go`.
- The routes are still returned. The rule never changes them.
- Tests: every status, the exact limit, an old report, no report, a bad value.

## 2b. What it would have meant
Write `backend/scripts/pause_history.py`. For `VIDP` and `VILK`, take the last 14 days of airport reports (the 3d code already reads them), hours 5 to 9 AM IST. For each limit, report how many of the hours were under it, how many mornings were affected, and how much data was missing. Save a small JSON file with the dates.

## 2c. Screen, in the `For apps` tab
- A setting above the extra-minutes slider: `Hold new orders when measured visibility is under`: Off, 50 m, 200 m, 500 m, 1 km. It starts at **Off**.
- Status line with real data: `Now: 2.5 km at Lucknow airport, 6:30 PM. New orders can go out.` / `Now: 100 m at Lucknow airport, 6:30 AM. New orders would be held.` / `No recent airport report. The app should decide.`
- History line from the file: `In the last 14 days, {n} of {total} hours between 5 and 9 AM were under 200 m at this airport.`
- Helper line: `One airport reading for the whole city, not for each road. Riders should not lose pay for held time.`
- The request in `See the API call` includes the real field and answer.

# Verify
- `pytest backend/tests` passes, including the "nothing else changed" checks. `npm run build` has no warnings. 0 console errors on `/` and `/app`, through AWS SAM.
- Full test in the browser, on Lucknow Hazratganj → Mahanagar: plan, report the most important place closed, see the new plan, report it open, see the first plan return exactly. Delete the test reports afterwards.
- Everything else still works at 1440 and 390 px, with the reports storage on and off.
- The start script starts DynamoDB Local too, and starting it from nothing works.
- Screenshots in `docs/screens/3h/`, with test data labelled.
- `backend/API.md`, `docs/RUN_LOCAL_AWS.md`: the new parts. README: two sentences for each part that was built, DynamoDB in the AWS table as `runs locally on DynamoDB Local`, and the limits (reports not verified; one airport reading per city).

Short report: differences; Part 1 test results and the before and after numbers for the demo trip; Part 2 history table; response time with and without reports; the exact start command; screenshots; `git status --short` against the start.