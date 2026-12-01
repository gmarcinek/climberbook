'use client';

import { useAppContext } from '@app/AppContext';
import { RangeNavigation } from '@components/RangeNavigation/RangeNavigation';
import { Stack } from '@components/Stack/Stack';
import { useBreakpoints } from '@utils/useBreakpoints';
import { usePersistentState } from '@utils/usePersistentState';
import { CalendarDays, ChevronDown, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MdEvent } from 'react-icons/md';
import { calendarSettingsSectionI18n } from './calendarSettingsSection.i18n';
import styles from './CalendarSettingsSection.module.scss';

export const EVENTS_CALENDAR_ID = 'events';

export interface CalendarOption {
  id: string;
  name: string;
  color?: string;
  isEvents?: boolean;
  /** Ward entries: avatar image (falls back to the initial). */
  avatar?: string | null;
}

interface CalendarShortcut {
  id: string;
  name: string;
  /** Calendar ids shown by the shortcut; all others get hidden. */
  visible: string[];
}

// "Kalendarz Poli": a rough Polish genitive covering common first names and
// pet names (Pola → Poli, Zosia → Zosi, Marta → Marty, Pimpuś → Pimpusia).
function wardCalendarLabel(name: string, language: string) {
  if (language === 'en') return `${name}'s calendar`;
  const softEndings: Record<string, string> = {
    ś: 'sia',
    ć: 'cia',
    ń: 'nia',
    ź: 'zia',
  };
  const last = name.slice(-1);
  let genitive = name;
  if (/ia$/i.test(name)) genitive = name.slice(0, -1);
  else if (/[kglj]a$/i.test(name)) genitive = `${name.slice(0, -1)}i`;
  else if (/a$/i.test(name)) genitive = `${name.slice(0, -1)}y`;
  else if (softEndings[last]) genitive = name.slice(0, -1) + softEndings[last];
  else if (/ek$/i.test(name)) genitive = `${name.slice(0, -2)}ka`;
  else if (/[bcdfhłmnprstwz]$/i.test(name)) genitive = `${name}a`;
  return `Kalendarz ${genitive}`;
}

interface CalendarSettingsSectionProps {
  /** The first two entries are the user's own care and events ("mine"). */
  calendars: CalendarOption[];
  /** Third section: wards, toggling the care shown for each of them. */
  wards?: CalendarOption[];
  hiddenCalendars: string[];
  onHiddenCalendarsChange: (hidden: string[]) => void;
  /** Date range navigation next to the calendar picker (desktop). */
  showRangeNavigation?: boolean;
}

export const CalendarSettingsSection = (
  props: CalendarSettingsSectionProps
) => {
  const {
    calendars,
    wards = [],
    hiddenCalendars,
    onHiddenCalendarsChange,
    showRangeNavigation = true,
  } = props;
  const { language } = useAppContext();
  const i18n = calendarSettingsSectionI18n[language];
  const { isMax1280 } = useBreakpoints();
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [isOpen]);

  const mineIds = calendars.slice(0, 2).map((item) => item.id);
  const othersIds = calendars.slice(2).map((item) => item.id);
  const isVisible = (id: string) => !hiddenCalendars.includes(id);
  const allOptions = [...calendars, ...wards];
  const visibleCount = allOptions.filter((item) => isVisible(item.id)).length;
  const isMineMode =
    mineIds.every(isVisible) &&
    othersIds.every((id) => !isVisible(id)) &&
    wards.every((item) => isVisible(item.id));
  const isAllMode = allOptions.every((item) => isVisible(item.id));

  const toggle = (id: string) =>
    onHiddenCalendarsChange(
      isVisible(id)
        ? [...hiddenCalendars, id]
        : hiddenCalendars.filter((item) => item !== id)
    );

  // Shortcuts store the visible calendars, so ones added later stay hidden.
  const [savedShortcuts, setSavedShortcuts] = usePersistentState<
    CalendarShortcut[]
  >('alternating-care:dashboard:calendar-shortcuts', []);
  const [shortcutName, setShortcutName] = useState<string | null>(null);
  const allIds = allOptions.map((item) => item.id);
  const hiddenFor = (visible: string[]) =>
    allIds.filter((id) => !visible.includes(id));
  const isActive = (visible: string[]) => {
    const hidden = hiddenFor(visible);
    return (
      hidden.length === allIds.filter((id) => !isVisible(id)).length &&
      hidden.every((id) => !isVisible(id))
    );
  };
  const wardShortcuts =
    wards.length > 1
      ? wards.map((ward) => ({
          ward,
          id: `auto:${ward.id}`,
          name: wardCalendarLabel(ward.name, language),
          visible: allIds.filter(
            (id) => id === ward.id || !wards.some((item) => item.id === id)
          ),
        }))
      : [];
  const shortcuts: Array<CalendarShortcut & { isCustom?: boolean }> =
    savedShortcuts.map((item) => ({ ...item, isCustom: true }));
  const activeWardShortcut = wardShortcuts.find((item) =>
    isActive(item.visible)
  );
  const activeSavedShortcut = shortcuts.find((item) => isActive(item.visible));
  const wardAvatar = (ward: CalendarOption) =>
    ward.avatar ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img className={styles.calendarAvatar} src={ward.avatar} alt='' />
    ) : (
      <span className={styles.calendarAvatar} aria-hidden>
        {(ward.name || '?').charAt(0)}
      </span>
    );
  const renderCalendarOption = (calendar: CalendarOption) => (
    <button
      key={calendar.id}
      type='button'
      role='menuitemcheckbox'
      aria-checked={isVisible(calendar.id)}
      className={styles.calendarOption}
      onClick={() => toggle(calendar.id)}
    >
      {calendar.isEvents ? (
        <MdEvent className={styles.calendarIcon} size={16} aria-hidden />
      ) : (
        <span
          className={styles.calendarSwatch}
          style={{ background: calendar.color }}
          aria-hidden
        />
      )}
      <span className={styles.calendarName}>{calendar.name}</span>
      <span
        className={styles.switch}
        data-on={isVisible(calendar.id) || undefined}
        aria-hidden
      />
    </button>
  );
  const saveShortcut = () => {
    const name = shortcutName?.trim();
    setShortcutName(null);
    if (!name) return;
    setSavedShortcuts((current) => [
      ...current,
      {
        id: `${Date.now()}`,
        name,
        visible: allIds.filter(isVisible),
      },
    ]);
  };

  return (
    <div className={styles.settingsContainer}>
      <Stack
        direction='horizontal'
        className={styles.settings}
        itemsAlignment='between'
      >
        <div className={styles.calendarsMenu} ref={rootRef}>
          <button
            type='button'
            className={styles.calendarsTrigger}
            aria-expanded={isOpen}
            aria-haspopup='menu'
            onClick={() => setIsOpen((value) => !value)}
          >
            <CalendarDays size={15} aria-hidden />
            <span>{i18n.calendars}</span>
            <span className={styles.calendarsCount}>
              {visibleCount}/{allOptions.length}
            </span>
            <ChevronDown size={15} aria-hidden />
          </button>
          {(activeWardShortcut || activeSavedShortcut) && (
            <button
              type='button'
              className={styles.activeCalendar}
              data-plain={!activeWardShortcut || undefined}
              aria-label={`${
                language === 'en' ? 'Selected calendar' : 'Wybrany kalendarz'
              }: ${(activeWardShortcut ?? activeSavedShortcut)?.name ?? ''}`}
              title={(activeWardShortcut ?? activeSavedShortcut)?.name}
              onClick={() => setIsOpen((value) => !value)}
            >
              {activeWardShortcut && wardAvatar(activeWardShortcut.ward)}
              <span className={styles.activeCalendarLabel}>
                {(activeWardShortcut ?? activeSavedShortcut)?.name}
              </span>
            </button>
          )}
          {isOpen && (
            <div className={styles.calendarsPanel} role='menu'>
              {wardShortcuts.length > 0 && (
                <div
                  className={styles.wardShortcuts}
                  aria-label={
                    language === 'en' ? 'Ward calendars' : 'Kalendarze podopiecznych'
                  }
                >
                  {wardShortcuts.map((shortcut) => (
                    <button
                      key={shortcut.id}
                      type='button'
                      className={styles.wardShortcut}
                      data-active={isActive(shortcut.visible) || undefined}
                      onClick={() =>
                        onHiddenCalendarsChange(hiddenFor(shortcut.visible))
                      }
                    >
                      {wardAvatar(shortcut.ward)}
                      <span className={styles.calendarName}>{shortcut.name}</span>
                    </button>
                  ))}
                </div>
              )}
              <div
                className={styles.calendarsPresets}
                role='radiogroup'
                aria-label={i18n.calendars}
              >
                <button
                  type='button'
                  role='radio'
                  aria-checked={isMineMode}
                  className={isMineMode ? styles.active : undefined}
                  onClick={() => onHiddenCalendarsChange(othersIds)}
                >
                  {i18n.mine}
                </button>
                <button
                  type='button'
                  role='radio'
                  aria-checked={isAllMode}
                  className={isAllMode ? styles.active : undefined}
                  onClick={() => onHiddenCalendarsChange([])}
                >
                  {i18n.all}
                </button>
              </div>
              {calendars.slice(0, 2).map((calendar) => renderCalendarOption(calendar))}
              {wards.length > 0 && (
                <>
                  <span className={styles.calendarsGroup} role='presentation'>
                    {language === 'en' ? 'Wards' : 'Podopieczni'}
                  </span>
                  {wards.map((ward) => (
                    <button
                      key={ward.id}
                      type='button'
                      role='menuitemcheckbox'
                      aria-checked={isVisible(ward.id)}
                      className={styles.calendarOption}
                      onClick={() => toggle(ward.id)}
                    >
                      {wardAvatar(ward)}
                      <span className={styles.calendarName}>{ward.name}</span>
                      <span
                        className={styles.switch}
                        data-on={isVisible(ward.id) || undefined}
                        aria-hidden
                      />
                    </button>
                  ))}
                </>
              )}
              {calendars.length > 2 && (
                <>
                  <span className={styles.calendarsGroup} role='presentation'>
                    {language === 'en' ? 'Caregivers' : 'Opiekunowie'}
                  </span>
                  {calendars.slice(2).map((calendar) => renderCalendarOption(calendar))}
                </>
              )}
              <span className={styles.calendarsDivider} role='presentation' />
              <div
                className={styles.calendarShortcuts}
                aria-label={language === 'en' ? 'Shortcuts' : 'Skróty'}
              >
                {shortcuts.map((shortcut) => (
                  <span
                    key={shortcut.id}
                    className={styles.calendarShortcut}
                    data-active={isActive(shortcut.visible) || undefined}
                  >
                    <button
                      type='button'
                      onClick={() =>
                        onHiddenCalendarsChange(hiddenFor(shortcut.visible))
                      }
                    >
                      {shortcut.name}
                    </button>
                    {shortcut.isCustom && (
                      <button
                        type='button'
                        className={styles.calendarShortcutRemove}
                        aria-label={
                          language === 'en'
                            ? `Remove shortcut ${shortcut.name}`
                            : `Usuń skrót ${shortcut.name}`
                        }
                        onClick={() =>
                          setSavedShortcuts((current) =>
                            current.filter((item) => item.id !== shortcut.id)
                          )
                        }
                      >
                        <X size={12} aria-hidden />
                      </button>
                    )}
                  </span>
                ))}
                {shortcutName === null ? (
                  <button
                    type='button'
                    className={styles.calendarShortcutAdd}
                    onClick={() =>
                      setShortcutName(
                        allOptions
                          .slice(2)
                          .filter((item) => isVisible(item.id))
                          .map((item) => item.name)
                          .join(' + ')
                          .slice(0, 40)
                      )
                    }
                  >
                    <Plus size={12} aria-hidden />
                    {language === 'en' ? 'Save shortcut' : 'Zapisz skrót'}
                  </button>
                ) : (
                  <input
                    className={styles.calendarShortcutInput}
                    value={shortcutName}
                    autoFocus
                    maxLength={40}
                    placeholder={language === 'en' ? 'Shortcut name' : 'Nazwa skrótu'}
                    aria-label={language === 'en' ? 'Shortcut name' : 'Nazwa skrótu'}
                    onChange={(event) => setShortcutName(event.target.value)}
                    onBlur={saveShortcut}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                      if (event.key === 'Escape') setShortcutName(null);
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </div>

        {showRangeNavigation && (
          <RangeNavigation
            className={styles.rangeNavigation}
            alignItems={'center'}
            contentAlignment={isMax1280 ? 'between' : 'end'}
            fastGranulation='range'
            slowGranulation='month'
            count={1}
          />
        )}
      </Stack>
    </div>
  );
};
