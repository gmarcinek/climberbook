'use client';

import { useAppContext } from '@app/AppContext';
import {
  EXPENSE_CURRENCIES,
  ExpenseDateMode,
  ExpenseDraft,
  PayerOption,
  emptyExpenseDraft,
  expensePayloads,
  formatAmount,
  formatTotals,
  isBlankDraft,
  parseAmount,
  usePayerOptions,
  validateExpenseDrafts,
} from '@utils/careExpenses';
import { carePhotoUrl, uploadCarePhotos } from '@utils/carePhotos';
import type { CareWard } from '@utils/careWards';
import { useCareWards } from '@utils/useCareWards';
import dayjs from 'dayjs';
import {
  CalendarDays,
  Check,
  ChevronDown,
  Paperclip,
  PencilLine,
  Plus,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import styles from './expenses.module.scss';

type BeneficiaryOption = {
  value: string;
  label: string;
  kind: 'self' | 'ward' | 'caregiver';
};

/** Multiselect dropdown: wards and caregivers; empty = the user's own expense. */
const BeneficiaryPicker = ({
  value,
  options,
  isEnglish,
  onChange,
}: {
  value: string[];
  options: BeneficiaryOption[];
  isEnglish: boolean;
  onChange: (value: string[]) => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  const selected = options.filter((option) => value.includes(option.value));
  const selfOption = options.find((option) => option.kind === 'self');
  const wardOptions = options.filter((option) => option.kind === 'ward');
  const caregiverOptions = options.filter((option) => option.kind === 'caregiver');
  const meAndWards = selfOption
    ? [selfOption.value, ...wardOptions.map((option) => option.value)]
    : [];
  const sameSet = (a: string[], b: string[]) =>
    a.length === b.length && a.every((item) => b.includes(item));
  const toggle = (next: string) =>
    onChange(
      value.includes(next) ? value.filter((item) => item !== next) : [...value, next],
    );
  const renderGroup = (title: string, items: BeneficiaryOption[]) =>
    items.length > 0 && (
      <>
        <li className={styles.beneficiaryGroup} role='presentation'>
          {title}
        </li>
        {items.map((option) => (
          <li key={option.value}>
            <button
              type='button'
              role='option'
              aria-selected={value.includes(option.value)}
              onClick={() => toggle(option.value)}
            >
              <span>{option.label}</span>
              {value.includes(option.value) && <Check size={14} aria-hidden />}
            </button>
          </li>
        ))}
      </>
    );

  return (
    <div className={styles.beneficiaryPicker} ref={rootRef}>
      <button
        type='button'
        className={styles.beneficiaryTrigger}
        aria-haspopup='listbox'
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
      >
        <span>
          {selected.length
            ? selected.map((option) => option.label).join(', ')
            : isEnglish
              ? 'Own'
              : 'Własny'}
        </span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {isOpen && (
        <ul className={styles.beneficiaryList} role='listbox' aria-multiselectable>
          <li>
            <button
              type='button'
              role='option'
              aria-selected={value.length === 0}
              onClick={() => onChange([])}
            >
              <span>{isEnglish ? 'Own' : 'Własny'}</span>
              {value.length === 0 && <Check size={14} aria-hidden />}
            </button>
          </li>
          {selfOption && wardOptions.length > 0 && (
            <li>
              <button
                type='button'
                role='option'
                aria-selected={sameSet(value, meAndWards)}
                onClick={() => onChange(meAndWards)}
              >
                <span>{isEnglish ? 'Me + wards' : 'Ja + podopieczni'}</span>
                {sameSet(value, meAndWards) && <Check size={14} aria-hidden />}
              </button>
            </li>
          )}
          <li className={styles.beneficiaryDivider} role='presentation' />
          {renderGroup(isEnglish ? 'Wards' : 'Podopieczni', wardOptions)}
          {renderGroup(isEnglish ? 'Caregivers' : 'Opiekunowie', caregiverOptions)}
        </ul>
      )}
    </div>
  );
};

/** The standard date widget: day number, month and weekday over a native input. */
const ExpenseDateField = ({
  label,
  value,
  isEnglish,
  onChange,
}: {
  label: string;
  value: string;
  isEnglish: boolean;
  onChange: (value: string) => void;
}) => {
  const locale = isEnglish ? 'en-GB' : 'pl-PL';
  const date = value ? dayjs(value).toDate() : null;
  return (
    <div className={`${styles.field} ${styles.dateField}`}>
      <span>{label}</span>
      <label className={styles.dateCard}>
        {date ? (
          <>
            <strong>{date.getDate()}</strong>
            <span className={styles.dateCardText}>
              {new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(date)}
              <small>{new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(date)}</small>
            </span>
          </>
        ) : (
          <span className={styles.dateCardText}>
            {isEnglish ? 'Pick a date' : 'Wybierz datę'}
          </span>
        )}
        <CalendarDays size={16} aria-hidden className={styles.dateCardIcon} />
        <input
          type='date'
          value={value}
          aria-label={label}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    </div>
  );
};

interface ExpenseFieldsProps {
  draft: ExpenseDraft;
  onChange: (draft: ExpenseDraft) => void;
  payerOptions: PayerOption[];
  /** The "on the event" option needs a linked event. */
  hasEvent: boolean;
  /** Wards offered as "for whom"; empty selection means the user's own expense. */
  wards?: CareWard[];
  /** Event forms hide the whole "when" block — the event is the base. */
  hideWhen?: boolean;
}

/** Name, amount, currency, payer, beneficiaries, proof and when — one expense. */
export const ExpenseFields = ({
  draft,
  onChange,
  payerOptions,
  hasEvent,
  wards = [],
  hideWhen = false,
}: ExpenseFieldsProps) => {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const proofInputRef = useRef<HTMLInputElement>(null);
  // The upload is async; apply its result to the then-current draft.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const mode: ExpenseDateMode = draft.dateMode === 'event' && !hasEvent ? 'date' : draft.dateMode;
  const modes: { value: ExpenseDateMode; label: string }[] = [
    ...(hasEvent
      ? [{ value: 'event' as const, label: isEnglish ? 'On the event' : 'W wydarzeniu' }]
      : []),
    { value: 'date', label: isEnglish ? 'Date' : 'Data' },
    { value: 'datetime', label: isEnglish ? 'Date & time' : 'Data i godzina' },
  ];
  const currencies = EXPENSE_CURRENCIES.includes(draft.currency)
    ? EXPENSE_CURRENCIES
    : [draft.currency, ...EXPENSE_CURRENCIES];
  const beneficiaryOptions: BeneficiaryOption[] = [
    // The self entry powers "Me + wards" and name resolution; it is not
    // listed on its own — "Own" covers the signed-in user.
    ...payerOptions
      .filter((option) => option.value.startsWith('self:'))
      .map((option) => ({ value: option.value, label: option.label, kind: 'self' as const })),
    ...wards
      .filter((ward) => ward.id)
      .map((ward) => ({ value: ward.id as string, label: ward.name, kind: 'ward' as const })),
    ...payerOptions
      .filter((option) => !option.value.startsWith('self:'))
      .map((option) => ({ value: option.value, label: option.label, kind: 'caregiver' as const })),
  ];
  const uploadProof = async (file: File) => {
    setIsUploadingProof(true);
    try {
      const [photo] = await uploadCarePhotos([file], {
        groupId: draftRef.current.groupId,
        takenDate: draftRef.current.date || undefined,
      });
      if (photo) onChange({ ...draftRef.current, photoId: photo.id });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), { type: 'error' });
    } finally {
      setIsUploadingProof(false);
      if (proofInputRef.current) proofInputRef.current.value = '';
    }
  };

  return (
    <div className={styles.fields}>
      <div className={styles.line}>
        <label className={`${styles.field} ${styles.nameField}`}>
          <span>{isEnglish ? 'Purpose' : 'Cel wydatku'}</span>
          <input
            type='text'
            value={draft.name}
            maxLength={200}
            placeholder={isEnglish ? 'e.g. school books' : 'np. podręczniki'}
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
          />
        </label>
        <label className={`${styles.field} ${styles.amountField}`}>
          <span>{isEnglish ? 'Amount' : 'Kwota'}</span>
          <input
            type='text'
            inputMode='decimal'
            value={draft.amount}
            placeholder='0,00'
            onChange={(event) => onChange({ ...draft, amount: event.target.value })}
          />
        </label>
        <label className={`${styles.field} ${styles.currencyField}`}>
          <span>{isEnglish ? 'Currency' : 'Waluta'}</span>
          <select
            value={draft.currency}
            onChange={(event) => onChange({ ...draft, currency: event.target.value })}
          >
            {currencies.map((currency) => (
              <option key={currency} value={currency}>
                {currency}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={styles.line}>
        <label className={`${styles.field} ${styles.payerField}`}>
          <span>{isEnglish ? 'Paid by' : 'Kto zapłacił'}</span>
          <select
            value={draft.payer ?? ''}
            onChange={(event) => onChange({ ...draft, payer: event.target.value || null })}
          >
            <option value=''>{isEnglish ? 'Not set' : 'Nie wybrano'}</option>
            {payerOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
            {draft.payer && !payerOptions.some((option) => option.value === draft.payer) && (
              <option value={draft.payer}>{isEnglish ? 'Other caregiver' : 'Inny opiekun'}</option>
            )}
          </select>
        </label>
        <div className={`${styles.field} ${styles.wardsField}`}>
          <span>{isEnglish ? 'For whom' : 'Na kogo'}</span>
          <BeneficiaryPicker
            value={draft.wardIds}
            options={beneficiaryOptions}
            isEnglish={isEnglish}
            onChange={(wardIds) => onChange({ ...draft, wardIds })}
          />
        </div>
      </div>
      {!hideWhen && (
      <div className={styles.line}>
        <div className={`${styles.field} ${styles.modeField}`}>
          <span>{isEnglish ? 'When' : 'Kiedy'}</span>
          <div className={styles.modes} role='group'>
            {modes.map((option) => (
              <button
                key={option.value}
                type='button'
                aria-pressed={mode === option.value}
                onClick={() => onChange({ ...draft, dateMode: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        {mode !== 'event' && (
          <ExpenseDateField
            label={isEnglish ? 'Date' : 'Data'}
            value={draft.date}
            isEnglish={isEnglish}
            onChange={(date) => onChange({ ...draft, date })}
          />
        )}
        {mode === 'datetime' && (
          <label className={`${styles.field} ${styles.timeField}`}>
            <span>{isEnglish ? 'Time' : 'Godzina'}</span>
            <input
              type='time'
              value={draft.time}
              onChange={(event) => onChange({ ...draft, time: event.target.value })}
            />
          </label>
        )}
      </div>
      )}
      <div className={styles.line}>
        <div className={`${styles.field} ${styles.proofField}`}>
          <span>{isEnglish ? 'Proof of payment' : 'Dowód płatności'}</span>
          <div className={styles.proofControls}>
            {draft.photoId ? (
              <>
                <a
                  className={styles.proofLink}
                  href={carePhotoUrl(draft.photoId)}
                  target='_blank'
                  rel='noreferrer'
                >
                  <Paperclip size={13} aria-hidden />
                  {isEnglish ? 'View proof' : 'Podgląd dowodu'}
                </a>
                <button
                  type='button'
                  className={styles.proofRemove}
                  aria-label={isEnglish ? 'Remove proof' : 'Usuń dowód'}
                  title={isEnglish ? 'Remove proof' : 'Usuń dowód'}
                  onClick={() => onChange({ ...draft, photoId: null })}
                >
                  <X size={13} aria-hidden />
                </button>
              </>
            ) : (
              <button
                type='button'
                className={styles.proofAdd}
                disabled={isUploadingProof}
                onClick={() => proofInputRef.current?.click()}
              >
                <Paperclip size={13} aria-hidden />
                {isUploadingProof
                  ? isEnglish
                    ? 'Uploading…'
                    : 'Wysyłanie…'
                  : isEnglish
                    ? 'Add proof of payment'
                    : 'Dodaj dowód płatności'}
              </button>
            )}
            <input
              ref={proofInputRef}
              type='file'
              accept='image/*'
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void uploadProof(file);
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

interface ExpenseListEditorProps {
  value: ExpenseDraft[];
  onChange: (value: ExpenseDraft[]) => void;
  /** Date given to new rows (event start or photo date). */
  defaultDate: string;
  /** Whether the expenses can be dated by their event. */
  hasEvent: boolean;
}

/** Optional list of expenses inside the event and photo forms. */
export const ExpenseListEditor = ({ value, onChange, defaultDate, hasEvent }: ExpenseListEditorProps) => {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const payerOptions = usePayerOptions();
  const { wards } = useCareWards();
  // Rows being edited; the rest show as a read-only preview card.
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => new Set());
  const total = formatTotals(
    expensePayloads(value, { groupId: null, fallbackDate: defaultDate }),
    language,
  );
  const setOpen = (key: string, isOpen: boolean) =>
    setOpenKeys((current) => {
      const next = new Set(current);
      if (isOpen) next.add(key);
      else next.delete(key);
      return next;
    });
  const remove = (key: string) => {
    onChange(value.filter((item) => item.key !== key));
    setOpen(key, false);
  };
  const confirm = (draft: ExpenseDraft) => {
    if (isBlankDraft(draft)) {
      remove(draft.key);
      return;
    }
    const error = validateExpenseDrafts([draft], isEnglish);
    if (error) {
      toast(error, { type: 'info' });
      return;
    }
    setOpen(draft.key, false);
  };
  const whenLabel = (draft: ExpenseDraft) => {
    if (draft.dateMode === 'event' && hasEvent) {
      return isEnglish ? 'On the event' : 'W wydarzeniu';
    }
    const date = dayjs(draft.date).locale(language).format('D MMM YYYY');
    return draft.dateMode === 'datetime' && draft.time ? `${date}, ${draft.time}` : date;
  };

  const add = () => {
    const draft = emptyExpenseDraft({
      date: defaultDate,
      dateMode: hasEvent ? 'event' : 'date',
      payer: payerOptions[0]?.value ?? null,
    });
    onChange([...value, draft]);
    setOpen(draft.key, true);
  };

  return (
    <section className={styles.list}>
      <div className={styles.listHeader}>
        <h3>
          <Wallet size={18} aria-hidden />
          {isEnglish ? 'Expenses' : 'Wydatki'}
        </h3>
        {total && <small>{total}</small>}
        <button type='button' className={styles.addButton} onClick={add}>
          <Plus size={14} aria-hidden />
          {isEnglish ? 'Add expense' : 'Dodaj wydatek'}
        </button>
      </div>
      {value.length === 0 ? (
        <p className={styles.empty}>
          {isEnglish ? 'No expenses — optional.' : 'Brak wydatków — opcjonalne.'}
        </p>
      ) : (
        <ul className={styles.rows}>
          {value.map((draft) => {
            const amount = parseAmount(draft.amount);
            const payer = payerOptions.find((option) => option.value === draft.payer)?.label;
            const wardNames = draft.wardIds
              .map(
                (id) =>
                  wards.find((ward) => ward.id === id)?.name ??
                  payerOptions.find((option) => option.value === id)?.label,
              )
              .filter(Boolean)
              .join(', ');
            return openKeys.has(draft.key) ? (
              <li key={draft.key} className={styles.row}>
                <ExpenseFields
                  draft={draft}
                  payerOptions={payerOptions}
                  hasEvent={hasEvent}
                  wards={wards}
                  hideWhen={hasEvent}
                  onChange={(next) =>
                    onChange(
                      value.map((item) =>
                        item.key === draft.key
                          ? // Event forms: the event is always the base of the expense.
                            hasEvent
                            ? { ...next, dateMode: 'event' }
                            : next
                          : item,
                      ),
                    )
                  }
                />
                <div className={styles.rowFooter}>
                  <button
                    type='button'
                    className={styles.deleteExpense}
                    onClick={() => remove(draft.key)}
                  >
                    <X size={14} aria-hidden />
                    {isEnglish ? 'Delete' : 'Usuń'}
                  </button>
                  <button
                    type='button'
                    className={styles.confirmButton}
                    onClick={() => confirm(draft)}
                  >
                    <Check size={15} aria-hidden />
                    {isEnglish ? 'Confirm' : 'Zatwierdź'}
                  </button>
                </div>
              </li>
            ) : (
              <li key={draft.key} className={styles.previewRow}>
                <button
                  type='button'
                  className={styles.preview}
                  onClick={() => setOpen(draft.key, true)}
                  title={isEnglish ? 'Edit expense' : 'Edytuj wydatek'}
                >
                  <span className={styles.previewIcon}>
                    <Wallet size={16} aria-hidden />
                  </span>
                  <span className={styles.previewText}>
                    <strong>{draft.name.trim() || (isEnglish ? 'Expense' : 'Wydatek')}</strong>
                    <small>
                      {[
                        payer,
                        wardNames && `${isEnglish ? 'for' : 'dla'} ${wardNames}`,
                        whenLabel(draft),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  {draft.photoId && (
                    <Paperclip
                      size={13}
                      aria-label={isEnglish ? 'Has proof of payment' : 'Ma dowód płatności'}
                      className={styles.previewProof}
                    />
                  )}
                  <span className={styles.previewAmount}>
                    {amount !== undefined ? formatAmount(amount, draft.currency, language) : '—'}
                  </span>
                  <PencilLine size={14} aria-hidden className={styles.previewEdit} />
                </button>
                <button
                  type='button'
                  className={styles.previewRemove}
                  aria-label={isEnglish ? 'Remove expense' : 'Usuń wydatek'}
                  title={isEnglish ? 'Remove expense' : 'Usuń wydatek'}
                  onClick={() => remove(draft.key)}
                >
                  <X size={14} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
