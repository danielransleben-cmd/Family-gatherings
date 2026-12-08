import { deleteRow, insertRow, putRow, readTable, rpc, updateRow } from './auth.mjs';
import { button, card, copyableLink, dateLabel, field, form, node, select } from './ui.mjs';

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
  return copyableLink(link, label, copyLabel);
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


export async function groupSettings(ctx) {
  const owner = ctx.group.owner_id === ctx.user.id;
  const linkStatus = owner
    ? await rpc('manage_family_group_link', { p_group: ctx.group.id, p_action: 'status' }).catch(() => null)
    : null;
  return [
    card(ctx.group.name, node('ul', {}, ctx.roster.map(member => node('li', {}, ctx.name(member.user_id))))),
    ...(owner ? [invitationsCard(ctx, linkStatus)] : []),
  ];
}

function shareBirthday(existing, groupName) {
  return node('label', { className: 'check' },
    node('input', { type: 'checkbox', name: 'share', checked: existing?.share_birthday ?? false }),
    'Show on the ' + groupName + ' calendar');
}

function householdDetails(ctx, key, label, ...content) {
  const open = (ctx.view.householdDetails ??= new Set());
  const details = node('details', { open: open.has(key) }, node('summary', {}, label), content);
  details.ontoggle = () => {
    if (details.open) open.add(key);
    else open.delete(key);
  };
  return details;
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function budgetEditor(ctx, household, rows) {
  const total = kind => rows.filter(row => row.kind === kind).reduce((sum, row) => sum + row.monthly_cents, 0);
  const income = total('income');
  const expenses = total('expense');
  const totals = node('dl', { className: 'budget-totals' }, [
    ['Monthly income', income], ['Planned expenses', expenses], ['Left to budget', income - expenses],
  ].map(([label, amount]) => node('div', {}, node('dt', {}, label), node('dd', {}, money.format(amount / 100)))));
  const editor = row => form(row ? 'Save budget item' : 'Add budget item', async values => {
    const changes = { label: values.label.trim(), kind: values.kind, monthly_cents: Math.round(Number(values.amount) * 100) };
    if (!changes.label) throw Error('Enter a name for this budget item.');
    if (row) await updateRow('household_budget', { id: row.id }, changes);
    else await insertRow('household_budget', { household_id: household.id, ...changes });
    await ctx.reload();
  }, node('div', { className: 'form-grid' },
    field('Name', 'label', { required: true, maxLength: 100, value: row?.label ?? '' }),
    select('Type', 'kind', [['expense', 'Expense'], ['income', 'Income']], row?.kind ?? 'expense'),
    field('Monthly amount ($)', 'amount', {
      type: 'number', min: '.01', max: 1000000, step: '.01', required: true,
      value: row ? (row.monthly_cents / 100).toFixed(2) : '',
    })));
  return node('div', { className: 'household-budget' }, node('h4', {}, 'Monthly budget'), totals,
    rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label)).map(row =>
      householdDetails(ctx, 'budget-' + row.id, row.label + ' · ' + money.format(row.monthly_cents / 100),
        editor(row), button('Remove budget item', ctx.action(async () => {
          if (!window.confirm('Remove this budget item?')) return;
          await deleteRow('household_budget', { id: row.id });
          await ctx.reload();
        })))),
    householdDetails(ctx, 'add-budget-' + household.id, 'Add a budget item', editor()));
}

function privateHousehold(ctx, household, members, dependents, budget) {
  const owner = household.manager_id === ctx.user.id;
  const added = members.filter(row => row.household_id === household.id);
  const available = ctx.roster.filter(row =>
    row.user_id !== ctx.user.id && !added.some(member => member.user_id === row.user_id));
  const householdKey = { group_id: ctx.group.id, household_id: household.id };
  return card(household.name,
    node('h3', {}, 'People'),
    node('ul', { className: 'records' },
      node('li', {}, ctx.name(household.manager_id), node('span', { className: 'muted' }, 'Household owner')),
      added.map(row => node('li', {}, ctx.name(row.user_id), owner
        ? button('Remove access', ctx.action(async () => {
          if (!window.confirm('Remove this account’s access to your household?')) return;
          await deleteRow('household_members', { household_id: household.id, user_id: row.user_id });
          await ctx.reload();
        }))
        : node('span', { className: 'muted' }, 'Shared access'))),
      dependents.map(person => node('li', {}, person.display_name, node('span', { className: 'muted' }, 'Dependent')))),
    householdDetails(ctx, 'add-dependent-' + household.id, 'Add dependent',
      form('Add to household', async values => {
        await insertRow('dependents', { ...householdKey, display_name: values.name.trim() });
        await ctx.reload();
      }, field('Name', 'name', { required: true, maxLength: 100 }))),
    owner && householdDetails(ctx, 'access-' + household.id, 'Share household with another account',
      node('p', { className: 'muted' }, 'Choose someone who already joined this family group. They’ll be able to edit the household, manage dependent RSVPs, and see the budget.'),
      available.length ? form('Grant household access', async values => {
        await insertRow('household_members', { ...householdKey, user_id: values.account });
        await ctx.reload();
      }, select('Family member', 'account', available.map(row => [row.user_id, ctx.name(row.user_id)])))
        : node('p', {}, 'Invite their account to the family group from Account first.')),
    householdDetails(ctx, 'settings-' + household.id, 'Household settings',
      owner ? form('Rename household', async values => {
        await updateRow('households', { id: household.id }, { name: values.name.trim() });
        await ctx.reload();
      }, field('Household name', 'name', { required: true, maxLength: 100, value: household.name }))
        : button('Leave household', ctx.action(async () => {
          if (!window.confirm('Leave this household? You will lose access until the owner adds you again.')) return;
          await deleteRow('household_members', { household_id: household.id, user_id: ctx.user.id });
          await ctx.reload();
        })),
      dependents.map(person => householdDetails(ctx, 'edit-' + person.id, 'Edit ' + person.display_name,
        form('Save name', async values => {
          await updateRow('dependents', { id: person.id }, { display_name: values.name.trim() });
          await ctx.reload();
        }, field('Name', 'name', { required: true, maxLength: 100, value: person.display_name })),
        button('Remove dependent', ctx.action(async () => {
          if (!window.confirm('Remove this dependent and their RSVPs from the household?')) return;
          await deleteRow('dependents', { id: person.id });
          await ctx.reload();
        }))))),
    budgetEditor(ctx, household, budget));
}

export async function familyPage(ctx) {
  const filters = { group_id: ctx.group.id };
  const key = { ...filters, user_id: ctx.user.id };
  const [households, dependents, members, birthdays, budgets] = await Promise.all([
    readTable('households', filters), readTable('dependents', filters), readTable('household_members', filters),
    readTable('member_birthdays', key), readTable('household_budget'),
  ]);
  const [own] = birthdays;
  function birthdayEditor(person, title, save, remove) {
    const shared = person?.share_birthday;
    return householdDetails(ctx, 'birthday-' + (person?.id ?? 'mine'),
      title + (person?.birth_month ? ' · ' + labelDate(person) + (shared ? ' · Shared' : ' · Private') : ''),
    form('Save birthday', async values => {
      const date = birthday(values);
      if (!date.birth_month) throw Error('Enter a month and day.');
      await save({ ...date, share_birthday: Boolean(values.share) });
      await ctx.reload();
    }, birthdayFields(person), shareBirthday(person, ctx.group.name)),
    person?.birth_month && button('Remove birthday', ctx.action(async () => {
      await remove();
      await ctx.reload();
    })));
  }

  return [
    ...households.map(household => privateHousehold(ctx, household, members,
      dependents.filter(row => row.household_id === household.id),
      budgets.filter(row => row.household_id === household.id))),
    card('Birthdays',
      birthdayEditor(own, 'My birthday', values => putRow('member_birthdays', key, values),
        () => deleteRow('member_birthdays', key)),
      dependents.map(person => birthdayEditor(person, person.display_name,
        values => updateRow('dependents', { id: person.id }, values),
        () => updateRow('dependents', { id: person.id }, { birth_month: null, birth_day: null, share_birthday: false })))),
    card(households.length ? 'Another household' : 'Your household',
      node('details', { open: !households.length }, node('summary', {}, 'Create household'),
        form('Create household', async values => {
          await insertRow('households', { ...filters, manager_id: ctx.user.id, name: values.name.trim() });
          await ctx.reload();
        }, field('Household name', 'name', { required: true, maxLength: 100 })))),
  ];
}
