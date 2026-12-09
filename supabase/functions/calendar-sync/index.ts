import { unavailableDays } from './unavailable-days.mjs';

const project = Deno.env.get('SUPABASE_URL')!;
const publicKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const clientId = Deno.env.get('GOOGLE_CALENDAR_CLIENT_ID');
const secret = Deno.env.get('GOOGLE_CALENDAR_CLIENT_SECRET');
const app = 'https://danielransleben-cmd.github.io/Family-gatherings/';
const appOrigin = new URL(app).origin;
const callback = project + '/functions/v1/calendar-sync/callback';
const scope = 'https://www.googleapis.com/auth/calendar.freebusy';
const hour = 3600000;
const cors = {
  'Access-Control-Allow-Origin': appOrigin,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Cache-Control': 'no-store',
  'Vary': 'Origin',
};
const encoder = new TextEncoder();

type Connection = { id: string; google_credential: string; calendar_zone: string };
type OAuthState = { group_id: string; user_id: string; verifier: string; calendar_zone: string };
class Reconnect extends Error {}

function randomToken() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function toBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

async function encryptionKey() {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode('family-gatherings/calendar/v1:' + secret));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encrypt(token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encryptionKey(), encoder.encode(token));
  return toBase64Url(iv) + '.' + toBase64Url(new Uint8Array(bytes));
}

async function decrypt(value: string) {
  const [iv, data] = value.split('.');
  try {
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64Url(iv) }, await encryptionKey(), fromBase64Url(data));
    return new TextDecoder().decode(bytes);
  } catch { throw new Reconnect(); }
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: cors });
}

async function database<T>(action: string, data: object): Promise<T> {
  const response = await fetch(project + '/rest/v1/rpc/calendar_google_service', {
    method: 'POST',
    headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_action: action, p_data: data }), signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error('Calendar storage unavailable.');
  return response.json();
}

async function signedInUser(authorization: string | null) {
  if (!authorization?.startsWith('Bearer ')) return null;
  const response = await fetch(project + '/auth/v1/user', {
    headers: { apikey: publicKey, Authorization: authorization }, signal: AbortSignal.timeout(6000),
  });
  return response.ok ? (await response.json()).id as string : null;
}

async function token(values: Record<string, string>) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams({ client_id: clientId!, client_secret: secret!, ...values }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json();
  if (data.error === 'invalid_grant') throw new Reconnect();
  if (!response.ok || typeof data.access_token !== 'string') throw Error('Google authorization unavailable.');
  return data as { access_token: string; refresh_token?: string };
}

async function availability(accessToken: string, zone: string): Promise<string[]> {
  const now = Date.now();
  const start = new Date(now - 30 * hour).toISOString();
  const end = new Date(now + 90 * 24 * hour).toISOString();
  const response = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeMin: start, timeMax: end, items: [{ id: 'primary' }] }),
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401) throw new Reconnect();
  if (!response.ok) throw Error('Google availability unavailable.');
  const primary = (await response.json()).calendars?.primary;
  if (!Array.isArray(primary?.busy) || primary?.errors?.length) throw Error('Google availability unavailable.');
  return unavailableDays(primary.busy, zone, Date.parse(start), Date.parse(end));
}

function back(result: 'connected' | 'failed', group?: string) {
  const target = new URL(app);
  target.searchParams.set('calendar_sync', result);
  if (group) target.searchParams.set('family', group);
  return new Response(null, { status: 303, headers: { Location: target.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

async function finish(params: URLSearchParams) {
  let state: OAuthState | null = null;
  try {
    const stateToken = params.get('state');
    if (!stateToken || !/^[A-Za-z0-9_-]{43}$/.test(stateToken)) return back('failed');
    state = await database<OAuthState | null>('consume', { state: stateToken });
    const code = params.get('code');
    if (!state || !code || params.has('error')) return back('failed', state?.group_id);
    const tokens = await token({ code, code_verifier: state.verifier, grant_type: 'authorization_code', redirect_uri: callback });
    if (!tokens.refresh_token) return back('failed', state.group_id);
    const days = await availability(tokens.access_token, state.calendar_zone);
    await database('activate', { days, group_id: state.group_id, user_id: state.user_id,
      calendar_zone: state.calendar_zone, state: stateToken, credential: await encrypt(tokens.refresh_token) });
    return back('connected', state.group_id);
  } catch {
    return back('failed', state?.group_id);
  }
}

async function refresh(connection: Connection) {
  try {
    const tokens = await token({ refresh_token: await decrypt(connection.google_credential), grant_type: 'refresh_token' });
    await database('write', { days: await availability(tokens.access_token, connection.calendar_zone), id: connection.id });
  } catch (error) {
    await database('error', { id: connection.id, code: error instanceof Reconnect ? 'reconnect' : 'retry' });
  }
}

async function refreshJob(request: Request) {
  const { token: jobToken } = await request.json();
  if (typeof jobToken !== 'string' || !/^[0-9a-f]{64}$/.test(jobToken)) return json({ message: 'Unauthorized.' }, 401);
  const connections = await database<Connection[] | null>('claim', { token: jobToken });
  if (!connections) return json({ message: 'Unauthorized.' }, 401);
  // Limit concurrent Google requests while finishing batches within the edge function deadline.
  for (let offset = 0; offset < connections.length; offset += 5) {
    await Promise.allSettled(connections.slice(offset, offset + 5).map(refresh));
  }
  return json({ processed: connections.length });
}

Deno.serve(async request => {
  const url = new URL(request.url);
  const route = url.pathname.split('/').at(-1);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const configured = Boolean(clientId && secret);
  if (route === 'calendar-sync' && request.method === 'GET') return json({ google_enabled: configured });
  if (route === 'callback' && request.method === 'GET') {
    return configured ? finish(url.searchParams) : back('failed');
  }
  if (!configured) return json({ message: 'Google Calendar setup is pending.' }, 503);
  try {
    if (route === 'refresh' && request.method === 'POST') return await refreshJob(request);
    if (route !== 'calendar-sync' || request.method !== 'POST') return json({ message: 'Not found.' }, 404);
    if (request.headers.get('Origin') !== appOrigin) return json({ message: 'Unauthorized origin.' }, 403);
    const userId = await signedInUser(request.headers.get('Authorization'));
    if (!userId) return json({ message: 'Sign in to connect a calendar.' }, 401);
    const { group_id, calendar_zone } = await request.json();
    if (typeof group_id !== 'string' || !/^[0-9a-f-]{36}$/.test(group_id)) return json({ message: 'Choose a family.' }, 400);
    let zone;
    try { zone = new Intl.DateTimeFormat('en', { timeZone: calendar_zone }).resolvedOptions().timeZone; }
    catch { return json({ message: 'Choose a valid calendar time zone.' }, 400); }
    const state = randomToken();
    const verifier = randomToken();
    await database('prepare', { group_id, user_id: userId, state, verifier, calendar_zone: zone });
    const challenge = toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
    const link = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    link.search = new URLSearchParams({ client_id: clientId!, redirect_uri: callback, response_type: 'code',
      scope, state, code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent select_account' }).toString();
    return json({ url: link.href });
  } catch {
    return json({ message: 'Could not start calendar sync. Try again.' }, 502);
  }
});
