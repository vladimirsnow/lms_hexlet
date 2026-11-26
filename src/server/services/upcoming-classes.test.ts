import { describe, expect, it, vi } from "vitest";

vi.mock("./schedule", () => ({ listScheduleEntries: vi.fn() }));
vi.mock("./schedule-import", () => ({ getImportedSchedule: vi.fn() }));
import { buildUpcomingClasses, collegeClock } from "./upcoming-classes";

type Manual = Parameters<typeof buildUpcomingClasses>[0][number];
type Imported = Parameters<typeof buildUpcomingClasses>[1][number];
const manual = (overrides: Partial<Manual> = {}): Manual =>
  ({
    id: "one",
    dayOfWeek: 4,
    startTime: "09:00",
    endTime: "10:00",
    weekPattern: "EVERY",
    term: { startsOn: "2026-11-23", endsOn: "2026-12-20" },
    group: { id: "g", name: "Group" },
    course: { title: "Course" },
    room: "101",
    ...overrides,
  }) as Manual;

describe("upcoming classes in college time", () => {
  it("uses Almaty dates across UTC midnight and excludes classes that have ended", () => {
    expect(collegeClock(new Date("2026-11-25T20:00:00Z"))).toEqual({
      date: "2026-11-26",
      time: "01:00",
    });
    expect(buildUpcomingClasses([manual()], [], new Date("2026-11-26T05:00:00Z"))).toEqual([]);
    expect(buildUpcomingClasses([manual()], [], new Date("2026-11-26T04:30:00Z"))).toHaveLength(1);
  });

  it("applies Monday-based odd/even weeks and the term boundary", () => {
    const odd = manual({ weekPattern: "ODD" });
    const even = manual({ id: "two", weekPattern: "EVEN" });
    expect(buildUpcomingClasses([odd, even], [], new Date("2026-11-26T00:00Z"))[0].id).toContain(
      "one",
    );
    expect(buildUpcomingClasses([odd, even], [], new Date("2026-12-03T00:00Z"))[0].id).toContain(
      "two",
    );
    expect(buildUpcomingClasses([odd], [], new Date("2026-12-24T00:00Z"))).toEqual([]);
  });

  it("prefers an imported replacement for the same slot without merging other groups", () => {
    const imported = {
      date: "2026-11-26",
      groupId: "g",
      groupName: "Group",
      startTime: "09:00",
      endTime: "10:00",
      subject: "Replacement",
      room: "202",
    } as Imported;
    const result = buildUpcomingClasses(
      [manual(), manual({ id: "other", group: { id: "g2", name: "Other" } } as Partial<Manual>)],
      [imported, { ...imported, date: "2026-12-03" }],
      new Date("2026-11-26T00:00Z"),
    );
    expect(result).toHaveLength(2);
    expect(result.find((item) => item.groupName === "Group")).toMatchObject({
      title: "Replacement",
      room: "202",
    });
  });
});
