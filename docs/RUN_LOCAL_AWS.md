# Run Dhundh locally with AWS SAM

The API runs on AWS Lambda, API Gateway and S3 in the deployed design. While the AWS account is
under review, the same handler runs on `sam local` (AWS SAM CLI, an AWS open-source tool) with no
AWS account, no `aws` command, no deploy and no S3 call.

Prerequisites on Windows:

- Docker Desktop installed and running (`docker version` shows the Server section).
- AWS SAM CLI (`sam --version`).
- Python 3.12 and Node.js with npm.

All commands below run in **PowerShell from the repository root**.

## 1. Fill the local build folder and build

```powershell
python backend/scripts/build_local.py
sam build -t backend/template.local.yaml
```

`build_local.py` copies the handler (`dhundh/` and `lambda_src/app.py`) and the city files
(Delhi and Lucknow, including the optional `P` parking files) into `backend/.build/local/`, which
is git-ignored. `sam local` mounts the function's code folder into the container, so the data is
inside it. `sam build` writes `.aws-sam/build/`.

## 2. Start the API on `sam local`

```powershell
sam local start-api -t .aws-sam/build/template.yaml --warm-containers EAGER --port 3001
```

The local template sets `DHUNDH_LOCAL_DATA_DIR=/var/task/data`, so the handler reads the city
files from that folder and never calls S3. The first start builds the Lambda emulation image and
can take a minute; the first request for each city loads its graph.

`sam local` sets `AWS_SAM_LOCAL=true`; `/health` then includes `"runtime": "sam-local"` and the
planner shows `Planned in X s · AWS Lambda, run locally with AWS SAM`.

Check it from a second PowerShell window:

```powershell
Invoke-RestMethod http://127.0.0.1:3001/health
Invoke-RestMethod http://127.0.0.1:3001/cities
Invoke-RestMethod http://127.0.0.1:3001/conditions?city=delhi
$body = '{"city":"lucknow","pickup":{"lat":26.8467,"lon":80.9462},"drop":{"lat":26.876,"lon":80.927},"definition":"B"}'
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3001/plan -ContentType 'application/json' -Body $body
```

## 3. Start the frontend against it

In another PowerShell window from the repository root:

```powershell
npm install
$env:VITE_API_URL = 'http://127.0.0.1:3001'
npm run dev
```

Open <http://localhost:5173/app>. `sam local` answers CORS for `http://localhost:5173` itself, so
no proxy is needed.

## How to stop

- Press `Ctrl+C` in the `npm run dev` window.
- Press `Ctrl+C` in the `sam local start-api` window. It stops and removes its Lambda containers.
- To check no SAM container is left: `docker ps --filter name=sam`.
- Docker Desktop can stay running; close it if you do not need it.
