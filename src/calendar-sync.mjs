import { backend, beginGoogleCalendarSync, rpc } from './auth.mjs?v=24';
import { button, card, dateLabel, node } from './ui.mjs';

const pending = new Map();
const native = globalThis.FamilyCalendarNative;
const android = /Android/i.test(navigator.userAgent);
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
  const phoneSetup = node('div');
  let started = false;
  let waitingForPhone = false;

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
    phoneSetup.replaceChildren();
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
      : result === 'helper' ? 'Install the calendar helper once, then come back and tap Sync phone calendar.'
      : result === 'disconnected' ? 'Calendar disconnected. Its unavailable days have been removed.'
      : status ? source + ' connected.'
      : 'No calendar connected.', result === 'failed');

    controls.append(
      ...(status?.synced_at ? [node('p', { className: 'muted' }, 'Last synced ' + dateLabel(status.synced_at))] : []),
      ...(status?.last_error ? [node('p', { className: 'muted' }, status.last_error === 'reconnect'
        ? 'Google access expired. Connect again to resume sharing.' : 'The last sync failed. It will retry automatically.')] : []),
      ...(available.google_enabled === true ? [
        node('div', { className: 'calendar-google-explainer' },
          node('h3', {}, 'Connect with Google'),
          node('p', {}, 'Google opens its permission screen at accounts.google.com. It may display ',
            node('code', {}, new URL(backend).hostname), ', the service that connects Family Gatherings to Google.'),
          node('p', {}, 'The permission to view calendar availability lets us mark busy dates for your family.'),
          node('p', {}, node('a', { href: './privacy.html' }, 'How calendar sync uses your data'))),
      ] : []),
      node('div', { className: 'actions' },
        button(status?.provider === 'google' ? 'Reconnect Google Calendar' : 'Sync Google Calendar',
          syncAction(async () => {
            const link = new URL(await beginGoogleCalendarSync(group.id));
            if (link.origin !== 'https://accounts.google.com') throw Error('Google Calendar could not connect.');
            location.assign(link.href);
          }), { disabled: available.google_enabled !== true }),
        button(status?.provider === 'phone' ? 'Change phone calendars' : 'Sync phone calendar', syncAction(async () => {
          if (!native) {
            report('Getting the Android calendar picker ready…');
            const pair = await rpc('prepare_phone_calendar_handoff', args);
            if (!/^[0-9a-f]{64}$/.test(pair)) throw Error('Could not start phone calendar sync.');
            const fallback = new URL(location.pathname, location.origin);
            fallback.searchParams.set('calendar_sync', 'helper');
            fallback.searchParams.set('family', group.id);
            const picker = node('a', { href: 'intent://calendar-sync/connect?pair=' + pair
              + '#Intent;scheme=familygatherings;package=com.familygatherings.app.helper;S.browser_fallback_url='
              + encodeURIComponent(fallback.href) + ';end' }, 'Open calendar picker');
            picker.onclick = () => {
              waitingForPhone = true;
              window.addEventListener('focus', checkPhoneReturn);
              document.addEventListener('visibilitychange', checkPhoneReturn);
            };
            phoneSetup.replaceChildren(picker);
            report('Open the calendar picker to choose which calendars to sync.');
            picker.focus();
            return;
          }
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
        }), { disabled: !native && !android })),
      ...(!available.google_enabled ? [node('p', { className: 'muted' }, 'Google Calendar setup is pending.')] : []),
      ...(!native && android ? [
        ...(result === 'helper' ? [node('a', { href: './downloads/Family-Gatherings-Calendar-Helper.apk' }, 'Download Android calendar helper')] : []),
        node('p', { className: 'muted' }, 'Phone-only calendars need a one-time Android helper. Keep using this app and your current account.'),
        phoneSetup,
      ] : []),
      ...(status ? [button('Disconnect calendar', syncAction(async () => {
        await rpc('disconnect_calendar_sync', args);
        if (native) await phone('disconnect', { key: deviceKey }).catch(() => {});
        await draw('disconnected');
      }))] : []),
    );
  }

  function checkPhoneReturn() {
    if (document.hidden || !waitingForPhone) return;
    waitingForPhone = false;
    window.removeEventListener('focus', checkPhoneReturn);
    document.removeEventListener('visibilitychange', checkPhoneReturn);
    if (reveal.isConnected) draw().catch(error => report(error.message, true));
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
    node('p', { className: 'muted' }, 'Your family sees only unavailable dates. Disconnect to remove the synced dates.'),
    reveal);
}
