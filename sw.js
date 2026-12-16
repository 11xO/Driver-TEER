// Keep Firebase Messaging in this same worker so there is one background
// notification worker and one registration for the web version.
importScripts('./firebase-messaging-sw.js');

const CACHE_NAME = 'teer-driver-v4'; // زودنا الإصدار عشان يمسح القديم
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
  if (
    event.request.url.includes('firebase') ||
    event.request.url.includes('googleapis') ||
    event.request.url.includes('gstatic')
  ) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then(response => {
      if (response) {
        fetch(event.request).then(fetchResponse => {
          if (fetchResponse && fetchResponse.status === 200) {
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, fetchResponse.clone()));
          }
        }).catch(() => {});
        return response;
      }

      return fetch(event.request).then(response => {
        if (!response || response.status !== 200 || response.type !== 'basic') {
          return response;
        }
        const responseToCache = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, responseToCache));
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

// فتح التطبيق عند الضغط على الإشعار
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || './index.html';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

// استقبال الرسائل من الصفحة وهي مفتوحة
self.addEventListener('message', event => {
  if (!event.data) return;

  if (event.data.type === 'SHOW_NOTIFICATION' || event.data.type === 'SHOW_DIRECT_NOTIFICATION') {
    const notification = event.data.notification || event.data;
    event.waitUntil(
      self.registration.showNotification(notification.title || '🛵 طلب جديد', {
        body: notification.body || 'عندك طلب جديد',
        icon: './icon-192.png',
        badge: './icon-192.png',
        tag: `teer-order-${notification.orderId || Date.now()}`,
        requireInteraction: true,
        vibrate: [200, 100, 200],
        dir: 'rtl',
        lang: 'ar',
        data: { url: './index.html', orderId: notification.orderId }
      })
    );
  }
});
