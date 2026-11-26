import { getPrisma } from "@/lib/db/prisma";
import { ApiError } from "@/lib/http/api-error";
import type { Actor } from "@/server/auth/session";
import { getMyGrades } from "@/server/services/assignments";
import { getMyLessonGrades } from "@/server/services/lesson-grades";

export const resultKinds = ["assignment", "lesson", "quiz", "final"] as const;
export type ResultKind = (typeof resultKinds)[number];
export type StudentResult = {
  id: string;
  kind: ResultKind;
  courseKey: string;
  courseTitle: string;
  title: string | null;
  href: string | null;
  score: number | null;
  maxScore: number | null;
  label: string | null;
  feedback: string | null;
  date: string;
  attemptNo: number | null;
};

export function resultPercent(result: StudentResult): number | null {
  if (
    result.score === null ||
    result.maxScore === null ||
    result.maxScore <= 0 ||
    !Number.isFinite(result.maxScore) ||
    !Number.isFinite(result.score)
  )
    return null;
  return (result.score / result.maxScore) * 100;
}

export function selectResults(results: StudentResult[], course?: string, kind?: string) {
  return results.filter(
    (result) => (!course || result.courseKey === course) && (!kind || result.kind === kind),
  );
}

export async function getStudentResults(actor: Actor): Promise<StudentResult[]> {
  if (actor.role !== "STUDENT")
    throw new ApiError(403, "FORBIDDEN", "Личные результаты доступны студенту.");
  const prisma = getPrisma();
  const [assignments, lessons, quizzes, finals] = await Promise.all([
    getMyGrades(actor),
    getMyLessonGrades(actor),
    prisma.testAttempt.findMany({
      where: {
        studentId: actor.id,
        status: "GRADED",
        test: {
          deletedAt: null,
          status: { in: ["PUBLISHED", "CLOSED"] },
          course: { deletedAt: null },
        },
      },
      select: {
        id: true,
        score: true,
        maxScore: true,
        gradedAt: true,
        submittedAt: true,
        startedAt: true,
        attemptNo: true,
        test: {
          select: {
            id: true,
            title: true,
            status: true,
            course: { select: { id: true, title: true, status: true } },
          },
        },
      },
      orderBy: [{ gradedAt: "desc" }, { id: "asc" }],
    }),
    prisma.finalGrade.findMany({
      where: { studentId: actor.id, course: { deletedAt: null } },
      select: {
        id: true,
        score: true,
        gradeLabel: true,
        comment: true,
        setAt: true,
        course: { select: { id: true, title: true } },
      },
      orderBy: [{ setAt: "desc" }, { id: "asc" }],
    }),
  ]);
  return [
    ...assignments.map((grade): StudentResult => ({
      id: grade.id,
      kind: "assignment",
      courseKey: grade.assignment.course.id,
      courseTitle: grade.assignment.course.title,
      title: grade.assignment.title,
      href:
        grade.assignment.course.status === "PUBLISHED" && grade.assignment.status === "PUBLISHED"
          ? `/assignments/${grade.assignment.id}`
          : null,
      score: grade.score === null ? null : Number(grade.score),
      maxScore: Number(grade.assignment.maxScore),
      label: null,
      feedback: grade.feedback,
      date: (grade.gradedAt ?? new Date(0)).toISOString(),
      attemptNo: grade.attemptNo,
    })),
    ...lessons.map((grade): StudentResult => ({
      id: grade.id,
      kind: "lesson",
      courseKey: grade.courseKey,
      courseTitle: grade.courseTitle,
      title: null,
      href: null,
      score: grade.value,
      maxScore: 100,
      label: null,
      feedback: null,
      date: `${grade.date}T00:00:00.000Z`,
      attemptNo: null,
    })),
    ...quizzes.map((grade): StudentResult => ({
      id: grade.id,
      kind: "quiz",
      courseKey: grade.test.course.id,
      courseTitle: grade.test.course.title,
      title: grade.test.title,
      href:
        grade.test.course.status === "PUBLISHED" && grade.test.status === "PUBLISHED"
          ? `/tests/${grade.test.id}`
          : null,
      score: grade.score === null ? null : Number(grade.score),
      maxScore: Number(grade.maxScore),
      label: null,
      feedback: null,
      date: (grade.gradedAt ?? grade.submittedAt ?? grade.startedAt).toISOString(),
      attemptNo: grade.attemptNo,
    })),
    ...finals.map((grade): StudentResult => ({
      id: grade.id,
      kind: "final",
      courseKey: grade.course.id,
      courseTitle: grade.course.title,
      title: null,
      href: null,
      score: grade.score === null ? null : Number(grade.score),
      maxScore: 100,
      label: grade.gradeLabel,
      feedback: grade.comment,
      date: grade.setAt.toISOString(),
      attemptNo: null,
    })),
  ].sort(
    (a, b) =>
      b.date.localeCompare(a.date) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id),
  );
}
