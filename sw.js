/**
 * Service Worker — Google Drive 視覺化管理 PWA
 * Network-first for same-origin app shell (always gets fresh updates online, falls back to cache offline).
 * Network-only for Google APIs so auth/data never touch SW cache.
 */

const CACHE_NAME = 'drive-visual-pwa-m3-v2';
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css?v=20261228f',
  './css/visual-dashboard.css?v=20261228f',
  './js/config.js?v=20261228f',
  './js/theme.js?v=20261228f',
  './js/db.js?v=20261228f',
  './js/auth.js?v=20261228f',
  './js/whitelist.js?v=20261228f',
  './js/sync.js?v=20261228f',
  './js/analyzer.js?v=20261228f',
  './js/safety-gate.js?v=20261228f',
  './js/actions.js?v=20261228f',
  './js/m3-ui.js?v=20261228f',
  './js/visual-dashboard.js?v=20261228f',
  './js/app.js?v=20261228f',
  './icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache Google API / OAuth traffic in Service Worker
  if (
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('accounts.google.com') ||
    url.hostname.includes('gstatic.com')
  ) {
    return;
  }

  // Only cache same-origin app shell assets
  if (url.origin !== self.location.origin) {
    return;
  }

  // Network-first with HTTP cache revalidation so online users immediately see new deployments
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});
