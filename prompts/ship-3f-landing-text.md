# Task: ship session 3f: update the text on the landing page (text only)

Run this only after session 3e is finished. **Change words only. Do not change the design:** no layout, colours, fonts, sizes, spacing, animation, images, icons, new sections or new cards. The one exception: if a new text does not fit, adjust the line break or the width of that one text block, and say so.

No git commits, no AWS account use, nothing from `ref/`. Do not touch `/app` (shared components used by both pages must look and read the same in `/app`).

Text in `{braces}` is a value that the page already reads from its data. Keep it connected to the data and never type the number. Keep links, labels and accessibility text in step with the new words.

Never write: "safe route", "safer", "safest", "prevents accidents", "detects fog", "first of its kind", "AI-powered", "guaranteed", or that a route "always" has somewhere to stop.

## Voice
This is the website of a confident, finished product for **delivery riders**, and for the apps that send them out. Speak with pride: active verbs, real numbers, no "maybe", no "project", no "we tried". Show everything Dhundh does, not only places to stop:
1. compares every distinct route it finds, not just one
2. limits how far a rider goes without a mapped place to stop
3. shows measured airport visibility and current air quality before the ride
4. shows what happens if a place turns out to be closed
5. gives the customer an arrival time that already counts the fog route
6. reads the plan aloud in Hindi or English before leaving

Every boast must be true and come from the project's own data. Professional, not poster-like: no one-word punch lines. **Do not mention chai, milk or any personal story.** The landing page still makes no network calls, so describe the live conditions in words and never show a made-up reading.

**Mention only what works in `/app` today.** Check each one first: 3 needs session 3d; 4, 5 (as the delivery-app rule) and 6 need parts B, C and D of 3e. If one is missing, use the text marked "without" or leave out that sentence, and list it in the report.

## 1. Opening screen
Leave the falling visibility counter exactly as it is (its start, its end at 50 m, its speed, and the label `VISIBILITY`).
- Small label above it: `BUILT FOR DELIVERY RIDERS`
- Headline: `The route planner for riders who deliver through fog.`
- Line under it: `Every route compared by time and by the help along the way. Visibility, air quality and an honest arrival time, all before the ride begins.`

## 1b. The scroll ride (the pinned map)
A product walkthrough on one real trip. Keep the steps, their number, their order and their animations. Match these texts to the steps by meaning. If there are fewer steps, join two texts; if there are more, leave the extra text as it is. Use the story trip's own data.
1. The trip. Title: `One order. One rider. A city in fog.` Line: `{pickup} to {drop}, at 6 in the morning.`
2. The fastest route. Title: `The fastest route: {fastestMin} minutes.` Line: `This is the one most riders would be given.`
3. Its longest gap. Title: `What the fastest route leaves out.` Line: `{fastestGap} without one mapped hospital, fuel station or pharmacy where a rider could pull in.`
4. Dhundh's route. Title: `What Dhundh finds.` Line: `{extraMin} more minutes, and the longest gap drops from {fastestGap} to {dhundhGap}.`
5. The choice. Title: `The full picture, before the engine starts.` Line: `Time, places to stop, visibility and air quality, side by side.`

Write `1 more minute`, not `1 more minutes`, where it applies. Line 2 is general wording: do not name any company or map app.

## 2. One route. Two screens.
- Keep the heading.
- Line under it: `The rider leaves with one clear plan. The customer sees the real arrival time from the first minute, so nobody has to race the clock.`
- Slider sentence: `Never more than {limit} without a mapped place to stop.`
- Under the slider: `One limit. Dhundh plans the route and updates both screens.`
- Customer phone: `Foggy morning. {n} min later than the fastest route, so your rider has help closer along the way.` When the chosen route is the fastest one, show: `The fastest route already meets this limit. No delay.`
- Rider caption: `For the rider: the route, the next mapped stop and the gap ahead, planned before leaving.` If the spoken briefing works, add: `In Hindi or English, read aloud.`
- Customer caption: `For the customer: an arrival time that already counts the fog.`
- Keep the last line about real mapped data and the simulated rider position.

## 3. Blind spots
- Heading: `Two whole cities, road by road.`
- Body: `Dhundh maps over 1.1 million road points and more than 2,000 places to stop across Delhi and Lucknow. In Delhi, only {share800}% of road length is within 800 m of one. Some roads are up to {max} away, and Dhundh shows exactly which.`
- Check the two totals against the data files (3c measured 918,661 + 248,023 road points and 1,787 + 326 counted stops) and change the words if they differ. Check which city `{max}` belongs to, and name it if it is not Delhi.

## 4. Why Dhundh
Keep the label, the heading and the current layout. Replace the paragraph about the 31 December strike, and its two links, with three short paragraphs in the same style:

1. `Delivery riders work through fog that keeps others at home. In very dense fog, Delhi Traffic Police advise drivers to pull into a proper place, such as the parking lot of a local business.`
2. `A route planned only for speed does not know where those places are. Dhundh does. It compares every route it finds, limits the stretches with no mapped place to stop, and shows what the rider gains for each extra minute.` If the closed-place check works, add: `It even shows what happens if one of those places is closed.`
3. `Before the ride, it adds the latest visibility measured at the city's airport and the current air quality, because a rider on a two-wheeler breathes that air all morning. Dhundh is the Hindi word for fog.` Without the conditions block from 3d, leave out the first sentence.

Then, in the existing small sources style:
- `In 2025, 17,015 people died in crashes in foggy and misty weather across India, counting all vehicles.`
- `Sources:` `DT Next` → https://www.dtnext.in/news/national/dense-fog-prompts-delhi-police-traffic-advisory-commuters-urged-to-take-precautions-757455 · `Dynamite News` → https://www.dynamitenews.com/national/india-road-accident-deaths-2025-21-deaths-every-hour

Links open in a new tab, like the old ones.

## 5. Built on AWS
The current text says everything runs in the Sydney region. That is not true today, because the account is under review.
- Heading: `Our own router, built serverless on AWS.`
- If `sam local` worked in 3e, the body is: `No off-the-shelf directions service: Dhundh has its own routing engine, running as an AWS Lambda function behind Amazon API Gateway. For this demo it runs on a laptop with AWS SAM, an open-source tool from AWS. The same code is ready to deploy to the cloud.`
- If it did not work, the body is: `The router is written as an AWS Lambda function behind Amazon API Gateway, with an AWS SAM template ready to deploy it.` Say so in the report.
- Cards: Lambda `runs the gap-limited router (Python)` (keep). API Gateway `the HTTP API the site calls` (keep). S3 `stores the road graphs and stops when deployed`.
- Remove the Sydney region and any claim that the site is live on AWS.

## 6. Last section and footer
- Heading: `Fog is coming. Give every rider a better plan.` Keep the button.
- Replace both `CAPTURED FROM THE LIVE ROUTER` labels with `REAL ROUTER RESULTS`, and keep the date in the footer: `REAL ROUTER RESULTS · {date}`.
- Small print: `Delhi and Lucknow, whole cities. Travel times without live traffic. Mapped places only: OpenStreetMap may be missing some, and opening hours are not confirmed. Conditions are for the whole area, not for one road; air quality is modelled. Visibility counter is illustrative. Map data © OpenStreetMap contributors.`

## 7. Everything else on the page
Read all other visible text (`How it works`, the menu, tooltips, the page title, the description and the sharing text).
- Change a sentence only if it is untrue, uses a word from the list above, still mentions the old 800 m limit or the strike, or says that Dhundh suggests new rest points. Use the same plain style.
- If part B of 3e works, add one sentence to the `How it works` panel about the trade between minutes and metres: `It also shows what happens if one of those places is closed.` Add it only if it fits without changing the design. If not, skip it and say so.

- **Air quality and visibility:** if the `How it works` panel about choosing a route has room, add: `Measured airport visibility and current air quality are shown beside the routes.` They inform the rider and never rank the routes, so never write that Dhundh picks a route with less fog or cleaner air.
- Page title: `Dhundh: route planning for delivery riders in fog`. Description and sharing text: `Compare routes by time and places to stop, with airport visibility and air quality, before the ride begins. Delhi and Lucknow.`

## Verify
- `npm run build` has no warnings, and 0 console errors on `/`. Both links open the right page.
- Compare screenshots before and after at 1440 and 390 px: only words changed, nothing overflows, and no line breaks look odd.
- The counter, the scroll story, the phones and the slider work as before.
- Screenshots in `docs/screens/3f/`.

Short report: a table with the old and new text of every line you changed, anything you had to adjust so it fits, anything you skipped, the screenshots path, and `git status --short`.