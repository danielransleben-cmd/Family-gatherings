import assert from 'node:assert/strict';
import test from 'node:test';
import { occursOn } from '../src/availability-blocks.mjs';
import { dateAssessment, intervalAssessment, intervalAvailability } from '../src/calendar.mjs';

const weekend = {
  audience: 'kids', start_on: '2026-01-01', end_on: null, weekend_start: 5, weekends: [1, 3, 5],
  time_zone: 'America/Chicago',
};
const plan = {
  audience: 'self', start_on: '2026-12-09', end_on: '2026-12-11', weekend_start: null, weekends: [],
  time_zone: 'America/Chicago',
};
const schedule = { anchor: '2026-01-01', rotation: ['available'], timezone: 'America/Chicago', blocks: [weekend, plan] };

test('weekends are counted by the first day and can continue into the next month', () => {
  for (const date of ['2026-10-02', '2026-10-17', '2026-10-30', '2026-11-01']) {
    assert.equal(occursOn(weekend, date), true, date);
  }
  for (const date of ['2026-10-09', '2026-10-25', '2026-11-02']) {
    assert.equal(occursOn(weekend, date), false, date);
  }
  assert.equal(occursOn({ ...weekend, weekend_start: 6, weekends: [1] }, '2026-11-01'), false);
  assert.equal(occursOn({ ...weekend, weekend_start: 6, weekends: [1] }, '2026-11-08'), true);
});

test('plan and recurring start and end dates are inclusive', () => {
  assert.equal(occursOn(plan, '2026-12-09'), true);
  assert.equal(occursOn(plan, '2026-12-11'), true);
  assert.equal(occursOn(plan, '2026-12-12'), false);
  const limited = { ...weekend, start_on: '2026-10-31', end_on: '2026-10-31' };
  assert.equal(occursOn(limited, '2026-10-30'), false);
  assert.equal(occursOn(limited, '2026-10-31'), true);
  assert.equal(occursOn(limited, '2026-11-01'), false);
});

test('kids-away entries only influence searches when requested', () => {
  assert.deepEqual(dateAssessment('2026-11-01', schedule), { status: 'available', reason: null });
  assert.deepEqual(dateAssessment('2026-11-01', schedule, true), { status: 'unavailable', reason: 'kids' });
  assert.deepEqual(dateAssessment('2026-12-10', { ...schedule, holidays: ['2026-12-10'] }, true),
    { status: 'unavailable', reason: 'busy' });
  assert.deepEqual(dateAssessment('2026-12-10', { blocks: [plan] }), { status: 'unavailable', reason: 'busy' });
});

test('timed searches match plans in the member’s saved time zone', () => {
  const start = new Date('2026-12-09T05:55:00Z');
  const end = new Date('2026-12-09T06:10:00Z');
  assert.equal(intervalAvailability(start, new Date('2026-12-09T06:00:00Z'), schedule), 'available');
  assert.equal(intervalAvailability(start, end, schedule), 'unavailable');
  const saturday = [new Date('2026-10-31T18:00:00Z'), new Date('2026-10-31T19:00:00Z')];
  assert.deepEqual(intervalAssessment(...saturday, schedule, new Map(), true), { status: 'unavailable', reason: 'kids' });
  assert.equal(intervalAvailability(...saturday, schedule), 'available');
});
