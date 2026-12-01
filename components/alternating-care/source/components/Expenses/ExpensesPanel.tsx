'use client';

import { useAppContext } from '@app/AppContext';
import { useQuery } from '@tanstack/react-query';
import {
  CARE_EXPENSES_QUERY_KEY,
  CARE_EXPENSE_SERIES_QUERY_KEY,
  CareExpense,
  CareExpenseKind,
  CareExpenseSeries,
  CurrencyTotals,
  ExpenseStatus,
  categoryLabel,
  expenseStatus,
  formatAmount,
  formatCurrencyTotals,
  formatSignedAmount,
  hasProof,
  groupExpensesByMonth,
  isTextParty,
  listCareExpenseSeries,
  listCareExpenses,
  matchesSearch,
  moneyDirection,
  seriesCount,
  textPartyName,
  usePayerOptions,
} from '@utils/careExpenses';
import { useCareWards } from '@utils/useCareWards';
import dayjs from 'dayjs';
import {
  BadgeCheck,
  CalendarClock,
  CircleAlert,
  HandCoins,
  List,
  Paperclip,
  PieChart,
  Plus,
  Repeat,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import type { ExpenseForm } from './ExpenseDialog';
import { ExpensesSummary } from './ExpensesSummary';
import styles from './expensesPanel.module.scss';

type View = 'months' | 'recurring' | 'summary';
type Filter = 'all' | 'expense' | 'alimony' | 'unconfirmed';

const isFilter = (value: string | null): value is Filter =>
  value === 'all' || value === 'expense' || value === 'alimony' || value === 'unconfirmed';

const MONTHS_PAGE = 6;

interface ExpensesPanelProps {
  onAdd: (form: ExpenseForm) => void;
  onOpen: (expense: CareExpense) => void;
  onOpenSeries: (series: CareExpenseSeries) => void;
}

/** Money next to the timeline: a statement by month, an analysis and recurring payments. */
export const ExpensesPanel = ({ onAdd, onOpen, onOpenSeries }: ExpensesPanelProps) => {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const [view, setView] = useState<View>('months');
  // Links can open a tab directly: ?view=months|recurring|summary and ?filter=alimony|all.
  const searchParams = useSearchParams();
  const requestedView = searchParams.get('view');
  const requestedFilter = searchParams.get('filter');
  useEffect(() => {
    if (requestedView === 'months' || requestedView === 'recurring' || requestedView === 'summary') {
      setView(requestedView);
    }
  }, [requestedView]);
  // Short labels replace the full ones on narrow screens.
  const views: Array<{ value: View; label: string; short: string; icon: typeof List }> = [
    {
      value: 'months',
      label: isEnglish ? 'Expense history' : 'Historia wydatków',
      short: isEnglish ? 'History' : 'Historia',
      icon: List,
    },
    {
      value: 'recurring',
      label: isEnglish ? 'Recurring expenses' : 'Wydatki cykliczne',
      short: isEnglish ? 'Recurring' : 'Cykle',
      icon: CalendarClock,
    },
    {
      value: 'summary',
      label: isEnglish ? 'Summary' : 'Zestawienie',
      short: isEnglish ? 'Analysis' : 'Analiza',
      icon: PieChart,
    },
  ];

  return (
    <div className={styles.panel}>
      <header className={styles.toolbar}>
        <div className={styles.views} role='tablist'>
          {views.map(({ value, label, short, icon: Icon }) => (
            <button
              key={value}
              type='button'
              role='tab'
              aria-selected={view === value}
              aria-label={label}
              onClick={() => setView(value)}
            >
              <Icon size={15} aria-hidden />
              <span className={styles.viewLabel}>{label}</span>
              <span className={styles.viewShort}>{short}</span>
            </button>
          ))}
        </div>
        <div className={styles.actions}>
          {/* Plans only take recurring payments and alimony; one-off expenses live in the history. */}
          {view === 'months' && (
            <button type='button' onClick={() => onAdd('expense')}>
              <Plus size={15} aria-hidden />
              {isEnglish ? 'Expense' : 'Wydatek'}
            </button>
          )}
          <button type='button' data-kind='recurring' onClick={() => onAdd('planned')}>
            <CalendarClock size={15} aria-hidden />
            {isEnglish ? 'Plan' : 'Zaplanuj'}
          </button>
          <button type='button' data-kind='alimony' onClick={() => onAdd('alimony')}>
            <HandCoins size={15} aria-hidden />
            {isEnglish ? 'Alimony' : 'Alimenty'}
          </button>
        </div>
      </header>
      {view === 'months' && (
        <MonthsView onOpen={onOpen} requestedFilter={isFilter(requestedFilter) ? requestedFilter : null} />
      )}
      {view === 'recurring' && <RecurringView onOpenSeries={onOpenSeries} onAdd={onAdd} />}
      {view === 'summary' && <ExpensesSummary onAdd={() => undefined} onOpen={onOpen} hideActions />}
    </div>
  );
};

/** Names of wards and caregivers for the entry lines. */
function useLabels() {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const { wards } = useCareWards();
  const payerOptions = usePayerOptions();
  return useMemo(() => {
    const names = new Map<string, string>();
    wards.forEach((ward) => ward.id && names.set(ward.id, ward.name));
    payerOptions.forEach((option) => names.set(option.value, option.label));
    const nameOf = (id: string) =>
      names.get(id) ?? (isTextParty(id) ? textPartyName(id) : isEnglish ? 'Other' : 'Inny');
    const kindName = (kind: CareExpenseKind) =>
      kind === 'alimony' ? (isEnglish ? 'Alimony' : 'Alimenty') : isEnglish ? 'Expense' : 'Wydatek';
    const details = (expense: CareExpense) =>
      [
        expense.kind === 'alimony'
          ? expense.periodMonth
            ? dayjs(`${expense.periodMonth}-01`).locale(language).format('MMMM YYYY')
            : ''
          : categoryLabel(expense.category, language),
        expense.wardIds.map(nameOf).join(', '),
        expense.kind === 'alimony' && expense.recipient
          ? `${nameOf(expense.payer ?? '')} → ${nameOf(expense.recipient)}`
          : expense.payer
            ? nameOf(expense.payer)
            : '',
      ]
        .filter(Boolean)
        .join(' · ');
    return { nameOf, kindName, details };
  }, [isEnglish, language, payerOptions, wards]);
}

const StatusChip = ({ status, isEnglish }: { status: ExpenseStatus; isEnglish: boolean }) => {
  if (!status) return null;
  const labels = {
    confirmed: isEnglish ? 'Confirmed' : 'Potwierdzone',
    planned: isEnglish ? 'Planned' : 'Zaplanowane',
    unconfirmed: isEnglish ? 'Not confirmed' : 'Brak potwierdzenia',
  };
  return (
    <span className={styles.status} data-status={status}>
      {status === 'confirmed' && <BadgeCheck size={12} aria-hidden />}
      {status === 'unconfirmed' && <CircleAlert size={12} aria-hidden />}
      {status === 'planned' && <CalendarClock size={12} aria-hidden />}
      {labels[status]}
    </span>
  );
};

const EntryRow = ({
  expense,
  today,
  onOpen,
}: {
  expense: CareExpense;
  today: string;
  onOpen: (expense: CareExpense) => void;
}) => {
  const { language, user } = useAppContext();
  const isEnglish = language === 'en';
  const selfId = `self:${user.id}`;
  const { kindName, details } = useLabels();
  const status = expenseStatus(expense, today);
  return (
    <li>
      <button type='button' className={styles.entry} onClick={() => onOpen(expense)}>
        <span className={styles.entryIcon} data-kind={expense.kind} data-status={status ?? ''}>
          {expense.kind === 'alimony' ? (
            <HandCoins size={16} aria-hidden />
          ) : expense.seriesId ? (
            <Repeat size={16} aria-hidden />
          ) : (
            <Wallet size={16} aria-hidden />
          )}
        </span>
        <span className={styles.entryText}>
          <strong>{expense.name || kindName(expense.kind)}</strong>
          <small>{details(expense)}</small>
        </span>
        <StatusChip status={status} isEnglish={isEnglish} />
        {hasProof(expense) && (
          <Paperclip
            size={14}
            className={styles.proofIcon}
            aria-label={isEnglish ? 'Has proof of payment' : 'Ma dowód płatności'}
          />
        )}
        <strong
          className={styles.amount}
          data-kind={expense.kind}
          data-direction={moneyDirection(expense, selfId) ?? ''}
        >
          {formatSignedAmount(expense, selfId, language)}
        </strong>
      </button>
    </li>
  );
};

const MonthsView = ({
  onOpen,
  requestedFilter,
}: {
  onOpen: (expense: CareExpense) => void;
  requestedFilter: Filter | null;
}) => {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const [filter, setFilter] = useState<Filter>(requestedFilter ?? 'all');
  useEffect(() => {
    if (requestedFilter) setFilter(requestedFilter);
  }, [requestedFilter]);
  const [visibleMonths, setVisibleMonths] = useState(MONTHS_PAGE);
  // Upcoming payments one month ahead at a time; more months load on demand.
  const [upcomingMonths, setUpcomingMonths] = useState(1);
  const selfId = usePayerOptions()[0]?.value ?? null;
  const today = dayjs().format('YYYY-MM-DD');
  const currentMonth = today.slice(0, 7);
  const expensesQuery = useQuery({
    queryKey: [...CARE_EXPENSES_QUERY_KEY, 'all'],
    queryFn: () => listCareExpenses(),
  });
  const all = expensesQuery.data ?? [];
  const [query, setQuery] = useState('');
  const isSearching = query.trim().length > 0;
  const { details, kindName } = useLabels();
  // Everything a person could type: title, note, category, people, kind, status, amount, date.
  const searchTexts = useMemo(() => {
    const statusNames = {
      confirmed: isEnglish ? 'confirmed' : 'potwierdzone',
      planned: isEnglish ? 'planned' : 'zaplanowane',
      unconfirmed: isEnglish ? 'not confirmed' : 'brak potwierdzenia niepotwierdzone',
    };
    return new Map(
      all.map((expense) => {
        const day = expense.day ?? expense.date ?? '';
        const status = expenseStatus(expense, today);
        return [
          expense.id,
          [
            expense.name,
            expense.description,
            details(expense),
            kindName(expense.kind),
            status ? statusNames[status] : '',
            formatSignedAmount(expense, selfId, language),
            String(expense.amount),
            String(expense.amount).replace('.', ','),
            expense.currency,
            day,
            day ? dayjs(day).locale(language).format('D MMMM YYYY dddd MMM') : '',
          ].join(' · '),
        ];
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expensesQuery.data, details, kindName, language, selfId, today]);
  const filtered = all.filter((expense) => {
    if (isSearching && !matchesSearch(searchTexts.get(expense.id) ?? '', query)) return false;
    if (filter === 'expense') return expense.kind === 'expense';
    if (filter === 'alimony') return expense.kind === 'alimony';
    if (filter === 'unconfirmed') return expenseStatus(expense, today) === 'unconfirmed';
    return true;
  });
  const isFuture = (expense: CareExpense) => (expense.day ?? expense.date ?? '') > today;
  const upcoming = filtered
    .filter(isFuture)
    .sort((left, right) => (left.day ?? '').localeCompare(right.day ?? ''));
  const upcomingEnd = dayjs(today).add(upcomingMonths, 'month').format('YYYY-MM-DD');
  const visibleUpcoming = isSearching
    ? upcoming
    : upcoming.filter((expense) => (expense.day ?? expense.date ?? '') <= upcomingEnd);
  const hasMoreUpcoming = visibleUpcoming.length < upcoming.length;
  const upcomingDays = [
    ...visibleUpcoming
      .reduce((byDay, expense) => {
        const day = expense.day ?? expense.date ?? '';
        byDay.set(day, [...(byDay.get(day) ?? []), expense]);
        return byDay;
      }, new Map<string, CareExpense[]>())
      .entries(),
  ];
  const months = useMemo(
    () => groupExpensesByMonth(filtered.filter((expense) => !isFuture(expense)), selfId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expensesQuery.data, filter, today, selfId, query, searchTexts],
  );
  // While searching every match is shown, not only the first page of months.
  const shownMonths = isSearching ? months : months.slice(0, visibleMonths);
  const matchCount = filtered.length;
  const unconfirmedCount = all.filter((expense) => expenseStatus(expense, today) === 'unconfirmed').length;
  const money = (totals: CurrencyTotals) => formatCurrencyTotals(totals, language) || '—';
  const dayLabel = (day: string) => {
    if (day === today) return isEnglish ? 'Today' : 'Dziś';
    if (day === dayjs().subtract(1, 'day').format('YYYY-MM-DD')) {
      return isEnglish ? 'Yesterday' : 'Wczoraj';
    }
    return dayjs(day).locale(language).format('dddd, D MMMM');
  };
  const filters: Array<{ value: Filter; label: string }> = [
    { value: 'all', label: isEnglish ? 'All' : 'Wszystko' },
    { value: 'expense', label: isEnglish ? 'Expenses' : 'Wydatki' },
    { value: 'alimony', label: isEnglish ? 'Alimony' : 'Alimenty' },
    {
      value: 'unconfirmed',
      label: `${isEnglish ? 'To confirm' : 'Do potwierdzenia'}${unconfirmedCount ? ` (${unconfirmedCount})` : ''}`,
    },
  ];

  if (expensesQuery.isLoading) {
    return <p className={styles.empty}>{isEnglish ? 'Loading…' : 'Ładowanie…'}</p>;
  }

  return (
    <div className={styles.statement}>
      <label className={styles.search}>
        <Search size={16} aria-hidden />
        <input
          type='search'
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={
            isEnglish
              ? 'Search: title, child, person, category, amount, date, status…'
              : 'Szukaj: tytuł, dziecko, osoba, kategoria, kwota, data, status…'
          }
          aria-label={isEnglish ? 'Search entries' : 'Szukaj wpisów'}
        />
        {isSearching && (
          <>
            <small>
              {isEnglish ? `${matchCount} found` : `znaleziono: ${matchCount}`}
            </small>
            <button
              type='button'
              onClick={() => setQuery('')}
              aria-label={isEnglish ? 'Clear search' : 'Wyczyść wyszukiwanie'}
            >
              <X size={14} aria-hidden />
            </button>
          </>
        )}
      </label>
      <div className={styles.filters} role='group'>
        {filters.map((option) => (
          <button
            key={option.value}
            type='button'
            aria-pressed={filter === option.value}
            data-alert={option.value === 'unconfirmed' && unconfirmedCount > 0}
            onClick={() => setFilter(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {upcoming.length > 0 && (
        <div className={styles.upcomingZone}>
        <section className={styles.upcomingMonth}>
          <header className={styles.monthHeader}>
            <h3>
              <CalendarClock size={16} aria-hidden />
              {isEnglish ? 'Upcoming' : 'Nadchodzące'}
            </h3>
            <span className={styles.monthTotal}>
              {formatCurrencyTotals(
                sumOf(visibleUpcoming.filter((item) => moneyDirection(item, selfId) !== 'in')),
                language,
              )
                ? `−${formatCurrencyTotals(
                    sumOf(visibleUpcoming.filter((item) => moneyDirection(item, selfId) !== 'in')),
                    language,
                  )}`
                : '—'}
            </span>
            <small>
              {isEnglish ? 'until ' : 'do '}
              {dayjs(upcomingEnd).locale(language).format('D MMMM YYYY')}
              {' · '}
              {isEnglish
                ? `${visibleUpcoming.length} payments`
                : `płatności: ${visibleUpcoming.length}`}
              {formatCurrencyTotals(
                sumOf(visibleUpcoming.filter((item) => moneyDirection(item, selfId) === 'in')),
                language,
              ) &&
                ` · ${isEnglish ? 'incoming' : 'wpływy'} +${formatCurrencyTotals(
                  sumOf(visibleUpcoming.filter((item) => moneyDirection(item, selfId) === 'in')),
                  language,
                )}`}
            </small>
          </header>
          {upcomingDays.map(([day, entries]) => (
            <div key={day} className={styles.day}>
              <h4>{dayLabel(day)}</h4>
              <ul className={styles.entries}>
                {entries.map((expense) => (
                  <EntryRow key={expense.id} expense={expense} today={today} onOpen={onOpen} />
                ))}
              </ul>
            </div>
          ))}
          <div className={styles.moreRow}>
            {!isSearching && hasMoreUpcoming && (
              <button
                type='button'
                className={styles.more}
                onClick={() => setUpcomingMonths((value) => value + 1)}
              >
                {isEnglish ? 'Load next month' : 'Pokaż kolejny miesiąc'}
              </button>
            )}
            {upcomingMonths > 1 && (
              <button
                type='button'
                className={styles.more}
                onClick={() => setUpcomingMonths(1)}
              >
                {isEnglish ? 'Collapse' : 'Zwiń'}
              </button>
            )}
          </div>
        </section>
        <div className={styles.nowDivider} aria-hidden>
          <span>
            {isEnglish ? 'Now' : 'Teraz'} · {dayjs(today).locale(language).format('D MMM')}
          </span>
        </div>
        </div>
      )}

      {months.length === 0 && (
        <p className={styles.empty}>
          {isSearching
            ? isEnglish
              ? 'Nothing matches the search.'
              : 'Nic nie pasuje do wyszukiwania.'
            : isEnglish
              ? 'No entries yet.'
              : 'Brak wpisów.'}
        </p>
      )}

      {shownMonths.map((month) => (
        <section key={month.month} className={styles.month}>
          <header className={styles.monthHeader}>
            <h3>{dayjs(`${month.month}-01`).locale(language).format('MMMM YYYY')}</h3>
            <span className={styles.monthTotal}>{money(month.totals)}</span>
            <small>
              {[
                formatCurrencyTotals(month.dailyAverage, language) &&
                  `${isEnglish ? 'avg.' : 'śr.'} ${formatCurrencyTotals(month.dailyAverage, language)} / ${
                    isEnglish ? 'day' : 'dzień'
                  }`,
                formatCurrencyTotals(month.alimonyPaid, language) &&
                  `${isEnglish ? 'alimony paid' : 'alimenty zapłacone'} ${formatCurrencyTotals(month.alimonyPaid, language)}`,
                formatCurrencyTotals(month.alimonyReceived, language) &&
                  `${isEnglish ? 'alimony received' : 'alimenty otrzymane'} ${formatCurrencyTotals(month.alimonyReceived, language)}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </header>
          {month.days.map((day) => (
            <div key={day.day} className={styles.day}>
              <h4>{dayLabel(day.day)}</h4>
              <ul className={styles.entries}>
                {day.entries.map((expense) => (
                  <EntryRow key={expense.id} expense={expense} today={today} onOpen={onOpen} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}

      {!isSearching && months.length > visibleMonths && (
        <button
          type='button'
          className={styles.more}
          onClick={() => setVisibleMonths((value) => value + MONTHS_PAGE)}
        >
          {isEnglish ? 'Show older months' : 'Pokaż starsze miesiące'}
        </button>
      )}
    </div>
  );
};

const sumOf = (expenses: CareExpense[]) => {
  const totals: CurrencyTotals = {};
  expenses.forEach((expense) => {
    totals[expense.currency] =
      Math.round(((totals[expense.currency] ?? 0) + expense.amount) * 100) / 100;
  });
  return totals;
};

const RecurringView = ({
  onOpenSeries,
  onAdd,
}: {
  onOpenSeries: (series: CareExpenseSeries) => void;
  onAdd: (form: ExpenseForm) => void;
}) => {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const { nameOf } = useLabels();
  const today = dayjs().format('YYYY-MM-DD');
  const seriesQuery = useQuery({
    queryKey: CARE_EXPENSE_SERIES_QUERY_KEY,
    queryFn: listCareExpenseSeries,
  });
  const expensesQuery = useQuery({
    queryKey: [...CARE_EXPENSES_QUERY_KEY, 'all'],
    queryFn: () => listCareExpenses(),
  });
  const entriesBySeries = useMemo(() => {
    const map = new Map<string, CareExpense[]>();
    (expensesQuery.data ?? []).forEach((expense) => {
      if (!expense.seriesId) return;
      map.set(expense.seriesId, [...(map.get(expense.seriesId) ?? []), expense]);
    });
    return map;
  }, [expensesQuery.data]);
  const list = seriesQuery.data ?? [];

  if (seriesQuery.isLoading) {
    return <p className={styles.empty}>{isEnglish ? 'Loading…' : 'Ładowanie…'}</p>;
  }
  if (list.length === 0) {
    return (
      <section className={styles.emptyCard}>
        <Repeat size={26} aria-hidden />
        <strong>{isEnglish ? 'Nothing planned' : 'Nic nie zaplanowano'}</strong>
        <span>
          {isEnglish
            ? 'Rent, loan, insurance, tutoring or alimony: plan them once and each payment lands in the calendar, waiting for a proof.'
            : 'Czynsz, kredyt, ubezpieczenie, korepetycje czy alimenty: zaplanuj raz, a każda płatność trafi do kalendarza i będzie czekać na dowód.'}
        </span>
        <div className={styles.actions}>
          <button type='button' data-kind='recurring' onClick={() => onAdd('planned')}>
            <CalendarClock size={15} aria-hidden />
            {isEnglish ? 'Plan an expense' : 'Zaplanuj wydatek'}
          </button>
          <button type='button' data-kind='alimony' onClick={() => onAdd('alimony')}>
            <HandCoins size={15} aria-hidden />
            {isEnglish ? 'Plan alimony' : 'Zaplanuj alimenty'}
          </button>
        </div>
      </section>
    );
  }

  return (
    <>
    <h3 className={styles.seriesHeading}>
      {isEnglish ? 'Existing recurring plans' : 'Istniejące plany cykliczne'}
    </h3>
    <ul className={styles.seriesList}>
      {list.map((series) => {
        const entries = entriesBySeries.get(series.id) ?? [];
        const statuses = entries.map((entry) => expenseStatus(entry, today));
        const confirmed = statuses.filter((status) => status === 'confirmed').length;
        const unconfirmed = statuses.filter((status) => status === 'unconfirmed').length;
        const next = entries
          .filter((entry) => expenseStatus(entry, today) === 'planned')
          .sort((left, right) => (left.day ?? '').localeCompare(right.day ?? ''))[0];
        const count = seriesCount(series);
        const range = `${dayjs(`${series.startMonth}-01`).locale(language).format('MMM YYYY')} – ${
          series.endMonth
            ? dayjs(`${series.endMonth}-01`).locale(language).format('MMM YYYY')
            : isEnglish
              ? 'no end'
              : 'bez końca'
        }`;
        return (
          <li key={series.id}>
            <button type='button' className={styles.seriesCard} onClick={() => onOpenSeries(series)}>
              <span className={styles.entryIcon} data-kind={series.kind}>
                {series.kind === 'alimony' ? <HandCoins size={16} aria-hidden /> : <Repeat size={16} aria-hidden />}
              </span>
              <span className={styles.entryText}>
                <strong>
                  {series.name || (series.kind === 'alimony' ? (isEnglish ? 'Alimony' : 'Alimenty') : isEnglish ? 'Recurring payment' : 'Płatność cykliczna')}
                </strong>
                <small>
                  {[
                    isEnglish
                      ? `every month, day ${series.dayOfMonth}`
                      : `co miesiąc, ${series.dayOfMonth}. dnia`,
                    range + (count ? ` (${count})` : ''),
                    series.kind === 'alimony'
                      ? series.alimonyBasis === 'voluntary'
                        ? isEnglish
                          ? 'voluntary'
                          : 'dobrowolne'
                        : isEnglish
                          ? 'court-ordered'
                          : 'zasądzone'
                      : categoryLabel(series.category, language),
                    series.wardIds.map(nameOf).join(', '),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                <span className={styles.seriesProgress}>
                  <span data-status='confirmed'>
                    <BadgeCheck size={12} aria-hidden />
                    {isEnglish ? `${confirmed} confirmed` : `potwierdzone: ${confirmed}`}
                  </span>
                  {unconfirmed > 0 && (
                    <span data-status='unconfirmed'>
                      <CircleAlert size={12} aria-hidden />
                      {isEnglish ? `${unconfirmed} without confirmation` : `bez potwierdzenia: ${unconfirmed}`}
                    </span>
                  )}
                  {next && (
                    <span data-status='planned'>
                      <CalendarClock size={12} aria-hidden />
                      {isEnglish ? 'next' : 'następna'}{' '}
                      {dayjs(next.day ?? next.date).locale(language).format('D MMM')}
                    </span>
                  )}
                </span>
              </span>
              <strong className={styles.amount} data-kind={series.kind}>
                {formatAmount(series.amount, series.currency, language)}
              </strong>
            </button>
          </li>
        );
      })}
    </ul>
    </>
  );
};
