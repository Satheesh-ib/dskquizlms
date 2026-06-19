-- Migration 002: Extend the existing users table for job portal integration
-- Safe to run multiple times (IF NOT EXISTS / IF NOT EXISTS column checks)
-- Run AFTER confirming quiz-lms v1.0 backup is safe.

-- 1. Add role_extended — the unified 9-role system column
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS role_extended VARCHAR(50) DEFAULT 'CANDIDATE';

-- 2. Map existing roles forward
UPDATE users SET role_extended = 'PLATFORM_ADMIN' WHERE role = 'ADMIN'  AND role_extended = 'CANDIDATE';
UPDATE users SET role_extended = 'CANDIDATE'       WHERE role = 'USER'   AND role_extended = 'CANDIDATE';

-- 3. Add all other new columns
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS phone        VARCHAR(30),
  ADD COLUMN IF NOT EXISTS status       VARCHAR(30)  DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS employer_id  BIGINT,        -- FK added after employers table created
  ADD COLUMN IF NOT EXISTS created_by   BIGINT,        -- FK added after employers table created
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS deleted_at  TIMESTAMP;

-- 4. Index for fast employer-scoped queries
CREATE INDEX IF NOT EXISTS idx_users_role_extended ON users(role_extended);
CREATE INDEX IF NOT EXISTS idx_users_employer_id   ON users(employer_id);
CREATE INDEX IF NOT EXISTS idx_users_status        ON users(status);
