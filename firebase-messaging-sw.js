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

messaging.onBackgroundMessage(payload=>{
    const data = payload.data || {};

    // Firebase displays notification payloads automatically; show data-only messages here.
    if(payload.notification) return;

    const title = data.title || 'طلب جديد';
    const body = data.body || 'وصلك طلب جديد';
    const url = data.url || './index.html';

    return self.registration.showNotification(title, {
        body,
        icon: './icon-192.png',
        badge: './icon-192.png',
        tag: data.tag || `teer-${data.orderId || Date.now()}`,
        requireInteraction: true,
        vibrate: [200, 100, 200],
        dir: 'rtl',
        lang: 'ar',
        data: { url }
    });
});

self.addEventListener('notificationclick', event=>{
    event.notification.close();
    const targetUrl = new URL(event.notification.data && event.notification.data.url || './index.html', self.location.origin).href;
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients=>{
        const client = clients.find(windowClient=>windowClient.url === targetUrl);
        return client ? client.focus() : self.clients.openWindow(targetUrl);
    }));
});
