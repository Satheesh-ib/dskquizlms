-- Migration 004: New quiz-related tables
-- quiz_attempt_answers — critical gap fix (per-question answer persistence)
-- job_quiz_mapping     — links quizzes to job postings for ATS integration
-- skills_master        — shared skill taxonomy (quiz tags + job requirements)

-- ── 1. Skills Master ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS skills_master (
  skill_id        BIGSERIAL PRIMARY KEY,
  skill_name      VARCHAR(150) NOT NULL,
  skill_category  VARCHAR(100) NOT NULL DEFAULT 'General',
  parent_skill_id BIGINT REFERENCES skills_master(skill_id),
  aliases         JSONB DEFAULT '[]',
  status          VARCHAR(30)  DEFAULT 'active',
  created_at      TIMESTAMP    DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uidx_skills_name ON skills_master(LOWER(skill_name));
CREATE INDEX IF NOT EXISTS idx_skills_category      ON skills_master(skill_category);

-- ── 2. Quiz Attempt Answers ──────────────────────────────────────────────────
-- Stores each question's answer within an attempt (replaces in-memory review)
CREATE TABLE IF NOT EXISTS quiz_attempt_answers (
  id                  BIGSERIAL PRIMARY KEY,
  attempt_id          BIGINT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id         BIGINT NOT NULL REFERENCES questions(id),
  selected_option_id  BIGINT REFERENCES options(id),   -- MCQ_SINGLE
  selected_options    JSONB,                             -- MCQ_MULTI: array of option IDs
  text_answer         TEXT,                              -- SHORT_TEXT responses
  is_correct          BOOLEAN,                           -- NULL for manual-review types
  score_earned        DECIMAL(5,2) DEFAULT 0,
  time_taken_seconds  INT,
  answered_at         TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_qaa_attempt_id  ON quiz_attempt_answers(attempt_id);
CREATE INDEX IF NOT EXISTS idx_qaa_question_id ON quiz_attempt_answers(question_id);

-- ── 3. Job Quiz Mapping ──────────────────────────────────────────────────────
-- Links a quiz to a job at a specific ATS stage with assignment rules
CREATE TABLE IF NOT EXISTS job_quiz_mapping (
  id                    BIGSERIAL PRIMARY KEY,
  job_id                BIGINT NOT NULL,               -- FK to jobs added in migration 006
  quiz_id               BIGINT NOT NULL REFERENCES quizzes(id),
  stage_id              BIGINT,                         -- FK to workflow_stages added in migration 006
  auto_assign_flag      BOOLEAN DEFAULT FALSE,          -- auto-invite when candidate enters stage
  passing_required_flag BOOLEAN DEFAULT FALSE,          -- blocks stage advancement if not passed
  deadline_hours        INT     DEFAULT 72,
  created_by            INT REFERENCES users(id),
  created_at            TIMESTAMP DEFAULT NOW(),
  UNIQUE(job_id, quiz_id)
);

CREATE INDEX IF NOT EXISTS idx_jqm_job_id  ON job_quiz_mapping(job_id);
CREATE INDEX IF NOT EXISTS idx_jqm_quiz_id ON job_quiz_mapping(quiz_id);
