#!/usr/bin/env bash
# Deliberately no auto-login, secret upload, bucket provisioning, Live keys, GitHub push or automatic retries.
set -euo pipefail
cd -- "$(dirname -- "$0")"
mode="${1:---check}"
[ "$#" -le 1 ] || { echo "Usage: ./deploy-test.sh [--check|--deploy-test]" >&2; exit 2; }
case "$mode" in --check|--deploy-test) ;; *) echo "Invalid mode" >&2; exit 2;; esac
node --input-type=module -e 'import {createHash} from "node:crypto";import {readFileSync} from "node:fs";const h=createHash("sha256").update(readFileSync("wrangler.toml")).digest("hex");if(h!=="ed5d443ae40d7fc7b8f723e227e5ebe516f69cdc9b468ea1117d34f2b23d26bc")throw Error("NO-GO: Test config differs from reviewed exact file")'
if [ "$mode" = "--deploy-test" ]; then
 [ "${APPROVE_TEST_DEPLOYMENT:-}" = yes ] && [ "${APPROVE_TEST_E2E:-}" = yes ] && [ -t 0 ] || { echo "NO-GO: owner-approved Test deployment and interactive Test E2E required" >&2; exit 3; }
 node --input-type=module -e 'import {testOrigin} from "./scripts/smoke-test.mjs";import {existsSync,lstatSync,readdirSync} from "node:fs";import {isAbsolute} from "node:path";testOrigin(process.env.TEST_WORKER_URL);const d=process.env.TEST_EVIDENCE_DIR;if(!/^[a-fA-F0-9]{64}$/.test(process.env.TEST_KIT_SHA256??"") || !d || !isAbsolute(d))throw Error("NO-GO: fixture hash and absolute private evidence directory required");if(existsSync(d)){const st=lstatSync(d);if(!st.isDirectory()||(st.mode&0o077)!==0||readdirSync(d).length!==0)throw Error("NO-GO: use a fresh empty 0700 evidence directory")}'
fi
[ -x node_modules/.bin/wrangler ] || { echo "NO-GO: run npm ci --ignore-scripts --no-audit --no-fund" >&2; exit 4; }
export WRANGLER_SEND_METRICS=false
npm test
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
node_modules/.bin/wrangler deploy --config wrangler.toml --dry-run --outdir "$out/dry-run"
if [ "$mode" = "--check" ]; then echo "CHECK PASS: local tests and Test worker dry-run only; not deployed"; exit 0; fi
# Confirm the signed-in account and dedicated Test Worker/bucket before running this script.
# whoami may succeed logged out, so require a successful secret-list read and names.
node_modules/.bin/wrangler whoami
node_modules/.bin/wrangler secret list --config wrangler.toml --format json > "$out/secrets.json"
node --input-type=module -e 'import {readFileSync} from "node:fs";const data=JSON.parse(readFileSync(process.argv[1],"utf8"));const n=new Set(data.map(x=>x.name));for(const k of ["RAZORPAY_KEY_ID","RAZORPAY_KEY_SECRET","RAZORPAY_WEBHOOK_SECRET","DELIVERY_TOKEN_SECRET"])if(!n.has(k))throw Error("NO-GO: missing configured Worker secret "+k)' "$out/secrets.json"
node_modules/.bin/wrangler deploy --config wrangler.toml > "$out/deploy.txt"
grep -F -- "$TEST_WORKER_URL" "$out/deploy.txt" >/dev/null || { echo "NO-GO: deploy output did not confirm exact expected Test URL" >&2; exit 5; }
node scripts/smoke-test.mjs
