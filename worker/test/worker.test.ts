import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import {
  GEMINI_MODEL_CHAIN,
  handleChatSubmission,
  normalizeConversation,
  UPSTREAM_UNAVAILABLE_MESSAGE,
  WORKERS_AI_DISPLAY_NAME,
  WORKERS_AI_MODEL,
} from "../src/chat";
import { isAllowedOrigin } from "../src/cors";
import { ChatLogRow } from "../src/db";
import { handleEmailSubmission, sanitizeHeaderValue } from "../src/email";
import { stripHtmlToText } from "../src/prompt";
import {
  buildWeeklyReportEmail,
  formatMarkdownToEmailHtml,
  groupChatLogsBySession,
  runWeeklyChatReport,
} from "../src/report";

function createMockDb(
  initialRows: ChatLogRow[] = [],
  configMap: Record<string, string> = {},
) {
  const rows = initialRows.map((r) => ({
    ...r,
    reported_at: null as string | null,
  }));
  const markedUpdates: Array<{ reportedAt: string; ids: number[] }> = [];
  const inserted: Array<unknown[]> = [];

  const db = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          bound = args;
          return stmt;
        },
        async first<T>() {
          if (sql.includes("sqlite_master")) {
            return {
              sql: "CREATE TABLE chat_logs (id INTEGER PRIMARY KEY, timestamp TEXT, user_input TEXT, llm_response TEXT, session_id TEXT, reported_at TEXT, model TEXT, status TEXT)",
            } as T;
          }
          if (sql.includes("FROM bot_config")) {
            const key = String(bound[0] ?? "");
            if (key in configMap) {
              return { value: configMap[key] } as T;
            }
            return null;
          }
          return null;
        },
        async all<T>() {
          if (sql.includes("WHERE reported_at IS NULL")) {
            const unreported = rows
              .filter((r) => r.reported_at === null)
              .map(({ reported_at: _r, ...rest }) => rest);
            return { results: unreported as T[] };
          }
          return { results: [] as T[] };
        },
        async run() {
          if (sql.startsWith("INSERT INTO chat_logs")) {
            inserted.push(bound);
          } else if (sql.startsWith("UPDATE chat_logs SET reported_at")) {
            const [reportedAt, ...ids] = bound as [string, ...number[]];
            markedUpdates.push({ reportedAt, ids });
            for (const row of rows) {
              if (ids.includes(row.id)) {
                row.reported_at = reportedAt;
              }
            }
          }
          return { success: true };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;

  return { db, rows, markedUpdates, inserted };
}

describe("normalizeConversation", () => {
  it("supports legacy single-turn prompt payloads", () => {
    const result = normalizeConversation({ prompt: "What does Jeffrey do?" });
    expect(result).not.toBeNull();
    expect(result?.contents).toEqual([
      { role: "user", parts: [{ text: "What does Jeffrey do?" }] },
    ]);
    expect(result?.latestUserMessage).toBe("What does Jeffrey do?");
    expect(result?.sessionId).toMatch(/^[a-zA-Z0-9_-]+$/);
  });

  it("normalizes multi-turn assistant/user history and strips leading model greeting", () => {
    const result = normalizeConversation({
      sessionId: "sess_123",
      messages: [
        { role: "assistant", content: "Hi! Ask me anything." },
        { role: "user", content: "Where does Jeffrey work?" },
        { role: "assistant", content: "He works at Optum." },
        { role: "user", content: "What did he build there?" },
      ],
    });

    expect(result).toEqual({
      sessionId: "sess_123",
      latestUserMessage: "What did he build there?",
      contents: [
        { role: "user", parts: [{ text: "Where does Jeffrey work?" }] },
        { role: "model", parts: [{ text: "He works at Optum." }] },
        { role: "user", parts: [{ text: "What did he build there?" }] },
      ],
    });
  });

  it("merges consecutive same-role messages cleanly", () => {
    const result = normalizeConversation({
      messages: [
        { role: "user", content: "First part" },
        { role: "user", content: "Second part" },
      ],
    });

    expect(result?.contents).toEqual([
      { role: "user", parts: [{ text: "First part\n\nSecond part" }] },
    ]);
  });

  it("rejects conversations that do not end with a user turn", () => {
    const result = normalizeConversation({
      messages: [
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Hi there!" },
      ],
    });
    expect(result).toBeNull();
  });
});

describe("stripHtmlToText", () => {
  it("strips scripts, styles, svgs, comments, and preserves readable text", () => {
    const html = `
      <!doctype html>
      <html>
        <head><style>.a { color: red; }</style></head>
        <body>
          <!-- comment -->
          <svg><path d="M0 0 L10 10"/></svg>
          <h1>Jeffrey Patino</h1>
          <p>Senior Software Engineer &amp; Builder</p>
          <script>console.log("ignore");</script>
        </body>
      </html>
    `;
    const text = stripHtmlToText(html);
    expect(text).toContain("Jeffrey Patino");
    expect(text).toContain("Senior Software Engineer & Builder");
    expect(text).not.toContain("console.log");
    expect(text).not.toContain("M0 0");
  });
});

describe("handleChatSubmission", () => {
  it("sends systemInstruction (with externalized D1 resume_data and public_highlights) and multi-turn contents to Gemini and logs asynchronously", async () => {
    const { db, inserted } = createMockDb([], {
      resume_data: "Sample externalized resume fixture for testing.",
      public_highlights: "Sample approved coursework and project highlights fixture.",
    });
    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitUntilPromises.push(promise);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    let capturedGeminiBody: Record<string, unknown> | undefined;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("jeffreypatino.github.io")) {
        return new Response("<html><body><h1>Portfolio</h1><p>Tab Splitter</p></body></html>", {
          status: 200,
        });
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        capturedGeminiBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: "He built Tab Splitter and leads delivery at Optum." }],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const env = {
      CHAT_DB: db,
      GEMINI_API_KEY: "test-key",
      RESEND_API_KEY: "resend-key",
      EMAIL_RECEIVER: "sender@example.com",
      EMAIL_TO: "to@example.com",
    } as Env;

    const req = new Request("https://personal-website.jeffreypatino.workers.dev/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "conv_abc",
        messages: [
          { role: "user", content: "Tell me about Jeffrey" },
          { role: "assistant", content: "He is a Senior Software Engineer at Optum." },
          { role: "user", content: "What side projects has he built?" },
        ],
      }),
    });

    const res = await handleChatSubmission(req, env, ctx, mockFetch as unknown as typeof fetch);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      response: string;
      sessionId: string;
      model: string;
      modelId: string;
    };
    expect(json.response).toBe("He built Tab Splitter and leads delivery at Optum.");
    expect(json.sessionId).toBe("conv_abc");
    expect(json.model).toBe("Gemini 3.8 Flash");
    expect(json.modelId).toBe("gemini-3.8-flash");

    const sentBody = capturedGeminiBody as Record<string, unknown> | undefined;
    expect(sentBody).toBeDefined();
    expect(sentBody?.systemInstruction).toBeDefined();
    expect(JSON.stringify(sentBody?.systemInstruction)).toContain(
      "Sample externalized resume fixture for testing.",
    );
    expect(JSON.stringify(sentBody?.systemInstruction)).toContain(
      "Sample approved coursework and project highlights fixture.",
    );
    expect((sentBody?.contents as unknown[]).length).toBe(3);

    await Promise.all(waitUntilPromises);
    expect(inserted).toHaveLength(1);
    expect(inserted[0][1]).toBe("What side projects has he built?");
    expect(inserted[0][3]).toBe("conv_abc");
  });

  it("falls back to the next Gemini model when the primary model returns 503 or times out", async () => {
    const { db } = createMockDb();
    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitUntilPromises.push(promise);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    const calledUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("jeffreypatino.github.io")) {
        return new Response("<html><body>Portfolio</body></html>", { status: 200 });
      }
      calledUrls.push(url);
      if (url.includes(GEMINI_MODEL_CHAIN[0].id)) {
        return new Response(JSON.stringify({ error: { code: 503, message: "High demand" } }), {
          status: 503,
        });
      }
      if (url.includes(GEMINI_MODEL_CHAIN[1].id)) {
        const timeoutErr = new Error("The operation was aborted due to timeout");
        timeoutErr.name = "TimeoutError";
        throw timeoutErr;
      }
      return new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: "Fallback model answered cleanly!" }] } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const env = {
      CHAT_DB: db,
      GEMINI_API_KEY: "test-key",
      RESEND_API_KEY: "resend-key",
      EMAIL_RECEIVER: "sender@example.com",
      EMAIL_TO: "to@example.com",
    } as Env;

    const req = new Request("https://personal-website.jeffreypatino.workers.dev/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Hi!" }),
    });

    const res = await handleChatSubmission(req, env, ctx, mockFetch as unknown as typeof fetch);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { response: string; model: string; modelId: string };
    expect(json.response).toBe("Fallback model answered cleanly!");
    expect(json.model).toBe(GEMINI_MODEL_CHAIN[2].displayName);
    expect(json.modelId).toBe(GEMINI_MODEL_CHAIN[2].id);
    expect(calledUrls).toHaveLength(3);
    expect(calledUrls[0]).toContain("gemini-3.8-flash");
    expect(calledUrls[1]).toContain("gemini-3.6-flash");
    expect(calledUrls[2]).toContain("gemini-3.5-flash-lite");
    await Promise.all(waitUntilPromises);
  });

  it("falls back to Cloudflare Workers AI when all Gemini models fail", async () => {
    const { db, inserted } = createMockDb();
    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitUntilPromises.push(promise);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("jeffreypatino.github.io")) {
        return new Response("<html><body>Portfolio</body></html>", { status: 200 });
      }
      return new Response("Service Unavailable", { status: 503 });
    });

    const mockAiRun = vi.fn(async () => ({
      response: "Jeffrey is a Senior Software Engineer at Optum.",
    }));

    const env = {
      CHAT_DB: db,
      AI: { run: mockAiRun } as unknown as Ai,
      GEMINI_API_KEY: "test-key",
      RESEND_API_KEY: "resend-key",
      EMAIL_RECEIVER: "sender@example.com",
      EMAIL_TO: "to@example.com",
    } as Env;

    const req = new Request("https://personal-website.jeffreypatino.workers.dev/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_workers_ai",
        messages: [{ role: "user", content: "Where does Jeffrey work?" }],
      }),
    });

    const res = await handleChatSubmission(req, env, ctx, mockFetch as unknown as typeof fetch);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      response: string;
      model: string;
      modelId: string;
    };
    expect(json.response).toBe("Jeffrey is a Senior Software Engineer at Optum.");
    expect(json.model).toBe(WORKERS_AI_DISPLAY_NAME);
    expect(json.modelId).toBe(WORKERS_AI_MODEL);
    expect(mockAiRun).toHaveBeenCalledTimes(1);

    await Promise.all(waitUntilPromises);
    expect(inserted).toHaveLength(1);
    expect(inserted[0][3]).toBe("sess_workers_ai");
  });

  it("logs failed turns to D1 and returns a clear outage message when both Gemini and Workers AI fail", async () => {
    const { db, inserted } = createMockDb();
    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitUntilPromises.push(promise);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("jeffreypatino.github.io")) {
        return new Response("<html><body>Portfolio</body></html>", { status: 200 });
      }
      return new Response("Service Unavailable", { status: 503 });
    });

    const mockAiRun = vi.fn(async () => {
      throw new Error("Workers AI overloaded");
    });

    const env = {
      CHAT_DB: db,
      AI: { run: mockAiRun } as unknown as Ai,
      GEMINI_API_KEY: "test-key",
      RESEND_API_KEY: "resend-key",
      EMAIL_RECEIVER: "sender@example.com",
      EMAIL_TO: "to@example.com",
    } as Env;

    const req = new Request("https://personal-website.jeffreypatino.workers.dev/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "sess_fail", prompt: "Hi!" }),
    });

    const res = await handleChatSubmission(req, env, ctx, mockFetch as unknown as typeof fetch);
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error: string; code: string };
    expect(json.code).toBe("UPSTREAM_AI_UNAVAILABLE");
    expect(json.error).toBe(UPSTREAM_UNAVAILABLE_MESSAGE);
    expect(json.error).toContain("Google's Gemini API");
    expect(mockAiRun).toHaveBeenCalledTimes(1);

    await Promise.all(waitUntilPromises);
    expect(inserted).toHaveLength(1);
    expect(inserted[0][1]).toBe("Hi!");
    expect(inserted[0][2]).toContain("All AI providers failed");
    expect(inserted[0][3]).toBe("sess_fail");
    expect(inserted[0][4]).toBeNull();
    expect(inserted[0][5]).toBe("error");
  });
});

describe("weekly report", () => {
  it("renders assistant markdown bullets, bold, italic, and code safely to email HTML", () => {
    const md =
      "Here are highlights:\n\n* **Tab Splitter:** Uses `Llama 3.2` & *Cloudflare Workers*.\n* **Safe:** <script>alert(1)</script>";
    const html = formatMarkdownToEmailHtml(md);
    expect(html).toContain("<p style=");
    expect(html).toContain("<ul style=");
    expect(html).toContain("<strong>Tab Splitter:</strong>");
    expect(html).toContain("<code style=");
    expect(html).toContain("<em>Cloudflare Workers</em>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("**Tab Splitter:**");
  });

  it("skips sending an email when there are no unreported messages", async () => {
    const { db } = createMockDb([]);
    const mockFetch = vi.fn();

    const env = {
      CHAT_DB: db,
      GEMINI_API_KEY: "k",
      RESEND_API_KEY: "resend-key",
      EMAIL_RECEIVER: "sender@example.com",
      EMAIL_TO: "to@example.com",
    } as Env;

    const result = await runWeeklyChatReport(
      env,
      Date.now(),
      mockFetch as unknown as typeof fetch,
    );

    expect(result).toEqual({ sent: false, messageCount: 0, conversationCount: 0, failedCount: 0 });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("groups conversations by session, flags failed turns, escapes HTML, sends email, and marks rows reported", async () => {
    const sampleRows: ChatLogRow[] = [
      {
        id: 101,
        timestamp: "2026-12-10T15:00:00.000Z",
        user_input: "Does Jeffrey know <script>alert(1)</script> Scala?",
        llm_response: "Yes, he works extensively with Scala and Spark.",
        session_id: "session-a",
        model: "Gemini 3.8 Flash",
        status: "ok",
      },
      {
        id: 102,
        timestamp: "2026-12-10T15:02:00.000Z",
        user_input: "What about AWS?",
        llm_response: "All AI providers failed (Gemini 3.8 Flash: HTTP 503)",
        session_id: "session-a",
        model: null,
        status: "error",
      },
      {
        id: 103,
        timestamp: "2026-12-12T20:10:00.000Z",
        user_input: "Where did he go to school?",
        llm_response: "Rutgers University (Class of 2021, 3.89 GPA).",
        session_id: "session-b",
        model: "Gemini 3.5 Flash-Lite",
        status: "ok",
      },
    ];

    const grouped = groupChatLogsBySession(sampleRows);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].turns).toHaveLength(2);

    const preview = buildWeeklyReportEmail(sampleRows);
    expect(preview.subject).toBe(
      "Weekly Chatbot Report: 3 messages (2 conversations, 1 failed)",
    );
    expect(preview.failedCount).toBe(1);
    expect(preview.html).not.toContain("<script>");
    expect(preview.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(preview.html).toContain("FAILED · NO RESPONSE");
    expect(preview.html).toContain("Gemini 3.8 Flash");
    expect(preview.text).toContain("[FAILED - NO RESPONSE]");

    const { db, markedUpdates } = createMockDb(sampleRows);
    const mockFetch = vi.fn(async () => new Response(JSON.stringify({ id: "email_1" }), { status: 200 }));

    const env = {
      CHAT_DB: db,
      GEMINI_API_KEY: "k",
      RESEND_API_KEY: "resend-key",
      EMAIL_RECEIVER: "sender@example.com",
      EMAIL_TO: "to@example.com",
    } as Env;

    const result = await runWeeklyChatReport(
      env,
      Date.now(),
      mockFetch as unknown as typeof fetch,
    );

    expect(result).toEqual({
      sent: true,
      messageCount: 3,
      conversationCount: 2,
      failedCount: 1,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(markedUpdates).toHaveLength(1);
    expect(markedUpdates[0].ids).toEqual([101, 102, 103]);

    // A second immediate run should skip because all rows are now marked reported
    const secondRun = await runWeeklyChatReport(
      env,
      Date.now(),
      mockFetch as unknown as typeof fetch,
    );
    expect(secondRun).toEqual({
      sent: false,
      messageCount: 0,
      conversationCount: 0,
      failedCount: 0,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("does not mark rows reported when Resend fails", async () => {
    const sampleRows: ChatLogRow[] = [
      {
        id: 201,
        timestamp: "2026-12-14T10:00:00.000Z",
        user_input: "Hi",
        llm_response: "Hello!",
        session_id: "session-x",
        model: "Gemini 3.8 Flash",
        status: "ok",
      },
    ];
    const { db, markedUpdates } = createMockDb(sampleRows);
    const mockFetch = vi.fn(async () => new Response("rate limited", { status: 429 }));

    const env = {
      CHAT_DB: db,
      GEMINI_API_KEY: "k",
      RESEND_API_KEY: "resend-key",
      EMAIL_RECEIVER: "sender@example.com",
      EMAIL_TO: "to@example.com",
    } as Env;

    await expect(
      runWeeklyChatReport(env, Date.now(), mockFetch as unknown as typeof fetch),
    ).rejects.toThrow("HTTP 429");
    expect(markedUpdates).toHaveLength(0);
  });
});

describe("CORS origin allowlist & security guards", () => {
  const ctx = {
    waitUntil() {},
    passThroughOnException() {},
  } as unknown as ExecutionContext;
  const env = {
    GEMINI_API_KEY: "test-key",
    RESEND_API_KEY: "resend-key",
    EMAIL_RECEIVER: "sender@example.com",
    EMAIL_TO: "to@example.com",
  } as Env;

  it("allows production and local dev origins and blocks third-party origins", async () => {
    expect(isAllowedOrigin("https://jeffreypatino.github.io")).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:4173")).toBe(true);
    expect(isAllowedOrigin("http://localhost:8080")).toBe(true);
    expect(isAllowedOrigin("https://evil.example")).toBe(false);
    expect(isAllowedOrigin("https://jeffreypatino.github.io.evil.example")).toBe(false);

    const allowedPreflight = await worker.fetch(
      new Request("https://personal-website.jeffreypatino.workers.dev/chat", {
        method: "OPTIONS",
        headers: { Origin: "https://jeffreypatino.github.io" },
      }),
      env,
      ctx,
    );
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://jeffreypatino.github.io",
    );
    expect(allowedPreflight.headers.get("Vary")).toBe("Origin");

    const blockedPreflight = await worker.fetch(
      new Request("https://personal-website.jeffreypatino.workers.dev/chat", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      }),
      env,
      ctx,
    );
    expect(blockedPreflight.status).toBe(403);
    expect(blockedPreflight.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const blockedPost = await worker.fetch(
      new Request("https://personal-website.jeffreypatino.workers.dev/email", {
        method: "POST",
        headers: {
          Origin: "https://evil.example",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "Bob", email: "bob@example.com", message: "Hi" }),
      }),
      env,
      ctx,
    );
    expect(blockedPost.status).toBe(403);
    expect(blockedPost.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("validates email input, sanitizes subject headers, enforces size limits, and drops honeypot spam", async () => {
    expect(sanitizeHeaderValue("Jane\r\nBcc: attacker@evil.com")).toBe(
      "Jane Bcc: attacker@evil.com",
    );

    const mockFetch = vi.fn(async () => new Response(JSON.stringify({ id: "e1" }), { status: 200 }));

    // Invalid email
    const badEmailRes = await handleEmailSubmission(
      new Request("https://personal-website.jeffreypatino.workers.dev/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Jane", email: "not-an-email", message: "Hello" }),
      }),
      env,
      mockFetch as unknown as typeof fetch,
    );
    expect(badEmailRes.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();

    // Honeypot triggered -> silent 200 without calling Resend
    const honeypotRes = await handleEmailSubmission(
      new Request("https://personal-website.jeffreypatino.workers.dev/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Spam Bot",
          email: "bot@spam.example",
          message: "Buy links",
          website: "https://spam.example",
        }),
      }),
      env,
      mockFetch as unknown as typeof fetch,
    );
    expect(honeypotRes.status).toBe(200);
    expect(mockFetch).not.toHaveBeenCalled();

    // Oversized payload -> 413
    const hugeRes = await handleEmailSubmission(
      new Request("https://personal-website.jeffreypatino.workers.dev/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Jane",
          email: "jane@example.com",
          message: "a".repeat(20_000),
        }),
      }),
      env,
      mockFetch as unknown as typeof fetch,
    );
    expect(hugeRes.status).toBe(413);
    expect(mockFetch).not.toHaveBeenCalled();

    // Valid submission with newline in name -> sanitized subject
    const okRes = await handleEmailSubmission(
      new Request("https://personal-website.jeffreypatino.workers.dev/email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://jeffreypatino.github.io",
        },
        body: JSON.stringify({
          name: "Jane\r\nDoe",
          email: "jane@example.com",
          message: "Interested in connecting!",
        }),
      }),
      env,
      mockFetch as unknown as typeof fetch,
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://jeffreypatino.github.io",
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const resendCall = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    const sentPayload = JSON.parse(String(resendCall[1].body)) as { subject: string };
    expect(sentPayload.subject).toBe("New submission from Jane Doe");
  });

  it("rejects oversized /chat payloads with 413", async () => {
    const mockFetch = vi.fn();
    const res = await handleChatSubmission(
      new Request("https://personal-website.jeffreypatino.workers.dev/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "x".repeat(70_000) }),
      }),
      env,
      ctx,
      mockFetch as unknown as typeof fetch,
    );
    expect(res.status).toBe(413);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
