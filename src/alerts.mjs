import { currentUser, putRow, readTable, rpc } from './auth.mjs?v=24';
import { today } from './calendar.mjs?v=26';
import { button, card, dateLabel, form, node } from './ui.mjs';

const categories = [
  ['conflicts', 'Reported event conflicts'],
  ['planning', 'Event planning and confirmations'],
  ['rsvp_reminders', 'RSVP reminders'],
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
  return settings.groups?.[ctx.group.id] ?? { seen: [], delivered: null };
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

export async function pingAlerts(ctx, items) {
  if (!deviceSettings(ctx.user).enabled || typeof Notification === 'undefined'
      || Notification.permission !== 'granted' || !navigator.serviceWorker) return;
  async function deliver() {
    if (currentUser()?.id !== ctx.user.id || !deviceSettings(ctx.user).enabled) return;
    const { seen, delivered } = groupState(ctx);
    const ids = items.map(item => item.id);
    // Start with the current feed on first use so enabling a device does not replay old alerts.
    if (delivered) {
      const known = new Set([...seen, ...delivered]);
      const count = items.filter(item => !known.has(item.id)).length;
      if (count) {
        const registration = await navigator.serviceWorker.getRegistration();
        if (!registration?.active || currentUser()?.id !== ctx.user.id || !deviceSettings(ctx.user).enabled) return;
        await registration.showNotification('Family Gatherings', {
          body: count === 1 ? 'You have a new family alert.' : 'You have ' + count + ' new family alerts.',
          icon: './icon-house-192.png',
          tag: 'fg-alerts-' + ctx.group.id,
          data: { groupId: ctx.group.id },
        });
      }
    }
    if (ids.length) saveGroupState(ctx, 'delivered', previous => [...new Set([...ids, ...(previous ?? [])])].slice(0, 350));
    else if (!delivered) saveGroupState(ctx, 'delivered', () => []);
  }
  if (navigator.locks) await navigator.locks.request('fg-alerts-' + ctx.user.id, deliver);
  else await deliver();
}

export async function notificationSettings(user, action) {
  const saved = await preferences(user);
  const settings = deviceSettings(user);
  const supported = typeof Notification !== 'undefined' && Boolean(navigator.serviceWorker);
  const enabled = supported && settings.enabled && Notification.permission === 'granted';
  const hint = node('p', { className: 'muted', role: 'status' },
    enabled ? 'Device alerts are enabled while Family Gatherings is open.' : 'Device alerts are off. In-app alerts are available in Alerts.');
  const deviceButton = supported && button(enabled ? 'Turn off device alerts' : 'Enable device alerts', action(async () => {
    const state = deviceSettings(user);
    if (state.enabled && Notification.permission === 'granted') {
      saveDevice(user, { ...state, enabled: false });
      deviceButton.textContent = 'Enable device alerts';
      hint.textContent = 'Device alerts are off.';
      navigator.serviceWorker.getRegistration().then(registration =>
        registration?.getNotifications().then(notifications => notifications.forEach(notification => notification.close())));
      return;
    }
    if (await Notification.requestPermission() !== 'granted') {
      hint.textContent = 'Allow notifications in this device’s site settings to enable pings.';
      return;
    }
    const latest = deviceSettings(user);
    saveDevice(user, {
      ...latest, enabled: true,
      groups: Object.fromEntries(Object.entries(latest.groups ?? {}).map(([id, group]) => [id, { ...group, delivered: null }])),
    });
    deviceButton.textContent = 'Turn off device alerts';
    hint.textContent = 'Device alerts enabled. Family Gatherings checks for new alerts while it’s open.';
    window.dispatchEvent(new Event('fg-alerts-refresh'));
  }));
  return card('Notifications',
    form('Save notification preferences', async values => {
      await putRow('notification_preferences', { user_id: user.id },
        Object.fromEntries(categories.map(([key]) => [key, Boolean(values[key])])));
      window.dispatchEvent(new Event('fg-alerts-refresh'));
      return 'Notification preferences saved.';
    }, categories.map(([key, label]) => node('label', { className: 'check' },
      node('input', { type: 'checkbox', name: key, checked: saved[key] }), label))),
    hint, deviceButton,
    !supported && node('p', { className: 'muted' }, 'This browser does not support device alerts for this app.'));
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
