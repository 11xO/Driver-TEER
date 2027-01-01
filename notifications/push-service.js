(function (global) {
    'use strict';

    const FCM_VAPID_KEY = 'BMTIVpkxVjTc3xpTD8Catb46pKiWfTm8wSdJvwQ5GiOwYDWVpI4WBI7iNjOlrxp7ZUhTY6RuBhX14o79jUwtPbk';
    const PUSH_WORKER_URL = 'https://teer-driver-push.zezozezo2000a.workers.dev';
    const ANDROID_CHANNEL_ID = 'teer_orders';
    let messagingSetupPromise = null;
    let serviceWorkerRegistrationPromise = null;
    let swMessageListenerBound = false;
    let nativeSetupPromise = null;
    let nativePermissionState = 'default';
    let nativeTokenCache = null;
    let nativeTokenWaiters = [];

    function resolveNativeTokenWaiters(value) {
        const waiters = nativeTokenWaiters;
        nativeTokenWaiters = [];
        for (const resolve of waiters) {
            resolve(value || null);
        }
    }

    function waitForNativeToken(timeoutMs = 8000) {
        if (nativeTokenCache) return Promise.resolve(nativeTokenCache);
        return new Promise((resolve) => {
            let done = false;
            const finish = (value) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve(value || null);
            };
            const timer = setTimeout(() => {
                nativeTokenWaiters = nativeTokenWaiters.filter((fn) => fn !== finish);
                finish(null);
            }, timeoutMs);
            nativeTokenWaiters.push(finish);
        });
    }

    function isNative() {
        try {
            return Boolean(
                global.Capacitor &&
                typeof global.Capacitor.isNativePlatform === 'function' &&
                global.Capacitor.isNativePlatform() &&
                global.Capacitor.Plugins &&
                global.Capacitor.Plugins.PushNotifications
            );
        } catch {
            return false;
        }
    }

    function nativePush() {
        return global.Capacitor && global.Capacitor.Plugins ? global.Capacitor.Plugins.PushNotifications : null;
    }

    function mapNativePermission(receive) {
        if (receive === 'granted') return 'granted';
        if (receive === 'denied') return 'denied';
        return 'default';
    }

    function getPermissionStatus() {
        if (isNative()) return nativePermissionState;
        if (!('Notification' in window)) return 'unsupported';
        return Notification.permission;
    }

    async function refreshNativePermission() {
        if (!isNative()) return getPermissionStatus();
        try {
            const status = await nativePush().checkPermissions();
            nativePermissionState = mapNativePermission(status && status.receive);
        } catch {
            nativePermissionState = 'default';
        }
        return nativePermissionState;
    }

    function notifyCustomerForOrder(orderId, event) {
        if (!orderId || (event !== 'accepted' && event !== 'completed')) return Promise.resolve(false);
        return fetch(`${PUSH_WORKER_URL}/api/notify-customer`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: String(orderId), event }),
            keepalive: true
        }).then((res) => res.ok).catch(() => false);
    }

    function notifyAdminForRegistration(registrationId) {
        if (!registrationId) return Promise.resolve(false);
        return fetch(`${PUSH_WORKER_URL}/api/notify-admin-registration`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ registrationId: String(registrationId), kind: 'driver' }),
            keepalive: true
        }).then((res) => res.ok).catch(() => false);
    }

    function syncDriverTopicSubscription(driverData, action = 'subscribe', previousToken = '') {
        if (!driverData || !driverData.area || !driverData.key) return Promise.resolve(false);
        if (action !== 'subscribe' && action !== 'unsubscribe') return Promise.resolve(false);
        const payload = {
            area: String(driverData.area),
            driverKey: String(driverData.key),
            action
        };
        if (previousToken) payload.token = String(previousToken);
        return fetch(`${PUSH_WORKER_URL}/api/sync-driver-topic`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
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
        if (isNative()) {
            return Promise.resolve(null);
        }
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
        if (isNative()) return false;
        if (!('serviceWorker' in navigator) || !('Notification' in window) || Notification.permission !== 'granted') {
            return false;
        }
        try {
            const reg = await registerServiceWorker();
            if (!reg) return false;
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

    async function saveNativeToken(token) {
        const driverData = global.driverData;
        const db = global.db || (global.firebase && typeof global.firebase.database === 'function' ? global.firebase.database() : null);
        if (!token || !driverData || !driverData.area || !driverData.key || !db) return;
        const updatedAt = Date.now();
        await db.ref(`providers/${driverData.area}/${driverData.key}`).update({
            fcmToken: token,
            fcmTokenUpdatedAt: updatedAt
        });
        const updated = { ...driverData, fcmToken: token, fcmTokenUpdatedAt: updatedAt };
        delete updated.code;
        global.driverData = updated;
        localStorage.setItem('driver_data', JSON.stringify(updated));
        if (typeof global.onDriverFcmTokenUpdated === 'function') {
            global.onDriverFcmTokenUpdated(token, updatedAt);
        }
        void syncDriverTopicSubscription(updated, 'subscribe');
    }

    async function ensureNativeAndroidChannel() {
        const plugin = nativePush();
        if (!plugin || typeof plugin.createChannel !== 'function') return;
        try {
            await plugin.createChannel({
                id: ANDROID_CHANNEL_ID,
                name: 'إشعارات طلبات سائق TEER',
                description: 'تنبيهات الطلبات الجديدة والتوصيلات',
                importance: 5,
                visibility: 1,
                sound: 'default',
                vibration: true
            });
        } catch {
            // Channel may already exist.
        }
    }

    async function initializeNativeMessaging() {
        if (!nativeSetupPromise) {
            nativeSetupPromise = (async () => {
                const plugin = nativePush();
                if (!plugin) return null;
                await ensureNativeAndroidChannel();
                await plugin.addListener('registration', (token) => {
                    const value = token && token.value ? String(token.value).trim() : '';
                    if (!value) return;
                    nativeTokenCache = value;
                    resolveNativeTokenWaiters(value);
                    saveNativeToken(value).catch((err) => {
                        console.error('Failed to save native FCM token:', err);
                    });
                });
                await plugin.addListener('registrationError', (err) => {
                    console.error('Native push registration error:', err);
                    resolveNativeTokenWaiters(null);
                });
                await plugin.addListener('pushNotificationReceived', (notification) => {
                    const data = notification?.data || {};
                    ingest({
                        id: data.tag || (data.orderId ? `order-${data.orderId}` : undefined),
                        category: data.category || (data.orderId ? 'orders' : 'system'),
                        orderType: data.orderType || '',
                        orderId: data.orderId || '',
                        title: notification?.title || data.title || '🔔 طلب جديد في منطقتك!',
                        body: notification?.body || data.body || 'وصلك إشعار جديد',
                        pickup: data.pickup || '',
                        dropoff: data.dropoff || '',
                        area: data.area || '',
                        icon: data.icon || cfg().ASSETS.icon,
                        badge: data.badge || cfg().ASSETS.badge,
                        image: data.image || cfg().ASSETS.image,
                        url: data.url || './index.html',
                        time: Date.now(),
                        read: false
                    }, { notifyPopup: true, notifySystemIfHidden: false, vibrate: true, sound: true });
                });
                await plugin.addListener('pushNotificationActionPerformed', (action) => {
                    const notification = action?.notification || {};
                    const data = notification.data || {};
                    if (data.orderId && typeof global.openOrderFromNotification === 'function') {
                        global.openOrderFromNotification(data.orderId);
                    }
                });
                await refreshNativePermission();
                if (nativePermissionState === 'granted') {
                    await plugin.register();
                }
                return { native: true };
            })().catch((error) => {
                nativeSetupPromise = null;
                throw error;
            });
        }
        return nativeSetupPromise;
    }

    async function requestNativePermission() {
        const plugin = nativePush();
        if (!plugin) return 'unsupported';
        await initializeNativeMessaging();
        let status = await plugin.checkPermissions();
        if (status.receive !== 'granted') {
            status = await plugin.requestPermissions();
        }
        nativePermissionState = mapNativePermission(status.receive);
        if (nativePermissionState === 'granted') {
            await plugin.register();
            const token = nativeTokenCache || await waitForNativeToken(8000);
            if (token) {
                await saveNativeToken(token);
            }
        }
        return nativePermissionState;
    }

    async function initializeMessaging() {
        if (isNative()) {
            return initializeNativeMessaging();
        }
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
        if (isNative()) {
            const plugin = nativePush();
            if (plugin) await plugin.register();
            const token = nativeTokenCache || await waitForNativeToken(8000);
            if (token) {
                await saveNativeToken(token);
                return { token, updatedAt: Date.now() };
            }
            return { token: driverData.fcmToken || '', updatedAt: Date.now() };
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
        void syncDriverTopicSubscription({ ...driverData, fcmToken: token }, 'subscribe');
        return { token, updatedAt };
    }

    async function clearDriverToken(driverData, db) {
        if (!driverData || !driverData.area || !driverData.key || !driverData.fcmToken) return;
        const previousToken = driverData.fcmToken;
        await db.ref(`providers/${driverData.area}/${driverData.key}`).update({
            fcmToken: null,
            fcmTokenUpdatedAt: null,
            fcmTopic: null
        });
        void syncDriverTopicSubscription(driverData, 'unsubscribe', previousToken);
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
        isNative,
        getPermissionStatus,
        refreshNativePermission,
        requestNativePermission,
        registerServiceWorker,
        initializeMessaging,
        updateDriverToken,
        clearDriverToken,
        syncDriverTopicSubscription,
        notifyCustomerForOrder,
        notifyAdminForRegistration,
        ingest,
        showSystemNotification,
        sendTestNotification,
        readOrderIdFromLocation
    };
})(window);
