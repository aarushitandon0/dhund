# Notice and credits

Dhundh's code is released under the MIT licence (see `LICENSE`). The third-party
components and data it uses are credited here.

## Map data

- **OpenStreetMap** — road network, hospitals, fuel stations and pharmacies.
  © OpenStreetMap contributors, licensed under the Open Database License (ODbL):
  https://www.openstreetmap.org/copyright
- Derived data in `backend/data/` and `public/data/` (graphs, stop lists, blind-spot
  roads and tiles) is derived from OpenStreetMap data and is under the same ODbL terms.
  See `backend/data/LICENSE-DATA.md`.

## Maps and tiles

- **MapLibre GL JS** 6.22.0 — BSD-3-Clause — https://maplibre.org/
- **OpenFreeMap** — vector tiles and fonts used by the fallback base map (OpenStreetMap
  data) — https://openfreemap.org/
- **Amazon Location Service** — optional base map style, when an API key is configured —
  https://aws.amazon.com/location/

## Fonts

- **Geist** and **Geist Mono** — © Vercel, licensed under the SIL Open Font License 1.1
  (`OFL-1.1`), shipped through `@fontsource/geist-sans` and `@fontsource/geist-mono` —
  https://fonts.google.com/specimen/Geist

## JavaScript libraries the page ships

Versions are from `package.json` and `package-lock.json`.

| Library | Licence |
| --- | --- |
| React, React DOM | MIT |
| React Router | MIT |
| MapLibre GL JS | BSD-3-Clause |
| GSAP | GSAP Standard "no charge" license — https://gsap.com/standard-license |
| Lenis | MIT |
| Tailwind CSS | MIT |
| uqr 0.1.3 — QR codes drawn in the browser (Send to phone) | MIT — https://github.com/unjs/uqr |

## Build and development tools

| Tool | Licence |
| --- | --- |
| Vite | MIT |
| TypeScript | Apache-2.0 |
| @vitejs/plugin-react | MIT |
| @tailwindcss/vite | MIT |

## Backend

The router in `backend/dhundh/` uses only the Python standard library. The laptop-only
data preparation in `backend/prep/` uses OSMnx (MIT), which brings in GeoPandas (BSD-3),
Shapely (BSD-3) and NetworkX (BSD-3). The Lambda handler uses `boto3` (Apache-2.0),
provided by the AWS Lambda Python runtime.
