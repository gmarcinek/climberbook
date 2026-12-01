'use client';

import { useAppContext } from '@app/AppContext';
import PageContainer from '@components/PageContainer/PageContainer';
import { PhotoUploadDialog } from '@components/CarePhotos/PhotoUploadDialog';
import { PhotoWaitingRoom } from '@components/CarePhotos/PhotoWaitingRoom';
import { ExpenseDialog } from '@components/Expenses/ExpenseDialog';
import { useQueryClient } from '@tanstack/react-query';
import { ExpenseIssue, UPCOMING_DAYS, expenseIssues, useApprovals } from '@utils/careApprovals';
import { CARE_PHOTOS_QUERY_KEY, updateCarePhoto } from '@utils/carePhotos';
import {
  CARE_EXPENSES_QUERY_KEY,
  CareExpense,
  formatAmount,
  updateCareExpense,
  usePayerOptions,
} from '@utils/careExpenses';
import dayjs from 'dayjs';
import { BadgeCheck, CheckCircle2, ImagePlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'react-toastify';
import settingsStyles from '../settings/settings.module.scss';
import styles from './approvals.module.scss';

const issueLabel = (issue: ExpenseIssue, isEnglish: boolean) => {
  if (issue === 'alimonyUnconfirmed') {
    return isEnglish ? 'Alimony without confirmation' : 'Alimenty bez potwierdzenia';
  }
  if (issue === 'proofMissing') {
    return isEnglish ? 'Payment not confirmed' : 'Płatność niepotwierdzona';
  }
  return isEnglish ? 'Payer not set' : 'Brak płatnika';
};

// Everything that still needs a decision or a check: photos to describe and
// incomplete expenses. Approving caregivers' changes needs shared accounts first.
export default function ApprovalsPage() {
  const { language } = useAppContext();
  const isEnglish = language === 'en';
  const queryClient = useQueryClient();
  const { photos, expenses, upcoming, count, isLoading } = useApprovals();
  const selfId = usePayerOptions()[0]?.value ?? null;

  // Incoming alimony needs no document: the recipient confirms it arrived.
  const confirmReceived = async (expense: CareExpense) => {
    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...input } = expense;
    try {
      await updateCareExpense(expense.id, { ...input, confirmedAt: new Date().toISOString() });
      await queryClient.invalidateQueries({ queryKey: CARE_EXPENSES_QUERY_KEY });
      toast(isEnglish ? 'Receipt confirmed.' : 'Potwierdzono wpływ alimentów.', { type: 'success' });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), { type: 'error' });
    }
  };
  const [editedExpense, setEditedExpense] = useState<CareExpense | null>(null);
  const [confirmedExpense, setConfirmedExpense] = useState<CareExpense | null>(null);

  // The uploaded photo becomes the payment confirmation; proofs skip the waiting room.
  const attachConfirmation = async (expense: CareExpense, photoId: string) => {
    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...input } = expense;
    try {
      await updateCareExpense(expense.id, { ...input, photoId });
      await updateCarePhoto(photoId, { status: 'confirmed', category: 'PAYMENT_PROOF' });
      await queryClient.invalidateQueries({ queryKey: CARE_EXPENSES_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: CARE_PHOTOS_QUERY_KEY });
      toast(
        isEnglish ? 'Confirmation added.' : 'Dodano potwierdzenie.',
        { type: 'success' },
      );
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : String(cause), { type: 'error' });
    }
  };

  return (
    <PageContainer scrollable isFullWidth>
      <main
        className={styles.page}
        aria-label={isEnglish ? 'To approve' : 'Do zatwierdzenia'}
      >
        <header className={settingsStyles.header}>
          <span className={settingsStyles.eyebrow}>
            {isEnglish ? 'Care calendar' : 'Kalendarz opieki'}
          </span>
          <h1>{isEnglish ? 'To approve' : 'Do zatwierdzenia'}</h1>
          <p>
            {isEnglish
              ? 'Photos to describe and payments still waiting for confirmation.'
              : 'Zdjęcia do opisania i płatności, które czekają na potwierdzenie.'}
          </p>
        </header>
        {!isLoading && count === 0 && (
          <section className={styles.empty}>
            <CheckCircle2 size={30} aria-hidden />
            <strong>{isEnglish ? 'All done' : 'Wszystko załatwione'}</strong>
            <span>
              {isEnglish
                ? 'New photos and expenses that need checking will show up here.'
                : 'Tutaj pojawią się nowe zdjęcia i wydatki wymagające sprawdzenia.'}
            </span>
          </section>
        )}

        {photos.length > 0 && <PhotoWaitingRoom />}

        {expenses.length > 0 && (
          <section className={styles.section} aria-labelledby='approvals-expenses'>
            <header>
              <h2 id='approvals-expenses'>
                {isEnglish ? 'Expenses to verify' : 'Wydatki do weryfikacji'}
                <span className={styles.count}>{expenses.length}</span>
              </h2>
              <p>
                {isEnglish
                  ? 'Fill in the missing details so the settlement is correct.'
                  : 'Uzupełnij brakujące dane, żeby rozliczenie się zgadzało.'}
              </p>
            </header>
            <ul className={styles.expenseList}>
              {expenses.map((expense) => {
                const issues = expenseIssues(expense);
                return (
                  <li key={expense.id} className={styles.expenseItem}>
                    <button
                      type='button'
                      className={styles.expenseMain}
                      onClick={() => setEditedExpense(expense)}
                    >
                      <strong>
                        {expense.name ||
                          (expense.kind === 'alimony'
                            ? isEnglish
                              ? 'Alimony'
                              : 'Alimenty'
                            : isEnglish
                              ? 'Expense'
                              : 'Wydatek')}
                      </strong>
                      <small>
                        {(expense.day ?? expense.date)
                          ? dayjs(expense.day ?? expense.date).locale(language).format('D MMM YYYY')
                          : isEnglish
                            ? 'On an event'
                            : 'Na wydarzeniu'}
                      </small>
                      <span className={styles.issues}>
                        {issues.map((issue) => (
                          <span key={issue}>{issueLabel(issue, isEnglish)}</span>
                        ))}
                      </span>
                    </button>
                    <span className={styles.amount}>
                      {formatAmount(expense.amount, expense.currency, language)}
                    </span>
                    {expense.kind === 'alimony' && selfId && expense.recipient === selfId ? (
                      <button
                        type='button'
                        className={styles.actionButton}
                        onClick={() => void confirmReceived(expense)}
                      >
                        <BadgeCheck size={14} aria-hidden />
                        {isEnglish ? 'Confirm receipt' : 'Potwierdzam wpływ'}
                      </button>
                    ) : (issues.includes('alimonyUnconfirmed') || issues.includes('proofMissing')) && (
                      <button
                        type='button'
                        className={styles.actionButton}
                        onClick={() => setConfirmedExpense(expense)}
                      >
                        <ImagePlus size={14} aria-hidden />
                        {isEnglish ? 'Add confirmation' : 'Dodaj potwierdzenie'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {upcoming.length > 0 && (
          <section className={styles.section} aria-labelledby='approvals-upcoming'>
            <header>
              <h2 id='approvals-upcoming'>
                {isEnglish ? 'Due soon' : 'Wkrótce do zapłaty'}
                <span className={styles.count}>{upcoming.length}</span>
              </h2>
              <p>
                {isEnglish
                  ? `Planned payments in the next ${UPCOMING_DAYS} days. After their day they wait here for a confirmation.`
                  : `Zaplanowane płatności na najbliższe ${UPCOMING_DAYS} dni. Po terminie czekają tu na potwierdzenie.`}
              </p>
            </header>
            <ul className={styles.expenseList}>
              {upcoming.map((expense) => (
                <li key={expense.id} className={styles.expenseItem}>
                  <button
                    type='button'
                    className={styles.expenseMain}
                    onClick={() => setEditedExpense(expense)}
                  >
                    <strong>
                      {expense.name ||
                        (expense.kind === 'alimony'
                          ? isEnglish
                            ? 'Alimony'
                            : 'Alimenty'
                          : isEnglish
                            ? 'Expense'
                            : 'Wydatek')}
                    </strong>
                    <small>
                      {dayjs(expense.day ?? expense.date).locale(language).format('dddd, D MMM')}
                    </small>
                  </button>
                  <span className={styles.amount}>
                    {formatAmount(expense.amount, expense.currency, language)}
                  </span>
                  {expense.kind === 'alimony' && selfId && expense.recipient === selfId ? (
                    <button
                      type='button'
                      className={styles.actionButton}
                      onClick={() => void confirmReceived(expense)}
                    >
                      <BadgeCheck size={14} aria-hidden />
                      {isEnglish ? 'Already received' : 'Już wpłynęły'}
                    </button>
                  ) : (
                  <button
                    type='button'
                    className={styles.actionButton}
                    onClick={() => setConfirmedExpense(expense)}
                  >
                    <ImagePlus size={14} aria-hidden />
                    {isEnglish ? 'Already paid' : 'Już zapłacone'}
                  </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      {editedExpense && (
        <ExpenseDialog expense={editedExpense} onClose={() => setEditedExpense(null)} />
      )}
      {confirmedExpense && (
        <PhotoUploadDialog
          groupId={confirmedExpense.groupId ?? undefined}
          onClose={() => setConfirmedExpense(null)}
          onUploaded={(_count, uploaded) => {
            if (uploaded[0]) void attachConfirmation(confirmedExpense, uploaded[0].id);
          }}
        />
      )}
    </PageContainer>
  );
}
