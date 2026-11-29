'use client';

import { useEffect, useState } from 'react';

// How days with asymmetric (per-ward) care are painted in the calendar.
export type CareMixMode = 'stripes' | 'average' | 'split' | 'gradient';
export type CareStripeDirection =
  | 'right'
  | 'left'
  | 'horizontal'
  | 'vertical'
  | 'bottom';

export interface CareMixStyle {
  mode: CareMixMode;
  direction: CareStripeDirection;
}

export const CARE_MIX_MODES: CareMixMode[] = [
  'stripes',
  'average',
  'split',
  'gradient',
];
export const CARE_STRIPE_DIRECTIONS: CareStripeDirection[] = [
  'right',
  'left',
  'horizontal',
  'vertical',
  'bottom',
];

const STORAGE_KEY = 'alternating-care:care-mix-mode';
const DIRECTION_STORAGE_KEY = 'alternating-care:care-mix-direction';
const CHANGE_EVENT = 'alternating-care:care-mix-mode-change';

const isCareMixMode = (value: string | null): value is CareMixMode =>
  CARE_MIX_MODES.includes(value as CareMixMode);
const isStripeDirection = (
  value: string | null
): value is CareStripeDirection =>
  CARE_STRIPE_DIRECTIONS.includes(value as CareStripeDirection);

export function useCareMixMode() {
  const [mix, setMix] = useState<CareMixStyle>({
    mode: 'stripes',
    direction: 'right',
  });

  useEffect(() => {
    const sync = () => {
      const mode = localStorage.getItem(STORAGE_KEY);
      const direction = localStorage.getItem(DIRECTION_STORAGE_KEY);
      setMix((current) => {
        const next = {
          mode: isCareMixMode(mode) ? mode : current.mode,
          direction: isStripeDirection(direction)
            ? direction
            : current.direction,
        };
        return next.mode === current.mode &&
          next.direction === current.direction
          ? current
          : next;
      });
    };
    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    return () => window.removeEventListener(CHANGE_EVENT, sync);
  }, []);

  const update = (key: string, value: string) => {
    localStorage.setItem(key, value);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };

  return {
    mix,
    setMode: (mode: CareMixMode) => update(STORAGE_KEY, mode),
    setDirection: (direction: CareStripeDirection) =>
      update(DIRECTION_STORAGE_KEY, direction),
  };
}
