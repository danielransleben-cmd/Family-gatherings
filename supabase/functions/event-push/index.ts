import { createECDH } from 'node:crypto';
import { Buffer } from 'node:buffer';
import webPush from 'npm:web-push@3.6.7';

const appOrigin = 'https://danielransleben-cmd.github.io';
const project = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const headers = { 'Access-Control-Allow-Origin': appOrigin, 'Cache-Control': 'no-store', Vary: 'Origin' };

type Delivery = {
  id: string;
  attempt: number;
  event: string;
  group: string;
  kind: 'new_event' | 'rsvp_ping';
  deliver: boolean;
  subscription: { endpoint: string; keys: { auth: string; p256dh: string } };
};

async function database<T>(action: string, data: object = {}): Promise<T> {
  const response = await fetch(project + '/rest/v1/rpc/event_push_service', {
    method: 'POST',
    headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_action: action, p_data: data }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error('Could not reach notification storage.');
  return await response.json();
}

let cachedKeys: Promise<{ subject: string; publicKey: string; privateKey: string }> | undefined;
function keys() {
  cachedKeys ??= database<string>('key').then(secret => {
    const privateKey = Buffer.from(secret, 'hex');
    const curve = createECDH('prime256v1');
    curve.setPrivateKey(privateKey);
    return { subject: appOrigin + '/Family-gatherings/', publicKey: curve.getPublicKey().toString('base64url'),
      privateKey: privateKey.toString('base64url') };
  }).catch(error => { cachedKeys = undefined; throw error; });
  return cachedKeys;
}

function allowed(endpoint: string) {
  const url = new URL(endpoint);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port
    && /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/.test(url.hostname);
}

async function send(delivery: Delivery, vapidDetails: Awaited<ReturnType<typeof keys>>) {
  let outcome = 'done';
  if (delivery.deliver && allowed(delivery.subscription.endpoint)) {
    const body = delivery.kind === 'new_event' ? 'A new family event was added.' : 'Your family organizer asked for your RSVP.';
    try {
      await webPush.sendNotification(delivery.subscription, JSON.stringify({
        body, id: delivery.id, event: delivery.event, group: delivery.group,
      }), { vapidDetails, TTL: 1200, urgency: 'normal', timeout: 4500 });
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      outcome = status === 404 || status === 410 ? 'expired' : !status || status === 429 || status >= 500 ? 'retry' : 'done';
      if (outcome !== 'expired') console.warn('Push provider response', status ?? 'network error');
    }
  }
  await database('finish', { id: delivery.id, attempt: delivery.attempt, outcome });
}

Deno.serve(async request => {
  try {
    if (request.method === 'GET') return Response.json({ publicKey: (await keys()).publicKey }, { headers });
    if (request.method !== 'POST') return new Response(null, { status: 405, headers });
    const { token } = await request.json();
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return new Response(null, { status: 401 });
    const deliveries = await database<Delivery[] | null>('claim', { token });
    if (!deliveries) return new Response(null, { status: 401 });
    if (deliveries.length) {
      const vapid = await keys();
      await Promise.all(deliveries.map(delivery => send(delivery, vapid)));
    }
    return Response.json({ processed: deliveries.length });
  } catch {
    return Response.json({ message: 'Notification service is unavailable.' }, { status: 503, headers });
  }
});
