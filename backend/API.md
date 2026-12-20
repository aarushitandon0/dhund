# Dhundh API

Base URL: `https://dafyy72tr9.execute-api.ap-southeast-2.amazonaws.com` (region `ap-southeast-2`).
HTTP API (payload format 2.0). Responses are JSON with `Content-Type: application/json`.
CORS headers are added by API Gateway (origins `http://localhost:5173`, `http://127.0.0.1:5173`,
`https://main.d31dwdzob9jme5.amplifyapp.com`, `https://dhundh.d31dwdzob9jme5.amplifyapp.com` and the
`ExtraOrigin` stack parameter, default `http://localhost:4173`; methods `GET, POST, OPTIONS`;
header `content-type`; preflight cache 600 s). `OPTIONS` on any path returns `204` with an empty
body; the `access-control-*` headers on it and on every response come from API Gateway.
The default stage is throttled to 5 requests per second, burst 10. No API key is needed.

## Definitions

- **Definition B** (default): `mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)`.
  A hospital, fuel station or pharmacy mapped in OpenStreetMap counts as a place to stop.
- **Definition A**: strict — a hospital, or a fuel station/pharmacy whose `opening_hours` is exactly `24/7`.
- **Definition P** (optional, off by default in the app): B plus mapped parking areas
  (`amenity=parking` or `motorcycle_parking`, with private/on-road ones filtered out in the data prep).
  Its `definition_label` is `mapped place to stop (hospital, fuel station, pharmacy or parking area; hours and access not confirmed)`.
  P is available for a city only when its optional `reset_P.json` and `stops_P.geojson` files exist; the
  handler loads them only on first use. If they are missing, `GET /cities` does not list `"P"` for that
  city, `POST /plan` with `definition: "P"` returns `400 invalid_request`, and A/B work as before.
- Gap limits, in metres, tried from large to small: `[3000, 2500, 2000, 1500, 1200, 1000, 800]`.
- **Trips longer than 8,000 m straight line are rejected** with `too_far`.
- Every route's longest gap is measured with the router's node-based gap: the length of the
  longest stretch of the route between two mapped places to stop (the pickup counts as a place
  to start from). A Dhundh route never shows a gap above its limit.
- **Gap-limited options only search within 4 km of the straight line** between pickup and drop
  (a 2 km corridor around the straight line first, then 4 km; never the whole city). The
  `fastest` route keeps the full fallback and always gets a route. Infeasible means: **no route
  meets this limit within 4 km of the straight line between pickup and drop, on the mapped data.**
- **Time budget:** all gap-limited options together get 12 seconds. The `fastest` route is
  computed before the budget starts and does not count toward it. When the budget runs out, the
  remaining limits come back with `feasible: null` and `reason: "time_budget"`, and the response
  has `"partial": true`; options already computed are returned as normal.
- Route geometry is a list of `[lon, lat]` pairs, simplified to about 5 m, rounded to 5 decimals.

## `GET /health`

```json
{ "ok": true, "region": "ap-southeast-2", "build_id": "11f461413c7e", "cities_loaded": ["delhi"], "features": ["conditions", "reports"], "computed_ms": 0, "cold_start": false, "runtime": "aws-lambda" }
```

`build_id` is a short hash (12 hex characters) of the backend Python files the handler is
running (`app.py` and every `dhundh/*.py`, in sorted order). `scripts/start-demo.ps1` compares
it with the hash of the current source tree (`backend/scripts/print_build_id.py`) before
reusing an API already listening on the port; if they differ, the script stops and asks you to
close that process. Older deployments do not have `build_id`.
`cities_loaded` lists the cities whose graph is loaded in this Lambda execution environment
(Delhi is loaded at module level; every other city in `backend/dhundh/cities.py` loads lazily on its first request).
`features` lists optional routes the deployment supports; `"conditions"` means `GET /conditions`
exists, and `"reports"` means reports storage is configured and working (`GET /reports`,
`POST /reports`, and reports left out of `/plan`). Clients must call `/conditions` or `/reports`
only when listed, because older deployments do not have them (and do not have the `features`
field at all). `"reports"` is omitted when the table is not configured or cannot be reached.
`runtime` is `"aws-lambda"` in the deployed Lambda and `"sam-local"` when the handler runs under
`sam local` (`AWS_SAM_LOCAL=true`). The `region` value under `sam local` can look like a real
region, so clients must check `runtime` first. Older deployments do not have this field.

## `GET /cities`

```json
{
  "cities": [
    {
      "id": "delhi",
      "name": "Delhi",
      "bbox": [76.84, 28.4, 77.35, 28.88],
      "center": { "lat": 28.64, "lon": 77.095 },
      "definition_label": "mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)",
      "definitions": ["A", "B", "P"],
      "limits_m": [3000, 2500, 2000, 1500, 1200, 1000, 800],
      "presets": [ { "name": "Karol Bagh", "lat": 28.6514, "lon": 77.1907 } ],
      "default_trip": { "pickup": "Karol Bagh", "drop": "Connaught Place" },
      "max_trip_m": 8000,
      "blindspot_summary": { "...": "the city's blindspot_summary.json" }
    }
  ],
  "computed_ms": 72,
  "cold_start": false
}
```

- `bbox` is `[min_lon, min_lat, max_lon, max_lat]`.
- `presets` are 10 named places per city, each checked to snap to a mapped road within 300 m.
- `default_trip` names two presets: `pickup` and `drop`.
- `blindspot_summary` is copied from `backend/data/<city>/blindspot_summary.json`.
- `definitions` lists the definitions the city really has: `["A", "B"]`, plus `"P"` when the
  optional parking files (`reset_P.json`, `stops_P.geojson`) exist. Older deployments do not
  have this field; treat a missing field as `["A", "B"]`.

## `POST /plan`

Request body (at most 4 KB):

```json
{
  "city": "lucknow",
  "pickup": { "lat": 26.8467, "lon": 80.9462 },
  "drop": { "lat": 26.876, "lon": 80.927 },
  "definition": "B",
  "max_extra_minutes": 6,
  "pause_below_m": 200
}
```

- `city`: one of the city ids in the shared list `backend/dhundh/cities.py` (`delhi`, `lucknow`, `navi_mumbai`).
- `pickup` / `drop`: `{"lat": .., "lon": ..}` (a `[lat, lon]` pair is also accepted).
- `definition`: optional, `"A"`, `"B"` or `"P"`, default `"B"`. `"P"` counts B's stops plus mapped
  parking areas and is available only when the city's `definitions` lists `"P"`; otherwise the
  request returns `400 invalid_request`.
- `max_extra_minutes`: optional, a number from `0` to `15` (inclusive). Any other value (a string,
  boolean, `null`, or a number outside that range) returns `400 invalid_request`. When present,
  the response adds `recommended` (see below).
- `pause_below_m`: optional, one of `50`, `200`, `500` or `1000` (metres). Any other value returns
  `400 invalid_request`. When present, the response adds `dispatch` (see below). It never changes
  the routes.
- Each point must be inside the city's bounding box and within 300 m of a mapped road.
- Straight-line pickup-to-drop distance must be at most 8,000 m.

Response 200:

```json
{
  "city": "lucknow",
  "definition": "B",
  "definition_label": "mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)",
  "straight_line_m": 3774,
  "limits_m": [3000, 2500, 2000, 1500, 1200, 1000, 800],
  "fastest": { "minutes": 8.4, "distance_m": 4439, "longest_gap_m": 2800,
               "geometry": [[lon, lat], ...],
               "gap_segment": { "start_m": 0, "end_m": 2800, "geometry": [[lon, lat], ...] },
               "stops_along": [ { "at_m": 930, "name": "...", "kind": "hospital", "hours_confirmed": true } ],
               "near_spans": [[0.0, 121.2], [970.6, 1104.9]],
               "places": [ { "id": "node/123", "name": "City Hospital", "kind": "hospital",
                             "hours_tagged_24_7": false, "lat": 26.85, "lon": 80.94, "at_m": 970,
                             "road_access_m": 0 } ],
               "places_reachable": 1,
               "backup_gap_m": 3795,
               "backup_worst_place_id": "way/1419507118",
               "place_spans": { "node/123": [[970.6, 1104.9]] } },
  "options": [
    { "limit_m": 3000, "feasible": true, "reason": null, "minutes": 8.4, "extra_minutes": 0.0,
      "distance_m": 4439, "longest_gap_m": 2800, "geometry": [...], "gap_segment": {...},
      "stops_along": [...], "near_spans": [...], "places": [...], "corridor_used_km": 2 },
    { "limit_m": 800, "feasible": false, "reason": "none_near_direct_route", "minutes": null,
      "extra_minutes": null, "distance_m": null, "longest_gap_m": null, "geometry": null,
      "gap_segment": null, "stops_along": null, "corridor_used_km": null }
  ],
  "stops": [ { "lat": .., "lon": .., "kind": "fuel", "name": "...", "hours_confirmed": false } ],
  "corridor_km_used": 2,
  "partial": false,
  "help_routes": [
    { "minutes": 9.9, "extra_minutes": 1.5, "distance_m": 5100, "longest_gap_m": 1839,
      "geometry": [...], "gap_segment": {...}, "stops_along": [...],
      "near_spans": [...], "places": [...], "corridor_used_km": 2 }
  ],
  "help_partial": false,
  "backup_routes": [
    { "limit_m": 1500, "minutes": 15.1, "extra_minutes": 6.7, "distance_m": 6500,
      "longest_gap_m": 958, "geometry": [...], "gap_segment": {...}, "stops_along": [...],
      "near_spans": [...], "places": [...], "backup_gap_m": 1428,
      "backup_worst_place_id": "node/456",
      "place_spans": { "node/456": [[3000.0, 3100.0]] }, "corridor_used_km": 2 }
  ],
  "backup_partial": false,
  "recommended": {
    "path": "backup-0", "minutes": 15.1, "extra_minutes": 6.7, "distance_m": 6500,
    "extra_distance_m": 2061, "longest_gap_m": 958, "fastest_longest_gap_m": 2811,
    "backup_gap_m": 1428, "places": 7, "spots": 5, "changed": true
  },
  "computed_ms": 640,
  "cold_start": false
}
```

Fields:

- `straight_line_m`: straight-line distance from pickup to drop.
- `limits_m`: the gap limits in the order of `options` (large to small).
- `fastest`: the quickest route (no gap limit). `minutes` rounded to 0.1; `distance_m`,
  `longest_gap_m`, `start_m`, `end_m`, `at_m` rounded to the nearest metre.
- `options`: one entry per limit in `limits_m`, in the same order. `extra_minutes` is
  `minutes - fastest.minutes` rounded to 0.1. Once a limit has no feasible route within 4 km
  of the straight line, that limit and every smaller one are `feasible: false` with
  `reason: "none_near_direct_route"` and every other field `null`.
- `reason`: `null` when `feasible` is `true`; `"none_near_direct_route"` when `feasible` is
  `false` (no route meets this limit within 4 km of the straight line between pickup and drop,
  on the mapped data); `"time_budget"` when `feasible` is `null` (the 12 s budget for the
  options ran out before this limit was searched).
- `feasible`: `true`, `false`, or `null`. `null` means the time budget ran out before this
  limit was searched; all other fields of that option are `null`. Treat it as "not computed",
  not as infeasible.
- `partial`: `true` when the time budget ran out and one or more options are `feasible: null`;
  otherwise `false`.
- `geometry`: `[[lon, lat], ...]`, simplified to about 5 m, 5 decimals.
- `road_names` (on `fastest`, every feasible option, every help route and every backup route;
  additive): `[{ "from_index", "to_index", "name" }, ...]` runs along `geometry`, from the
  per-node OpenStreetMap road names (`node_road.json.gz`). A run covers the geometry segments
  from `from_index` to `to_index - 1`: the road is named from `geometry[from_index]` to
  `geometry[to_index]`. Segments with no mapped name are not covered by any run, so clients
  must treat gaps as unknown and never guess a name. An empty list means no names are available
  for this city.
- `gap_segment`: the longest-gap stretch of the route as a polyline, with its start and end
  distance along the route in metres.
- `stops_along`: counting stops within 100 m of the route, in order along it, with distance
  along the route (`at_m`), `name`, `kind` (`hospital`, `fuel` or `pharmacy`) and
  `hours_confirmed` (true only for hospitals and stops tagged `24/7`).
- `near_spans` (on `fastest`, every feasible option and every help route): `[[from_m, to_m], ...]`,
  the stretches of the route where consecutive path nodes are reset nodes (each node within 100 m
  of a counting stop), rounded to 0.1 m. An isolated reset node is a zero-length span
  `[at_m, at_m]`. These are where the gap is zero: the longest gap is the largest stretch from the
  start to the first span, between spans, or from the last span to the end.
- `places` (on `fastest`, every feasible option and every help route): the distinct mapped places
  that cause the resets along the route, in route order. For each reset node on the path, the
  counting stops within 100 m of that node are taken with the same definition and haversine
  distance as the reset set. Each item is `{ "id", "name", "kind", "hours_tagged_24_7", "lat",
  "lon", "at_m", "road_access_m" }`: `id` is the OpenStreetMap id, `name` is `null` when unnamed,
  `kind` is `hospital`, `fuel` or `pharmacy`, `hours_tagged_24_7` is `true` only when the data
  really has the `opening_hours=24/7` tag (also for hospitals), and `at_m` is the distance along
  the route to the nearest path node. Two stops are treated as one place when they have the same
  kind, are within 60 m of each other, and have the same name ignoring case and spaces (or at
  least one is unnamed). This merge applies to `places` only; `stops_along`, `stops` and the
  reset sets are unchanged.
- `road_access_m` (on each place): the shortest **road** distance in metres, following the graph's
  directed edges (one-way rules), from any path node within 100 m (straight line) of the place to
  the graph node nearest to the place, rounded to the nearest metre. It is `null` when that
  distance is over 400 m (the bounded Dijkstra stops there). This is information only: it does
  not change the gap, the counts or the ranking. Entrances are not checked.
- `places_reachable` (on `fastest`, every feasible option, every help route and every backup
  route): the number of the route's `places` whose `road_access_m` is 300 m or less.
- `help_routes`: a separate list (never inside `options`) of up to 2 routes found by a plain
  Dijkstra that prefers roads near mapped places: an edge costs `time` when it ends at a reset
  node, else `time * (1 + weight)`, tried for weights `0.5, 1, 2, 4` with the 2 km corridor
  (doubled to 4 km, never the whole city) and its own total budget of 3 seconds after the options.
  `minutes` and `extra_minutes` are real travel time, never the weighted cost. Each item has the
  same route fields as a feasible option except `limit_m`, `reason` and `feasible`, plus
  `near_spans` and `places`. A route is kept only if it is at most 8 minutes slower than
  `fastest`, its node path is not the same as another returned route, and it has more places than
  every returned route that is as quick or quicker; at most 2 are kept (most places first, on a
  tie the quicker one). An empty list is a normal result. The existing `stops` union is
  unchanged: it covers the fastest route and the feasible options, not help routes.
- `help_partial`: `true` when the 3-second help budget ran out before every weight was tried;
  routes that finished are still returned. It is separate from `partial`.
- `backup_gap_m` (on `fastest`, every feasible option, every help route and every backup route):
  the worst longest gap over every case where exactly one of the route's places is closed. A
  place is a merged place (same kind, within 60 m, same or missing name), and the merge groups
  are computed for the whole city, independent of the route; the `places` list itself is
  unchanged. For each reset node, the places within 100 m are taken; a reset node near two
  places still resets when one closes, and a reset node left with no place by a rounding edge
  case gets its nearest stop. Same start, end and arrival rules as `longest_gap_m`. A route with
  no places has `backup_gap_m` equal to `longest_gap_m` and `backup_worst_place_id: null`.
- `backup_worst_place_id`: the `id` of the place whose closure gives the largest gap (one of
  the route's `places` ids), or `null`.
- `place_spans`: object mapping each place id on the route to `[[from_m, to_m], ...]`, the
  stretches where the path is within reach (100 m) of that place, rounded to 0.1 m. Closing a
  place removes its stretches; the longest gap can be recomputed from the remaining spans.
- `backup_routes`: a separate list (never inside `options`) of up to 2 routes that stay within
  their own limit even if any one place is closed. Each is found by a label-setting search over
  states `(time, g1, p, g2)` (metres since the last place, that place or `None` after a node
  with two or more places, metres since the last place other than `p`), run after the other
  searches with the 2 km then 4 km corridor, the same deadline style and its own 6-second total
  budget. Limits are tried large to small; once one has no route, smaller ones are not tried;
  an optimum that already holds a smaller limit is reused. Each item has the same fields as a
  help route plus `limit_m` (the tightest limit it was found or reused for) and the three backup
  fields. A route is kept only if it is at most 8 minutes slower than `fastest`, its node path
  is not the same as another returned route, and its backup gap is at least 25% shorter than
  that of every returned path as quick or quicker; at most 2 are kept, with the shortest backup
  gaps. An empty list is a correct result. Backup routes do not change `stops`.
- `backup_partial`: `true` when the 6-second backup budget ran out before every limit was tried;
  routes that finished are still returned. It is separate from `partial`.
- `recommended`: present only when the request had `max_extra_minutes`. It looks at every
  returned path (fastest, feasible options, help routes and backup routes), keeps those within
  the allowed extra minutes and with at least as many separate spots as the fastest (the 200 m
  rule), and chooses the shortest longest gap; ties go to the shorter backup gap, then fewer
  minutes. If nothing beats the fastest route's longest gap, the fastest route is chosen. Fields:
  `path` (`"fastest"`, the limit as a string such as `"1500"`, `"help-<i>"` or `"backup-<i>"`),
  `minutes`, `extra_minutes`, `distance_m`, `extra_distance_m`, `longest_gap_m`,
  `fastest_longest_gap_m`, `backup_gap_m`, `places` (count of mapped places), `spots` (count of
  separate spots) and `changed` (`false` when the fastest route is kept).
- **Older deployments do not have `road_names`, `near_spans`, `places`, `help_routes`,
  `help_partial`, `backup_routes`, `backup_partial`, `recommended` or the backup route fields.**
  Clients must treat them as optional (the saved `src/data/story.json` is in the older format).
  Older deployments also do not have `/conditions`, `features`, `definitions` or definition `P`.
  With `definition: "P"`, `places[].kind` and `stops_along[].kind` may be `"parking"`.
- `stops`: the union of counting stops within 150 m of any returned route.
- `corridor_km_used`: the straight-line corridor around pickup-drop that the fastest route
  used: `2` (2 km), `4` (the router doubled it) or `null` (no corridor). Each feasible option
  also carries its own `corridor_used_km` (the corridor the route it returned actually used;
  when it reuses an earlier route it reports that route's corridor). An option's own search
  only tries 2 km then 4 km, so `null` on an option only happens when it reuses a `fastest`
  route that itself fell back to no corridor.
- `places_left_out`: always present; `[]` when there are none. Each item is
  `{ "id", "name", "status", "time" }` for a place whose latest current rider report is `closed`
  or `no_entry`, so it was treated as not there for this plan. The merged place (same kind,
  within 60 m, same or missing name) is left out once; a reset node stays a reset node only if
  another usable place is within 100 m. The gap, places, spots, backup gap and recommended route
  all use the smaller reset set and stop list. Reports count for 3 hours; the latest report for a
  place wins, so a later `open` cancels a `closed`. `name` is `null` for an unnamed place.
- `reports_unavailable`: present and `true` only when reports storage is configured but reading
  reports failed or took over 1 second; the plan is then made without reports. Absent otherwise.
- `dispatch`: present only when the request had `pause_below_m`. It is
  `{ "status": "hold" | "go" | "unknown", "pause_below_m": 200, "visibility_m": 2500,
  "station_name": "Lucknow airport", "observed_at": "2026-12-18T12:30:00Z" }`. `hold` when the
  latest measured airport visibility is under the limit, `go` when it is not (exactly the limit
  is `go`), `unknown` when there is no report or the report is over 90 minutes old. The measured
  value, station name and time are included (null when there is no report). It never changes the
  routes.
- `computed_ms`: time spent planning the request in milliseconds (not data loading).
- `cold_start`: `true` on the first request for that city handled by this Lambda execution
  environment (includes loading the city data into `/tmp/<city>/`).

## `GET /conditions?city=<city id>`

Information only: measured visibility at the city's airport from the NOAA Aviation Weather Center
METAR feed (`/api/data/metar`, no key). The station is fixed in code (`VIDP` for Delhi, `VILK` for
Lucknow); user input never goes into the outgoing URL. The response is cached in memory for 10
minutes per city, the upstream call has a 3 s timeout, and the request sends a custom `User-Agent`.
On any upstream failure the route returns HTTP 200 with every field `null` (never a 500).

```json
{
  "station": "VILK",
  "station_name": "Lucknow airport",
  "observed_at": "2026-12-18T12:30:00Z",
  "visibility_m": 3000,
  "at_least": false,
  "weather": "haze"
}
```

- `station`: ICAO code of the airport station.
- `station_name`: plain name for display (`Delhi airport (Palam)`, `Lucknow airport`, or `Mumbai airport (CSMIA), about 20 km away`).
- `observed_at`: observation time, ISO 8601 UTC.
- `visibility_m`: visibility in metres read from the raw METAR text (the decoded JSON `visib`
  value can be in statute miles and is not used). `9999` and `CAVOK` give `10000` with
  `at_least: true`. `null` when the raw report is missing or not understood.
- `at_least`: `true` when visibility is 10 km or more (`9999` / `CAVOK`).
- `weather`: `fog`, `mist`, `haze` or `smoke` only when the current report has `FG`, `BR`, `HZ`
  or `FU` (with prefixes such as `-`, `+`, `VC`); otherwise `null`. Fog is never guessed from the
  visibility number.
- A missing or unknown `city` returns `400 invalid_request`.
- This cannot compare roads or paths: METAR is one point, and air quality (modelled by CAMS via
  Open-Meteo in the browser) is pollution, not fog.

## `GET /reports?city=<city id>`

Returns the latest current report for each place in the city (reports count for 3 hours; the
check is in code as well as DynamoDB time-to-live). `city` must be one of the shared city ids, else
`400 invalid_request`. When reports storage is not configured or cannot be read, returns
`503 reports_unavailable`.

```json
{
  "city": "lucknow",
  "reports": [
    { "place_id": "node/123", "status": "closed", "time": "2026-12-18T12:30:00Z" }
  ]
}
```

`status` is `open`, `closed` or `no_entry`. The stored item holds only `city`, `place_id`,
`status`, `time` and `expiry`; no name, phone, location, address or device id is stored.

## `POST /reports`

Request body (at most 4 KB, exactly these three fields; any other field is an error):

```json
{ "city": "lucknow", "place_id": "node/123", "status": "closed" }
```

- `city`: one of the shared city ids; any other city returns `404 unknown_city`.
- `place_id`: must be a mapped place in that city, else `400 invalid_request`.
- `status`: `open`, `closed` or `no_entry`, else `400 invalid_request`.
- A repeat of the same status for the same place within 30 seconds returns
  `409 repeat_report`. A different status is a correction and replaces the latest report.
- Returns `200` with `{ "city", "place_id", "status", "time" }`.
- When reports storage is not configured or cannot be written, returns
  `503 reports_unavailable`.

## Errors

Every error is JSON: `{"error": "<code>", "message": "<plain words>"}`.

| HTTP | `error` | When |
| --- | --- | --- |
| 400 | `invalid_request` | Body is missing, not JSON, over 4 KB, missing/invalid `city`, `pickup`, `drop` or `definition`, `max_extra_minutes` not a number from 0 to 15, `pause_below_m` not one of 50, 200, 500 or 1000, bad report fields or a place not mapped in that city, or coordinates out of range. |
| 404 | `unknown_city` | `city` is not one of the shared city ids. |
| 409 | `repeat_report` | The same report for the same place was sent less than 30 seconds ago. |
| 503 | `reports_unavailable` | Reports storage is not configured or cannot be reached. |
| 404 | `not_found` | No route on that path. |
| 405 | `method_not_allowed` | Wrong HTTP method for a known path. |
| 422 | `outside_area` | A point is outside the city's bounding box. |
| 422 | `no_road_nearby` | No mapped road within 300 m of a point. |
| 422 | `too_far` | Pickup and drop are more than 8,000 m apart in a straight line. |
| 422 | `no_route` | No road route connects the snapped points (not seen on either city graph). |
| 500 | `internal` | Unexpected server error. |

Errors are logged with the error code and request id; the request coordinates are not logged.
