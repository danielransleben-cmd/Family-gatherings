import { dayNumber } from './scheduling.mjs';

export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const patterns = [
  ['weekly', 'Weekly shift'],
  ['1', '1 on / 1 off'],
  ['2', '1 on / 2 off'],
  ['3', '1 on / 3 off'],
  ['4', '1 on / 4 off'],
  ['custom', 'Custom rotation'],
];
const offDays = new Set(patterns.slice(1, -1).map(([key]) => key));

function weekday(anchor) {
  return (new Date(dayNumber(anchor) * 86400000).getUTCDay() + 6) % 7;
}

export function shiftMinutes(start, end) {
  if (!start || !end || start === end) throw Error('Enter two different times for each timed shift.');
  const toMinutes = time => {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
  };
  const from = toMinutes(start);
  const to = toMinutes(end);
  return { start_minute: from, end_minute: to < from ? to + 1440 : to };
}

export function simpleRotation(pattern, anchor, workdays, shift) {
  let rotation;
  if (pattern === 'weekly') {
    const first = weekday(anchor);
    if (!workdays.length) throw Error('Select at least one workday.');
    rotation = weekdays.map((_, offset) => workdays.includes((first + offset) % 7) ? 'unavailable' : 'available');
  } else {
    if (!offDays.has(pattern)) throw Error('Select a rotation.');
    rotation = ['unavailable', ...Array(Number(pattern)).fill('available')];
  }
  const shifts = rotation.flatMap((status, cycle_day) => status === 'unavailable' ? [{ cycle_day, ...shift }] : []);
  return { rotation, shifts };
}

export function recognizeSchedule(schedule) {
  if (!schedule) return { pattern: 'weekly', workdays: [0, 1, 2, 3, 4] };
  const { rotation, shifts = [], anchor } = schedule;
  const firstShift = shifts.find(Boolean);
  const standard = firstShift && rotation.every((status, index) => {
    const shift = shifts[index];
    if (status === 'available') return !shift;
    return status === 'unavailable' && shift?.start === firstShift.start && shift?.end === firstShift.end;
  });
  if (standard && rotation.length === 7) {
    const start = weekday(anchor);
    const workdays = rotation.flatMap((status, index) => status === 'unavailable' ? [(start + index) % 7] : []);
    return { pattern: 'weekly', workdays, shift: firstShift };
  }
  if (standard && offDays.has(String(rotation.length - 1)) &&
      rotation[0] === 'unavailable' && rotation.slice(1).every(status => status === 'available')) {
    return { pattern: String(rotation.length - 1), shift: firstShift };
  }
  return { pattern: 'custom' };
}
