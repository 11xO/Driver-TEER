// Firebase Messaging background worker. It is imported by sw.js so notification
// delivery continues when the page/app UI is closed.
importScripts('https://www.gstatic.com/firebasejs/10.7.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.7.1/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyAR98tJfqxO0_LZT7GRn-peOqQB1PgP6D4',
  authDomain: 'family-4ff2a.firebaseapp.com',
  databaseURL: 'https://family-4ff2a-default-rtdb.firebaseio.com',
  projectId: 'family-4ff2a',
  storageBucket: 'family-4ff2a.firebasestorage.app',
  messagingSenderId: '768819804736',
  appId: '1:768819804736:web:7c207601fbd88522e23da5'
});

const messaging = firebase.messaging();
messaging.onBackgroundMessage(payload => {
  const notification = payload.notification || payload.data || {};
  self.registration.showNotification(notification.title || 'طلب جديد', {
    body: notification.body || 'وصلك طلب جديد',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: notification.tag || `teer-order-${payload.data?.orderId || Date.now()}`,
    requireInteraction: true,
    dir: 'rtl',
    lang: 'ar',
    data: { url: payload.data?.url || './index.html', ...payload.data }
  });
});
