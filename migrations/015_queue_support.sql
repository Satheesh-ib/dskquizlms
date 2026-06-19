-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 015 — Background Job Queue support columns
-- Adds reminder-tracking columns so the scheduler never sends duplicate alerts.
-- ─────────────────────────────────────────────────────────────────────────────

-- Interview: track whether the 24-hour reminder has been dispatched
ALTER TABLE interview_schedule
  ADD COLUMN IF NOT EXISTS reminder_sent    BOOLEAN   DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMP;

-- Offers: track whether the expiry-warning reminder has been dispatched
ALTER TABLE offers
  ADD COLUMN IF NOT EXISTS offer_reminder_sent    BOOLEAN   DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS offer_reminder_sent_at TIMESTAMP;

-- Index to make the scheduler's "due reminders" queries fast
CREATE INDEX IF NOT EXISTS idx_interview_reminder
  ON interview_schedule (scheduled_at, status, reminder_sent)
  WHERE reminder_sent = FALSE;

CREATE INDEX IF NOT EXISTS idx_offer_reminder
  ON offers (expiry_date, status, offer_reminder_sent)
  WHERE offer_reminder_sent = FALSE;

CREATE INDEX IF NOT EXISTS idx_offers_expiry_pending
  ON offers (expiry_date, status)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_jobs_expiry_active
  ON jobs (expiry_date, status)
  WHERE status IN ('ACTIVE', 'PAUSED');
