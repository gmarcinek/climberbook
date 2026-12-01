'use client';

import { useAppContext } from '@app/AppContext';
import { useAppTheme } from '@app/ThemeRoot';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  CARE_COLORS_QUERY_KEY,
  CaregiverColors,
  caregiverThemeColor,
  gamutCareColor,
} from './caregiverColors';

export type SavedCaregiver = {
  id?: string;
  subjectId: string;
  name: string;
  role: string;
  color?: string | null;
  themeColors?: Record<string, string> | null;
};

export function useCaregivers(): SavedCaregiver[] {
  const { data } = useQuery({
    queryKey: CARE_COLORS_QUERY_KEY,
    queryFn: async () => {
      const response = await fetch('/api/alternating-care/caregivers', {
        cache: 'no-store',
      });
      if (!response.ok) return [];
      const payload = (await response.json()) as {
        caregivers?: SavedCaregiver[];
      };
      return payload.caregivers ?? [];
    },
    staleTime: 5 * 60 * 1000,
  });
  return data ?? [];
}

export function useCaregiverColors(): CaregiverColors {
  const caregivers = useCaregivers();
  const { theme } = useAppTheme();
  const { user } = useAppContext();
  return useMemo(() => {
    const colors: CaregiverColors = {};
    // Timepage keeps its own teal defaults; other themes start from the default gamut.
    if (theme !== 'timepage') {
      if (user?.id) colors[`self:${user.id}`] = gamutCareColor(`self:${user.id}`, 0);
      let caregiverIndex = 0;
      caregivers.forEach((item) => {
        const isExtra = item.subjectId.startsWith('caregiver:');
        colors[item.subjectId] = gamutCareColor(item.subjectId, caregiverIndex);
        if (isExtra) caregiverIndex += 1;
      });
    }
    caregivers.forEach((item) => {
      const color = caregiverThemeColor(item, theme);
      if (color) colors[item.subjectId] = color;
    });
    return colors;
  }, [caregivers, theme, user?.id]);
}
