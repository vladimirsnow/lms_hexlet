import { apiErrorResponse } from "@/lib/http/api-error";
import { getRequestId } from "@/lib/http/request-id";
import { getMessages, normalizeLocale } from "@/lib/i18n";
import { getWorkflowCopy } from "@/lib/workflow-copy";
import { requireActor } from "@/server/auth/session";
import { getStudentResults, resultKinds, selectResults } from "@/server/services/student-results";
import { csvEscape } from "@/server/services/csv";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const actor = await requireActor(request.headers);
    const locale = normalizeLocale(actor.locale);
    const t = getWorkflowCopy(locale),
      labels = getMessages(locale).studentGrades;
    const params = new URL(request.url).searchParams;
    const kind = params.get("kind");
    const results = selectResults(
      await getStudentResults(actor),
      params.get("course") || undefined,
      resultKinds.some((item) => item === kind) ? (kind ?? undefined) : undefined,
    );
    const rows = [
      [labels.course, t.kindLabel, t.item, labels.score, labels.comment, labels.date, t.attempt],
      ...results.map((row) => [
        row.courseTitle,
        t.kind[row.kind],
        row.title ?? t.kind[row.kind],
        row.label ?? (row.score === null ? "" : `${row.score} / ${row.maxScore ?? ""}`),
        row.feedback ?? "",
        row.date,
        row.attemptNo ?? "",
      ]),
    ];
    return new Response(`\uFEFF${rows.map((row) => row.map(csvEscape).join(",")).join("\r\n")}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="my-results.csv"',
        "Cache-Control": "no-store",
        "X-Request-ID": requestId,
      },
    });
  } catch (error) {
    return apiErrorResponse(error, requestId);
  }
}
