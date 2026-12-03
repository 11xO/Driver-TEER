importScripts('./firebase-messaging-sw.js');

const CACHE_NAME = 'teer-driver-v6'; // تم تحديث الإصدار لإجبار المتصفح على التحديث
const urlsToCache = [
  './index.html',
  './manifest.json',
  './styles.css',
  './app.js',
  './firebase-messaging-sw.js',
  './components-loader.js',
  './logo.png',
  './icon-192.png',
  './icon-512.png',
  './partials/splash.html',
  './partials/login.html',
  './partials/app.html',
  './partials/dialogs.html',
  './partials/toast.html',
  './partials/order-actions.html',
  './partials/image-viewer.html',
  './partials/content-sheet.html'
];

self.addEventListener('install', event => {
  console.log('✅ SW installing...');
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(urlsToCache).catch(err => console.log('Cache error:', err)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  console.log('✅ SW activated');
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
  if (
    event.request.url.includes('firebase') ||
    event.request.url.includes('googleapis') ||
    event.request.url.includes('gstatic')
  ) {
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
  console.log('💬 Message from page:', event.data);
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    event.waitUntil(showPushNotification(event.data));
  }
});

function parsePushPayload(payload) {
  if (!payload) return {};
  if (typeof payload === 'string') {
    try {
      return JSON.parse(payload);
    } catch (error) {
      return { data: { title: 'طلب جديد', body: payload } };
    }
  }
  return payload;
}

function showPushNotification(payload) {
  const notification = payload.notification || {};
  const data = payload.data || {};
  const title = notification.title || data.title || payload.title || '🛵 طلب جديد';
  const body = notification.body || data.body || payload.body || 'عندك طلب جديد';
  const rawUrl = data.url || './index.html';
  const url = new URL(rawUrl, self.location.origin).href;
  const tag = data.tag || `teer-${data.orderId || 'new-order'}`;

  return self.registration.showNotification(title, {
    body,
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag,
    requireInteraction: true,
    vibrate: [200, 100, 200],
    dir: 'rtl',
    lang: 'ar',
    data: { url }
  });
}

self.addEventListener('push', event => {
  let payload = {};

  if (event.data) {
    try {
      payload = parsePushPayload(event.data.text());
    } catch (error) {
      console.error('Failed to read push payload:', error);
    }
  }

  // Firebase يعرض payload.notification تلقائيًا؛
  // نعرض يدويًا رسائل data-only فقط لتجنب إشعارين مكررّين.
  if (payload.notification) return;

  event.waitUntil(showPushNotification(payload));
});

// فتح التطبيق عند الضغط على الإشعار
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './index.html';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
      for (const client of windowClients) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
