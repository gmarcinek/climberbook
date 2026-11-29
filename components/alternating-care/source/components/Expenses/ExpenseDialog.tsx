'use client';

import { listCareEvents, createCareEvents } from '@api/db/events/careEventsApi';
import { CalendarEvent, CalendarEventType } from '@api/db/types';
import { useAppContext } from '@app/AppContext';
import { EventPicker } from '@components/CarePhotos/EventPicker';
import { sortByProximity, toEventOptions } from '@components/CarePhotos/eventOptions';
import type { PhotoEventOption } from '@components/CarePhotos/eventOptions';
import photoStyles from '@components/CarePhotos/carePhotos.module.scss';
import { getEventTypeColor } from '@modules/DashboardPage/components/DashboardEventForm/eventTypeColors';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CARE_EXPENSES_QUERY_KEY,
  CareExpense,
  ExpenseDraft,
  createCareExpense,
  deleteCareExpense,
  emptyExpenseDraft,
  fromExpenseDraft,
  toExpenseDraft,
  updateCareExpense,
  usePayerOptions,
  validateExpenseDrafts,
} from '@utils/careExpenses';
import { useCareWards } from '@utils/useCareWards';
import crypto from 'crypto';
import dayjs from 'dayjs';
import { Check, Trash2, Wallet, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'react-toastify';
import { ExpenseFields } from './ExpenseListEditor';
import styles from './expenses.module.scss';

const NEARBY_DAYS = 90;

// A standalone expense becomes a point in time on the calendar.
const POINT_EVENT_MINUTES = 15;

/**
 * Point event carrying a standalone expense: the expense's date and start
 * time (a short window, or all-day without an hour), no own end date.
 */
function expensePointEvent(draft: ExpenseDraft, fallbackDate: string): CalendarEvent {
  const match = /^(\d{2}):(\d{2})$/.exec(draft.time);
  const start =
    draft.dateMode === 'datetime' && match
      ? Math.min(Number(match[1]) * 60 + Number(match[2]), 1439 - POINT_EVENT_MINUTES)
      : undefined;
  const background = getEventTypeColor(CalendarEventType.Expense);
  return {
    id: crypto.randomBytes(16).toString('hex'),
    groupId: crypto.randomBytes(16).toString('hex'),
    creationTime: Date.now(),
    date: draft.date || fallbackDate,
    type: CalendarEventType.Expense,
    issuer: 'Admin',
    name: draft.name.trim() || 'Wydatek',
    description: draft.description.trim(),
    style: { background, color: '#FFFFFF', completed: false },
    startTime: start,
    endTime: start === undefined ? undefined : start + POINT_EVENT_MINUTES,
    duration: start === undefined ? undefined : POINT_EVENT_MINUTES,
  };
}

interface ExpenseDialogProps {
  /** Edited expense; a new one is created when missing. */
  expense?: CareExpense;
  initialDate?: string;
  initialGroupId?: string | null;
  eventOptions?: PhotoEventOption[];
  onClose: () => void;
  onSaved?: (expense?: CareExpense) => void;
}

/** Standalone expense: on a date, at an hour, or only on an event. */
export const ExpenseDialog = ({
  expense,
  initialDate,
  initialGroupId = null,
  eventOptions = [],
  onClose,
  onSaved,
}: ExpenseDialogProps) => {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const queryClient = useQueryClient();
  const payerOptions = usePayerOptions();
  const { wards } = useCareWards();
  const today = dayjs().format('YYYY-MM-DD');
  const [draft, setDraft] = useState(() =>
    expense
      ? toExpenseDraft(expense, initialDate ?? today)
      : emptyExpenseDraft({
          date: initialDate ?? today,
          dateMode: 'date',
          payer: payerOptions[0]?.value ?? null,
        }),
  );
  const [groupId, setGroupId] = useState<string | null>(expense?.groupId ?? initialGroupId);
  const [isBusy, setIsBusy] = useState(false);

  // The timeline loads history in pages, so also fetch events around the expense date.
  const nearbyQuery = useQuery({
    queryKey: ['careTimelineNearby', draft.date],
    queryFn: () =>
      listCareEvents({
        start: dayjs(draft.date).subtract(NEARBY_DAYS, 'day').format('YYYY-MM-DD'),
        end: dayjs(draft.date).add(NEARBY_DAYS, 'day').format('YYYY-MM-DD'),
      }),
    enabled: Boolean(draft.date),
    staleTime: 60_000,
  });
  const options = useMemo(() => {
    const byGroup = new Map(eventOptions.map((option) => [option.groupId, option]));
    toEventOptions(nearbyQuery.data ?? []).forEach((option) => {
      if (!byGroup.has(option.groupId)) byGroup.set(option.groupId, option);
    });
    return sortByProximity([...byGroup.values()], draft.date || today);
  }, [draft.date, eventOptions, nearbyQuery.data, today]);

  const run = async (action: () => Promise<CareExpense | void>) => {
    setIsBusy(true);
    try {
      const saved = await action();
      await queryClient.invalidateQueries({ queryKey: CARE_EXPENSES_QUERY_KEY });
      onSaved?.(saved ?? undefined);
      onClose();
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), { type: 'error' });
      setIsBusy(false);
    }
  };

  const save = () => {
    if (!draft.name.trim() && !draft.amount.trim()) {
      toast(isEnglish ? 'Enter the amount.' : 'Podaj kwotę.', { type: 'info' });
      return;
    }
    const error = validateExpenseDrafts([draft], isEnglish);
    if (error) {
      toast(error, { type: 'info' });
      return;
    }
    void run(async () => {
      let targetGroupId = groupId;
      let targetDraft = draft;
      // A new expense without an event gets its own point event as the base.
      if (!expense && !targetGroupId) {
        const pointEvent = expensePointEvent(draft, today);
        await createCareEvents([pointEvent]);
        targetGroupId = pointEvent.groupId;
        targetDraft = { ...draft, dateMode: 'event' };
        void queryClient.invalidateQueries();
      }
      const { id: _id, ...payload } = fromExpenseDraft(targetDraft, {
        groupId: targetGroupId,
        fallbackDate: draft.date || today,
      });
      return expense ? updateCareExpense(expense.id, payload) : createCareExpense(payload);
    });
  };

  return createPortal(
    <div className={photoStyles.backdrop} role='presentation' onMouseDown={onClose}>
      <section
        className={photoStyles.dialog}
        role='dialog'
        aria-modal='true'
        aria-labelledby='expense-dialog-title'
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className={photoStyles.dialogHeader}>
          <span className={photoStyles.dialogIcon}>
            <Wallet size={20} aria-hidden />
          </span>
          <div>
            <small>{isEnglish ? 'Expense' : 'Wydatek'}</small>
            <h3 id='expense-dialog-title'>
              {expense
                ? isEnglish
                  ? 'Edit expense'
                  : 'Edytuj wydatek'
                : isEnglish
                  ? 'New expense'
                  : 'Nowy wydatek'}
            </h3>
          </div>
          <button type='button' onClick={onClose} aria-label={isEnglish ? 'Close' : 'Zamknij'}>
            <X size={18} aria-hidden />
          </button>
        </header>
        <ExpenseFields
          draft={draft}
          onChange={setDraft}
          payerOptions={payerOptions}
          hasEvent={Boolean(groupId)}
          wards={wards}
        />
        <div className={styles.field}>
          <span>{isEnglish ? 'Event (optional)' : 'Wydarzenie (opcjonalnie)'}</span>
          <EventPicker
            options={options}
            value={groupId}
            language={language}
            onChange={(next) => {
              setGroupId(next);
              if (!next && draft.dateMode === 'event') setDraft({ ...draft, dateMode: 'date' });
            }}
          />
          {!expense && !groupId && (
            <small className={styles.pointEventHint}>
              {isEnglish
                ? 'Without an event, a point "Expense" event is created on this date and time.'
                : 'Bez wybranego wydarzenia powstanie punktowe wydarzenie „Wydatek” w tym dniu i o tej godzinie.'}
            </small>
          )}
        </div>
        <label className={styles.field}>
          <span>{isEnglish ? 'Note' : 'Notatka'}</span>
          <textarea
            rows={2}
            value={draft.description}
            maxLength={2000}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
        </label>
        <footer className={photoStyles.dialogFooter}>
          {expense && (
            <button
              type='button'
              className={photoStyles.dangerButton}
              disabled={isBusy}
              onClick={() => {
                if (window.confirm(isEnglish ? 'Delete this expense?' : 'Usunąć ten wydatek?')) {
                  void run(() => deleteCareExpense(expense.id));
                }
              }}
            >
              <Trash2 size={15} aria-hidden />
              {isEnglish ? 'Delete' : 'Usuń'}
            </button>
          )}
          <button type='button' className={photoStyles.secondaryButton} onClick={onClose}>
            {isEnglish ? 'Cancel' : 'Anuluj'}
          </button>
          <button
            type='button'
            className={photoStyles.primaryButton}
            disabled={isBusy}
            onClick={save}
          >
            <Check size={15} aria-hidden />
            {expense
              ? isEnglish
                ? 'Save'
                : 'Zapisz'
              : isEnglish
                ? 'Add expense'
                : 'Dodaj wydatek'}
          </button>
        </footer>
      </section>
    </div>,
    document.querySelector('.alternatingCareRoot') ?? document.body,
  );
};
