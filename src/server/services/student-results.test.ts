import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/server/auth/session";

const mocks = vi.hoisted(() => ({
  assignments: vi.fn(),
  lessons: vi.fn(),
  tests: vi.fn(),
  finals: vi.fn(),
}));
vi.mock("./assignments", () => ({ getMyGrades: mocks.assignments }));
vi.mock("./lesson-grades", () => ({ getMyLessonGrades: mocks.lessons }));
vi.mock("@/lib/db/prisma", () => ({
  getPrisma: () => ({
    testAttempt: { findMany: mocks.tests },
    finalGrade: { findMany: mocks.finals },
  }),
}));
import { getStudentResults, resultPercent, selectResults } from "./student-results";
const actor = { id: "student-a", role: "STUDENT" } as Actor;

describe("unified personal results", () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => mock.mockReset().mockResolvedValue([]));
  });

  it("combines four kinds without losing zero scores, attempt history or final labels", async () => {
    mocks.assignments.mockResolvedValue([
      {
        id: "a",
        score: "0",
        feedback: "Review",
        gradedAt: new Date("2026-11-20Z"),
        attemptNo: 2,
        assignment: {
          id: "a1",
          title: "Work",
          status: "PUBLISHED",
          maxScore: "20",
          course: { id: "c", title: "Course", status: "PUBLISHED" },
        },
      },
    ]);
    mocks.lessons.mockResolvedValue([
      { id: "l", value: 81, date: "2026-11-21", courseKey: "c", courseTitle: "Course" },
    ]);
    mocks.tests.mockResolvedValue([
      {
        id: "q",
        score: "8",
        maxScore: "10",
        gradedAt: new Date("2026-11-22Z"),
        attemptNo: 1,
        test: {
          id: "t",
          title: "Test",
          status: "PUBLISHED",
          course: { id: "c", title: "Course", status: "PUBLISHED" },
        },
      },
    ]);
    mocks.finals.mockResolvedValue([
      {
        id: "f",
        score: "90",
        gradeLabel: "Passed",
        comment: "Approved",
        setAt: new Date("2026-11-23Z"),
        course: { id: "c", title: "Course" },
      },
    ]);
    const results = await getStudentResults(actor);
    expect(results.map((row) => row.kind)).toEqual(["final", "quiz", "lesson", "assignment"]);
    expect(results[0].label).toBe("Passed");
    expect(resultPercent(results[3])).toBe(0);
    expect(resultPercent(results[1])).toBe(80);
    expect(selectResults(results, "c", "quiz")).toHaveLength(1);
    expect(selectResults(results, "other")).toHaveLength(0);
    expect(results[3].attemptNo).toBe(2);
  });

  it("rejects staff access before any result query", async () => {
    await expect(getStudentResults({ ...actor, role: "TEACHER" })).rejects.toMatchObject({
      status: 403,
    });
    expect(mocks.tests).not.toHaveBeenCalled();
  });

  it("does not create a broken test link after its course is archived", async () => {
    mocks.tests.mockResolvedValue([
      {
        id: "q",
        score: "1",
        maxScore: "1",
        gradedAt: new Date(),
        attemptNo: 1,
        test: {
          id: "t",
          title: "Test",
          status: "CLOSED",
          course: { id: "c", title: "Archived", status: "ARCHIVED" },
        },
      },
    ]);
    expect((await getStudentResults(actor))[0].href).toBeNull();
  });
});
