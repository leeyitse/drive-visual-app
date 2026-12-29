/**
 * Service Worker — Google Drive 視覺化管理 PWA
 * Network-first for same-origin app shell (always gets fresh updates online, falls back to cache offline).
 * Network-only for Google APIs so auth/data never touch SW cache.
 */

const CACHE_PREFIX = 'drive-visual-pwa-';
const CACHE_NAME = 'drive-visual-pwa-m3-v9';
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css?v=20261228l',
  './css/visual-dashboard.css?v=20261228l',
  './js/config.js?v=20261228l',
  './js/theme.js?v=20261228l',
  './js/db.js?v=20261228l',
  './js/auth.js?v=20261228l',
  './js/whitelist.js?v=20261228l',
  './js/sync.js?v=20261228l',
  './js/analyzer.js?v=20261228l',
  './js/safety-gate.js?v=20261228l',
  './js/actions.js?v=20261228l',
  './js/m3-ui.js?v=20261228l',
  './js/visual-dashboard.js?v=20261228l',
  './js/app.js?v=20261228l',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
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
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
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

  // Only cache same-origin requests within this app's own SW scope
  const scopePath = new URL(self.registration.scope).pathname;
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath)) {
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
      .catch(() =>
        caches.match(request).then((cached) => {
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return undefined;
        })
      )
  );
});
