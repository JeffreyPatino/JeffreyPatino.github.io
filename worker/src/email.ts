import { textResponse } from "./cors";

const RESEND_API_URL = "https://api.resend.com/emails";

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
  });
}

export async function handleEmailSubmission(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return textResponse("Invalid JSON payload", 400);
  }

  const record =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {};
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const email = typeof record.email === "string" ? record.email.trim() : "";
  const message = typeof record.message === "string" ? record.message.trim() : "";

  if (!name || !email || !message) {
    return textResponse("Missing required fields", 400);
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
          error: errorText,
        }),
      );
      return textResponse("Error sending email", 500);
    }

    console.log(
      JSON.stringify({
        event: "contact_email_sent",
      }),
    );

    return textResponse("Success!", 200);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "contact_email_exception",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return textResponse("An internal error occurred", 500);
  }
}
