import { button, node } from './ui.mjs';

const dayMs = 86400000;
const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const labels = { available: 'Available', unavailable: 'Unavailable', uncertain: 'Needs checking' };
const marks = { available: '✓', unavailable: '×', uncertain: '?' };
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });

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

function mark(state) {
  const icon = node('span', { className: 'availability-mark' }, marks[state]);
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

export function availabilityMonth(today, assess, name, statusLabel, { initialDate = today, planEvent } = {}) {
  let month = initialDate.slice(0, 7);
  let selected = initialDate;
  let days;
  const heading = node('h3', { className: 'availability-month-title' });
  heading.setAttribute('aria-live', 'polite');
  const grid = node('table', { className: 'availability-grid' });
  grid.setAttribute('aria-label', 'Availability calendar');
  const summary = node('div', { className: 'availability-day-details' });
  summary.setAttribute('aria-live', 'polite');
  const legend = node('ul', { className: 'availability-legend' }, Object.keys(labels).map(state =>
    node('li', { className: 'availability-' + state }, mark(state), labels[state])));

  const selectDay = date => {
    days.get(selected)?.control.setAttribute('aria-pressed', 'false');
    selected = date;
    const day = days.get(date);
    day.control.setAttribute('aria-pressed', 'true');
    summary.replaceChildren(
      node('h3', {}, dayFormat.format(new Date(date + 'T00:00:00Z'))),
      node('p', { className: 'availability-' + day.state }, mark(day.state), ' ' + labels[day.state]),
      node('ul', { className: 'availability-attendees' }, day.attendees.map(person =>
        node('li', {}, node('strong', {}, name(person.id)), node('span', {}, statusLabel(person))))),
      ...(planEvent ? [button('Plan an event on this date', () => planEvent(date))] : []),
    );
  };

  function refresh() {
    heading.textContent = monthFormat.format(new Date(month + '-01T00:00:00Z'));
    days = new Map();
    grid.replaceChildren(
      node('thead', {}, node('tr', {}, weekdayLabels.map(label => node('th', { scope: 'col' }, label)))),
      node('tbody', {}, monthGrid(month).map(week => node('tr', {}, week.map(date => {
        if (!date) return node('td');
        const attendees = assess(date);
        const state = dayState(attendees);
        const control = button('', () => selectDay(date), { className: 'availability-day availability-' + state });
        control.append(node('span', {}, String(Number(date.slice(-2)))), mark(state));
        control.setAttribute('aria-label', dayFormat.format(new Date(date + 'T00:00:00Z')) + ', ' + labels[state]);
        control.setAttribute('aria-pressed', 'false');
        if (date === today) control.setAttribute('aria-current', 'date');
        days.set(date, { control, state, attendees });
        return node('td', {}, control);
      })))),
    );
    selectDay(days.has(selected) ? selected : month + '-01');
  }
  function move(offset) {
    month = offsetMonth(month, offset);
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
            refresh();
          }),
          monthButton('›', 'Next month', () => move(1)))),
      grid, legend, summary,
    ],
  };
}

function monthButton(symbol, label, action) {
  const control = button(symbol, action, { className: 'availability-month-arrow' });
  control.setAttribute('aria-label', label);
  return control;
}
