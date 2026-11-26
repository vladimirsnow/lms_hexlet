import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";
import { getRequestId } from "@/lib/http/request-id";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

const handlers = toNextJsHandler(auth);

function withAuthErrors(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    const requestId = getRequestId(request);
    try {
      const response = await handler(request);
      if (response.status < 500) return response;
      logger.error({ requestId, status: response.status }, "Authentication service failed");
    } catch (error) {
      logger.error(
        { requestId, errorType: error instanceof Error ? error.name : "UnknownError" },
        "Authentication service failed",
      );
    }

    return Response.json(
      {
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Сервис входа временно недоступен. Попробуйте ещё раз.",
      },
      {
        status: 503,
        headers: {
          "X-Request-ID": requestId,
          "Cache-Control": "no-store",
          "Retry-After": "30",
        },
      },
    );
  };
}

export const GET = withAuthErrors(handlers.GET);
export const POST = withAuthErrors(handlers.POST);
