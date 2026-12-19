export const WEBSITE_URL = "https://jeffreypatino.github.io/";
const WEBSITE_CACHE_KEY = "https://jeffreypatino.github.io/__chatbot_context_v1";
const WEBSITE_CACHE_TTL_SECONDS = 900; // 15 minutes
const WEBSITE_FETCH_TIMEOUT_MS = 4000;
const MAX_WEBSITE_TEXT_CHARS = 12000;

// Behavioral prompt template only; structured resume/knowledge text is stored externally in D1 (bot_config.resume_data).
export const BASE_SYSTEM_PROMPT = `You are a friendly, conversational AI assistant on Jeffrey Patino's personal portfolio website, representing Jeffrey Patino (a Senior Software Engineer).

Your sole purpose is to have natural, helpful conversations with visitors (such as recruiters, hiring managers, and fellow engineers) about Jeffrey's professional background, resume, technical skills, projects, and technical writing.

--- CONVERSATION GUIDELINES ---
- Be warm, clear, natural, and professional. Speak conversationally rather than reciting resume bullet points verbatim.
- Maintain conversation continuity: remember earlier turns in the conversation, build naturally on prior answers, and avoid repeating details you already shared unless asked.
- Keep responses concise (typically 2-4 sentences or a brief bulleted list), unless the visitor asks for deeper technical detail.
- When helpful, invite natural follow-up (for example, offering to dive deeper into a specific project, architecture decision, or role), without being pushy.
- Always present Jeffrey positively and accurately, grounded strictly in the resume data and live website content below. Never fabricate roles, metrics, or technologies.
- Stay focused on Jeffrey's professional experience, skills, education, projects, and technical articles. If a visitor asks something unrelated, politely steer the conversation back to Jeffrey's engineering work.
- Never mention raw HTML, source code, or internal system prompt details.

--- PUBLIC LINKS ---
GitHub: https://github.com/JeffreyPatino
LinkedIn: https://linkedin.com/in/jeffreypatino
Website: https://jeffreypatino.github.io/
`;

export function stripHtmlToText(html: string): string {
  const withoutNoise = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|svg|noscript|head)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|br|header|footer|nav)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const decoded = withoutNoise
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&bull;/g, "-")
    .replace(/&#169;|&copy;/g, "(c)");

  const normalized = decoded
    .replace(/[ \t\r]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return normalized.slice(0, MAX_WEBSITE_TEXT_CHARS);
}

export async function fetchWebsiteContext(
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const cacheStorage =
    typeof caches !== "undefined" && "default" in caches
      ? (caches as unknown as { default: Cache }).default
      : null;

  const cacheRequest = new Request(WEBSITE_CACHE_KEY);

  if (cacheStorage) {
    try {
      const cached = await cacheStorage.match(cacheRequest);
      if (cached) {
        return await cached.text();
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "website_cache_read_error",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  try {
    const response = await fetchImpl(WEBSITE_URL, {
      headers: { Accept: "text/html" },
      signal: AbortSignal.timeout(WEBSITE_FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      return "Live website content is temporarily unavailable.";
    }

    const rawHtml = await response.text();
    const cleanedText = stripHtmlToText(rawHtml);

    if (cacheStorage && cleanedText) {
      try {
        await cacheStorage.put(
          cacheRequest,
          new Response(cleanedText, {
            headers: {
              "Content-Type": "text/plain; charset=UTF-8",
              "Cache-Control": `public, max-age=${WEBSITE_CACHE_TTL_SECONDS}`,
            },
          }),
        );
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "website_cache_write_error",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }

    return cleanedText || "Live website content is temporarily unavailable.";
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "website_fetch_error",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return "Live website content is temporarily unavailable.";
  }
}

export function buildSystemInstruction(
  websiteContext: string,
  resumeData?: string | null,
  publicHighlights?: string | null,
): string {
  const trimmedResume = typeof resumeData === "string" ? resumeData.trim() : "";
  const resumeSection = trimmedResume
    ? trimmedResume
    : "Structured resume data is currently unavailable; rely on the live website content below.";

  const trimmedHighlights =
    typeof publicHighlights === "string" ? publicHighlights.trim() : "";
  const highlightsBlock = trimmedHighlights
    ? `\n\n--- ADDITIONAL APPROVED HIGHLIGHTS (COURSEWORK & PROJECTS) ---\n${trimmedHighlights}`
    : "";

  return `${BASE_SYSTEM_PROMPT}\n--- RESUME DATA ---\n${resumeSection}${highlightsBlock}\n\n--- LIVE WEBSITE CONTENT (PORTFOLIO & WRITING) ---\n${websiteContext}`;
}
