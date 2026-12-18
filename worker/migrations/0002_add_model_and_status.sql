-- Migration: Track model used and delivery status (ok | error) on chat_logs
ALTER TABLE chat_logs ADD COLUMN model TEXT;
ALTER TABLE chat_logs ADD COLUMN status TEXT;

UPDATE chat_logs
SET status = 'ok'
WHERE status IS NULL;
