// Isolated from future real credits: sandbox purchases never become real funds.
export const sandboxBillingSchemaSql = `
CREATE TABLE IF NOT EXISTS ai_sandbox_wallets (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  balance integer NOT NULL CHECK (balance >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_sandbox_purchases (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES ai_sandbox_wallets(user_id) ON DELETE CASCADE,
  credits integer NOT NULL CHECK (credits IN (100,500,1000)),
  amount_cents integer NOT NULL CHECK (amount_cents = credits),
  stripe_session_id text UNIQUE,
  checkout_url text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_sandbox_ledger (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES ai_sandbox_wallets(user_id) ON DELETE CASCADE,
  delta integer NOT NULL CHECK (delta <> 0),
  reason text NOT NULL CHECK (reason IN ('initial_grant','purchase')),
  created_at timestamptz NOT NULL DEFAULT now()
);
`;
