# Private delivery candidate — review only, not deployed

For the later Test-only deployment harness and legacy-route migration candidate, read [README.test-deploy.md](README.test-deploy.md). The existing deployed site remains untouched.

This isolated candidate supersedes the original static delivery redirect only if Areeb approves the private-storage migration. It leaves the original checkout package and live site untouched.

- Server creates exact USD/INR orders only when the fixed private kit object exists. A provider-reported captured payment alone does not authorize delivery: the HMAC-authenticated captured webhook must have been received for that exact payment and order.
- The verify route returns the allowlisted same-Worker POST redemption URL and a signed, five-minute token; native Web Crypto verifies its signature. It binds order, payment, nonce, expiry and test/live mode. Token stays in the JSON body, never in a URL, referrer, localStorage or logs. Repeated valid verification before redemption yields the same token. No automatic reissue after expiry or consumption.
- The redemption route checks the exact claim against the Durable Object ledger and rechecks provider capture and refund status, loads only the fixed private R2 object, then atomically marks token consumed. Competing redemptions permit one download. The response is a no-store attachment, never a public object redirect. Missing assets and invalid, expired, replayed or forged tokens fail closed.
- This is a one-use bearer token, not DRM. The buyer may share the downloaded file; a lost connection immediately after the atomic consume can require human support using the verified order ID. Do not instruct the buyer to repay. A support recovery policy is required before Live.
- Maximum kit size 20 MiB; no client-controlled object names. Store an actual ZIP whose contents are intended for private delivery, not an HTML page with public assets. A separate random 32+ byte secret is required, independent of the other Razorpay secrets.
- The old public GitHub Pages kit URL and repository history remain public. This patch does **not** remove previously exposed content or make it private retroactively. A new private version is required, and the public URL must stop being advertised/sold only after the owner approves migration and rollback. No change to the personal domain.

## Local acceptance
```
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run dry-run
```
Unit tests use synthetic provider replies. The workerd test uses real local SQLite Durable Objects and local R2 with intercepted provider calls. No real payment or actual Cloudflare bucket is created.

## Before any deployment
1. Owner authorizes public branch/CI and separate Test Worker, confirms free-plan/bucket cost, signs in with Wrangler. Create a private Test R2 bucket named in wrangler.toml (no public access, custom domain or r2.dev); upload a **synthetic** ZIP to fixed key kit-1flow-v2.zip; enter the three Test Razorpay secrets and the independent DELIVERY_TOKEN_SECRET via private Wrangler prompts. Confirm webhook destination and matching Test secret.
2. Deploy only the Test Worker; configure a private test frontend to point to it. Perform both USD and INR test payments, observe captured signed webhook and one successful private download, repeat/expired/forged 409/401, and verify no anonymous access. Verify refund rejection and support recovery. No secrets in repo. No Live or real charge.
3. Only after owner accepts Test and protected content plan, provision separate Live bucket, ledger, Worker, webhook and Live secrets under explicit approval. Keep previous public checkout disabled until migration verified. Rollback is disable frontend purchase CTA and restore only an explicitly approved prior configuration; never return a public paid URL as fallback. Observe real test receipts after rollback.

This private candidate changes delivery semantics from the original exact static redirect and adds a fourth route and an extra Worker secret. It is not a drop-in Live push without review.
