import assert from 'node:assert/strict';
import test from 'node:test';
import { dayState, monthGrid, offsetMonth } from '../src/availability-month.mjs';

test('month grids place days under the correct weekday and include February 29', () => {
  const february = monthGrid('2028-02');
  assert.deepEqual(february[0].slice(0, 4), [null, null, '2028-02-01', '2028-02-02']);
  assert.equal(february.flat().filter(Boolean).length, 29);
  assert.equal(february.at(-1)[2], '2028-02-29');
  assert.ok(february.every(week => week.length === 7));
});

test('month navigation rolls years in both directions', () => {
  assert.equal(offsetMonth('2026-12', 1), '2027-01');
  assert.equal(offsetMonth('2027-01', -1), '2026-12');
});

test('month status considers required guests and distinguishes missing schedules', () => {
  const member = (status, required = true) => ({ status, required });
  assert.equal(dayState([member('available'), member('unavailable', false)]), 'available');
  assert.equal(dayState([member('unknown'), member('unavailable')]), 'unavailable');
  assert.equal(dayState([member('available'), member('tentative')]), 'uncertain');
  assert.equal(dayState([member('available'), member('unknown')]), 'uncertain');
  assert.equal(dayState([member('unavailable', false)]), 'unavailable');
  assert.equal(dayState([]), 'uncertain');
});
