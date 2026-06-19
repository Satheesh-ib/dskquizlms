-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 019 — Offer letter PDF enhancements
--
-- Adds fields needed to generate branded offer letter PDFs:
--   • offer_letter_template  — which PDF template to render
--   • hr_signatory_name/title — who signs the letter
--   • salary_breakdown        — optional CTC component JSON
--   • offer_notes             — custom paragraph inserted into the letter
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE offers
  ADD COLUMN IF NOT EXISTS offer_letter_template  VARCHAR(20)   DEFAULT 'classic',
  ADD COLUMN IF NOT EXISTS hr_signatory_name      VARCHAR(120),
  ADD COLUMN IF NOT EXISTS hr_signatory_title     VARCHAR(120),
  ADD COLUMN IF NOT EXISTS salary_breakdown       JSONB,
  ADD COLUMN IF NOT EXISTS offer_notes            TEXT;

COMMENT ON COLUMN offers.offer_letter_template IS 'classic | modern | minimal';
COMMENT ON COLUMN offers.salary_breakdown       IS
  'e.g. {"basic":300000,"hra":120000,"transport":24000,"special":156000,"pf":43200}';
