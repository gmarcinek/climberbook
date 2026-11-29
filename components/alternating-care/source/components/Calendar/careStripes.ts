import { CalendarEventType } from '@api/db/types';
import { caregiverBackground, CaregiverColors } from '@utils/caregiverColors';
import { parseCareGroup } from '@utils/careGroups';
import { colorBlueGreen700, getTextColor } from '@utils/color';
import type { CareMixStyle } from '@utils/useCareMixMode';

const SELF = 'self';
const STRIPE_WIDTH = 10;

interface CareStripeEvent {
  type: string;
  date: string;
  groupId: string;
}

// Background for a date whose wards are split between different caregivers
// (asymmetric care); undefined when the day has a single caregiver.
// color is picked against the average of the caregiver colours, halo`n// keeps it readable where it crosses a stripe of the opposite brightness.
export function mixedCareStripes(
  events: CareStripeEvent[],
  date: string,
  caregiverColors: CaregiverColors | undefined,
  {
    showSelf,
    showOther,
    mix = { mode: 'stripes', direction: 'right' },
  }: { showSelf: boolean; showOther: boolean; mix?: CareMixStyle }
): MixedCare | undefined {
  const subjects = new Set<string>();
  events.forEach((event) => {
    if (event.type !== CalendarEventType.Alternating || event.date !== date) {
      return;
    }
    const subjectId =
      event.groupId === CalendarEventType.Alternating
        ? SELF
        : parseCareGroup(event.groupId)?.subjectId;
    if (!subjectId) return;
    const isSelf = subjectId === SELF || subjectId.startsWith('self:');
    if (isSelf ? showSelf : showOther) subjects.add(isSelf ? SELF : subjectId);
  });
  if (subjects.size < 2) return undefined;

  const colors = Array.from(subjects)
    .sort((a, b) => (a === SELF ? -1 : b === SELF ? 1 : a.localeCompare(b)))
    .map((subjectId) =>
      subjectId === SELF
        ? `var(--care-self-color, ${colorBlueGreen700})`
        : caregiverBackground(subjectId, caregiverColors)
    );
  const selfHex =
    Object.entries(caregiverColors ?? {}).find(([id]) =>
      id.startsWith('self:')
    )?.[1] ?? colorBlueGreen700;
  const hexes = Array.from(subjects).map((subjectId) =>
    subjectId === SELF ? selfHex : caregiverBackground(subjectId, caregiverColors)
  );
  const color = getTextColor(averageHex(hexes));
  const isDarkText = textLuminance(color) < 0.5;
  const luminances = hexes.map(textLuminance);
  // Extremely contrasting colours need a heavier shadow: the text crosses
  // both very dark and very light areas.
  const isHighContrast =
    Math.max(...luminances) - Math.min(...luminances) >= HIGH_CONTRAST_SPREAD;
  const halo = (alpha: number) =>
    isDarkText ? `rgba(255, 255, 255, ${alpha})` : `rgba(0, 0, 0, ${alpha})`;
  return {
    background: mixedCareBackground(colors, mix),
    color,
    shadow: isHighContrast
      ? `0 1px 1px ${halo(1)}, 0 1px 3px ${halo(0.95)}, 0 0 6px ${halo(0.9)}, 0 0 10px ${halo(0.6)}`
      : `0 1px 2px ${halo(0.8)}, 0 0 4px ${halo(0.7)}`,
  };
}

const HIGH_CONTRAST_SPREAD = 0.4;

export interface MixedCare {
  background: string;
  color: string;
  shadow: string;
}

const rgbOf = (hex: string) => {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((offset) =>
    parseInt(value.substring(offset, offset + 2), 16)
  );
};

const textLuminance = (hex: string) => {
  const [r, g, b] = rgbOf(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};

function averageHex(hexes: string[]) {
  const sums = hexes
    .map(rgbOf)
    .reduce((acc, rgb) => acc.map((value, index) => value + rgb[index]), [0, 0, 0]);
  return `#${sums
    .map((value) => Math.round(value / hexes.length).toString(16).padStart(2, '0'))
    .join('')}`;
}

const STRIPE_ANGLES = {
  right: 135,
  left: 45,
  horizontal: 180,
  vertical: 90,
  bottom: 135,
} as const;

// CSS `background` mixing caregiver colours; colours may be CSS var() refs.
export function mixedCareBackground(
  colors: string[],
  { mode, direction }: CareMixStyle
) {
  if (mode === 'average') {
    // Equal-weight average: fold colours with decreasing weights.
    const mixed = colors.reduce((acc, color, index) =>
      index === 0
        ? color
        : `color-mix(in srgb, ${acc} ${((index / (index + 1)) * 100).toFixed(2)}%, ${color})`
    );
    return `linear-gradient(${mixed}, ${mixed})`;
  }
  if (mode === 'gradient') {
    return `linear-gradient(135deg, ${colors.join(', ')})`;
  }
  if (mode === 'split') {
    const step = 100 / colors.length;
    const stops = colors.map(
      (color, index) =>
        `${color} ${(index * step).toFixed(2)}% ${((index + 1) * step).toFixed(2)}%`
    );
    return `linear-gradient(135deg, ${stops.join(', ')})`;
  }
  const stops = colors.map(
    (color, index) =>
      `${color} ${index * STRIPE_WIDTH}px ${(index + 1) * STRIPE_WIDTH}px`
  );
  const stripes = `repeating-linear-gradient(${STRIPE_ANGLES[direction]}deg, ${stops.join(', ')})`;
  // Bottom band of stripes under the first caregiver's colour.
  return direction === 'bottom'
    ? `${stripes} bottom / 100% 35% no-repeat, linear-gradient(${colors[0]}, ${colors[0]})`
    : stripes;
}