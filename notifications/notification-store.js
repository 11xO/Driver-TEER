(function (global) {
    'use strict';

    const MAX_ITEMS = 80;
    const STORAGE_PREFIX = 'teer_driver_notifs_v1_';
    const listeners = new Set();

    let currentPhoneKey = 'guest';
    let items = [];

    function cleanPhone(phone) {
        return String(phone || '').replace(/\D/g, '') || 'guest';
    }

    function storageKey() {
        return STORAGE_PREFIX + currentPhoneKey;
    }

    function save() {
        try {
            localStorage.setItem(storageKey(), JSON.stringify(items.slice(0, MAX_ITEMS)));
        } catch (err) {
            console.warn('Could not persist notifications:', err);
        }
    }

    function emit() {
        const snapshot = getCounts();
        listeners.forEach((fn) => {
            try { fn(snapshot); } catch (err) { console.error(err); }
        });
    }

    function load(phone) {
        currentPhoneKey = cleanPhone(phone);
        try {
            const raw = localStorage.getItem(storageKey());
            const parsed = raw ? JSON.parse(raw) : [];
            items = Array.isArray(parsed)
                ? parsed.map((entry) => global.TeerNotifications.config.normalizeNotification(entry))
                : [];
        } catch {
            items = [];
        }
        items.sort((a, b) => (b.time || 0) - (a.time || 0));
        emit();
        return items;
    }

    function has(id) {
        const target = String(id || '');
        return Boolean(target) && items.some((item) => item.id === target);
    }

    function add(raw) {
        const notif = global.TeerNotifications.config.normalizeNotification(raw);
        const existingIndex = items.findIndex((item) => item.id === notif.id);
        let isNew = false;

        if (existingIndex >= 0) {
            const existing = items[existingIndex];
            items[existingIndex] = {
                ...existing,
                ...notif,
                read: existing.read && notif.read,
                time: existing.time || notif.time
            };
        } else {
            items.unshift(notif);
            isNew = true;
        }

        items.sort((a, b) => (b.time || 0) - (a.time || 0));
        if (items.length > MAX_ITEMS) items = items.slice(0, MAX_ITEMS);
        save();
        emit();
        return { item: notif, isNew };
    }

    function markRead(id) {
        const target = items.find((item) => item.id === id);
        if (!target || target.read) return false;
        target.read = true;
        save();
        emit();
        return true;
    }

    function markAllRead(category) {
        const scope = category && category !== 'all' ? category : null;
        let changed = false;
        items.forEach((item) => {
            if ((!scope || item.category === scope) && !item.read) {
                item.read = true;
                changed = true;
            }
        });
        if (changed) {
            save();
            emit();
        }
        return changed;
    }

    function clearRead(category) {
        const scope = category && category !== 'all' ? category : null;
        const before = items.length;
        items = items.filter((item) => !item.read || (scope && item.category !== scope));
        if (items.length !== before) {
            save();
            emit();
            return true;
        }
        return false;
    }

    function remove(id) {
        const before = items.length;
        items = items.filter((item) => item.id !== id);
        if (items.length !== before) {
            save();
            emit();
            return true;
        }
        return false;
    }

    function getItems(category) {
        if (!category || category === 'all') return items.slice();
        return items.filter((item) => item.category === category);
    }

    function getCounts() {
        const counts = { all: 0, orders: 0, admin: 0, system: 0, total: items.length };
        items.forEach((item) => {
            if (!item.read) {
                counts.all += 1;
                if (counts[item.category] !== undefined) counts[item.category] += 1;
            }
        });
        return counts;
    }

    function subscribe(fn) {
        if (typeof fn !== 'function') return () => {};
        listeners.add(fn);
        return () => listeners.delete(fn);
    }

    global.TeerNotifications = global.TeerNotifications || {};
    global.TeerNotifications.store = {
        load,
        has,
        add,
        markRead,
        markAllRead,
        clearRead,
        remove,
        getItems,
        getCounts,
        subscribe
    };
})(window);
