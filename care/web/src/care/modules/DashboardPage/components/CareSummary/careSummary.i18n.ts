import dayjs from 'dayjs';

const POLISH_MONTHS_GENITIVE = [
  'stycznia',
  'lutego',
  'marca',
  'kwietnia',
  'maja',
  'czerwca',
  'lipca',
  'sierpnia',
  'września',
  'października',
  'listopada',
  'grudnia',
] as const;

const SOFT_ENDINGS: Record<string, string> = { ś: 'si', ć: 'ci', ń: 'ni', ź: 'zi' };
// Feminine names ending in a consonant don't decline (nad Nel, nad Ines).
const INDECLINABLE = new Set([
  'nel',
  'ines',
  'miriam',
  'rut',
  'karmen',
  'ingrid',
  'abigail',
  'dagmar',
  'iris',
  'agnes',
]);

// Polish instrumental case ("nad kim?") for first names: Pola → Polą,
// Jan → Janem, Staś → Stasiem, Franek → Frankiem, Nel → Nel.
const polishInstrumental = (name: string) => {
  const trimmed = name.trim();
  const last = trimmed.slice(-1).toLowerCase();
  if (!last || INDECLINABLE.has(trimmed.toLowerCase())) return trimmed;
  if (last === 'a') return `${trimmed.slice(0, -1)}ą`;
  if ('eiouyąęó'.includes(last)) return trimmed;
  if (SOFT_ENDINGS[last]) return `${trimmed.slice(0, -1)}${SOFT_ENDINGS[last]}em`;
  // Maciek → Maćkiem, Stasiek → Staśkiem, Franek → Frankiem.
  const softEk = /(ci|si|ni|zi)ek$/i.exec(trimmed);
  if (softEk) {
    const soft = { ci: 'ć', si: 'ś', ni: 'ń', zi: 'ź' }[softEk[1].toLowerCase()];
    return `${trimmed.slice(0, -4)}${soft}kiem`;
  }
  if (/ek$/i.test(trimmed)) return `${trimmed.slice(0, -2)}kiem`;
  if (last === 'k' || last === 'g') return `${trimmed}iem`;
  return `${trimmed}em`;
};

const joinWith = (conjunction: string) => (names: string[]) =>
  names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} ${conjunction} ${names[names.length - 1]}`;

const formatPolishDate = (date: dayjs.Dayjs, withYear = true) =>
  `${date.format('DD')} ${POLISH_MONTHS_GENITIVE[date.month()]}${
    withYear ? ` ${date.format('YYYY')}` : ''
  }`;

const formatEnglishDate = (date: dayjs.Dayjs, withYear = true) =>
  date.locale('en').format(withYear ? 'DD MMMM YYYY' : 'DD MMMM');

const plJoin = joinWith('i');
const enJoin = joinWith('and');

export const careSummaryI18n = {
  pl: {
    loading: 'Ładowanie…',
    expandWidgets: 'Rozwiń widżety',
    carePlan: 'Plan opieki',
    noCareScheduled: 'Brak zaplanowanej opieki',
    noCareHint: 'Ustal plan cykliczny albo popraw pojedyncze dni kalendarza.',
    me: 'Ja',
    you: 'Ja',
    otherParent: 'Drugi rodzic',
    parent: 'Rodzic',
    careProvidedBy: 'Opiekę sprawuje teraz',
    careBy: 'Opiekę sprawuje',
    careMicro: 'OPIEKA',
    careDays: 'Dni opieki',
    careDaysCounter: 'dni opieki',
    nextHandoff: 'Wymiana',
    today: 'Dzisiaj',
    todayIs: 'Dzisiaj jest',
    from: 'Od',
    to: 'do',
    until: 'do',
    carePerChild: 'Opieka nad dziećmi',
    currentCareProgress: 'Postęp bieżącej opieki',
    plannedHandoffs: 'Zaplanowane wymiany opieki',
    dayUnit: (count: number) => (count === 1 ? 'dzień' : 'dni'),
    inDays: (count: number) => `za ${count} ${count === 1 ? 'dzień' : 'dni'}`,
    youCareFor: (wards: string[]) =>
      `Opiekę sprawujesz teraz Ty nad ${plJoin(wards.map(polishInstrumental))}`,
    caregiverFor: (who: string, wards: string[]) =>
      `${who} nad ${plJoin(wards.map(polishInstrumental))}`,
    othersCare: (parts: string[]) =>
      parts.length > 1
        ? `Opiekę sprawują teraz: ${parts.join(', ')}`
        : `Opiekę sprawuje teraz ${parts[0]}`,
    formatDate: formatPolishDate,
    formatLongDate: (date: dayjs.Dayjs) => formatPolishDate(date),
  },
  en: {
    loading: 'Loading…',
    expandWidgets: 'Expand widgets',
    carePlan: 'Care plan',
    noCareScheduled: 'No care is scheduled yet',
    noCareHint: 'Set a recurring plan or correct individual calendar days.',
    me: 'Me',
    you: 'You',
    otherParent: 'Other parent',
    parent: 'Parent',
    careProvidedBy: 'Care provided by',
    careBy: 'Care by',
    careMicro: 'CARE',
    careDays: 'Care days',
    careDaysCounter: 'care days',
    nextHandoff: 'Next handoff',
    today: 'Today',
    todayIs: 'Today is',
    from: 'From',
    to: 'to',
    until: 'until',
    carePerChild: 'Care per child',
    currentCareProgress: 'Current care progress',
    plannedHandoffs: 'Planned care handoffs',
    dayUnit: (count: number) => (count === 1 ? 'day' : 'days'),
    inDays: (count: number) => `in ${count} ${count === 1 ? 'day' : 'days'}`,
    youCareFor: (wards: string[]) => `You are caring for ${enJoin(wards)} now`,
    caregiverFor: (who: string, wards: string[]) => `${who} for ${enJoin(wards)}`,
    othersCare: (parts: string[]) => `Care now: ${parts.join(', ')}`,
    formatDate: formatEnglishDate,
    formatLongDate: (date: dayjs.Dayjs) => date.locale('en').format('MMM D, YYYY'),
  },
};
