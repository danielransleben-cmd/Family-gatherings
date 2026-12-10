import { putRow, readTable, rpc } from './auth.mjs?v=24';
import { devicePushEnabled, devicePushSupported, disableDevicePush, enableDevicePush } from './device-push.mjs';
import { today } from './calendar.mjs?v=32';
import { button, card, dateLabel, form, node } from './ui.mjs';

const categories = [
  ['conflicts', 'Reported event conflicts'],
  ['planning', 'New events and planning updates'],
  ['rsvp_reminders', 'RSVP pings from the organizer'],
  ['birthdays', 'Shared birthdays in the next 7 days'],
];
const defaults = { conflicts: true, planning: true, birthdays: true, rsvp_reminders: true };

async function preferences(user) {
  const [saved] = await readTable('notification_preferences', { user_id: user.id });
  return saved ?? defaults;
}

function deviceSettings(user) {
  try { return JSON.parse(localStorage.getItem('fg-alert-device-' + user.id)) ?? {}; }
  catch { return {}; }
}

function saveDevice(user, settings) {
  localStorage.setItem('fg-alert-device-' + user.id, JSON.stringify(settings));
}

function groupState(ctx, settings = deviceSettings(ctx.user)) {
  return settings.groups?.[ctx.group.id] ?? { seen: [] };
}

function saveGroupState(ctx, key, update) {
  const settings = deviceSettings(ctx.user);
  const group = groupState(ctx, settings);
  settings.groups ??= {};
  settings.groups[ctx.group.id] = { ...group, [key]: update(group[key]) };
  saveDevice(ctx.user, settings);
}

export function unreadCount(ctx, items) {
  const seen = new Set(groupState(ctx).seen);
  return items.filter(item => !seen.has(item.id)).length;
}

const birthdayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function birthdayAlerts(rows, day) {
  const todayUtc = Date.parse(day + 'T00:00:00Z');
  const alerts = [];
  for (let offset = 0; offset < 7; offset++) {
    const occurrence = new Date(todayUtc + offset * 86400000);
    rows.forEach(row => {
      if (row.birth_month !== occurrence.getUTCMonth() + 1 || row.birth_day !== occurrence.getUTCDate()) return;
      const date = occurrence.toISOString().slice(0, 10);
      alerts.push({
        id: JSON.stringify(['birthday', date, row.user_id ?? row.display_name]),
        title: row.display_name + ' · Birthday',
        summary: offset ? 'Birthday on ' + birthdayFormat.format(occurrence) : 'Birthday today',
        kind: 'birthdays',
        date,
      });
    });
  }
  return [...new Map(alerts.map(item => [item.id, item])).values()];
}

export async function loadAlerts(ctx) {
  const prefs = await preferences(ctx.user);
  const groupKey = { group_id: ctx.group.id };
  const groupParam = { p_group: ctx.group.id };
  const [events, reminders, adults, dependents, notices] = await Promise.all([
    prefs.conflicts || prefs.planning ? rpc('event_alerts', { ...groupParam, p_conflicts: prefs.conflicts, p_planning: prefs.planning }) : [],
    prefs.rsvp_reminders ? rpc('event_rsvp_reminder_alerts', groupParam) : [],
    prefs.birthdays ? readTable('member_birthdays', { ...groupKey, share_birthday: true }) : [],
    prefs.birthdays ? rpc('shared_dependent_birthdays', groupParam) : [],
    readTable('scheduled_family_notices', groupKey),
  ]);
  return [
    ...notices.map(notice => ({ ...notice, id: 'notice:' + notice.id, kind: 'family_notice', happened_at: notice.starts_at })),
    ...[...events.filter(item => prefs[item.kind] && !item.id.startsWith('proposal:')), ...reminders]
      .sort((a, b) => Date.parse(b.happened_at) - Date.parse(a.happened_at)),
    ...birthdayAlerts([
      ...adults.filter(row => row.user_id !== ctx.user.id).map(row => ({ ...row, display_name: ctx.name(row.user_id) })),
      ...dependents,
    ], today()),
  ];
}

export async function notificationSettings(user) {
  const [saved, subscribed] = await Promise.all([preferences(user), devicePushEnabled(user).catch(() => false)]);
  const supported = devicePushSupported();
  let enabled = subscribed;
  const hint = node('p', { className: 'muted' });
  hint.setAttribute('role', 'status');
  const deviceButton = supported && button('', async () => {
    try {
      if (enabled) {
        await disableDevicePush();
        localStorage.removeItem('fg-device-push-user');
      } else {
        await enableDevicePush();
        localStorage.setItem('fg-device-push-user', user.id);
        saveDevice(user, { ...deviceSettings(user), enabled: false });
      }
      enabled = !enabled;
      draw();
    } catch (error) {
      hint.textContent = error.message;
    }
  });
  function draw() {
    if (deviceButton) deviceButton.textContent = enabled ? 'Turn off device alerts' : 'Enable device alerts';
    hint.textContent = enabled
      ? 'This device can receive new event and RSVP ping notifications while the app is open or closed.'
      : 'Enable device alerts for new events and RSVP pings from the organizer.';
  }
  draw();
  return card('Notifications',
    hint, deviceButton,
    !supported && node('p', { className: 'muted' }, 'On iPhone or iPad, add Family Gatherings to your Home Screen, then enable alerts from there.'),
    node('details', {}, node('summary', {}, 'Choose alert types'),
      form('Save notification preferences', async values => {
        await putRow('notification_preferences', { user_id: user.id },
          Object.fromEntries(categories.map(([key]) => [key, Boolean(values[key])])));
        window.dispatchEvent(new Event('fg-alerts-refresh'));
        return 'Notification preferences saved.';
      }, node('p', { className: 'muted' }, 'Conflicts and birthdays appear in Alerts.'),
      categories.map(([key, label]) => node('label', { className: 'check' },
        node('input', { type: 'checkbox', name: key, checked: saved[key] }), label)))));
}

export async function alertsPage(ctx) {
  const list = node('ul', { className: 'event-list alert-list' });
  const empty = node('p', { className: 'muted' }, 'No alerts for your selected notification types.');
  let items = [];
  const markRead = ctx.action(async () => {
    saveGroupState(ctx, 'seen', previous => [...new Set([...items.map(item => item.id), ...previous])].slice(0, 350));
    show(items);
    window.dispatchEvent(new Event('fg-alerts-refresh'));
  });
  const clear = button('Mark all as read', markRead);
  function show(entries) {
    items = entries;
    const seen = new Set(groupState(ctx).seen);
    empty.hidden = items.length > 0;
    clear.hidden = !items.some(item => !seen.has(item.id));
    list.replaceChildren(...items.map(item => {
      const entry = button('', ctx.action(async () => {
        saveGroupState(ctx, 'seen', previous => [...new Set([item.id, ...previous])].slice(0, 350));
        if (item.kind === 'family_notice') await ctx.go('schedule');
        else if (item.event_id) await ctx.go('event', item.event_id);
        else await ctx.go('events', item.date);
      }), { className: 'event-row' });
      entry.append(node('span', { className: 'event-info' }, node('strong', {}, item.title),
        node('span', { className: 'muted' }, item.summary + (item.happened_at ? ' · ' + dateLabel(item.happened_at) : ''))));
      if (!seen.has(item.id)) entry.append(node('span', { className: 'event-status status-planning' }, 'New'));
      return node('li', {}, entry);
    }));
  }
  show(await loadAlerts(ctx));
  return [card('Alerts', node('div', { className: 'actions' },
    clear, button('Notification settings', () => ctx.go('account', 'notifications'))), empty, list)];
}
