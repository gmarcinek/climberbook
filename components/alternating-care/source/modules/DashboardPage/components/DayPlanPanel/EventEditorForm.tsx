'use client';

import { CalendarEvent, CalendarEventType } from '@api/db/types';
import { useAppContext } from '@app/AppContext';
import { Select } from '@/components/climberbook/common/FormControls';
import classNames from 'classnames';
import dayjs from 'dayjs';
import { CalendarDays, Camera, Clock3, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { PhotoUploadDialog } from '@components/CarePhotos/PhotoUploadDialog';
import { PhotoLightbox } from '@components/CarePhotos/PhotoLightbox';
import { ExpenseListEditor, ProofViewer } from '@components/Expenses/ExpenseListEditor';
import {
  CARE_PHOTOS_QUERY_KEY,
  carePhotoUrl,
  deleteCarePhoto,
  listCarePhotos,
} from '@utils/carePhotos';
import {
  CARE_EXPENSES_QUERY_KEY,
  ExpenseDraft,
  expensePayloads,
  listCareExpenses,
  syncCareExpenses,
  toExpenseDraft,
  validateExpenseDrafts,
} from '@utils/careExpenses';
import { toast } from 'react-toastify';
import { DashboardEventForm } from '../DashboardEventForm/DashboardEventForm';
import { isScatteredSelection } from '../DashboardEventForm/useDashboardEventForm';
import styles from './DayPlanPanel.module.scss';

const TIME_OPTIONS = Array.from({ length: 24 * 12 }, (_, index) => {
  const hour = Math.floor(index / 12);
  const minute = (index % 12) * 5;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
});

// 5-minute steps, plus the current value when it falls between them (e.g. 16:54),
// otherwise the select would silently show 00:00.
const timeOptionsWith = (value: string) =>
  !value || TIME_OPTIONS.includes(value)
    ? TIME_OPTIONS
    : [...TIME_OPTIONS, value].sort();

function formatDateParts(date: string, language: 'pl' | 'en') {
  return new Intl.DateTimeFormat(language === 'pl' ? 'pl-PL' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(dayjs(date).toDate());
}

interface EventEditorFormProps {
  selectedDates: Set<string>;
  onDatesChange: (dates: string[]) => void;
  formStartDate: string;
  formEndDate: string;
  setFormRange: (start: string, end: string) => void;
  isEndDateChosen: boolean;
  setIsEndDateChosen: (value: boolean) => void;
  editingEvent?: CalendarEvent;
  newEventType?: CalendarEventType;
  draftStartTime?: number;
  draftEndTime?: number;
  redirectAfterSave?: string;
  /** Renders as a centered modal over a backdrop. */
  modal?: boolean;
  isDeleting?: boolean;
  onDelete: () => void;
  onClose: () => void;
  onSaved: (events?: CalendarEvent[]) => void;
}

/** Event add/edit form shared by the calendar day plan and the timeline. */
export function EventEditorForm({
  selectedDates,
  onDatesChange,
  formStartDate,
  formEndDate,
  setFormRange,
  isEndDateChosen,
  setIsEndDateChosen,
  editingEvent,
  newEventType,
  draftStartTime,
  draftEndTime,
  redirectAfterSave,
  modal = false,
  isDeleting = false,
  onDelete,
  onClose,
  onSaved,
}: EventEditorFormProps) {
  const { language } = useAppContext();
  const isPolish = language === 'pl';
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [lightboxPhotoIndex, setLightboxPhotoIndex] = useState<number | null>(null);
  const photoGroupId =
    editingEvent && editingEvent.type !== CalendarEventType.Todo ? editingEvent.groupId : undefined;
  const photosQuery = useQuery({
    queryKey: [...CARE_PHOTOS_QUERY_KEY, 'group', photoGroupId],
    queryFn: () => listCarePhotos({ groupId: photoGroupId }),
    enabled: Boolean(photoGroupId),
  });
  const photoCount = photosQuery.data?.length ?? 0;
  const queryClient = useQueryClient();
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);
  const removePhoto = async (id: string) => {
    if (!window.confirm(isPolish ? 'Usunąć to zdjęcie?' : 'Delete this photo?')) return;
    setDeletingPhotoId(id);
    try {
      await deleteCarePhoto(id);
      await queryClient.invalidateQueries({ queryKey: CARE_PHOTOS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: CARE_EXPENSES_QUERY_KEY });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), { type: 'error' });
    } finally {
      setDeletingPhotoId(null);
    }
  };
  const isTodo = (editingEvent?.type ?? newEventType) === CalendarEventType.Todo;
  const expensesQuery = useQuery({
    queryKey: [...CARE_EXPENSES_QUERY_KEY, 'group', photoGroupId],
    queryFn: () => listCareExpenses({ groupId: photoGroupId }),
    enabled: Boolean(photoGroupId),
  });
  // null = untouched; stored expenses are only rewritten after an edit.
  const [expenseDrafts, setExpenseDrafts] = useState<ExpenseDraft[] | null>(null);
  // In the event form the event is the base: stored own dates are dropped.
  const expenses =
    expenseDrafts ??
    (expensesQuery.data ?? []).map((expense) => ({
      ...toExpenseDraft(expense, formStartDate),
      dateMode: 'event' as const,
    }));
  const areExpensesReady = !photoGroupId || expensesQuery.isSuccess;
  // The event shows its own photos and inherits the proofs of its expenses.
  const ownPhotoIds = (photosQuery.data ?? []).map((photo) => photo.id);
  const proofOwner = new Map<string, string>();
  expenses.forEach((expense) =>
    expense.photoIds.forEach((id) => {
      if (!proofOwner.has(id)) proofOwner.set(id, expense.name);
    }),
  );
  const inheritedProofIds = [...proofOwner.keys()].filter((id) => !ownPhotoIds.includes(id));
  const [proofPreview, setProofPreview] = useState<number | null>(null);
  const shownPhotoCount = photoCount + inheritedProofIds.length;
  const validateExpenses = () => {
    const error = validateExpenseDrafts(expenses, !isPolish);
    if (error) toast(error, { type: 'info' });
    return !error;
  };
  const saveExpenses = async (groupId: string | undefined) => {
    if (!groupId || isTodo || expenseDrafts === null) return;
    try {
      await syncCareExpenses(
        { groupId },
        expensePayloads(expenseDrafts, { groupId, fallbackDate: formStartDate }),
      );
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), { type: 'error' });
    }
    await queryClient.invalidateQueries({ queryKey: CARE_EXPENSES_QUERY_KEY });
  };
  const selectedDaysLabel = (count: number) =>
    isPolish
      ? `${count} ${count === 1 ? 'dzień' : 'dni'}`
      : `${count} ${count === 1 ? 'day' : 'days'}`;

  return (
    <>
      {modal && (
        <div
          className={styles.eventEditorBackdrop}
          role='presentation'
          onClick={onClose}
        />
      )}
      <div
        className={classNames(styles.eventEditor, {
          [styles.modalEventEditor]: modal,
        })}
      >
        <div className={styles.editorHeader}>
          <strong>
            {editingEvent
              ? isPolish
                ? 'Edytuj wydarzenie'
                : 'Edit event'
              : newEventType === CalendarEventType.Todo
                ? isPolish
                  ? 'Nowe zadanie'
                  : 'New task'
                : isPolish
                  ? 'Nowe wydarzenie'
                  : 'New event'}
          </strong>
        </div>
        <DashboardEventForm
          selection={[...selectedDates]}
          setSelection={(next) => {
            const value =
              typeof next === 'function'
                ? next(new Set(selectedDates))
                : next;
            onDatesChange([...value]);
          }}
          setIsMultiSelectionMode={() => undefined}
          initialEvent={editingEvent}
          initialType={newEventType}
          initialStartTime={draftStartTime}
          initialEndTime={draftEndTime}
          redirectAfterSave={redirectAfterSave}
          rangeStartDate={formStartDate}
          rangeEndDate={formEndDate}
          preserveGroupId={Boolean(editingEvent)}
          submitLabel={
            editingEvent
              ? 'Zapisz zmiany'
              : newEventType === CalendarEventType.Todo
                ? 'Dodaj zadanie'
                : 'Dodaj event'
          }
          staticLayout
          twoColumn
          hideCancel
          hideSelectionSummary={modal}
          beforeSubmit={isTodo ? undefined : validateExpenses}
          beforeVisibility={
            isTodo ? undefined : areExpensesReady ? (
              <ExpenseListEditor
                value={expenses}
                onChange={setExpenseDrafts}
                defaultDate={formStartDate}
                hasEvent
                eventPhotoIds={ownPhotoIds}
              />
            ) : (
              <p>{isPolish ? 'Wczytywanie wydatków…' : 'Loading expenses…'}</p>
            )
          }
          afterFields={
            <>
              {photoGroupId ? (
              <section className={styles.eventPhotos}>
                <h3>
                  <Camera size={18} aria-hidden />
                  {isPolish ? 'Zdjęcia z wydarzenia' : 'Event photos'}
                  {shownPhotoCount > 0 && <small>{shownPhotoCount}</small>}
                  <button
                    type="button"
                    className={styles.addPhotos}
                    onClick={() => setIsUploadOpen(true)}
                    title={isPolish ? 'Dodaj zdjęcia do wydarzenia' : 'Add photos to the event'}
                  >
                    <Plus size={15} aria-hidden />
                    {isPolish ? 'Dodaj zdjęcia' : 'Add photos'}
                  </button>
                </h3>
                {shownPhotoCount > 0 && (
                <div className={styles.eventPhotoGrid}>
                  {photosQuery.data?.map((photo, index) => (
                    <div key={photo.id}>
                      <button
                        type="button"
                        className={styles.eventPhotoOpen}
                        onClick={() => setLightboxPhotoIndex(index)}
                        aria-label={
                          photo.description ||
                          (isPolish ? `Otwórz zdjęcie ${index + 1}` : `Open photo ${index + 1}`)
                        }
                      >
                        <img
                          src={carePhotoUrl(photo.id)}
                          alt={photo.description}
                          loading="lazy"
                        />
                      </button>
                      {proofOwner.has(photo.id) && (
                        <span
                          className={styles.eventPhotoProof}
                          title={`${isPolish ? 'Dowód' : 'Proof'}: ${proofOwner.get(photo.id) ?? ''}`}
                        >
                          <Paperclip size={11} aria-hidden />
                          {isPolish ? 'Dowód' : 'Proof'}
                        </span>
                      )}
                      <button
                        type="button"
                        className={styles.eventPhotoDelete}
                        onClick={() => void removePhoto(photo.id)}
                        disabled={deletingPhotoId === photo.id}
                        aria-label={isPolish ? 'Usuń zdjęcie' : 'Delete photo'}
                        title={isPolish ? 'Usuń zdjęcie' : 'Delete photo'}
                      >
                        <Trash2 size={15} aria-hidden />
                      </button>
                    </div>
                  ))}
                  {inheritedProofIds.map((photoId, index) => (
                    <div key={photoId}>
                      <button
                        type="button"
                        className={styles.eventPhotoOpen}
                        onClick={() => setProofPreview(index)}
                        aria-label={`${isPolish ? 'Dowód' : 'Proof'}: ${proofOwner.get(photoId) ?? ''}`}
                      >
                        <img src={carePhotoUrl(photoId)} alt="" loading="lazy" />
                      </button>
                      <span
                        className={styles.eventPhotoProof}
                        title={`${isPolish ? 'Dowód' : 'Proof'}: ${proofOwner.get(photoId) ?? ''}`}
                      >
                        <Paperclip size={11} aria-hidden />
                        {isPolish ? 'Dowód' : 'Proof'}
                      </span>
                    </div>
                  ))}
                </div>
                )}
              </section>
              ) : null}
              {proofPreview !== null && inheritedProofIds[proofPreview] && (
                <ProofViewer
                  photoIds={inheritedProofIds}
                  index={proofPreview}
                  onIndexChange={setProofPreview}
                  onClose={() => setProofPreview(null)}
                  isEnglish={!isPolish}
                />
              )}
            </>
          }
          footerActions={
            <div className={styles.editorHeaderActions}>
              {editingEvent && (
                <button
                  type="button"
                  className={styles.deleteEvent}
                  onClick={onDelete}
                  disabled={isDeleting}
                >
                  <Trash2 size={15} aria-hidden />
                  {isDeleting
                    ? isPolish
                      ? 'Usuwanie…'
                      : 'Deleting…'
                    : isPolish
                      ? 'Usuń'
                      : 'Delete'}
                </button>
              )}
              <button type="button" onClick={onClose}>
                {isPolish ? 'Anuluj' : 'Cancel'}
              </button>
            </div>
          }
          onPointModeSelected={() => {
            setIsEndDateChosen(false);
            setFormRange(formStartDate, formStartDate);
          }}
          renderRangeFields={({
            isAllDay,
            isPoint,
            startTime,
            endTime,
            setStartTime,
            setEndTime,
          }) => {
            const hasEndDate =
              (!isAllDay && !isPoint) ||
              isEndDateChosen ||
              formEndDate !== formStartDate;
            const renderRangeCard = (variant: 'start' | 'end') => {
              const isStart = variant === 'start';
              const date = isStart ? formStartDate : formEndDate;
              const isEmpty = !isStart && !hasEndDate;
              const parts = formatDateParts(date, language);
              const part = (type: string) =>
                parts.find((item) => item.type === type)?.value ?? '';
              const timeValue = isStart ? startTime : endTime;
              const setTime = isStart ? setStartTime : setEndTime;
              const timeLabel = isStart
                ? isPolish
                  ? 'Godzina rozpoczęcia'
                  : 'Start time'
                : isPolish
                  ? 'Godzina zakończenia'
                  : 'End time';
              return (
                <div
                  className={classNames(styles.rangeCard, {
                    [styles.rangeCardStart]: isStart,
                    [styles.rangeCardEnd]: !isStart && !isEmpty,
                    [styles.rangeCardEmpty]: isEmpty,
                  })}
                >
                  <span className={styles.rangeCardLabel}>
                    {isStart
                      ? isPolish
                        ? 'Data startu'
                        : 'Start date'
                      : isPolish
                        ? 'Data zakończenia'
                        : 'End date'}
                  </span>
                  <div className={styles.rangeCardRow}>
                    <label className={styles.rangeCardDate}>
                      {isEmpty ? (
                        <>
                          <strong>—</strong>
                          <span>
                            {isPolish ? 'Wybierz datę' : 'Pick a date'}
                          </span>
                        </>
                      ) : (
                        <>
                          <strong>{part('day')}</strong>
                          <span>
                            {part('month')} {part('year')}
                            <small>{part('weekday')}</small>
                          </span>
                        </>
                      )}
                      <input
                        type="date"
                        aria-label={
                          isStart
                            ? isPolish
                              ? 'Data startu'
                              : 'Start date'
                            : isPolish
                              ? 'Data zakończenia'
                              : 'End date'
                        }
                        min={isStart ? undefined : formStartDate}
                        value={date}
                        onClick={(event) =>
                          event.currentTarget.showPicker?.()
                        }
                        onChange={(event) => {
                          if (!event.target.value) return;
                          if (isStart) {
                            setFormRange(event.target.value, formEndDate);
                          } else {
                            setIsEndDateChosen(true);
                            setFormRange(formStartDate, event.target.value);
                          }
                        }}
                      />
                    </label>
                    {!isAllDay && (
                      <>
                        <span
                          className={styles.rangeCardDivider}
                          aria-hidden="true"
                        />
                        <div className={styles.rangeCardTime}>
                          <Clock3 aria-hidden="true" />
                          <input
                            className={styles.nativeTimeInput}
                            type="time"
                            aria-label={timeLabel}
                            value={timeValue}
                            step={300}
                            onChange={(event) => setTime(event.target.value)}
                          />
                          <Select
                            aria-label={timeLabel}
                            className={styles.timeSelect}
                            value={timeValue}
                            onChange={(event) => setTime(event.target.value)}
                          >
                            {timeOptionsWith(timeValue).map((time) => (
                              <option key={time} value={time}>
                                {time}
                              </option>
                            ))}
                          </Select>
                        </div>
                      </>
                    )}
                    {!isStart &&
                      !isEmpty &&
                      (isEndDateChosen || formEndDate !== formStartDate) && (
                        <button
                          type="button"
                          className={classNames(
                            styles.rangeCardPicker,
                            styles.rangeCardReset,
                          )}
                          aria-label={
                            isPolish
                              ? 'Usuń datę zakończenia'
                              : 'Clear end date'
                          }
                          title={
                            isPolish
                              ? 'Usuń datę zakończenia'
                              : 'Clear end date'
                          }
                          onClick={() => {
                            setIsEndDateChosen(false);
                            setFormRange(formStartDate, formStartDate);
                          }}
                        >
                          <X aria-hidden="true" />
                        </button>
                      )}
                    <button
                      type="button"
                      className={styles.rangeCardPicker}
                      aria-label={
                        isPolish ? 'Otwórz kalendarz' : 'Open calendar'
                      }
                      onClick={(event) =>
                        event.currentTarget.parentElement
                          ?.querySelector<HTMLInputElement>(
                            'input[type="date"]',
                          )
                          ?.showPicker?.()
                      }
                    >
                      <CalendarDays aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            };
            const selectedDays = [...selectedDates].sort();
            if (isScatteredSelection(selectedDays)) {
              const renderTimeSelect = (variant: 'start' | 'end') => {
                const isStart = variant === 'start';
                const label = isStart
                  ? isPolish
                    ? 'Godzina rozpoczęcia'
                    : 'Start time'
                  : isPolish
                    ? 'Godzina zakończenia'
                    : 'End time';
                return (
                  <div className={styles.rangeCardTime}>
                    <Clock3 aria-hidden="true" />
                    <Select
                      aria-label={label}
                      className={styles.timeSelect}
                      value={isStart ? startTime : endTime}
                      onChange={(event) =>
                        (isStart ? setStartTime : setEndTime)(
                          event.target.value,
                        )
                      }
                    >
                      {timeOptionsWith(isStart ? startTime : endTime).map((time) => (
                        <option key={time} value={time}>
                          {time}
                        </option>
                      ))}
                    </Select>
                  </div>
                );
              };
              return (
                <div
                  className={classNames(
                    styles.rangeCard,
                    styles.rangeCardStart,
                    styles.selectedDaysCard,
                  )}
                >
                  <span className={styles.rangeCardLabel}>
                    {isPolish ? 'Wybrane dni' : 'Selected days'} ·{' '}
                    {selectedDaysLabel(selectedDays.length)}
                  </span>
                  <div className={styles.selectedDayChips}>
                    {selectedDays.map((date) => (
                      <button
                        key={date}
                        type="button"
                        title={isPolish ? 'Usuń dzień' : 'Remove day'}
                        onClick={() =>
                          onDatesChange(
                            selectedDays.filter((item) => item !== date),
                          )
                        }
                      >
                        {new Intl.DateTimeFormat(
                          isPolish ? 'pl-PL' : 'en-GB',
                          { weekday: 'short', day: 'numeric', month: 'short' },
                        ).format(dayjs(date).toDate())}
                        <span aria-hidden="true">×</span>
                      </button>
                    ))}
                  </div>
                  {!isAllDay && (
                    <div className={styles.selectedDaysTimes}>
                      {renderTimeSelect('start')}
                      {!isPoint && <span aria-hidden="true">–</span>}
                      {!isPoint && renderTimeSelect('end')}
                      <small>
                        {isPolish
                          ? 'te same godziny każdego dnia'
                          : 'same hours on each day'}
                      </small>
                    </div>
                  )}
                </div>
              );
            }
            return (
              <div className={styles.eventDateTimeRange}>
                {renderRangeCard('start')}
                {!isPoint && renderRangeCard('end')}
              </div>
            );
          }}
          onCancel={onClose}
          onSuccess={async (events) => {
            await saveExpenses(events?.[0]?.groupId);
            onClose();
            onSaved(events);
          }}
        />
      </div>
      {isUploadOpen && photoGroupId && (
        <PhotoUploadDialog
          groupId={photoGroupId}
          onClose={() => setIsUploadOpen(false)}
          onUploaded={(count) =>
            toast(
              isPolish
                ? `Dodano ${count} zdj. — opisz je i zatwierdź w „Do zatwierdzenia”.`
                : `${count} photo(s) added — describe and confirm them in "To approve".`,
              { type: 'success' },
            )
          }
        />
      )}
      {lightboxPhotoIndex !== null && photosQuery.data && (
        <PhotoLightbox
          photos={photosQuery.data}
          startIndex={lightboxPhotoIndex}
          onClose={() => setLightboxPhotoIndex(null)}
        />
      )}
    </>
  );
}
