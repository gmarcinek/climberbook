'use client';

import { createCareEvents, listCareEvents } from '@api/db/events/careEventsApi';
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
  CARE_EXPENSE_SERIES_QUERY_KEY,
  CareExpense,
  CareExpenseSeries,
  ExpenseDraft,
  confirmableFrom,
  createCareExpense,
  createCareExpenseSeries,
  deleteCareExpense,
  deleteCareExpenseSeries,
  draftToSeries,
  emptyExpenseDraft,
  expenseUnlockCode,
  fromExpenseDraft,
  formatAmount,
  isLockedExpense,
  isSeriesActive,
  isTextParty,
  listCareExpenseSeries,
  moneyDirection,
  seriesCount,
  seriesEndFromToday,
  seriesToDraft,
  textPartyName,
  toExpenseDraft,
  updateCareExpense,
  updateCareExpenseSeries,
  usePayerOptions,
  validateExpenseDrafts,
} from '@utils/careExpenses';
import { CARE_PHOTOS_QUERY_KEY, listCarePhotos } from '@utils/carePhotos';
import { useCareWards } from '@utils/useCareWards';
import { randomHex } from '@utils/randomHex';
import dayjs from 'dayjs';
import {
  Bookmark,
  CalendarClock,
  CalendarPlus,
  Check,
  CircleStop,
  HandCoins,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'react-toastify';
import { EventPhotoCandidates, ExpenseDateField, ExpenseFields } from './ExpenseListEditor';
import styles from './expenses.module.scss';

const NEARBY_DAYS = 90;
const MAX_SERIES_COUNT = 600;

/**
 * Three separate forms: an ad-hoc expense (already paid), a planned payment
 * (one or monthly, waits for a proof) and alimony (planned monthly or one payment).
 */
export type ExpenseForm = 'expense' | 'planned' | 'alimony';

// Event types offered when an expense gets its own new event.
const NEW_EVENT_TYPES: Array<{ type: CalendarEventType; pl: string; en: string }> = [
  { type: CalendarEventType.Shopping, pl: 'Zakupy', en: 'Shopping' },
  { type: CalendarEventType.Event, pl: 'Wydarzenie', en: 'Event' },
  { type: CalendarEventType.Medical, pl: 'Lekarz', en: 'Medical' },
  { type: CalendarEventType.School, pl: 'Szkoła', en: 'School' },
  { type: CalendarEventType.Extracurricular, pl: 'Zajęcia dodatkowe', en: 'Activities' },
  { type: CalendarEventType.Outing, pl: 'Wyjście', en: 'Outing' },
  { type: CalendarEventType.Trip, pl: 'Wyjazd', en: 'Trip' },
  { type: CalendarEventType.Errands, pl: 'Sprawy', en: 'Errands' },
];

/** New calendar event on the expense's day (and hour) that the expense hangs on. */
function eventForExpense(draft: ExpenseDraft, type: CalendarEventType, name: string): CalendarEvent {
  const match = /^(\d{2}):(\d{2})$/.exec(draft.time);
  const startTime =
    draft.dateMode === 'datetime' && match ? Number(match[1]) * 60 + Number(match[2]) : undefined;
  return {
    id: randomHex(),
    groupId: randomHex(),
    creationTime: Date.now(),
    date: draft.date,
    type,
    issuer: 'Admin',
    name: name.trim(),
    description: '',
    style: { background: getEventTypeColor(type), color: '#FFFFFF', completed: false },
    startTime,
  };
}

/** Settings remembered per form and pre-filled into its new entries. */
type ExpensePreset = Partial<
  Pick<
    ExpenseDraft,
    'name' | 'amount' | 'currency' | 'payer' | 'recipient' | 'wardIds' | 'alimonyBasis' | 'category'
  >
> & { dateMode?: 'date' | 'datetime'; isPlan?: boolean; count?: string };

const presetKey = (form: ExpenseForm) => `careExpenseDialogPreset:${form}`;

function readPreset(form: ExpenseForm): ExpensePreset | null {
  try {
    const stored = localStorage.getItem(presetKey(form));
    return stored ? (JSON.parse(stored) as ExpensePreset) : null;
  } catch {
    return null;
  }
}

const formOf = (expense?: CareExpense, series?: CareExpenseSeries): ExpenseForm => {
  if (series) return series.kind === 'alimony' ? 'alimony' : 'planned';
  if (expense?.kind === 'alimony') return 'alimony';
  return 'expense';
};

interface ExpenseDialogProps {
  /** Edited expense; a new one is created when missing. */
  expense?: CareExpense;
  /** Edited recurring series (takes precedence over `expense`). */
  series?: CareExpenseSeries;
  /** Form of a new entry; edits follow the edited entry. */
  form?: ExpenseForm;
  initialDate?: string;
  initialGroupId?: string | null;
  eventOptions?: PhotoEventOption[];
  onClose: () => void;
  onSaved?: (expense?: CareExpense) => void;
}

export const ExpenseDialog = ({
  expense,
  series,
  form: requestedForm = 'expense',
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
  const selfId = payerOptions[0]?.value ?? null;
  const { wards } = useCareWards();
  const childIds = wards.filter((ward) => ward.id).map((ward) => ward.id as string);
  const today = dayjs().format('YYYY-MM-DD');
  const form = expense || series ? formOf(expense, series) : requestedForm;
  const [editedSeries, setEditedSeries] = useState(series);
  const [preset] = useState(() => (expense || series ? null : readPreset(form)));
  const [draft, setDraft] = useState(() => {
    if (series) return seriesToDraft(series);
    if (expense) return toExpenseDraft(expense, initialDate ?? today);
    const date = initialDate ?? (form === 'planned' ? dayjs().add(1, 'day').format('YYYY-MM-DD') : today);
    const { isPlan: _isPlan, count: _count, ...presetFields } = preset ?? {};
    return emptyExpenseDraft({
      date,
      dateMode: 'date',
      // The signed-in user pays; the cost is split equally between the wards.
      payer: selfId,
      wardIds: childIds,
      ...(form === 'alimony'
        ? {
            kind: 'alimony' as const,
            name: isEnglish ? 'Alimony' : 'Alimenty',
            periodMonth: date.slice(0, 7),
            alimonyBasis: 'court' as const,
          }
        : {}),
      ...presetFields,
    });
  });
  // Alimony is planned monthly by default; a single payment can be recorded too.
  const [isAlimonyPlan, setIsAlimonyPlan] = useState(!expense && (preset?.isPlan ?? true));
  const [count, setCount] = useState(() => {
    if (series) {
      const value = seriesCount(series);
      return value ? String(value) : '';
    }
    if (preset?.count !== undefined) return preset.count;
    return form === 'planned' ? '1' : '';
  });
  const [groupId, setGroupId] = useState<string | null>(expense?.groupId ?? initialGroupId);
  // Photos of the linked event can be attached as the payment proof.
  const eventPhotosQuery = useQuery({
    queryKey: [...CARE_PHOTOS_QUERY_KEY, 'group', groupId],
    queryFn: () => listCarePhotos({ groupId: groupId as string }),
    enabled: Boolean(groupId),
  });
  const eventPhotoIds = useMemo(
    () => (groupId ? (eventPhotosQuery.data ?? []).map((photo) => photo.id) : []),
    [eventPhotosQuery.data, groupId],
  );
  const [newEvent, setNewEvent] = useState<{ type: CalendarEventType; name: string } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  // Saving while a proof is uploading would store the expense without it.
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const isSeriesForm =
    Boolean(editedSeries) ||
    (!expense && (form === 'planned' || (form === 'alimony' && isAlimonyPlan)));
  // Plan entries are edited through their plan; confirmed past alimony is
  // locked and opens with its short code.
  const unlockCode = expense ? expenseUnlockCode(expense.id) : '';
  const [typedCode, setTypedCode] = useState('');
  const isLockedEntry = Boolean(expense) && !editedSeries && isLockedExpense(expense!, today);
  const isPlanEntry = Boolean(expense?.seriesId) && !editedSeries;
  // Locked alimony and plan entries are changed by hand only after typing the entry code.
  const isUnlocked =
    (isLockedEntry || isPlanEntry) && typedCode.trim().toLowerCase() === unlockCode;
  const fieldsReadOnly = (isLockedEntry || isPlanEntry) && !isUnlocked;
  const proofLocked = isLockedEntry && !isUnlocked;
  const entryDay = expense?.day ?? expense?.date ?? (isSeriesForm ? null : draft.date || null);
  const confirmFrom = entryDay ? confirmableFrom(entryDay) : null;

  // Wards load asynchronously; new entries default to all of them once known.
  const childKey = childIds.join(',');
  // Remembered wards that no longer exist are dropped.
  useEffect(() => {
    if (expense || series || !childKey) return;
    const known = childKey.split(',');
    setDraft((current) => {
      const kept = current.wardIds.filter((id) => known.includes(id));
      if (kept.length === current.wardIds.length && kept.length > 0) return current;
      return { ...current, wardIds: kept.length > 0 ? kept : known };
    });
  }, [childKey, expense, series]);

  const rememberSettings = () => {
    const next: ExpensePreset = {
      name: draft.name,
      amount: draft.amount,
      currency: draft.currency,
      payer: draft.payer,
      recipient: draft.recipient,
      wardIds: draft.wardIds,
      alimonyBasis: draft.alimonyBasis,
      category: draft.category,
      dateMode: draft.dateMode === 'datetime' ? 'datetime' : 'date',
      ...(form === 'alimony' ? { isPlan: isAlimonyPlan } : {}),
      ...(isSeriesForm ? { count } : {}),
    };
    try {
      localStorage.setItem(presetKey(form), JSON.stringify(next));
      toast(isEnglish ? 'Settings remembered.' : 'Ustawienia zapamiętane.', { type: 'success' });
    } catch {
      toast(isEnglish ? 'Could not remember the settings.' : 'Nie udało się zapamiętać ustawień.', {
        type: 'error',
      });
    }
  };

  // New alimony starts with the list of existing plans, paid and received.
  const showPlans = form === 'alimony' && !expense && !editedSeries;
  const seriesQuery = useQuery({
    queryKey: CARE_EXPENSE_SERIES_QUERY_KEY,
    queryFn: listCareExpenseSeries,
    enabled: (Boolean(expense?.seriesId) && !editedSeries) || showPlans,
  });
  const parentSeries = expense?.seriesId
    ? seriesQuery.data?.find((item) => item.id === expense.seriesId)
    : undefined;
  const alimonyPlans = (seriesQuery.data ?? [])
    .filter((item) => item.kind === 'alimony')
    .map((item) => ({
      series: item,
      direction: moneyDirection(item, selfId) === 'in' ? ('in' as const) : ('out' as const),
      active: isSeriesActive(item, today),
    }))
    .sort((left, right) => Number(right.active) - Number(left.active));
  const partyName = (id: string | null) =>
    !id
      ? '—'
      : payerOptions.find((option) => option.value === id)?.label ??
        (isTextParty(id) ? textPartyName(id) : isEnglish ? 'Other' : 'Inny');
  const monthName = (month: string) => dayjs(`${month}-01`).locale(language).format('MMM YYYY');

  // Keeps entries already due; future unconfirmed ones disappear. The dialog stays open.
  const endPlan = (plan: CareExpenseSeries) => {
    const endMonth = seriesEndFromToday(plan, today);
    const question = endMonth
      ? isEnglish
        ? `End "${plan.name}" after ${monthName(endMonth)}? Later unconfirmed entries are removed.`
        : `Zakończyć „${plan.name}” po ${monthName(endMonth)}? Późniejsze niepotwierdzone wpisy znikną.`
      : isEnglish
        ? `"${plan.name}" hasn't started yet. Delete the whole plan?`
        : `„${plan.name}” jeszcze się nie zaczął. Usunąć cały plan?`;
    // Ending a plan is irreversible: the user retypes a one-off code to confirm.
    const code = globalThis.crypto.randomUUID().slice(0, 8);
    const typed = window.prompt(
      `${question}\n\n${
        isEnglish ? 'To confirm, type the code:' : 'Aby potwierdzić, przepisz kod:'
      } ${code}`,
    );
    if (typed === null) return;
    if (typed.trim() !== code) {
      toast(isEnglish ? 'Wrong code, the plan was kept.' : 'Błędny kod, plan pozostał bez zmian.', {
        type: 'info',
      });
      return;
    }
    const { id, skippedMonths: _skipped, createdAt: _created, updatedAt: _updated, ...input } = plan;
    setIsBusy(true);
    void (endMonth ? updateCareExpenseSeries(id, { ...input, endMonth }) : deleteCareExpenseSeries(id))
      .then(async () => {
        await queryClient.invalidateQueries({ queryKey: CARE_EXPENSES_QUERY_KEY });
        toast(isEnglish ? 'Plan ended.' : 'Plan zakończony.', { type: 'success' });
      })
      .catch((cause) => toast(cause instanceof Error ? cause.message : String(cause), { type: 'error' }))
      .finally(() => setIsBusy(false));
  };

  // The timeline loads history in pages, so also fetch events around the expense date.
  const nearbyQuery = useQuery({
    queryKey: ['careTimelineNearby', draft.date],
    queryFn: () =>
      listCareEvents({
        start: dayjs(draft.date).subtract(NEARBY_DAYS, 'day').format('YYYY-MM-DD'),
        end: dayjs(draft.date).add(NEARBY_DAYS, 'day').format('YYYY-MM-DD'),
      }),
    enabled: Boolean(draft.date) && !isSeriesForm,
    staleTime: 60_000,
  });
  const options = useMemo(() => {
    const byGroup = new Map(eventOptions.map((option) => [option.groupId, option]));
    toEventOptions(nearbyQuery.data ?? []).forEach((option) => {
      if (!byGroup.has(option.groupId)) byGroup.set(option.groupId, option);
    });
    return sortByProximity([...byGroup.values()], draft.date || today);
  }, [draft.date, eventOptions, nearbyQuery.data, today]);

  const run = async (action: () => Promise<unknown>) => {
    setIsBusy(true);
    try {
      const saved = await action();
      await queryClient.invalidateQueries({ queryKey: CARE_EXPENSES_QUERY_KEY });
      onSaved?.(saved && typeof saved === 'object' && 'groupId' in saved ? (saved as CareExpense) : undefined);
      onClose();
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), { type: 'error' });
      setIsBusy(false);
    }
  };

  const parsedCount = count.trim() ? Number(count) : null;
  const countError =
    parsedCount !== null &&
    (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > MAX_SERIES_COUNT);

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
    // Expenses are paid by the signed-in user; alimony keeps its direction.
    const ready: ExpenseDraft =
      draft.kind === 'alimony' ? draft : { ...draft, payer: draft.payer ?? selfId };
    if (isSeriesForm) {
      if (countError) {
        toast(
          isEnglish ? 'Enter a valid number of payments.' : 'Podaj poprawną liczbę płatności.',
          { type: 'info' },
        );
        return;
      }
      const payload = draftToSeries(ready, parsedCount);
      void run(() =>
        editedSeries
          ? updateCareExpenseSeries(editedSeries.id, payload)
          : createCareExpenseSeries(payload),
      );
      return;
    }
    if (newEvent && !newEvent.name.trim()) {
      toast(isEnglish ? 'Name the new event.' : 'Nazwij nowe wydarzenie.', { type: 'info' });
      return;
    }
    void run(async () => {
      let targetGroupId = groupId;
      let target = ready;
      if (newEvent) {
        const event = eventForExpense(ready, newEvent.type, newEvent.name);
        await createCareEvents([event]);
        targetGroupId = event.groupId;
        target = { ...ready, dateMode: 'event' };
        void queryClient.invalidateQueries();
      }
      // Without an event the expense keeps its own date and shows on the calendar.
      const { id: _id, ...payload } = fromExpenseDraft(target, {
        groupId: targetGroupId,
        fallbackDate: ready.date || today,
      });
      return expense
        ? updateCareExpense(expense.id, payload, isUnlocked ? unlockCode : undefined)
        : createCareExpense(payload);
    });
  };

  const remove = () => {
    if (editedSeries) {
      const message = isEnglish
        ? 'Delete this plan? Its future unconfirmed entries are removed; past and confirmed ones stay.'
        : 'Usunąć ten plan? Przyszłe niepotwierdzone wpisy znikną, przeszłe i potwierdzone zostaną.';
      if (window.confirm(message)) void run(() => deleteCareExpenseSeries(editedSeries.id));
      return;
    }
    if (expense && window.confirm(isEnglish ? 'Delete this entry?' : 'Usunąć ten wpis?')) {
      void run(() => deleteCareExpense(expense.id, isUnlocked ? unlockCode : undefined));
    }
  };

  const editWholeSeries = (target: CareExpenseSeries) => {
    setEditedSeries(target);
    setDraft(seriesToDraft(target));
    const value = seriesCount(target);
    setCount(value ? String(value) : '');
  };

  const headings: Record<ExpenseForm, { kind: string; create: string; edit: string }> = {
    expense: {
      kind: isEnglish ? 'Expense' : 'Wydatek',
      create: isEnglish ? 'New expense' : 'Nowy wydatek',
      edit: isEnglish ? 'Edit expense' : 'Edytuj wydatek',
    },
    planned: {
      kind: isEnglish ? 'Planned payment' : 'Płatność planowana',
      create: isEnglish ? 'Plan a payment' : 'Zaplanuj wydatek',
      edit: isEnglish ? 'Edit plan' : 'Edytuj plan',
    },
    alimony: {
      kind: isEnglish ? 'Alimony' : 'Alimenty',
      create: isSeriesForm
        ? isEnglish
          ? 'Plan alimony'
          : 'Zaplanuj alimenty'
        : isEnglish
          ? 'Alimony payment'
          : 'Wpłata alimentów',
      edit: editedSeries
        ? isEnglish
          ? 'Edit alimony plan'
          : 'Edytuj plan alimentów'
        : isEnglish
          ? 'Edit alimony payment'
          : 'Edytuj wpłatę alimentów',
    },
  };
  const heading = headings[form];
  const HeaderIcon = form === 'alimony' ? HandCoins : isSeriesForm ? CalendarClock : Wallet;
  const lastPayment =
    parsedCount && parsedCount > 1 && !countError
      ? dayjs(draft.date).add(parsedCount - 1, 'month').locale(language).format('MMMM YYYY')
      : null;
  const planHint = !draft.date
    ? ''
    : parsedCount === 1
      ? isEnglish
        ? 'One payment on this day. Until a proof is attached it waits as planned, then as unconfirmed.'
        : 'Jedna płatność tego dnia. Do czasu dodania dowodu czeka jako zaplanowana, po terminie jako niepotwierdzona.'
      : isEnglish
        ? `Every month on day ${Number(draft.date.slice(8, 10))}${
            lastPayment ? `, last one: ${lastPayment}` : ', until you end it'
          }. Each entry lands in the calendar and waits for a proof.`
        : `Co miesiąc, ${Number(draft.date.slice(8, 10))}. dnia${
            lastPayment ? `, ostatnia: ${lastPayment}` : ', aż do zakończenia'
          }. Każdy wpis trafia do kalendarza i czeka na dowód.`;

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
            <HeaderIcon size={20} aria-hidden />
          </span>
          <div>
            <small>{heading.kind}</small>
            <h3 id='expense-dialog-title'>{expense || editedSeries ? heading.edit : heading.create}</h3>
          </div>
          <button type='button' onClick={onClose} aria-label={isEnglish ? 'Close' : 'Zamknij'}>
            <X size={18} aria-hidden />
          </button>
        </header>

        {showPlans && (seriesQuery.data ?? []).some((item) => item.kind === 'alimony') && (
          <section className={styles.plans} aria-label={isEnglish ? 'Alimony plans' : 'Plany alimentów'}>
            {(['out', 'in'] as const).map((direction) => {
              const plans = alimonyPlans.filter((plan) => plan.direction === direction);
              if (!plans.length) return null;
              return (
                <div key={direction} className={styles.planGroup}>
                  <h4>
                    {direction === 'out'
                      ? isEnglish
                        ? 'Paid'
                        : 'Płacone'
                      : isEnglish
                        ? 'Received'
                        : 'Pobierane'}
                  </h4>
                  <ul>
                    {plans.map(({ series: plan, active }) => (
                      <li key={plan.id} data-active={active}>
                        <span className={styles.planText}>
                          <strong>{plan.name || (isEnglish ? 'Alimony' : 'Alimenty')}</strong>
                          <small>
                            {[
                              `${formatAmount(plan.amount, plan.currency, language)} ${
                                isEnglish ? `on day ${plan.dayOfMonth}` : `do ${plan.dayOfMonth}.`
                              }`,
                              `${monthName(plan.startMonth)} – ${
                                plan.endMonth
                                  ? monthName(plan.endMonth)
                                  : isEnglish
                                    ? 'no end'
                                    : 'bez końca'
                              }`,
                              `${partyName(plan.payer)} → ${partyName(plan.recipient)}`,
                            ].join(' · ')}
                          </small>
                        </span>
                        {active ? (
                          <span className={styles.planActions}>
                            <button type='button' onClick={() => editWholeSeries(plan)}>
                              <Pencil size={13} aria-hidden />
                              {isEnglish ? 'Edit' : 'Edytuj'}
                            </button>
                            <button
                              type='button'
                              data-kind='danger'
                              disabled={isBusy}
                              onClick={() => endPlan(plan)}
                            >
                              <CircleStop size={13} aria-hidden />
                              {isEnglish ? 'End from now' : 'Zakończ od teraz'}
                            </button>
                          </span>
                        ) : (
                          <em>{isEnglish ? 'Ended' : 'Zakończony'}</em>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            <h4 className={styles.planNew}>
              <Plus size={14} aria-hidden />
              {isEnglish ? 'New alimony' : 'Nowe alimenty'}
            </h4>
          </section>
        )}

        {form === 'alimony' && !expense && !editedSeries && (
          <div
            className={`${styles.modes} ${styles.repeatToggle}`}
            role='group'
            aria-label={isEnglish ? 'Alimony entry' : 'Wpis alimentów'}
          >
            <button type='button' aria-pressed={isAlimonyPlan} onClick={() => setIsAlimonyPlan(true)}>
              <Repeat size={13} aria-hidden /> {isEnglish ? 'Plan monthly' : 'Plan co miesiąc'}
            </button>
            <button type='button' aria-pressed={!isAlimonyPlan} onClick={() => setIsAlimonyPlan(false)}>
              {isEnglish ? 'Single payment' : 'Pojedyncza wpłata'}
            </button>
          </div>
        )}

        {isPlanEntry && !isLockedEntry && (
          <div className={styles.seriesNotice}>
            <Repeat size={15} aria-hidden />
            <span>
              {isEnglish ? 'Controlled by the recurring plan' : 'Sterowane z Planu cyklicznego'}
            </span>
            {parentSeries && (
              <button type='button' onClick={() => editWholeSeries(parentSeries)}>
                {isEnglish ? 'Edit the plan' : 'Edytuj plan'}
              </button>
            )}
          </div>
        )}

        {isPlanEntry && !isLockedEntry && (
          <div className={styles.lockNotice} data-unlocked={isUnlocked}>
            <span>
              {isUnlocked
                ? isEnglish
                  ? 'Unlocked — this single entry will be saved with your changes.'
                  : 'Odblokowane — zmienisz tylko ten jeden wpis.'
                : isEnglish
                  ? 'To change only this entry by hand, type the entry code:'
                  : 'Aby zmienić ręcznie tylko ten wpis, wpisz kod wpisu:'}
              {!isUnlocked && <code>{unlockCode}</code>}
            </span>
            {!isUnlocked && (
              <input
                type='text'
                value={typedCode}
                maxLength={8}
                spellCheck={false}
                aria-label={isEnglish ? 'Entry code' : 'Kod wpisu'}
                placeholder={isEnglish ? 'code' : 'kod'}
                onChange={(event) => setTypedCode(event.target.value)}
              />
            )}
          </div>
        )}

        {isLockedEntry && (
          <div className={styles.lockNotice} data-unlocked={isUnlocked}>
            <span>
              {isUnlocked
                ? isEnglish
                  ? 'Unlocked — changes to this confirmed entry will be saved.'
                  : 'Odblokowane — zmiany w tym potwierdzonym wpisie zostaną zapisane.'
                : isEnglish
                  ? 'Confirmed alimony is locked. To edit it, type the entry code:'
                  : 'Potwierdzone alimenty są zablokowane. Aby edytować, wpisz kod wpisu:'}
              {!isUnlocked && <code>{unlockCode}</code>}
            </span>
            {!isUnlocked && (
              <input
                type='text'
                value={typedCode}
                maxLength={8}
                spellCheck={false}
                aria-label={isEnglish ? 'Entry code' : 'Kod wpisu'}
                placeholder={isEnglish ? 'code' : 'kod'}
                onChange={(event) => setTypedCode(event.target.value)}
              />
            )}
          </div>
        )}

        {editedSeries && (
          <div className={styles.seriesNotice}>
            <Repeat size={15} aria-hidden />
            <span>
              {isEnglish
                ? 'Changes apply to future unconfirmed entries; past and confirmed entries stay and can be corrected one by one.'
                : 'Zmiany obejmą przyszłe niepotwierdzone wpisy; przeszłe i potwierdzone zostają i można je poprawiać pojedynczo.'}
            </span>
          </div>
        )}

        <ExpenseFields
          draft={draft}
          onChange={setDraft}
          payerOptions={payerOptions}
          hasEvent={Boolean(groupId) || Boolean(newEvent)}
          wards={wards}
          hideWhen={isSeriesForm}
          isSeries={isSeriesForm}
          readOnly={fieldsReadOnly}
          proofLocked={proofLocked}
          confirmFrom={confirmFrom}
          onUploadingChange={setIsUploadingProof}
        />

        {isSeriesForm && (
          <div className={styles.line}>
            <ExpenseDateField
              label={isEnglish ? 'Payment day' : 'Termin płatności'}
              value={draft.date}
              isEnglish={isEnglish}
              onChange={(date) => setDraft({ ...draft, date })}
            />
            <label className={`${styles.field} ${styles.countField}`}>
              <span>{isEnglish ? 'Payments' : 'Ile razy'}</span>
              <input
                type='number'
                min={1}
                max={MAX_SERIES_COUNT}
                inputMode='numeric'
                value={count}
                placeholder={isEnglish ? 'no end' : 'bez końca'}
                onChange={(event) => setCount(event.target.value)}
              />
            </label>
            {/* The same limit as an end month; both fields stay in sync. */}
            <label className={`${styles.field} ${styles.monthField}`}>
              <span>{isEnglish ? 'Until month' : 'Do miesiąca'}</span>
              <input
                type='month'
                min={draft.date ? draft.date.slice(0, 7) : undefined}
                value={
                  draft.date && parsedCount && !countError
                    ? dayjs(draft.date).add(parsedCount - 1, 'month').format('YYYY-MM')
                    : ''
                }
                onChange={(event) => {
                  const value = event.target.value;
                  if (!value || !draft.date) {
                    setCount('');
                    return;
                  }
                  const months =
                    dayjs(`${value}-01`).diff(dayjs(draft.date).startOf('month'), 'month') + 1;
                  setCount(String(Math.min(MAX_SERIES_COUNT, Math.max(1, months))));
                }}
              />
            </label>
            <small className={styles.pointEventHint}>{planHint}</small>
          </div>
        )}

        {!isSeriesForm && form === 'expense' && !fieldsReadOnly && (
          <div className={styles.field}>
            <span>{isEnglish ? 'Event (optional)' : 'Wydarzenie (opcjonalnie)'}</span>
            {newEvent ? (
              <div className={styles.newEvent}>
                <select
                  value={newEvent.type}
                  aria-label={isEnglish ? 'Event type' : 'Rodzaj wydarzenia'}
                  onChange={(event) =>
                    setNewEvent({ ...newEvent, type: event.target.value as CalendarEventType })
                  }
                >
                  {NEW_EVENT_TYPES.map((option) => (
                    <option key={option.type} value={option.type}>
                      {isEnglish ? option.en : option.pl}
                    </option>
                  ))}
                </select>
                <input
                  type='text'
                  value={newEvent.name}
                  maxLength={200}
                  aria-label={isEnglish ? 'Event name' : 'Nazwa wydarzenia'}
                  placeholder={isEnglish ? 'Event name' : 'Nazwa wydarzenia'}
                  onChange={(event) => setNewEvent({ ...newEvent, name: event.target.value })}
                />
                <button
                  type='button'
                  aria-label={isEnglish ? 'Cancel the new event' : 'Anuluj nowe wydarzenie'}
                  onClick={() => setNewEvent(null)}
                >
                  <X size={14} aria-hidden />
                </button>
              </div>
            ) : (
              <>
                <EventPicker
                  options={options}
                  value={groupId}
                  language={language}
                  onChange={(next) => {
                    setGroupId(next);
                    if (!next && draft.dateMode === 'event') setDraft({ ...draft, dateMode: 'date' });
                  }}
                />
                {!groupId && (
                  <button
                    type='button'
                    className={styles.addEventButton}
                    onClick={() =>
                      setNewEvent({
                        type: CalendarEventType.Shopping,
                        name: draft.name || (isEnglish ? 'Shopping' : 'Zakupy'),
                      })
                    }
                  >
                    <CalendarPlus size={14} aria-hidden />
                    {isEnglish ? 'Add an event for this expense' : 'Dodaj wydarzenie dla tego wydatku'}
                  </button>
                )}
                {!proofLocked && (
                  <EventPhotoCandidates
                    eventPhotoIds={eventPhotoIds}
                    draft={draft}
                    onChange={setDraft}
                    isEnglish={isEnglish}
                  />
                )}
              </>
            )}
          </div>
        )}
        <label className={styles.field}>
          <span>{isEnglish ? 'Note' : 'Notatka'}</span>
          <textarea
            rows={2}
            value={draft.description}
            maxLength={2000}
            disabled={fieldsReadOnly}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
        </label>
        <footer className={photoStyles.dialogFooter}>
          {(editedSeries || (expense && !fieldsReadOnly)) && (
            <button
              type='button'
              className={photoStyles.dangerButton}
              disabled={isBusy}
              onClick={remove}
            >
              <Trash2 size={15} aria-hidden />
              {isEnglish ? 'Delete' : 'Usuń'}
            </button>
          )}
          {!expense && !editedSeries && (
            <button
              type='button'
              className={`${photoStyles.secondaryButton} ${styles.rememberButton}`}
              onClick={rememberSettings}
              title={
                isEnglish
                  ? 'New entries of this kind will start with these values'
                  : 'Nowe wpisy tego rodzaju zaczną się od tych wartości'
              }
            >
              <Bookmark size={15} aria-hidden />
              {isEnglish ? 'Remember settings' : 'Zapamiętaj ustawienia'}
            </button>
          )}
          <button type='button' className={photoStyles.secondaryButton} onClick={onClose}>
            {proofLocked ? (isEnglish ? 'Close' : 'Zamknij') : isEnglish ? 'Cancel' : 'Anuluj'}
          </button>
          {!proofLocked && (
          <button
            type='button'
            className={photoStyles.primaryButton}
            disabled={isBusy || isUploadingProof}
            onClick={save}
          >
            <Check size={15} aria-hidden />
            {isUploadingProof
              ? isEnglish
                ? 'Uploading proof…'
                : 'Wysyłanie dowodu…'
              : expense || editedSeries
              ? isEnglish
                ? 'Save'
                : 'Zapisz'
              : isSeriesForm
                ? isEnglish
                  ? 'Plan'
                  : 'Zaplanuj'
                : isEnglish
                  ? 'Add'
                  : 'Dodaj'}
          </button>
          )}
        </footer>
      </section>
    </div>,
    document.querySelector('.alternatingCareRoot') ?? document.body,
  );
};
