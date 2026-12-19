# Demo checklist

A dress rehearsal at 1920 × 1080, from a fresh start. The numbers below were read from a run on
18 December 2026 through `sam local` (AWS SAM, run locally) and DynamoDB Local. Airport
visibility and air quality are live and can differ on the day.

## Start

From PowerShell in the repository root, with Docker Desktop running:

```powershell
.\scripts\start-demo.ps1
```

If script execution is blocked:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-demo.ps1
```

The script builds the local data and the SAM app, starts `sam local` on port 3000 (or reuses a
Dhundh API already there **only if its build id matches the current code**), starts Vite on 5173
(or 4173 if 5173 is taken), and opens `/app`. The build id is the hash in `/health`
(`build_id`, currently `11f461413c7e` for this source tree). If the API on the port was started
from older code, the script stops and names the process: close that window and run the script
again. It never stops another process itself.

If port 3000 is already running the current build, the script prints
`Port 3000 already has Dhundh running (sam-local, build 11f461413c7e); reusing it` and continues.

## Click order and the numbers to expect

Start with a clean browser tab at `http://localhost:5173/`.

1. **Landing page.** The opening counter shows the illustrative visibility (about `58 m` on this
   run). Scroll to the blind-spots section: `Some roads are several kilometres away, and the map
   shows which.` In the ride section, the second card reads `This is the route a speed-only
   planner picks.` Click **Try Dhundh** to open `/app`.
2. **Planner, Delhi default** (Karol Bagh → Connaught Place). Wait for the plan. The panel shows
   the fastest gap and the selected Dhundh gap, the trade-off chart and the path list. Click
   **Lucknow**, then choose **Hazratganj** as pickup and **Mahanagar** as drop (they are the
   Lucknow defaults).
3. **Planner, Lucknow Hazratganj → Mahanagar, default route.** Wait for `Mariyam Hospital` to
   appear in the place list (the previous Delhi plan stays on screen for a moment while the
   Lucknow plan loads).
   - Longest gap · fastest: **2.8 km** (`4.4 km · 8 min`, fastest arrival 6:08)
   - Longest gap · Dhundh: **960 m** (`5.5 km · 14 min`)
   - Extra time: **+6 min**; Arrival: **6:14**
   - Slider: `Never more than 1 km without a place to stop`
   - Trade-off line: `Path E: +6 min, 7 places to stop instead of 3 (6 spots instead of 3),
     longest gap 2.8 km → 960 m.`
   - Places on this path: `6 of 7 within 300 m by road`, with `Checked on mapped roads.
     Entrances are not checked.`
   - Place list (numbers in riding order): 1 Mariyam Hospital · hospital · 23 m
     (`may need a longer detour`), 2 Unnamed · fuel station · 1056 m, 3 Indira Gandhi Eye Hospital
     And Research Centre · hospital · 1864 m, 4 Awanti Bai Mahila Hospitals · hospital · 2871 m,
     5 Balrampur Hospital,Lucknow ( District Hospital ) · hospital · 2920 m, 6 K.K Hospital ·
     hospital · 4068 m, 7 Daliganj Hospital · hospital · 5052 m.
   - On the map: amber markers with a symbol for the kind (cross = hospital, pump = fuel station,
     capsule = pharmacy, P = parking) and the number 1–7; the longest gap is labelled
     `2.8 km without a mapped place`. Hover a row and its marker gets a ring; hover a marker and
     its row is highlighted. Click marker 6 (or row 6): the card shows **K.K Hospital**, hospital,
     `hours not confirmed`, along route `4.1 km`, by road `0 m from the route`, the two
     OpenStreetMap links (new tab, `rel="noopener"`) and a **Report** button.
   - Conditions: `Measured at Lucknow airport, 9:30 PM: visibility 1500 m · mist` and the modelled
     air quality (PM2.5 62 µg/m³ · US AQI 180 on this run); both are for the whole area.
4. **Report K.K Hospital closed.** In the place list, row 6 → **Report** → **Closed**. Wait for
   the new plan (the router takes several seconds; `Planning…` shows).
   - Longest gap · Dhundh: **1.3 km** (`5.9 km · 13 min`); Extra time: **+5 min**; Arrival: **6:13**
   - Status box: `1 place left out: K.K Hospital, reported closed 1 min ago.`
   - On the map K.K Hospital is a grey marker labelled `K.K HOSPITAL · REPORTED CLOSED 1 MIN AGO`
     with no number; the remaining places are renumbered 1–6 (Noor Hospital 3243 m and Sahar
     Hospital 3999 m are now 4 and 5, Daliganj Hospital 5413 m is 6).
5. **Report K.K Hospital open again.** In the status box → **Report** → **Open**. Wait for the
   plan. The numbers return to **960 m**, **+6 min**, **6:14**; K.K Hospital is back as number 6
   and the left-out box disappears.
6. **For apps tab at 6 minutes and 200 m.** Click **For apps**. Extra minutes is **+6 min** by
   default; click **200 m** under the fog pause rule and wait for the rule plan.
   - `Now: 1.5 km at Lucknow airport, 9:30 PM. New orders can go out.` (status `go`; it would say
     `New orders would be held.` when visibility is under 200 m)
   - `In the last 14 days, 7 of 70 hours between 5 and 9 AM were under 200 m at this airport.`
   - Trips with a better route: **67 of 100**; average extra time **+1.9 min**; average extra
     distance **+0.61 km**; typical longest gap **3.3 km → 2.5 km**.
   - This trip under the same rule: Rider gets `14.2 min, longest gap 960 m, 6 separate spots`;
     Customer `Arriving 6:14 · +6 min for the fog route`.
   - Open **See the API call**: request has `max_extra_minutes: 6` and `pause_below_m: 200`;
     response `recommended` has `path: "1000"`, `longest_gap_m: 958`, `backup_gap_m: 2002`,
     `places: 7`, `spots: 6`, `changed: true`, and `dispatch.status: "go"`.
7. **Briefing.** Click **Rider** (Rider view). The spoken briefing (English) reads:
   `This route takes about 14 minutes. It passes 6 separate spots where you could stop. The
   longest stretch with no mapped place to stop is about 1.0 kilometres. It starts 1.9 kilometres
   after you leave. The last place before it is Indira Gandhi Eye Hospital And Research Centre.
   Opening hours are not confirmed. If the fog is very thick, wait before you leave.`
8. **Start ride.** Click **Planner**, then **Start ride** in the footer. The map tilts and the
   HUD shows `Next mapped stop: 870 m` (Unnamed, fuel station), `Gap ahead: 870 m`,
   `LIMIT 1 KM`, `5.5 km · 14 min`, `ARRIVING 6:14`, pause/speed controls, and
   `Simulated ride · not live navigation`. Click **End ride**.
9. **Send to phone.** Click **Rider**, then **Send to phone**. The panel shows a QR code (drawn
   in the browser), an **Open in Google Maps** button, `Set it up before you ride.` and
   `Google Maps may choose slightly different roads between points. Check the route before
   leaving.` The link is:
   `https://www.google.com/maps/dir/?api=1&origin=26.84670,80.94620&destination=26.87600,80.92700&waypoints=26.85278,80.93320%7C26.85460,80.92895%7C26.86006,80.92351&travelmode=two-wheeler`
   (184 characters, 3 waypoints, no `dir_action`). Opened in Chrome, Google Maps shows the start,
   the three stops in order, the destination, and two-wheeler mode.

## Clean up test reports

After the demo, delete every report from the local table (standard library only, no AWS account):

```powershell
python backend/scripts/delete_local_reports.py
```

It prints the number deleted. Check with:

```powershell
Invoke-RestMethod "http://127.0.0.1:3000/reports?city=lucknow"
Invoke-RestMethod "http://127.0.0.1:3000/reports?city=delhi"
```

Both should return `"reports": []`. (Removing the `dhundh-dynamodb-local` container also clears
the in-memory table, but then run the start script again to recreate it.)

## Delays seen in the dress rehearsal

The local `sam local` process handles one request at a time, and the `/conditions` request waits
up to 3 seconds for the airport feed. On this machine that made the plan appear in about 6–7
seconds when `/conditions` was also in flight (landing page about 0.8–1.3 s; opening `/app`
about 1.1–2.2 s; tabs and buttons without a plan call under 1.1 s). Reporting K.K Hospital closed
re-planned in about 6–8 seconds (the search has more work when a place is left out); reporting it
open took about 5–6 seconds; the For apps rule plan took about 6–11 seconds. All of these show
`Planning…` (and `Waking the router…` after 3 s); the numbers are correct once the plan arrives.

Two small layout fixes were made during the rehearsal: the Dhundh route label was moved along
the route so it no longer overlaps the longest-gap label, and the pickup/drop label flips to the
left of its dot near the right edge so it is not cut off (including at 390 px).

## If something fails

- **Docker is not running** — start Docker Desktop, wait for "Running", run the script again.
- **Port 3000 has an older Dhundh API** — the script stops with
  `Port 3000 is running an older Dhundh API (...; current code is ...) in <process> (PID ...).
  Close that window or stop that process, then run this script again.` Close that window (or
  stop that process) yourself and run the script again; it never stops it for you.
- **Port 3000 is used by something that is not Dhundh** — the script names the process and asks
  you to free the port.
- **Ports 5173 and 4173 are both in use** — the script prints the owners; close one and rerun.
- **`sam local` window shows an error or `/health` never answers** — check that Docker Desktop
  is running; the first start can take a minute. Close the `sam local` window the script opened
  and rerun.
- **`reports` is missing from `/health` features** — DynamoDB Local is not reachable; run
  `python backend/scripts/create_local_reports_table.py` and check the container
  `dhundh-dynamodb-local` on port 8000.
- **A report returns `409 repeat_report`** — the same status was sent for the same place less
  than 30 seconds ago; send the other status (a correction replaces the latest report) or wait.
- **Send to phone QR does not scan** — make the panel a little larger or zoom the browser; the
  QR is drawn from the same link as the button. The link contains only coordinates and nothing
  is sent until it is opened.
- **Google Maps opens a different road between two points** — expected; the panel says so. Our
  waypoints are the middle of the stretches where the selected route differs from the fastest
  route, chosen on our mapped roads and speeds.
