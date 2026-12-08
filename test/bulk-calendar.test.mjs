import assert from 'node:assert/strict';
import test from 'node:test';
import { expandCalendar, importPayload } from '../src/bulk-calendar.mjs';

const calendar = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap(lines =>
  ['BEGIN:VEVENT', ...lines, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');

test('whole calendars preserve all-day dates, duration, and privacy flags', async () => {
  const data = calendar(
    ['UID:all-day', 'DTSTART;VALUE=DATE:20261213', 'SUMMARY:Dinner', 'DESCRIPTION:Details', 'LOCATION:Home'],
    ['UID:timed', 'DTSTART:20261213T173000Z', 'DURATION:PT1H30M', 'CLASS:PRIVATE', 'SUMMARY:Appointment'],
    ['UID:cancelled', 'STATUS:CANCELLED', 'DTSTART:20261214T173000Z'],
  );
  const { rows, cancelled, issues } = expandCalendar(data, '2026-12-31');
  assert.deepEqual(issues, []);
  assert.equal(cancelled, 1);
  assert.equal(rows[0].starts_at, '2026-12-13T00:00:00.000Z');
  assert.equal(rows[0].ends_at, '2026-12-14T00:00:00.000Z');
  assert.equal(rows[0].all_day, true);
  assert.equal(rows[1].private, true);
  assert.equal(rows[1].ends_at, '2026-12-13T19:00:00.000Z');
  assert.equal((await importPayload(rows[0], false)).location, '');
  assert.equal((await importPayload(rows[0], true)).location, 'Home');
});

test('repeat expansion handles exceptions, cancellations, and skipped dates', () => {
  const data = calendar(
    ['UID:repeat', 'DTSTART:20261201T180000Z', 'DURATION:PT1H', 'RRULE:FREQ=DAILY', 'EXDATE:20261202T180000Z', 'SUMMARY:Practice'],
    ['UID:repeat', 'RECURRENCE-ID:20261203T180000Z', 'DTSTART:20261203T200000Z', 'DURATION:PT1H', 'SUMMARY:Moved practice'],
    ['UID:repeat', 'RECURRENCE-ID:20261204T180000Z', 'STATUS:CANCELLED'],
  );
  const { rows, issues, recurring } = expandCalendar(data, '2026-12-05');
  assert.deepEqual(issues, []);
  assert.equal(recurring, 1);
  assert.deepEqual(rows.map(row => row.starts_at), [
    '2026-12-01T18:00:00.000Z', '2026-12-03T20:00:00.000Z', '2026-12-05T18:00:00.000Z',
  ]);
  assert.match(rows[1].key, /2026-12-03T18:00:00/);
});

test('a named time zone preserves wall-clock times through a daylight-saving transition', () => {
  const data = calendar([
    'UID:timezone', 'DTSTART;TZID=America/Chicago:20260307T090000', 'RRULE:FREQ=DAILY;COUNT=3',
    'DURATION:PT1H', 'SUMMARY:Breakfast',
  ]);
  const { rows, issues } = expandCalendar(data, '2026-12-31');
  assert.deepEqual(issues, []);
  assert.deepEqual(rows.map(row => row.starts_at), [
    '2026-03-07T15:00:00.000Z', '2026-03-08T14:00:00.000Z', '2026-03-09T14:00:00.000Z',
  ]);
});

test('changes to a previously imported event keep the same deduplication key', async () => {
  const [first, updated] = ['Dinner', 'Moved dinner'].map((name, index) =>
    expandCalendar(calendar(['UID:stable', 'DTSTART:2026121' + (index + 2) + 'T190000Z', 'SUMMARY:' + name]), '2026-12-10').rows[0]);
  assert.equal((await importPayload(first, true)).calendar_import_key, (await importPayload(updated, true)).calendar_import_key);
});

test('invalid or unfamiliar time zones are reported without discarding valid events', () => {
  const result = expandCalendar(calendar(
    ['UID:bad', 'DTSTART;TZID=Lost/Zone:20261208T120000', 'SUMMARY:Wrong zone'],
    ['UID:good', 'DTSTART:20261208T120000Z', 'SUMMARY:Valid'],
  ), '2026-12-31');
  assert.deepEqual(result.rows.map(row => row.title), ['Valid']);
  assert.equal(result.issues[0].name, 'Wrong zone');
});

test('additional recurrence dates include the first occurrence and preserve period lengths', () => {
  const data = calendar([
    'UID:dates', 'DTSTART:20261208T180000Z', 'DURATION:PT1H', 'RDATE:20261210T180000Z',
    'RDATE;VALUE=PERIOD:20261212T180000Z/20261212T203000Z', 'SUMMARY:Practice',
  ]);
  const { rows, issues } = expandCalendar(data, '2026-12-31');
  assert.deepEqual(issues, []);
  assert.deepEqual(rows.map(row => [row.starts_at, row.ends_at]), [
    ['2026-12-08T18:00:00.000Z', '2026-12-08T19:00:00.000Z'],
    ['2026-12-10T18:00:00.000Z', '2026-12-10T19:00:00.000Z'],
    ['2026-12-12T18:00:00.000Z', '2026-12-12T20:30:00.000Z'],
  ]);
});
