import ICAL from './vendor/ical-2.2.1.mjs';
import { parseDate } from './ical.mjs';

export const maxCalendarEvents = 20000;
export const calendarBatchSize = 60;
const dayMs = 86400000;

function cleanText(value, limit) {
  return Array.from(String(value ?? '').replace(/\u0000/g, '').trim()).slice(0, limit).join('');
}

function instant(time) {
  if (!time) throw Error('Missing start date.');
  if (time.isDate) return time.toString() + 'T00:00:00.000Z';
  if (time.zone === ICAL.Timezone.localTimezone) return parseDate(time.toICALString());
  return new Date(time.toUnixTime() * 1000).toISOString();
}

function described(item, original, property) {
  return item.component.getFirstPropertyValue(property) ?? original.component.getFirstPropertyValue(property);
}

function occurrenceKey(time) {
  return time.isDate ? time.toString() : instant(time);
}

function calendarEvent(original, detail) {
  const { item, startDate, endDate, recurrenceId } = detail;
  const status = String(described(item, original, 'status') ?? '').toUpperCase();
  if (status === 'CANCELLED') return null;
  const starts_at = instant(startDate);
  const end = instant(endDate);
  if (end < starts_at) throw Error('Event end precedes the start.');
  const title = cleanText(described(item, original, 'summary'), 150) || 'Untitled calendar event';
  const description = cleanText(described(item, original, 'description'), 4000);
  const location = cleanText(described(item, original, 'location'), 300);
  const ends_at = end === starts_at ? null : end;
  const key = original.uid ? JSON.stringify([original.uid, recurrenceId ? occurrenceKey(recurrenceId) : null])
    : JSON.stringify([title, starts_at, ends_at, location]);
  const privacy = String(described(item, original, 'class') ?? '').toUpperCase();
  return {
    key, title, description, location, starts_at, ends_at, all_day: startDate.isDate,
    private: ['PRIVATE', 'CONFIDENTIAL'].includes(privacy),
  };
}

function registerZones(calendar, components) {
  ICAL.TimezoneService.reset();
  for (const component of calendar.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(component);
  // Some exports reference an IANA identifier without including its VTIMEZONE.
  for (const component of components) {
    for (const property of component.getAllProperties()) {
      const tzid = property.getParameter('tzid');
      if (typeof tzid !== 'string' || ICAL.TimezoneService.has(tzid)) continue;
      try { new Intl.DateTimeFormat(undefined, { timeZone: tzid }); }
      catch { continue; }
      const zone = new ICAL.Timezone({ tzid });
      zone.utcOffset = time => {
        const wall = time.toString().replace(/Z$/, '');
        const localAsUTC = Date.parse(wall + 'Z');
        // RFC 5545 chooses the offset before a forward clock jump.
        let actual;
        try { actual = Date.parse(parseDate(time.toICALString(), tzid)); }
        catch {
          const yesterday = new Date(localAsUTC - dayMs).toISOString().slice(0, 19);
          const raw = yesterday.replace(/[-:]/g, '');
          actual = Date.parse(parseDate(raw, tzid)) + dayMs;
        }
        return (localAsUTC - actual) / 1000;
      };
      ICAL.TimezoneService.register(zone);
    }
  }
}

function assertZones(component) {
  for (const property of component.getAllProperties()) {
    const tzid = property.getParameter('tzid');
    if (typeof tzid === 'string' && !ICAL.TimezoneService.has(tzid)) {
      throw Error('Unknown calendar time zone.');
    }
  }
}

function recordDetails(event, recurrenceId = null) {
  return { item: event, startDate: event.startDate, endDate: event.endDate, recurrenceId };
}

export function expandCalendar(text, repeatThrough) {
  const data = ICAL.parse(text.replace(/^\uFEFF/, ''));
  const calendar = new ICAL.Component(data);
  if (calendar.name !== 'vcalendar') throw Error('Choose an .ics calendar file.');
  const components = calendar.getAllSubcomponents('vevent');
  if (!components.length) throw Error('No events found in this calendar file.');
  if (components.length > maxCalendarEvents) throw Error('This file exceeds the 20,000-event import limit.');
  const entries = new Map();
  const issues = [];
  const masters = new Map();
  const detached = new Map();
  let cancelled = 0;
  let recurring = 0;
  let iterations = 0;
  try {
    registerZones(calendar, components);
    for (const component of components) {
      const uid = component.getFirstPropertyValue('uid');
      if (uid && component.hasProperty('recurrence-id')) {
        if (!detached.has(uid)) detached.set(uid, []);
        detached.get(uid).push(component);
      } else {
        const key = uid ?? component;
        const previous = masters.get(key);
        if (!previous || (component.getFirstPropertyValue('sequence') ?? 0) >= (previous.getFirstPropertyValue('sequence') ?? 0)) {
          masters.set(key, component);
        }
      }
    }
    const add = (original, detail) => {
      const row = calendarEvent(original, detail);
      if (!row) cancelled++;
      else entries.set(row.key, row);
      if (entries.size > maxCalendarEvents) throw RangeError('This file exceeds the 20,000-event import limit. Choose an earlier end date or split the calendar export.');
    };
    const report = (component, error) => {
      if (error instanceof RangeError && error.message.includes('import limit')) throw error;
      issues.push({ name: cleanText(component.getFirstPropertyValue('summary'), 150) || 'Untitled calendar event',
        problem: error.message || 'Invalid event.' });
    };
    for (const [uid, component] of masters) {
      try {
        if (String(component.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED') {
          cancelled++;
          continue;
        }
        assertZones(component);
        const exceptions = detached.get(uid) ?? [];
        const validExceptions = [];
        for (const exception of exceptions) {
          try {
            assertZones(exception);
            const event = new ICAL.Event(exception);
            if (!event.startDate && String(exception.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED') {
              event.startDate = event.recurrenceId;
            }
            validExceptions.push(event);
          } catch (error) { report(exception, error); }
        }
        // The recurrence iterator expects times. Handle RDATE periods separately to preserve their own end times.
        const periodProperties = component.getAllProperties('rdate').filter(property => property.type === 'period');
        const periods = periodProperties.flatMap(property => property.getValues());
        for (const property of periodProperties) component.removeProperty(property);
        const event = new ICAL.Event(component, { strictExceptions: true, exceptions: validExceptions });
        if (!event.isRecurring() && !periods.length) {
          add(event, recordDetails(event));
          continue;
        }
        recurring++;
        const excluded = new Set(component.getAllProperties('exdate').flatMap(property => property.getValues()).map(occurrenceKey));
        const periodEnds = new Map(periods.map(period => [occurrenceKey(period.start), period.getEnd()]));
        const processed = new Set();
        const addOccurrence = time => {
          if (!time || time.toString().slice(0, 10) > repeatThrough) return;
          const key = occurrenceKey(time);
          if (excluded.has(key) || processed.has(key)) return;
          processed.add(key);
          const detail = event.getOccurrenceDetails(time);
          if (detail.item === event && periodEnds.has(key)) detail.endDate = periodEnds.get(key);
          add(event, detail);
        };
        addOccurrence(event.startDate);
        if (event.isRecurring()) {
          const iterator = event.iterator();
          for (let next = iterator.next(); next; next = iterator.next()) {
            if (++iterations > maxCalendarEvents * 2) throw RangeError('Repeating events exceed the import limit. Choose an earlier end date.');
            if (next.toString().slice(0, 10) > repeatThrough) break;
            addOccurrence(next);
          }
        }
        for (const period of periods) addOccurrence(period.start);
        for (const exception of validExceptions) {
          try {
            if (processed.has(occurrenceKey(exception.recurrenceId))) continue;
            if (exception.startDate?.toString().slice(0, 10) > repeatThrough) continue;
            add(event, recordDetails(exception, exception.recurrenceId));
          } catch (error) { report(exception.component, error); }
        }
      } catch (error) { report(component, error); }
    }
    for (const [uid, exceptions] of detached) {
      if (masters.has(uid)) continue;
      for (const component of exceptions) {
        try {
          assertZones(component);
          const exception = new ICAL.Event(component);
          add(exception, recordDetails(exception, exception.recurrenceId));
        } catch (error) { report(component, error); }
      }
    }
  } finally {
    ICAL.TimezoneService.reset();
  }
  return { rows: [...entries.values()], issues, cancelled, recurring };
}

export async function importPayload(row, includeDetails) {
  const bytes = new TextEncoder().encode(row.key);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const calendar_import_key = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
  return {
    calendar_import_key, title: row.title,
    description: includeDetails ? row.description : '', location: includeDetails ? row.location : '',
    starts_at: row.starts_at, ends_at: row.ends_at, all_day: row.all_day,
  };
}
