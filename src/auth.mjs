export const backend = 'https://gxwyupwszbtbcgaagypf.supabase.co';
const key = 'sb_publishable_-030BqtHa8I8y3MsO2OVdw_hi4A-BaV';
const sessionKey = 'fg-auth';

function readSession(scope) {
  try { return JSON.parse(window[scope].getItem(sessionKey)); }
  catch { return null; }
}

function writeSession(scope, value) {
  try {
    if (value) window[scope].setItem(sessionKey, JSON.stringify(value));
    else window[scope].removeItem(sessionKey);
    return true;
  } catch { return false; }
}

let session = readSession('sessionStorage');
let remembered = !session && Boolean(readSession('localStorage'));
session ??= readSession('localStorage');
let refreshing;

function save(value, remember = remembered) {
  session = value;
  const wasRemembered = remembered;
  remembered = Boolean(value) && remember && writeSession('localStorage', value);
  if (wasRemembered && !remembered) writeSession('localStorage', null);
  writeSession('sessionStorage', remembered ? null : value);
}

export function syncRememberedSession(event) {
  if (event.key !== sessionKey || event.storageArea !== localStorage) return false;
  if (session && !remembered) return false;
  const previous = session?.user?.id;
  session = readSession('localStorage');
  remembered = Boolean(session);
  return session?.user?.id !== previous;
}

async function request(path, { method = 'GET', body, token, prefer } = {}) {
  const response = await fetch(backend + path, {
    method,
    cache: 'no-store',
    headers: {
      apikey: key,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(prefer && { Prefer: prefer }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = Error(data?.message || data?.msg || data?.error_description || 'The request failed. Try again.');
    error.status = response.status;
    throw error;
  }
  return data;
}

export function currentUser() {
  return session?.user ?? null;
}

export async function register(email, password) {
  const redirect = new URL('./', location.href);
  const query = new URLSearchParams({ redirect_to: redirect.href });
  const result = await request('/auth/v1/signup?' + query, { method: 'POST', body: { email, password } });
  if (result.access_token) save(result, false);
  return currentUser();
}

export async function login(email, password, remember = false) {
  save(await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }), remember);
}

export async function logout() {
  try {
    if (session) await request('/auth/v1/logout?scope=local', { method: 'POST', token: await token() });
  } finally {
    save(null);
  }
}

async function token() {
  if (!session) throw Error('Sign in to continue.');
  if (session.expires_at > Date.now() / 1000 + 60) return session.access_token;
  const previous = session;
  const persist = remembered;

  async function refresh() {
    if (session !== previous) return;
    if (persist) {
      const latest = readSession('localStorage');
      if (!latest || latest.refresh_token !== previous.refresh_token) {
        session = latest;
        remembered = Boolean(latest);
        return;
      }
    }
    try {
      const next = await request('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', body: { refresh_token: previous.refresh_token },
      });
      if (session === previous) {
        const latest = persist ? readSession('localStorage') : previous;
        if (latest?.refresh_token === previous.refresh_token) save(next);
        else {
          session = latest;
          remembered = Boolean(latest);
        }
      }
    } catch (error) {
      if (session === previous && [400, 401, 403].includes(error.status)) save(null);
      throw error;
    }
  }

  refreshing ??= (persist && navigator.locks
    ? navigator.locks.request('fg-auth-refresh', refresh) : refresh()).finally(() => { refreshing = null; });
  await refreshing;
  if (!session || session.user.id !== previous.user.id) throw Error('Sign in to continue.');
  return session.access_token;
}

export async function beginGoogleCalendarSync(groupId) {
  const result = await request('/functions/v1/calendar-sync', {
    method: 'POST', body: { group_id: groupId, calendar_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }, token: await token(),
  });
  return result.url;
}

export async function rpc(name, body) {
  return request('/rest/v1/rpc/' + name, { method: 'POST', body, token: await token() });
}

async function tableRequest(table, filters = {}, options, parameters = {}) {
  const query = new URLSearchParams(Object.entries(filters).map(([column, value]) => [column, 'eq.' + value]));
  for (const [key, value] of Object.entries(parameters)) query.set(key, value);
  return request('/rest/v1/' + table + '?' + query, { ...options, token: await token() });
}

export function readTable(table, filters) {
  return tableRequest(table, filters);
}

export async function readAllRows(table, filters, columns) {
  const rows = [];
  const limit = 500;
  let page;
  do {
    page = await tableRequest(table, filters, undefined, {
      select: columns, order: 'id.asc', limit,
      ...(rows.length ? { id: 'gt.' + rows.at(-1).id } : {}),
    });
    rows.push(...page);
  } while (page.length === limit);
  return rows;
}

export function insertRow(table, body) {
  return tableRequest(table, {}, { method: 'POST', body, prefer: 'return=representation' });
}

export async function updateRow(table, filters, body) {
  const rows = await tableRequest(table, filters, { method: 'PATCH', body, prefer: 'return=representation' });
  if (!rows.length) throw Error('This record is no longer available to edit.');
}

export async function deleteRow(table, filters) {
  const rows = await tableRequest(table, filters, { method: 'DELETE', prefer: 'return=representation' });
  if (!rows.length) throw Error('This record is no longer available to remove.');
}

// Keep primary key columns out of PATCH payloads. Several tables grant UPDATE only on editable columns.
export async function putRow(table, filters, editable, extra = {}) {
  const existing = await readTable(table, filters);
  if (existing.length) return updateRow(table, filters, editable);
  try {
    return await insertRow(table, { ...filters, ...editable, ...extra });
  } catch (error) {
    if (error.status !== 409) throw error;
    return updateRow(table, filters, editable);
  }
}
