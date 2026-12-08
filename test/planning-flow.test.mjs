import assert from 'node:assert/strict';
import test from 'node:test';
import { eventLink, readEventLink, withoutEventLink } from '../src/event-links.mjs';
import { plannedEventTimes } from '../src/planned-event.mjs';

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
