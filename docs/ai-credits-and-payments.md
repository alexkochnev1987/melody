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
