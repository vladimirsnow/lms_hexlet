import { describe, expect, it } from "vitest";
import { classifyWorkload } from "./student-workload";

const now = new Date("2026-11-26T10:00:00Z");
const task = (id: string, status?: string, dueAt: Date | null = now) => ({
  id,
  title: id,
  dueAt,
  allowLate: false,
  allowResubmission: true,
  maxAttempts: 2,
  course: { title: "Course" },
  submissions: status ? [{ status, attemptNo: 1 }] : [],
});

describe("student action queue", () => {
  it("counts every pending task rather than the displayed preview and excludes submitted/graded work", () => {
    const result = classifyWorkload(
      [
        ...Array.from({ length: 12 }, (_, i) => task(String(i))),
        task("sent", "SUBMITTED"),
        task("graded", "GRADED"),
      ],
      now,
    );
    expect(result.pending).toBe(12);
    expect(result.awaiting).toBe(1);
    expect(result.overdue).toBe(0);
  });

  it("keeps overdue and returned work visible and explains unavailable resubmissions", () => {
    const past = new Date(now.getTime() - 1);
    const result = classifyWorkload(
      [
        task("no deadline", undefined, null),
        { ...task("revision", "RETURNED", past), maxAttempts: 1 },
        task("future", "DRAFT", new Date(now.getTime() + 1)),
      ],
      now,
    );
    expect(result.overdue).toBe(1);
    expect(result.tasks[0]).toMatchObject({
      id: "revision",
      revision: true,
      blockedByDeadline: true,
      blockedByAttempts: true,
    });
    expect(result.tasks.at(-1)?.id).toBe("no deadline");
  });

  it("uses the latest attempt even when older attempts were graded", () => {
    const result = classifyWorkload(
      [
        {
          ...task("retry", "DRAFT"),
          submissions: [
            { status: "DRAFT", attemptNo: 2 },
            { status: "GRADED", attemptNo: 1 },
          ],
        },
      ],
      now,
    );
    expect(result.pending).toBe(1);
  });
});
