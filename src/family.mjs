import { deleteRow, insertRow, putRow, readTable, rpc } from './auth.mjs';
import { button, card, dateLabel, field, form, node } from './ui.mjs';

function birthdayFields(existing) {
  return node('div', { className: 'form-grid' },
    field('Birth month', 'month', { type: 'number', min: 1, max: 12, value: existing?.birth_month ?? '' }),
    field('Birth day', 'day', { type: 'number', min: 1, max: 31, value: existing?.birth_day ?? '' }));
}

function birthday(values) {
  if (Boolean(values.month) !== Boolean(values.day)) throw Error('Enter both the month and day.');
  const month = Number(values.month) || null;
  const day = Number(values.day) || null;
  if (month && new Date(Date.UTC(2000, month - 1, day)).getUTCMonth() + 1 !== month) throw Error('Enter a valid birthday.');
  return { birth_month: month, birth_day: day };
}

function labelDate(row) {
  return new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, row.birth_month - 1, row.birth_day)));
}

function inviteShare(code, label, copyLabel) {
  const link = new URL('./', location.href);
  link.hash = 'invite=' + code;
  const status = node('p', { className: 'message' });
  status.setAttribute('role', 'status');
  return [
    field(label, 'invitation-link', { value: link.href, readOnly: true }),
    button(copyLabel, async () => {
      try {
        await navigator.clipboard.writeText(link.href);
        status.textContent = 'Copied.';
      } catch { status.textContent = 'Select the invitation link above to copy it.'; }
    }),
    status,
  ];
}

function invitationsCard(ctx, initial) {
  const single = node('div');
  const shared = node('div');
  const message = node('p', { className: 'message' });
  message.setAttribute('role', 'status');
  const manage = action => rpc('manage_family_group_link', { p_group: ctx.group.id, p_action: action });
  function showGroupLink(state) {
    const active = Boolean(state.expires_at);
    const generate = button(active ? 'Replace group link' : 'Create group link', ctx.action(async () => {
      if (active && !window.confirm('Replace this group link? The old link will stop working.')) return;
      showGroupLink(await manage(active ? 'replace' : 'create'));
      message.textContent = active ? 'New group link created.' : 'Group link created.';
    }), { className: 'primary' });
    const revoke = active && button('Revoke group link', ctx.action(async () => {
      if (!window.confirm('Revoke this group link? People who already joined will keep their access.')) return;
      showGroupLink(await manage('revoke'));
      message.textContent = 'Group link revoked.';
    }));
    shared.replaceChildren(
      node('p', { className: 'muted' }, active
        ? 'Active until ' + dateLabel(state.expires_at) + '.'
        : 'Create one link for your family group chat. It expires after seven days.'),
      ...(state.token ? inviteShare(state.token, 'Group invitation link', 'Copy group link') : []),
      node('div', { className: 'actions' }, generate, revoke),
    );
  }
  if (initial) showGroupLink(initial);
  else shared.append(button('Load group link status', ctx.action(async () => {
    showGroupLink(await manage('status'));
  })));
  return card('Invitations',
    node('h3', {}, 'Group link'),
    node('p', {}, 'Anyone with this link can sign in and join. Share it in a private family chat.'),
    shared, message,
    node('details', {}, node('summary', {}, 'One-time invite'),
      node('p', { className: 'muted' }, 'This link works once and expires after seven days.'),
      button('Create invitation code', ctx.action(async () => {
        const code = await rpc('create_family_invite', { p_group: ctx.group.id });
        single.replaceChildren(...inviteShare(code, 'Invitation link', 'Copy invitation link'));
      })), single));
}

export async function familyPage(ctx) {
  const filters = { group_id: ctx.group.id };
  const [households, dependents, birthdays] = await Promise.all(
    ['households', 'dependents', 'member_birthdays'].map(table => readTable(table, filters)),
  );
  const key = { ...filters, user_id: ctx.user.id };
  const own = birthdays.find(entry => entry.user_id === ctx.user.id);
  const visibleBirthdays = [...birthdays.map(row => ({ ...row, name: ctx.name(row.user_id) })),
    ...dependents.filter(row => row.birth_month).map(row => ({ ...row, name: row.display_name }))];
  const owner = ctx.group.owner_id === ctx.user.id;
  const linkStatus = owner
    ? await rpc('manage_family_group_link', { p_group: ctx.group.id, p_action: 'status' }).catch(() => null)
    : null;
  return [
    card(ctx.group.name, node('ul', {}, ctx.roster.map(member => node('li', {}, ctx.name(member.user_id))))),
    owner && invitationsCard(ctx, linkStatus),
    card('Birthdays',
      visibleBirthdays.length ? node('ul', {}, visibleBirthdays.sort((a, b) => a.birth_month - b.birth_month || a.birth_day - b.birth_day)
        .map(row => node('li', {}, labelDate(row) + ' · ' + row.name))) : node('p', {}, 'No birthdays shared yet.'),
      form('Share my birthday', async values => {
        const date = birthday(values);
        if (!date.birth_month) throw Error('Enter the month and day you want to share.');
        await putRow('member_birthdays', key, date);
        await ctx.reload();
      }, birthdayFields(own)),
      own && button('Stop sharing my birthday', ctx.action(async () => {
        await deleteRow('member_birthdays', key);
        await ctx.reload();
      }))),
    card('Households',
      households.map(household => {
        const householdKey = { ...filters, household_id: household.id };
        const manager = household.manager_id === ctx.user.id;
        return node('article', { className: 'subcard' }, node('h3', {}, household.name),
          node('ul', { className: 'records' }, dependents.filter(row => row.household_id === household.id).map(row =>
            node('li', {}, row.display_name + (row.birth_month ? ' · ' + labelDate(row) : ''),
              manager && button('Remove', ctx.action(async () => {
                if (!window.confirm('Remove this dependent from the household?')) return;
                await deleteRow('dependents', { id: row.id, ...householdKey });
                await ctx.reload();
              }))))),
          manager && form('Add dependent', async values => {
            await insertRow('dependents', { ...householdKey, display_name: values.name.trim(), ...birthday(values) });
            await ctx.reload();
          }, field('Name', 'name', { required: true, maxLength: 100 }), birthdayFields()));
      }),
      form('Create household', async values => {
        await insertRow('households', { ...filters, manager_id: ctx.user.id, name: values.name.trim() });
        await ctx.reload();
      }, field('Household name', 'name', { required: true, maxLength: 100 }))),
  ];
}
