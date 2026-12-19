# Dhundh: gap-limited route planning for delivery riders in fog

Dhundh (Hindi for fog) is a routing engine and decision-support interface for two-wheeler delivery riders working in low-visibility conditions. Given a pickup point, a drop point and a maximum distance, it returns the quickest road route that never travels farther than that limit without passing a mapped place where a rider could safely pull over.

The project is motivated by a simple gap in conventional navigation: a route planned only for speed does not check whether there is anywhere to stop along the way, and it does not consider the visibility conditions the rider will face. Dhundh makes safe stopping opportunities explicit, shows the measured visibility and air quality for the area, and helps the rider or the delivery platform choose a route with safer places to stop rather than one that merely minimises travel time. Extra minutes are treated as a constraint on that choice, not as the goal.

LIVE_URL_PLACEHOLDER

VIDEO_URL_PLACEHOLDER

![Dhundh landing page](docs/readme/landing-hero.png)

## 1. Problem statement

In dense winter fog, visibility on Delhi and Lucknow roads can fall to tens of metres. If a rider needs to stop, stopping on the carriageway is dangerous because a following vehicle cannot see them in time. Delhi Traffic Police advice in dense fog is to pull into a proper place, such as the parking lot of a local business. A route planned only for speed has no knowledge of where such places are.

The scale of the risk is significant. In 2025, fog and mist crashes killed 17,015 people in India across 37,513 accidents. This figure counts all vehicles on all roads, not delivery riders alone, but it establishes the hazard context in which riders operate.

Riders themselves raised the issue before the nationwide gig-worker strike of 31 December 2025. Workers asked platforms to stop service after 11 PM in heavy fog, among other requests. The strike itself was mainly about pay, an end to 10-minute delivery targets, social security and safer working conditions. Dense fog was reported across Delhi-NCR on the same morning ([The Quint](https://www.thequint.com/amp/story/news/breaking-news/gig-workers-nationwide-strike-disrupts-delivery-services), [Business Today](https://www.businesstoday.in/india/story/dense-fog-blankets-delhi-ncr-airport-imposes-cat-iii-protocols-indigo-air-india-issue-advisories-508786-2025-12-31)).

Dhundh addresses a narrower technical question within that context: when a rider has to stop, is there anywhere to stop, and what does it cost in time to stay close to such places?

## 2. Solution overview and how Dhundh helps

Dhundh compares the routes between two points before the ride:

- Path A may be the quickest route but pass few safe places to stop.
- Path B may take about five minutes longer and have safe places to stop all along, which matters more when visibility is low.
- Sometimes Path A is already the best on every measure, and Dhundh says so rather than recommending an unnecessary detour.

The objective is safety in poor visibility, not the addition of time for its own sake. Dhundh reduces the length of stretches without a mapped place to stop, surfaces the current visibility and air quality for the area, and reports how each option affects the rider's exposure.

The system provides the following capabilities:

- **Gap-limited routing.** The user supplies a limit in metres, and Dhundh returns the quickest route that never travels farther than that limit without passing a mapped place to stop.
- **Minutes-for-metres curve.** A slider moves the gap limit from 3 km down to 800 m and shows the travel time each limit costs. Limits that are infeasible on the mapped data are reported as infeasible rather than approximated.
- **Path comparison.** The planner lists each route it found as Path A, Path B and so on, with travel time, longest gap, mapped places to stop, a breakdown by kind and the count tagged 24/7. A short summary calls out when a slightly slower path has more places and a smaller longest gap, and a chart plots minutes against longest gap.
- **Rider and customer views.** Both show the route and arrival time, and the arrival time updates as the limit changes.
- **Simulated ride.** A playback of a computed route with Top and Angled camera views, a HUD showing the next mapped stop ahead, and play, pause and speed controls. This is a simulation, not live navigation.
- **Blind-spot map.** Every road is coloured by its distance to the nearest mapped place to stop, city-wide for Delhi and Lucknow.
- **Separate spots, area conditions and optional parking.** Each path reports how many separate spots it passes, where places within 200 m of each other along the road count as one. Measured airport visibility and modelled air quality are shown for the whole area. A switch that starts off can also count mapped parking areas.
- **Backup gap and backup routes.** Every route reports the worst longest gap if any one of its places is closed. The planner can search for routes that hold a gap limit even after a single closure.
- **Delivery-app rule.** A configurable `max_extra_minutes` value from 0 to 15 acts as a ceiling, and the rule selects the safest qualifying route: the one with the shortest longest gap and at least as many separate spots as the fastest route.
- **Spoken briefing.** A briefing in English or Hindi can be read aloud in the browser before departure, using only the selected path's numbers.
- **Rider reports.** Riders can report a mapped place as open, closed or could not enter. The latest report counts for three hours, and a closed or inaccessible place is left out of the next plan.
- **Fog pause rule.** An optional `pause_below_m` setting returns a dispatch decision of hold, go or unknown from the latest airport visibility, without changing the routes.
- **Road access check.** Each place reports the shortest road distance from the route to the place, following one-way streets, and each route reports how many places are within 300 m by road.
- **Explainable map.** Places are shown as numbered markers with symbols by kind, linked bidirectionally to the place list, with a detail card, OpenStreetMap links and a report action. The longest gap is labelled directly on the map.
- **Send to phone.** The rider view shows a QR code drawn in the browser and a Google Maps link for the selected route, with at most three waypoints on the stretches where the route differs from the fastest path.
- **Build identity.** `/health` includes a short hash of the backend Python files so that the local start script can detect a stale API process.

## 3. System architecture

The system separates a static browser application from a serverless Python routing API. City data is prepared offline and stored as compact files. The browser performs no routing itself; it calls the API for plans and renders the result on MapLibre GL.

```mermaid
flowchart LR
  prep["Offline data preparation (Python 3.12, OSMnx)"] -->|uploads city graphs, stops, summaries| s3["City data store (Amazon S3 or local folder)"]
  browser["Browser (React 19, TypeScript, MapLibre GL, Tailwind)"] -->|GET /cities, POST /plan, GET /conditions, GET and POST /reports| gw["API Gateway HTTP API (or sam local)"]
  gw --> fn["Routing Lambda (Python 3.12, standard library router)"]
  fn -->|reads graph and stop files| s3
  fn -->|reads and writes rider reports| ddb["Amazon DynamoDB (or DynamoDB Local)"]
  fn -->|METAR visibility, 10 minute cache| metar["NOAA Aviation Weather Center"]
  browser -->|base map tiles| tiles["Amazon Location Service or OpenFreeMap"]
  browser -->|modelled air quality| cams["CAMS via Open-Meteo"]
  amplify["AWS Amplify Hosting"] -->|serves static site| browser
```

| Layer | Components | Responsibility |
| --- | --- | --- |
| Presentation | React 19, TypeScript, Vite, Tailwind CSS, MapLibre GL JS, GSAP, Lenis, uqr | Landing narrative, planner, rider and customer views, blind-spot map, delivery-app panel, briefing, QR code and map interaction |
| API | AWS Lambda handler (`backend/lambda_src/app.py`) | Request validation, city loading, routing orchestration, conditions and reports endpoints |
| Routing core | `backend/dhundh/` modules | Graph loading, fastest path, gap-limited search, backup-limited search, scoring, road access and build identity |
| Data preparation | `backend/prep/` and `backend/scripts/` | OpenStreetMap download, graph construction, blind-spot analysis, fleet-policy evaluation and data upload |
| Storage | Amazon S3, Amazon DynamoDB, local filesystem | Prepared city graphs and stops; rider reports with time-to-live expiry; local SAM data directory |
| External feeds | NOAA Aviation Weather Center, CAMS via Open-Meteo, OpenFreeMap or Amazon Location Service | Measured airport visibility, modelled air quality and base map tiles |

The routing core uses only the Python standard library, which keeps the Lambda deployment small and free of native dependencies. OSMnx, GeoPandas, Shapely and NetworkX are used only on the laptop during data preparation.

## 4. AWS architecture

The API is designed for AWS Lambda, Amazon API Gateway, Amazon S3 and Amazon DynamoDB in the `ap-southeast-2` (Sydney) region, with AWS Amplify Hosting for the static site. While the AWS account is under review, the same handler runs locally on AWS SAM with local data files and DynamoDB Local, so the application is fully demonstrable without cloud credentials.

```mermaid
flowchart TB
  subgraph Client["Client"]
    user["Browser"]
    amp["AWS Amplify Hosting (static site)"]
    loc["Amazon Location Service (optional map style)"]
    user -->|loads site| amp
    user -->|map tiles| loc
  end

  subgraph Edge["API edge"]
    apigw["Amazon API Gateway HTTP API (throttle 5 rps, burst 10)"]
  end

  subgraph Compute["Compute"]
    lambda["AWS Lambda dhundh-api (python3.12, arm64, 2048 MB, 29 s)"]
    logs["Amazon CloudWatch Logs (14 day retention)"]
    lambda --> logs
  end

  subgraph Storage["Storage"]
    bucket["Amazon S3 bucket dhundh-data-account-ap-southeast-2 (private)"]
    table["Amazon DynamoDB table (on-demand, TTL on expiry)"]
  end

  subgraph External["External data"]
    metar["NOAA Aviation Weather Center METAR"]
    cams["CAMS via Open-Meteo"]
  end

  user -->|HTTPS JSON| apigw
  apigw --> lambda
  lambda -->|GetObject, read-only| bucket
  lambda -->|GetItem, PutItem, Query| table
  lambda -->|HTTPS, 3 s timeout| metar
  user -->|air quality request| cams
```

| AWS service | Configuration in this project | Role |
| --- | --- | --- |
| AWS Lambda | Function `dhundh-api`, Python 3.12, arm64, 2048 MB, 29 s timeout, read-only S3 policy and DynamoDB read, write and query policy | Runs the routing engine and all API routes |
| Amazon API Gateway | HTTP API `DhundhApi`, proxy route `ANY /{proxy+}`, CORS for local and preview origins, throttling 5 requests per second and burst 10 | Public HTTP entry point for the browser |
| Amazon S3 | Bucket `dhundh-data-<account-id>-ap-southeast-2`, all public access blocked, versioning suspended | Stores prepared city graphs, stop sets, metadata and blind-spot summaries |
| Amazon DynamoDB | Table with partition key `city`, sort key `place_id`, on-demand billing, time-to-live on `expiry` | Stores rider reports; only city, place id, status, time and expiry are stored |
| Amazon CloudWatch Logs | Log group `/aws/lambda/dhundh-api`, 14 day retention | Captures one summary line per request and one line per error, without coordinates |
| AWS Amplify Hosting | Static hosting for the built Vite site | Serves the landing page and planner |
| Amazon Location Service | Optional base map style when an API key is configured; OpenFreeMap vector tiles otherwise | Renders the base map |
| AWS SAM | `template.yaml` at the repository root for local execution; `backend/template.yaml` for deployment | Reproduces the API Gateway, Lambda, S3 and DynamoDB stack locally and in the cloud |

The deployed stack is created only through `backend/template.yaml`. The local stack in the repository root exposes the same handler through an HTTP API, sets `DHUNDH_LOCAL_DATA_DIR=/var/task/data` so that the handler reads city files from the local build folder and never creates an S3 client, and points DynamoDB variables at DynamoDB Local with obviously fake credentials. Deployment and rollback steps are documented in [`backend/DEPLOY.md`](backend/DEPLOY.md); local SAM instructions are in [`docs/RUN_LOCAL_AWS.md`](docs/RUN_LOCAL_AWS.md).

## 5. Request workflow

A plan request is stateless from the browser's perspective. The API validates the request, loads the relevant city data once per execution environment, runs several bounded searches, and returns routes, gap measurements, place details and optional policy outputs in a single JSON response.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant G as API Gateway or sam local
  participant L as Lambda handler
  participant D as City data store
  participant R as Routing core
  participant Y as DynamoDB reports
  participant W as METAR feed

  B->>G: POST /plan with city, pickup, drop, definition, options
  G->>L: Forward JSON request
  L->>L: Validate body size, fields, bounding box and trip length
  L->>D: Load city graph, stops and metadata if not already loaded
  L->>Y: Read current reports for the city (if configured)
  Y-->>L: Latest report per place, filtered to three hours
  L->>R: Run fastest Dijkstra on travel time
  R-->>L: Fastest route, gap, places and backup gap
  L->>R: Run gap-limited searches for each limit within 12 s budget
  R-->>L: Feasible routes or infeasible and budget markers
  L->>R: Run help-route searches within 3 s budget
  L->>R: Run backup-limited searches within 6 s budget
  L->>R: Compute road access, spots and optional recommendation
  L->>W: Read airport visibility for pause rule (if requested)
  W-->>L: Latest METAR observation
  L-->>G: Plan JSON with routes, places, dispatch and recommended
  G-->>B: 200 response with CORS headers
  B->>B: Render paths, markers, chart and arrival time
```

The handler supports five routes:

| Route | Method | Purpose |
| --- | --- | --- |
| `/health` | GET | Health, region, build id, loaded cities, optional features and runtime marker |
| `/cities` | GET | City metadata, bounding boxes, presets, definitions, limits and blind-spot summaries |
| `/plan` | POST | Fastest route, gap-limited options, help routes, backup routes, recommendation and optional dispatch decision |
| `/conditions` | GET | Measured airport visibility and weather category for a city |
| `/reports` | GET, POST | Read current rider reports or submit a report for a mapped place |

The complete request and response contract, including error codes and optional fields, is documented in [`backend/API.md`](backend/API.md).

## 6. Routing methodology and how Dhundh helps routes

### 6.1 Road graph and travel time

The road graph is derived from the OpenStreetMap drive network. Motorways and motorway links are removed, one-way restrictions are preserved, the largest strongly connected component is kept, and every edge longer than 50 m is split into segments of at most 50 m with travel time divided in proportion to length. Travel time uses a fixed two-wheeler speed table by road type; `maxspeed` is ignored.

| `highway` tag | Assumed speed |
| --- | --- |
| trunk | 40 km/h |
| primary | 35 km/h |
| secondary | 30 km/h |
| tertiary | 25 km/h |
| unclassified | 20 km/h |
| residential | 18 km/h |
| living_street | 10 km/h |
| service | 12 km/h |
| anything else | 18 km/h |

### 6.2 Definitions of a place to stop

The application and API default to **definition B**, labelled `mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)`. Under definition B, a hospital, fuel station or pharmacy mapped in OpenStreetMap counts whether or not its opening hours are mapped.

**Definition A** is strict: a hospital counts, and a fuel station or pharmacy counts only when its `opening_hours` tag is exactly `24/7`.

**Definition P** is optional and off by default in the application. It adds mapped parking areas (`amenity=parking` or `motorcycle_parking`, with private and on-road areas filtered during data preparation) to definition B. It is available for a city only when its optional `reset_P.json` and `stops_P.geojson` files exist.

A place counts as reachable from a route when the route passes within 100 m of it in a straight line. A graph node within that radius is a reset node, and the gap resets to zero there.

### 6.3 Gap-limited search

The gap-limited route is computed as a label-setting Dijkstra over states `(junction, distance since the last mapped stop)`. For each state, the search keeps only labels that are not worse on both travel time and accumulated gap than another label for the same state, which is Pareto dominance. The gap resets at every reset node. The search returns the minimum-time route whose gap never exceeds the requested limit, or reports that no such route exists within the search corridor.

The gap-limited options search only within a corridor around the straight line between pickup and drop: first 2 km, then 4 km if needed, never the whole city. All gap-limited options share a 12-second time budget. If the budget expires, remaining limits are returned with `feasible: null` and reason `time_budget`, and the response is marked `partial: true`. Trips longer than 8 km in a straight line are rejected with `too_far`.

The fastest route is a plain Dijkstra on travel time and is computed before the gap-limited budget starts. It always receives a route when the points snap to the graph.

```mermaid
flowchart TD
  A["Receive pickup, drop, definition"] --> B{"Inside city bbox and within 300 m of a road?"}
  B -->|No| E1["422 outside_area or no_road_nearby"]
  B -->|Yes| C{"Straight-line distance at most 8 km?"}
  C -->|No| E2["422 too_far"]
  C -->|Yes| D["Remove places reported closed or no_entry in the last 3 hours"]
  D --> F["Run plain Dijkstra for fastest route"]
  F --> G["Score longest gap, places, near spans, backup gap and road access"]
  G --> H["For each limit from 3000 m down to 800 m"]
  H --> I["Label-setting Dijkstra over junction and gap, Pareto dominance"]
  I --> J{"Feasible within 2 km or 4 km corridor?"}
  J -->|Yes| K["Record option and continue to next limit"]
  J -->|No| L["Mark this and all smaller limits infeasible"]
  K --> M["Help routes: Dijkstra weighted by proximity to reset nodes, 3 s budget"]
  L --> M
  M --> N["Backup routes: label-setting search over time, g1, place p and g2, 6 s budget"]
  N --> O["Optional recommendation from max_extra_minutes"]
  O --> P["Optional dispatch decision from pause_below_m and METAR"]
  P --> Q["Return plan JSON"]
```

### 6.4 Gap limits and infeasibility

The API evaluates the limits `[3000, 2500, 2000, 1500, 1200, 1000, 800]` metres in that order. Once a limit has no feasible route within the 4 km corridor, that limit and every smaller limit are reported as `feasible: false` with reason `none_near_direct_route`. Infeasibility is a statement about the mapped data and the corridor, not a claim that no physical route exists.

### 6.5 Backup gap and backup routes

The backup gap of a route is the worst longest gap over all cases in which exactly one of the route's mapped places is closed. Places are merged city-wide when they have the same kind, are within 60 m of each other, and share the same name or at least one is unnamed. A reset node near two places continues to reset when one of them closes.

Backup routes are found by a label-setting search over states `(time, g1, p, g2)`, where `g1` is metres since the last place, `p` is that place or `None` after a node with two or more places, and `g2` is metres since the last place other than `p`. The search enforces the gap limit under any single closure during the search itself. This family of problems is known in the research literature as the weight-constrained shortest path problem with replenishment (Smith, Boland and Waterer, Computers & Operations Research, 2012); Dhundh does not claim to have invented it.

### 6.6 Help routes and the delivery-app rule

Help routes are found by a plain Dijkstra that penalises edges not ending at a reset node by a weight tried at 0.5, 1, 2 and 4, within the same 2 km then 4 km corridor and a 3-second budget. Reported travel times are real times, never weighted costs. A help route is kept only if it is at most 8 minutes slower than the fastest route, has a distinct node path, and has more places than every returned route that is as quick or quicker.

When a request includes `max_extra_minutes`, the API evaluates every returned path against the rule. Extra minutes are a constraint, not an objective: a path qualifies only if it is within the allowed extra minutes and has at least as many separate spots as the fastest route. Among qualifying paths, the one with the shortest longest gap is recommended, with ties broken by shorter backup gap and then fewer minutes. The rule therefore chooses the route with the safest spacing of stopping places that the time budget allows, rather than simply the route that is quickest or the one that spends the most extra time. If no path improves on the fastest route's longest gap, the fastest route is recommended and `changed` is false.

### 6.7 Supporting signals

- **Separate spots.** Places within 200 m of each other along the route count as one spot, so a cluster of adjacent hospitals is not presented as several independent options.
- **Road access.** `road_access_m` is the shortest directed road distance from any route node within 100 m of a place to the graph node nearest the place, bounded at 400 m. A place is counted in `places_reachable` when that distance is at most 300 m. This is information only and does not change the gap, counts or ranking.
- **Area conditions.** Airport visibility comes from the NOAA Aviation Weather Center METAR feed for `VIDP` (Delhi) and `VILK` (Lucknow), cached for 10 minutes with a 3-second upstream timeout. Air quality is modelled by CAMS via Open-Meteo and rendered in the browser. Both describe the whole area and cannot compare one route against another.
- **Fog pause rule.** With `pause_below_m` set to 50, 200, 500 or 1000 m, the API returns `dispatch.status` as `hold` when the latest measured visibility is below the threshold, `go` when it is at or above it, and `unknown` when no report exists or the report is older than 90 minutes. The rule never modifies the routes.
- **Rider reports.** Reports are stored in DynamoDB with a three-hour validity window enforced in code and by time-to-live. The latest report for a place wins. A closed or no-entry report removes the merged place from the next plan; a reset node remains a reset node only if another usable place lies within 100 m. Repeating the same status within 30 seconds returns `409 repeat_report`.
- **Send to phone.** The browser draws a QR code with the MIT-licensed `uqr` package and builds a Google Maps directions link containing only coordinates, with at most three waypoints placed at the middle of the stretches where the selected route differs from the fastest route.

## 7. Results

The figures in this section are read from `src/data/story.json`, captured from the live router on 17 December 2026, and from the blind-spot summaries and fleet-policy files in the repository.

### 7.1 Lucknow story trip: Hazratganj to Mahanagar

Straight-line distance: 3,774 m.

| Route | Time | Distance | Longest gap without a mapped place to stop |
| --- | --- | --- | --- |
| Fastest | 8.4 min | 4,439 m | 2,811 m |
| Dhundh at 1.5 km limit | 13.1 min | 5,904 m | 1,223 m |
| Dhundh at 1.2 km limit | 14.2 min | 5,793 m | 1,119 m |
| Dhundh at 1 km limit | 14.2 min | 5,543 m | 958 m |
| Dhundh at 800 m limit | infeasible within the 4 km corridor | not applicable | not applicable |

At the 1.5 km limit the route costs 4.7 extra minutes. At the 1 km limit the longest gap falls from 2,811 m to 958 m at a cost of 5.8 extra minutes. The 800 m option is infeasible on the mapped data within the corridor.

### 7.2 Delhi default trip: Karol Bagh to Connaught Place

Straight-line distance: 3,367 m. The fastest route is 10.2 min over 4,490 m with a longest gap of 938 m. All limits from 3 km down to 1 km reuse that route at zero extra time. At the 800 m limit the route changes to 11.7 min with a longest gap of 621 m, a cost of 1.5 extra minutes. This is an example where the fastest route already satisfies most limits, and Dhundh reports that rather than inventing a detour.

### 7.3 Blind-spot coverage

| City | Total mapped road length | Within 300 m | Within 800 m | Within 1.5 km | Within 3 km |
| --- | --- | --- | --- | --- | --- |
| Delhi | 27.78 million m | 12.37% | 42.17% | 65.10% | 83.35% |
| Lucknow | 7.38 million m | 9.56% | 33.56% | 58.59% | 83.54% |

### 7.4 Places and graph size

| City | Mapped places counting under B | Hospitals | Fuel stations | Pharmacies | Graph nodes | Directed edges |
| --- | --- | --- | --- | --- | --- | --- |
| Delhi | 1,787 counting out of 1,835 mapped | 899 | 484 | 452 | 918,661 | 1,364,835 |
| Lucknow | 326 counting out of 328 mapped | 262 | 43 | 23 | 248,023 | 350,709 |

### 7.5 Delivery-app rule at 6 extra minutes

The evaluation uses 100 simulated trips per city (seed 20261218, straight-line distance 1.5 to 6 km, definition B, without parking areas).

| City | Trips where the route changed | Median longest gap before | Median longest gap after | Average extra time | Average extra distance |
| --- | --- | --- | --- | --- | --- |
| Delhi | 62 of 100 | 3,368 m | 2,255 m | +1.67 min | +0.61 km |
| Lucknow | 67 of 100 | 3,287 m | 2,478 m | +1.85 min | +0.61 km |

Across both cities, most trips gained a shorter gap, while roughly a third kept the fastest route because no qualifying path improved on it.

## 8. User interface

The application has two routes: `/` for the explanatory landing page and `/app` for the planner. The planner exposes five tabs.

| Tab | Content |
| --- | --- |
| Planner | Pickup and drop selection, gap limit slider, minutes-for-metres chart, path list, place list, map markers, longest-gap label and place detail card |
| Rider view | Selected path summary, spoken briefing in English or Hindi, Send to phone panel with QR code and Google Maps link, simulated ride controls |
| Customer view | Route and arrival time presentation for the customer, updating with the selected limit |
| Blind spots | City-wide road colouring by distance to the nearest mapped place to stop, with distance bands |
| For delivery apps | `max_extra_minutes` setting, fog pause threshold, current dispatch decision, 14-day pause history, city-level policy statistics and the raw API call and response |

The simulated ride offers Top and Angled camera views, a HUD showing the next mapped stop and gap ahead, pause and speed controls, and an explicit label that it is a simulation and not live navigation.

## 9. Limitations and responsible use

- **City coverage.** Only Delhi and Lucknow are prepared. The rest of India is not covered.
- **No live traffic.** Travel times come from fixed assumed speeds, not current traffic.
- **Simulation, not navigation.** Rides and trips are computed playbacks, not live turn-by-turn guidance.
- **Mapped places only.** OpenStreetMap may omit hospitals, fuel stations and pharmacies. Hours are not confirmed for many fuel stations and pharmacies under definition B.
- **Achievable gaps.** The data supports gaps of about 1 to 2 km more readily than 800 m. Most mapped roads in Delhi and Lucknow are more than 800 m from a mapped place to stop, and an 800 m limit is often infeasible.
- **Rest-point placement was tested and dropped.** On 300 simulated Delhi trips at a 1.5 km limit, the best single candidate stop fixed 4 of 300 trips (1.3%) (`backend/data/delhi_full/rest_point.log`).
- **Trip cap.** Trips longer than 8 km in a straight line are rejected.
- **Region and throttling.** The AWS stack runs in Sydney (`ap-southeast-2`), far from Delhi and Lucknow, on a free plan with throttling at 5 requests per second and burst 10.
- **Area conditions are not route-specific.** The airport report is a single point and forecast grid cells are several kilometres wide.
- **Air quality is modelled.** It comes from CAMS via Open-Meteo, free for non-commercial use only.
- **Parking access is mostly unconfirmed.** Public access for optional parking areas is not confirmed for most mapped entries.
- **Single closure assumption.** Backup gap and backup routes assume exactly one place is closed, not several, and do not check opening hours or entrances.
- **Straight-line reach differs from road access.** A place can count in the gap when the route passes within 100 m in a straight line even if it is across a divided road or under a flyover. The road access check reports this separately and does not alter the route ranking. Entrances are not checked.
- **Simulated demand.** Delivery-app statistics use simulated trips, not real orders.
- **Unverified reports.** Anyone can submit a report without signing in. A production deployment would require rider authentication.
- **One airport reading per city.** The fog pause rule uses a single airport measurement and represents a company policy, not live navigation.
- **Privacy.** The API does not log request coordinates. Rider reports store only city, place id, status, time and expiry.

## 10. Running locally

Prerequisites: Node.js with npm, Python 3.12, Docker Desktop running, and the AWS SAM CLI. No AWS account, AWS credentials or AWS CLI are required. The API runs on `sam local`, reads city data from local files, and contacts only DynamoDB Local, optionally for rider reports.

### 10.1 One command on Windows

With Docker Desktop running, from PowerShell in the repository root:

```powershell
.\scripts\start-demo.ps1
```

If script execution is blocked:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-demo.ps1
```

The script starts DynamoDB Local, creates the reports table, builds the local data and the SAM application, starts `sam local` on port 3000, waits for `/health` to report runtime `sam-local`, warms `/plan` for both cities, starts Vite on port 5173 or 4173, and opens `/app`. It reuses an API already on port 3000 only when its build id matches the current source tree. It never stops a process it did not start.

### 10.2 Manual backend on AWS SAM (port 3000)

Run from the repository root in PowerShell:

```powershell
# 1. Copy the Lambda handler and city data into backend/.build/local/
python backend/scripts/build_local.py

# 2. Build the SAM app from the local template.yaml
sam build

# 3. Optional: DynamoDB Local for rider reports
docker run -d --name dhundh-dynamodb-local -p 8000:8000 amazon/dynamodb-local
python backend/scripts/create_local_reports_table.py

# 4. Start the API on http://127.0.0.1:3000
sam local start-api -t .aws-sam/build/template.yaml --warm-containers EAGER --host 127.0.0.1 --port 3000
```

Verify the API from a second PowerShell window:

```powershell
Invoke-RestMethod http://127.0.0.1:3000/health
```

The hero trip can be checked directly:

```powershell
$body = '{"city":"lucknow","pickup":{"lat":26.8467,"lon":80.9462},"drop":{"lat":26.876,"lon":80.927},"definition":"B"}'
$r = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/plan -ContentType 'application/json' -Body $body
$r.fastest | Select-Object minutes, distance_m, longest_gap_m
$r.options | Select-Object limit_m, feasible, minutes, longest_gap_m
```

Expected: fastest 8.4 min, 4,439 m, longest gap 2,811 m; the 1.5 km option is 13.1 min with a 1,223 m longest gap; the 800 m option is infeasible.

### 10.3 Frontend

The frontend reads the API base URL from `VITE_API_URL`. `.env.example` defaults it to `http://127.0.0.1:3000`.

```powershell
npm install
$env:VITE_API_URL = 'http://127.0.0.1:3000'
npm run dev
npm run build
npm run preview
```

Environment variables in `.env.example`:

- `VITE_API_URL`: API base URL. Use `http://127.0.0.1:3000` for local SAM or the `ApiUrl` stack output for a deployed stack.
- `VITE_AWS_LOCATION_KEY`: optional Amazon Location Service API key. Leave blank to use the built-in OpenFreeMap base style.
- `VITE_AWS_REGION`: region for the Amazon Location endpoint (`ap-southeast-2`).

### 10.4 Tests and data preparation

Backend tests run on the laptop. The routing package itself uses only the Python standard library.

```bash
py -3.12 -m venv .venv
.venv/Scripts/python -m pip install -r backend/prep/requirements.txt
.venv/Scripts/python -m pytest backend/tests
```

Data preparation scripts live in `backend/prep/` (`prepare_area.py`, `prepare_citywide.py`) and `backend/scripts/`. To deploy the API stack, see [`backend/DEPLOY.md`](backend/DEPLOY.md). For local AWS SAM instructions, see [`docs/RUN_LOCAL_AWS.md`](docs/RUN_LOCAL_AWS.md).

## 11. Repository layout

```text
backend/
  dhundh/                 routing core (standard library only)
    graph.py              compact graph loading and nearest-node lookup
    router.py             fastest, gap-limited and backup-limited searches
    plan.py               plan orchestration, scoring, recommendations, dispatch
    score.py              longest-gap scorer for any polyline
    access.py             road access measurement
    metar.py              airport visibility parsing and caching
    report_store.py       DynamoDB rider report storage
    buildinfo.py          source hash for build identity
  lambda_src/app.py       Lambda handler and HTTP routing
  prep/                   OSMnx data preparation scripts
  scripts/                data, evaluation, local build and utility scripts
  tests/                  pytest suite on small hand-made graphs and fixtures
  data/                   prepared city data and experiment outputs
  template.yaml           deployable AWS SAM template
  API.md                  complete API contract
  DEPLOY.md               AWS deployment guide
template.yaml             local AWS SAM template
src/
  pages/                  landing page and planner views
  components/             map, fog, logo and navigation components
  data/                   API client, formatting helpers and captured story data
  lib/                    map style, tiles, ride playback and geometry helpers
docs/
  readme/                 images used by this README
  RUN_LOCAL_AWS.md        local AWS SAM guide
scripts/                  demo start and helper scripts
public/                   static blind-spot tiles and data licence
```

## 12. Built with AI

- **Claude Code** (run through Fireworks Nexus) for coding.
- **Claude** for planning and review.

All project code was written after the hackathon opened on 17 December 2026.

## 13. Credits and licence

- Code: MIT licence, see [`LICENSE`](LICENSE).
- Third-party credits: see [`NOTICE.md`](NOTICE.md).
- Map data: © OpenStreetMap contributors, Open Database License (ODbL), see [`backend/data/LICENSE-DATA.md`](backend/data/LICENSE-DATA.md) and https://www.openstreetmap.org/copyright.
- Visibility: airport METAR report via NOAA Aviation Weather Center.
- Air quality: CAMS via Open-Meteo (CC BY 4.0).

## 14. Screenshots

| Simulated ride (Angled view) | Planner |
| --- | --- |
| ![Simulated ride in Angled view](docs/readme/ride.png) | ![Planner for Delhi](docs/readme/planner.png) |

![Blind-spot map for Lucknow](docs/readme/blind-spot-map.png)
