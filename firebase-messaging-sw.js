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

function getAppScope() {
    return (self.registration && self.registration.scope) || `${self.location.origin}/`;
}

function safeNotificationURL(value) {
    const appScope = getAppScope();
    try {
        const target = new URL(typeof value === 'string' && value.trim() ? value : appScope, appScope);
        if (target.origin === self.location.origin) return target.href;
    } catch {
        // Fall back to the driver app scope.
    }
    return appScope;
}

function resolveNotificationAsset(value, fallbackFile) {
    const appScope = getAppScope();
    if (typeof value === 'string' && value.trim()) {
        try {
            const resolved = new URL(value.trim(), appScope);
            if (resolved.protocol === 'https:' || resolved.origin === self.location.origin) {
                return resolved.href;
            }
        } catch {
            // Fall through to default local asset.
        }
    }
    return new URL(fallbackFile, appScope).href;
}

const ORDER_TITLES = {
    trip: '🛵 طلب مشوار جديد في منطقتك!',
    market: '🛒 طلب ماركت جديد في منطقتك!',
    pharma: '💊 طلب صيدلية جديد في منطقتك!',
    grocery: '🥕 طلب خضار جديد في منطقتك!',
    shipping: '🚚 شحنة جديدة في منطقتك!',
    custom: '✨ طلب خاص جديد في منطقتك!'
};

messaging.onBackgroundMessage((payload) => {
    const data = payload.data || {};

    // لو الرسالة فيها notification جاهز، فايربيس/المتصفح بيعرضه تلقائياً؛ هنا بنعالج رسائل الـ data فقط لمنع التكرار
    if (payload.notification) return;

    const orderType = data.orderType || '';
    const title = data.title || ORDER_TITLES[orderType] || '🔔 طلب جديد في منطقتك!';
    const body = data.body || 'وصلك طلب جديد';
    const url = safeNotificationURL(data.url || './index.html');
    const icon = resolveNotificationAsset(data.icon, 'icon-192.png');
    const badge = resolveNotificationAsset(data.badge, 'badge-96.png');
    const image = resolveNotificationAsset(data.image, 'notification-image.png');
    const tag = data.tag || `order-${data.orderId || Date.now()}`;

    return self.registration.showNotification(title, {
        body,
        icon,
        badge,
        image,
        tag,
        renotify: true,
        requireInteraction: true,
        vibrate: [200, 100, 200],
        dir: 'rtl',
        lang: 'ar',
        actions: [
            { action: 'open', title: 'عرض الطلب' },
            { action: 'dismiss', title: 'إغلاق' }
        ],
        data: {
            url,
            orderId: data.orderId || '',
            category: data.category || (data.orderId ? 'orders' : 'system'),
            orderType
        }
    });
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    if (event.action === 'dismiss') return;

    const appScope = getAppScope();
    const targetUrl = safeNotificationURL(event.notification.data && event.notification.data.url);

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
            const existingClient = clientsList.find((client) => client.url.startsWith(appScope));
            if (existingClient) {
                return existingClient.navigate(targetUrl)
                    .catch(() => existingClient)
                    .then((client) => (client && client.focus ? client.focus() : existingClient.focus()));
            }
            return self.clients.openWindow(targetUrl);
        })
    );
});
