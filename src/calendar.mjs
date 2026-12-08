import { deleteRow, putRow, readTable, rpc } from './auth.mjs';
import { availability, rankDates, statuses } from './scheduling.mjs';
import { shiftConflicts } from './shift-conflicts.mjs';
import { button, card, field, form, node, select } from './ui.mjs';

export function today() {
  return new Date().toLocaleDateString('sv-SE');
}

const statusLabels = [['available', 'Available'], ['unavailable', 'Working'], ['tentative', 'Possible overtime'], ['unknown', 'Unknown']];
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function clock(minutes) {
  return [Math.floor(minutes % 1440 / 60), minutes % 60].map(part => String(part).padStart(2, '0')).join(':');
}

function minute(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export async function sharedSchedules(groupId) {
  const filters = { group_id: groupId };
  const [rotations, shifts, overrides, holidays] = await Promise.all(
    ['work_schedules', 'rotation_shifts', 'schedule_overrides', 'employer_holidays'].map(table => readTable(table, filters)),
  );
  const users = new Map();
  for (const row of [...rotations, ...overrides, ...holidays]) {
    if (!users.has(row.user_id)) users.set(row.user_id, { overrides: {}, holidays: [], holidayLabels: {}, shifts: [] });
  }
  for (const row of rotations) {
    Object.assign(users.get(row.user_id), { anchor: row.anchor, rotation: row.rotation, timezone: row.timezone });
  }
  for (const row of shifts) {
    const schedule = users.get(row.user_id);
    if (row.cycle_day < schedule?.rotation?.length) {
      schedule.shifts[row.cycle_day] = { start: row.start_minute, end: row.end_minute };
    }
  }
  for (const row of overrides) users.get(row.user_id).overrides[row.day] = row.status;
  for (const row of holidays) {
    const schedule = users.get(row.user_id);
    schedule.holidays.push(row.day);
    schedule.holidayLabels[row.day] = row.label;
  }
  return users;
}

function oldSchedule() {
  try {
    const value = JSON.parse(localStorage.getItem('fg-schedule'));
    if (value?.anchor && value.rotation?.length && value.rotation.every(status => statuses.includes(status))) return value;
  } catch {}
  return null;
}

function dayEditor(container, entries) {
  container.replaceChildren();
  const add = (status, shift) => {
    const row = node('div', { className: 'shift-row' },
      select('Day status', 'status', statusLabels, status),
      field('Shift starts', 'shift-start', { type: 'time', value: shift ? clock(shift.start) : '' }),
      field('Shift ends', 'shift-end', { type: 'time', value: shift ? clock(shift.end) : '' }),
    );
    row.append(button('Remove day', () => {
      if (container.children.length > 1) row.remove();
    }));
    container.append(row);
  };
  entries.rotation.forEach((status, index) => add(status, entries.shifts?.[index]));
  return button('Add cycle day', () => {
    if (container.children.length < 366) add('available');
  });
}

export async function schedulePage(ctx) {
  const own = (await sharedSchedules(ctx.group.id)).get(ctx.user.id);
  const schedule = own?.rotation ? own : oldSchedule() ?? { anchor: today(), rotation: ['unavailable', 'available'] };
  const rows = node('div', { className: 'cycle-days' });
  const addDay = dayEditor(rows, schedule);
  const ownKeys = { group_id: ctx.group.id, user_id: ctx.user.id };
  const editor = form('Save rotation', async values => {
    const rotation = [];
    const shifts = [];
    for (const row of rows.children) {
      const status = row.querySelector('[name=status]').value;
      const start = row.querySelector('[name=shift-start]').value;
      const end = row.querySelector('[name=shift-end]').value;
      rotation.push(status);
      if (!start && !end) continue;
      if (!start || !end || start === end) throw Error('Enter two different times for each timed shift.');
      const from = minute(start);
      const to = minute(end);
      shifts.push({ cycle_day: rotation.length - 1, start_minute: from, end_minute: to < from ? to + 1440 : to });
    }
    await rpc('save_work_rotation', {
      p_group: ownKeys.group_id, p_anchor: values.anchor, p_timezone: values.timezone, p_rotation: rotation, p_shifts: shifts,
    });
    return 'Rotation saved for this family.';
  },
  field('First day of the cycle', 'anchor', { type: 'date', required: true, value: schedule.anchor }),
  field('Work time zone', 'timezone', { required: true, value: schedule.timezone || timeZone }),
  node('p', { className: 'muted' }, 'Leave both times blank for an all-day status. An earlier end time finishes the following day.'),
  rows, addDay);
  const dates = Object.entries(own?.overrides ?? {}).sort();
  const holidays = [...(own?.holidays ?? [])].sort();
  const remove = (table, day) => ctx.action(async () => {
    await deleteRow(table, { ...ownKeys, day });
    await ctx.reload();
  });
  return [
    card('Work rotation', editor),
    card('Schedule exceptions',
      form('Save exception', async values => {
        await putRow('schedule_overrides', { ...ownKeys, day: values.day }, { status: values.status });
        await ctx.reload();
      }, field('Date', 'day', { type: 'date', required: true }), select('Availability', 'status', statusLabels)),
      node('ul', { className: 'records' }, dates.map(([day, status]) =>
        node('li', {}, day + ' · ' + status, button('Remove', remove('schedule_overrides', day)))))),
    card('Employer holidays',
      form('Save holiday', async values => {
        await putRow('employer_holidays', { ...ownKeys, day: values.day }, { label: values.label.trim() || 'Employer holiday' });
        await ctx.reload();
      }, field('Date', 'day', { type: 'date', required: true }), field('Holiday name', 'label', { maxLength: 150 })),
      node('ul', { className: 'records' }, holidays.map(day =>
        node('li', {}, day + ' · ' + own.holidayLabels[day], button('Remove', remove('employer_holidays', day)))))),
  ];
}

const formatters = new Map();
function zoned(instant, zone) {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }));
  }
  const values = Object.fromEntries(formatters.get(zone).formatToParts(instant).map(part => [part.type, part.value]));
  return { date: values.year + '-' + values.month + '-' + values.day, minute: Number(values.hour) * 60 + Number(values.minute) };
}

const priority = ['unavailable', 'unknown', 'tentative', 'available'];
function intervalSegments(start, end, zone) {
  // Split at changes in the local clock, including daylight-saving transitions.
  const segments = [];
  for (let instant = start.getTime(); instant < end.getTime(); instant += 60000) {
    const { date, minute: from } = zoned(instant, zone);
    const previous = segments.at(-1);
    if (previous?.date === date && previous.end === from) previous.end++;
    else segments.push({ date, from, end: from + 1 });
  }
  return segments;
}

export function intervalAvailability(start, end, schedule, segmentsByZone = new Map()) {
  if (!schedule) return 'unknown';
  const zone = schedule.timezone || timeZone;
  if (!segmentsByZone.has(zone)) segmentsByZone.set(zone, intervalSegments(start, end, zone));
  const states = segmentsByZone.get(zone).map(({ date, from, end: to }) => shiftConflicts(date, from, to, schedule));
  return priority.find(status => states.includes(status)) ?? 'unknown';
}

function rankTimed(start, end, from, to, roster, schedules) {
  const options = rankDates(start, end, []);
  if (options.length > 31) throw Error('Choose a range of up to 31 days for timed searches.');
  return options.map(({ date }) => {
    const startInstant = new Date(date + 'T' + from);
    const endInstant = new Date(date + 'T' + to);
    if (to < from) endInstant.setDate(endInstant.getDate() + 1);
    if (endInstant <= startInstant) throw Error('Choose different valid times.');
    const byZone = new Map();
    const attendees = roster.map(member => {
      const status = intervalAvailability(startInstant, endInstant, schedules.get(member.user_id), byZone);
      return { id: member.user_id, status, required: member.required };
    });
    return { date, attendees, ...ranking(attendees) };
  }).sort(compareOptions);
}

function ranking(attendees) {
  return {
    requiredUnavailable: attendees.filter(person => person.required && person.status === 'unavailable').length,
    requiredUnconfirmed: attendees.filter(person => person.required && person.status !== 'available').length,
    available: attendees.filter(person => person.status === 'available').length,
    tentative: attendees.filter(person => person.status === 'tentative').length,
  };
}

function compareOptions(a, b) {
  return a.requiredUnavailable - b.requiredUnavailable || a.requiredUnconfirmed - b.requiredUnconfirmed
    || b.available - a.available || b.tentative - a.tentative || a.date.localeCompare(b.date);
}

export async function plannerPage(ctx) {
  const schedules = await sharedSchedules(ctx.group.id);
  const results = node('ol', { className: 'planner-results' });
  const checks = ctx.roster.map(member => node('label', { className: 'check' },
    node('input', { type: 'checkbox', name: 'required-' + member.user_id, checked: true }),
    ctx.name(member.user_id)));
  return [card('Find a date',
    form('Rank dates', values => {
      const roster = ctx.roster.map(person => ({ ...person, required: Boolean(values['required-' + person.user_id]) }));
      if (Boolean(values.from) !== Boolean(values.to)) throw Error('Enter both times or leave both blank.');
      const dates = values.from ? rankTimed(values.start, values.end, values.from, values.to, roster, schedules)
        : rankDates(values.start, values.end, []).map(({ date }) => {
          const attendees = roster.map(person => {
            const schedule = schedules.get(person.user_id);
            const status = schedule?.overrides[date] ?? (schedule?.holidays.includes(date) ? 'available' : availability(date, schedule));
            return { id: person.user_id, required: person.required, status };
          });
          return { date, attendees, ...ranking(attendees) };
        }).sort(compareOptions);
      results.replaceChildren(...dates.slice(0, 31).map(({ date, attendees, available }) =>
        node('li', {}, node('strong', {}, date + ' · ' + available + ' available'), node('ul', {}, attendees.map(person =>
          node('li', {}, ctx.name(person.id) + ' · ' + (statusLabels.find(([key]) => key === person.status)?.[1] ?? person.status)))))));
      return dates.length > 31 ? 'Showing the 31 highest-ranked dates.' : '';
    },
    node('div', { className: 'form-grid' },
      field('From date', 'start', { type: 'date', required: true, value: today() }),
      field('To date', 'end', { type: 'date', required: true, value: today() }),
      field('Event start (' + timeZone + ')', 'from', { type: 'time' }),
      field('Event end', 'to', { type: 'time' })),
    node('details', {}, node('summary', {}, 'Required attendees'), checks)),
    results)];
}
