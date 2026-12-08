// Parse event details on the device. Unsupported recurrence rules do not create extra events.
function textValue(raw) {
  return raw.replace(/\\([nN,;\\])/g, (_, char) => char.toLowerCase() === 'n' ? '\n' : char);
}

function formattedWallTime(instant, zone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant);
  const p = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Date.parse(p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second + 'Z');
}

export function parseDate(value, zone) {
  const parts = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value);
  if (!parts) throw Error('This event uses an unsupported calendar date.');
  const [, year, month, day, hour = '00', min = '00', sec = '00', utc] = parts;
  const wall = year + '-' + month + '-' + day + 'T' + hour + ':' + min + ':' + sec;
  const ms = Date.parse(wall + 'Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== wall) throw Error('This event includes an invalid date.');
  if (utc) return new Date(ms).toISOString();
  if (!zone) {
    const local = new Date(wall);
    if (local.getHours() !== Number(hour)) throw Error('This event falls in a missing daylight-saving hour.');
    return local.toISOString();
  }
  const candidates = new Set();
  try {
    for (const sample of [ms - 86400000, ms, ms + 86400000]) {
      const candidate = ms - (formattedWallTime(sample, zone) - sample);
      if (formattedWallTime(candidate, zone) === ms) candidates.add(candidate);
    }
  } catch {
    throw Error('Unrecognized calendar time zone: ' + zone);
  }
  if (!candidates.size) throw Error('This event falls in a missing daylight-saving hour.');
  return new Date(Math.min(...candidates)).toISOString();
}

export function parseCalendar(text) {
  const drafts = [];
  let current;
  let depth = 0;
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (line === 'BEGIN:VEVENT') {
      if (drafts.length >= 200) throw Error('Choose a calendar file with up to 200 events.');
      current = {};
      depth = 0;
    } else if (line === 'END:VEVENT' && current) {
      const { summary, description, location, dtstart, dtend, rrule, rdate } = current;
      const draft = {
        title: textValue(summary?.value ?? '').slice(0, 150),
        description: textValue(description?.value ?? '').slice(0, 4000),
        location: textValue(location?.value ?? '').slice(0, 300),
        recurring: Boolean(rrule || rdate),
        allDay: Boolean(dtstart && !dtstart.value.includes('T')),
      };
      try {
        draft.starts_at = dtstart ? parseDate(dtstart.value, dtstart.zone) : null;
        draft.ends_at = dtend ? parseDate(dtend.value, dtend.zone) : null;
      } catch (error) { draft.error = error.message; }
      drafts.push(draft);
      current = null;
    } else if (current) {
      if (line.startsWith('BEGIN:')) depth++;
      else if (line.startsWith('END:')) depth--;
      else if (depth === 0) {
        const property = /^([A-Z-]+)((?:;(?:"[^"]*"|[^:"])*)?):(.*)$/i.exec(line);
        if (!property) continue;
        const [, name, parameters, value] = property;
        const key = name.toLowerCase();
        if (!['summary', 'description', 'location', 'dtstart', 'dtend', 'rrule', 'rdate'].includes(key) || current[key]) continue;
        const zone = /(?:^|;)TZID=(?:"([^"]+)"|([^;]+))/i.exec(parameters);
        current[key] = { value, zone: zone?.[1] ?? zone?.[2] };
      }
    }
  }
  if (!drafts.length) throw Error('No events found in this calendar file.');
  return drafts;
}
