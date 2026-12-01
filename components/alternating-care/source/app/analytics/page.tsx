'use client';

import { useAppContext } from '@app/AppContext';
import PageContainer from '@components/PageContainer/PageContainer';
import { ExpenseDialog } from '@components/Expenses/ExpenseDialog';
import { ExpensesSummary } from '@components/Expenses/ExpensesSummary';
import { CareExpense } from '@utils/careExpenses';
import { CalendarRange, Wallet } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import settingsStyles from '../settings/settings.module.scss';
import { CareAnalytics } from './CareAnalytics';
import styles from './analytics.module.scss';

type Tab = 'care' | 'expenses';

/** Reports of the whole system: how care is split and where the money goes. */
export default function AnalyticsPage() {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const router = useRouter();
  const tab: Tab = useSearchParams().get('tab') === 'expenses' ? 'expenses' : 'care';
  const [openedExpense, setOpenedExpense] = useState<CareExpense | null>(null);
  const tabs: Array<{ value: Tab; label: string; icon: typeof Wallet }> = [
    { value: 'care', label: isEnglish ? 'Care' : 'Opieka', icon: CalendarRange },
    { value: 'expenses', label: isEnglish ? 'Expenses' : 'Wydatki', icon: Wallet },
  ];

  return (
    <PageContainer scrollable isFullWidth>
      <main className={styles.page} aria-label={isEnglish ? 'Analytics' : 'Analityka'}>
        <header className={settingsStyles.header}>
          <span className={settingsStyles.eyebrow}>
            {isEnglish ? 'Care calendar' : 'Kalendarz opieki'}
          </span>
          <h1>{isEnglish ? 'Analytics' : 'Analityka'}</h1>
          <p>
            {isEnglish
              ? 'How care is split between caregivers and where the money goes — per child and for the whole family.'
              : 'Jak dzieli się opieka między opiekunów i na co idą pieniądze — na każde dziecko i całościowo.'}
          </p>
        </header>

        <div className={styles.tabs} role='tablist'>
          {tabs.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type='button'
              role='tab'
              aria-selected={tab === value}
              onClick={() =>
                router.replace(
                  value === 'care' ? '/alternating-care/analytics' : `/alternating-care/analytics?tab=${value}`,
                  { scroll: false },
                )
              }
            >
              <Icon size={16} aria-hidden />
              {label}
            </button>
          ))}
        </div>

        {tab === 'care' ? (
          <CareAnalytics />
        ) : (
          <ExpensesSummary onAdd={() => undefined} onOpen={setOpenedExpense} hideActions />
        )}
      </main>

      {openedExpense && (
        <ExpenseDialog expense={openedExpense} onClose={() => setOpenedExpense(null)} />
      )}
    </PageContainer>
  );
}
