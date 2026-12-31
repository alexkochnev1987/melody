import { songLibrarySchemaSql } from './song-library-schema';
import { sandboxBillingSchemaSql } from './billing/schema';
import { liveBillingSchemaSql } from './billing/live-schema';

export const manualEditorSchemaSql = `ALTER TABLE game_sets ADD COLUMN IF NOT EXISTS music_brief text NOT NULL DEFAULT '';
ALTER TABLE game_sets ADD COLUMN IF NOT EXISTS categories jsonb NOT NULL DEFAULT '[]';
ALTER TABLE game_sets ADD COLUMN IF NOT EXISTS starting_points integer NOT NULL DEFAULT 300;
CREATE TABLE IF NOT EXISTS ai_work_leases (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  token text, workflow_id text, closing boolean NOT NULL DEFAULT false, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS game_set_starts (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  request_id text NOT NULL, fingerprint text NOT NULL,
  room_id text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE, PRIMARY KEY(user_id, request_id)
);`;

export const aiWizardSchemaSql = `CREATE TABLE IF NOT EXISTS ai_game_drafts (
  id text PRIMARY KEY, owner_id text NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
  state jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_generation_gate (id integer PRIMARY KEY CHECK(id=1));
INSERT INTO ai_generation_gate(id) VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS ai_track_leases (
  owner_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  draft_id text NOT NULL, track_id text NOT NULL, token text NOT NULL, expires_at timestamptz NOT NULL,
  PRIMARY KEY(owner_id,track_id)
);
CREATE INDEX IF NOT EXISTS ai_track_leases_expiry_idx ON ai_track_leases(expires_at);
CREATE TABLE IF NOT EXISTS ai_game_publications (
  draft_id text PRIMARY KEY, owner_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  revision integer NOT NULL, launch boolean NOT NULL,
  set_id text NOT NULL REFERENCES game_sets(id) ON DELETE CASCADE,
  room_id text REFERENCES rooms(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);`;

export const schemaSql = `CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY, host_token TEXT NOT NULL, state JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS room_players (
  room_id TEXT NOT NULL REFERENCES rooms(id), token TEXT NOT NULL, player_id TEXT NOT NULL,
  PRIMARY KEY (room_id, token)
);
CREATE TABLE IF NOT EXISTS "user" (id text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE, "emailVerified" boolean NOT NULL DEFAULT false, image text, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS "session" (id text PRIMARY KEY, "expiresAt" timestamptz NOT NULL, token text NOT NULL UNIQUE, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(), "ipAddress" text, "userAgent" text, "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS "account" (id text PRIMARY KEY, "accountId" text NOT NULL, "providerId" text NOT NULL, "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, scope text, password text, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS "verification" (id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL, "expiresAt" timestamptz NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS game_sets (id text PRIMARY KEY, owner_id text REFERENCES "user"(id), title text NOT NULL, description text NOT NULL DEFAULT '', songs jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS ai_usage (user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, window_start timestamptz NOT NULL, requests integer NOT NULL, PRIMARY KEY (user_id, window_start));
${manualEditorSchemaSql}
${aiWizardSchemaSql}
${songLibrarySchemaSql}
${sandboxBillingSchemaSql}
${liveBillingSchemaSql}
INSERT INTO game_sets (id, owner_id, title, description, songs) VALUES
  ('starter-hits', NULL, 'Хиты 2000-х', 'Знакомые песни для начала вечеринки', '[{"title":"Hung Up","artist":"Madonna","youtubeId":"EDwb9jOVRtU","points":10},{"title":"Poker Face","artist":"Lady Gaga","youtubeId":"bESGLojNYSo","points":10}]'::jsonb)
ON CONFLICT (id) DO NOTHING;`;
