# Task: ship session 3d: honest place counts, live area conditions, optional parking (no AWS)

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end. Correctness matters more than speed. This file was written from the 3c report, not from your current code. **If the code differs, trust the code, adapt, and list the difference in the report.** Never loosen a check to make it pass.

Do the parts in order: A, then B, then C. Finish and verify each one before the next. If a part cannot be finished, leave the app working without it and say so.

## Rules
- No git commits. Do not use `git stash`, `git checkout`, `git restore` or `git reset`. Run `git status --short` first and save it.
- Do not import or reference anything in `ref/`.
- No AWS: do not run `aws`, `sam` or any deploy or upload, and do not call the live Dhundh API. Use the local server from 3c.
- Do not edit the search functions, weights, limits or `defaultSelection`. Existing response fields keep their exact values for definition B. The default definition stays B.
- Never print secrets. Never edit `.env`. Nothing here needs an API key; do not add a service that needs one.
- Never write in UI, README or docs: "safe route", "safer", "safest", "prevents accidents", "detects fog", "first of its kind", "AI-powered". Never say or imply that one path has less fog or cleaner air than another.
- Do not touch the ride screen or the landing page (`/`). `src/data/story.json` (old format) must keep working.
- Amber (`--ember`) only for stops, coral (`--gap`) only for the longest gap.
- Every number in the report comes from a run.

# PART A: honest place counts (must finish)

**Why:** 3c counts places, but places bunch up. On Lucknow Charbagh → Alambagh, the help route's 5 hospitals all sit within 800 m of road, and two of them look like one hospital mapped twice, about 137 m apart. Help "all along the way" needs separate spots too.

Do not use the number of `near_spans` for this. A road with help all along is one long span, so it would score worse than a road with three scattered places.

1. **Separate spots.** Add one client-side function next to `adaptPlan`. Go through a path's `places` in order of `at_m`. The first place starts spot 1. A place starts a new spot only if it is at least 200 m along the route from the place that started the current spot. Check it on these `at_m` lists from 3c:
   - `3155, 3242, 3285, 3443, 3955` → 3 spots
   - `513, 513, 1214, 1541, 1726, 2018, 2066, 2707, 2803, 3537, 4314, 4887, 4887, 4936, 4936, 5226` → 9 spots
   - no places → 0 spots
2. **Rows:** show `16 mapped places to stop · 9 separate spots`. Handle "1 place" and "1 spot". Add one helper line under the list: `Places within 200 m of each other along the road count as one spot.` Old-format data keeps its `~N` and shows no spots.
3. **The sentence above the list.** Today it picks the path with the fewest extra minutes, which can be the weakest example. Change it:
   - A path qualifies if it has more places than Path A, at least as many spots, and a smaller longest gap.
   - If the default path qualifies, describe that one. Otherwise describe the qualifying path with the fewest extra minutes, if it costs at most 6. Otherwise show no sentence.
   - Format: `Path F: +5 min, 19 places to stop instead of 4 (N spots instead of M), longest gap 4.6 km → 1.8 km.`
   - If the extra time is under 1 minute, write `under 1 min more`, never `+0 min`.
   - The sentence for "Path A is best on everything" now also needs Path A to have the most spots (ties count for A).
   - Do not change tags, order or selection.
4. **Recount the cases (report only, change no rule because of it).** Same preset pairs and seed as 3c, three columns side by side:
   - 3c's Case 1 and Case 2 as they were
   - **with spots:** Case 1 also needs more separate spots than A
   - **clear win:** at most 6 extra minutes, at least 2 more spots, and a longest gap at least 25% shorter

   Say plainly whether the idea still holds. Name the 3 best "clear win" trips per city with every path's minutes, gap, places and spots. Include Lucknow Mahanagar → Alambagh. These are candidates for the demo video.
5. **Slow response.** 3c reported a slowest Delhi response of 11.81 s, but only 2.41 s for the same set B in the parking run. Find that pair, run it alone 5 times, and report the times. Say whether 11.81 s was just a busy laptop or a real slow case. API Gateway stops at about 29 s.
6. Add tests for the spot function in whatever test setup the frontend already has. If there is none, use a small Node script and do not add a framework.

# PART B: live conditions for the area (information only; at most 60 minutes)

**The limits of this data; respect them:**
- Nobody publishes fog for each road. The free forecasts use grid cells of several kilometres or more, and a Dhundh trip is at most 8 km. So this **cannot compare paths**. It can tell the rider what it is like in the area now, and compare leaving now with leaving later.
- Measured beats modelled. Airports publish measured visibility (METAR). Use that first.
- Air quality is pollution, not fog. Never present one as the other.

## B1: Measured visibility at the airport
Source: NOAA Aviation Weather Center, no key. Stations: `VIDP` (Delhi, Palam) and `VILK` (Lucknow). Try `VIDD` (Delhi, Safdarjung) too: it is nearer the centre, so use it for Delhi only if it reports at least hourly through the night and early morning.
- The docs currently show both `/api/data/metar` and `/api/site/metar`. Check the live documentation and use the one that works, with `format=json`.
- **The service does not allow browser (CORS) calls**, so it must go through our backend. Limits: at most 100 requests a minute, at most 400 entries per answer, and a custom `User-Agent`.
- Add a **new** route `GET /conditions?city=delhi|lucknow` to `backend/lambda_src/app.py`: standard library only, 3 s timeout, 10-minute in-memory cache per city, an allow-list of cities, and the station fixed in code so user input never goes into the outgoing URL. If `backend/template.yaml` lists routes one by one, add this one there, but do not deploy. Serve it from the local server too.
- Return `station`, `station_name`, `observed_at` (ISO), `visibility_m`, `at_least` and `weather`. On any failure return HTTP 200 with null values, never a 500.
- **Read visibility from the raw METAR text, in metres.** The decoded JSON value may be in statute miles. Indian reports look like `VILK 160830Z 29004KT 2500 HZ ...`, where `2500` is metres. Handle `9999` and `CAVOK` (10 km or more, `at_least: true`), a variable wind group such as `280V340`, and a direction suffix such as `0800SW`. Never read the runway range (`R28/0600`) or a later trend (`BECMG`, `TEMPO`) as the visibility. If unsure, return null. Write a test for each of these.
- `weather` comes only from what the report says now: `FG` → fog, `BR` → mist, `HZ` → haze, `FU` → smoke, with their prefixes. If the report has none of these, null. Do not guess fog from the number.

## B2: Air quality
Source: Open-Meteo Air Quality API, no key, called from the browser: current `pm2_5` and `us_aqi` at the city centre. Outside Europe it uses the global CAMS model: cells about 45 km wide, 3-hourly. So it is **modelled, not measured**. Check the parameter names in the current docs, that both cities return real values, and that a request with `Origin: http://localhost:5173` gets an `access-control-allow-origin` header.
Never call the US number just "AQI": India has its own scale and the numbers differ.

## B3: Forecast by hour, only if it earns its place
Source: Open-Meteo Forecast API, hourly `visibility`, `timezone=Asia/Kolkata`. Fog is hard to forecast, so **test it first**:
1. Write `backend/scripts/check_visibility_forecast.py` (standard library). For `VIDP` and `VILK`, get the last 14 days of METARs in chunks under 400 entries, and Open-Meteo visibility at the **airport's** coordinates with `past_days=14`.
2. Compare the hours 5 to 9 AM IST. Match each hour to the METAR nearest in time, within 30 minutes. "Low" means under 1000 m. Skip missing data and report how much was missing.
3. Per city report: hours compared, hours observed low, **caught** (observed low that were forecast low), and **false alarms** (forecast low that were not). Say that `past_days` uses recent model runs, so a real day-ahead forecast would do worse.
4. **Decision rule per city, do not bend it:** show the forecast only if there were at least 10 low hours, at least 60% were caught, and at most 40% of the "low" forecasts were false alarms. Otherwise do not build it for that city. That is a good, honest result.
5. If it passes, save the numbers and the check date to a small JSON file that the UI reads.

## B4: The block in the planner
One small muted block under the departure time, only on `/app`, not on the ride screen. Show only the lines that have data; if there are none, show no block.
- `Measured at Lucknow airport, 5:30 AM: visibility 600 m · fog` (the weather word only if reported; `10 km or more` when `at_least`). Hide it if the report is over 90 minutes old.
- `Air quality now (model): PM2.5 142 µg/m³ · US AQI 190`
- Only if B3 passed: `Forecast visibility: 6 AM under 500 m · 7 AM 500 m to 1 km · 8 AM 1 to 2 km`, starting at the departure hour, for 4 hours. Use the bands under 200 m, 200 to 500 m, 500 m to 1 km, 1 to 2 km, over 2 km. Never show an exact forecast number. Under it: `Last 14 days at this airport: caught X of Y low-visibility hours, checked <date>.`
- `For the whole area, not for a road or a path. Air quality is not fog.`
- Credits: `Visibility: airport report (METAR) via NOAA. Air quality: CAMS via Open-Meteo (CC BY 4.0).` Add `Forecast: Open-Meteo.` only if it is shown.

How it behaves:
- Load after the plan is on screen, once per city per session, with a 4 s timeout. It must never delay or block the plan. On failure, show nothing.
- An older API does not have `/conditions`. So add `"features": ["conditions"]` to `/health`, and call `/conditions` only when it is listed. No failed request may appear in the console on an older API.
- The numbers must not change any route, rank, tag, default or text in the path list, nor the "Foggy morning" switch.

# PART C: optional parking areas (at most 60 minutes)

**Why:** Delhi Traffic Police's fog advice names a local business's parking lot as a place to stop. 3c measured it: the fastest route's longest gap on Connaught Place → Lajpat Nagar fell from 3058 m to 1452 m. But public access is not tagged for 596 of 778 areas in Delhi and 44 of 51 in Lucknow. So it is a choice, **off by default**.

1. Use set **P** (B plus parking) from the 3c experiment. Copy its reset set and stops into new files next to each city's B files. Change no existing data file. Add them to the upload script's file list, but do not run it.
2. Make the handler accept `definition: "P"`. Load the P files only on first use. If they are missing, the app must work exactly as before. `/cities` gets a new field listing the definitions each city really has.
3. P's `definition_label`: `mapped place to stop (hospital, fuel station, pharmacy or parking area; hours and access not confirmed)`.
4. In the planner add a small switch: `Also count mapped parking areas`, with the helper text `Public access is not confirmed for most of them.` Show it only if the API lists `P` for that city. Turning it on or off plans the same trip again and selects the default path. The definition note, the map stops and the breakdown (`3 parking areas`) follow it. It starts off on every page load.
5. The blind-spot map and the landing page stay on B. While the switch is on, the blind-spot tab says: `This map does not include parking areas.`
6. Checks:
   - The "nothing else changed" test from 3c still passes for B on all 10 trips.
   - For P, every path passes the `near_spans` gap check within 1 m on the same 10 trips.
   - P results match the 3c experiment numbers; explain any difference.
   - Fast on/off switching never shows an old answer.

# Verify everything
- `pytest backend/tests` passes, `npm run build` has no warnings, and there are 0 console errors on `/` and `/app`. Also load `/app` against an API response without the new fields, to prove that the older live API still works.
- With the network to the weather services blocked, the planner works and the block is hidden. (The browser's own "failed to load" network line is fine in this one test.)
- Slider p95 stays near 17 ms. Planning time for B is the same as before.
- `/` looks the same. Rows, slider, chart, arrival time and Start ride still work, with parking off and on.
- Screenshots at 1440 and 390 px in `docs/screens/3d/`: the best "clear win" trip, the conditions block with real values in both cities, and one Delhi trip with parking off and on.
- `backend/API.md`: document `/conditions`, `features`, the definitions field and `P`.
- `README.md`: at most three short sentences in "What it does" (spots, area conditions, optional parking) and three in "Honest limits" (conditions are for the area, not a road; air quality is modelled and Open-Meteo is free for non-commercial use only; parking access is mostly not confirmed). Add the credits where the other credits are. Change nothing else. Mention only what was really built.

# Finish
Short report, in this order:
1. Differences between this file and the code.
2. Part A: the three-column case table, the honest reading, the best trips, and the slow-response answer.
3. Part B: the raw METAR and the parsed value for each station used, PM2.5 and US AQI per city, the CORS result, and the forecast check table per city. Say what you built and what you left out because of the rule.
4. Part C: check results, and B against P for the 10 trips (gap, paths, places, spots).
5. Tests, build, timings and screenshots path.
6. Limits.
7. **What the user must do after AWS reopens, in order:** which new data files to upload and with which existing script, then the redeploy command from `backend/DEPLOY.md`. Print them, do not run them. State that the live site shows none of the new backend parts until then.
8. `git status --short` now, compared with the start.

No commits, no AWS.