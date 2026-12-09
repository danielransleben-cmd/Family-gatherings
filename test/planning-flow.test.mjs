import assert from 'node:assert/strict';
import test from 'node:test';
import { eventLink, readEventLink, withoutEventLink } from '../src/event-links.mjs';
import { eventOccursOn, nextCalendarEvent } from '../src/events.mjs';
import { plannerEventTiming, plannedEventTimes } from '../src/planned-event.mjs';

const family = '8cd60ea7-486a-46de-b8c9-c738c478466e';
const event = '391b02bb-d78d-47dd-b979-964932ea1086';
const base = 'https://example.com/Family-gatherings/index.html?temporary=1#invite=fixture';

test('a shared event link round-trips its family and event and excludes invitation fragments', () => {
  const link = eventLink(base, family, event);
  assert.equal(link.pathname, '/Family-gatherings/');
  assert.deepEqual(readEventLink(link), { groupId: family, eventId: event });
  assert.equal(link.hash, '');
  assert.equal(link.searchParams.get('temporary'), null);
  assert.equal(readEventLink(withoutEventLink(link)), null);
});

test('an incomplete or malformed event link does not select a family or event', () => {
  assert.equal(readEventLink('https://example.com/?event=' + event), null);
  assert.equal(readEventLink('https://example.com/?family=' + family + '&event=other'), null);
});

test('planning overnight keeps the selected date and moves the end to the next day', () => {
  assert.deepEqual(plannedEventTimes('2026-12-31', '22:00', '02:00'), {
    starts_at: new Date('2026-12-31T22:00').toISOString(),
    ends_at: new Date('2027-01-01T02:00').toISOString(),
  });
  assert.equal(plannedEventTimes('2026-12-31', '22:00').ends_at, null);
  assert.throws(() => plannedEventTimes('2026-12-31', '', '02:00'), /start time/);
});

test('a date picked without a time is saved as an all-day event', () => {
  assert.deepEqual(plannerEventTiming('2026-12-08', '', ''), {
    starts_at: '2026-12-08T00:00:00.000Z', ends_at: null, all_day: true,
  });
  assert.deepEqual(plannerEventTiming('', '', ''), { starts_at: null, ends_at: null, all_day: false });
  assert.throws(() => plannerEventTiming('', '18:30', ''), /Choose a date/);
  assert.throws(() => plannerEventTiming('2026-12-08', '', '18:30'), /Choose a start time/);
});

test('the calendar shows all-day spans and local overnight events on the right days', () => {
  const allDay = { all_day: true, starts_at: '2026-12-08T00:00:00Z', ends_at: '2026-12-10T00:00:00Z' };
  assert.equal(eventOccursOn(allDay, '2026-12-07'), false);
  assert.equal(eventOccursOn(allDay, '2026-12-08'), true);
  assert.equal(eventOccursOn(allDay, '2026-12-09'), true);
  assert.equal(eventOccursOn(allDay, '2026-12-10'), false);
  const timed = { starts_at: new Date('2026-12-08T23:00').toISOString(), ends_at: new Date('2026-12-09T01:00').toISOString() };
  assert.equal(eventOccursOn(timed, '2026-12-08'), true);
  assert.equal(eventOccursOn(timed, '2026-12-09'), true);
  assert.equal(eventOccursOn({ ...timed, status: 'cancelled' }, '2026-12-09'), false);
});


test('the next event skips past and cancelled events and can fall in a later month', () => {
  const now = new Date('2026-12-29T18:00');
  const future = { status: 'planning', starts_at: new Date('2027-01-02T18:00').toISOString() };
  const events = [
    { status: 'confirmed', starts_at: new Date('2027-01-08T18:00').toISOString() },
    { status: 'cancelled', starts_at: new Date('2026-12-30T18:00').toISOString() },
    future,
    { status: 'confirmed', starts_at: new Date('2026-12-29T09:00').toISOString() },
    { status: 'planning', starts_at: null },
  ];
  assert.equal(nextCalendarEvent(events, now), future);
  assert.equal(nextCalendarEvent(events, new Date('2027-02-01T00:00')), undefined);
});

test('an all-day event on the current date is still eligible for the calendar preview', () => {
  const now = new Date('2026-12-29T18:00');
  const allDay = { status: 'confirmed', all_day: true, starts_at: '2026-12-29T00:00:00Z' };
  assert.equal(nextCalendarEvent([allDay], now), allDay);
});
