// Real balances are deliberately isolated from ai_sandbox_* tables.
export const liveBillingSchemaSql = `
CREATE TABLE IF NOT EXISTS ai_credit_wallets (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  balance integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_credit_ledger (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES ai_credit_wallets(user_id) ON DELETE CASCADE,
  delta integer NOT NULL CHECK (delta <> 0),
  reason text NOT NULL CHECK (reason IN ('initial_grant','purchase','reservation','release','reversal')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_credit_purchases (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES ai_credit_wallets(user_id) ON DELETE CASCADE,
  credits integer NOT NULL CHECK (credits IN (100,500,1000)),
  amount_cents integer NOT NULL CHECK (amount_cents = credits),
  currency text NOT NULL CHECK (currency = 'usd'),
  stripe_session_id text UNIQUE,
  stripe_payment_intent_id text UNIQUE,
  checkout_url text,
  paid_at timestamptz,
  refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  disputed boolean NOT NULL DEFAULT false,
  reversed_credits integer NOT NULL DEFAULT 0 CHECK (reversed_credits >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_credit_operations (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES ai_credit_wallets(user_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('songs','hints','wizard_songs','wizard_hints','replace_song','replace_hint')),
  request_hash text NOT NULL,
  reserved integer NOT NULL CHECK (reserved > 0),
  settled integer CHECK (settled >= 0),
  result jsonb,
  lease_token uuid NOT NULL,
  lease_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (settled IS NULL OR settled <= reserved)
);
CREATE TABLE IF NOT EXISTS ai_credit_pending_reversals (
  payment_intent_id text PRIMARY KEY,
  refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  disputed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_model_usage (
  id uuid PRIMARY KEY,
  kind text NOT NULL,
  model text NOT NULL,
  pricing_version text NOT NULL,
  usage jsonb NOT NULL,
  web_search_calls integer NOT NULL CHECK (web_search_calls >= 0),
  estimated_cost_micro_usd bigint NOT NULL CHECK (estimated_cost_micro_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_global_daily_requests (
  day date PRIMARY KEY,
  requests integer NOT NULL CHECK (requests >= 0)
);
CREATE INDEX IF NOT EXISTS ai_credit_operations_pending_idx ON ai_credit_operations(lease_until) WHERE settled IS NULL;
`;
