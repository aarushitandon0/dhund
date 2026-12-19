"""Deploy the built website (dist/) to AWS Amplify Hosting with a manual zip deploy.

Zips the CONTENTS of dist/ (index.html at the root, forward slashes in paths),
reuses the Amplify app and branch if they already exist, applies the SPA rewrite
rule, uploads the zip to the presigned URL from `aws amplify create-deployment`,
starts the deployment, waits for it to finish and prints the real site address.

Safe to run more than once: the app and branch are reused, and an old zip file is
replaced. No AWS credentials are handled here; the AWS CLI must already be
configured for the region.

Run:  .venv/Scripts/python scripts/deploy_amplify.py [--app-name dhundh] [--branch main]
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DIST = os.path.join(ROOT, "dist")
DEFAULT_ZIP = os.path.join(ROOT, "cache", "amplify-site.zip")
REGION = "ap-southeast-2"

# Amplify Hosting SPA rule (the same one the Amplify CDK uses,
# CustomRule.SINGLE_PAGE_APPLICATION_REDIRECT): every path with no dot in it
# (/app, /, deep links) is rewritten to /index.html. Real files all have an
# extension (.js, .css, .json, .gz, .woff2, .svg, .md, .html), so they are served
# as-is. The regex must be wrapped as </ ... />.
SPA_RULE = {
    "source": "</^[^.]+$/>",
    "target": "/index.html",
    "status": "200",
}


def aws(*args, capture=True):
    """Run one AWS CLI command; returns stdout text (or the parsed JSON)."""
    cmd = ["aws", *args, "--region", REGION]
    res = subprocess.run(cmd, capture_output=capture, text=True)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "").strip()
        raise SystemExit(f"AWS CLI failed: {' '.join(cmd)}\n{err}")
    return res.stdout


def aws_json(*args):
    return json.loads(aws(*args, "--output", "json") or "{}")


def make_zip(dist_dir, zip_path):
    if not os.path.isfile(os.path.join(dist_dir, "index.html")):
        raise SystemExit(f"no index.html in {dist_dir}; run the production build first")
    os.makedirs(os.path.dirname(zip_path), exist_ok=True)
    count = 0
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for root, dirs, files in os.walk(dist_dir):
            dirs.sort()
            for name in sorted(files):
                full = os.path.join(root, name)
                rel = os.path.relpath(full, dist_dir).replace(os.sep, "/")
                zf.write(full, rel)
                count += 1
    print(f"zip: {zip_path} ({count} files, {os.path.getsize(zip_path)} bytes)")
    return zip_path


def find_or_create_app(app_name):
    apps = aws_json("amplify", "list-apps").get("apps", [])
    for app in apps:
        if app.get("name") == app_name:
            print(f"app: reusing {app['appId']} ({app_name})")
            return app
    app = aws_json(
        "amplify", "create-app",
        "--name", app_name,
        "--platform", "WEB",
        "--custom-rules", json.dumps([SPA_RULE]),
    )["app"]
    print(f"app: created {app['appId']} ({app_name})")
    return app


def ensure_spa_rule(app):
    rules = app.get("customRules") or []
    if rules == [SPA_RULE]:
        return
    aws("amplify", "update-app", "--app-id", app["appId"], "--custom-rules", json.dumps([SPA_RULE]))
    print("app: SPA rewrite rule set")


def ensure_branch(app_id, branch_name):
    branches = aws_json("amplify", "list-branches", "--app-id", app_id).get("branches", [])
    for branch in branches:
        if branch.get("branchName") == branch_name:
            print(f"branch: reusing {branch_name}")
            return branch
    branch = aws_json(
        "amplify", "create-branch",
        "--app-id", app_id,
        "--branch-name", branch_name,
        "--stage", "PRODUCTION",
    )["branch"]
    print(f"branch: created {branch_name}")
    return branch


def stop_unfinished_jobs(app_id, branch_name):
    """A job that was created but never started blocks a new deployment; stop it."""
    jobs = aws_json("amplify", "list-jobs", "--app-id", app_id, "--branch-name", branch_name)
    for job in jobs.get("jobSummaries", []):
        if job.get("status") in ("CREATED", "PENDING", "PROVISIONING", "RUNNING"):
            aws("amplify", "stop-job", "--app-id", app_id, "--branch-name", branch_name,
                "--job-id", job["jobId"])
            print(f"job {job['jobId']}: stopped unfinished job")


def upload_zip(url, zip_path):
    # Send the bytes (not a file object) so urllib sets Content-Length; the
    # presigned S3 URL rejects a chunked upload.
    with open(zip_path, "rb") as fh:
        body = fh.read()
    req = urllib.request.Request(
        url,
        data=body,
        method="PUT",
        headers={"Content-Type": "application/zip", "Content-Length": str(len(body))},
    )
    with urllib.request.urlopen(req, timeout=300) as res:
        if res.status not in (200, 201, 204):
            raise SystemExit(f"zip upload failed: HTTP {res.status}")


def wait_for_job(app_id, branch_name, job_id):
    last = None
    while True:
        job = aws_json(
            "amplify", "get-job",
            "--app-id", app_id, "--branch-name", branch_name, "--job-id", job_id,
        ).get("job", {})
        summary = job.get("summary", {})
        status = summary.get("status", "UNKNOWN")
        if status != last:
            print(f"job {job_id}: {status}")
            last = status
        if status == "SUCCEED":
            return summary
        if status in ("FAILED", "CANCELLED"):
            reason = summary.get("statusReason") or summary.get("statusDetail") or ""
            raise SystemExit(f"deployment job {job_id} ended with {status}: {reason}")
        time.sleep(5)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Deploy dist/ to AWS Amplify Hosting (manual zip).")
    parser.add_argument("--dist", default=DEFAULT_DIST)
    parser.add_argument("--zip", default=DEFAULT_ZIP)
    parser.add_argument("--app-name", default="dhundh")
    parser.add_argument("--branch", default="main")
    args = parser.parse_args(argv)

    zip_path = make_zip(args.dist, args.zip)
    app = find_or_create_app(args.app_name)
    app_id = app["appId"]
    ensure_spa_rule(app)
    ensure_branch(app_id, args.branch)
    stop_unfinished_jobs(app_id, args.branch)

    deployment = aws_json(
        "amplify", "create-deployment",
        "--app-id", app_id, "--branch-name", args.branch,
    )
    job_id = deployment["jobId"]
    upload_zip(deployment["zipUploadUrl"], zip_path)
    aws(
        "amplify", "start-deployment",
        "--app-id", app_id, "--branch-name", args.branch, "--job-id", job_id,
    )
    wait_for_job(app_id, args.branch, job_id)

    app = aws_json("amplify", "get-app", "--app-id", app_id)["app"]
    domain = app.get("defaultDomain") or f"{app_id}.amplifyapp.com"
    print(f"SITE https://{args.branch}.{domain}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
