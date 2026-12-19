import { textResponse } from "./cors";

const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 10_000;
export const MAX_EMAIL_BODY_BYTES = 16_384;
export const MAX_NAME_CHARS = 100;
export const MAX_EMAIL_CHARS = 254;
export const MAX_MESSAGE_CHARS = 5000;

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface ResendEmailPayload {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text?: string;
  reply_to?: string;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeHeaderValue(input: string): string {
  return input
    .replace(/[\r\n\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function sendResendEmail(
  apiKey: string,
  payload: ResendEmailPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  return fetchImpl(RESEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
  });
}

export async function handleEmailSubmission(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const declaredLength = Number(request.headers.get("Content-Length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_EMAIL_BODY_BYTES) {
    return textResponse("Payload Too Large", 413, request);
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return textResponse("Invalid request body", 400, request);
  }

  if (new TextEncoder().encode(rawText).byteLength > MAX_EMAIL_BODY_BYTES) {
    return textResponse("Payload Too Large", 413, request);
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return textResponse("Invalid JSON payload", 400, request);
  }

  const record =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {};

  // Silent honeypot: drop obvious automated spam without surfacing a validation hint.
  const honeypot = typeof record.website === "string" ? record.website.trim() : "";
  if (honeypot) {
    console.log(JSON.stringify({ event: "contact_honeypot_triggered" }));
    return textResponse("Success!", 200, request);
  }

  const name = typeof record.name === "string" ? sanitizeHeaderValue(record.name) : "";
  const email = typeof record.email === "string" ? sanitizeHeaderValue(record.email) : "";
  const message = typeof record.message === "string" ? record.message.trim() : "";

  if (!name || !email || !message) {
    return textResponse("Missing required fields", 400, request);
  }

  if (name.length > MAX_NAME_CHARS) {
    return textResponse(`Name must be ${MAX_NAME_CHARS} characters or fewer`, 400, request);
  }

  if (email.length > MAX_EMAIL_CHARS || !EMAIL_FORMAT_RE.test(email)) {
    return textResponse("Please enter a valid email address", 400, request);
  }

  if (message.length > MAX_MESSAGE_CHARS) {
    return textResponse(
      `Message must be ${MAX_MESSAGE_CHARS} characters or fewer`,
      400,
      request,
    );
  }

  const verifiedSender = env.EMAIL_RECEIVER;
  const resendBody: ResendEmailPayload = {
    from: `Personal Website Contact Form <${verifiedSender}>`,
    to: [env.EMAIL_TO],
    subject: `New submission from ${name}`,
    reply_to: email,
    html: `
      <p><strong>Name:</strong> ${escapeHtml(name)}</p>
      <p><strong>Email:</strong> ${escapeHtml(email)}</p>
      <p><strong>Message:</strong></p>
      <p>${escapeHtml(message).replace(/\r?\n/g, "<br>")}</p>
    `,
    text: `Name: ${name}\nEmail: ${email}\n\nMessage:\n${message}`,
  };

  try {
    const response = await sendResendEmail(env.RESEND_API_KEY, resendBody, fetchImpl);

    if (!response.ok) {
      const errorText = await response.text();
      console.error(
        JSON.stringify({
          event: "resend_contact_email_error",
          status: response.status,
          error: errorText.slice(0, 500),
        }),
      );
      return textResponse("Error sending email", 500, request);
    }

    console.log(
      JSON.stringify({
        event: "contact_email_sent",
      }),
    );

    return textResponse("Success!", 200, request);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "contact_email_exception",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return textResponse("An internal error occurred", 500, request);
  }
}
