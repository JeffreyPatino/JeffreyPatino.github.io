-- Migration: Add session grouping and weekly report watermark tracking to chat_logs
CREATE TABLE IF NOT EXISTS chat_logs (
    id INTEGER PRIMARY KEY,
    timestamp TEXT,
    user_input TEXT,
    llm_response TEXT
);

ALTER TABLE chat_logs ADD COLUMN session_id TEXT;
ALTER TABLE chat_logs ADD COLUMN reported_at TEXT;

-- Mark pre-existing historical rows so the initial weekly digest only includes new messages
UPDATE chat_logs
SET reported_at = 'legacy_backfill'
WHERE reported_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_chat_logs_reported_at
ON chat_logs (reported_at, timestamp);

CREATE INDEX IF NOT EXISTS idx_chat_logs_session_id
ON chat_logs (session_id);
