# Melody AI game creation — incremental delivery

## Release A: standalone manual editor

Release A must be a complete usable feature without the full AI wizard. Keep the existing admin URL and preserve old sets, rooms, manual song editing, scoring, bids, and history.

1. Shared request/output contracts and category generation service (first change).
2. Additive persistence for the music brief and explicit categories, including empty categories; legacy sets remain readable. Verify the actual production database before migration. Introduce per-account admission, expiring leases with fencing, idempotency, and a bounded shared quota; no external AI call while a database transaction is held.
3. Extract the existing song search, YouTube verification and hint author/editor logic into reusable services. Preserve legacy API contracts. Add scoped manual generation: global brief + selected category and description + requested count + existing tracks. Validate and deduplicate on the server, retain partial successes, and generate hints for newly verified tracks only.
4. Integrate the current editor: enter a general brief, request AI category suggestions, select/edit categories, choose a category and song count, populate songs and hints automatically. Show progress, failures, retry and the account-busy state; avoid duplicate append on retry. Preserve manual editing and the existing mobile layout.
5. Save/copy configuration compatibly, and ensure starting a room from an edited set saves and starts the exact current snapshot atomically with an idempotency key. Keep room state and scoring semantics compatible.
6. Run unit/integration checks, lint, typecheck, build, mobile smoke (320/375/393/430 px), real OpenAI/YouTube smoke, and regression tests for existing games. Open a PR to main, review, deploy only after checks and explicit release approval. The organizer can then test Release A end to end in production. Do not expose the wizard or make it a dependency of Release A.

## Release B: separate full AI wizard

Begin the wizard on top of the accepted Release A baseline. Use its shared services instead of duplicating logic. Add an isolated /admin/ai-game route and a feature switch (off by default until the second release is reviewed). Use additive changes only; no destructive migration or conversion of existing rooms. Preserve manual editing and gameplay regardless of wizard availability.

The wizard stores its own versioned draft, category slots, jobs, receipts and results; one active logical AI generation per account across entry points. Backend determines next actions. Support dialogue, category edits, partial regeneration, continuation, cancellation with fencing, quality review and idempotent publication using the shared save/start logic. Never run a single long request for the entire game on Vercel. Verify separate user concurrency, expired leases, timeout recovery, quota, stale responses, and rollback with the wizard switched off.

Release B has its own PR, CI and user acceptance. No dependency on the second release may prevent the first from working.

## Current scope

This commit adds only pure validation and a reusable server-side category suggestion service. It does not expose a new endpoint or alter the running editor. Integration follows after admission and persistence are implemented. Production DB access and live provider smoke remain unverified.
