# Task: frontend session 2b — connect `/app` to the live AWS API (Delhi + Lucknow)

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end.

Run this only AFTER backend session 2 is done and `backend/API.md` exists. The API is live; its URL is in the stack output (`ApiUrl`), and `backend/DEPLOY.md` says how to read it. The contract is `backend/API.md`: read it first and follow it exactly. If it disagrees with this file, `backend/API.md` wins.

## Rules
- Do NOT make any git commits.
- Do NOT import or reference anything in `ref/`.
- Do NOT touch the landing page (`/`) sections or its `sample.json` data. Only `/app` and the data layer change in this session.
- No API keys in the frontend code except the Amazon Location map key already read from `VITE_AWS_LOCATION_KEY`. The API URL goes in `.env` as `VITE_API_URL` (and `.env.example` gets a placeholder). `.env` stays in `.gitignore`.
- Never write "safe route", "safer", "prevents accidents" or "detects fog". Use "mapped place to stop", "longest gap", "more places to stop".
- Keep `/app` smooth: no network call while the gap slider moves (all limits come back in one `/plan` response), update the map with `setData`, do not re-create layers on drag, no `setState` per animation frame.
- Everything shown as a number must come from the API response or a data file, never a hard-coded value.
- Location privacy: read the user's location only after they press the "Use my current location" button, never on page load. Keep it in memory only: do not store it (no localStorage, no cookies), do not log it, and send it nowhere except as coordinates rounded to 5 decimals in the `/plan` request.

## Step 1 — Data layer
Read `src/data/dhundh.ts` and `src/data/sample.json` first and keep the existing exported types and function names that components already use (`getRoutes(pickup, drop, gapLimit)` and friends), so the landing page keeps working unchanged. Add:
- `getCities()` → calls `GET /cities` once, caches it.
- `getPlan(city, pickup, drop)` → calls `POST /plan`, returns the typed response, caches the last 20 plans by key (city, rounded coordinates).
- Typed errors for the API's error codes (`too_far`, `outside_area`, `no_road_nearby`, `invalid_request`, network failure, timeout after 35 s) with plain-words messages.
- An adapter so `/app` components can read a plan as "fastest route" plus "options per limit" without caring about the wire format.
The landing page and any component not under `/app` keep using `sample.json` exactly as now.

## Step 2 — The planner (`/app`)
- **Panel size and layout (the left panel is too small today)**: 
  - Screens 1280 px and wider: panel width `clamp(400px, 30vw, 480px)`, full height, scrolls inside itself, 24 px padding. Text at least 15 px for body, 12 px for small labels, 20 px for the "Never more than … without a place to stop" sentence. Slider track 6 px with a 22 px thumb and larger step labels. Tabs and buttons at least 44 px tall. The key numbers (longest gap fastest vs Dhundh, extra time, arrival) sit in a two-column card with numerals about 40 px.
  - 768–1279 px: panel 380 px.
  - Below 768 px: the panel becomes a bottom sheet with a drag handle and three snap heights (peek about 120 px showing the slider and the key numbers, half, full); the map stays visible above it.
  - A collapse button shrinks the panel to a 56 px rail and back. The map container follows the panel width, and `map.resize()` is called after every layout change. Keep the "Story" back link.
- **City picker**: Delhi | Lucknow (from `getCities()`). Switching city recentres the map on the city's `center`, resets the trip to its `default_trip`, and updates the stop-definition note.
- **Pickup and drop** (the fields are read-only today; make them real). Each of the two fields can be set in four ways, all feeding the same two values:
  1. **Named places**: a dropdown with type-to-filter, listing that city's `presets`.
  2. **Click the map**: each field has a "Set on map" button. Pressing it arms the next map click (crosshair cursor and a short hint; Esc cancels). Both points are draggable markers; dragging re-plans when released. A dropped pin is labelled `Pin · 28.6519, 77.1889` (4 decimals), or the preset's name if it is within 150 m of a preset.
  3. **Use my current location**, on the pickup field only (a small target icon and text). Run it on click, with `navigator.geolocation.getCurrentPosition`, a 10 s timeout and `enableHighAccuracy: false`. Handle every case with a calm inline message, no dialogs: permission denied ("Location is off. Pick a place on the map instead."), timeout or unavailable ("Couldn't get your location. Pick a place instead."), inside neither city's bounding box ("You're outside Delhi and Lucknow. Dhundh covers those two cities for now. Pick a place on the map."), and inside a city's box: switch the city picker to that city if it differs, set the pickup, and plan. If the API replies `no_road_nearby`, show its message. (Geolocation only works on https and on localhost; mention this in the report.)
  4. A **swap** button between the fields that swaps pickup and drop.
  While a field is empty or invalid, planning does not run. Show the coordinates (4 decimals) in small mono text under each field, as today.
  **Optional, only after everything else works:** a place and address search box using Amazon Location Service geocoding with the existing map key. First read the current Amazon Location documentation for the exact request shape, and check that the key is allowed to do it. Bias results to the chosen city's bounding box and send only the typed text. If the key lacks the permission or the call fails twice, skip it and say in the report exactly which permission has to be added to the API key in the Amazon Location console.
- **Plan button / auto-plan**: planning runs when pickup or drop changes (debounce 300 ms) and shows a loading state. If the first request is slow (cold start), after 3 s show: "Waking the router. The first request can take a few seconds." Show the response time in small text: `Planned in {computed_ms/1000} s on AWS Lambda (ap-southeast-2)`.
- **Errors**: show the API's message in a calm inline card (not an alert dialog), for example for `too_far`: "Dhundh plans delivery trips up to 8 km." Keep the last good plan on screen while loading a new one.
- **Gap slider**: its steps are exactly the `limits_m` from the plan plus a first step "Fastest". Limits where `feasible` is false are shown but disabled, with a tooltip: "No route meets this limit on the mapped data." The default selected step is the tightest feasible limit whose `extra_minutes` is at most 6; if none, "Fastest".
- **Map**: fastest route = thin dashed mist line, with its `gap_segment` in the gap red; Dhundh route = thick glowing sky line (the selected option), with its own `gap_segment` in red if its longest gap is at least the length of the fastest's red segment's share; show only the `stops` returned by the API (ember dots, bigger when `hours_confirmed`, a small hollow ring when not). Route labels read `FASTEST · {km} km · {min} min` and `DHUNDH · {km} km · {min} min`, plus `LONGEST GAP {m} m` in each route's colour, all from the response. Fit the camera to both routes with a short `easeTo`.
- **Stop-definition note** under the map, always visible: `Stops: ` + the `definition_label` from the API, and `Map data © OpenStreetMap contributors`.
- **Trade-off panel**: the curve of `extra_minutes` (x) against `longest_gap_m` (y) for the feasible options, with the selected one highlighted and infeasible limits listed as "not reachable here". Dragging the slider moves the highlight only.
- **Rider screen tab**: `Next mapped stop: {distance} m` computed from `stops_along` of the selected route, the gap ahead, and progress along the route (a looping simulated position is fine; label it "simulated ride").
- **Customer screen tab**: departure time is a small time input (default 6:00 AM); `Arriving {departure + minutes of the selected route}`; when the slider changes, show the difference against the fastest route, e.g. `+4 min`.
- **"Foggy morning" switch**: keep it as the visual toggle it is. It must not claim any detection.

## Step 3 — Blind-spot tab with the real tiles
- Copy each city's tiles and `index.json` from `backend/data/<city>_full/blindspot/` into `public/data/blindspot/<city>/` with a small script `scripts/copy_blindspot.py`. Print the total size copied.
- Load only tiles that intersect the map viewport (use `index.json` bounds), add each as a GeoJSON source and one shared line layer, coloured by distance to the nearest mapped stop in five bands: 0–300 m, 300–800 m, 800–1500 m, 1500–3000 m, over 3000 m (sky to gap red). Legend with the five bands.
- Show the headline numbers from the city's `blindspot_summary` in `/cities`: share of road length within 800 m and within 1500 m of a mapped place to stop, phrased like "{x}% of road length is within 800 m of a mapped place to stop". Keep the note: "Mapped places only; OpenStreetMap may be missing some."
- Remove the simulated "suggest a rest point" UI and any copy that says Dhundh suggests a new stop (the evidence for it was too weak). Do not delete the code files if other parts import them; just stop rendering them in `/app`.

## Step 4 — Landing page check only
Do not edit the landing page, but check that it still builds and renders the same. Write down in the report every place on the landing page that still shows sample numbers or the old 800 m limit, as a list for the next prompt.

## Step 5 — Verify
- `npm run build` passes with no errors.
- With the real API: plan Lucknow Hazratganj → Mahanagar and Delhi Paharganj → India Gate, check the slider changes the route and the arrival time, check an infeasible limit is disabled, check the `too_far` error card (pick two far presets).
- Headless Chrome at 1920, 1440 and 390 px width, and with reduced motion: take screenshots of `/app` in the rider, customer, blind-spot and trade-off views for both cities and save them in `docs/screens/` (create the folder). Check the panel is clearly larger than before, nothing overflows, and the 390 px bottom sheet snaps to its three heights.
- Test "Use my current location" by emulating geolocation in Chrome (DevTools protocol or the automation tool's geolocation override): a point inside Lucknow, a point inside Delhi, a point outside both (for example Sydney), and permission denied. Check that each shows the right behaviour from this file.
- Test the map-click setting for pickup and drop, dragging a marker, the swap button, and the preset dropdown, in both cities.
- Measure frame time while dragging the slider (same method as in earlier sessions) and report p95 and frames over 25 ms.
- Check the browser console for errors and that no request goes anywhere except the API URL, the map provider and `public/data`.

## Finish
Report (short): what changed, files touched, the screenshots path, frame times, the cold-start behaviour you saw, anything skipped (for example map click) and why, and the list from Step 4. Make no commits.