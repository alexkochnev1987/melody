# Release B — separate AI game wizard

Base: Release A, already deployed. Keep /admin, existing sets, and rooms independent.
New route: /admin/ai-game; authenticated API /api/ai-game; server-side feature flag AI_GAME_WIZARD_ENABLED=true, disabled by default. No new entry link or production enablement until the complete feature passes review.

Iteration 1: persistent one-active-draft-per-owner store, optimistic revision fencing, cross-account isolation and coordination with the existing account AI lease. Separate mobile-friendly page for a brief, title, categories and target counts. Reuse suggestCategories and the existing shared metadata validation. Additive migration; no room changes.

Next iterations:
1. Short structured dialogue (questions, answers, consolidated editable brief), then explicit confirmation of the structure.
2. Persist song slots, verified tracks and hint status. Server chooses the next bounded operation. Reuse generateSongs, createHintReviewer, generateHintBatch and the existing admission controls. Checkpoint each result, recover from expired in-flight requests; cap retries and costs.
3. Edit, replace individual tracks, regenerate only affected categories/hints. Separate semantic review, explicit organizer review of video and offset. Reuse common validation and existing song editor pieces after regression checks.
4. Publish using shared game-set storage with an atomic receipt; room engine unchanged. Add catalog entry, feature toggle and full desktop/mobile, concurrency, timeout, deletion and live provider tests.

Current scope: first iteration only. Not a complete release; no merge or production rollout yet. The manual editor is untouched except shared admission when the feature flag is enabled; an active AI draft intentionally excludes other AI generation for that account.
