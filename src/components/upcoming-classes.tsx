import Link from "next/link";
import type { AppLocale } from "@/lib/i18n";
import { getWorkflowCopy } from "@/lib/workflow-copy";
import type { UpcomingClass } from "@/server/services/upcoming-classes";

export function UpcomingClasses({
  classes,
  locale,
  teacher = false,
}: {
  classes: UpcomingClass[];
  locale: AppLocale;
  teacher?: boolean;
}) {
  const t = getWorkflowCopy(locale);
  const format = new Intl.DateTimeFormat(
    locale === "kk" ? "kk-KZ" : locale === "en" ? "en-GB" : "ru-RU",
    { timeZone: "Asia/Almaty", weekday: "short", day: "numeric", month: "short" },
  );
  return (
    <section className="admin-panel workflow-upcoming">
      <div className="admin-panel-heading">
        <div>
          <p className="eyebrow">{t.withinWeek}</p>
          <h2>{teacher ? t.groupClasses : t.upcomingClasses}</h2>
        </div>
        <Link className="admin-inline-link" href="/schedule">
          {t.openSchedule}
        </Link>
      </div>
      {classes.length ? (
        <ul className="dashboard-list">
          {classes.slice(0, 6).map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <span>
                  {format.format(new Date(`${item.date}T12:00:00Z`))} · {item.startTime}–
                  {item.endTime}
                </span>
                <span>
                  {item.groupName}
                  {item.room ? ` · ${t.room}: ${item.room}` : ""}
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="admin-empty-state">{t.noClasses}</p>
      )}
    </section>
  );
}
