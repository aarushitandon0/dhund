# Task: ship session 3a — fix two landing sections, Amazon Location map, a clean public repo, README

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end. If a step cannot be done, say exactly what is missing and the exact fix, and continue with the rest.

## Rules
- Do NOT make any git commits. (The user commits herself.) Read-only git commands (`git status`, `git ls-files`, `git check-ignore`, `git diff --stat`) are fine.
- Do NOT import or reference anything in `ref/`. It holds another company's images and must stay out of the repo.
- No AWS changes in this session. Read-only AWS CLI calls are fine. Never run `sam deploy` or any `aws amplify` create/update command here.
- Never print, log or write any secret: AWS keys, the Amazon Location API key value, or any other token. When a check needs the map key, read it from `.env` in code and never echo it. In reports say "the map key" only.
- Never write "safe route", "safer", "prevents accidents", "detects fog" or "first of its kind".
- No false claims. Every factual sentence on the page must be supported by a source the page links to, or by the project's own data.
- Everything you report must come from a run.

## Step 0 — Fix two landing sections (text only; keep the layout and style)

### 0a. "Why Dhundh" (`WhyDhundh.tsx`)
Replace the body with exactly this text (keep the heading `Why Dhundh`):

> On 31 December 2025, gig and delivery workers held a nationwide strike. The unions' demands were about pay, an end to 10-minute delivery targets, social security and safer working conditions. The same morning, dense fog was reported across Delhi-NCR. It left us with a smaller question: when a rider has to stop, is there anywhere to stop?

Then a small muted line under it: `Sources:` followed by two links that open in a new tab with `rel="noopener noreferrer"`:
- `The Quint` → https://www.thequint.com/amp/story/news/breaking-news/gig-workers-nationwide-strike-disrupts-delivery-services
- `Business Today` → https://www.businesstoday.in/india/story/dense-fog-blankets-delhi-ncr-airport-imposes-cat-iii-protocols-indigo-air-india-issue-advisories-508786-2025-12-31

Do not add any other claim about the strike, the unions or the fog. Do not say the strike was caused by, or related to, fog.

### 0b. "Built on AWS" section (find it by searching the source for `Built on AWS` or `BUILT ON AWS`)
It currently says the router API "will" run on Lambda "when it arrives". That is out of date: the API is live. Replace the heading, the paragraph and the five cards so they state only what is true and used:
- Eyebrow: `BUILT ON AWS`
- Heading: `A static site and a serverless router.`
- Paragraph: `The router runs on AWS Lambda behind Amazon API Gateway, with the prepared map data in Amazon S3. The website is served from AWS Amplify and the base map comes from Amazon Location Service. Everything runs in the Sydney region (ap-southeast-2).`
- Cards, with a one-line description under each name (muted, small): `AWS Lambda — runs the gap-limited router (Python)`, `Amazon API Gateway — the HTTP API the site calls`, `Amazon S3 — the prepared road graphs and stops`, `AWS Amplify — hosts the website`, `Amazon Location Service — the base map`.
Check the code and config before you keep each of the five lines: keep a card only if it is true. The Lambda, API Gateway and S3 cards are true now. The Amplify card is true after session 3b deploys the site, and the Amazon Location card is true only if Step 1 below makes the Amazon Location style the working base map; if it does not work, remove that card and the sentence about the base map and say so in the report. Keep the section's look (light background, mono labels, five boxes) and make sure the text fits at 1440 and 390 px.

Run `npm run build` after Step 0, and look at both sections in a screenshot at 1440 and 390 px (save them to `docs/screens/copy/`).

## Step 1 — Amazon Location map (needs `VITE_AWS_LOCATION_KEY` and `VITE_AWS_REGION` in `.env`)
First check `.env` has both values. If `VITE_AWS_LOCATION_KEY` is missing, skip this whole step and say so in the report (the user has to create the key in the Amazon Location console, region ap-southeast-2).
If present:
1. Read `src/lib/mapStyle.ts` and how the landing page, `/app` and the blind-spot panels build their base map. Also read the current Amazon Location documentation for map styles and API keys (https://docs.aws.amazon.com/location/latest/developerguide/using-apikeys.html and the Maps API reference) to confirm the style descriptor URL. The documented form is `https://maps.geo.<region>.amazonaws.com/v2/styles/<Style>/descriptor?key=<key>` with style names Standard, Monochrome, Hybrid, Satellite and an optional `&color-scheme=Dark` or `Light`.
2. With a small script, test the descriptor for `Monochrome` + `Dark` (and, if that fails, `Standard` + `Dark`) with an HTTP `Referer` header of `http://localhost:5173/`. Expect HTTP 200 and JSON with `"version": 8`. Then fetch one vector tile, one glyph file and the sprite that the descriptor points to, with the same Referer, and report their status codes. Never print the key; print URLs with the key replaced by `***`.
3. If a request is blocked (403), report the exact status and say the likely cause (the key's allowed referrer format or allowed actions). Do not weaken anything.
4. If it works, make the Amazon Location style the primary base map everywhere (one shared helper), with automatic fallback to the existing OpenFreeMap style if the descriptor fetch fails or returns non-200, so the demo never shows a blank map. Keep `© OpenStreetMap contributors` visible and also show the attribution that the Amazon Location style provides.
5. The route, stop, fog and blind-spot layers were tuned on a dark OpenFreeMap style. Check them on the new base map (contrast of the fastest line, the Dhundh line, stops, gap red, blind-spot bands, labels) and adjust colours or opacities where needed. Screenshots of the landing ride, `/app` planner (Lucknow and Delhi), blind-spot tab and Angled ride, at 1440 and 390 px, in `docs/screens/amazon-map/`.
6. Check frame time while dragging the slider and while a ride runs (same method as before) is not worse than before (p95 about 17 ms), and that base-map requests go only to `maps.geo.<region>.amazonaws.com` when the key is present.
7. Confirm the key is only in `.env` (ignored) and appears in the built bundle only the way a browser key must (it is a referrer-restricted public key); confirm `.env.example` has a placeholder only.

## Step 2 — Repo hygiene (the repo will be public)
1. Run read-only git commands and list everything that would be committed (tracked files plus untracked files not ignored). Report the total size and every file larger than 5 MB. No file may exceed 50 MB.
2. Make sure these are NOT tracked and are ignored: `.env`, any `.env.*` except `.env.example`, `ref/`, `node_modules/`, `.venv/`, `backend/cache/`, `.aws-sam/`, `.build/`, `__pycache__/`, `.pytest_cache/`, `dist/`, any credentials `.csv`. Fix `.gitignore` where needed.
3. Secret scan over everything that would be committed: patterns `AKIA`, `ASIA`, `aws_secret_access_key`, `SecretAccessKey`, `X-Amz-Signature`, `Bearer `, `fw_`, `sk-`, private key headers, and the exact value of the map key (read from `.env` in code, compare, never print). List any hit as `file:line` and the kind of match, never the value.
4. List where the AWS account id (12 digits) and the S3 bucket name appear. They are not secrets, but report them so the user can decide.
5. Confirm no file in the repo comes from or points into `ref/`, and that no tracked file contains another company's images or text.
6. If anything must be removed or ignored, do it (ignore rules, deleting generated files), and list what you changed.

## Step 3 — Licence and credits
- Add `LICENSE` (MIT, year 2026, holder line `Dhundh contributors`) unless a licence file already exists.
- Make sure `backend/data/LICENSE-DATA.md` (or `NOTICE.md` at the root) states: map data © OpenStreetMap contributors, ODbL, with the link, and that derived files in `backend/data/` and `public/data/` are derived from OpenStreetMap data.
- Add a short `NOTICE.md` crediting: OpenStreetMap contributors, MapLibre GL JS, OpenFreeMap, Amazon Location Service, Geist (SIL Open Font License) and any other font or library the page ships. Check the actual `package.json` dependencies for the list; do not guess.

## Step 4 — README.md at the repo root
Write it for judges who read only this page. Keep it honest and concrete; no marketing words. Sections:
1. **Title and one line**: `Dhundh — in fog, the fastest route is not the one you want.` and a one-sentence description: a router for delivery riders that finds the quickest route that never goes far without a mapped place to stop.
2. **Live demo and video**: write exactly `LIVE_URL_PLACEHOLDER` and `VIDEO_URL_PLACEHOLDER` on their own lines (the user fills them later).
3. **The problem** (3–4 sentences): fog; a rider may need to stop; the fastest route can run for kilometres with no mapped place to stop. No claims about accidents. Mention the 31 December 2025 strike only with the same wording and the same two sources as the landing page's "Why Dhundh" section (Step 0a).
4. **What it does**: the gap-limited router (limit in metres, quickest route that obeys it), the minutes-for-metres curve with the slider, rider and customer screens with the arrival time updating, the simulated ride, and the blind-spot map.
5. **Real results** from `src/data/story.json` and the blind-spot summaries (read the numbers from the files, do not type them from memory): the Lucknow story trip (fastest minutes and gap, Dhundh option minutes and gap, extra minutes), Delhi shares of road length within 800 m and 1.5 km of a mapped place to stop, number of stops and graph size for both cities.
6. **How it works**: short and accurate. State the algorithm: a label-setting Dijkstra search over states (junction, distance since the last mapped stop), keeping only labels not worse on both time and gap (Pareto), with the gap reset at stops; roads split into 50 m pieces; a two-wheeler speed table; corridor search with a time budget. Define "mapped place to stop" exactly as the app does (definition B, label `mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)`), and say definition A (confirmed 24/7) exists.
7. **Architecture**: a Mermaid diagram (keep it simple and valid) of laptop prep → S3 → Lambda → API Gateway → browser, with Amplify Hosting and Amazon Location; and a table of AWS services (service, what it does here, region ap-southeast-2).
8. **Honest limits**: whole cities of Delhi and Lucknow only; travel times without live traffic; simulated rides and simulated trips, not live navigation; mapped places only and OpenStreetMap may be missing some (hours not confirmed for many fuel stations and pharmacies); gaps of about 1–2 km are what the data supports, not 800 m; the greedy rest-point idea was tested and dropped because it helped only about 1% of simulated trips; trips are capped at 8 km; the free-plan AWS account is in Sydney.
9. **Run it locally**: prerequisites, `npm install`, `.env.example` values, `npm run dev`; backend prep (`backend/prep`, Python 3.12 venv), tests (`pytest backend/tests`), and a pointer to `backend/DEPLOY.md` for the AWS deploy. Verify every command you write by running it or checking that the file exists.
10. **Built with AI**: list the AI tools honestly: Claude Code (run through Fireworks Nexus) for coding, and Claude for planning and review. Add the sentence `All project code was written after the hackathon opened on 17 December 2026.` and flag in your report that the user must confirm it.
11. **Credits and licence**: pointers to `LICENSE`, `NOTICE.md` and the data licence.
Use at most four screenshots from `docs/screens/` (copy the chosen files to `docs/readme/` with plain names): landing hero, the ride, the planner, the blind-spot map. Reference them with relative paths.

## Step 5 — Verify
- `npm run build` passes with no errors or warnings; `pytest backend/tests` passes.
- Every relative link and image path in the README, NOTICE and docs exists (write a tiny script and report any miss).
- The Mermaid block has valid syntax (check carefully by eye and, if you can run it, with `npx -y @mermaid-js/mermaid-cli`; if that is not possible, say it was checked by eye only).

## Finish
Short report: Step 0 result (the final text of both sections and the screenshots), Step 1 result (map style used, status codes, screenshots, frame time, or skipped and why), repo hygiene findings (size, large files, ignore changes, secret scan results by `file:line`, account id locations), files created or changed, the list of placeholders the user must fill (`LIVE_URL_PLACEHOLDER`, `VIDEO_URL_PLACEHOLDER`, anything else), and anything the user must confirm. No commits.