import { CalendarEvent, CalendarEventType } from '@api/db/types';
import { getEventTypeColor } from '@modules/DashboardPage/components/DashboardEventForm/eventTypeColors';

/**
 * A done task often turns into something that happened at a time and place
 * (with costs). Editing it as a regular event keeps the group id, so saving
 * replaces the task with the event and keeps its photos and expenses.
 */
export const todoToEvent = (
  todo: CalendarEvent,
  type: CalendarEventType = CalendarEventType.Event,
): CalendarEvent => {
  const background = getEventTypeColor(type);
  return {
    ...todo,
    type,
    completed: false,
    style: { background, color: '#FFFFFF', completed: false },
  };
};
