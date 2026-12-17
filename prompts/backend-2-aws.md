# Task: backend session 2 — put the router on AWS (Lambda + API Gateway + S3 via SAM)

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end. If a step cannot be done (a command needs interactive input, an AWS permission is missing, a tool is not installed), stop that step, say exactly what is missing and the exact fix, and continue with every step that does not depend on it.

## Rules
- Do NOT make any git commits.
- Do NOT touch the frontend. Do NOT import or reference anything in `ref/`.
- `backend/dhundh/` stays stdlib-only. Only the Lambda handler (`backend/lambda_src/app.py`) may import `boto3` (it is built into the Lambda runtime).
- AWS: region **ap-southeast-2 (Sydney)** only. Create resources only through the SAM template. Never create or use root or access keys other than what `aws configure` already holds. Never print, log or write access keys, secret keys or session tokens anywhere.
- Never write "safe route", "safer", "prevents accidents" or "detects fog" in any file.
- Everything in the report must come from a run.

## Decisions already made (from sessions 1, 1b, 1c)
- Cities: `delhi` (whole NCT) and `lucknow` (whole city). Data is in `backend/data/delhi_full/` and `backend/data/lucknow_full/`.
- Default definition of a place to stop: **B**. Label, exactly: `mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)`. Definition A (strict, confirmed 24/7) exists as `reset_A.json`; the API may accept `"definition": "A"` or `"B"`, default `"B"`.
- Gap limits: `[3000, 2500, 2000, 1500, 1200, 1000, 800]` m, tried from large to small.
- Lambda: runtime **python3.12** (so `sam build` works without Docker), architecture **arm64**, memory **2048 MB**, timeout **29 s**.
- Trips longer than **8,000 m straight line** are rejected (delivery trips are short; cross-city trade-offs took up to 22 s).

## Step 0 — Preflight (stop and report if any fails)
Run and check: `aws sts get-caller-identity` (print only the account id and the user ARN, never keys), `aws configure get region` is `ap-southeast-2`, `sam --version`, `python --version` is 3.12.x or the venv one is. Check that an AWS budget exists: `aws budgets describe-budgets --account-id <id>`; if none, say so in the report (do not create one).

## Step 1 — `backend/dhundh/plan.py` (stdlib only)
One function that does everything a request needs, so it can be tested without AWS:
`plan(graph, meta, reset_set, pickup, drop, limits=LIMITS, max_trip_m=8000)`
- Snap pickup and drop to the nearest graph node within 300 m. Raise a clear error type (not a bare exception) for: unknown input, `outside_area` (outside the city's bounding box), `no_road_nearby` (no node within 300 m), `too_far` (straight line above `max_trip_m`).
- Compute `fastest`, then `gap_limited` for each limit from large to small. **Stop early:** once a limit has no feasible route, mark it and every smaller limit infeasible without searching (a stricter limit cannot be feasible when a looser one is not). Use the corridor option (`corridor_km=2`, the router already falls back to a wider corridor and then none) and record the corridor actually used.
- **One gap measure for everything:** compute every route's longest gap, including the fastest, with the router's own node-based gap, so a Dhundh route never shows a gap above its limit. Do not mix it with the 10 m scorer.
- For each route also return `stops_along`: the counting stops within 100 m of the route in order along it, each with distance along the route in metres, name, kind (`hospital`, `fuel`, `pharmacy`), and `hours_confirmed` (true only for hospitals and stops tagged 24/7). Also return the largest-gap section as a polyline.
- Also return the union of stops within 150 m of any returned route as `stops`.
- Route geometry is a list of `[lon, lat]` pairs, simplified to about 5 m, coordinates rounded to 5 decimals.
Add `backend/tests/test_plan.py`: bad inputs map to the right error types; early stop gives the same feasible/infeasible results as running every limit; every returned option's longest gap is at most its limit; options are in the same order as the limits; `extra_minutes` equals option minutes minus fastest minutes (rounded to 0.1).

## Step 2 — The handler `backend/lambda_src/app.py`
Routes (API Gateway HTTP API payload format 2.0; read `rawPath` and `requestContext.http.method`):
- `GET /health` → `{"ok": true, "region": ..., "cities_loaded": [...]}`.
- `GET /cities` → for each city: `id`, `name`, `bbox`, `center`, `definition_label`, `limits_m`, `presets` (named places with lat/lon), `default_trip` (pickup/drop preset names), `max_trip_m`, and `blindspot_summary` (the numbers from that city's `blindspot_summary.json`).
- `POST /plan` → body `{"city": "delhi", "pickup": {"lat": .., "lon": ..}, "drop": {"lat": .., "lon": ..}, "definition": "B"}`.
Behaviour:
- Load graph, reset sets, stops, meta from S3 into `/tmp/<city>/` on first use, **at module level for Delhi** (Lambda's init phase runs with extra CPU) and lazily for the other city. Bucket name is in env var `DATA_BUCKET`. Keep loaded cities in a module-level dict.
- Reject a body over 4 KB. Return JSON with `Content-Type: application/json`. CORS headers are added by API Gateway, not the handler.
- Errors are JSON: `{"error": "<code>", "message": "<plain words>"}` with HTTP 400 (`invalid_request`), 404 (`unknown_city`), 422 (`outside_area`, `no_road_nearby`, `too_far`), 500 (`internal`). Log the error type and request id, never the request body's full coordinates at INFO level beyond city and rounded distance.
- Include `"computed_ms"` and `"cold_start": true|false` in successful responses.

## Step 3 — The API contract, saved as `backend/API.md`
Write it from what you actually built, and make sure it contains at least this `POST /plan` 200 shape (field names exactly):
```
{
  "city": "lucknow",
  "definition": "B",
  "definition_label": "mapped place to stop (hospital, fuel station or pharmacy; hours not confirmed)",
  "straight_line_m": 3774,
  "limits_m": [3000, 2500, 2000, 1500, 1200, 1000, 800],
  "fastest": { "minutes": 8.4, "distance_m": 4439, "longest_gap_m": 2800,
               "geometry": [[lon, lat], ...],
               "gap_segment": { "start_m": 0, "end_m": 2800, "geometry": [[lon, lat], ...] },
               "stops_along": [ { "at_m": 930, "name": "...", "kind": "hospital", "hours_confirmed": true } ] },
  "options": [
    { "limit_m": 3000, "feasible": true, "minutes": 8.4, "extra_minutes": 0.0, "distance_m": 4439,
      "longest_gap_m": 2800, "geometry": [...], "gap_segment": {...}, "stops_along": [...] },
    { "limit_m": 800, "feasible": false, "minutes": null, "extra_minutes": null, "distance_m": null,
      "longest_gap_m": null, "geometry": null, "gap_segment": null, "stops_along": null }
  ],
  "stops": [ { "lat": .., "lon": .., "kind": "fuel", "name": "...", "hours_confirmed": false } ],
  "corridor_km_used": 2,
  "computed_ms": 640,
  "cold_start": false
}
```
Also document `/health`, `/cities`, every error code, and the 8,000 m limit.

## Step 4 — Build script and SAM template
- `backend/scripts/build_lambda.py`: copies `backend/dhundh/` and `backend/lambda_src/app.py` into a clean `backend/.build/lambda/` (no data, no tests, no `__pycache__`), and prints the folder size. The template's `CodeUri` points at that folder. (Do not point `CodeUri` at the whole `backend/` folder, the data would be packaged.)
- `backend/template.yaml` (AWS SAM): 
  - `AWS::S3::Bucket` for data: name `dhundh-data-${AWS::AccountId}-${AWS::Region}`, all public access blocked, versioning off.
  - `AWS::Serverless::Function`: handler `app.handler`, runtime python3.12, arm64, 2048 MB, timeout 29, env `DATA_BUCKET`, policy `S3ReadPolicy` on that bucket only, log retention 14 days.
  - `AWS::Serverless::HttpApi` with CORS: allowed origins `http://localhost:5173` and `http://127.0.0.1:5173` plus a template parameter `ExtraOrigin` (default empty, used later for the Amplify domain), methods `GET, POST, OPTIONS`, headers `content-type`. Default route throttling: rate 5 per second, burst 10.
  - Outputs: `ApiUrl`, `DataBucket`.
- Add `.aws-sam/`, `.build/` to `.gitignore`.

## Step 5 — Metadata and data upload
- `backend/scripts/make_meta.py` writes `meta.json` for each city: id, name, bbox, center, definition label, limits, presets (6–10 named places per city, taken from the trip files and cross-city trip points already in the repo, for example Karol Bagh, Connaught Place, Paharganj, India Gate, Lajpat Nagar, Hauz Khas, Rohini, Saket, Mayur Vihar, Janakpuri, Civil Lines for Delhi; Hazratganj, Gomti Nagar, Mahanagar, Amausi for Lucknow), `default_trip`, and `blindspot_summary` copied from the existing file. **Check every preset snaps to a graph node within 300 m and drop or move any that does not**, say which.
- `backend/scripts/upload_data.py` uploads, per city, to `s3://<bucket>/<city>/`: `graph.json.gz`, `reset_A.json`, `reset_B.json`, `stops.geojson`, `meta.json` (and anything else the loader needs, e.g. `node_road.json.gz`). Use `aws s3 cp` via subprocess; bucket name comes from the stack output. Print the total bytes uploaded.

## Step 6 — Deploy
1. `python backend/scripts/build_lambda.py`
2. `sam validate --template-file backend/template.yaml --region ap-southeast-2`
3. `sam build --template-file backend/template.yaml --region ap-southeast-2`
4. `sam deploy --stack-name dhundh --region ap-southeast-2 --resolve-s3 --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset`
5. Run `upload_data.py`, then `meta`'s upload.
Print only the API URL, the bucket name and the function name. If a command wants interactive input, use the flags above instead.

## Step 7 — Smoke tests against the live API
Use Python `urllib` or `curl` from the shell (no keys needed, the API is open but throttled). Run and report:
1. `GET /health` and `GET /cities`.
2. `POST /plan` Lucknow: Hazratganj → Mahanagar (coordinates from the repo's Lucknow trip file). Compare `fastest.minutes`, `fastest.longest_gap_m` and the 1500 m option's minutes and gap against the local router result for the same trip; they must agree within 0.1 min and 25 m. If they do not, find out why before going on.
3. `POST /plan` Delhi: Paharganj → India Gate, and Karol Bagh → Connaught Place; compare against the local router the same way.
4. Error cases: unknown city, a point in the sea or far outside the city, a Delhi trip of about 15 km (must return `too_far`), a malformed body.
5. Timing: first call right after deploy (cold) and 3 warm calls, for Delhi and for Lucknow, report `computed_ms` and wall-clock time from the shell. Report response size in KB.
6. Look at the CloudWatch log for the function's last invocations (`aws logs tail`), confirm no secret appears and report peak "Max Memory Used" from the REPORT line.
State plainly whether a cold Delhi request finishes well under 29 s and whether 2048 MB leaves headroom.

## Step 8 — Safety and docs
- List every resource the stack created: `aws cloudformation describe-stack-resources --stack-name dhundh --region ap-southeast-2`.
- Write `backend/DEPLOY.md`: how to rebuild and redeploy (steps 1–5 above), how to add the Amplify origin later (`--parameter-overrides ExtraOrigin=https://...`), how to read logs, and how to delete everything (`sam delete --stack-name dhundh --region ap-southeast-2`; the bucket must be emptied first, give the command).
- Run `pytest backend/tests` and make sure it passes.

## Finish
Report (short, tables fine):
1. The API URL, bucket name, stack name, and the list of resources created.
2. Local vs live comparison table for the three trips (fastest min, fastest gap, 1500 m option).
3. Error-case results.
4. Timing table: cold vs warm, Delhi vs Lucknow, response size, max memory used.
5. The measured worst-case warm time on an 8 km Delhi trip, and whether the 8,000 m cap should be lowered.
6. Anything that failed, was skipped or deviated, with the exact fix needed.
Do not touch the frontend; that is the next session.