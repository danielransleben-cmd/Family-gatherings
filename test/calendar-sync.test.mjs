import assert from 'node:assert/strict';
import test from 'node:test';
import { unavailableDays } from '../supabase/functions/calendar-sync/unavailable-days.mjs';
import { dateAssessment, intervalAssessment, unavailableDates } from '../src/calendar.mjs';

test('calendar sync reduces events to local days and excludes a midnight end', () => {
  const periods = [
    { start: '2027-03-14T05:00:00Z', end: '2027-03-15T05:00:00Z', title: 'Private' },
    { start: '2027-03-14T16:00:00Z', end: '2027-03-14T16:30:00Z' },
  ];
  assert.deepEqual(unavailableDays(periods, 'America/Chicago', Date.parse('2027-03-13'), Date.parse('2027-03-16')), ['2027-03-13', '2027-03-14']);
});

test('synced dates mark whole days unavailable without inferring availability for other days', () => {
  const date = '2027-01-12';
  const schedule = { calendarDays: [date], blocks: [] };
  assert.deepEqual(dateAssessment(date, schedule), { status: 'unavailable', reason: 'calendar' });
  assert.equal(dateAssessment('2027-01-13', schedule).status, 'unknown');
  assert.deepEqual(intervalAssessment(new Date(date + 'T20:00'), new Date(date + 'T21:00'), schedule),
    { status: 'unavailable', reason: 'calendar' });
});

test('unavailable dates are separated by source, with manual exceptions and kids away labeled', () => {
  const schedule = {
    anchor: '2027-01-10', rotation: ['unavailable', 'available'], shifts: [],
    overrides: { '2027-01-10': 'available', '2027-01-11': 'unavailable' },
    calendarDays: ['2027-01-13', '2027-01-12', '2027-01-12'],
    blocks: [
      { start_on: '2027-01-11', end_on: '2027-01-12', weekend_start: null, audience: 'self' },
      { start_on: '2027-01-12', end_on: '2027-01-12', weekend_start: null, audience: 'kids' },
    ],
  };
  assert.deepEqual(unavailableDates(schedule, '2027-01-10', 3), {
    work: ['2027-01-12'],
    calendar: ['2027-01-12', '2027-01-13'],
    manual: [
      { day: '2027-01-11', reasons: ['Schedule exception', 'Manual plan'] },
      { day: '2027-01-12', reasons: ['Manual plan', 'Kids away'] },
    ],
  });
});
