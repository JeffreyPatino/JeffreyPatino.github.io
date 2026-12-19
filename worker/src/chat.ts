import { jsonResponse } from "./cors";
import {
  getBotConfigValue,
  logChatTurn,
  PUBLIC_HIGHLIGHTS_CONFIG_KEY,
  RESUME_DATA_CONFIG_KEY,
} from "./db";
import { buildSystemInstruction, fetchWebsiteContext } from "./prompt";

const GEMINI_API_BASE =
  "https://generativelanguage.googleapis.com/v1beta/models";

export interface GeminiModelConfig {
  id: string;
  displayName: string;
  timeoutMs: number;
  thinkingLevel: "minimal" | "low";
}

// Ordered strongest -> lightest across Google Gemini before falling back to Cloudflare Workers AI.
export const GEMINI_MODEL_CHAIN: readonly GeminiModelConfig[] = [
  {
    id: "gemini-3.8-flash",
    displayName: "Gemini 3.8 Flash",
    timeoutMs: 6000,
    thinkingLevel: "low",
  },
  {
    id: "gemini-3.6-flash",
    displayName: "Gemini 3.6 Flash",
    timeoutMs: 6000,
    thinkingLevel: "low",
  },
  {
    id: "gemini-3.5-flash-lite",
    displayName: "Gemini 3.5 Flash-Lite",
    timeoutMs: 6000,
    thinkingLevel: "minimal",
  },
];

export const WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast" as const;
export const WORKERS_AI_DISPLAY_NAME = "Llama 3.3 70B · Workers AI";
const WORKERS_AI_TIMEOUT_MS = 10000;

export const UPSTREAM_UNAVAILABLE_MESSAGE =
  "Google's Gemini API and backup AI services are currently experiencing high traffic and couldn't respond in time. Please try again in a moment, or reach out to Jeffrey directly using the Contact Me form below.";

const MAX_CHAT_BODY_BYTES = 65_536;
export const MAX_HISTORY_MESSAGES = 20;
const MAX_USER_MESSAGE_CHARS = 2000;
const MAX_MODEL_MESSAGE_CHARS = 4000;
const SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export interface GeminiContent {
  role: "user" | "model";
  parts: Array<{ text: string }>;
}

export interface NormalizedConversation {
  sessionId: string;
  contents: GeminiContent[];
  latestUserMessage: string;
}

interface GeminiCandidatePart {
  text?: string;
  thought?: boolean;
}

interface GeminiResponsePayload {
  candidates?: Array<{
    content?: {
      parts?: GeminiCandidatePart[];
    };
  }>;
}

interface ModelCallSuccess {
  ok: true;
  text: string;
  modelId: string;
  displayName: string;
  provider: "google-gemini" | "cloudflare-workers-ai";
  latencyMs: number;
  attempts: number;
}

interface ModelCallFailure {
  ok: false;
  failures: string[];
}

type ModelCallOutcome = ModelCallSuccess | ModelCallFailure;

function sanitizeSessionId(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (SESSION_ID_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return crypto.randomUUID();
}

export function normalizeConversation(body: unknown): NormalizedConversation | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }

  const record = body as Record<string, unknown>;
  const sessionId = sanitizeSessionId(record.sessionId);

  const rawTurns: Array<{ role: "user" | "model"; text: string }> = [];

  if (Array.isArray(record.messages) && record.messages.length > 0) {
    for (const item of record.messages) {
      if (typeof item !== "object" || item === null) {
        continue;
      }
      const entry = item as Record<string, unknown>;
      const rawRole = entry.role;
      const role: "user" | "model" | null =
        rawRole === "user"
          ? "user"
          : rawRole === "assistant" || rawRole === "model"
            ? "model"
            : null;

      if (!role) {
        continue;
      }

      const rawText =
        typeof entry.content === "string"
          ? entry.content
          : typeof entry.text === "string"
            ? entry.text
            : "";

      const maxChars =
        role === "user" ? MAX_USER_MESSAGE_CHARS : MAX_MODEL_MESSAGE_CHARS;
      const text = rawText.trim().slice(0, maxChars);

      if (!text) {
        continue;
      }

      rawTurns.push({ role, text });
    }
  } else if (typeof record.prompt === "string") {
    const text = record.prompt.trim().slice(0, MAX_USER_MESSAGE_CHARS);
    if (text) {
      rawTurns.push({ role: "user", text });
    }
  }

  if (rawTurns.length === 0) {
    return null;
  }

  // Merge consecutive messages with the same role so Gemini always sees alternating turns.
  const merged: Array<{ role: "user" | "model"; text: string }> = [];
  for (const turn of rawTurns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      const maxChars =
        turn.role === "user" ? MAX_USER_MESSAGE_CHARS : MAX_MODEL_MESSAGE_CHARS;
      prev.text = `${prev.text}\n\n${turn.text}`.slice(0, maxChars);
    } else {
      merged.push({ ...turn });
    }
  }

  // Apply sliding window to bound token usage and cost.
  let windowed = merged.slice(-MAX_HISTORY_MESSAGES);

  // Gemini requires the conversation to begin with a "user" turn.
  while (windowed.length > 0 && windowed[0].role !== "user") {
    windowed = windowed.slice(1);
  }

  if (windowed.length === 0 || windowed[windowed.length - 1].role !== "user") {
    return null;
  }

  const contents: GeminiContent[] = windowed.map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));

  return {
    sessionId,
    contents,
    latestUserMessage: windowed[windowed.length - 1].text,
  };
}

function buildGeminiRequestBody(
  systemInstructionText: string,
  contents: GeminiContent[],
  thinkingLevel?: "minimal" | "low",
): string {
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: 1024,
  };

  if (thinkingLevel) {
    generationConfig.thinkingConfig = {
      thinkingLevel,
    };
  }

  return JSON.stringify({
    systemInstruction: {
      parts: [{ text: systemInstructionText }],
    },
    contents,
    generationConfig,
  });
}

function isAbortOrTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === "TimeoutError" || error.name === "AbortError";
}

async function callWorkersAiFallback(
  ai: Ai,
  systemInstructionText: string,
  contents: GeminiContent[],
  sessionId: string,
  priorAttempts: number,
  failures: string[],
): Promise<ModelCallOutcome> {
  const startedAt = Date.now();
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: systemInstructionText },
    ...contents.map((turn) => ({
      role: (turn.role === "model" ? "assistant" : "user") as "user" | "assistant",
      content: turn.parts.map((p) => p.text).join("\n"),
    })),
  ];

  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        const err = new Error("Workers AI request timed out");
        err.name = "TimeoutError";
        reject(err);
      }, WORKERS_AI_TIMEOUT_MS);
    });

    const raw = await Promise.race([
      ai.run(WORKERS_AI_MODEL, {
        messages,
        max_tokens: 1024,
        temperature: 0.4,
      }),
      timeoutPromise,
    ]);

    const latencyMs = Date.now() - startedAt;
    const text =
      typeof raw === "string"
        ? raw.trim()
        : raw &&
            typeof raw === "object" &&
            "response" in raw &&
            typeof raw.response === "string"
          ? raw.response.trim()
          : "";

    if (!text) {
      failures.push(`${WORKERS_AI_DISPLAY_NAME}: empty response`);
      console.error(
        JSON.stringify({
          event: "workers_ai_empty_response",
          model: WORKERS_AI_MODEL,
          latencyMs,
          sessionId,
        }),
      );
      return { ok: false, failures };
    }

    return {
      ok: true,
      text,
      modelId: WORKERS_AI_MODEL,
      displayName: WORKERS_AI_DISPLAY_NAME,
      provider: "cloudflare-workers-ai",
      latencyMs,
      attempts: priorAttempts + 1,
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const timedOut = isAbortOrTimeoutError(error);
    const reason = timedOut
      ? `timeout (${WORKERS_AI_TIMEOUT_MS}ms)`
      : error instanceof Error
        ? error.message
        : String(error);
    failures.push(`${WORKERS_AI_DISPLAY_NAME}: ${reason}`);
    console.error(
      JSON.stringify({
        event: timedOut
          ? "workers_ai_attempt_timeout"
          : "workers_ai_attempt_failed",
        model: WORKERS_AI_MODEL,
        timeoutMs: WORKERS_AI_TIMEOUT_MS,
        latencyMs,
        sessionId,
        error: reason,
      }),
    );
    return { ok: false, failures };
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

async function generateReplyWithFallback(
  env: Env,
  systemInstructionText: string,
  contents: GeminiContent[],
  sessionId: string,
  fetchImpl: typeof fetch,
  modelChain: readonly GeminiModelConfig[] = GEMINI_MODEL_CHAIN,
): Promise<ModelCallOutcome> {
  let attempts = 0;
  const failures: string[] = [];

  for (const model of modelChain) {
    attempts += 1;
    const startedAt = Date.now();
    const url = `${GEMINI_API_BASE}/${model.id}:generateContent`;

    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY,
        },
        body: buildGeminiRequestBody(
          systemInstructionText,
          contents,
          model.thinkingLevel,
        ),
        signal: AbortSignal.timeout(model.timeoutMs),
      });

      const latencyMs = Date.now() - startedAt;

      if (!response.ok) {
        const errorText = await response.text();
        failures.push(`${model.displayName}: HTTP ${response.status}`);
        console.error(
          JSON.stringify({
            event: "gemini_attempt_failed",
            model: model.id,
            status: response.status,
            latencyMs,
            sessionId,
            error: errorText.slice(0, 500),
          }),
        );

        // If Gemini auth fails, skip remaining Gemini models and try Workers AI fallback.
        if (response.status === 401 || response.status === 403) {
          break;
        }
        continue;
      }

      const geminiData = (await response.json()) as GeminiResponsePayload;
      const responseParts = geminiData.candidates?.[0]?.content?.parts ?? [];
      const text = responseParts
        .filter((part) => !part.thought)
        .map((part) => part.text ?? "")
        .join("")
        .trim();

      if (!text) {
        failures.push(`${model.displayName}: empty response`);
        console.error(
          JSON.stringify({
            event: "gemini_empty_response",
            model: model.id,
            latencyMs,
            sessionId,
          }),
        );
        continue;
      }

      return {
        ok: true,
        text,
        modelId: model.id,
        displayName: model.displayName,
        provider: "google-gemini",
        latencyMs,
        attempts,
      };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const timedOut = isAbortOrTimeoutError(error);
      const reason = timedOut
        ? `timeout (${model.timeoutMs}ms)`
        : error instanceof Error
          ? error.message
          : String(error);
      failures.push(`${model.displayName}: ${reason}`);
      console.error(
        JSON.stringify({
          event: timedOut
            ? "gemini_attempt_timeout"
            : "gemini_attempt_exception",
          model: model.id,
          timeoutMs: model.timeoutMs,
          latencyMs,
          sessionId,
          error: reason,
        }),
      );
    }
  }

  // Final independent fallback: Cloudflare Workers AI
  if (env.AI) {
    return callWorkersAiFallback(
      env.AI,
      systemInstructionText,
      contents,
      sessionId,
      attempts,
      failures,
    );
  }

  return { ok: false, failures };
}

function scheduleTurnLog(
  env: Env,
  ctx: ExecutionContext,
  params: {
    sessionId: string;
    userInput: string;
    llmResponse: string;
    model: string | null;
    status: "ok" | "error";
  },
): void {
  if (!env.CHAT_DB) {
    return;
  }

  ctx.waitUntil(
    logChatTurn(env.CHAT_DB, params).catch((error) => {
      console.error(
        JSON.stringify({
          event: "chat_log_db_error",
          sessionId: params.sessionId,
          status: params.status,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }),
  );
}

export async function handleChatSubmission(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  fetchImpl: typeof fetch = fetch,
  modelChain: readonly GeminiModelConfig[] = GEMINI_MODEL_CHAIN,
): Promise<Response> {
  const declaredLength = Number(request.headers.get("Content-Length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_CHAT_BODY_BYTES) {
    return jsonResponse({ error: "Payload Too Large" }, 413, request);
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return jsonResponse({ error: "Invalid request body" }, 400, request);
  }

  if (new TextEncoder().encode(rawText).byteLength > MAX_CHAT_BODY_BYTES) {
    return jsonResponse({ error: "Payload Too Large" }, 413, request);
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400, request);
  }

  const normalized = normalizeConversation(body);
  if (!normalized) {
    return jsonResponse({ error: "Missing user message" }, 400, request);
  }

  try {
    const [websiteContext, resumeData, publicHighlights] = await Promise.all([
      fetchWebsiteContext(fetchImpl),
      env.CHAT_DB
        ? getBotConfigValue(env.CHAT_DB, RESUME_DATA_CONFIG_KEY).catch((error) => {
            console.error(
              JSON.stringify({
                event: "resume_config_load_error",
                sessionId: normalized.sessionId,
                error: error instanceof Error ? error.message : String(error),
              }),
            );
            return null;
          })
        : Promise.resolve(null),
      env.CHAT_DB
        ? getBotConfigValue(env.CHAT_DB, PUBLIC_HIGHLIGHTS_CONFIG_KEY).catch(
            (error) => {
              console.error(
                JSON.stringify({
                  event: "highlights_config_load_error",
                  sessionId: normalized.sessionId,
                  error: error instanceof Error ? error.message : String(error),
                }),
              );
              return null;
            },
          )
        : Promise.resolve(null),
    ]);
    const systemInstructionText = buildSystemInstruction(
      websiteContext,
      resumeData,
      publicHighlights,
    );

    const outcome = await generateReplyWithFallback(
      env,
      systemInstructionText,
      normalized.contents,
      normalized.sessionId,
      fetchImpl,
      modelChain,
    );

    if (!outcome.ok) {
      const failureSummary =
        outcome.failures.length > 0
          ? `All AI providers failed (${outcome.failures.join("; ")})`
          : "All AI providers failed to respond.";

      scheduleTurnLog(env, ctx, {
        sessionId: normalized.sessionId,
        userInput: normalized.latestUserMessage,
        llmResponse: failureSummary,
        model: null,
        status: "error",
      });

      console.error(
        JSON.stringify({
          event: "chat_turn_failed",
          sessionId: normalized.sessionId,
          turnCount: normalized.contents.length,
          failures: outcome.failures,
        }),
      );

      return jsonResponse(
        {
          error: UPSTREAM_UNAVAILABLE_MESSAGE,
          code: "UPSTREAM_AI_UNAVAILABLE",
        },
        503,
        request,
      );
    }

    scheduleTurnLog(env, ctx, {
      sessionId: normalized.sessionId,
      userInput: normalized.latestUserMessage,
      llmResponse: outcome.text,
      model: outcome.displayName,
      status: "ok",
    });

    console.log(
      JSON.stringify({
        event: "chat_turn_completed",
        sessionId: normalized.sessionId,
        turnCount: normalized.contents.length,
        provider: outcome.provider,
        model: outcome.modelId,
        displayName: outcome.displayName,
        latencyMs: outcome.latencyMs,
        attempts: outcome.attempts,
      }),
    );

    return jsonResponse(
      {
        response: outcome.text,
        sessionId: normalized.sessionId,
        model: outcome.displayName,
        modelId: outcome.modelId,
      },
      200,
      request,
    );
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    scheduleTurnLog(env, ctx, {
      sessionId: normalized.sessionId,
      userInput: normalized.latestUserMessage,
      llmResponse: `Unhandled Worker exception: ${errorMessage}`,
      model: null,
      status: "error",
    });

    console.error(
      JSON.stringify({
        event: "chat_handler_exception",
        sessionId: normalized.sessionId,
        error: errorMessage,
      }),
    );
    return jsonResponse(
      {
        error: UPSTREAM_UNAVAILABLE_MESSAGE,
        code: "INTERNAL_ERROR",
      },
      500,
      request,
    );
  }
}
