import {
  ChatLogRow,
  getUnreportedChatLogs,
  markChatLogsReported,
} from "./db";
import { escapeHtml, sendResendEmail } from "./email";

export interface ConversationGroup {
  sessionId: string;
  startedAt: string;
  endedAt: string;
  turns: ChatLogRow[];
}

export interface WeeklyReportContent {
  subject: string;
  html: string;
  text: string;
  messageCount: number;
  conversationCount: number;
  failedCount: number;
}

export interface WeeklyReportResult {
  sent: boolean;
  messageCount: number;
  conversationCount: number;
  failedCount: number;
}

const REPORT_TIMEZONE = "America/New_York";

function formatInlineMarkdownHtml(escapedText: string): string {
  return escapedText
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(
      /`([^`]+)`/g,
      '<code style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; padding: 1px 4px; border-radius: 4px; background-color: #e5e7eb;">$1</code>',
    )
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
}

export function formatMarkdownToEmailHtml(rawText: string): string {
  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let paragraphLines: string[] = [];
  let listItems: string[] = [];

  function flushParagraph() {
    if (paragraphLines.length === 0) return;
    const html = paragraphLines
      .map((line) => formatInlineMarkdownHtml(escapeHtml(line)))
      .join("<br>");
    blocks.push(`<p style="margin: 0 0 8px 0;">${html}</p>`);
    paragraphLines = [];
  }

  function flushList() {
    if (listItems.length === 0) return;
    const itemsHtml = listItems
      .map(
        (item) =>
          `<li style="margin: 0 0 4px 0;">${formatInlineMarkdownHtml(escapeHtml(item))}</li>`,
      )
      .join("");
    blocks.push(
      `<ul style="margin: 4px 0 8px 18px; padding: 0;">${itemsHtml}</ul>`,
    );
    listItems = [];
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const bulletMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
    if (bulletMatch) {
      flushParagraph();
      listItems.push(bulletMatch[1]);
    } else {
      flushList();
      paragraphLines.push(trimmed);
    }
  }

  flushParagraph();
  flushList();

  return blocks.join("");
}

export function formatEasternTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }

  return new Intl.DateTimeFormat("en-US", {
    timeZone: REPORT_TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

export function formatEasternShortDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }

  return new Intl.DateTimeFormat("en-US", {
    timeZone: REPORT_TIMEZONE,
    month: "short",
    day: "numeric",
  }).format(date);
}

export function groupChatLogsBySession(rows: ChatLogRow[]): ConversationGroup[] {
  const groupsMap = new Map<string, ConversationGroup>();

  for (const row of rows) {
    const key = row.session_id || `single-${row.id}`;
    const existing = groupsMap.get(key);
    if (existing) {
      existing.turns.push(row);
      existing.endedAt = row.timestamp;
    } else {
      groupsMap.set(key, {
        sessionId: key,
        startedAt: row.timestamp,
        endedAt: row.timestamp,
        turns: [row],
      });
    }
  }

  return Array.from(groupsMap.values());
}

export function buildWeeklyReportEmail(rows: ChatLogRow[]): WeeklyReportContent {
  const conversations = groupChatLogsBySession(rows);
  const messageCount = rows.length;
  const conversationCount = conversations.length;
  const failedCount = rows.filter((row) => row.status === "error").length;

  const firstTimestamp = rows[0].timestamp;
  const lastTimestamp = rows[rows.length - 1].timestamp;
  const firstDate = formatEasternShortDate(firstTimestamp);
  const lastDate = formatEasternShortDate(lastTimestamp);
  const dateRange = firstDate === lastDate ? firstDate : `${firstDate} – ${lastDate}`;

  const msgLabel = messageCount === 1 ? "message" : "messages";
  const convLabel = conversationCount === 1 ? "conversation" : "conversations";
  const failedSuffix = failedCount > 0 ? `, ${failedCount} failed` : "";
  const subject = `Weekly Chatbot Report: ${messageCount} ${msgLabel} (${conversationCount} ${convLabel}${failedSuffix})`;

  const failureBannerHtml =
    failedCount > 0
      ? `
      <div style="margin-bottom: 20px; padding: 12px 16px; border: 1px solid #fecaca; border-radius: 8px; background-color: #fef2f2; color: #991b1b; font-size: 13px; line-height: 1.5;">
        <strong>Attention:</strong> ${failedCount} ${failedCount === 1 ? "message" : "messages"} did not receive an AI response this week. Failed turns are flagged in red below.
      </div>
    `
      : "";

  const conversationCardsHtml = conversations
    .map((group, index) => {
      const turnCountLabel = group.turns.length === 1 ? "1 turn" : `${group.turns.length} turns`;
      const groupHasError = group.turns.some((turn) => turn.status === "error");
      const turnsHtml = group.turns
        .map((turn) => {
          const isFailed = turn.status === "error";
          const timeLabel = escapeHtml(formatEasternTimestamp(turn.timestamp));
          const userHtml = escapeHtml(turn.user_input).replace(/\r?\n/g, "<br>");
          const botHtml = isFailed
            ? escapeHtml(turn.llm_response).replace(/\r?\n/g, "<br>")
            : formatMarkdownToEmailHtml(turn.llm_response);

          const metaBadgeHtml = isFailed
            ? `<span style="display: inline-block; margin-left: 8px; padding: 1px 6px; border-radius: 4px; background-color: #fee2e2; color: #b91c1c; font-weight: 600; font-size: 10px;">FAILED · NO RESPONSE</span>`
            : turn.model
              ? `<span style="display: inline-block; margin-left: 8px; padding: 1px 6px; border-radius: 4px; background-color: #e5e7eb; color: #374151; font-size: 10px;">${escapeHtml(turn.model)}</span>`
              : "";

          const responseBoxHtml = isFailed
            ? `
              <div style="padding: 10px 12px; background-color: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; color: #991b1b; font-size: 13px; line-height: 1.5;">
                <strong>No Response Sent (Error Details):</strong><br>${botHtml}
              </div>
            `
            : `
              <div style="padding: 10px 12px; background-color: #f9fafb; border-radius: 8px; color: #374151; font-size: 14px; line-height: 1.5;">
                <div style="margin-bottom: 4px;"><strong style="color: #4b5563;">Assistant:</strong></div>
                ${botHtml}
              </div>
            `;

          return `
            <div style="margin-top: 12px; padding-top: 12px; border-top: 1px solid #eef0f4;">
              <div style="font-size: 11px; color: #6b7280; margin-bottom: 6px;">${timeLabel}${metaBadgeHtml}</div>
              <div style="margin-bottom: 8px; padding: 10px 12px; background-color: #eef4ff; border-radius: 8px; color: #111827; font-size: 14px; line-height: 1.5;">
                <strong style="color: #1d4ed8;">Visitor:</strong><br>${userHtml}
              </div>
              ${responseBoxHtml}
            </div>
          `;
        })
        .join("");

      const cardBorderColor = groupHasError ? "#fca5a5" : "#e5e7eb";

      return `
        <div style="margin-bottom: 20px; padding: 16px; border: 1px solid ${cardBorderColor}; border-radius: 10px; background-color: #ffffff;">
          <div style="font-size: 15px; font-weight: 600; color: #111827;">
            Conversation ${index + 1}
            <span style="font-weight: 400; color: #6b7280; font-size: 13px;">
              &middot; ${escapeHtml(formatEasternTimestamp(group.startedAt))} &middot; ${turnCountLabel}
            </span>
          </div>
          ${turnsHtml}
        </div>
      `;
    })
    .join("");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 680px; margin: 0 auto; padding: 20px; color: #111827; background-color: #f3f4f6;">
      <div style="background-color: #1f2937; color: #ffffff; padding: 20px 24px; border-radius: 10px; margin-bottom: 20px;">
        <h2 style="margin: 0 0 6px 0; font-size: 20px;">Weekly Chatbot Digest</h2>
        <p style="margin: 0; font-size: 14px; color: #d1d5db;">
          ${messageCount} ${msgLabel} across ${conversationCount} ${convLabel}${failedSuffix} (${escapeHtml(dateRange)})
        </p>
      </div>
      ${failureBannerHtml}
      ${conversationCardsHtml}
      <p style="font-size: 12px; color: #6b7280; text-align: center; margin-top: 24px;">
        Sent automatically from your personal website Cloudflare Worker (jeffreypatino.github.io).
      </p>
    </div>
  `;

  const textLines: string[] = [
    `Weekly Chatbot Digest`,
    `${messageCount} ${msgLabel} across ${conversationCount} ${convLabel}${failedSuffix} (${dateRange})`,
    "",
  ];

  if (failedCount > 0) {
    textLines.push(
      `ATTENTION: ${failedCount} ${failedCount === 1 ? "message" : "messages"} failed to receive a response.`,
      "",
    );
  }

  conversations.forEach((group, index) => {
    textLines.push(
      `=== Conversation ${index + 1} (${formatEasternTimestamp(group.startedAt)}, ${group.turns.length} ${group.turns.length === 1 ? "turn" : "turns"}) ===`,
    );
    for (const turn of group.turns) {
      const isFailed = turn.status === "error";
      const suffix = isFailed
        ? " [FAILED - NO RESPONSE]"
        : turn.model
          ? ` [${turn.model}]`
          : "";
      textLines.push(`[${formatEasternTimestamp(turn.timestamp)}]${suffix}`);
      textLines.push(`Visitor: ${turn.user_input}`);
      textLines.push(
        isFailed
          ? `Error Details: ${turn.llm_response}`
          : `Assistant: ${turn.llm_response}`,
      );
      textLines.push("");
    }
  });

  return {
    subject,
    html,
    text: textLines.join("\n"),
    messageCount,
    conversationCount,
    failedCount,
  };
}

export async function runWeeklyChatReport(
  env: Env,
  scheduledTime?: number,
  fetchImpl: typeof fetch = fetch,
): Promise<WeeklyReportResult> {
  if (!env.CHAT_DB) {
    console.error(
      JSON.stringify({
        event: "weekly_report_error",
        reason: "CHAT_DB binding missing",
      }),
    );
    return { sent: false, messageCount: 0, conversationCount: 0, failedCount: 0 };
  }

  const unreportedRows = await getUnreportedChatLogs(env.CHAT_DB);

  if (unreportedRows.length === 0) {
    console.log(
      JSON.stringify({
        event: "weekly_report_skipped",
        reason: "no_new_messages",
        scheduledTime: scheduledTime ? new Date(scheduledTime).toISOString() : null,
      }),
    );
    return { sent: false, messageCount: 0, conversationCount: 0, failedCount: 0 };
  }

  const report = buildWeeklyReportEmail(unreportedRows);
  const resendResponse = await sendResendEmail(
    env.RESEND_API_KEY,
    {
      from: `Personal Website Chatbot <${env.EMAIL_RECEIVER}>`,
      to: [env.EMAIL_TO],
      subject: report.subject,
      html: report.html,
      text: report.text,
    },
    fetchImpl,
  );

  if (!resendResponse.ok) {
    const errorText = await resendResponse.text();
    console.error(
      JSON.stringify({
        event: "weekly_report_resend_error",
        status: resendResponse.status,
        error: errorText,
        messageCount: report.messageCount,
      }),
    );
    throw new Error(`Failed to send weekly chatbot report: HTTP ${resendResponse.status}`);
  }

  const reportedAt = new Date().toISOString();
  const rowIds = unreportedRows.map((row) => row.id);
  await markChatLogsReported(env.CHAT_DB, rowIds, reportedAt);

  console.log(
    JSON.stringify({
      event: "weekly_report_sent",
      messageCount: report.messageCount,
      conversationCount: report.conversationCount,
      failedCount: report.failedCount,
      reportedAt,
    }),
  );

  return {
    sent: true,
    messageCount: report.messageCount,
    conversationCount: report.conversationCount,
    failedCount: report.failedCount,
  };
}
