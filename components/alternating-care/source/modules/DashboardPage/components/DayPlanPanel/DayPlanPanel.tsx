'use client';

import { CalendarEvent, CalendarEventType } from '@api/db/types';
import { deleteCareEvent } from '@api/db/events/careEventsApi';
import { useAppContext } from '@app/AppContext';
import { cssZoom } from '@utils/cssZoom';
import { useAppSearchParams } from '@utils/useAppSearchParams';
import { useBreakpoints } from '@utils/useBreakpoints';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import dayjs from 'dayjs';
import CalendarEventAvatar from '@components/Calendar/components/CalendarEventAvatar/CalendarEventAvatar';
import {
  AlignLeft,
  ArrowLeftRight,
  CalendarDays,
  Clock3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns2,
  Expand,
  PencilLine,
  Plus,
  Shrink,
  Tag,
  Wallet,
  X,
} from 'lucide-react';
import { colorBlueGreen700, darkenColor, getTextColor } from '@utils/color';
import { getEventTypeIcon } from '@utils/eventTypeIcons';
import { useCaregivers, useCaregiverColors } from '@utils/useCaregiverColors';
import { otherParentSubjectId, useOtherParent } from '@utils/useOtherParent';
import { useCareWards } from '@utils/useCareWards';
import { wardAvatarSubject } from '@utils/careWards';
import { careSubjectOf, parseCareGroup } from '@utils/careGroups';
import { useCareAvatars } from '@utils/useCareAvatars';
import { useCareHandoffMode } from '@utils/useCareHandoffMode';
import {
  CARE_EXPENSES_QUERY_KEY,
  CareExpense,
  ExpenseStatus,
  expenseColor,
  expenseStatus,
  formatSignedAmount,
  formatTotals,
  listCareExpenses,
} from '@utils/careExpenses';
import { ExpenseDialog } from '@components/Expenses/ExpenseDialog';
import { FittedEventBody } from './FittedEventBody';
import { getEventTypeColor } from '../DashboardEventForm/eventTypeColors';
import { useQuery } from '@tanstack/react-query';
import classNames from 'classnames';
import { toast } from 'react-toastify';
import { createPortal } from 'react-dom';
import { EventEditorForm } from './EventEditorForm';
import styles from './DayPlanPanel.module.scss';

// 'next7' is a rolling 7 days from the focused date (not a calendar week).
type PlanRange = 'day' | 'week' | 'next7' | 'month';

// Expenses with their own date show as point entries; their group id is virtual.
const EXPENSE_EVENT_PREFIX = 'expense:';

const expenseStatusLabels: Record<Exclude<ExpenseStatus, null>, { pl: string; en: string }> = {
  confirmed: { pl: 'Potwierdzone', en: 'Confirmed' },
  planned: { pl: 'Zaplanowane', en: 'Planned' },
  unconfirmed: { pl: 'Brak potwierdzenia', en: 'Not confirmed' },
};

interface DayPlanPanelProps {
  events: CalendarEvent[];
  selectedDates: Set<string>;
  planWidth: number;
  onDatesChange: (dates: string[]) => void;
  onEventsUpdated: () => void;
  onChangeWidth: (width: number) => void;
  noteRequest?: number;
  /** Incrementing value opens the new event form. */
  eventRequest?: number;
  noteEditRequest?: { event: CalendarEvent; key: number };
  saveRedirectPath?: string;
  showWidthControls?: boolean;
  /** Shows a minimize button next to the width toggle. */
  onMinimize?: () => void;
  modalEventEditor?: boolean;
  weekListView?: boolean;
  monthWeekColumns?: boolean;
  /** Desktop dashboard: offer only day and week ranges. */
  hideMonthRange?: boolean;
  /** Hides the "N days selected" badge in the topbar. */
  hideSelectionInfo?: boolean;
  /** Slide-down strip on top of the topbar: selected days + add button. */
  selectionBar?: boolean;
  /** Replaces the topbar add button with a per-day add action in tiles. */
  dayAddActions?: boolean;
  /** Wards whose custody bars are shown (all when omitted). */
  visibleWardIds?: string[];
  allowPastNavigation?: boolean;
  onVisibleRangeChange?: (start: string, end: string) => void;
  initialRange?: PlanRange;
  /** Desktop: the page-level Plan/Lessons tabs rendered inside the header. */
  headerTabs?: ReactNode;
}

const COMPACT_WIDTH = 470;
const WIDE_WIDTH = 650;
const TIMELINE_EMPTY_SLOT_HEIGHT = 14;
const TIMELINE_ACTIVE_SLOT_HEIGHT = 32;
const TIMELINE_ACTIVE_START_SLOT = 14;
const TIMELINE_ACTIVE_END_SLOT = 42;
const TIMELINE_EVENT_MIN_HEIGHT = 96;
const TIMELINE_SLOTS = 48;
const ALL_DAY_ROW_HEIGHT = 44;
const ALL_DAY_ROW_GAP = 4;
// Bottom padding of sticky all-day blocks; keeps them opaque down to the grid.
const ALL_DAY_BLOCK_GAP = 10;
// Beyond this, the sticky all-day block scrolls internally instead of growing.
const MAX_VISIBLE_ALL_DAY_ROWS = 3;
// Hour labels sit this far above their slot line (see .timeSlot > span).
const TIME_LABEL_OVERHANG = 8;
// On phones today's "now" line is scrolled this far below the top edge.
const NOW_LINE_TOP_GAP = 48;

function allDayBlockHeight(rows: number) {
  return rows > 0
    ? rows * ALL_DAY_ROW_HEIGHT + (rows - 1) * ALL_DAY_ROW_GAP
    : 0;
}

// Hour range of one 30-minute timeline slot, e.g. "11:30 – 12:00".
function slotHourRange(slot: number) {
  const format = (minute: number) =>
    minute >= 1440
      ? '24:00'
      : `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(
          minute % 60,
        ).padStart(2, '0')}`;
  return `${format(slot * 30)} – ${format((slot + 1) * 30)}`;
}

export function monthsInRange(start: string, end: string) {
  const months: string[] = [];
  for (
    let month = dayjs(start).startOf('month');
    !month.isAfter(dayjs(end), 'month');
    month = month.add(1, 'month')
  ) {
    months.push(month.format('YYYY-MM-DD'));
  }
  return months;
}
const typeLabels: Record<string, { pl: string; en: string }> = {
  [CalendarEventType.Event]: { pl: 'Wydarzenie', en: 'Event' },
  [CalendarEventType.Trip]: { pl: 'Wyjazd', en: 'Trip' },
  [CalendarEventType.Birthday]: { pl: 'Urodziny', en: 'Birthday' },
  [CalendarEventType.Medical]: { pl: 'Zdrowie', en: 'Health' },
  [CalendarEventType.School]: { pl: 'Szkoła', en: 'School' },
  [CalendarEventType.Camp]: { pl: 'Wyjazd', en: 'Camp' },
  [CalendarEventType.Culinary]: { pl: 'Kulinarne', en: 'Culinary' },
  [CalendarEventType.Coffee]: { pl: 'Kawa', en: 'Coffee' },
  [CalendarEventType.Cinema]: { pl: 'Kino', en: 'Cinema' },
  [CalendarEventType.Sport]: { pl: 'Sport', en: 'Sport' },
  [CalendarEventType.Shopping]: { pl: 'Zakupy', en: 'Shopping' },
  [CalendarEventType.Holiday]: { pl: 'Święta', en: 'Holidays' },
  [CalendarEventType.Vacation]: { pl: 'Wakacje', en: 'Vacation' },
  [CalendarEventType.Errands]: { pl: 'Sprawy', en: 'Errands' },
  [CalendarEventType.Tutoring]: { pl: 'Korepetycje', en: 'Tutoring' },
  [CalendarEventType.Work]: { pl: 'Praca', en: 'Work' },
  [CalendarEventType.Phone]: { pl: 'Telefon', en: 'Phone call' },
  [CalendarEventType.Party]: { pl: 'Impreza', en: 'Party' },
  [CalendarEventType.Culture]: { pl: 'Kultura', en: 'Culture' },
  [CalendarEventType.Outing]: { pl: 'Wyjście', en: 'Outing' },
  [CalendarEventType.Extracurricular]: {
    pl: 'Zajęcia dodatkowe',
    en: 'Activities',
  },
  [CalendarEventType.Expense]: { pl: 'Wydatek', en: 'Expense' },
  [CalendarEventType.Todo]: { pl: 'Notatka', en: 'Note' },
};

function formatDate(date: string, language: 'pl' | 'en', withWeekday = true) {
  return new Intl.DateTimeFormat(language === 'pl' ? 'pl-PL' : 'en-GB', {
    weekday: withWeekday ? 'long' : undefined,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(dayjs(date).toDate());
}

// Compact period label with short month names, the year split off so it can
// be styled like the calendar month heading.
function shortPeriodLabel(
  range: PlanRange,
  current: string,
  start: string,
  end: string,
  language: 'pl' | 'en',
) {
  const locale = language === 'pl' ? 'pl-PL' : 'en-GB';
  const dayMonth = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
  });
  const capitalize = (text: string) =>
    text.charAt(0).toUpperCase() + text.slice(1);
  if (range === 'day') {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(
      dayjs(current).toDate(),
    );
    return {
      text: `${capitalize(weekday)}, ${dayMonth.format(dayjs(current).toDate())}`,
      year: dayjs(current).format('YYYY'),
    };
  }
  const startYear = dayjs(start).format('YYYY');
  const endYear = dayjs(end).format('YYYY');
  return {
    text: `${dayMonth.format(dayjs(start).toDate())}${
      startYear !== endYear ? ` ${startYear}` : ''
    } – ${dayMonth.format(dayjs(end).toDate())}`,
    year: endYear,
  };
}

function formatDateParts(date: string, language: 'pl' | 'en') {
  return new Intl.DateTimeFormat(language === 'pl' ? 'pl-PL' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(dayjs(date).toDate());
}

function eventColor(event: CalendarEvent) {
  return event.style?.background ?? '#2d8dbf';
}

function eventTime(event: CalendarEvent) {
  if (event.startTime === undefined) return null;
  const value = Number(event.startTime);
  const date = value > 1440 ? new Date(value) : new Date(0, 0, 1, 0, value);
  const start = `${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`;

  if (event.endTime === undefined) return start;
  const endValue = Number(event.endTime);
  const endDate =
    endValue > 1440 ? new Date(endValue) : new Date(0, 0, 1, 0, endValue);
  const end = `${String(endDate.getHours()).padStart(2, '0')}:${String(
    endDate.getMinutes(),
  ).padStart(2, '0')}`;
  return `${start} – ${end}`;
}

function layoutRanges(ranges: Array<{ id: string; start: number; end: number }>) {
  const layouts = new Map<string, { lane: number; columns: number }>();
  const sorted = [...ranges].sort(
    (left, right) =>
      left.start - right.start ||
      left.end - right.end,
  );
  let group: Array<{ id: string; start: number; end: number }> = [];
  let groupEnd = -1;

  const placeGroup = () => {
    const laneEnds: number[] = [];
    const placed = group.map((range) => {
      const { start, end } = range;
      let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = end;
      return { range, lane };
    });
    const columns = Math.max(1, laneEnds.length);
    placed.forEach(({ range, lane }) =>
      layouts.set(range.id, { lane, columns }),
    );
    group = [];
    groupEnd = -1;
  };

  sorted.forEach((range) => {
    const { start, end } = range;
    if (group.length > 0 && start >= groupEnd) placeGroup();
    group.push(range);
    groupEnd = Math.max(groupEnd, end);
  });
  if (group.length > 0) placeGroup();

  return layouts;
}

type DaySegment = { start: number; end: number };

// Multi-day timed events start on the first day and end on the last day.
function buildDaySegments(events: CalendarEvent[]) {
  const datesByGroup = new Map<string, Set<string>>();
  for (const event of events) {
    if (event.startTime === undefined) continue;
    const dates = datesByGroup.get(event.groupId) ?? new Set<string>();
    dates.add(event.date);
    datesByGroup.set(event.groupId, dates);
  }
  const segments = new Map<string, DaySegment>();
  for (const event of events) {
    if (event.startTime === undefined) continue;
    const dates = datesByGroup.get(event.groupId);
    const hasPrevious = Boolean(
      dates?.has(dayjs(event.date).subtract(1, 'day').format('YYYY-MM-DD')),
    );
    const hasNext = Boolean(
      dates?.has(dayjs(event.date).add(1, 'day').format('YYYY-MM-DD')),
    );
    const start = hasPrevious ? 0 : event.startTime;
    let end = hasNext ? 1440 : (event.endTime ?? event.startTime + 30);
    if (end <= start) end = Math.min(1440, start + 15);
    segments.set(event.id, { start, end });
  }
  return segments;
}

function daySegment(
  event: CalendarEvent,
  segments: Map<string, DaySegment>,
): DaySegment {
  const start = event.startTime ?? 0;
  return (
    segments.get(event.id) ?? { start, end: event.endTime ?? start + 30 }
  );
}

function layoutTimedEvents(
  events: CalendarEvent[],
  segments: Map<string, DaySegment>,
) {
  return layoutRanges(
    events.map((event) => {
      const segment = daySegment(event, segments);
      return {
        id: event.id,
        start: Math.floor(segment.start / 30),
        end: Math.ceil(segment.end / 30),
      };
    }),
  );
}

// One all-day lane cell of a week day; null keeps the lane's row empty.
type AllDayLaneCell = {
  event: CalendarEvent;
  isStart: boolean;
  isEnd: boolean;
} | null;

export function DayPlanPanel({
  events: calendarEvents,
  selectedDates,
  planWidth,
  onDatesChange,
  onEventsUpdated,
  onChangeWidth,
  noteRequest = 0,
  eventRequest = 0,
  noteEditRequest,
  saveRedirectPath,
  showWidthControls = true,
  onMinimize,
  modalEventEditor = false,
  weekListView: weekListViewProp = false,
  monthWeekColumns: monthWeekColumnsProp = false,
  hideMonthRange: hideMonthRangeProp = false,
  hideSelectionInfo = false,
  selectionBar = false,
  dayAddActions = false,
  visibleWardIds,
  initialRange = 'day',
  allowPastNavigation = false,
  onVisibleRangeChange,
  headerTabs,
}: DayPlanPanelProps) {
  const { language, user } = useAppContext();
  const { searchParams } = useAppSearchParams();
  // Phones: day, week and month are all tile lists.
  const { isMobile } = useBreakpoints();
  const weekListView = weekListViewProp || isMobile;
  const monthWeekColumns = monthWeekColumnsProp && !isMobile;
  // Phones keep the month range: the mobile menu links to ?range=month.
  const hideMonthRange = hideMonthRangeProp && !isMobile;
  const today = dayjs().format('YYYY-MM-DD');
  const clampToToday = (date: string) =>
    !allowPastNavigation && date < today ? today : date;
  const selectedDate = [...selectedDates].sort()[0];
  const [focusedDate, setFocusedDate] = useState(
    selectedDate ? clampToToday(selectedDate) : today,
  );
  const [range, setRange] = useState<PlanRange>(initialRange);
  // Phones show a single day as a compact list instead of the hourly timeline.
  const dayTimeline = range === 'day' && !isMobile;
  // Week and +7 share the 7-day layouts (grid, custody rows, navigation step).
  const isWeekLike = range === 'week' || range === 'next7';
  const [isEventFormVisible, setIsEventFormVisible] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent>();
  const [detailEvent, setDetailEvent] = useState<CalendarEvent>();
  const DetailEventIcon = getEventTypeIcon(detailEvent?.type);
  // Per-group expense totals shown on event chips and in the details modal.
  const expensesQuery = useQuery({
    queryKey: [...CARE_EXPENSES_QUERY_KEY, 'all'],
    queryFn: () => listCareExpenses(),
  });
  const expenseTotals = useMemo(() => {
    const byGroup = new Map<string, CareExpense[]>();
    (expensesQuery.data ?? []).forEach((expense) => {
      const key =
        expense.groupId ?? (expense.date ? `${EXPENSE_EVENT_PREFIX}${expense.id}` : null);
      if (!key) return;
      byGroup.set(key, [...(byGroup.get(key) ?? []), expense]);
    });
    return new Map(
      [...byGroup].map(([groupId, list]) => [
        groupId,
        list.length === 1
          ? formatSignedAmount(list[0], `self:${user.id}`, language)
          : formatTotals(list, language),
      ]),
    );
  }, [expensesQuery.data, language, user.id]);
  const expensesById = useMemo(
    () => new Map((expensesQuery.data ?? []).map((expense) => [expense.id, expense])),
    [expensesQuery.data],
  );
  const [editedExpense, setEditedExpense] = useState<CareExpense>();
  // Expenses, alimony and recurring payments with their own date, coloured by
  // their proof state (planned / confirmed / overdue without confirmation).
  const events = useMemo(() => {
    const todayKey = dayjs().format('YYYY-MM-DD');
    const expenseEvents = (expensesQuery.data ?? [])
      .filter((expense) => expense.date && !expense.groupId)
      .map((expense): CalendarEvent => {
        const background =
          expenseColor(expense, todayKey) ?? getEventTypeColor(CalendarEventType.Expense);
        const startTime = expense.time ?? undefined;
        return {
          id: `${EXPENSE_EVENT_PREFIX}${expense.id}`,
          groupId: `${EXPENSE_EVENT_PREFIX}${expense.id}`,
          date: expense.date as string,
          type: CalendarEventType.Expense,
          issuer: 'expense',
          creationTime: expense.createdAt,
          name:
            expense.name ||
            (expense.kind === 'alimony'
              ? language === 'en'
                ? 'Alimony'
                : 'Alimenty'
              : language === 'en'
                ? 'Expense'
                : 'Wydatek'),
          description: expense.description,
          startTime,
          style: { background, color: '#FFFFFF', startTime },
        };
      });
    return expenseEvents.length ? [...calendarEvents, ...expenseEvents] : calendarEvents;
  }, [calendarEvents, expensesQuery.data, language]);
  const expenseOfEvent = (event?: CalendarEvent) =>
    event?.groupId.startsWith(EXPENSE_EVENT_PREFIX)
      ? expensesById.get(event.groupId.slice(EXPENSE_EVENT_PREFIX.length))
      : undefined;
  const detailExpense = expenseOfEvent(detailEvent);
  // Who has care today and when the next handover is (per the loaded data).
  const { wards } = useCareWards();
  const caregivers = useCaregivers();
  const caregiverColors = useCaregiverColors();
  const { profile: otherParent } = useOtherParent();
  const { getAvatar } = useCareAvatars();
  const { mode: handoffMode, hour: handoffHour } = useCareHandoffMode();
  const custody = useMemo(() => {
    const ownerByDate = new Map<string, string>();
    // Care that applies to every ward (no `~<ward>` suffix).
    const sharedOwnerByDate = new Map<string, string>();
    // Per-ward care (`CARE:<subject>~<ward>`) overrides shared care.
    const ownerByWardDate = new Map<string, string>();
    let lastKnownDate = '';
    for (const event of events) {
      if (event.type !== CalendarEventType.Alternating) continue;
      if (event.date > lastKnownDate) lastKnownDate = event.date;
      const subject =
        event.groupId === 'ALTERNATING' ||
        event.groupId.startsWith('CARE:self:')
          ? `self:${user.id}`
          : careSubjectOf(event.groupId, `self:${user.id}`);
      const wardId =
        event.groupId === 'ALTERNATING'
          ? null
          : parseCareGroup(event.groupId)?.wardId;
      if (wardId) {
        ownerByWardDate.set(`${wardId}|${event.date}`, subject);
        if (!ownerByDate.has(event.date)) ownerByDate.set(event.date, subject);
      } else {
        ownerByDate.set(event.date, subject);
        sharedOwnerByDate.set(event.date, subject);
      }
    }
    // A ward/day without a care event simply has no cell: "no care" is never
    // inferred here from missing data.
    const ownerOf = (date: string, wardId: string | null) =>
      wardId
        ? ownerByWardDate.get(`${wardId}|${date}`) ??
          sharedOwnerByDate.get(date)
        : ownerByDate.get(date);
    const selfColor =
      Object.entries(caregiverColors).find(([key]) =>
        key.startsWith('self:'),
      )?.[1] ?? colorBlueGreen700;
    // Days without a care event stay blank (no colour, no label).
    const colorOf = (subject?: string) =>
      !subject
        ? 'transparent'
        : subject.startsWith('self:')
          ? selfColor
          : (caregiverColors[subject] ?? '#9b8d9b');
    const nameOf = (subject?: string) =>
      !subject
        ? ''
        : subject.startsWith('self:')
          ? user.name || (language === 'pl' ? 'Ja' : 'Me')
          : caregivers.find((item) => item.subjectId === subject)?.name ||
            ((subject.startsWith('other:') ||
              (otherParent && subject === otherParentSubjectId(otherParent))) &&
              otherParent?.name) ||
            (language === 'pl' ? 'Opiekun' : 'Caregiver');
    const todayDate = dayjs().format('YYYY-MM-DD');
    return {
      hasData: ownerByDate.size > 0,
      ownerByDate,
      ownerOf,
      colorOf,
      nameOf,
      today: todayDate,
    };
  }, [
    caregiverColors,
    caregivers,
    events,
    language,
    otherParent,
    user.id,
    user.name,
    wards,
  ]);
  const [isDeleting, setIsDeleting] = useState(false);
  const [newEventType, setNewEventType] = useState<CalendarEventType>();
  const [draftStartTime, setDraftStartTime] = useState<number>();
  const [draftEndTime, setDraftEndTime] = useState<number>();
  const [currentMinute, setCurrentMinute] = useState(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  });
  const planBodyRef = useRef<HTMLDivElement>(null);
  const lastSelectionRef = useRef<string[]>([]);
  // Collapses the week view's sticky strip (custody + all-day events).
  const [isTopStripCollapsed, setIsTopStripCollapsed] = useState(false);
  // Avatar bubble for the custody strip: photo when set, initial otherwise.
  const custodyAvatar = (src: string | null, name: string) =>
    src ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img className={styles.custodyAvatar} src={src} alt='' />
    ) : (
      <span className={styles.custodyAvatar}>{(name || '?').charAt(0)}</span>
    );
  // Custody strip of one rendered day: a cell per ward in the caregiver's
  // colour; adjacent days of the same block merge into one visual tile.
  // Two-line caregiver label: role on top, the name below (ellipsis if long).
  const custodyCaregiver = (name: string) => (
    <span className={styles.custodyCaregiver}>
      <span className={styles.custodyRole}>
        {isPolish ? 'Opiekun' : 'Caregiver'}
      </span>
      <span className={styles.custodyLabelText}>{name}</span>
    </span>
  );
  // Ward avatar + name, followed by a separator.
  const custodyWard = (ward: { id?: string; name?: string }) => (
    <>
      {custodyAvatar(
        getAvatar('other', wardAvatarSubject(ward.id ?? '')),
        ward.name ?? '',
      )}
      <span
        className={classNames(styles.custodyLabelText, styles.custodyWardName)}
      >
        {ward.name}
      </span>
      <span className={styles.custodySeparator} aria-hidden>
        |
      </span>
    </>
  );
  const renderDayCustody = (
    date: string,
    options?: {
      ghost?: boolean;
      label?: boolean;
      // Split handover day: ward on the outgoing segment, only the new
      // caregiver on the incoming one.
      splitLabels?: boolean;
      trailing?: boolean;
    },
  ) => {
    if (!custody.hasData) return null;
    // Each ward may follow its own plan; shared care applies to all.
    const cellState = (wardId: string | null) => {
      const subject = custody.ownerOf(date, wardId);
      const previous = custody.ownerOf(
        dayjs(date).subtract(1, 'day').format('YYYY-MM-DD'),
        wardId,
      );
      const upcoming = custody.ownerOf(
        dayjs(date).add(1, 'day').format('YYYY-MM-DD'),
        wardId,
      );
      const isStart = subject !== previous;
      const isEnd = subject !== upcoming;
      const background = custody.colorOf(subject);
      const caregiverName = custody.nameOf(subject);
      // A handover day: the previous caregiver hands care over to a new one.
      const isHandover = isStart && Boolean(previous) && Boolean(subject);
      const previousColor = custody.colorOf(previous);
      const previousName = custody.nameOf(previous);
      const splitHandover =
        isHandover && (handoffMode === 'half-day' || handoffMode === 'hourly');
      // In split modes the outgoing colour keeps flowing into the handover
      // day, so the day before it bridges the gap instead of rounding off.
      const bridgesIntoNext =
        isEnd &&
        Boolean(upcoming) &&
        (handoffMode === 'half-day' || handoffMode === 'hourly');
      // Hourly mode places the split at the handoff hour's position in the
      // day; half-day splits in the middle.
      const splitPercent = (() => {
        if (handoffMode !== 'hourly') return 50;
        const [hours = 0, minutes = 0] = handoffHour.split(':').map(Number);
        return Math.min(94, Math.max(6, ((hours * 60 + minutes) / 1440) * 100));
      })();
      const cellStyle = options?.ghost
        ? undefined
        : splitHandover
          ? ({
              // Segments are painted by ::before/::after so each end can get
              // its own rounded corners and darker border.
              background: 'transparent',
              color: getTextColor(background),
              '--split-pos': `${splitPercent}%`,
              '--prev-fill': previousColor,
              '--prev-border': darkenColor(previousColor),
              '--next-fill': background,
              '--next-border': darkenColor(background),
            } as CSSProperties)
          : ({
              background,
              color: getTextColor(background),
              '--cell-border': darkenColor(background),
              '--cell-fill': background,
            } as CSSProperties);
      return {
        subject,
        previous,
        upcoming,
        isStart,
        isEnd,
        caregiverName,
        isHandover,
        previousColor,
        previousName,
        splitHandover,
        bridgesIntoNext,
        cellStyle,
      };
    };
    return (
      <div
        className={classNames(styles.dayCustody, {
          [styles.dayCustodyGhost]: options?.ghost,
        })}
        aria-hidden={options?.ghost || undefined}
      >
        {(wards.length
          ? wards.filter(
              (ward) =>
                (!visibleWardIds ||
                  (ward.id && visibleWardIds.includes(ward.id))) &&
                Boolean(ward.id && custody.ownerOf(date, ward.id)),
            )
          : custody.ownerOf(date, null)
            ? [null]
            : []
        ).map((ward) => {
          const {
            subject,
            previous,
            upcoming,
            isStart,
            isEnd,
            caregiverName,
            isHandover,
            previousColor,
            previousName,
            splitHandover,
            bridgesIntoNext,
            cellStyle,
          } = cellState(ward?.id ?? null);
          return (
          <div
            key={ward?.id ?? 'all'}
            className={classNames(styles.dayCustodyCell, {
              [styles.custodyStart]: isStart && !splitHandover,
              [styles.custodyEnd]: isEnd && !bridgesIntoNext,
              [styles.custodyRowStart]:
                Boolean(options?.label) && !isStart && !options?.ghost,
              [styles.custodyRowEnd]:
                Boolean(options?.trailing) && !isEnd && !options?.ghost,
              [styles.custodyHandoverDay]:
                isHandover && handoffMode === 'simplified' && !options?.ghost,
              [styles.custodySplitDay]: splitHandover && !options?.ghost,
              [styles.custodyBeforeHandover]:
                isEnd &&
                Boolean(upcoming) &&
                Boolean(subject) &&
                handoffMode === 'simplified' &&
                !options?.ghost,
            })}
            style={cellStyle}
            data-mine={
              (!options?.ghost && subject?.startsWith('self:')) || undefined
            }
            data-prev-mine={
              (splitHandover &&
                !options?.ghost &&
                previous?.startsWith('self:')) ||
              undefined
            }
            title={`${ward ? `${ward.name} · ` : ''}${caregiverName}`}
          >
            {options?.splitLabels && splitHandover && !options?.ghost && (
              <>
                <span
                  className={styles.custodyLabel}
                  style={{ color: getTextColor(previousColor) }}
                >
                  {ward && custodyWard(ward)}
                  {custodyCaregiver(previousName)}
                </span>
                <span
                  className={classNames(
                    styles.custodyLabel,
                    styles.custodyLabelNext,
                  )}
                >
                  {custodyCaregiver(caregiverName)}
                </span>
              </>
            )}
            {(options?.label || isStart) &&
              !options?.ghost &&
              !(options?.splitLabels && splitHandover) && (
                <span className={styles.custodyLabel}>
                  {ward && custodyWard(ward)}
                  {custodyCaregiver(caregiverName)}
                </span>
              )}
            {isEnd &&
              Boolean(upcoming) &&
              handoffMode === 'simplified' &&
              !options?.ghost && (
                <span
                  className={styles.custodyHandoverCluster}
                  title={`${caregiverName} → ${custody.nameOf(upcoming)}`}
                >
                  <ArrowLeftRight size={14} aria-hidden />
                </span>
              )}
            {splitHandover && !options?.ghost && (
              <>
                <span className={styles.custodySplitAccent} aria-hidden />
                <span
                  className={classNames(
                    styles.custodySplitAccent,
                    styles.custodySplitAccentNext,
                  )}
                  aria-hidden
                />
                <span
                  className={styles.custodyHandoverMid}
                  title={`${previousName} → ${caregiverName}`}
                >
                  {handoffMode === 'hourly' && <b>{handoffHour}</b>}
                  <ArrowLeftRight size={13} aria-hidden />
                </span>
              </>
            )}
          </div>
          );
        })}
      </div>
    );
  };
  const [formStartDate, setFormStartDate] = useState(
    selectedDate ?? dayjs().format('YYYY-MM-DD'),
  );
  const [formEndDate, setFormEndDate] = useState(
    selectedDate ?? dayjs().format('YYYY-MM-DD'),
  );
  const [isEndDateChosen, setIsEndDateChosen] = useState(false);
  const selectedDatesKey = [...selectedDates].sort().join('|');
  const currentDate = focusedDate;
  const isWide = planWidth >= 500;
  const isPolish = language === 'pl';

  useEffect(() => {
    if (selectedDate) setFocusedDate(clampToToday(selectedDate));
  }, [selectedDate, today, allowPastNavigation]);

  // Phones open on today's day plan unless the URL asks for a range
  // (the mobile menu links to ?range=day|week|month).
  const rangeParam = searchParams.get('range');
  const urlRange: PlanRange | null =
    rangeParam === 'day' ||
    rangeParam === 'week' ||
    rangeParam === 'next7' ||
    rangeParam === 'month'
      ? rangeParam
      : null;
  const isMobileDefaultApplied = useRef(false);
  useEffect(() => {
    if (!isMobile || isMobileDefaultApplied.current) return;
    isMobileDefaultApplied.current = true;
    setRange(urlRange ?? 'day');
    setFocusedDate(today);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobile]);
  useEffect(() => {
    if (urlRange) setRange(urlRange);
  }, [urlRange]);
  useEffect(() => {
    if (hideMonthRange && range === 'month') setRange('week');
  }, [hideMonthRange, range]);

  useEffect(() => {
    const dates = selectedDatesKey ? selectedDatesKey.split('|') : [];
    if (dates.length === 0) return;
    setFormStartDate(dates[0]);
    setFormEndDate(dates[dates.length - 1]);
  }, [selectedDatesKey]);

  useEffect(() => {
    const updateCurrentMinute = () => {
      const now = new Date();
      setCurrentMinute(now.getHours() * 60 + now.getMinutes());
    };
    const interval = window.setInterval(updateCurrentMinute, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const rangeBounds = useMemo(() => {
    if (range === 'month') {
      const naturalStart = dayjs(currentDate)
        .startOf('month')
        .format('YYYY-MM-DD');
      return {
        start: clampToToday(naturalStart),
        end: dayjs(currentDate).endOf('month').format('YYYY-MM-DD'),
      };
    }
    if (range === 'week') {
      const day = dayjs(currentDate).day();
      const start = dayjs(currentDate).subtract((day + 6) % 7, 'day');
      const naturalStart = start.format('YYYY-MM-DD');
      return {
        start: clampToToday(naturalStart),
        end: start.add(6, 'day').format('YYYY-MM-DD'),
      };
    }
    if (range === 'next7') {
      return {
        start: currentDate,
        end: dayjs(currentDate).add(6, 'day').format('YYYY-MM-DD'),
      };
    }
    return { start: currentDate, end: currentDate };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDate, range, today, allowPastNavigation]);

  useEffect(() => {
    if (!onVisibleRangeChange) return;
    if (range === 'month' && monthWeekColumns) {
      const monthStart = dayjs(currentDate).startOf('month');
      onVisibleRangeChange(
        monthStart
          .subtract((monthStart.day() + 6) % 7, 'day')
          .format('YYYY-MM-DD'),
        dayjs(currentDate).endOf('month').format('YYYY-MM-DD'),
      );
      return;
    }
    onVisibleRangeChange(rangeBounds.start, rangeBounds.end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeBounds.start, rangeBounds.end, range, monthWeekColumns]);

  const visibleEvents = useMemo(
    () =>
      events
        .filter(
          (event) =>
            event.type !== CalendarEventType.Alternating &&
            event.type !== CalendarEventType.Todo &&
            (allowPastNavigation || event.date >= today) &&
            event.date >= rangeBounds.start &&
            event.date <= rangeBounds.end,
        )
        .sort(
          (left, right) =>
            left.date.localeCompare(right.date) ||
            (left.startTime ?? 0) - (right.startTime ?? 0) ||
            left.creationTime - right.creationTime,
        ),
    [events, range, rangeBounds.end, rangeBounds.start, today],
  );
  const daySegments = useMemo(() => buildDaySegments(events), [events]);
  const groupedEvents = useMemo(() => {
    return visibleEvents.reduce<
      Array<{ date: string; events: CalendarEvent[] }>
    >((groups, event) => {
      const last = groups.at(-1);
      if (last?.date === event.date) last.events.push(event);
      else groups.push({ date: event.date, events: [event] });
      return groups;
    }, []);
  }, [visibleEvents]);

  useEffect(() => {
    if (!isWide || isEventFormVisible) return;
    let frame = 0;
    const scrollToStart = () => {
      const body = planBodyRef.current;
      const scale = body?.querySelector<HTMLElement>('[data-time-scale="true"]');
      if (!body || !scale) return;
      const defaultStart = scale.querySelector<HTMLElement>(
        '[data-timeline-default-start="true"]',
      );
      // Phones: today's day plan opens at "now", with the rest of the day below.
      const nowLine =
        isMobile && range === 'day'
          ? scale.querySelector<HTMLElement>('[data-current-time-line="true"]')
          : null;
      const anchor = nowLine ?? defaultStart;
      if (!anchor) return;
      const stickyDayLabel = body.querySelector<HTMLElement>(
        '[data-sticky-day-label="true"]',
      );
      const allDayRow = body.querySelector<HTMLElement>(
        '[data-all-day-row="true"]',
      );
      const stickyOffset =
        (stickyDayLabel?.offsetHeight ?? 0) +
        (allDayRow?.offsetHeight ?? 0) +
        (nowLine ? NOW_LINE_TOP_GAP : TIME_LABEL_OVERHANG);
      const target = Math.max(
        0,
        body.scrollTop +
          (scale.getBoundingClientRect().top -
            body.getBoundingClientRect().top) /
            cssZoom(body) +
          anchor.offsetTop -
          stickyOffset,
      );
      body.style.removeProperty('padding-bottom');
      const baseBottomPadding =
        Number.parseFloat(window.getComputedStyle(body).paddingBottom) || 0;
      const missingTail = Math.max(
        0,
        target + body.clientHeight - body.scrollHeight,
      );
      if (missingTail > 0) {
        body.style.paddingBottom = `${baseBottomPadding + missingTail + 1}px`;
      }
      body.scrollTop = target;
    };
    frame = window.requestAnimationFrame(scrollToStart);
    const body = planBodyRef.current;
    const observer = body ? new ResizeObserver(scrollToStart) : undefined;
    if (body) observer?.observe(body);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      body?.style.removeProperty('padding-bottom');
    };
  }, [currentDate, groupedEvents, isEventFormVisible, isWide, range, isMobile]);

  // Day view: the all-day block sticks right below the sticky custody strip,
  // whose height depends on the number of wards shown.
  useLayoutEffect(() => {
    const body = planBodyRef.current;
    if (!body) return;
    const update = () => {
      const strip = Array.from(body.children).find((child) =>
        child.classList.contains(styles.dayCustody),
      ) as HTMLElement | undefined;
      const height = strip ? strip.getBoundingClientRect().height / cssZoom(strip) : 0;
      if (height > 0) body.style.setProperty('--all-day-sticky-top', `${height}px`);
      else body.style.removeProperty('--all-day-sticky-top');
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(body);
    Array.from(body.children).forEach((child) => observer.observe(child));
    return () => observer.disconnect();
  }, [currentDate, groupedEvents, isEventFormVisible, range, isWide]);

  const navigate = (direction: -1 | 1) => {
    const amount = direction * (range === 'month' ? 1 : isWeekLike ? 7 : 1);
    const unit = range === 'month' ? 'month' : 'day';
    const nextDate = dayjs(currentDate).add(amount, unit).format('YYYY-MM-DD');
    setFocusedDate(clampToToday(nextDate));
  };

  const setFormRange = (start: string, end: string) => {
    const normalizedEnd = end < start ? start : end;
    setFormStartDate(start);
    setFormEndDate(normalizedEnd);
    const dates: string[] = [];
    for (
      let date = start;
      date <= normalizedEnd;
      date = dayjs(date).add(1, 'day').format('YYYY-MM-DD')
    ) {
      dates.push(date);
    }
    onDatesChange(dates);
  };

  const openEventForm = (
    event?: CalendarEvent,
    initialType?: CalendarEventType,
    forDate?: string,
  ) => {
    const groupDates = event
      ? events
          .filter((item) => item.groupId === event.groupId)
          .map((item) => item.date)
          .sort()
      : [];
    const eventDates = event
      ? groupDates.length > 0
        ? groupDates
        : [event.date]
      : forDate
        ? [forDate]
        : selectedDates.size > 0
          ? [...selectedDates].sort()
          : [currentDate];
    const start = eventDates[0] ?? currentDate;
    const end = eventDates[eventDates.length - 1] ?? currentDate;
    setEditingEvent(event);
    setNewEventType(initialType);
    setDraftStartTime(undefined);
    setDraftEndTime(undefined);
    setIsEndDateChosen(false);
    setFormStartDate(start);
    setFormEndDate(end);
    onDatesChange(eventDates);
    setIsEventFormVisible(true);
  };

  const closeEventForm = () => {
    setIsEventFormVisible(false);
    setEditingEvent(undefined);
    setNewEventType(undefined);
    setDraftStartTime(undefined);
    setDraftEndTime(undefined);
    onDatesChange([]);
  };
  const closeEventFormRef = useRef(closeEventForm);
  closeEventFormRef.current = closeEventForm;

  // Escape closes the modal editor, unless a dialog opened from it (e.g. an
  // expense) is on top and should close first.
  useEffect(() => {
    if (!isEventFormVisible || !modalEventEditor) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      closeEventFormRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isEventFormVisible, modalEventEditor]);

  const openTimedEventForm = (date: string, startTime: number) => {
    setEditingEvent(undefined);
    setNewEventType(CalendarEventType.Event);
    setIsEndDateChosen(false);
    setFormStartDate(date);
    setFormEndDate(date);
    setDraftStartTime(startTime);
    setDraftEndTime(Math.min(startTime + 30, 1439));
    onDatesChange([date]);
    setIsEventFormVisible(true);
  };

  useEffect(() => {
    if (eventRequest <= 0) return;
    openEventForm();
  }, [eventRequest]);

  useEffect(() => {
    if (noteRequest <= 0) return;
    const date = currentDate;
    setEditingEvent(undefined);
    setNewEventType(CalendarEventType.Todo);
    setIsEndDateChosen(false);
    setFormStartDate(date);
    setFormEndDate(date);
    onDatesChange([date]);
    setIsEventFormVisible(true);
  }, [noteRequest]);

  useEffect(() => {
    if (!noteEditRequest) return;
    openEventForm(noteEditRequest.event);
  }, [noteEditRequest?.key]);

  const deleteEditedEvent = async () => {
    if (!editingEvent) return;
    if (
      !window.confirm(
        isPolish
          ? 'Usunąć to wydarzenie ze wszystkich wybranych dni?'
          : 'Delete this event from all selected days?',
      )
    ) {
      return;
    }
    const eventToDelete = editingEvent;
    const relatedEvents = events.filter(
      (event) => event.groupId === eventToDelete.groupId,
    );
    const deletionToast = toast.loading(
      isPolish ? 'Usuwanie wydarzenia…' : 'Deleting event…',
    );
    setIsDeleting(true);
    closeEventForm();
    try {
      await Promise.all(relatedEvents.map(deleteCareEvent));
      onEventsUpdated();
      toast.update(deletionToast, {
        render: isPolish
          ? 'Wydarzenie zostało usunięte.'
          : 'Event deleted.',
        type: 'success',
        isLoading: false,
        autoClose: 2500,
      });
    } catch (cause) {
      toast.update(deletionToast, {
        render:
          cause instanceof Error
            ? cause.message
            : isPolish
              ? 'Nie udało się usunąć wydarzenia.'
              : 'The event could not be deleted.',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const selectedDaysLabel = (count: number) =>
    isPolish
      ? `${count} ${count === 1 ? 'dzień' : 'dni'}`
      : `${count} ${count === 1 ? 'day' : 'days'}`;
  const selectionInfo =
    !hideSelectionInfo && selectedDates.size > 0 && !isEventFormVisible ? (
      <span className={styles.selectionInfo} role='status'>
        <CalendarDays size={14} aria-hidden />
        {isPolish ? 'Zaznaczono' : 'Selected'}{' '}
        <strong>{selectedDaysLabel(selectedDates.size)}</strong>
        <button
          type='button'
          onClick={() => onDatesChange([])}
          aria-label={isPolish ? 'Wyczyść zaznaczenie' : 'Clear selection'}
          title={isPolish ? 'Wyczyść zaznaczenie' : 'Clear selection'}
        >
          ×
        </button>
      </span>
    ) : null;
  const addEventButton = (
    <button
      type='button'
      className={styles.topbarAddButton}
      onClick={() => openEventForm()}
    >
      <Plus size={17} aria-hidden />
      {isPolish ? 'Dodaj' : 'Add'}
    </button>
  );
  // While the bar slides closed it keeps showing the last selection.
  const orderedSelection = [...selectedDates].sort();
  if (orderedSelection.length > 0) lastSelectionRef.current = orderedSelection;
  const shownSelection =
    orderedSelection.length > 0 ? orderedSelection : lastSelectionRef.current;
  const selectionRangeLabel =
    shownSelection.length === 0
      ? ''
      : `${dayjs(shownSelection[0]).locale(language).format('D MMM')}${
          shownSelection.length > 1
            ? ` – ${dayjs(shownSelection[shownSelection.length - 1])
                .locale(language)
                .format('D MMM')}`
            : ''
        }`;
  const isSelectionBarOpen = selectionBar && selectedDates.size > 0;
  const selectionBarElement = selectionBar ? (
    <div
      className={classNames(styles.selectionBar, {
        [styles.selectionBarOpen]: isSelectionBarOpen,
      })}
      aria-hidden={!isSelectionBarOpen}
    >
      <div className={styles.selectionBarInner}>
        <span className={styles.selectionBarInfo} role='status'>
          <CalendarDays size={14} aria-hidden />
          {isPolish ? 'Zaznaczono' : 'Selected'}{' '}
          <strong>{selectedDaysLabel(shownSelection.length)}</strong>
          <span className={styles.selectionBarRange}>{selectionRangeLabel}</span>
          <button
            type='button'
            tabIndex={isSelectionBarOpen ? 0 : -1}
            onClick={() => onDatesChange([])}
            aria-label={isPolish ? 'Wyczyść zaznaczenie' : 'Clear selection'}
            title={isPolish ? 'Wyczyść zaznaczenie' : 'Clear selection'}
          >
            ×
          </button>
        </span>
        <button
          type='button'
          tabIndex={isSelectionBarOpen ? 0 : -1}
          className={styles.selectionBarAdd}
          onClick={() => openEventForm()}
        >
          <Plus size={17} aria-hidden />
          {isPolish ? 'Dodaj' : 'Add'}
        </button>
      </div>
    </div>
  ) : null;
  const rangeLabel =
    range === 'day'
      ? formatDate(currentDate, language)
      : `${formatDate(rangeBounds.start, language, false)} – ${formatDate(
          rangeBounds.end,
          language,
          false,
        )}`;
  const isPrevNavDisabled = (() => {
    if (allowPastNavigation) return false;
    const amount = range === 'month' ? 1 : isWeekLike ? 7 : 1;
    const unit = range === 'month' ? 'month' : 'day';
    return dayjs(currentDate).subtract(amount, unit).isBefore(today, 'day');
  })();
  const headerNav = (
    <div className={styles.headerNav} title={rangeLabel}>
      <button
        type='button'
        onClick={() => navigate(-1)}
        disabled={isPrevNavDisabled}
        aria-label={isPolish ? 'Poprzedni okres' : 'Previous period'}
      >
        <ChevronLeft size={18} aria-hidden />
      </button>
      <span className={styles.headerNavLabel}>
        {(() => {
          const label = shortPeriodLabel(
            range,
            currentDate,
            rangeBounds.start,
            rangeBounds.end,
            language,
          );
          return (
            <>
              <span>{label.text}</span>
              <span className={styles.headerNavYear}> {label.year}</span>
            </>
          );
        })()}
      </span>
      <button
        type='button'
        onClick={() => navigate(1)}
        aria-label={isPolish ? 'Następny okres' : 'Next period'}
      >
        <ChevronRight size={18} aria-hidden />
      </button>
    </div>
  );
  const renderEventPreview = (event: CalendarEvent, hideDate = false) => (
    <button
      key={`preview-${event.id}`}
      type='button'
      className={styles.eventPreview}
      style={{ '--event-color': eventColor(event) } as CSSProperties}
      aria-label={isPolish ? 'Podgląd wydarzenia' : 'Event preview'}
      onClick={() => setDetailEvent(event)}
    >
      <span className={styles.eventPreviewIcon}>
        <CalendarEventAvatar event={event} size={64} variant='square' />
      </span>
      <div className={styles.eventPreviewContent}>
        <small>
          <strong className={styles.eventMetaTime}>
            {eventTime(event) ?? (isPolish ? 'Cały dzień' : 'All day')}
          </strong>
          {!hideDate && (!isWeekLike || weekListView) && (
            <>
              {' · '}
              <span>{formatDate(event.date, language)}</span>
            </>
          )}
        </small>
        <h3>
          {event.name || typeLabels[event.type]?.[isPolish ? 'pl' : 'en']}
        </h3>
        {event.description && <p>{event.description}</p>}
        {expenseTotals.get(event.groupId) && (
          <span className={styles.eventExpensesBadge}>
            <Wallet size={12} aria-hidden />
            {expenseTotals.get(event.groupId)}
          </span>
        )}
      </div>
    </button>
  );
  const renderTimelineEventPreview = (
    event: CalendarEvent,
    compact: boolean,
  ) => {
    const title =
      event.name || typeLabels[event.type]?.[isPolish ? 'pl' : 'en'];
    const time = eventTime(event) ?? (isPolish ? 'Cały dzień' : 'All day');
    const icon = (
      <span className={styles.timelineEventIcon}>
        <CalendarEventAvatar event={event} size={32} variant='square' />
      </span>
    );

    if (compact) {
      return (
        <button
          type='button'
          className={classNames(
            styles.eventPreview,
            styles.timelineEventPreview,
            styles.compactTimelineEventPreview,
          )}
          style={{ '--event-color': eventColor(event) } as CSSProperties}
          aria-label={isPolish ? 'Podgląd wydarzenia' : 'Event preview'}
          onClick={() => setDetailEvent(event)}
        >
          <div className={styles.compactTimelineEventRow}>
            {icon}
            <strong className={styles.eventMetaTime}>{time},</strong>
            <h3>{title}</h3>
            {event.description && <p>{event.description}</p>}
            {expenseTotals.get(event.groupId) && (
              <span className={styles.eventExpensesBadge}>
                <Wallet size={12} aria-hidden />
                {expenseTotals.get(event.groupId)}
              </span>
            )}
          </div>
        </button>
      );
    }

    return (
      <button
        type='button'
        className={classNames(styles.eventPreview, styles.timelineEventPreview)}
        style={{ '--event-color': eventColor(event) } as CSSProperties}
        aria-label={isPolish ? 'Podgląd wydarzenia' : 'Event preview'}
        onClick={() => setDetailEvent(event)}
      >
        <div className={styles.timelineEventHeader}>
          {icon}
          <strong className={styles.eventMetaTime}>{time}</strong>
        </div>
        <FittedEventBody
          className={styles.timelineEventBody}
          title={title}
          description={event.description}
          maxTitleLines={event.endTime === undefined ? 2 : 3}
        >
          {expenseTotals.get(event.groupId) && (
            <span className={styles.eventExpensesBadge}>
              <Wallet size={12} aria-hidden />
              {expenseTotals.get(event.groupId)}
            </span>
          )}
        </FittedEventBody>
      </button>
    );
  };
  const renderWideTimeline = (
    dayEvents: CalendarEvent[],
    layoutEvents = dayEvents,
    showLabels = true,
    date?: string,
    allDayRows?: number,
    stickyHeader?: ReactNode | null,
    allDayLanes?: AllDayLaneCell[],
  ) => {
    const allDayEvents = dayEvents.filter(
      (event) => event.startTime === undefined,
    );
    const allDayRowCount = allDayRows ?? allDayEvents.length;
    const visibleAllDayRows = Math.min(
      allDayRowCount,
      MAX_VISIBLE_ALL_DAY_ROWS,
    );
    const allDayHeight =
      allDayBlockHeight(visibleAllDayRows) + ALL_DAY_BLOCK_GAP;
    const allDayLabel = isPolish ? 'Cały dzień' : 'All day';
    const allDayChips = allDayEvents.map((event) => (
      <div key={`all-day-${event.id}`} className={styles.allDayChip}>
        {renderTimelineEventPreview(event, true)}
      </div>
    ));
    // Week grid: continuous bars per lane (multi-day events merge visually).
    const allDayLaneBars = allDayLanes?.map((cell, lane) =>
      cell ? (
        <button
          key={`lane-${lane}-${cell.event.id}`}
          type='button'
          className={classNames(styles.allDayBar, {
            [styles.allDayBarStart]: cell.isStart,
            [styles.allDayBarEnd]: cell.isEnd,
          })}
          style={{ '--event-color': eventColor(cell.event) } as CSSProperties}
          aria-label={isPolish ? 'Podgląd wydarzenia' : 'Event preview'}
          title={cell.event.name || allDayLabel}
          onClick={() => setDetailEvent(cell.event)}
        >
          {cell.isStart && (
            <span className={styles.allDayBarLabel}>
              <span className={styles.timelineEventIcon}>
                <CalendarEventAvatar
                  event={cell.event}
                  size={32}
                  variant='square'
                />
              </span>
              <strong className={styles.eventMetaTime}>{allDayLabel},</strong>
              <span className={styles.allDayBarTitle}>
                {cell.event.name ||
                  typeLabels[cell.event.type]?.[isPolish ? 'pl' : 'en']}
              </span>
            </span>
          )}
        </button>
      ) : (
        <span
          key={`lane-${lane}-empty`}
          className={styles.allDayBarSpacer}
          aria-hidden
        />
      ),
    );
    const allDayBlock =
      allDayRowCount === 0 ? null : !date ? (
        <div
          className={styles.allDayAxis}
          style={{ height: allDayHeight }}
          data-all-day-row='true'
        />
      ) : showLabels ? (
        <div className={styles.allDayTimeline} data-all-day-row='true'>
          <span aria-hidden />
          <div
            className={styles.allDayList}
            style={{ maxHeight: allDayBlockHeight(MAX_VISIBLE_ALL_DAY_ROWS) }}
          >
            {allDayChips}
          </div>
        </div>
      ) : (
        <div
          className={classNames(styles.allDayList, styles.allDayColumn, {
            [styles.allDayLaneColumn]: Boolean(allDayLaneBars),
          })}
          style={{ height: allDayHeight }}
          data-all-day-row='true'
        >
          {allDayLaneBars ?? allDayChips}
        </div>
      );
    const timedEvents = dayEvents.filter(
      (event) => event.startTime !== undefined,
    );
    const layoutTimedEventItems = layoutEvents.filter(
      (event) => event.startTime !== undefined,
    );
    // Phones use the full height for every hour; larger screens condense
    // the night and late-evening slots.
    const slotHeights = Array.from({ length: TIMELINE_SLOTS }, (_, slot) =>
      isMobile ||
      (slot >= TIMELINE_ACTIVE_START_SLOT && slot < TIMELINE_ACTIVE_END_SLOT)
        ? TIMELINE_ACTIVE_SLOT_HEIGHT
        : TIMELINE_EMPTY_SLOT_HEIGHT,
    );
    for (const event of layoutTimedEventItems) {
      const segment = daySegment(event, daySegments);
      const startSlot = Math.max(0, Math.floor(segment.start / 30));
      const endSlot = Math.min(TIMELINE_SLOTS, Math.ceil(segment.end / 30));
      const currentHeight = slotHeights
        .slice(startSlot, endSlot)
        .reduce((sum, height) => sum + height, 0);
      const extra = Math.max(0, TIMELINE_EVENT_MIN_HEIGHT - currentHeight);
      const slotsCount = Math.max(1, endSlot - startSlot);
      for (let slot = startSlot; slot < endSlot; slot += 1) {
        slotHeights[slot] += extra / slotsCount;
      }
    }
    const slotOffsets = slotHeights.reduce<number[]>(
      (offsets, height, index) => {
        offsets.push((offsets[index - 1] ?? 0) + height);
        return offsets;
      },
      [],
    );
    const slotStart = (slot: number) =>
      slot === 0 ? 0 : slotOffsets[slot - 1];
    const timelineHeight =
      slotOffsets[slotOffsets.length - 1] ?? 0;
    const timelinePosition = (minute: number) => {
      const normalized = Math.max(0, Math.min(1440, minute));
      if (normalized === 1440) return timelineHeight;
      const slot = Math.floor(normalized / 30);
      const progress = (normalized - slot * 30) / 30;
      return slotStart(slot) + (slotHeights[slot] ?? 0) * progress;
    };
    const timedEventLayouts = layoutRanges(
      timedEvents.map((event) => {
        const { start, end } = daySegment(event, daySegments);
        const top = timelinePosition(start) + 2;
        return {
          id: event.id,
          start: top,
          end:
            top +
            Math.max(
              end - start < 30 ? 64 : 92,
              timelinePosition(end) - timelinePosition(start) - 4,
            ),
        };
      }),
    );

    return (
      <>
        {stickyHeader !== undefined ? (
          // Week grid: custody strip and all-day chips share one sticky block.
          <div className={styles.weekStickyTop}>
            {stickyHeader}
            {allDayBlock}
          </div>
        ) : (
          allDayBlock
        )}
        <div
          className={styles.timeScale}
          data-time-scale='true'
          style={{ height: timelineHeight }}
        >
          {Array.from({ length: TIMELINE_SLOTS }, (_, slot) => (
            <div
              key={slot}
              className={classNames(styles.timeSlot, {
                [styles.hourSlot]: slot % 2 === 0,
                [styles.clickableTimeSlot]: Boolean(date),
              })}
              data-timeline-default-start={slot === 16 ? 'true' : undefined}
              data-hour-range={date ? slotHourRange(slot) : undefined}
              style={{
                top: slotStart(slot),
                height: date ? slotHeights[slot] : undefined,
              }}
              role={date ? 'button' : undefined}
              tabIndex={date ? 0 : undefined}
              onClick={date ? () => openTimedEventForm(date, slot * 30) : undefined}
              onKeyDown={
                date
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        openTimedEventForm(date, slot * 30);
                      }
                    }
                  : undefined
              }
            >
              {showLabels && slot % 2 === 0 && (
                <span>
                  {String(slot / 2).padStart(2, '0')}:00
                </span>
              )}
            </div>
          ))}
          {date === today && (
            <div
              className={styles.currentTimeLine}
              style={{ top: timelinePosition(currentMinute) }}
              data-current-time-line='true'
              aria-hidden='true'
            />
          )}
          {timedEvents.map((event) => {
            const { start, end } = daySegment(event, daySegments);
            const eventTop = timelinePosition(start);
            const eventBottom = timelinePosition(end);
            const layout = timedEventLayouts.get(event.id) ?? {
              lane: 0,
              columns: 1,
            };
            // Phones: vertical hour labels live in a narrow gutter inside the column.
            const axisWidth = !showLabels ? '0px' : isMobile ? '18px' : '64px';
            const eventDuration = end - start;
            // Decided by duration only: slot heights vary, so the same event
            // starting at 11:50 vs 12:00 would otherwise switch layouts.
            const compact = eventDuration < 30;
            const eventHeight = Math.max(
              compact ? 64 : 92,
              eventBottom - eventTop - 4,
            );
            return (
              <div
                key={event.id}
                className={classNames(styles.timeScaleEvent, {
                  [styles.mediumTimeScaleEvent]:
                    !compact && eventHeight < 140,
                })}
                style={{
                  top: eventTop + 2,
                  height: eventHeight,
                  left: `calc(${axisWidth} + (100% - ${axisWidth}) * ${
                    layout.lane / layout.columns
                  })`,
                  width: `calc((100% - ${axisWidth}) / ${layout.columns})`,
                }}
              >
                {renderTimelineEventPreview(
                  event,
                  compact,
                )}
              </div>
            );
          })}
        </div>
      </>
    );
  };
  const renderWeekGrid = () => {
    const days: string[] = [];
    for (
      let date = rangeBounds.start;
      date <= rangeBounds.end;
      date = dayjs(date).add(1, 'day').format('YYYY-MM-DD')
    ) {
      days.push(date);
    }
    const eventsByDate = new Map(
      groupedEvents.map((group) => [group.date, group.events]),
    );
    const weekEvents = days.flatMap((date) => eventsByDate.get(date) ?? []);
    // Events continuing over several days (one bar across the week) do not
    // make a day wide; only its own single-day events do.
    const datesPerGroup = new Map<string, Set<string>>();
    weekEvents.forEach((event) => {
      const key = event.groupId ?? event.id;
      datesPerGroup.set(key, (datesPerGroup.get(key) ?? new Set()).add(event.date));
    });
    const hasOwnEvents = (dayEvents: CalendarEvent[]) =>
      dayEvents.some(
        (event) => (datesPerGroup.get(event.groupId ?? event.id)?.size ?? 1) < 2,
      );
    // Multi-day all-day events keep one lane for their whole duration, so
    // they render as a continuous bar across the week (like custody).
    const groupKey = (event: CalendarEvent) => event.groupId ?? event.id;
    const laneOwners: (string | null)[] = [];
    const allDayLanesByDate = new Map<string, (CalendarEvent | null)[]>();
    for (const date of days) {
      const dayAllDay = (eventsByDate.get(date) ?? []).filter(
        (event) => event.startTime === undefined,
      );
      laneOwners.forEach((owner, lane) => {
        if (owner && !dayAllDay.some((event) => groupKey(event) === owner)) {
          laneOwners[lane] = null;
        }
      });
      const cells: (CalendarEvent | null)[] = [];
      for (const event of dayAllDay) {
        let lane = laneOwners.indexOf(groupKey(event));
        if (lane === -1) {
          lane = laneOwners.indexOf(null);
          if (lane === -1) lane = laneOwners.length;
          laneOwners[lane] = groupKey(event);
        }
        cells[lane] = event;
      }
      allDayLanesByDate.set(date, cells);
    }
    const allDayLaneCount = Math.max(
      0,
      ...[...allDayLanesByDate.values()].map((cells) => cells.length),
    );
    const allDayCellsByDate = new Map<string, AllDayLaneCell[]>();
    days.forEach((date, index) => {
      const cells = allDayLanesByDate.get(date) ?? [];
      const prev =
        index > 0 ? allDayLanesByDate.get(days[index - 1]) : undefined;
      const next =
        index < days.length - 1
          ? allDayLanesByDate.get(days[index + 1])
          : undefined;
      allDayCellsByDate.set(
        date,
        Array.from({ length: allDayLaneCount }, (_, lane) => {
          const event = cells[lane];
          if (!event) return null;
          const key = groupKey(event);
          const prevEvent = prev?.[lane];
          const nextEvent = next?.[lane];
          return {
            event,
            isStart: !(prevEvent && groupKey(prevEvent) === key),
            isEnd: !(nextEvent && groupKey(nextEvent) === key),
          };
        }),
      );
    });

    const topStripToggle = (
      <button
        type='button'
        className={styles.stickyTopToggle}
        aria-expanded={!isTopStripCollapsed}
        aria-label={
          isTopStripCollapsed
            ? isPolish
              ? 'Pokaż opiekę i wydarzenia całodniowe'
              : 'Show custody and all-day events'
            : isPolish
              ? 'Ukryj opiekę i wydarzenia całodniowe'
              : 'Hide custody and all-day events'
        }
        title={
          isTopStripCollapsed
            ? isPolish
              ? 'Pokaż opiekę i całodniowe'
              : 'Show custody and all-day'
            : isPolish
              ? 'Ukryj opiekę i całodniowe'
              : 'Hide custody and all-day'
        }
        onClick={() => setIsTopStripCollapsed((value) => !value)}
      >
        {isTopStripCollapsed ? (
          <ChevronDown size={20} strokeWidth={2.5} aria-hidden />
        ) : (
          <ChevronUp size={20} strokeWidth={2.5} aria-hidden />
        )}
      </button>
    );
    const visibleLaneCount = isTopStripCollapsed ? 0 : allDayLaneCount;

    return (
      <div
        className={classNames(styles.weekGrid, {
          [styles.topStripCollapsed]: isTopStripCollapsed,
        })}
        style={{ '--week-days': days.length } as CSSProperties}
      >
        <div className={styles.weekTimeAxis}>
          <div className={styles.weekAxisSpacer} />
          {renderWideTimeline(
            [],
            weekEvents,
            true,
            undefined,
            visibleLaneCount,
            <>
              {topStripToggle}
              {!isTopStripCollapsed &&
                renderDayCustody(days[0], { ghost: true })}
            </>,
          )}
        </div>
        {days.map((date) => {
          const dayEvents = eventsByDate.get(date) ?? [];
          return (
            <section
              key={date}
              className={classNames(styles.weekDay, {
                [styles.hasEvents]: hasOwnEvents(dayEvents),
                [styles.isToday]: date === today,
              })}
            >
              <h3 data-sticky-day-label='true'>
                <span>{dayjs(date).locale(language).format('dd')}</span>
                <strong>{dayjs(date).format('D')}</strong>
                <small>{dayjs(date).locale(language).format('MMM YYYY')}</small>
              </h3>
              {renderWideTimeline(
                dayEvents,
                weekEvents,
                false,
                date,
                visibleLaneCount,
                isTopStripCollapsed
                  ? null
                  : renderDayCustody(date, {
                      label: date === days[0],
                      trailing: date === days[days.length - 1],
                    }),
                isTopStripCollapsed ? undefined : allDayCellsByDate.get(date),
              )}
            </section>
          );
        })}
      </div>
    );
  };
  const renderTimelineContent = () => {
    // Week list with custody data: every day of the week gets a row so its
    // custody strip shows even without events.
    const showWeekCustody = isWeekLike && weekListView && custody.hasData;
    const listGroups = showWeekCustody
      ? (() => {
          const byDate = new Map(
            groupedEvents.map((group) => [group.date, group.events]),
          );
          const dates: string[] = [];
          for (
            let day = dayjs(rangeBounds.start);
            !day.isAfter(rangeBounds.end, 'day');
            day = day.add(1, 'day')
          ) {
            dates.push(day.format('YYYY-MM-DD'));
          }
          return dates.map((date) => ({
            date,
            events: byDate.get(date) ?? [],
          }));
        })()
      : groupedEvents;
    if (groupedEvents.length === 0 && dayTimeline) {
      return renderWideTimeline([], [], true, currentDate);
    }
    if (
      groupedEvents.length === 0 &&
      !showWeekCustody &&
      !(isWide && isWeekLike && !weekListView) &&
      !(range === 'month' && monthWeekColumns)
    ) {
      return (
        <div className={styles.emptyState}>
          <Columns2 size={30} aria-hidden />
          <h3>
            {isPolish ? 'Brak zaplanowanych wydarzeń' : 'No events planned'}
          </h3>
          <p>
            {isPolish
              ? 'Wybierz dzień w kalendarzu albo dodaj nowe wydarzenie.'
              : 'Choose a calendar day or add a new event.'}
          </p>
        </div>
      );
    }
    if (isWide && isWeekLike && !weekListView) return renderWeekGrid();
    if (range === 'month' && monthWeekColumns) {
      const monthStart = dayjs(currentDate).startOf('month');
      const monthEnd = dayjs(currentDate).endOf('month');
      const firstWeekStart = monthStart.subtract(
        (monthStart.day() + 6) % 7,
        'day',
      );
      const weeks: Array<{
        start: string;
        end: string;
        groups: typeof groupedEvents;
      }> = [];

      for (
        let weekStart = firstWeekStart;
        weekStart.format('YYYY-MM-DD') <= monthEnd.format('YYYY-MM-DD');
        weekStart = weekStart.add(7, 'day')
      ) {
        const weekEnd = weekStart.add(6, 'day');
        weeks.push({
          start: weekStart.format('YYYY-MM-DD'),
          end: weekEnd.format('YYYY-MM-DD'),
          groups: groupedEvents.filter(
            (group) =>
              group.date >= weekStart.format('YYYY-MM-DD') &&
              group.date <= weekEnd.format('YYYY-MM-DD'),
          ),
        });
      }

      return (
        <div
          className={styles.monthColumns}
          style={
            {
              '--month-columns': weeks
                .map((week) =>
                  week.groups.length > 0 ? 'minmax(0, 2fr)' : 'minmax(0, 1fr)',
                )
                .join(' '),
            } as CSSProperties
          }
        >
          {weeks.map((week) => (
            <section className={styles.monthWeek} key={week.start}>
              <header>
                <small>{isPolish ? 'Tydzień' : 'Week'}</small>
                <strong>
                  {dayjs(week.start).format('D MMM')} –{' '}
                  {dayjs(week.end).format('D MMM')}
                </strong>
                {(() => {
                  // One custody row per ward (each may follow its own plan).
                  const careRows: Array<{ id: string | null; name: string }> =
                    wards.length
                      ? wards
                          .filter(
                            (ward) =>
                              ward.id &&
                              (!visibleWardIds ||
                                visibleWardIds.includes(ward.id)),
                          )
                          .map((ward) => ({
                            id: ward.id as string,
                            name: ward.name,
                          }))
                      : [{ id: null, name: '' }];
                  return careRows.map((row) => (
                    <span
                      key={row.id ?? 'shared'}
                      className={styles.weekCareDots}
                      title={row.name || undefined}
                    >
                      {Array.from({ length: 7 }, (_, index) => {
                        const date = dayjs(week.start)
                          .add(index, 'day')
                          .format('YYYY-MM-DD');
                        const subject = custody.ownerOf(date, row.id);
                        return (
                          <span
                            key={date}
                            style={{ background: custody.colorOf(subject) }}
                            title={`${row.name ? `${row.name} · ` : ''}${dayjs(date).format('D.MM')} · ${custody.nameOf(subject)}`}
                          />
                        );
                      })}
                    </span>
                  ));
                })()}
              </header>
              <div>
                {week.groups.length > 0 ? (
                  week.groups.map((group) => (
                    <section key={group.date} className={styles.monthDay}>
                      <h3
                        className={
                          group.date === today ? styles.monthDayToday : undefined
                        }
                      >
                        <span>
                          {new Intl.DateTimeFormat(
                            isPolish ? 'pl-PL' : 'en-GB',
                            { weekday: 'long' },
                          ).format(dayjs(group.date).toDate())}
                          ,
                        </span>
                        <strong>
                          {new Intl.DateTimeFormat(
                            isPolish ? 'pl-PL' : 'en-GB',
                            { day: 'numeric', month: 'long' },
                          ).format(dayjs(group.date).toDate())}
                        </strong>
                      </h3>
                      <div className={styles.timeline}>
                        {group.events.map((event) =>
                          renderEventPreview(event),
                        )}
                      </div>
                    </section>
                  ))
                ) : (
                  <span className={styles.monthWeekEmpty}>
                    {isPolish ? 'Brak wydarzeń' : 'No events'}
                  </span>
                )}
              </div>
            </section>
          ))}
        </div>
      );
    }
    return listGroups.map((group) => (
      <section key={group.date} className={styles.dayGroup}>
        {range !== 'day' && (
          <h3>
            <CalendarDays size={15} aria-hidden />
            <span>
              {formatDateParts(group.date, language).map((part, index) =>
                part.type === 'day' ? (
                  <span
                    className={styles.dayGroupDay}
                    key={`${part.type}-${index}`}
                  >
                    {part.value}
                  </span>
                ) : part.type === 'year' ? (
                  <b key={`${part.type}-${index}`}>{part.value}</b>
                ) : index === 0 ? (
                  part.value.charAt(0).toUpperCase() + part.value.slice(1)
                ) : (
                  part.value
                ),
              )}
            </span>
          </h3>
        )}
        {showWeekCustody &&
          renderDayCustody(group.date, { label: true, splitLabels: true })}
        {isWide && dayTimeline ? (
          renderWideTimeline(group.events, group.events, true, group.date)
        ) : (
          <div className={styles.timeline}>
            {group.events.map((event) => renderEventPreview(event))}
          </div>
        )}
        {dayAddActions && !(isWide && dayTimeline) && (
          <button
            type='button'
            className={styles.dayAddAction}
            onClick={() => openEventForm(undefined, undefined, group.date)}
          >
            <Plus size={15} aria-hidden />
            {isPolish ? 'Dodaj do' : 'Add to'}{' '}
            {new Intl.DateTimeFormat(isPolish ? 'pl-PL' : 'en-GB', {
              day: 'numeric',
              month: 'long',
            }).format(dayjs(group.date).toDate())}
          </button>
        )}
      </section>
    ));
  };

  return (
    <section
      className={classNames(styles.panel, {
        [styles.compact]: !isWide,
        [styles.wide]: isWide,
      })}
      aria-label={isPolish ? 'Plan dnia' : 'Day plan'}
    >
      {!isEventFormVisible && (
        <>
          <div className={styles.topbar}>
            <header className={styles.header}>
              {!headerTabs && (
                <div className={styles.headerMeta}>
                  <span className={styles.eyebrow}>
                    {isPolish ? 'Kalendarz rodzinny' : 'Family calendar'}
                  </span>
                  {showWidthControls && (
                    <div
                      className={styles.widthToggle}
                      aria-label='Szerokość panelu'
                    >
                      <button
                        type='button'
                        className={!isWide ? styles.active : undefined}
                        onClick={() => onChangeWidth(COMPACT_WIDTH)}
                        aria-pressed={!isWide}
                        title={isPolish ? 'Wąski panel' : 'Narrow panel'}
                      >
                        <Shrink size={17} aria-hidden />
                      </button>
                      <button
                        type='button'
                        className={isWide ? styles.active : undefined}
                        onClick={() => onChangeWidth(WIDE_WIDTH)}
                        aria-pressed={isWide}
                        title={isPolish ? 'Szeroki panel' : 'Wide panel'}
                      >
                        <Expand size={17} aria-hidden />
                      </button>
                      {onMinimize && (
                        <button
                          type='button'
                          onClick={onMinimize}
                          title={
                            isPolish
                              ? 'Zminimalizuj plan dnia'
                              : 'Minimize day plan'
                          }
                        >
                          <ChevronRight size={18} aria-hidden />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {selectionBarElement}
              <div className={styles.headerMain}>
                <div className={styles.headerTopRow}>
                  {headerTabs ? (
                    <span className={styles.headerTabsSlot}>{headerTabs}</span>
                  ) : (
                    !isWide &&
                    !dayAddActions && (
                      <div className={styles.headerTitleRow}>
                        {addEventButton}
                      </div>
                    )
                  )}
                  <div className={styles.toolbar}>
                    <button
                      type='button'
                      className={styles.dateButton}
                      onClick={() => setFocusedDate(today)}
                    >
                      <CalendarDays size={17} aria-hidden />
                      <span>{isPolish ? 'Dzisiaj' : 'Today'}</span>
                    </button>
                    <div
                      className={styles.rangeTabs}
                      role='tablist'
                      aria-label='Zakres planu'
                    >
                      {(
                        (hideMonthRange
                          ? ['day', 'week', 'next7']
                          : ['day', 'week', 'next7', 'month']) as PlanRange[]
                      ).map((item) => (
                        <button
                          key={item}
                          type='button'
                          role='tab'
                          aria-selected={range === item}
                          className={
                            [
                              range === item ? styles.active : '',
                              item === 'month' ? styles.monthRangeTab : '',
                            ]
                              .filter(Boolean)
                              .join(' ') || undefined
                          }
                          title={
                            item === 'next7'
                              ? isPolish
                                ? '7 kolejnych dni od dziś'
                                : 'Next 7 days from today'
                              : undefined
                          }
                          onClick={() => {
                            setRange(item);
                            // The rolling range always counts from today.
                            if (item === 'next7') setFocusedDate(today);
                          }}
                        >
                          {item === 'next7'
                            ? '+7'
                            : isPolish
                              ? item === 'day'
                                ? 'Dzień'
                                : item === 'week'
                                  ? 'Tydzień'
                                  : 'Miesiąc'
                              : item[0].toUpperCase() + item.slice(1)}
                        </button>
                      ))}
                    </div>
                    {isWide && !dayAddActions && addEventButton}
                  </div>
                </div>
                {isWide && (
                  <div className={styles.headerDayRow}>{headerNav}</div>
                )}
              </div>
            </header>
            {selectionInfo}
          </div>
        </>
      )}

      {!isEventFormVisible && !isWide && (
        <div className={styles.dateNavigator}>
          <button
            type='button'
            onClick={() => navigate(-1)}
            disabled={isPrevNavDisabled}
            aria-label={isPolish ? 'Poprzedni okres' : 'Previous period'}
          >
            <ChevronLeft size={18} aria-hidden />
          </button>
          <strong>
            {(() => {
              const label = shortPeriodLabel(
                range,
                currentDate,
                rangeBounds.start,
                rangeBounds.end,
                language,
              );
              return (
                <>
                  {label.text}
                  <span className={styles.dateNavigatorYear}>
                    {' '}
                    {label.year}
                  </span>
                </>
              );
            })()}
          </strong>
          <button
            type='button'
            onClick={() => navigate(1)}
            aria-label={isPolish ? 'Następny okres' : 'Next period'}
          >
            <ChevronRight size={18} aria-hidden />
          </button>
        </div>
      )}

      <div ref={planBodyRef} className={styles.planBody}>
        {!isEventFormVisible &&
          range === 'day' &&
          custody.hasData &&
          renderDayCustody(currentDate, { label: true, splitLabels: true })}
        {isEventFormVisible && modalEventEditor && renderTimelineContent()}
        {isEventFormVisible ? (
          <EventEditorForm
            selectedDates={selectedDates}
            onDatesChange={onDatesChange}
            formStartDate={formStartDate}
            formEndDate={formEndDate}
            setFormRange={setFormRange}
            isEndDateChosen={isEndDateChosen}
            setIsEndDateChosen={setIsEndDateChosen}
            editingEvent={editingEvent}
            newEventType={newEventType}
            draftStartTime={draftStartTime}
            draftEndTime={draftEndTime}
            redirectAfterSave={saveRedirectPath}
            modal={modalEventEditor}
            isDeleting={isDeleting}
            onDelete={() => void deleteEditedEvent()}
            onClose={closeEventForm}
            onSaved={onEventsUpdated}
          />
        ) : (
          renderTimelineContent()
        )}
      </div>

      {detailEvent &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={styles.eventModalBackdrop}
            role='presentation'
            onMouseDown={() => setDetailEvent(undefined)}
          >
            <section
              className={styles.eventModal}
              role='dialog'
              aria-modal='true'
              aria-labelledby='event-modal-title'
              onMouseDown={(mouseEvent) => mouseEvent.stopPropagation()}
            >
              <header>
                <span
                  className={styles.eventModalBadge}
                  style={{
                    background: detailEvent.style?.background ?? '#2d6f8d',
                    color: getTextColor(detailEvent.style?.background ?? '#2d6f8d'),
                  }}
                  aria-hidden
                >
                  <DetailEventIcon size={22} />
                </span>
                <div>
                  <small>
                    {isPolish ? 'Szczegóły wydarzenia' : 'Event details'}
                  </small>
                  <h3 id='event-modal-title'>
                    {detailEvent.name || detailEvent.type}
                  </h3>
                </div>
                <button
                  type='button'
                  onClick={() => setDetailEvent(undefined)}
                  aria-label={isPolish ? 'Zamknij' : 'Close'}
                >
                  <X size={17} aria-hidden />
                </button>
              </header>
              <dl>
                <div>
                  <dt>
                    <CalendarDays size={15} aria-hidden />
                    {isPolish ? 'Termin' : 'When'}
                  </dt>
                  <dd>{formatDate(detailEvent.date, language)}</dd>
                </div>
                <div>
                  <dt>
                    <Clock3 size={15} aria-hidden />
                    {isPolish ? 'Godzina' : 'Time'}
                  </dt>
                  <dd>
                    {eventTime(detailEvent) ?? (isPolish ? 'Cały dzień' : 'All day')}
                  </dd>
                </div>
                <div>
                  <dt>
                    <Tag size={15} aria-hidden />
                    {isPolish ? 'Typ' : 'Type'}
                  </dt>
                  <dd>
                    {typeLabels[detailEvent.type]?.[isPolish ? 'pl' : 'en'] ??
                      detailEvent.type}
                  </dd>
                </div>
                {expenseTotals.get(detailEvent.groupId) && (
                  <div>
                    <dt>
                      <Wallet size={15} aria-hidden />
                      {isPolish ? 'Wydatki' : 'Expenses'}
                    </dt>
                    <dd>{expenseTotals.get(detailEvent.groupId)}</dd>
                  </div>
                )}
                {detailExpense && expenseStatus(detailExpense, today) && (
                  <div>
                    <dt>
                      <Tag size={15} aria-hidden />
                      {isPolish ? 'Status' : 'Status'}
                    </dt>
                    <dd>
                      {
                        expenseStatusLabels[expenseStatus(detailExpense, today)!][
                          isPolish ? 'pl' : 'en'
                        ]
                      }
                    </dd>
                  </div>
                )}
                {detailEvent.description && (
                  <div>
                    <dt>
                      <AlignLeft size={15} aria-hidden />
                      {isPolish ? 'Opis' : 'Notes'}
                    </dt>
                    <dd className={styles.eventModalDescription}>
                      {detailEvent.description}
                    </dd>
                  </div>
                )}
              </dl>
              <footer>
                <button
                  type='button'
                  className={styles.eventModalEdit}
                  onClick={() => {
                    setDetailEvent(undefined);
                    if (detailExpense) setEditedExpense(detailExpense);
                    else openEventForm(detailEvent);
                  }}
                >
                  <PencilLine size={15} aria-hidden />
                  {isPolish ? 'Edytuj' : 'Edit'}
                </button>
              </footer>
            </section>
          </div>,
          document.body,
        )}
      {editedExpense && (
        <ExpenseDialog expense={editedExpense} onClose={() => setEditedExpense(undefined)} />
      )}
    </section>
  );
}
