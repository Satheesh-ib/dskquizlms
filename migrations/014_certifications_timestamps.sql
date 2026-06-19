-- Migration 014: Add timestamps to candidate_certifications
-- The original 006 migration omitted created_at / updated_at on this table.

ALTER TABLE candidate_certifications
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW();
