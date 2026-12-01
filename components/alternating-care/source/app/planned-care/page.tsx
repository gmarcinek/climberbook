'use client';

import { listCareEvents } from '@api/db/events/careEventsApi';
import { CalendarEventType } from '@api/db/types';
import { useAppContext } from '@app/AppContext';
import PageContainer from '@components/PageContainer/PageContainer';
import { useQuery } from '@tanstack/react-query';
import { caregiverBackground } from '@utils/caregiverColors';
import { CareDate } from '@modules/DashboardPage/components/CareDate/CareDate';
import { careLane, careTurns } from '@utils/carePlanTimeline';
import { wardAvatarSubject } from '@utils/careWards';
import { colorBlueGreen700, darkenColor } from '@utils/color';
import { useCareAvatars } from '@utils/useCareAvatars';
import { useCaregiverColors, useCaregivers } from '@utils/useCaregiverColors';
import { useCareWards } from '@utils/useCareWards';
import { otherParentSubjectId, useOtherParent } from '@utils/useOtherParent';
import dayjs from 'dayjs';
import { CSSProperties, useMemo, useState } from 'react';
import settingsStyles from '../settings/settings.module.scss';
import { plannedCareI18n } from './plannedCare.i18n';
import styles from './plannedCare.module.scss';

const DATE = 'YYYY-MM-DD';
const TURNS_PAGE = 8;

// Dark text on light caregiver colours, white on darker ones.
const textOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 ? '#24323a' : '#ffffff';
};

type Person = { id: string; name: string; role?: string; avatar: string | null; color?: string };

const Avatar = ({ person }: { person: Person }) => (
  <span className={styles.avatar} style={{ background: person.color }} aria-hidden>
    {person.avatar ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={person.avatar} alt='' />
    ) : (
      (person.name.charAt(0) || '?').toUpperCase()
    )}
  </span>
);

// Picks the one ward whose plan is shown.
const WardPicker = ({
  label,
  wards,
  value,
  onChange,
}: {
  label: string;
  wards: Person[];
  value: string | null;
  onChange: (value: string) => void;
}) => (
  <div className={styles.filter} role='radiogroup' aria-label={label}>
    <span className={styles.filterLabel}>{label}</span>
    <div className={styles.chips}>
      {wards.map((ward) => (
        <button
          key={ward.id}
          type='button'
          role='radio'
          aria-checked={value === ward.id}
          aria-pressed={value === ward.id}
          onClick={() => onChange(ward.id)}
        >
          <Avatar person={ward} />
          {ward.name}
        </button>
      ))}
    </div>
  </div>
);

// Upcoming care turns of one ward: who cares, from when, and who takes over next.
export default function PlannedCarePage() {
  const { user, language } = useAppContext();
  const i18n = plannedCareI18n[language === 'en' ? 'en' : 'pl'];
  const today = dayjs().format(DATE);
  // Look back far enough to find where the running turn really started.
  const start = dayjs(today).subtract(2, 'month').format(DATE);
  const end = dayjs(today).add(12, 'month').subtract(1, 'day').format(DATE);
  const { wards } = useCareWards();
  const savedCaregivers = useCaregivers();
  const colors = useCaregiverColors();
  const { profile: otherParent } = useOtherParent();
  const { avatars, getAvatar } = useCareAvatars(otherParent.userId);
  const selfSubject = `self:${user.id}`;
  const otherSubject = otherParentSubjectId(otherParent);
  const [pickedWardId, setPickedWardId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(TURNS_PAGE);

  const query = useQuery({
    queryKey: ['plannedCare', start, end],
    queryFn: () => listCareEvents({ type: CalendarEventType.Alternating, start, end }),
  });

  const wardIds = useMemo(() => wards.flatMap((ward) => (ward.id ? [ward.id] : [])), [wards]);
  const wardId = pickedWardId && wardIds.includes(pickedWardId) ? pickedWardId : (wardIds[0] ?? null);
  const lanes = useMemo(
    () => [
      {
        wardId,
        segments: careLane(query.data ?? [], {
          wardId,
          start,
          end,
          selfSubject,
          fallbackSubject: otherSubject,
        }),
      },
    ],
    [query.data, wardId, start, end, selfSubject, otherSubject],
  );
  const turns = useMemo(() => careTurns(lanes, today), [lanes, today]);

  const caregivers = useMemo(() => {
    const person = (id: string): Person => {
      const saved = savedCaregivers.find((item) => item.subjectId === id);
      const name =
        id === selfSubject
          ? saved?.name || user.name || i18n.me
          : id === otherSubject
            ? saved?.name || otherParent.name || i18n.otherParent
            : saved?.name || i18n.caregiver;
      return {
        id,
        name,
        role: saved?.role,
        avatar: id === selfSubject ? avatars.mine : getAvatar('other', id.split(':').slice(1).join(':')),
        color:
          id === selfSubject
            ? (colors[selfSubject] ?? colorBlueGreen700)
            : caregiverBackground(id, colors),
      };
    };
    const ids = [
      selfSubject,
      otherSubject,
      ...savedCaregivers.map((item) => item.subjectId),
      ...turns.map((turn) => turn.subject),
    ];
    return [...new Set(ids)].map(person);
  }, [
    savedCaregivers,
    selfSubject,
    otherSubject,
    turns,
    user.name,
    otherParent.name,
    avatars.mine,
    getAvatar,
    colors,
    i18n,
  ]);
  const caregiverById = new Map(caregivers.map((person) => [person.id, person]));
  const wardPeople: Person[] = wards.flatMap((ward) =>
    ward.id
      ? [{ id: ward.id, name: ward.name, avatar: getAvatar('other', wardAvatarSubject(ward.id)) }]
      : [],
  );

  const shownTurns = turns.slice(0, visibleCount);

  return (
    <PageContainer scrollable isFullWidth>
      <main className={styles.page} aria-label={i18n.title}>
        <header className={settingsStyles.header}>
          <span className={settingsStyles.eyebrow}>{i18n.eyebrow}</span>
          <h1>{i18n.title}</h1>
          <p>{i18n.lead}</p>
        </header>

        {wardPeople.length > 1 && (
          <section className={styles.filters}>
            <WardPicker
              label={i18n.whom}
              wards={wardPeople}
              value={wardId}
              onChange={(id) => {
                setPickedWardId(id);
                setVisibleCount(TURNS_PAGE);
              }}
            />
          </section>
        )}

        {query.isLoading && <p className={styles.state}>{i18n.loading}</p>}
        {query.isError && <p className={styles.state}>{i18n.error}</p>}
        {query.isSuccess && shownTurns.length === 0 && <p className={styles.state}>{i18n.noTurns}</p>}

        {query.isSuccess && shownTurns.length > 0 && (
          <section className={styles.section} aria-labelledby='planned-care-turns'>
            <h2 id='planned-care-turns'>{i18n.turns}</h2>

            <ol className={styles.timeline}>
              {shownTurns.map((turn) => {
                const person = caregiverById.get(turn.subject);
                const ongoing = turn.from <= today;
                const color = person?.color ?? '#9aa7ae';
                return (
                  <li
                    key={`${turn.from}-${turn.to}-${turn.subject}`}
                    className={styles.turn}
                    data-ongoing={ongoing || undefined}
                    data-mine={turn.subject === selfSubject || undefined}
                    style={
                      {
                        '--care-color': color,
                        '--care-border': darkenColor(color),
                        '--care-text': textOn(color),
                      } as CSSProperties
                    }
                  >
                    <span className={styles.point} aria-hidden />
                    <div className={styles.card}>
                      <div className={styles.cardMain}>
                        <time className={styles.careDate} dateTime={turn.from}>
                          <CareDate date={dayjs(turn.from)} isEnglish={language === 'en'} />
                          {ongoing && <span className={styles.badge}>{i18n.now}</span>}
                        </time>
                        <span className={styles.field}>
                          {person && <Avatar person={person} />}
                          <span>
                            <small>{i18n.caregiverLabel}</small>
                            <strong>{person?.name ?? i18n.caregiver}</strong>
                          </span>
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>

            {turns.length > shownTurns.length && (
              <button
                type='button'
                className={styles.more}
                onClick={() => setVisibleCount((count) => count + TURNS_PAGE)}
              >
                {i18n.showMore(Math.min(TURNS_PAGE, turns.length - shownTurns.length))}
              </button>
            )}
          </section>
        )}
      </main>
    </PageContainer>
  );
}
