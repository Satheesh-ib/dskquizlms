-- Migration 008: Application notes (internal recruiter/hiring notes per application)

CREATE TABLE IF NOT EXISTS application_notes (
  note_id        BIGSERIAL    PRIMARY KEY,
  application_id BIGINT       NOT NULL REFERENCES applications(application_id) ON DELETE CASCADE,
  author_id      BIGINT       NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage_id       BIGINT       REFERENCES workflow_stages(stage_id) ON DELETE SET NULL,
  note_text      TEXT         NOT NULL,
  is_pinned      BOOLEAN      DEFAULT FALSE,
  deleted_at     TIMESTAMP,                    -- soft delete
  created_at     TIMESTAMP    DEFAULT NOW(),
  updated_at     TIMESTAMP    DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_appnotes_application_id ON application_notes(application_id);
CREATE INDEX IF NOT EXISTS idx_appnotes_author_id      ON application_notes(author_id);
