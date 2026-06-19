-- Migration 006: All job portal core tables
-- Order matters — FK dependencies are respected.

-- ── Employers ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS employers (
  employer_id       BIGSERIAL    PRIMARY KEY,
  company_name      VARCHAR(200) NOT NULL,
  company_slug      VARCHAR(200) UNIQUE,
  industry_code     VARCHAR(10)  REFERENCES industry_master(industry_code),
  company_size_code VARCHAR(20)  REFERENCES company_sizes_master(size_code),
  website           VARCHAR(300),
  description       TEXT,
  logo_url          VARCHAR(300),
  banner_url        VARCHAR(300),
  established_year  INT,
  headquarters_city BIGINT       REFERENCES cities_master(city_id),
  country_iso2      CHAR(2)      REFERENCES countries_master(iso2),
  linkedin_url      VARCHAR(300),
  cin_number        VARCHAR(50),   -- Company Identification Number
  gstin             VARCHAR(20),
  verification_status VARCHAR(30) DEFAULT 'PENDING',
  -- PENDING | UNDER_REVIEW | VERIFIED | REJECTED
  verified_by       BIGINT,        -- FK to users (admin)
  verified_at       TIMESTAMP,
  rejection_reason  TEXT,
  subscription_plan_id BIGINT,     -- FK added below after plans table
  status            VARCHAR(30)  DEFAULT 'ACTIVE',
  deleted_at        TIMESTAMP,
  created_at        TIMESTAMP    DEFAULT NOW(),
  updated_at        TIMESTAMP    DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employers_industry       ON employers(industry_code);
CREATE INDEX IF NOT EXISTS idx_employers_verif_status   ON employers(verification_status);
CREATE INDEX IF NOT EXISTS idx_employers_status         ON employers(status);

-- ── Employer Locations ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS employer_locations (
  location_id    BIGSERIAL PRIMARY KEY,
  employer_id    BIGINT NOT NULL REFERENCES employers(employer_id) ON DELETE CASCADE,
  address_line1  VARCHAR(300),
  address_line2  VARCHAR(300),
  city_id        BIGINT REFERENCES cities_master(city_id),
  subdivision_id BIGINT REFERENCES subdivisions_master(subdivision_id),
  country_iso2   CHAR(2) REFERENCES countries_master(iso2),
  pincode        VARCHAR(20),
  is_headquarters BOOLEAN DEFAULT FALSE,
  status         VARCHAR(20) DEFAULT 'active'
);

-- ── Employer Verification Docs ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS employer_verification_docs (
  doc_id         BIGSERIAL PRIMARY KEY,
  employer_id    BIGINT NOT NULL REFERENCES employers(employer_id) ON DELETE CASCADE,
  doc_type       VARCHAR(80)  NOT NULL,  -- GST_CERTIFICATE | PAN | CIN | TRADE_LICENCE etc.
  file_url       VARCHAR(300) NOT NULL,
  uploaded_by    BIGINT REFERENCES users(id),
  uploaded_at    TIMESTAMP DEFAULT NOW(),
  status         VARCHAR(30) DEFAULT 'PENDING'  -- PENDING | APPROVED | REJECTED
);

-- ── Subscription Plans ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS subscription_plans (
  plan_id          BIGSERIAL    PRIMARY KEY,
  plan_code        VARCHAR(30)  NOT NULL UNIQUE,   -- FREE | STARTER | GROWTH | ENTERPRISE
  plan_name        VARCHAR(100) NOT NULL,
  price_monthly    DECIMAL(10,2) DEFAULT 0,
  price_annual     DECIMAL(10,2) DEFAULT 0,
  job_limit        INT DEFAULT 2,        -- max active jobs
  seat_limit       INT DEFAULT 1,        -- max recruiter seats
  search_limit     INT DEFAULT 10,       -- candidate searches per month
  contact_credits  INT DEFAULT 0,        -- contact unlock credits
  featured_jobs    INT DEFAULT 0,        -- featured job slots
  resume_access    BOOLEAN DEFAULT FALSE,
  analytics_access BOOLEAN DEFAULT FALSE,
  is_active        BOOLEAN DEFAULT TRUE,
  created_at       TIMESTAMP DEFAULT NOW()
);

-- Seed default plans
INSERT INTO subscription_plans (plan_code, plan_name, price_monthly, job_limit, seat_limit, search_limit, contact_credits)
VALUES
  ('FREE',       'Free',       0,     2,   1,  10,   0),
  ('STARTER',    'Starter',    999,   10,  3,  50,   20),
  ('GROWTH',     'Growth',     2999,  50,  10, 200,  100),
  ('ENTERPRISE', 'Enterprise', 9999,  999, 50, 9999, 500)
ON CONFLICT (plan_code) DO NOTHING;

-- ── Employer Subscriptions ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS employer_subscriptions (
  subscription_id  BIGSERIAL PRIMARY KEY,
  employer_id      BIGINT NOT NULL REFERENCES employers(employer_id),
  plan_id          BIGINT NOT NULL REFERENCES subscription_plans(plan_id),
  start_date       DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date         DATE,
  billing_cycle    VARCHAR(20) DEFAULT 'MONTHLY',   -- MONTHLY | ANNUAL
  amount_paid      DECIMAL(10,2) DEFAULT 0,
  jobs_used        INT DEFAULT 0,
  searches_used    INT DEFAULT 0,
  credits_used     INT DEFAULT 0,
  status           VARCHAR(30) DEFAULT 'ACTIVE',    -- ACTIVE | EXPIRED | CANCELLED
  created_at       TIMESTAMP DEFAULT NOW(),
  updated_at       TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emp_subs_employer ON employer_subscriptions(employer_id);
CREATE INDEX IF NOT EXISTS idx_emp_subs_status   ON employer_subscriptions(status);

-- ── Employer Invoices ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS employer_invoices (
  invoice_id       BIGSERIAL PRIMARY KEY,
  employer_id      BIGINT NOT NULL REFERENCES employers(employer_id),
  subscription_id  BIGINT REFERENCES employer_subscriptions(subscription_id),
  invoice_number   VARCHAR(50) NOT NULL UNIQUE,
  amount           DECIMAL(10,2) NOT NULL,
  tax_amount       DECIMAL(10,2) DEFAULT 0,
  total_amount     DECIMAL(10,2) NOT NULL,
  status           VARCHAR(30) DEFAULT 'PENDING',   -- PENDING | PAID | OVERDUE | CANCELLED
  due_date         DATE,
  paid_at          TIMESTAMP,
  payment_ref      VARCHAR(100),
  created_at       TIMESTAMP DEFAULT NOW()
);

-- ── Candidates ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS candidates (
  candidate_id          BIGSERIAL    PRIMARY KEY,
  user_id               BIGINT       NOT NULL UNIQUE REFERENCES users(id),
  first_name            VARCHAR(100),
  last_name             VARCHAR(100),
  mobile                VARCHAR(20),
  date_of_birth         DATE,
  gender                VARCHAR(20),
  profile_photo_url     VARCHAR(300),
  headline              VARCHAR(250),     -- "Senior Java Developer | 8 years"
  summary               TEXT,
  current_city_id       BIGINT       REFERENCES cities_master(city_id),
  current_country_iso2  CHAR(2)      REFERENCES countries_master(iso2),
  home_city_id          BIGINT       REFERENCES cities_master(city_id),
  nationality           CHAR(2)      REFERENCES countries_master(iso2),
  visa_type_code        VARCHAR(30)  REFERENCES visa_types_master(visa_code),
  total_experience_years DECIMAL(4,1) DEFAULT 0,
  current_ctc_lpa       DECIMAL(10,2),
  expected_ctc_lpa      DECIMAL(10,2),
  notice_period_days    INT,
  is_actively_looking   BOOLEAN      DEFAULT TRUE,
  linkedin_url          VARCHAR(300),
  github_url            VARCHAR(300),
  portfolio_url         VARCHAR(300),
  source_code           VARCHAR(30)  REFERENCES source_types_master(source_code),
  profile_completeness  INT          DEFAULT 0,     -- 0–100 computed score
  is_resume_parsed      BOOLEAN      DEFAULT FALSE,
  last_active_at        TIMESTAMP,
  status                VARCHAR(30)  DEFAULT 'ACTIVE',
  deleted_at            TIMESTAMP,
  created_at            TIMESTAMP    DEFAULT NOW(),
  updated_at            TIMESTAMP    DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_candidates_user_id     ON candidates(user_id);
CREATE INDEX IF NOT EXISTS idx_candidates_status      ON candidates(status);
CREATE INDEX IF NOT EXISTS idx_candidates_city        ON candidates(current_city_id);
CREATE INDEX IF NOT EXISTS idx_candidates_experience  ON candidates(total_experience_years);

-- Candidate Documents (resumes + supporting docs)
CREATE TABLE IF NOT EXISTS candidate_documents (
  document_id    BIGSERIAL PRIMARY KEY,
  candidate_id   BIGINT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  document_type  VARCHAR(30) DEFAULT 'RESUME',  -- RESUME | COVER_LETTER | CERTIFICATE | OTHER
  file_name      VARCHAR(300) NOT NULL,
  file_url       VARCHAR(300) NOT NULL,
  file_size_kb   INT,
  mime_type      VARCHAR(80),
  is_primary     BOOLEAN DEFAULT FALSE,
  uploaded_at    TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_docs_candidate ON candidate_documents(candidate_id);

-- Candidate Skills
CREATE TABLE IF NOT EXISTS candidate_skills (
  id              BIGSERIAL PRIMARY KEY,
  candidate_id    BIGINT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  skill_id        BIGINT NOT NULL REFERENCES skills_master(skill_id),
  proficiency     VARCHAR(30),  -- BEGINNER | INTERMEDIATE | ADVANCED | EXPERT
  years_exp       DECIMAL(4,1),
  is_primary      BOOLEAN DEFAULT FALSE,
  UNIQUE(candidate_id, skill_id)
);
CREATE INDEX IF NOT EXISTS idx_cskills_candidate ON candidate_skills(candidate_id);
CREATE INDEX IF NOT EXISTS idx_cskills_skill     ON candidate_skills(skill_id);

-- Candidate Education
CREATE TABLE IF NOT EXISTS candidate_education (
  education_id     BIGSERIAL PRIMARY KEY,
  candidate_id     BIGINT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  institution_name VARCHAR(300) NOT NULL,
  education_level  VARCHAR(20)  REFERENCES education_levels_master(record_code),
  stream_code      VARCHAR(20)  REFERENCES streams_master(stream_code),
  degree_name      VARCHAR(200),
  start_year       INT,
  end_year         INT,
  is_current       BOOLEAN DEFAULT FALSE,
  grade            VARCHAR(30),
  country_iso2     CHAR(2) REFERENCES countries_master(iso2)
);
CREATE INDEX IF NOT EXISTS idx_cedu_candidate ON candidate_education(candidate_id);

-- Candidate Experience
CREATE TABLE IF NOT EXISTS candidate_experience (
  experience_id   BIGSERIAL PRIMARY KEY,
  candidate_id    BIGINT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  company_name    VARCHAR(300) NOT NULL,
  employer_id     BIGINT REFERENCES employers(employer_id),  -- if matched
  job_title       VARCHAR(200) NOT NULL,
  employment_type VARCHAR(30)  REFERENCES employment_types_master(emp_type_code),
  function_code   VARCHAR(30)  REFERENCES job_functions_master(function_code),
  dept_code       VARCHAR(30)  REFERENCES departments_master(dept_code),
  city_id         BIGINT       REFERENCES cities_master(city_id),
  country_iso2    CHAR(2)      REFERENCES countries_master(iso2),
  start_date      DATE,
  end_date        DATE,
  is_current      BOOLEAN DEFAULT FALSE,
  description     TEXT,
  achievements    TEXT
);
CREATE INDEX IF NOT EXISTS idx_cexp_candidate ON candidate_experience(candidate_id);

-- Candidate Certifications
CREATE TABLE IF NOT EXISTS candidate_certifications (
  certification_id  BIGSERIAL PRIMARY KEY,
  candidate_id      BIGINT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  cert_name         VARCHAR(200) NOT NULL,
  cert_type_code    VARCHAR(30)  REFERENCES certification_types_master(cert_type_code),
  issuing_body      VARCHAR(200),
  issued_date       DATE,
  expiry_date       DATE,
  credential_url    VARCHAR(300),
  credential_id     VARCHAR(100)
);

-- Candidate Preferences
CREATE TABLE IF NOT EXISTS candidate_preferences (
  preference_id       BIGSERIAL PRIMARY KEY,
  candidate_id        BIGINT NOT NULL UNIQUE REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  preferred_locations JSONB DEFAULT '[]',  -- array of city_ids
  preferred_functions JSONB DEFAULT '[]',  -- array of function_codes
  preferred_industries JSONB DEFAULT '[]', -- array of industry_codes
  employment_types    JSONB DEFAULT '[]',  -- array of emp_type_codes
  work_modes          JSONB DEFAULT '[]',  -- ON_SITE | REMOTE | HYBRID
  min_salary_lpa      DECIMAL(10,2),
  max_salary_lpa      DECIMAL(10,2),
  notice_period_days  INT,
  willing_to_relocate BOOLEAN DEFAULT FALSE,
  updated_at          TIMESTAMP DEFAULT NOW()
);

-- Candidate Saved Jobs
CREATE TABLE IF NOT EXISTS candidate_saved_jobs (
  saved_job_id   BIGSERIAL PRIMARY KEY,
  candidate_id   BIGINT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  job_id         BIGINT NOT NULL,   -- FK to jobs added below
  saved_at       TIMESTAMP DEFAULT NOW(),
  UNIQUE(candidate_id, job_id)
);

-- Candidate Job Alerts
CREATE TABLE IF NOT EXISTS candidate_job_alerts (
  alert_id        BIGSERIAL PRIMARY KEY,
  candidate_id    BIGINT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  alert_name      VARCHAR(150),
  keywords        VARCHAR(300),
  location_ids    JSONB DEFAULT '[]',
  function_codes  JSONB DEFAULT '[]',
  industry_codes  JSONB DEFAULT '[]',
  employment_types JSONB DEFAULT '[]',
  min_salary_lpa  DECIMAL(10,2),
  frequency       VARCHAR(20) DEFAULT 'DAILY',   -- INSTANT | DAILY | WEEKLY
  is_active       BOOLEAN DEFAULT TRUE,
  last_sent_at    TIMESTAMP,
  created_at      TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_alerts_candidate ON candidate_job_alerts(candidate_id);

-- Parser Results (observability)
CREATE TABLE IF NOT EXISTS parser_results (
  parse_id        BIGSERIAL PRIMARY KEY,
  candidate_id    BIGINT NOT NULL REFERENCES candidates(candidate_id),
  document_id     BIGINT REFERENCES candidate_documents(document_id),
  status          VARCHAR(30) DEFAULT 'PENDING',  -- PENDING | SUCCESS | PARTIAL | FAILED
  confidence_score INT,   -- 0–100
  raw_text_length  INT,
  fields_extracted JSONB DEFAULT '{}',
  fields_skipped   JSONB DEFAULT '[]',
  error_message    TEXT,
  processing_ms    INT,
  created_at       TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_parser_candidate ON parser_results(candidate_id);
CREATE INDEX IF NOT EXISTS idx_parser_status    ON parser_results(status);

-- ── Jobs ──────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS jobs (
  job_id              BIGSERIAL    PRIMARY KEY,
  employer_id         BIGINT       NOT NULL REFERENCES employers(employer_id),
  posted_by           BIGINT       REFERENCES users(id),
  job_title           VARCHAR(200) NOT NULL,
  job_slug            VARCHAR(250) UNIQUE,
  job_description     TEXT,
  function_code       VARCHAR(30)  REFERENCES job_functions_master(function_code),
  dept_code           VARCHAR(30)  REFERENCES departments_master(dept_code),
  industry_code       VARCHAR(10)  REFERENCES industry_master(industry_code),
  employment_type     VARCHAR(30)  REFERENCES employment_types_master(emp_type_code),
  work_mode           VARCHAR(30),  -- ON_SITE | REMOTE | HYBRID
  city_id             BIGINT       REFERENCES cities_master(city_id),
  country_iso2        CHAR(2)      REFERENCES countries_master(iso2),
  min_exp_years       DECIMAL(4,1) DEFAULT 0,
  max_exp_years       DECIMAL(4,1),
  min_salary_lpa      DECIMAL(10,2),
  max_salary_lpa      DECIMAL(10,2),
  salary_currency     CHAR(3)      DEFAULT 'INR',
  is_salary_disclosed BOOLEAN      DEFAULT TRUE,
  min_education       VARCHAR(20)  REFERENCES education_levels_master(record_code),
  openings            INT          DEFAULT 1,
  application_deadline DATE,
  expiry_date         DATE,
  is_featured         BOOLEAN      DEFAULT FALSE,
  is_urgent           BOOLEAN      DEFAULT FALSE,
  workflow_template_id BIGINT,    -- FK to workflow_templates added below
  status              VARCHAR(30)  DEFAULT 'DRAFT',
  -- DRAFT | ACTIVE | PAUSED | CLOSED | EXPIRED | DELETED
  published_at        TIMESTAMP,
  closed_at           TIMESTAMP,
  deleted_at          TIMESTAMP,
  application_count   INT          DEFAULT 0,   -- denormalised counter
  view_count          INT          DEFAULT 0,
  search_vector       TSVECTOR,   -- FTS index
  created_at          TIMESTAMP   DEFAULT NOW(),
  updated_at          TIMESTAMP   DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_employer    ON jobs(employer_id);
CREATE INDEX IF NOT EXISTS idx_jobs_status      ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_city        ON jobs(city_id);
CREATE INDEX IF NOT EXISTS idx_jobs_function    ON jobs(function_code);
CREATE INDEX IF NOT EXISTS idx_jobs_expiry      ON jobs(expiry_date);
CREATE INDEX IF NOT EXISTS idx_jobs_fts         ON jobs USING GIN(search_vector);

-- Job Skills
CREATE TABLE IF NOT EXISTS job_skills (
  id           BIGSERIAL PRIMARY KEY,
  job_id       BIGINT NOT NULL REFERENCES jobs(job_id) ON DELETE CASCADE,
  skill_id     BIGINT NOT NULL REFERENCES skills_master(skill_id),
  is_mandatory BOOLEAN DEFAULT TRUE,
  UNIQUE(job_id, skill_id)
);

-- Job Benefits
CREATE TABLE IF NOT EXISTS job_benefits (
  id           BIGSERIAL PRIMARY KEY,
  job_id       BIGINT NOT NULL REFERENCES jobs(job_id) ON DELETE CASCADE,
  benefit_code VARCHAR(30) NOT NULL REFERENCES benefits_master(benefit_code),
  UNIQUE(job_id, benefit_code)
);

-- Job Screening Questions
CREATE TABLE IF NOT EXISTS job_screening_questions (
  question_id   BIGSERIAL PRIMARY KEY,
  job_id        BIGINT NOT NULL REFERENCES jobs(job_id) ON DELETE CASCADE,
  question_text VARCHAR(500) NOT NULL,
  question_type VARCHAR(30) DEFAULT 'YES_NO',  -- YES_NO | TEXT | NUMERIC | MCQ
  options       JSONB DEFAULT '[]',
  is_knockout   BOOLEAN DEFAULT FALSE,
  knockout_answer VARCHAR(100),
  is_required   BOOLEAN DEFAULT TRUE,
  sort_order    INT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_screening_q_job ON job_screening_questions(job_id);

-- ── ATS Workflow ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workflow_templates (
  workflow_template_id BIGSERIAL PRIMARY KEY,
  employer_id          BIGINT REFERENCES employers(employer_id),  -- NULL = platform default
  template_name        VARCHAR(150) NOT NULL,
  is_default           BOOLEAN DEFAULT FALSE,
  created_by           BIGINT REFERENCES users(id),
  created_at           TIMESTAMP DEFAULT NOW()
);

-- Seed platform default workflow
INSERT INTO workflow_templates (template_name, is_default)
VALUES ('Standard Hiring Workflow', TRUE)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS workflow_stages (
  stage_id             BIGSERIAL PRIMARY KEY,
  workflow_template_id BIGINT NOT NULL REFERENCES workflow_templates(workflow_template_id) ON DELETE CASCADE,
  stage_name           VARCHAR(100) NOT NULL,
  stage_type           VARCHAR(50)  DEFAULT 'CUSTOM',
  -- SOURCED | SCREENED | ASSESSMENT | INTERVIEW | OFFER | HIRED | REJECTED
  sort_order           INT DEFAULT 0,
  sla_hours            INT DEFAULT 72,
  is_terminal          BOOLEAN DEFAULT FALSE,  -- HIRED / REJECTED stages
  created_at           TIMESTAMP DEFAULT NOW()
);

-- Seed default stages
INSERT INTO workflow_stages (workflow_template_id, stage_name, stage_type, sort_order, sla_hours)
SELECT wt.workflow_template_id, s.stage_name, s.stage_type, s.sort_order, s.sla_hours
FROM workflow_templates wt
CROSS JOIN (VALUES
  ('Applied',       'SOURCED',     1,  48),
  ('Screening',     'SCREENED',    2,  72),
  ('Assessment',    'ASSESSMENT',  3,  96),
  ('Interview',     'INTERVIEW',   4,  72),
  ('Offer',         'OFFER',       5,  48),
  ('Hired',         'HIRED',       6,  0),
  ('Rejected',      'REJECTED',    7,  0)
) AS s(stage_name, stage_type, sort_order, sla_hours)
WHERE wt.is_default = TRUE
ON CONFLICT DO NOTHING;

-- ── Applications ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS applications (
  application_id    BIGSERIAL PRIMARY KEY,
  job_id            BIGINT NOT NULL REFERENCES jobs(job_id),
  candidate_id      BIGINT NOT NULL REFERENCES candidates(candidate_id),
  document_id       BIGINT REFERENCES candidate_documents(document_id),
  current_stage_id  BIGINT REFERENCES workflow_stages(stage_id),
  status            VARCHAR(30) DEFAULT 'ACTIVE',
  -- ACTIVE | WITHDRAWN | REJECTED | HIRED | EXPIRED
  source_code       VARCHAR(30) REFERENCES source_types_master(source_code),
  cover_letter      TEXT,
  is_starred        BOOLEAN DEFAULT FALSE,
  recruiter_note    TEXT,
  applied_at        TIMESTAMP DEFAULT NOW(),
  last_stage_moved_at TIMESTAMP,
  deleted_at        TIMESTAMP,
  UNIQUE(job_id, candidate_id)
);

CREATE INDEX IF NOT EXISTS idx_apps_job        ON applications(job_id);
CREATE INDEX IF NOT EXISTS idx_apps_candidate  ON applications(candidate_id);
CREATE INDEX IF NOT EXISTS idx_apps_stage      ON applications(current_stage_id);
CREATE INDEX IF NOT EXISTS idx_apps_status     ON applications(status);

-- Application Screening Answers
CREATE TABLE IF NOT EXISTS application_screening_answers (
  answer_id      BIGSERIAL PRIMARY KEY,
  application_id BIGINT NOT NULL REFERENCES applications(application_id) ON DELETE CASCADE,
  question_id    BIGINT NOT NULL REFERENCES job_screening_questions(question_id),
  answer_text    VARCHAR(1000),
  answered_at    TIMESTAMP DEFAULT NOW()
);

-- Application Stage History (audit trail)
CREATE TABLE IF NOT EXISTS application_stage_history (
  stage_history_id BIGSERIAL PRIMARY KEY,
  application_id   BIGINT NOT NULL REFERENCES applications(application_id) ON DELETE CASCADE,
  from_stage_id    BIGINT REFERENCES workflow_stages(stage_id),
  to_stage_id      BIGINT NOT NULL REFERENCES workflow_stages(stage_id),
  moved_by         BIGINT REFERENCES users(id),
  note             TEXT,
  moved_at         TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stage_history_app ON application_stage_history(application_id);

-- ── Interviews ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS interview_schedule (
  interview_id      BIGSERIAL PRIMARY KEY,
  application_id    BIGINT NOT NULL REFERENCES applications(application_id),
  stage_id          BIGINT REFERENCES workflow_stages(stage_id),
  interview_type    VARCHAR(50) DEFAULT 'VIDEO',  -- VIDEO | PHONE | IN_PERSON | PANEL
  scheduled_at      TIMESTAMP NOT NULL,
  duration_minutes  INT DEFAULT 60,
  meeting_link      VARCHAR(300),
  location          VARCHAR(300),
  interviewer_ids   JSONB DEFAULT '[]',   -- array of user IDs
  calendar_event_id VARCHAR(200),
  feedback_token    VARCHAR(100) UNIQUE,  -- tokenised link for anonymous feedback
  status            VARCHAR(30) DEFAULT 'SCHEDULED',
  -- SCHEDULED | COMPLETED | CANCELLED | RESCHEDULED | NO_SHOW
  candidate_notified BOOLEAN DEFAULT FALSE,
  created_by        BIGINT REFERENCES users(id),
  created_at        TIMESTAMP DEFAULT NOW(),
  updated_at        TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_interview_app ON interview_schedule(application_id);

-- Interview Feedback
CREATE TABLE IF NOT EXISTS interview_feedback (
  feedback_id       BIGSERIAL PRIMARY KEY,
  interview_id      BIGINT NOT NULL REFERENCES interview_schedule(interview_id),
  submitted_by      BIGINT REFERENCES users(id),
  overall_rating    INT CHECK (overall_rating BETWEEN 1 AND 5),
  technical_rating  INT CHECK (technical_rating BETWEEN 1 AND 5),
  communication_rating INT CHECK (communication_rating BETWEEN 1 AND 5),
  recommendation    VARCHAR(30) DEFAULT 'NEUTRAL',
  -- STRONG_YES | YES | NEUTRAL | NO | STRONG_NO
  strengths         TEXT,
  improvements      TEXT,
  notes             TEXT,
  submitted_at      TIMESTAMP DEFAULT NOW()
);

-- ── Offers ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS offers (
  offer_id           BIGSERIAL PRIMARY KEY,
  application_id     BIGINT NOT NULL REFERENCES applications(application_id),
  job_id             BIGINT NOT NULL REFERENCES jobs(job_id),
  candidate_id       BIGINT NOT NULL REFERENCES candidates(candidate_id),
  offer_document_url VARCHAR(300),
  ctc_offered        DECIMAL(10,2),
  joining_date       DATE,
  expiry_date        DATE NOT NULL,
  status             VARCHAR(30) DEFAULT 'PENDING',
  -- PENDING | ACCEPTED | DECLINED | REVOKED | EXPIRED
  candidate_response TEXT,
  responded_at       TIMESTAMP,
  revoked_by         BIGINT REFERENCES users(id),
  revoked_reason     TEXT,
  created_by         BIGINT REFERENCES users(id),
  created_at         TIMESTAMP DEFAULT NOW(),
  updated_at         TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_offers_application ON offers(application_id);
CREATE INDEX IF NOT EXISTS idx_offers_status      ON offers(status);

-- ── Contact Unlock Log ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS contact_unlock_log (
  unlock_id      BIGSERIAL PRIMARY KEY,
  employer_id    BIGINT NOT NULL REFERENCES employers(employer_id),
  unlocked_by    BIGINT NOT NULL REFERENCES users(id),
  candidate_id   BIGINT NOT NULL REFERENCES candidates(candidate_id),
  credits_used   INT DEFAULT 1,
  unlocked_at    TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_unlock_employer   ON contact_unlock_log(employer_id);
CREATE INDEX IF NOT EXISTS idx_unlock_candidate  ON contact_unlock_log(candidate_id);

-- ── Notifications ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  notification_id BIGSERIAL PRIMARY KEY,
  recipient_id    BIGINT NOT NULL REFERENCES users(id),
  type            VARCHAR(50)  NOT NULL,
  -- APPLICATION_RECEIVED | STAGE_UPDATE | QUIZ_INVITE | OFFER_RECEIVED | INTERVIEW_SCHEDULED | SYSTEM
  title           VARCHAR(200) NOT NULL,
  body            TEXT,
  meta            JSONB DEFAULT '{}',   -- contextual data (job_id, application_id etc.)
  channel         VARCHAR(20) DEFAULT 'EMAIL',  -- EMAIL | IN_APP | SMS
  is_read         BOOLEAN DEFAULT FALSE,
  sent_at         TIMESTAMP,
  read_at         TIMESTAMP,
  created_at      TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notif_recipient ON notifications(recipient_id);
CREATE INDEX IF NOT EXISTS idx_notif_unread    ON notifications(recipient_id, is_read);

-- ── Master Import Logs ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS import_logs (
  import_id       BIGSERIAL PRIMARY KEY,
  master_type     VARCHAR(50) NOT NULL,
  file_name       VARCHAR(300),
  total_rows      INT DEFAULT 0,
  success_rows    INT DEFAULT 0,
  error_rows      INT DEFAULT 0,
  status          VARCHAR(30) DEFAULT 'PENDING',
  -- PENDING | PREVIEW | COMMITTED | ROLLED_BACK | FAILED
  committed_by    BIGINT REFERENCES users(id),
  committed_at    TIMESTAMP,
  created_at      TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS import_log_errors (
  error_id   BIGSERIAL PRIMARY KEY,
  import_id  BIGINT NOT NULL REFERENCES import_logs(import_id) ON DELETE CASCADE,
  row_number INT,
  field_name VARCHAR(100),
  raw_value  TEXT,
  error_msg  TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── Audit Logs ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id     BIGSERIAL PRIMARY KEY,
  actor_id     BIGINT REFERENCES users(id),
  action       VARCHAR(100) NOT NULL,
  entity_type  VARCHAR(80),
  entity_id    BIGINT,
  old_value    JSONB,
  new_value    JSONB,
  ip_address   VARCHAR(45),
  user_agent   VARCHAR(300),
  created_at   TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_actor  ON audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_date   ON audit_logs(created_at DESC);

-- ── Add deferred FKs now that all tables exist ────────────────────────────────
-- Use DO blocks so re-running is safe (duplicate_object is silently ignored)

DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT fk_users_employer
    FOREIGN KEY (employer_id) REFERENCES employers(employer_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE employers ADD CONSTRAINT fk_employers_plan
    FOREIGN KEY (subscription_plan_id) REFERENCES subscription_plans(plan_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE jobs ADD CONSTRAINT fk_jobs_workflow
    FOREIGN KEY (workflow_template_id) REFERENCES workflow_templates(workflow_template_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE candidate_saved_jobs ADD CONSTRAINT fk_saved_job
    FOREIGN KEY (job_id) REFERENCES jobs(job_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE job_quiz_mapping ADD CONSTRAINT fk_jqm_job
    FOREIGN KEY (job_id) REFERENCES jobs(job_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE job_quiz_mapping ADD CONSTRAINT fk_jqm_stage
    FOREIGN KEY (stage_id) REFERENCES workflow_stages(stage_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE attempts ADD CONSTRAINT fk_attempts_application
    FOREIGN KEY (application_id) REFERENCES applications(application_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- FTS trigger to keep search_vector in sync
CREATE OR REPLACE FUNCTION jobs_search_vector_update() RETURNS trigger AS $$
BEGIN
  NEW.search_vector := to_tsvector('english',
    COALESCE(NEW.job_title, '') || ' ' ||
    COALESCE(NEW.job_description, '')
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_jobs_fts ON jobs;
CREATE TRIGGER trg_jobs_fts
  BEFORE INSERT OR UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION jobs_search_vector_update();

-- ── Consent Logs (GDPR / privacy) ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS consent_logs (
  consent_id     BIGSERIAL PRIMARY KEY,
  user_id        BIGINT NOT NULL REFERENCES users(id),
  consent_type   VARCHAR(80) NOT NULL,  -- DATA_PROCESSING | MARKETING | COOKIE
  granted        BOOLEAN NOT NULL,
  ip_address     VARCHAR(45),
  user_agent     VARCHAR(300),
  created_at     TIMESTAMP DEFAULT NOW()
);
