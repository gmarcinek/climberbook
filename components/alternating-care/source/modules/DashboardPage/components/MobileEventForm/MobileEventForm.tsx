'use client';

import { CalendarEventType } from '@api/db/types';
import { TimelineEventDialog } from '@app/timeline/TimelineEventDialog';
import { dateFormat } from '@components/Calendar/Calendar.helpers';
import { ExpenseDialog } from '@components/Expenses/ExpenseDialog';
import { useAppSearchParams } from '@utils/useAppSearchParams';
import dayjs from 'dayjs';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

interface MobileEventFormProps {
  onSuccess: () => void;
}

export const MOBILE_SELECTION_STORAGE_KEY = 'alternating-care:mobile-selection';

const readStoredSelection = (): string[] => {
  try {
    const raw = window.sessionStorage.getItem(MOBILE_SELECTION_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string').sort()
      : [];
  } catch {
    return [];
  }
};

const parseTime = (value: string | null) => {
  if (!value || !/^\d{2}:\d{2}$/.test(value)) return undefined;
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
};

/**
 * The /add route: opens the shared event / task editor (or the expense form
 * for type=EXPENSE) with dates, hours and type taken from the URL or from the
 * days selected in the mobile calendar.
 */
export const MobileEventForm = ({ onSuccess }: MobileEventFormProps) => {
  const router = useRouter();
  const { searchParams } = useAppSearchParams();
  const returnUrlParam = searchParams.get('returnUrl');
  const returnUrl =
    returnUrlParam?.startsWith('/alternating-care') === true
      ? returnUrlParam
      : '/alternating-care/calendar';
  const today = dayjs().format(dateFormat);
  const [initialSelection] = useState(readStoredSelection);
  const startDate = searchParams.get('startDate') ?? initialSelection[0] ?? today;
  const endDate = searchParams.get('endDate') ?? initialSelection.at(-1) ?? startDate;
  const typeParam = searchParams.get('type') as CalendarEventType | null;
  const initialType =
    typeParam && Object.values(CalendarEventType).includes(typeParam)
      ? typeParam
      : CalendarEventType.Event;

  const close = () => {
    window.sessionStorage.removeItem(MOBILE_SELECTION_STORAGE_KEY);
    router.push(returnUrl);
  };
  const saved = () => {
    window.sessionStorage.removeItem(MOBILE_SELECTION_STORAGE_KEY);
    onSuccess();
  };

  if (initialType === CalendarEventType.Expense) {
    return (
      <ExpenseDialog
        initialDate={startDate}
        onClose={close}
        onSaved={saved}
      />
    );
  }

  return (
    <TimelineEventDialog
      groupEvents={[]}
      initialType={initialType}
      initialDate={startDate}
      initialEndDate={endDate}
      initialStartTime={parseTime(searchParams.get('startTime'))}
      initialEndTime={parseTime(searchParams.get('endTime'))}
      redirectAfterSave={returnUrl}
      onClose={close}
      onSaved={saved}
    />
  );
};
