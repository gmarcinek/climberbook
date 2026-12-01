'use client';

import { listCareEvents } from '@api/db/events/careEventsApi';
import { CalendarEventType } from '@api/db/types';
import { useAppContext } from '@app/AppContext';
import { dateFormat } from '@components/Calendar/Calendar.helpers';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useCareHandoffMode } from '@utils/useCareHandoffMode';
import { useCareAvatars } from '@utils/useCareAvatars';
import { careAppliesToWard, careSubjectOf, parseCareGroup } from '@utils/careGroups';
import { otherParentSubjectId, useOtherParent } from '@utils/useOtherParent';
import { ReactNode, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, ChevronLeft } from 'lucide-react';
import { CareDate } from '../CareDate/CareDate';
import { careSummaryI18n } from './careSummary.i18n';
import styles from './CareSummary.module.scss';

const DEFAULT_WINDOW_DAYS = 120;

const formatNumericDate = (date: dayjs.Dayjs) => date.format('DD.MM.YYYY');

interface CareSummaryProps {
  windowDays?: number;
  upcomingCount?: number | 'all';
  endDate?: string;
  action?: ReactNode;
  section?: 'all' | 'overview' | 'upcoming' | 'micro';
  /** Micro variant: called when any button is clicked. */
  onExpand?: () => void;
  microContent?: ReactNode;
  /** Wards listed in the card with their current caregiver. */
  wards?: { id: string; name: string }[];
}

export const CareSummary = ({
  windowDays = DEFAULT_WINDOW_DAYS,
  upcomingCount = 4,
  endDate,
  action,
  section = 'all',
  onExpand,
  microContent,
  wards,
}: CareSummaryProps) => {
  const { user, language } = useAppContext();
  const isEnglish = language === 'en';
  const i18n = careSummaryI18n[isEnglish ? 'en' : 'pl'];
  const firstName = user.name.trim().split(/\s+/)[0];
  const today = dayjs().format(dateFormat);
  const { mode } = useCareHandoffMode();
  const { profile: otherParent } = useOtherParent();
  const { avatars, getAvatar } = useCareAvatars(otherParent.userId);
  const [caregiversBySubject, setCaregiversBySubject] = useState<
    Record<string, { name: string; role: string }>
  >(
    {}
  );
  useEffect(() => {
    void fetch('/api/alternating-care/caregivers', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Nie udało się pobrać ról opiekunów.');
        return (await response.json()) as {
          caregivers?: Array<{
            subjectId: string;
            name: string;
            role: string;
          }>;
        };
      })
      .then((data) =>
        setCaregiversBySubject(
          Object.fromEntries(
            (data.caregivers ?? []).map((item) => [
              item.subjectId,
              { name: item.name, role: item.role },
            ])
          )
        )
      )
      .catch((error) => console.error('Could not load caregiver roles.', error));
  }, []);
  const requestedEndDate = endDate ? dayjs(endDate) : dayjs(today).add(windowDays, 'day');
  const futureWindowDays = Math.max(
    windowDays,
    requestedEndDate.diff(dayjs(today), 'day')
  );
  const upcomingLimit =
    upcomingCount === 'all' ? Number.POSITIVE_INFINITY : upcomingCount;

  const query = useQuery({
    queryKey: ['careSummary', today, windowDays, requestedEndDate.format(dateFormat)],
    queryFn: () =>
      listCareEvents({
        type: CalendarEventType.Alternating,
        start: dayjs(today).subtract(windowDays, 'day').format(dateFormat),
        end: dayjs(today).add(futureWindowDays, 'day').format(dateFormat),
      }),
  });

  const ownSubject = `self:${user.id}`;
  const otherSubject = otherParentSubjectId(otherParent);
  const buildSubjectsByDate = (scopeWardId: string | null) => {
    const byDate = new Map<string, { subject: string; specific: boolean }>();
    for (const event of query.data ?? []) {
      if (event.type !== CalendarEventType.Alternating) continue;
      if (!careAppliesToWard(event.groupId, scopeWardId)) continue;
      const specific =
        event.groupId !== 'ALTERNATING' && Boolean(parseCareGroup(event.groupId)?.wardId);
      // For one ward its individual care overrides the shared plan; for the
      // family-wide view the shared plan wins.
      const current = byDate.get(event.date);
      if (current && (scopeWardId ? current.specific && !specific : !current.specific && specific)) {
        continue;
      }
      byDate.set(event.date, {
        subject: careSubjectOf(event.groupId, ownSubject),
        specific,
      });
    }
    return new Map([...byDate].map(([date, value]) => [date, value.subject]));
  };

  // Who currently cares for each ward and until when.
  const wardCare = useMemo(() => {
    if (!query.data || !wards?.length) return [];
    return wards.map((ward) => {
      const subjects = buildSubjectsByDate(ward.id);
      const subjectAt = (offset: number) =>
        subjects.get(dayjs(today).add(offset, 'day').format(dateFormat)) ?? otherSubject;
      const subject = subjectAt(0);
      let forward = 1;
      while (forward <= futureWindowDays && subjectAt(forward) === subject) forward += 1;
      return { ward, subject, to: dayjs(today).add(forward - 1, 'day') };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data, wards, today, futureWindowDays, ownSubject, otherSubject]);

  const summary = useMemo(() => {
    if (!query.data) return null;
    const subjectsByDate = buildSubjectsByDate(null);
    if (subjectsByDate.size === 0) return null;
    const subjectAt = (date: dayjs.Dayjs) =>
      subjectsByDate.get(date.format(dateFormat)) ?? otherSubject;
    const currentSubject = subjectAt(dayjs(today));
    const isMine = currentSubject === ownSubject;
    const hasSameState = (offset: number) =>
      subjectAt(dayjs(today).add(offset, 'day')) === currentSubject;

    let back = 0;
    while (back < windowDays && hasSameState(-(back + 1))) back += 1;

    let forward = 1;
    while (forward <= futureWindowDays && hasSameState(forward)) forward += 1;

    const ranges = [];
    let cursor = 0;
    let rangeSubject = currentSubject;
    while (cursor <= futureWindowDays && ranges.length < upcomingLimit) {
      const from = dayjs(today).add(cursor, 'day');
      let length = 1;
      while (
        cursor + length <= futureWindowDays &&
        subjectAt(from.add(length, 'day')) === rangeSubject
      ) {
        length += 1;
      }
      ranges.push({
        isMine: rangeSubject === ownSubject,
        subjectId: rangeSubject,
        from,
        to: from.add(length - 1, 'day'),
        openEnded: cursor + length > futureWindowDays,
      });
      cursor += length;
      rangeSubject = subjectAt(dayjs(today).add(cursor, 'day'));
    }

    return {
      isMine,
      currentSubject,
      startDate: dayjs(today).subtract(back, 'day'),
      startOpen: back >= windowDays,
      currentTo: dayjs(today).add(forward - 1, 'day'),
      progress: (back + 1) / (back + forward),
      ranges,
      nextStart: dayjs(today).add(forward, 'day'),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    futureWindowDays,
    otherParent.userId,
    otherParent.subjectId,
    query.data,
    today,
    upcomingLimit,
    user.id,
    windowDays,
  ]);

  const expandLabel = i18n.expandWidgets;
  const microExpandButton = (
    <button
      type='button'
      className={`${styles.microButton} ${styles.microControl}`}
      onClick={onExpand}
      title={expandLabel}
      aria-label={expandLabel}
    >
      <ChevronLeft size={18} aria-hidden />
    </button>
  );

  if (section === 'micro' && (query.isLoading || !summary)) {
    return (
      <section className={styles.micro}>
        {microExpandButton}
        {microContent}
      </section>
    );
  }

  if (query.isLoading) {
    return (
      <section
        className={styles.card}
        aria-busy='true'
        aria-label={i18n.loading}
      >
        {section !== 'upcoming' && (
          <>
            <div className={`${styles.skeleton} ${styles.skeletonHero}`}>
              <span className={styles.skeletonLine} style={{ width: '55%' }} />
              <span className={styles.skeletonRow}>
                <span className={styles.skeletonCircle} />
                <span className={styles.skeletonLine} style={{ width: '45%' }} />
              </span>
              <span className={styles.skeletonLine} style={{ width: '70%' }} />
            </div>
            <div className={`${styles.skeleton} ${styles.skeletonBlock}`} />
            <div className={`${styles.skeleton} ${styles.skeletonBlock}`} />
          </>
        )}
        {section === 'upcoming' &&
          [0, 1, 2, 3].map((item) => (
            <div key={item} className={`${styles.skeleton} ${styles.skeletonListItem}`} />
          ))}
      </section>
    );
  }

  if (!summary) {
    return (
      <section className={`${styles.card} ${styles.emptyCare}`}>
        <div>
          <span className={styles.label}>{i18n.carePlan}</span>
          <strong>{i18n.noCareScheduled}</strong>
          <p>{i18n.noCareHint}</p>
        </div>
        {action}
      </section>
    );
  }

  const mineLabel = firstName ? `${firstName} · ${i18n.me}` : i18n.you;
  const holder =
    caregiversBySubject[summary.currentSubject]?.name ||
    (summary.isMine ? mineLabel : otherParent.name || i18n.otherParent);
  const currentRole =
    caregiversBySubject[summary.currentSubject]?.role || i18n.parent;
  const currentAvatar = summary.isMine
    ? avatars.mine
    : getAvatar('other', summary.currentSubject.split(':').slice(1).join(':'));

  const rangeLabel = (subjectId: string, isMine: boolean) =>
    caregiversBySubject[subjectId]?.name ||
    (isMine ? mineLabel : otherParent.name || i18n.otherParent);
  const nextRange = summary.ranges[1];

  // Viewer-centric headline: "you care for …" or "who cares for whom".
  const wardHeadline = (() => {
    if (!wardCare.length) return null;
    const mine = wardCare.filter((item) => item.subject === ownSubject);
    if (mine.length) return i18n.youCareFor(mine.map((item) => item.ward.name));
    const byCaregiver = new Map<string, string[]>();
    for (const item of wardCare) {
      byCaregiver.set(item.subject, [...(byCaregiver.get(item.subject) ?? []), item.ward.name]);
    }
    return i18n.othersCare(
      [...byCaregiver].map(([subject, names]) =>
        i18n.caregiverFor(
          rangeLabel(subject, false).replace(/ · .+$/, '').trim().split(/\s+/)[0],
          names,
        ),
      ),
    );
  })();
  const nextAvatar = nextRange
    ? nextRange.isMine
      ? avatars.mine
      : getAvatar('other', nextRange.subjectId.split(':').slice(1).join(':'))
    : undefined;
  const daysUntilHandoff = summary.currentTo.diff(dayjs(today), 'day');
  const elapsedDays = dayjs(today).diff(summary.startDate, 'day');
  const currentDay =
    mode === 'hourly' ? elapsedDays + 1 : Math.max(1, elapsedDays + 1);
  const totalDays = summary.nextStart.diff(summary.startDate, 'day');
  const progress =
    mode === 'half-day'
      ? (elapsedDays + 0.5) / totalDays
      : (elapsedDays + 1) / totalDays;
  const handoffCountdown = i18n.inDays(daysUntilHandoff);

  if (section === 'micro') {
    const holderName = holder.replace(/ · .+$/, '');
    return (
      <section className={styles.micro}>
        {microExpandButton}
        <button
          type='button'
          className={`${styles.microButton} ${styles.microAvatar}`}
          onClick={onExpand}
          title={holderName}
          aria-label={`${expandLabel}: ${holderName}`}
        >
          {currentAvatar ? (
            <img src={currentAvatar} alt='' />
          ) : (
            <span className={styles.microAvatarInitial}>
              {holder.charAt(0).toUpperCase()}
            </span>
          )}
          <small className={styles.microAvatarLabel}>{i18n.careMicro}</small>
        </button>
        <button
          type='button'
          className={`${styles.microButton} ${styles.microToday}`}
          onClick={onExpand}
          title={i18n.careDays}
          aria-label={`${expandLabel}: ${currentDay}/${totalDays}`}
        >
          <span className={styles.microValue}>
            <strong>
              {currentDay}/{totalDays}
            </strong>
            <small>{i18n.dayUnit(totalDays)}</small>
            <span className={styles.microProgress} aria-hidden>
              <span style={{ width: `${progress * 100}%` }} />
            </span>
          </span>
        </button>
        <button
          type='button'
          className={`${styles.microButton} ${styles.microExchange}`}
          onClick={onExpand}
          title={`${i18n.nextHandoff} ${handoffCountdown}`}
          aria-label={`${expandLabel}: ${daysUntilHandoff}d`}
        >
          <span className={`${styles.microValue} ${styles.microExchangeValue}`}>
            <ArrowLeftRight size={14} aria-hidden />
            <strong>{daysUntilHandoff}</strong>
            <small>{i18n.dayUnit(daysUntilHandoff)}</small>
          </span>
        </button>
        {microContent}
        <button
          type='button'
          className={styles.microDate}
          onClick={onExpand}
          title={i18n.today}
          aria-label={expandLabel}
        >
          <CareDate date={dayjs(today)} isEnglish={isEnglish} />
        </button>
      </section>
    );
  }
  const formatDateRange = (
    from: dayjs.Dayjs,
    to: dayjs.Dayjs,
    openEnded: boolean
  ) => {
    if (openEnded) return `${i18n.formatDate(from)}–…`;
    if (from.isSame(to, 'month')) return `${from.format('DD')}-${i18n.formatDate(to)}`;
    if (from.isSame(to, 'year')) {
      return `${i18n.formatDate(from, false)}-${i18n.formatDate(to)}`;
    }
    return `${i18n.formatDate(from)}-${i18n.formatDate(to)}`;
  };

  return (
    <section className={styles.card}>
      {action && <div className={styles.cardActions}>{action}</div>}
      {section !== 'upcoming' && (
        <>
      <div className={styles.currentCare}>
        {wardHeadline ? (
          <span className={styles.label}>{wardHeadline}</span>
        ) : (
        <span className={styles.label}>
          <span className={styles.full}>
            {i18n.careProvidedBy}
            {currentRole && ` - ${currentRole}`}
          </span>
          <span className={styles.short}>
            {i18n.careBy}
            {currentRole && ` ${currentRole}`}
          </span>
        </span>
        )}
        <div className={styles.currentCarePerson}>
          <span className={styles.currentCareAvatar} aria-hidden>
            {currentAvatar ? (
              <img src={currentAvatar} alt='' />
            ) : (
              holder.charAt(0).toUpperCase()
            )}
          </span>
          <div className={styles.currentCareCopy}>
            <strong className={styles.holder}>
              <span className={styles.full}>
                {holder.replace(/ · .+$/, '')}
              </span>
              <span className={styles.short}>
                {holder.replace(/ · .+$/, '').trim().split(/\s+/)[0]}
              </span>
            </strong>
          </div>
        </div>
        <div className={styles.range}>
          <span className={styles.full}>
            {i18n.from} {i18n.formatLongDate(summary.startDate)}
          </span>
          <span className={styles.full}>
            {i18n.to} {i18n.formatLongDate(summary.currentTo)}
          </span>
          <span className={styles.short}>
            {formatNumericDate(summary.startDate)}
          </span>
          <span className={styles.short}>
            {formatNumericDate(summary.currentTo)}
          </span>
        </div>
        {wardCare.length > 0 && (
          <ul
            className={styles.wardCareList}
            aria-label={i18n.carePerChild}
          >
            {wardCare.map(({ ward, subject, to }) => {
              const isMine = subject === ownSubject;
              const avatar = isMine
                ? avatars.mine
                : getAvatar('other', subject.split(':').slice(1).join(':'));
              const name = rangeLabel(subject, isMine).replace(/ · .+$/, '');
              return (
                <li key={ward.id}>
                  <strong>{ward.name}</strong>
                  <span className={styles.wardCareAvatar} aria-hidden>
                    {avatar ? <img src={avatar} alt='' /> : name.charAt(0).toUpperCase()}
                  </span>
                  <span className={styles.wardCareName}>{name}</span>
                  <small>
                    {i18n.until} {to.format('DD.MM')}
                  </small>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className={styles.todayPanel}>
        <div className={styles.todayRow}>
          <div className={styles.todayCopy}>
            <span className={styles.todayLabel}>{i18n.todayIs}</span>
            <CareDate date={dayjs(today)} isEnglish={isEnglish} />
          </div>
          <span className={styles.todayDivider} aria-hidden />
          <span className={styles.todayCounter}>
            <strong>
              {currentDay}/{totalDays}
            </strong>
            <small>{i18n.careDaysCounter}</small>
          </span>
        </div>
        <div
          className={styles.exchangeProgress}
          role='progressbar'
          aria-label={i18n.currentCareProgress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
        >
          <span style={{ width: `${progress * 100}%` }} />
        </div>
      </div>

      <div className={styles.exchangeSection}>
        <div className={styles.exchange}>
          <span className={styles.upcomingTitle}>
            {i18n.nextHandoff} {handoffCountdown}
          </span>
          <div className={styles.exchangeDateRow}>
            <div className={styles.exchangeDate}>
              <CareDate date={summary.currentTo} isEnglish={isEnglish} />
            </div>
            <div className={styles.exchangeParties} aria-hidden>
              <span className={styles.exchangeAvatar}>
                {currentAvatar ? (
                  <img src={currentAvatar} alt='' />
                ) : (
                  holder.charAt(0).toUpperCase()
                )}
              </span>
              <span className={styles.exchangeIcon}>
                <ArrowLeftRight size={19} />
              </span>
              {nextRange && (
                <span className={styles.exchangeAvatar}>
                  {nextAvatar ? (
                    <img src={nextAvatar} alt='' />
                  ) : (
                    rangeLabel(nextRange.subjectId, nextRange.isMine)
                      .charAt(0)
                      .toUpperCase()
                  )}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
        </>
      )}

      {section !== 'overview' && (
      <div className={styles.upcoming}>
        <span className={styles.upcomingTitle}>{i18n.plannedHandoffs}</span>
        {summary.ranges.slice(1, upcomingLimit).map((range) => {
          const duration = range.to.diff(range.from, 'day') + 1;
          const rangeAvatar = range.isMine
            ? avatars.mine
            : getAvatar('other', range.subjectId.split(':').slice(1).join(':'));

          return (
            <div
              className={`${styles.upcomingRange} ${range.isMine ? styles.upcomingMine : ''}`}
              key={`${range.from.format(dateFormat)}-${range.isMine}`}
            >
              <span className={`${styles.upcomingAvatar} ${range.isMine ? styles.upcomingAvatarMine : ''}`} aria-hidden>
                {rangeAvatar ? (
                  <img src={rangeAvatar} alt='' />
                ) : range.isMine ? (
                  (firstName.charAt(0) || 'J').toUpperCase()
                ) : (
                  (otherParent.name.charAt(0) || 'D').toUpperCase()
                )}
              </span>
              <div className={styles.upcomingRangeText}>
                <div>
                  <strong>
                    {rangeLabel(range.subjectId, range.isMine).replace(
                      / · .+$/,
                      ''
                    )}
                    <small className={styles.upcomingCaregiverRole}>
                      {' '}·{' '}
                      {caregiversBySubject[range.subjectId]?.role || i18n.parent}
                    </small>
                  </strong>
                </div>
                <span className={styles.upcomingRangeMeta}>
                  <span>
                    {formatDateRange(range.from, range.to, range.openEnded)}
                  </span>
                </span>
              </div>
              <span className={styles.upcomingRangeDays}>
                {range.openEnded ? '≥' : ''}
                {duration}
              </span>
            </div>
          );
        })}
      </div>
      )}
    </section>
  );
};
