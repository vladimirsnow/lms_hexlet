import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { StudentTaskList } from "@/components/student-task-list";
import { auth } from "@/lib/auth";
import { normalizeLocale } from "@/lib/i18n";
import { getWorkflowCopy } from "@/lib/workflow-copy";
import { getStudentWorkload } from "@/server/services/student-workload";

export const dynamic = "force-dynamic";
export default async function StudentTasksPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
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
  const [workload, query] = await Promise.all([getStudentWorkload(actor), searchParams]);
  const locale = normalizeLocale(session.user.locale),
    t = getWorkflowCopy(locale);
  const filter = query.filter === "overdue" || query.filter === "awaiting" ? query.filter : "todo";
  const tasks =
    filter === "awaiting"
      ? workload.waiting
      : filter === "overdue"
        ? workload.tasks.filter((task) => task.overdue)
        : workload.tasks;
  const tabs = [
    { key: "todo", title: t.toDo, count: workload.pending },
    { key: "overdue", title: t.overdue, count: workload.overdue },
    { key: "awaiting", title: t.awaiting, count: workload.awaiting },
  ];
  return (
    <AppShell active="tasks" name={session.user.name} role={session.user.role} locale={locale}>
      <div className="app-page-wrap workflow-results">
        <header className="app-page-header">
          <div>
            <p className="eyebrow">{t.toDo}</p>
            <h1>{t.tasks}</h1>
          </div>
        </header>
        <nav className="workflow-task-filters" aria-label={t.tasks}>
          {tabs.map((tab) => (
            <Link
              key={tab.key}
              href={`/student/tasks?filter=${tab.key}`}
              aria-current={filter === tab.key ? "page" : undefined}
              className={filter === tab.key ? "button button-primary" : "button button-muted"}
            >
              {tab.title} · {tab.count}
            </Link>
          ))}
        </nav>
        <section className="admin-panel">
          {tasks.length ? (
            <StudentTaskList tasks={tasks} locale={locale} waiting={filter === "awaiting"} />
          ) : (
            <p className="admin-empty-state">{filter === "todo" ? t.noTasks : t.emptyFilter}</p>
          )}
        </section>
      </div>
    </AppShell>
  );
}
