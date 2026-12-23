# Release B — isolated AI game wizard

Base: Release A. Keep /admin, existing sets, and rooms independent.
New route: /admin/ai-game; authenticated API /api/ai-game; server-side
feature flag AI_GAME_WIZARD_ENABLED. Following the production rollout,
Vercel Production defaults to enabled; other environments default to disabled.
An explicit AI_GAME_WIZARD_ENABLED=false disables the feature in any environment.
An explicit true enables it. The catalog link follows the server-side flag.

## Workflow
1. Create a versioned PostgreSQL draft (one per account), optionally ask AI
   for up to four clarification questions and consolidate the answers into
   an editable brief.
2. Suggest categories using Release A's service. Edit labels, descriptions,
   target counts, starting points, default song points and humor style.
   Explicitly confirm before generation.
3. The server derives the next bounded category selection or hint batch from
   saved state. Persist attempt counters before external calls. Save each
   category and successful hint batch. Closing the page stops scheduling
   further requests; reload/continue resumes from durable results.
4. Edit or add individual songs, replace a song via the existing verified
   song service (keep the original on failure), regenerate a single hint
   via the shared author/editor (keep the original on failure), remove
   songs and retry missing slots. A label-only rename preserves songs.
   Semantic category changes invalidate only affected songs; changing
   the global brief invalidates all songs after explicit confirmation.
5. Deterministic validation and optional independent AI semantic review.
   The organizer verifies actual videos and playback offsets and explicitly
   acknowledges publication. At least one playable song is required; incomplete
   categories and missing hints are warnings, and songs without a valid YouTube
   ID are excluded only after the organizer acknowledges the warning.
   The AI does not listen to audio. Publication is atomic with
   a durable receipt and shared set/room creation, including retry and
   recovery of the latest publication after a lost response.

## Concurrency and cost
- Ownership and optimistic revisions fence stale writes and deleted drafts.
- Account row and AI lease coordinate manual and wizard AI requests when
  enabled; normal manual editing and gameplay remain independent.
- A persistent gate limits concurrent active AI requests to five across
  accounts when enabled. No lock is held during external calls.
- Existing ten requests per hour per account retained; a large game may
  pause until the next window. Forty AI operations per wizard draft, with
  the final operation reserved for review. At most three automatic
  attempts per missing category or hint set. Organizer can explicitly
  retry within the remaining budget. Publication requires explicit manual verification
  regardless of the AI review or remaining budget.
- Vercel functions are bounded; 300-second limit, hints use a 240-second
  deadline, songs use the existing bounded search/verification pipeline.
- Additive schema includes drafts, publication receipts, and admission gate.
  Production migration verifies the baseline and new tables before traffic
  is assigned. Flag off hides the route entry and restores manual-only AI
  admission behavior without destructive migrations.

## Release gates
Unit and PGlite integration, manual editor regression, mocked wizard
browser scenario (320/375/393/430/1280 widths), build and lint; review,
then separately verify production migration and live authenticated
OpenAI/YouTube generation. Mocked tests do not establish provider quality.

Wizard request leases are released immediately by their own token; the persisted draft itself reserves the account while the flag is enabled. Empty or failed provider responses are revision-checked before returning a draft. Song category disclosures preserve their expanded state after editing.
