const cacheName = 'family-gatherings-shell-31';
const shell = [
  './', './index.html', './privacy.html', './style.css?v=30', './manifest.webmanifest', './icon.svg', './icon-house-192.png', './icon-house-512.png',
  './src/app.mjs?v=31', './src/calendar-sync.mjs?v=31', './src/alerts.mjs?v=31', './src/device-push.mjs', './src/auth.mjs?v=24', './src/calendar.mjs?v=31', './src/events.mjs?v=31', './src/event-links.mjs', './src/planned-event.mjs', './src/family.mjs?v=28',
  './src/availability-blocks.mjs', './src/availability-month.mjs?v=31', './src/holidays.mjs', './src/schedule-options.mjs', './src/ui.mjs', './src/scheduling.mjs', './src/shift-conflicts.mjs',
];
const shellUrls = new Set(shell.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName)
    .then(cache => cache.addAll([...shellUrls].map(url => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names
    .filter(name => name.startsWith('family-gatherings-shell-') && name !== cacheName)
    .map(name => caches.delete(name)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !shellUrls.has(event.request.url)) return;
  event.respondWith(fetch(event.request, { cache: 'no-cache' })
    .catch(() => caches.open(cacheName).then(cache => cache.match(event.request))));
});

self.addEventListener('push', event => {
  if (!event.data) return;
  let item;
  try { item = event.data.json(); } catch { return; }
  if (![item.id, item.group, item.event].every(value => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value))) return;
  event.waitUntil(Promise.all([
    self.registration.showNotification('Family Gatherings', {
      body: item.body, icon: './icon-house-192.png', tag: 'fg-event-' + item.id,
      data: { groupId: item.group, eventId: item.event },
    }),
    self.clients.matchAll({ type: 'window' }).then(clients => {
      for (const client of clients) client.postMessage({ type: 'family-event-push' });
    }),
  ]));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const { groupId, eventId } = event.notification.data ?? {};
  if (!groupId) return;
  const url = new URL('./', self.registration.scope);
  if (eventId) {
    url.searchParams.set('family', groupId);
    url.searchParams.set('event', eventId);
  } else url.searchParams.set('alerts', groupId);
  event.waitUntil(self.clients.openWindow(url.href));
});
