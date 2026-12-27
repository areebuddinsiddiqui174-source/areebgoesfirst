# Test-only deployment and independent acceptance

This branch is local/unpushed. The old public kit page is replaced in the **candidate tree** by a support-only tombstone, not an anonymous download. Its previous Git history and existing hosted copy remain public until separate publication/migration approval. Create a new private version; no claim that previously exposed content can be made private.

## Safe preflight (no network deployment)
```bash
cd checkout-worker
npm ci --ignore-scripts --no-audit --no-fund
./deploy-test.sh --check
```
The script checks the exact reviewed Test config hash, runs all tests and actual Wrangler dry-run. It refuses any altered config, Live endpoint, noninteractive deployment, or missing explicit approvals. Tests of the full harness use **local** workerd + local SQLite Durable Objects/R2 with intercepted provider replies; they are not a live Test acceptance.

## One approved Test run (owner/operator present)

Prerequisite: authorize the dedicated Cloudflare Test Worker and its existing private, initially **empty** R2 bucket, verify plan/cost and target account, and confirm the Worker has no production traffic. No public R2 domain, no Live keys, no production domain. Prepare a synthetic ZIP (not customer assets) and compute its SHA-256. Install the four secrets via Wrangler's private prompts: three Razorpay Test secrets plus independent 32+ byte delivery secret. Do not paste them into shell commands or files. Login and secret provisioning are owner actions. Confirm a dedicated Razorpay Test environment where manual authorization/capture and genuine signed webhook capture/replay are possible without changing Live settings. If the provider cannot hold Test webhooks or supply genuine original signed request bytes, full acceptance is **NO-GO**. Never fabricate a webhook or expose a secret to the harness.

```bash
APPROVE_TEST_DEPLOYMENT=yes APPROVE_TEST_E2E=yes \
TEST_WORKER_URL=https://agf-razorpay-checkout-test.YOUR-SUBDOMAIN.workers.dev \
TEST_KIT_SHA256=YOUR_SYNTHETIC_ZIP_SHA256 \
TEST_EVIDENCE_DIR=/secure/private/agf-test-run-unique \
./deploy-test.sh --deploy-test
```

The script checks the exact Test worker config, runs local tests/dry-run, checks login and configured secret names, deploys only the dedicated Test Worker, confirms the expected URL appears in deployment output, and executes the operator-assisted live Test acceptance. **Only the owner may authorize this deployment.** It does not provision anything, never pushes GitHub, does not change Payment Pages or real payment settings, and never logs a secret or delivery token.

The checks reject wrong CORS, tampered SKU/price, invalid HMAC and forged tokens. An initially empty Test bucket must prevent order creation (503); operator then uploads the approved synthetic fixture ZIP under `kit-1flow-v2.zip` via the private Test bucket UI. For each USD/INR order the helper creates a Test-only Razorpay order, writes its public order metadata to a private file, prompts the operator to open a local modal in a second terminal, then verifies an actual authorization (202). Operator captures the Test payment while authentic webhook delivery is held, pending verification (202); supplies the genuine raw captured event and original signature from an approved Test-only receipt capture path as a 0600 JSON file `{"body":"exact raw JSON request bytes","signature":"original signature header"}`. Do not synthesize it or place any key in the file. First event 200, duplicate 200 with duplicate=true; verify 200 and same token, forged 401, competing POSTs 200/409, exact delivered ZIP SHA, replay 409, no reissue. The modal UI is manual and checks that the public key ID begins with rzp_test_. Only a genuine Test payment callback from this exact order is accepted. Receipt files remain private locally; never attach them to emails.

The live script exits nonzero at the first failed or unavailable required check. Expired token and refunded-payment rejection remain unit/local runtime coverage unless separately tested on actual Test; do not claim live proof of those. No automatic retries, no automatic refund/release, no automatic capture or webhook configuration changes. If acceptance stops after a deployment, the separate Test Worker remains deployed; keep public checkout disabled and inspect the exact blocker before authorizing another clean test. No fallback to old public kit. Do not repeat a real payment.

## Migration and rollback
Before publication, owner reviews the tombstone + purchase path; verify the old URL serves no protected content and no source link leads to old static payment pages. Historic public source remains accessible; only a new private ZIP can be protected going forward. Keep historical purchases supportable and no-repay messaging. If anything fails, disable checkout config and restore only an owner-approved safe revision. Do not restore the old public paid kit as a fallback. Live credentials/production publication require separate approval after Test acceptance. No personal-domain change.
