'use client';

import { ChevronDown, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useEffect, useRef, useState } from 'react';
import styles from './NavMenu.module.scss';

export interface NavMenuItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Draws a divider line above the item. */
  separatorBefore?: boolean;
}

interface NavMenuProps {
  label: string;
  icon: LucideIcon;
  items: NavMenuItem[];
}

/** Top bar group: opens on click and lists its links. */
export const NavMenu = ({ label, icon: Icon, items }: NavMenuProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [isOpen]);

  return (
    <li ref={rootRef} className={styles.root}>
      <button
        type='button'
        className={styles.trigger}
        aria-haspopup='menu'
        aria-expanded={isOpen}
        onClick={() => setIsOpen((value) => !value)}
      >
        <Icon size={16} aria-hidden className={styles.icon} />
        <span>{label}</span>
        <ChevronDown size={14} aria-hidden className={styles.chevron} />
      </button>
      {isOpen && (
        <div className={styles.menu} role='menu'>
          {items.map(({ href, label: itemLabel, icon: ItemIcon, separatorBefore }) => (
            <Fragment key={href}>
              {separatorBefore && <hr className={styles.separator} />}
              <Link
                href={href}
                role='menuitem'
                className={styles.item}
                onClick={() => setIsOpen(false)}
              >
                <ItemIcon size={16} aria-hidden className={styles.icon} />
                {itemLabel}
              </Link>
            </Fragment>
          ))}
        </div>
      )}
    </li>
  );
};
