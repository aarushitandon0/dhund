<div align="center">

# Dhundh · धुंध

**The route planner for riders who deliver through fog.**

When a rider can't see the road, the question isn't "what's the fastest way?"<br>
It's "**if I have to stop, where?**"

[**Try a demo trip**](https://main.d31dwdzob9jme5.amplifyapp.com/app?mode=demo) · [Try it live](https://main.d31dwdzob9jme5.amplifyapp.com/app?mode=live) · [▶ Watch the demo](https://www.youtube.com/watch?v=WQ6unGkYv88) · [The problem](#the-problem) · [How it works](#how-it-works) · [Try it](#try-it) · [The five views](#the-five-views) · [AWS](#built-on-aws) · [Run it](#run-it-locally)

![Dhundh landing page](docs/screens/3g/01-landing-1920.png)

</div>

## Dhundh (धुंध, "fog")

Dhundh is a route planner for delivery riders in fog. Besides time, it checks how far apart the places to stop are along the route: it finds the quickest route that never goes further than a set distance without passing a mapped hospital, fuel station or pharmacy, and it shows what each shorter gap costs in minutes. It has its own routing engine, written in standard-library Python, and runs on AWS Lambda.

Dhundh covers Delhi, Lucknow and Navi Mumbai (including Panvel).

**Live site:** [main.d31dwdzob9jme5.amplifyapp.com](https://main.d31dwdzob9jme5.amplifyapp.com)

**About Navi Mumbai.** Navi Mumbai was added on 20 December 2026 for two reasons: to test live location at a real place instead of a simulated one, and to show that a new city can be added through the same pipeline as Delhi and Lucknow. The fog problem is mainly in the north; Navi Mumbai is here as a live-location and coverage test, not because it has Delhi's or Lucknow's winter fog. The demo trip stays in Lucknow.

**Tested on real roads.** The live ride was also tested on a phone, on real roads in Navi Mumbai. The app followed the rider's location, updated the directions as the rider moved, and showed the next hospital ahead before the rider reached it. [▶ Watch the demo](https://www.youtube.com/watch?v=WQ6unGkYv88)

![Dhundh planner. The fastest route has a 2.8 km stretch with no mapped place to stop, in red. Dhundh's route is in blue.](docs/screens/3g/02-planner-lucknow-1920.png)

![Longest stretch without a mapped place to stop: 2,811 m on the fastest route, 958 m with Dhundh](docs/readme/with-without.png)

## The problem

In heavy fog a rider who has to stop needs somewhere off the road to do it. Delhi Traffic Police advise pulling into a proper place such as the parking lot of a local business. [[3]](#sources) But a route planned only for speed never checks whether there is one on the way: the fastest route can have long stretches with nowhere to pull in.

Dhundh's own measurements show how common that is. In Delhi, only **42.2%** of road length is within 800 m of a mapped place to stop (33.6% in Lucknow, 39.4% in Navi Mumbai). On a real Lucknow trip from Hazratganj to Mahanagar, the fastest route has a **2.8 km** stretch with no mapped place to stop.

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

So riders are told to pull into a proper place. **Dhundh plans the route so there is one within a set distance.**

## How it works

1. **Every route gets a maximum gap.** A place to stop is a fuel station, hospital or pharmacy close to the road. Pick the longest stretch a rider may go without passing one, such as 1 km, and Dhundh finds the quickest route that stays within it. In thicker fog it suggests a shorter limit.
2. **Shorter gaps cost minutes, and you see how many.** On the Lucknow demo ride, the fastest route has a 2.8 km stretch with nowhere to stop. Adding 6 minutes brings the longest stretch under 1 km. Dhundh recommends one route, and the rider can pick any other. The customer's arrival time updates with the choice, so the rider isn't pushed to make up time.
3. **Every road in the city, measured the same way.** Dhundh colours each road by its distance to the nearest place to stop. In Delhi, only 42.2% of road length is within 800 m of one. If a rider reports a place closed, new plans avoid it for three hours. The gaps become visible before a ride starts.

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

![A 1.5 km limit: the dotted line is the fastest route, the blue line is Dhundh's](docs/screens/3f/after-1440-how-0.png)

### Results

**One ride, two routes — Lucknow, Hazratganj to Mahanagar**

| | Fastest route | With Dhundh |
|---|:---:|:---:|
| Longest stretch with no mapped place to stop | 2.8 km | **0.96 km** |
| Places to stop on the way | 3 | **7** |
| Ride time | 8.4 min | 14.2 min |
| Distance | 4.4 km | 5.5 km |

On a longer ride across Lucknow, between **Mahanagar and Alambagh**, five more minutes takes the rider from **4 places to 19**, and cuts the longest stretch from 4.6 km to 1.8 km.

![Mahanagar to Alambagh: Dhundh's route passes 19 places to stop instead of 4](docs/screens/3d/1440-clear-win-lucknow-mahanagar-alambagh.png)

**200 rides: 129 got a better route.** We made 200 random trips, 100 in Delhi and 100 in Lucknow. For each one we asked: *if the rider is allowed up to six extra minutes, is there a route where places to stop are closer together?* For **129 of them, nearly two in three, the answer was yes.** The average cost across all 200 trips was 1.8 minutes; for the trips that changed, about 2.7. Every route has one longest stretch with nowhere mapped to pull in; on a better route that stretch is shorter and there are at least as many separate spots to stop.

| City | Better route found | Typical longest stretch | Average cost per trip |
|---|---|---|---|
| Delhi | 62 of 100 | 3.4 km → **2.3 km** | 1.7 min, 0.6 km |
| Lucknow | 67 of 100 | 3.3 km → **2.5 km** | 1.9 min, 0.6 km |

```mermaid
xychart-beta
  title "Trips that got a better route, out of 200"
  x-axis "Extra minutes allowed" ["0", "2", "4", "6", "8", "10"]
  y-axis "Trips" 0 --> 200
  bar [7, 88, 114, 129, 135, 141]
```

Just two minutes already helps 88 trips. After six, the gains flatten. That's why six is the setting we show. On the other 71 trips, nothing beat the fastest route within six minutes, so Dhundh kept it and added no delay.

**What if one place is closed?** Hours on a map can be wrong, so Dhundh also plans for a closed door. On the Hazratganj trip, **one more minute buys a route that stays under 1.5 km even if any single place is shut.**

| Route | Time | Longest stretch | Places | If any one is closed |
|---|---|---|---|---|
| Fastest | 8.4 min | 2,811 m | 3 | 3,795 m |
| Dhundh, 2 km limit | 9.6 min | 1,962 m | 4 | 2,946 m |
| Dhundh, 1.5 km limit | 13.1 min | 1,223 m | 7 | 2,093 m |
| **Dhundh, 1 km limit (default)** | **14.2 min** | **958 m** | **7** | 2,002 m |
| Dhundh backup route | 15.1 min | 958 m | 9 | **1,428 m** |

**How often is the fog really this bad?** We checked 14 days of airport visibility reports, from 5 to 9 AM. That's 70 hours in each city.

| Visibility under | Lucknow | Delhi |
|---|---|---|
| 1 km | 22 hours, on 7 mornings | 8 hours, on 4 mornings |
| 500 m | 17 hours, on 4 mornings | 1 hour, on 1 morning |
| **200 m** | **7 hours, on 3 mornings** | 0 hours |

Those three Lucknow mornings were 15, 17 and 18 December 2026.

**Why it matters**

- **For the rider:** if the fog closes in, there's less road to cover before the next place to pull in.
- **For the customer:** the milk arrives a few minutes later, and the arrival time says so from the start.
- **For the delivery company:** the cost is small, known in advance, and controlled by one setting.

## Try it

There are two ways to use the app. Both plan on the real API with real OpenStreetMap road graphs. The difference is the ride.

| | Demo trip | Live |
|---|---|---|
| Link | [`/app?mode=demo`](https://main.d31dwdzob9jme5.amplifyapp.com/app?mode=demo) | [`/app?mode=live`](https://main.d31dwdzob9jme5.amplifyapp.com/app?mode=live) |
| Trip | Lucknow, Hazratganj to Mahanagar, loaded for you | Your location as the pickup, then search for a drop |
| Time | Departs 6:00 AM; the clock and arrival are simulated | Real India time (IST); departure is "now" |
| Ride | **Simulated ride**: the rider's position is computed from the route, not a real phone | **Live ride**: uses your browser's location, snapped to the route |
| Weather | Fixed trip numbers; never uses live weather | Can match today's fog from the live airport reading |
| Location | Not needed | Asked only after you tap **Try it live** or **Start live ride**; stays in the browser |

**What is real in the demo:** the routes, the minutes, the distances, the gaps, the mapped places and the road shapes all come from the real routing engine and OpenStreetMap data. **What is simulated:** the time of day (6:00 AM), the rider's position during the ride, and the ride's playback. It is labelled **Simulated ride** throughout. Changing the city, pickup or drop leaves demo mode, so **Match today's fog** works on the new trip. The demo trip is never presented as a live ride.

**What is real in live mode:** your position comes from your browser's geolocation and the route is planned from it; the time is real IST. Directions are computed in the browser from the route's road shapes. Nothing about your ride position is stored or sent anywhere.

## The five views

The app has five tabs: **Planner**, **Rider view**, **Customer view**, **Blind spots** and **For delivery apps** (short label **For apps**). A trip line at the top of every view shows the pickup, drop, chosen route, departure, arrival (or the hold message), the app rule and the ride status, so every view reads the same numbers.

### Planner

The Planner compares routes before the ride and lets you choose one.

- **City tabs:** Delhi, Lucknow and Navi Mumbai (including Panvel). Changing city loads that city's default trip and resets the route choice.
- **Place search:** pickup and drop are two search boxes over **41,620 named places from OpenStreetMap** in Delhi, Lucknow and Navi Mumbai (34,947 in Delhi, 2,779 in Lucknow, 3,894 in Navi Mumbai). The index loads only when a search box is first used. Search works in English or Hindi, tolerates small spelling mistakes, and shows the place type and locality so two same-name places can be told apart. Each city has 10 **Popular places** presets shown when the box is empty, and matching presets are kept ahead of other results. If a place is not found, Dhundh says "Not found in OpenStreetMap. Set it on the map instead." and offers **Set on map**. If the index fails to load it says "Search is unavailable right now. Set it on the map instead." A place more than 300 m from a mapped road is refused in plain words. The index is built by `backend/scripts/build_place_index.py` and served as compressed static files under `public/data/places/`.
- **Pickup and drop controls:** **Use my current location** (asks for location once after a second tap on **Allow location**; shows the accuracy, and a **Try again** button if it fails), **Set on map** (the button changes to **Click the map…** and a note says "Click the map to set pickup · Esc to cancel"), and **Swap** to reverse pickup and drop. Each field shows its coordinates, or "No place picked yet".
- **Paths A–F:** Dhundh returns the fastest route, the gap-limited routes (3 km, 2.5 km, 2 km, 1.5 km, 1.2 km, 1 km, 800 m), up to two **more-help** routes that pass more places, and up to two **backup** routes that hold a limit if one place is closed. Routes with identical geometry are merged into one path, so the list shows the distinct paths, labelled **Path A**, **Path B**, … (the Lucknow demo has seven paths, A–G). Each path card shows its time, "fastest" or "+N min", tags such as **most places to stop**, **smallest gap**, **default** or **holds 1.5 km if one place is closed**, the longest gap, the gap if any one place is closed, the number of mapped places and separate spots, how many are within 300 m by road, the breakdown by kind (hospitals, fuel stations, pharmacies, parking areas), and how many have hours confirmed 24/7. Places within 200 m of each other along the road count as one spot. A line above the list explains the best trade-off, or says when the fastest route also has the most places and the smallest gap.
- **Recommended route and the company rule:** the route recommended by the company rule set in **For apps** is selected by default. Changing the rule selects that recommended route everywhere at once: map, Planner, Rider, Customer, For apps and the trip line. The note says "Recommended route selected. Tap another path to choose it." Picking another path by hand marks it **Chosen by hand** in the trip line, and **For apps** says whether it breaks the company rule.
- **Minutes-for-metres slider:** the gap-limit slider steps through Fastest and the seven limits, with a button for each. Each step shows what a shorter stretch costs in time. Limits that cannot be met are disabled with the tooltip "No route meets this limit on the mapped data." The text reads "Never more than 1 km without a place to stop" or "Fastest route · longest gap 2.8 km".
- **Key numbers card:** longest gap on the fastest route, longest gap on the selected route (or the closed-place preview gap), extra time, and arrival time (with the fastest arrival underneath).
- **Trade-off chart:** a chart of minutes against longest gap; clicking a point selects that path. Below it, the path list.
- **Match today's fog:** reads the latest airport visibility from `/conditions` and sets the longest-gap limit using the IMD band names. The limits are Dhundh's suggested defaults, not an official standard, and the delivery company can edit them per band in **For apps**. If a suggested limit cannot be met on the trip, Dhundh picks the closest one that can and says so. A missing reading, or one more than 2 hours old, never sets a limit. In demo mode the button is disabled with "Demo mode keeps its fixed trip numbers and never uses live weather."

| Band (IMD name) | Visibility | Suggested limit |
|---|---|---|
| Very dense fog | 0–50 m | 1 km, and hold new orders suggested |
| Dense fog | 51–200 m | 1 km |
| Moderate fog | 201–500 m | 1.5 km |
| Shallow fog | 501–1000 m | 2 km |
| Over 1000 m | over 1000 m | no limit suggested |

- **Preview a fog level:** a "Preview, not live" dropdown lets anyone see the route change for each band on a clear day. When very dense fog is previewed, a note says "Very dense fog suggests holding new orders. The hold rule itself is set in For apps." Both sections carry the note: "Visibility is measured at the airport, not on each road. It never means a route has better visibility or less fog."
- **Also count mapped parking areas:** a switch that turns on definition P, which counts mapped parking areas as places to stop as well. A note says "Public access is not confirmed for most of them." The blind-spot map does not include parking areas.
- **Foggy morning:** a visual-only switch that draws fog over the map. It changes no numbers or routes.
- **Conditions line:** under the departure time, the area conditions block shows the airport reading (station name, time in IST, visibility, weather word, and temperature and humidity when live) and the air quality (PM2.5 and US AQI from the CAMS model estimate). It refreshes every 10 minutes. A missing source says "Not available right now"; an old reading says how old it is. It carries the notes "For the whole area, not for a road or a path. Air quality is not fog." and the data credit line.
- **Trip-too-long message:** trips longer than 8 km in a straight line are stopped before the API is called: "This trip is too long to plan. Try a pickup and drop closer together." Other API errors appear in a card with **Try again**; if the API cannot be reached, a retry card says so. A slow first request shows "Waking the router. The first request can take a few seconds." After planning, a line shows how long the plan took and whether it ran on AWS Lambda or locally through AWS SAM.
- **Places on this path:** the selected path's places are listed with their kind, distance along the route, and whether they are within 300 m by road ("may need a longer detour" otherwise). Tap a place on the map or in the list to open its card: hours ("24/7 as tagged on OpenStreetMap" or "hours not confirmed"), distance along the route, road distance from the route (or "over 400 m from the route · may need a longer detour"), links to see it on OpenStreetMap and to fix it there, and a **Report** button (Open / Closed / Could not enter). **Close the most important one** previews closing the place whose closure would cause the worst gap; any place can be toggled with **Pretend it's closed** / **Undo**. The notes say "Checked on mapped roads. Entrances are not checked.", "This checks one closed place at a time, not several.", "Report before or after a ride, never while riding.", "Pretend it's closed is a private preview on this screen only. A report is shared and changes the next plan." and "Reports are not verified. A real launch would need rider sign-in." When a shared report is active, a line lists the places left out and when they were reported.
- **Layout:** on desktop the left panel can be resized by dragging its right edge (mouse or touch), with arrow keys when focused; double-click resets it and the width is remembered in this browser. On phones the controls are a draggable bottom sheet with peek, half and full heights. The map has **Top view**, **Angled**, **Reset north**, **Overview** and a tilt slider (0–70°). Map credit and data credits appear on the map.

![Search any place in the city](docs/screens/3g/02b-planner-places-1920.png)

![Place card for K.K Hospital on the planner map](docs/screens/3g/09-place-card-1920.png)

![The route changes after a place is reported closed](docs/screens/3g/03-report-closed-1920.png)

### Rider

The Rider view is the phone screen for the rider, plus the briefing and a way to send the route to a phone.

- **Ready to leave:** before a ride starts the Rider view shows a **Ready to leave** badge, the route summary (minutes, distance, longest gap), the next mapped stop and its distance, the arrival time and the departure label ("Demo · departs 6:00 AM" or "Depart now · 5:31 PM"). If the company hold rule is active, the hold message replaces the arrival time.
- **The live ride:** **Start live ride** follows your location, snaps it to the selected route, and shows the remaining distance and minutes, the arrival time, the next mapped place ahead, and the direction card. The map rotates to the direction of travel when the heading is reliable, shows an accuracy circle, and draws covered and remaining route. Dragging the map pauses following and shows **Re-centre**. If you leave the route, the directions hide and a banner says "You're off the planned route. Replan from here?" with a **Replan from here** button once you have stopped; nothing re-plans by surprise. Arrival is detected within 40 m of the drop and shows **Arrived**; the location watch and wake lock are released. If the location fix is accurate to worse than 100 m, a line says **Location is approximate**. The browser's Screen Wake Lock is requested where supported; where it is not, a note says "Keep your screen on during the ride. Browsers pause location when the screen locks." **End ride** stops location tracking completely. The ride card also says directions come from OpenStreetMap road shapes, may be off at complex junctions, and that your ride position stays in this browser and is never sent or stored.
- **The demo ride:** **Watch demo ride** plays the simulated ride on the selected route. The ride card has **Pause** / **Resume**, playback speed 1×, 4×, 8× or 16×, **Re-centre**, **End ride**, a gap-ahead bar against the selected limit, the next mapped stop, remaining distance and minutes, and the arrival time. A persistent badge says **Simulated ride · not live navigation**. During a demo ride a small **Customer sees** card on the map shows the customer's status, minutes left and arrival time from the same ride state; it can be closed and never appears in a live ride.
- **Turn-by-turn directions card:** both rides show a directions card at the top of the map: a large arrow, the next manoeuvre, and a distance that counts down from the rider's position along the route (for example `Turn left in 250 m`, or `Turn left now` under 20 m). A step within 150 m of the next one is hinted with `then right`. **Steps** opens the full list with distances and closes with one tap. Directions are worked out in the browser from the chosen route's road shapes (`src/lib/directions.ts`) and the road names the API returns in the additive `road_names` field, taken from OpenStreetMap road names in the city data. When a step joins a named road, the card shows it under the instruction (for example `Turn left in 250 m` with `onto Palm Beach Road`), the Steps list includes it, and voice directions speak it. When the road name changes with an angle over 15°, the step reads `Continue onto <name>`. When a segment has no mapped name, the instruction is shown without one; names are never guessed, and roundabouts are not guessed. Off the planned route, directions are hidden until the rider is back on the route or plans again.
- **Voice directions:** sound is off by default. **Voice: off/on** speaks each instruction once at about 200 m and again at the turn, in **English** or **हिन्दी**, using the browser's own speech. If the device has no voice for that language, a notice says so.
- **Voice briefing:** in the Rider tab, **Listen before you leave** reads the plan aloud in English or हिन्दी: the route time, separate spots, longest gap, where the gap starts, the last place before it, that opening hours are not confirmed, and advice to wait if the fog is very thick. It never starts by itself, stops when the trip, path or ride changes, uses the browser's own speech, and records and sends nothing.
- **Send to phone:** a QR code and an **Open in Google Maps** button for the same route. The link holds the pickup, drop and (for non-fastest paths) waypoints chosen from the route, and only coordinates; nothing is sent until you open it. It notes that Google Maps may choose slightly different roads.
- **Place-closed report:** places can be reported Open, Closed or Could not enter from the planner's place list, place card, or the "left out" line. A closed or could-not-enter report removes the merged place from the next plan for three hours. Repeat reports for the same place within 30 seconds are refused.

![Spoken briefing in the rider view](docs/screens/3g/06-briefing-1920.png)

![QR code and Google Maps link](docs/screens/3g/10-send-to-phone-panel-1920.png)

![Simulated ride, angled view](docs/screens/3g/07-start-ride-1920.png)

![Simulated ride with directions](docs/screens/3f/after-1440-ride-step3.png)

### Customer

The Customer view shows what the customer would see.

- It is labelled "Preview of the customer's screen, shown in this browser." It is the same browser showing the customer's screen, not orders sent between phones.
- **Status:** before a ride it reads **Rider hasn't left yet** with the arrival time "if the rider leaves now". During a ride it moves to **On the way** with the rider's remaining minutes and **Arriving** time, and then to **Arrived** (or **Delivered** in demo time) when the ride ends. During a live ride the status and arrival time update from the rider's real position.
- **Arrival time and reason:** the arrival time is the selected route's time added to departure (or now + route time in live mode). If the route is slower than the fastest, the screen shows "+6 min for a route with more places to stop."; for the fastest route it says "Fastest route — the quickest way on the map."
- **Hold-orders message:** when the company hold rule is on and the airport reading is below its limit, the screen shows **Orders paused** with "Orders are paused for thick fog" and the airport visibility, and no arrival time. A ride that has already started is not affected. Demo mode starts with the hold off.
- In demo time there is a **Departure** time picker.
- A small card shows the longest gap, distance and the difference against the fastest route. The footer says arrival = departure + route time (or now + route time in IST) and names the stops definition.

![Customer view with the updated arrival time](docs/screens/1920-lucknow-customer.png)

![Rider and customer phones showing the same route](docs/screens/3f/after-1440-two-screens.png)

### Blind spots

The Blind spots tab shows the whole city at once.

- **Road colouring:** every mapped road is coloured by its distance to the nearest mapped place to stop (a hospital, fuel station or pharmacy). Five bands: 0–300 m, 300–800 m, 800–1500 m, 1500–3000 m and over 3000 m, from pale blue (close) to coral (far). A legend lists the bands and the mapped-place marker.
- **City stats:** the panel shows the share of the city's road length within 800 m and within 1500 m of a mapped place to stop, and the city's total road length.

| Share of road length near a mapped place to stop | Delhi | Lucknow | Navi Mumbai |
|---|---|---|---|
| Within 300 m | 12.4% | 9.6% | 15.1% |
| Within 800 m | 42.2% | 33.6% | 39.4% |
| Within 1.5 km | 65.1% | 58.6% | 60.7% |

- The panel notes that mapped places are OpenStreetMap only and may be missing some, and that the map does not include parking areas even when the parking switch is on.
- **Reported-closed places** are left out of new plans for 3 hours. Reports are stored in DynamoDB with a 3-hour TTL. Reports are not verified.

**Navi Mumbai coverage, shown as it is.** The same counting rule (definition B) gives 284 mapped places to stop over 2,597.5 km of road: **1.09 places per 10 km of road**, against 0.64 in Delhi and 0.44 in Lucknow. So mapped stop coverage is not thin there; it is the densest of the three. The same no-motorway rule as Delhi and Lucknow applies, and in OpenStreetMap the Sion-Panvel Highway is tagged as a motorway, so trips that would use it take longer detours on mapped local roads. Visibility for Navi Mumbai comes from **Mumbai airport (CSMIA)**, about 20 km from the middle of the area, checked by fetching a live METAR (station VABB). The 100-simulated-trip and 14-day figures are only computed for Delhi and Lucknow and are hidden for Navi Mumbai.

![Blind-spot map of Lucknow](docs/screens/1920-lucknow-blind.png)

### For apps

The For apps tab is for the delivery company: one rule for every order.

- **Company rule (extra minutes allowed):** a slider from 0 to 10 minutes in steps of 2. A route qualifies if it fits the extra minutes and has at least as many separate spots as the fastest route; among those, the one with the shortest longest stretch wins. If no route beats the fastest within the rule, the fastest route is kept and no delay is added. Changing the rule selects the recommended route everywhere in the app.
- **Hold new orders:** the one hold control: Off, 50 m, 200 m, 500 m or 1 km. When on, it calls `/plan` with `pause_below_m` and shows whether new orders would be held now from the latest airport report ("New orders would be held." / "New orders can go out."), or "No recent airport report. The app should decide." It also shows how many of the last 14 days' 5–9 AM hours at that airport were under the chosen visibility, including how many hours had missing data. It notes the rule uses one airport reading for the whole city, not each road, and that riders should not lose pay for held time.
- **Suggested gap limit for each fog band:** the company can edit the suggested limit for each IMD fog band (Very dense fog, Dense fog, Moderate fog, Shallow fog, Over 1000 m) to any limit the city supports or "No limit". The defaults are Dhundh's suggestions, not an official standard. Only the band names follow the India Meteorological Department.
- **Simulated trips:** for the chosen extra-minutes rule, shows how many of 100 simulated trips in the selected city got a better route, the average extra time and distance per trip, and the typical longest gap before and after. These are simulated trips, not real orders, and are hidden for Navi Mumbai (no numbers yet).
- **This trip under the same rule:** three cards show what the App sends, what the Rider gets, and what the Customer sees for the current trip under the current rule. If the route was chosen by hand, a note says whether it breaks the rule or is within it, and what the rule recommends. When the hold rule is active, the hold message appears here too.
- **See the API call:** a collapsible section shows the exact `POST /plan` request body (city, pickup, drop, definition, `max_extra_minutes`, and `pause_below_m` when set) and the `recommended` and `dispatch` parts of the response.

| Set the rule | Call it from any app |
|---|---|
| ![Fog pause and extra-minutes settings](docs/screens/3g/05-for-apps-200-1920.png) | ![The API request and response](docs/screens/3h/06-for-apps-api-call-1440.png) |

## Live data and honesty

| Data | Where it comes from | Live, model estimate or simulated |
|---|---|---|
| Airport visibility, weather word, temperature, humidity | NOAA Aviation Weather Center METAR, via `GET /conditions`, nearest airport to the city | **Live** (cached 10 minutes; a missing or old reading never sets a limit) |
| Humidity | Computed from METAR temperature and dew point (Magnus formula) | **Live**, computed |
| Air quality (PM2.5, US AQI) | CAMS via Open-Meteo air quality API, for the city centre, fetched in the browser | **Model estimate** |
| Road graph, road shapes, places to stop, blind-spot shares | OpenStreetMap, prepared offline into city files | **Snapshot** of mapped data |
| Travel times | Assumed two-wheeler speeds by road type; no live traffic | **Assumed**, not live |
| Place opening hours | OpenStreetMap tags | Mostly **unknown**; only 24/7 tags are shown as confirmed |
| Closed-place reports | Rider reports stored in DynamoDB for 3 hours | **Shared, unverified** user reports |
| Route recommendation and gaps | Dhundh's routing engine | **Computed** from the mapped data |
| Demo ride position | Interpolated along the route at 6:00 AM | **Simulated** |
| Live ride position | Browser geolocation, snapped to the route | **Live**, stays in the browser |
| Turn-by-turn directions and road names | Computed in the browser from the route's OpenStreetMap road shapes; road names from OpenStreetMap `name` tags in the city data | **Computed** |
| 100-trip and 14-day statistics | Offline simulations and stored airport reports | **Simulated / historical** |

**Visibility is an airport reading, never per road.** Each city uses its nearest airport that publishes METAR:

| City | Airport station | Distance |
|---|---|---|
| Delhi | Delhi airport (Palam), VIDP | at the airport |
| Lucknow | Lucknow airport, VILK | at the airport |
| Navi Mumbai (including Panvel) | Mumbai airport (CSMIA), VABB | about 20 km from the middle of the area |

Air quality is the CAMS model estimate via Open-Meteo, shown for the whole city centre. It is not fog and it never changes routes, ranking, defaults or the path list. The demo ride's position is simulated. Directions come from OpenStreetMap road shapes simplified to about 5 m. Location stays in the browser: ride positions are never stored or sent, and the app asks for location only when you tap a location button.

## Built on AWS

```mermaid
flowchart LR
  user["Rider or delivery app"] --> web["React and MapLibre site"]
  amp["AWS Amplify Hosting: website"] --> web
  web -->|"plan, conditions, reports"| gw["Amazon API Gateway HTTP API"]
  gw --> fn["AWS Lambda: routing engine"]
  fn -->|"city road graphs and places"| s3["Amazon S3"]
  fn -->|"rider reports, 3-hour TTL"| ddb["Amazon DynamoDB"]
  fn -->|"airport visibility"| metar["NOAA Aviation Weather (METAR)"]
  web -->|"air quality"| cams["CAMS via Open-Meteo"]
```

- **AWS Amplify Hosting** serves the React and MapLibre website (manual zip deploy).
- **Amazon API Gateway (HTTP API)** is the single entry point for `/plan`, `/conditions`, `/reports`, `/cities` and `/health` (throttled to 5 requests/s, burst 10).
- **AWS Lambda** runs the whole routing engine: Python 3.12, arm64, 2,048 MB, in region `ap-southeast-2` (function `dhundh-api`).
- **Amazon S3** holds the prepared city road graphs and places (`dhundh-data-356794253850-ap-southeast-2`).
- **Amazon DynamoDB** stores rider closed-place reports with a 3-hour TTL on `expiry`, on-demand billing.
- **Region:** `ap-southeast-2`. **Local backup:** AWS SAM runs the same handler on a laptop with local files and DynamoDB Local.

| Service | What it does here | Running today |
|---|---|---|
| **AWS Lambda** | Runs the whole routing engine: Python 3.12, arm64, 2,048 MB | Deployed in `ap-southeast-2` (`dhundh-api`); also runs locally through AWS SAM |
| **Amazon API Gateway** | The HTTP API the site calls | Deployed HTTP API (throttled to 5 requests/s, burst 10); also local through AWS SAM |
| **Amazon DynamoDB** | Keeps rider reports, which expire after three hours | Deployed table with on-demand billing and TTL on `expiry`; DynamoDB Local locally |
| **Amazon S3** | Holds the prepared road graphs and places | Deployed bucket `dhundh-data-356794253850-ap-southeast-2`; local files locally |
| **AWS Amplify Hosting** | Hosts the website as a manual zip deploy | Live at [main.d31dwdzob9jme5.amplifyapp.com](https://main.d31dwdzob9jme5.amplifyapp.com) |
| **AWS SAM** | Defines, builds and runs the backend | Used for the cloud stack and for the local backup |

**Why Lambda fits.** Fog comes for a few hours on a few mornings. A delivery app needs many plans at 6 AM and few at noon, so nothing should sit idle and cost money in between.

**Where it runs today.** The API (Lambda, HTTP API, S3 data bucket and DynamoDB reports table) is deployed in `ap-southeast-2` from [`backend/template.yaml`](backend/template.yaml), and the website is hosted on AWS Amplify Hosting. The same handler still runs locally on AWS SAM for development and as a backup (see [Run it locally](#run-it-locally)).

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
| `GET /conditions` | Latest airport visibility, weather, temperature and humidity for a city |
| `GET /reports`, `POST /reports` | Reads or adds rider reports |
| `GET /cities` | Cities, presets and limits |
| `GET /health` | Status and build |

The full contract is in the [API reference](backend/API.md).

## The routing engine

The engine is in `backend/dhundh/` and uses **only the Python standard library**.

- **The map.** OpenStreetMap roads for three whole cities (Delhi, Lucknow and Navi Mumbai), cut into pieces of at most 50 m. Motorways are removed.
- **The search.** A label-setting Dijkstra where each state is *(road point, metres since the last place to stop)*. A state is dropped when another at the same point is at least as good on both time and distance. The first path to arrive is the quickest one that keeps the limit.
- **If one place is closed.** A second search tracks two distances: since the last place, and since the last place *other than that one*. The route has to hold whichever single place is shut.
- **More help on the way.** A third search prefers roads near places to stop. The minutes shown are always real travel time.

**What counts as a place to stop.** A hospital, fuel station or pharmacy within 100 m of the road in a straight line. Unknown hours are counted and labelled. Places whose listed hours rule out early morning are left out. Mapped parking can be switched on (definition P). Places within 60 m with the same kind and same (or missing) name are merged into one place.

**Assumed two-wheeler speeds (km/h):** trunk 40, primary 35, secondary 30, tertiary 25, unclassified 20, residential 18, service 12, living street 10.

**Trip length:** up to 8 km in a straight line. Beyond that the app shows the plain message before calling the API.

**The scale**

| | Delhi | Lucknow | Navi Mumbai |
|---|---|---|---|
| Road points | 918,661 | 248,023 | 82,706 |
| Road connections | 1,364,835 | 350,709 | 106,205 |
| Hospitals, fuel stations and pharmacies counted | 1,787 | 326 | 284 |
| Mapped places to stop per 10 km of road | 0.64 | 0.44 | 1.09 |

Once a city is loaded, planning took a median of about 2 seconds on a laptop, and under 5 at worst.

**Measured plan times.** Warm local `/plan` times (median of runs, plus the first call in a fresh process) for trips of about 5, 8, 12 and 20 km straight line:

| Straight line | Delhi warm (cold) | Lucknow warm (cold) |
|---|---|---|
| 5 km | 5.7 s (7.7 s) | 1.8 s (2.1 s) |
| 8 km | 8.6 s (8.6 s) | 5.8 s (4.7 s) |
| 12 km | 12.7 s (12.6 s) | 6.8 s (6.0 s) |
| 20 km | 13.3 s (13.2 s) | 9.9 s (10.3 s) |

Cloud-equivalent times use the median live/local ratio measured on the same trips (about 1.3×). At 12 km the slowest measured trip is about 16.5 s cloud-equivalent, above 12 s, so the 8 km limit was kept. Beyond it the app shows the plain message before calling the API.

<details>
<summary><b>Routing details: limits, time budgets and speeds</b></summary>

<br>

- **Limits tried:** 3, 2.5, 2, 1.5, 1.2, 1 and 0.8 km. Once one can't be met, smaller ones are marked infeasible.
- **Search area:** 2 km each side of the direct line, then 4 km. "Infeasible" describes the mapped data in that area.
- **Time budgets:** 12 s for the limits, 3 s for more-help routes, 6 s for backup routes. If time runs out, the response is marked `partial`.
- **More-help routes** are kept only if they are at most 8 minutes slower and have more places than every route that is as quick or quicker.
- **Separate spots:** places within 200 m of each other along the road count as one, so a cluster of pharmacies doesn't look like help all along the way.
- **Fleet rule:** a route qualifies if it fits the extra minutes and has at least as many spots as the fastest. The one with the shortest longest stretch wins.
- **Fog pause rule:** `hold`, `go` or `unknown` from the latest airport reading. It never changes the route.
- **Reach by road:** each place shows its driving distance from the route, following one-way streets.

</details>

**Interface notes.** The map shows a small **Loading map…** state, the fog starts only after the first map frame, hidden or off-screen canvases pause, and the fog lowers its resolution and frame rate when frames are slow. If WebGL is missing or the map fails, the landing page still reads and `/app` still plans and shows all numbers with a short message. Geist Sans and Geist Mono are the fonts actually rendered.

### What we tested and left out

| Idea | What we found | What we did |
|---|---|---|
| Use a fog forecast | It caught **0 of 30** low-visibility hours at the two airports | We use measured visibility |
| Suggest one new rest point | Even the best spot fixed only 4 of 300 trips | Dropped it |
| Rank roads by fog or air quality | No street-by-street fog data that we could find | We show city conditions, and never rank routes by them |
| Add a chatbot | It doesn't help a rider in fog | Built a better router instead |

### What already exists

Good tools already solve nearby problems. Here is where Dhundh is different.

| Tool | What it does | What Dhundh adds |
|---|---|---|
| [Reach By Routes](https://reachbyroutes.in/petrol-pump-finder/) | Shows the longest stretch without a petrol pump on a drive | It reports on one route. Dhundh **chooses a different route** to shorten the stretch |
| [Restora](https://github.com/sweetylearner-max/Restora) | Suggests rest stops for gig workers along a trip | It picks stops near a route. Dhundh **limits the distance between them** |
| [A Better Routeplanner](https://abetterrouteplanner.com/) | Plans electric car trips around charging stops | The same kind of thinking, for **people who need to pull in**, not batteries |

## Limits

- **Three cities.** Delhi, Lucknow and Navi Mumbai (including Panvel). A point outside these areas is refused with a plain message.
- **Trips up to 8 km in a straight line.** Longer trips are stopped before the API is called.
- **Visibility is airport-level.** One reading per city, not per road; it never means a route has better visibility or less fog.
- **Browsers pause location when the screen locks.** Wake Lock is requested where supported, but a locked phone can stop location updates.
- **Directions may be off at complex junctions.** They come from OpenStreetMap road shapes simplified to about 5 m and do not replace a street-level map.
- **Mapped places' opening hours are often unknown.** Places are counted and labelled as unconfirmed; a hospital, fuel station or pharmacy within 100 m of the road is not checked for its entrance or whether it is open.
- **The customer view is a same-browser preview.** It shows what a customer would see; it is not orders sent between phones.
- **The demo ride is simulated.** Its time is fixed at 6:00 AM and its rider position is computed from the route.
- **Reports are not verified.** Anyone can report a place closed; a real launch would need rider sign-in.
- **One real-road test.** The live ride was tested once on a phone on real roads in Navi Mumbai: it followed the rider's location, updated the directions as the rider moved, and showed the next hospital ahead before the rider reached it. It has not yet been tested by a group of riders or over a long period.
- **The place search index is OpenStreetMap only.** Some places are missing or out of date.

Dhundh is a working prototype, tested on simulated trips and on one live ride on real roads in Navi Mumbai. Places come from OpenStreetMap, visibility is one airport reading per city, and travel times don't include live traffic.

**The next step is a real pilot:** one dark store, about 20 riders and two foggy weeks. We'd measure:

1. where riders really stop, and how often
2. what it costs in minutes and kilometres
3. whether riders keep using it

After that come rider sign-in for reports, more cities, and the companies' own rest points on the map. The delivery company would pay, never the rider, and time spent waiting out the fog shouldn't cost riders their income.

## Run it locally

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

### Project layout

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

## Tests

| Check | Result |
|---|---|
| Backend test suite | **164 tests pass** |
| Frontend tests | **56 tests pass** |
| Browser tests (Chrome, phone size, real API) | **15 Playwright tests** |
| One route across views (Delhi and Lucknow, rules 0–10, hold on/off, closed place, parking) | **Same route and numbers in every view** |
| Closed-place search against an independent search | 4,000 random graphs, **0 disagreements** |
| Closed-place search against brute force | 600 random graphs at 4 limits each, **0 mismatches** |
| Closing every place on two backup routes, one at a time | 23 closures, **the limit never broke** |
| AWS SAM answers against the plain local server | **Equal on all 10** test trips |

The underlying problem is known in research as a shortest path with a weight limit and replenishment. The same maths appears in planning rest for airline crews. [[7]](#sources) We bring the idea to riders in fog.

## Data and credits

- **Map data:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. See [`LICENSE-DATA.md`](backend/data/LICENSE-DATA.md). Map tiles by OpenFreeMap. The place search index (`public/data/places/`) is also from OpenStreetMap, ODbL, built by `backend/scripts/build_place_index.py`.
- **Visibility:** airport METAR reports from the [NOAA Aviation Weather Center](https://aviationweather.gov/data/api/).
- **Air quality:** CAMS via [Open-Meteo](https://open-meteo.com/en/docs/air-quality-api), CC BY 4.0, non-commercial use.
- **Third-party code:** see [`NOTICE.md`](NOTICE.md).

### Sources

1. Ministry of Road Transport and Highways, [Road Accidents in India 2025](https://morth.gov.in/backend/documents/uploaded/Road%20Accidents%20in%20India%202025.pdf)
2. PTI in ThePrint, [Dense fog triggers road accidents in UP](https://theprint.in/india/dense-fog-triggers-road-accidents-in-ups-lucknow-bareilly-hamirpur-two-killed-eight-injured/3129568/), 17 December 2026
3. IANS in DT Next, [Delhi Police fog advisory](https://www.dtnext.in/news/national/dense-fog-prompts-delhi-police-traffic-advisory-commuters-urged-to-take-precautions-757455), 29 December 2023
4. Janpahal and Gig Workers Association study, reported by [The Wire](https://m.thewire.in/article/labour/most-of-indias-gig-workers-work-overtime-over-64-suffer-from-fatigue-and-74-6-know-nothing-of-rest-areas-study)
5. India.com, [What gig workers asked for before the strike](https://www.india.com/news/india/attention-delhi-ncr-residents-swiggy-zomato-zepto-blinkit-other-gig-workers-to-not-work-on-dec-31-nationwide-strike-10-minute-delivery-heres-why-8245422/), 26 December 2025
6. Gulf News, [Delivery companies and the 10-minute promise](https://gulfnews.com/world/asia/india/swiggy-blinkit-drop-10-minute-delivery-after-indian-govt-flags-rider-safety-1.500406940), 13 January 2026
7. Smith, Boland and Waterer, [Solving shortest path problems with a weight constraint and replenishment arcs](https://doi.org/10.1016/j.cor.2011.07.017), *Computers & Operations Research*, 2012

Every Dhundh number on this page comes from this project's own tests and data files.

## AI tools used

- **AI tools and models:** Claude Code (through Fireworks Nexus) for coding, Claude models for planning and review, and DeepSeek for some coding.

## License

MIT, see [`LICENSE`](LICENSE). All project code was written after AWS Winter Hacks opened on 17 December 2026.

<div align="center">

**Your milk may come six minutes later. The chai can wait.**

</div>
