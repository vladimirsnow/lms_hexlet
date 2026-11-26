import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { auth } from "@/lib/auth";
import { getMessages, normalizeLocale } from "@/lib/i18n";
import { getWorkflowCopy } from "@/lib/workflow-copy";
import {
  getStudentResults,
  resultKinds,
  resultPercent,
  selectResults,
} from "@/server/services/student-results";

export const dynamic = "force-dynamic";

export default async function StudentGradesPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string; kind?: string; page?: string }>;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || session.user.status !== "ACTIVE") redirect("/login");
  if (session.user.mustChangePassword) redirect("/change-password");
  if (session.user.role !== "STUDENT") redirect("/dashboard");
  const actor = {
    id: session.user.id,
    name: session.user.name,
    email: session.user.email,
    role: "STUDENT" as const,
    status: "ACTIVE" as const,
    mustChangePassword: false,
  };
  const [results, params] = await Promise.all([getStudentResults(actor), searchParams]);
  const locale = normalizeLocale(session.user.locale);
  const t = getWorkflowCopy(locale);
  const labels = getMessages(locale).studentGrades;
  const dateLocale = locale === "kk" ? "kk-KZ" : locale === "en" ? "en-GB" : "ru-RU";
  const courses = [
    ...new Map(
      results.map((row) => [row.courseKey, { key: row.courseKey, title: row.courseTitle }]),
    ).values(),
  ].sort((a, b) => a.title.localeCompare(b.title, dateLocale));
  const course =
    typeof params.course === "string" && courses.some((item) => item.key === params.course)
      ? params.course
      : "";
  const kind = resultKinds.some((item) => item === params.kind) ? params.kind : "";
  const filtered = selectResults(results, course, kind);
  const scores = filtered
    .filter((row) => row.kind !== "final")
    .flatMap((row) => {
      const value = resultPercent(row);
      return value === null ? [] : [value];
    });
  const average = scores.length
    ? (scores.reduce((sum, value) => sum + value, 0) / scores.length).toLocaleString(dateLocale, {
        maximumFractionDigits: 1,
      })
    : "—";
  const pageCount = Math.max(1, Math.ceil(filtered.length / 50));
  const requested = Number(params.page);
  const page = Math.min(
    pageCount,
    Number.isSafeInteger(requested) && requested > 0 ? requested : 1,
  );
  const rows = filtered.slice((page - 1) * 50, page * 50);
  const query = new URLSearchParams({ ...(course ? { course } : {}), ...(kind ? { kind } : {}) });
  const pageHref = (value: number) => {
    const next = new URLSearchParams(query);
    next.set("page", String(value));
    return `/student/grades?${next}`;
  };
  const finalRows = filtered.filter((row) => row.kind === "final");
  const score = (row: (typeof results)[number]) =>
    row.label ??
    (row.score === null
      ? "—"
      : `${row.score.toLocaleString(dateLocale)} / ${row.maxScore?.toLocaleString(dateLocale) ?? "—"}`);

  return (
    <AppShell active="grades" name={session.user.name} role={session.user.role} locale={locale}>
      <div className="app-page-wrap workflow-results">
        <header className="app-page-header">
          <div>
            <p className="eyebrow">{labels.eyebrow}</p>
            <h1>{t.resultTitle}</h1>
            <p>{t.resultDescription}</p>
          </div>
          <a className="button button-secondary" href={`/api/v1/me/results/export?${query}`}>
            {t.exportCsv}
          </a>
        </header>
        <section className="admin-panel">
          <form action="/student/grades" className="workflow-result-filters" method="get">
            <label htmlFor="results-course">
              {labels.course}
              <select id="results-course" name="course" defaultValue={course}>
                <option value="">{labels.allCourses}</option>
                {courses.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="results-kind">
              {t.kindLabel}
              <select id="results-kind" name="kind" defaultValue={kind}>
                <option value="">{t.allKinds}</option>
                {resultKinds.map((item) => (
                  <option key={item} value={item}>
                    {t.kind[item]}
                  </option>
                ))}
              </select>
            </label>
            <button className="button button-muted" type="submit">
              {t.show}
            </button>
            {course || kind ? (
              <Link className="admin-inline-link" href="/student/grades">
                {t.resetFilters}
              </Link>
            ) : null}
          </form>
          {filtered.length ? (
            <div className="student-grades-summary">
              <div>
                <strong>
                  {average}
                  {scores.length ? " / 100" : ""}
                </strong>
                <span>{t.average}</span>
              </div>
              <div>
                <strong>{filtered.length}</strong>
                <span>{labels.gradedCount}</span>
              </div>
            </div>
          ) : null}
          {scores.length ? <p className="workflow-help">{t.averageNotice}</p> : null}
          {finalRows.length ? (
            <div className="workflow-final-results">
              <h2>{t.officialResults}</h2>
              <p className="workflow-help">{t.officialNotice}</p>
              <ul className="dashboard-list">
                {finalRows.map((row) => (
                  <li key={row.id}>
                    <div>
                      <strong>{row.courseTitle}</strong>
                      {row.feedback ? <span>{row.feedback}</span> : null}
                    </div>
                    <b>{score(row)}</b>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {rows.length ? (
            <div className="gradebook-table-wrap">
              <table className="gradebook-table">
                <caption className="sr-only">{t.resultTitle}</caption>
                <thead>
                  <tr>
                    <th scope="col">{labels.course}</th>
                    <th scope="col">{t.kindLabel}</th>
                    <th scope="col">{t.item}</th>
                    <th scope="col">{labels.score}</th>
                    <th scope="col">{labels.comment}</th>
                    <th scope="col">{labels.date}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={`${row.kind}:${row.id}`}>
                      <td>{row.courseTitle}</td>
                      <td>{t.kind[row.kind]}</td>
                      <td>
                        {row.href ? (
                          <Link href={row.href}>{row.title ?? t.kind[row.kind]}</Link>
                        ) : (
                          (row.title ?? t.kind[row.kind])
                        )}
                        {row.attemptNo ? (
                          <small className="workflow-attempt">
                            {t.attempt} {row.attemptNo}
                          </small>
                        ) : null}
                      </td>
                      <td>{score(row)}</td>
                      <td>{row.feedback ?? "—"}</td>
                      <td>
                        {new Date(row.date).toLocaleDateString(dateLocale, {
                          timeZone: "Asia/Almaty",
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="course-material-empty">
              {results.length ? t.emptyFilter : t.emptyResults}
            </p>
          )}
          {pageCount > 1 ? (
            <nav className="workflow-pagination" aria-label={t.page}>
              {page > 1 ? (
                <Link className="button button-muted" href={pageHref(page - 1)}>
                  {t.previous}
                </Link>
              ) : (
                <span />
              )}
              <span>
                {t.page} {page} {t.of} {pageCount}
              </span>
              {page < pageCount ? (
                <Link className="button button-muted" href={pageHref(page + 1)}>
                  {t.next}
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </section>
        <Link className="admin-inline-link" href="/student">
          {labels.back}
        </Link>
      </div>
    </AppShell>
  );
}
