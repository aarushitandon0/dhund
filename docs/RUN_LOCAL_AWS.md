# Run Dhundh locally with AWS SAM

The live API runs on AWS Lambda, API Gateway, S3 and DynamoDB in `ap-southeast-2` (see the
[README](../README.md#built-on-aws)). For local development and as a backup, the same handler runs
on `sam local` (AWS SAM CLI, an AWS open-source tool) with no AWS account, no `aws` command, no
deploy and no S3 call.

Prerequisites on Windows:

- Docker Desktop installed and running (`docker version` shows the Server section).
- AWS SAM CLI (`sam --version`).
- Python 3.12 and Node.js with npm.

All commands below run in **PowerShell from the repository root**.

## One command (Windows PowerShell 5.1)

With Docker Desktop running, one script does the whole local start:

```powershell
.\scripts\start-demo.ps1
```

Or, if script execution is blocked on your machine:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-demo.ps1
```

It checks Docker and the tools, starts DynamoDB Local (`amazon/dynamodb-local`, container
`dhundh-dynamodb-local`, port 8000) and creates the `dhundh-reports` table, builds the local data
and the SAM app, starts `sam local` on port 3000 in its own window, waits up to 3 minutes for
`/health` to report runtime `sam-local`, warms up `/plan` for Delhi and Lucknow, sets
`VITE_API_URL` only for the Vite process it starts, starts Vite with `strictPort` on 5173 (or
4173 if 5173 is taken) and opens `/app` in the browser.

- If port 3000 is already running Dhundh, the script reuses it; if another program has it, the
  script says which program and stops.
- It never stops a process it did not start. Each server has its own window; press `Ctrl+C` in
  that window to stop it.

The manual steps below do the same thing by hand.

## DynamoDB Local (rider reports)

Rider reports use Amazon DynamoDB. Locally the same code talks to DynamoDB Local, the official
`amazon/dynamodb-local` Docker image, with obviously fake credentials in
`template.yaml` (`AWS_ACCESS_KEY_ID=local`, `AWS_SECRET_ACCESS_KEY=local`) and
`DHUNDH_DYNAMODB_ENDPOINT=http://host.docker.internal:8000`. The Lambda container reaches
DynamoDB Local on the host through `host.docker.internal` (Docker Desktop on Windows).

The one-command script does all of this. By hand:

```powershell
docker run -d --name dhundh-dynamodb-local -p 8000:8000 amazon/dynamodb-local
python backend/scripts/create_local_reports_table.py
```

`create_local_reports_table.py` uses only the Python standard library, creates the table
`dhundh-reports` (on-demand billing, keys `city` and `place_id`, time-to-live on `expiry`) and
can be run more than once. With no table configured (`DHUNDH_REPORTS_TABLE` unset) reports are
off and the API works as before. `/health` lists `"reports"` in `features` only when the table
answers. The local table is in-memory inside the container; remove the container to start with
zero reports.

Check the report routes from a second PowerShell window:

```powershell
Invoke-RestMethod "http://127.0.0.1:3000/reports?city=lucknow"
$report = '{"city":"lucknow","place_id":"node/123","status":"closed"}'
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/reports -ContentType 'application/json' -Body $report
```

The pause rule is an optional field on the same `/plan` call:

```powershell
$body = '{"city":"lucknow","pickup":{"lat":26.8467,"lon":80.9462},"drop":{"lat":26.876,"lon":80.927},"definition":"B","pause_below_m":200}'
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/plan -ContentType 'application/json' -Body $body
```

## 1. Fill the local build folder and build

```powershell
python backend/scripts/build_local.py
sam build
```

`build_local.py` copies the handler (`dhundh/` and `lambda_src/app.py`) and the city files
(Delhi and Lucknow, including the optional `P` parking files) into `backend/.build/local/`, which
is git-ignored. `sam local` mounts the function's code folder into the container, so the data is
inside it. `sam build` writes `.aws-sam/build/`.

## 2. Start the API on `sam local`

```powershell
sam local start-api -t .aws-sam/build/template.yaml --warm-containers EAGER --port 3000
```

The local template sets `DHUNDH_LOCAL_DATA_DIR=/var/task/data`, so the handler reads the city
files from that folder and never calls S3. The first start builds the Lambda emulation image and
can take a minute; the first request for each city loads its graph.

`sam local` sets `AWS_SAM_LOCAL=true`; `/health` then includes `"runtime": "sam-local"` and the
planner shows `Planned in X s · AWS Lambda, run locally with AWS SAM`.

Check it from a second PowerShell window:

```powershell
Invoke-RestMethod http://127.0.0.1:3000/health
Invoke-RestMethod http://127.0.0.1:3000/cities
Invoke-RestMethod http://127.0.0.1:3000/conditions?city=delhi
$body = '{"city":"lucknow","pickup":{"lat":26.8467,"lon":80.9462},"drop":{"lat":26.876,"lon":80.927},"definition":"B"}'
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/plan -ContentType 'application/json' -Body $body
```

## 3. Start the frontend against it

In another PowerShell window from the repository root:

```powershell
npm install
$env:VITE_API_URL = 'http://127.0.0.1:3000'
npm run dev
```

Open <http://localhost:5173/app>. `sam local` answers CORS for `http://localhost:5173` itself, so
no proxy is needed.

## How to stop

- Press `Ctrl+C` in the `npm run dev` window.
- Press `Ctrl+C` in the `sam local start-api` window. It stops and removes its Lambda containers.
- To check no SAM container is left: `docker ps --filter name=sam`.
- Docker Desktop can stay running; close it if you do not need it.
