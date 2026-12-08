import { deleteRow, insertRow, putRow, readTable, rpc, updateRow } from './auth.mjs';
import { rankDates } from './scheduling.mjs';
import { blockDescription, blockedFor, occursOn, ordinals, weekendSpans } from './availability-blocks.mjs';
import { availabilityMonth } from './availability-month.mjs';
import { holidayDates } from './holidays.mjs';
import { patterns, recognizeSchedule, shiftMinutes, simpleRotation, weekdays } from './schedule-options.mjs';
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

export async function sharedSchedules(groupId) {
  const filters = { group_id: groupId };
  const [rotations, shifts, overrides, holidays, blocks] = await Promise.all(
    ['work_schedules', 'rotation_shifts', 'schedule_overrides', 'employer_holidays', 'availability_blocks'].map(table => readTable(table, filters)),
  );
  const users = new Map();
  for (const row of [...rotations, ...overrides, ...holidays, ...blocks]) {
    if (!users.has(row.user_id)) users.set(row.user_id, { overrides: {}, holidays: [], holidayLabels: {}, shifts: [], blocks: [] });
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
  for (const block of blocks) users.get(block.user_id).blocks.push(block);
  return users;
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

function rotationEditor(ctx, schedule) {
  const initial = recognizeSchedule(schedule);
  const rows = node('div', { className: 'cycle-days' });
  const addDay = dayEditor(rows, schedule ?? { rotation: ['unavailable', 'available'] });
  const pattern = select('Work pattern', 'pattern', patterns, initial.pattern);
  const workdays = node('fieldset', { className: 'schedule-fieldset weekday-options' },
    node('legend', {}, 'Workdays'),
    weekdays.map((day, index) => node('label', { className: 'check weekday' },
      node('input', { type: 'checkbox', value: String(index), checked: (initial.workdays ?? [0, 1, 2, 3, 4]).includes(index) }),
      day)));
  const shiftTimes = node('fieldset', { className: 'schedule-fieldset form-grid' },
    field('Shift starts', 'shift-start', { type: 'time', required: true, value: initial.shift ? clock(initial.shift.start) : '' }),
    field('Shift ends', 'shift-end', { type: 'time', required: true, value: initial.shift ? clock(initial.shift.end) : '' }));
  const custom = node('fieldset', { className: 'schedule-fieldset' },
    node('legend', {}, 'Days in your cycle'),
    node('p', { className: 'muted' }, 'Leave both times blank for an all-day status.'), rows, addDay);
  const anchor = node('input', { name: 'anchor', type: 'date', required: true, value: schedule?.anchor ?? today() });
  const anchorText = node('span');
  const updateMode = () => {
    const mode = pattern.querySelector('select').value;
    workdays.hidden = workdays.disabled = mode !== 'weekly';
    shiftTimes.hidden = shiftTimes.disabled = mode === 'custom';
    custom.hidden = custom.disabled = mode !== 'custom';
    anchorText.textContent = mode === 'weekly' ? 'Schedule starts' : mode === 'custom' ? 'First day of the cycle' : 'First workday of the cycle';
  };
  pattern.onchange = updateMode;
  updateMode();
  return form('Save work schedule', async values => {
    let data;
    if (values.pattern === 'custom') {
      const rotation = [];
      const shifts = [];
      for (const [cycle_day, row] of Array.from(rows.children).entries()) {
        rotation.push(row.querySelector('[name=status]').value);
        const start = row.querySelector('[name=shift-start]').value;
        const end = row.querySelector('[name=shift-end]').value;
        if (start || end) shifts.push({ cycle_day, ...shiftMinutes(start, end) });
      }
      data = { rotation, shifts };
    } else {
      const days = Array.from(workdays.querySelectorAll('input:checked'), input => Number(input.value));
      data = simpleRotation(values.pattern, values.anchor, days, shiftMinutes(values['shift-start'], values['shift-end']));
    }
    await rpc('save_work_rotation', {
      p_group: ctx.group.id, p_anchor: values.anchor, p_timezone: values.timezone, p_rotation: data.rotation, p_shifts: data.shifts,
    });
    return 'Work schedule saved.';
  },
  pattern, workdays, shiftTimes, custom, node('label', {}, anchorText, anchor),
  node('p', { className: 'muted' }, 'An end time earlier than the start finishes the next day.'),
  node('details', {}, node('summary', {}, 'Work time zone'),
    field('Time zone', 'timezone', { required: true, value: schedule?.timezone || timeZone })));
}

const holidayFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
});

function holidayEditor(own, ownKeys) {
  const saved = new Map(Object.entries(own?.holidayLabels ?? {}));
  const pending = new Map();
  const thisYear = Number(today().slice(0, 4));
  const year = field('Year', 'year', { type: 'number', min: 1900, max: 9998, step: 1, required: true, value: String(thisYear) });
  const yearInput = year.querySelector('input');
  const choices = node('fieldset', { className: 'schedule-fieldset holiday-options' }, node('legend', {}, 'Days you have off'));
  const showYear = () => {
    if (!yearInput.validity.valid) {
      choices.replaceChildren(node('legend', {}, 'Days you have off'), node('p', {}, 'Enter a year from 1900 to 9998.'));
      return;
    }
    const selectedYear = yearInput.valueAsNumber;
    const rows = holidayDates(selectedYear);
    const listed = new Set(rows.map(row => row.day));
    for (const [day, label] of saved) {
      if (day.startsWith(String(selectedYear) + '-') && !listed.has(day)) rows.push({ day, label });
    }
    rows.sort((a, b) => a.day.localeCompare(b.day));
    choices.replaceChildren(node('legend', {}, 'Days you have off'), ...rows.map(({ day, label }) => {
      const checkbox = node('input', { type: 'checkbox', checked: pending.get(day)?.checked ?? saved.has(day) });
      checkbox.onchange = () => {
        if (checkbox.checked === saved.has(day)) pending.delete(day);
        else pending.set(day, { label, checked: checkbox.checked });
      };
      return node('label', { className: 'check holiday-option' }, checkbox,
        node('span', {}, node('strong', {}, saved.get(day) ?? label),
          node('span', { className: 'muted' }, holidayFormatter.format(new Date(day + 'T00:00:00Z')))));
    }));
  };
  year.onchange = showYear;
  showYear();
  return form('Save holidays', async () => {
    const changes = [...pending];
    if (!changes.length) return 'No holiday changes to save.';
    choices.disabled = yearInput.disabled = true;
    try {
      for (const [day, { checked, label }] of changes) {
        if (checked) {
          await putRow('employer_holidays', { ...ownKeys, day }, { label });
          saved.set(day, label);
        } else {
          const filters = { ...ownKeys, day };
          if ((await readTable('employer_holidays', filters)).length) await deleteRow('employer_holidays', filters);
          saved.delete(day);
        }
        pending.delete(day);
      }
      return 'Holidays saved.';
    } finally {
      choices.disabled = yearInput.disabled = false;
      showYear();
    }
  }, year, node('p', { className: 'muted' }, 'Check the dates your employer gives you off, including observed dates when applicable.'), choices);
}

function plansEditor(ctx, own, ownKeys) {
  const audience = select('Who is unavailable?', 'audience', [['self', 'I’m unavailable'], ['kids', 'Kids are away']]);
  const type = select('Repeats', 'repeat', [['once', 'One time'], ['weekends', 'Selected weekends each month']], 'once');
  const firstDay = node('input', { name: 'first', type: 'date', required: true, value: today() });
  const lastDay = node('input', { name: 'last', type: 'date' });
  const endHint = node('span');
  const startsOn = select('Weekend starts on', 'weekend', weekendSpans, '5');
  const weekends = node('fieldset', { className: 'schedule-fieldset' },
    node('legend', {}, 'Which weekends?'),
    node('div', { className: 'weekday-options' }, ordinals.map((label, index) =>
      node('label', { className: 'check weekday' },
        node('input', { type: 'checkbox', value: String(index + 1) }), label))),
    startsOn,
    node('p', { className: 'muted' }, 'Weekends are counted by their first day, even when they run into the next month.'));
  const mode = type.querySelector('select');
  const who = audience.querySelector('select');
  const weekendStart = startsOn.querySelector('select');
  const choices = [...weekends.querySelectorAll('input')];
  const list = node('ul', { className: 'records' });
  const editing = node('h3', { hidden: true }, 'Edit plan');
  const cancel = button('Cancel edit', () => resetEditor(), { hidden: true });
  let blocks = [...(own?.blocks ?? [])];
  let original;
  let saving = false;

  const updateMode = () => {
    const recurring = mode.value === 'weekends';
    weekends.hidden = weekends.disabled = !recurring;
    endHint.textContent = recurring ? 'Repeat through (optional)' : 'Last day (optional)';
  };

  function resetEditor() {
    original = undefined;
    editor.reset();
    firstDay.value = today();
    submit.textContent = 'Save plan';
    editing.hidden = cancel.hidden = true;
    message.textContent = '';
    updateMode();
  }

  function editPlan(block) {
    if (saving) return;
    original = block;
    who.value = block.audience;
    mode.value = block.weekend_start === null ? 'once' : 'weekends';
    firstDay.value = block.start_on;
    lastDay.value = block.weekend_start === null && block.end_on === block.start_on ? '' : block.end_on ?? '';
    weekendStart.value = String(block.weekend_start ?? 5);
    choices.forEach(input => { input.checked = block.weekends.includes(Number(input.value)); });
    editing.hidden = cancel.hidden = false;
    submit.textContent = 'Save changes';
    message.textContent = '';
    updateMode();
    who.focus();
  }

  function refreshList() {
    list.hidden = blocks.length === 0;
    blocks.sort((a, b) => a.start_on.localeCompare(b.start_on));
    list.replaceChildren(...blocks.map(block => {
      const [label, ...detail] = blockDescription(block);
      return node('li', {},
        node('div', {}, node('strong', {}, label), node('div', { className: 'muted' }, detail.join(' · '))),
        node('div', { className: 'actions' },
          button('Edit plan', () => editPlan(block)),
          button('Remove', ctx.action(async () => {
            if (saving) return;
            await deleteRow('availability_blocks', { ...ownKeys, id: block.id });
            blocks = blocks.filter(entry => entry.id !== block.id);
            if (original?.id === block.id) resetEditor();
            refreshList();
          }))));
    }));
  }

  const editor = form('Save plan', async values => {
    const recurring = values.repeat === 'weekends';
    const selected = choices.filter(input => input.checked).map(input => Number(input.value));
    if (recurring && !selected.length) throw Error('Choose at least one weekend.');
    if (values.last && values.last < values.first) throw Error('The last day must be on or after the first day.');
    const changes = {
      audience: values.audience,
      start_on: values.first,
      end_on: values.last || (recurring ? null : values.first),
      weekend_start: recurring ? Number(values.weekend) : null,
      weekends: recurring ? selected : [],
    };
    const existing = original;
    saving = cancel.disabled = true;
    try {
      if (existing) {
        await updateRow('availability_blocks', { ...ownKeys, id: existing.id }, changes);
        blocks = blocks.map(entry => entry.id === existing.id ? { ...entry, ...changes } : entry);
      } else {
        const [saved] = await insertRow('availability_blocks', { ...ownKeys, ...changes, time_zone: own?.timezone || timeZone });
        blocks.push(saved);
      }
      refreshList();
      resetEditor();
      return existing ? 'Plan updated.' : 'Plan saved.';
    } finally {
      saving = cancel.disabled = false;
    }
  },
  audience, type, weekends,
  node('div', { className: 'form-grid' }, node('label', {}, 'First day', firstDay), node('label', {}, endHint, lastDay)));
  const submit = editor.querySelector('[type=submit]');
  const message = editor.querySelector('[role=status]');
  type.onchange = updateMode;
  updateMode();
  refreshList();
  return [editing, editor, cancel, list];
}

export async function schedulePage(ctx) {
  const own = (await sharedSchedules(ctx.group.id)).get(ctx.user.id);
  const ownKeys = { group_id: ctx.group.id, user_id: ctx.user.id };
  const dates = Object.entries(own?.overrides ?? {}).sort();
  const removeException = day => ctx.action(async () => {
    await deleteRow('schedule_overrides', { ...ownKeys, day });
    await ctx.reload();
  });
  return [
    card('Work schedule', rotationEditor(ctx, own?.rotation ? own : undefined)),
    card('Plans and weekends', plansEditor(ctx, own, ownKeys)),
    card('Employer holidays', holidayEditor(own, ownKeys),
      node('details', {}, node('summary', {}, 'Add a custom holiday'),
        form('Save custom holiday', async values => {
          await putRow('employer_holidays', { ...ownKeys, day: values.day }, { label: values.label.trim() || 'Employer holiday' });
          await ctx.reload();
        }, field('Date', 'day', { type: 'date', min: '1900-01-01', max: '9998-12-31', required: true }),
        field('Holiday name', 'label', { maxLength: 150 })))),
    card('Schedule exceptions',
      form('Save exception', async values => {
        await putRow('schedule_overrides', { ...ownKeys, day: values.day }, { status: values.status });
        await ctx.reload();
      }, field('Date', 'day', { type: 'date', required: true }), select('Availability', 'status', statusLabels)),
      node('ul', { className: 'records' }, dates.map(([day, status]) =>
        node('li', {}, day + ' · ' + status, button('Remove', removeException(day)))))),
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

function segmentsFor(start, end, zone, segmentsByZone) {
  if (!segmentsByZone.has(zone)) segmentsByZone.set(zone, intervalSegments(start, end, zone));
  return segmentsByZone.get(zone);
}

function assessment(status, reason = null) {
  return { status, reason };
}

export function dateAssessment(date, schedule, includeKids = false) {
  const reason = blockedFor(schedule?.blocks, block => occursOn(block, date), includeKids);
  if (reason) return assessment('unavailable', reason);
  const override = schedule?.overrides?.[date];
  if (override) return assessment(override, override === 'unavailable' ? 'busy' : null);
  return assessment(shiftConflicts(date, 0, 1440, schedule));
}

export function intervalAssessment(start, end, schedule, segmentsByZone = new Map(), includeKids = false) {
  if (!schedule) return assessment('unknown');
  const zone = schedule.timezone || timeZone;
  const reason = blockedFor(schedule.blocks, block => {
    const blockZone = block.time_zone || zone;
    let segments;
    try { segments = segmentsFor(start, end, blockZone, segmentsByZone); }
    catch (error) {
      if (!(error instanceof RangeError)) throw error;
      segments = segmentsFor(start, end, zone, segmentsByZone);
    }
    return segments.some(({ date }) => occursOn(block, date));
  }, includeKids);
  if (reason) return assessment('unavailable', reason);
  const states = segmentsFor(start, end, zone, segmentsByZone)
    .map(({ date, from, end: to }) => shiftConflicts(date, from, to, schedule));
  return assessment(priority.find(status => states.includes(status)) ?? 'unknown');
}

export function intervalAvailability(start, end, schedule, segmentsByZone = new Map()) {
  return intervalAssessment(start, end, schedule, segmentsByZone).status;
}

function rankTimed(start, end, from, to, roster, schedules, includeKids) {
  const options = rankDates(start, end, []);
  if (options.length > 31) throw Error('Choose a range of up to 31 days for timed searches.');
  return options.map(({ date }) => {
    const startInstant = new Date(date + 'T' + from);
    const endInstant = new Date(date + 'T' + to);
    if (to < from) endInstant.setDate(endInstant.getDate() + 1);
    if (endInstant <= startInstant) throw Error('Choose different valid times.');
    const byZone = new Map();
    const attendees = roster.map(member => ({
      id: member.user_id,
      ...intervalAssessment(startInstant, endInstant, schedules.get(member.user_id), byZone, includeKids),
      required: member.required,
    }));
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

function plannerStatus(person) {
  if (person.reason === 'kids') return 'Kids away';
  if (person.reason === 'busy') return 'Unavailable';
  return statusLabels.find(([key]) => key === person.status)?.[1] ?? person.status;
}

export async function plannerPage(ctx, plan) {
  const schedules = await sharedSchedules(ctx.group.id);
  const results = node('ol', { className: 'planner-results' });
  const report = node('p', { className: 'message' });
  report.setAttribute('role', 'status');
  const includeKids = node('input', { type: 'checkbox' });
  const checks = ctx.roster.map(member => ({
    ...member,
    checkbox: node('input', { type: 'checkbox', checked: true }),
  }));
  const roster = () => checks.map(member => ({ user_id: member.user_id, required: member.checkbox.checked }));
  const assessDate = (date, members = roster()) => members.map(person => ({
    id: person.user_id,
    required: person.required,
    ...dateAssessment(date, schedules.get(person.user_id), includeKids.checked),
  }));
  const calendar = availabilityMonth(today(), assessDate, ctx.name, plannerStatus, {
    initialDate: plan?.date,
    planEvent: date => ctx.go('new-event', { date }),
  });
  const filters = node('fieldset', { className: 'schedule-fieldset availability-filters' },
    node('legend', {}, 'Planning filters'),
    node('label', { className: 'check' }, includeKids, 'Include kids’ availability'),
    node('details', {}, node('summary', {}, 'Required attendees'), checks.map(member =>
      node('label', { className: 'check' }, member.checkbox, ctx.name(member.user_id)))));
  filters.onchange = () => {
    calendar.refresh();
    if (results.children.length) report.textContent = 'Filters changed. Rank dates again to update these results.';
  };
  return [
    card('Availability calendar', filters,
      node('p', { className: 'muted' }, 'All-day availability for required attendees. Tap a day for details, or rank dates below for a specific time.'),
      calendar.content),
    card('Rank dates',
      form('Rank dates', values => {
        const members = roster();
        if (Boolean(values.from) !== Boolean(values.to)) throw Error('Enter both times or leave both blank.');
        const dates = values.from ? rankTimed(values.start, values.end, values.from, values.to, members, schedules, includeKids.checked)
          : rankDates(values.start, values.end, []).map(({ date }) => {
            const attendees = assessDate(date, members);
            return { date, attendees, ...ranking(attendees) };
          }).sort(compareOptions);
        results.replaceChildren(...dates.slice(0, 31).map(({ date, attendees, available }) =>
          node('li', {}, node('strong', {}, date + ' · ' + available + ' available'),
            node('ul', {}, attendees.map(person => node('li', {}, ctx.name(person.id) + ' · ' + plannerStatus(person)))),
            button('Plan this date', () => ctx.go('new-event', { date, from: values.from, to: values.to })))));
        report.textContent = '';
        return dates.length > 31 ? 'Showing the 31 highest-ranked dates.' : '';
      },
      node('div', { className: 'form-grid' },
        field('From date', 'start', { type: 'date', required: true, value: plan?.date ?? today() }),
        field('To date', 'end', { type: 'date', required: true, value: plan?.date ?? today() }),
        field('Event start (' + timeZone + ')', 'from', { type: 'time', value: plan?.from ?? '' }),
        field('Event end', 'to', { type: 'time', value: plan?.to ?? '' }))),
      report, results),
  ];
}
