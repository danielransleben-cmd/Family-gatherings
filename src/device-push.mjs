import { backend, rpc } from './auth.mjs?v=24';

export function devicePushSupported() {
  return 'Notification' in window && 'PushManager' in window && Boolean(navigator.serviceWorker);
}

export async function enableDevicePush() {
  if (await Notification.requestPermission() !== 'granted') throw Error('Allow notifications in your device’s site settings.');
  const response = await fetch(backend + '/functions/v1/event-push', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw Error('The notification service is unavailable. Try again.');
  const { publicKey } = await response.json();
  if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey)) throw Error('The notification service is unavailable. Try again.');
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active) throw Error('Close and reopen Family Gatherings, then enable notifications again.');
  const existing = await registration.pushManager.getSubscription();
  const key = Uint8Array.from(atob(publicKey.replaceAll('-', '+').replaceAll('_', '/') + '='), char => char.charCodeAt(0));
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: key,
  });
  try {
    await rpc('set_device_event_push', { p_endpoint: subscription.endpoint, p_keys: subscription.toJSON().keys });
  } catch (error) {
    if (!existing) await subscription.unsubscribe().catch(() => {});
    throw error;
  }
}

export async function disableDevicePush() {
  const registration = await navigator.serviceWorker?.getRegistration();
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription) return;
  const results = await Promise.allSettled([
    rpc('set_device_event_push', { p_endpoint: subscription.endpoint, p_keys: null }),
    subscription.unsubscribe(),
  ]);
  if (results[0].status === 'rejected' && !(results[1].status === 'fulfilled' && results[1].value)) throw Error('Could not turn off notifications. Try again.');
}

export async function devicePushEnabled(user) {
  if (!devicePushSupported() || Notification.permission !== 'granted') return false;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager?.getSubscription();
  return Boolean(subscription && localStorage.getItem('fg-device-push-user') === user.id);
}
