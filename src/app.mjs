import { calendarSyncCard, stopDeviceCalendarSync } from './calendar-sync.mjs?v=31';
import { alertsPage, loadAlerts, notificationSettings, unreadCount } from './alerts.mjs?v=32';
import { currentUser, login, logout, putRow, readTable, register, rpc, syncRememberedSession } from './auth.mjs?v=24';
import { schedulePage } from './calendar.mjs?v=32';
import { disableDevicePush } from './device-push.mjs';
import { eventLink, readEventLink, withoutEventLink } from './event-links.mjs';
import { eventPage, eventsPage, eventPlannerPage } from './events.mjs?v=32';
import { familyPage, groupSettings } from './family.mjs?v=32';
import { button, card, field, form, node, select } from './ui.mjs';

const app = document.querySelector('#app');
const navigation = document.querySelector('#navigation');
const header = document.querySelector('#family-picker');
const status = document.querySelector('#global-status');
const menu = [['events', 'Calendar'], ['schedule', 'My schedule'], ['planner', 'Event planner'], ['family', 'Family'], ['account', 'Account']];
let page = 'events';
let pageInput;
let groupId;
const groupViews = new Map();
let renderId = 0;
let alertContext;
let alertButton;
let alertRequest;
let alertItems = [];
function refreshAlerts() {
  const ctx = alertContext;
  if (!ctx || alertRequest === ctx) return;
  alertRequest = ctx;
  loadAlerts(ctx).then(items => {
    if (alertContext !== ctx || currentUser()?.id !== ctx.user.id) return;
    alertItems = items;
    updateAlertButton();
  }).catch(() => {}).finally(() => {
    if (alertRequest === ctx) alertRequest = undefined;
  });
}
function updateAlertButton() {
  if (!alertButton || !alertContext) return;
  const unread = unreadCount(alertContext, alertItems);
  alertButton.textContent = unread ? 'Alerts (' + unread + ')' : 'Alerts';
}
window.setInterval(refreshAlerts, 60000);
window.addEventListener('fg-alerts-refresh', refreshAlerts);
navigator.serviceWorker?.addEventListener('message', event => {
  if (event.data?.type === 'family-event-push') refreshAlerts();
});
window.addEventListener('online', refreshAlerts);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshAlerts();
});
function captureInvite() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const invited = fragment.get('invite');
  if (invited || fragment.has('access_token') || fragment.has('error_code')) {
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (!/^[0-9a-f]{64}$/.test(invited ?? '')) return '';
  sessionStorage.setItem('fg-invite', invited);
  return invited;
}

let pendingInvite = captureInvite() || sessionStorage.getItem('fg-invite') || '';

function usePageFromUrl(fallback = 'events') {
  const link = readEventLink(location.href);
  const params = new URL(location.href).searchParams;
  const alerts = params.get('alerts');
  const calendarSync = params.get('calendar_sync');
  page = pendingInvite || calendarSync ? 'account' : link ? 'event' : alerts ? 'alerts' : fallback;
  pageInput = page === 'event' ? link.eventId : undefined;
  if (calendarSync && params.get('family')) groupId = params.get('family');
  else if (link) groupId = link.groupId;
  else if (alerts) groupId = alerts;
}

usePageFromUrl();
window.addEventListener('storage', event => {
  if (syncRememberedSession(event)) {
    usePageFromUrl();
    render();
  }
});
window.addEventListener('popstate', () => {
  usePageFromUrl();
  render();
});
window.addEventListener('hashchange', () => {
  const invited = captureInvite();
  if (!invited) return;
  pendingInvite = invited;
  usePageFromUrl();
  render();
});

function go(destination, input) {
  page = destination;
  pageInput = input;
  const url = destination === 'event' ? eventLink(location.href, groupId, input) : withoutEventLink(location.href);
  url.searchParams.delete('alerts');
  url.searchParams.delete('calendar_sync');
  if (url.href !== location.href) history.pushState(null, '', url);
  return render();
}

function action(callback) {
  return async () => {
    status.textContent = '';
    try { await callback(); } catch (error) { status.textContent = error.message; }
  };
}

function signedOutPage() {
  const fields = autocomplete => [
    field('Email', 'email', { type: 'email', required: true, autocomplete: 'email' }),
    field('Password', 'password', {
      type: 'password', required: true, ...(autocomplete === 'new-password' && { minLength: 8 }), autocomplete,
    }),
  ];
  return [card('Sign in',
    node('p', {}, 'See when your family is free, plan gatherings, and reply to invitations.'),
    pendingInvite && node('p', {}, 'Sign in or create an account to accept your family invitation.'),
    !pendingInvite && page === 'event' && node('p', {}, 'Sign in to open the shared event.'),
    form('Sign in', async values => {
      await login(values.email.trim(), values.password, Boolean(values.remember));
      usePageFromUrl();
      await render();
    }, fields('current-password'),
    node('label', { className: 'check' },
      node('input', { type: 'checkbox', name: 'remember' }), 'Remember me on this device'))),
  card('Create an account', form('Register', async values => {
    let user;
    try {
      user = await register(values.email.trim(), values.password);
    } catch (error) {
      if (error.status === 429 || /email rate limit/i.test(error.message)) {
        throw Error('The confirmation email could not be sent because too many signup requests were made. Try again later or contact your family organizer.');
      }
      if (/email address not authorized|sending confirmation email/i.test(error.message)) {
        throw Error('The confirmation email could not be sent. Contact your family organizer for help setting up your account.');
      }
      throw error;
    }
    if (user) {
      usePageFromUrl('account');
      return render();
    }
    return 'Check your inbox and spam for a confirmation email. If it doesn’t arrive, contact your family organizer for help.';
  }, fields('new-password')))];
}

async function accountPage(user, input, group) {
  const key = { user_id: user.id };
  const [[profile], notifications] = await Promise.all([readTable('profiles', key), notificationSettings(user)]);
  if (input === 'notifications') return [notifications, button('Back to Account', () => go('account'))];
  const familyOptions = [
    card('Join a family', form('Accept invitation', async values => {
      const code = values.invite.trim().replace(/^.*#invite=/, '');
      groupId = await rpc('join_family_group', { p_token: code });
      pendingInvite = '';
      sessionStorage.removeItem('fg-invite');
      const link = readEventLink(location.href);
      if (link?.groupId === groupId) {
        usePageFromUrl();
        await render();
      } else {
        await go('events');
      }
    }, field('Invitation link or code', 'invite', { value: pendingInvite, required: true, autocomplete: 'off' }))),
    card('Start a family', form('Create family', async values => {
      groupId = await rpc('create_family_group', { p_name: values.family.trim() });
      await go('family');
    }, field('Family name', 'family', { required: true, maxLength: 100 }))),
  ];
  return [
    card('Account', node('details', {}, node('summary', {}, 'Profile and sign-in'),
      node('p', { className: 'muted' }, user.email ?? ''),
      form('Save display name', async values => {
        const display_name = values.display.trim();
        if (!display_name) throw Error('Enter the name you want your family to see.');
        await putRow('profiles', key, { display_name });
        return 'Display name saved.';
      }, field('Display name', 'display', { value: profile?.display_name ?? '', required: true, maxLength: 100 })),
      button('Sign out', signOut))),
    calendarSyncCard(user, group, new URL(location.href).searchParams.get('calendar_sync')),
    notifications,
    ...(group && !pendingInvite ? [node('details', {}, node('summary', {}, 'Join or start another family'), familyOptions)] : familyOptions),
  ];
}

async function signOut() {
  await Promise.allSettled([stopDeviceCalendarSync(), disableDevicePush()]);
  try { localStorage.removeItem('fg-device-push-user'); } catch {}
  groupId = undefined;
  groupViews.clear();
  pendingInvite = '';
  sessionStorage.removeItem('fg-invite');
  try { await logout(); } catch {}
  await go('account');
}

async function render({ keepContent = false } = {}) {
  const id = ++renderId;
  status.textContent = '';
  const user = currentUser();
  app.classList.toggle('auth-view', !user);
  if (!user) {
    alertContext = alertButton = undefined;
    alertItems = [];
    navigation.replaceChildren();
    header.replaceChildren();
    app.replaceChildren(...signedOutPage());
    return;
  }
  if (!keepContent) app.replaceChildren(node('p', { className: 'loading' }, 'Loading…'));
  try {
    const groups = await readTable('family_groups');
    if (id !== renderId) return;
    groups.sort((a, b) => a.name.localeCompare(b.name));
    const requestedGroup = page === 'event' ? (readEventLink(location.href)?.groupId ?? groupId) : groupId;
    const missingEventFamily = page === 'event' && !groups.some(group => group.id === requestedGroup);
    groupId = requestedGroup;
    groupId = groups.some(group => group.id === groupId) ? groupId : groups[0]?.id;
    const group = groups.find(entry => entry.id === groupId);
    if (!group && !missingEventFamily) page = 'account';
    header.replaceChildren();
    if (groups.length > 1) {
      const picker = select('Family', 'family', groups.map(entry => [entry.id, entry.name]), groupId);
      picker.onchange = event => {
        groupId = event.target.value;
        go('events');
      };
      header.append(picker);
    } else if (group) header.append(node('p', { className: 'family-name' }, group.name));
    navigation.replaceChildren(...menu.filter(([key]) => group || key === 'account').map(([key, label]) => {
      const item = button(label, () => go(key));
      if (page === key || (page === 'event' && key === 'events')) {
        item.setAttribute('aria-current', 'page');
      }
      return item;
    }));
    let content;
    if (missingEventFamily) {
      alertContext = alertButton = undefined;
      alertItems = [];
      content = [card('This event is in another family',
        node('p', {}, 'Ask the sender for a family invitation, then use it to join.'),
        button('Join a family', () => {
          page = 'account';
          return render();
        }),
        group && button('Open my calendar', () => go('events')))];
    } else if (!group) {
      alertContext = alertButton = undefined;
      alertItems = [];
      content = await accountPage(user, pageInput);
    }
    else {
      const roster = await rpc('family_roster', { p_group: group.id });
      const names = new Map(roster.map((member, index) => [member.user_id, member.display_name || 'Member ' + (index + 1)]));
      if (!groupViews.has(group.id)) groupViews.set(group.id, {});
      const ctx = { user, group, roster, view: groupViews.get(group.id), name: key => key === user.id ? 'You' : names.get(key) ?? 'Family member',
        go, action, reload: () => render({ keepContent: true }) };
      if (id !== renderId) return;
      if (alertContext?.group.id !== group.id || alertContext?.user.id !== user.id) alertItems = [];
      alertContext = ctx;
      alertButton = button('Alerts', () => go('alerts'), { className: 'header-alerts' });
      header.append(alertButton);
      updateAlertButton();
      const pages = { events: eventsPage, event: eventPage, schedule: schedulePage, alerts: alertsPage,
        planner: eventPlannerPage, family: familyPage,
        account: async () => [...await accountPage(user, pageInput, group), ...(pageInput || group.owner_id !== user.id ? [] : [
          node('details', {}, node('summary', {}, 'Manage family'), await groupSettings(ctx)),
        ])] };
      content = await pages[page](ctx, pageInput);
    }
    if (id === renderId) {
      const scroll = window.scrollY;
      app.replaceChildren(...content);
      if (keepContent) window.scrollTo(0, scroll);
      else if (page === 'alerts' || pageInput === 'notifications') window.scrollTo(0, 0);
      refreshAlerts();
    }
  } catch (error) {
    if (id !== renderId) return;
    if (!currentUser()) return render();
    app.replaceChildren(card('Unable to load this page', node('p', {}, error.message),
      button('Retry', render), button('Sign out', signOut)));
  }
}

const install = document.querySelector('#install');
const installHelp = document.querySelector('#install-help');
const standalone = window.matchMedia('(display-mode: standalone)');
let installPrompt;
let installed = false;

function updateInstallButton() {
  install.hidden = installed || standalone.matches || navigator.standalone === true;
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  updateInstallButton();
});
window.addEventListener('appinstalled', () => {
  installed = true;
  installPrompt = null;
  if (installHelp.open) installHelp.close();
  updateInstallButton();
});
standalone.addEventListener('change', updateInstallButton);
document.querySelector('#close-install-help').onclick = () => installHelp.close();
install.onclick = async () => {
  if (!installPrompt) {
    installHelp.showModal();
    return;
  }
  const prompt = installPrompt;
  installPrompt = null;
  install.disabled = true;
  try {
    await prompt.prompt();
  } catch {
    if (!install.hidden) installHelp.showModal();
  } finally {
    install.disabled = false;
  }
};
updateInstallButton();
navigator.serviceWorker?.register('./sw.js').catch(error => console.warn('App shell unavailable:', error.message));
render();
