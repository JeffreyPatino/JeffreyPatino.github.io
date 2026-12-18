import { handleChatSubmission } from "./chat";
import { CORS_HEADERS, textResponse } from "./cors";
import { handleEmailSubmission } from "./email";
import { runWeeklyChatReport } from "./report";

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS,
      });
    }

    if (request.method !== "POST") {
      return textResponse("Method Not Allowed", 405);
    }

    switch (url.pathname) {
      case "/email":
        return handleEmailSubmission(request, env);

      case "/chat":
        return handleChatSubmission(request, env, ctx);

      default:
        return textResponse("Endpoint Not Found", 404);
    }
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<void> {
    await runWeeklyChatReport(env, controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
