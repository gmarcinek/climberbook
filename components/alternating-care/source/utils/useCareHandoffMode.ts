'use client';

import { useEffect, useState } from 'react';

export type CareHandoffMode = 'simplified' | 'half-day' | 'hourly';

const STORAGE_KEY = 'alternating-care:handoff-mode';
const HOUR_STORAGE_KEY = 'alternating-care:handoff-hour';
const CHANGE_EVENT = 'alternating-care:handoff-mode-change';
const DEFAULT_HOUR = '17:00';

const isCareHandoffMode = (value: string | null): value is CareHandoffMode =>
  value === 'simplified' || value === 'half-day' || value === 'hourly';

const isHour = (value: string | null): value is string =>
  Boolean(value && /^([01]\d|2[0-3]):[0-5]\d$/.test(value));

export function useCareHandoffMode() {
  const [mode, setModeState] = useState<CareHandoffMode>('half-day');
  const [hour, setHourState] = useState(DEFAULT_HOUR);

  useEffect(() => {
    const sync = () => {
      const next = localStorage.getItem(STORAGE_KEY);
      if (isCareHandoffMode(next)) setModeState(next);
      const nextHour = localStorage.getItem(HOUR_STORAGE_KEY);
      if (isHour(nextHour)) setHourState(nextHour);
    };
    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    return () => window.removeEventListener(CHANGE_EVENT, sync);
  }, []);

  const setMode = (nextMode: CareHandoffMode) => {
    localStorage.setItem(STORAGE_KEY, nextMode);
    setModeState(nextMode);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };

  const setHour = (nextHour: string) => {
    if (!isHour(nextHour)) return;
    localStorage.setItem(HOUR_STORAGE_KEY, nextHour);
    setHourState(nextHour);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };

  return { mode, setMode, hour, setHour };
}
