'use client';

import { useAppContext } from '@app/AppContext';
import { useApprovals } from '@utils/careApprovals';
import {
  BarChart3,
  BookOpen,
  Calendar,
  CalendarArrowUp,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  CalendarSearch,
  ClipboardCheck,
  HandCoins,
  History,
  House,
  ListTodo,
  type LucideIcon,
  PieChart,
  Receipt,
  Repeat,
  Settings,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ThemeMenu } from '../NavigationBar/ThemeMenu';
import { siteNavigationI18n } from '../siteNavigation.i18n';
import styles from './Sidebar.module.scss';

interface SidebarProps {
  isOpen: boolean;
  toggle: () => void;
}

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
}

// An item is active when its path matches and all of its query params are present.
const isItemActive = (href: string, location: string) => {
  const target = new URL(href, 'http://x');
  const current = new URL(location, 'http://x');
  if (target.pathname !== current.pathname) return false;
  return [...target.searchParams].every(
    ([key, value]) => current.searchParams.get(key) === value,
  );
};

export const Sidebar = (props: SidebarProps) => {
  const { isOpen, toggle } = props;
  const { language } = useAppContext();
  const i18n = siteNavigationI18n[language];
  const { count: approvalsCount } = useApprovals();
  const [location, setLocation] = useState('');

  useEffect(() => {
    if (isOpen) setLocation(`${window.location.pathname}${window.location.search}`);
  }, [isOpen]);

  const groups: { title: string; items: NavItem[] }[] = [
    {
      title: i18n.care,
      items: [
        { href: '/alternating-care', label: i18n.home, icon: House },
        { href: '/alternating-care/plan', label: i18n.carePlanning, icon: CalendarSearch },
        { href: '/alternating-care/planned-care', label: i18n.plannedCare, icon: CalendarCheck },
        {
          href: '/alternating-care/approvals',
          label: i18n.approvals,
          icon: ClipboardCheck,
          badge: approvalsCount,
        },
      ],
    },
    {
      title: i18n.plan,
      items: [
        { href: '/alternating-care/day-plan?range=day', label: i18n.dayPlan, icon: CalendarDays },
        { href: '/alternating-care/day-plan?range=next7', label: i18n.next7Plan, icon: CalendarArrowUp },
        { href: '/alternating-care/day-plan?range=week', label: i18n.weekPlan, icon: CalendarRange },
        { href: '/alternating-care/day-plan?range=month', label: i18n.monthPlan, icon: Calendar },
        { href: '/alternating-care/day-plan?tab=lessons', label: i18n.lessonPlans, icon: BookOpen },
        { href: '/alternating-care/tasks', label: i18n.tasks, icon: ListTodo },
      ],
    },
    {
      title: i18n.timeline,
      items: [
        { href: '/alternating-care/timeline', label: i18n.eventHistory, icon: History },
        { href: '/alternating-care/analytics', label: i18n.careAnalysis, icon: BarChart3 },
      ],
    },
    {
      title: i18n.expenses,
      items: [
        {
          href: '/alternating-care/expenses?view=months&filter=alimony',
          label: i18n.alimony,
          icon: HandCoins,
        },
        {
          href: '/alternating-care/expenses?view=months&filter=all',
          label: i18n.expenseHistory,
          icon: Receipt,
        },
        { href: '/alternating-care/expenses?view=recurring', label: i18n.recurringExpenses, icon: Repeat },
        { href: '/alternating-care/analytics?tab=expenses', label: i18n.expenseAnalysis, icon: PieChart },
      ],
    },
    {
      title: i18n.groupAccount,
      items: [
        { href: '/alternating-care/people', label: i18n.people, icon: Users },
        { href: '/alternating-care/settings', label: i18n.settings, icon: Settings },
      ],
    },
  ];
  // Prefer the most specific match (e.g. "Wydatki" over "Oś czasu").
  const activeHref = groups
    .flatMap((group) => group.items)
    .filter((item) => isItemActive(item.href, location))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <div
      className={`sidebar-container ${styles.sheet}`}
      style={{
        opacity: isOpen ? 1 : 0,
        top: isOpen ? 0 : '-100%',
        zIndex: 100,
      }}
      aria-hidden={!isOpen}
    >
      <header className={styles.header}>
        <span className={styles.title}>{i18n.menu}</span>
        <button
          type='button'
          className={styles.close}
          onClick={toggle}
          aria-label={i18n.close}
          title={i18n.close}
        >
          <X size={22} aria-hidden />
        </button>
      </header>

      <nav className={styles.body} aria-label={i18n.menu}>
        {groups.map((group) => (
          <section key={group.title} className={styles.group}>
            <h2 className={styles.groupTitle}>{group.title}</h2>
            <ul className={styles.list}>
              {group.items.map(({ href, label, icon: Icon, badge }) => {
                const isActive = href === activeHref;
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={toggle}
                      className={styles.item}
                      data-active={isActive || undefined}
                      aria-current={isActive ? 'page' : undefined}
                    >
                      <span className={styles.icon} aria-hidden>
                        <Icon size={19} />
                      </span>
                      <span className={styles.label}>{label}</span>
                      {!!badge && (
                        <span className={styles.badge}>{badge > 99 ? '99+' : badge}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

        <div className={styles.footer}>
          <span>{i18n.theme}</span>
          <ThemeMenu />
        </div>
      </nav>
    </div>
  );
};
