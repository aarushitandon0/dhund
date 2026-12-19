<div align="center">

# Dhundh · धुंध

**The route planner for riders who deliver through fog.**

When a rider can't see the road, the question isn't "what's the fastest way?"<br>
It's "**if I have to stop, where?**"

[Watch the 3-minute demo](VIDEO_URL_PLACEHOLDER) · [Run it with one command](#run-it) · [How it works](#how-it-works) · [What it can't do](#what-it-cant-do)

![Dhundh landing page](docs/readme/landing-hero.png)

</div>

Dhundh (Hindi for *fog*) compares the routes between two points before a ride. It finds the quickest one that **never goes further than a set distance without passing a mapped place to stop**: a hospital, fuel station or pharmacy. It covers all of Delhi and Lucknow, and runs its own routing engine on AWS Lambda, with no AWS account needed to try it.

![Longest stretch without a mapped place to stop: 2,811 m on the fastest route, 958 m with Dhundh](docs/readme/with-without.svg)

**Across 200 simulated trips, 129 got a shorter longest stretch**, for under two extra minutes on average ([details](#results)).

## Why this matters

It's six on a winter morning. You're out of milk for chai, so you order some from bed. Across the city, someone starts a bike and rides into the fog to bring it.

- **17,015 people died in road accidents in foggy and misty weather in India in 2025**, in 37,513 accidents ([Ministry of Road Transport and Highways](https://morth.gov.in/backend/documents/uploaded/Road%20Accidents%20in%20India%202025.pdf)). This counts everyone on the road, not only delivery riders.
- **When visibility is near zero, Delhi Traffic Police advise** pulling into a place such as a local business's parking lot ([IANS, December 2023](https://www.dtnext.in/news/national/dense-fog-prompts-delhi-police-traffic-advisory-commuters-urged-to-take-precautions-757455)). Stopping on the road itself risks being hit from behind.
- **Riders have raised it themselves.** Before the strike of 31 December 2025, one of their requests was to stop deliveries after 11 PM in heavy fog ([India.com](https://www.india.com/news/india/attention-delhi-ncr-residents-swiggy-zomato-zepto-blinkit-other-gig-workers-to-not-work-on-dec-31-nationwide-strike-10-minute-delivery-heres-why-8245422/)).

The advice is clear: pull into a proper place. But a route planned only for speed never checks whether there is one on the way. **Dhundh does.**

## What you can do with it

| Feature | What it gives you |
|---|---|
| **Compare every route** | See each path's time, longest stretch without a place to stop, and number of separate spots. If the fastest route is already the best, Dhundh says so. |
| **Trade minutes for metres** | Move one slider from 3 km down to 800 m and see what each limit costs in time. If a limit can't be met, it says so. |
| **Ask "what if it's closed?"** | Every route shows its worst case if any one place turns out to be closed. Dhundh also looks for a backup route that still holds. |
| **Report a closed place** | One rider's report removes that place from the next plan for three hours. |
| **Set one rule for a fleet** | A delivery app sets the extra minutes it allows, and gets one recommended route back. No rider compares maps at 6 AM. |
| **Hold orders in thick fog** | New orders can pause when measured airport visibility falls below the company's limit. |
| **Hear it, then take it along** | The plan is read aloud in Hindi or English, then sent to a phone by QR code. |

**One design rule runs through all of it:** nothing asks a rider to read or tap while riding. Every decision is made before the ride.

| Planner | Simulated ride |
|---|---|
| ![Planner showing a trip in Delhi](docs/readme/planner.png) | ![Simulated ride, angled view](docs/readme/ride.png) |

![Every road in Lucknow, coloured by distance to the nearest mapped place to stop](docs/readme/blind-spot-map.png)

## Run it

You need **Docker Desktop (running)**, Node.js, Python 3.12 and the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html). You don't need an AWS account or any keys.

```powershell
npm install
powershell -ExecutionPolicy Bypass -File .\scripts\start-demo.ps1
```

The script starts the database, the Lambda function and the website, plans one trip in each city to warm up, prints every address and opens the planner.

**Try this first:** choose **Lucknow**, Hazratganj to Mahanagar. The fastest route has a 2.8 km stretch with no mapped place to stop. Dhundh's has 960 m. Then report K.K Hospital as closed and plan again.

<details>
<summary><b>Start each part by hand</b></summary>

From the repository root, in PowerShell:

```powershell
# Window 1: the API
python backend/scripts/build_local.py
sam build

# Optional: rider reports
docker run -d --name dhundh-dynamodb-local -p 8000:8000 amazon/dynamodb-local
python backend/scripts/create_local_reports_table.py

sam local start-api -t .aws-sam/build/template.yaml --warm-containers EAGER --host 127.0.0.1 --port 3001
```

```powershell
# Window 2: the website
$env:VITE_API_URL = 'http://127.0.0.1:3001'
npm run build
npm run preview
```

Open `http://localhost:4173/app`. To check the API, open `http://127.0.0.1:3001/health` and look for `"runtime":"sam-local"`.

To check the demo numbers without the website:

```powershell
$body = '{"city":"lucknow","pickup":{"lat":26.8467,"lon":80.9462},"drop":{"lat":26.876,"lon":80.927},"definition":"B"}'
$r = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3001/plan -ContentType 'application/json' -Body $body
$r.fastest | Select-Object minutes, distance_m, longest_gap_m
$r.options | Select-Object limit_m, feasible, minutes, longest_gap_m
```

To run the backend tests:

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r backend/prep/requirements.txt
.venv\Scripts\python -m pytest backend/tests
```

More: [local AWS guide](docs/RUN_LOCAL_AWS.md) · [API reference](backend/API.md) · [deployment guide](backend/DEPLOY.md)

</details>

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

The first path to reach the destination this way is the quickest one that never breaks the limit.

1. **The map.** OpenStreetMap roads for a whole city, cut into pieces of at most 50 m. Delhi alone is 918,661 points and 1,364,835 road pieces.
2. **The search.** A label-setting Dijkstra where each state is *(road point, metres since the last place)*. A state is dropped when another at the same point is at least as good on both time and distance.
3. **What if one place is closed?** A second search tracks two distances: since the last place, and since the last place *other than that one*. The route has to hold whichever single place is shut.
4. **More help on the way.** A third search prefers roads near places to stop. The minutes shown are always real travel time.

The router uses **only the Python standard library**, so the Lambda stays small with no native dependencies.

**How we know it's right**

| Check | Result |
|---|---|
| Closed-place search against an independent search, before it was built | 4,000 random graphs, 0 disagreements |
| The project's own closed-place search against brute force | 600 random graphs at 4 limits each, 0 mismatches |
| Closing every place on two backup routes, one at a time | 23 closures, the limit never broke |
| AWS SAM answers against the plain local server | Equal on all 10 test trips |
| Backend test suite | 131 tests pass |

The base problem is known in research as the weight-constrained shortest path problem with replenishment (Smith, Boland and Waterer, *Computers & Operations Research*, 2012). We didn't invent it. We built it for riders in fog.

<details>
<summary><b>Routing details: limits, time budgets and speeds</b></summary>

- **Limits tried:** 3, 2.5, 2, 1.5, 1.2, 1 and 0.8 km. Once one can't be met, smaller ones are marked infeasible.
- **Search area:** 2 km each side of the direct line, then 4 km. "Infeasible" describes the mapped data in that area, not every road that exists.
- **Time budgets:** 12 s for the limits, 3 s for more-help routes, 6 s for backup routes. If time runs out, the response is marked `partial`.
- **Trip length:** up to 8 km in a straight line.
- **More-help routes** are kept only if they are at most 8 minutes slower and have more places than every route that is as quick or quicker.
- **Separate spots:** places within 200 m of each other along the road count as one, so a cluster of pharmacies doesn't look like help all along the way.
- **The fleet rule:** a route qualifies if it fits the extra minutes and has at least as many spots as the fastest. The one with the shortest longest stretch wins. If none is better, the fastest route is recommended.
- **The fog pause rule:** `hold`, `go` or `unknown` from the latest airport reading. It answers `unknown` when the reading is older than 90 minutes, and never changes the route.
- **Reach by road:** each place also shows its driving distance from the route, following one-way streets. It's for information and doesn't change the route.

**What counts as a place to stop.** A hospital, or a fuel station or pharmacy, within 100 m of the road in a straight line. Unknown hours are counted and labelled. Places tagged with hours that rule out early morning are left out. Mapped parking can be switched on, but is off by default because public access is mostly not confirmed.

**Assumed two-wheeler speeds (km/h):** trunk 40, primary 35, secondary 30, tertiary 25, unclassified 20, residential 18, service 12, living street 10. Motorways are removed.

</details>

## Built on AWS

```mermaid
flowchart LR
  user["Rider or delivery app"] --> web["React and MapLibre site"]
  web -->|"plan, conditions, reports"| gw["Amazon API Gateway"]
  gw --> fn["AWS Lambda: routing engine"]
  fn -->|"city road graphs"| s3["Amazon S3"]
  fn -->|"rider reports, 3 hours"| ddb["Amazon DynamoDB"]
  fn -->|"airport visibility"| metar["NOAA METAR"]
  web -->|"air quality"| cams["CAMS via Open-Meteo"]
```

| Service | What it does here | In the demo |
|---|---|---|
| **AWS Lambda** | Runs the whole routing engine: Python 3.12, 2,048 MB | Local container through AWS SAM |
| **Amazon API Gateway** | The HTTP API the site calls | Local, through AWS SAM |
| **Amazon DynamoDB** | Keeps rider reports, which expire after three hours | DynamoDB Local |
| **Amazon S3** | Holds the prepared road graphs and places | Local files |
| **AWS SAM** | Defines, builds and runs the backend | In use |

**Why Lambda fits.** Fog comes for a few hours on a few mornings. A delivery app needs many plans at 6 AM and almost none at noon, so nothing should sit idle and cost money in between.

**Is it live?** Not right now. Our AWS account is under review, so the same Lambda handler runs locally on AWS SAM. The cloud template is in [`backend/template.yaml`](backend/template.yaml).

## Results

**One trip: Lucknow, Hazratganj to Mahanagar**

| Route | Time | Longest stretch | Places | If any one is closed |
|---|---|---|---|---|
| Fastest | 8.4 min | 2,811 m | 3 | 3,795 m |
| Dhundh, 2 km limit | 9.6 min | 1,962 m | 4 | 2,946 m |
| **Dhundh, 1 km limit (default)** | **14.2 min** | **958 m** | **7** | 2,002 m |
| Backup route | 15.1 min | 958 m | 9 | **1,428 m** |

One more minute buys a route that stays under 1.5 km even if any single place is shut.

**One rule: up to six extra minutes** (100 simulated trips per city, 1.5 to 6 km, fixed seed)

| City | Trips with a better route | Median longest stretch | Average cost per trip |
|---|---|---|---|
| Delhi | 62 of 100 | 3,368 m → 2,255 m | +1.67 min, +0.61 km |
| Lucknow | 67 of 100 | 3,287 m → 2,478 m | +1.85 min, +0.61 km |

"Better" means a shorter longest stretch and at least as many separate spots. The other 71 trips kept the fastest route, because nothing beat it within the rule.

**And it's a real winter problem.** Between 5 and 9 AM, over 14 days, visibility at Lucknow airport fell below 200 m on three mornings: 15, 17 and 18 December 2026.

## What we tested and left out

| Idea | What we found | Decision |
|---|---|---|
| Use a fog forecast | It caught **0 of 30** low-visibility hours at the two airports | We use measured visibility |
| Suggest one new rest point | Even the best spot fixed only 4 of 300 trips | Dropped |
| Promise a place every 800 m | Not possible on many trips with the mapped data | 1 to 2 km is realistic, and the app says so |
| Choose roads with less fog or cleaner air | We found no street-by-street fog data, and a trip is smaller than one air-quality grid cell | We show area conditions and never rank routes by them |
| Add a chatbot | It doesn't help a rider in fog | Not built |

## What it can't do

- **It doesn't claim to prevent accidents.** Nobody has measured that. A real trial would have to.
- **No delivery rider has used it yet,** and the fleet results come from simulated trips, not real orders.
- **A mapped place isn't a guaranteed stop.** Opening hours and entrances aren't confirmed. On 10 test trips, 57 of 102 places were within 300 m by road. On the demo trip, it's 6 of 7.
- **Some trips don't improve.** One in ten still has a stretch of about 6 km after the six-minute rule, and backup routes are often not available.
- **Conditions are for a whole city.** Visibility is one airport reading. Air quality is modelled, and it isn't fog.
- **Travel times are estimates.** There's no live traffic, and speeds are our own assumption. For the demo trip, Google Maps showed 20 minutes where Dhundh says 14.
- **Rider reports aren't verified.** A real launch needs rider sign-in. Reports store only the city, place, status and time.
- **The ride is a simulation,** not live navigation. Dhundh covers two cities.

## What comes next

One dark store, about 20 riders and two foggy weeks. We'd measure the extra minutes, where riders really stop, and whether they'd keep using it. The delivery company would pay, never the rider, and time spent waiting out the fog shouldn't cost riders their income.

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
docs/                  guides and images
```

## Credits

- **AI tools:** Claude Code (through Fireworks Nexus) for coding, and Claude for planning and review.
- **Map data:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. See [`LICENSE-DATA.md`](backend/data/LICENSE-DATA.md). Map tiles by OpenFreeMap.
- **Visibility:** airport METAR reports from the [NOAA Aviation Weather Center](https://aviationweather.gov/data/api/).
- **Air quality:** CAMS via [Open-Meteo](https://open-meteo.com/en/docs/air-quality-api), CC BY 4.0, non-commercial use.
- **Third-party code:** see [`NOTICE.md`](NOTICE.md).
- **Licence:** MIT. See [`LICENSE`](LICENSE).

All project code was written after AWS Winter Hacks opened on 17 December 2026.

<div align="center">

**Your milk may come six minutes later. The chai can wait.**

</div>