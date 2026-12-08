import { currentUser, login, logout, putRow, readTable, register, rpc } from './auth.mjs';
import { plannerPage, schedulePage } from './calendar.mjs';
import { eventPage, eventsPage } from './events.mjs';
import { familyPage } from './family.mjs';
import { button, card, field, form, node, select } from './ui.mjs';

const app = document.querySelector('#app');
const navigation = document.querySelector('#navigation');
const header = document.querySelector('#family-picker');
const status = document.querySelector('#global-status');
const menu = [['events', 'Calendar'], ['schedule', 'My schedule'], ['planner', 'Find dates'], ['family', 'Family'], ['account', 'Account']];
let page = 'events';
let eventId;
let groupId;
let renderId = 0;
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
if (pendingInvite) page = 'account';
window.addEventListener('hashchange', () => {
  const invited = captureInvite();
  if (!invited) return;
  pendingInvite = invited;
  go('account');
});

function go(destination, id) {
  page = destination;
  eventId = id;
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
    pendingInvite && node('p', {}, 'Sign in or create an account to accept your family invitation.'),
    form('Sign in', async values => {
      await login(values.email.trim(), values.password);
      await go(pendingInvite ? 'account' : 'events');
    }, fields('current-password'))),
  card('Create an account', form('Register', async values => {
    const user = await register(values.email.trim(), values.password);
    if (user) return go('account');
    return 'Check your inbox to confirm your email, then return here to sign in.';
  }, fields('new-password')))];
}

async function accountPage(user) {
  const key = { user_id: user.id };
  const [profile] = await readTable('profiles', key);
  return [
    card('Account', node('p', { className: 'muted' }, user.email ?? ''),
      form('Save display name', async values => {
        const display_name = values.display.trim();
        if (!display_name) throw Error('Enter the name you want your family to see.');
        await putRow('profiles', key, { display_name });
        return 'Display name saved.';
      }, field('Display name', 'display', { value: profile?.display_name ?? '', required: true, maxLength: 100 })),
      button('Sign out', signOut)),
    card('Join a family', form('Accept invitation', async values => {
      const code = values.invite.trim().replace(/^.*#invite=/, '');
      groupId = await rpc('join_family_group', { p_token: code });
      pendingInvite = '';
      sessionStorage.removeItem('fg-invite');
      await go('events');
    }, field('Invitation link or code', 'invite', { value: pendingInvite, required: true, autocomplete: 'off' }))),
    card('Start a family', form('Create family', async values => {
      groupId = await rpc('create_family_group', { p_name: values.family.trim() });
      await go('family');
    }, field('Family name', 'family', { required: true, maxLength: 100 }))),
  ];
}

async function signOut() {
  groupId = undefined;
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
    groupId = groups.some(group => group.id === groupId) ? groupId : groups[0]?.id;
    const group = groups.find(entry => entry.id === groupId);
    if (!group) page = 'account';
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
      if (page === key || (page === 'event' && key === 'events')) item.setAttribute('aria-current', 'page');
      return item;
    }));
    let content;
    if (page === 'account') content = await accountPage(user);
    else {
      const roster = await rpc('family_roster', { p_group: group.id });
      const names = new Map(roster.map((member, index) => [member.user_id, member.display_name || 'Member ' + (index + 1)]));
      const ctx = { user, group, roster, name: key => key === user.id ? 'You' : names.get(key) ?? 'Family member',
        go, action, reload: () => render({ keepContent: true }) };
      const pages = { events: eventsPage, event: eventPage, schedule: schedulePage, planner: plannerPage, family: familyPage };
      content = await pages[page](ctx, eventId);
    }
    if (id === renderId) {
      const scroll = window.scrollY;
      app.replaceChildren(...content);
      if (keepContent) window.scrollTo(0, scroll);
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
