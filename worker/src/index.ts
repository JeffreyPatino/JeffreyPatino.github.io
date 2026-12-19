import { handleChatSubmission } from "./chat";
import { buildCorsHeaders, resolveCorsOrigin, textResponse } from "./cors";
import { handleEmailSubmission } from "./email";
import { runWeeklyChatReport } from "./report";

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const cors = resolveCorsOrigin(request);

    if (!cors.allowed) {
      return textResponse("Origin Not Allowed", 403, request);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(request),
      });
    }

    if (request.method !== "POST") {
      return textResponse("Method Not Allowed", 405, request);
    }

    switch (url.pathname) {
      case "/email":
        return handleEmailSubmission(request, env);

      case "/chat":
        return handleChatSubmission(request, env, ctx);

      default:
        return textResponse("Endpoint Not Found", 404, request);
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
