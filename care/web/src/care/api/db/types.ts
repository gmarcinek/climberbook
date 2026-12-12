export interface AppUser {
  id: string;
  name: string;
}

export enum CalendarEventType {
  Offset = 'OFFSET',
  Alternating = 'ALTERNATING',
  Event = 'EVENT',
  Trip = 'TRIP',
  Birthday = 'BIRTHDAY',
  Medical = 'MEDICAL',
  School = 'SCHOOL',
  Camp = 'CAMP',
  Culinary = 'CULINARY',
  Coffee = 'COFFEE',
  Cinema = 'CINEMA',
  Sport = 'SPORT',
  Shopping = 'SHOPPING',
  Holiday = 'HOLIDAY',
  Vacation = 'VACATION',
  Errands = 'ERRANDS',
  Tutoring = 'TUTORING',
  Work = 'WORK',
  Phone = 'PHONE',
  Party = 'PARTY',
  Culture = 'CULTURE',
  Outing = 'OUTING',
  Extracurricular = 'EXTRACURRICULAR',
  /** Expense event (usually a point in time); amounts live in care_expenses linked by groupId. */
  Expense = 'EXPENSE',
  Todo = 'TODO',
}

export interface CalendarEvent {
  id: string;
  groupId: string;
  date: string;
  type: CalendarEventType;
  issuer: string;
  creationTime: number;
  name?: string;
  startTime?: number;
  endTime?: number;
  duration?: number;
  description?: string;
  completed?: boolean;
  style?: {
    background: string;
    color: string;
    startTime?: number;
    endTime?: number;
    completed?: boolean;
  };
  // Sync-related fields
  unsynced?: boolean; // User edited offline
  lastEditTime?: number; // When last edited locally
  hasConflict?: boolean; // Conflict detected
  conflictData?: any; // Remote conflict data
  deleted?: boolean; // Tombstone for deleted events
  deletedAt?: number; // When deleted locally
}
