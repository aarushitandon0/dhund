# Deploying the Dhundh API (AWS SAM, ap-southeast-2)

Stack name: `dhundh`. Region: `ap-southeast-2` (Sydney) only.
Resources are created only through `backend/template.yaml`:

- S3 bucket `dhundh-data-<account-id>-ap-southeast-2` (city data; all public access blocked, versioning off)
- Lambda function `dhundh-api` (python3.12, arm64, 2048 MB, 29 s timeout, env `DATA_BUCKET`, read-only on the bucket)
- HTTP API `DhundhApi` with CORS (origins `http://localhost:5173`, `http://127.0.0.1:5173`, both Amplify sites `https://main.d31dwdzob9jme5.amplifyapp.com` and `https://dhundh.d31dwdzob9jme5.amplifyapp.com`, and the `ExtraOrigin` parameter, default `http://localhost:4173`; methods GET, POST, OPTIONS; header `content-type`; max age 600)
- Log group `/aws/lambda/dhundh-api` with 14-day retention

## Prerequisites

- AWS CLI configured for `ap-southeast-2` (the IAM user from `aws configure`, not root or access keys)
- SAM CLI, Python 3.12 venv at `.venv/Scripts/python`
- From the repo root (`dhund\`).

## Rebuild and redeploy

```bash
# 0. Regenerate meta.json for both cities (only needed if presets, limits or blindspot summaries changed)
.venv/Scripts/python backend/scripts/make_meta.py

# 1. Copy dhundh/ and lambda_src/app.py into a clean backend/.build/lambda/ (no data, no tests)
.venv/Scripts/python backend/scripts/build_lambda.py

# 2. Validate
sam validate --template-file backend/template.yaml --region ap-southeast-2

# 3. Build
sam build --template-file backend/template.yaml --region ap-southeast-2

# 4. Deploy
sam deploy --template-file backend/template.yaml --stack-name dhundh --region ap-southeast-2 \
  --resolve-s3 --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset

# 5. Upload the city data to s3://<DataBucket>/<city>/ and print the total bytes
.venv/Scripts/python backend/scripts/upload_data.py
```

Stack outputs (API URL, bucket name, function name):

```bash
aws cloudformation describe-stacks --stack-name dhundh --region ap-southeast-2 \
  --query 'Stacks[0].Outputs[*].[OutputKey,OutputValue]' --output table
```

## The website origin in CORS

The deployed API allows both Amplify site origins
(`https://main.d31dwdzob9jme5.amplifyapp.com` and `https://dhundh.d31dwdzob9jme5.amplifyapp.com`)
directly in `backend/template.yaml`, next to `http://localhost:5173`, `http://127.0.0.1:5173` and the
`ExtraOrigin` parameter (default `http://localhost:4173`, the Vite preview port). If the Amplify app or branch ever changes,
update that origin in the template and redeploy:

```bash
sam deploy --template-file backend/template.yaml --stack-name dhundh --region ap-southeast-2 \
  --resolve-s3 --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset
```

## Deploy the website

The website is on AWS Amplify Hosting (app `dhundh`, branch `main`). After building with the
cloud API address (`VITE_API_URL=https://dafyy72tr9.execute-api.ap-southeast-2.amazonaws.com npm run build`):

```bash
.venv/Scripts/python scripts/deploy_amplify.py
```

It zips the contents of `dist/`, reuses the app and branch, applies the SPA rewrite rule, uploads
the zip, waits for the job and prints the site address. `scripts/warm_lambda.py` calls `/health`
and both hero trips and prints the timings.

The template must keep `CorsConfiguration` free of `Fn::If`/conditions: SAM does not translate
an intrinsic function inside `AllowOrigins` into the HTTP API's CORS configuration and silently
leaves CORS off (`aws apigatewayv2 get-api --api-id <id>` shows `CorsConfiguration: null`).
After deploying, check it is applied:

```bash
aws apigatewayv2 get-api --api-id <api-id> --region ap-southeast-2 --query CorsConfiguration
```

Note: CloudFormation keeps a stack's existing parameter value on update when the parameter is
not passed. A stack created when `ExtraOrigin` defaulted to `""` still holds `""`, and API
Gateway rejects it ("Invalid format for origin"). Pass the override once to move it:

```bash
sam deploy ... --parameter-overrides ExtraOrigin=http://localhost:4173
```

CORS preflight: HTTP APIs only allow proxy integrations, so an `OPTIONS` request reaches the
Lambda through the `ANY /{proxy+}` route. The handler answers `OPTIONS` with 204 and no body
and adds no CORS headers; API Gateway adds the `access-control-*` headers from
`CorsConfiguration`. Check it with:

```bash
curl -s -o /dev/null -D - -X OPTIONS "$API/plan" \
  -H "Origin: http://localhost:5173" -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type" | grep -iE "^HTTP|^access-control"
```

## Read the logs

```bash
# Live tail
aws logs tail /aws/lambda/dhundh-api --region ap-southeast-2 --follow

# Recent events (in Git Bash, prefix with MSYS_NO_PATHCONV=1 so /aws/... is not rewritten)
aws logs filter-log-events --log-group-name /aws/lambda/dhundh-api --region ap-southeast-2 \
  --filter-pattern REPORT --max-items 20
```

Each `REPORT` line shows Duration, Billed Duration, Memory Size and Max Memory Used.
The handler logs one `plan ok ...` line per successful request (city, definition, straight-line
distance, computed_ms, cold_start, request id) and one line per error (error code, request id).
It never logs request coordinates or credentials.

## Delete everything

The data bucket is not empty, so CloudFormation cannot delete it until it is emptied. Empty it first:

```bash
BUCKET=dhundh-data-$(aws sts get-caller-identity --query Account --output text)-ap-southeast-2
aws s3 rm "s3://$BUCKET" --recursive --region ap-southeast-2
sam delete --stack-name dhundh --region ap-southeast-2
```

If the stack is stuck in `ROLLBACK_COMPLETE`, the same commands work (`sam delete` handles it).
