importScripts('./firebase-messaging-sw.js');

const CACHE_NAME = 'teer-driver-v4';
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
  './notification-image.jpg',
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

self.addEventListener('fetch', event => {
  if (event.request.url.includes('firebase') ||
      event.request.url.includes('googleapis') ||
      event.request.url.includes('gstatic')) {
    return;
  }

  event.respondWith(
    caches.match(event.request)
      .then(response => {
        if (response) {
          fetch(event.request).then(fetchResponse => {
            if (fetchResponse && fetchResponse.status === 200) {
              caches.open(CACHE_NAME).then(cache => {
                cache.put(event.request, fetchResponse.clone());
              });
            }
          }).catch(() => {});
          return response;
        }

        return fetch(event.request).then(response => {
          if (!response || response.status !== 200 || response.type !== 'basic') {
            return response;
          }
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then(cache => {
            cache.put(event.request, responseToCache);
          });
          return response;
        }).catch(() => {
          if (event.request.destination === 'document') {
            return caches.match('./index.html');
          }
          return new Response('', { status: 408, statusText: 'Offline' });
        });
      })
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
    const image = resolveNotificationAsset(event.data.image, 'notification-image.jpg');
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
