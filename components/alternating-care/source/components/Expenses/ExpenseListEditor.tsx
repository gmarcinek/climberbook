'use client';

import { useAppContext } from '@app/AppContext';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CURRENCIES,
  ExpenseDateMode,
  ExpenseDraft,
  PayerOption,
  TEXT_PARTY_PREFIX,
  emptyExpenseDraft,
  expensePayloads,
  formatAmount,
  formatTotals,
  isBlankDraft,
  isTextParty,
  parseAmount,
  textPartyName,
  usePayerOptions,
  validateExpenseDrafts,
} from '@utils/careExpenses';
import { carePhotoUrl, uploadCarePhotos } from '@utils/carePhotos';
import type { CareWard } from '@utils/careWards';
import { useCareWards } from '@utils/useCareWards';
import dayjs from 'dayjs';
import {
  BadgeCheck,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  Paperclip,
  PencilLine,
  Plus,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  allowOwn = true,
}: {
  value: string[];
  options: BeneficiaryOption[];
  isEnglish: boolean;
  onChange: (value: string[]) => void;
  /** Offers "Own" (empty selection) when there is no explicit "me" option. */
  allowOwn?: boolean;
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

  const selfOption = options.find((option) => option.kind === 'self');
  const wardOptions = options.filter((option) => option.kind === 'ward');
  const caregiverOptions = options.filter((option) => option.kind === 'caregiver');
  const meAndWards = selfOption
    ? [selfOption.value, ...wardOptions.map((option) => option.value)]
    : [];
  // Stored empty = the user's own expense, so "me" alone is shown as an
  // explicit selection and saved back as empty.
  const effective = value.length === 0 && selfOption ? [selfOption.value] : value;
  const selected = options.filter((option) => effective.includes(option.value));
  const commit = (next: string[]) =>
    onChange(selfOption && next.length === 1 && next[0] === selfOption.value ? [] : next);
  const toggle = (next: string) => {
    const toggled = effective.includes(next)
      ? effective.filter((item) => item !== next)
      : [...effective, next];
    // At least one beneficiary stays selected; nothing falls back to "me".
    if (toggled.length > 0 || !selfOption) commit(toggled);
  };
  const isAllOn =
    meAndWards.length > 0 && meAndWards.every((item) => effective.includes(item));
  // "Me + wards" only switches everyone on; switching off happens per person.
  const switchAllOn = () => {
    if (isAllOn) return;
    commit([...meAndWards, ...effective.filter((item) => !meAndWards.includes(item))]);
  };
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
              aria-selected={effective.includes(option.value)}
              onClick={() => toggle(option.value)}
            >
              <span>{option.label}</span>
              {effective.includes(option.value) && <Check size={14} aria-hidden />}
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
            : !allowOwn
              ? isEnglish
                ? 'Choose'
                : 'Wybierz'
              : isEnglish
                ? 'Own'
                : 'Własny'}
        </span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {isOpen && (
        <ul className={styles.beneficiaryList} role='listbox' aria-multiselectable>
          {selfOption && wardOptions.length > 0 && (
            <li>
              <button
                type='button'
                role='option'
                aria-selected={isAllOn}
                onClick={switchAllOn}
              >
                <span>{isEnglish ? 'Me + wards' : 'Ja + podopieczni'}</span>
                {isAllOn && <Check size={14} aria-hidden />}
              </button>
            </li>
          )}
          {!selfOption && allowOwn && (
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
          )}
          <li className={styles.beneficiaryDivider} role='presentation' />
          {selfOption && renderGroup(isEnglish ? 'Me' : 'Ja', [selfOption])}
          {renderGroup(isEnglish ? 'Wards' : 'Podopieczni', wardOptions)}
          {renderGroup(isEnglish ? 'Caregivers' : 'Opiekunowie', caregiverOptions)}
        </ul>
      )}
    </div>
  );
};

const CUSTOM_PARTY = '__custom';

/**
 * Person or institution: someone from the care circle, a preset (e.g. the
 * maintenance fund) or any name typed in for someone outside the system.
 */
const PartyField = ({
  label,
  value,
  options,
  presets = [],
  isEnglish,
  onChange,
}: {
  label: string;
  value: string | null;
  options: PayerOption[];
  presets?: string[];
  isEnglish: boolean;
  onChange: (value: string | null) => void;
}) => {
  const [isTyping, setIsTyping] = useState(
    () => isTextParty(value) && !presets.includes(textPartyName(value)),
  );
  return (
    <div className={`${styles.field} ${styles.payerField}`}>
      <span>{label}</span>
      {isTyping ? (
        <div className={styles.newEvent}>
          <input
            type='text'
            maxLength={200}
            autoFocus
            aria-label={label}
            value={isTextParty(value) ? textPartyName(value) : ''}
            placeholder={isEnglish ? 'Name or institution' : 'Imię i nazwisko lub instytucja'}
            onChange={(event) =>
              onChange(event.target.value ? `${TEXT_PARTY_PREFIX}${event.target.value}` : null)
            }
          />
          <button
            type='button'
            aria-label={isEnglish ? 'Choose from the list' : 'Wybierz z listy'}
            onClick={() => {
              setIsTyping(false);
              onChange(null);
            }}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      ) : (
        <select
          aria-label={label}
          value={value ?? ''}
          onChange={(event) => {
            if (event.target.value === CUSTOM_PARTY) {
              setIsTyping(true);
              onChange(null);
              return;
            }
            onChange(event.target.value || null);
          }}
        >
          <option value=''>{isEnglish ? 'Not set' : 'Nie wybrano'}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          {presets.map((preset) => (
            <option key={preset} value={`${TEXT_PARTY_PREFIX}${preset}`}>
              {preset}
            </option>
          ))}
          {value && !isTextParty(value) && !options.some((option) => option.value === value) && (
            <option value={value}>{isEnglish ? 'Other caregiver' : 'Inny opiekun'}</option>
          )}
          <option value={CUSTOM_PARTY}>
            {isEnglish ? 'Someone else…' : 'Inna osoba lub instytucja…'}
          </option>
        </select>
      )}
    </div>
  );
};

/** The standard date widget: day number, month and weekday over a native input. */
export const ExpenseDateField = ({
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
          // The input covers the whole card; open the picker on any click,
          // not only on the browser's own calendar icon.
          onClick={(event) => {
            try {
              event.currentTarget.showPicker?.();
            } catch {
              // showPicker throws without user activation; the native fallback stays.
            }
          }}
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
  /** Recurring payment form: no proof and no "for month" (set per entry). */
  isSeries?: boolean;
  /** Plan entries and locked alimony: the entry itself is read-only. */
  readOnly?: boolean;
  /** Confirmation (proof / declaration) can no longer be changed. */
  proofLocked?: boolean;
  /** Earliest day (YYYY-MM-DD) the entry may be confirmed; null = any time. */
  confirmFrom?: string | null;
  /** Lets the parent block saving while a proof is still uploading. */
  onUploadingChange?: (isUploading: boolean) => void;
  /** Photos of the linked event, offered as a proof with one click. */
  eventPhotoIds?: string[];
}

/** Name, amount, currency, payer, beneficiaries, proof and when — one expense. */
export const ExpenseFields = ({
  draft,
  onChange,
  payerOptions,
  hasEvent,
  wards = [],
  hideWhen = false,
  isSeries = false,
  readOnly = false,
  proofLocked = false,
  confirmFrom = null,
  onUploadingChange,
  eventPhotoIds = [],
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
  // Incoming alimony (paid to the signed-in user) is confirmed by a declaration.
  const selfId = payerOptions.find((option) => option.value.startsWith('self:'))?.value;
  const isIncoming = Boolean(selfId) && draft.recipient === selfId;
  const tooEarly = Boolean(confirmFrom) && dayjs().format('YYYY-MM-DD') < (confirmFrom as string);
  const beneficiaryOptions: BeneficiaryOption[] = [
    // The self entry is listed as "Me"; selecting only it is stored as the
    // user's own expense (empty list).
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
  const uploadProof = async (files: File[]) => {
    if (!files.length) return;
    setIsUploadingProof(true);
    onUploadingChange?.(true);
    try {
      const photos = await uploadCarePhotos(files, {
        groupId: draftRef.current.groupId,
        takenDate: draftRef.current.date || undefined,
        proof: true,
      });
      if (photos.length) {
        onChange({
          ...draftRef.current,
          photoIds: [...draftRef.current.photoIds, ...photos.map((photo) => photo.id)],
        });
      }
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), { type: 'error' });
    } finally {
      setIsUploadingProof(false);
      onUploadingChange?.(false);
      if (proofInputRef.current) proofInputRef.current.value = '';
    }
  };
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  return (
    <div className={styles.fields}>
      <fieldset className={styles.fieldset} disabled={readOnly}>
      {draft.kind === 'alimony' &&
        !isSeries &&
        draft.photoIds.length === 0 &&
        !draft.confirmedAt && (
        <small className={styles.pointEventHint}>
          {isEnglish
            ? 'Attach a receipt or a transfer confirmation to mark the payment as confirmed; without it the payment is only declared.'
            : 'Dołącz pokwitowanie lub potwierdzenie przelewu, aby oznaczyć wpłatę jako potwierdzoną; bez niego jest tylko deklarowana.'}
        </small>
      )}
      <div className={styles.line}>
        <label className={`${styles.field} ${styles.nameField}`}>
          <span>
            {draft.kind === 'alimony'
              ? isEnglish
                ? 'Title'
                : 'Tytuł'
              : isEnglish
                ? 'Purpose'
                : 'Cel wydatku'}
          </span>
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
      {draft.kind === 'alimony' && (
      <div className={styles.line}>
        <PartyField
          label={isEnglish ? 'Who pays' : 'Kto płaci'}
          value={draft.payer}
          options={payerOptions}
          isEnglish={isEnglish}
          onChange={(payer) => onChange({ ...draft, payer })}
        />
        <PartyField
          label={isEnglish ? 'Paid to' : 'Komu płaci'}
          value={draft.recipient}
          options={payerOptions}
          presets={[isEnglish ? 'Maintenance fund' : 'Fundusz alimentacyjny']}
          isEnglish={isEnglish}
          onChange={(recipient) => onChange({ ...draft, recipient })}
        />
      </div>
      )}
      <div className={styles.line}>
        {draft.kind !== 'alimony' && (
          <label className={`${styles.field} ${styles.payerField}`}>
            <span>{isEnglish ? 'Category' : 'Kategoria'}</span>
            <select
              value={draft.category}
              onChange={(event) => onChange({ ...draft, category: event.target.value })}
            >
              <option value=''>{isEnglish ? 'No category' : 'Bez kategorii'}</option>
              {(['fixed', 'variable'] as const).map((group) => (
                <optgroup
                  key={group}
                  label={
                    group === 'fixed'
                      ? isEnglish
                        ? 'Fixed costs'
                        : 'Koszty stałe'
                      : isEnglish
                        ? 'Everyday'
                        : 'Bieżące'
                  }
                >
                  {EXPENSE_CATEGORIES.filter((category) => category.group === group).map(
                    (category) => (
                      <option key={category.value} value={category.value}>
                        {isEnglish ? category.en : category.pl}
                      </option>
                    ),
                  )}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        <div className={`${styles.field} ${styles.wardsField}`}>
          <span>
            {draft.kind === 'alimony'
              ? isEnglish
                ? 'For whom'
                : 'Na rzecz kogo'
              : isEnglish
                ? 'For whom'
                : 'Na kogo'}
          </span>
          <BeneficiaryPicker
            value={draft.wardIds}
            options={
              draft.kind === 'alimony'
                ? beneficiaryOptions.filter((option) => option.kind === 'ward')
                : beneficiaryOptions
            }
            isEnglish={isEnglish}
            allowOwn={draft.kind !== 'alimony'}
            onChange={(wardIds) => onChange({ ...draft, wardIds })}
          />
        </div>
        {draft.kind === 'alimony' && !isSeries && (
          <label className={`${styles.field} ${styles.monthField}`}>
            <span>{isEnglish ? 'For month' : 'Za miesiąc'}</span>
            <input
              type='month'
              value={draft.periodMonth}
              onClick={(event) => {
                try {
                  event.currentTarget.showPicker?.();
                } catch {
                  // Without user activation the native control still works.
                }
              }}
              onChange={(event) => onChange({ ...draft, periodMonth: event.target.value })}
            />
          </label>
        )}
        {draft.kind === 'alimony' && (
          <div className={`${styles.field} ${styles.modeField}`}>
            <span>{isEnglish ? 'Basis' : 'Podstawa'}</span>
            <div className={styles.modes} role='group'>
              <button
                type='button'
                aria-pressed={draft.alimonyBasis !== 'voluntary'}
                onClick={() => onChange({ ...draft, alimonyBasis: 'court' })}
              >
                {isEnglish ? 'Court-ordered' : 'Zasądzone'}
              </button>
              <button
                type='button'
                aria-pressed={draft.alimonyBasis === 'voluntary'}
                onClick={() => onChange({ ...draft, alimonyBasis: 'voluntary' })}
              >
                {isEnglish ? 'Voluntary' : 'Dobrowolne'}
              </button>
            </div>
          </div>
        )}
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
      </fieldset>
      {tooEarly && !isSeries && (
        <small className={styles.pointEventHint}>
          {isEnglish
            ? `It can be confirmed from ${dayjs(confirmFrom).locale(language).format('D MMMM YYYY')}.`
            : `Potwierdzić można od ${dayjs(confirmFrom).locale(language).format('D MMMM YYYY')}.`}
        </small>
      )}
      {draft.kind === 'alimony' &&
        !isSeries &&
        isIncoming &&
        !tooEarly &&
        (draft.confirmedAt || draft.photoIds.length > 0 || !proofLocked) && (
        <div
          className={styles.receivedConfirm}
          data-confirmed={Boolean(draft.confirmedAt) || draft.photoIds.length > 0}
        >
          <BadgeCheck size={16} aria-hidden />
          {draft.confirmedAt ? (
            <>
              <span>
                {isEnglish ? 'Receipt confirmed on ' : 'Potwierdzono wpływ '}
                {dayjs(draft.confirmedAt).locale(language).format('D MMMM YYYY, HH:mm')}
              </span>
              {!proofLocked && (
                <button type='button' onClick={() => onChange({ ...draft, confirmedAt: null })}>
                  {isEnglish ? 'Undo' : 'Cofnij'}
                </button>
              )}
            </>
          ) : draft.photoIds.length > 0 ? (
            // A proof already confirms the payment; no separate declaration needed.
            <span>
              {isEnglish ? 'Confirmed by the attached proof' : 'Potwierdzone załączonym dowodem'}
            </span>
          ) : (
            <button
              type='button'
              onClick={() => onChange({ ...draft, confirmedAt: new Date().toISOString() })}
            >
              {isEnglish
                ? 'I confirm the alimony was received'
                : 'Potwierdzam, że alimenty wpłynęły'}
            </button>
          )}
        </div>
      )}
      {!isSeries && (draft.photoIds.length > 0 || !tooEarly) && (
      <div className={styles.line}>
        <div className={`${styles.field} ${styles.proofField}`}>
          <span>
            {draft.kind === 'alimony'
              ? isEnglish
                ? 'Receipt / transfer confirmation'
                : 'Pokwitowanie / potwierdzenie przelewu'
              : isEnglish
                ? 'Proof of payment'
                : 'Dowód płatności'}
          </span>
          <div className={styles.proofControls}>
            {draft.photoIds.map((photoId, index) => (
              <span key={photoId} className={styles.proofThumb}>
                <button
                  type='button'
                  className={styles.proofThumbImage}
                  onClick={() => setPreviewIndex(index)}
                  aria-label={isEnglish ? `View proof ${index + 1}` : `Podgląd dowodu ${index + 1}`}
                  title={isEnglish ? 'View proof' : 'Podgląd dowodu'}
                >
                  <img src={carePhotoUrl(photoId)} alt='' loading='lazy' />
                </button>
                {!proofLocked && (
                  <button
                    type='button'
                    className={styles.proofThumbRemove}
                    aria-label={isEnglish ? 'Remove proof' : 'Usuń dowód'}
                    title={isEnglish ? 'Remove proof' : 'Usuń dowód'}
                    onClick={() =>
                      onChange({
                        ...draft,
                        photoIds: draft.photoIds.filter((id) => id !== photoId),
                      })
                    }
                  >
                    <X size={11} aria-hidden />
                  </button>
                )}
              </span>
            ))}
            {!proofLocked && (
              <button
                type='button'
                className={`${styles.proofAdd} ${draft.photoIds.length ? styles.proofAddTile : ''}`}
                disabled={isUploadingProof}
                onClick={() => proofInputRef.current?.click()}
                title={isEnglish ? 'Add proof of payment' : 'Dodaj dowód płatności'}
              >
                {draft.photoIds.length ? <Plus size={16} aria-hidden /> : <Paperclip size={13} aria-hidden />}
                {isUploadingProof
                  ? isEnglish
                    ? 'Uploading…'
                    : 'Wysyłanie…'
                  : draft.photoIds.length
                    ? ''
                    : isEnglish
                      ? 'Add proof of payment'
                      : 'Dodaj dowód płatności'}
              </button>
            )}
            <input
              ref={proofInputRef}
              type='file'
              accept='image/*'
              multiple
              hidden
              onChange={(event) => void uploadProof([...(event.target.files ?? [])])}
            />
          </div>
          {!proofLocked && (
            <EventPhotoCandidates
              eventPhotoIds={eventPhotoIds}
              draft={draft}
              onChange={onChange}
              isEnglish={isEnglish}
            />
          )}
        </div>
      </div>
      )}
      {previewIndex !== null && draft.photoIds[previewIndex] && (
        <ProofViewer
          photoIds={draft.photoIds}
          index={previewIndex}
          onIndexChange={setPreviewIndex}
          onClose={() => setPreviewIndex(null)}
          isEnglish={isEnglish}
        />
      )}
    </div>
  );
};

/** Photos of the linked event that can be attached to the expense as proofs. */
export const EventPhotoCandidates = ({
  eventPhotoIds,
  draft,
  onChange,
  isEnglish,
}: {
  eventPhotoIds: string[];
  draft: ExpenseDraft;
  onChange: (draft: ExpenseDraft) => void;
  isEnglish: boolean;
}) => {
  const [candidatePreview, setCandidatePreview] = useState<number | null>(null);
  if (!eventPhotoIds.length) return null;
  return (
    <div className={styles.proofCandidates}>
      <small>
        {isEnglish
          ? 'Event photos — attach as payment proof'
          : 'Zdjęcia wydarzenia — dołącz jako dowód płatności'}
      </small>
      <div className={styles.proofControls}>
        {eventPhotoIds.map((photoId, index) => {
          const isAttached = draft.photoIds.includes(photoId);
          return (
            <span
              key={photoId}
              className={styles.proofCandidate}
              data-attached={isAttached}
            >
              <img src={carePhotoUrl(photoId)} alt='' loading='lazy' />
              <span className={styles.proofCandidateActions}>
                {!isAttached && (
                  <button
                    type='button'
                    onClick={() => setCandidatePreview(index)}
                    title={isEnglish ? 'Preview' : 'Podgląd'}
                    aria-label={isEnglish ? 'Preview' : 'Podgląd'}
                  >
                    <Eye size={12} aria-hidden />
                  </button>
                )}
                <button
                  type='button'
                  disabled={isAttached}
                  onClick={() =>
                    onChange({ ...draft, photoIds: [...draft.photoIds, photoId] })
                  }
                  title={
                    isAttached
                      ? isEnglish
                        ? 'Already attached as proof'
                        : 'Już dodane jako dowód'
                      : isEnglish
                        ? 'Attach as proof'
                        : 'Dołącz jako dowód'
                  }
                  aria-label={
                    isAttached
                      ? isEnglish
                        ? 'Already attached as proof'
                        : 'Już dodane jako dowód'
                      : isEnglish
                        ? 'Attach as proof'
                        : 'Dołącz jako dowód'
                  }
                >
                  {isAttached ? <Check size={13} aria-hidden /> : <Plus size={13} aria-hidden />}
                </button>
              </span>
            </span>
          );
        })}
      </div>
      {candidatePreview !== null && eventPhotoIds[candidatePreview] && (
        <ProofViewer
          photoIds={eventPhotoIds}
          index={candidatePreview}
          onIndexChange={setCandidatePreview}
          onClose={() => setCandidatePreview(null)}
          isEnglish={isEnglish}
        />
      )}
    </div>
  );
};

/** Full-screen preview of the proof photos over the open form. */
export const ProofViewer = ({
  photoIds,
  index,
  onIndexChange,
  onClose,
  isEnglish,
}: {
  photoIds: string[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  isEnglish: boolean;
}) => {
  const hasMany = photoIds.length > 1;
  const step = (delta: number) =>
    onIndexChange((index + delta + photoIds.length) % photoIds.length);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Close only the preview, not the expense dialog underneath.
        event.stopPropagation();
        onClose();
      }
      if (hasMany && event.key === 'ArrowRight') step(1);
      if (hasMany && event.key === 'ArrowLeft') step(-1);
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  });

  return createPortal(
    <div
      className={styles.proofViewer}
      role='dialog'
      aria-modal='true'
      aria-label={isEnglish ? 'Proof of payment' : 'Dowód płatności'}
      onMouseDown={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <img src={carePhotoUrl(photoIds[index])} alt='' />
      <button
        type='button'
        className={styles.proofViewerClose}
        onClick={onClose}
        aria-label={isEnglish ? 'Close' : 'Zamknij'}
      >
        <X size={20} aria-hidden />
      </button>
      {hasMany && (
        <>
          <button
            type='button'
            className={`${styles.proofViewerNav} ${styles.proofViewerPrev}`}
            onClick={() => step(-1)}
            aria-label={isEnglish ? 'Previous' : 'Poprzedni'}
          >
            <ChevronLeft size={24} aria-hidden />
          </button>
          <button
            type='button'
            className={`${styles.proofViewerNav} ${styles.proofViewerNext}`}
            onClick={() => step(1)}
            aria-label={isEnglish ? 'Next' : 'Następny'}
          >
            <ChevronRight size={24} aria-hidden />
          </button>
          <span className={styles.proofViewerCount}>
            {index + 1} / {photoIds.length}
          </span>
        </>
      )}
    </div>,
    document.body,
  );
};

interface ExpenseListEditorProps {
  value: ExpenseDraft[];
  onChange: (value: ExpenseDraft[]) => void;
  /** Date given to new rows (event start or photo date). */
  defaultDate: string;
  /** Whether the expenses can be dated by their event. */
  hasEvent: boolean;
  /** Photos of the event that can be attached as a proof. */
  eventPhotoIds?: string[];
}

/** Optional list of expenses inside the event and photo forms. */
export const ExpenseListEditor = ({
  value,
  onChange,
  defaultDate,
  hasEvent,
  eventPhotoIds,
}: ExpenseListEditorProps) => {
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
      // The signed-in user pays; the cost is split equally between the wards.
      payer: payerOptions[0]?.value ?? null,
      wardIds: wards.filter((ward) => ward.id).map((ward) => ward.id as string),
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
            const payer =
              payerOptions.find((option) => option.value === draft.payer)?.label ??
              (isTextParty(draft.payer) ? textPartyName(draft.payer) : undefined);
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
                  eventPhotoIds={eventPhotoIds}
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
                  {draft.photoIds.length > 0 && (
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
