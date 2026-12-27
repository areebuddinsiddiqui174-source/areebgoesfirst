> **Private delivery candidate:** The previous static redirect documentation below is historical. For the four-route signed-token branch, use [README.private-delivery.md](README.private-delivery.md). Do not deploy based on the older checklist.

# AGF Razorpay Orders / Standard Checkout

**Status: local tested candidate, not deployed.** Based on the actual public
`areebuddinsiddiqui174-source/areebgoesfirst` commit
`c22b1c1e73e7d479fdac871b78f382c345cc304a`. This branch does not touch any
other site. Static payment links have been replaced in the offline candidate
only; the currently published site remains unchanged.

| SKU | Amount (minor units) | Currency |
|---|---:|---|
| kit_1flow_usd | 4900 | USD |
| kit_1flow_inr | 420000 | INR |

## Architecture and safety
- Server-only allowlist, exact fields and body limits. No client price accepted.
- The only key sent to the browser is public Razorpay key ID, alongside order
  ID, amount and currency. All three credentials are supplied via Worker
  Secrets. Test values in automated fixtures are synthetic.
- Native Web Crypto `crypto.subtle.verify("HMAC", ...)` validates a fixed-length
  decoded signature; no Node crypto or JS string timing comparison in Workers.
  OAuth or redirect responses cannot forward the Basic Auth credentials
  because provider requests use manual redirect handling and reject non-2xx.
- Orders are recorded by exact provider order ID in a SQLite-backed Durable
  Object. Verify uses the persisted order ID and SKU, HMAC, a server-side
  Razorpay API fetch, payment ID, amount, currency, order, and refund state.
  The webhook validates raw bytes before parsing and only records matching
  captured payments. Transactional capture is idempotent on payment ID and
  refuses a different payment for that same order. Unrelated merchant orders
  and non-capture events are acknowledged without fulfillment.
- Authorized is **not captured**. A 202 pending response intentionally
  withholds the URL; the buyer can explicitly check capture again without
  creating a new order. This is a safety deviation from delivering on
  authorization: an authorization can expire without settlement. Enable
  auto-capture in Razorpay before going live.
- Exact GitHub Pages origin is the only production browser origin. Localhost
  HTTP origins are accepted only when ENV=dev; signed webhooks can omit Origin.
  CORS is a browser restriction, not auth; Cloudflare location-scoped rate
  limits add abuse protection. Reserve unique rate-limit namespace IDs per
  account, review operational quotas and collision risk first.
- No secrets, payment details, signatures, or provider raw errors logged.
  Only order/payment IDs, SKU, amount/currency and capture timestamp persisted.
  Establish a retention/reconciliation policy before production.
- A payment captured receipt is durable; no automatic payout, payment capture,
  refund, or email/fulfillment side effect is triggered by webhook.
- **Paywall limitation:** the requested delivery URL points to a public
  GitHub Pages directory in a public repository, so anyone can share or open it
  outside checkout. This implementation verifies payment before redirecting,
  not actual access control. Production paid-only access requires moving the
  content to private storage and authorizing delivery with a signed or
  authenticated entitlement. Do not represent this static path as protected.
- The static adapter is deliberately disabled until a reviewed HTTPS Worker
  origin is set in false-done-check/checkout-config.mjs. No automatic retry
  of charge creation. A network-ambiguous result requires reconciliation; a
  user may explicitly re-check the existing order/payment in the same session.
  Reload loses this in-memory receipt; use support/dashboard to reconcile.

## Local verification
From checkout-worker/ (Node 22.19+):
```sh
npm ci
npm test
npm run dry-run
```
The suite tests actual handler code, provider stubs, native HMAC, frontend
adapter, and a real local workerd instance with SQLite Durable Object,
intercepted Razorpay calls, and actual request/response handling. Dry-run
bundles the actual Worker and verifies binding config; no network purchase,
test-mode payment or hosted deployment is performed by these commands.

## Three-step deploy checklist (owner-operated, no Live keys yet)

1. **Set Test Mode secrets** on the dedicated `agf-razorpay-checkout-test`
   Worker from this directory. Use a verified logged-in Cloudflare CLI, approved
   account/plan, and Razorpay Test Mode credentials. Paste interactively at the
   secret prompts (never into code, shell arguments, .env, chat, or git).
   ```sh
   npx wrangler secret put RAZORPAY_KEY_ID
   npx wrangler secret put RAZORPAY_KEY_SECRET
   npx wrangler secret put RAZORPAY_WEBHOOK_SECRET
   ```
   Confirm namespace IDs are unused; `PAYMENT_MODE = "test"` is the default.
2. **Deploy Test Worker** only after reviewing the test output.
   ```sh
   npx wrangler deploy
   ```
   Register the exact returned Worker HTTPS URL + `/api/razorpay/webhook`
   in the Razorpay Test Mode dashboard, subscribe to payment.captured, using
   the identical Test webhook secret. Configure a private local checkout
   preview with that Worker origin; set ENV=dev only in the dedicated Test
   Worker while doing local preview. Restore ENV=production after local
   validation. Do not publish checkout-config.mjs pointing to Test Worker.
3. **Test Mode E2E before Live**: actual USD and INR sandbox modal, inspect
   correct order amount and currency in dashboard, successful capture and URL
   redirect, cancel/failure, authorized-pending capture and recheck, wrong SKU,
   tampered HMAC, webhook replay (verify one stored payment), CORS denial.
   Reconcile the exact dashboard order/payment IDs; no real card charges.
   Test callback and webhook independently, verify payment state with dashboard.
   Before Live activation, owner signs off on protected-vs-public delivery,
   capture/refund/reconciliation, costs, threat model and rollback. Use a new
   separate Worker name (e.g. agf-razorpay-checkout-live) with separate storage,
   unused rate-limit namespaces, PAYMENT_MODE=live, ENV=production, and its
   own three Live secrets. Deploy and register Live webhook; only then set the
   reviewed Live Worker origin in checkout-config.mjs and approve the static
   site's targeted diff. Do not turn test into live in place.

Rollback: owner disables new checkout by reverting checkout-config.mjs to empty
and reverting approved static site change to previous known-good version if
appropriate. Do not delete Durable Objects or webhook history; keep the Worker
available to reconcile in-flight captured/authorized payments, and switch
back to the previous Worker version only after checking storage compatibility.
Confirm no new checkout starts and audit open payment/order IDs. Escalate
refunds and customer reconciliation to the authorized payments operator.

## Official references reviewed (2026-12-27)
- https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps
- https://razorpay.com/docs/payments/orders
- https://razorpay.com/docs/webhooks
- https://developers.cloudflare.com/workers/runtime-apis/web-crypto/
- https://developers.cloudflare.com/durable-objects/best-practices/access-durable-objects-storage/
- https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- https://developers.cloudflare.com/workers/wrangler/configuration/

Steal: hosted checkout for payment data, immutable order evidence, signed raw
webhook and idempotent transaction; minimal selector, honest pending state.
Avoid: browser-held secrets and price, self-reported success, unstable
in-memory dedupe, unbounded retries, redirecting before capture. These are
documented architecture observations; no measured conversion claim.
