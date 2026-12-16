// ═══════════════════════════════════════════════════════════════
// State
// ═══════════════════════════════════════════════════════════════
let driverData = null;
let selectedArea = null;
let cachedAreas = [];
let activeOrdersTab = 'active';
let currentFilter = 'all';
let lastNewOrdersCount = 0;
let allOrdersCache = {};
let supportWhatsapp = "01115699940";
let currentActionOrderId = null;
let adminMsgsCache = {};
let driverNotifListener = null;
let customerProfileCache = {};
let blacklistCache = {};
const FCM_VAPID_KEY = 'BMTIVpkxVjTc3xpTD8Catb46pKiWfTm8wSdJvwQ5GiOwYDWVpI4WBI7iNjOlrxp7ZUhTY6RuBhX14o79jUwtPbk';
let messagingSetupPromise = null;
let serviceWorkerRegistrationPromise = null;
let directNotifListener = null;
const seenDirectNotifications = new Set();
const ONESIGNAL_APP_ID = '77716b51-1e04-4dc1-ab94-6ebe49258ac9';

function applyTheme(theme){
    const light = theme === 'light';
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    localStorage.setItem('teer_theme', light ? 'light' : 'dark');
    const button = $id('themeToggle');
    if(button){
        button.innerHTML = light ? '<i class="fas fa-moon"></i>' : '<i class="fas fa-sun"></i>';
        button.setAttribute('aria-label', light ? 'تفعيل الوضع الليلي' : 'تفعيل الوضع النهاري');
        button.title = light ? 'الوضع الليلي' : 'الوضع النهاري';
    }
}

function toggleTheme(){
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
}

applyTheme(localStorage.getItem('teer_theme') || 'dark');

function $id(id){ return document.getElementById(id); }
function showToast(msg, type='info'){
    const t = $id('toast'); if(!t) return;
    $id('toastMessage').innerText = msg;
    t.className = 'toast show ' + type;
    t.querySelector('i').className = type==='success' ? 'fas fa-check-circle' : type==='error' ? 'fas fa-times-circle' : type==='warning' ? 'fas fa-exclamation-triangle' : 'fas fa-info-circle';
    clearTimeout(window.toastTimer);
    window.toastTimer = setTimeout(()=>t.classList.remove('show'), 3500);
}

function formatTime(ts){
    if(!ts) return 'منذ قليل';
    const d = new Date(ts);
    let h = d.getHours();
    const m = String(d.getMinutes()).padStart(2,'0');
    const ap = h>=12 ? 'مساءً' : 'صباحاً';
    h = h%12 || 12;
    return `${h}:${m} ${ap}`;
}

function getOrderOffer(o){
    const discountKeys = ['discountAmount','appliedDiscount','discount','discountValue','couponDiscount','promoDiscount','discountedAmount'];
    const discountType = String(o.discountType || '').toLowerCase();
    let discount = 0;
    discountKeys.forEach(key=>{
        if(key === 'discount' && ((typeof o[key] === 'string' && o[key].includes('%')) || /percent|percentage|نسبة/.test(discountType))) return;
        const value = Number(String(o[key] || '').replace(/[^\d.-]/g, ''));
        if(Number.isFinite(value) && value > discount) discount = value;
    });

    const freeKeys = ['isFree','isFreeTrip','isFreeOrder','free','freeTrip','freeTripUsed','usedFreeTrip','freeRide','freeRideUsed','freeOrder','giftOrder','freeDelivery'];
    let isFree = freeKeys.some(key=>{
        const value = o[key];
        return value === true || value === 1 || value === '1' || value === 'true' || value === 'free';
    });
    const stringValue = [o.discountType,o.offerType,o.promotion,o.couponType,o.offer]
        .filter(Boolean).join(' ').toLowerCase();
    const promoValue = [o.promoCode,o.couponCode,o.promoName,o.couponName,o.discountLabel]
        .filter(Boolean).join(' ').toLowerCase();
    if(/free|مجاني|هدية/.test(stringValue + ' ' + promoValue)) isFree = true;

    const isPharma = getOrderFilterType(o) === 'pharma';
    const price = (isPharma && Number(o.pharmacyPrice) > 0 ? Number(o.pharmacyPrice) : Number(o.price)) || 0;
    const explicitOriginal = Number(o.originalPrice || o.basePrice || o.beforeDiscount || o.priceBeforeDiscount);
    const explicitFinalValue = ['finalPrice','priceAfterDiscount','discountedPrice','payableAmount','customerPaid']
        .find(key=>o[key] !== undefined && o[key] !== null && o[key] !== '');
    const explicitFinal = explicitFinalValue === undefined ? NaN : Number(o[explicitFinalValue]);

    const percentRaw = o.discountPercent || o.discountPercentage || (/percent|percentage|نسبة/.test(discountType) ? o.discount : 0);
    const percentValue = Number(String(percentRaw || '').replace(/[^\d.-]/g, ''));
    if(Number.isFinite(percentValue) && percentValue > 0){
        discount = Math.max(discount, price * Math.min(percentValue, 100) / 100);
    }else if(typeof o.discount === 'string' && /%/.test(o.discount)){
        const percent = Number(o.discount.replace(/[^\d.-]/g, ''));
        if(Number.isFinite(percent) && percent > 0) discount = Math.max(discount, price * Math.min(percent, 100) / 100);
    }

    if(isFree) discount = Math.max(discount, Number.isFinite(explicitOriginal) && explicitOriginal > 0 ? explicitOriginal : price);
    const originalPrice = Number.isFinite(explicitOriginal) && explicitOriginal > 0
        ? explicitOriginal
        : (Number.isFinite(explicitFinal) && discount > 0 ? explicitFinal + discount : price);
    const finalPrice = isFree ? 0 : (Number.isFinite(explicitFinal) ? explicitFinal : Math.max(0, price - discount));
    if(discount === 0 && originalPrice > finalPrice) discount = originalPrice - finalPrice;
    return { isFree, discount, originalPrice, finalPrice };
}

function getOfferBadge(o){
    const offer = getOrderOffer(o);
    if(offer.isFree) return '<div class="offer-badge offer-free"><i class="fas fa-gift"></i> رحلة مجانية</div>';
    if(offer.discount > 0) return `<div class="offer-badge offer-discount"><i class="fas fa-percent"></i> خصم ${offer.discount.toFixed(0)} ج</div>`;
    return '';
}

function getCardPrice(o){
    const offer = getOrderOffer(o);
    if(offer.isFree) return '<div class="order-price-num free-price">مجاناً</div><div class="order-price-label">رحلة مجانية</div>';
    if(offer.discount > 0) return `<div class="order-price-num"><s class="original-price">${offer.originalPrice.toFixed(0)}</s> ${offer.finalPrice.toFixed(0)}</div><div class="order-price-label">ج.م بعد الخصم</div>`;
    return `<div class="order-price-num">${offer.finalPrice.toFixed(0)}</div><div class="order-price-label">ج.م</div>`;
}

function getDisplayPrice(o){
    const offer = getOrderOffer(o);
    if(offer.isFree) return 'مجاناً';
    return `${offer.finalPrice.toFixed(0)} ج`;
}

function getStartOfToday(){
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
}

setTimeout(()=>{
    const sp = $id('splashScreen');
    if(sp) sp.classList.add('hide');
    const saved = localStorage.getItem('driver_data');
    if(saved){
        try{
            driverData = JSON.parse(saved);
            startApp();
        }catch(e){
            $id('loginSection').style.display = 'flex';
            setTimeout(()=>{ if(sp) sp.style.display = 'none'; }, 600);
        }
    } else {
        $id('loginSection').style.display = 'flex';
        setTimeout(()=>{ if(sp) sp.style.display = 'none'; }, 600);
    }
}, 2200);

db.ref('areas').on('value', snap=>{
    cachedAreas = [];
    snap.forEach(c=>{
        const d = c.val();
        if(d && d.name && d.active !== false) cachedAreas.push(d.name);
    });
});
db.ref('settings/support/whatsapp').on('value', s=>{
    const v = s.val();
    if(v) supportWhatsapp = v;
});

function driverLogin(){
    const phone = ($id('phoneInput')||{}).value?.trim() || '';
    const code = ($id('codeInput')||{}).value?.trim() || '';
    if(!selectedArea){ return showToast('اختر منطقتك أولاً','error'); }
    if(phone.length < 11){ return showToast('رقم الموبايل لازم 11 رقم','error'); }
    if(!code){ return showToast('اكتب كود الدخول','error'); }

    const clean = phone.replace(/\D/g,'');
    db.ref('blacklist/' + clean).once('value').then(blackSnap=>{
        if(blackSnap.exists()){
            showToast('🚫 الرقم ده محظور من الإدارة','error');
            return;
        }
        db.ref(`providers/${selectedArea}`).once('value').then(snap=>{
            let found = null;
            snap.forEach(c=>{
                const p = c.val();
                if(p && p.phone === phone && p.code === code){
                    found = { ...p, area: selectedArea, key: c.key };
                }
            });
            if(found){
                driverData = found;
                localStorage.setItem('driver_data', JSON.stringify(driverData));
                startApp();
            } else {
                showToast('رقم الموبايل أو الكود غلط','error');
            }
        }).catch(e=>showToast('خطأ في الاتصال','error'));
    }).catch(()=>{
        db.ref(`providers/${selectedArea}`).once('value').then(snap=>{
            let found = null;
            snap.forEach(c=>{
                const p = c.val();
                if(p && p.phone === phone && p.code === code){
                    found = { ...p, area: selectedArea, key: c.key };
                }
            });
            if(found){
                driverData = found;
                localStorage.setItem('driver_data', JSON.stringify(driverData));
                startApp();
            } else {
                showToast('رقم الموبايل أو الكود غلط','error');
            }
        });
    });
}

function startApp(){
    $id('loginSection').style.display = 'none';
    $id('appSection').style.display = 'block';
    const hour = new Date().getHours();
    const greet = hour<12 ? 'صباح الخير' : 'مساء الخير';
    $id('greetText').innerText = greet + ' 👋';
    $id('displayName').innerText = driverData.name || 'كابتن';
    $id('userAvatar').innerText = (driverData.name||'ك').charAt(0).toUpperCase();
    $id('displayArea').innerText = driverData.area || '';
    const roleBadge = $id('roleBadge');
    if(roleBadge){
        const role = driverData.role || '';
        if(role.includes('توك') || role.includes('مشوار')) roleBadge.innerText = '🛺 سائق توك';
        else if(role.includes('شحن')) roleBadge.innerText = '🚚 مندوب شحن';
        else roleBadge.innerText = '🛵 مندوب عام';
    }
    $id('profileAvatar').innerText = (driverData.name||'ك').charAt(0).toUpperCase();
    $id('profileName').innerText = driverData.name || '';
    $id('profilePhone').innerText = driverData.phone || '';
    $id('profileArea').innerText = driverData.area || '';
    updateNotifStatus();
    renderFilterTabs();
    listenToOrders();
    listenToDriverUpdates();
    listenToAdminMessages();
    listenToDriverNotifications();
    listenToDirectOrderNotifications();
    initializeOneSignalForDriver();
}

function initializeOneSignalForDriver(){
    if(!driverData?.key) return;
    if(window.TEERPushNotifications?.isNative()){
        window.TEERPushNotifications.requestPermissionAndRegister().then(async granted=>{
            if(!granted) return;
            const pendingToken = localStorage.getItem('pending_driver_fcm_token');
            if(pendingToken) await saveDriverFcmToken(pendingToken);
            const pushyRegistration = await window.TEERPushy?.registerForArea(driverData.area);
            if(pushyRegistration?.token) await saveDriverPushyToken(pushyRegistration.token, pushyRegistration.topic);
        }).catch(error=>console.warn('Native push registration failed:', error));
        return;
    }
    if(!window.OneSignalDeferred) return;
    window.OneSignalDeferred.push(async function(OneSignal){
        try{
            const externalId = `driver:${driverData.key}`;
            await OneSignal.login(externalId);
            await OneSignal.User.addTags({ area: String(driverData.area || 'all'), role: 'driver' });
        }catch(error){
            console.warn('OneSignal driver registration failed:', error);
        }
    });
}

async function saveDriverPushyToken(token, topic){
    if(!token || !driverData?.area || !driverData?.key) return;
    const updatedAt = Date.now();
    await db.ref(`providers/${driverData.area}/${driverData.key}`).update({
        pushyToken: token,
        pushyTopic: topic || null,
        pushyTokenUpdatedAt: updatedAt
    });
    driverData = { ...driverData, pushyToken: token, pushyTopic: topic || null, pushyTokenUpdatedAt: updatedAt };
    localStorage.setItem('driver_data', JSON.stringify(driverData));
}

function registerAppServiceWorker(){
    if(!('serviceWorker' in navigator)) return Promise.reject(new Error('Service workers are not supported'));
    if(!serviceWorkerRegistrationPromise){
        serviceWorkerRegistrationPromise = navigator.serviceWorker.register('./sw.js').catch(error=>{
            serviceWorkerRegistrationPromise = null;
            throw error;
        });
    }
    return serviceWorkerRegistrationPromise;
}

async function initializeFirebaseMessaging(){
    if(!messagingSetupPromise){
        messagingSetupPromise = (async()=>{
            if(!('Notification' in window) || typeof firebase.messaging !== 'function' || !await firebase.messaging.isSupported()) return null;
            await registerAppServiceWorker();
            const messaging = firebase.messaging();
            messaging.onMessage(payload=>{
                const notification = payload.notification || {};
                const data = payload.data || {};
                const title = notification.title || data.title || 'طلب جديد';
                const body = notification.body || data.body || 'وصلك إشعار جديد';
                showToast(`📢 ${title}: ${body}`, 'warning');
            });
            return messaging;
        })().catch(error=>{
            messagingSetupPromise = null;
            throw error;
        });
    }
    return messagingSetupPromise;
}

async function updateDriverFcmToken(messaging){
    if(!driverData || !driverData.area || !driverData.key) throw new Error('A signed-in driver is required to save the FCM token');
    const serviceWorkerRegistration = await registerAppServiceWorker();
    const token = await messaging.getToken({
        vapidKey: FCM_VAPID_KEY,
        serviceWorkerRegistration
    });
    if(!token) throw new Error('Firebase did not return an FCM token');
    const updatedAt = Date.now();
    await db.ref(`providers/${driverData.area}/${driverData.key}`).update({
        fcmToken: token,
        fcmTokenUpdatedAt: updatedAt
    });
    driverData = { ...driverData, fcmToken: token, fcmTokenUpdatedAt: updatedAt };
    localStorage.setItem('driver_data', JSON.stringify(driverData));
}

async function saveDriverFcmToken(token){
    if(!token) throw new Error('Firebase did not return an FCM token');
    if(!driverData || !driverData.area || !driverData.key){
        localStorage.setItem('pending_driver_fcm_token', token);
        return;
    }
    const updatedAt = Date.now();
    await db.ref(`providers/${driverData.area}/${driverData.key}`).update({
        fcmToken: token,
        fcmTokenUpdatedAt: updatedAt
    });
    driverData = { ...driverData, fcmToken: token, fcmTokenUpdatedAt: updatedAt };
    localStorage.setItem('driver_data', JSON.stringify(driverData));
    localStorage.removeItem('pending_driver_fcm_token');
}

window.addEventListener('teer:fcm-token', event=>{
    saveDriverFcmToken(event.detail?.token).catch(error=>{
        console.error('Failed to save the Android FCM token:', error);
        showToast('تعذر تسجيل الجهاز لاستقبال الإشعارات', 'error');
    });
});

window.addEventListener('teer:push-notification', event=>{
    const notification = event.detail || {};
    const title = notification.title || 'طلب جديد';
    const body = notification.body || notification.data?.body || 'وصلك طلب جديد';
    showToast(`📢 ${title}: ${body}`, 'warning');
});

window.addEventListener('teer:push-action', event=>{
    const orderId = event.detail?.notification?.data?.orderId;
    if(!orderId) return;
    switchPage('orders');
    showToast(`تم فتح التطبيق لمتابعة الطلب رقم ${orderId}`, 'success');
});

window.addEventListener('teer:push-error', event=>{
    console.error('Android push registration failed:', event.detail);
});

function listenToDriverUpdates(){
    if(!driverData || !driverData.area || !driverData.key) return;
    db.ref(`providers/${driverData.area}/${driverData.key}`).on('value', snap=>{
        const fresh = snap.val();
        if(!fresh) return;
        driverData = { ...driverData, ...fresh, key: driverData.key, area: driverData.area };
        localStorage.setItem('driver_data', JSON.stringify(driverData));
        updateWallet();
    });
}

function listenToDriverNotifications(){
    if(!driverData || !driverData.phone) return;
    const clean = driverData.phone.replace(/\D/g,'');
    if(driverNotifListener){ db.ref('user_notifications/' + clean).off('value', driverNotifListener); }
    driverNotifListener = db.ref('user_notifications/' + clean).on('value', snap=>{
        snap.forEach(c=>{
            const n = c.val();
            if(n && !n.read){
                showToast(`📢 ${n.title}: ${n.body}`, 'warning');
                db.ref(`user_notifications/${clean}/${c.key}/read`).set(true);
            }
        });
    });
}

// Direct app-to-app notifications over the shared Firebase Realtime Database.
function listenToDirectOrderNotifications(){
    if(!driverData || !driverData.area) return;
    if(directNotifListener) db.ref(`driver_notifications/${driverData.area}`).off('value', directNotifListener);
    directNotifListener = db.ref(`driver_notifications/${driverData.area}`).on('value', snap=>{
        snap.forEach(child=>{
            const notification = child.val();
            const key = child.key || notification?.id;
            if(!notification || notification.status === 'dismissed' || !key || seenDirectNotifications.has(key)) return;
            seenDirectNotifications.add(key);
            showDirectOrderNotification(notification);
        });
    });
}

function showDirectOrderNotification(notification){
    const title = notification.title || 'طلب جديد';
    const body = notification.body || 'وصلك طلب جديد';
    showToast(`📢 ${title}: ${body}`, 'warning');
    if(window.TEERPushNotifications?.isNative()) return;
    if(!('Notification' in window) || Notification.permission !== 'granted') return;
    registerAppServiceWorker().then(registration=>{
        const target = registration.active || registration.waiting || registration.installing;
        target?.postMessage({ type: 'SHOW_DIRECT_NOTIFICATION', notification: { title, body, orderId: notification.orderId || notification.id } });
    }).catch(error=>console.warn('Direct notification display failed:', error));
}

function switchPage(page){
    document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(n=>n.classList.remove('active'));
    const p = $id('page-'+page); if(p) p.classList.add('active');
    const n = $id('nav-'+page); if(n) n.classList.add('active');
    window.scrollTo(0,0);
}

function switchOrdersTab(tab){
    activeOrdersTab = tab;
    $id('subtab-active').classList.toggle('active', tab==='active');
    $id('subtab-history').classList.toggle('active', tab==='history');
    $id('activeOrdersContainer').style.display = (tab==='active') ? 'block' : 'none';
    $id('historyOrdersContainer').style.display = (tab==='history') ? 'block' : 'none';
    renderOrders();
}

function listenToOrders(){
    db.ref('orders').on('value', snap=>{
        allOrdersCache = {};
        snap.forEach(c=>{
            allOrdersCache[c.key] = c.val();
        });
        renderOrders();
        updateStats();
        updateWallet();
        checkNewOrdersAlert();
        if(currentActionOrderId && allOrdersCache[currentActionOrderId]){
            updateOrderActionScreen(currentActionOrderId);
        }
    });
}

function getDriverType(){
    const role = driverData.role || '';
    if(role.includes('توك') || role.includes('مشوار')) return 'tuktuk';
    if(role.includes('شحن')) return 'shipping';
    return 'delegate';
}
function getAllowedFilters(){
    const type = getDriverType();
    if(type === 'tuktuk') return [{id:'all',label:'الكل',icon:'📋'}, {id:'trip',label:'مشوار',icon:'🛵'}];
    if(type === 'shipping') return [{id:'all',label:'الكل',icon:'📋'}, {id:'shipping',label:'شحن',icon:'🚚'}];
    return [
        {id:'all',label:'الكل',icon:'📋'},
        {id:'market',label:'ماركت',icon:'🛒'},
        {id:'pharma',label:'صيدلية',icon:'💊'},
        {id:'grocery',label:'خضار',icon:'🥕'},
        {id:'custom',label:'اطلب حاجة',icon:'✨'}
    ];
}
function getOrderFilterType(o){
    if(!o) return 'other';
    const type = (o.type||'').trim();
    if(type.includes('مشوار') || type.includes('طرد')) return 'trip';
    if(type.includes('ماركت') || o.isMarketOrder) return 'market';
    if(type.includes('صيدلية')) return 'pharma';
    if(type.includes('خضار')) return 'grocery';
    if(type.includes('شحنة') || o.isShipping) return 'shipping';
    if(type.includes('اطلب أي حاجة') || type.includes('مخصصة') || o.orderType === 'custom') return 'custom';
    return 'other';
}
function getOrderArea(o){
    return String((o && (o.customerArea || o.area || o.from)) || '').trim();
}
function orderBelongsToDriver(o){
    if(!o || !driverData) return false;
    const type = getDriverType();
    const filter = getOrderFilterType(o);
    if(type === 'tuktuk') return filter === 'trip';
    if(type === 'shipping') return filter === 'shipping';
    return (filter === 'market' || filter === 'pharma' || filter === 'grocery' || filter === 'custom');
}
function renderFilterTabs(){
    const filters = getAllowedFilters();
    const homeTabs = $id('homeFilterTabs');
    const ordersTabs = $id('ordersFilterTabs');
    const newOrders = getOrdersByStatus('new');
    const activeOrders = getOrdersByStatus('active');
    const historyOrders = getOrdersByStatus('history');

    function buildTabsHtml(orders){
        let html = '';
        filters.forEach(f=>{
            const isActive = (currentFilter === f.id);
            let count = 0;
            if(f.id === 'all') count = orders.length;
            else count = orders.filter(o=>getOrderFilterType(o) === f.id).length;
            html += `<button class="filter-tab ${isActive?'active':''}" onclick="setFilter('${f.id}')"><span class="filter-tab-icon">${f.icon}</span>${f.label}${count>0?`<span class="tab-count">${count}</span>`:''}</button>`;
        });
        return html;
    }
    if(homeTabs) homeTabs.innerHTML = buildTabsHtml(newOrders);
    if(ordersTabs){
        const source = activeOrdersTab === 'active' ? activeOrders : historyOrders;
        ordersTabs.innerHTML = buildTabsHtml(source);
    }
}
function setFilter(filterId){ currentFilter = filterId; renderOrders(); }
function getActiveOrdersCount(){
    if(!driverData) return 0;
    return Object.keys(allOrdersCache).filter(id=>{
        const o = allOrdersCache[id];
        if(!o) return false;
        if(o.status !== 'active') return false;
        return (o.driverKey === driverData.key) || (o.driverPhone === driverData.phone);
    }).length;
}
function getMaxOrders(){ return getDriverType()==='tuktuk' ? 1 : 3; }
function hasReachedMaxOrders(){ return getActiveOrdersCount() >= getMaxOrders(); }

function getOrdersByStatus(status){
    const list = [];
    const area = driverData.area;
    if(status === 'new' && hasReachedMaxOrders()) return [];
    Object.keys(allOrdersCache).forEach(id=>{
        const o = allOrdersCache[id];
        if(!o) return;
        if(o.isShipping && getDriverType() !== 'shipping') return;
        if(!o.isShipping && getDriverType() === 'shipping') return;
        const orderArea = getOrderArea(o);
        if(!orderArea || orderArea !== String(area || '').trim()) return;
        if(!orderBelongsToDriver(o)) return;
        if(status === 'new' && o.status !== 'ready_for_driver') return;
        if(status === 'active' && o.status !== 'active') return;
        if(status === 'history'){
            if(o.driverKey !== driverData.key) return;
            if(o.status !== 'completed' && o.status !== 'archived') return;
        }
        if(currentFilter !== 'all'){
            if(getOrderFilterType(o) !== currentFilter) return;
        }
        list.push({ id, ...o });
    });
    list.sort((a,b)=>(b.time||0)-(a.time||0));
    return list;
}

async function getCustomerProfile(phone){
    if(!phone) return null;
    const clean = phone.replace(/\D/g,'');
    if(customerProfileCache[clean]) return customerProfileCache[clean];
    try {
        const [custSnap, approvedSnap, pointsSnap] = await Promise.all([
            db2.ref(`customers/${phone}`).once('value'),
            db2.ref(`approved_users/${phone}`).once('value'),
            db.ref(`users_points/${clean}`).once('value')
        ]);
        const profile = {
            customer: custSnap.val() || {},
            approved: approvedSnap.val() || {},
            points: pointsSnap.val() || 0
        };
        customerProfileCache[clean] = profile;
        return profile;
    } catch(e){
        console.warn('Customer profile fetch failed:', e);
        return null;
    }
}

async function checkBlacklist(phone){
    if(!phone) return false;
    const clean = phone.replace(/\D/g,'');
    if(blacklistCache[clean] !== undefined) return blacklistCache[clean];
    try {
        const snap = await db.ref('blacklist/' + clean).once('value');
        blacklistCache[clean] = snap.exists();
        return blacklistCache[clean];
    } catch(e){
        return false;
    }
}

function updateOrderActionScreen(orderId){
    const o = allOrdersCache[orderId];
    if(!o) return;
    updatePharmacyBox(orderId, o);
    const buttons = $id('orderActionButtons');
    if(buttons && o.status === 'active' && o.driverKey === driverData.key){
        const phone = o.customerPhone || o.phone || '';
        const isPharma = getOrderFilterType(o) === 'pharma';
        const hasPrice = o.pharmacyPrice && Number(o.pharmacyPrice) > 0;
        const canFinish = !isPharma || hasPrice;
        let buttonsHtml = `<a href="tel:${phone}" class="btn-action btn-call"><i class="fas fa-phone"></i> اتصال بالعميل</a>`;
        if(canFinish){
            buttonsHtml += `<button class="btn-action btn-finish" onclick="finishOrderFromAction('${orderId}')"><i class="fas fa-check-double"></i> إنهاء الطلب</button>`;
        } else {
            buttonsHtml += `<button class="btn-action" style="background:rgba(245,158,11,.2);color:#fbbf24;border:1.5px solid rgba(245,158,11,.5);cursor:not-allowed" disabled><i class="fas fa-hourglass-half"></i> في انتظار سعر الصيدلية</button>`;
        }
        buttons.classList.remove('empty');
        buttons.innerHTML = buttonsHtml;
    }
}
function updatePharmacyBox(orderId, o){
    const waitingBox = $id('pharmacyWaitingBox');
    const priceBadge = $id('pharmacyPriceBadge');
    const priceValue = $id('pharmacyPriceValue');
    if(!waitingBox || !priceBadge) return;
    const isPharma = getOrderFilterType(o) === 'pharma';
    const hasPrice = o.pharmacyPrice && Number(o.pharmacyPrice) > 0;
    if(!isPharma){ waitingBox.style.display = 'none'; priceBadge.style.display = 'none'; return; }
    if(hasPrice){
        waitingBox.style.display = 'none';
        priceBadge.style.display = 'flex';
        if(priceValue) priceValue.innerHTML = `${Number(o.pharmacyPrice).toFixed(0)} ج`;
    } else {
        waitingBox.style.display = 'flex';
        priceBadge.style.display = 'none';
    }
}
async function openOrderActions(orderId){
    const o = allOrdersCache[orderId]; if(!o) return;
    if(o.status === 'ready_for_driver'){ showToast('اقبل الطلب الأول عشان تشوف التفاصيل','info'); return; }
    currentActionOrderId = orderId;
    const type = o.type || 'طلب';
    const color = getOrderColor(type);
    const icon = getOrderIcon(type);
    const phone = o.customerPhone || o.phone || '';
    const custName = o.customerName || o.name || 'عميل';
    const commission = Number(o.commission) || 0;
    const timeStr = o.orderTimeString || formatTime(o.time);
    const address = o.to || o.toAddr || '-';
    const pharmacyPrice = Number(o.pharmacyPrice) || 0;

    $id('orderActionTitle').innerText = type;
    $id('orderActionSub').innerHTML = `<i class="far fa-clock"></i> ${timeStr} • ${custName}`;
    const callBtn = $id('orderActionCallBtn');
    if(phone) callBtn.href = 'tel:' + phone;

    let statusBadge = '';
    if(o.status === 'active') statusBadge = `<span class="status-badge status-active"><i class="fas fa-motorcycle"></i> جاري التنفيذ</span>`;
    else if(o.status === 'completed') statusBadge = `<span class="status-badge status-done"><i class="fas fa-check-double"></i> تم التسليم</span>`;

    const profile = await getCustomerProfile(phone);
    let customerInfoHtml = '';
    if(profile && profile.customer && profile.customer.name){
        const c = profile.customer;
        const totalOrders = Number(c.totalOrders) || 0;
        const totalSpent = Number(c.totalSpent) || 0;
        const points = profile.points || 0;
        let badge = '';
        if(totalOrders >= 20) badge = '<span class="cic-badge cic-badge-vip">⭐ VIP</span>';
        else if(totalOrders >= 5) badge = '<span class="cic-badge cic-badge-frequent">🔥 عميل دائم</span>';
        else badge = '<span class="cic-badge cic-badge-new">🆕 جديد</span>';
        customerInfoHtml = `
            <div class="customer-info-card">
                <div class="cic-title"><i class="fas fa-user-check"></i> بيانات العميل ${badge}</div>
                <div class="cic-row"><span>📛 الاسم:</span><b>${c.name || custName}</b></div>
                <div class="cic-row"><span>📍 المنطقة:</span><b>${c.area || '-'}</b></div>
                ${c.address ? `<div class="cic-row"><span>🏠 العنوان:</span><b>${c.address}</b></div>` : ''}
                <div class="cic-row"><span>📦 إجمالي طلباته:</span><b>${totalOrders}</b></div>
                ${totalSpent > 0 ? `<div class="cic-row"><span>💰 إجمالي مشترياته:</span><b>${totalSpent} ج</b></div>` : ''}
                <div class="cic-row"><span>⭐ نقاطه:</span><b>${points}</b></div>
            </div>
        `;
    }

    let bodyHtml = `
        <div style="background:rgba(30,41,59,.7);border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:12px;margin-bottom:10px">
            <div style="display:flex;align-items:center;gap:12px">
                <div style="width:48px;height:48px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:22px;color:#fff;background:${color}"><i class="fas ${icon}"></i></div>
                <div style="flex:1">
                    <div style="font-size:15px;font-weight:900;color:#fff;margin-bottom:3px">${type}</div>
                    <div style="font-size:11.5px;color:var(--text-muted)"><i class="far fa-clock"></i> ${timeStr}</div>
                    ${statusBadge}
                </div>
            </div>
        </div>
        ${customerInfoHtml}
        <div style="background:rgba(30,41,59,.7);border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:12px;margin-bottom:10px">
            <div style="font-size:12.5px;font-weight:900;color:#a78bfa;margin-bottom:10px"><i class="fas fa-user"></i> معلومات العميل</div>
            <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.06)">
                <div style="width:34px;height:34px;border-radius:10px;background:rgba(139,92,246,.15);border:1px solid rgba(139,92,246,.3);display:flex;align-items:center;justify-content:center;font-size:13px;color:#c4b5fd"><i class="fas fa-user"></i></div>
                <div style="flex:1"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;margin-bottom:3px">العميل</div><div style="font-size:13px;font-weight:900;color:#fff">${custName}</div></div>
            </div>
            <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.06)">
                <div style="width:34px;height:34px;border-radius:10px;background:rgba(139,92,246,.15);border:1px solid rgba(139,92,246,.3);display:flex;align-items:center;justify-content:center;font-size:13px;color:#c4b5fd"><i class="fas fa-phone"></i></div>
                <div style="flex:1"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;margin-bottom:3px">رقم الموبايل</div><div style="font-size:14px;font-weight:900;color:#22d3ee;direction:ltr;font-family:monospace">${phone || '-'}</div></div>
                ${phone ? `<a href="tel:${phone}" style="width:34px;height:34px;border-radius:10px;background:rgba(37,211,102,.15);border:1px solid rgba(37,211,102,.4);display:flex;align-items:center;justify-content:center;color:#25D366;font-size:13px;text-decoration:none"><i class="fas fa-phone"></i></a>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:10px;padding:10px 0">
                <div style="width:34px;height:34px;border-radius:10px;background:rgba(139,92,246,.15);border:1px solid rgba(139,92,246,.3);display:flex;align-items:center;justify-content:center;font-size:13px;color:#c4b5fd"><i class="fas fa-map-marker-alt"></i></div>
                <div style="flex:1"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;margin-bottom:3px">العنوان</div><div style="font-size:13px;font-weight:900;color:#fff">${address}</div></div>
            </div>
        </div>
        <div style="background:linear-gradient(135deg,rgba(16,185,129,.18),rgba(6,182,212,.12));border:1.5px solid rgba(16,185,129,.4);border-radius:14px;padding:16px 14px;text-align:center;margin-bottom:10px">
            <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;margin-bottom:8px">💰 السعر بعد الخصم</div>
            ${getOfferBadge(o)}
            ${getOrderOffer(o).discount > 0 && !getOrderOffer(o).isFree ? `<div class="detail-original-price">السعر قبل الخصم: ${getOrderOffer(o).originalPrice.toFixed(0)} ج</div>` : ''}
            <div class="detail-price-value">${getDisplayPrice(o)}</div>
            ${commission>0?`<div style="margin-top:10px;padding-top:10px;border-top:1px dashed rgba(251,191,36,.4);font-size:12px;color:var(--text-muted);font-weight:800;display:flex;align-items:center;justify-content:center;gap:8px"><span>عمولتك:</span> <b style="color:#fbbf24;font-weight:900;font-size:15px">${commission.toFixed(0)} ج</b></div>`:''}
        </div>
    `;

    const filterType = getOrderFilterType(o);
    let contentBtnText = '', contentBtnIcon = '';
    if(filterType === 'market'){ contentBtnText = `إظهار المنتجات (${o.items?o.items.length:0})`; contentBtnIcon = 'fa-shopping-basket'; }
    else if(filterType === 'pharma'){ contentBtnText = 'إظهار الروشتة'; contentBtnIcon = 'fa-file-prescription'; }
    else { contentBtnText = 'إظهار تفاصيل الطلب'; contentBtnIcon = 'fa-list'; }
    bodyHtml += `<button class="btn-action" style="background:linear-gradient(135deg,#f59e0b,#d97706);box-shadow:0 12px 25px rgba(245,158,11,.4)" onclick="openContentSheet('${orderId}')"><i class="fas ${contentBtnIcon}"></i> ${contentBtnText}</button>`;

    $id('orderActionBody').innerHTML = bodyHtml;
    updatePharmacyBox(orderId, o);

    const buttons = $id('orderActionButtons');
    let buttonsHtml = '';
    if(o.status === 'active' && o.driverKey === driverData.key){
        const isPharma = filterType === 'pharma';
        const hasPrice = pharmacyPrice > 0;
        const canFinish = !isPharma || hasPrice;
        buttonsHtml = `<a href="tel:${phone}" class="btn-action btn-call"><i class="fas fa-phone"></i> اتصال بالعميل</a>`;
        if(canFinish){
            buttonsHtml += `<button class="btn-action btn-finish" onclick="finishOrderFromAction('${orderId}')"><i class="fas fa-check-double"></i> إنهاء الطلب</button>`;
        } else {
            buttonsHtml += `<button class="btn-action" style="background:rgba(245,158,11,.2);color:#fbbf24;border:1.5px solid rgba(245,158,11,.5);cursor:not-allowed" disabled><i class="fas fa-hourglass-half"></i> في انتظار سعر الصيدلية</button>`;
        }
    }
    if(buttonsHtml){ buttons.classList.remove('empty'); buttons.innerHTML = buttonsHtml; }
    else { buttons.classList.add('empty'); buttons.innerHTML = ''; }

    $id('orderActionScreen').classList.add('show');
    $id('orderActionScreen').style.transform = 'translateY(0)';
    document.body.style.overflow = 'hidden';
}
function closeOrderActions(){
    $id('orderActionScreen').style.transform = 'translateY(100%)';
    setTimeout(()=>$id('orderActionScreen').classList.remove('show'), 400);
    document.body.style.overflow = '';
    currentActionOrderId = null;
}
function finishOrderFromAction(orderId){
    closeOrderActions();
    setTimeout(()=>finishOrder(orderId), 300);
}
function openContentSheet(orderId){
    const o = allOrdersCache[orderId]; if(!o) return;
    const filterType = getOrderFilterType(o);
    if(filterType === 'pharma' && o.hasRx && o.rxImage){
        closeContentSheet();
        setTimeout(()=>{ openImageViewer(o.rxImage, 'روشتة الصيدلية'); }, 200);
        return;
    }
    const sheetIcon = $id('contentSheetIcon');
    const sheetTitle = $id('contentSheetTitle');
    const sheetSub = $id('contentSheetSub');
    const sheetBody = $id('contentSheetBody');
    let bodyHtml = '';

    if(filterType === 'market'){
        sheetIcon.style.background = 'linear-gradient(135deg,#f59e0b,#d97706)';
        sheetIcon.innerHTML = '<i class="fas fa-shopping-basket"></i>';
        sheetTitle.innerText = 'المنتجات المطلوبة';
        sheetSub.innerText = `${o.items?o.items.length:0} منتج`;
        if(o.items && o.items.length > 0){
            bodyHtml = '<div style="display:flex;flex-direction:column;gap:8px">';
            o.items.forEach(item=>{
                const itemImg = item.image ? `<img src="${item.image}" alt="${item.name}" onclick="openImageViewer('${item.image}','${item.name.replace(/'/g,"\\'")}')" style="width:100%;height:100%;object-fit:cover">` : `<i class="fas fa-image" style="font-size:20px;color:rgba(139,92,246,.4)"></i>`;
                const itemTotal = (Number(item.price)*item.qty).toFixed(0);
                bodyHtml += `<div style="background:rgba(10,15,28,.6);border:1px solid rgba(255,255,255,.08);border-radius:11px;padding:9px;display:flex;align-items:center;gap:10px">
                    <div style="width:52px;height:52px;border-radius:10px;overflow:hidden;flex-shrink:0;background:rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center;border:1px solid rgba(139,92,246,.25)">${itemImg}</div>
                    <div style="flex:1;min-width:0">
                        <div style="font-size:12.5px;font-weight:900;color:#fff;margin-bottom:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${item.name}</div>
                        <div style="font-size:10.5px;color:var(--text-muted)">الكمية: <b style="color:#22d3ee">${item.qty}</b> • السعر: <b style="color:#22d3ee">${item.price} ج</b></div>
                    </div>
                    <div style="font-size:13.5px;font-weight:900;color:var(--success);flex-shrink:0">${itemTotal} ج</div>
                </div>`;
            });
            bodyHtml += '</div>';
        } else {
            bodyHtml = '<div class="empty-state"><i class="fas fa-shopping-basket"></i><p>لا توجد منتجات</p></div>';
        }
    } else {
        sheetIcon.style.background = 'linear-gradient(135deg,#10b981,#059669)';
        sheetIcon.innerHTML = '<i class="fas fa-list"></i>';
        sheetTitle.innerText = 'تفاصيل الطلب';
        sheetSub.innerText = 'كل التفاصيل';
        if(o.details) bodyHtml = `<div style="font-size:13px;color:#e2e8f0;line-height:1.7;font-weight:600;white-space:pre-wrap">${o.details}</div>`;
        else bodyHtml = '<div class="empty-state"><i class="fas fa-list"></i><p>لا توجد تفاصيل</p></div>';
        if(o.notes){
            bodyHtml += `<div style="margin-top:14px;padding-top:14px;border-top:1px solid rgba(255,255,255,.1)"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;margin-bottom:6px">📝 ملاحظات العميل</div><div style="font-size:12.5px;color:#e2e8f0;line-height:1.7">${o.notes}</div></div>`;
        }
    }
    sheetBody.innerHTML = bodyHtml;
    $id('contentSheetOverlay').classList.add('show');
    $id('contentSheet').classList.add('show');
    $id('contentSheet').style.transform = 'translateY(0)';
}
function closeContentSheet(){
    $id('contentSheetOverlay').classList.remove('show');
    $id('contentSheet').style.transform = 'translateY(100%)';
    setTimeout(()=>$id('contentSheet').classList.remove('show'), 400);
}
function openImageViewer(src, label){
    $id('imageViewerImg').src = src;
    $id('imageViewerTitle').innerText = 'عرض الصورة';
    $id('imageViewerCaption').innerText = label || '';
    $id('imageViewerScreen').classList.add('show');
    $id('imageViewerScreen').style.transform = 'translateX(0)';
}
function closeImageViewer(){
    $id('imageViewerScreen').style.transform = 'translateX(100%)';
    setTimeout(()=>{ $id('imageViewerScreen').classList.remove('show'); $id('imageViewerImg').src = ''; }, 400);
}

function getOrderColor(type){
    if(!type) return '#8b5cf6';
    if(type.includes('مشوار')) return '#8b5cf6';
    if(type.includes('ماركت')) return '#f59e0b';
    if(type.includes('صيدلية')) return '#06b6d4';
    if(type.includes('خضار')) return '#10b981';
    if(type.includes('شحنة')) return '#0ea5e9';
    if(type.includes('حاجة') || type.includes('مخصصة')) return '#a855f7';
    return '#8b5cf6';
}
function getOrderIcon(type){
    if(!type) return 'fa-box';
    if(type.includes('مشوار')) return 'fa-motorcycle';
    if(type.includes('ماركت')) return 'fa-shopping-basket';
    if(type.includes('صيدلية')) return 'fa-pills';
    if(type.includes('خضار')) return 'fa-carrot';
    if(type.includes('شحنة')) return 'fa-shipping-fast';
    if(type.includes('حاجة') || type.includes('مخصصة')) return 'fa-magic';
    return 'fa-box';
}

function listenToAdminMessages(){
    if(!driverData || !driverData.area) return;
    adminMsgsCache = {};
    db.ref(`admin_messages/${driverData.area}`).on('value', snap=>{
        adminMsgsCache = {};
        const now = Date.now();
        const clean = driverData.phone.replace(/\D/g,'');
        const closedMsgs = getClosedMsgs();
        let hasNew = false;
        snap.forEach(c=>{
            const m = c.val();
            if(!m) return;
            if(m.expiresAt && now > m.expiresAt) return;
            if(m.targetType === 'single' && m.targetDriver !== clean) return;
            if(closedMsgs.includes(c.key)) return;
            adminMsgsCache[c.key] = { id:c.key, ...m };
            if(!m._shown){ hasNew = true; m._shown = true; }
        });
        displayAdminMessage();
        if(hasNew) playAdminMsgSound();
    });
}
function getClosedMsgs(){
    try{
        const raw = localStorage.getItem('closed_admin_msgs_'+driverData.phone);
        if(!raw) return [];
        const arr = JSON.parse(raw);
        const now = Date.now();
        return arr.filter(x=>x.time && (now-x.time) < 7*24*60*60*1000).map(x=>x.id);
    }catch(e){ return []; }
}
function saveClosedMsg(id){
    try{
        const key = 'closed_admin_msgs_'+driverData.phone;
        const raw = localStorage.getItem(key);
        let arr = raw ? JSON.parse(raw) : [];
        arr = arr.filter(x=>x.id !== id);
        arr.push({id, time:Date.now()});
        localStorage.setItem(key, JSON.stringify(arr));
    }catch(e){}
}
function displayAdminMessage(){
    const ids = Object.keys(adminMsgsCache);
    const banner = $id('adminMsgBanner');
    const textEl = $id('adminMsgText');
    if(ids.length === 0){ banner.style.display = 'none'; return; }
    const first = adminMsgsCache[ids[0]];
    textEl.innerText = first.text || '';
    banner.style.display = 'flex';
}
function closeAdminMessage(){
    const ids = Object.keys(adminMsgsCache);
    if(ids.length === 0) return;
    const first = adminMsgsCache[ids[0]];
    saveClosedMsg(first.id);
    delete adminMsgsCache[first.id];
    displayAdminMessage();
}
function playAdminMsgSound(){
    const ids = Object.keys(adminMsgsCache);
    if(ids.length === 0) return;
    if(navigator.vibrate) navigator.vibrate([150,80,150]);
}

function renderOrders(){
    const newOrders = getOrdersByStatus('new');
    const activeOrders = getOrdersByStatus('active');
    const historyOrders = getOrdersByStatus('history');
    renderFilterTabs();
    const newContainer = $id('newOrdersContainer');
    if(newContainer){
        if(hasReachedMaxOrders()){
            const type = getDriverType();
            const maxOrders = getMaxOrders();
            const activeCount = getActiveOrdersCount();
            const typeLabel = type === 'tuktuk' ? 'طلب' : 'طلبات';
            newContainer.innerHTML = `<div class="empty-state" style="padding:40px 20px"><i class="fas fa-hourglass-half" style="color:#fbbf24"></i><p style="color:#fbbf24;font-weight:900">⏳ وصلت للحد الأقصى</p><p style="font-size:13px;margin-top:8px;color:var(--text-soft)">عندك <b style="color:#fff">${activeCount}</b> من <b style="color:#fff">${maxOrders}</b> ${typeLabel}</p></div>`;
        } else {
            newContainer.innerHTML = newOrders.length>0 ? newOrders.map(o=>renderNewOrderCard(o)).join('') : '<div class="empty-state" style="padding:40px 20px"><i class="fas fa-bell-slash"></i><p>لا توجد طلبات جديدة دلوقتي</p></div>';
        }
    }
    const activeContainer = $id('activeOrdersContainer');
    if(activeContainer){
        activeContainer.innerHTML = activeOrders.length>0 ? activeOrders.map(o=>renderActiveOrderCard(o)).join('') : '<div class="empty-state" style="padding:40px 20px"><i class="fas fa-motorcycle"></i><p>لا توجد طلبات جارية</p></div>';
    }
    const historyContainer = $id('historyOrdersContainer');
    if(historyContainer){
        historyContainer.innerHTML = historyOrders.length>0 ? historyOrders.map(o=>renderHistoryOrderCard(o)).join('') : '<div class="empty-state" style="padding:40px 20px"><i class="fas fa-archive"></i><p>لا يوجد أرشيف بعد</p></div>';
    }
    const cnt = $id('newOrdersCount');
    if(cnt) cnt.innerText = newOrders.length;
    const badge = $id('badgeHome');
    if(badge){ if(newOrders.length>0){ badge.innerText = newOrders.length; badge.classList.remove('hidden'); } else { badge.classList.add('hidden'); } }
    const notifBadge = $id('notifBadge');
    if(notifBadge){ if(newOrders.length>0){ notifBadge.innerText = newOrders.length; notifBadge.classList.remove('hidden'); } else { notifBadge.classList.add('hidden'); } }
    const notifBtn = $id('notifBtn');
    if(notifBtn){ if(newOrders.length>0) notifBtn.classList.add('has-new'); else notifBtn.classList.remove('has-new'); }
}

function buildImagesPreviewHtml(o){
    let images = [];
    if(o.hasRx && o.rxImage) images.push({src:o.rxImage, label:'الروشتة'});
    if(o.items && o.items.length>0){ o.items.forEach(item=>{ if(item.image && item.image.trim() !== '') images.push({src:item.image, label:item.name}); }); }
    if(images.length === 0) return '';
    const maxShow = 3;
    let html = '<div class="order-images-preview">';
    images.slice(0, maxShow).forEach(img=>{
        const safeLabel = img.label.replace(/'/g,"\\'");
        html += `<div class="order-preview-img" onclick="event.stopPropagation();openImageViewer('${img.src}','${safeLabel}')"><img src="${img.src}" alt=""></div>`;
    });
    if(images.length > maxShow) html += `<div class="order-preview-count">+${images.length-maxShow}</div>`;
    html += '</div>';
    return html;
}

function renderNewOrderCard(o){
    const type = o.type || 'طلب';
    const color = getOrderColor(type);
    const icon = getOrderIcon(type);
    const timeStr = o.orderTimeString || formatTime(o.time);
    const custName = o.customerName || o.name || 'عميل';
    const filterType = getOrderFilterType(o);
    let detailsHtml = '';
    if(filterType === 'trip'){
        detailsHtml = `<div class="order-detail-row"><i class="fas fa-flag-checkered"></i><span>الوجهة: <b>${o.to||'غير محدد'}</b></span></div><div class="order-detail-row"><i class="fas fa-map-marker-alt"></i><span>من: <b>${o.from||o.customerArea||'غير محدد'}</b></span></div>`;
    } else if(filterType === 'shipping'){
        detailsHtml = `<div class="order-detail-row"><i class="fas fa-flag-checkered"></i><span>إلى: <b>${o.toAddr||o.to||'-'}</b></span></div><div class="order-detail-row"><i class="fas fa-home"></i><span>من: <b>${o.fromAddr||o.from||'-'}</b></span></div><div class="order-detail-row"><i class="fas fa-box"></i><span>المحتويات: <b>${o.details||'-'}</b></span></div>`;
    } else {
        detailsHtml = `<div class="order-detail-row"><i class="fas fa-list"></i><span>تفاصيل: <b>${o.details||'-'}</b></span></div><div class="order-detail-row"><i class="fas fa-map-marker-alt"></i><span>عنوان: <b>${o.to||'-'}</b></span></div>`;
    }
    const imagesHtml = buildImagesPreviewHtml(o);
    return `<div class="order-card new-order" style="--oc:${color}">
        <div class="order-top">
            <div class="order-type-block">
                <div class="order-icon" style="background:${color}"><i class="fas ${icon}"></i></div>
                <div class="order-info"><div class="order-type-name">${type}</div><div class="order-time-small"><i class="far fa-clock"></i> ${timeStr}</div></div>
            </div>
            <div class="order-price-big">${getCardPrice(o)}${getOfferBadge(o)}</div>
        </div>
        ${detailsHtml}
        <div class="order-detail-row"><i class="fas fa-user"></i><span>العميل: <b>${custName}</b></span></div>
        ${imagesHtml}
        <button class="btn-action btn-accept" onclick="acceptOrder('${o.id}')"><i class="fas fa-check-circle"></i> اقبل الطلب</button>
    </div>`;
}
function renderActiveOrderCard(o){
    const type = o.type || 'طلب';
    const color = getOrderColor(type);
    const icon = getOrderIcon(type);
    const timeStr = o.orderTimeString || formatTime(o.time);
    const phone = o.customerPhone || o.phone || '';
    const custName = o.customerName || o.name || 'عميل';
    const filterType = getOrderFilterType(o);
    let detailsHtml = '';
    if(filterType === 'trip') detailsHtml = `<div class="order-detail-row"><i class="fas fa-flag-checkered"></i><span>الوجهة: <b>${o.to||'غير محدد'}</b></span></div>`;
    else detailsHtml = `<div class="order-detail-row"><i class="fas fa-map-marker-alt"></i><span>عنوان: <b>${o.to||'-'}</b></span></div>`;
    const imagesHtml = buildImagesPreviewHtml(o);
    const isPharma = filterType === 'pharma';
    const hasPrice = o.pharmacyPrice && Number(o.pharmacyPrice) > 0;
    let waitingBadge = '';
    if(isPharma && !hasPrice) waitingBadge = `<div style="background:rgba(245,158,11,.2);border:1px dashed rgba(245,158,11,.5);border-radius:10px;padding:8px 12px;margin-top:10px;font-size:11px;color:#fbbf24;font-weight:800;text-align:center"><i class="fas fa-hourglass-half"></i> في انتظار سعر الصيدلية</div>`;
    else if(isPharma && hasPrice) waitingBadge = `<div style="background:rgba(16,185,129,.15);border:1px solid rgba(16,185,129,.4);border-radius:10px;padding:8px 12px;margin-top:10px;font-size:11px;color:#34d399;font-weight:800;text-align:center"><i class="fas fa-check-circle"></i> سعر الصيدلية: ${Number(o.pharmacyPrice).toFixed(0)} ج</div>`;
    return `<div class="order-card" style="--oc:${color}" onclick="openOrderActions('${o.id}')">
        <div class="order-top">
            <div class="order-type-block">
                <div class="order-icon" style="background:${color}"><i class="fas ${icon}"></i></div>
                <div class="order-info"><div class="order-type-name">${type}</div><div class="order-time-small"><i class="far fa-clock"></i> ${timeStr}</div></div>
            </div>
            <span class="status-badge status-active"><i class="fas fa-motorcycle"></i> جارية</span>
        </div>
        ${detailsHtml}
        <div class="order-detail-row"><i class="fas fa-user"></i><span>العميل: <b>${custName}</b> • ${phone}</span></div>
        <div class="order-detail-row"><i class="fas fa-money-bill-wave"></i><span>السعر: <b style="color:var(--success)">${getDisplayPrice(o)}</b></span></div>
        ${getOfferBadge(o)}
        ${imagesHtml}
        ${waitingBadge}
        <div class="order-tap-hint"><i class="fas fa-hand-pointer"></i> اضغط لعرض التفاصيل</div>
        <div class="order-actions">
            <a href="tel:${phone}" class="btn-action btn-call" onclick="event.stopPropagation()"><i class="fas fa-phone"></i> اتصال بالعميل</a>
            <button class="btn-action btn-finish" onclick="event.stopPropagation();finishOrder('${o.id}')"><i class="fas fa-check-double"></i> إنهاء الطلب</button>
        </div>
    </div>`;
}
function renderHistoryOrderCard(o){
    const type = o.type || 'طلب';
    const color = getOrderColor(type);
    const icon = getOrderIcon(type);
    const timeStr = o.orderTimeString || formatTime(o.time);
    const custName = o.customerName || o.name || 'عميل';
    return `<div class="order-card" style="--oc:${color}" onclick="openOrderActions('${o.id}')">
        <div class="order-top">
            <div class="order-type-block">
                <div class="order-icon" style="background:${color}"><i class="fas ${icon}"></i></div>
                <div class="order-info"><div class="order-type-name">${type}</div><div class="order-time-small"><i class="far fa-clock"></i> ${timeStr}</div></div>
            </div>
            <span class="status-badge status-done"><i class="fas fa-check"></i> مكتملة</span>
        </div>
        <div class="order-detail-row"><i class="fas fa-user"></i><span>العميل: <b>${custName}</b></span></div>
        <div class="order-detail-row"><i class="fas fa-money-bill-wave"></i><span>السعر: <b style="color:var(--success)">${getDisplayPrice(o)}</b></span></div>
        ${getOfferBadge(o)}
    </div>`;
}

async function acceptOrder(id){
    const o = allOrdersCache[id]; if(!o) return;
    if(hasReachedMaxOrders()){ showToast(`⚠️ وصلت للحد الأقصى`,'error'); return; }

    const phone = o.customerPhone || o.phone || '';
    const isBanned = await checkBlacklist(phone);
    if(isBanned){
        showToast('🚫 العميل ده محظور — مش هتقدر تقبل الطلب','error');
        return;
    }

    showConfirm('fa-check-circle','قبول الطلب','هل أنت متأكد من قبول الطلب؟',()=>{
        if(hasReachedMaxOrders()){ showToast('وصلت للحد الأقصى!','error'); return; }
        db.ref('orders/'+id).update({
            status:'active',
            driverKey:driverData.key,
            driverName:driverData.name,
            driverPhone:driverData.phone,
            driverRole:driverData.role,
            acceptedAt:Date.now(),
            driverAcceptedAt:Date.now()
        }).then(()=>{ showSuccess('تم القبول! ✅','الطلب اتنقل لطلباتك الجارية.'); })
        .catch(e=>showToast('خطأ في قبول الطلب','error'));
    });
}
function finishOrder(id){
    const o = allOrdersCache[id]; if(!o) return;
    const filterType = getOrderFilterType(o);
    const isPharma = filterType === 'pharma';
    const hasPrice = o.pharmacyPrice && Number(o.pharmacyPrice) > 0;
    if(isPharma && !hasPrice){ showToast('⏳ لازم تستنى سعر الصيدلية الأول','error'); return; }
    showConfirm('fa-check-double','إنهاء الطلب','هل وصلت للعميل وسلّمت الطلب؟',()=>{
        db.ref('orders/'+id).update({ status:'completed', completedAt:Date.now() })
        .then(()=>{ showSuccess('تم التسليم! 🎉','الطلب اتمم واتضاف لمحفظتك.'); })
        .catch(e=>showToast('خطأ في إنهاء الطلب','error'));
    });
}

function updateStats(){
    const startOfToday = getStartOfToday();
    let todayCount = 0, completedCount = 0;
    Object.keys(allOrdersCache).forEach(id=>{
        const o = allOrdersCache[id]; if(!o) return;
        if(o.driverKey !== driverData.key && o.driverPhone !== driverData.phone) return;
        if(o.time && o.time >= startOfToday) todayCount++;
        if(o.status === 'completed') completedCount++;
    });
    const t1 = $id('statTodayOrders'); if(t1) t1.innerText = todayCount;
    const t2 = $id('statCompleted'); if(t2) t2.innerText = completedCount;
}
async function getSettledDebtFromFirebase(){
    if(!driverData || !driverData.area || !driverData.key) return 0;
    try{
        const snap = await db.ref(`providers/${driverData.area}/${driverData.key}/settledDebt`).once('value');
        return Number(snap.val()) || 0;
    }catch(e){ return 0; }
}
async function updateWallet(){
    const startOfToday = getStartOfToday();
    let earnedToday = 0, commission = 0, ordersCount = 0;
    Object.keys(allOrdersCache).forEach(id=>{
        const o = allOrdersCache[id]; if(!o) return;
        if(o.driverKey !== driverData.key && o.driverPhone !== driverData.phone) return;
        if(o.status !== 'completed' && o.status !== 'archived') return;
        const price = Number(o.price) || 0;
        const rawComm = Number(o.commission);
        const orderComm = (!isNaN(rawComm) && o.commission !== undefined) ? rawComm : (price*10)/100;
        const orderTime = Number(o.completedAt || o.time || 0);
        if(orderTime >= startOfToday) earnedToday += price;
        commission += orderComm;
        ordersCount++;
    });
    const settled = await getSettledDebtFromFirebase();
    const debt = Math.max(0, commission - settled);
    const w1 = $id('walletMiniValue'); if(w1) w1.innerText = Math.round(earnedToday);
    const w2 = $id('walletBigValue'); if(w2) w2.innerText = Math.round(earnedToday);
    const w3 = $id('walletOrdersCount'); if(w3) w3.innerText = ordersCount;
    const w4 = $id('walletDebt'); if(w4) w4.innerText = Math.round(debt) + ' ج';
}
function checkNewOrdersAlert(){
    const newOrders = getOrdersByStatus('new');
    const count = newOrders.length;
    if(count > lastNewOrdersCount && lastNewOrdersCount >= 0){
        if(navigator.vibrate) navigator.vibrate([200,100,200]);
        if(count > lastNewOrdersCount) showToast(`🔔 عندك ${count} طلب جديد!`,'success');
    }
    lastNewOrdersCount = count;
}

function openAreaPicker(){
    const list = $id('areasListContainer'); if(!list) return;
    if(cachedAreas.length === 0) list.innerHTML = '<div class="empty-state" style="padding:30px 20px"><i class="fas fa-map"></i><p>لا توجد مناطق متاحة</p></div>';
    else {
        let html = '';
        cachedAreas.forEach(a=>{
            const isSel = (a === selectedArea);
            html += `<div class="area-item ${isSel?'selected':''}" onclick="pickArea('${a}')"><div class="area-item-icon"><i class="fas fa-map-marker-alt"></i></div><div class="area-item-name">${a}</div>${isSel?'<i class="fas fa-check-circle area-item-check"></i>':''}</div>`;
        });
        list.innerHTML = html;
    }
    $id('areaModalOverlay').classList.add('show');
    $id('areaModal').classList.add('show');
}
function closeAreaPicker(){ $id('areaModalOverlay').classList.remove('show'); $id('areaModal').classList.remove('show'); }
function pickArea(area){
    selectedArea = area;
    const btn = $id('areaTriggerBtn'), label = $id('areaTriggerLabel');
    if(label) label.innerText = '📍 ' + area;
    if(btn) btn.classList.add('filled');
    closeAreaPicker();
}

let confirmCb = null;
function showConfirm(icon, title, msg, cb){
    const i = $id('confirmIcon');
    if(i) i.innerHTML = `<i class="fas ${icon}"></i>`;
    $id('confirmTitle').innerText = title;
    $id('confirmMsg').innerText = msg;
    confirmCb = cb;
    $id('confirmOverlay').classList.add('show');
    $id('confirmModal').classList.add('show');
    $id('confirmYesBtn').onclick = ()=>{ closeConfirm(); if(confirmCb) confirmCb(); };
}
function closeConfirm(){ $id('confirmOverlay').classList.remove('show'); $id('confirmModal').classList.remove('show'); }
function showSuccess(title, msg){
    $id('successTitle').innerText = title;
    $id('successMsg').innerText = msg;
    $id('successOverlay').classList.add('show');
    $id('successModal').classList.add('show');
}
function closeSuccess(){ $id('successOverlay').classList.remove('show'); $id('successModal').classList.remove('show'); }

async function requestNotifPermission(){
    if(!driverData || !driverData.area || !driverData.key){ showToast('سجّل الدخول أولاً لتفعيل إشعارات الطلبات','error'); return; }
    try{
        if(window.TEERPushNotifications?.isNative()){
            const granted = await window.TEERPushNotifications.requestPermissionAndRegister();
            if(!granted){ showToast('لازم توافق على الإشعارات من إعدادات الهاتف','error'); return; }
            const pendingToken = localStorage.getItem('pending_driver_fcm_token');
            if(pendingToken) await saveDriverFcmToken(pendingToken);
            showToast('✅ تم تفعيل إشعارات الطلبات على الجهاز','success');
            if($id('profileNotifStatus')) $id('profileNotifStatus').innerText = 'مفعّلة ✅';
            return;
        }
        if(!('Notification' in window)){ showToast('المتصفح مش بيدعم الإشعارات','error'); return; }
        let perm = Notification.permission;
        if(perm !== 'granted' && window.OneSignalDeferred){
            perm = await new Promise((resolve, reject)=>window.OneSignalDeferred.push(async OneSignal=>{
                try{
                    await OneSignal.Notifications.requestPermission();
                    resolve(Notification.permission);
                }catch(error){ reject(error); }
            }));
        }else if(perm !== 'granted'){
            perm = await Notification.requestPermission();
        }
        if(perm !== 'granted'){ showToast('لازم توافق على الإشعارات','error'); return; }
        await registerAppServiceWorker();
        const messaging = await initializeFirebaseMessaging();
        if(messaging) await updateDriverFcmToken(messaging);
        showToast('✅ تم تفعيل إشعارات الطلبات','success');
        if($id('profileNotifStatus')) $id('profileNotifStatus').innerText = 'مفعّلة ✅';
    }catch(error){
        console.error('Failed to enable push notifications:', error);
        showToast('تعذر تفعيل إشعارات الطلبات. تحقق من الاتصال وحاول مجدداً', 'error');
    }
}
function updateNotifStatus(){
    if(window.TEERPushNotifications?.isNative()){
        window.TEERPushNotifications.hasPermission().then(granted=>{
            if($id('profileNotifStatus')) $id('profileNotifStatus').innerText = granted ? 'مفعّلة ✅' : 'غير مفعّلة';
        }).catch(error=>console.warn('Could not check Android notification permission:', error));
        return;
    }
    if(!('Notification' in window)) return;
    if($id('profileNotifStatus')) $id('profileNotifStatus').innerText = Notification.permission === 'granted' ? 'مفعّلة ✅' : 'غير مفعّلة';
}

if (!window.TEERPushNotifications?.isNative() && 'serviceWorker' in navigator) {
    registerAppServiceWorker().catch(error=>console.error('Failed to register service worker:', error));
}
function openWhatsappSupport(){
    const num = supportWhatsapp.replace(/\D/g,'');
    const finalNum = num.startsWith('0') ? '2'+num : num;
    window.open('https://wa.me/'+finalNum+'?text='+encodeURIComponent('السلام عليكم، محتاج مساعدة في تطبيق سائق TEER 🙏'), '_blank');
}
function logout(){
    showConfirm('fa-sign-out-alt','تسجيل الخروج','هل أنت متأكد إنك عايز تخرج من حسابك؟',()=>{
        const tokenRef = driverData && driverData.area && driverData.key && driverData.fcmToken
            ? db.ref(`providers/${driverData.area}/${driverData.key}`)
            : null;
        const clearToken = tokenRef ? tokenRef.update({ fcmToken: null, fcmTokenUpdatedAt: null }) : Promise.resolve();
        clearToken
            .catch(error=>{
                console.error('Failed to remove the signed-out driver FCM token:', error);
                showToast('تعذر حذف ربط الإشعارات من الحساب', 'error');
            })
            .then(()=>{
                localStorage.removeItem('driver_data');
                location.reload();
            });
    });
}
document.addEventListener('visibilitychange', ()=>{
    if(!document.hidden){ renderOrders(); updateStats(); updateWallet(); }
});
