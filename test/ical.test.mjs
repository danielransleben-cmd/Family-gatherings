import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCalendar } from '../src/ical.mjs';

const calendar = (...lines) => ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');

test('imports a calendar event with escaped, folded text and a named time zone', () => {
  const [event] = parseCalendar(calendar(
    'SUMMARY:Family\\, friends and ',
    ' neighbors',
    'DESCRIPTION:First line\\nSecond line',
    'DTSTART;TZID=America/Chicago:20261213T173000',
    'DTEND:20261214T013000Z',
    'BEGIN:VALARM',
    'DESCRIPTION:Reminder',
    'END:VALARM',
  ));
  assert.equal(event.title, 'Family, friends and neighbors');
  assert.equal(event.description, 'First line\nSecond line');
  assert.equal(event.starts_at, '2026-12-13T23:30:00.000Z');
  assert.equal(event.ends_at, '2026-12-14T01:30:00.000Z');
});

test('invalid event dates are identified for manual correction', () => {
  const [event] = parseCalendar(calendar('SUMMARY:Fix time', 'DTSTART:20260230T220000Z'));
  assert.match(event.error, /invalid date/);
  assert.equal(event.title, 'Fix time');
});

test('recurrences are flagged and never expanded', () => {
  const [event] = parseCalendar(calendar('SUMMARY:Repeat', 'DTSTART;VALUE=DATE:20261213', 'RRULE:FREQ=WEEKLY'));
  assert.equal(event.recurring, true);
  assert.equal(event.allDay, true);
});
