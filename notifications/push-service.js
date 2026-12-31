(function (global) {
    'use strict';

    const FCM_VAPID_KEY = 'BMTIVpkxVjTc3xpTD8Catb46pKiWfTm8wSdJvwQ5GiOwYDWVpI4WBI7iNjOlrxp7ZUhTY6RuBhX14o79jUwtPbk';
    const PUSH_WORKER_URL = 'https://teer-driver-push.zezozezo2000a.workers.dev';
    let messagingSetupPromise = null;
    let serviceWorkerRegistrationPromise = null;
    let swMessageListenerBound = false;

    function notifyCustomerForOrder(orderId, event) {
        if (!orderId || (event !== 'accepted' && event !== 'completed')) return Promise.resolve(false);
        return fetch(`${PUSH_WORKER_URL}/api/notify-customer`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: String(orderId), event }),
            keepalive: true
        }).then((res) => res.ok).catch(() => false);
    }

    function cfg() {
        return global.TeerNotifications.config;
    }

    function store() {
        return global.TeerNotifications.store;
    }

    function ui() {
        return global.TeerNotifications.ui;
    }

    function playChime() {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            if (ctx.state === 'suspended') return;
            const now = ctx.currentTime;
            [660, 880].forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(freq, now + idx * 0.11);
                gain.gain.setValueAtTime(0.001, now + idx * 0.11);
                gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.11 + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.24);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now + idx * 0.11);
                osc.stop(now + idx * 0.11 + 0.26);
            });
        } catch {
            // Audio chime is optional when blocked by browser autoplay rules.
        }
    }

    function registerServiceWorker() {
        if (!('serviceWorker' in navigator)) {
            return Promise.reject(new Error('Service workers are not supported'));
        }
        if (!swMessageListenerBound) {
            swMessageListenerBound = true;
            navigator.serviceWorker.addEventListener('message', (event) => {
                if (event.data && event.data.type === 'PUSH_RECEIVED' && event.data.payload) {
                    const payload = event.data.payload;
                    const notification = payload.notification || {};
                    const data = payload.data || {};
                    ingest({
                        id: data.tag || (data.orderId ? `order-${data.orderId}` : undefined),
                        category: data.category || (data.orderId ? 'orders' : 'system'),
                        orderType: data.orderType || '',
                        orderId: data.orderId || '',
                        title: notification.title || data.title || '🔔 طلب جديد في منطقتك!',
                        body: notification.body || data.body || 'وصلك إشعار جديد',
                        pickup: data.pickup || '',
                        dropoff: data.dropoff || '',
                        area: data.area || '',
                        icon: notification.icon || data.icon || cfg().ASSETS.icon,
                        badge: notification.badge || data.badge || cfg().ASSETS.badge,
                        image: notification.image || data.image || cfg().ASSETS.image,
                        url: data.url || notification.click_action || './index.html',
                        time: Date.now(),
                        read: false
                    }, { notifyPopup: true, notifySystemIfHidden: false, vibrate: true, sound: true });
                }
            });
        }
        if (!serviceWorkerRegistrationPromise) {
            serviceWorkerRegistrationPromise = navigator.serviceWorker.register('./sw.js').catch((error) => {
                serviceWorkerRegistrationPromise = null;
                throw error;
            });
        }
        return serviceWorkerRegistrationPromise;
    }

    async function showSystemNotification(notif) {
        if (!('serviceWorker' in navigator) || !('Notification' in window) || Notification.permission !== 'granted') {
            return false;
        }
        try {
            const reg = await registerServiceWorker();
            const target = reg.active || reg.waiting || reg.installing;
            if (target) {
                target.postMessage({
                    type: 'SHOW_NOTIFICATION',
                    title: notif.title,
                    body: notif.body,
                    icon: notif.icon,
                    badge: notif.badge,
                    image: notif.image,
                    tag: notif.id,
                    url: notif.url || './index.html',
                    orderId: notif.orderId || '',
                    category: notif.category || 'system',
                    orderType: notif.orderType || ''
                });
                return true;
            }
        } catch (err) {
            console.warn('Could not post SHOW_NOTIFICATION to SW:', err);
        }
        return false;
    }

    function ingest(rawNotif, options = {}) {
        const { notifyPopup = true, notifySystemIfHidden = true, vibrate = true, sound = false } = options;
        const normalized = cfg().normalizeNotification(rawNotif);
        const { item, isNew } = store().add(normalized);

        if (isNew || options.forceShow) {
            if (vibrate && navigator.vibrate) navigator.vibrate([180, 80, 180]);
            if (sound) playChime();
            if (notifyPopup) ui().showPopup(item);
            if (notifySystemIfHidden && document.hidden) {
                void showSystemNotification(item);
            }
        }
        return { item, isNew };
    }

    function handleIncomingFcmPayload(payload) {
        const notification = payload?.notification || {};
        const data = payload?.data || {};
        ingest({
            id: data.tag || (data.orderId ? `order-${data.orderId}` : undefined),
            category: data.category || (data.orderId ? 'orders' : 'system'),
            orderType: data.orderType || '',
            orderId: data.orderId || '',
            title: notification.title || data.title || '🔔 طلب جديد في منطقتك!',
            body: notification.body || data.body || 'وصلك إشعار جديد',
            pickup: data.pickup || '',
            dropoff: data.dropoff || '',
            area: data.area || '',
            icon: notification.icon || data.icon || cfg().ASSETS.icon,
            badge: notification.badge || data.badge || cfg().ASSETS.badge,
            image: notification.image || data.image || cfg().ASSETS.image,
            url: data.url || notification.click_action || './index.html',
            time: Date.now(),
            read: false
        }, { notifyPopup: true, notifySystemIfHidden: true, vibrate: true, sound: true });
    }

    async function initializeMessaging() {
        if (!messagingSetupPromise) {
            messagingSetupPromise = (async () => {
                if (!('Notification' in window) || !global.firebase?.messaging || !await global.firebase.messaging.isSupported()) {
                    return null;
                }
                await registerServiceWorker();
                const messaging = global.firebase.messaging();
                messaging.onMessage(handleIncomingFcmPayload);
                return messaging;
            })().catch((error) => {
                messagingSetupPromise = null;
                throw error;
            });
        }
        return messagingSetupPromise;
    }

    async function updateDriverToken(driverData, db, messaging) {
        if (!driverData || !driverData.area || !driverData.key) {
            throw new Error('A signed-in driver is required to save the FCM token');
        }
        const serviceWorkerRegistration = await registerServiceWorker();
        const token = await messaging.getToken({
            vapidKey: FCM_VAPID_KEY,
            serviceWorkerRegistration
        });
        if (!token) throw new Error('Firebase did not return an FCM token');
        const updatedAt = Date.now();
        await db.ref(`providers/${driverData.area}/${driverData.key}`).update({
            fcmToken: token,
            fcmTokenUpdatedAt: updatedAt
        });
        return { token, updatedAt };
    }

    async function clearDriverToken(driverData, db) {
        if (!driverData || !driverData.area || !driverData.key || !driverData.fcmToken) return;
        await db.ref(`providers/${driverData.area}/${driverData.key}`).update({
            fcmToken: null,
            fcmTokenUpdatedAt: null
        });
    }

    async function sendTestNotification() {
        const preview = {
            id: `preview-${Date.now()}`,
            category: 'orders',
            orderType: 'trip',
            title: '🛵 معاينة إشعار طلب جديد!',
            body: '📍 الاستلام: وسط البلد ← 🎯 التوصيل: المحطة',
            pickup: 'وسط البلد',
            dropoff: 'المحطة',
            area: global.driverData?.area || 'منطقتك',
            icon: cfg().ASSETS.icon,
            badge: cfg().ASSETS.badge,
            image: cfg().ASSETS.image,
            url: './index.html',
            time: Date.now(),
            read: true
        };
        ui().closeCenter();
        ui().showPopup(preview);
        if (navigator.vibrate) navigator.vibrate([150, 70, 150]);
        playChime();
        await showSystemNotification(preview);
    }

    function readOrderIdFromLocation() {
        try {
            const hash = window.location.hash || '';
            const match = hash.match(/[?&]orderId=([A-Za-z0-9_-]{1,64})/);
            if (match) return match[1];
            const searchParams = new URLSearchParams(window.location.search);
            const id = searchParams.get('orderId');
            return id && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : '';
        } catch {
            return '';
        }
    }

    global.TeerNotifications = global.TeerNotifications || {};
    global.TeerNotifications.push = {
        FCM_VAPID_KEY,
        PUSH_WORKER_URL,
        registerServiceWorker,
        initializeMessaging,
        updateDriverToken,
        clearDriverToken,
        notifyCustomerForOrder,
        ingest,
        showSystemNotification,
        sendTestNotification,
        readOrderIdFromLocation
    };
})(window);
