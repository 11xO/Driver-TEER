import { Capacitor, registerPlugin } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';

const PushyNative = registerPlugin('Pushy');

const isAndroid = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

if (isAndroid()) {
    PushNotifications.addListener('registration', ({ value }) => {
        window.dispatchEvent(new CustomEvent('teer:fcm-token', { detail: { token: value } }));
    });

    PushNotifications.addListener('registrationError', error => {
        window.dispatchEvent(new CustomEvent('teer:push-error', { detail: error }));
    });

    PushNotifications.addListener('pushNotificationReceived', notification => {
        window.dispatchEvent(new CustomEvent('teer:push-notification', { detail: notification }));
    });

    PushNotifications.addListener('pushNotificationActionPerformed', action => {
        window.dispatchEvent(new CustomEvent('teer:push-action', { detail: action }));
    });
}

window.TEERPushNotifications = {
    isNative: isAndroid,
    async hasPermission() {
        if (!isAndroid()) return false;
        const permissions = await PushNotifications.checkPermissions();
        return permissions.receive === 'granted';
    },
    async registerIfGranted() {
        if (await this.hasPermission()) await PushNotifications.register();
    },
    async requestPermissionAndRegister() {
        if (!isAndroid()) return false;
        let permissions = await PushNotifications.checkPermissions();
        if (permissions.receive !== 'granted') {
            permissions = await PushNotifications.requestPermissions();
        }
        if (permissions.receive !== 'granted') return false;
        await PushNotifications.createChannel({
            id: 'teer-orders',
            name: 'طلبات TEER',
            description: 'إشعارات الطلبات الجديدة',
            importance: 5,
            visibility: 1,
            sound: 'default'
        }).catch(() => {});
        await PushNotifications.register();
        return true;
    }
};

window.TEERPushy = {
    isNative: isAndroid,
    async registerForArea(area) {
        if (!isAndroid()) throw new Error('Pushy is available only in the Android app');
        if (!area) throw new Error('A driver area is required to subscribe to Pushy topics');
        return PushyNative.registerForArea({ area: String(area) });
    }
};
