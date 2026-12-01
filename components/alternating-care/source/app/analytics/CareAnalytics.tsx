'use client';

import { listCareEvents } from '@api/db/events/careEventsApi';
import { CalendarEventType } from '@api/db/types';
import { useAppContext } from '@app/AppContext';
import summaryStyles from '@components/Expenses/expensesSummary.module.scss';
import { useQuery } from '@tanstack/react-query';
import { careStats } from '@utils/careAnalytics';
import { caregiverBackground } from '@utils/caregiverColors';
import { usePayerOptions } from '@utils/careExpenses';
import { useCareWards } from '@utils/useCareWards';
import { useCaregiverColors } from '@utils/useCaregiverColors';
import { otherParentSubjectId, useOtherParent } from '@utils/useOtherParent';
import dayjs from 'dayjs';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import styles from './analytics.module.scss';

const WINDOW_MONTHS = 12;

/** Care days per caregiver: family and each ward, handovers, streaks, month by month. */
export const CareAnalytics = () => {
  const { user, language } = useAppContext();
  const isEnglish = language === 'en';
  const [month, setMonth] = useState(() => dayjs().format('YYYY-MM'));
  const [range, setRange] = useState<'month' | 'year'>('year');
  const { wards } = useCareWards();
  const { profile: otherParent } = useOtherParent();
  const payerOptions = usePayerOptions();
  const colors = useCaregiverColors();
  const selfId = `self:${user.id}`;
  const fallbackSubject = otherParentSubjectId(otherParent);

  const windowStart = dayjs(`${month}-01`).subtract(WINDOW_MONTHS - 1, 'month').format('YYYY-MM-DD');
  const windowEnd = dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD');
  const eventsQuery = useQuery({
    queryKey: ['careAnalytics', windowStart, windowEnd],
    queryFn: () =>
      listCareEvents({ type: CalendarEventType.Alternating, start: windowStart, end: windowEnd }),
  });
  const events = useMemo(
    () =>
      (eventsQuery.data ?? []).filter((event) => event.type === CalendarEventType.Alternating),
    [eventsQuery.data],
  );
  const from = range === 'month' ? `${month}-01` : windowStart;
  const scopes = useMemo(
    () => [
      { id: null as string | null, name: isEnglish ? 'Whole family' : 'Cała rodzina' },
      ...wards.flatMap((ward) => (ward.id ? [{ id: ward.id, name: ward.name }] : [])),
    ],
    [isEnglish, wards],
  );
  const statsByScope = useMemo(
    () =>
      scopes.map((scope) => ({
        scope,
        stats: careStats(events, { wardId: scope.id, selfId, fallbackSubject, from, to: windowEnd }),
      })),
    [events, fallbackSubject, from, scopes, selfId, windowEnd],
  );
  const family = statsByScope[0]?.stats;
  const yearly = useMemo(
    () => careStats(events, { wardId: null, selfId, fallbackSubject, from: windowStart, to: windowEnd }),
    [events, fallbackSubject, selfId, windowEnd, windowStart],
  );

  const nameOf = (subject: string) =>
    payerOptions.find((option) => option.value === subject)?.label ??
    (subject === fallbackSubject
      ? otherParent.name || (isEnglish ? 'Other parent' : 'Drugi rodzic')
      : isEnglish
        ? 'Other caregiver'
        : 'Inny opiekun');
  const colorOf = (subject: string) =>
    subject === selfId ? (colors[subject] ?? '#2d5465') : caregiverBackground(subject, colors);
  // Caregivers in order of their share, so legends and bars line up.
  const subjects = Object.entries(family?.bySubject ?? {})
    .sort(([, left], [, right]) => right - left)
    .map(([subject]) => subject);
  const chartSubjects = Object.entries(yearly.bySubject)
    .sort(([, left], [, right]) => right - left)
    .map(([subject]) => subject);
  const chartData = yearly.months.map((item) => ({
    label: dayjs(`${item.month}-01`).locale(language).format('MMM YY'),
    ...item.bySubject,
  }));
  const share = (days: number, total: number) => (total ? Math.round((days / total) * 100) : 0);
  const ownDays = family?.bySubject[selfId] ?? 0;
  const monthLabel = dayjs(`${month}-01`).locale(language).format('MMMM YYYY');
  const shortMonth = (value: string) => dayjs(value).locale(language).format('MMM YYYY');
  const rangeLabel =
    range === 'month' ? monthLabel : `${shortMonth(windowStart)} – ${shortMonth(`${month}-01`)}`;
  const daysLabel = (count: number) =>
    isEnglish ? `${count} ${count === 1 ? 'day' : 'days'}` : `${count} ${count === 1 ? 'dzień' : 'dni'}`;

  return (
    <div className={summaryStyles.summary}>
      <header className={summaryStyles.toolbar}>
        <div className={summaryStyles.monthNav}>
          <button
            type='button'
            aria-label={isEnglish ? 'Previous month' : 'Poprzedni miesiąc'}
            onClick={() => setMonth(dayjs(`${month}-01`).subtract(1, 'month').format('YYYY-MM'))}
          >
            <ChevronLeft size={18} aria-hidden />
          </button>
          <strong>{monthLabel}</strong>
          <button
            type='button'
            aria-label={isEnglish ? 'Next month' : 'Następny miesiąc'}
            onClick={() => setMonth(dayjs(`${month}-01`).add(1, 'month').format('YYYY-MM'))}
          >
            <ChevronRight size={18} aria-hidden />
          </button>
        </div>
        <div className={summaryStyles.rangeToggle} role='group' aria-label={isEnglish ? 'Range' : 'Zakres'}>
          <button type='button' aria-pressed={range === 'month'} onClick={() => setRange('month')}>
            {isEnglish ? 'Month' : 'Miesiąc'}
          </button>
          <button type='button' aria-pressed={range === 'year'} onClick={() => setRange('year')}>
            {isEnglish ? `${WINDOW_MONTHS} months` : `${WINDOW_MONTHS} mies.`}
          </button>
        </div>
      </header>

      {eventsQuery.isLoading ? (
        <p className={summaryStyles.empty}>{isEnglish ? 'Loading…' : 'Ładowanie…'}</p>
      ) : !family?.days ? (
        <section className={summaryStyles.card}>
          <p className={summaryStyles.empty}>
            {isEnglish ? 'No care planned in this range.' : 'Brak zaplanowanej opieki w tym okresie.'}
          </p>
        </section>
      ) : (
        <>
          <div className={summaryStyles.kpis}>
            <section className={summaryStyles.kpi}>
              <small>{isEnglish ? 'Planned care' : 'Zaplanowana opieka'}</small>
              <strong>{daysLabel(family.days)}</strong>
              <span>{rangeLabel}</span>
            </section>
            <section className={summaryStyles.kpi} style={{ borderLeftColor: colorOf(selfId) }}>
              <small>{isEnglish ? 'With you' : 'U Ciebie'}</small>
              <strong>{share(ownDays, family.days)}%</strong>
              <span>{daysLabel(ownDays)}</span>
            </section>
            <section className={summaryStyles.kpi}>
              <small>{isEnglish ? 'Handovers' : 'Przekazania'}</small>
              <strong>{family.handovers}</strong>
              <span>
                {isEnglish ? 'on average every ' : 'średnio co '}
                {daysLabel(Math.round(family.days / Math.max(1, family.handovers)))}
              </span>
            </section>
            <section className={summaryStyles.kpi}>
              <small>{isEnglish ? 'Longest with you' : 'Najdłużej u Ciebie'}</small>
              <strong>{daysLabel(family.longest[selfId] ?? 0)}</strong>
              <span>{isEnglish ? 'in a row' : 'z rzędu'}</span>
            </section>
          </div>

          <section className={summaryStyles.card}>
            <header className={summaryStyles.balanceHeader}>
              <h3>{isEnglish ? 'Days by caregiver' : 'Dni u opiekunów'}</h3>
              <small className={summaryStyles.balanceNote}>{rangeLabel}</small>
            </header>
            <ul className={styles.shares}>
              {statsByScope.map(({ scope, stats }) => (
                <li key={scope.id ?? 'family'} data-total={scope.id === null || undefined}>
                  <strong>{scope.name}</strong>
                  <div className={styles.shareBar} aria-hidden>
                    {Object.entries(stats.bySubject)
                      .sort(([left], [right]) => subjects.indexOf(left) - subjects.indexOf(right))
                      .map(([subject, count]) => (
                        <span
                          key={subject}
                          style={{ width: `${(count / stats.days) * 100}%`, background: colorOf(subject) }}
                          title={`${nameOf(subject)}: ${daysLabel(count)}`}
                        />
                      ))}
                  </div>
                  <span className={styles.shareLegend}>
                    {Object.entries(stats.bySubject)
                      .sort(([, left], [, right]) => right - left)
                      .map(([subject, count]) => (
                        <span key={subject}>
                          <i style={{ background: colorOf(subject) }} aria-hidden />
                          {nameOf(subject)} <b>{share(count, stats.days)}%</b>{' '}
                          <small>({daysLabel(count)})</small>
                        </span>
                      ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className={summaryStyles.card}>
            <header className={summaryStyles.balanceHeader}>
              <h3>{isEnglish ? 'Month by month' : 'Przebieg miesięczny'}</h3>
              <small className={summaryStyles.balanceNote}>
                {`${shortMonth(windowStart)} – ${shortMonth(`${month}-01`)}`}
              </small>
            </header>
            <div className={summaryStyles.chart}>
              <ResponsiveContainer width='100%' height='100%'>
                <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke='#eef1f4' vertical={false} />
                  <XAxis dataKey='label' tick={{ fontSize: 11, fill: '#7b8790' }} tickLine={false} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#7b8790' }}
                    width={32}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <Tooltip
                    formatter={(value, name) => [daysLabel(Number(value)), nameOf(String(name))]}
                    contentStyle={{ borderRadius: 10, border: '1px solid #e4e9ee', fontSize: 12 }}
                  />
                  <Legend formatter={(value) => nameOf(String(value))} wrapperStyle={{ fontSize: 11 }} />
                  {chartSubjects.map((subject, index) => (
                    <Bar
                      key={subject}
                      dataKey={subject}
                      stackId='days'
                      fill={colorOf(subject)}
                      radius={index === chartSubjects.length - 1 ? [4, 4, 0, 0] : 0}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <p className={summaryStyles.balanceNote}>
            {isEnglish
              ? 'Days come from the care plan; days without an entry belong to the other parent, like on the calendar.'
              : 'Dni liczone z planu opieki; dni bez wpisu należą do drugiego rodzica, tak jak w kalendarzu.'}
          </p>
        </>
      )}
    </div>
  );
};
