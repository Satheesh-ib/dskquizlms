-- Migration 009: Per-application recruiter↔candidate message threads

CREATE TABLE IF NOT EXISTS application_messages (
  message_id     BIGSERIAL    PRIMARY KEY,
  application_id BIGINT       NOT NULL REFERENCES applications(application_id) ON DELETE CASCADE,
  sender_id      BIGINT       NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_role    VARCHAR(30)  NOT NULL,   -- CANDIDATE | EMPLOYER_ADMIN | RECRUITER | HIRING_MANAGER
  body           TEXT         NOT NULL,
  read_at        TIMESTAMPTZ,             -- NULL = unread by the other party
  created_at     TIMESTAMPTZ  DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_appmsg_application ON application_messages(application_id);
CREATE INDEX IF NOT EXISTS idx_appmsg_sender      ON application_messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_appmsg_unread      ON application_messages(application_id, read_at) WHERE read_at IS NULL;
