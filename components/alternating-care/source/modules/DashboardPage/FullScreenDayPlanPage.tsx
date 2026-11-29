'use client';

import { useGetAllEventsQuery } from '@api/db/events/useGetAllEventsQuery';
import { useAppContext } from '@app/AppContext';
import { ErrorMessage } from '@components/ErrorMessage/ErrorMessage';
import { wardAvatarSubject } from '@utils/careWards';
import { useAppSearchParams } from '@utils/useAppSearchParams';
import { useCareAvatars } from '@utils/useCareAvatars';
import { useCareWards } from '@utils/useCareWards';
import { useCallback, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { CalendarDays, GraduationCap } from 'lucide-react';
import { ChildPicker } from './ChildPicker';
import {
  DayPlanPanel,
  monthsInRange,
} from './components/DayPlanPanel/DayPlanPanel';
import { LessonPlans } from './components/LessonPlans/LessonPlans';
import { DashboardPageContext } from './DashboardPage.context';
import styles from './FullScreenDayPlanPage.module.scss';

type PlanningTab = 'plan' | 'lessons';

export function FullScreenDayPlanPage() {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const { query, refetch, loadMonth } = useGetAllEventsQuery({ lazy: true });
  const { wards, isLoading: isLoadingWards, error: wardsError, saveWard } =
    useCareWards();
  const { getAvatar } = useCareAvatars();
  const loadVisibleRange = useCallback(
    (start: string, end: string) => {
      monthsInRange(start, end).forEach((month) => {
        void loadMonth(month, true);
      });
    },
    [loadMonth],
  );
  const { searchParams } = useAppSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab: PlanningTab =
    searchParams.get('tab') === 'lessons' ? 'lessons' : 'plan';
  const selectedWardId = searchParams.get('ward') ?? undefined;
  const [lessonMode, setLessonMode] = useState<'preview' | 'edit'>('preview');
  // Header slot the lesson plan renders its settings menu into (phones).
  const [headerActions, setHeaderActions] = useState<HTMLDivElement | null>(null);
  const children = useMemo(
    () => wards.filter((ward) => ward.kind === 'child' && ward.id),
    [wards],
  );
  const selectedWard =
    children.find((ward) => ward.id === selectedWardId) ?? children[0];
  const navigate = useCallback(
    (nextTab: PlanningTab, wardId?: string) => {
      const params = new URLSearchParams(searchParams.toString());
      if (nextTab === 'lessons') params.set('tab', 'lessons');
      else params.delete('tab');
      if (nextTab === 'lessons' && wardId) params.set('ward', wardId);
      else if (nextTab === 'plan') params.delete('ward');
      const queryString = params.toString();
      router.replace(`${pathname}${queryString ? `?${queryString}` : ''}`, {
        scroll: false,
      });
    },
    [pathname, router, searchParams],
  );
  const [selectedDates, setSelectedDates] = useState<Set<string>>(new Set());
  const redirectPath = useMemo(() => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete('groupId');
    const queryString = params.toString();
    return `/alternating-care/day-plan${queryString ? `?${queryString}` : ''}`;
  }, [searchParams]);
  const context = useMemo(() => ({ updateAllEvents: refetch }), [refetch]);

  if (query.isError && !query.data?.length) {
    return <ErrorMessage message="Unexpected error occurred" />;
  }

  const tabsNav = (
    <nav
      className={styles.tabs}
      role="tablist"
      aria-label={isEnglish ? 'Planning' : 'Planowanie'}
    >
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'plan'}
        className={styles.tab}
        onClick={() => navigate('plan')}
      >
        <CalendarDays size={16} aria-hidden />
        {isEnglish ? 'Plan' : 'Plan'}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'lessons'}
        className={styles.tab}
        onClick={() => navigate('lessons', selectedWardId)}
      >
        <GraduationCap size={16} aria-hidden />
        {isEnglish ? 'Lessons' : 'Lekcje'}
      </button>
    </nav>
  );

  return (
    <DashboardPageContext.Provider value={context}>
      <main className={styles.page}>
        {/* The plan tab hosts the tabs inside the panel header; only the
            lessons view keeps the top bar (child picker and settings). */}
        {tab === 'lessons' && (
          <div className={styles.topBar}>
            {tabsNav}
            {selectedWard && (
              <div className={styles.lessonControls}>
                <ChildPicker
                  childList={children}
                  selectedId={selectedWard.id}
                  isEnglish={isEnglish}
                  avatarOf={(id) => getAvatar('other', wardAvatarSubject(id))}
                  onSelect={(id) => navigate('lessons', id)}
                />
                <div ref={setHeaderActions} className={styles.headerActions} />
              </div>
            )}
          </div>
        )}
        <div className={styles.plan}>
          {tab === 'lessons' ? (
            <LessonPlans
              wards={wards}
              isLoading={isLoadingWards}
              loadError={wardsError}
              isEnglish={isEnglish}
              selectedWardId={selectedWardId}
              selectedWardAvatar={
                selectedWard?.id
                  ? getAvatar('other', wardAvatarSubject(selectedWard.id))
                  : null
              }
              mode={lessonMode}
              onModeChange={setLessonMode}
              onSave={saveWard}
              headerActionsTarget={headerActions}
            />
          ) : (
            <DayPlanPanel
              events={query.data ?? []}
              selectedDates={selectedDates}
              planWidth={1200}
              onDatesChange={(dates) => setSelectedDates(new Set(dates))}
              onEventsUpdated={() => void refetch()}
              onChangeWidth={() => undefined}
              saveRedirectPath={redirectPath}
              showWidthControls={false}
              modalEventEditor
              initialRange="week"
              monthWeekColumns
              allowPastNavigation
              onVisibleRangeChange={loadVisibleRange}
              headerTabs={tabsNav}
            />
          )}
        </div>
      </main>
    </DashboardPageContext.Provider>
  );
}
