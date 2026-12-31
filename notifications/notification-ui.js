(function (global) {
    'use strict';

    let activeCategory = 'all';
    let popupTimer = null;
    let currentPopupNotif = null;
    let initialized = false;

    function byId(id) {
        return document.getElementById(id);
    }

    function cfg() {
        return global.TeerNotifications.config;
    }

    function store() {
        return global.TeerNotifications.store;
    }

    function getPermissionState() {
        if (global.TeerNotifications?.push?.getPermissionStatus) {
            return global.TeerNotifications.push.getPermissionStatus();
        }
        if (!('Notification' in window)) return 'unsupported';
        return Notification.permission;
    }

    function buildPermissionCardHtml() {
        const perm = getPermissionState();
        if (perm === 'granted') {
            return `
                <div class="notif-push-card granted">
                    <div class="notif-push-icon"><i class="fas fa-check-circle"></i></div>
                    <div class="notif-push-copy">
                        <div class="notif-push-title">إشعارات الخلفية مفعّلة</div>
                        <div class="notif-push-sub">هتوصلك الطلبات الجديدة فوراً بالصورة والتفاصيل</div>
                    </div>
                    <button type="button" class="notif-push-btn preview" onclick="TeerNotifications.push.sendTestNotification()">
                        <i class="fas fa-eye"></i> معاينة
                    </button>
                </div>
            `;
        }
        if (perm === 'denied') {
            return `
                <div class="notif-push-card denied">
                    <div class="notif-push-icon"><i class="fas fa-ban"></i></div>
                    <div class="notif-push-copy">
                        <div class="notif-push-title">الإشعارات مرفوضة من المتصفح</div>
                        <div class="notif-push-sub">اسمح بها من إعدادات المتصفح علشان متفوتكش طلبات</div>
                    </div>
                    <button type="button" class="notif-push-btn preview" onclick="TeerNotifications.push.sendTestNotification()">
                        <i class="fas fa-eye"></i> معاينة
                    </button>
                </div>
            `;
        }
        if (perm === 'unsupported') {
            return `
                <div class="notif-push-card denied">
                    <div class="notif-push-icon"><i class="fas fa-exclamation-triangle"></i></div>
                    <div class="notif-push-copy">
                        <div class="notif-push-title">المتصفح لا يدعم إشعارات الخلفية</div>
                        <div class="notif-push-sub">هتوصلك الإشعارات داخل التطبيق فقط</div>
                    </div>
                    <button type="button" class="notif-push-btn preview" onclick="TeerNotifications.push.sendTestNotification()">
                        <i class="fas fa-eye"></i> معاينة
                    </button>
                </div>
            `;
        }
        return `
            <div class="notif-push-card pending">
                <div class="notif-push-icon"><i class="fas fa-bell"></i></div>
                <div class="notif-push-copy">
                    <div class="notif-push-title">فعّل إشعارات الطلبات الآن</div>
                    <div class="notif-push-sub">استقبل الطلبات الجديدة حتى لو التطبيق مقفول</div>
                </div>
                <button type="button" class="notif-push-btn enable" onclick="requestNotifPermission()">
                    تفعيل
                </button>
            </div>
        `;
    }

    function buildTabsHtml(counts) {
        const { CATEGORIES } = cfg();
        return CATEGORIES.map((cat) => {
            const count = counts[cat.id] || 0;
            const active = activeCategory === cat.id;
            return `
                <button type="button" class="notif-cat-tab ${active ? 'active' : ''}" data-cat="${escapeHtml(cat.id)}" onclick="TeerNotifications.ui.setCategoryFromEl(this)">
                    <i class="fas ${cat.icon}"></i>
                    <span>${cat.label}</span>
                    ${count > 0 ? `<span class="notif-cat-count">${count}</span>` : ''}
                </button>
            `;
        }).join('');
    }

    function buildRouteHtml(item, escapeHtml) {
        if (!item.pickup && !item.dropoff) return '';
        return `
            <div class="notif-route">
                ${item.pickup ? `<div class="notif-route-line"><i class="fas fa-map-marker-alt pickup"></i><span><b>من:</b> ${escapeHtml(item.pickup)}</span></div>` : ''}
                ${item.dropoff ? `<div class="notif-route-line"><i class="fas fa-flag-checkered dropoff"></i><span><b>إلى:</b> ${escapeHtml(item.dropoff)}</span></div>` : ''}
            </div>
        `;
    }

    function buildItemCardHtml(item) {
        const { escapeHtml, formatRelativeTime } = cfg();
        const routeHtml = buildRouteHtml(item, escapeHtml);
        const safeId = escapeHtml(item.id);
        const actionText = item.orderId ? 'عرض الطلب' : item.category === 'admin' ? 'تمت القراءة' : '';

        return `
            <article class="notif-card ${item.read ? 'read' : 'unread'}" style="--nc:${escapeHtml(item.color)}" data-notif-id="${safeId}" onclick="TeerNotifications.ui.openItemFromEl(this)">
                <div class="notif-card-thumb">
                    <img src="${escapeHtml(item.image)}" alt="TEER" loading="lazy" referrerpolicy="no-referrer" onerror="this.src='./icon-192.png'">
                    <span class="notif-card-type-icon" style="background:${escapeHtml(item.color)}"><i class="fas ${escapeHtml(item.faIcon)}"></i></span>
                </div>
                <div class="notif-card-content">
                    <div class="notif-card-top">
                        <span class="notif-card-chip" style="--nc:${escapeHtml(item.color)}">${escapeHtml(item.badgeLabel)}</span>
                        <span class="notif-card-time">${escapeHtml(formatRelativeTime(item.time))}</span>
                        ${!item.read ? '<span class="notif-unread-dot" aria-label="غير مقروء"></span>' : ''}
                    </div>
                    <div class="notif-card-title">${escapeHtml(item.title)}</div>
                    ${routeHtml || `<div class="notif-card-body">${escapeHtml(item.body)}</div>`}
                    ${actionText ? `<div class="notif-card-footer"><span>${actionText}</span><i class="fas fa-chevron-left"></i></div>` : ''}
                </div>
            </article>
        `;
    }

    function renderCenter() {
        const pushBox = byId('notifPushCardSlot');
        const tabsEl = byId('notifCategoryTabs');
        const listEl = byId('notifListContainer');
        const unreadEl = byId('notifCenterUnreadBadge');
        const { CATEGORIES } = cfg();

        if (!tabsEl || !listEl) return;

        const counts = store().getCounts();
        const items = store().getItems(activeCategory);
        const activeMeta = CATEGORIES.find((c) => c.id === activeCategory) || CATEGORIES[0];

        if (pushBox) pushBox.innerHTML = buildPermissionCardHtml();
        tabsEl.innerHTML = buildTabsHtml(counts);

        if (unreadEl) {
            if (counts.all > 0) {
                unreadEl.textContent = `${counts.all} جديد`;
                unreadEl.classList.remove('hidden');
            } else {
                unreadEl.classList.add('hidden');
            }
        }

        if (items.length === 0) {
            listEl.innerHTML = `
                <div class="notif-empty">
                    <div class="notif-empty-img"><img src="./notification-image.png" alt="TEER" onerror="this.src='./icon-192.png'"></div>
                    <i class="fas ${activeMeta.icon}"></i>
                    <p>${activeMeta.emptyText}</p>
                    <small>كل إشعارات الطلبات والإدارة والتنبيهات العامة بتظهر هنا متقسمة</small>
                </div>
            `;
            return;
        }

        listEl.innerHTML = items.map(buildItemCardHtml).join('');
    }

    function openCenter(category) {
        if (category && ['all', 'orders', 'admin', 'system'].includes(category)) {
            activeCategory = category;
        }
        renderCenter();
        const overlay = byId('notifCenterOverlay');
        const sheet = byId('notifCenterSheet');
        if (overlay) overlay.classList.add('show');
        if (sheet) {
            sheet.classList.add('show');
            sheet.style.transform = 'translateY(0)';
        }
    }

    function closeCenter() {
        const overlay = byId('notifCenterOverlay');
        const sheet = byId('notifCenterSheet');
        if (overlay) overlay.classList.remove('show');
        if (sheet) {
            sheet.style.transform = 'translateY(100%)';
            setTimeout(() => sheet.classList.remove('show'), 320);
        }
    }

    function setCategory(category) {
        activeCategory = category;
        renderCenter();
    }

    function setCategoryFromEl(el) {
        const cat = el?.dataset?.cat;
        if (cat && ['all', 'orders', 'admin', 'system'].includes(cat)) {
            setCategory(cat);
        }
    }

    function markAllRead() {
        store().markAllRead(activeCategory);
        renderCenter();
        if (typeof global.showToast === 'function') {
            global.showToast('تم تحديد الإشعارات كمقروءة', 'success');
        }
    }

    function clearRead() {
        const removed = store().clearRead(activeCategory);
        renderCenter();
        if (typeof global.showToast === 'function') {
            global.showToast(removed ? 'تم مسح الإشعارات المقروءة' : 'لا توجد إشعارات مقروءة للمسح', 'info');
        }
    }

    function navigateToNotification(notif) {
        if (!notif) return;
        store().markRead(notif.id);
        renderCenter();
        if (notif.orderId && typeof global.openOrderFromNotification === 'function') {
            closeCenter();
            global.openOrderFromNotification(notif.orderId);
            return;
        }
        if (notif.category === 'orders' && typeof global.switchPage === 'function') {
            closeCenter();
            global.switchPage('home');
        }
    }

    function openItem(id) {
        const target = store().getItems('all').find((item) => item.id === id);
        navigateToNotification(target);
    }

    function openItemFromEl(el) {
        if (el?.dataset?.notifId) openItem(el.dataset.notifId);
    }

    function showPopup(rawNotif) {
        const popup = byId('notifPopup');
        if (!popup) return;
        const { normalizeNotification, escapeHtml, formatRelativeTime } = cfg();
        const notif = normalizeNotification(rawNotif);
        currentPopupNotif = notif;

        popup.style.setProperty('--nc', notif.color);
        const routeHtml = buildRouteHtml(notif, escapeHtml);

        popup.innerHTML = `
            <div class="notif-popup-card" role="status" aria-live="polite">
                <div class="notif-popup-banner" onclick="TeerNotifications.ui.clickPopup()">
                    <img src="${escapeHtml(notif.image)}" alt="TEER" referrerpolicy="no-referrer" onerror="this.src='./icon-192.png'">
                    <div class="notif-popup-banner-shade"></div>
                    <span class="notif-popup-chip" style="background:${escapeHtml(notif.color)}">
                        <i class="fas ${escapeHtml(notif.faIcon)}"></i> ${escapeHtml(notif.badgeLabel)}
                    </span>
                    <button type="button" class="notif-popup-close" aria-label="إغلاق الإشعار" onclick="event.stopPropagation();TeerNotifications.ui.dismissPopup()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="notif-popup-body" onclick="TeerNotifications.ui.clickPopup()">
                    <div class="notif-popup-head">
                        <img class="notif-popup-avatar" src="${escapeHtml(notif.icon)}" alt="TEER">
                        <div class="notif-popup-texts">
                            <div class="notif-popup-title">${escapeHtml(notif.title)}</div>
                            <div class="notif-popup-meta">${escapeHtml(formatRelativeTime(notif.time))}${notif.area ? ` • ${escapeHtml(notif.area)}` : ''}</div>
                        </div>
                    </div>
                    ${routeHtml || `<div class="notif-popup-message">${escapeHtml(notif.body)}</div>`}
                    <div class="notif-popup-actions">
                        <button type="button" class="notif-popup-btn-primary" style="background:${escapeHtml(notif.color)}">
                            ${notif.orderId ? '<i class="fas fa-box-open"></i> عرض الطلب' : '<i class="fas fa-bell"></i> فتح الإشعارات'}
                        </button>
                        <button type="button" class="notif-popup-btn-ghost" onclick="event.stopPropagation();TeerNotifications.ui.dismissPopup()">
                            إغلاق
                        </button>
                    </div>
                </div>
                <div class="notif-popup-progress"><span></span></div>
            </div>
        `;

        popup.classList.remove('show');
        // Restart CSS transition + progress bar animation
        void popup.offsetWidth;
        popup.classList.add('show');

        clearTimeout(popupTimer);
        popupTimer = setTimeout(() => dismissPopup(), 7500);
    }

    function clickPopup() {
        const target = currentPopupNotif;
        dismissPopup();
        if (!target) return;
        if (target.orderId) {
            navigateToNotification(target);
        } else {
            openCenter(target.category || 'all');
        }
    }

    function dismissPopup() {
        clearTimeout(popupTimer);
        const popup = byId('notifPopup');
        if (popup) popup.classList.remove('show');
        currentPopupNotif = null;
    }

    function updateBellBadge(newOrdersCount) {
        const counts = store().getCounts();
        const combined = Math.max(Number(newOrdersCount) || 0, counts.all);
        const notifBadge = byId('notifBadge');
        const notifBtn = byId('notifBtn');
        if (notifBadge) {
            if (combined > 0) {
                notifBadge.textContent = combined > 99 ? '99+' : String(combined);
                notifBadge.classList.remove('hidden');
            } else {
                notifBadge.classList.add('hidden');
            }
        }
        if (notifBtn) {
            notifBtn.classList.toggle('has-new', combined > 0);
        }
    }

    function init() {
        if (initialized) return;
        initialized = true;
        store().subscribe(() => {
            updateBellBadge(typeof global.getLatestNewOrdersCount === 'function' ? global.getLatestNewOrdersCount() : 0);
            const sheet = byId('notifCenterSheet');
            if (sheet && sheet.classList.contains('show')) {
                renderCenter();
            }
        });
    }

    global.TeerNotifications = global.TeerNotifications || {};
    global.TeerNotifications.ui = {
        init,
        openCenter,
        closeCenter,
        setCategory,
        setCategoryFromEl,
        renderCenter,
        markAllRead,
        clearRead,
        openItem,
        openItemFromEl,
        showPopup,
        clickPopup,
        dismissPopup,
        updateBellBadge
    };
})(window);
