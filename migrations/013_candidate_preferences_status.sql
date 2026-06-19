-- Migration 013: Add job_search_status to candidate_preferences
-- Stores richer 3-state job-seeking signal (replaces the binary is_actively_looking on candidates)

ALTER TABLE candidate_preferences
  ADD COLUMN IF NOT EXISTS job_search_status VARCHAR(30) DEFAULT 'ACTIVELY_LOOKING';
  -- Values: ACTIVELY_LOOKING | OPEN_TO_OPPORTUNITIES | NOT_LOOKING
