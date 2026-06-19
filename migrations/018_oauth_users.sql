-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 018 — OAuth / SSO support for the users table
--
-- Adds three new columns so a user can be created / linked via Google or
-- LinkedIn without a password, and so we can display their social avatar.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS oauth_provider VARCHAR(30),     -- 'google' | 'linkedin'
  ADD COLUMN IF NOT EXISTS oauth_id       VARCHAR(100),    -- provider's user-id string
  ADD COLUMN IF NOT EXISTS avatar_url     VARCHAR(300),    -- profile picture URL
  ADD COLUMN IF NOT EXISTS updated_at     TIMESTAMP DEFAULT NOW();

-- Allow NULL password for OAuth-only accounts
-- (password column was originally NOT NULL in some setups — guard with IF EXISTS)
DO $$
BEGIN
  ALTER TABLE users ALTER COLUMN password DROP NOT NULL;
EXCEPTION WHEN others THEN NULL;
END $$;

-- Index for fast provider look-up
CREATE INDEX IF NOT EXISTS idx_users_oauth
  ON users(oauth_provider, oauth_id)
  WHERE oauth_provider IS NOT NULL;
