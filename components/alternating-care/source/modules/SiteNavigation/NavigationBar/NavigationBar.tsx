'use client';

import { AppUser } from '@api/db/types';
import { useAppContext } from '@app/AppContext';
import Link from 'next/link';
import { PlatformAccountMenu } from '@/components/platform/PlatformAccountMenu';
import { siteNavigationI18n } from '../siteNavigation.i18n';
import { ApprovalsBell } from './ApprovalsBell';
import { Logo } from './Logo';
import { NavMenu, type NavMenuItem } from './NavMenu';
import { ThemeMenu } from './ThemeMenu';
import {
  BarChart3,
  BookOpen,
  Calendar,
  CalendarArrowUp,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  CalendarSearch,
  HandCoins,
  HeartHandshake,
  History,
  House,
  ListTodo,
  type LucideIcon,
  Menu,
  PieChart,
  Receipt,
  Repeat,
  Settings,
  Users,
  Wallet,
} from 'lucide-react';

interface NavbarProps {
  toggle: () => void;
  user: AppUser;
}

export const NavigationBar = (props: NavbarProps) => {
  void props;
  const { language } = useAppContext();
  const i18n = siteNavigationI18n[language];
  const menus: { label: string; icon: LucideIcon; items: NavMenuItem[] }[] = [
    {
      label: i18n.care,
      icon: HeartHandshake,
      items: [
        { href: '/alternating-care/plan', label: i18n.carePlanning, icon: CalendarSearch },
        { href: '/alternating-care/planned-care', label: i18n.plannedCare, icon: CalendarCheck },
      ],
    },
    {
      label: i18n.plan,
      icon: CalendarDays,
      items: [
        { href: '/alternating-care/day-plan?range=day', label: i18n.dayPlan, icon: CalendarDays },
        { href: '/alternating-care/day-plan?range=next7', label: i18n.next7Plan, icon: CalendarArrowUp },
        { href: '/alternating-care/day-plan?range=week', label: i18n.weekPlan, icon: CalendarRange },
        { href: '/alternating-care/day-plan?range=month', label: i18n.monthPlan, icon: Calendar },
        {
          href: '/alternating-care/day-plan?tab=lessons',
          label: i18n.lessonPlans,
          icon: BookOpen,
          separatorBefore: true,
        },
      ],
    },
    {
      label: i18n.timeline,
      icon: History,
      items: [
        { href: '/alternating-care/timeline', label: i18n.eventHistory, icon: History },
        { href: '/alternating-care/analytics', label: i18n.careAnalysis, icon: BarChart3 },
      ],
    },
    {
      label: i18n.expenses,
      icon: Wallet,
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
        {
          href: '/alternating-care/expenses?view=recurring',
          label: i18n.recurringExpenses,
          icon: Repeat,
        },
        {
          href: '/alternating-care/analytics?tab=expenses',
          label: i18n.expenseAnalysis,
          icon: PieChart,
        },
      ],
    },
  ];
  const linkClass = 'flex items-center gap-1';

  return (
    <div
      className='x-0 sticky top-0 z-50 h-12 w-full bg-white shadow-lg shadow-slate-200/50'
      id='main-navbar'
    >
      <div className='container-fluid h-full px-4'>
        <div className='flex h-full items-center justify-between'>
          <div className='flex h-full items-center justify-between gap-x-8'>
            <button
              type='button'
              className='flex h-9 w-9 items-center justify-center rounded-full text-slate-600 lg:hidden'
              onClick={props.toggle}
              aria-label={i18n.menu}
              title={i18n.menu}
            >
              <Menu size={22} aria-hidden />
            </button>
            <Logo />
            <ul className='hidden items-center gap-x-6 border-l border-slate-300 pl-8 lg:flex'>
              <li>
                <Link href='/alternating-care' className={linkClass}>
                  <House size={16} aria-hidden className='opacity-70' />
                  <span>{i18n.home}</span>
                </Link>
              </li>
              {menus.map((menu) => (
                <NavMenu key={menu.label} label={menu.label} icon={menu.icon} items={menu.items} />
              ))}
              <li>
                <Link href='/alternating-care/tasks' className={linkClass}>
                  <ListTodo size={16} aria-hidden className='opacity-70' />
                  <span>{i18n.tasks}</span>
                </Link>
              </li>
              <li>
                <Link href='/alternating-care/people' className={linkClass}>
                  <Users size={16} aria-hidden className='opacity-70' />
                  <span>{i18n.people}</span>
                </Link>
              </li>
            </ul>
          </div>
          <div className='flex items-center gap-2'>
            <ApprovalsBell />
            <Link
              href='/alternating-care/settings'
              className='hidden h-9 w-9 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100 lg:flex'
              aria-label={i18n.settings}
              title={i18n.settings}
            >
              <Settings size={20} aria-hidden />
            </Link>
            <div className='hidden lg:block'>
              <ThemeMenu />
            </div>
            <PlatformAccountMenu currentApp='alternating-care' />
          </div>
        </div>
      </div>
    </div>
  );
};
