import { getPrisma } from "@/lib/db/prisma";
import { ApiError } from "@/lib/http/api-error";
import type { Actor } from "@/server/auth/session";

export async function getTeacherReviewQueue(actor: Actor, groupId?: string) {
  if (actor.role !== "TEACHER")
    throw new ApiError(403, "FORBIDDEN", "Очередь проверки доступна преподавателю.");
  const prisma = getPrisma();
  const student = {
    deletedAt: null,
    ...(groupId ? { groupMemberships: { some: { groupId, leftAt: null } } } : {}),
  };
  const course = {
    deletedAt: null,
    status: { not: "ARCHIVED" as const },
    teacherAssignments: { some: { teacherId: actor.id } },
    ...(groupId ? { enrollments: { some: { groupId, status: "ACTIVE" as const } } } : {}),
  };
  const assignmentWhere = {
    status: "SUBMITTED" as const,
    student,
    assignment: { deletedAt: null, course },
  };
  const quizWhere = { status: "NEEDS_REVIEW" as const, student, test: { deletedAt: null, course } };
  const [assignmentCount, quizCount, assignments, quizzes] = await Promise.all([
    prisma.submission.count({ where: assignmentWhere }),
    prisma.testAttempt.count({ where: quizWhere }),
    prisma.submission.findMany({
      where: assignmentWhere,
      select: {
        id: true,
        submittedAt: true,
        student: { select: { name: true } },
        assignment: { select: { id: true, title: true, course: { select: { title: true } } } },
      },
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      take: 8,
    }),
    prisma.testAttempt.findMany({
      where: quizWhere,
      select: {
        id: true,
        submittedAt: true,
        student: { select: { name: true } },
        test: { select: { id: true, title: true, course: { select: { title: true } } } },
      },
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      take: 8,
    }),
  ]);
  const items = [
    ...assignments.map((item) => ({
      id: item.id,
      kind: "assignment" as const,
      title: item.assignment.title,
      courseTitle: item.assignment.course.title,
      student: item.student.name,
      submittedAt: item.submittedAt,
      href: `/assignments/${item.assignment.id}#submission-${item.id}`,
    })),
    ...quizzes.map((item) => ({
      id: item.id,
      kind: "quiz" as const,
      title: item.test.title,
      courseTitle: item.test.course.title,
      student: item.student.name,
      submittedAt: item.submittedAt,
      href: `/tests/${item.test.id}`,
    })),
  ]
    .sort(
      (a, b) =>
        (a.submittedAt?.getTime() ?? 0) - (b.submittedAt?.getTime() ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 8);
  return { total: assignmentCount + quizCount, assignmentCount, quizCount, items };
}
