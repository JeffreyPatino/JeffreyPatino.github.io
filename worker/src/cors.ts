const ALLOWED_EXACT_ORIGINS = new Set(["https://jeffreypatino.github.io"]);
const LOCAL_DEV_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

export function isAllowedOrigin(origin: string): boolean {
  return ALLOWED_EXACT_ORIGINS.has(origin) || LOCAL_DEV_ORIGIN_RE.test(origin);
}

export function resolveCorsOrigin(request?: Request): {
  origin: string | null;
  allowed: boolean;
} {
  const origin = request?.headers.get("Origin")?.trim() || null;
  if (!origin) {
    return { origin: null, allowed: true };
  }
  return { origin, allowed: isAllowedOrigin(origin) };
}

export function buildCorsHeaders(request?: Request): Record<string, string> {
  const headers: Record<string, string> = {
    Vary: "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };

  const { origin, allowed } = resolveCorsOrigin(request);
  if (origin && allowed) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

export function jsonResponse(
  body: unknown,
  status = 200,
  request?: Request,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      ...buildCorsHeaders(request),
    },
  });
}

export function textResponse(
  body: string,
  status = 200,
  request?: Request,
): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=UTF-8",
      ...buildCorsHeaders(request),
    },
  });
}
