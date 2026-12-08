import assert from 'node:assert/strict';
import test from 'node:test';
import { dateAssessment, intervalAvailability } from '../src/calendar.mjs';
import { shiftConflicts } from '../src/shift-conflicts.mjs';

const schedule = {
  anchor: '2026-12-01', rotation: ['unavailable', 'available', 'tentative'],
  timezone: 'America/Chicago', shifts: [{ start: 1320, end: 1800 }],
};

test('sparse shift definitions repeat at the length of the rotation', () => {
  assert.equal(shiftConflicts('2026-12-03', 90, 120, schedule), 'tentative');
  assert.equal(shiftConflicts('2026-12-04', 90, 120, schedule), 'available');
  assert.equal(shiftConflicts('2026-12-04', 1350, 1400, schedule), 'unavailable');
});

test('an event uses the attendee time zone and checks for overnight carryover', () => {
  assert.equal(intervalAvailability(new Date('2026-12-02T09:00Z'), new Date('2026-12-02T10:00Z'), schedule), 'unavailable');
  assert.equal(intervalAvailability(new Date('2026-12-02T12:00Z'), new Date('2026-12-02T13:00Z'), schedule), 'available');
});

test('both occurrences of a repeated local hour can overlap a shift', () => {
  const repeated = { ...schedule, anchor: '2026-11-01', rotation: ['unavailable'], shifts: [{ start: 60, end: 120 }] };
  assert.equal(intervalAvailability(new Date('2026-11-01T06:30Z'), new Date('2026-11-01T06:45Z'), repeated), 'unavailable');
  assert.equal(intervalAvailability(new Date('2026-11-01T07:30Z'), new Date('2026-11-01T07:45Z'), repeated), 'unavailable');
});

test('all-day availability includes overnight carryover without blocking later hours', () => {
  assert.equal(dateAssessment('2026-12-02', schedule).status, 'unavailable');
  assert.equal(intervalAvailability(new Date('2026-12-02T17:00Z'), new Date('2026-12-02T18:00Z'), schedule), 'available');
  assert.equal(dateAssessment('2026-12-02', { ...schedule, overrides: { '2026-12-02': 'available' } }).status, 'available');
  assert.equal(dateAssessment('2026-12-02', { ...schedule, holidays: ['2026-12-01'] }).status, 'available');
});

test('an unavailable day exception is displayed as unavailable instead of working', () => {
  assert.deepEqual(dateAssessment('2026-12-04', { overrides: { '2026-12-04': 'unavailable' } }),
    { status: 'unavailable', reason: 'busy' });
});
