export const CAREGIVER_ROLES = [
  'rodzic',
  'tata',
  'ojciec',
  'mama',
  'matka',
  'macocha',
  'ojczym',
  'opiekun prawny',
  'brat',
  'siostra',
  'rodzina',
  'babcia',
  'dziadek',
  'niania',
  'opiekun',
  'opiekunka',
  'pet sitter',
  'seterka',
  'inny',
] as const;

// Choosing one of these roles for another caregiver makes them the other parent.
export const PARENT_ROLES: readonly string[] = ['tata', 'ojciec', 'mama', 'matka'];
