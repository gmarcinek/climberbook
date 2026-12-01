'use client';

import { ALIMONY_COLOR, TrendPoint, formatAmount } from '@utils/careExpenses';
import dayjs from 'dayjs';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import styles from './expensesSummary.module.scss';

const EXPENSE_COLOR = '#2e7d32';
const RECEIVED_COLOR = '#b39ddb';
const ROLLING3_COLOR = '#263d45';
const ROLLING12_COLOR = '#e08a2c';

/** Distinct colours for donut slices, in order of size. */
export const SLICE_COLORS = [
  '#2d5465',
  '#2e7d32',
  '#e08a2c',
  '#6a4c93',
  '#c62828',
  '#00838f',
  '#8d6e63',
  '#9e9d24',
  '#5c6bc0',
  '#90a4ae',
];

const compact = (value: number, language: string) =>
  new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'pl-PL', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);

/** Month by month outlay (stacked) and income, with rolling averages. */
export const TrendChart = ({
  points,
  currency,
  language,
}: {
  points: TrendPoint[];
  currency: string;
  language: string;
}) => {
  const isEnglish = language === 'en';
  const names: Record<string, string> = {
    expenses: isEnglish ? 'Expenses' : 'Wydatki',
    alimonyPaid: isEnglish ? 'Alimony paid' : 'Alimenty zapłacone',
    alimonyReceived: isEnglish ? 'Alimony received' : 'Alimenty otrzymane',
    rolling3: isEnglish ? '3-month average' : 'Średnia 3 mies.',
    rolling12: isEnglish ? '12-month average' : 'Średnia 12 mies.',
  };
  const data = points.map((point) => ({
    ...point,
    label: dayjs(`${point.month}-01`).locale(language).format('MMM YY'),
  }));
  return (
    <div className={styles.chart}>
      <ResponsiveContainer width='100%' height='100%'>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke='#eef1f4' vertical={false} />
          <XAxis dataKey='label' tick={{ fontSize: 11, fill: '#7b8790' }} tickLine={false} />
          <YAxis
            tick={{ fontSize: 11, fill: '#7b8790' }}
            tickFormatter={(value: number) => compact(value, language)}
            width={44}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            formatter={(value, name) => [
              formatAmount(Number(value), currency, language),
              names[String(name)] ?? String(name),
            ]}
            contentStyle={{ borderRadius: 10, border: '1px solid #e4e9ee', fontSize: 12 }}
          />
          <Legend
            formatter={(value) => names[String(value)] ?? String(value)}
            wrapperStyle={{ fontSize: 11 }}
          />
          <Bar dataKey='expenses' stackId='out' fill={EXPENSE_COLOR} radius={[0, 0, 0, 0]} />
          <Bar dataKey='alimonyPaid' stackId='out' fill={ALIMONY_COLOR} radius={[4, 4, 0, 0]} />
          <Bar dataKey='alimonyReceived' fill={RECEIVED_COLOR} radius={[4, 4, 0, 0]} />
          <Line
            type='monotone'
            dataKey='rolling3'
            stroke={ROLLING3_COLOR}
            strokeWidth={2.5}
            dot={false}
          />
          <Line
            type='monotone'
            dataKey='rolling12'
            stroke={ROLLING12_COLOR}
            strokeWidth={2}
            strokeDasharray='5 4'
            dot={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
};

/** A donut with a legend list: share of each row in the total. */
export const DonutCard = ({
  title,
  rows,
  labelOf,
  currency,
  language,
  emptyLabel,
}: {
  title: string;
  rows: Array<{ key: string; amount: number }>;
  labelOf: (key: string) => string;
  currency: string;
  language: string;
  emptyLabel: string;
}) => {
  // Small slices beyond the palette merge into one, so colours stay distinct.
  const visible = rows.slice(0, SLICE_COLORS.length - 1);
  const rest = rows.slice(SLICE_COLORS.length - 1).reduce((total, row) => total + row.amount, 0);
  const slices = [
    ...visible.map((row) => ({ name: labelOf(row.key), amount: row.amount })),
    ...(rest > 0 ? [{ name: language === 'en' ? 'Rest' : 'Pozostałe', amount: rest }] : []),
  ];
  const total = slices.reduce((sum, slice) => sum + slice.amount, 0);
  return (
    <section className={`${styles.card} ${styles.donutCard}`}>
      <h3>{title}</h3>
      {slices.length === 0 ? (
        <p className={styles.empty}>{emptyLabel}</p>
      ) : (
        <div className={styles.donut}>
          <div className={styles.donutChart}>
            <ResponsiveContainer width='100%' height='100%'>
              <PieChart>
                <Pie
                  data={slices}
                  dataKey='amount'
                  nameKey='name'
                  innerRadius='58%'
                  outerRadius='95%'
                  paddingAngle={1}
                  stroke='none'
                >
                  {slices.map((slice, index) => (
                    <Cell key={`${index}-${slice.name}`} fill={SLICE_COLORS[index % SLICE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value, name) => [formatAmount(Number(value), currency, language), String(name)]}
                  contentStyle={{ borderRadius: 10, border: '1px solid #e4e9ee', fontSize: 12 }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className={styles.donutLegend}>
            {slices.map((slice, index) => (
              <li key={`${index}-${slice.name}`}>
                <i style={{ background: SLICE_COLORS[index % SLICE_COLORS.length] }} aria-hidden />
                <span>{slice.name}</span>
                <small>{Math.round((slice.amount / total) * 100)}%</small>
                <strong>{formatAmount(slice.amount, currency, language)}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
