-- Migration 011: Candidate subscription tiers for quiz access
-- FREE: 3 SKILL_VALIDATION quizzes/month
-- BASIC: 15/month @ ₹199
-- PREMIUM: unlimited @ ₹499

-- ── 1. candidate_plans ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS candidate_plans (
  plan_code         VARCHAR(20)  PRIMARY KEY,   -- FREE | BASIC | PREMIUM
  plan_name         VARCHAR(100) NOT NULL,
  quiz_limit        INT          NOT NULL DEFAULT 3,  -- -1 = unlimited
  price_inr         DECIMAL(10,2) DEFAULT 0,
  features          JSONB        DEFAULT '[]',        -- marketing bullet-points
  is_active         BOOLEAN      DEFAULT TRUE,
  created_at        TIMESTAMPTZ  DEFAULT NOW()
);

-- Seed plans (idempotent)
INSERT INTO candidate_plans (plan_code, plan_name, quiz_limit, price_inr, features) VALUES
  ('FREE',    'Free',    3,  0.00,   '["3 skill quizzes per month","Score & skill breakdown","Basic profile badge"]'),
  ('BASIC',   'Basic',   15, 199.00, '["15 skill quizzes per month","Full Q&A review after quiz","Employer-visible skill report","Profile priority boost"]'),
  ('PREMIUM', 'Premium', -1, 499.00, '["Unlimited skill quizzes","Full Q&A review after quiz","Employer-visible skill report","Priority profile placement","Downloadable skill certificate"]')
ON CONFLICT (plan_code) DO UPDATE
  SET plan_name = EXCLUDED.plan_name,
      quiz_limit = EXCLUDED.quiz_limit,
      price_inr  = EXCLUDED.price_inr,
      features   = EXCLUDED.features;

-- ── 2. candidate_subscriptions ───────────────────────────────────────────────
-- One active row per candidate; updated in-place each billing period.
CREATE TABLE IF NOT EXISTS candidate_subscriptions (
  id                    BIGSERIAL    PRIMARY KEY,
  candidate_id          BIGINT       NOT NULL UNIQUE REFERENCES candidates(candidate_id) ON DELETE CASCADE,
  plan_code             VARCHAR(20)  NOT NULL DEFAULT 'FREE' REFERENCES candidate_plans(plan_code),
  quiz_attempts_used    INT          NOT NULL DEFAULT 0,   -- reset each period
  period_start          TIMESTAMPTZ  NOT NULL DEFAULT date_trunc('month', NOW()),
  period_end            TIMESTAMPTZ  NOT NULL DEFAULT (date_trunc('month', NOW()) + INTERVAL '1 month'),
  status                VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE',
  -- ACTIVE | EXPIRED | CANCELLED | PAST_DUE
  payment_ref           VARCHAR(200),   -- payment gateway reference
  auto_renew            BOOLEAN      DEFAULT TRUE,
  created_at            TIMESTAMPTZ  DEFAULT NOW(),
  updated_at            TIMESTAMPTZ  DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cand_subs_plan    ON candidate_subscriptions(plan_code);
CREATE INDEX IF NOT EXISTS idx_cand_subs_status  ON candidate_subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_cand_subs_period  ON candidate_subscriptions(period_end);

-- ── 3. Ensure every existing candidate gets a FREE subscription row ──────────
INSERT INTO candidate_subscriptions (candidate_id, plan_code, quiz_attempts_used, period_start, period_end, status)
SELECT
  c.candidate_id,
  'FREE',
  0,
  date_trunc('month', NOW()),
  date_trunc('month', NOW()) + INTERVAL '1 month',
  'ACTIVE'
FROM candidates c
WHERE NOT EXISTS (
  SELECT 1 FROM candidate_subscriptions cs WHERE cs.candidate_id = c.candidate_id
);
