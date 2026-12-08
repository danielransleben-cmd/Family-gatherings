import { dayNumber } from './scheduling.mjs';
import { eventTimes } from './ui.mjs';

export function plannedEventTimes(date, start, end) {
  const next = new Date((dayNumber(date) + 1) * 86400000).toISOString().slice(0, 10);
  if (!start) throw Error('Choose a start time for this date.');
  const endDate = end && end < start ? next : date;
  return eventTimes(date + 'T' + start, end ? endDate + 'T' + end : null);
}
