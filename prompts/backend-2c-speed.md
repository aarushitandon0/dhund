# Task: backend session 2c — make slow Delhi plans fast, and redeploy

Read this whole file, then do exactly this task. Work through all steps without stopping to report, and report once at the end. If a step cannot be done, say exactly what is missing and the exact fix, and continue with the rest.

## Rules
- Do NOT make any git commits.
- Do NOT touch the frontend. Do NOT import or reference anything in `ref/`.
- `backend/dhundh/` stays stdlib-only.
- AWS: region **ap-southeast-2 (Sydney)** only, only through the existing SAM template and stack `dhundh`. Never print keys.
- Never write "safe route", "safer", "prevents accidents" or "detects fog".
- Everything in the report must come from a run.

## The problem (measured in session 2)
On Delhi trips of 6–8 km straight line, a `/plan` request sometimes takes 11–18 s (worst: Lajpat Nagar → Mayur Vihar, 17.8 s warm). The cause: when a gap limit is impossible (for example 2,500 m), the router retries with a corridor of 2 km, then 4 km, then no corridor, and the no-corridor search covers the whole city graph (918,661 nodes). The Lambda timeout is 29 s, so the margin is thin, and a 17 s wait is a bad demo.

## First, a blocking bug: the live API sends no CORS headers
Found by the frontend session: on the live API, `OPTIONS /plan` returns 405 and no response has `access-control-allow-origin`, so a browser on `http://localhost:5173` cannot call it, although `template.yaml` has a `CorsConfiguration`. Deploying with `sam deploy` is part of this task and is expected; do it.
1. Diagnose. Find the API id with `aws apigatewayv2 get-apis --region ap-southeast-2`, then `aws apigatewayv2 get-api --api-id <id> --region ap-southeast-2` and print only its `CorsConfiguration` (probably missing). Also look at the HttpApi in `.aws-sam/build/template.yaml` after `sam build`: SAM may silently drop a `Fn::If` placed inside `CorsConfiguration`. Say what you found.
2. Fix the template without any condition: remove the `Fn::If`. Make `ExtraOrigin` a parameter with default `http://localhost:4173` (the Vite preview port) so the origin list always has three distinct entries: `http://localhost:5173`, `http://127.0.0.1:5173` and `ExtraOrigin`. Methods `GET, POST, OPTIONS`, allowed headers `content-type`, max age 600. If SAM still does not apply it, use another SAM-supported way until `get-api` shows the configuration.
3. After deploying, verify against the live URL with curl, printing only the status line and the `access-control-*` headers:
   - `OPTIONS /plan` with `Origin: http://localhost:5173`, `Access-Control-Request-Method: POST`, `Access-Control-Request-Headers: content-type` must return 204 (or 200) with `access-control-allow-origin: http://localhost:5173`.
   - `POST /plan` (a small valid Lucknow trip) and `GET /cities` with that Origin must carry `access-control-allow-origin: http://localhost:5173`.
   - Also check origin `http://127.0.0.1:5173`.
   - An `Origin: https://evil.example` request must NOT get an `access-control-allow-origin` header.
4. Do not add CORS headers in the Lambda handler; API Gateway does it.
5. Document in `backend/DEPLOY.md` how to add the real Amplify domain later: `--parameter-overrides ExtraOrigin=https://<domain>`.

## Changes

### 1. Cap the corridor fallback for options (not for the fastest route)
In `backend/dhundh/plan.py`, when searching the gap-limited options:
- Try corridor 2 km, then 4 km. **Do not fall back to no corridor.** If 4 km finds nothing, mark that limit infeasible with a new field `reason: "none_near_direct_route"`.
- The `fastest` route keeps the full fallback (it must always get a route).
- Document the exact meaning in `backend/API.md`: "infeasible = no route meets this limit within 4 km of the straight line between pickup and drop, on the mapped data."

### 2. A time budget
- Add an optional `deadline` (a `time.monotonic()` value) to the gap-limited search in `dhundh/router.py`, checked every 2,000 label pops. When it passes, the search raises a small `SearchTimeout` and stops. Default behaviour with no deadline is unchanged.
- In `plan()`, set a total budget `time_budget_s = 12` for all options together. When the budget runs out, the remaining limits come back as `feasible: null` with `reason: "time_budget"`, and the response has `"partial": true` (otherwise `"partial": false`). Options already computed are returned as normal.
- The `fastest` route is computed before the budget starts and does not count toward it.

### 3. Keep the answers the same where they were feasible
- For every trip that already worked in session 2 (the 3 comparison trips, the four 6.7–7.8 km Delhi pairs and the two Lucknow trips), every option that was feasible before must come back with the same minutes and the same longest gap (within 0.1 min and 5 m) after the change.
- Options that were infeasible before must still be infeasible (now possibly with a `reason`).

### 4. Tests
Add to `backend/tests/test_plan.py` and `test_router.py`:
- the search aborts with `SearchTimeout` after a deadline in the past,
- `plan()` with a tiny `time_budget_s` returns `partial: true` and `feasible: null` for the remaining limits,
- an impossible limit returns `feasible: false` with `reason: "none_near_direct_route"` and never runs a no-corridor search (assert on a counter or a flag in the result),
- the equivalence from step 3 on at least three trips.
`pytest backend/tests` must pass.

### 5. Measure before and after
Run each trip below 3 times warm, locally first, then on the live API after redeploying:
- Delhi: Lajpat Nagar → Mayur Vihar, Connaught Place → Mayur Vihar, Connaught Place → Lajpat Nagar, India Gate → Hauz Khas, Paharganj → India Gate, Karol Bagh → Connaught Place.
- Lucknow: Hazratganj → Mahanagar, Hazratganj → Gomti Nagar.
Print a table: trip, straight km, before (use the session 2 numbers from `backend/API.md` or the DEPLOY notes if recorded, otherwise measure with git stash or a flag), after local, after live, `partial` true or false, number of infeasible-with-reason options.
State the worst warm time after the change. The target is under 8 s on every trip; if a trip is still slower, say which and why.

### 6. Redeploy
Same steps as `backend/DEPLOY.md`: `python backend/scripts/build_lambda.py`, `sam validate`, `sam build`, `sam deploy` (same flags, stack `dhundh`, region `ap-southeast-2`). No data re-upload is needed. Then re-run the smoke tests from session 2 (`/health`, `/cities`, the three comparison trips, the error cases) and confirm they still pass.

### 7. Docs
Update `backend/API.md` with `reason`, `partial`, the 4 km corridor meaning and `feasible: null`. Update `backend/DEPLOY.md` if any step changed.

## Finish
Report (short, tables fine): the CORS diagnosis and the result of each curl check above, what changed, the before/after timing table, confirmation that feasible results are unchanged, test count, the worst warm time after the change on the live API, and anything that failed or was skipped. No commits.