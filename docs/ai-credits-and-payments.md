# AI credits and payments rollout

## Product contract

- One-time 100 free credits per authenticated account, including existing accounts at launch.
- One successful generated song or one successful verified hint costs one credit. Manual creation, editing and playing remain free. Provider failures and internal retries do not charge customer credits.
- Packs: 100 credits / USD 1.00, 500 / USD 5.00, 1000 / USD 10.00. Purchased credits do not expire. No subscriptions.
- Keep the existing hourly request quota and concurrency gate separate from billing.
- Insufficient balance is a normal form state, not an AI error. Show cost, available balance, a smaller supported request where possible, and a purchase dialog. Handle stale balance server-side and preserve the editor.
- Keep progress and field validation local; unexpected request failures use fixed global toasts.

## Delivery sequence

1. Shared error toast, bounded transient search retries, regression tests (this PR).
2. Instrument every model call, including failures, retries, search tool usage and token counts; store cost using versioned pricing. Add a verified evidence cache keyed by normalized recording identity and pipeline version, and bounded cache TTL. Keep custom humor preferences out of shared cache keys or cache only the verified facts. Measure costs before enabling public purchases.
3. Add additive DB migrations for accounts/ledger, durable operation reservations and reconciliation. Use transactions, conditional nonnegative balance updates, unique operation/line-item IDs, and a unique one-time initial grant. Reserve before external IO; persist each accepted result and settle each charge exactly once. Restore unused reservations on terminal completion or fenced expiry, not while a worker can still publish. Preserve completed results across lost responses and retries. Separate provider spend from customer credits; enforce hard provider spend limits.
4. Integrate every generation path, including quick picker, manual editor, wizard, replacement and retry. Define treatment of category suggestions, clarification and final review before enabling billing (no hidden fees). Expose balance, estimate and settlement. Maintain manual workflows.
5. Stripe hosted Checkout: authenticated server creates a pending purchase with immutable package, owner, currency and cents from server catalog; use idempotency key and bind session to purchase. Start with immediate card payments. Verify signed raw webhook payload, mode, session ID, amount/currency, paid status and purchase binding; transactionally mark paid and credit once (unique session/purchase and ledger reference). Browser redirect never grants credits. Add pending/failed/cancelled UX, status recovery and reconciliation; define refund/dispute handling before going live. Persist quick/manual drafts before external redirects. No card data on Melody.
6. Test with Stripe test mode, duplicate and reordered webhook deliveries, concurrent reservations, cancellation, provider failure, partial results, interrupted requests, mobile/desktop. Review and merge separately; production smoke test and monitoring.

## Merchant setup (proposed; not active yet)

- Activate a Stripe account for the actual legal business and payout bank account. Complete identity/business verification.
- Test first; create API key and a webhook destination after the endpoint is implemented.
- Proposed endpoint: `https://melody-sigma-seven.vercel.app/api/billing/webhook`. Subscribe to Checkout completed and async payment success/failure if delayed methods are enabled; handle refund and dispute events before live launch.
- Server-only Vercel variables: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `BILLING_ENABLED` (default false). Use separate test and live keys and webhook signing secrets. Never commit or share secrets in chat.
- Use a server-controlled USD catalog; no manual Stripe products required if using Checkout inline price_data. Keep checkout redirects on configured trusted origin.
- Verify actual Stripe fees, tax/VAT obligations, terms, privacy, refund policy and Vercel commercial hosting eligibility before accepting live payments.
- A USD 1 payment has a significant fixed fee; do not assume profitability until provider usage and fees are measured.

## Sandbox checkout milestone

The separate /billing page is for allowlisted, verified accounts only. It displays a sandbox wallet initialized with 100 credits, not the future generation balance. Checkout accepts test cards only and rejects live keys/events. Payment settlement is atomic and duplicate-safe. Generation billing and caching are not enabled by this milestone. No real sales are supported.

Deploy checklist:
1. Review and apply the additive sandbox migration with `node --import tsx scripts/migrate-sandbox-billing.ts` from apps/web against the intended DB. Do not run against production before review.
2. Deploy reviewed code. In Stripe Sandbox create a webhook destination at the actual production origin + `/api/billing/webhook`, with snapshot events and `checkout.session.completed`.
3. Set `STRIPE_WEBHOOK_SECRET` from that sandbox destination, `BILLING_ORIGIN` to the canonical HTTPS origin (no trailing slash), and `BILLING_TEST_EMAILS` to a comma-separated list of verified Melody login emails. Existing `STRIPE_SECRET_KEY` must start with sk_test_. Then set `BILLING_ENABLED=true` and redeploy. No live key is accepted.
4. Log in through /admin, open /billing, purchase with test card 4242 4242 4242 4242, any future expiry and any 3-digit CVC. Refresh balance if necessary; verify duplicate event delivery does not grant again. Cancellation and decline do not credit. Disable access after testing if needed.

The sandbox ledger must never be copied into a future real wallet. No production AI debit, paid launch, or real payment is authorized by this milestone.

## Live implementation in progress (disabled)

The live code uses separate `ai_credit_*` tables and separate Stripe credentials. Nothing becomes chargeable until `BILLING_LIVE_ENABLED=true` is set in Production. The sandbox keys and wallet remain separate. A verified account receives 100 real free credits once; only verified generated songs and verified hints debit that wallet. Reservations, idempotent purchases, refund/dispute reversals, and expired-reservation recovery are implemented. The live Checkout uses immediate card payments; Stripe-hosted Checkout presents Apple Pay on eligible devices without separate domain registration.

Before enabling:

1. Review the prices against measured `ai_model_usage` and Stripe fees. Current packs remain 100/$1, 500/$5, 1000/$10. Each web search alone costs about USD 0.01 at the checked 2026-12-13 [OpenAI rate](https://developers.openai.com/api/docs/pricing), so the smallest pack can lose money for one-song requests. The server defaults to an estimated OpenAI budget of USD 10/month (`AI_MONTHLY_BUDGET_CENTS=1000`) and 20 AI requests/day for the whole site (`AI_GLOBAL_DAILY_LIMIT=20`). Telemetry can miss provider failures; these are protective limits, not exact invoices.
2. Apply `node --import tsx scripts/migrate-live-billing.ts` from `apps/web` against the intended Production database. This creates only new tables. Do not copy sandbox rows.
3. Configure Production Secrets `STRIPE_LIVE_SECRET_KEY` and `STRIPE_LIVE_WEBHOOK_SECRET` from the activated Melody live account. Create a live Stripe event destination at `https://melody-sigma-seven.vercel.app/api/billing/live/webhook` for `checkout.session.completed`, `charge.refunded`, and `charge.dispute.created`. Keep `BILLING_ORIGIN` as the canonical HTTPS origin. Set `BILLING_LIVE_ENABLED=true` only after all checks pass and redeploy.
4. Verify Stripe live payment capability, tax and consumer disclosures, refund policy, support contact, and commercial hosting eligibility. The Vercel project was on Hobby when last checked; Vercel's current terms limit Hobby to personal or non-commercial use.
5. Complete a real purchase from an eligible Apple Pay device or card, verify exactly one ledger credit, refresh the balance, and verify a refund removes the purchased credits. The payer must perform the actual payment. Check logs and webhook deliveries. Then test all generation paths, low balance, failures, retries, and interruption with the live flag active before inviting other users.

## Live-only checkout (sandbox retired)

The public billing page and checkout client use only `/api/billing/live`. An unavailable live wallet displays an error, never a sandbox wallet. The old `/api/billing` and `/api/billing/webhook` endpoints return HTTP 410 regardless of former sandbox flags or email allowlists. Historical sandbox tables and test helpers remain for audit and regression tests; never migrate test credits to the live ledger. Remove the old sandbox webhook destination in Stripe and unused sandbox environment variables (`BILLING_ENABLED`, `BILLING_TEST_EMAILS`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`). Keep the live destination and live credentials. Earlier sandbox setup instructions above are historical only.
