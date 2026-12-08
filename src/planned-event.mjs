import { dayNumber } from './scheduling.mjs';
import { eventTimes } from './ui.mjs';

export function plannedEventTimes(date, start, end) {
  const next = new Date((dayNumber(date) + 1) * 86400000).toISOString().slice(0, 10);
  if (!start) throw Error('Choose a start time for this date.');
  const endDate = end && end < start ? next : date;
  return eventTimes(date + 'T' + start, end ? endDate + 'T' + end : null);
}

export function plannerEventTiming(date, start, end) {
  if (!date && start) throw Error('Choose a date for this start time.');
  if (!start && end) throw Error('Choose a start time or clear the end time.');
  if (start) return { ...plannedEventTimes(date, start, end), all_day: false };
  return { ...eventTimes(date ? date + 'T00:00:00Z' : null, null), all_day: Boolean(date) };
}
