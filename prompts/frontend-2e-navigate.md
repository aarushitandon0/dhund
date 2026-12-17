# Task: frontend session 2e — "Start ride" (simulated navigation) and a Top view / Angled map view

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end.

Run this after frontend 2d (landing page with real data). It changes only `/app`.

## Rules
- Do NOT make any git commits.
- Do NOT import or reference anything in `ref/`.
- Never write "safe route", "safer", "prevents accidents" or "detects fog". Use "mapped place to stop", "longest gap".
- The ride is a **simulated** ride along the planned route, like a route preview in a maps app. It is not live GPS navigation. The HUD says so in small text: `Simulated ride · not live navigation`. Do not use the user's real location for the ride.
- No network calls during a ride (the plan is already in memory).
- Performance first: one `requestAnimationFrame` loop; no React `setState` per frame (keep ride state in refs, update the map with `setData` and `jumpTo`/`easeTo`; update the HUD text at most 4 times per second); no layer re-creation per frame.
- Everything shown as a number comes from the plan (`geometry`, `stops_along`, minutes, distance, longest gap), never hard-coded.
- Keep the existing look (night / frost / sky / ember / gap-red palette, Geist fonts).

## Step 1 — Top view / Angled view control
Add a small segmented control on the map, top right, over the map: `Top view` | `Angled`, plus a compass / "reset north" button and an `Overview` button (fits both routes, as the planner does today).
- **Top view**: pitch 0, bearing 0 (north up), the current top-down view.
- **Angled**: pitch 60°, with a bearing along the direction of the selected route (use the overall bearing from pickup to drop when idle; follow the rider's heading during a ride). Animate changes with `easeTo` (about 800 ms). With reduced motion: `jumpTo`.
- Make sure route lines, stops, labels and the blind-spot layers still read well when angled (labels `pitch-alignment: viewport`, line width scaled sensibly). This is only the camera angle (tilt and heading). Do not add 3D buildings, extrusions or any 3D model.
- The map's default stays Top view. The choice is remembered only in memory for the page session.
- When Angled is selected, a small **tilt slider** (0–70°, default 60°) appears under the control so the user can choose the angle. Works on the Planner and Rider tabs; the Blind spots tab stays Top view and hides the control.

## Step 2 — The Start button
- A prominent **Start ride** button (sky blue, at least 48 px tall) fixed at the bottom of the planner panel on desktop, and in the peek area of the bottom sheet on mobile. It is disabled while a plan is loading, in error, or there is no route, and shows a tooltip: "Plan a trip first".
- It starts the ride on the **currently selected** route (the Dhundh option from the slider, or the fastest if "Fastest" is selected). A small label above it names the route: `Riding: Dhundh · 5.5 km · 13 min` (values from the plan).
- Pressing it: collapses the panel to its rail (desktop) or to peek (mobile), switches the view to Angled (unless the user chose Top view during this ride, then keep Top view), flies the camera to the start with zoom about 16.5, and begins moving the rider.

## Step 3 — The ride engine
- Precompute the route's cumulative distance along `geometry` once per start. The rider's position is found by distance along the line (binary search), interpolated.
- Simulated speed: the route's own `minutes` and `distance_m` give the average speed. Playback speed chips: `1×`, `4×`, `8×`, `16×`, default `8×`. Show the speed chip row in the HUD.
- Heading: smoothed (low-pass on the shortest angular difference) so the camera does not jitter at corners. In Angled view the camera bearing follows the heading and the rider sits in the lower third of the screen (use camera `padding` or offset). In Top view the camera stays north-up and centred on the rider.
- Rider marker: a sky-blue dot with a pulse ring, plus a **headlight cone** (a short fan polygon about 80 m long and 50° wide, ahead of the rider, low opacity ice colour) drawn from a GeoJSON source updated each frame. Respect reduced motion by dropping the pulse.
- The part of the route already travelled is dimmed (draw the travelled line in a muted colour and the remaining line in the normal sky blue, from two GeoJSON sources).
- When the rider passes a stop from `stops_along`, give it a short ember pulse on the map and show a toast in the HUD for 2 s: `Passed: {name}`.
- Controls: `Pause / Resume`, speed chips, `Re-centre` (appears when the user drags the map and follow pauses), and `End ride` (restores the panel, returns to the previous view mode, and fits both routes).
- At the end of the route: show `Arrived` in the HUD with the total time and the route's longest gap, then `End ride`.
- If the user changes the slider, city, pickup or drop mid-ride, end the ride first.

## Step 4 — The HUD (Google Maps style, over the map)
A compact card at the top centre of the map (full width on mobile):
- Big line: `Next mapped stop: {distance to next stop} m` and under it the stop's name and kind (`hospital`, `fuel station`, `pharmacy`). If there is no stop ahead on the route, show `No mapped stop ahead` and the distance remaining.
- Second line: `Gap ahead: {distance to the next stop} m` against the limit, as a thin bar that fills toward the limit (sky blue, turns the gap red when the distance to the next stop exceeds the selected limit; this can only happen on the Fastest route).
- Third line: remaining distance and time, and `Arriving {departure time + minutes}`; a thin progress bar.
- Small muted text: `Simulated ride · not live navigation`.
- All distances rounded to 10 m, times to the minute.

## Step 5 — Link the Rider and Customer views
- The Rider view's phone mockup uses the live ride state when a ride is running: the same next-stop distance and progress (update at the same 4 Hz).
- The Customer view shows `Rider is {x} min away` and the arrival time while a ride is running; when no ride is running it shows what it shows today.
- Switching tabs does not stop the ride.

## Step 6 — Mobile
- Below 768 px: the bottom sheet snaps to peek during a ride; the HUD is at the top; the view control and Overview button are at the right edge, at least 44 px targets; no overlap with the HUD or the sheet.

## Step 7 — Verify
- `npm run build` passes with no errors or warnings.
- With the live API, run a ride on Lucknow Hazratganj → Mahanagar (both the Dhundh option at the default limit and the fastest route) and on Delhi Karol Bagh → Connaught Place, in Angled view and in Top view, at 8× speed. Check that the rider follows the line, the travelled part dims, stops pulse and toast, the next-stop distance counts down and resets when passing a stop, the camera does not jitter at corners, Pause/Resume, speed chips, Re-centre, End ride and the end-of-route state all work.
- Screenshots in `docs/screens/ride/` at 1440 px and 390 px: planner with Start button; Angled view idle; mid-ride in Angled view; mid-ride in Top view; arrived state; mobile mid-ride. Reduced-motion variants too.
- Frame time while the ride runs in Angled view at 1440×900 (same method as earlier sessions): p95 and the share of frames over 25 ms; report both Angled and Top view.
- Confirm zero network requests during a ride and zero console errors.
- Confirm the Blind spots tab and the landing page are unaffected.

## Finish
Short report: what changed, files touched, screenshots path, frame times (Angled and Top view), anything skipped and why. No commits.