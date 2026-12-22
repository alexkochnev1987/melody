# Melody

A multiplayer music-guessing game for in-person events. The host manages playback, rounds and scoring; players join from their phones and a shared display shows public game state.

**[Open the application](https://melody-sigma-seven.vercel.app)**

## Product features

- Host-controlled YouTube playback and timed song auctions, with an optional free-answer mode.
- Player rooms, QR joining, scoring, hints and public results.
- Google sign-in and AI-assisted game/song preparation.
- Revisioned real-time updates with REST recovery.

## Architecture

Next.js App Router, React, TypeScript, PostgreSQL (Neon), Drizzle ORM, Better Auth, YouTube and the AI SDK. The web application is deployed on Vercel.

```mermaid
flowchart TD
    H["Host browser / YouTube player"] --> API["Next.js REST API"]
    P["Player browsers"] --> API
    D["Public display"] --> SNAP["REST snapshot"]
    API --> GAME["Game state machine"]
    GAME --> TX["PostgreSQL transaction / row lock"]
    TX --> DB[("PostgreSQL room state")]
    TX --> NOTIFY["PostgreSQL NOTIFY"]
    NOTIFY --> WS["Room WebSocket fan-out"]
    WS --> H
    WS --> P
    WS --> D
    SNAP --> DB
    H --> YT["YouTube IFrame API"]
    API --> AI["AI / song generation"]
```

### Engineering decisions

- Server-side game commands are serialized using PostgreSQL row locks; the browser is not the authority for scores or valid game transitions.
- Public projections exclude unrevealed song data. Private host information is separated from shared room state.
- WebSocket deltas carry revisions. Clients can recover from gaps and disconnects through REST snapshots and polling fallback.
- Playback is controlled on the host device; browser autoplay and seek behavior are explicit limitations.

See [auction rules](docs/auction.md), [real-time design and validation gates](docs/room-websocket-plan.md), and [deployment and recovery](docs/deployment-and-recovery.md). The design documents distinguish intended behavior from deployment checks that still require live validation.

## Run locally

From the repository root:

```bash
docker compose up -d
```

Open [localhost:3000](http://localhost:3000). Docker Compose installs the app dependencies, migrates the local PostgreSQL database, and starts the Next.js development server. See [application setup](apps/web/README.md) for Google sign-in, API keys, and running Next.js on the host.

## Quality and limitations

Game-state, public projection, real-time recovery, auction and generation logic have dedicated tests in `apps/web/lib`. Browser smoke scripts are in `apps/web/scripts`. Mocked browser transport checks do not substitute for a live multi-client load test, and no production capacity claim is made here.
