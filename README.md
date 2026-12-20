<div align="center">

# Dhundh · धुंध

**The route planner for riders who deliver through fog.**

When a rider can't see the road, the question isn't "what's the fastest way?"<br>
It's "**if I have to stop, where?**"

[**Try a demo trip**](https://dhundh.d31dwdzob9jme5.amplifyapp.com/app?mode=demo) · [Try it live](https://dhundh.d31dwdzob9jme5.amplifyapp.com/app?mode=live) · [▶ Watch the demo](VIDEO_URL_PLACEHOLDER) · [Why it matters](#why-this-matters) · [Results](#results) · [See the app](#see-the-app) · [How it works](#how-it-works) · [AWS](#built-on-aws) · [Run it](#run-it)

![Dhundh landing page](docs/screens/3g/01-landing-1920.png)

</div>

Dhundh covers Delhi, Lucknow and Navi Mumbai (including Panvel).

Dhundh (Hindi for *fog*) plans a delivery route **before** the ride, so the rider leaves knowing where they can pull in. It finds the quickest route that never goes further than a set distance without passing a mapped hospital, fuel station or pharmacy.

It has its own routing engine, covers **all of Delhi and Lucknow, and Navi Mumbai including Panvel**, and is built on AWS Lambda.

**About Navi Mumbai.** Navi Mumbai was added on 20 December 2026 for two reasons: to test live location at a real place instead of a simulated one, and to show that a new city can be added through the same pipeline as Delhi and Lucknow. The fog problem is mainly in the north; Navi Mumbai is here as a live-location and coverage test, not because it has Delhi's or Lucknow's winter fog. The demo trip stays in Lucknow.

**Live now:** the website is at [dhundh.d31dwdzob9jme5.amplifyapp.com](https://dhundh.d31dwdzob9jme5.amplifyapp.com) and [main.d31dwdzob9jme5.amplifyapp.com](https://main.d31dwdzob9jme5.amplifyapp.com), and the API is at `https://dafyy72tr9.execute-api.ap-southeast-2.amazonaws.com` (region `ap-southeast-2`).

![Dhundh planner. The fastest route has a 2.8 km stretch with no mapped place to stop, in red. Dhundh's route is in blue.](docs/screens/3g/02-planner-lucknow-1920.png)

![Longest stretch without a mapped place to stop: 2,811 m on the fastest route, 958 m with Dhundh](docs/readme/with-without.png)

## Why this matters

It's six on a winter morning. You're out of milk for chai, so you order some from bed. Across the city, someone starts a bike and rides into the fog to bring it.

**Fog is deadly on Indian roads**

- **17,015 people died** in road accidents in foggy and misty weather in India in 2025, in 37,513 accidents. That counts everyone on the road, not only delivery riders. [[1]](#sources)
- **Being hit from behind is the deadliest type of crash.** It caused 44,114 deaths in 2025, or 23.9% of all road deaths, in all weather. [[1]](#sources)
- **It's happening now.** On 17 December 2026, the day this hackathon opened, seven vehicles collided in dense fog in Lucknow, police said. [[2]](#sources)

**The advice is clear, but hard to follow**

- When visibility is near zero, Delhi Traffic Police advise pulling into a place such as **the parking lot of a local business**. [[3]](#sources)
- In a survey of 1,000 platform workers in 10 cities, including Delhi and Lucknow, **74.6% reported having no rest areas**. [[4]](#sources)

**Riders have asked for change**

- Before the strike of 31 December 2025, one request was to stop deliveries after 11 PM in heavy fog. [[5]](#sources)
- In January 2026, the Labour Minister asked delivery companies to drop 10-minute promises and put rider safety first. [[6]](#sources)

So riders are told to pull into a proper place. But a route planned only for speed never checks whether there is one on the way. **Dhundh does.**

## Results

### One ride, two routes

| Lucknow, Hazratganj to Mahanagar | Fastest route | With Dhundh |
|---|:---:|:---:|
| Longest stretch with no mapped place to stop | 2.8 km | **0.96 km** |
| Places to stop on the way | 3 | **7** |
| Ride time | 8.4 min | 14.2 min |
| Distance | 4.4 km | 5.5 km |

On a longer ride across Lucknow, the difference is bigger still. Between **Mahanagar and Alambagh**, five more minutes takes the rider from **4 places to 19**, and cuts the longest stretch from 4.6 km to 1.8 km.

![Mahanagar to Alambagh: Dhundh's route passes 19 places to stop instead of 4](docs/screens/3d/1440-clear-win-lucknow-mahanagar-alambagh.png)

### 200 rides: 129 got a better route

**What we did.** We made 200 random trips, 100 in Delhi and 100 in Lucknow. For each one we asked: *if the rider is allowed up to six extra minutes, is there a route where places to stop are closer together?*

**What we found.** For **129 of them, nearly two in three, the answer was yes.** The average cost across all 200 trips was 1.8 minutes. For the trips that changed, it was about 2.7.

**What "better" means.** Every route has one longest stretch with nowhere mapped to pull in. On a better route, that stretch is shorter, and there are at least as many separate spots to stop.

| City | Better route found | Typical longest stretch | Average cost per trip |
|---|---|---|---|
| Delhi | 62 of 100 | 3.4 km → **2.3 km** | 1.7 min, 0.6 km |
| Lucknow | 67 of 100 | 3.3 km → **2.5 km** | 1.9 min, 0.6 km |

**Why it matters**

- **For the rider:** if the fog closes in, there's less road to cover before the next place to pull in.
- **For the customer:** the milk arrives a few minutes later, and the arrival time says so from the start.
- **For the delivery company:** the cost is small, known in advance, and controlled by one setting.

On the other 71 trips, nothing beat the fastest route within six minutes, so Dhundh kept it and added no delay.

### How many extra minutes are worth it?

```mermaid
xychart-beta
  title "Trips that got a better route, out of 200"
  x-axis "Extra minutes allowed" ["0", "2", "4", "6", "8", "10"]
  y-axis "Trips" 0 --> 200
  bar [7, 88, 114, 129, 135, 141]
```

Just two minutes already helps 88 trips. After six, the gains flatten. That's why six is the setting we show.

### What if one place is closed?

Hours on a map can be wrong, so Dhundh also plans for a closed door. On the Hazratganj trip, **one more minute buys a route that stays under 1.5 km even if any single place is shut.**

| Route | Time | Longest stretch | Places | If any one is closed |
|---|---|---|---|---|
| Fastest | 8.4 min | 2,811 m | 3 | 3,795 m |
| Dhundh, 2 km limit | 9.6 min | 1,962 m | 4 | 2,946 m |
| Dhundh, 1.5 km limit | 13.1 min | 1,223 m | 7 | 2,093 m |
| **Dhundh, 1 km limit (default)** | **14.2 min** | **958 m** | **7** | 2,002 m |
| Dhundh backup route | 15.1 min | 958 m | 9 | **1,428 m** |

### How often is the fog really this bad?

We checked 14 days of airport visibility reports, from 5 to 9 AM. That's 70 hours in each city.

| Visibility under | Lucknow | Delhi |
|---|---|---|
| 1 km | 22 hours, on 7 mornings | 8 hours, on 4 mornings |
| 500 m | 17 hours, on 4 mornings | 1 hour, on 1 morning |
| **200 m** | **7 hours, on 3 mornings** | 0 hours |

Those three Lucknow mornings were 15, 17 and 18 December 2026.

## See the app

### Plan: trade minutes for metres

Move one slider from 3 km down to 800 m. Every step shows what a shorter stretch costs in time. If a limit can't be met, Dhundh says so.

![The slider and the chart of minutes against longest stretch](docs/screens/1920-lucknow-tradeoff.png)

### Check every place before you go

Tap a place to see its kind, its listed hours, how far along the route it is, and how far away it is by road. Places with no name in OpenStreetMap show their type instead, such as **Fuel station**, in the map labels, lists, place card, ride display, Rider view and spoken briefing; "Unnamed" is never shown.

![Place card for K.K Hospital on the planner map](docs/screens/3g/09-place-card-1920.png)

### Report a closed place

One rider reports a place closed, and the next plan leaves it out for three hours. Here, K.K Hospital is closed in a test report, and the blue route has changed.

![The route changes after a place is reported closed](docs/screens/3g/03-report-closed-1920.png)

### Search any place in the city

Pickup and drop are one search box over **41,620 named places from OpenStreetMap** in Delhi, Lucknow and Navi Mumbai (34,947 in Delhi, 2,779 in Lucknow, 3,894 in Navi Mumbai). It loads only when a search box is first used, works in English or Hindi, tolerates small spelling mistakes, shows the place type and locality so two same-name places can be told apart, and keeps the presets as suggestions when the box is empty. The index is built by `backend/scripts/build_place_index.py` and served as compressed static files under `public/data/places/`. Place data © OpenStreetMap contributors, ODbL. If a place is not found, Dhundh says so and offers **Set on map**; a place more than 300 m from a mapped road is refused in plain words.

### Match today's fog, or preview a level

**Match today's fog** reads the latest airport visibility from `/conditions` and sets the longest-gap limit using the IMD band names. **Preview, not live** lets anyone see the route change for each band on a clear day. The limits are Dhundh's suggested defaults, not an official standard, and the delivery company can edit them per band in **For apps**. Visibility is measured at the airport, not on each road, and never means a route has better visibility or less fog.

| Band (IMD name) | Visibility | Suggested limit |
|---|---|---|
| Very dense fog | 0–50 m | 1 km, and hold new orders suggested |
| Dense fog | 51–200 m | 1 km |
| Moderate fog | 201–500 m | 1.5 km |
| Shallow fog | 501–1000 m | 2 km |
| Over 1000 m | over 1000 m | no limit suggested |

If a suggested limit cannot be met on the trip, Dhundh picks the closest one that can and says so. A missing reading, or one more than 2 hours old, never sets a limit. Demo mode keeps its fixed trip numbers and never uses live weather.

### Try a demo trip, or ride live

**Try a demo trip** opens `/app?mode=demo`, loads Hazratganj to Mahanagar in Lucknow, plans it on the real API, and plays the simulated ride when you press **Watch demo ride**. It is labelled **Simulated ride** throughout and needs no location. Changing the city, pickup or drop leaves demo mode, so **Match today's fog** works on the new trip. Before a ride starts the Rider view shows **Ready to leave** with the route summary; once it starts, it reads the same position and numbers as the map. During a demo ride a small **Customer sees** card on the map shows the customer's status, minutes left and arrival time from the same ride state; it can be closed, does not cover the route or controls, and never appears in a live ride. **Try it live** (`/app?mode=live`) asks for location only after you tap it, uses your position as the pickup, lets you search for a drop, and offers **Start live ride**. Follow mode shows an accuracy circle, rotates to the direction of travel when it is reliable, shows covered and remaining route, remaining distance and arrival time, and the next mapped place ahead as quiet map information. Dragging the map pauses following and shows Re-centre. Leaving the route shows one quiet line and **Plan again from here** once you have stopped; nothing re-plans by surprise. **End ride** stops location tracking completely. Ride positions stay in the browser and are never stored or sent.

**Directions during a ride:** both the live ride and the demo ride show a directions card at the top of the map: a large arrow, the next manoeuvre, and a distance that counts down from the rider's position along the route (for example `Turn left in 250 m`, or `Turn left now` under 20 m). A step within 150 m of the next one is hinted with `then right`. **Steps** opens the full list with distances and closes with one tap. Directions are worked out in the browser from the chosen route's road shapes (`src/lib/directions.ts`); the `/plan` response has no road names, node ids, road types or roundabout tags, so steps are shown without road names and roundabouts are not guessed. Off the planned route, directions are hidden until the rider is back on the route or plans again. Sound is off by default; **Voice: off/on** speaks each instruction once at about 200 m and again at the turn, in English or Hindi, using the browser's own speech.

**Known limit:** browsers stop location updates when the screen is locked. Directions come from OpenStreetMap road shapes simplified to about 5 m, so they may be off at complex junctions and do not replace a street-level map. No real ride was tested; follow mode was tested with simulated positions.

### For the rider: hear it, take it along, preview it

| The plan, read aloud in Hindi or English | Sent to a phone by QR code |
|---|---|
| ![Spoken briefing in the rider view](docs/screens/3g/06-briefing-1920.png) | ![QR code and Google Maps link](docs/screens/3g/10-send-to-phone-panel-1920.png) |
| **A simulated ride, seen from behind** | **The same ride from above** |
| ![Simulated ride, angled view](docs/screens/3g/07-start-ride-1920.png) | ![Simulated ride, top view](docs/screens/ride/1440-ride-top.png) |

**One design rule runs through all of it:** nothing asks a rider to read or tap while riding. Every decision is made before the ride.

### For the customer: an honest arrival time

The customer sees the real arrival time from the first minute, so nobody has to race the clock. When the company's hold rule is on and the airport reading is below its limit, the Customer view, Rider view and trip line show **Orders are paused for thick fog** with the airport visibility and no arrival time; a ride that has already started is not affected, and demo mode starts with the hold off.

| In the planner | On the landing page |
|---|---|
| ![Customer view with the updated arrival time](docs/screens/1920-lucknow-customer.png) | ![Rider and customer phones showing the same route](docs/screens/3f/after-1440-two-screens.png) |

### For the delivery company: one rule, one route

No rider should compare maps at 6 AM. The company sets the extra minutes it allows, and gets one recommended route back for every order. It can also hold new orders when measured airport visibility falls below its limit. Changing the rule selects that recommended route everywhere at once: map, Planner, Rider, Customer, For apps and the trip line all show the same pickup, drop, route, minutes, gap and arrival. Picking another route by hand in the Planner marks it **Chosen by hand** in the trip line and says in For apps whether it breaks the company rule. There is one hold control, in For apps; the fog-band table only notes that very dense fog suggests holding.

| Set the rule | Call it from any app |
|---|---|
| ![Fog pause and extra-minutes settings](docs/screens/3g/05-for-apps-200-1920.png) | ![The API request and response](docs/screens/3h/06-for-apps-api-call-1440.png) |

### For the city: where the fog has no place to stop

Every road, coloured by its distance to the nearest mapped place to stop. Blue is close, red is far.

![Blind-spot map of Lucknow](docs/screens/1920-lucknow-blind.png)

| Share of road length near a mapped place to stop | Delhi | Lucknow | Navi Mumbai |
|---|---|---|---|
| Within 300 m | 12.4% | 9.6% | 15.1% |
| Within 800 m | 42.2% | 33.6% | 39.4% |
| Within 1.5 km | 65.1% | 58.6% | 60.7% |

In all three cities, most road length is more than 800 m from a mapped place to stop. That's why choosing the route matters.

**Navi Mumbai coverage, shown as it is.** The same counting rule (definition B) gives 284 mapped places to stop over 2,597.5 km of road: **1.09 places per 10 km of road**, against 0.64 in Delhi and 0.44 in Lucknow. So mapped stop coverage is not thin there; it is the densest of the three. The same no-motorway rule as Delhi and Lucknow applies, and in OpenStreetMap the Sion-Panvel Highway is tagged as a motorway, so trips that would use it take longer detours on mapped local roads. Visibility for Navi Mumbai comes from **Mumbai airport (CSMIA)**, about 20 km from the middle of the area, checked by fetching a live METAR (station VABB). The 100-simulated-trip and 14-day figures are only computed for Delhi and Lucknow and are hidden for Navi Mumbai.

## How it works

A normal route planner remembers one thing: time. **Dhundh remembers two: time, and the metres since the last place to stop.**

```mermaid
flowchart LR
  A["Take the next piece of road"] --> B["Add its time and metres"]
  B --> C{"Place to stop within 100 m?"}
  C -->|Yes| D["Metres go back to zero"]
  C -->|No| E{"Past the limit?"}
  E -->|Yes| F["Give up this path"]
  E -->|No| G["Keep going"]
  D --> G
```

1. **The map.** OpenStreetMap roads for three whole cities (Delhi, Lucknow and Navi Mumbai), cut into pieces of at most 50 m.
2. **The search.** A label-setting Dijkstra where each state is *(road point, metres since the last place)*. A state is dropped when another at the same point is at least as good on both time and distance. The first path to arrive is the quickest one that keeps the limit.
3. **If one place is closed.** A second search tracks two distances: since the last place, and since the last place *other than that one*. The route has to hold whichever single place is shut.
4. **More help on the way.** A third search prefers roads near places to stop. The minutes shown are always real travel time.

![A 1.5 km limit: the dotted line is the fastest route, the blue line is Dhundh's](docs/screens/3f/after-1440-how-0.png)

**The scale**

| | Delhi | Lucknow | Navi Mumbai |
|---|---|---|---|
| Road points | 918,661 | 248,023 | 82,706 |
| Road connections | 1,364,835 | 350,709 | 106,205 |
| Hospitals, fuel stations and pharmacies counted | 1,787 | 326 | 284 |
| Mapped places to stop per 10 km of road | 0.64 | 0.44 | 1.09 |

Once a city is loaded, planning took a median of about 2 seconds on a laptop, and under 5 at worst. The router uses **only the Python standard library**.

**Trip-length measurement.** Warm local `/plan` times (median of runs, plus the first call in a fresh process) for trips of about 5, 8, 12 and 20 km straight line:

| Straight line | Delhi warm (cold) | Lucknow warm (cold) |
|---|---|---|
| 5 km | 5.7 s (7.7 s) | 1.8 s (2.1 s) |
| 8 km | 8.6 s (8.6 s) | 5.8 s (4.7 s) |
| 12 km | 12.7 s (12.6 s) | 6.8 s (6.0 s) |
| 20 km | 13.3 s (13.2 s) | 9.9 s (10.3 s) |

Cloud-equivalent times use the median live/local ratio measured on the same trips (about 1.3×). At 12 km the slowest measured trip is about 16.5 s cloud-equivalent, above 12 s, so the 8 km limit was kept. Beyond it the app shows the plain message before calling the API.

**Interface notes.** The left panel in `/app` can be resized by dragging its right edge (mouse or touch), with left/right arrow keys when focused, and double-click resets it; the width is remembered in this browser. The map shows a small **Loading map…** state, the fog starts only after the first map frame, hidden or off-screen canvases pause, and the fog lowers its resolution and frame rate when frames are slow. If WebGL is missing or the map fails, the landing page still reads and `/app` still plans and shows all numbers with a short message. Geist Sans and Geist Mono are the fonts actually rendered.

### How we checked it

| Check | Result |
|---|---|
| Backend test suite | **160 tests pass** |
| Frontend tests | **37 tests pass** |
| Browser tests (Chrome, phone size, real API) | **14 Playwright tests pass** |
| One route across views (Delhi and Lucknow, rules 0–10, hold on/off, closed place, parking) | **Same route and numbers in every view** |
| Closed-place search against an independent search | 4,000 random graphs, **0 disagreements** |
| Closed-place search against brute force | 600 random graphs at 4 limits each, **0 mismatches** |
| Closing every place on two backup routes, one at a time | 23 closures, **the limit never broke** |
| AWS SAM answers against the plain local server | **Equal on all 10** test trips |

The underlying problem is known in research as a shortest path with a weight limit and replenishment. The same maths appears in planning rest for airline crews. [[7]](#sources) We bring the idea to riders in fog.

<details>
<summary><b>Routing details: limits, time budgets and speeds</b></summary>

<br>

- **Limits tried:** 3, 2.5, 2, 1.5, 1.2, 1 and 0.8 km. Once one can't be met, smaller ones are marked infeasible.
- **Search area:** 2 km each side of the direct line, then 4 km. "Infeasible" describes the mapped data in that area.
- **Time budgets:** 12 s for the limits, 3 s for more-help routes, 6 s for backup routes. If time runs out, the response is marked `partial`.
- **Trip length:** up to 8 km in a straight line. With full-city search, longer trips are refused before the API is called with a plain message: "This trip is longer than Dhundh plans for now (8 km)." Measured warm local times for 5, 8, 12 and 20 km trips in both cities did not keep the cloud-equivalent time under 12 s beyond 8 km, so the limit stayed at 8 km.
- **More-help routes** are kept only if they are at most 8 minutes slower and have more places than every route that is as quick or quicker.
- **Separate spots:** places within 200 m of each other along the road count as one, so a cluster of pharmacies doesn't look like help all along the way.
- **Fleet rule:** a route qualifies if it fits the extra minutes and has at least as many spots as the fastest. The one with the shortest longest stretch wins.
- **Fog pause rule:** `hold`, `go` or `unknown` from the latest airport reading. It never changes the route.
- **Reach by road:** each place shows its driving distance from the route, following one-way streets.

**What counts as a place to stop.** A hospital, fuel station or pharmacy within 100 m of the road in a straight line. Unknown hours are counted and labelled. Places whose listed hours rule out early morning are left out. Mapped parking can be switched on.

**Assumed two-wheeler speeds (km/h):** trunk 40, primary 35, secondary 30, tertiary 25, unclassified 20, residential 18, service 12, living street 10. Motorways are removed.

</details>

## Built on AWS

```mermaid
flowchart LR
  user["Rider or delivery app"] --> web["React and MapLibre site"]
  amp["AWS Amplify Hosting: website"] --> web
  web -->|"plan, conditions, reports"| gw["Amazon API Gateway"]
  gw --> fn["AWS Lambda: routing engine"]
  fn -->|"city road graphs"| s3["Amazon S3"]
  fn -->|"rider reports, 3 hours"| ddb["Amazon DynamoDB"]
  fn -->|"airport visibility"| metar["NOAA METAR"]
  web -->|"air quality"| cams["CAMS via Open-Meteo"]
```

| Service | What it does here | Running today |
|---|---|---|
| **AWS Lambda** | Runs the whole routing engine: Python 3.12, arm64, 2,048 MB | Deployed in `ap-southeast-2` (`dhundh-api`); also runs locally through AWS SAM |
| **Amazon API Gateway** | The HTTP API the site calls | Deployed HTTP API (throttled to 5 requests/s, burst 10); also local through AWS SAM |
| **Amazon DynamoDB** | Keeps rider reports, which expire after three hours | Deployed table with on-demand billing and TTL on `expiry`; DynamoDB Local locally |
| **Amazon S3** | Holds the prepared road graphs and places | Deployed bucket `dhundh-data-356794253850-ap-southeast-2`; local files locally |
| **AWS Amplify Hosting** | Hosts the website as a manual zip deploy | Live at [main.d31dwdzob9jme5.amplifyapp.com](https://main.d31dwdzob9jme5.amplifyapp.com) |
| **AWS SAM** | Defines, builds and runs the backend | Used for the cloud stack and for the local backup |

**Why Lambda fits.** Fog comes for a few hours on a few mornings. A delivery app needs many plans at 6 AM and few at noon, so nothing should sit idle and cost money in between.

**Where it runs today.** The API (Lambda, HTTP API, S3 data bucket and DynamoDB reports table) is deployed in `ap-southeast-2` from [`backend/template.yaml`](backend/template.yaml), and the website is hosted on AWS Amplify Hosting. The same handler still runs locally on AWS SAM for development and as a backup (see [Run it](#run-it)).

![The Dhundh Lambda function answering requests through AWS SAM](docs/screens/3e/sam-terminal.png)

### One call from a delivery app

```http
POST /plan
```

```json
{
  "city": "lucknow",
  "pickup": { "lat": 26.8467, "lon": 80.9462 },
  "drop": { "lat": 26.876, "lon": 80.927 },
  "definition": "B",
  "max_extra_minutes": 6
}
```

Part of the real answer:

```json
{
  "recommended": {
    "minutes": 14.2,
    "extra_minutes": 5.8,
    "distance_m": 5543,
    "longest_gap_m": 958,
    "fastest_longest_gap_m": 2811,
    "places": 7,
    "spots": 6,
    "changed": true
  }
}
```

| Route | What it does |
|---|---|
| `POST /plan` | Compares routes and returns a recommendation |
| `GET /conditions` | Latest airport visibility for a city |
| `GET /reports`, `POST /reports` | Reads or adds rider reports |
| `GET /cities` | Cities, presets and limits |
| `GET /health` | Status and build |

The full contract is in the [API reference](backend/API.md).

## Run it

You need **Docker Desktop (running)**, Node.js, Python 3.12 and the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html). **No AWS account and no keys.**

```powershell
npm install
powershell -ExecutionPolicy Bypass -File .\scripts\start-demo.ps1
```

This one command starts the database, the Lambda function and the website, plans a trip in each city to warm up, and opens the planner.

**Try this first:** choose **Lucknow**, Hazratganj to Mahanagar. Compare the red stretch with the blue route. Then report K.K Hospital as closed and plan again.

<details>
<summary><b>Start each part by hand, or run the tests</b></summary>

<br>

From the repository root, in PowerShell:

```powershell
# Window 1: the API
python backend/scripts/build_local.py
sam build

# Optional: rider reports
docker run -d --name dhundh-dynamodb-local -p 8000:8000 amazon/dynamodb-local
python backend/scripts/create_local_reports_table.py

sam local start-api -t .aws-sam/build/template.yaml --warm-containers EAGER --host 127.0.0.1 --port 3000
```

```powershell
# Window 2: the website
$env:VITE_API_URL = 'http://127.0.0.1:3000'
npm run build
npm run preview
```

Open `http://localhost:4173/app`. To check the API, open `http://127.0.0.1:3000/health` and look for `"runtime":"sam-local"`.

```powershell
# Backend tests
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r backend/prep/requirements.txt
.venv\Scripts\python -m pytest backend/tests

# Frontend tests (Node 24)
node --test src/lib/*.test.ts

# Browser tests (Playwright with Chrome against the built site and the real API)
npx playwright test
```

</details>

More: [local AWS guide](docs/RUN_LOCAL_AWS.md) · [API reference](backend/API.md) · [deployment guide](backend/DEPLOY.md)

## What already exists

Good tools already solve nearby problems. Here is where Dhundh is different.

| Tool | What it does | What Dhundh adds |
|---|---|---|
| [Reach By Routes](https://reachbyroutes.in/petrol-pump-finder/) | Shows the longest stretch without a petrol pump on a drive | It reports on one route. Dhundh **chooses a different route** to shorten the stretch |
| [Restora](https://github.com/sweetylearner-max/Restora) | Suggests rest stops for gig workers along a trip | It picks stops near a route. Dhundh **limits the distance between them** |
| [A Better Routeplanner](https://abetterrouteplanner.com/) | Plans electric car trips around charging stops | The same kind of thinking, for **people who need to pull in**, not batteries |

## What we tested and left out

| Idea | What we found | What we did |
|---|---|---|
| Use a fog forecast | It caught **0 of 30** low-visibility hours at the two airports | We use measured visibility |
| Suggest one new rest point | Even the best spot fixed only 4 of 300 trips | Dropped it |
| Rank roads by fog or air quality | No street-by-street fog data that we could find | We show city conditions, and never rank routes by them |
| Add a chatbot | It doesn't help a rider in fog | Built a better router instead |

## Questions you might ask

**Why not just use Google Maps?**
Use both. Dhundh chooses the route before the ride, then opens it in Google Maps by QR code for directions. Google Maps may still pick slightly different roads between points.

**Can't a rider stop anywhere?**
Police advice is to pull into a proper place. A rider stopped on a foggy road can be hit by a vehicle that doesn't see them in time.

**Will companies accept slower trips?**
They set the limit themselves. At six minutes, the average cost was 1.8 minutes a trip, and trips with nothing to gain weren't slowed at all.

**Are the places really open?**
Not always, and the app says so. That's why riders can report a closed place, and why Dhundh looks for a backup route.

**Does it prevent accidents?**
We don't claim that. Only a real trial can measure it, and that's our next step.

## Where it stands, and what comes next

Dhundh is a working prototype, tested on simulated trips. Places come from OpenStreetMap, visibility is one airport reading per city, and travel times don't include live traffic.

**The next step is a real pilot:** one dark store, about 20 riders and two foggy weeks. We'd measure:

1. where riders really stop, and how often
2. what it costs in minutes and kilometres
3. whether riders keep using it

After that come rider sign-in for reports, more cities, and the companies' own rest points on the map. The delivery company would pay, never the rider, and time spent waiting out the fog shouldn't cost riders their income.

## Project layout

```text
backend/dhundh/        routing engine, standard library only
backend/lambda_src/    AWS Lambda handler
backend/prep/          turns OpenStreetMap into city road graphs
backend/tests/         test suite
backend/template.yaml  AWS SAM template for the cloud
template.yaml          AWS SAM template for your laptop
src/                   React, TypeScript and MapLibre website
scripts/               one-command demo start
public/data/places/    compressed OpenStreetMap place search index (Delhi, Lucknow, Navi Mumbai)
docs/                  guides and screenshots
```

## Sources

1. Ministry of Road Transport and Highways, [Road Accidents in India 2025](https://morth.gov.in/backend/documents/uploaded/Road%20Accidents%20in%20India%202025.pdf)
2. PTI in ThePrint, [Dense fog triggers road accidents in UP](https://theprint.in/india/dense-fog-triggers-road-accidents-in-ups-lucknow-bareilly-hamirpur-two-killed-eight-injured/3129568/), 17 December 2026
3. IANS in DT Next, [Delhi Police fog advisory](https://www.dtnext.in/news/national/dense-fog-prompts-delhi-police-traffic-advisory-commuters-urged-to-take-precautions-757455), 29 December 2023
4. Janpahal and Gig Workers Association study, reported by [The Wire](https://m.thewire.in/article/labour/most-of-indias-gig-workers-work-overtime-over-64-suffer-from-fatigue-and-74-6-know-nothing-of-rest-areas-study)
5. India.com, [What gig workers asked for before the strike](https://www.india.com/news/india/attention-delhi-ncr-residents-swiggy-zomato-zepto-blinkit-other-gig-workers-to-not-work-on-dec-31-nationwide-strike-10-minute-delivery-heres-why-8245422/), 26 December 2025
6. Gulf News, [Delivery companies and the 10-minute promise](https://gulfnews.com/world/asia/india/swiggy-blinkit-drop-10-minute-delivery-after-indian-govt-flags-rider-safety-1.500406940), 13 January 2026
7. Smith, Boland and Waterer, [Solving shortest path problems with a weight constraint and replenishment arcs](https://doi.org/10.1016/j.cor.2011.07.017), *Computers & Operations Research*, 2012

Every Dhundh number on this page comes from this project's own tests and data files.

## Credits

- **AI tools and models:** Claude Code (through Fireworks Nexus) for coding, Claude models for planning and review, and DeepSeek for some coding.
- **Map data:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. See [`LICENSE-DATA.md`](backend/data/LICENSE-DATA.md). Map tiles by OpenFreeMap. The place search index (`public/data/places/`) is also from OpenStreetMap, ODbL, built by `backend/scripts/build_place_index.py`.
- **Visibility:** airport METAR reports from the [NOAA Aviation Weather Center](https://aviationweather.gov/data/api/).
- **Air quality:** CAMS via [Open-Meteo](https://open-meteo.com/en/docs/air-quality-api), CC BY 4.0, non-commercial use.
- **Third-party code:** see [`NOTICE.md`](NOTICE.md). **Licence:** MIT, see [`LICENSE`](LICENSE).

All project code was written after AWS Winter Hacks opened on 17 December 2026.

<div align="center">

**Your milk may come six minutes later. The chai can wait.**

</div>