import { CalendarEventType } from '@api/db/types';
import type { IconType } from 'react-icons';
import { BiTrip } from 'react-icons/bi';
import { FaCampground } from 'react-icons/fa';
import { IoMdCalendar } from 'react-icons/io';
import {
  MdAssignment,
  MdBeachAccess,
  MdCake,
  MdCelebration,
  MdDirectionsWalk,
  MdExtension,
  MdLocalCafe,
  MdLocalHospital,
  MdLocalMovies,
  MdMenuBook,
  MdNightlife,
  MdOutlineTaskAlt,
  MdPayments,
  MdPhone,
  MdRestaurant,
  MdSchool,
  MdShoppingCart,
  MdSportsSoccer,
  MdTheaterComedy,
  MdWork,
} from 'react-icons/md';

const EVENT_TYPE_ICONS: Partial<Record<CalendarEventType, IconType>> = {
  [CalendarEventType.Trip]: BiTrip,
  [CalendarEventType.Birthday]: MdCake,
  [CalendarEventType.Medical]: MdLocalHospital,
  [CalendarEventType.School]: MdSchool,
  [CalendarEventType.Camp]: FaCampground,
  [CalendarEventType.Culinary]: MdRestaurant,
  [CalendarEventType.Coffee]: MdLocalCafe,
  [CalendarEventType.Cinema]: MdLocalMovies,
  [CalendarEventType.Sport]: MdSportsSoccer,
  [CalendarEventType.Shopping]: MdShoppingCart,
  [CalendarEventType.Holiday]: MdCelebration,
  [CalendarEventType.Vacation]: MdBeachAccess,
  [CalendarEventType.Errands]: MdAssignment,
  [CalendarEventType.Tutoring]: MdMenuBook,
  [CalendarEventType.Work]: MdWork,
  [CalendarEventType.Phone]: MdPhone,
  [CalendarEventType.Party]: MdNightlife,
  [CalendarEventType.Culture]: MdTheaterComedy,
  [CalendarEventType.Outing]: MdDirectionsWalk,
  [CalendarEventType.Extracurricular]: MdExtension,
  [CalendarEventType.Expense]: MdPayments,
  [CalendarEventType.Todo]: MdOutlineTaskAlt,
};

export const getEventTypeIcon = (type?: CalendarEventType): IconType =>
  (type && EVENT_TYPE_ICONS[type]) || IoMdCalendar;
