import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { BookOpen, CalendarDays, ClipboardCheck } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { getPrisma } from "@/lib/db/prisma";
import { getMessages, normalizeLocale } from "@/lib/i18n";
import { StudentTaskList } from "@/components/student-task-list";
import { UpcomingClasses } from "@/components/upcoming-classes";
import { getWorkflowCopy } from "@/lib/workflow-copy";
import { getStudentResults } from "@/server/services/student-results";
import { getStudentWorkload } from "@/server/services/student-workload";
import { getUpcomingClasses } from "@/server/services/upcoming-classes";
import { isUserRole } from "@/server/policies/users";

export const dynamic = "force-dynamic";

export default async function StudentHomePage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || session.user.status !== "ACTIVE") redirect("/login");
  if (session.user.mustChangePassword) redirect("/change-password");
  if (!isUserRole(session.user.role) || session.user.role !== "STUDENT") redirect("/dashboard");
  const locale = normalizeLocale(session.user.locale);
  const copy = getMessages(locale).dashboard.student;
  const dateLocale = locale === "ru" ? "ru-RU" : locale === "kk" ? "kk-KZ" : "en-US";

  const t = getWorkflowCopy(locale);
  const actor = {
    id: session.user.id,
    name: session.user.name,
    email: session.user.email,
    role: session.user.role,
    status: "ACTIVE" as const,
    mustChangePassword: false,
  };
  const prisma = getPrisma();
  const now = new Date();
  const [courses, workload, results, classes] = await Promise.all([
    prisma.course.findMany({
      where: {
        status: "PUBLISHED",
        deletedAt: null,
        enrollments: { some: { studentId: session.user.id, status: "ACTIVE" } },
      },
      include: {
        subject: { select: { nameRu: true, nameKk: true, nameEn: true } },
        term: { select: { name: true } },
        academicYear: { select: { name: true } },
        specialty: { select: { code: true } },
      },
      orderBy: { title: "asc" },
    }),
    getStudentWorkload(actor, now),
    getStudentResults(actor),
    getUpcomingClasses(actor, now),
  ]);

  const upcomingAssignments = workload.tasks.slice(0, 8);
  const recentGrades = results.slice(0, 5);

  return (
    <AppShell
      active="overview"
      name={session.user.name}
      role={session.user.role}
      locale={session.user.locale}
    >
      <div className="app-page-wrap student-dashboard">
        <header className="student-dashboard-hero">
          <div className="student-dashboard-hero-copy">
            <p className="eyebrow">{copy.eyebrow}</p>
            <h1>
              {copy.greeting}, {session.user.firstName}
            </h1>
            <p>{copy.intro}</p>
            <div className="student-dashboard-actions">
              <Link className="button button-primary" href="/schedule">
                <CalendarDays aria-hidden="true" size={17} /> {copy.openSchedule}
              </Link>
              <Link className="button button-on-hero" href="/student/grades">
                <ClipboardCheck aria-hidden="true" size={17} /> {copy.openGrades}
              </Link>
            </div>
          </div>
          <div className="student-dashboard-hero-card">
            <span className="student-dashboard-hero-icon">
              <BookOpen aria-hidden="true" size={23} />
            </span>
            <span>{copy.learning}</span>
            <strong>{courses.length}</strong>
            <small>{copy.activeCourses(courses.length)}</small>
          </div>
        </header>

        <section className="student-dashboard-stats" aria-label={copy.learning}>
          <article>
            <span className="student-dashboard-stat-icon student-stat-purple">
              <BookOpen aria-hidden="true" size={18} />
            </span>
            <div>
              <strong>{workload.pending}</strong>
              <span>{t.toDo}</span>
            </div>
          </article>
          <article>
            <span className="student-dashboard-stat-icon student-stat-orange">
              <CalendarDays aria-hidden="true" size={18} />
            </span>
            <div>
              <strong>{workload.overdue}</strong>
              <span>{t.overdue}</span>
            </div>
          </article>
          <article>
            <span className="student-dashboard-stat-icon student-stat-green">
              <ClipboardCheck aria-hidden="true" size={18} />
            </span>
            <div>
              <strong>{workload.awaiting}</strong>
              <span>{t.awaiting}</span>
            </div>
          </article>
        </section>

        <div className="student-dashboard-content">
          <section className="admin-panel student-dashboard-panel">
            <div className="admin-panel-heading">
              <div>
                <p className="eyebrow">{copy.next}</p>
                <h2>{t.tasks}</h2>
              </div>
              <Link className="admin-inline-link" href="/student/tasks">
                {t.tasks}
              </Link>
            </div>
            {upcomingAssignments.length ? (
              <StudentTaskList tasks={upcomingAssignments} locale={locale} />
            ) : (
              <p className="admin-empty-state">{t.noTasks}</p>
            )}
          </section>

          <div className="student-dashboard-sidebar">
            <UpcomingClasses classes={classes} locale={locale} />
            <section className="admin-panel student-dashboard-panel">
              <div className="admin-panel-heading">
                <div>
                  <p className="eyebrow">{copy.learning}</p>
                  <h2>{copy.courses}</h2>
                </div>
              </div>
              {courses.length ? (
                <ul className="student-course-list">
                  {courses.map((course) => (
                    <li key={course.id}>
                      <span className="student-course-icon">
                        <BookOpen aria-hidden="true" size={17} />
                      </span>
                      <div>
                        <strong>{course.title}</strong>
                        <span>
                          {(locale === "kk"
                            ? course.subject.nameKk
                            : locale === "en"
                              ? course.subject.nameEn
                              : null) ?? course.subject.nameRu}
                          {` · ${course.term.name}`}
                        </span>
                      </div>
                      <Link
                        aria-label={`${copy.goToCourse}: ${course.title}`}
                        href={`/courses/${course.slug}`}
                      >
                        →
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="admin-empty-state">{copy.noCourses}</p>
              )}
            </section>

            <section className="admin-panel student-dashboard-panel">
              <div className="admin-panel-heading">
                <div>
                  <p className="eyebrow">{copy.results}</p>
                  <h2>{t.latest}</h2>
                </div>
              </div>
              {recentGrades.length ? (
                <ul className="dashboard-list student-grade-list">
                  {recentGrades.map((submission) => (
                    <li key={`${submission.kind}:${submission.id}`}>
                      <div>
                        <strong>{submission.title ?? t.kind[submission.kind]}</strong>
                        <span>
                          {submission.courseTitle}
                          {` · ${new Date(submission.date).toLocaleDateString(dateLocale, { timeZone: "Asia/Almaty", day: "2-digit", month: "short" })}`}
                          {` · ${t.kind[submission.kind]}`}
                        </span>
                      </div>
                      <b>
                        {submission.label ??
                          `${submission.score?.toLocaleString(dateLocale) ?? "—"} / ${submission.maxScore ?? "—"}`}
                      </b>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="admin-empty-state">{copy.noGrades}</p>
              )}
              <Link className="admin-inline-link" href="/student/grades">
                {t.openResults}
              </Link>
            </section>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
