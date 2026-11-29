import type { CalendarEvent } from '@api/db/types';
import { normalizeCalendarRange } from '@components/Calendar/Calendar.helpers';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useAppSearchParams } from '@utils/useAppSearchParams';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { listCareEvents } from './careEventsApi';

export type CareEventsQuery = {
  data?: CalendarEvent[];
  isError: boolean;
  isPending: boolean;
  refetch: () => Promise<unknown>;
};

const MONTH_FORMAT = 'YYYY-MM';

const monthsOfRange = (start: string, end: string) => {
  const months: string[] = [];
  let cursor = dayjs(start).startOf('month');
  const last = dayjs(end).startOf('month');
  while (!cursor.isAfter(last)) {
    months.push(cursor.format(MONTH_FORMAT));
    cursor = cursor.add(1, 'month');
  }
  return months;
};

// The cache is per month, but months requested in the same tick are grouped
// into contiguous segments and fetched with one request per segment — so
// navigation downloads only the gaps and shrinking the range costs nothing.
type MonthWaiter = {
  resolve: (events: CalendarEvent[]) => void;
  reject: (error: unknown) => void;
};
const pendingMonths = new Map<string, MonthWaiter[]>();
let isFlushScheduled = false;

function flushPendingMonths() {
  isFlushScheduled = false;
  const batch = new Map(pendingMonths);
  pendingMonths.clear();
  const segments: string[][] = [];
  [...batch.keys()].sort().forEach((month) => {
    const segment = segments.at(-1);
    if (
      segment &&
      dayjs(segment.at(-1)).add(1, 'month').format(MONTH_FORMAT) === month
    ) {
      segment.push(month);
    } else {
      segments.push([month]);
    }
  });
  segments.forEach((segment) => {
    listCareEvents({
      start: dayjs(segment[0]).startOf('month').format('YYYY-MM-DD'),
      end: dayjs(segment.at(-1)).endOf('month').format('YYYY-MM-DD'),
    })
      .then((events) => {
        const byMonth = new Map<string, CalendarEvent[]>(
          segment.map((month) => [month, []]),
        );
        events.forEach((event) =>
          byMonth.get(event.date.slice(0, 7))?.push(event),
        );
        segment.forEach((month) =>
          batch
            .get(month)
            ?.forEach((waiter) => waiter.resolve(byMonth.get(month) ?? [])),
        );
      })
      .catch((error) =>
        segment.forEach((month) =>
          batch.get(month)?.forEach((waiter) => waiter.reject(error)),
        ),
      );
  });
}

function fetchMonthEvents(month: string) {
  return new Promise<CalendarEvent[]>((resolve, reject) => {
    pendingMonths.set(month, [
      ...(pendingMonths.get(month) ?? []),
      { resolve, reject },
    ]);
    if (!isFlushScheduled) {
      isFlushScheduled = true;
      setTimeout(flushPendingMonths, 0);
    }
  });
}

const monthQuery = (month: string) => ({
  queryKey: ['careEvents', 'month', month],
  queryFn: () => fetchMonthEvents(month),
  // Cached months render instantly; freshness comes from SSE pushes,
  // focus refetches and mutation invalidations — all in the background.
  staleTime: 60_000,
  retry: 3,
  retryDelay: (attempt: number) => Math.min(1000 * 2 ** attempt, 8000),
});

// The React Query cache is the shared, global store of calendar months:
// every view reading through this hook reuses the same per-month entries.
export const useGetAllEventsQuery = (options?: {
  lazy?: boolean;
  /** Gates the fetch until the calendar knows its real month range. */
  enabled?: boolean;
}) => {
  const lazy = options?.lazy ?? false;
  const enabled = options?.enabled ?? true;
  const { startDate, endDate } = useAppSearchParams();
  const queryClient = useQueryClient();

  const rangeMonths = useMemo(() => {
    const normalized = normalizeCalendarRange(startDate, endDate);
    return monthsOfRange(normalized.start, normalized.end);
  }, [endDate, startDate]);
  // Every month observed so far (visible ranges and on-demand loads from
  // mobile scroll / day plan) stays observed: navigating the range never drops
  // already loaded data, edges are only added, and SSE invalidations keep all
  // retained months fresh.
  const [retainedMonths, setRetainedMonths] = useState<string[]>([]);
  useEffect(() => {
    // Range corrections before the fetch is enabled are not worth keeping.
    if (!enabled) return;
    setRetainedMonths((current) =>
      rangeMonths.every((month) => current.includes(month))
        ? current
        : [...new Set([...current, ...rangeMonths])],
    );
  }, [enabled, rangeMonths]);
  const months = useMemo(
    () => [...new Set([...rangeMonths, ...retainedMonths])].sort(),
    [retainedMonths, rangeMonths],
  );

  const results = useQueries({
    queries: months.map((month) => ({ ...monthQuery(month), enabled })),
  });

  const events = useMemo(() => {
    const merged = new Map<string, CalendarEvent>();
    results.forEach((result) => {
      result.data?.forEach((event) => {
        merged.set(`${event.groupId}:${event.date}:${event.type}`, event);
      });
    });
    return [...merged.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.map((result) => result.dataUpdatedAt).join(',')]);

  const loadMonth = useCallback(
    async (date: string, ignoreBounds = false) => {
      if (!lazy) return;
      const month = dayjs(date).format(MONTH_FORMAT);
      if (!ignoreBounds) {
        const normalized = normalizeCalendarRange(startDate, endDate);
        if (
          month < normalized.start.slice(0, 7) ||
          month > normalized.end.slice(0, 7)
        ) {
          return;
        }
      }
      setRetainedMonths((current) =>
        current.includes(month) ? current : [...current, month],
      );
      return queryClient.ensureQueryData(monthQuery(month));
    },
    [endDate, lazy, queryClient, startDate]
  );

  const refetch = useCallback(
    () => Promise.all(results.map((result) => result.refetch())),
    [results]
  );

  // The loader reflects only the months of the visible range that have no
  // data yet; lazily preloaded months and background refreshes stay silent.
  const isPending = rangeMonths.some(
    (month) => results[months.indexOf(month)]?.isPending ?? false,
  );

  return {
    query: {
      data: events,
      isError: results.some((result) => result.isError),
      isPending,
      refetch,
    } satisfies CareEventsQuery,
    refetch,
    loadMonth,
  };
};