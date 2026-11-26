import Link from "next/link";
import { getMessages, type AppLocale } from "@/lib/i18n";
import { getWorkflowCopy } from "@/lib/workflow-copy";
import type { getStudentWorkload } from "@/server/services/student-workload";

export function StudentTaskList({
  tasks,
  locale,
  waiting = false,
}: {
  tasks: Awaited<ReturnType<typeof getStudentWorkload>>["tasks"];
  locale: AppLocale;
  waiting?: boolean;
}) {
  const t = getWorkflowCopy(locale),
    labels = getMessages(locale).dashboard.student;
  const format = new Intl.DateTimeFormat(
    locale === "kk" ? "kk-KZ" : locale === "en" ? "en-GB" : "ru-RU",
    { timeZone: "Asia/Almaty", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" },
  );
  return (
    <ul className="dashboard-list workflow-task-list">
      {tasks.map((task) => (
        <li key={task.id}>
          <div>
            <strong>{task.title}</strong>
            <span>
              {task.course.title} · {task.dueAt ? format.format(task.dueAt) : t.noDeadline}
            </span>
            {task.overdue ? <span className="workflow-warning">{t.overdue}</span> : null}
            {task.revision ? <span>{t.resubmit}</span> : null}
            {waiting ? <span>{t.awaiting}</span> : null}
            {task.blockedByDeadline ? (
              <span>{t.deadlinePassed}</span>
            ) : task.blockedByAttempts ? (
              <span>{t.limitReached}</span>
            ) : null}
          </div>
          <Link href={`/assignments/${task.id}`}>
            {waiting || task.blockedByDeadline || task.blockedByAttempts
              ? labels.open
              : labels.complete}
          </Link>
        </li>
      ))}
    </ul>
  );
}
