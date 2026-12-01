'use client';

import { useAppContext } from '@app/AppContext';
import { useApprovals } from '@utils/careApprovals';
import { Bell } from 'lucide-react';
import Link from 'next/link';
import styles from './ApprovalsBell.module.scss';

/** Bell with the number of photos and expenses waiting in "Do zatwierdzenia". */
export const ApprovalsBell = () => {
  const { language } = useAppContext();
  const { count } = useApprovals();
  const label =
    language === 'en'
      ? `To approve${count ? ` (${count})` : ''}`
      : `Do zatwierdzenia${count ? ` (${count})` : ''}`;
  return (
    <Link
      href='/alternating-care/approvals'
      className={styles.bell}
      aria-label={label}
      title={label}
    >
      <Bell size={20} aria-hidden />
      {count > 0 && <span className={styles.badge}>{count > 99 ? '99+' : count}</span>}
    </Link>
  );
};
