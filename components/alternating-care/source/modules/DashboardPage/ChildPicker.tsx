'use client';

import { CareWard, formatAge, wardAge } from '@utils/careWards';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import styles from './FullScreenDayPlanPage.module.scss';

interface ChildPickerProps {
  childList: CareWard[];
  selectedId?: string;
  isEnglish: boolean;
  avatarOf: (id: string) => string | null | undefined;
  onSelect: (id: string) => void;
}

/** Dropdown with the list of children whose lesson plan is shown. */
export function ChildPicker({
  childList,
  selectedId,
  isEnglish,
  avatarOf,
  onSelect,
}: ChildPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = childList.find((child) => child.id === selectedId);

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

  const renderAvatar = (child: CareWard) => {
    const avatar = child.id ? avatarOf(child.id) : null;
    return (
      <span className={styles.childInitial} aria-hidden>
        {avatar ? <img src={avatar} alt="" /> : child.name.trim().charAt(0).toUpperCase()}
      </span>
    );
  };

  if (!selected) return null;

  return (
    <div className={styles.childPicker} ref={rootRef}>
      <button
        type="button"
        className={styles.childPickerTrigger}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={isEnglish ? 'Child' : 'Dziecko'}
        onClick={() => setIsOpen((open) => !open)}
      >
        {renderAvatar(selected)}
        <strong>{selected.name}</strong>
        <ChevronDown size={15} aria-hidden />
      </button>
      {isOpen && (
        <ul
          className={styles.childPickerList}
          role="listbox"
          aria-label={isEnglish ? 'Children' : 'Dzieci'}
        >
          {childList.map((child) => {
            const age = wardAge(child.birthDate);
            const isSelected = child.id === selected.id;
            return (
              <li key={child.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    setIsOpen(false);
                    if (child.id && !isSelected) onSelect(child.id);
                  }}
                >
                  {renderAvatar(child)}
                  <span className={styles.childIdentity}>
                    <strong>{child.name}</strong>
                    {age !== null && <small>{formatAge(age, isEnglish)}</small>}
                  </span>
                  {isSelected && <Check size={15} aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
