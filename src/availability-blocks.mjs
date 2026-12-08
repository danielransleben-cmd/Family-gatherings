import { dayNumber } from './scheduling.mjs';

export const ordinals = ['1st', '2nd', '3rd', '4th', '5th'];
export const weekendSpans = [['5', 'Friday–Sunday'], ['6', 'Saturday–Sunday']];
const dayMillis = 86400000;

export function occursOn(block, date) {
  if (date < block.start_on || (block.end_on && date > block.end_on)) return false;
  if (block.weekend_start === null) return true;
  const localDay = new Date(dayNumber(date) * dayMillis);
  const daysSinceStart = (localDay.getUTCDay() - block.weekend_start + 7) % 7;
  if (daysSinceStart > 7 - block.weekend_start) return false;
  // All days in a weekend use the ordinal of its first day, including across a month boundary.
  localDay.setUTCDate(localDay.getUTCDate() - daysSinceStart);
  const ordinal = Math.ceil(localDay.getUTCDate() / 7);
  return block.weekends.includes(ordinal);
}

export function blockedFor(blocks = [], matches, includeKids = false) {
  if (blocks.some(block => block.audience === 'self' && matches(block))) return 'busy';
  if (includeKids && blocks.some(block => block.audience === 'kids' && matches(block))) return 'kids';
  return null;
}

export function blockDescription(block) {
  const who = block.audience === 'kids' ? 'Kids away' : 'Unavailable';
  if (block.weekend_start === null) {
    return [who, block.start_on === block.end_on ? block.start_on : block.start_on + ' to ' + block.end_on];
  }
  const span = weekendSpans.find(([day]) => day === String(block.weekend_start))?.[1];
  const repeats = block.weekends.map(number => ordinals[number - 1]).join(', ') + ' weekends · ' + span;
  const range = 'From ' + block.start_on + (block.end_on ? ' through ' + block.end_on : '');
  return [who, repeats, range];
}
