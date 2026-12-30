(function (global) {
    'use strict';

    const ASSETS = Object.freeze({
        icon: './icon-192.png',
        badge: './badge-96.png',
        image: './notification-image.png',
        defaultLink: './index.html'
    });

    const CATEGORIES = Object.freeze([
        { id: 'all', label: 'الكل', icon: 'fa-layer-group', color: '#8b5cf6', emptyText: 'لا توجد إشعارات حالياً' },
        { id: 'orders', label: 'طلبات', icon: 'fa-motorcycle', color: '#10b981', emptyText: 'لا توجد إشعارات طلبات في هذا القسم' },
        { id: 'admin', label: 'إدارة', icon: 'fa-bullhorn', color: '#f59e0b', emptyText: 'لا توجد رسائل من الإدارة حالياً' },
        { id: 'system', label: 'عام', icon: 'fa-bell', color: '#06b6d4', emptyText: 'لا توجد إشعارات عامة حالياً' }
    ]);

    const ORDER_TYPE_META = Object.freeze({
        trip: { id: 'trip', label: 'مشوار', icon: 'fa-motorcycle', color: '#8b5cf6', title: '🛵 طلب مشوار جديد في منطقتك!' },
        market: { id: 'market', label: 'ماركت', icon: 'fa-shopping-basket', color: '#f59e0b', title: '🛒 طلب ماركت جديد في منطقتك!' },
        pharma: { id: 'pharma', label: 'صيدلية', icon: 'fa-pills', color: '#06b6d4', title: '💊 طلب صيدلية جديد في منطقتك!' },
        grocery: { id: 'grocery', label: 'خضار', icon: 'fa-carrot', color: '#10b981', title: '🥕 طلب خضار جديد في منطقتك!' },
        shipping: { id: 'shipping', label: 'شحن', icon: 'fa-shipping-fast', color: '#0ea5e9', title: '🚚 شحنة جديدة في منطقتك!' },
        custom: { id: 'custom', label: 'طلب خاص', icon: 'fa-magic', color: '#a855f7', title: '✨ طلب خاص جديد في منطقتك!' },
        other: { id: 'other', label: 'طلب', icon: 'fa-box', color: '#8b5cf6', title: '🔔 طلب جديد في منطقتك!' }
    });

    const DELEGATE_ORDER_TYPES = new Set(['market', 'pharma', 'grocery', 'custom']);

    function getDriverType(driver) {
        const role = typeof driver?.role === 'string' ? driver.role : '';
        if (role.includes('توك') || role.includes('مشوار')) return 'tuktuk';
        if (role.includes('شحن')) return 'shipping';
        return 'delegate';
    }

    function getOrderFilterType(order) {
        if (!order || typeof order !== 'object') return 'other';
        const type = typeof order.type === 'string' ? order.type.trim() : '';
        if (type.includes('مشوار') || type.includes('طرد') || order.orderType === 'trip') return 'trip';
        if (type.includes('ماركت') || order.isMarketOrder || order.orderType === 'market') return 'market';
        if (type.includes('صيدلية') || order.orderType === 'pharma') return 'pharma';
        if (type.includes('خضار') || order.orderType === 'grocery') return 'grocery';
        if (type.includes('شحنة') || order.isShipping || order.orderType === 'shipping') return 'shipping';
        if (type.includes('اطلب أي حاجة') || type.includes('مخصصة') || order.orderType === 'custom') return 'custom';
        return 'other';
    }

    function orderBelongsToDriver(order, driver) {
        if (!order || !driver || typeof order !== 'object' || typeof driver !== 'object') return false;
        const driverType = getDriverType(driver);
        if (order.isShipping && driverType !== 'shipping') return false;
        if (!order.isShipping && driverType === 'shipping') return false;
        const filter = getOrderFilterType(order);
        if (driverType === 'tuktuk') return filter === 'trip';
        if (driverType === 'shipping') return filter === 'shipping';
        return DELEGATE_ORDER_TYPES.has(filter);
    }

    function inferCategory(raw) {
        if (!raw || typeof raw !== 'object') return 'system';
        if (raw.category && ['orders', 'admin', 'system'].includes(raw.category)) return raw.category;
        if (raw.orderId || (raw.orderType && ORDER_TYPE_META[raw.orderType])) return 'orders';
        const combined = `${raw.type || ''} ${raw.title || ''} ${raw.source || ''}`.toLowerCase();
        if (combined.includes('admin') || combined.includes('إدارة') || combined.includes('ادارة') || combined.includes('رسالة')) return 'admin';
        if (combined.includes('طلب') || combined.includes('شحنة') || combined.includes('مشوار')) return 'orders';
        return 'system';
    }

    function getCategoryMeta(category, orderType) {
        if (category === 'orders') {
            return ORDER_TYPE_META[orderType] || ORDER_TYPE_META.other;
        }
        if (category === 'admin') {
            return { id: 'admin', label: 'رسالة إدارة', icon: 'fa-bullhorn', color: '#f59e0b', title: '📢 رسالة من الإدارة' };
        }
        return { id: 'system', label: 'إشعار عام', icon: 'fa-bell', color: '#06b6d4', title: '🔔 إشعار TEER' };
    }

    function safeAssetUrl(value, fallback) {
        if (typeof value !== 'string' || !value.trim()) return fallback;
        const trimmed = value.trim();
        if (trimmed.startsWith('./') || trimmed.startsWith('/') || trimmed.startsWith('https://')) return trimmed;
        return fallback;
    }

    function sanitizeOrderId(value) {
        if (value === undefined || value === null) return '';
        const str = String(value).trim();
        return /^[A-Za-z0-9_-]{1,64}$/.test(str) ? str : '';
    }

    function normalizeNotification(raw) {
        const src = raw && typeof raw === 'object' ? raw : {};
        const orderId = sanitizeOrderId(src.orderId);
        const category = inferCategory({ ...src, orderId });
        const orderType = category === 'orders'
            ? (src.orderType && ORDER_TYPE_META[src.orderType] ? src.orderType : getOrderFilterType(src))
            : '';
        const meta = getCategoryMeta(category, orderType);
        const time = Number(src.time) > 0 ? Number(src.time) : Date.now();
        const id = String(src.id || src.tag || (orderId ? `order-${orderId}` : `${category}-${time}-${Math.random().toString(36).slice(2, 7)}`));

        return {
            id,
            category,
            orderType,
            orderId,
            title: String(src.title || meta.title).trim(),
            body: String(src.body || 'لديك إشعار جديد').trim(),
            pickup: String(src.pickup || '').trim(),
            dropoff: String(src.dropoff || '').trim(),
            area: String(src.area || '').trim(),
            icon: safeAssetUrl(src.icon, ASSETS.icon),
            badge: safeAssetUrl(src.badge, ASSETS.badge),
            image: safeAssetUrl(src.image, ASSETS.image),
            url: typeof src.url === 'string' && src.url.trim() ? src.url.trim() : ASSETS.defaultLink,
            color: meta.color,
            faIcon: meta.icon,
            badgeLabel: meta.label,
            time,
            read: Boolean(src.read)
        };
    }

    function formatRelativeTime(ts) {
        const time = Number(ts);
        if (!Number.isFinite(time) || time <= 0) return 'الآن';
        const diffSec = Math.max(0, Math.floor((Date.now() - time) / 1000));
        if (diffSec < 45) return 'الآن';
        const diffMin = Math.floor(diffSec / 60);
        if (diffMin === 1) return 'منذ دقيقة';
        if (diffMin === 2) return 'منذ دقيقتين';
        if (diffMin < 11) return `منذ ${diffMin} دقائق`;
        if (diffMin < 60) return `منذ ${diffMin} دقيقة`;
        const diffHr = Math.floor(diffMin / 60);
        if (diffHr === 1) return 'منذ ساعة';
        if (diffHr === 2) return 'منذ ساعتين';
        if (diffHr < 11) return `منذ ${diffHr} ساعات`;
        if (diffHr < 24) return `منذ ${diffHr} ساعة`;
        const d = new Date(time);
        let h = d.getHours();
        const m = String(d.getMinutes()).padStart(2, '0');
        const ap = h >= 12 ? 'م' : 'ص';
        h = h % 12 || 12;
        return `${d.getDate()}/${d.getMonth() + 1} • ${h}:${m} ${ap}`;
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;');
    }

    global.TeerNotifications = global.TeerNotifications || {};
    global.TeerNotifications.config = {
        ASSETS,
        CATEGORIES,
        ORDER_TYPE_META,
        getDriverType,
        getOrderFilterType,
        orderBelongsToDriver,
        inferCategory,
        getCategoryMeta,
        normalizeNotification,
        formatRelativeTime,
        escapeHtml
    };
})(window);
