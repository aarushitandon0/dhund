# Dhundh

A routing engine for two-wheeler delivery riders on foggy winter mornings in Delhi-NCR. The fastest route is not always the safest one to run out of places to stop on — Dhundh finds the quickest route that never goes too long without a mapped place to stop (a hospital, or a fuel station or pharmacy mapped open 24/7).

This repository is the front end: a scroll-driven story page (`/`) and the app (`/app`).

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static build in dist/ (type-checks first)
npm run preview  # serve the production build
```

## Map style (Amazon Location Service)

Copy `.env.example` to `.env` and set:

```
VITE_AWS_LOCATION_KEY=your-api-key
VITE_AWS_REGION=ap-south-1
```

With a key set, maps use the Amazon Location Service **Monochrome** style, **Dark** colour scheme, via the v2 style descriptor URL:

```
https://maps.geo.{region}.amazonaws.com/v2/styles/Monochrome/descriptor?key={key}&color-scheme=Dark
```

Without a key, the app falls back to a code-drawn dark style in Dhundh's palette over OpenFreeMap vector tiles (OpenStreetMap data), so the static build still runs. Map credits adapt automatically.

## Data

The router API does not exist yet. Every screen reads from `src/data/dhundh.ts`, which wraps clearly-labelled sample data in `src/data/sample.json`. Every map shows a `SAMPLE DATA` tag while the sample is in use.

## Structure

- `src/pages/StoryPage.tsx` + `src/pages/story/*` — the scroll story (opening, pinned ride, particle gather, how it works, two screens, built on AWS, footer)
- `src/pages/AppPage.tsx` + `src/pages/app/*` — the planner (map, side panel / bottom sheet, gap slider, result card, rider / customer / blind-spot tabs)
- `src/components/FogCanvas.tsx` — fog and snow on one canvas; fog thins in amber circles around mapped stops
- `src/lib/mapStyle.ts` — Amazon Location style URL + fallback style
- `src/lib/mapLayers.ts` — routes, longest gaps, mapped stops, blind-spot roads
- `src/data/dhundh.ts` — typed data functions (`getRoutes(pickup, drop, gapLimit)`, …)
