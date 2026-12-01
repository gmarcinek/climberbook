import { careAppliesToWard, careSubjectOf, parseCareGroup } from './careGroups';

export type CareDayEvent = { date: string; groupId: string };

/**
 * Uninterrupted care of one caregiver within a ward's lane. `planned` is false
 * for days without any plan (filled with the fallback caregiver).
 */
export type CareSegment = { subject: string; from: string; to: string; days: number; planned: boolean };

/**
 * One planned caregiver's turn (wards merged when identical), with who hands it
 * over and who takes it next; null when the neighbouring days have no plan.
 */
export type CareTurn = CareSegment & {
  previous: string | null;
  next: string | null;
  wardIds: (string | null)[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`);
const toDate = (time: number) => new Date(time).toISOString().slice(0, 10);

export const daysBetween = (from: string, to: string) =>
  Math.round((toTime(to) - toTime(from)) / DAY_MS);

/**
 * Caregiver for every day of one ward (null = every ward together). A ward's
 * individual care overrides the shared plan; the family-wide lane prefers the
 * shared plan. Days without care fall back to `fallbackSubject` as unplanned.
 */
export function careLane(
  events: CareDayEvent[],
  options: {
    wardId: string | null;
    start: string;
    end: string;
    selfSubject: string;
    fallbackSubject: string;
  },
): CareSegment[] {
  const { wardId, start, end, selfSubject, fallbackSubject } = options;
  const byDate = new Map<string, { subject: string; specific: boolean }>();
  for (const event of events) {
    if (event.date < start || event.date > end) continue;
    if (!careAppliesToWard(event.groupId, wardId)) continue;
    const specific =
      event.groupId !== 'ALTERNATING' && Boolean(parseCareGroup(event.groupId)?.wardId);
    const current = byDate.get(event.date);
    if (current && (wardId ? current.specific && !specific : !current.specific && specific)) {
      continue;
    }
    byDate.set(event.date, { subject: careSubjectOf(event.groupId, selfSubject), specific });
  }

  const segments: CareSegment[] = [];
  for (let time = toTime(start); time <= toTime(end); time += DAY_MS) {
    const date = toDate(time);
    const care = byDate.get(date);
    const subject = care?.subject ?? fallbackSubject;
    const planned = Boolean(care);
    const last = segments.at(-1);
    if (last && last.subject === subject && last.planned === planned) {
      last.to = date;
      last.days += 1;
    } else {
      segments.push({ subject, from: date, to: date, days: 1, planned });
    }
  }
  return segments;
}

/**
 * Care turns of all lanes in date order; identical turns of several wards are
 * listed once. Turns that ended before `since` are dropped.
 */
export function careTurns(
  lanes: { wardId: string | null; segments: CareSegment[] }[],
  since: string,
): CareTurn[] {
  const byKey = new Map<string, CareTurn>();
  for (const { wardId, segments } of lanes) {
    segments.forEach((segment, index) => {
      if (!segment.planned || segment.to < since) return;
      const neighbour = (other?: CareSegment) => (other?.planned ? other.subject : null);
      const previous = neighbour(segments[index - 1]);
      const next = neighbour(segments[index + 1]);
      const key = `${segment.from}|${segment.to}|${segment.subject}|${previous}|${next}`;
      const existing = byKey.get(key);
      if (existing) existing.wardIds.push(wardId);
      else byKey.set(key, { ...segment, previous, next, wardIds: [wardId] });
    });
  }
  return [...byKey.values()].sort(
    (left, right) => left.from.localeCompare(right.from) || left.to.localeCompare(right.to),
  );
}
