# Dhundh — in fog, the fastest route is not the one you want.

Dhundh is a router for delivery riders that finds the quickest route that never goes far without a mapped place to stop.

LIVE_URL_PLACEHOLDER

VIDEO_URL_PLACEHOLDER

![Dhundh landing page](docs/readme/landing-hero.png)

## The problem

On a foggy winter morning visibility can drop to tens of metres. A rider may need to stop, and the fastest route can run for kilometres with no mapped place to stop. On 31 December 2025, gig and delivery workers held a nationwide strike. The unions' demands were about pay, an end to 10-minute delivery targets, social security and safer working conditions. The same morning, dense fog was reported across Delhi-NCR ([The Quint](https://www.thequint.com/amp/story/news/breaking-news/gig-workers-nationwide-strike-disrupts-delivery-services), [Business Today](https://www.businesstoday.in/india/story/dense-fog-blankets-delhi-ncr-airport-imposes-cat-iii-protocols-indigo-air-india-issue-advisories-508786-2025-12-31)). It left us with a smaller question: when a rider has to stop, is there anywhere to stop?

## What it does

- **Gap-limited router.** You give a limit in metres; Dhundh returns the quickest route that never travels further than that limit without passing a mapped place to stop.
- **Minutes-for-metres curve.** A slider moves the gap limit from 3 km down to 800 m and shows the time each limit costs. Some limits are infeasible on the mapped data, and the app says so.
- **Comparing paths.** Between two points the planner lists each route it found as Path A, Path B and so on, with minutes, longest gap and mapped places to stop (with a breakdown by kind and how many are tagged 24/7). A short line calls out when a slightly slower path has more places to stop and a smaller longest gap, and a small chart plots minutes against longest gap.
- **Rider and customer screens.** Both show the route and its arrival time; the arrival time updates as the limit changes.
- **Simulated ride.** A ride playback with Top and Angled camera views, a live HUD with the next mapped stop ahead, and play/pause and speed controls. It is a simulation, not live navigation.
- **Blind-spot map.** Every road is coloured by its distance to the nearest mapped place to stop, city-wide for Delhi and Lucknow.
- **Separate spots, area conditions and optional parking.** Each path also shows how many separate spots it passes (places within 200 m of each other along the road count as one). Under the departure time the planner shows measured airport visibility and modelled air quality for the whole area. A switch that starts off can also count mapped parking areas.

Every route also reports a **backup gap** — the worst longest gap if any one of its places is closed — and the planner can search for routes that hold a gap limit even then (a separate `backup_routes` list). The delivery-app rule (`max_extra_minutes`, 0–15) turns the comparison into one route; on 100 simulated trips per city with 6 extra minutes allowed it changed the route on 62 of 100 Delhi trips (median longest gap 3.4 km → 2.3 km) and 67 of 100 Lucknow trips (3.3 km → 2.5 km), at an average of +1.7 and +1.9 minutes per trip. A spoken briefing in English or Hindi can be read aloud in the browser before leaving, using the selected path's numbers only. The backend also runs locally on AWS SAM (see [docs/RUN_LOCAL_AWS.md](docs/RUN_LOCAL_AWS.md)).

- **Rider reports.** Riders can report a mapped place as open, closed or could not enter; the latest report counts for 3 hours and a closed or could-not-enter place is left out of the next plan (the merged place, with reset nodes kept only where another usable place is within 100 m). Reports are stored in Amazon DynamoDB, which runs locally on DynamoDB Local, and `/health` lists `reports` only when storage works.
- **Fog pause rule.** An optional `pause_below_m` on `/plan` (50, 200, 500 or 1000 m) returns a `dispatch` answer of hold, go or unknown from the latest airport visibility, without changing the routes; the `For apps` tab shows the setting, the current reading and how many 5–9 AM hours in the last 14 days were under it.
- **Road access check.** Each place on a route also reports `road_access_m`, the shortest road distance following one-way streets from the route to the road point nearest the place (up to 400 m), and each route reports `places_reachable`; the planner shows `6 of 7 within 300 m by road`, marks the others `may need a longer detour`, and this is information only — it does not change the gap, the counts or the ranking.
- **A map that explains itself.** On the selected route each place is an amber marker with a plain SVG symbol for its kind (hospital, fuel station, pharmacy, parking) and its number in riding order; hovering or selecting a row in the list highlights its marker and the other way round, clicking a marker opens a card with hours, distance along the route, road access, OpenStreetMap links and Report, and the longest gap is labelled on the map as e.g. `1.2 km without a mapped place`.
- **Send to phone.** The Rider tab shows a QR code (drawn in the browser with the MIT-licensed `uqr` package, no outside service) and an `Open in Google Maps` button for the selected route, with at most three waypoints on the middle of the stretches where it differs from the fastest path; the link holds only coordinates and nothing is sent until the rider opens it.
- **Build id.** `/health` includes a short hash of the backend Python files, and `scripts/start-demo.ps1` compares it with the current code before reusing an API already on port 3001, stopping with the process name if it is stale instead of running old code.

## Real results

Numbers below are read from `src/data/story.json` (captured from the live router on 17 December 2026) and the blind-spot summaries in the same file and in `backend/data/*_full/blindspot_summary.json`.

**Lucknow story trip — Hazratganj to Mahanagar (3.8 km straight line):**

| Route | Time | Longest gap without a mapped place to stop |
| --- | --- | --- |
| Fastest (4.4 km of road) | 8.4 min | 2,811 m |
| Dhundh at 1.5 km limit | 13.1 min | 1,223 m |
| Extra time for the Dhundh route | +4.7 min | |

The 800 m option is infeasible for this trip on the mapped data within the 4 km corridor. At a 1 km limit the route takes 14.2 min with a longest gap of 958 m (+5.8 min).

**Delhi — share of mapped road length near a mapped place to stop:**

- 42.2% of road length is within 800 m of a mapped place to stop.
- 65.1% of road length is within 1.5 km of one.
- Total mapped road length: 27.78 million metres.

**Lucknow:** 33.6% within 800 m and 58.6% within 1.5 km (7.38 million metres of mapped road).

**Stops and graph size (definition B, mapped places):**

| City | Mapped places to stop | Hospitals | Fuel stations | Pharmacies | Graph nodes | Directed edges |
| --- | --- | --- | --- | --- | --- | --- |
| Delhi | 1,787 counting (1,835 mapped in total) | 899 | 484 | 452 | 918,661 | 1,364,835 |
| Lucknow | 326 counting (328 mapped in total) | 262 | 43 | 23 | 248,023 | 350,709 |

## How it works

**Definition of a place to stop.** The app and API default to **definition B**, labelled `mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)`: a hospital, fuel station or pharmacy mapped in OpenStreetMap counts, whether or not its opening hours are mapped. **Definition A** also exists in the backend: a hospital, or a fuel station or pharmacy whose `opening_hours` is exactly `24/7`. The site requests definition B.

**The search.** The graph is the OpenStreetMap drive network, with every road split into pieces of at most 50 m. Travel time comes from a two-wheeler speed table by road type (`maxspeed` is ignored; trunk 40 km/h, primary 35, secondary 30, tertiary 25, unclassified 20, residential 18, service 12, living street 10 km/h). The gap-limited search is a label-setting Dijkstra over states `(junction, distance since the last mapped stop)`. A state keeps only labels that are not worse on both time and gap than another label for the same state (Pareto dominance), and the gap resets to zero at every stop node. A stop counts if it is within 100 m (straight line) of the road. Gap-limited options search only within a corridor of 2 km, doubled to 4 km, around the straight line between pickup and drop, and all gap-limited options share a 12-second time budget. The fastest route is a plain Dijkstra on time. Trips longer than 8 km straight line are rejected.

**The backup gap and backup routes.** The backup gap of a path is the worst longest gap over every case where exactly one of its places is closed; places are merged city-wide (same kind, within 60 m, same or missing name), and a reset node near two places still resets when one closes. The backup-limited search is a new label-setting search over states `(time, g1, p, g2)` that enforces the limit during the search itself. The base problem is also known in research as the weight-constrained shortest path problem with replenishment (Smith, Boland and Waterer, Computers & Operations Research, 2012); we do not claim to have invented it.

**The data.** City data is prepared on a laptop with OSMnx and uploaded to Amazon S3. The router is built for AWS Lambda and called through an HTTP API on Amazon API Gateway; while the AWS account is under review it runs locally on AWS SAM (see [docs/RUN_LOCAL_AWS.md](docs/RUN_LOCAL_AWS.md)).

## Architecture

The API is built for AWS Lambda, API Gateway and S3; while the AWS account is under review it runs locally on AWS SAM.

```mermaid
flowchart LR
  prep["Laptop prep (Python 3.12, OSMnx)"] -->|uploads city data| s3["Amazon S3"]
  amplify["AWS Amplify Hosting"] -->|serves static site| browser["Browser (React + MapLibre GL)"]
  browser -->|GET /cities, POST /plan| gw["Amazon API Gateway (HTTP API)"]
  gw --> fn["AWS Lambda (Python router)"]
  fn -->|reads city data| s3
  loc["Amazon Location Service"] -->|base map tiles| browser
```

| AWS service | What it does here | Region |
| --- | --- | --- |
| AWS Lambda | Runs the gap-limited router (`dhundh-api`, Python 3.12, arm64) | ap-southeast-2 |
| Amazon API Gateway | HTTP API the site calls (`GET /health`, `GET /cities`, `POST /plan`) | ap-southeast-2 |
| Amazon S3 | Stores the prepared road graphs, stops and city metadata | ap-southeast-2 |
| Amazon DynamoDB | Stores rider reports (city, place id, status, time, expiry); runs locally on DynamoDB Local | ap-southeast-2 |
| AWS Amplify Hosting | Serves the static site | ap-southeast-2 |
| Amazon Location Service | Base map style when an API key is configured; without a key the site draws its own dark style over OpenFreeMap vector tiles | ap-southeast-2 |

## Honest limits

- **Whole cities only.** Delhi and Lucknow are the only cities; the rest of the country is not covered.
- **No live traffic.** Travel times come from fixed assumed speeds, not traffic.
- **Simulated rides and simulated trips, not live navigation.** The ride is a playback of a computed route.
- **Mapped places only.** OpenStreetMap may be missing some hospitals, fuel stations and pharmacies, and hours are not confirmed for many fuel stations and pharmacies. Definition B counts them regardless of hours.
- **Gaps of about 1–2 km are what the data supports, not 800 m.** Most Delhi and Lucknow roads are more than 800 m from a mapped place to stop, and an 800 m limit is often infeasible.
- **The greedy rest-point idea was tested and dropped.** On 300 simulated Delhi trips at a 1.5 km limit, the best single candidate stop fixed 4 of 300 trips (1.3%) (`backend/data/delhi_full/rest_point.log`).
- **Trips are capped at 8 km** straight line.
- **The AWS account is on the free plan and runs in Sydney** (`ap-southeast-2`), far from Delhi and Lucknow. The API is throttled (5 requests per second, burst 10).
- **Area conditions are for the whole area, not for a road or a path.** The airport report is one point and the forecast grid cells are several kilometres wide, so they cannot compare routes.
- **Air quality is modelled, not measured.** It comes from CAMS via Open-Meteo, which is free for non-commercial use only.
- **Parking access is mostly not confirmed.** The optional parking areas are mapped in OpenStreetMap, and public access is not confirmed for most of them.
- **One closed place at a time.** The backup gap and backup routes assume exactly one place is closed, not several; hours and entrances are not checked.
- **Straight-line reach is not the same as road access.** A place still counts in the gap when the route passes within 100 m of it in a straight line, even if it is across a divided road or under a flyover; the separate road access check (`road_access_m`, following one-way streets up to 400 m, and `places_reachable` at 300 m) says how far a rider would need to go by mapped road, marks the others `may need a longer detour`, and does not change the gap, counts or ranking. Entrances are not checked.
- **Simulated trips, not real orders.** The delivery-app rule numbers come from 100 simulated trips per city (seed 20261218, 1.5–6 km straight line, definition B, without parking areas).
- **Reports are not verified.** Anyone can send a report without signing in; a real launch would need rider sign-in. Reports count for 3 hours and only the latest report for a place wins.
- **One airport reading for the whole city.** The fog pause rule uses one airport's measured visibility, not each road, and is a company rule rather than live navigation.

## Run it locally

Prerequisites: Node.js (with npm) and Python 3.12.

```bash
npm install
cp .env.example .env     # set VITE_API_URL to the API base URL; map key values are optional
npm run dev              # http://localhost:5173
npm run build            # type-check and build to dist/
npm run preview          # serve the production build
```

`.env.example` values:

- `VITE_API_URL` — the API Gateway base URL from the SAM stack output (`ApiUrl`).
- `VITE_AWS_LOCATION_KEY` — optional Amazon Location Service API key; leave blank to use the built-in OpenFreeMap base style.
- `VITE_AWS_REGION` — region for the Amazon Location endpoint (`ap-southeast-2`).

Backend data preparation and tests (laptop only; `backend/dhundh` itself uses the Python standard library):

```bash
py -3.12 -m venv .venv
.venv/Scripts/python -m pip install -r backend/prep/requirements.txt
.venv/Scripts/python -m pytest backend/tests
```

Data preparation scripts are in `backend/prep/` (`prepare_area.py`, `prepare_citywide.py`) and the city scripts in `backend/scripts/`. To run the API locally with AWS SAM (Docker Desktop and SAM CLI), follow [`docs/RUN_LOCAL_AWS.md`](docs/RUN_LOCAL_AWS.md). For deploying the API stack, see [`backend/DEPLOY.md`](backend/DEPLOY.md).

## Built with AI

- **Claude Code** (run through Fireworks Nexus) for coding.
- **Claude** for planning and review.

All project code was written after the hackathon opened on 17 December 2026.

## Credits and licence

- Code: MIT licence — see [`LICENSE`](LICENSE).
- Third-party credits: see [`NOTICE.md`](NOTICE.md).
- Map data: © OpenStreetMap contributors, Open Database License (ODbL) — see [`backend/data/LICENSE-DATA.md`](backend/data/LICENSE-DATA.md) and https://www.openstreetmap.org/copyright.
- Visibility: airport report (METAR) via NOAA Aviation Weather Center. Air quality: CAMS via Open-Meteo (CC BY 4.0).

## Screenshots

| Ride (Angled view, simulated) | Planner |
| --- | --- |
| ![Simulated ride in Angled view](docs/readme/ride.png) | ![Planner for Delhi](docs/readme/planner.png) |

![Blind-spot map for Lucknow](docs/readme/blind-spot-map.png)
