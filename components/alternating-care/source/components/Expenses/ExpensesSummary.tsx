'use client';

import { listCareEvents } from '@api/db/events/careEventsApi';
import { useAppContext } from '@app/AppContext';
import { useQuery } from '@tanstack/react-query';
import {
  CARE_EXPENSES_QUERY_KEY,
  CareExpense,
  CareExpenseKind,
  CurrencyTotals,
  GENERAL_BALANCE_ROW,
  balanceByWard,
  categoryLabel,
  expenseBreakdown,
  formatAmount,
  formatCurrencyTotals,
  isTextParty,
  listCareExpenses,
  monthlyTrend,
  summarizeExpenses,
  textPartyName,
  usePayerOptions,
} from '@utils/careExpenses';
import { useCareWards } from '@utils/useCareWards';
import dayjs from 'dayjs';
import {
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  HandCoins,
  Plus,
  Wallet,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { DonutCard, TrendChart } from './ExpensesCharts';
import styles from './expensesSummary.module.scss';

const WINDOW_MONTHS = 12;

interface ExpensesSummaryProps {
  onAdd: (kind: CareExpenseKind) => void;
  onOpen: (expense: CareExpense) => void;
  /** The panel around it already offers the add buttons. */
  hideActions?: boolean;
}

/** Monthly money overview next to the timeline: costs, averages, for whom, who paid, alimony. */
export const ExpensesSummary = ({ onAdd, onOpen, hideActions = false }: ExpensesSummaryProps) => {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const [month, setMonth] = useState(() => dayjs().format('YYYY-MM'));
  const [range, setRange] = useState<'month' | 'year'>('month');
  const { wards } = useCareWards();
  const payerOptions = usePayerOptions();
  const selfId = payerOptions[0]?.value ?? null;

  const expensesQuery = useQuery({
    queryKey: [...CARE_EXPENSES_QUERY_KEY, 'all'],
    queryFn: () => listCareExpenses(),
  });
  const windowStart = dayjs(`${month}-01`)
    .subtract(WINDOW_MONTHS - 1, 'month')
    .format('YYYY-MM-DD');
  const windowEnd = dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD');
  // Expenses without their own date take the date of their event.
  const eventsQuery = useQuery({
    queryKey: ['careTimeline', 'expenseEvents', windowStart, windowEnd],
    queryFn: () => listCareEvents({ start: windowStart, end: windowEnd }),
    staleTime: 60_000,
  });
  const eventDates = useMemo(() => {
    const dates = new Map<string, string>();
    (eventsQuery.data ?? []).forEach((event) => {
      const known = dates.get(event.groupId);
      if (!known || event.date < known) dates.set(event.groupId, event.date);
    });
    return dates;
  }, [eventsQuery.data]);

  const summary = useMemo(
    () =>
      summarizeExpenses(expensesQuery.data ?? [], eventDates, month, WINDOW_MONTHS),
    [eventDates, expensesQuery.data, month],
  );

  const wardName = new Map(wards.filter((ward) => ward.id).map((ward) => [ward.id!, ward.name]));
  const payerName = new Map(payerOptions.map((option) => [option.value, option.label]));
  const beneficiaryLabel = (id: string) =>
    id === ''
      ? isEnglish
        ? 'Own / not assigned'
        : 'Własne / bez przypisania'
      : wardName.get(id) ?? payerName.get(id) ?? (isEnglish ? 'Other' : 'Inny');
  const payerLabel = (id: string) =>
    id === ''
      ? isEnglish
        ? 'Not set'
        : 'Nie wybrano'
      : payerName.get(id) ??
        (isTextParty(id) ? textPartyName(id) : isEnglish ? 'Other caregiver' : 'Inny opiekun');
  const money = (totals: CurrencyTotals) => formatCurrencyTotals(totals, language) || '—';

  // Charts use the currency most entries are in.
  const mainCurrency = useMemo(() => {
    const counts = new Map<string, number>();
    (expensesQuery.data ?? []).forEach((expense) =>
      counts.set(expense.currency, (counts.get(expense.currency) ?? 0) + 1),
    );
    return [...counts.entries()].sort(([, left], [, right]) => right - left)[0]?.[0] ?? 'PLN';
  }, [expensesQuery.data]);

  const monthLabel = dayjs(`${month}-01`).locale(language).format('MMMM YYYY');
  const isLoading = expensesQuery.isLoading || eventsQuery.isLoading;

  const today = dayjs().format('YYYY-MM-DD');
  const rangeStart = range === 'month' ? `${month}-01` : windowStart;
  const rangeEnd = windowEnd < today ? windowEnd : today;
  const balanceRows = useMemo(
    () =>
      balanceByWard(expensesQuery.data ?? [], {
        selfId,
        wardIds: wards.flatMap((ward) => (ward.id ? [ward.id] : [])),
        from: rangeStart,
        to: rangeEnd,
        eventDates,
      }).filter(
        (row) =>
          row.id !== GENERAL_BALANCE_ROW ||
          Object.keys(row.expenses).length + Object.keys(row.alimonyPaid).length +
            Object.keys(row.alimonyReceived).length > 0,
      ),
    [eventDates, expensesQuery.data, rangeEnd, rangeStart, selfId, wards],
  );
  const totalRow = balanceRows.find((row) => row.id === '');
  const alimonyNet = useMemo(() => {
    const net: CurrencyTotals = {};
    Object.entries(totalRow?.alimonyReceived ?? {}).forEach(([currency, amount]) => {
      net[currency] = (net[currency] ?? 0) + amount;
    });
    Object.entries(totalRow?.alimonyPaid ?? {}).forEach(([currency, amount]) => {
      net[currency] = Math.round(((net[currency] ?? 0) - amount) * 100) / 100;
    });
    return net;
  }, [totalRow]);
  const trend = useMemo(
    () =>
      monthlyTrend(expensesQuery.data ?? [], {
        selfId,
        endMonth: month,
        months: WINDOW_MONTHS,
        currency: mainCurrency,
        eventDates,
      }),
    [eventDates, expensesQuery.data, mainCurrency, month, selfId],
  );
  const lastPoint = trend.at(-1);
  const breakdownOf = (by: 'category' | 'payer' | 'beneficiary') =>
    expenseBreakdown(expensesQuery.data ?? [], {
      by,
      from: rangeStart,
      to: rangeEnd,
      currency: mainCurrency,
      eventDates,
    });
  const byCategory = breakdownOf('category');
  const byPayer = breakdownOf('payer');
  const byBeneficiary = breakdownOf('beneficiary');
  const shortMonth = (value: string) => dayjs(value).locale(language).format('MMM YYYY');
  const trendLabel = `${shortMonth(windowStart)} – ${shortMonth(`${month}-01`)}`;
  const rangeLabel = range === 'month' ? monthLabel : trendLabel;
  const balanceLabel = (id: string) =>
    id === ''
      ? isEnglish
        ? 'Total'
        : 'Razem'
      : id === GENERAL_BALANCE_ROW
        ? isEnglish
          ? 'General (home, own)'
          : 'Ogólne (dom, własne)'
        : wardName.get(id) ?? (isEnglish ? 'Other' : 'Inny');
  // "−1 200,00 zł" / "+1 000,00 zł"; a dash when there is nothing.
  const signed = (totals: CurrencyTotals, sign: 1 | -1) => {
    const entries = Object.entries(totals).filter(([, amount]) => amount !== 0);
    if (!entries.length) {
      const [currency] = Object.keys(totals);
      return currency ? formatAmount(0, currency, language) : '—';
    }
    return entries
      .map(([currency, amount]) => {
        const value = amount * sign;
        return `${value < 0 ? '−' : '+'}${formatAmount(Math.abs(value), currency, language)}`;
      })
      .join(' ');
  };

  return (
    <div className={styles.summary}>
      <header className={styles.toolbar}>
        <div className={styles.monthNav}>
          <button
            type='button'
            aria-label={isEnglish ? 'Previous month' : 'Poprzedni miesiąc'}
            onClick={() =>
              setMonth(dayjs(`${month}-01`).subtract(1, 'month').format('YYYY-MM'))
            }
          >
            <ChevronLeft size={18} aria-hidden />
          </button>
          <strong>{rangeLabel}</strong>
          <button
            type='button'
            aria-label={isEnglish ? 'Next month' : 'Następny miesiąc'}
            onClick={() => setMonth(dayjs(`${month}-01`).add(1, 'month').format('YYYY-MM'))}
          >
            <ChevronRight size={18} aria-hidden />
          </button>
        </div>
        <div className={styles.rangeToggle} role='group' aria-label={isEnglish ? 'Range' : 'Zakres'}>
          <button type='button' aria-pressed={range === 'month'} onClick={() => setRange('month')}>
            {isEnglish ? 'Month' : 'Miesiąc'}
          </button>
          <button type='button' aria-pressed={range === 'year'} onClick={() => setRange('year')}>
            {isEnglish ? `${WINDOW_MONTHS} months` : `${WINDOW_MONTHS} mies.`}
          </button>
        </div>
        {!hideActions && (
        <div className={styles.actions}>
          <button type='button' onClick={() => onAdd('expense')}>
            <Plus size={15} aria-hidden />
            {isEnglish ? 'Expense' : 'Wydatek'}
          </button>
          <button type='button' onClick={() => onAdd('alimony')}>
            <HandCoins size={15} aria-hidden />
            {isEnglish ? 'Alimony' : 'Alimenty'}
          </button>
        </div>
        )}
      </header>

      {isLoading ? (
        <p className={styles.empty}>{isEnglish ? 'Loading…' : 'Ładowanie…'}</p>
      ) : (
        <>
          <div className={styles.kpis}>
            <section className={styles.kpi}>
              <small>{isEnglish ? 'Expenses' : 'Wydatki'}</small>
              <strong>{signed(totalRow?.expenses ?? {}, -1)}</strong>
              <span>{rangeLabel}</span>
            </section>
            <section className={styles.kpi}>
              <small>{isEnglish ? 'Monthly average' : 'Średnio miesięcznie'}</small>
              <strong>{formatAmount(lastPoint?.rolling3 ?? 0, mainCurrency, language)}</strong>
              <span>
                {isEnglish ? '3-month average · 12 months: ' : 'średnia 3 mies. · 12 mies.: '}
                {formatAmount(lastPoint?.rolling12 ?? 0, mainCurrency, language)}
              </span>
            </section>
            <section className={styles.kpi} data-kind='alimony'>
              <small>{isEnglish ? 'Alimony net' : 'Alimenty netto'}</small>
              <strong>{signed(alimonyNet, 1)}</strong>
              <span>
                {signed(totalRow?.alimonyReceived ?? {}, 1)} / {signed(totalRow?.alimonyPaid ?? {}, -1)}
              </span>
            </section>
            <section
              className={styles.kpi}
              data-sign={Object.values(totalRow?.balance ?? {}).some((value) => value < 0) ? 'negative' : 'positive'}
            >
              <small>{isEnglish ? 'Balance' : 'Bilans'}</small>
              <strong>{signed(totalRow?.balance ?? {}, 1)}</strong>
              <span>{isEnglish ? 'in minus out' : 'wpływy minus wydatki'}</span>
            </section>
          </div>

          <section className={styles.card}>
            <header className={styles.balanceHeader}>
              <h3>{isEnglish ? 'Month by month' : 'Przebieg miesięczny'}</h3>
              <small className={styles.balanceNote}>
                {isEnglish
                  ? `${trendLabel}, declared entries included`
                  : `${trendLabel}, z wpisami deklarowanymi`}
              </small>
            </header>
            <TrendChart points={trend} currency={mainCurrency} language={language} />
          </section>

          <section className={`${styles.card} ${styles.balance}`}>
            <header className={styles.balanceHeader}>
              <h3>{isEnglish ? 'Balance by ward' : 'Bilans na podopiecznych'}</h3>
              <small className={styles.balanceNote}>{rangeLabel}</small>
            </header>
            <div className={styles.balanceTable} role='table'>
              <div className={styles.balanceRow} role='row' data-head>
                <span role='columnheader' />
                <span role='columnheader'>{isEnglish ? 'Expenses' : 'Wydatki'}</span>
                <span role='columnheader'>{isEnglish ? 'Alimony paid' : 'Alimenty zapłacone'}</span>
                <span role='columnheader'>{isEnglish ? 'Alimony received' : 'Alimenty otrzymane'}</span>
                <span role='columnheader'>{isEnglish ? 'Balance' : 'Bilans'}</span>
              </div>
              {balanceRows.map((row) => (
                <div
                  key={row.id || 'total'}
                  className={styles.balanceRow}
                  role='row'
                  data-total={row.id === '' || undefined}
                >
                  <strong role='rowheader'>{balanceLabel(row.id)}</strong>
                  <span role='cell' data-label={isEnglish ? 'Expenses' : 'Wydatki'}>
                    {signed(row.expenses, -1)}
                  </span>
                  <span role='cell' data-label={isEnglish ? 'Alimony paid' : 'Alimenty zapłacone'}>
                    {signed(row.alimonyPaid, -1)}
                  </span>
                  <span role='cell' data-label={isEnglish ? 'Alimony received' : 'Alimenty otrzymane'}>
                    {signed(row.alimonyReceived, 1)}
                  </span>
                  <strong
                    role='cell'
                    data-label={isEnglish ? 'Balance' : 'Bilans'}
                    data-sign={
                      Object.values(row.balance).some((value) => value < 0)
                        ? 'negative'
                        : Object.values(row.balance).some((value) => value > 0)
                          ? 'positive'
                          : undefined
                    }
                  >
                    {signed(row.balance, 1)}
                  </strong>
                </div>
              ))}
            </div>
            <p className={styles.balanceNote}>
              {isEnglish
                ? 'Only payments up to today. Costs for several wards are split equally.'
                : 'Tylko płatności do dziś. Koszty kilku podopiecznych dzielone po równo.'}
            </p>
          </section>

          <div className={styles.donuts}>
            <DonutCard
              title={isEnglish ? 'Main categories' : 'Kategorie główne'}
              rows={byCategory}
              labelOf={(key) => categoryLabel(key, language) || (isEnglish ? 'Other' : 'Inne')}
              currency={mainCurrency}
              language={language}
              emptyLabel={isEnglish ? 'No expenses' : 'Brak wydatków'}
            />
            <DonutCard
              title={isEnglish ? 'Payers' : 'Płatnicy'}
              rows={byPayer}
              labelOf={payerLabel}
              currency={mainCurrency}
              language={language}
              emptyLabel={isEnglish ? 'No expenses' : 'Brak wydatków'}
            />
            <DonutCard
              title={isEnglish ? 'Beneficiaries' : 'Beneficjenci'}
              rows={byBeneficiary}
              labelOf={beneficiaryLabel}
              currency={mainCurrency}
              language={language}
              emptyLabel={isEnglish ? 'No expenses' : 'Brak wydatków'}
            />
          </div>

          <section className={styles.card}>
            <h3>{isEnglish ? 'Entries' : 'Wpisy'}</h3>
            {summary.entries.length === 0 ? (
              <p className={styles.empty}>
                {isEnglish ? 'Nothing in this month.' : 'Brak wpisów w tym miesiącu.'}
              </p>
            ) : (
              <ul className={styles.entries}>
                {summary.entries.map((entry) => (
                  <li key={entry.id}>
                    <button type='button' onClick={() => onOpen(entry)}>
                      <span className={styles.entryIcon} data-kind={entry.kind}>
                        {entry.kind === 'alimony' ? (
                          <HandCoins size={15} aria-hidden />
                        ) : (
                          <Wallet size={15} aria-hidden />
                        )}
                      </span>
                      <span className={styles.entryText}>
                        <strong>
                          {entry.name ||
                            (entry.kind === 'alimony'
                              ? isEnglish
                                ? 'Alimony'
                                : 'Alimenty'
                              : isEnglish
                                ? 'Expense'
                                : 'Wydatek')}
                        </strong>
                        <small>
                          {[
                            dayjs(entry.day).locale(language).format('D MMM'),
                            entry.wardIds.length
                              ? entry.wardIds.map(beneficiaryLabel).join(', ')
                              : '',
                            entry.payer ? payerLabel(entry.payer) : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </span>
                      {entry.kind === 'alimony' && (
                        <span
                          className={styles.status}
                          data-confirmed={Boolean(entry.photoId)}
                        >
                          {entry.photoId && <BadgeCheck size={13} aria-hidden />}
                          {entry.photoId
                            ? isEnglish
                              ? 'Confirmed'
                              : 'Potwierdzone'
                            : isEnglish
                              ? 'Declared'
                              : 'Deklarowane'}
                        </span>
                      )}
                      <strong className={styles.amount}>
                        {formatAmount(entry.amount, entry.currency, language)}
                      </strong>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
};
