-- Migration 010: Quiz assessment-mode schema extensions
-- Adds assessment_type + access_tier to quizzes, candidate_id to attempts,
-- skill tracking columns to candidate_skills, skill_mastery_history table,
-- and vw_skill_scores view for per-skill scoring aggregation.

-- ── 1. Extend quizzes ────────────────────────────────────────────────────────
-- assessment_type: LEARNING (LMS) | SKILL_VALIDATION (self-assessment) | SCREENING (employer-triggered)
ALTER TABLE quizzes
  ADD COLUMN IF NOT EXISTS assessment_type  VARCHAR(30) DEFAULT 'LEARNING',
  ADD COLUMN IF NOT EXISTS access_tier      VARCHAR(20) DEFAULT 'FREE';
  -- access_tier: FREE | BASIC | PREMIUM (candidate subscription gating)

CREATE INDEX IF NOT EXISTS idx_quizzes_assessment_type ON quizzes(assessment_type);
CREATE INDEX IF NOT EXISTS idx_quizzes_access_tier     ON quizzes(access_tier);

-- ── 2. Extend attempts ───────────────────────────────────────────────────────
-- candidate_id links to the candidates table (separate from users.id)
ALTER TABLE attempts
  ADD COLUMN IF NOT EXISTS candidate_id    BIGINT REFERENCES candidates(candidate_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_by      BIGINT REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_attempts_candidate_id ON attempts(candidate_id);

-- ── 3. Extend candidate_skills ───────────────────────────────────────────────
-- Track which quiz attempt last verified this skill and what score was achieved
ALTER TABLE candidate_skills
  ADD COLUMN IF NOT EXISTS verified_by_attempt_id BIGINT REFERENCES attempts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS quiz_score_percent      INT,
  ADD COLUMN IF NOT EXISTS last_assessed_at        TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_cskills_attempt_id ON candidate_skills(verified_by_attempt_id);

-- ── 4. skill_mastery_history ─────────────────────────────────────────────────
-- Audit trail: every time a candidate's proficiency changes via a quiz attempt
CREATE TABLE IF NOT EXISTS skill_mastery_history (
  id                  BIGSERIAL    PRIMARY KEY,
  candidate_id        BIGINT       NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  skill_id            BIGINT       NOT NULL REFERENCES skills_master(skill_id)  ON DELETE CASCADE,
  attempt_id          BIGINT       REFERENCES attempts(id) ON DELETE SET NULL,
  quiz_id             BIGINT       REFERENCES quizzes(id)  ON DELETE SET NULL,
  prev_proficiency    VARCHAR(30),               -- BEGINNER | INTERMEDIATE | ADVANCED | EXPERT
  new_proficiency     VARCHAR(30)  NOT NULL,
  score_percent       INT          NOT NULL,      -- quiz score that drove this change
  questions_attempted INT          DEFAULT 0,
  questions_correct   INT          DEFAULT 0,
  recorded_at         TIMESTAMPTZ  DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_smh_candidate_id ON skill_mastery_history(candidate_id);
CREATE INDEX IF NOT EXISTS idx_smh_skill_id     ON skill_mastery_history(skill_id);
CREATE INDEX IF NOT EXISTS idx_smh_attempt_id   ON skill_mastery_history(attempt_id);
CREATE INDEX IF NOT EXISTS idx_smh_recorded_at  ON skill_mastery_history(recorded_at DESC);

-- ── 5. vw_skill_scores — per-attempt, per-skill scoring breakdown ─────────────
-- Used by getMySkillScores and employer assessment panel
DROP VIEW IF EXISTS vw_skill_scores;
CREATE VIEW vw_skill_scores AS
SELECT
  att.id                AS attempt_id,
  att.user_id,
  att.candidate_id,
  att.quiz_id,
  q_row.assessment_type,
  sm.skill_id,
  sm.skill_name,
  sm.skill_category,
  COUNT(qaa.id)::INT                                        AS questions_attempted,
  SUM(CASE WHEN qaa.is_correct THEN 1 ELSE 0 END)::INT     AS questions_correct,
  ROUND(
    SUM(CASE WHEN qaa.is_correct THEN 1 ELSE 0 END)::NUMERIC
    / NULLIF(COUNT(qaa.id), 0) * 100
  )::INT                                                    AS skill_score_percent,
  CASE
    WHEN ROUND(SUM(CASE WHEN qaa.is_correct THEN 1 ELSE 0 END)::NUMERIC / NULLIF(COUNT(qaa.id), 0) * 100) >= 85
         THEN 'EXPERT'
    WHEN ROUND(SUM(CASE WHEN qaa.is_correct THEN 1 ELSE 0 END)::NUMERIC / NULLIF(COUNT(qaa.id), 0) * 100) >= 70
         THEN 'ADVANCED'
    WHEN ROUND(SUM(CASE WHEN qaa.is_correct THEN 1 ELSE 0 END)::NUMERIC / NULLIF(COUNT(qaa.id), 0) * 100) >= 50
         THEN 'INTERMEDIATE'
    ELSE 'BEGINNER'
  END                                                       AS proficiency_level,
  att.submitted_at
FROM quiz_attempt_answers qaa
JOIN attempts    att   ON att.id   = qaa.attempt_id
JOIN questions   ques  ON ques.id  = qaa.question_id
JOIN quizzes     q_row ON q_row.id = att.quiz_id
JOIN skills_master sm  ON sm.skill_id = ques.skill_id
WHERE att.status = 'COMPLETED'
  AND ques.skill_id IS NOT NULL
GROUP BY
  att.id, att.user_id, att.candidate_id, att.quiz_id,
  q_row.assessment_type, sm.skill_id, sm.skill_name, sm.skill_category,
  att.submitted_at;

COMMENT ON VIEW vw_skill_scores IS
  'Per-attempt, per-skill breakdown used by candidate skill profile and employer assessment panel.';
