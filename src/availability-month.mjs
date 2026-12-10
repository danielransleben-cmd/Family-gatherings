import { button, node } from './ui.mjs';

const dayMs = 86400000;
const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const labels = { available: 'Available', unavailable: 'Unavailable', uncertain: 'Needs checking' };
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });
const names = new Intl.ListFormat(undefined, { type: 'conjunction' });

export function offsetMonth(month, offset) {
  const first = new Date(month + '-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth() + offset);
  return first.toISOString().slice(0, 7);
}

export function monthGrid(month) {
  const first = new Date(month + '-01T00:00:00Z');
  const count = (Date.parse(offsetMonth(month, 1) + '-01T00:00:00Z') - first.getTime()) / dayMs;
  const cells = Array(first.getUTCDay()).fill(null);
  for (let day = 1; day <= count; day++) cells.push(month + '-' + String(day).padStart(2, '0'));
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

export function dayState(attendees) {
  const required = attendees.filter(person => person.required);
  const considered = required.length ? required : attendees;
  if (considered.some(person => person.status === 'unavailable')) return 'unavailable';
  if (considered.length && considered.every(person => person.status === 'available')) return 'available';
  return 'uncertain';
}

export function availabilityMonth(today, assess, name, statusLabel, {
  initialDate, initialMonth, planEvent, markUnavailable, entries = () => [],
  onSelect = () => {}, onMonthChange = () => {},
} = {}) {
  let month = initialMonth ?? (initialDate ?? today).slice(0, 7);
  let selected = initialDate;
  let days;
  const heading = node('h3', { className: 'availability-month-title' });
  heading.setAttribute('aria-live', 'polite');
  const grid = node('table', { className: 'availability-grid' });
  grid.setAttribute('aria-label', 'Family calendar');
  const hint = node('p', { className: 'calendar-date-hint' }, 'Tap a date to see plans and who’s unavailable.');
  const summary = node('div', { id: 'calendar-day-details', className: 'availability-day-details', hidden: true });
  summary.setAttribute('aria-live', 'polite');
  function showDetails() {
    const day = days.get(selected);
    hint.hidden = Boolean(day);
    summary.hidden = !day;
    if (!day) {
      summary.replaceChildren();
      return;
    }
    const date = selected;
    const unavailable = day.attendees.filter(person => person.status === 'unavailable');
    const others = day.attendees.filter(person => person.status !== 'unavailable');
    const conflicts = day.items.filter(item => item.conflictPeople?.length);
    const people = attendees => node('ul', { className: 'availability-attendees' }, attendees.map(person =>
      node('li', {}, node('strong', {}, name(person.id)), node('span', {}, statusLabel(person)))));

    day.control?.setAttribute('aria-pressed', 'true');
    summary.replaceChildren(
      node('h3', {}, dayFormat.format(new Date(date + 'T00:00:00Z'))),
      (unavailable.length > 0 || conflicts.length > 0) && node('div', { className: 'calendar-day-conflicts' },
        unavailable.length > 0 && [node('h4', {}, 'Unavailable'), people(unavailable)],
        conflicts.length > 0 && [node('h4', {}, 'Reported event conflicts'),
          node('ul', { className: 'availability-attendees' }, conflicts.map(item =>
            node('li', {}, node('strong', {}, item.title), node('span', {}, names.format(item.conflictPeople.map(name))))))]),
      day.items.length ? node('ul', { className: 'event-list calendar-day-list' }, day.items.map(item => node('li', {}, item.content())))
        : node('p', { className: 'muted' }, 'No events or birthdays.'),
      others.length > 0 && node('details', {}, node('summary', {}, unavailable.length ? 'Other family members' : 'Family availability'),
        people(others)),
      date >= today && node('div', { className: 'actions' },
        planEvent && button('Plan an event', () => planEvent(date)),
        markUnavailable && button('Mark me unavailable', () => markUnavailable(date))),
    );
  }

  function refresh() {
    heading.textContent = monthFormat.format(new Date(month + '-01T00:00:00Z'));
    days = new Map();
    grid.replaceChildren(
      node('thead', {}, node('tr', {}, weekdayLabels.map(label => node('th', { scope: 'col' }, label)))),
      node('tbody', {}, monthGrid(month).map(week => node('tr', {}, week.map(date => {
        if (!date) return node('td');
        const attendees = assess(date);
        const items = entries(date);
        const status = dayState(attendees);
        const hasEventConflict = items.some(item => item.conflictPeople?.length);
        const flagged = status === 'unavailable' || hasEventConflict;
        const availabilityLabel = hasEventConflict && status !== 'unavailable' ? 'Reported event conflict' : labels[status];
        const kinds = [...new Set(items.map(item => item.kind))];
        const control = button('', () => {
          days.get(selected)?.control.setAttribute('aria-pressed', 'false');
          selected = date;
          onSelect(date);
          showDetails();
          summary.scrollIntoView({ block: 'nearest' });
        }, { className: 'availability-day availability-' + (flagged ? 'unavailable' : status) });
        control.append(node('span', {}, String(Number(date.slice(-2)))),
          node('span', { className: 'calendar-markers', ariaHidden: 'true' }, kinds.map(kind => calendarIcon(kind))));
        const countLabel = kinds.map(kind => {
          const count = items.filter(item => item.kind === kind).length;
          return count + ' ' + kind + (count === 1 ? '' : 's');
        });
        control.setAttribute('aria-label', [dayFormat.format(new Date(date + 'T00:00:00Z')), ...countLabel, availabilityLabel].join(', '));
        control.setAttribute('aria-pressed', 'false');
        control.setAttribute('aria-controls', summary.id);
        if (date === today) control.setAttribute('aria-current', 'date');
        days.set(date, { control, attendees, items });
        return node('td', {}, control);
      })))),
    );
    showDetails();
  }
  function move(offset) {
    month = offsetMonth(month, offset);
    onMonthChange(month);
    refresh();
  }
  refresh();
  return {
    refresh,
    content: [
      node('div', { className: 'availability-month-toolbar' }, heading,
        node('div', { className: 'actions' },
          monthButton('‹', 'Previous month', () => move(-1)),
          button('Today', () => {
            month = today.slice(0, 7);
            selected = today;
            onMonthChange(month);
            onSelect(today);
            refresh();
          }),
          monthButton('›', 'Next month', () => move(1)))),
      grid,
      node('div', { className: 'calendar-legend' },
        node('span', {}, calendarIcon('event'), ' Event'),
        node('span', {}, calendarIcon('birthday'), ' Birthday'),
        node('span', {}, node('span', { className: 'calendar-conflict-key', ariaHidden: 'true' }), ' Unavailable or conflict')),
      hint,
      summary,
    ],
  };
}

export function calendarIcon(kind) {
  return node('span', { className: 'calendar-icon calendar-icon-' + kind, ariaHidden: 'true' });
}

function monthButton(symbol, label, action) {
  const control = button(symbol, action, { className: 'availability-month-arrow' });
  control.setAttribute('aria-label', label);
  return control;
}
