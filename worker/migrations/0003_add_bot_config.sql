-- Migration: Store externalized chatbot knowledge/config (e.g., resume_data) outside Git
CREATE TABLE IF NOT EXISTS bot_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
