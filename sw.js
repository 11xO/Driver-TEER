importScripts('./firebase-messaging-sw.js');

const CACHE_NAME = 'teer-driver-v6';
const urlsToCache = [
  './index.html',
  './manifest.json',
  './styles.css',
  './notifications/notifications.css',
  './notifications/notification-config.js',
  './notifications/notification-store.js',
  './notifications/notification-ui.js',
  './notifications/push-service.js',
  './app.js',
  './firebase-messaging-sw.js',
  './components-loader.js',
  './logo.png',
  './icon-192.png',
  './icon-512.png',
  './badge-96.png',
  './notification-image.png',
  './partials/splash.html',
  './partials/login.html',
  './partials/app.html',
  './partials/dialogs.html',
  './partials/toast.html',
  './partials/order-actions.html',
  './partials/image-viewer.html',
  './partials/content-sheet.html',
  './partials/notifications.html'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(urlsToCache).catch(err => console.log('Cache error:', err)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheName !== CACHE_NAME) return caches.delete(cacheName);
        })
      );
    }).then(() => self.clients.claim())
  );
});

function isStaticImageRequest(request) {
  const path = new URL(request.url).pathname.toLowerCase();
  return path.endsWith('.png') || path.endsWith('.webp') || path.endsWith('.ico');
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = event.request.url;
  if (url.includes('firebase') ||
      url.includes('googleapis') ||
      url.includes('gstatic') ||
      url.includes('workers.dev')) {
    return;
  }

  // Cache-first for static image assets.
  if (isStaticImageRequest(event.request)) {
    event.respondWith(
      caches.match(event.request).then(cached => {
        if (cached) return cached;
        return fetch(event.request).then(response => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
          }
          return response;
        }).catch(() => new Response('', { status: 408, statusText: 'Offline' }));
      })
    );
    return;
  }

  // Network-first for HTML/JS/CSS/JSON so drivers receive updates immediately.
  event.respondWith(
    fetch(event.request).then(response => {
      if (response && response.status === 200 && response.type === 'basic') {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
      }
      return response;
    }).catch(() =>
      caches.match(event.request).then(cached => {
        if (cached) return cached;
        if (event.request.destination === 'document') {
          return caches.match('./index.html');
        }
        return new Response('', { status: 408, statusText: 'Offline' });
      })
    )
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    const appScope = (self.registration && self.registration.scope) || `${self.location.origin}/`;
    const icon = resolveNotificationAsset(event.data.icon, 'icon-192.png');
    const badge = resolveNotificationAsset(event.data.badge, 'badge-96.png');
    const image = resolveNotificationAsset(event.data.image, 'notification-image.png');
    const url = safeNotificationURL(event.data.url || appScope);

    event.waitUntil(
      self.registration.showNotification(event.data.title || '🔔 طلب جديد في منطقتك!', {
        body: event.data.body || 'عندك إشعار جديد',
        icon,
        badge,
        image,
        tag: event.data.tag || `teer-${event.data.orderId || Date.now()}`,
        renotify: true,
        requireInteraction: true,
        vibrate: [200, 100, 200],
        dir: 'rtl',
        lang: 'ar',
        actions: [
          { action: 'open', title: event.data.orderId ? 'عرض الطلب' : 'فتح التطبيق' },
          { action: 'dismiss', title: 'إغلاق' }
        ],
        data: {
          url,
          orderId: event.data.orderId || '',
          category: event.data.category || 'system',
          orderType: event.data.orderType || ''
        }
      })
    );
  }
});
