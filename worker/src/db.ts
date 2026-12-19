export type ChatTurnStatus = "ok" | "error";

export interface ChatLogRow {
  id: number;
  timestamp: string;
  user_input: string;
  llm_response: string;
  session_id: string | null;
  model: string | null;
  status: string | null;
}

export interface LogChatTurnParams {
  sessionId: string;
  userInput: string;
  llmResponse: string;
  model?: string | null;
  status?: ChatTurnStatus;
}

export const RESUME_DATA_CONFIG_KEY = "resume_data";
export const PUBLIC_HIGHLIGHTS_CONFIG_KEY = "public_highlights";
const MARK_REPORTED_BATCH_SIZE = 50;

function isDuplicateColumnError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.toLowerCase().includes("duplicate column name");
}

async function addColumnIfMissing(
  db: D1Database,
  tableSql: string,
  columnName: string,
  columnType: string,
): Promise<boolean> {
  if (tableSql.includes(columnName)) {
    return false;
  }
  try {
    await db
      .prepare(`ALTER TABLE chat_logs ADD COLUMN ${columnName} ${columnType}`)
      .run();
    return true;
  } catch (error) {
    if (!isDuplicateColumnError(error)) {
      throw error;
    }
    return false;
  }
}

export async function ensureChatLogsSchema(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS chat_logs (
        id INTEGER PRIMARY KEY,
        timestamp TEXT,
        user_input TEXT,
        llm_response TEXT,
        session_id TEXT,
        reported_at TEXT,
        model TEXT,
        status TEXT
      )`,
    )
    .run();

  const schemaRow = await db
    .prepare(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chat_logs'`,
    )
    .first<{ sql: string | null }>();

  const tableSql = schemaRow?.sql ?? "";

  await addColumnIfMissing(db, tableSql, "session_id", "TEXT");

  const addedReportedAt = await addColumnIfMissing(
    db,
    tableSql,
    "reported_at",
    "TEXT",
  );
  if (addedReportedAt) {
    await db
      .prepare(
        `UPDATE chat_logs SET reported_at = 'legacy_backfill' WHERE reported_at IS NULL`,
      )
      .run();
  }

  await addColumnIfMissing(db, tableSql, "model", "TEXT");

  const addedStatus = await addColumnIfMissing(db, tableSql, "status", "TEXT");
  if (addedStatus) {
    await db
      .prepare(`UPDATE chat_logs SET status = 'ok' WHERE status IS NULL`)
      .run();
  }

  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_chat_logs_reported_at ON chat_logs (reported_at, timestamp)`,
    )
    .run();

  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_chat_logs_session_id ON chat_logs (session_id)`,
    )
    .run();
}

export async function ensureBotConfigSchema(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS bot_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    )
    .run();
}

export async function getBotConfigValue(
  db: D1Database,
  key: string,
): Promise<string | null> {
  await ensureBotConfigSchema(db);
  const row = await db
    .prepare(`SELECT value FROM bot_config WHERE key = ?1`)
    .bind(key)
    .first<{ value: string | null }>();

  const trimmed = typeof row?.value === "string" ? row.value.trim() : "";
  return trimmed.length > 0 ? trimmed : null;
}

export async function logChatTurn(
  db: D1Database,
  params: LogChatTurnParams,
): Promise<void> {
  await ensureChatLogsSchema(db);
  const timestamp = new Date().toISOString();
  const status: ChatTurnStatus = params.status ?? "ok";
  const model = params.model ?? null;

  await db
    .prepare(
      `INSERT INTO chat_logs (timestamp, user_input, llm_response, session_id, reported_at, model, status)
       VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6)`,
    )
    .bind(
      timestamp,
      params.userInput,
      params.llmResponse,
      params.sessionId,
      model,
      status,
    )
    .run();
}

export async function getUnreportedChatLogs(db: D1Database): Promise<ChatLogRow[]> {
  await ensureChatLogsSchema(db);

  const result = await db
    .prepare(
      `SELECT id, timestamp, user_input, llm_response, session_id, model, status
       FROM chat_logs
       WHERE reported_at IS NULL
       ORDER BY timestamp ASC, id ASC`,
    )
    .all<ChatLogRow>();

  return result.results ?? [];
}

export async function markChatLogsReported(
  db: D1Database,
  ids: number[],
  reportedAt: string,
): Promise<void> {
  if (ids.length === 0) {
    return;
  }

  for (let i = 0; i < ids.length; i += MARK_REPORTED_BATCH_SIZE) {
    const batch = ids.slice(i, i + MARK_REPORTED_BATCH_SIZE);
    const placeholders = batch.map((_, idx) => `?${idx + 2}`).join(", ");
    await db
      .prepare(`UPDATE chat_logs SET reported_at = ?1 WHERE id IN (${placeholders})`)
      .bind(reportedAt, ...batch)
      .run();
  }
}
