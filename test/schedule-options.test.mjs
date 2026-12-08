import assert from 'node:assert/strict';
import test from 'node:test';
import { holidayDates } from '../src/holidays.mjs';
import { recognizeSchedule, shiftMinutes, simpleRotation } from '../src/schedule-options.mjs';
import { availability } from '../src/scheduling.mjs';
import { shiftConflicts } from '../src/shift-conflicts.mjs';

function asSchedule(anchor, data) {
  const shifts = [];
  for (const { cycle_day, start_minute, end_minute } of data.shifts) {
    shifts[cycle_day] = { start: start_minute, end: end_minute };
  }
  return { anchor, rotation: data.rotation, shifts };
}

test('weekday schedules stay on the chosen weekdays even when activated midweek', () => {
  const anchor = '2026-12-09';
  const shift = shiftMinutes('07:00', '16:30');
  const data = simpleRotation('weekly', anchor, [0, 1, 2, 3, 4], shift);
  const schedule = asSchedule(anchor, data);
  assert.equal(availability('2026-12-12', schedule), 'available');
  assert.equal(availability('2026-12-14', schedule), 'unavailable');
  assert.equal(shiftConflicts('2026-12-14', 400, 420, schedule), 'available');
  assert.equal(shiftConflicts('2026-12-14', 420, 421, schedule), 'unavailable');
  assert.deepEqual(recognizeSchedule(schedule).workdays.sort(), [0, 1, 2, 3, 4]);
});

test('all four rotation presets round-trip and keep overnight times', () => {
  const anchor = '2026-12-09';
  const shift = shiftMinutes('18:00', '06:00');
  for (const off of [1, 2, 3, 4]) {
    const data = simpleRotation(String(off), anchor, [], shift);
    const schedule = asSchedule(anchor, data);
    assert.deepEqual(data.rotation, ['unavailable', ...Array(off).fill('available')]);
    assert.deepEqual(data.shifts, [{ cycle_day: 0, start_minute: 1080, end_minute: 1800 }]);
    assert.equal(recognizeSchedule(schedule).pattern, String(off));
    assert.equal(shiftConflicts('2026-12-10', 180, 181, schedule), 'unavailable');
  }
});

test('existing all-day and mixed rotations stay custom', () => {
  const anchor = '2026-12-09';
  assert.equal(recognizeSchedule({ anchor, rotation: ['unavailable', 'available'] }).pattern, 'custom');
  assert.equal(recognizeSchedule({ anchor, rotation: ['unavailable', 'tentative'], shifts: [{ start: 600, end: 900 }] }).pattern, 'custom');
});

test('holiday dates include actual and observed dates and handle year boundaries', () => {
  const y2026 = new Map(holidayDates(2026).map(row => [row.day, row.label]));
  assert.equal(y2026.get('2026-07-03'), 'Independence Day (observed)');
  assert.equal(y2026.get('2026-07-04'), 'Independence Day');
  assert.equal(y2026.get('2026-11-26'), 'Thanksgiving');
  assert.equal(y2026.get('2026-04-05'), 'Easter Sunday');
  const y2027 = holidayDates(2027);
  assert.equal(y2027.find(row => row.day === '2027-03-28').label, 'Easter Sunday');
  assert.match(y2027.find(row => row.day === '2027-12-31').label, /New Year's Day \(observed\).*New Year's Eve/);
  assert.equal(y2027.filter(row => row.day === '2027-12-24').length, 1);
});
