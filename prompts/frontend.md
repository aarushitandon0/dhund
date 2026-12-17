# Task: build the Dhundh frontend (story page + app views)

## What Dhundh is
Dhundh is a routing engine for two-wheeler delivery riders on foggy winter mornings in Delhi-NCR. The fastest route is not always the safest one. It can run along long stretches with no fuel station, pharmacy or hospital, so a rider who needs to stop has nowhere to go.

Dhundh does one job in three layers:
1. **Gap-limited router.** It finds the quickest route that never goes more than a set distance (for example 800 m) without a mapped place to stop.
2. **Minutes for metres.** A slider trades extra minutes for a shorter longest gap. The rider's route and the customer's arrival time update together.
3. **Blind-spot map.** Roads are coloured by distance to the nearest mapped stop, and the app suggests where one new rider rest point would help the most trips.

A "mapped stop" is a hospital, or a fuel station or pharmacy mapped as open 24/7. Never use the words "safe stop", "safe route" or "prevents accidents". Use "mapped place to stop", "more places to stop" and "longest gap".

## Design direction
Reference images are in the `ref/` folder: `ref/1.png` (opening and scroll hero), `ref/2.png` (data panels and footer) and `ref/3.png` (transitions). Each is a sheet of frames from a scroll-driven product page, with the time marked on every frame. Open and study all three before you start.

They are for motion and layout feel only. Do not copy any brand, logo, layout, text, colour or asset from them. Never import, embed or reference these files from the app's code, and do not remove `ref/` from `.gitignore`.

Use these motion ideas:
- One fixed text card stays in place while the scene behind it changes with scroll.
- Thin grid lines over the background.
- A small blinking square marker, like a cursor.
- Dark "hologram" panels with small monospace data labels, for example `LONGEST GAP  2.4 km`.
- Particles that gather into the logo.
- A pill-shaped navigation bar.

The feeling is a cold, foggy 6 AM in North India. The city is blue and quiet, and the only warm light is where help is. **Cold world, warm help.**

### Colours (CSS variables)
| Token | Hex | Use |
| --- | --- | --- |
| `--night` | `#0B1220` | Dark sections, map background |
| `--deep` | `#14213A` | Panels, cards on dark |
| `--frost` | `#F3F7FB` | Light sections (cool white, never cream or paper) |
| `--mist` | `#C9D6E3` | Fog, borders, muted text on dark |
| `--sky` | `#7CC4F0` | Main accent: Dhundh's route, links, active states |
| `--ice` | `#D8EEFB` | Highlights, snow |
| `--slate` | `#5B6B80` | Secondary text on light |
| `--ember` | `#FFB547` | Mapped stops and their glow ONLY |
| `--gap` | `#E86A6A` | The longest gap on a route ONLY |

Amber must mean "a place to stop", and coral must mean "the gap". Use them nowhere else. Check that text contrast meets WCAG AA.

### Type
- Headings and body: **Geist** (open font licence)
- Data labels and numbers: **Geist Mono**, uppercase labels with wide letter spacing
- Large, calm headings. No more than two weights on a screen.

### Texture
- **Fog:** two or three slow, drifting layers of soft noise on a canvas, at low opacity. Around every mapped stop, the fog thins in a soft amber circle. This single effect tells the story, so get it right.
- **Snow:** few, small, slow particles, with slight sideways drift. Never cartoon-like. Reduce on mobile.
- **Grid:** 1 px lines at about 6% opacity on `--frost` and about 8% on `--night`.

## Stack
- React + Vite + TypeScript, Tailwind CSS
- MapLibre GL JS for maps
- Map style from **Amazon Location Service** (Maps, `Monochrome` style, `Dark` colour scheme) using an API key from `.env` (`VITE_AWS_LOCATION_KEY`, `VITE_AWS_REGION`). Check the current Amazon Location docs for the exact style URL format before writing it.
- GSAP with ScrollTrigger for pinning and scroll-scrubbed animation, and Lenis for smooth scroll
- Hosted later on AWS Amplify, so keep it a static build
- Credit "© OpenStreetMap contributors" wherever a map shows, and keep the Amazon Location attribution

Check the MapLibre version you install for how it supports sky and fog (in v5, `setSky` with fog colour and blend settings). If a setting is not supported, use the canvas fog layer alone. Do not invent APIs.

## Data rule
The router API does not exist yet. Put all data behind one module, `src/data/dhundh.ts`, with typed functions such as `getRoutes(pickup, drop, gapLimit)`. For now, return clearly labelled sample data from `src/data/sample.json`. While the sample is in use, show a small `SAMPLE DATA` tag in the corner of every map. Never show made-up numbers as if they were real results.

## Page 1: the story page (`/`)
A scroll story of about seven screens. A pill nav (Dhundh, How it works, Try it) is fixed at the top.

1. **Opening (frost, grid).** A centred card reads "6:00 AM. Visibility 50 m." with a smaller line: "Someone ordered milk for their morning chai." A blinking square sits above the card, with "Scroll to begin" and a small arrow below. Light snow falls.
2. **The ride (pinned, about 4 screens of scroll).** The background becomes a full-screen dark map of one Delhi area, tilted to about 55°, with heavy fog. The camera follows the route as you scroll, using scroll-scrubbed `flyTo` or `easeTo`. The fixed white card at the bottom-left swaps its text at each step:
   - "A delivery rider heads out into the fog."
   - "The fastest route." The route draws in `--mist`.
   - "Its longest stretch with nowhere to stop." That stretch glows in `--gap`, and a mono label shows its length.
   - "Dhundh's route." The new route draws in `--sky`, and mapped stops light up in `--ember`, thinning the fog around them.
   - "A shorter longest gap, for a few more minutes." Labels show both numbers.

   Card text change: the old line fades out and moves up 12 px with a slight blur, and the new line fades in from 12 px below. Use 0.6 s with `expo.out`.
3. **Transition.** Snow and fog particles rise and gather into the Dhundh logo, made of dots, on `--night`. Then the section wipes up into a frost section.
4. **How it works (frost, grid).** Three blocks, one per layer. Each has a dark rounded panel showing a small live map or animation, with mono labels, and a title and two-line description below:
   - **Gap-limited router:** the route redraws as a limit pill toggles between 1.5 km, 800 m and 500 m.
   - **Minutes for metres:** a small curve of extra minutes against longest gap, with a dot moving along it.
   - **Blind-spot map:** roads fade from `--sky` (near a stop) to `--gap` (far from one), and one suggested rest point pulses in `--ember`.
   Panels slide up 40 px and fade in as they enter. Labels count up when they appear.
5. **Two screens (night).** Rider and customer phone mock-ups side by side. Rider: "Next mapped stop: 300 m". Customer: "Arriving 6:14. Foggy morning, 4 extra minutes for a route with more places to stop." Mark both as example values.
6. **Built on AWS (frost).** A simple row of service names in mono text: Amazon Location Service, AWS Lambda, Amazon API Gateway, Amazon S3, AWS Amplify. Use no logos.
7. **Footer (night).** "Somewhere to stop, every few hundred metres." Add a "Try it" button and the OpenStreetMap credit.

## Page 2: the app (`/app`)
A full-screen dark map with a side panel. This is what the demo video shows most, so it must look excellent and stay simple.
- **Panel:** pickup and drop fields, a "Foggy morning" switch, and the **gap slider** (labelled "Never more than ___ m without a place to stop").
- **Map:** the fastest route in `--mist`, Dhundh's route in `--sky`, mapped stops as amber dots with a soft glow, and the longest gap of each route in `--gap`.
- **Result card:** in mono, show `LONGEST GAP` for both routes, `EXTRA TIME`, and the new `ARRIVAL`.
- **Tabs:** Planner (default), Rider view (a phone frame with big text for one-thumb use), Customer view (a phone frame), and Blind spots (the coloured roads and the suggested rest point).
- Moving the slider animates the route change smoothly over about 0.5 s and does not jump.

## Motion rules
- Scrub scroll animations to scroll position. Avoid timers on the story page.
- Easing: `expo.out` or `power3.out`. Durations: 0.4–1.2 s.
- Respect `prefers-reduced-motion`: then turn off snow, fog drift and camera moves, and use simple fades.
- Target a smooth 60 fps on a normal laptop. Draw fog and snow on one canvas, cap the particle count, and pause the canvas when it is off-screen.
- Make it responsive. On mobile, the pinned map section becomes shorter and the side panel becomes a bottom sheet.

## Do not
- Use AI-generated images or stock photos. Visuals come from the real map, code-drawn graphics, and type.
- Use any delivery company's name, logo or colours.
- Add features beyond this file: no login, chat, SOS, weather API or live fog detection.
- Claim the route is "safe", that it prevents accidents, or that it detects fog.

## Build order
Work through these steps in order, finishing each before starting the next. Do not stop to report between steps. Make every decision yourself using this file. Only stop early if something truly blocks you, such as a missing API key.

1. Project setup, colour tokens, fonts, grid and the fog-and-snow canvas
2. App page `/app` with sample data: map, both routes, stops, slider and result card
3. Rider, customer and blind-spot tabs
4. Story page sections 1 and 2 (opening and the pinned ride)
5. Story page sections 3 to 7
6. Reduced-motion, mobile and performance pass
7. Check: run `npm run build` and fix every error and warning. Open both pages in the browser, scroll the whole story, move the slider, and switch every tab. Fix anything broken or ugly.

## Final report (only once everything is done)
Give one short report:
- How to run it (the exact commands)
- What to look at, page by page
- Anything you could not do, or that still uses sample data
- Every library you added, with its licence

Do not make any git commits. I will commit myself.