import { backend, beginGoogleCalendarSync, rpc } from './auth.mjs?v=24';
import { button, card, dateLabel, node } from './ui.mjs';

const pending = new Map();
const native = globalThis.FamilyCalendarNative;
if (native) native.onmessage = event => {
  let reply;
  try { reply = JSON.parse(event.data); } catch { return; }
  const resolve = pending.get(reply.id);
  if (resolve) resolve(reply);
};

function phone(action, values = {}, timeoutMs = 120000) {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const finish = reply => {
      pending.delete(id);
      clearTimeout(timeout);
      if (reply.error) reject(Error(reply.error));
      else resolve(reply);
    };
    const timeout = setTimeout(() => finish({ error: 'The phone calendar connection timed out.' }), timeoutMs);
    pending.set(id, finish);
    try { native.postMessage(JSON.stringify({ id, action, ...values })); }
    catch { finish({ error: 'The phone calendar connection is unavailable.' }); }
  });
}

export async function stopDeviceCalendarSync() {
  if (native) await phone('clear', {}, 3000).catch(() => {});
}

export function calendarSyncCard(user, group, returned) {
  if (!group) return card('Calendar sync', node('p', { className: 'muted' }, 'Join a family to share your availability.'));
  const args = { p_group: group.id };
  const deviceKey = user.id + ':' + group.id;
  const message = node('p', { className: 'message', role: 'status' });
  const controls = node('div');
  const reveal = node('details', { open: Boolean(returned) }, node('summary', {}, 'Manage calendar sync'), message, controls);
  let started = false;

  function report(text, failed = false) {
    message.textContent = text;
    message.classList.toggle('message-error', failed);
  }

  function syncAction(run) {
    return async () => {
      try { await run(); }
      catch (error) { report(error.message, true); }
    };
  }

  async function draw(result = '') {
    controls.replaceChildren();
    report('Checking calendar connection…');
    const [status, available] = await Promise.all([
      rpc('calendar_sync_status', args),
      fetch(backend + '/functions/v1/calendar-sync', { cache: 'no-store' })
        .then(response => response.ok ? response.json() : {}).catch(() => ({})),
    ]);
    const source = status?.provider === 'google' ? 'Google Calendar' : 'Phone calendar';
    report(result === 'connected' ? 'Google Calendar is connected.'
      : result === 'failed' ? 'Google Calendar could not connect. Try again.'
      : result === 'phone' ? 'Phone calendar connected. Unavailable days will sync in the background.'
      : result === 'disconnected' ? 'Calendar disconnected. Its unavailable days have been removed.'
      : status ? source + ' connected.'
      : native ? 'No calendar connected. Tap Sync phone calendar to pick one.'
      : 'Phone calendar sync requires the Android test app.', result === 'failed');

    controls.append(
      ...(status?.synced_at ? [node('p', { className: 'muted' }, 'Last synced ' + dateLabel(status.synced_at))] : []),
      ...(status?.last_error ? [node('p', { className: 'muted' }, status.last_error === 'reconnect'
        ? 'Google access expired. Connect again to resume sharing.' : 'The last sync failed. It will retry automatically.')] : []),
      node('div', { className: 'actions' },
        button(status?.provider === 'google' ? 'Reconnect Google Calendar' : 'Sync Google Calendar',
          syncAction(async () => {
            const link = new URL(await beginGoogleCalendarSync(group.id));
            if (link.origin !== 'https://accounts.google.com') throw Error('Google Calendar could not connect.');
            location.assign(link.href);
          }), { disabled: available.google_enabled !== true }),
        button(status?.provider === 'phone' ? 'Change phone calendars' : 'Sync phone calendar', syncAction(async () => {
          report('Allow calendar access if Android asks, then check a calendar and tap Sync selected.');
          const selected = await phone('pick');
          if (!selected.count) {
            report('No calendars selected. Check at least one calendar, then tap Sync selected.', true);
            return;
          }
          report('Syncing your unavailable days…');
          const token = await rpc('connect_phone_calendar', args);
          try {
            await phone('connect', { token, key: deviceKey });
          } catch (error) {
            await rpc('disconnect_calendar_sync', args);
            throw error;
          }
          await draw('phone');
        }), { disabled: !native })),
      ...(!available.google_enabled ? [node('p', { className: 'muted' }, 'Google Calendar setup is pending.')] : []),
      ...(!native ? [node('p', { className: 'muted' }, 'Open the Family Gatherings app installed from the Android APK to sync a Samsung or other phone calendar.')] : []),
      ...(status ? [button('Disconnect calendar', syncAction(async () => {
        await rpc('disconnect_calendar_sync', args);
        if (native) await phone('disconnect', { key: deviceKey }).catch(() => {});
        await draw('disconnected');
      }))] : []),
    );
  }

  function load() {
    if (!reveal.open || started) return;
    started = true;
    draw(returned).catch(error => {
      report(error.message, true);
      started = false;
    });
  }
  reveal.ontoggle = load;
  load();
  return card('Calendar sync',
    node('p', {}, 'Connect one Google calendar or select calendars from your Android phone to mark unavailable days for ' + group.name + '.'),
    node('p', { className: 'muted' }, 'The app shares dates only. Event times, names, notes, and locations stay in your calendar. Disconnect to remove the synced dates.'),
    reveal);
}
