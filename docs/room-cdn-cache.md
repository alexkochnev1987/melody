# Room state CDN cache

Players and the TV poll `GET /api/game/public/:room` anonymously, with the original 500/300ms intervals. The host still uses the private, uncached `GET /api/game?room=...` with its bearer token. Mutations continue to use PostgreSQL transactions and current state.

The public response is shared only on Vercel for 5 seconds and tagged by room. After an actual public-state mutation commits, the tag is deleted with foreground revalidation (deadline 0). Recovery-only writes do not affect the public representation. The short TTL is a fallback for propagation, concurrent cache fills or purge failures. A cache miss or non-Vercel runtime still uses the DB. Clients reject older revisions and the actor uses the committed POST response immediately. CDN requests still count as edge traffic.

Playback samples carry lease/active durations and sample time; clients advance the display using HTTP Age and monotonic elapsed time between repeated samples. Server-side STOP validation and the host's playback remain authoritative.

## Deployment verification (required before enabling for a live game)

- Use a disposable room in a deployed environment. GET /api/game/public/ROOM twice without Authorization or cookies; inspect x-vercel-cache for MISS then HIT and Age. Verify browser cache-control is max-age=0. Do not use a client that sends Pragma: no-cache.
- Join and mutate the room; confirm the next polls receive a newer revision promptly, including from another device. Check bid/STOP races, simultaneous mutations, reconnect, playback timeout and expired host lease.
- Confirm host endpoint remains private/no-store and only the authorized host gets hostSong; verify public JSON never includes unrevealed song data or credentials. Verify distinct room paths are isolated and error responses are not cached.
- Compare Vercel Function invocations and Neon reads across idle and active periods. CDN hits are not guaranteed and may vary by edge location. Validate Age behavior and purge propagation under load before increasing TTL.
- Roll back if stale room transitions are observed; no database migration is needed.
