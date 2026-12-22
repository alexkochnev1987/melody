# Melody

Music guessing game with a Next.js host dashboard, player rooms, Google sign-in, and song generation.

## Configuration

Copy `.env.example` to `.env` and fill in the credentials for Google sign-in, OpenAI, and YouTube as needed. Keep `.env` outside Git. The development server and the local migration use `LOCAL_DATABASE_URL`, which Docker Compose sets to its PostgreSQL service. Vercel deployments use `DATABASE_URL`.

The Google OAuth client needs this redirect URI for each deployed hostname:

    https://<your-hostname>/api/auth/callback/google

For local Google sign-in, register `http://localhost:3000/api/auth/callback/google`. Locally, `BETTER_AUTH_URL` defaults to `http://localhost:3000`. On Vercel, the app uses the production or preview deployment URL automatically. Set `BETTER_AUTH_URL` explicitly if you use a custom domain. Use a long random `BETTER_AUTH_SECRET`. The AI and YouTube keys are server-side only.

## Run locally

From the repository root, run `docker compose up -d` and open [localhost:3000](http://localhost:3000). Run `docker compose logs -f web` to follow startup. Use `docker compose down` to stop the services. The PostgreSQL volume persists across restarts.

By default both ports are bound to loopback. For optional multi-device testing on a trusted local network, set the computer's actual LAN IP (example below) before starting Compose:

```bash
MELODY_WEB_BIND=0.0.0.0 MELODY_PUBLIC_ORIGIN=http://192.168.1.10:3000 docker compose up -d
```

Sign in on the host at localhost, then share the player or TV link using the configured LAN origin. The database port remains bound to loopback. Google sign-in from a different LAN address may require separate OAuth configuration; production testing still uses Vercel.

To run Next.js on the host with PostgreSQL in Docker, start only the database with `docker compose up -d --wait db`. Then run these commands from `apps/web`:

```bash
npm ci
npm run db:migrate
npm run dev
```

Both commands default to the `melody_dev` database on `127.0.0.1:55432`. To use another local PostgreSQL instance, export `LOCAL_DATABASE_URL` in the shell before running them.

## Deploy

The Vercel project's Root Directory is apps/web and its runtime is Node.js 24. Connect a PostgreSQL database in Vercel Storage for Production and Preview, configure the environment variables above, and deploy the repository. Update the Google OAuth redirect URI to match the final HTTPS domain.

To initialize an empty remote database, set `DATABASE_URL` in your shell and run `npm run db:migrate -- --remote`. To import data from the old embedded PGlite database into an empty remote target, stop the old development server and run `npm run db:copy-local` with that target's `DATABASE_URL` set.
