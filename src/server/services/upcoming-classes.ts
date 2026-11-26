import { ApiError } from "@/lib/http/api-error";
import type { Actor } from "@/server/auth/session";
import { listScheduleEntries } from "./schedule";
import { getImportedSchedule } from "./schedule-import";

type ManualClass = Awaited<ReturnType<typeof listScheduleEntries>>[number];
type ImportedClass = NonNullable<
  Awaited<ReturnType<typeof getImportedSchedule>>
>["entries"][number];
export type UpcomingClass = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  title: string;
  groupName: string;
  room: string | null;
};

export function collegeClock(now: Date) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Almaty",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (name: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === name)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    time: `${part("hour")}:${part("minute")}`,
  };
}

export function buildUpcomingClasses(
  manual: ManualClass[],
  imported: ImportedClass[],
  now = new Date(),
): UpcomingClass[] {
  const clock = collegeClock(now);
  const slots = new Map<string, UpcomingClass>();
  const lastDay = new Date(Date.parse(clock.date) + 6 * 86400000).toISOString().slice(0, 10);
  for (let offset = 0; offset < 7; offset++) {
    const day = new Date(Date.parse(clock.date) + offset * 86400000);
    const date = day.toISOString().slice(0, 10);
    for (const entry of manual) {
      if (
        (day.getUTCDay() || 7) !== entry.dayOfWeek ||
        date < entry.term.startsOn ||
        date > entry.term.endsOn
      )
        continue;
      const startMonday = new Date(entry.term.startsOn);
      startMonday.setUTCDate(startMonday.getUTCDate() - ((startMonday.getUTCDay() + 6) % 7));
      const week = Math.floor((day.getTime() - startMonday.getTime()) / 604800000) + 1;
      if (
        (entry.weekPattern === "ODD" && week % 2 !== 1) ||
        (entry.weekPattern === "EVEN" && week % 2 !== 0)
      )
        continue;
      if (date === clock.date && entry.endTime <= clock.time) continue;
      slots.set(`${entry.group.id}:${date}:${entry.startTime}`, {
        id: `manual:${entry.id}:${date}`,
        date,
        startTime: entry.startTime,
        endTime: entry.endTime,
        title: entry.course.title,
        groupName: entry.group.name,
        room: entry.room,
      });
    }
  }
  for (const entry of imported) {
    if (
      !entry.groupId ||
      entry.date < clock.date ||
      entry.date > lastDay ||
      (entry.date === clock.date && entry.endTime <= clock.time)
    )
      continue;
    slots.set(`${entry.groupId}:${entry.date}:${entry.startTime}`, {
      id: `import:${entry.groupId}:${entry.date}:${entry.startTime}`,
      date: entry.date,
      startTime: entry.startTime,
      endTime: entry.endTime,
      title: entry.subject,
      groupName: entry.groupName,
      room: entry.room,
    });
  }
  return [...slots.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.startTime.localeCompare(b.startTime) ||
      a.groupName.localeCompare(b.groupName),
  );
}

export async function getUpcomingClasses(actor: Actor, now = new Date()) {
  if (actor.role !== "STUDENT" && actor.role !== "TEACHER")
    throw new ApiError(
      403,
      "FORBIDDEN",
      "Расписание кабинета доступно студентам и преподавателям.",
    );
  const [manual, imported] = await Promise.all([
    listScheduleEntries(actor),
    getImportedSchedule(actor),
  ]);
  return buildUpcomingClasses(manual, imported?.entries ?? [], now);
}
