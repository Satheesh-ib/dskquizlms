-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 021 — Platform Settings & Feature Flags
--
-- platform_settings  — editable key-value config (overrides .env defaults)
-- feature_flags      — named boolean toggles (enable/disable platform features)
-- plan_limits_log    — audit trail when plan limits are changed
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Platform Settings ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS platform_settings (
  key          VARCHAR(80)   PRIMARY KEY,
  value        TEXT          NOT NULL,
  value_type   VARCHAR(20)   NOT NULL DEFAULT 'string',  -- string|integer|decimal|boolean
  label        VARCHAR(200)  NOT NULL,
  description  TEXT,
  category     VARCHAR(50)   NOT NULL DEFAULT 'GENERAL', -- GENERAL|JOBS|OFFERS|SUBSCRIPTIONS|EMAIL|SECURITY
  updated_at   TIMESTAMP     NOT NULL DEFAULT NOW(),
  updated_by   INT           REFERENCES users(id) ON DELETE SET NULL
);

-- Seed defaults (safe to re-run)
INSERT INTO platform_settings (key, value, value_type, label, description, category) VALUES
  -- Jobs
  ('job_expiry_days',          '30',   'integer', 'Job Expiry (days)',
   'How many days a job posting stays active before expiring.',        'JOBS'),
  ('max_applications_per_job', '500',  'integer', 'Max Applications per Job',
   'Hard cap on applications per job listing. 0 = unlimited.',         'JOBS'),
  ('featured_job_boost_days',  '7',    'integer', 'Featured Job Boost (days)',
   'How many extra days a featured job stays pinned at the top.',       'JOBS'),

  -- Offers
  ('offer_expiry_days',        '7',    'integer', 'Offer Expiry (days)',
   'Default number of days a job offer remains open for candidate response.', 'OFFERS'),

  -- Quizzes / Assessments
  ('quiz_deadline_hours',      '72',   'integer', 'Quiz Deadline (hours)',
   'Default time window for candidates to complete an assigned assessment.', 'GENERAL'),

  -- Subscriptions / Free plan defaults
  ('free_plan_job_limit',      '2',    'integer', 'Free Plan – Job Limit',
   'Max active job postings on the Free plan.',                         'SUBSCRIPTIONS'),
  ('free_plan_seat_limit',     '1',    'integer', 'Free Plan – Seat Limit',
   'Max recruiter seats on the Free plan.',                             'SUBSCRIPTIONS'),
  ('free_plan_search_limit',   '10',   'integer', 'Free Plan – Search Limit',
   'Max candidate searches per month on the Free plan.',                'SUBSCRIPTIONS'),

  -- File limits
  ('max_resume_size_mb',       '5',    'integer', 'Max Resume Upload (MB)',
   'Maximum file size allowed for resume uploads.',                     'SECURITY'),
  ('max_logo_size_mb',         '2',    'integer', 'Max Logo Upload (MB)',
   'Maximum file size allowed for company logo uploads.',               'SECURITY'),
  ('max_doc_size_mb',          '10',   'integer', 'Max Document Upload (MB)',
   'Maximum file size allowed for employer document uploads.',          'SECURITY'),

  -- Email
  ('support_email',            'alerts@dsksustainabilitytech.com', 'string',
   'Support Email Address', 'Displayed on platform emails and error pages.', 'EMAIL'),
  ('platform_name',            'DSK Sustainability Tech', 'string',
   'Platform Display Name', 'Name shown on emails and the candidate portal header.', 'EMAIL')

ON CONFLICT (key) DO NOTHING;

-- ── Feature Flags ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS feature_flags (
  flag_key     VARCHAR(80)   PRIMARY KEY,
  is_enabled   BOOLEAN       NOT NULL DEFAULT TRUE,
  label        VARCHAR(200)  NOT NULL,
  description  TEXT,
  category     VARCHAR(50)   NOT NULL DEFAULT 'GENERAL',
  updated_at   TIMESTAMP     NOT NULL DEFAULT NOW(),
  updated_by   INT           REFERENCES users(id) ON DELETE SET NULL
);

INSERT INTO feature_flags (flag_key, is_enabled, label, description, category) VALUES
  -- Auth
  ('oauth_google',              TRUE,  'Google OAuth Login',
   'Allow candidates and employers to sign in with Google.',            'AUTH'),
  ('oauth_linkedin',            TRUE,  'LinkedIn OAuth Login',
   'Allow candidates and employers to sign in with LinkedIn.',          'AUTH'),
  ('candidate_registration',    TRUE,  'Candidate Self-Registration',
   'Allow new candidates to create accounts. Disable to freeze new signups.', 'AUTH'),
  ('employer_registration',     TRUE,  'Employer Self-Registration',
   'Allow new employers to create accounts. Disable for invite-only mode.', 'AUTH'),

  -- Job Portal
  ('public_job_search',         TRUE,  'Public Job Search',
   'Allow unregistered visitors to browse and search jobs.',            'JOBS'),
  ('bulk_job_import',           TRUE,  'Bulk Job Import',
   'Allow employers to import multiple jobs via Excel/CSV upload.',     'JOBS'),
  ('job_expiry_auto_close',     TRUE,  'Auto-Close Expired Jobs',
   'Automatically move expired jobs to CLOSED status.',                 'JOBS'),

  -- Features
  ('offer_pdf',                 TRUE,  'Offer Letter PDF Generation',
   'Enable PDF offer letter generation for employers.',                 'OFFERS'),
  ('quiz_assessments',          TRUE,  'Quiz & Assessments Module',
   'Enable employers to assign quiz assessments to candidates.',        'ASSESSMENTS'),
  ('candidate_profile_public',  TRUE,  'Candidate Profile Visibility',
   'Allow employers to search and view candidate profiles.',            'CANDIDATES'),

  -- Maintenance
  ('maintenance_mode',          FALSE, 'Maintenance Mode',
   'Put the platform in read-only maintenance mode. Disables all logins.', 'GENERAL'),
  ('new_employer_auto_verify',  FALSE, 'Auto-Verify New Employers',
   'Skip manual verification for new employer accounts (use only in dev).', 'AUTH')

ON CONFLICT (flag_key) DO NOTHING;

-- ── Plan limits audit log ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS plan_change_log (
  log_id       BIGSERIAL    PRIMARY KEY,
  plan_id      BIGINT       NOT NULL REFERENCES subscription_plans(plan_id),
  changed_by   INT          REFERENCES users(id) ON DELETE SET NULL,
  field_name   VARCHAR(60)  NOT NULL,
  old_value    TEXT,
  new_value    TEXT,
  changed_at   TIMESTAMP    NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE platform_settings IS 'Admin-editable platform configuration. Overrides .env defaults at runtime.';
COMMENT ON TABLE feature_flags     IS 'Boolean feature toggles managed from the admin panel.';
COMMENT ON TABLE plan_change_log   IS 'Audit trail for subscription plan limit changes.';
