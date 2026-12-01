'use client';

import { CalendarEvent, CalendarEventType } from '@api/db/types';
import { listCareEvents } from '@api/db/events/careEventsApi';
import { useAppContext } from '@app/AppContext';
import PageContainer from '@components/PageContainer/PageContainer';
import { PhotoUploadDialog } from '@components/CarePhotos/PhotoUploadDialog';
import { toEventOptions } from '@components/CarePhotos/PhotoUploadDialog';
import type { PhotoEventOption } from '@components/CarePhotos/PhotoUploadDialog';
import { PhotoEditDialog } from '@components/CarePhotos/PhotoWaitingRoom';
import { PhotoLightbox } from '@components/CarePhotos/PhotoLightbox';
import { photoCategoryLabel } from '@components/CarePhotos/photoCategories';
import { ExpenseDialog, ExpenseForm } from '@components/Expenses/ExpenseDialog';
import { ExpensesPanel } from '@components/Expenses/ExpensesPanel';
import { getEventTypeColor } from '@modules/DashboardPage/components/DashboardEventForm/eventTypeColors';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { caregiverBackground } from '@utils/caregiverColors';
import { careSubjectOf, parseCareGroup } from '@utils/careGroups';
import {
  CARE_PHOTOS_QUERY_KEY,
  CarePhoto,
  carePhotoUrl,
  listCarePhotos,
} from '@utils/carePhotos';
import {
  CARE_EXPENSES_QUERY_KEY,
  CareExpense,
  CareExpenseSeries,
  expenseColor,
  expenseStatus,
  formatSignedAmount,
  hasProof,
  moneyDirection,
  formatTotals,
  listCareExpenses,
  minutesToTime,
} from '@utils/careExpenses';
import { colorBlueGreen700, getTextColor } from '@utils/color';
import { getEventTypeIcon } from '@utils/eventTypeIcons';
import { useCaregiverColors, useCaregivers } from '@utils/useCaregiverColors';
import { useCareAvatars } from '@utils/useCareAvatars';
import { useCareWards } from '@utils/useCareWards';
import { wardAvatarSubject } from '@utils/careWards';
import { useOtherParent } from '@utils/useOtherParent';
import dayjs from 'dayjs';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CalendarClock,
  CalendarPlus,
  CircleAlert,
  HandCoins,
  Camera,
  CheckCircle2,
  ImagePlus,
  Images,
  Paperclip,
  Plus,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { TimelineEventDialog } from './TimelineEventDialog';
import settingsStyles from '../settings/settings.module.scss';
import styles from './timeline.module.scss';

const DATE_FORMAT = 'YYYY-MM-DD';
// History is fetched backwards in windows of this many months and shown PAGE_SIZE blocks at a time.
const WINDOW_MONTHS = 6;
const PAGE_SIZE = 50;
const UPCOMING_DAYS = 7;
const windowStart = (end: string) =>
  dayjs(end).subtract(WINDOW_MONTHS, 'month').add(1, 'day').format(DATE_FORMAT);
const TASK_COLOR = '#5f7f8c';
const PHOTO_COLOR = '#d98a1c';
const EXPENSE_COLOR = getEventTypeColor(CalendarEventType.Expense);
const HIDDEN_TYPES = [
  CalendarEventType.Alternating,
  CalendarEventType.Offset,
  CalendarEventType.Todo,
];

// Descriptions may come from a rich-text editor; the timeline shows plain text.
const plainText = (value?: string) =>
  (value ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

type BlockKind = 'care' | 'event' | 'task' | 'photo' | 'expense';

type TimelineBlock = {
  key: string;
  kind: BlockKind;
  /** Caregiver of a care block. */
  subjectId?: string;
  /** Wards a care block covers (empty when no wards are defined). */
  wardIds?: string[];
  start: string;
  end: string;
  label: string;
  color: string;
  description?: string;
  event?: CalendarEvent;
  expense?: CareExpense;
  /** Amounts shown on the block: the expense itself or an event's expenses. */
  expenses?: CareExpense[];
  photos: CarePhoto[];
  searchText: string;
};

// Merges dates into runs of consecutive days.
const toRuns = (dates: string[]) => {
  const runs: { start: string; end: string }[] = [];
  [...new Set(dates)].sort().forEach((date) => {
    const last = runs.at(-1);
    if (last && dayjs(last.end).add(1, 'day').format(DATE_FORMAT) === date) {
      last.end = date;
    } else {
      runs.push({ start: date, end: date });
    }
  });
  return runs;
};

// Lowercase without Polish diacritics, so "zolw" finds "żółw".
const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l');

// Extra words each event type can be found by, besides its label.
const TYPE_SEARCH_WORDS: Partial<Record<CalendarEventType, string>> = {
  [CalendarEventType.Event]: 'wydarzenie event',
  [CalendarEventType.Trip]: 'wyjazd wycieczka podróż urlop trip travel',
  [CalendarEventType.Birthday]: 'urodziny imieniny birthday',
  [CalendarEventType.Medical]: 'lekarz wizyta zdrowie szpital medical doctor',
  [CalendarEventType.School]: 'szkoła lekcje zebranie school',
  [CalendarEventType.Camp]: 'obóz kolonie zimowisko półkolonie camp',
  [CalendarEventType.Culinary]: 'jedzenie restauracja obiad kolacja food',
  [CalendarEventType.Coffee]: 'kawa kawiarnia coffee',
  [CalendarEventType.Cinema]: 'kino film teatr cinema movie',
  [CalendarEventType.Sport]: 'sport trening zajęcia mecz',
  [CalendarEventType.Shopping]: 'zakupy sklep shopping',
  [CalendarEventType.Holiday]: 'święto święta holiday',
  [CalendarEventType.Vacation]: 'wakacje urlop ferie vacation',
  [CalendarEventType.Errands]: 'sprawy urząd załatwić errands',
  [CalendarEventType.Tutoring]: 'korepetycje nauka tutoring',
  [CalendarEventType.Work]: 'praca delegacja work',
  [CalendarEventType.Phone]: 'telefon rozmowa phone call',
  [CalendarEventType.Party]: 'impreza zabawa urodzinki party',
  [CalendarEventType.Culture]: 'kultura teatr muzeum koncert wystawa culture theatre museum concert',
  [CalendarEventType.Outing]: 'wyjście spacer plac zabaw outing walk',
  [CalendarEventType.Extracurricular]: 'zajęcia dodatkowe kółko warsztaty activities class',
  [CalendarEventType.Expense]: 'wydatek koszt płatność zapłata expense payment',
};

export default function TimelinePage({ section = 'timeline' }: { section?: 'timeline' | 'expenses' }) {
  const { language, user } = useAppContext();
  const isEnglish = language === 'en';
  const selfId = `self:${user.id}`;
  const queryClient = useQueryClient();
  const { profile: otherParent } = useOtherParent();
  const savedCaregivers = useCaregivers();
  const caregiverColors = useCaregiverColors();
  const { getAvatar } = useCareAvatars(otherParent.userId);
  const { wards } = useCareWards();
  const [search, setSearch] = useState('');
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const [eventDialog, setEventDialog] = useState<{
    groupEvents: CalendarEvent[];
    initialType?: CalendarEventType;
  } | null>(null);
  const [photoUpload, setPhotoUpload] = useState<{ groupId?: string } | null>(null);
  const [expenseDialog, setExpenseDialog] = useState<{
    expense?: CareExpense;
    series?: CareExpenseSeries;
    form?: ExpenseForm;
  } | null>(null);
  const [editedPhoto, setEditedPhoto] = useState<CarePhoto | null>(null);
  const [gallery, setGallery] = useState<{ photos: CarePhoto[]; index: number } | null>(null);
  const tab = section;
  const router = useRouter();
  const addMenuRef = useRef<HTMLDivElement>(null);
  // Height of the pinned tabs, so the expenses search can stick right below them.
  const stickyHeaderRef = useRef<HTMLDivElement>(null);
  const [stickyHeaderHeight, setStickyHeaderHeight] = useState(0);
  useEffect(() => {
    const header = stickyHeaderRef.current;
    if (!header) return;
    const observer = new ResizeObserver(() => setStickyHeaderHeight(header.offsetHeight));
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const today = dayjs().format(DATE_FORMAT);
  // Old ?tab= links: expenses have their own route now; the photo waiting room
  // moved to the "Do zatwierdzenia" module.
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get('tab');
  useEffect(() => {
    if (requestedTab === 'waiting') router.replace('/alternating-care/approvals');
    if (requestedTab === 'expenses' && section === 'timeline') {
      const params = new URLSearchParams(searchParams.toString());
      params.delete('tab');
      const query = params.toString();
      router.replace(`/alternating-care/expenses${query ? `?${query}` : ''}`);
    }
  }, [requestedTab, router, searchParams, section]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const add = url.searchParams.get('add');
    if (!add) return;
    if (add === 'event') setEventDialog({ groupEvents: [], initialType: CalendarEventType.Event });
    if (add === 'expense') setExpenseDialog({});
    if (add === 'photos') setPhotoUpload({});
    url.searchParams.delete('add');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, []);

  useEffect(() => {
    if (!isAddMenuOpen) return;
    const close = (event: PointerEvent) => {
      if (!addMenuRef.current?.contains(event.target as Node)) setIsAddMenuOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [isAddMenuOpen]);

  // Oldest date with any data, so paging knows when the history ends.
  const startQuery = useQuery({
    queryKey: [...CARE_PHOTOS_QUERY_KEY, 'timelineStart'],
    queryFn: async () => {
      const response = await fetch('/api/care/timeline-start', { cache: 'no-store' });
      const payload = (await response.json()) as { earliest?: string | null; error?: string };
      if (!response.ok) throw new Error(payload.error ?? 'Timeline start failed');
      return payload.earliest ?? null;
    },
    enabled: section === 'timeline',
  });
  const earliest = startQuery.data ?? null;
  const nextWindowEnd = (windowEnd: string) => {
    const start = windowStart(windowEnd);
    return earliest && start > earliest
      ? dayjs(start).subtract(1, 'day').format(DATE_FORMAT)
      : undefined;
  };
  const eventsQuery = useInfiniteQuery({
    queryKey: ['careTimeline', today, earliest],
    initialPageParam: today,
    queryFn: ({ pageParam }) =>
      listCareEvents({ start: windowStart(pageParam), end: pageParam }) as Promise<
        CalendarEvent[]
      >,
    getNextPageParam: (_last, _pages, windowEnd) => nextWindowEnd(windowEnd),
    enabled: startQuery.isSuccess,
  });
  const todosQuery = useQuery({
    queryKey: ['careTodos'],
    queryFn: () => listCareEvents({ type: CalendarEventType.Todo }),
  });
  // The coming week, shown above the "now" line.
  const upcomingEnd = dayjs(today).add(UPCOMING_DAYS, 'day').format(DATE_FORMAT);
  const upcomingQuery = useQuery({
    queryKey: ['careTimeline', 'upcoming', today],
    queryFn: () =>
      listCareEvents({
        start: dayjs(today).add(1, 'day').format(DATE_FORMAT),
        end: upcomingEnd,
      }),
  });
  const expensesQuery = useQuery({
    queryKey: [...CARE_EXPENSES_QUERY_KEY, 'all'],
    queryFn: () => listCareExpenses(),
  });
  const photosQuery = useInfiniteQuery({
    queryKey: [...CARE_PHOTOS_QUERY_KEY, 'confirmed', today, earliest],
    initialPageParam: today,
    queryFn: ({ pageParam }) =>
      listCarePhotos({ status: 'confirmed', start: windowStart(pageParam), end: pageParam }),
    getNextPageParam: (_last, _pages, windowEnd) => nextWindowEnd(windowEnd),
    enabled: startQuery.isSuccess,
  });

  // Both sources advance window by window; only fully loaded windows are used.
  const loadedWindows = Math.min(
    eventsQuery.data?.pages.length ?? 0,
    photosQuery.data?.pages.length ?? 0,
  );
  const loadedFrom =
    loadedWindows > 0
      ? windowStart(eventsQuery.data!.pageParams[loadedWindows - 1] as string)
      : today;
  const hasOlder = loadedWindows === 0 ? startQuery.isLoading : Boolean(eventsQuery.hasNextPage);
  const isLoadingOlder = eventsQuery.isFetchingNextPage || photosQuery.isFetchingNextPage;
  const loadedEvents = useMemo(() => {
    const seen = new Set<string>();
    return (eventsQuery.data?.pages.slice(0, loadedWindows).flat() ?? []).filter((event) => {
      // Ranges crossing a window edge come back in both windows.
      const key = `${event.id}|${event.date}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [eventsQuery.data, loadedWindows]);
  const loadedPhotos = useMemo(
    () => photosQuery.data?.pages.slice(0, loadedWindows).flat() ?? [],
    [photosQuery.data, loadedWindows],
  );
  const loadOlder = () => {
    if (!hasOlder || isLoadingOlder) return;
    void eventsQuery.fetchNextPage();
    void photosQuery.fetchNextPage();
  };

  const refreshEvents = () => {
    void queryClient.invalidateQueries({ queryKey: ['careTimeline'] });
    void queryClient.invalidateQueries({ queryKey: ['careTodos'] });
    void queryClient.invalidateQueries({ queryKey: CARE_EXPENSES_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: [...CARE_PHOTOS_QUERY_KEY, 'timelineStart'] });
  };

  // Events (with their whole group) that photos can be attached to.
  const eventOptions = useMemo<PhotoEventOption[]>(
    () => toEventOptions(loadedEvents),
    [loadedEvents],
  );

  const blocks = useMemo(() => {
    const events = [
      ...loadedEvents.filter((event) => event.date <= today),
      ...(upcomingQuery.data ?? []).filter(
        (event) => event.date > today && event.date <= upcomingEnd,
      ),
    ];
    const photos = loadedPhotos;
    const selfSubject = `self:${user.id}`;
    const subjectOf = (event: CalendarEvent) =>
      event.groupId === CalendarEventType.Alternating ||
      event.groupId.startsWith('CARE:self:')
        ? selfSubject
        : careSubjectOf(event.groupId, selfSubject);
    const nameOf = (subjectId: string) =>
      subjectId === selfSubject
        ? user.name || (isEnglish ? 'Me' : 'Ja')
        : savedCaregivers.find((item) => item.subjectId === subjectId)?.name ||
          (subjectId.startsWith('other:') && otherParent.name) ||
          (isEnglish ? 'Caregiver' : 'Opiekun');
    const colorOf = (subjectId: string) =>
      subjectId === selfSubject
        ? caregiverColors[selfSubject] ?? colorBlueGreen700
        : caregiverBackground(subjectId, caregiverColors);

    // Who cares for which ward each day: individual care (`CARE:<subject>~<ward>`)
    // overrides shared care; the first entry of a kind wins (as in the calendar).
    const sharedOwnerByDate = new Map<string, string>();
    const wardOwnerByDate = new Map<string, Map<string, string>>();
    [...events]
      .filter((event) => event.type === CalendarEventType.Alternating)
      .sort((left, right) => left.creationTime - right.creationTime)
      .forEach((event) => {
        const wardId =
          event.groupId === 'ALTERNATING' ? null : parseCareGroup(event.groupId)?.wardId;
        if (!wardId) {
          if (!sharedOwnerByDate.has(event.date)) {
            sharedOwnerByDate.set(event.date, subjectOf(event));
          }
          return;
        }
        const owners = wardOwnerByDate.get(event.date) ?? new Map<string, string>();
        if (!owners.has(wardId)) owners.set(wardId, subjectOf(event));
        wardOwnerByDate.set(event.date, owners);
      });
    const wardIds = wards.filter((ward) => ward.id).map((ward) => ward.id as string);
    const wardNameOf = (wardId: string) =>
      wards.find((ward) => ward.id === wardId)?.name ?? '';
    const careDates = [
      ...new Set([...sharedOwnerByDate.keys(), ...wardOwnerByDate.keys()]),
    ].sort();
    const careBlocks: TimelineBlock[] = [];
    // Open block per caregiver + ward set, extended while days follow each other.
    const openCareBlocks = new Map<string, TimelineBlock>();
    careDates.forEach((date) => {
      const shared = sharedOwnerByDate.get(date);
      const owners = wardOwnerByDate.get(date);
      const wardsBySubject = new Map<string, string[]>();
      if (wardIds.length === 0) {
        const subjectId = shared ?? owners?.values().next().value;
        if (subjectId) wardsBySubject.set(subjectId, []);
      } else {
        wardIds.forEach((wardId) => {
          const subjectId = owners?.get(wardId) ?? shared;
          if (!subjectId) return;
          wardsBySubject.set(subjectId, [...(wardsBySubject.get(subjectId) ?? []), wardId]);
        });
      }
      wardsBySubject.forEach((blockWards, subjectId) => {
        const groupKey = `${subjectId}|${blockWards.join(',')}`;
        const last = openCareBlocks.get(groupKey);
        if (
          last &&
          dayjs(last.end).add(1, 'day').format(DATE_FORMAT) === date &&
          // Past and upcoming care never merge across the "now" line.
          !(last.end <= today && date > today)
        ) {
          last.end = date;
          return;
        }
        const label = nameOf(subjectId);
        const block: TimelineBlock = {
          key: `${groupKey}|${date}`,
          kind: 'care',
          subjectId,
          wardIds: blockWards,
          start: date,
          end: date,
          label,
          color: colorOf(subjectId),
          photos: [],
          searchText: normalize(
            [
              label,
              savedCaregivers.find((item) => item.subjectId === subjectId)?.role,
              ...blockWards.map(wardNameOf),
              isEnglish ? 'care caregiver' : 'opieka opiekun',
            ].join(' '),
          ),
        };
        openCareBlocks.set(groupKey, block);
        careBlocks.push(block);
      });
    });

    const expenses = expensesQuery.data ?? [];
    const proofIdsOf = (expense: CareExpense) =>
      expense.photoIds ?? (expense.photoId ? [expense.photoId] : []);
    // Receipt / payment-proof photos live only with their expense.
    const receiptPhotoIds = new Set(expenses.flatMap(proofIdsOf));
    const photosById = new Map(photos.map((photo) => [photo.id, photo]));
    const proofsOf = (expense: CareExpense) =>
      proofIdsOf(expense)
        .map((id) => photosById.get(id))
        .filter(Boolean) as CarePhoto[];

    const photosByGroup = new Map<string, CarePhoto[]>();
    // An event keeps its own photos even when one is also an expense's proof.
    photos.forEach((photo) => {
      if (!photo.groupId) return;
      photosByGroup.set(photo.groupId, [...(photosByGroup.get(photo.groupId) ?? []), photo]);
    });
    // Receipts of expenses without an own date are shown on the expense's event.
    expenses.forEach((expense) => {
      if (expense.date || !expense.groupId) return;
      const list = photosByGroup.get(expense.groupId) ?? [];
      const missing = proofsOf(expense).filter(
        (receipt) => !list.some((photo) => photo.id === receipt.id),
      );
      if (missing.length) photosByGroup.set(expense.groupId, [...list, ...missing]);
    });

    const expensesByGroup = new Map<string, CareExpense[]>();
    expenses.forEach((expense) => {
      if (!expense.groupId) return;
      expensesByGroup.set(expense.groupId, [
        ...(expensesByGroup.get(expense.groupId) ?? []),
        expense,
      ]);
    });
    const expenseSearchText = (items: CareExpense[]) =>
      items.map((expense) => `${expense.name} ${expense.description} ${expense.amount}`).join(' ');

    const eventsByGroup = new Map<string, CalendarEvent[]>();
    events
      .filter((event) => !HIDDEN_TYPES.includes(event.type))
      .forEach((event) => {
        eventsByGroup.set(event.groupId, [...(eventsByGroup.get(event.groupId) ?? []), event]);
      });
    const attachedGroups = new Set<string>();
    const eventBlocks: TimelineBlock[] = [];
    eventsByGroup.forEach((groupEvents, groupId) => {
      toRuns(groupEvents.map((event) => event.date))
        // Runs crossing today are split at the "now" line.
        .flatMap((run) =>
          run.start <= today && run.end > today
            ? [
                { start: run.start, end: today },
                {
                  start: dayjs(today).add(1, 'day').format(DATE_FORMAT),
                  end: run.end,
                },
              ]
            : [run],
        )
        .forEach((run, runIndex) => {
        const event = groupEvents.find((item) => item.date === run.start) ?? groupEvents[0];
        // Photos and expenses of the event are shown once, on its first run.
        const groupPhotos = runIndex === 0 ? photosByGroup.get(groupId) ?? [] : [];
        const groupExpenses = runIndex === 0 ? expensesByGroup.get(groupId) ?? [] : [];
        if (groupPhotos.length) attachedGroups.add(groupId);
        eventBlocks.push({
          key: `${groupId}|${run.start}`,
          kind: 'event',
          start: run.start,
          end: run.end,
          label: event.name || event.type,
          color: event.style?.background ?? getEventTypeColor(event.type),
          description: event.description,
          event,
          expenses: groupExpenses,
          photos: groupPhotos,
          searchText: normalize(
            [
              event.name,
              event.description,
              photoCategoryLabel(event.type, language),
              TYPE_SEARCH_WORDS[event.type],
              groupExpenses.length
                ? `${expenseSearchText(groupExpenses)} ${TYPE_SEARCH_WORDS[CalendarEventType.Expense]}`
                : '',
              ...groupPhotos.map(
                (photo) =>
                  `${photo.description} ${photoCategoryLabel(photo.category, language)} ${photo.place} ${photo.country}`,
              ),
            ].join(' '),
          ),
        });
      });
    });

    // Closed tasks sit on the day they were closed.
    const taskByGroup = new Map<string, CalendarEvent>();
    [...(todosQuery.data ?? [])]
      .sort((left, right) => right.creationTime - left.creationTime)
      .forEach((todo) => {
        if (!taskByGroup.has(todo.groupId)) taskByGroup.set(todo.groupId, todo);
      });
    const taskBlocks: TimelineBlock[] = [...taskByGroup.values()]
      .filter((todo) => todo.completed)
      .map((todo) => {
        const closedOn = dayjs(todo.lastEditTime ?? todo.creationTime).format(DATE_FORMAT);
        return {
          key: `task|${todo.groupId}`,
          kind: 'task' as const,
          start: closedOn,
          end: closedOn,
          label: todo.name || (isEnglish ? 'Task' : 'Zadanie'),
          color: TASK_COLOR,
          description: todo.description,
          event: todo,
          photos: [],
          searchText: normalize(`${todo.name} ${todo.description} ${isEnglish ? 'task' : 'zadanie'}`),
        };
      })
      .filter((block) => block.end <= today);

    // Photos without an event are grouped per day. Photos of an event are shown
    // only on it (whatever their upload date); while the event's window is not
    // loaded yet they wait, and only photos of a missing event fall back here.
    const knownGroups = new Set(loadedEvents.map((event) => event.groupId));
    const loosePhotosByDate = new Map<string, CarePhoto[]>();
    photos
      .filter(
        (photo) =>
          !receiptPhotoIds.has(photo.id) &&
          (!photo.groupId ||
            (!attachedGroups.has(photo.groupId) &&
              !knownGroups.has(photo.groupId) &&
              !hasOlder)),
      )
      .forEach((photo) => {
        loosePhotosByDate.set(photo.takenDate, [
          ...(loosePhotosByDate.get(photo.takenDate) ?? []),
          photo,
        ]);
      });
    const photoBlocks: TimelineBlock[] = [...loosePhotosByDate.entries()].map(
      ([date, dayPhotos]) => {
        const descriptions = dayPhotos.map((photo) => photo.description).filter(Boolean);
        return {
          key: `photos|${date}`,
          kind: 'photo' as const,
          start: date,
          end: date,
          label:
            descriptions[0] ??
            (isEnglish
              ? `${dayPhotos.length} ${dayPhotos.length === 1 ? 'photo' : 'photos'}`
              : `${dayPhotos.length} ${dayPhotos.length === 1 ? 'zdjęcie' : 'zdjęcia'}`),
          color: PHOTO_COLOR,
          description: descriptions.slice(1).join(' · '),
          photos: dayPhotos,
          searchText: normalize(
            `${descriptions.join(' ')} ${dayPhotos
              .map((photo) => `${photoCategoryLabel(photo.category, language)} ${photo.place} ${photo.country}`)
              .join(' ')} ${isEnglish ? 'photo' : 'zdjęcie'}`,
          ),
        };
      },
    );

    // Expenses with their own date; the rest are only summed on their event.
    const eventNameByGroup = new Map(
      events.map((event) => [event.groupId, event.name || event.type] as const),
    );
    const expenseBlocks: TimelineBlock[] = expenses
      .filter((expense) => expense.date && expense.date <= today)
      .map((expense) => {
        const eventName = expense.groupId ? eventNameByGroup.get(expense.groupId) : undefined;
        const receipt = proofsOf(expense);
        const label =
          expense.name ||
          (expense.kind === 'alimony'
            ? isEnglish
              ? 'Alimony'
              : 'Alimenty'
            : isEnglish
              ? 'Expense'
              : 'Wydatek');
        return {
          key: `expense|${expense.id}`,
          kind: 'expense' as const,
          start: expense.date!,
          end: expense.date!,
          label,
          color: expenseColor(expense, today) ?? EXPENSE_COLOR,
          description: eventName,
          expense,
          expenses: [expense],
          photos: receipt,
          searchText: normalize(
            `${expenseSearchText([expense])} ${eventName ?? ''} ${TYPE_SEARCH_WORDS[CalendarEventType.Expense]}`,
          ),
        };
      });

    // Newest first, all blocks in one stream; care before events on the same day.
    const order: Record<BlockKind, number> = { care: 0, event: 1, expense: 2, task: 3, photo: 4 };
    return [...careBlocks, ...eventBlocks, ...expenseBlocks, ...taskBlocks, ...photoBlocks].sort(
      (left, right) =>
        right.end.localeCompare(left.end) ||
        right.start.localeCompare(left.start) ||
        order[left.kind] - order[right.kind],
    );
  }, [
    caregiverColors,
    expensesQuery.data,
    hasOlder,
    loadedEvents,
    isEnglish,
    language,
    otherParent.name,
    loadedPhotos,
    savedCaregivers,
    todosQuery.data,
    today,
    upcomingEnd,
    upcomingQuery.data,
    user.id,
    user.name,
    wards,
  ]);

  const query = normalize(search.trim());
  const upcomingBlocks = blocks.filter(
    (block) => block.start > today && (!query || block.searchText.includes(query)),
  );
  const pastBlocks = blocks.filter((block) => block.start <= today);
  // A block touching the oldest loaded day may continue further back; wait for that window.
  const completeBlocks = hasOlder
    ? pastBlocks.filter((block) => block.start > loadedFrom)
    : pastBlocks;
  const matchingBlocks = query
    ? completeBlocks.filter((block) => block.searchText.includes(query))
    : completeBlocks;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const visibleBlocks = matchingBlocks.slice(0, visibleCount);
  const canShowMore = matchingBlocks.length > visibleCount || hasOlder;
  const moreSentinelRef = useRef<HTMLLIElement>(null);
  const axisRef = useRef<HTMLOListElement>(null);
  const todayRowRef = useRef<HTMLLIElement>(null);

  // The striped "upcoming" backdrop reaches from the top of the axis down to
  // the "Now" line; axis lines run only between the first and the last dot
  // (per axis on phones: events left, care right; both on the one desktop axis).
  useEffect(() => {
    const axis = axisRef.current;
    const todayRow = todayRowRef.current;
    if (!axis || !todayRow) return;
    const update = () => {
      axis.style.setProperty(
        '--now-offset',
        `${todayRow.offsetTop + todayRow.offsetHeight / 2}px`,
      );
      const span = (selector: string) => {
        const rows = [...axis.querySelectorAll<HTMLElement>(selector)];
        if (!rows.length) return null;
        const center = (row: HTMLElement) => row.offsetTop + row.offsetHeight / 2;
        return { start: center(rows[0]), end: center(rows[rows.length - 1]) };
      };
      const setSpan = (name: string, value: { start: number; end: number } | null) => {
        axis.style.setProperty(`--${name}-start`, `${value?.start ?? 0}px`);
        axis.style.setProperty(
          `--${name}-end`,
          `${value ? axis.offsetHeight - value.end : axis.offsetHeight}px`,
        );
      };
      setSpan('axis', span(`.${styles.careRow}, .${styles.eventRow}`));
      setSpan('care-axis', span(`.${styles.careRow}`));
      setSpan('event-axis', span(`.${styles.eventRow}`));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(axis);
    return () => observer.disconnect();
  });

  useEffect(() => setVisibleCount(PAGE_SIZE), [query]);

  // Fetch older windows until the current page is full (searching needs the whole history).
  useEffect(() => {
    if (loadedWindows === 0) return;
    if (query || matchingBlocks.length < visibleCount) loadOlder();
  });

  useEffect(() => {
    const sentinel = moreSentinelRef.current;
    if (!sentinel || !canShowMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((count) =>
            matchingBlocks.length >= count ? count + PAGE_SIZE : count,
          );
        }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [canShowMore, matchingBlocks.length, tab]);

  const galleryPhotos = visibleBlocks.flatMap((block) => block.photos);

  const blockStyle = (block: TimelineBlock) =>
    ({
      '--block-color': block.color,
      '--block-text': getTextColor(block.color),
    }) as CSSProperties;
  const daysOf = (block: TimelineBlock) =>
    dayjs(block.end).diff(dayjs(block.start), 'day') + 1;
  const daysLabel = (days: number) =>
    isEnglish ? (days === 1 ? 'day' : 'days') : days === 1 ? 'dzień' : 'dni';
  const renderDays = (block: TimelineBlock) => (
    <span className={styles.blockDays}>
      <strong>{daysOf(block)}</strong>
      <small>{daysLabel(daysOf(block))}</small>
    </span>
  );
  const formatDates = (block: TimelineBlock) => {
    const start = dayjs(block.start).locale(language).format('D MMM YYYY');
    const end = dayjs(block.end).locale(language).format('D MMM YYYY');
    return block.start === block.end ? start : `${start} – ${end}`;
  };
  const formatRange = (block: TimelineBlock) =>
    daysOf(block) === 1
      ? formatDates(block)
      : `${formatDates(block)} · ${daysOf(block)} ${daysLabel(daysOf(block))}`;

  const openEvent = async (event: CalendarEvent) => {
    if (event.type === CalendarEventType.Todo) {
      setEventDialog({
        groupEvents: (todosQuery.data ?? []).filter((item) => item.groupId === event.groupId),
      });
      return;
    }
    // Loaded windows may hold only part of a long event, so fetch the whole group.
    try {
      setEventDialog({ groupEvents: await listCareEvents({ groupId: event.groupId }) });
    } catch {
      setEventDialog({
        groupEvents: loadedEvents.filter((item) => item.groupId === event.groupId),
      });
    }
  };

  const renderThumbnails = (block: TimelineBlock) =>
    block.photos.length > 0 && (
      <span className={styles.thumbnails}>
        {block.photos.slice(0, 6).map((photo) => (
          <button
            key={photo.id}
            type='button'
            className={styles.thumbnail}
            title={photo.description}
            onClick={(event) => {
              event.stopPropagation();
              setGallery({
                photos: galleryPhotos,
                index: Math.max(0, galleryPhotos.findIndex((item) => item.id === photo.id)),
              });
            }}
          >
            <img src={carePhotoUrl(photo.id)} alt={photo.description} loading='lazy' />
          </button>
        ))}
        {block.photos.length > 6 && (
          <span className={styles.moreThumbnails}>+{block.photos.length - 6}</span>
        )}
      </span>
    );

  const avatarOf = (subjectId?: string) => {
    if (!subjectId) return null;
    if (subjectId === `self:${user.id}`) return getAvatar('mine');
    return getAvatar('other', subjectId.split(':').slice(1).join(':'));
  };
  const initialsOf = (name: string) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('');

  const renderBlock = (block: TimelineBlock) => {
    if (block.kind === 'care') {
      const blockWards = (block.wardIds ?? []).map((wardId) => ({
        id: wardId,
        name: wards.find((ward) => ward.id === wardId)?.name ?? '',
      }));
      const wardNames = blockWards.map((ward) => ward.name).filter(Boolean).join(', ');
      return (
        <div
          className={styles.careBlock}
          data-mine={block.subjectId === `self:${user.id}` || undefined}
          title={`${block.label}${wardNames ? ` → ${wardNames}` : ''} · ${formatRange(block)}`}
        >
          {blockWards.length > 0 && (
            <span
              className={styles.careWards}
              aria-label={`${isEnglish ? 'Care of' : 'Opieka nad'}: ${wardNames}`}
              title={wardNames}
            >
              {blockWards.map((ward) => {
                const avatar = getAvatar('other', wardAvatarSubject(ward.id));
                return (
                  <span key={ward.id} className={styles.wardAvatar} title={ward.name}>
                    {avatar ? <img src={avatar} alt='' /> : initialsOf(ward.name || '?')}
                  </span>
                );
              })}
            </span>
          )}
          <span className={styles.blockText}>
            <strong>{block.label}</strong>
            <small>{formatDates(block)}</small>
          </span>
          <span className={styles.careAvatar} aria-hidden>
            {avatarOf(block.subjectId) ? (
              <img src={avatarOf(block.subjectId)!} alt='' />
            ) : (
              initialsOf(block.label)
            )}
          </span>
          {renderDays(block)}
        </div>
      );
    }

    if (block.kind === 'photo') {
      return (
        <div className={styles.eventBlock} title={block.label}>
          <span className={styles.eventIcon} aria-hidden>
            <Images size={14} />
          </span>
          <span className={styles.blockText}>
            <strong>{block.label}</strong>
            <small>{block.description || formatDates(block)}</small>
            {renderThumbnails(block)}
          </span>
        </div>
      );
    }

    if (block.kind === 'expense') {
      const expense = block.expense!;
      const when = [
        formatDates(block),
        expense.time !== null ? minutesToTime(expense.time) : '',
        block.description ?? '',
      ]
        .filter(Boolean)
        .join(' · ');
      return (
        <div
          className={styles.eventBlock}
          data-kind={block.kind}
          title={`${block.label} · ${when}`}
          role='button'
          tabIndex={0}
          onClick={() => setExpenseDialog({ expense })}
          onKeyDown={(keyEvent) => {
            if (keyEvent.key === 'Enter') setExpenseDialog({ expense });
          }}
        >
          <span className={styles.eventIcon} aria-hidden>
            {expense.kind === 'alimony' ? <HandCoins size={14} /> : <Wallet size={14} />}
          </span>
          <span className={styles.blockText}>
            <strong>{block.label}</strong>
            <small>{when}</small>
            {expenseStatus(expense, today) === 'unconfirmed' && (
              <span className={styles.unconfirmedChip}>
                <CircleAlert size={11} aria-hidden />
                {isEnglish ? 'Not confirmed' : 'Niepotwierdzone'}
              </span>
            )}
            {renderThumbnails(block)}
          </span>
          <span className={`${styles.blockDays} ${styles.blockAmount}`}>
            {hasProof(expense) && (
              <Paperclip
                size={14}
                className={styles.proofIcon}
                aria-label={isEnglish ? 'Has proof of payment' : 'Ma dowód płatności'}
              />
            )}
            <strong>{formatSignedAmount(expense, selfId, language)}</strong>
          </span>
        </div>
      );
    }

    const event = block.event!;
    const Icon = block.kind === 'task' ? CheckCircle2 : getEventTypeIcon(event.type);
    const amount = block.expenses?.length
      ? `${(() => {
          // A sign only when every expense on the event goes the same way.
          const directions = new Set(block.expenses.map((item) => moneyDirection(item, selfId)));
          const [direction] = [...directions];
          return directions.size === 1 ? (direction === 'in' ? '+' : direction === 'out' ? '−' : '') : '';
        })()}${formatTotals(block.expenses, language)}`
      : undefined;
    return (
      <div
        className={styles.eventBlock}
        data-kind={block.kind}
        title={`${block.label} · ${formatRange(block)}`}
        role='button'
        tabIndex={0}
        onClick={() => openEvent(event)}
        onKeyDown={(keyEvent) => {
          if (keyEvent.key === 'Enter') openEvent(event);
        }}
      >
        <span className={styles.eventIcon} aria-hidden>
          <Icon size={14} />
        </span>
        <span className={styles.blockText}>
          <strong>{block.label}</strong>
          <small>
            {block.kind === 'task'
              ? `${isEnglish ? 'Closed' : 'Zamknięte'} ${formatDates(block)}`
              : formatDates(block)}
          </small>
          {plainText(block.description) && (
            <span className={styles.blockDescription}>{plainText(block.description)}</span>
          )}
          {renderThumbnails(block)}
        </span>
        {block.kind === 'event' && (
          <button
            type='button'
            className={styles.addPhotoButton}
            title={isEnglish ? 'Add photos to this event' : 'Dodaj zdjęcia do wydarzenia'}
            aria-label={isEnglish ? 'Add photos to this event' : 'Dodaj zdjęcia do wydarzenia'}
            onClick={(clickEvent) => {
              clickEvent.stopPropagation();
              setPhotoUpload({ groupId: event.groupId });
            }}
          >
            <Camera size={15} aria-hidden />
          </button>
        )}
        {amount !== undefined ? (
          <span className={`${styles.blockDays} ${styles.blockAmount}`}>
            {block.expenses?.some(hasProof) && (
              <Paperclip
                size={14}
                className={styles.proofIcon}
                aria-label={isEnglish ? 'Has proof of payment' : 'Ma dowód płatności'}
              />
            )}
            <strong>{amount}</strong>
          </span>
        ) : (
          block.kind === 'event' && daysOf(block) > 1 && renderDays(block)
        )}
      </div>
    );
  };

  return (
    <PageContainer scrollable isFullWidth>
      <main
        className={styles.page}
        style={{ '--sticky-header-height': `${stickyHeaderHeight}px` } as CSSProperties}
      >
        <header className={settingsStyles.header}>
          <span className={settingsStyles.eyebrow}>
            {isEnglish ? 'Care calendar' : 'Kalendarz opieki'}
          </span>
          <h1>
            {tab === 'expenses'
              ? isEnglish
                ? 'Expenses'
                : 'Wydatki'
              : isEnglish
                ? 'Event history'
                : 'Historia wydarzeń'}
          </h1>
          <p>
            <span className={styles.leadLong}>
              {tab === 'expenses'
                ? isEnglish
                  ? 'Alimony, expenses and recurring payments, month by month.'
                  : 'Alimenty, wydatki i płatności cykliczne, miesiąc po miesiącu.'
                : isEnglish
                  ? 'Care, events, expenses, closed tasks and photos from today back in time.'
                  : 'Opieka, wydarzenia, wydatki, zamknięte zadania i zdjęcia od dziś wstecz.'}
            </span>
            <span className={styles.leadShort}>
              {tab === 'expenses'
                ? isEnglish
                  ? 'Alimony and expenses.'
                  : 'Alimenty i wydatki.'
                : isEnglish
                  ? 'Everything from today back.'
                  : 'Wszystko od dziś wstecz.'}
            </span>
          </p>
        </header>

        {tab === 'timeline' && (
        <div className={styles.stickyHeader} ref={stickyHeaderRef}>
        <div className={styles.tabsRow}>
          <label className={styles.searchBox}>
            <Search size={16} aria-hidden />
            <input
              type='search'
              value={search}
              placeholder={isEnglish ? 'Search…' : 'Szukaj…'}
              aria-label={isEnglish ? 'Search the timeline' : 'Szukaj na osi czasu'}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                type='button'
                aria-label={isEnglish ? 'Clear search' : 'Wyczyść wyszukiwanie'}
                onClick={() => setSearch('')}
              >
                <X size={15} aria-hidden />
              </button>
            )}
          </label>
          <div className={styles.addMenu} ref={addMenuRef}>
            <button
              type='button'
              className={styles.addButton}
              aria-expanded={isAddMenuOpen}
              aria-haspopup='menu'
              onClick={() => setIsAddMenuOpen((value) => !value)}
            >
              <Plus size={17} aria-hidden />
              {isEnglish ? 'Add' : 'Dodaj'}
            </button>
            {isAddMenuOpen && (
              <div className={styles.addMenuPanel} role='menu'>
                <button
                  type='button'
                  role='menuitem'
                  onClick={() => {
                    setIsAddMenuOpen(false);
                    setEventDialog({ groupEvents: [], initialType: CalendarEventType.Event });
                  }}
                >
                  <CalendarPlus size={16} aria-hidden />
                  {isEnglish ? 'Event' : 'Wydarzenie'}
                </button>
                <button
                  type='button'
                  role='menuitem'
                  onClick={() => {
                    setIsAddMenuOpen(false);
                    setExpenseDialog({});
                  }}
                >
                  <Wallet size={16} aria-hidden />
                  {isEnglish ? 'Expense' : 'Wydatek'}
                </button>
                <button
                  type='button'
                  role='menuitem'
                  onClick={() => {
                    setIsAddMenuOpen(false);
                    setExpenseDialog({ form: 'planned' });
                  }}
                >
                  <CalendarClock size={16} aria-hidden />
                  {isEnglish ? 'Plan a payment' : 'Zaplanuj wydatek'}
                </button>
                <button
                  type='button'
                  role='menuitem'
                  onClick={() => {
                    setIsAddMenuOpen(false);
                    setExpenseDialog({ form: 'alimony' });
                  }}
                >
                  <HandCoins size={16} aria-hidden />
                  {isEnglish ? 'Alimony' : 'Alimenty'}
                </button>
                <button
                  type='button'
                  role='menuitem'
                  onClick={() => {
                    setIsAddMenuOpen(false);
                    setPhotoUpload({});
                  }}
                >
                  <ImagePlus size={16} aria-hidden />
                  {isEnglish ? 'Photos' : 'Zdjęcia'}
                </button>
              </div>
            )}
          </div>
        </div>
        </div>
        )}

        {tab === 'timeline' && (
          <div className={styles.legend} aria-hidden>
            <span>{isEnglish ? 'Care' : 'Opieka'}</span>
            <span>{isEnglish ? 'Events' : 'Wydarzenia'}</span>
          </div>
        )}

        {tab === 'expenses' && (
          <ExpensesPanel
            onAdd={(form) => setExpenseDialog({ form })}
            onOpen={(expense) => setExpenseDialog({ expense })}
            onOpenSeries={(series) => setExpenseDialog({ series })}
          />
        )}

        {tab === 'timeline' && (
        <>
        <ol
          ref={axisRef}
          className={styles.axis}
          aria-busy={eventsQuery.isFetching || photosQuery.isFetching}
        >
          {upcomingBlocks.length > 0 && (
            <li className={styles.upcomingBackdrop} aria-hidden />
          )}
          {upcomingBlocks.length > 0 && (
            <li className={styles.upcomingRow}>
              <span>
                {isEnglish ? 'Coming week' : 'Nadchodzący tydzień'}
              </span>
            </li>
          )}
          {upcomingBlocks.map((block) => (
            <li
              key={`upcoming-${block.key}`}
              className={`${block.kind === 'care' ? styles.careRow : styles.eventRow} ${styles.upcomingBlock}`}
              style={blockStyle(block)}
            >
              {renderBlock(block)}
            </li>
          ))}
          <li className={styles.todayRow} ref={todayRowRef}>
            <span className={styles.todayMarker}>
              {isEnglish ? 'Now' : 'Teraz'} · {dayjs(today).locale(language).format('D MMM')}
            </span>
          </li>
          {loadedWindows === 0 && (
            <li className={styles.emptyRow}>
              <span>{isEnglish ? 'Loading…' : 'Ładowanie…'}</span>
            </li>
          )}
          {query && !hasOlder && visibleBlocks.length === 0 && (
            <li className={styles.emptyRow}>
              <span>
                {isEnglish ? 'Nothing matches the search.' : 'Nic nie pasuje do wyszukiwania.'}
              </span>
            </li>
          )}
          {visibleBlocks.map((block, index) => {
            const previous = visibleBlocks[index - 1];
            const isNewMonth = previous?.end.slice(0, 7) !== block.end.slice(0, 7);
            const isNewYear =
              previous !== undefined && previous.end.slice(0, 4) !== block.end.slice(0, 4);
            return (
              <Fragment key={block.key}>
                {isNewYear && (
                  <li className={styles.yearRow}>
                    <span>{block.end.slice(0, 4)}</span>
                  </li>
                )}
                {isNewMonth && (
                  <li className={styles.monthRow}>
                    <span>{dayjs(block.end).locale(language).format('MMMM YYYY')}</span>
                  </li>
                )}
                <li
                  className={block.kind === 'care' ? styles.careRow : styles.eventRow}
                  style={blockStyle(block)}
                >
                  {renderBlock(block)}
                </li>
              </Fragment>
            );
          })}
          {loadedWindows > 0 && canShowMore && (
            <li ref={moreSentinelRef} className={styles.emptyRow}>
              <span>
                {query && hasOlder
                  ? isEnglish
                    ? 'Searching older history…'
                    : 'Szukam w starszej historii…'
                  : isEnglish
                    ? 'Loading older entries…'
                    : 'Ładowanie starszych wpisów…'}
              </span>
            </li>
          )}
        </ol>
        </>
        )}
      </main>

      {eventDialog && (
        <TimelineEventDialog
          groupEvents={eventDialog.groupEvents}
          initialType={eventDialog.initialType}
          onClose={() => setEventDialog(null)}
          onSaved={refreshEvents}
        />
      )}
      {photoUpload && (
        <PhotoUploadDialog
          groupId={photoUpload.groupId}
          eventOptions={eventOptions}
          onClose={() => setPhotoUpload(null)}
          onUploaded={() => router.push('/alternating-care/approvals')}
        />
      )}
      {gallery && (
        <PhotoLightbox
          photos={gallery.photos}
          startIndex={gallery.index}
          onClose={() => setGallery(null)}
          onEdit={(photo) => {
            setGallery(null);
            setEditedPhoto(photo);
          }}
        />
      )}
      {editedPhoto && (
        <PhotoEditDialog
          photo={editedPhoto}
          eventOptions={eventOptions}
          onClose={() => setEditedPhoto(null)}
        />
      )}
      {expenseDialog && (
        <ExpenseDialog
          expense={expenseDialog.expense}
          series={expenseDialog.series}
          form={expenseDialog.form}
          eventOptions={eventOptions}
          onClose={() => setExpenseDialog(null)}
        />
      )}
    </PageContainer>
  );
}
