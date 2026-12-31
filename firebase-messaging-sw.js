// Pure native Web Push Service Worker handler — zero external CDN dependencies
// so background notifications wake reliably even when the PWA is closed.

function getAppScope() {
    return (self.registration && self.registration.scope) || `${self.location.origin}/`;
}

function safeNotificationURL(value) {
    const appScope = getAppScope();
    try {
        const target = new URL(typeof value === 'string' && value.trim() ? value : appScope, appScope);
        if (target.origin === self.location.origin) return target.href;
        if (target.hash && /^#[a-z0-9_?=&%-]{1,120}$/i.test(target.hash)) {
            return new URL(target.hash, appScope).href;
        }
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

self.addEventListener('push', (event) => {
    let payload = {};
    try {
        payload = event.data ? event.data.json() : {};
    } catch {
        payload = { body: event.data ? event.data.text() : '' };
    }
    if (!payload || typeof payload !== 'object') {
        payload = { body: String(payload || '') };
    }

    const notification = payload.notification && typeof payload.notification === 'object' ? payload.notification : {};
    const data = payload.data && typeof payload.data === 'object' ? payload.data : {};

    const orderType = data.orderType || '';
    const title = notification.title || data.title || ORDER_TITLES[orderType] || '🔔 طلب جديد في منطقتك!';
    const body = notification.body || data.body || 'وصلك طلب جديد';
    const url = safeNotificationURL(data.url || notification.click_action || './index.html');
    const icon = resolveNotificationAsset(notification.icon || data.icon, 'icon-192.png');
    const badge = resolveNotificationAsset(notification.badge || data.badge, 'badge-96.png');
    const image = resolveNotificationAsset(notification.image || data.image, 'notification-image.png');
    const tag = data.tag || notification.tag || `order-${data.orderId || Date.now()}`;
    const appScope = getAppScope();

    const notifyPromise = self.registration.showNotification(title, {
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

    const broadcastPromise = self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientsList) => {
            for (const client of clientsList) {
                if (client.url.startsWith(appScope)) {
                    client.postMessage({ type: 'PUSH_RECEIVED', payload });
                }
            }
        })
        .catch(() => {});

    event.waitUntil(Promise.all([notifyPromise, broadcastPromise]));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    if (event.action === 'dismiss') return;

    const appScope = getAppScope();
    const rawData = event.notification.data || {};
    const fcmMsg = rawData.FCM_MSG || {};
    const rawUrl = rawData.url || (fcmMsg.data && fcmMsg.data.url) || (fcmMsg.fcmOptions && fcmMsg.fcmOptions.link);
    const targetUrl = safeNotificationURL(rawUrl);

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
