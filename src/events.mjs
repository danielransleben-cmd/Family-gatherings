import { deleteRow, insertRow, putRow, readAllRows, readTable, rpc, updateRow } from './auth.mjs?v=24';
import { dateAssessment, dateRanking, plannerStatus, sharedSchedules, today } from './calendar.mjs?v=32';
import { availabilityMonth, calendarIcon } from './availability-month.mjs?v=33';
import { plannerEventTiming } from './planned-event.mjs';
import { button, card, dateLabel, eventTimes, field, form, localInput, node, rememberedDetails, select } from './ui.mjs';

const responses = [['yes', 'Yes'], ['no', 'No']];
const peopleList = new Intl.ListFormat('en', { type: 'conjunction' });
const eventStatuses = [['planning', 'Planning'], ['confirmed', 'Confirmed'], ['cancelled', 'Cancelled']];

const utcDateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

function dateRange(event) {
  if (!event.starts_at) return 'Date to be decided';
  if (event.all_day) {
    const start = new Date(event.starts_at);
    const last = event.ends_at ? new Date(Date.parse(event.ends_at) - 86400000) : start;
    return utcDateLabel.format(start) + (last > start ? ' – ' + utcDateLabel.format(last) : '') + ' · All day';
  }
  return dateLabel(event.starts_at) + (event.ends_at ? ' – ' + dateLabel(event.ends_at) : '');
}

function dateFields(event = {}) {
  if (event.all_day) return node('div', { className: 'form-grid' },
    field('First day', 'start', { type: 'date', required: true, value: event.starts_at.slice(0, 10) }),
    field('Ends before (optional)', 'end', { type: 'date', value: event.ends_at?.slice(0, 10) ?? '' }));
  return node('div', { className: 'form-grid' },
    field('Starts', 'start', { type: 'datetime-local', value: localInput(event.starts_at) }),
    field('Ends', 'end', { type: 'datetime-local', value: localInput(event.ends_at) }));
}

function plannedDateFields(plan) {
  return [
    node('div', { className: 'form-grid' },
      field('Event date', 'date', { type: 'date', min: today(), value: plan.date ?? '' }),
      field('Start time (optional)', 'start', { type: 'time', value: plan.from ?? '' }),
      field('End time (optional)', 'end', { type: 'time', value: plan.to ?? '' })),
    node('p', { className: 'muted' }, 'Leave both times blank for an all-day event. An earlier end time finishes the next day.'),
  ];
}

function locationFields(locations, location = '') {
  const index = locations.findIndex(row => row.location === location);
  const choice = !location ? '' : index < 0 ? 'custom' : String(index);
  const choices = locations.map((row, index) => [String(index), row.location]);
  const picker = select('Location', 'location', [['', 'Choose a location'], ...choices, ['custom', 'Custom']], choice);
  const custom = field('Custom location name', 'custom-location', { value: choice === 'custom' ? location : '', maxLength: 300 });
  const control = picker.querySelector('select');
  const input = custom.querySelector('input');
  function update() {
    const show = control.value === 'custom';
    custom.hidden = input.disabled = !show;
    input.required = show;
  }
  control.onchange = update;
  update();
  return [picker, custom];
}

function eventEditor(ctx, event, draft = event, plan, locations = []) {
  return form(event ? 'Save event' : 'Create event', async values => {
    const start = event?.all_day && !plan ? values.start + 'T00:00:00Z' : values.start;
    const end = event?.all_day && !plan && values.end ? values.end + 'T00:00:00Z' : values.end;
    const location = values.location === 'custom' ? values['custom-location'].trim()
      : values.location === '' ? '' : locations[Number(values.location)]?.location ?? '';
    if (values.location === 'custom' && !location) throw Error('Enter a custom location name.');
    const details = {
      title: values.title.trim(), description: values.description.trim(), location,
      status: values.status,
      ...(plan ? plannerEventTiming(values.date, start, end) : eventTimes(start, end)),
    };
    if (!details.title) throw Error('Enter an event name.');
    if (eventHasEnded({ ...details, all_day: details.all_day ?? event?.all_day })) {
      throw Error('Choose a date and time that still lies ahead.');
    }
    if (details.status === 'confirmed' && !details.starts_at) throw Error('Choose a date to confirm an event.');
    if (event) {
      await updateRow('events', { id: event.id, group_id: ctx.group.id }, details);
      return plan?.replace ? ctx.go('event', event.id) : ctx.reload();
    }
    const [created] = await insertRow('events', { ...details, group_id: ctx.group.id, creator_id: ctx.user.id });
    return ctx.go('event', created.id);
  },
  field('Event name', 'title', { value: draft?.title ?? '', required: true, maxLength: 150 }),
  locationFields(locations, draft?.location),
  node('label', {}, 'Details', node('textarea', { name: 'description', maxLength: 4000, value: draft?.description ?? '' })),
  plan ? plannedDateFields(plan) : dateFields(draft), select('Status', 'status', event ? eventStatuses : eventStatuses.slice(0, 2), event?.status ?? 'planning'));
}

function calendarFile(event) {
  const escape = value => value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([;,])/g, '\\$1');
  const stamp = value => new Date(value).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const calendarDate = (key, value) => event.all_day
    ? key + ';VALUE=DATE:' + value.slice(0, 10).replace(/-/g, '')
    : key + ':' + stamp(value);
  const file = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Family Gatherings//Calendar//EN', 'BEGIN:VEVENT',
    'UID:' + event.id + '@family-gatherings', 'DTSTAMP:' + stamp(Date.now()), calendarDate('DTSTART', event.starts_at),
    ...(event.ends_at ? [calendarDate('DTEND', event.ends_at)] : []), 'SUMMARY:' + escape(event.title),
    'DESCRIPTION:' + escape(event.description), 'LOCATION:' + escape(event.location), 'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([file], { type: 'text/calendar;charset=utf-8' }));
  node('a', { href: url, download: 'family-event.ics' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function eventStatus(status) {
  const label = eventStatuses.find(([value]) => value === status)?.[1] ?? status;
  return node('span', { className: 'event-status status-' + status }, label);
}

function eventConflictBadge(count) {
  return count > 0 && node('span', { className: 'event-status status-conflict' }, count === 1 ? '1 conflict' : count + ' conflicts');
}

function eventItem(ctx, event, pending, conflictCount = 0) {
  const row = button(event.title, () => ctx.go('event', event.id), { className: 'event-row' });
  row.replaceChildren(
    node('span', { className: 'event-info' }, node('strong', {}, event.title),
      node('span', { className: 'muted' }, dateRange(event))),
    node('span', { className: 'event-badges' },
      eventConflictBadge(conflictCount),
      pending ? node('span', { className: 'event-status status-planning' }, 'RSVP for your household') : eventStatus(event.status)),
  );
  return row;
}

function eventList(ctx, events) {
  const list = node('ul', { className: 'event-list' });
  let shown = 0;
  const more = button('Show more events', () => append());
  function append() {
    const batch = events.slice(shown, shown + 40);
    list.append(...batch.map(event => node('li', {}, eventItem(ctx, event))));
    shown += batch.length;
    more.hidden = shown >= events.length;
  }
  append();
  return [list, more];
}

export function eventOccursOn(event, date) {
  if (!event.starts_at || event.status === 'cancelled') return false;
  if (event.all_day) {
    const start = event.starts_at.slice(0, 10);
    return start === date || (start < date && Boolean(event.ends_at) && date < event.ends_at.slice(0, 10));
  }
  const start = new Date(date + 'T00:00');
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const eventStart = new Date(event.starts_at);
  return eventStart < end && (eventStart >= start || Boolean(event.ends_at && new Date(event.ends_at) > start));
}

export function eventHasEnded(event, now = new Date()) {
  if (!event.starts_at) return false;
  if (event.all_day || !event.ends_at) {
    const start = event.all_day ? event.starts_at.slice(0, 10) : new Date(event.starts_at).toLocaleDateString('sv-SE');
    const day = now.toLocaleDateString('sv-SE');
    return event.all_day && event.ends_at ? event.ends_at.slice(0, 10) <= day : start < day;
  }
  return Date.parse(event.ends_at) <= now.getTime();
}

export function nextCalendarEvent(events, now = new Date()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  let next;
  let startsSoonest = Infinity;
  for (const event of events) {
    if (!event.starts_at || event.status === 'cancelled') continue;
    const starts = Date.parse(event.all_day ? event.starts_at.slice(0, 10) + 'T00:00' : event.starts_at);
    if (starts >= (event.all_day ? midnight : now) && starts < startsSoonest) {
      startsSoonest = starts;
      next = event;
    }
  }
  return next;
}

const eventColumns = 'id,title,status,starts_at,ends_at,all_day';

export async function eventsPage(ctx, initial) {
  const group = { group_id: ctx.group.id };
  const [events, replies, birthdays, dependentBirthdays, schedules, conflicts] = await Promise.all([
    readAllRows('events', group, eventColumns),
    readTable('event_rsvps', { ...group, user_id: ctx.user.id }),
    readTable('member_birthdays', { ...group, share_birthday: true }),
    rpc('shared_dependent_birthdays', { p_group: ctx.group.id }),
    sharedSchedules(ctx.group.id),
    readTable('event_conflicts', group),
  ]);
  const conflictsByEvent = new Map();
  for (const conflict of conflicts) {
    if (!conflictsByEvent.has(conflict.event_id)) conflictsByEvent.set(conflict.event_id, []);
    conflictsByEvent.get(conflict.event_id).push(conflict.user_id);
  }
  const current = events.filter(event => !eventHasEnded(event));
  current.sort((a, b) => (a.starts_at ?? '').localeCompare(b.starts_at ?? ''));
  const birthdayRows = [
    ...birthdays.map(row => ({ ...row, display_name: row.user_id === ctx.user.id ? 'My birthday' : ctx.name(row.user_id) + ' · Birthday' })),
    ...dependentBirthdays.map(row => ({ ...row, display_name: row.display_name + ' · Birthday' })),
  ];
  const replied = new Set(replies.filter(row => row.response === 'yes' || row.response === 'no').map(row => row.event_id));
  const day = today();
  const pending = event => event.status === 'confirmed' && !replied.has(event.id)
    && (event.all_day ? (event.ends_at ? event.ends_at.slice(0, 10) > day : event.starts_at.slice(0, 10) >= day)
      : new Date(event.ends_at ?? event.starts_at) >= new Date(day + 'T00:00'));
  const upcoming = nextCalendarEvent(current);
  const previewDate = upcoming && new Date(upcoming.starts_at).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', ...(upcoming.all_day && { timeZone: 'UTC' }),
  });
  const nextEvent = upcoming
    ? rememberedDetails((ctx.view.calendarDetails ??= new Set()), 'next-event', [
      node('span', { className: 'calendar-next-name' },
        node('span', { className: 'calendar-next-label' }, 'Next event'),
        node('strong', {}, upcoming.title)),
      node('span', { className: 'calendar-next-date' }, previewDate),
    ], node('p', { className: 'calendar-next-time' }, dateRange(upcoming)),
    node('div', { className: 'actions' },
      button(pending(upcoming) ? 'RSVP for your household' : 'View event', () => ctx.go('event', upcoming.id)),
      eventConflictBadge(conflictsByEvent.get(upcoming.id)?.length),
      eventStatus(upcoming.status)))
    : node('p', { className: 'calendar-next-empty' }, 'No upcoming events.');
  if (upcoming) nextEvent.classList.add('calendar-next');
  if (initial) {
    ctx.view.calendarDate = initial;
    ctx.view.calendarMonth = initial.slice(0, 7);
  }

  const calendar = availabilityMonth(day, date => ctx.roster.map(person => ({
    id: person.user_id, required: true, ...dateAssessment(date, schedules.get(person.user_id), true),
  })), ctx.name, plannerStatus, {
    initialDate: initial ?? ctx.view.calendarDate,
    initialMonth: ctx.view.calendarMonth,
    onMonthChange: month => { ctx.view.calendarMonth = month; },
    onSelect: date => { ctx.view.calendarDate = date; },
    planEvent: date => ctx.go('planner', { date }),
    markUnavailable: date => ctx.go('schedule', { date }),
    entries: date => [
      ...current.filter(event => eventOccursOn(event, date)).map(event => {
        const conflictPeople = conflictsByEvent.get(event.id) ?? [];
        return { kind: 'event', title: event.title, conflictPeople,
          content: () => eventItem(ctx, event, pending(event), conflictPeople.length) };
      }),
      ...birthdayRows.filter(row => row.birth_month === Number(date.slice(5, 7)) && row.birth_day === Number(date.slice(8)))
        .map(row => ({ kind: 'birthday', content: () => node('div', { className: 'calendar-birthday' }, calendarIcon('birthday'), row.display_name) })),
    ],
  });
  const panel = card('Family calendar', nextEvent, calendar.content);
  panel.classList.add('family-calendar');
  return [panel];
}

export async function eventPlannerPage(ctx, plan = {}) {
  const group = { group_id: ctx.group.id };
  const [schedules, events, locations, candidates] = await Promise.all([
    sharedSchedules(ctx.group.id), readAllRows('events', group, eventColumns),
    rpc('family_event_locations', { p_group: ctx.group.id }),
    plan.replace ? readTable('events', { ...group, id: plan.replace }) : [],
  ]);
  const original = candidates.find(event => event.creator_id === ctx.user.id && event.status !== 'cancelled' && !eventHasEnded(event));
  if (plan.replace && !original) return [card('This event is no longer available', button('Back to calendar', () => ctx.go('events')))];
  const editor = eventEditor(ctx, original, original, plan, locations);
  const date = editor.querySelector('[name=date]');
  const confirmation = node('p', { className: 'planner-selection', role: 'status' });
  const ranking = dateRanking(ctx, schedules, slot => {
    date.value = slot.date;
    editor.querySelector('[name=start]').value = slot.from ?? '';
    editor.querySelector('[name=end]').value = slot.to ?? '';
    confirmation.textContent = 'Event date set to ' + utcDateLabel.format(new Date(slot.date + 'T00:00:00Z')) + '.';
    date.focus();
  }, plan);
  const noDate = events.filter(event => !event.starts_at && event.status !== 'cancelled');
  const planner = card(original ? 'Reschedule ' + original.title : 'Event planner', ranking, confirmation, editor);
  planner.classList.add('event-planner');
  return [
    planner,
    ...(noDate.length ? [card('Events without a date', eventList(ctx, noDate))] : []),
  ];
}

function householdChoice(ctx, households) {
  const preferred = households.find(household => household.manager_id === ctx.user.id) ?? households[0];
  const picker = households.length > 1
    ? select('Household', 'household', households.map(household => [household.id, household.name]), preferred.id)
    : null;
  return { picker, preferred };
}

function rsvpCard(ctx, event, households, adults, children, adultReplies, childReplies) {
  if (event.status === 'cancelled') return null;
  const { picker, preferred } = householdChoice(ctx, households);
  const choice = picker?.querySelector('select');
  if (choice && households.some(household => household.id === ctx.view.rsvpHousehold)) choice.value = ctx.view.rsvpHousehold;

  const controls = node('div');
  function draw() {
    const household = households.find(row => row.id === choice?.value) ?? preferred;
    const householdId = household?.id ?? null;
    const adultIds = [ctx.user.id, ...adults.filter(row => row.household_id === householdId)
      .map(row => row.user_id).filter(id => id !== ctx.user.id)];
    const householdChildren = children.filter(row => row.household_id === householdId);
    const names = [...adultIds.map(id => ctx.name(id)), ...householdChildren.map(row => row.display_name)];
    const replies = [
      ...adultIds.map(id => adultReplies.find(row => row.user_id === id)?.response),
      ...householdChildren.map(child => childReplies.find(row => row.dependent_id === child.id)?.response),
    ];

    const feedback = node('p', { className: 'message' });
    feedback.setAttribute('role', 'status');
    const actions = node('div', { className: 'actions rsvp-actions' });
    for (const [value, caption] of responses) {
      const selected = replies.every(reply => reply === value);
      const control = button(caption, async () => {
        const buttons = Array.from(actions.querySelectorAll('button'));
        buttons.forEach(item => { item.disabled = true; });
        if (choice) choice.disabled = true;
        feedback.classList.remove('message-error');
        feedback.textContent = 'Saving your RSVP…';
        try {
          await rpc('save_household_event_rsvp', { p_event: event.id, p_household: householdId, p_response: value });
          await ctx.reload();
        } catch (error) {
          feedback.classList.add('message-error');
          feedback.textContent = 'Could not save your RSVP. ' + error.message;
        } finally {
          buttons.forEach(item => { item.disabled = false; });
          if (choice) choice.disabled = false;
        }
      }, { className: selected ? 'primary' : '' });
      control.setAttribute('aria-pressed', String(selected));
      actions.append(control);
    }
    controls.replaceChildren(
      node('h3', {}, household ? 'Reply for ' + household.name : 'Reply for yourself'),
      household && node('p', {}, 'Includes ' + peopleList.format(names) + '.'),
      actions,
      replies.some(reply => reply === 'yes' || reply === 'no') && node('p', { className: 'muted' },
        replies.every(reply => reply === replies[0])
          ? 'RSVP saved as ' + (replies[0] === 'yes' ? 'Yes.' : 'No.')
          : 'Replies differ. Choose Yes or No to update everyone listed.'),
      feedback);
  }

  if (choice) choice.onchange = () => {
    ctx.view.rsvpHousehold = choice.value;
    draw();
  };
  draw();
  return card('RSVP', picker, controls);
}

function familyResponses(ctx, adultReplies, childReplies) {
  return responses.map(([key, caption]) => ({
    caption,
    names: [
      ...adultReplies.filter(row => row.response === key).map(row => ctx.name(row.user_id)),
      ...childReplies.filter(row => row.response === key).map(row => row.display_name),
    ],
  }));
}

function contributionControls(ctx, event, households, contributions) {
  const { picker, preferred } = householdChoice(ctx, households);
  const active = event.status !== 'cancelled';
  return [
    contributions.length ? node('ul', { className: 'records' }, contributions.map(row => node('li', {},
      node('div', {}, node('strong', {}, row.item),
        node('div', { className: 'muted' }, row.household_name ?? ctx.name(row.poster_id))),
      active && row.can_manage && button('Remove', ctx.action(async () => {
        if (!window.confirm('Remove this item from the list?')) return;
        await deleteRow('event_contributions', { id: row.id });
        await ctx.reload();
      }))))) : node('p', { className: 'muted' }, 'Nothing listed yet.'),
    active && form('Add item', async values => {
      const item = values.item.trim();
      if (!item) throw Error('Enter what you’re bringing.');
      await insertRow('event_contributions', {
        group_id: ctx.group.id, event_id: event.id, household_id: values.household ?? preferred?.id ?? null, item,
      });
      await ctx.reload();
    }, picker, field(preferred && !picker ? 'What ' + preferred.name + ' is bringing' : 'Item', 'item',
      { required: true, maxLength: 750 }))];
}

function eventReminder(ctx, event) {
  const feedback = node('p', { className: 'message', role: 'status' });
  return [button('Ping for RSVP', ctx.action(async () => {
    const count = await rpc('ping_event_rsvps', { p_event: event.id });
    feedback.textContent = count
      ? 'Reminder queued for ' + count + (count === 1 ? ' person.' : ' people.')
      : 'Everyone has answered or was pinged within the last hour.';
  })), feedback];
}

function conflictControls(ctx, event, conflicts) {
  const own = conflicts.find(row => row.user_id === ctx.user.id);
  const key = { event_id: event.id, user_id: ctx.user.id };
  return [
    conflicts.length ? node('ul', { className: 'records' }, conflicts.map(row =>
      node('li', {}, node('div', {}, node('strong', {}, ctx.name(row.user_id)),
        row.note && node('p', { className: 'user-text' }, row.note))))) : null,
    event.status !== 'cancelled' && form(own ? 'Update conflict' : 'Report conflict', async values => {
      await putRow('event_conflicts', key, { note: values.note.trim() }, { group_id: ctx.group.id });
      await ctx.reload();
    }, node('label', {}, 'Note for your family (optional)', node('textarea', { name: 'note', maxLength: 300, value: own?.note ?? '' }))),
    own && button('Clear my conflict', ctx.action(async () => {
      await deleteRow('event_conflicts', key);
      await ctx.reload();
    }))];
}

export async function eventPage(ctx, id) {
  const eventKey = { group_id: ctx.group.id, event_id: id };
  const [[event], rsvps, comments, households, householdAdults, dependents, dependentReplies, sharedReplies, conflicts, contributions, locations] = await Promise.all([
    readTable('events', { id, group_id: ctx.group.id }),
    readTable('event_rsvps', eventKey), readTable('event_comments', eventKey),
    readTable('households', { group_id: ctx.group.id }),
    rpc('household_rsvp_adults', { p_group: ctx.group.id }),
    readTable('dependents', { group_id: ctx.group.id }), readTable('dependent_rsvps', eventKey),
    rpc('shared_dependent_rsvps', { p_group: ctx.group.id, p_event: id }),
    readTable('event_conflicts', eventKey), rpc('event_contributions_list', { p_event: id }),
    rpc('family_event_locations', { p_group: ctx.group.id }),
  ]);
  if (!event || eventHasEnded(event)) {
    return [card('This event is no longer available', button('Back to calendar', () => ctx.go('events')))];
  }
  const organizer = event.creator_id === ctx.user.id;
  const canPing = organizer && event.status !== 'cancelled' && (!event.starts_at || (event.all_day
    ? (event.ends_at ? event.ends_at.slice(0, 10) > today() : event.starts_at.slice(0, 10) >= today())
    : new Date(event.ends_at ?? event.starts_at) >= new Date()));
  const canDownload = event.starts_at && event.status === 'confirmed';
  const householdResponses = [
    ...sharedReplies,
    ...dependents.map(dependent => ({ display_name: dependent.display_name,
      response: dependentReplies.find(reply => reply.dependent_id === dependent.id)?.response })),
  ];
  const open = (ctx.view.eventDetails ??= new Set());
  const section = (key, label, ...content) => rememberedDetails(open, id + ':' + key, label, content);
  const responseGroups = familyResponses(ctx, rsvps, householdResponses);
  const responseTally = responseGroups.map(({ caption, names }) => names.length + ' ' + caption.toLowerCase()).join(', ');
  const alternatives = organizer && event.starts_at && conflicts.length > 0 && event.status !== 'cancelled'
    && button('Find alternative dates', () => {
      const start = event.all_day ? null : new Date(event.starts_at);
      const end = event.ends_at && !event.all_day ? new Date(event.ends_at) : null;
      const clock = value => value?.toTimeString().slice(0, 5) ?? '';
      return ctx.go('planner', { date: today(), from: end ? clock(start) : '', to: clock(end), replace: event.id });
    });
  return [
    button('Back to calendar', () => ctx.go('events')),
    card(event.title,
      node('dl', { className: 'event-facts' },
        node('div', {}, node('dt', {}, 'When'), node('dd', {}, dateRange(event))),
        node('div', {}, node('dt', {}, 'Where'), node('dd', {}, event.location || 'Location to be decided'))),
      eventStatus(event.status),
      event.description && node('p', { className: 'user-text' }, event.description),
      canPing && eventReminder(ctx, event),
      (organizer || canDownload) && section('options', 'Event options',
        canDownload && button('Download calendar event', () => calendarFile(event)),
        organizer && section('edit', 'Edit event', eventEditor(ctx, event, undefined, undefined, locations)))),
    rsvpCard(ctx, event, households, householdAdults, dependents, rsvps, dependentReplies),
    card('Event activity',
      section('responses', 'Family responses · ' + responseTally,
        node('div', { className: 'rsvp-counts' }, responseGroups.map(({ caption, names }) =>
          node('div', {}, node('h3', {}, caption),
            names.length ? node('ul', {}, names.map(name => node('li', {}, name)))
              : node('p', { className: 'muted' }, 'No responses yet.'))))),
      section('contributions', 'We are bringing' + (contributions.length ? ' (' + contributions.length + ')' : ''),
        contributionControls(ctx, event, households, contributions)),
      (event.status !== 'cancelled' || conflicts.length > 0) && section('conflicts',
        conflicts.length ? 'Event conflicts (' + conflicts.length + ')' : 'Flag a conflict',
        alternatives, conflictControls(ctx, event, conflicts)),
      section('discussion', 'Discussion' + (comments.length ? ' (' + comments.length + ')' : ''),
        comments.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(comment =>
          node('article', { className: 'subcard' },
            node('strong', {}, ctx.name(comment.user_id)), node('p', { className: 'muted' }, dateLabel(comment.created_at)),
            node('p', { className: 'user-text' }, comment.body),
            comment.user_id === ctx.user.id && button('Delete comment', ctx.action(async () => {
              if (!window.confirm('Delete your comment?')) return;
              await deleteRow('event_comments', { id: comment.id, ...eventKey });
              await ctx.reload();
            })))),
        form('Post comment', async values => {
          await insertRow('event_comments', { ...eventKey, user_id: ctx.user.id, body: values.body.trim() });
          await ctx.reload();
        }, node('label', {}, 'Comment', node('textarea', { name: 'body', required: true, maxLength: 4000 }))))),
  ];
}
