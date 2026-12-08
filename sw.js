importScripts('./firebase-messaging-sw.js');

const CACHE_NAME = 'teer-driver-v3'; // غيرنا الإصدار عشان المتصفح يحدث الكاش فوراً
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
  console.log('💬 Message from page:', event.data);
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    self.registration.showNotification(event.data.title || '🛵 طلب جديد', {
      body: event.data.body || 'عندك طلب جديد',
      icon: 'https://cdn-icons-png.flaticon.com/512/3063/3063822.png',
      badge: 'https://cdn-icons-png.flaticon.com/512/3063/3063822.png',
      tag: 'mishwar-' + Date.now(),
      requireInteraction: true,
      vibrate: [200, 100, 200],
      dir: 'rtl',
      lang: 'ar',
      data: { url: './index.html' }
    });
  }
});

// Direct RTDB notifications are forwarded from the driver page to this worker.
self.addEventListener('message', event => {
  if (event.data?.type !== 'SHOW_DIRECT_NOTIFICATION') return;
  const notification = event.data.notification || {};
  event.waitUntil(self.registration.showNotification(notification.title || 'طلب جديد', {
    body: notification.body || 'عندك طلب جديد',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: `teer-order-${notification.orderId || Date.now()}`,
    requireInteraction: true,
    vibrate: [200, 100, 200],
    dir: 'rtl',
    lang: 'ar',
    data: { url: './index.html', orderId: notification.orderId },
  }));
});
