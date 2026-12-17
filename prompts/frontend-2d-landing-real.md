# Task: frontend session 2d — put real data and the new story on the landing page

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end.

Run this AFTER backend 2c (CORS fix and speed) is deployed. The `/app` page already runs on the live API. This session changes only the landing page (`/`) and the data it reads. Do not change `/app` except for shared helpers that you must touch.

## Rules
- Do NOT make any git commits.
- Do NOT import or reference anything in `ref/`.
- Never write "safe route", "safer", "prevents accidents", "detects fog" or "AI-powered". Use "mapped place to stop", "longest gap", "more places to stop".
- The landing page makes **no network calls at runtime**: the real data is captured once into a static file by a script, so the page stays fast and keeps working if the API is down.
- Every number on the page comes from that captured file. No hard-coded numbers, except the small "6:00 AM" label and the illustrative visibility counter (1000 m → 50 m), which must be labelled in the footer as "Visibility counter is illustrative".
- Keep the layout, motion, fog, headlight cursor and the existing component structure. Change data and text only; resize a text block only if the new text does not fit.
- Keep the page smooth (no new work on scroll; no `setState` on scroll).

## Step 1 — Capture real data
Write `scripts/capture_story.py` (Python standard library, or Node if simpler) that calls the live API (URL from `.env` as `VITE_API_URL`) and writes `src/data/story.json`:
- `GET /cities` (all of it, including `blindspot_summary` per city).
- `POST /plan` for the **story trip**: Lucknow, Hazratganj → Mahanagar (use the coordinates from the preset list in `/cities`; pickup and drop are the presets named `Hazratganj` and `Mahanagar`). Keep the whole response.
- `POST /plan` for a second, **Delhi trip** for the "two screens"/scale mention: Karol Bagh → Connaught Place.
- Round-trip check inside the script: the story trip must have at least one feasible option whose `extra_minutes` is between 1 and 6 and whose `longest_gap_m` is at most 0.55 times the fastest's. If not, print a clear warning and say so in the report.
- Also write `story.meta`: capture date and time (ISO), API URL host only, and the commit-free note "captured from the live router".
Run it once, and run `npm run build` to be sure the JSON is bundled. Do not call the API from any component at runtime on `/`.

## Step 2 — Adapter for the landing page
Read `src/data/dhundh.ts` and `src/data/sample.json`. Keep every exported name that landing components use, but make them read `story.json` (through the adapter from `src/data/api.ts`, `adaptPlan`, `selectRoute`, `defaultSelection`) instead of `sample.json`. Remove `sample.json` usage from the landing page; delete the file only if nothing else imports it. The "default" option is the tightest feasible limit with at most +5 minutes extra; the headline numbers all use it.

## Step 3 — Update every place listed by the last report
1. **HowItWorks, Layer 01**: replace "never more than 800 m without a stop" with the default limit from the data (for example "never more than 1.5 km without a stop"). The text must follow the data.
2. **HowItWorks pills and curve**: pills come from the story plan's `limits_m` (pick three feasible ones, loosest, default, tightest feasible); the route and trade-off curve read the real options; replace "Sample curve · drag the dot" with "Real curve · Lucknow, drag the dot"; remove `SampleTag` where the data is now real.
3. **HowItWorks footnote**: exact text `Stops: mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed). Map data © OpenStreetMap contributors.`
4. **HowItWorks Layer 03**: remove the "suggests the one new rest point" sentence and the "Gap at suggestion" and "Trips helped / day" readouts. New text: "Every road is coloured by how far it is from the nearest mapped place to stop. In Delhi, {share_800}% of road length is within 800 m of one, and {share_1500}% within 1.5 km." with the shares from Delhi's `blindspot_summary`. Keep the panel's look, show the real five-band colours.
5. **RideSection**: use the real story plan (fastest vs the default option); labels read from data; the first small label becomes `A rider in Lucknow. A 6 AM order. Two routes.`; the cards use the real numbers: fastest minutes, longest gap, Dhundh minutes, longest gap, extra minutes; remove `getRoutes(pickup, drop, 800)`; stops shown are the plan's `stops`.
6. **TwoScreens**: plans for the slider steps come from the real options; the default step is the default option; rider phone: next mapped stop from `stops_along`; customer phone: arrival = 6:00 AM plus minutes, with the difference against the fastest; replace the "Example" badges with `Real route · Lucknow` and the line "Example values · sample data · drag the slider…" with "Real mapped data · drag the slider. Rider position is simulated."
7. **StoryFooter**: replace "Sample data · Central Delhi" and the old limits with: `Delhi and Lucknow, whole cities. Travel times without live traffic. Mapped places only; OpenStreetMap may be missing some. Visibility counter is illustrative. Map data © OpenStreetMap contributors.`
8. **Opening (redesign the giant element)**: the giant "6:00 AM" is misleading and distracting (it reads as a clock and explains nothing). Replace it as the giant element with the **visibility counter**, in the same giant type and the same position: the number counts down from `1000 m` to `50 m` over about 2 seconds as the fog closes in on load, then holds at `50 m`. The small mono label above it is `6:00 AM · EARLY MORNING RIDE` (small, muted, not giant). The mono label `VISIBILITY` stays under the number. Headline and subline stay exactly as they are (`In fog, the fastest route is not the one you want.` / `Dhundh finds the quickest route that always has somewhere to stop.`). Tie the fog density and the headlight effect to the counter value if the existing code makes that simple, otherwise keep them as they are. Use tabular numerals and a fixed-width container so the number does not shift the layout while it counts; make sure `1000 m` fits at 1440 px and 390 px. With reduced motion, show `50 m` immediately with no counting. Do not call the number measured data; the footer already says it is illustrative.
9. **BlindSpotsStory**: use Delhi's real tiles through the existing tile loader (`src/lib/blindTiles.ts`) at Delhi's center, with the real headline shares; replace the "open at 6 AM" wording with "mapped place to stop"; max distance numbers come from the summary's longest no-stop road. Keep `SampleTag` only on anything still simulated, and remove it elsewhere.
10. **Closing call to action**: the button goes to `/app`; the headline stays "Fog is coming. Plan for a place to stop."

## Step 4 — Story consistency check
Search the landing page source for any remaining `800`, `500 m`, `3.9`, `13.5`, `16.4`, `Karol Bagh`, `Lajpat Nagar`, `sample`, `Sample`, `SAMPLE` and `rest point`, and make sure each remaining hit is intentional (for example a real number from the data, or a legitimate word). List the hits you kept and why.

## Step 5 — Verify
- `npm run build` passes with no errors or warnings.
- The landing page makes zero network calls to the API (check in headless Chrome); no console errors.
- Screenshots at 1440 and 390 px of every landing section, saved to `docs/screens/landing/`; check nothing overflows and the numbers on screen match `src/data/story.json`.
- Frame time while scrolling the whole page, same method as before: p95 and share of frames over 25 ms, against the previous numbers (p95 about 17–25 ms, 2.7–3.4% over 25 ms).
- Reduced motion works.

## Finish
Short report: what changed, the story numbers now shown (fastest min and gap, Dhundh min and gap, extra min, default limit, Delhi shares), the Step 4 list, frame times, anything skipped. No commits.