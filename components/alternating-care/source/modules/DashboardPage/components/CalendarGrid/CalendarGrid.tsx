'use client';

import { CalendarEvent } from '@api/db/types';
import { Calendar } from '@components/Calendar/Calendar';
import {
  dateFormat,
  DESKTOP_CALENDAR_MAX_MONTHS,
  normalizeCalendarRange,
} from '@components/Calendar/Calendar.helpers';
import { useVirtualizer } from '@tanstack/react-virtual';
import { generateAbsArray } from '@utils/array';
import { cssZoom } from '@utils/cssZoom';
import { useAppSearchParams } from '@utils/useAppSearchParams';
import dayjs from 'dayjs';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { CalendarPointerHandlers } from '../Dashboard/useSelection';
import styles from './CalendarGrid.module.scss';

interface CalendarGridProps {
  data: CalendarEvent[];
  isAlternatingVisible: boolean;
  isOtherCareVisible: boolean;
  isEventsVisible: boolean;
  isMultiSelectionMode: boolean;
  handlers: CalendarPointerHandlers;
  selection: Set<string>;
  onMonthVisible: (
    date: string,
    ignoreBounds?: boolean
  ) => Promise<CalendarEvent[] | void>;
  /** Called once the measured column count settles and the range is final. */
  onRangeSettled?: () => void;
  /** Mobile: each increment scrolls the list back to the current month. */
  todayRequest?: number;
}

const MONTHS_BEFORE = 6;
// Start month, the visible months and 6 more below the viewport.
const INITIAL_MONTH_COUNT = MONTHS_BEFORE + 8;
const MONTHS_PER_LOAD = 6;
const EDGE_THRESHOLD = 1200;
const SCROLL_IDLE_DELAY = 200;
const DESKTOP_MONTH_MIN_WIDTH = 360;
const DESKTOP_MONTH_GAP = 24;
const DESKTOP_MONTH_MAX_COLUMNS = 5;
// Months rendered on desktop: rows at least half visible in the viewport, capped.
const DESKTOP_MAX_RENDERED_MONTHS = DESKTOP_CALENDAR_MAX_MONTHS;

// Height of a month card: heading plus one row per calendar week (Monday-first).
const estimateMonthHeight = (month: string) => {
  const date = dayjs(month);
  const firstDayOffset = (date.startOf('month').day() + 6) % 7;
  const weeks = Math.ceil((firstDayOffset + date.daysInMonth()) / 7);
  return 54 + weeks * 52;
};

export const CalendarGrid = (props: CalendarGridProps) => {
  const {
    data,
    isAlternatingVisible,
    isOtherCareVisible,
    isMultiSelectionMode,
    selection,
    handlers,
    onMonthVisible,
    onRangeSettled,
    isEventsVisible,
    todayRequest,
  } = props;

  const { startDate, endDate } = useAppSearchParams();
  const startingDate = dayjs(startDate).format(dateFormat);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const gridLength = normalizeCalendarRange(startDate, endDate).monthCount;
  const [mobileMonthStart, setMobileMonthStart] = useState(-MONTHS_BEFORE);
  const [mobileMonthCount, setMobileMonthCount] = useState(INITIAL_MONTH_COUNT);
  const [mobileMonthsAnchor, setMobileMonthsAnchor] = useState(startingDate);
  const pendingLoad = useRef(false);
  const prependAnchor = useRef<{ month: string; top: number } | null>(null);
  const positionedFor = useRef<string | null>(null);
  const calendarGridRef = useRef<HTMLDivElement | null>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState<number | null>(null);
  // Height of the sticky tab bar covering the top of the scroll container.
  const [stickyOffset, setStickyOffset] = useState(0);
  // null until the container has been measured for the first time.
  const [desktopColumnCount, setDesktopColumnCount] = useState<number | null>(null);
  // Months that fit the scroll viewport (+1 row) for the measured layout.
  const [desktopCapacity, setDesktopCapacity] = useState<number | null>(null);
  // Capacity that stayed unchanged long enough to act on it; the
  // surrounding panels (widgets, day plan) settle the layout in steps.
  const [settledCapacity, setSettledCapacity] = useState<number | null>(null);
  const router = useRouter();

  const months = useMemo(
    () =>
      generateAbsArray(gridLength).map((_, index) =>
        dayjs(startingDate)
          .add(index, 'month')
          .startOf('month')
          .format(dateFormat)
      ),
    [gridLength, startingDate]
  );
  const mobileMonths = useMemo(
    () =>
      generateAbsArray(mobileMonthCount).map((_, index) =>
        dayjs(startingDate)
          .add(mobileMonthStart + index, 'month')
          .startOf('month')
          .format(dateFormat)
      ),
    [mobileMonthCount, mobileMonthStart, startingDate]
  );
  const visibleMonths = isMobileViewport ? mobileMonths : months;

  const rowVirtualizer = useVirtualizer({
    enabled: isMobileViewport && scrollElement !== null,
    count: mobileMonths.length,
    getScrollElement: () => scrollElement,
    estimateSize: (index) => estimateMonthHeight(mobileMonths[index]),
    overscan: 2,
    scrollMargin: scrollMargin ?? 0,
    scrollPaddingStart: stickyOffset,
    getItemKey: (index) => mobileMonths[index],
  });
  const virtualItems = rowVirtualizer.getVirtualItems();

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const updateViewport = () => setIsMobileViewport(media.matches);
    updateViewport();
    media.addEventListener('change', updateViewport);
    return () => media.removeEventListener('change', updateViewport);
  }, []);

  if (mobileMonthsAnchor !== startingDate) {
    setMobileMonthsAnchor(startingDate);
    setMobileMonthStart(-MONTHS_BEFORE);
    setMobileMonthCount(INITIAL_MONTH_COUNT);
  }

  useEffect(() => {
    setScrollElement(
      calendarGridRef.current?.closest<HTMLElement>('[data-scroll-viewport]') ??
        null
    );
  }, []);

  useLayoutEffect(() => {
    if (isMobileViewport) return;
    const grid = calendarGridRef.current;
    const container = grid?.parentElement;
    if (!grid || !container) return;

    const updateColumns = () => {
      const zoom = cssZoom(container);
      const availableWidth = container.getBoundingClientRect().width / zoom;
      const columns = Math.max(
        1,
        Math.min(
          DESKTOP_MONTH_MAX_COLUMNS,
          Math.floor(
            (availableWidth + DESKTOP_MONTH_GAP) /
              (DESKTOP_MONTH_MIN_WIDTH + DESKTOP_MONTH_GAP)
          )
        )
      );
      setDesktopColumnCount((current) =>
        current === columns ? current : columns
      );

      // Rows that fully fit below the grid's top edge, plus one more row.
      const viewport = grid.closest<HTMLElement>('[data-scroll-viewport]');
      const slot = grid.querySelector<HTMLElement>('[data-care-month]');
      if (!viewport || !slot) return;
      const viewportRect = viewport.getBoundingClientRect();
      const gridOffset =
        grid.getBoundingClientRect().top - viewportRect.top + viewport.scrollTop;
      const rowGap =
        (parseFloat(getComputedStyle(grid).rowGap) || DESKTOP_MONTH_GAP) *
        cssZoom(grid);
      const rowHeight = slot.getBoundingClientRect().height;
      if (rowHeight <= 0) return;
      // Fully visible rows plus the next one only when at least half of it shows.
      const visibleRows =
        (viewportRect.height - gridOffset + rowGap) / (rowHeight + rowGap);
      const fullRows = Math.floor(visibleRows);
      const rows = Math.max(
        1,
        visibleRows - fullRows >= 0.5 ? fullRows + 1 : fullRows
      );
      // 4 columns → max 12, 5 columns → max 15 (never a partial 4th row).
      const maxRows =
        columns >= 4 ? 3 : Math.floor(DESKTOP_MAX_RENDERED_MONTHS / columns);
      const capacity = Math.min(
        DESKTOP_MAX_RENDERED_MONTHS,
        columns * Math.min(rows, maxRows)
      );
      setDesktopCapacity((current) =>
        current === capacity ? current : capacity
      );
    };

    updateColumns();
    const observer = new ResizeObserver(updateColumns);
    observer.observe(container);
    const viewport = grid.closest('[data-scroll-viewport]');
    if (viewport) observer.observe(viewport);
    return () => observer.disconnect();
  }, [isMobileViewport]);

  // Debounce: act on the capacity only after it stops changing.
  useEffect(() => {
    if (isMobileViewport || desktopCapacity === null) return;
    const timer = window.setTimeout(
      () => setSettledCapacity(desktopCapacity),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [desktopCapacity, isMobileViewport]);

  // Measure container → compute capacity → only then load months (once); the
  // URL range is synced to the months that fit, so the range picker and the
  // fast navigation step match what is rendered.
  useEffect(() => {
    if (isMobileViewport) {
      onRangeSettled?.();
      return;
    }
    if (settledCapacity === null || !startDate || !endDate) return;
    const monthCount = normalizeCalendarRange(startDate, endDate).monthCount;
    if (monthCount !== settledCapacity) {
      const params = new URLSearchParams(window.location.search);
      params.set(
        'endDate',
        dayjs(startDate)
          .add(settledCapacity - 1, 'month')
          .endOf('month')
          .format(dateFormat)
      );
      router.replace(`${window.location.pathname}?${params.toString()}`);
      return;
    }
    // No correction needed: the URL range matches the measured capacity.
    onRangeSettled?.();
  }, [
    settledCapacity,
    endDate,
    isMobileViewport,
    onRangeSettled,
    router,
    startDate,
  ]);

  // Offset of the grid inside the scroll container (content rendered above it).
  useLayoutEffect(() => {
    const grid = calendarGridRef.current;
    if (!grid || !scrollElement || !isMobileViewport) return;
    const updateMargin = () => {
      const margin =
        grid.getBoundingClientRect().top -
        scrollElement.getBoundingClientRect().top +
        scrollElement.scrollTop;
      setScrollMargin((current) =>
        current !== null && Math.abs(current - margin) < 1 ? current : margin
      );
      const stickyHeader = Array.from(
        scrollElement.querySelectorAll<HTMLElement>('nav, [data-sticky-header]')
      ).find((node) => getComputedStyle(node).position === 'sticky');
      setStickyOffset(stickyHeader?.offsetHeight ?? 0);
    };
    updateMargin();
    const observer = new ResizeObserver(updateMargin);
    if (scrollElement.firstElementChild) {
      observer.observe(scrollElement.firstElementChild);
    }
    return () => observer.disconnect();
  }, [isMobileViewport, scrollElement]);

  // Loads months intersecting the scroll viewport plus one buffer month on each side.
  const loadViewportMonths = useCallback(() => {
    const grid = calendarGridRef.current;
    if (!grid || !scrollElement) return;
    const viewport = scrollElement.getBoundingClientRect();
    const visible = Array.from(
      grid.querySelectorAll<HTMLElement>('[data-care-month]')
    )
      .filter((node) => {
        const bounds = node.getBoundingClientRect();
        return bounds.bottom > viewport.top && bounds.top < viewport.bottom;
      })
      .map((node) => node.dataset.careMonth ?? '')
      .filter(Boolean)
      .sort();
    if (visible.length === 0) return;

    const last = dayjs(visible[visible.length - 1]).add(1, 'month');
    for (
      let month = dayjs(visible[0]).subtract(1, 'month');
      !month.isAfter(last);
      month = month.add(1, 'month')
    ) {
      onMonthVisible(month.format(dateFormat), true)?.catch(() => undefined);
    }
  }, [onMonthVisible, scrollElement]);

  useEffect(() => {
    if (!isMobileViewport || !scrollElement) return;
    const timer = window.setTimeout(loadViewportMonths, 150);
    return () => window.clearTimeout(timer);
  }, [
    isMobileViewport,
    loadViewportMonths,
    mobileMonthCount,
    mobileMonthStart,
    scrollElement,
  ]);

  // Initial position: the current month (or the URL start month when the
  // current month is outside the list) starts right below the sticky tabs.
  useLayoutEffect(() => {
    if (!isMobileViewport || !scrollElement || scrollMargin === null) return;
    if (positionedFor.current === startingDate) return;
    positionedFor.current = startingDate;
    prependAnchor.current = null;
    const currentMonthIndex = mobileMonths.indexOf(
      dayjs().startOf('month').format(dateFormat)
    );
    const targetIndex =
      currentMonthIndex >= 0 ? currentMonthIndex : -mobileMonthStart;
    scrollElement.scrollTop =
      scrollMargin -
      stickyOffset +
      mobileMonths
        .slice(0, targetIndex)
        .reduce((sum, month) => sum + estimateMonthHeight(month), 0);
    rowVirtualizer.scrollToIndex(targetIndex, { align: 'start' });
  }, [
    isMobileViewport,
    mobileMonthStart,
    mobileMonths,
    rowVirtualizer,
    scrollElement,
    scrollMargin,
    startingDate,
    stickyOffset,
  ]);

  useEffect(() => {
    if (!todayRequest || !isMobileViewport) return;
    const currentMonth = dayjs().startOf('month');
    const index = mobileMonths.indexOf(currentMonth.format(dateFormat));
    if (index >= 0) {
      rowVirtualizer.scrollToIndex(index, { align: 'start' });
      return;
    }
    // Current month outside the loaded list: restart the range from it.
    const params = new URLSearchParams(window.location.search);
    params.set('startDate', currentMonth.format(dateFormat));
    params.set(
      'endDate',
      currentMonth.add(gridLength - 1, 'month').endOf('month').format(dateFormat)
    );
    router.replace(`${window.location.pathname}?${params.toString()}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayRequest]);

  useEffect(() => {
    if (!isMobileViewport || !scrollElement) return;

    let loadTimer = 0;
    let extendTimer = 0;
    const scheduleLoad = () => {
      window.clearTimeout(loadTimer);
      loadTimer = window.setTimeout(loadViewportMonths, 120);
    };

    // Months are added only once scrolling has stopped near an edge, so the
    // list never changes under an active (momentum) scroll.
    const extendMonths = () => {
      if (pendingLoad.current) return;
      const distanceFromBottom =
        scrollElement.scrollHeight -
        scrollElement.clientHeight -
        scrollElement.scrollTop;

      if (scrollElement.scrollTop < EDGE_THRESHOLD) {
        const viewportTop = scrollElement.getBoundingClientRect().top;
        const anchor = Array.from(
          scrollElement.querySelectorAll<HTMLElement>('[data-care-month]')
        )
          .sort(
            (a, b) =>
              a.getBoundingClientRect().top - b.getBoundingClientRect().top
          )
          .find((node) => node.getBoundingClientRect().bottom > viewportTop);
        if (!anchor?.dataset.careMonth) return;
        pendingLoad.current = true;
        prependAnchor.current = {
          month: anchor.dataset.careMonth,
          top: anchor.getBoundingClientRect().top - viewportTop,
        };
        setMobileMonthStart((start) => start - MONTHS_PER_LOAD);
        setMobileMonthCount((count) => count + MONTHS_PER_LOAD);
        return;
      }

      if (distanceFromBottom < EDGE_THRESHOLD) {
        pendingLoad.current = true;
        setMobileMonthCount((count) => count + MONTHS_PER_LOAD);
      }
    };

    const handleScroll = () => {
      scheduleLoad();
      window.clearTimeout(extendTimer);
      extendTimer = window.setTimeout(extendMonths, SCROLL_IDLE_DELAY);
    };

    scrollElement.addEventListener('scroll', handleScroll, { passive: true });
    scheduleLoad();
    return () => {
      window.clearTimeout(loadTimer);
      window.clearTimeout(extendTimer);
      scrollElement.removeEventListener('scroll', handleScroll);
    };
  }, [isMobileViewport, loadViewportMonths, scrollElement, startingDate]);

  // Keep the first visible month exactly where it was after months are
  // prepended above it (first from virtualizer offsets, then from the DOM once
  // the new rows are measured).
  useLayoutEffect(() => {
    const anchor = prependAnchor.current;
    if (scrollElement && anchor) {
      prependAnchor.current = null;
      const index = mobileMonths.indexOf(anchor.month);
      const item = rowVirtualizer.measurementsCache[index];
      if (item) scrollElement.scrollTop = item.start - anchor.top;

      const alignToAnchor = () => {
        const node = scrollElement.querySelector<HTMLElement>(
          `[data-care-month="${anchor.month}"]`
        );
        if (!node) return;
        const top =
          node.getBoundingClientRect().top -
          scrollElement.getBoundingClientRect().top;
        if (Math.abs(top - anchor.top) >= 1) {
          scrollElement.scrollTop += top - anchor.top;
        }
      };
      let frame = requestAnimationFrame(() => {
        alignToAnchor();
        frame = requestAnimationFrame(() => {
          alignToAnchor();
          pendingLoad.current = false;
        });
      });
      return () => {
        cancelAnimationFrame(frame);
        pendingLoad.current = false;
      };
    }
    pendingLoad.current = false;
  }, [mobileMonthCount, mobileMonthStart, scrollElement]);

  useEffect(() => {
    const grid = calendarGridRef.current;
    if (!grid || isMobileViewport) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const date = (entry.target as HTMLElement).dataset.careMonth;
          if (date) void onMonthVisible(date);
        });
      },
      { rootMargin: '0px' }
    );

    grid.querySelectorAll('[data-care-month]').forEach((node) => {
      observer.observe(node);
    });

    return () => observer.disconnect();
  }, [isMobileViewport, visibleMonths, onMonthVisible]);

  const renderCalendar = (month: string, index: number) => (
    <div
      className={styles.calendarSlot}
      key={`month-plan-view-${index}-${month}`}
      data-care-month={month}
    >
      <Calendar
        className={styles.calendar}
        startDate={month}
        endDate={dayjs(month).endOf('month').add(1, 'day').format(dateFormat)}
        rowSize={7}
        isTodayVisible
        isWeekendsVisible
        isPlanVisible={false}
        isAlternatingVisible={isAlternatingVisible}
        isOtherCareVisible={isOtherCareVisible}
        isEventsVisible={isEventsVisible}
        displayStrategy='separateMonths'
        events={data}
        {...handlers}
        selection={Array.from(selection)}
        isMultiSelectionMode={isMultiSelectionMode}
      />
    </div>
  );

  if (!isMobileViewport) {
    return (
      <div
        className={styles.calendarGrid}
        ref={calendarGridRef}
        style={
          {
            '--desktop-calendar-columns': desktopColumnCount ?? 1,
          } as CSSProperties
        }
      >
        {months.map(renderCalendar)}
      </div>
    );
  }

  return (
    <div
      className={styles.virtualCalendarGrid}
      ref={calendarGridRef}
      style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
    >
      {virtualItems.map((item) => (
        <div
          key={item.key}
          ref={rowVirtualizer.measureElement}
          data-index={item.index}
          className={styles.virtualCalendarRow}
          style={{
            transform: `translateY(${item.start - (scrollMargin ?? 0)}px)`,
          }}
        >
          {renderCalendar(mobileMonths[item.index], item.index)}
        </div>
      ))}
    </div>
  );
};
