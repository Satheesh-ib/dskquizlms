-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 017 — Custom workflow stage enhancements
--
-- Adds fields needed for employer-editable workflow templates:
--   • description  — optional notes on the template
--   • updated_at   — for audit / cache-busting
--   • color        — hex colour shown in the Kanban & stage pills
--   • description  — per-stage guidance text shown to recruiters
-- ─────────────────────────────────────────────────────────────────────────────

-- workflow_templates
ALTER TABLE workflow_templates
  ADD COLUMN IF NOT EXISTS description VARCHAR(300),
  ADD COLUMN IF NOT EXISTS updated_at  TIMESTAMP DEFAULT NOW();

-- workflow_stages
ALTER TABLE workflow_stages
  ADD COLUMN IF NOT EXISTS color       CHAR(7)    DEFAULT '#6366f1',
  ADD COLUMN IF NOT EXISTS description VARCHAR(200),
  ADD COLUMN IF NOT EXISTS updated_at  TIMESTAMP  DEFAULT NOW();

-- Back-fill default colours for existing stages (type-based palette)
UPDATE workflow_stages SET color =
  CASE stage_type
    WHEN 'SOURCED'    THEN '#64748b'
    WHEN 'SCREENED'   THEN '#3b82f6'
    WHEN 'ASSESSMENT' THEN '#8b5cf6'
    WHEN 'INTERVIEW'  THEN '#f59e0b'
    WHEN 'OFFER'      THEN '#10b981'
    WHEN 'HIRED'      THEN '#22c55e'
    WHEN 'REJECTED'   THEN '#ef4444'
    ELSE '#6366f1'
  END
WHERE color = '#6366f1' OR color IS NULL;

-- Mark terminal stages that weren't flagged
UPDATE workflow_stages SET is_terminal = TRUE
WHERE stage_type IN ('HIRED', 'REJECTED') AND is_terminal = FALSE;

-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_workflow_templates_employer ON workflow_templates(employer_id);
CREATE INDEX IF NOT EXISTS idx_workflow_stages_template    ON workflow_stages(workflow_template_id, sort_order);
