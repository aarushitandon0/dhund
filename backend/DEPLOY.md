# Deploying the Dhundh API (AWS SAM, ap-southeast-2)

Stack name: `dhundh`. Region: `ap-southeast-2` (Sydney) only.
Resources are created only through `backend/template.yaml`:

- S3 bucket `dhundh-data-<account-id>-ap-southeast-2` (city data; all public access blocked, versioning off)
- Lambda function `dhundh-api` (python3.12, arm64, 2048 MB, 29 s timeout, env `DATA_BUCKET`, read-only on the bucket)
- HTTP API `DhundhApi` with CORS (localhost:5173, 127.0.0.1:5173, plus optional `ExtraOrigin`; GET, POST, OPTIONS; `content-type`)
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

## Add the Amplify origin later

```bash
sam deploy --template-file backend/template.yaml --stack-name dhundh --region ap-southeast-2 \
  --resolve-s3 --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset \
  --parameter-overrides ExtraOrigin=https://<your-amplify-domain>
```

`ExtraOrigin` defaults to empty; when set, it is added to the HTTP API's allowed CORS origins.
Passing an empty value again removes it.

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
