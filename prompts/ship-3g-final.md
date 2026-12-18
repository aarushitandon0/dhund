# Task: ship session 3g: close the last three gaps (reachable places, readable map, send to phone)

Read this whole file, then do exactly this task. Run it after session 3h is committed. Work through all steps without stopping to report, and report once at the end. **If the code differs, trust the code, adapt, and list the difference.** Do 1, then 2, then 3, at most 45 minutes each, then step 4 (always). If one cannot be finished, remove it completely and say so. Nothing new after this session.

## Rules
- No git commits, no `git stash`, `checkout`, `restore` or `reset`. No AWS account use. Never edit `.env`. Nothing from `ref/`. Never print secrets.
- Do not change the searches, limits, ranking, default selection, existing response fields or data files.
- Do not touch the ride screen. On the landing page, change only the two sentences named in step 4. Keep the design: amber only for places to stop, coral only for the longest gap.
- Never write: "safe route", "safer", "safest", "prevents accidents", "guaranteed", "AI-powered", "first of its kind".
- Every number comes from a run.
- Session 3h added rider reports, `places_left_out` and `dispatch`. They must keep working exactly as they do, with reports storage on and off. Leave no test reports behind.
- Other project servers may already be running on ports 3001, 5173 and 4173, possibly with older code. Do not stop them and do not test against them. Use free ports and make sure you are testing your own build.

## 1. Can the rider really reach that place?
**Gap:** a place counts if it is within 100 m in a straight line. It may be across a divided road or under a flyover. We already have the road graph with one-way streets, so check it.
- For every place in a route's `places`, find the shortest **road** distance, following one-way rules, from any point where the path is within reach of it to the road point nearest to the place. Stop searching at 400 m. Use a bounded Dijkstra from all those path points at once.
- Add to each place: `road_access_m` (a number, or null when it is over 400 m). Add to each route: `places_reachable`, the number with `road_access_m` of 300 m or less.
- Show under the count: `6 of 7 within 300 m by road`. In the place list, mark the others `may need a longer detour`. Helper line: `Checked on mapped roads. Entrances are not checked.`
- This is information only. It does not change the gap, the counts or the ranking.
- Tests on small hand-made graphs: a place beside the road; a place across a divided road where the only U-turn is far away; a one-way street; a place at the end of the route.
- Report for the 10 test trips: places, reachable places, and the added response time. Also recompute each selected path's longest gap using only its reachable places, as a report-only number. Say honestly how much worse it gets.

## 2. A map that explains itself
**Gap:** every place is the same amber dot, so a viewer cannot tell a hospital from a fuel station.
- On the selected route, give each place an amber marker with a simple symbol for its kind (hospital, fuel, pharmacy, parking) and its number in riding order, matching the place list. Draw the symbols as plain inline SVG: no icon font, brand logo or new library. Other places stay small dots.
- Hovering or selecting a row in the list highlights its marker, and the other way round.
- Clicking a marker opens a small card: name, kind, hours as tagged or `hours not confirmed`, how far along the route, road distance from step 1, and two links: `See it on OpenStreetMap` (from its id) and `Something wrong? Fix it on OpenStreetMap` (the same element's edit page). Open in a new tab with `rel="noopener"`.
- A place left out because of a rider report keeps its grey marker and time, has no number, and the remaining places are renumbered. `Pretend it's closed` also keeps working. The `Report` buttons stay in the list and also appear in the card.
- Label the longest gap on the map itself, for example `1.2 km without a mapped place`.
- Places close together must not hide each other at the zoom that fits the route. Keep it smooth: no re-created layers while dragging the slider.

## 3. Send the route to a phone
**Gap:** Dhundh plans a route, but a rider needs to follow it. Hand it to the map app they already use.
- In the Rider tab add `Send to phone`. It shows a QR code and an `Open in Google Maps` button with the same link. Make the QR code in the browser with a small MIT-licensed package, with no outside service. Add it to the credits.
- Link format (official, no key): `https://www.google.com/maps/dir/?api=1&origin=LAT,LON&destination=LAT,LON&waypoints=LAT,LON%7CLAT,LON&travelmode=two-wheeler`. Use **at most 3 waypoints**, the limit on mobile browsers, and stay under 2,048 characters. Do not add `dir_action`.
- Choose waypoints on the road itself: the middle of the longest stretches where the selected path differs from the fastest path, in riding order. If the selected path is the fastest, use none.
- **Test how well it holds:** for the 10 test trips, use our own `fastest` search between origin, waypoints and destination, and report what share of the selected path's length it repeats. If it is under 85% for a path, improve the choice of points once. Our roads and speeds differ from Google's, so this is only an estimate.
- Always show: `Google Maps may choose slightly different roads between points. Check the route before leaving.` and `Set it up before you ride.`
- Do not use Google's logo. The link contains only coordinates, and nothing is sent until the user opens it.

## 4. Ready to record (always do this, even if a part above was dropped)
- **Stale API:** `scripts/start-demo.ps1` reuses any Dhundh API already on port 3001, even an old one. Add a build id (a hash of the backend files) to `/health` and make the script compare it with the current code. If it differs, stop with a clear message that names the process and says to close it. Never stop it yourself.
- **The 13.1 km claim:** the landing page says some roads are up to 13.1 km from a mapped place; it said 4.8 km before. Find that road and its distance from the edge of our map area. Unless it is clearly real, change the sentence to `Some roads are several kilometres away, and the map shows which.` Also change `This is the one most riders would be given.` to `This is the route a speed-only planner picks.`
- **Dress rehearsal,** at 1920 x 1080 from a fresh start: landing page; planner with Lucknow Hazratganj → Mahanagar on its default route; report K.K Hospital closed and see the new plan; report it open again; the `For apps` tab at 6 minutes with the 200 m pause limit; the briefing; Start ride; Send to phone. Note every delay over 2 seconds and anything cut off, overlapping, misspelt or confusing, and fix it without changing the design.
- Write `docs/DEMO_CHECKLIST.md`: the start command, the click order above with the numbers that should appear on each screen, how to delete test reports, and what to do if something fails.

## Verify
- `pytest backend/tests` passes; old responses are identical after removing the new fields; `npm run build` has no warnings; 0 console errors on `/` and `/app`, through AWS SAM.
- Planner, slider, backup check, parking switch, conditions, briefing, delivery-app tab and Start ride still work at 1440 and 390 px. Slider p95 stays near 17 ms.
- Open one link in a real browser and confirm that the start, end and points are right.
- Screenshots in `docs/screens/3g/`.
- `backend/API.md`: new fields. README: one sentence for each feature that was built, and correct the limits about dividers and flyovers to match what is now checked.

Short report: differences; results of the three parts with numbers; step 4 results, including the 13.1 km answer and the exact numbers on each demo screen; what did not work; response time before and after; screenshots; `git status --short`.