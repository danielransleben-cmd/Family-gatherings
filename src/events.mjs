import { deleteRow, insertRow, putRow, readAllRows, readTable, updateRow } from './auth.mjs';
import { intervalAvailability, sharedSchedules } from './calendar.mjs';
import { calendarImport } from './calendar-import.mjs';
import { eventLink } from './event-links.mjs';
import { plannedEventTimes } from './planned-event.mjs';
import { parseCalendar } from './ical.mjs';
import { button, card, copyableLink, dateLabel, eventTimes, field, form, localInput, node, select } from './ui.mjs';

const responses = [['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']];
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
      field('Event date', 'date', { type: 'date', required: true, value: plan.date }),
      field('Start time', 'start', { type: 'time', required: true, value: plan.from ?? '' }),
      field('End time (optional)', 'end', { type: 'time', value: plan.to ?? '' })),
    node('p', { className: 'muted' }, 'An earlier end time finishes the next day.'),
  ];
}

function eventEditor(ctx, event, draft = event, plan) {
  return form(event ? 'Save event' : 'Create event', async values => {
    const start = event?.all_day ? values.start + 'T00:00:00Z' : values.start;
    const end = event?.all_day && values.end ? values.end + 'T00:00:00Z' : values.end;
    const details = {
      title: values.title.trim(), description: values.description.trim(), location: values.location.trim(),
      status: values.status,
      ...(plan ? plannedEventTimes(values.date, start, end) : eventTimes(start, end)),
    };
    if (!details.title) throw Error('Enter an event name.');
    if (details.status === 'confirmed' && !details.starts_at) throw Error('Choose a start time to confirm an event.');
    if (event) {
      await updateRow('events', { id: event.id, group_id: ctx.group.id }, details);
      return ctx.reload();
    }
    const [created] = await insertRow('events', { ...details, group_id: ctx.group.id, creator_id: ctx.user.id });
    return ctx.go('event', created.id);
  },
  field('Event name', 'title', { value: draft?.title ?? '', required: true, maxLength: 150 }),
  field('Location', 'location', { value: draft?.location ?? '', maxLength: 300 }),
  node('label', {}, 'Details', node('textarea', { name: 'description', maxLength: 4000, value: draft?.description ?? '' })),
  plan ? plannedDateFields(plan) : dateFields(draft), select('Status', 'status', event ? eventStatuses : eventStatuses.slice(0, 2), event?.status ?? 'planning'));
}

export function plannedEventPage(ctx, plan) {
  return [
    button('Back to Find dates', () => ctx.go('planner', plan)),
    card('New event', eventEditor(ctx, undefined, undefined, plan)),
  ];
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

function importCalendar(ctx) {
  const preview = node('div');
  const input = node('input', { type: 'file', accept: '.ics,text/calendar' });
  const status = node('p', { className: 'message' });
  status.setAttribute('role', 'status');
  let selection = 0;
  input.onchange = async () => {
    const revision = ++selection;
    preview.replaceChildren();
    status.textContent = '';
    const [file] = input.files;
    if (!file) return;
    try {
      if (file.size > 524288) throw Error('Choose a calendar file smaller than 512 KB.');
      const drafts = parseCalendar(await file.text());
      if (revision !== selection) return;
      const editor = node('div');
      const show = index => {
        const draft = drafts[index];
        editor.replaceChildren(...[
          draft.error ? node('p', { className: 'message' }, draft.error + ' Choose a time below.') : null,
          draft.recurring ? node('p', {}, 'This file has a repeating event. You can import this occurrence.') : null,
          draft.allDay ? node('p', {}, 'This all-day entry uses midnight. Adjust the times if needed.') : null,
          eventEditor(ctx, undefined, draft),
        ].filter(Boolean));
      };
      const picker = select('Event to review', 'import-selection', drafts.map((draft, index) =>
        [String(index), draft.title || 'Untitled event ' + (index + 1)]));
      picker.onchange = event => show(Number(event.target.value));
      show(0);
      preview.append(picker, editor);
    } catch (error) {
      if (revision === selection) status.textContent = error.message;
    }
  };
  return node('details', {}, node('summary', {}, 'Import from a calendar file'),
    node('p', { className: 'muted' }, 'Review one event from an .ics file and choose what to share with this family.'),
    node('label', {}, 'Calendar file', input), status, preview);
}

function eventStatus(status) {
  const label = eventStatuses.find(([value]) => value === status)?.[1] ?? status;
  return node('span', { className: 'event-status status-' + status }, label);
}

export async function eventsPage(ctx) {
  const group = { group_id: ctx.group.id };
  const [events, assignments, replies] = await Promise.all([
    readAllRows('events', group, 'id,title,status,starts_at,ends_at,all_day'),
    readTable('event_attendees', { ...group, user_id: ctx.user.id }),
    readTable('event_rsvps', { ...group, user_id: ctx.user.id }),
  ]);
  events.sort((a, b) => (a.starts_at ?? '9999').localeCompare(b.starts_at ?? '9999'));
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  const date = day.toLocaleDateString('sv-SE');
  const hasPassed = event => event.all_day
    ? (event.ends_at ? event.ends_at.slice(0, 10) <= date : event.starts_at.slice(0, 10) < date)
    : new Date(event.ends_at ?? event.starts_at) < day;
  const upcoming = events.filter(event => event.status !== 'cancelled' && (!event.starts_at || !hasPassed(event)));
  const upcomingIds = new Set(upcoming.map(event => event.id));
  const archive = events.filter(event => !upcomingIds.has(event.id)).reverse();
  const assigned = new Set(assignments.map(row => row.event_id));
  const replied = new Set(replies.map(row => row.event_id));
  const awaitingRsvp = upcoming.filter(event => event.status === 'confirmed' && assigned.has(event.id) && !replied.has(event.id));
  const eventItem = event => {
    const row = button(event.title, () => ctx.go('event', event.id), { className: 'event-row' });
    row.replaceChildren(
      node('span', { className: 'event-info' }, node('strong', {}, event.title),
        node('span', { className: 'muted' }, dateRange(event))),
      eventStatus(event.status),
    );
    return node('li', {}, row);
  };
  const list = items => {
    const eventsList = node('ul', { className: 'event-list' });
    let shown = 0;
    const more = button('Show more events', () => append());
    const append = () => {
      const batch = items.slice(shown, shown + 40);
      eventsList.append(...batch.map(eventItem));
      shown += batch.length;
      more.hidden = shown >= items.length;
    };
    append();
    return [eventsList, more];
  };
  return [
    ...(awaitingRsvp.length ? [card('Awaiting your RSVP', list(awaitingRsvp))] : []),
    card('Family calendar', upcoming.length ? list(upcoming) : node('p', { className: 'empty-state' }, 'No upcoming events. Create one below.'),
      button('View availability', () => ctx.go('planner')),
      calendarImport(ctx),
      archive.length > 0 && node('details', {}, node('summary', {}, 'Past and cancelled events'), list(archive))),
    card('New event', eventEditor(ctx), importCalendar(ctx)),
  ];
}

function proposalsCard(ctx, event, organizer, proposals, votes, attendees, schedules) {
  const eventKey = { group_id: ctx.group.id, event_id: event.id };
  const active = event.status !== 'cancelled';
  const proposalCards = proposals.sort((a, b) => a.starts_at.localeCompare(b.starts_at)).map(proposal => {
    const personal = votes.find(vote => vote.proposal_id === proposal.id && vote.user_id === ctx.user.id);
    const slotVotes = votes.filter(vote => vote.proposal_id === proposal.id);
    const start = new Date(proposal.starts_at);
    const end = new Date(proposal.ends_at);
    const byZone = new Map();
    const availability = end - start <= 86400000 ? attendees.map(person => {
      const state = intervalAvailability(start, end, schedules.get(person.user_id), byZone);
      return node('li', {}, ctx.name(person.user_id) + ' · ' + state + (person.required ? ' · required' : ''));
    }) : [];
    return node('article', { className: 'subcard' },
      node('h3', {}, dateRange(proposal)),
      node('p', { className: 'muted' }, responses.map(([key, label]) =>
        label + ' ' + slotVotes.filter(vote => vote.response === key).length).join(' · ')),
      availability.length > 0 && node('details', {}, node('summary', {}, 'Schedule availability'), node('ul', {}, availability)),
      active && form('Save vote', async values => {
        await putRow('proposal_votes', { proposal_id: proposal.id, user_id: ctx.user.id }, { response: values.response }, { group_id: ctx.group.id });
        await ctx.reload();
      }, select('My vote', 'response', responses, personal?.response ?? 'yes')),
      organizer && active && node('div', { className: 'actions' },
        button('Confirm this time', ctx.action(async () => {
          await updateRow('events', { id: event.id, group_id: ctx.group.id }, {
            starts_at: proposal.starts_at, ends_at: proposal.ends_at, status: 'confirmed',
          });
          await ctx.reload();
        })),
        button('Remove proposed time', ctx.action(async () => {
          if (!window.confirm('Remove this proposed time and its votes?')) return;
          await deleteRow('event_proposals', { id: proposal.id, ...eventKey });
          await ctx.reload();
        }))));
  });
  return card('Proposed times', proposalCards.length ? proposalCards : node('p', {}, 'No times proposed yet.'),
    organizer && active && form('Add proposed time', async values => {
      const times = eventTimes(values.start, values.end);
      if (!times.starts_at || !times.ends_at) throw Error('Enter a start and end time.');
      await insertRow('event_proposals', { ...eventKey, ...times });
      await ctx.reload();
    }, dateFields()));
}

function attendeesCard(ctx, event, organizer, attendees, rsvps) {
  const eventKey = { group_id: ctx.group.id, event_id: event.id };
  const personal = rsvps.find(reply => reply.user_id === ctx.user.id);
  const ids = new Set([...attendees, ...rsvps].map(entry => entry.user_id));
  return card('Guests and RSVPs',
    node('ul', { className: 'records' }, [...ids].map(id => {
      const attendee = attendees.find(person => person.user_id === id);
      const response = rsvps.find(reply => reply.user_id === id)?.response;
      return node('li', {}, [
        ctx.name(id), attendee && (attendee.required ? 'Required' : 'Optional'),
        responses.find(([key]) => key === response)?.[1] ?? 'Awaiting RSVP',
      ].filter(Boolean).join(' · '), organizer && attendee && button('Remove assignment', ctx.action(async () => {
        await deleteRow('event_attendees', { ...eventKey, user_id: id });
        await ctx.reload();
      })));
    })),
    event.status !== 'cancelled' && form('Save RSVP', async values => {
      await putRow('event_rsvps', { event_id: event.id, user_id: ctx.user.id }, { response: values.response }, { group_id: ctx.group.id });
      await ctx.reload();
    }, select('My RSVP', 'response', responses, personal?.response ?? 'yes')),
    organizer && event.status !== 'cancelled' && ctx.roster.length > 0 && form('Save guest assignment', async values => {
      await putRow('event_attendees', { event_id: event.id, user_id: values.user }, { required: values.required === 'true' }, { group_id: ctx.group.id });
      await ctx.reload();
    }, select('Family member', 'user', ctx.roster.map(member => [member.user_id, ctx.name(member.user_id)])),
    select('Attendance', 'required', [['false', 'Optional'], ['true', 'Required']])));
}

function dependentRsvps(ctx, event, households, dependents, rsvps) {
  const ownHouseholds = new Set(households.filter(house => house.manager_id === ctx.user.id).map(house => house.id));
  const entries = dependents.filter(dependent =>
    ownHouseholds.has(dependent.household_id) || rsvps.some(reply => reply.dependent_id === dependent.id));
  if (!entries.length) return [];
  return [card('Household RSVPs', entries.map(dependent => {
    const response = rsvps.find(reply => reply.dependent_id === dependent.id)?.response;
    const key = { event_id: event.id, dependent_id: dependent.id };
    const label = responses.find(([value]) => value === response)?.[1] ?? 'Awaiting RSVP';
    const manager = ownHouseholds.has(dependent.household_id);
    return node('article', { className: 'subcard' },
      node('h3', {}, dependent.display_name), node('p', { className: 'muted' }, label),
      manager && event.status !== 'cancelled' && form('Save household RSVP', async values => {
        await putRow('dependent_rsvps', key, { response: values.response }, { group_id: ctx.group.id });
        await ctx.reload();
      }, select('RSVP for ' + dependent.display_name, 'response', responses, response ?? 'yes')),
      manager && response && button('Clear RSVP', ctx.action(async () => {
        await deleteRow('dependent_rsvps', key);
        await ctx.reload();
      })));
  }))];
}

function suppliesCard(ctx, event, organizer, items, pledges) {
  const eventKey = { group_id: ctx.group.id, event_id: event.id };
  const active = event.status !== 'cancelled';
  const categories = [['food', 'Food'], ['drink', 'Drink'], ['supplies', 'Supplies'], ['other', 'Other']];
  return card('What to bring',
    items.length ? items.map(item => {
      const signups = pledges.filter(pledge => pledge.item_id === item.id);
      const supplied = signups.reduce((total, pledge) => total + pledge.quantity, 0);
      const own = signups.find(pledge => pledge.user_id === ctx.user.id);
      const remaining = item.quantity_needed - supplied;
      const key = { item_id: item.id, user_id: ctx.user.id };
      return node('article', { className: 'subcard' },
        node('h3', {}, item.label),
        node('p', { className: 'muted' }, supplied + ' of ' + item.quantity_needed + ' pledged' +
          (remaining > 0 ? ' · ' + remaining + ' needed' : remaining < 0 ? ' · ' + -remaining + ' extra' : ' · covered')),
        node('ul', {}, signups.map(pledge => node('li', {}, ctx.name(pledge.user_id) + ' · ' +
          pledge.quantity + (pledge.note ? ' · ' + pledge.note : '')))),
        active && form('Save my pledge', async values => {
          await putRow('item_signups', key, { quantity: Number(values.quantity), note: values.note.trim() }, { group_id: ctx.group.id });
          await ctx.reload();
        }, field('Quantity', 'quantity', { type: 'number', required: true, min: 1, max: 10000, value: own?.quantity ?? 1 }),
        field('Note', 'note', { maxLength: 500, value: own?.note ?? '' })),
        own && button('Withdraw my pledge', ctx.action(async () => {
          await deleteRow('item_signups', key);
          await ctx.reload();
        })),
        organizer && button('Remove item', ctx.action(async () => {
          if (!window.confirm('Remove this item and its pledges?')) return;
          await deleteRow('event_items', { id: item.id, ...eventKey });
          await ctx.reload();
        })));
    }) : node('p', {}, 'No items yet.'),
    organizer && active && form('Add item', async values => {
      await insertRow('event_items', { ...eventKey, label: values.label.trim(), quantity_needed: Number(values.quantity), category: values.category });
      await ctx.reload();
    }, field('Item', 'label', { required: true, maxLength: 150 }), select('Category', 'category', categories),
    field('Quantity needed', 'quantity', { type: 'number', required: true, min: 1, max: 10000, value: 1 })));
}

export async function eventPage(ctx, id) {
  const eventKey = { group_id: ctx.group.id, event_id: id };
  const [[event], proposals, attendees, rsvps, comments, items, votes, pledges, schedules, households, dependents, dependentReplies] = await Promise.all([
    readTable('events', { id, group_id: ctx.group.id }),
    ...['event_proposals', 'event_attendees', 'event_rsvps', 'event_comments', 'event_items'].map(table => readTable(table, eventKey)),
    readTable('proposal_votes', { group_id: ctx.group.id }), readTable('item_signups', { group_id: ctx.group.id }),
    sharedSchedules(ctx.group.id),
    readTable('households', { group_id: ctx.group.id }), readTable('dependents', { group_id: ctx.group.id }),
    readTable('dependent_rsvps', eventKey),
  ]);
  if (!event) throw Error('This event is no longer available.');
  const organizer = event.creator_id === ctx.user.id;
  return [
    button('Back to calendar', () => ctx.go('events')),
    card(event.title,
      node('p', { className: 'event-summary' }, dateRange(event), eventStatus(event.status)),
      event.location && node('p', {}, event.location),
      event.description && node('p', { className: 'user-text' }, event.description),
      node('details', {}, node('summary', {}, 'Share event'),
        node('p', { className: 'muted' }, 'Anyone in this family can open the event after signing in.'),
        copyableLink(eventLink(location.href, ctx.group.id, event.id), 'Event link', 'Copy event link')),
      event.starts_at && event.status === 'confirmed' && button('Download calendar event', () => calendarFile(event)),
      organizer && node('details', {}, node('summary', {}, 'Edit event'), eventEditor(ctx, event))),
    proposalsCard(ctx, event, organizer, proposals, votes, attendees, schedules),
    attendeesCard(ctx, event, organizer, attendees, rsvps),
    ...dependentRsvps(ctx, event, households, dependents, dependentReplies),
    suppliesCard(ctx, event, organizer, items, pledges),
    card('Discussion', comments.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(comment =>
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
    }, node('label', {}, 'Comment', node('textarea', { name: 'body', required: true, maxLength: 4000 })))),
  ];
}
