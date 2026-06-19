-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 020 — Notification Preferences
--
-- Stores per-user, per-notification-type channel preferences.
-- Defaults (all enabled) are applied at read time — no rows needed until
-- the user actually changes a preference.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS notification_preferences (
  pref_id       SERIAL       PRIMARY KEY,
  user_id       INT          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notif_type    VARCHAR(50)  NOT NULL,        -- e.g. APPLICATION_STATUS, OFFER_RECEIVED
  email_enabled BOOLEAN      NOT NULL DEFAULT TRUE,
  inapp_enabled BOOLEAN      NOT NULL DEFAULT TRUE,
  updated_at    TIMESTAMP    NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, notif_type)
);

CREATE INDEX IF NOT EXISTS idx_notif_prefs_user ON notification_preferences(user_id);

COMMENT ON TABLE notification_preferences IS
  'Per-user opt-in/out for email and in-app channels per notification type. '
  'Absence of a row = both channels enabled (defaults).';

COMMENT ON COLUMN notification_preferences.notif_type IS
  'Candidate types: APPLICATION_STATUS | OFFER_RECEIVED | INTERVIEW_SCHEDULED | QUIZ_INVITE | JOB_INVITE | REMINDERS '
  'Employer types:  APPLICATION_RECEIVED | OFFER_RESPONSE | INTERVIEW_SCHEDULED | SYSTEM';
