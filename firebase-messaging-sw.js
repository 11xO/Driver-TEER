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
    // عرض الإشعارات تتم مركزيًا من حدث push في sw.js،
    // حتى تعمل الرسائل دون فتح التطبيق أو المتصفح.
    return;
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const rawUrl = (event.notification.data && event.notification.data.url) || './index.html';
    const targetUrl = new URL(rawUrl, self.location.origin).href;

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
            const existingClient = clientsList.find((client) => client.url.startsWith(targetUrl));
            if (existingClient) {
                return existingClient.focus();
            }
            return self.clients.openWindow(targetUrl);
        })
    );
});
