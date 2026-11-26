import { apiErrorResponse } from "@/lib/http/api-error";
import { getRequestId } from "@/lib/http/request-id";
import { requireActor } from "@/server/auth/session";
import { getStudentResults } from "@/server/services/student-results";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const results = await getStudentResults(await requireActor(request.headers));
    return Response.json(
      { results },
      { headers: { "Cache-Control": "no-store", "X-Request-ID": requestId } },
    );
  } catch (error) {
    return apiErrorResponse(error, requestId);
  }
}
