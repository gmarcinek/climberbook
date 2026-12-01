'use client';

import PageContainer from '@components/PageContainer/PageContainer';
import { useAppContext } from '@app/AppContext';
import { useAppTheme } from '@app/ThemeRoot';
import { CalendarEvent, CalendarEventType } from '@api/db/types';
import { Calendar } from '@components/Calendar/Calendar';
import { dateFormat } from '@components/Calendar/Calendar.helpers';
import { useQueryClient } from '@tanstack/react-query';
import {
  CARE_COLORS_QUERY_KEY,
  CARE_COLOR_GAMUTS,
  CaregiverColors,
  DEFAULT_CARE_GAMUT,
  caregiverThemeColor,
  gamutCareColor,
} from '@utils/caregiverColors';
import { CareAvatarRole, useCareAvatars } from '@utils/useCareAvatars';
import { CAREGIVER_ROLES, PARENT_ROLES } from '@utils/caregiverRoles';
import {
  CareWard,
  WARD_KINDS,
  WARD_KIND_LABELS,
  WardKind,
  formatAge,
  wardAge,
  wardAvatarSubject,
} from '@utils/careWards';
import { resizeAvatar } from '@utils/resizeAvatar';
import { otherParentSubjectId, useOtherParent } from '@utils/useOtherParent';
import dayjs from 'dayjs';
import {
  Baby,
  BookOpen,
  Cake,
  CalendarRange,
  Camera,
  HeartHandshake,
  House,
  LucideIcon,
  Package,
  PawPrint,
  Pencil,
  Plus,
  RotateCcw,
  Stethoscope,
  StickyNote,
  Trash2,
  UserPlus,
  UsersRound,
  X,
} from 'lucide-react';
import { CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import photoStyles from '@components/CarePhotos/carePhotos.module.scss';
import styles from '../settings/settings.module.scss';
import { InviteCaregiverDialog } from './InviteCaregiverDialog';
import peopleStyles from './people.module.scss';

// 1 lekcja, 2–4 lekcje, 5+ (and 12–14) lekcji.
const polishLessons = (count: number) =>
  count === 1
    ? 'lekcja'
    : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14)
      ? 'lekcje'
      : 'lekcji';

const WARD_KIND_ICONS: Record<WardKind, LucideIcon> = {
  child: Baby,
  animal: PawPrint,
  property: House,
  senior: HeartHandshake,
  patient: Stethoscope,
  movable: Package,
};

type PlatformUser = {
  id: string;
  displayName: string;
  email?: string | null;
};

type Caregiver = {
  id?: string;
  subjectId: string;
  name: string;
  role: string;
  linkedUserId?: string | null;
  color?: string | null;
  themeColors?: Record<string, string> | null;
};

type WardDraft = {
  id?: string;
  name: string;
  kind: WardKind;
  note: string;
  birthDate: string;
  birthDateInput: string;
};

const EMPTY_WARD_DRAFT: WardDraft = {
  name: '',
  kind: 'child',
  note: '',
  birthDate: '',
  birthDateInput: '',
};

const parsePolishDate = (value: string) => {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
  if (!match) return '';
  const [, day, month, year] = match;
  const iso = `${year}-${month}-${day}`;
  const parsed = dayjs(iso);
  return parsed.isValid() &&
    parsed.format('YYYY-MM-DD') === iso &&
    iso <= dayjs().format('YYYY-MM-DD')
    ? iso
    : '';
};

const formatBirthDateInput = (value: string, isEnglish: boolean) => {
  if (!value || isEnglish) return value;
  return dayjs(value).format('DD.MM.YYYY');
};

// Mirrors the calendar defaults of each theme (Timepage: teal / dark teal).
const defaultCareColor = (subjectId: string, theme: string, caregiverIndex: number) => {
  if (theme === 'timepage') {
    return subjectId.startsWith('self:') ? '#009ca8' : '#00272a';
  }
  return gamutCareColor(subjectId, caregiverIndex);
};

export default function PeoplePage() {
  const { language, user } = useAppContext();
  const { theme } = useAppTheme();
  const { profile, setProfile } = useOtherParent();
  const isEnglish = language === 'en';
  const otherParentSubject = otherParentSubjectId(profile);
  const hasOtherParent = Boolean(profile.subjectId || profile.name);
  // Platform account picked in the "add caregiver" form.
  const [selectedUserId, setSelectedUserId] = useState('');
  const { avatars, setAvatar, getAvatar } = useCareAvatars(profile.userId);
  const [platformUsers, setPlatformUsers] = useState<PlatformUser[]>([]);
  const [usersError, setUsersError] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isUserListVisible, setIsUserListVisible] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [caregivers, setCaregivers] = useState<Caregiver[]>([]);
  const [isAddingCaregiver, setIsAddingCaregiver] = useState(false);
  const [isInvitingCaregiver, setIsInvitingCaregiver] = useState(false);
  const [newCaregiverName, setNewCaregiverName] = useState('');
  const [newCaregiverRole, setNewCaregiverRole] = useState('rodzina');
  // Pre-generated so the form can preview the default colour and attach the photo.
  const [newCaregiverId, setNewCaregiverId] = useState(() => crypto.randomUUID());
  const [newCaregiverColor, setNewCaregiverColor] = useState<string | null>(null);
  const [newCaregiverPhoto, setNewCaregiverPhoto] = useState<string | null>(null);
  const [caregiverError, setCaregiverError] = useState<string | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [colorDrafts, setColorDrafts] = useState<Record<string, string | null>>(
    {}
  );
  const colorSaveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>(
    {}
  );
  const queryClient = useQueryClient();
  const previewMonth = dayjs().startOf('month');
  // The care colour preview shows a single month.
  const previewColumns = 1;
  const searchContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIsHydrated(true);
    const loadCaregivers = async () => {
      const response = await fetch('/api/alternating-care/caregivers', {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Nie udało się pobrać opiekunów.');
      const data = (await response.json()) as { caregivers: Caregiver[] };
      setCaregivers(data.caregivers);
    };
    void loadCaregivers().catch((error) => {
      setCaregiverError(
        error instanceof Error ? error.message : 'Nie udało się pobrać opiekunów.'
      );
    });
  }, []);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (!searchContainerRef.current?.contains(event.target as Node)) {
        setIsUserListVisible(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, []);

  useEffect(() => {
    const query = userSearch.trim();
    if (query.length < 2) {
      setPlatformUsers([]);
      setUsersError(false);
      setIsSearching(false);
      return;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setIsSearching(true);
      fetch(`/api/alternating-care/entra-users?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          const data = (await response.json()) as {
            users?: PlatformUser[];
            error?: string;
          };
          if (!response.ok) throw new Error(data.error);
          setPlatformUsers(data.users ?? []);
          setUsersError(false);
        })
        .catch((error) => {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          setUsersError(true);
          setPlatformUsers([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsSearching(false);
        });
    }, 300);

    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [userSearch]);

  const availableUsers = useMemo(
    () => platformUsers.filter((platformUser) => platformUser.id !== user.id),
    [platformUsers, user.id]
  );

  const handleAvatarUpload = async (
    role: CareAvatarRole,
    file: File | undefined,
    subjectId?: string
  ) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setAvatarError(isEnglish ? 'Choose an image file.' : 'Wybierz plik obrazu.');
      return;
    }

    let avatarData: string;
    try {
      avatarData = await resizeAvatar(file);
    } catch {
      setAvatarError(
        isEnglish
          ? 'Could not process this image.'
          : 'Nie udało się przetworzyć obrazu.'
      );
      return;
    }

    try {
      await setAvatar(role, avatarData, subjectId);
      setAvatarError(null);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : null;
      setAvatarError(
        message ||
          (isEnglish
            ? 'Could not save this avatar.'
            : 'Nie udało się zapisać avatara.')
      );
    }
  };

  const saveCaregiver = async (caregiver: Caregiver & { theme?: string }) => {
    const response = await fetch('/api/alternating-care/caregivers', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(caregiver),
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      throw new Error(data?.error || 'Nie udało się zapisać opiekuna.');
    }
    const data = (await response.json()) as { caregiver: Caregiver };
    // Replace in place so saving (e.g. a colour) keeps the list order.
    setCaregivers((current) => {
      const isSame = (item: Caregiver) =>
        (Boolean(item.id) && item.id === data.caregiver.id) ||
        item.subjectId === data.caregiver.subjectId;
      const index = current.findIndex(isSame);
      if (index === -1) return [...current, data.caregiver];
      return current
        .map((item, itemIndex) => (itemIndex === index ? data.caregiver : item))
        .filter((item, itemIndex) => itemIndex === index || !isSame(item));
    });
    return data.caregiver;
  };

  const removeCaregiver = async (caregiver: Caregiver) => {
    if (!caregiver.id) return;
    const response = await fetch(
      `/api/alternating-care/caregivers?id=${encodeURIComponent(caregiver.id)}`,
      { method: 'DELETE' }
    );
    if (!response.ok) throw new Error('Nie udało się usunąć opiekuna.');
    setCaregivers((current) =>
      current.filter((item) => item.id !== caregiver.id)
    );
    if (caregiver.subjectId === profile.subjectId) setProfile({ name: '' });
    if (caregiver.subjectId.startsWith('caregiver:')) {
      await setAvatar('other', null, caregiver.subjectId.slice('caregiver:'.length));
    }
  };

  const displayedCaregivers = useMemo<Caregiver[]>(() => {
    const defaults: Caregiver[] = [
      {
        subjectId: `self:${user.id}`,
        name: user.name.trim() || (isEnglish ? 'Me' : 'Ja'),
        role:
          caregivers.find((item) => item.subjectId === `self:${user.id}`)
            ?.role || 'rodzic',
        linkedUserId: user.id,
      },
    ];
    // Legacy other parent (not one of the saved caregivers).
    if (!profile.subjectId && profile.name.trim()) {
      defaults.push({
        subjectId: otherParentSubject,
        name: profile.name,
        role:
          caregivers.find((item) => item.subjectId === otherParentSubject)
            ?.role || 'rodzic',
        linkedUserId: profile.userId || null,
      });
    }
    return [
      ...defaults.map((item) => {
        const saved = caregivers.find(
          (entry) => entry.subjectId === item.subjectId
        );
        if (!saved) return item;
        return item.subjectId === `self:${user.id}`
          ? { ...saved, name: item.name }
          : saved;
      }),
      ...caregivers.filter(
        (item) => !defaults.some((entry) => entry.subjectId === item.subjectId)
      ),
    ];
  }, [
    caregivers,
    isEnglish,
    otherParentSubject,
    profile.name,
    profile.subjectId,
    profile.userId,
    user.id,
    user.name,
  ]);

  const markOtherParent = (caregiver: Caregiver) =>
    setProfile({
      name: caregiver.name,
      userId: caregiver.linkedUserId || undefined,
      subjectId: caregiver.subjectId.startsWith('other:')
        ? undefined
        : caregiver.subjectId,
    });

  const [nameDraft, setNameDraft] = useState<{
    subjectId: string;
    value: string;
  } | null>(null);

  const renameCaregiver = async (caregiver: Caregiver, value: string) => {
    setNameDraft(null);
    const name = value.trim();
    if (!name || name === caregiver.name) return;
    try {
      // Colour is left out so the rename never touches saved colours.
      const saved = await saveCaregiver({
        id: caregiver.id,
        subjectId: caregiver.subjectId,
        name,
        role: caregiver.role,
        linkedUserId: caregiver.linkedUserId,
      });
      if (
        hasOtherParent &&
        caregiver.subjectId === otherParentSubject
      ) {
        markOtherParent(saved);
      }
      await queryClient.invalidateQueries({ queryKey: CARE_COLORS_QUERY_KEY });
    } catch (error) {
      setCaregiverError(
        error instanceof Error ? error.message : 'Nie udało się zmienić nazwy.'
      );
    }
  };

  // Colours are kept per theme; drafts belong to the active theme.
  const careColorOf = (caregiver: Caregiver) =>
    caregiver.subjectId in colorDrafts
      ? colorDrafts[caregiver.subjectId]
      : caregiverThemeColor(caregiver, theme);

  const previewColors = useMemo<CaregiverColors>(
    () => {
      let caregiverIndex = 0;
      return Object.fromEntries(
        displayedCaregivers.flatMap((caregiver) => {
          const index = caregiverIndex;
          if (caregiver.subjectId.startsWith('caregiver:')) caregiverIndex += 1;
          const color =
            careColorOf(caregiver) ??
            (theme === 'timepage' ? null : gamutCareColor(caregiver.subjectId, index));
          return color ? [[caregiver.subjectId, color]] : [];
        })
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [colorDrafts, displayedCaregivers, theme]
  );

  // Sample months: in every month consecutive blocks of days, one per caregiver.
  const previewMonths = useMemo(
    () =>
      Array.from({ length: previewColumns }, (_, index) =>
        previewMonth.add(index, 'month')
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previewColumns, previewMonth.format(dateFormat)]
  );
  const previewEvents = useMemo<CalendarEvent[]>(() => {
    if (!displayedCaregivers.length) return [];
    return previewMonths.flatMap((month) => {
      const daysInMonth = month.daysInMonth();
      const blockSize = Math.ceil(daysInMonth / displayedCaregivers.length);
      return Array.from({ length: daysInMonth }, (_, index) => {
        const caregiver =
          displayedCaregivers[Math.floor(index / blockSize)] ??
          displayedCaregivers[displayedCaregivers.length - 1];
        const date = month.add(index, 'day').format(dateFormat);
        return {
          id: `sample-${date}`,
          groupId: `CARE:${caregiver.subjectId}`,
          date,
          type: CalendarEventType.Alternating,
          issuer: caregiver.subjectId,
          creationTime: 0,
          name: caregiver.subjectId,
          description: '',
        };
      });
    });
  }, [displayedCaregivers, previewMonths]);

  // `null` resets the caregiver to the default colour.
  const changeCareColor = (caregiver: Caregiver, color: string | null) => {
    setColorDrafts((current) => ({ ...current, [caregiver.subjectId]: color }));
    clearTimeout(colorSaveTimers.current[caregiver.subjectId]);
    colorSaveTimers.current[caregiver.subjectId] = setTimeout(() => {
      void saveCaregiver({ ...caregiver, color, theme })
        .then(() => {
          setColorDrafts((current) => {
            const next = { ...current };
            delete next[caregiver.subjectId];
            return next;
          });
          return queryClient.invalidateQueries({
            queryKey: CARE_COLORS_QUERY_KEY,
          });
        })
        .catch((error) =>
          setCaregiverError(
            error instanceof Error ? error.message : 'Nie udało się zapisać koloru.'
          )
        );
    }, 400);
  };

  // Position of an extra (`caregiver:`) caregiver; it picks its default colour from the gamut.
  const extraCaregivers = displayedCaregivers.filter((item) =>
    item.subjectId.startsWith('caregiver:')
  );
  const caregiverIndexOf = (subjectId: string) => {
    const index = extraCaregivers.findIndex((item) => item.subjectId === subjectId);
    return index < 0 ? extraCaregivers.length : index;
  };

  // The default gamut in a non-Timepage theme is applied by resetting to the defaults.
  const applyGamut = (colors: readonly string[]) => {
    const isDefault = colors === DEFAULT_CARE_GAMUT && theme !== 'timepage';
    displayedCaregivers.forEach((caregiver) => {
      changeCareColor(
        caregiver,
        isDefault
          ? null
          : gamutCareColor(caregiver.subjectId, caregiverIndexOf(caregiver.subjectId), colors)
      );
    });
  };

  const [wards, setWards] = useState<CareWard[]>([]);
  const [wardDraft, setWardDraft] = useState<WardDraft | null>(null);
  const [wardError, setWardError] = useState<string | null>(null);
  const [isSavingWard, setIsSavingWard] = useState(false);
  const wardKindLabel = (kind: WardKind) =>
    WARD_KIND_LABELS[kind][isEnglish ? 'en' : 'pl'];

  useEffect(() => {
    const loadWards = async () => {
      const response = await fetch('/api/alternating-care/wards', {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Nie udało się pobrać podopiecznych.');
      const data = (await response.json()) as { wards: CareWard[] };
      setWards(data.wards);
    };
    void loadWards().catch((error) =>
      setWardError(
        error instanceof Error
          ? error.message
          : 'Nie udało się pobrać podopiecznych.'
      )
    );
  }, []);

  const saveWard = async (draft: WardDraft) => {
    if (
      draft.kind === 'child' &&
      draft.birthDateInput &&
      !draft.birthDate
    ) {
      setWardError(
        isEnglish
          ? 'Enter a valid date in YYYY-MM-DD format.'
          : 'Wpisz poprawną datę w formacie DD.MM.RRRR.'
      );
      return;
    }
    setIsSavingWard(true);
    try {
      const response = await fetch('/api/alternating-care/wards', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: draft.id,
          name: draft.name,
          kind: draft.kind,
          note: draft.note,
          birthDate:
            draft.kind === 'child' && draft.birthDate ? draft.birthDate : null,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ward?: CareWard; error?: string }
        | null;
      if (!response.ok || !data?.ward) {
        throw new Error(data?.error || 'Nie udało się zapisać podopiecznego.');
      }
      const saved = data.ward;
      setWards((current) =>
        current.some((item) => item.id === saved.id)
          ? current.map((item) => (item.id === saved.id ? saved : item))
          : [...current, saved]
      );
      setWardDraft(null);
      setWardError(null);
    } catch (error) {
      setWardError(
        error instanceof Error
          ? error.message
          : 'Nie udało się zapisać podopiecznego.'
      );
    } finally {
      setIsSavingWard(false);
    }
  };

  const removeWard = async (ward: CareWard) => {
    if (!ward.id) return;
    const confirmed = window.confirm(
      isEnglish
        ? `Remove ${ward.name}?`
        : `Usunąć podopiecznego „${ward.name}”?`
    );
    if (!confirmed) return;
    const response = await fetch(
      `/api/alternating-care/wards?id=${encodeURIComponent(ward.id)}`,
      { method: 'DELETE' }
    );
    if (!response.ok) {
      setWardError('Nie udało się usunąć podopiecznego.');
      return;
    }
    setWards((current) => current.filter((item) => item.id !== ward.id));
    if (wardDraft?.id === ward.id) setWardDraft(null);
    setWardError(null);
  };

  const draftAge = wardAge(wardDraft?.birthDate);
  const wardForm = wardDraft && (
    <form
      className={peopleStyles.wardForm}
      onSubmit={(event) => {
        event.preventDefault();
        if (wardDraft.name.trim()) void saveWard(wardDraft);
      }}
    >
      <fieldset className={peopleStyles.kindGrid}>
        <legend>{isEnglish ? 'Type' : 'Rodzaj'}</legend>
        {WARD_KINDS.map((kind) => {
          const Icon = WARD_KIND_ICONS[kind];
          return (
            <button
              key={kind}
              type='button'
              className={peopleStyles.kindOption}
              aria-pressed={wardDraft.kind === kind}
              onClick={() => setWardDraft({ ...wardDraft, kind })}
            >
              <Icon size={20} aria-hidden />
              {wardKindLabel(kind)}
            </button>
          );
        })}
      </fieldset>
      <label className={styles.field}>
        <span>{isEnglish ? 'Name' : 'Nazwa / imię'}</span>
        <input
          value={wardDraft.name}
          maxLength={120}
          autoFocus
          onChange={(event) =>
            setWardDraft({ ...wardDraft, name: event.target.value })
          }
          placeholder={
            isEnglish ? 'e.g. Zosia, Burek, Summer house' : 'np. Zosia, Burek, Działka'
          }
        />
      </label>
      {wardDraft.kind === 'child' && (
        <label className={styles.field}>
          <span>
            {isEnglish ? 'Date of birth (age)' : 'Data urodzenia (wiek)'}
            {draftAge !== null && ` ? ${formatAge(draftAge, isEnglish)}`}
          </span>
          <input
            type={isEnglish ? 'date' : 'text'}
            value={
              isEnglish ? wardDraft.birthDate : wardDraft.birthDateInput
            }
            max={isEnglish ? dayjs().format('YYYY-MM-DD') : undefined}
            inputMode={isEnglish ? undefined : 'numeric'}
            placeholder={isEnglish ? undefined : 'DD.MM.RRRR'}
            maxLength={isEnglish ? undefined : 10}
            onChange={(event) => {
              const birthDateInput = event.target.value;
              setWardDraft({
                ...wardDraft,
                birthDateInput,
                birthDate: isEnglish
                  ? birthDateInput
                  : parsePolishDate(birthDateInput),
              });
            }}
          />
        </label>
      )}
      <label className={styles.field}>
        <span>{isEnglish ? 'Note (optional)' : 'Opis (opcjonalnie)'}</span>
        <input
          value={wardDraft.note}
          maxLength={500}
          onChange={(event) =>
            setWardDraft({ ...wardDraft, note: event.target.value })
          }
          placeholder={
            isEnglish
              ? 'e.g. age, address, registration number'
              : 'np. wiek, adres, numer rejestracyjny'
          }
        />
      </label>
      <div className={peopleStyles.wardFormActions}>
        <button
          type='button'
          className={styles.secondaryActionButton}
          onClick={() => setWardDraft(null)}
        >
          {isEnglish ? 'Cancel' : 'Anuluj'}
        </button>
        <button
          type='submit'
          className={styles.actionButton}
          disabled={!wardDraft.name.trim() || isSavingWard}
        >
          {wardDraft.id
            ? isEnglish
              ? 'Save changes'
              : 'Zapisz zmiany'
            : isEnglish
              ? 'Add ward'
              : 'Dodaj podopiecznego'}
        </button>
      </div>
    </form>
  );

  return (
    <PageContainer scrollable isFullWidth>
      <main className={styles.page}>
        <header className={`${styles.header} ${styles.fullRow}`}>
          <span className={styles.eyebrow}>
            {isEnglish ? 'Care calendar' : 'Kalendarz opieki'}
          </span>
          <h1>{isEnglish ? 'Wards & caregivers' : 'Podopieczni i opiekunowie'}</h1>
          <p>
            {isEnglish
              ? 'Everyone or everything that is cared for, and the people who provide care.'
              : 'Wszyscy i wszystko, czym się opiekujecie, oraz osoby sprawujące opiekę.'}
          </p>
        </header>

        <section className={`${styles.card} ${styles.fullRow}`}>
          <div className={styles.cardHeader}>
            <span className={styles.icon}>
              <UsersRound size={20} aria-hidden />
            </span>
            <div>
              <h2>{isEnglish ? 'Wards' : 'Podopieczni'}</h2>
              <p>
                {isEnglish
                  ? 'A ward can be a child, an animal, a property, a senior, a patient or a movable item.'
                  : 'Podopiecznym może być dziecko, zwierzę, nieruchomość, osoba starsza, pacjent lub ruchomość.'}
              </p>
            </div>
            {!wardDraft && (
              <button
                type='button'
                className={`${styles.secondaryActionButton} ${peopleStyles.headerAction}`}
                onClick={() => setWardDraft(EMPTY_WARD_DRAFT)}
              >
                <Plus size={15} aria-hidden />
                {isEnglish ? 'Add ward' : 'Dodaj podopiecznego'}
              </button>
            )}
          </div>

          {wards.length > 0 ? (
            <div className={peopleStyles.wardGrid}>
              {wards.map((ward) => {
                const Icon = WARD_KIND_ICONS[ward.kind] ?? Package;
                const avatarSubject = ward.id
                  ? wardAvatarSubject(ward.id)
                  : undefined;
                const avatar = avatarSubject
                  ? getAvatar('other', avatarSubject)
                  : null;
                return (
                  <article className={peopleStyles.wardCard} key={ward.id}>
                    <div className={peopleStyles.wardHero}>
                      <span className={peopleStyles.wardAvatar}>
                        {avatar ? (
                          <img src={avatar} alt='' />
                        ) : (
                          <Icon size={46} aria-hidden />
                        )}
                      </span>
                      <label className={peopleStyles.wardPhotoButton}>
                        <Camera size={14} aria-hidden />
                        {isEnglish ? 'Photo' : 'Zdjęcie'}
                        <input
                          type='file'
                          accept='image/*'
                          onChange={(event) => {
                            void handleAvatarUpload(
                              'other',
                              event.target.files?.[0],
                              avatarSubject
                            );
                            event.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                    <div className={peopleStyles.wardBody}>
                      <span className={peopleStyles.wardKind}>
                        <Icon size={13} aria-hidden />
                        {wardKindLabel(ward.kind)}
                      </span>
                      <h3 className={peopleStyles.wardName}>{ward.name}</h3>
                      <dl className={peopleStyles.wardFacts}>
                        {ward.kind === 'child' && (
                          <div>
                            <dt>
                              <Cake size={14} aria-hidden />
                              {isEnglish ? 'Age' : 'Wiek'}
                            </dt>
                            <dd>
                              {ward.birthDate && wardAge(ward.birthDate) !== null
                                ? `${formatAge(wardAge(ward.birthDate)!, isEnglish)} · ${
                                    isEnglish ? 'born' : 'ur.'
                                  } ${dayjs(ward.birthDate).locale(language).format('D MMMM YYYY')}`
                                : isEnglish
                                  ? 'Birth date not set'
                                  : 'Brak daty urodzenia'}
                            </dd>
                          </div>
                        )}
                        <div>
                          <dt>
                            <CalendarRange size={14} aria-hidden />
                            {isEnglish ? 'Care' : 'Opieka'}
                          </dt>
                          <dd>
                            {ward.careStart && ward.careEnd
                              ? `${dayjs(ward.careStart).locale(language).format('D MMM YYYY')} – ${dayjs(
                                  ward.careEnd,
                                )
                                  .locale(language)
                                  .format('D MMM YYYY')}`
                              : isEnglish
                                ? 'No care planned yet'
                                : 'Opieka jeszcze nie zaplanowana'}
                          </dd>
                        </div>
                        {(ward.lessonPlan?.lessons.length ?? 0) > 0 && (
                          <div>
                            <dt>
                              <BookOpen size={14} aria-hidden />
                              {isEnglish ? 'Lessons' : 'Plan lekcji'}
                            </dt>
                            <dd>
                              {isEnglish
                                ? `${ward.lessonPlan!.lessons.length} lessons a week`
                                : `${ward.lessonPlan!.lessons.length} ${polishLessons(
                                    ward.lessonPlan!.lessons.length,
                                  )} w tygodniu`}
                            </dd>
                          </div>
                        )}
                        {ward.note && (
                          <div>
                            <dt>
                              <StickyNote size={14} aria-hidden />
                              {isEnglish ? 'Note' : 'Notatka'}
                            </dt>
                            <dd>{ward.note}</dd>
                          </div>
                        )}
                      </dl>
                    </div>
                    <footer className={peopleStyles.wardActions}>
                      <button
                        type='button'
                        className={peopleStyles.wardEditButton}
                        onClick={() =>
                          setWardDraft({
                            id: ward.id,
                            name: ward.name,
                            kind: ward.kind,
                            note: ward.note ?? '',
                            birthDate: ward.birthDate ?? '',
                            birthDateInput: formatBirthDateInput(
                              ward.birthDate ?? '',
                              isEnglish
                            ),
                          })
                        }
                      >
                        <Pencil size={15} aria-hidden />
                        {isEnglish ? 'Edit' : 'Edytuj'}
                      </button>
                      <button
                        type='button'
                        className={peopleStyles.iconButton}
                        aria-label={isEnglish ? 'Remove' : 'Usuń'}
                        title={isEnglish ? 'Remove' : 'Usuń'}
                        onClick={() => void removeWard(ward)}
                      >
                        <Trash2 size={15} aria-hidden />
                      </button>
                    </footer>
                  </article>
                );
              })}
            </div>
          ) : (
            !wardDraft && (
              <p className={peopleStyles.emptyWards}>
                {isEnglish
                  ? 'No wards yet.'
                  : 'Nie dodano jeszcze żadnego podopiecznego.'}
              </p>
            )
          )}

          {wardDraft && wardForm}
          {wardError && (
            <p className={styles.avatarError} role='alert'>
              {wardError}
            </p>
          )}
        </section>

        <section className={`${styles.card} ${styles.fullRow}`}>
          <div className={styles.cardHeader}>
            <span className={styles.icon}>
              <Camera size={20} aria-hidden />
            </span>
            <div>
              <h2>{isEnglish ? 'Caregivers' : 'Opiekunowie'}</h2>
              <p>
                {isEnglish
                  ? 'Manage the people who provide care, their roles and avatars. A caregiver with the role dad or mum automatically becomes the other parent — the main additional user (platform account or virtual user).'
                  : 'Zarządzaj osobami sprawującymi opiekę, ich rolami i avatarami. Osoba z rolą tata lub mama automatycznie zostaje drugim rodzicem — głównym dodatkowym użytkownikiem (konto z platformy lub użytkownik wirtualny).'}
              </p>
            </div>
            <div className={peopleStyles.headerActions}>
              <button
                type='button'
                className={`${styles.secondaryActionButton} ${peopleStyles.headerAction}`}
                onClick={() => setIsInvitingCaregiver(true)}
              >
                <UserPlus size={15} aria-hidden />
                {isEnglish ? 'Invite caregiver' : 'Zaproś opiekuna'}
              </button>
              <button
                type='button'
                className={`${styles.secondaryActionButton} ${peopleStyles.headerAction}`}
                onClick={() => {
                  setCaregiverError(null);
                  setIsAddingCaregiver(true);
                }}
              >
                <Plus size={15} aria-hidden />
                {isEnglish ? 'Add caregiver' : 'Dodaj opiekuna'}
              </button>
            </div>
          </div>

          <div className={`${styles.caregiversLayout} ${peopleStyles.personLayout}`}>
          <div className={styles.caregiversColumn}>
          <div
            className={peopleStyles.gamutPicker}
            role='group'
            aria-label={isEnglish ? 'Colour gamut' : 'Gama kolorów'}
          >
            <span>{isEnglish ? 'Colour gamut' : 'Gama kolorów'}</span>
            {CARE_COLOR_GAMUTS.map((gamut) => {
              const isActive =
                displayedCaregivers.length > 0 &&
                displayedCaregivers.every((caregiver) => {
                  const index = caregiverIndexOf(caregiver.subjectId);
                  const current =
                    careColorOf(caregiver) ?? defaultCareColor(caregiver.subjectId, theme, index);
                  return (
                    current.toLowerCase() ===
                    gamutCareColor(caregiver.subjectId, index, gamut.colors).toLowerCase()
                  );
                });
              return (
              <button
                key={gamut.id}
                type='button'
                aria-pressed={isActive}
                onClick={() => applyGamut(gamut.colors)}
                title={
                  isEnglish
                    ? 'You, the other parent, then further caregivers'
                    : 'Ty, drugi rodzic, potem kolejni opiekunowie'
                }
              >
                <span className={peopleStyles.gamutSwatches} aria-hidden>
                  {gamut.colors.map((color) => (
                    <i key={color} style={{ background: color }} />
                  ))}
                </span>
                {gamut.label}
                {gamut.colors === DEFAULT_CARE_GAMUT && (
                  <small>{isEnglish ? 'default' : 'domyślna'}</small>
                )}
              </button>
              );
            })}
          </div>
          <div className={`${styles.avatarGrid} ${peopleStyles.personGrid}`}>
            {(isHydrated ? displayedCaregivers : []).map((caregiver) => {
              const avatarRole: CareAvatarRole =
                caregiver.subjectId === `self:${user.id}` ? 'mine' : 'other';
              const avatarSubjectId =
                caregiver.subjectId.startsWith('other:')
                  ? caregiver.subjectId.slice('other:'.length)
                  : caregiver.subjectId.startsWith('caregiver:')
                    ? caregiver.subjectId.slice('caregiver:'.length)
                    : undefined;
              // A `self:` row of another account (stale data) is removable and has no avatar of its own.
              const isForeignSelf =
                caregiver.subjectId.startsWith('self:') && avatarRole !== 'mine';
              const isRemovableCaregiver =
                caregiver.subjectId.startsWith('caregiver:') ||
                (isForeignSelf && Boolean(caregiver.id));
              const avatar =
                avatarRole === 'mine'
                  ? avatars.mine
                  : isForeignSelf
                    ? null
                    : getAvatar('other', avatarSubjectId);
              const isOtherParent =
                hasOtherParent && caregiver.subjectId === otherParentSubject;
              const careColor =
                careColorOf(caregiver) ??
                defaultCareColor(caregiver.subjectId, theme, caregiverIndexOf(caregiver.subjectId));
              const removePhotoLabel = isEnglish ? 'Remove photo' : 'Usuń zdjęcie';
              const removeCaregiverLabel = isEnglish
                ? `Remove caregiver ${caregiver.name}`
                : `Usuń opiekuna: ${caregiver.name}`;
              return (
              <article
                className={`${styles.caregiverCard} ${peopleStyles.personCard}`}
                key={caregiver.subjectId}
                style={{ '--hero-color': careColor } as CSSProperties}
              >
                <header className={`${styles.caregiverHead} ${peopleStyles.personHero}`}>
                  <div className={styles.caregiverAvatarWrap}>
                  <label
                    className={`${styles.caregiverAvatar} ${peopleStyles.personAvatar}`}
                    title={isEnglish ? 'Change photo' : 'Zmień zdjęcie'}
                  >
                    {avatar ? (
                      <img src={avatar} alt='' />
                    ) : (
                      <span className={styles.caregiverInitial}>
                        {caregiver.name.trim().charAt(0).toUpperCase() || '?'}
                      </span>
                    )}
                    <span className={styles.caregiverAvatarBadge} aria-hidden>
                      <Camera size={13} />
                    </span>
                    <input
                      type='file'
                      accept='image/*'
                      aria-label={
                        isEnglish
                          ? `Change photo: ${caregiver.name}`
                          : `Zmień zdjęcie: ${caregiver.name}`
                      }
                      onChange={(event) => {
                        void handleAvatarUpload(
                          avatarRole,
                          event.target.files?.[0],
                          avatarSubjectId
                        );
                        event.target.value = '';
                      }}
                    />
                  </label>
                  {avatar && (
                    <button
                      type='button'
                      className={styles.caregiverPhotoRemove}
                      aria-label={removePhotoLabel}
                      title={removePhotoLabel}
                      onClick={() =>
                        void setAvatar(avatarRole, null, avatarSubjectId)
                          .then(() => setAvatarError(null))
                          .catch(() =>
                            setAvatarError(
                              isEnglish
                                ? 'Could not remove this photo.'
                                : 'Nie udało się usunąć zdjęcia.'
                            )
                          )
                      }
                    >
                      <X size={12} aria-hidden />
                    </button>
                  )}
                  </div>
                  <div className={`${styles.caregiverIdentity} ${peopleStyles.personIdentity}`}>
                    {nameDraft?.subjectId === caregiver.subjectId ? (
                      <input
                        className={peopleStyles.caregiverNameInput}
                        value={nameDraft.value}
                        maxLength={120}
                        autoFocus
                        aria-label={isEnglish ? 'Name' : 'Nazwa'}
                        onChange={(event) =>
                          setNameDraft({
                            subjectId: caregiver.subjectId,
                            value: event.target.value,
                          })
                        }
                        onBlur={(event) =>
                          void renameCaregiver(caregiver, event.target.value)
                        }
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                          if (event.key === 'Escape') setNameDraft(null);
                        }}
                      />
                    ) : (
                      <span className={peopleStyles.caregiverName}>
                        <strong>{caregiver.name}</strong>
                        <button
                          type='button'
                          className={peopleStyles.caregiverNameEdit}
                          aria-label={
                            isEnglish
                              ? `Rename ${caregiver.name}`
                              : `Zmień nazwę: ${caregiver.name}`
                          }
                          title={isEnglish ? 'Rename' : 'Zmień nazwę'}
                          onClick={() =>
                            setNameDraft({
                              subjectId: caregiver.subjectId,
                              value: caregiver.name,
                            })
                          }
                        >
                          <Pencil size={13} aria-hidden />
                        </button>
                      </span>
                    )}
                    <small>
                      {caregiver.subjectId === `self:${user.id}`
                        ? isEnglish
                          ? 'Your account'
                          : 'Twoje konto'
                        : caregiver.linkedUserId
                          ? isEnglish
                            ? 'Platform account'
                            : 'Konto z platformy'
                          : isEnglish
                            ? 'Virtual user'
                            : 'Użytkownik wirtualny'}
                    </small>
                  </div>
                  {isRemovableCaregiver && (
                    <button
                      type='button'
                      className={`${styles.caregiverRemove} ${peopleStyles.personRemove}`}
                      aria-label={removeCaregiverLabel}
                      title={isEnglish ? 'Remove caregiver' : 'Usuń opiekuna'}
                      onClick={() => {
                        const question = isEnglish
                          ? `Remove ${caregiver.name} from caregivers?`
                          : `Usunąć ${caregiver.name} z opiekunów?`;
                        if (!window.confirm(question)) return;
                        void removeCaregiver(caregiver)
                          .then(() => setCaregiverError(null))
                          .catch((error) =>
                            setCaregiverError(
                              error instanceof Error
                                ? error.message
                                : 'Nie udało się usunąć opiekuna.'
                            )
                          );
                      }}
                    >
                      <Trash2 size={16} aria-hidden />
                    </button>
                  )}
                </header>

                <div className={`${styles.caregiverControls} ${peopleStyles.personControls}`}>
                  <label className={styles.caregiverField}>
                    <span>{isEnglish ? 'Role' : 'Rola'}</span>
                    <select
                      aria-label={
                        isEnglish ? `Role for ${caregiver.name}` : `Rola: ${caregiver.name}`
                      }
                      value={caregiver.role}
                      onChange={(event) => {
                        const next = { ...caregiver, role: event.target.value };
                        setCaregivers((current) =>
                          current.map((item) =>
                            item.subjectId === next.subjectId ? next : item
                          )
                        );
                        // The other parent follows the parent roles (tata/mama…).
                        if (caregiver.subjectId !== `self:${user.id}`) {
                          if (PARENT_ROLES.includes(next.role)) {
                            markOtherParent(next);
                          } else if (isOtherParent) {
                            const replacement = displayedCaregivers.find(
                              (item) =>
                                item.subjectId !== caregiver.subjectId &&
                                item.subjectId !== `self:${user.id}` &&
                                PARENT_ROLES.includes(item.role)
                            );
                            if (replacement) markOtherParent(replacement);
                            else setProfile({ name: '' });
                          }
                        }
                        void saveCaregiver(next).catch((error) =>
                          setCaregiverError(
                            error instanceof Error
                              ? error.message
                              : 'Nie udało się zapisać roli.'
                          )
                        );
                      }}
                    >
                      {CAREGIVER_ROLES.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className={styles.caregiverField}>
                    <span>{isEnglish ? 'Care day colour' : 'Kolor dni opieki'}</span>
                    <div className={styles.colorControl}>
                      <label className={styles.colorSwatch} style={{ background: careColor }}>
                        <input
                          type='color'
                          aria-label={
                            isEnglish
                              ? `Day colour for ${caregiver.name}`
                              : `Kolor dni: ${caregiver.name}`
                          }
                          value={careColor}
                          onChange={(event) =>
                            changeCareColor(caregiver, event.target.value)
                          }
                        />
                      </label>
                      <code>{careColor}</code>
                      {careColorOf(caregiver) && (
                        <button
                          type='button'
                          className={styles.colorReset}
                          onClick={() => changeCareColor(caregiver, null)}
                          aria-label={isEnglish ? 'Reset to default' : 'Przywróć domyślny'}
                          title={isEnglish ? 'Reset to default' : 'Przywróć domyślny'}
                        >
                          <RotateCcw size={14} aria-hidden />
                        </button>
                      )}
                    </div>
                  </div>

                  {isOtherParent && (
                    <span className={styles.otherParentBadge}>
                      {isEnglish ? '★ Other parent' : '★ Drugi rodzic'}
                    </span>
                  )}
                </div>
              </article>
            );})}
          </div>
          {isAddingCaregiver && createPortal(
            <div
              className={photoStyles.backdrop}
              role='presentation'
              onMouseDown={() => setIsAddingCaregiver(false)}
            >
            <section
              className={photoStyles.dialog}
              role='dialog'
              aria-modal='true'
              aria-labelledby='add-caregiver-title'
              onMouseDown={(event) => event.stopPropagation()}
            >
              <header className={photoStyles.dialogHeader}>
                <span className={photoStyles.dialogIcon}>
                  <Plus size={20} aria-hidden />
                </span>
                <div>
                  <small>{isEnglish ? 'Caregivers' : 'Opiekunowie'}</small>
                  <h3 id='add-caregiver-title'>
                    {isEnglish ? 'Add a caregiver' : 'Dodaj opiekuna'}
                  </h3>
                </div>
                <button
                  type='button'
                  onClick={() => setIsAddingCaregiver(false)}
                  aria-label={isEnglish ? 'Close' : 'Zamknij'}
                >
                  <X size={18} aria-hidden />
                </button>
              </header>
            <div className={peopleStyles.addForm}>
              <div className={peopleStyles.addFormLook}>
                <div className={styles.caregiverAvatarWrap}>
                  <label
                    className={`${styles.caregiverAvatar} ${peopleStyles.addFormAvatar}`}
                    title={isEnglish ? 'Add photo' : 'Dodaj zdjęcie'}
                  >
                    {newCaregiverPhoto ? (
                      <img src={newCaregiverPhoto} alt='' />
                    ) : (
                      <span className={styles.caregiverInitial}>
                        {newCaregiverName.trim().charAt(0).toUpperCase() || '?'}
                      </span>
                    )}
                    <span className={styles.caregiverAvatarBadge} aria-hidden>
                      <Camera size={13} />
                    </span>
                    <input
                      type='file'
                      accept='image/*'
                      aria-label={isEnglish ? 'Photo' : 'Zdjęcie'}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (!file) return;
                        if (!file.type.startsWith('image/')) {
                          setCaregiverError(
                            isEnglish ? 'Choose an image file.' : 'Wybierz plik obrazu.'
                          );
                          return;
                        }
                        void resizeAvatar(file)
                          .then((data) => {
                            setNewCaregiverPhoto(data);
                            setCaregiverError(null);
                          })
                          .catch(() =>
                            setCaregiverError(
                              isEnglish
                                ? 'Could not process this image.'
                                : 'Nie udało się przetworzyć obrazu.'
                            )
                          );
                      }}
                    />
                  </label>
                  {newCaregiverPhoto && (
                    <button
                      type='button'
                      className={styles.caregiverPhotoRemove}
                      aria-label={isEnglish ? 'Remove photo' : 'Usuń zdjęcie'}
                      title={isEnglish ? 'Remove photo' : 'Usuń zdjęcie'}
                      onClick={() => setNewCaregiverPhoto(null)}
                    >
                      <X size={12} aria-hidden />
                    </button>
                  )}
                </div>
                <div className={styles.caregiverField}>
                  <span>{isEnglish ? 'Care day colour' : 'Kolor dni opieki'}</span>
                  {(() => {
                    const color =
                      newCaregiverColor ??
                      defaultCareColor(
                        `caregiver:${newCaregiverId}`,
                        theme,
                        extraCaregivers.length
                      );
                    return (
                      <div className={styles.colorControl}>
                        <label className={styles.colorSwatch} style={{ background: color }}>
                          <input
                            type='color'
                            aria-label={isEnglish ? 'Day colour' : 'Kolor dni'}
                            value={color}
                            onChange={(event) => setNewCaregiverColor(event.target.value)}
                          />
                        </label>
                        <code>{color}</code>
                        {newCaregiverColor && (
                          <button
                            type='button'
                            className={styles.colorReset}
                            onClick={() => setNewCaregiverColor(null)}
                            aria-label={isEnglish ? 'Reset to default' : 'Przywróć domyślny'}
                            title={isEnglish ? 'Reset to default' : 'Przywróć domyślny'}
                          >
                            <RotateCcw size={14} aria-hidden />
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
              <label className={styles.field}>
                <span>{isEnglish ? 'Name' : 'Imię i nazwisko'}</span>
                <input
                  value={newCaregiverName}
                  onChange={(event) => {
                    setNewCaregiverName(event.target.value);
                    setSelectedUserId('');
                  }}
                  placeholder={isEnglish ? 'e.g. Anna Kowalska' : 'np. Anna Kowalska'}
                />
              </label>
              <div className={styles.searchField} ref={searchContainerRef}>
                <label className={styles.field}>
                  <span>
                    {isEnglish
                      ? 'Platform account (optional)'
                      : 'Konto z platformy (opcjonalnie)'}
                  </span>
                  <input
                    type='search'
                    value={userSearch}
                    autoComplete='off'
                    placeholder={isEnglish ? 'Search name or e-mail…' : 'Szukaj po imieniu lub e-mailu…'}
                    aria-controls='entra-user-results'
                    aria-expanded={isUserListVisible}
                    onFocus={() => setIsUserListVisible(true)}
                    onChange={(event) => {
                      setUserSearch(event.target.value);
                      setSelectedUserId('');
                      setIsUserListVisible(true);
                    }}
                  />
                </label>

                {isUserListVisible && userSearch.trim().length >= 2 && (
                  <div
                    id='entra-user-results'
                    className={`${styles.searchResults} ${peopleStyles.addFormResults}`}
                    role='listbox'
                  >
                    {isSearching && (
                      <span className={styles.searchMessage}>
                        {isEnglish ? 'Searching…' : 'Wyszukiwanie…'}
                      </span>
                    )}
                    {!isSearching && usersError && (
                      <span className={styles.searchMessage}>
                        {isEnglish
                          ? 'Platform search is unavailable. You can still add a virtual user by name.'
                          : 'Wyszukiwanie jest niedostępne. Możesz dodać użytkownika wirtualnego po imieniu.'}
                      </span>
                    )}
                    {!isSearching &&
                      !usersError &&
                      availableUsers.length === 0 && (
                        <span className={styles.searchMessage}>
                          {isEnglish ? 'No matching accounts' : 'Brak pasujących kont'}
                        </span>
                      )}
                    {!isSearching &&
                      availableUsers.map((platformUser) => (
                        <button
                          key={platformUser.id}
                          type='button'
                          role='option'
                          aria-selected={platformUser.id === selectedUserId}
                          className={styles.searchResult}
                          onClick={() => {
                            setSelectedUserId(platformUser.id);
                            setNewCaregiverName(platformUser.displayName);
                            setUserSearch(platformUser.displayName);
                            setIsUserListVisible(false);
                          }}
                        >
                          <strong>{platformUser.displayName}</strong>
                          {platformUser.email && <small>{platformUser.email}</small>}
                        </button>
                      ))}
                  </div>
                )}
              </div>
              <label className={styles.field}>
                <span>{isEnglish ? 'Role' : 'Rola'}</span>
                <select
                  value={newCaregiverRole}
                  onChange={(event) => setNewCaregiverRole(event.target.value)}
                >
                  {CAREGIVER_ROLES.map((role) => (
                    <option key={role} value={role}>{role}</option>
                  ))}
                </select>
              </label>
              {caregiverError && (
                <p className={styles.avatarError} role='alert'>{caregiverError}</p>
              )}
            </div>
            <footer className={peopleStyles.addFormFooter}>
              <button
                type='button'
                className={styles.secondaryActionButton}
                onClick={() => setIsAddingCaregiver(false)}
              >
                {isEnglish ? 'Cancel' : 'Anuluj'}
              </button>
              <button
                type='button'
                className={styles.actionButton}
                disabled={!newCaregiverName.trim()}
                onClick={() => {
                  const subjectId = `caregiver:${newCaregiverId}`;
                  void saveCaregiver({
                    subjectId,
                    name: newCaregiverName,
                    role: newCaregiverRole,
                    linkedUserId: selectedUserId || null,
                    ...(newCaregiverColor
                      ? { color: newCaregiverColor, theme }
                      : {}),
                  })
                    .then(async (saved) => {
                      if (PARENT_ROLES.includes(saved.role)) markOtherParent(saved);
                      if (newCaregiverColor) {
                        void queryClient.invalidateQueries({
                          queryKey: CARE_COLORS_QUERY_KEY,
                        });
                      }
                      if (newCaregiverPhoto) {
                        await setAvatar('other', newCaregiverPhoto, newCaregiverId);
                      }
                      setNewCaregiverName('');
                      setNewCaregiverRole('rodzina');
                      setNewCaregiverId(crypto.randomUUID());
                      setNewCaregiverColor(null);
                      setNewCaregiverPhoto(null);
                      setSelectedUserId('');
                      setUserSearch('');
                      setIsAddingCaregiver(false);
                      setCaregiverError(null);
                    })
                    .catch((error) =>
                      setCaregiverError(
                        error instanceof Error
                          ? error.message
                          : 'Nie udało się dodać opiekuna.'
                      )
                    );
                }}
              >
                {isEnglish ? 'Save caregiver' : 'Zapisz opiekuna'}
              </button>
            </footer>
            </section>
            </div>,
            document.body
          )}
          {isInvitingCaregiver && (
            <InviteCaregiverDialog
              linkedUserIds={caregivers
                .map((caregiver) => caregiver.linkedUserId)
                .filter((id): id is string => Boolean(id))}
              onAddCaregiver={async (platformUser) => {
                const saved = await saveCaregiver({
                  subjectId: `caregiver:${crypto.randomUUID()}`,
                  name: platformUser.displayName,
                  role: 'rodzina',
                  linkedUserId: platformUser.id,
                });
                if (PARENT_ROLES.includes(saved.role)) markOtherParent(saved);
              }}
              onClose={() => setIsInvitingCaregiver(false)}
            />
          )}
          {!isAddingCaregiver && caregiverError && (
            <p className={styles.avatarError} role='alert'>{caregiverError}</p>
          )}
          {avatarError && (
            <p className={styles.avatarError} role='alert'>
              {avatarError}
            </p>
          )}
          </div>
          <div className={styles.careColorPreview}>
            <span>
              {isEnglish ? 'Preview' : 'Podgląd'} ·{' '}
              {previewMonths[0].locale(isEnglish ? 'en' : 'pl').format('MMMM YYYY')}
              {previewMonths.length > 1 &&
                ` – ${previewMonths[previewMonths.length - 1]
                  .locale(isEnglish ? 'en' : 'pl')
                  .format('MMMM YYYY')}`}
            </span>
            <div
              className={styles.careColorPreviewGrid}
              style={{ '--preview-columns': previewColumns } as CSSProperties}
            >
              {isHydrated &&
                previewMonths.map((month) => (
                  <Calendar
                    key={month.format(dateFormat)}
                    startDate={month.format(dateFormat)}
                    endDate={month.endOf('month').add(1, 'day').format(dateFormat)}
                    rowSize={7}
                    isTodayVisible
                    isWeekendsVisible
                    isPlanVisible={false}
                    isAlternatingVisible
                    isOtherCareVisible
                    isEventsVisible
                    displayStrategy='separateMonths'
                    events={previewEvents}
                    caregiverColors={previewColors}
                  />
                ))}
            </div>
          </div>
          </div>
        </section>
      </main>
    </PageContainer>
  );
}
