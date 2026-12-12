export const CAREGIVER_BACKGROUNDS = [
  '#9b8d9b',
  '#8b6f9f',
  '#b06f65',
  '#6f8b78',
  '#8c7a55',
  '#5f8796',
] as const;

/**
 * Colour gamuts offered in the people palette: the signed-in user, the other
 * parent, then further caregivers in their order. The first one is the default.
 */
export const CARE_COLOR_GAMUTS = [
  { id: 'gamut-1', label: 'Gama 1', colors: ['#616161', '#eadfcc', '#7c9c86', '#00ada2'] },
  { id: 'gamut-2', label: 'Gama 2', colors: ['#2f4f3e', '#d9e4c8', '#a3b18a', '#588157'] },
  { id: 'gamut-3', label: 'Gama 3', colors: ['#1d3557', '#d6e6f2', '#457b9d', '#2a9d8f'] },
  { id: 'gamut-4', label: 'Gama 4', colors: ['#6d2e46', '#f4d8cd', '#d08c60', '#e9c46a'] },
  { id: 'gamut-5', label: 'Gama 5', colors: ['#4a3f6b', '#e6dff2', '#9d8ec4', '#c08497'] },
  { id: 'gamut-6', label: 'Gama 6', colors: ['#5c4033', '#ede0d4', '#b08968', '#6b8f71'] },
  { id: 'gamut-7', label: 'Gama 7', colors: ['#5e6472', '#ffd6a5', '#a0c4ff', '#caffbf'] },
  { id: 'gamut-8', label: 'Gama 8', colors: ['#212529', '#ffbe0b', '#3a86ff', '#ff006e'] },
  { id: 'gamut-9', label: 'Gama 9', colors: ['#3d405b', '#f4f1de', '#81b29a', '#e07a5f'] },
  { id: 'gamut-10', label: 'Gama 10', colors: ['#0b132b', '#c5d1eb', '#3a506b', '#5bc0be'] },
] as const;

export const DEFAULT_CARE_GAMUT: readonly string[] = CARE_COLOR_GAMUTS[0].colors;

const OTHER_PARENT_BACKGROUND = DEFAULT_CARE_GAMUT[1];
const OTHER_CAREGIVER_BACKGROUNDS = CAREGIVER_BACKGROUNDS.slice(1);

/**
 * Default colour of a caregiver from a gamut; `caregiverIndex` counts only the
 * extra (`caregiver:`) caregivers. Beyond the gamut the hashed palette is used.
 */
export function gamutCareColor(
  subjectId: string,
  caregiverIndex: number,
  gamut: readonly string[] = DEFAULT_CARE_GAMUT
): string {
  if (subjectId.startsWith('self:')) return gamut[0];
  if (subjectId.startsWith('other:')) return gamut[1];
  return gamut[2 + caregiverIndex] ?? caregiverBackground(subjectId);
}

export type CaregiverColors = Record<string, string>;

// Light theme keeps color; other themes store their own picks in 	hemeColors.
export function caregiverThemeColor(
  caregiver: { color?: string | null; themeColors?: Record<string, string> | null },
  theme: string
): string | null {
  const color =
    theme === 'light' ? caregiver.color : caregiver.themeColors?.[theme];
  return isCareColor(color) ? color : null;
}

export const CARE_COLORS_QUERY_KEY = ['caregiverColors'];

export const isCareColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

// Accepts a subjectId or a `CARE:<subjectId>[~<wardId>]` group id.
export function caregiverBackground(subjectId: string, colors?: CaregiverColors) {
  const id = subjectId.replace(/^CARE:/, '').replace(/~.*$/, '');
  const custom = colors?.[id];
  if (custom) return custom;
  if (id.startsWith('other:')) return OTHER_PARENT_BACKGROUND;
  const hash = Array.from(id).reduce(
    (value, character) => value + character.charCodeAt(0),
    0
  );
  return OTHER_CAREGIVER_BACKGROUNDS[hash % OTHER_CAREGIVER_BACKGROUNDS.length];
}
