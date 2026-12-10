const cacheName = 'family-gatherings-shell-30';
const shell = [
  './', './index.html', './privacy.html', './style.css?v=30', './manifest.webmanifest', './icon.svg', './icon-house-192.png', './icon-house-512.png',
  './src/app.mjs?v=30', './src/calendar-sync.mjs?v=30', './src/alerts.mjs?v=26', './src/auth.mjs?v=24', './src/calendar.mjs?v=26', './src/events.mjs?v=29', './src/event-links.mjs', './src/planned-event.mjs', './src/family.mjs?v=28',
  './src/availability-blocks.mjs', './src/availability-month.mjs?v=29', './src/holidays.mjs', './src/schedule-options.mjs', './src/ical.mjs', './src/bulk-calendar.mjs', './src/vendor/ical-2.2.1.mjs', './src/ui.mjs', './src/scheduling.mjs', './src/shift-conflicts.mjs',
];
const shellUrls = new Set(shell.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll([...shellUrls].map(url => new Request(url, { cache: 'reload' })))));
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

self.addEventListener('notificationclick', event => {
  const group = event.notification.data?.groupId;
  if (!group) return;
  event.notification.close();
  const url = new URL('./', self.registration.scope);
  url.searchParams.set('alerts', group);
  event.waitUntil(self.clients.openWindow(url.href));
});
