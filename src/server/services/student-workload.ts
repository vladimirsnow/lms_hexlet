import { getPrisma } from "@/lib/db/prisma";
import { ApiError } from "@/lib/http/api-error";
import type { Actor } from "@/server/auth/session";
import { isDeadlinePassed } from "./deadlines";

type AssignmentTask = {
  id: string;
  title: string;
  dueAt: Date | null;
  allowLate: boolean;
  allowResubmission: boolean;
  maxAttempts: number;
  course: { title: string };
  submissions: { status: string; attemptNo: number }[];
};

export function classifyWorkload(assignments: AssignmentTask[], now = new Date()) {
  let awaiting = 0;
  const tasks = assignments
    .flatMap((assignment) => {
      const latest = assignment.submissions[0];
      if (latest?.status === "SUBMITTED") {
        awaiting++;
        return [];
      }
      if (latest?.status === "GRADED") return [];
      const revision = latest?.status === "RETURNED" || latest?.status === "RESUBMISSION_REQUIRED";
      const overdue = isDeadlinePassed(assignment.dueAt, now);
      const canRetry =
        !revision || (assignment.allowResubmission && latest.attemptNo < assignment.maxAttempts);
      return [
        {
          ...assignment,
          revision,
          overdue,
          blockedByDeadline: overdue && !assignment.allowLate,
          blockedByAttempts: !canRetry,
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(b.overdue) - Number(a.overdue) ||
        Number(b.revision) - Number(a.revision) ||
        (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) ||
        a.title.localeCompare(b.title),
    );
  const waiting = assignments
    .filter((assignment) => assignment.submissions[0]?.status === "SUBMITTED")
    .map((assignment) => ({
      ...assignment,
      revision: false,
      overdue: false,
      blockedByDeadline: false,
      blockedByAttempts: false,
    }));
  return {
    waiting,
    tasks,
    pending: tasks.length,
    overdue: tasks.filter((task) => task.overdue).length,
    awaiting,
  };
}

export async function getStudentWorkload(actor: Actor, now = new Date()) {
  if (actor.role !== "STUDENT") throw new ApiError(403, "FORBIDDEN", "Задания доступны студенту.");
  const assignments = await getPrisma().assignment.findMany({
    where: {
      status: "PUBLISHED",
      deletedAt: null,
      course: {
        status: "PUBLISHED",
        deletedAt: null,
        enrollments: { some: { studentId: actor.id, status: "ACTIVE" } },
      },
    },
    select: {
      id: true,
      title: true,
      dueAt: true,
      allowLate: true,
      maxAttempts: true,
      allowResubmission: true,
      course: { select: { title: true } },
      submissions: {
        where: { studentId: actor.id },
        orderBy: { attemptNo: "desc" },
        take: 1,
        select: { status: true, attemptNo: true },
      },
    },
  });
  return classifyWorkload(assignments, now);
}
