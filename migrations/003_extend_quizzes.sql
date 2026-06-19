-- Migration 003: Extend quizzes, questions, and attempts tables
-- All changes are additive (ADD COLUMN IF NOT EXISTS) — zero regressions

-- ── 1. Extend quizzes ────────────────────────────────────────────────────────
ALTER TABLE quizzes
  ADD COLUMN IF NOT EXISTS employer_id          BIGINT,           -- NULL = platform library; SET = employer-private
  ADD COLUMN IF NOT EXISTS skill_tags           JSONB   DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS job_function_codes   JSONB   DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS attempt_limit        INT     DEFAULT 1,
  ADD COLUMN IF NOT EXISTS randomize_questions  BOOLEAN DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_answers_after   BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS visibility           VARCHAR(30) DEFAULT 'EMPLOYER_ONLY',
  -- ENUM: PUBLIC | EMPLOYER_ONLY | JOB_SPECIFIC
  ADD COLUMN IF NOT EXISTS status               VARCHAR(30) DEFAULT 'ACTIVE',
  -- ENUM: DRAFT | ACTIVE | ARCHIVED
  ADD COLUMN IF NOT EXISTS created_by           INT,
  ADD COLUMN IF NOT EXISTS updated_at           TIMESTAMP DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_quizzes_employer_id ON quizzes(employer_id);
CREATE INDEX IF NOT EXISTS idx_quizzes_status      ON quizzes(status);
CREATE INDEX IF NOT EXISTS idx_quizzes_visibility  ON quizzes(visibility);

-- ── 2. Extend questions ──────────────────────────────────────────────────────
ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS question_type    VARCHAR(30) DEFAULT 'MCQ_SINGLE',
  -- ENUM: MCQ_SINGLE | MCQ_MULTI | TRUE_FALSE | SHORT_TEXT
  ADD COLUMN IF NOT EXISTS skill_id         BIGINT,   -- FK to skills_master added later
  ADD COLUMN IF NOT EXISTS difficulty_level VARCHAR(30),
  -- BEGINNER | INTERMEDIATE | ADVANCED | EXPERT
  ADD COLUMN IF NOT EXISTS score_weight     DECIMAL(5,2) DEFAULT 1.00,
  ADD COLUMN IF NOT EXISTS time_limit_seconds INT,
  ADD COLUMN IF NOT EXISTS active_flag      BOOLEAN DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_questions_skill_id ON questions(skill_id);
CREATE INDEX IF NOT EXISTS idx_questions_type     ON questions(question_type);

-- ── 3. Extend attempts ───────────────────────────────────────────────────────
ALTER TABLE attempts
  ADD COLUMN IF NOT EXISTS status          VARCHAR(30) DEFAULT 'COMPLETED',
  -- ENUM: INVITED | IN_PROGRESS | COMPLETED | EXPIRED | ABANDONED
  ADD COLUMN IF NOT EXISTS application_id  BIGINT,   -- FK to applications added later
  ADD COLUMN IF NOT EXISTS started_at      TIMESTAMP,
  ADD COLUMN IF NOT EXISTS deadline_at     TIMESTAMP,
  ADD COLUMN IF NOT EXISTS time_taken_seconds INT,
  ADD COLUMN IF NOT EXISTS ip_address      VARCHAR(45),
  ADD COLUMN IF NOT EXISTS tab_switch_count INT DEFAULT 0;

-- Backfill: all existing attempts are already completed
UPDATE attempts SET status = 'COMPLETED' WHERE status IS NULL;

CREATE INDEX IF NOT EXISTS idx_attempts_status         ON attempts(status);
CREATE INDEX IF NOT EXISTS idx_attempts_application_id ON attempts(application_id);
CREATE INDEX IF NOT EXISTS idx_attempts_deadline_at    ON attempts(deadline_at);
