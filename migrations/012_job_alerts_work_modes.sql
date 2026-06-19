-- Migration 012: Add work_modes column to candidate_job_alerts
-- The original 006 migration did not include work_modes as a separate filter field.

ALTER TABLE candidate_job_alerts
  ADD COLUMN IF NOT EXISTS work_modes JSONB DEFAULT '[]';
