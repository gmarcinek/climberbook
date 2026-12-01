import { careAppliesToWard, careSubjectOf, parseCareGroup } from './careGroups';

export type CareEventLite = { date: string; groupId: string };

/**
 * Who has care on each planned day, as on the dashboard: for one ward its
 * individual care overrides the shared plan; for the whole family the shared
 * plan wins.
 */
export const careSubjectsByDate = (
  events: CareEventLite[],
  options: { wardId: string | null; selfId: string },
) => {
  const byDate = new Map<string, { subject: string; specific: boolean }>();
  events.forEach((event) => {
    if (!careAppliesToWard(event.groupId, options.wardId)) return;
    const specific =
      event.groupId !== 'ALTERNATING' && Boolean(parseCareGroup(event.groupId)?.wardId);
    const current = byDate.get(event.date);
    if (
      current &&
      (options.wardId ? current.specific && !specific : !current.specific && specific)
    ) {
      return;
    }
    byDate.set(event.date, { subject: careSubjectOf(event.groupId, options.selfId), specific });
  });
  return new Map([...byDate].map(([date, value]) => [date, value.subject]));
};

const nextDay = (date: string) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
};

export type CareStats = {
  /** Days counted (between the first and last planned day inside the range). */
  days: number;
  bySubject: Record<string, number>;
  /** Changes of the caregiver from one day to the next. */
  handovers: number;
  /** Longest unbroken stretch per caregiver, in days. */
  longest: Record<string, number>;
  months: Array<{ month: string; bySubject: Record<string, number> }>;
};

/**
 * Care days per caregiver between `from` and `to` (inclusive). Days inside the
 * planned span without an entry belong to `fallbackSubject` (the other parent),
 * like on the calendar.
 */
export const careStats = (
  events: CareEventLite[],
  options: {
    wardId: string | null;
    selfId: string;
    fallbackSubject: string;
    from: string;
    to: string;
  },
): CareStats => {
  const subjects = careSubjectsByDate(events, options);
  const planned = [...subjects.keys()].sort();
  const stats: CareStats = { days: 0, bySubject: {}, handovers: 0, longest: {}, months: [] };
  if (!planned.length) return stats;
  const start = planned[0] > options.from ? planned[0] : options.from;
  const end = planned[planned.length - 1] < options.to ? planned[planned.length - 1] : options.to;
  const months = new Map<string, Record<string, number>>();
  let previous: string | null = null;
  let run = 0;
  for (let day = start; day <= end; day = nextDay(day)) {
    const subject = subjects.get(day) ?? options.fallbackSubject;
    stats.days += 1;
    stats.bySubject[subject] = (stats.bySubject[subject] ?? 0) + 1;
    const month = months.get(day.slice(0, 7)) ?? {};
    month[subject] = (month[subject] ?? 0) + 1;
    months.set(day.slice(0, 7), month);
    if (previous !== null && previous !== subject) stats.handovers += 1;
    run = previous === subject ? run + 1 : 1;
    stats.longest[subject] = Math.max(stats.longest[subject] ?? 0, run);
    previous = subject;
  }
  stats.months = [...months].map(([month, bySubject]) => ({ month, bySubject }));
  return stats;
};
