importScripts('https://www.gstatic.com/firebasejs/10.7.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.7.1/firebase-messaging-compat.js');

firebase.initializeApp({
    apiKey: 'AIzaSyAR98tJfqxO0_LZT7GRn-peOqQB1PgP6D4',
    authDomain: 'family-4ff2a.firebaseapp.com',
    databaseURL: 'https://family-4ff2a-default-rtdb.firebaseio.com',
    projectId: 'family-4ff2a',
    storageBucket: 'family-4ff2a.firebasestorage.app',
    messagingSenderId: '768819804736',
    appId: '1:768819804736:web:7c207601fbd88522e23da5',
    measurementId: 'G-3MP7BG06GS'
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
    if (payload.notification) return;
    const data = payload.data || {};
    const orderId = data.orderId || '';
    const title = data.title || '🛵 طلب جديد';
    const body = data.body || 'لديك طلب توصيل جديد بانتظار القبول.';
    const url = data.url || `./index.html${orderId ? `?orderId=${encodeURIComponent(orderId)}` : ''}`;

    return self.registration.showNotification(title, {
        body,
        icon: new URL('./icon-192.png', self.registration.scope).href,
        badge: new URL('./icon-192.png', self.registration.scope).href,
        tag: data.tag || `teer-${orderId || 'new-order'}`,
        requireInteraction: true,
        dir: 'rtl',
        lang: 'ar',
        data: { url, orderId }
    });
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const rawUrl = (event.notification.data && event.notification.data.url) || './index.html';
    const requestedUrl = new URL(rawUrl, self.registration.scope);
    const targetUrl = requestedUrl.origin === self.location.origin
        ? requestedUrl.href
        : new URL('./index.html', self.registration.scope).href;

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
            const existingClient = clientsList.find((client) =>
                client.url.startsWith(self.registration.scope)
            );
            if (existingClient) {
                const navigation = typeof existingClient.navigate === 'function'
                    ? existingClient.navigate(targetUrl)
                    : Promise.resolve();
                return Promise.resolve(navigation).then(() => existingClient.focus());
            }
            return self.clients.openWindow(targetUrl);
        })
    );
});
