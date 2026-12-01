'use client';

import { useAppContext } from '@app/AppContext';
import { CalendarDays, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import styles from './WardCalendarWidgets.module.scss';

export interface WardCalendarWidget {
  wardId: string;
  name: string;
  avatar?: string | null;
  href: string;
}

/** One tile per ward that opens the calendar filtered to that ward. */
export const WardCalendarWidgets = ({ wards }: { wards: WardCalendarWidget[] }) => {
  const { language } = useAppContext();
  if (wards.length === 0) return null;
  return (
    <section className={styles.root} aria-label={language === 'en' ? 'Calendars' : 'Kalendarze'}>
      {wards.map((ward) => (
        <Link key={ward.wardId} href={ward.href} className={styles.tile}>
          <span className={styles.avatar} aria-hidden>
            {ward.avatar ? (
              <img src={ward.avatar} alt='' />
            ) : (
              ward.name.trim().charAt(0).toUpperCase() || <CalendarDays size={18} />
            )}
          </span>
          <span className={styles.text}>
            <small>{language === 'en' ? 'Calendar' : 'Kalendarz'}</small>
            <strong>{ward.name}</strong>
          </span>
          <ChevronRight size={18} aria-hidden />
        </Link>
      ))}
    </section>
  );
};
