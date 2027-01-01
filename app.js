// ═══════════════════════════════════════════════════════════════
// State
// ═══════════════════════════════════════════════════════════════
let driverData = null;
let selectedArea = null;
let cachedAreas = [];
let activeOrdersTab = 'active';
let currentPage = 'home';
let currentFilter = 'all';
let historyVisibleLimit = 20;
let lastNewOrdersCount = 0;
let availableOrdersCache = {};
let myOrdersCache = {};
let allOrdersCache = {};
let rxImageCache = {};
let activeListeners = [];
let supportWhatsapp = "01115699940";
let currentActionOrderId = null;
let adminMsgsCache = {};
let driverNotifListener = null;
let customerProfileCache = {};
let blacklistCache = {};
let ordersListenerReady = false;
let seenOrderIds = new Set();
let adminMsgsListenerReady = false;
let seenAdminMsgIds = new Set();
let pendingNotificationOrderId = '';
let driverRegListener = null;
let pendingDriverRegId = null;
let pendingDriverReg = null;
let driverRegSubmitting = false;
const DRIVER_PENDING_REG_KEY = 'driver_pending_registration_id';
const ALLOWED_DRIVER_ROLES = ['سائق توك توك ومشوار', 'مندوب عام', 'مندوب شحن'];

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
function escapeHtml(value){
    if(window.TeerNotifications?.config?.escapeHtml) return window.TeerNotifications.config.escapeHtml(value);
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}
function formatSafeRichText(value){
    const raw = String(value ?? '').replace(/<br\s*\/?>/gi, '\n');
    const escaped = raw
        .replace(/&(?!amp;|lt;|gt;|quot;|#39;|#x27;)/gi, '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
    return escaped.replaceAll('\n', '<br>');
}
function sanitizeTel(phone){
    const raw = String(phone ?? '').trim();
    const digits = raw.replace(/\D/g, '');
    return raw.startsWith('+') ? `+${digits}` : digits;
}
function safeImageSrc(src){
    if(typeof src !== 'string') return '';
    const trimmed = src.trim();
    if(!trimmed) return '';
    if(/^(https?:\/\/|\.\/|\/)/i.test(trimmed)) return trimmed;
    if(/^data:image\/(?:webp|png|jpeg|jpg|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return trimmed;
    return '';
}
function isAssignedToCurrentDriver(o){
    if(!driverData || !o) return false;
    return (o.driverKey === driverData.key) || Boolean(driverData.phone && o.driverPhone === driverData.phone);
}
function openOrderActionsFromEl(el){ if(el?.dataset?.orderId) openOrderActions(el.dataset.orderId); }
function openContentSheetFromEl(el){ if(el?.dataset?.orderId) openContentSheet(el.dataset.orderId); }
function acceptOrderFromEl(el){ if(el?.dataset?.orderId) acceptOrder(el.dataset.orderId); }
function finishOrderFromEl(el){ if(el?.dataset?.orderId) finishOrder(el.dataset.orderId); }
function finishOrderFromActionEl(el){ if(el?.dataset?.orderId) finishOrderFromAction(el.dataset.orderId); }
function openImageViewerFromEl(el){
    if(!el) return;
    const src = safeImageSrc(el.dataset.src || '');
    if(src) openImageViewer(src, el.dataset.label || '');
}
function openPrescriptionFromEl(el){
    if(el?.dataset?.orderId) void openPrescriptionImage(el.dataset.orderId);
}
function sanitizeFaIcon(icon){
    const value = String(icon || '').trim();
    return /^fa-[a-z0-9-]+$/i.test(value) ? value : 'fa-question-circle';
}
function persistSafeDriverData(data){
    if(!data || typeof data !== 'object') return;
    const { code: _omitCode, ...safe } = data;
    localStorage.setItem('driver_data', JSON.stringify(safe));
}
function forceDriverLogout(message){
    detachAllDriverListeners();
    driverData = null;
    window.driverData = null;
    availableOrdersCache = {};
    myOrdersCache = {};
    allOrdersCache = {};
    rxImageCache = {};
    localStorage.removeItem('driver_data');
    const app = $id('appSection');
    const login = $id('loginSection');
    if(app) app.style.display = 'none';
    if(login) login.style.display = 'flex';
    if(message) showToast(message, 'error');
}
function pickAreaFromEl(el){ if(el?.dataset?.area !== undefined) pickArea(el.dataset.area); }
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
        const savedPendingId = localStorage.getItem(DRIVER_PENDING_REG_KEY);
        $id('loginSection').style.display = 'flex';
        if(savedPendingId){
            watchDriverPendingRegistration(savedPendingId);
        }
        setTimeout(()=>{ if(sp) sp.style.display = 'none'; }, 600);
    }
}, 2200);

db.ref('areas').once('value').then(snap=>{
    cachedAreas = [];
    snap.forEach(c=>{
        const d = c.val();
        if(d && d.name && d.active !== false) cachedAreas.push(d.name);
    });
}).catch(()=>{});
db.ref('settings/support/whatsapp').once('value').then(s=>{
    const v = s.val();
    if(v) supportWhatsapp = v;
}).catch(()=>{});

function findMatchingDriverInSnapshot(snap, phone, code, area){
    let found = null;
    snap.forEach(c=>{
        const p = c.val();
        if(p && p.phone === phone && p.code === code){
            found = { ...p, area, key: c.key };
        }
    });
    return found;
}

function queryDriverCredentials(area, phone, code){
    return db.ref(`providers/${area}`).orderByChild('phone').equalTo(phone).once('value').then(snap=>{
        return findMatchingDriverInSnapshot(snap, phone, code, area);
    }).catch(()=>{
        return db.ref(`providers/${area}`).once('value').then(snap=>{
            return findMatchingDriverInSnapshot(snap, phone, code, area);
        });
    });
}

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
        return queryDriverCredentials(selectedArea, phone, code).then(found=>{
            if(found){
                driverData = found;
                persistSafeDriverData(driverData);
                startApp();
            } else {
                showToast('رقم الموبايل أو الكود غلط','error');
            }
        });
    }).catch(()=>{
        queryDriverCredentials(selectedArea, phone, code).then(found=>{
            if(found){
                driverData = found;
                persistSafeDriverData(driverData);
                startApp();
            } else {
                showToast('رقم الموبايل أو الكود غلط','error');
            }
        }).catch(()=>showToast('خطأ في الاتصال','error'));
    });
}

function registerListener(queryOrRef, event, handler){
    queryOrRef.on(event, handler);
    activeListeners.push({ ref: queryOrRef, event, handler });
    return handler;
}

function detachDriverRegListener(){
    if(driverRegListener && pendingDriverRegId){
        try{ db.ref('driver_registrations/' + pendingDriverRegId).off('value', driverRegListener); }catch(e){}
    }
    driverRegListener = null;
}

function detachAllDriverListeners(){
    while(activeListeners.length){
        const entry = activeListeners.pop();
        try{ entry.ref.off(entry.event, entry.handler); }catch(e){}
    }
    driverNotifListener = null;
    detachDriverRegListener();
}

function switchAuthMode(mode){
    const isRegister = mode === 'register';
    const loginForm = $id('driverLoginForm');
    const regForm = $id('driverRegisterForm');
    const waitBox = $id('driverWaitingBox');
    const tabs = $id('authModeTabs');
    const loginTab = $id('authTabLogin');
    const regTab = $id('authTabRegister');
    const title = $id('authCardTitle');
    const sub = $id('authCardSub');
    if(waitBox) waitBox.style.display = 'none';
    if(tabs) tabs.style.display = 'grid';
    if(loginForm) loginForm.style.display = isRegister ? 'none' : 'block';
    if(regForm) regForm.style.display = isRegister ? 'block' : 'none';
    if(loginTab){
        loginTab.classList?.toggle?.('active', !isRegister);
        loginTab.setAttribute?.('aria-selected', String(!isRegister));
    }
    if(regTab){
        regTab.classList?.toggle?.('active', isRegister);
        regTab.setAttribute?.('aria-selected', String(isRegister));
    }
    if(title) title.innerText = isRegister ? 'طلب انضمام سائق 🛵' : 'أهلاً يا كابتن 👋';
    if(sub) sub.innerText = isRegister ? 'سجل بياناتك وهنتواصل معاك بعد المراجعة' : 'سجل دخولك وابدأ شغلك';
}

function findExistingProviderByPhone(area, phone){
    const clean = String(phone || '').replace(/\D/g, '');
    return db.ref(`providers/${area}`).orderByChild('phone').equalTo(clean).once('value').then(snap=>{
        let found = null;
        snap.forEach(c=>{
            const p = c.val();
            if(p && String(p.phone || '').replace(/\D/g, '') === clean) found = { ...p, area, key: c.key };
        });
        return found;
    }).catch(()=>{
        return db.ref(`providers/${area}`).once('value').then(snap=>{
            let found = null;
            snap.forEach(c=>{
                const p = c.val();
                if(p && String(p.phone || '').replace(/\D/g, '') === clean) found = { ...p, area, key: c.key };
            });
            return found;
        });
    });
}

function findDriverRegistrationsByPhone(phone){
    const clean = String(phone || '').replace(/\D/g, '');
    return db.ref('driver_registrations').orderByChild('phone').equalTo(clean).once('value').then(snap=>{
        const list = [];
        snap.forEach(c=>{ const v = c.val(); if(v) list.push({ ...v, id: c.key }); });
        return list;
    }).catch(()=>{
        return db.ref('driver_registrations').once('value').then(snap=>{
            const list = [];
            snap.forEach(c=>{
                const v = c.val();
                if(v && String(v.phone || '').replace(/\D/g, '') === clean) list.push({ ...v, id: c.key });
            });
            return list;
        });
    });
}

function renderDriverWaitingBox(reg){
    const box = $id('driverWaitingBox');
    if(!box) return;
    if(!reg){
        box.innerHTML = `<div class="driver-wait-badge rejected"><i class="fas fa-info-circle"></i> الطلب غير موجود</div>
            <p style="font-size:12.5px;color:var(--text-muted);line-height:1.7">ممكن يكون تم حذف الطلب أو انتهت صلاحيته.</p>
            <button type="button" class="btn-main" onclick="backToDriverLogin()"><i class="fas fa-redo"></i> رجوع للتسجيل</button>`;
        return;
    }
    const status = reg.status || 'pending';
    const name = escapeHtml(reg.name || 'سائق');
    const phone = escapeHtml(reg.phone || '-');
    const area = escapeHtml(reg.area || '-');
    const role = escapeHtml(reg.role || 'سائق');
    if(status === 'approved'){
        const code = escapeHtml(reg.approvedCode || '');
        box.innerHTML = `<div class="driver-wait-badge approved"><i class="fas fa-check-circle"></i> 🎉 تمت الموافقة على طلبك!</div>
            <div class="driver-wait-info">
                <div><b>الاسم:</b> ${name}</div>
                <div><b>النوع:</b> ${role}</div>
                <div><b>المنطقة:</b> ${area}</div>
            </div>
            ${code ? `<div style="font-size:11.5px;color:var(--text-muted)">كود الدخول الخاص بك (احفظه):</div><div class="driver-wait-code">${code}</div>` : ''}
            <button type="button" class="btn-main" onclick="completeDriverApprovedLogin()"><i class="fas fa-sign-in-alt"></i> دخول للتطبيق الآن</button>
            <button type="button" class="btn-secondary-auth" onclick="backToDriverLogin()"><i class="fas fa-arrow-right"></i> شاشة تسجيل الدخول</button>`;
        return;
    }
    if(status === 'pending'){
        box.innerHTML = `<div class="driver-wait-badge"><i class="fas fa-hourglass-half"></i> طلبك قيد مراجعة الإدارة</div>
            <div class="driver-wait-info">
                <div><b>الاسم:</b> ${name}</div>
                <div><b>الموبايل:</b> ${phone}</div>
                <div><b>المنطقة:</b> ${area}</div>
                <div><b>نوع العمل:</b> ${role}</div>
            </div>
            <p style="font-size:11.5px;color:var(--text-muted);line-height:1.7">تم إرسال إشعار للإدارة. أول ما يوافقوا هيظهرلك كود الدخول وتدخل فوراً من هنا.</p>
            <button type="button" class="btn-secondary-auth danger" onclick="cancelDriverRegistration()"><i class="fas fa-times"></i> إلغاء الطلب</button>
            <button type="button" class="btn-secondary-auth" onclick="backToDriverLogin()"><i class="fas fa-arrow-right"></i> عندي كود دخول بالفعل</button>`;
        return;
    }
    const isBanned = status === 'banned';
    const isRejected = status === 'rejected';
    const label = isBanned ? '🚫 الرقم محظور' : isRejected ? '❌ تم رفض الطلب' : 'تم إلغاء الطلب';
    const reason = isRejected && reg.rejectReason ? `<div class="driver-wait-info"><b>السبب:</b> ${escapeHtml(reg.rejectReason)}</div>` : '';
    box.innerHTML = `<div class="driver-wait-badge rejected">${label}</div>
        ${reason}
        <button type="button" class="btn-main" onclick="backToDriverLogin()"><i class="fas fa-arrow-right"></i> رجوع</button>`;
}

function watchDriverPendingRegistration(regId){
    if(!regId) return;
    detachDriverRegListener();
    pendingDriverRegId = regId;
    const tabs = $id('authModeTabs');
    const loginForm = $id('driverLoginForm');
    const regForm = $id('driverRegisterForm');
    const waitBox = $id('driverWaitingBox');
    const title = $id('authCardTitle');
    const sub = $id('authCardSub');
    if(tabs) tabs.style.display = 'none';
    if(loginForm) loginForm.style.display = 'none';
    if(regForm) regForm.style.display = 'none';
    if(waitBox){
        waitBox.style.display = 'block';
        waitBox.innerHTML = '<div style="padding:18px;color:var(--text-muted)"><i class="fas fa-spinner fa-spin"></i> جاري متابعة حالة الطلب...</div>';
    }
    if(title) title.innerText = 'حالة طلب التسجيل';
    if(sub) sub.innerText = 'يتم التحديث تلقائياً';

    const ref = db.ref('driver_registrations/' + regId);
    driverRegListener = (snap)=>{
        const val = snap && typeof snap.val === 'function' ? snap.val() : null;
        pendingDriverReg = val ? { ...val, id: regId } : null;
        renderDriverWaitingBox(pendingDriverReg);
    };
    ref.on('value', driverRegListener);
}

async function submitDriverRegistration(){
    if(driverRegSubmitting) return;
    const name = ($id('regNameInput')?.value || '').trim();
    const rawPhone = ($id('regPhoneInput')?.value || '').trim();
    const clean = rawPhone.replace(/\D/g, '');
    const role = ($id('regRoleSelect')?.value || '').trim();

    if(name.length < 2) return showToast('اكتب اسمك الكامل','error');
    if(clean.length !== 11) return showToast('رقم الموبايل لازم 11 رقم','error');
    if(!selectedArea) return showToast('اختر منطقتك أولاً','error');
    if(!ALLOWED_DRIVER_ROLES.includes(role)) return showToast('اختر نوع العمل','error');

    const btn = $id('regSubmitBtn');
    driverRegSubmitting = true;
    if(btn){ btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري الإرسال...'; }

    try{
        const blackSnap = await db.ref('blacklist/' + clean).once('value');
        if(blackSnap.exists()){
            showToast('🚫 الرقم ده محظور من الإدارة','error');
            return;
        }
        const existingProvider = await findExistingProviderByPhone(selectedArea, clean);
        if(existingProvider){
            showToast('أنت مسجل بالفعل — سجّل دخولك الآن','info');
            switchAuthMode('login');
            if($id('phoneInput')) $id('phoneInput').value = clean;
            return;
        }
        const existingRegs = (await findDriverRegistrationsByPhone(clean))
            .filter(item => item.status === 'pending' || item.status === 'approved')
            .sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0));
        const approvedReg = existingRegs.find(item => item.status === 'approved');
        if(approvedReg){
            localStorage.setItem(DRIVER_PENDING_REG_KEY, approvedReg.id);
            watchDriverPendingRegistration(approvedReg.id);
            return;
        }
        const pendingReg = existingRegs.find(item => item.status === 'pending');
        if(pendingReg){
            localStorage.setItem(DRIVER_PENDING_REG_KEY, pendingReg.id);
            if(!pendingReg.adminPushSentAt){
                void window.TeerNotifications?.push?.notifyAdminForRegistration?.(pendingReg.id);
            }
            watchDriverPendingRegistration(pendingReg.id);
            showToast('عندك طلب قيد المراجعة بالفعل','info');
            return;
        }

        const request = {
            name,
            phone: clean,
            area: selectedArea,
            role,
            accountType: 'driver',
            status: 'pending',
            requestedAt: Date.now(),
            deviceInfo: String(navigator.userAgent || '').substring(0, 100)
        };
        const newRef = db.ref('driver_registrations').push();
        const newId = newRef.key;
        await newRef.set(request);
        localStorage.setItem(DRIVER_PENDING_REG_KEY, newId);
        void window.TeerNotifications?.push?.notifyAdminForRegistration?.(newId);
        watchDriverPendingRegistration(newId);
        showToast('✅ تم إرسال طلب التسجيل للإدارة','success');
    }catch(error){
        console.error('Driver registration failed:', error);
        showToast('تعذر إرسال الطلب، تأكد من الاتصال وحاول تاني','error');
    }finally{
        driverRegSubmitting = false;
        if(btn){ btn.disabled = false; btn.innerHTML = '<i class="fas fa-paper-plane"></i> إرسال طلب التسجيل'; }
    }
}

async function completeDriverApprovedLogin(){
    const reg = pendingDriverReg;
    if(!reg || !reg.area){
        backToDriverLogin();
        return;
    }
    try{
        let found = null;
        if(reg.driverKey){
            const snap = await db.ref(`providers/${reg.area}/${reg.driverKey}`).once('value');
            if(snap.exists()) found = { ...snap.val(), area: reg.area, key: reg.driverKey };
        }
        if(!found && reg.phone){
            found = await findExistingProviderByPhone(reg.area, reg.phone);
        }
        if(!found){
            showToast('الحساب غير جاهز بعد، تواصل مع الإدارة','error');
            return;
        }
        detachDriverRegListener();
        pendingDriverRegId = null;
        pendingDriverReg = null;
        localStorage.removeItem(DRIVER_PENDING_REG_KEY);
        driverData = found;
        persistSafeDriverData(driverData);
        startApp();
    }catch{
        showToast('خطأ في الاتصال، حاول تاني','error');
    }
}

function cancelDriverRegistration(){
    if(!pendingDriverRegId) return backToDriverLogin();
    const id = pendingDriverRegId;
    showConfirm('fa-times', 'إلغاء الطلب', 'متأكد من إلغاء طلب التسجيل؟', ()=>{
        db.ref('driver_registrations/' + id).update({ status: 'cancelled', cancelledAt: Date.now() })
            .then(()=>{
                showToast('تم إلغاء طلب التسجيل','info');
                backToDriverLogin();
            })
            .catch(()=> showToast('تعذر إلغاء الطلب','error'));
    });
}

function backToDriverLogin(){
    detachDriverRegListener();
    pendingDriverRegId = null;
    pendingDriverReg = null;
    localStorage.removeItem(DRIVER_PENDING_REG_KEY);
    switchAuthMode('login');
}

function startApp(){
    detachAllDriverListeners();
    availableOrdersCache = {};
    myOrdersCache = {};
    allOrdersCache = {};
    rxImageCache = {};
    historyVisibleLimit = 20;
    currentPage = 'home';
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
    window.driverData = driverData;
    window.getLatestNewOrdersCount = () => lastNewOrdersCount;
    window.openOrderFromNotification = openOrderFromNotification;
    window.onDriverFcmTokenUpdated = (token, updatedAt) => {
        if(!driverData || !token) return;
        driverData = { ...driverData, fcmToken: token, fcmTokenUpdatedAt: updatedAt || Date.now() };
        window.driverData = driverData;
        persistSafeDriverData(driverData);
    };
    if(window.TeerNotifications){
        TeerNotifications.ui.init();
        TeerNotifications.store.load(driverData.phone);
        pendingNotificationOrderId = TeerNotifications.push.readOrderIdFromLocation();
    }
    updateNotifStatus();
    renderFilterTabs();
    listenToOrders();
    listenToDriverUpdates();
    listenToDriverBlacklist();
    listenToAdminMessages();
    listenToDriverNotifications();
    initializeFirebaseMessaging()
        .then(messaging=>{
            if(!messaging) return undefined;
            if(TeerNotifications.push.isNative()){
                return TeerNotifications.push.refreshNativePermission().then(perm=>{
                    updateNotifStatus();
                    if(perm === 'granted') return updateDriverFcmToken(messaging);
                });
            }
            if(Notification.permission === 'granted') return updateDriverFcmToken(messaging);
        })
        .catch(error=>{
            console.error('Failed to initialize Firebase messaging:', error);
            showToast('تعذر تجهيز إشعارات الطلبات', 'error');
        });
}

function openNotificationsCenter(category){
    if(window.TeerNotifications){
        TeerNotifications.ui.openCenter(category || 'all');
    } else {
        requestNotifPermission();
    }
}

function openOrderFromNotification(orderId){
    const order = allOrdersCache[orderId];
    if(!order){
        switchPage('home');
        showToast('تم فتح قائمة الطلبات', 'info');
        return;
    }
    if(order.status === 'active' || order.status === 'completed' || order.status === 'archived'){
        switchPage('orders');
        switchOrdersTab(order.status === 'active' ? 'active' : 'history');
        openOrderActions(orderId);
        return;
    }
    switchPage('home');
    setFilter('all');
}

function registerAppServiceWorker(){
    return TeerNotifications.push.registerServiceWorker();
}

function initializeFirebaseMessaging(){
    return TeerNotifications.push.initializeMessaging();
}

async function updateDriverFcmToken(messaging){
    const { token, updatedAt } = await TeerNotifications.push.updateDriverToken(driverData, db, messaging);
    driverData = { ...driverData, fcmToken: token, fcmTokenUpdatedAt: updatedAt };
    window.driverData = driverData;
    persistSafeDriverData(driverData);
}

function listenToDriverUpdates(){
    if(!driverData || !driverData.area || !driverData.key) return;
    registerListener(db.ref(`providers/${driverData.area}/${driverData.key}`), 'value', snap=>{
        const fresh = snap.val();
        if(!fresh || fresh.active === false || fresh.isSuspended === true || fresh.blocked === true){
            forceDriverLogout('تم تعليق أو إيقاف حسابك من الإدارة');
            return;
        }
        driverData = { ...driverData, ...fresh, key: driverData.key, area: driverData.area };
        delete driverData.code;
        window.driverData = driverData;
        persistSafeDriverData(driverData);
        updateWallet();
    });
}

function listenToDriverBlacklist(){
    if(!driverData || !driverData.phone) return;
    const clean = String(driverData.phone).replace(/\D/g,'');
    if(!clean) return;
    registerListener(db.ref('blacklist/' + clean), 'value', snap=>{
        if(snap.exists()){
            forceDriverLogout('🚫 تم حظر هذا الحساب من الإدارة');
        }
    });
}

function listenToDriverNotifications(){
    if(!driverData || !driverData.phone) return;
    const clean = driverData.phone.replace(/\D/g,'');
    if(driverNotifListener){ db.ref('user_notifications/' + clean).off('value', driverNotifListener); }
    driverNotifListener = registerListener(db.ref('user_notifications/' + clean), 'value', snap=>{
        snap.forEach(c=>{
            const n = c.val();
            if(n && !n.read){
                if(window.TeerNotifications){
                    TeerNotifications.push.ingest({
                        id: `user-${c.key}`,
                        category: n.category || 'system',
                        orderId: n.orderId || '',
                        title: n.title || '🔔 إشعار جديد',
                        body: n.body || '',
                        time: n.time || n.createdAt || Date.now(),
                        read: false
                    }, { notifyPopup: true, notifySystemIfHidden: true, vibrate: true, sound: true });
                } else {
                    showToast(`📢 ${n.title}: ${n.body}`, 'warning');
                }
                db.ref(`user_notifications/${clean}/${c.key}/read`).set(true);
            }
        });
    });
}

function switchPage(page){
    currentPage = page;
    document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(n=>n.classList.remove('active'));
    const p = $id('page-'+page); if(p) p.classList.add('active');
    const n = $id('nav-'+page); if(n) n.classList.add('active');
    if(page === 'home' || page === 'orders') renderOrders();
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

function loadMoreHistoryOrders(){
    historyVisibleLimit += 20;
    renderOrders();
}

function syncOrdersFromCaches(){
    allOrdersCache = { ...availableOrdersCache, ...myOrdersCache };
    renderOrders();
    updateStats();
    updateWallet();
    checkNewOrdersAlert();
    if(pendingNotificationOrderId && allOrdersCache[pendingNotificationOrderId]){
        const orderIdToOpen = pendingNotificationOrderId;
        pendingNotificationOrderId = '';
        openOrderFromNotification(orderIdToOpen);
    }
    if(currentActionOrderId && allOrdersCache[currentActionOrderId]){
        updateOrderActionScreen(currentActionOrderId);
    }
}

function listenToOrders(){
    if(!driverData || !driverData.area || !driverData.key) return;
    const availableQuery = db.ref('orders').orderByChild('status').equalTo('ready_for_driver');
    registerListener(availableQuery, 'value', snap=>{
        const next = {};
        snap.forEach(c=>{
            const o = c.val();
            if(!o) return;
            const orderArea = o.customerArea || o.from;
            if(orderArea && orderArea !== driverData.area) return;
            if(!orderBelongsToDriver(o)) return;
            next[c.key] = o;
        });
        availableOrdersCache = next;
        syncOrdersFromCaches();
    });

    const myOrdersQuery = db.ref('orders').orderByChild('driverKey').equalTo(driverData.key);
    registerListener(myOrdersQuery, 'value', snap=>{
        const next = {};
        snap.forEach(c=>{
            const o = c.val();
            if(o) next[c.key] = o;
        });
        myOrdersCache = next;
        syncOrdersFromCaches();
    });
}

function getDriverType(){
    if(window.TeerNotifications?.config) return TeerNotifications.config.getDriverType(driverData);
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
    if(window.TeerNotifications?.config) return TeerNotifications.config.getOrderFilterType(o);
    if(!o) return 'other';
    const type = (o.type||'').trim();
    if(type.includes('مشوار') || type.includes('طرد') || o.orderType === 'trip') return 'trip';
    if(type.includes('ماركت') || o.isMarketOrder || o.orderType === 'market') return 'market';
    if(type.includes('صيدلية') || o.orderType === 'pharma') return 'pharma';
    if(type.includes('خضار') || o.orderType === 'grocery') return 'grocery';
    if(type.includes('شحنة') || o.isShipping || o.orderType === 'shipping') return 'shipping';
    if(type.includes('اطلب أي حاجة') || type.includes('مخصصة') || o.orderType === 'custom') return 'custom';
    return 'other';
}
function orderBelongsToDriver(o){
    if(window.TeerNotifications?.config) return TeerNotifications.config.orderBelongsToDriver(o, driverData);
    if(!o || !driverData) return false;
    const type = getDriverType();
    if(o.isShipping && type !== 'shipping') return false;
    if(!o.isShipping && type === 'shipping') return false;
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
function setFilter(filterId){ currentFilter = filterId; historyVisibleLimit = 20; renderOrders(); }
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
        const orderArea = o.customerArea || o.from;
        if(orderArea && orderArea !== area) return;
        if(!orderBelongsToDriver(o)) return;
        if(status === 'new' && o.status !== 'ready_for_driver') return;
        if(status === 'active' && (o.status !== 'active' || !isAssignedToCurrentDriver(o))) return;
        if(status === 'history'){
            if(!isAssignedToCurrentDriver(o)) return;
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
    if(buttons && o.status === 'active' && isAssignedToCurrentDriver(o)){
        const phone = o.customerPhone || o.phone || '';
        const safeTel = sanitizeTel(phone);
        const safeOrderId = escapeHtml(orderId);
        const isPharma = getOrderFilterType(o) === 'pharma';
        const hasPrice = o.pharmacyPrice && Number(o.pharmacyPrice) > 0;
        const canFinish = !isPharma || hasPrice;
        let buttonsHtml = safeTel ? `<a href="tel:${escapeHtml(safeTel)}" class="btn-action btn-call"><i class="fas fa-phone"></i> اتصال بالعميل</a>` : '';
        if(canFinish){
            buttonsHtml += `<button class="btn-action btn-finish" data-order-id="${safeOrderId}" onclick="finishOrderFromActionEl(this)"><i class="fas fa-check-double"></i> إنهاء الطلب</button>`;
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

    const safeOrderId = escapeHtml(orderId);
    const safeType = escapeHtml(type);
    const safeColor = escapeHtml(color);
    const safeIcon = escapeHtml(icon);
    const safePhone = escapeHtml(phone);
    const safeTel = sanitizeTel(phone);
    const safeCustName = escapeHtml(custName);
    const safeTimeStr = escapeHtml(timeStr);
    const safeAddress = escapeHtml(address);

    $id('orderActionTitle').innerText = type;
    $id('orderActionSub').innerHTML = `<i class="far fa-clock"></i> ${safeTimeStr} • ${safeCustName}`;
    const callBtn = $id('orderActionCallBtn');
    if(safeTel) callBtn.href = 'tel:' + safeTel;

    let statusBadge = '';
    if(o.status === 'active') statusBadge = `<span class="status-badge status-active"><i class="fas fa-motorcycle"></i> جاري التنفيذ</span>`;
    else if(o.status === 'completed') statusBadge = `<span class="status-badge status-done"><i class="fas fa-check-double"></i> تم التسليم</span>`;

    const profile = await getCustomerProfile(phone);
    let customerInfoHtml = '';
    if(profile && profile.customer && profile.customer.name){
        const c = profile.customer;
        const totalOrders = Number(c.totalOrders) || 0;
        const totalSpent = Number(c.totalSpent) || 0;
        const points = Number(profile.points) || 0;
        let badge = '';
        if(totalOrders >= 20) badge = '<span class="cic-badge cic-badge-vip">⭐ VIP</span>';
        else if(totalOrders >= 5) badge = '<span class="cic-badge cic-badge-frequent">🔥 عميل دائم</span>';
        else badge = '<span class="cic-badge cic-badge-new">🆕 جديد</span>';
        customerInfoHtml = `
            <div class="customer-info-card">
                <div class="cic-title"><i class="fas fa-user-check"></i> بيانات العميل ${badge}</div>
                <div class="cic-row"><span>📛 الاسم:</span><b>${escapeHtml(c.name || custName)}</b></div>
                <div class="cic-row"><span>📍 المنطقة:</span><b>${escapeHtml(c.area || '-')}</b></div>
                ${c.address ? `<div class="cic-row"><span>🏠 العنوان:</span><b>${escapeHtml(c.address)}</b></div>` : ''}
                <div class="cic-row"><span>📦 إجمالي طلباته:</span><b>${totalOrders}</b></div>
                ${totalSpent > 0 ? `<div class="cic-row"><span>💰 إجمالي مشترياته:</span><b>${totalSpent} ج</b></div>` : ''}
                <div class="cic-row"><span>⭐ نقاطه:</span><b>${points}</b></div>
            </div>
        `;
    }

    let bodyHtml = `
        <div style="background:rgba(30,41,59,.7);border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:12px;margin-bottom:10px">
            <div style="display:flex;align-items:center;gap:12px">
                <div style="width:48px;height:48px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:22px;color:#fff;background:${safeColor}"><i class="fas ${safeIcon}"></i></div>
                <div style="flex:1">
                    <div style="font-size:15px;font-weight:900;color:#fff;margin-bottom:3px">${safeType}</div>
                    <div style="font-size:11.5px;color:var(--text-muted)"><i class="far fa-clock"></i> ${safeTimeStr}</div>
                    ${statusBadge}
                </div>
            </div>
        </div>
        ${customerInfoHtml}
        <div style="background:rgba(30,41,59,.7);border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:12px;margin-bottom:10px">
            <div style="font-size:12.5px;font-weight:900;color:#a78bfa;margin-bottom:10px"><i class="fas fa-user"></i> معلومات العميل</div>
            <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.06)">
                <div style="width:34px;height:34px;border-radius:10px;background:rgba(139,92,246,.15);border:1px solid rgba(139,92,246,.3);display:flex;align-items:center;justify-content:center;font-size:13px;color:#c4b5fd"><i class="fas fa-user"></i></div>
                <div style="flex:1"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;margin-bottom:3px">العميل</div><div style="font-size:13px;font-weight:900;color:#fff">${safeCustName}</div></div>
            </div>
            <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.06)">
                <div style="width:34px;height:34px;border-radius:10px;background:rgba(139,92,246,.15);border:1px solid rgba(139,92,246,.3);display:flex;align-items:center;justify-content:center;font-size:13px;color:#c4b5fd"><i class="fas fa-phone"></i></div>
                <div style="flex:1"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;margin-bottom:3px">رقم الموبايل</div><div style="font-size:14px;font-weight:900;color:#22d3ee;direction:ltr;font-family:monospace">${safePhone || '-'}</div></div>
                ${safeTel ? `<a href="tel:${escapeHtml(safeTel)}" style="width:34px;height:34px;border-radius:10px;background:rgba(37,211,102,.15);border:1px solid rgba(37,211,102,.4);display:flex;align-items:center;justify-content:center;color:#25D366;font-size:13px;text-decoration:none"><i class="fas fa-phone"></i></a>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:10px;padding:10px 0">
                <div style="width:34px;height:34px;border-radius:10px;background:rgba(139,92,246,.15);border:1px solid rgba(139,92,246,.3);display:flex;align-items:center;justify-content:center;font-size:13px;color:#c4b5fd"><i class="fas fa-map-marker-alt"></i></div>
                <div style="flex:1"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;margin-bottom:3px">العنوان</div><div style="font-size:13px;font-weight:900;color:#fff">${safeAddress}</div></div>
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
    bodyHtml += `<button class="btn-action" style="background:linear-gradient(135deg,#f59e0b,#d97706);box-shadow:0 12px 25px rgba(245,158,11,.4)" data-order-id="${safeOrderId}" onclick="openContentSheetFromEl(this)"><i class="fas ${contentBtnIcon}"></i> ${contentBtnText}</button>`;

    $id('orderActionBody').innerHTML = bodyHtml;
    updatePharmacyBox(orderId, o);

    const buttons = $id('orderActionButtons');
    let buttonsHtml = '';
    if(o.status === 'active' && isAssignedToCurrentDriver(o)){
        const isPharma = filterType === 'pharma';
        const hasPrice = pharmacyPrice > 0;
        const canFinish = !isPharma || hasPrice;
        buttonsHtml = safeTel ? `<a href="tel:${escapeHtml(safeTel)}" class="btn-action btn-call"><i class="fas fa-phone"></i> اتصال بالعميل</a>` : '';
        if(canFinish){
            buttonsHtml += `<button class="btn-action btn-finish" data-order-id="${safeOrderId}" onclick="finishOrderFromActionEl(this)"><i class="fas fa-check-double"></i> إنهاء الطلب</button>`;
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
async function openPrescriptionImage(orderId){
    const o = allOrdersCache[orderId];
    if(!o || (!orderBelongsToDriver(o) && !isAssignedToCurrentDriver(o))) return;
    if(o.rxImage){
        const safeRx = safeImageSrc(o.rxImage);
        if(safeRx){
            openImageViewer(safeRx, 'روشتة الصيدلية');
            return;
        }
    }
    if(rxImageCache[orderId]){
        openImageViewer(rxImageCache[orderId], 'روشتة الصيدلية');
        return;
    }
    const rxPath = (typeof o.rxImageRef === 'string' && o.rxImageRef.trim()) ? o.rxImageRef.trim() : `order_rx_images/${orderId}`;
    showToast('جاري تحميل صورة الروشتة...', 'info');
    try{
        const snap = await db.ref(rxPath).once('value');
        const val = snap.val();
        const rawSrc = typeof val === 'string' ? val : (val?.data || val?.url || '');
        const safeRx = safeImageSrc(rawSrc);
        if(!safeRx){
            showToast('تعذر العثور على صورة الروشتة', 'error');
            return;
        }
        rxImageCache[orderId] = safeRx;
        openImageViewer(safeRx, 'روشتة الصيدلية');
    }catch(e){
        console.warn('Prescription fetch failed:', e);
        showToast('تعذر تحميل صورة الروشتة، حاول تاني', 'error');
    }
}
function openContentSheet(orderId){
    const o = allOrdersCache[orderId]; if(!o) return;
    const filterType = getOrderFilterType(o);
    if(filterType === 'pharma' && o.hasRx){
        closeContentSheet();
        setTimeout(()=>{ void openPrescriptionImage(orderId); }, 180);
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
                const safeImg = safeImageSrc(item?.image || '');
                const safeItemName = escapeHtml(item?.name || '');
                const itemQty = Number(item?.qty) || 0;
                const itemPrice = Number(item?.price) || 0;
                const itemImg = safeImg ? `<img src="${escapeHtml(safeImg)}" alt="${safeItemName}" data-src="${escapeHtml(safeImg)}" data-label="${safeItemName}" onclick="openImageViewerFromEl(this)" style="width:100%;height:100%;object-fit:cover">` : `<i class="fas fa-image" style="font-size:20px;color:rgba(139,92,246,.4)"></i>`;
                const itemTotal = (itemPrice * itemQty).toFixed(0);
                bodyHtml += `<div style="background:rgba(10,15,28,.6);border:1px solid rgba(255,255,255,.08);border-radius:11px;padding:9px;display:flex;align-items:center;gap:10px">
                    <div style="width:52px;height:52px;border-radius:10px;overflow:hidden;flex-shrink:0;background:rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center;border:1px solid rgba(139,92,246,.25)">${itemImg}</div>
                    <div style="flex:1;min-width:0">
                        <div style="font-size:12.5px;font-weight:900;color:#fff;margin-bottom:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${safeItemName}</div>
                        <div style="font-size:10.5px;color:var(--text-muted)">الكمية: <b style="color:#22d3ee">${itemQty}</b> • السعر: <b style="color:#22d3ee">${itemPrice} ج</b></div>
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
        if(o.details) bodyHtml = `<div style="font-size:13px;color:#e2e8f0;line-height:1.7;font-weight:600;white-space:pre-wrap">${formatSafeRichText(o.details)}</div>`;
        else bodyHtml = '<div class="empty-state"><i class="fas fa-list"></i><p>لا توجد تفاصيل</p></div>';
        if(o.notes){
            bodyHtml += `<div style="margin-top:14px;padding-top:14px;border-top:1px solid rgba(255,255,255,.1)"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;margin-bottom:6px">📝 ملاحظات العميل</div><div style="font-size:12.5px;color:#e2e8f0;line-height:1.7">${formatSafeRichText(o.notes)}</div></div>`;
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
    adminMsgsListenerReady = false;
    seenAdminMsgIds = new Set();
    registerListener(db.ref(`admin_messages/${driverData.area}`), 'value', snap=>{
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
            const isFresh = !seenAdminMsgIds.has(c.key);
            seenAdminMsgIds.add(c.key);
            if(window.TeerNotifications){
                TeerNotifications.push.ingest({
                    id: `admin-${c.key}`,
                    category: 'admin',
                    title: m.title || '📢 رسالة من الإدارة',
                    body: m.text || m.body || '',
                    area: driverData.area,
                    time: m.time || m.createdAt || now,
                    read: !adminMsgsListenerReady && TeerNotifications.store.has(`admin-${c.key}`) ? true : false
                }, {
                    notifyPopup: adminMsgsListenerReady && isFresh,
                    notifySystemIfHidden: adminMsgsListenerReady && isFresh,
                    vibrate: adminMsgsListenerReady && isFresh,
                    sound: adminMsgsListenerReady && isFresh
                });
            }
            if(adminMsgsListenerReady && isFresh) hasNew = true;
        });
        adminMsgsListenerReady = true;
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
    if(newContainer && currentPage === 'home'){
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
    if(activeContainer && currentPage === 'orders' && activeOrdersTab === 'active'){
        activeContainer.innerHTML = activeOrders.length>0 ? activeOrders.map(o=>renderActiveOrderCard(o)).join('') : '<div class="empty-state" style="padding:40px 20px"><i class="fas fa-motorcycle"></i><p>لا توجد طلبات جارية</p></div>';
    }
    const historyContainer = $id('historyOrdersContainer');
    if(historyContainer && currentPage === 'orders' && activeOrdersTab === 'history'){
        if(historyOrders.length>0){
            const visibleHistory = historyOrders.slice(0, historyVisibleLimit);
            const remaining = historyOrders.length - visibleHistory.length;
            const moreBtn = remaining > 0
                ? `<button type="button" class="btn-action" style="margin:12px 0;background:rgba(139,92,246,.15);color:#c4b5fd;border:1px solid rgba(139,92,246,.35)" onclick="loadMoreHistoryOrders()"><i class="fas fa-chevron-down"></i> عرض المزيد (متبقي ${remaining})</button>`
                : '';
            historyContainer.innerHTML = visibleHistory.map(o=>renderHistoryOrderCard(o)).join('') + moreBtn;
        } else {
            historyContainer.innerHTML = '<div class="empty-state" style="padding:40px 20px"><i class="fas fa-archive"></i><p>لا يوجد أرشيف بعد</p></div>';
        }
    }
    const cnt = $id('newOrdersCount');
    if(cnt) cnt.innerText = newOrders.length;
    const badge = $id('badgeHome');
    if(badge){ if(newOrders.length>0){ badge.innerText = newOrders.length; badge.classList.remove('hidden'); } else { badge.classList.add('hidden'); } }
    if(window.TeerNotifications?.ui){
        TeerNotifications.ui.updateBellBadge(newOrders.length);
    } else {
        const notifBadge = $id('notifBadge');
        if(notifBadge){ if(newOrders.length>0){ notifBadge.innerText = newOrders.length; notifBadge.classList.remove('hidden'); } else { notifBadge.classList.add('hidden'); } }
        const notifBtn = $id('notifBtn');
        if(notifBtn){ if(newOrders.length>0) notifBtn.classList.add('has-new'); else notifBtn.classList.remove('has-new'); }
    }
}

function buildImagesPreviewHtml(o){
    let images = [];
    let lazyRxBtn = '';
    if(o.hasRx && o.rxImage){
        const safeRx = safeImageSrc(o.rxImage);
        if(safeRx) images.push({src:safeRx, label:'الروشتة'});
    } else if(o.hasRx && !o.rxImage){
        lazyRxBtn = `<button type="button" class="order-rx-lazy-btn" data-order-id="${escapeHtml(o.id)}" onclick="event.stopPropagation();openPrescriptionFromEl(this)"><i class="fas fa-file-prescription"></i> عرض الروشتة</button>`;
    }
    if(o.items && o.items.length>0){
        o.items.forEach(item=>{
            const safeItemImg = safeImageSrc(item?.image || '');
            if(safeItemImg) images.push({src:safeItemImg, label:item?.name || ''});
        });
    }
    if(images.length === 0 && !lazyRxBtn) return '';
    const maxShow = 3;
    let html = '<div class="order-images-preview">';
    html += lazyRxBtn;
    images.slice(0, maxShow).forEach(img=>{
        const safeSrc = escapeHtml(img.src);
        const safeLabel = escapeHtml(img.label);
        html += `<div class="order-preview-img" data-src="${safeSrc}" data-label="${safeLabel}" onclick="event.stopPropagation();openImageViewerFromEl(this)"><img src="${safeSrc}" alt="${safeLabel}"></div>`;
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
        detailsHtml = `<div class="order-detail-row"><i class="fas fa-flag-checkered"></i><span>الوجهة: <b>${escapeHtml(o.to||'غير محدد')}</b></span></div><div class="order-detail-row"><i class="fas fa-map-marker-alt"></i><span>من: <b>${escapeHtml(o.from||o.customerArea||'غير محدد')}</b></span></div>`;
    } else if(filterType === 'shipping'){
        detailsHtml = `<div class="order-detail-row"><i class="fas fa-flag-checkered"></i><span>إلى: <b>${escapeHtml(o.toAddr||o.to||'-')}</b></span></div><div class="order-detail-row"><i class="fas fa-home"></i><span>من: <b>${escapeHtml(o.fromAddr||o.from||'-')}</b></span></div><div class="order-detail-row"><i class="fas fa-box"></i><span>المحتويات: <b>${formatSafeRichText(o.details||'-')}</b></span></div>`;
    } else {
        detailsHtml = `<div class="order-detail-row"><i class="fas fa-list"></i><span>تفاصيل: <b>${formatSafeRichText(o.details||'-')}</b></span></div><div class="order-detail-row"><i class="fas fa-map-marker-alt"></i><span>عنوان: <b>${escapeHtml(o.to||'-')}</b></span></div>`;
    }
    const imagesHtml = buildImagesPreviewHtml(o);
    return `<div class="order-card new-order" style="--oc:${escapeHtml(color)}">
        <div class="order-top">
            <div class="order-type-block">
                <div class="order-icon" style="background:${escapeHtml(color)}"><i class="fas ${escapeHtml(icon)}"></i></div>
                <div class="order-info"><div class="order-type-name">${escapeHtml(type)}</div><div class="order-time-small"><i class="far fa-clock"></i> ${escapeHtml(timeStr)}</div></div>
            </div>
            <div class="order-price-big">${getCardPrice(o)}${getOfferBadge(o)}</div>
        </div>
        ${detailsHtml}
        <div class="order-detail-row"><i class="fas fa-user"></i><span>العميل: <b>${escapeHtml(custName)}</b></span></div>
        ${imagesHtml}
        <button class="btn-action btn-accept" data-order-id="${escapeHtml(o.id)}" onclick="acceptOrderFromEl(this)"><i class="fas fa-check-circle"></i> اقبل الطلب</button>
    </div>`;
}
function renderActiveOrderCard(o){
    const type = o.type || 'طلب';
    const color = getOrderColor(type);
    const icon = getOrderIcon(type);
    const timeStr = o.orderTimeString || formatTime(o.time);
    const phone = o.customerPhone || o.phone || '';
    const safeTel = sanitizeTel(phone);
    const safeOrderId = escapeHtml(o.id);
    const custName = o.customerName || o.name || 'عميل';
    const filterType = getOrderFilterType(o);
    let detailsHtml = '';
    if(filterType === 'trip') detailsHtml = `<div class="order-detail-row"><i class="fas fa-flag-checkered"></i><span>الوجهة: <b>${escapeHtml(o.to||'غير محدد')}</b></span></div>`;
    else detailsHtml = `<div class="order-detail-row"><i class="fas fa-map-marker-alt"></i><span>عنوان: <b>${escapeHtml(o.to||'-')}</b></span></div>`;
    const imagesHtml = buildImagesPreviewHtml(o);
    const isPharma = filterType === 'pharma';
    const hasPrice = o.pharmacyPrice && Number(o.pharmacyPrice) > 0;
    let waitingBadge = '';
    if(isPharma && !hasPrice) waitingBadge = `<div style="background:rgba(245,158,11,.2);border:1px dashed rgba(245,158,11,.5);border-radius:10px;padding:8px 12px;margin-top:10px;font-size:11px;color:#fbbf24;font-weight:800;text-align:center"><i class="fas fa-hourglass-half"></i> في انتظار سعر الصيدلية</div>`;
    else if(isPharma && hasPrice) waitingBadge = `<div style="background:rgba(16,185,129,.15);border:1px solid rgba(16,185,129,.4);border-radius:10px;padding:8px 12px;margin-top:10px;font-size:11px;color:#34d399;font-weight:800;text-align:center"><i class="fas fa-check-circle"></i> سعر الصيدلية: ${Number(o.pharmacyPrice).toFixed(0)} ج</div>`;
    return `<div class="order-card" style="--oc:${escapeHtml(color)}" data-order-id="${safeOrderId}" onclick="openOrderActionsFromEl(this)">
        <div class="order-top">
            <div class="order-type-block">
                <div class="order-icon" style="background:${escapeHtml(color)}"><i class="fas ${escapeHtml(icon)}"></i></div>
                <div class="order-info"><div class="order-type-name">${escapeHtml(type)}</div><div class="order-time-small"><i class="far fa-clock"></i> ${escapeHtml(timeStr)}</div></div>
            </div>
            <span class="status-badge status-active"><i class="fas fa-motorcycle"></i> جارية</span>
        </div>
        ${detailsHtml}
        <div class="order-detail-row"><i class="fas fa-user"></i><span>العميل: <b>${escapeHtml(custName)}</b> • ${escapeHtml(phone)}</span></div>
        <div class="order-detail-row"><i class="fas fa-money-bill-wave"></i><span>السعر: <b style="color:var(--success)">${getDisplayPrice(o)}</b></span></div>
        ${getOfferBadge(o)}
        ${imagesHtml}
        ${waitingBadge}
        <div class="order-tap-hint"><i class="fas fa-hand-pointer"></i> اضغط لعرض التفاصيل</div>
        <div class="order-actions">
            ${safeTel ? `<a href="tel:${escapeHtml(safeTel)}" class="btn-action btn-call" onclick="event.stopPropagation()"><i class="fas fa-phone"></i> اتصال بالعميل</a>` : ''}
            <button class="btn-action btn-finish" data-order-id="${safeOrderId}" onclick="event.stopPropagation();finishOrderFromEl(this)"><i class="fas fa-check-double"></i> إنهاء الطلب</button>
        </div>
    </div>`;
}
function renderHistoryOrderCard(o){
    const type = o.type || 'طلب';
    const color = getOrderColor(type);
    const icon = getOrderIcon(type);
    const timeStr = o.orderTimeString || formatTime(o.time);
    const custName = o.customerName || o.name || 'عميل';
    return `<div class="order-card" style="--oc:${escapeHtml(color)}" data-order-id="${escapeHtml(o.id)}" onclick="openOrderActionsFromEl(this)">
        <div class="order-top">
            <div class="order-type-block">
                <div class="order-icon" style="background:${escapeHtml(color)}"><i class="fas ${escapeHtml(icon)}"></i></div>
                <div class="order-info"><div class="order-type-name">${escapeHtml(type)}</div><div class="order-time-small"><i class="far fa-clock"></i> ${escapeHtml(timeStr)}</div></div>
            </div>
            <span class="status-badge status-done"><i class="fas fa-check"></i> مكتملة</span>
        </div>
        <div class="order-detail-row"><i class="fas fa-user"></i><span>العميل: <b>${escapeHtml(custName)}</b></span></div>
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

    showConfirm('fa-check-circle','قبول الطلب','هل أنت متأكد من قبول الطلب؟', async ()=>{
        if(hasReachedMaxOrders()){ showToast('وصلت للحد الأقصى!','error'); return; }
        try{
            const ref = db.ref('orders/' + id);
            await ref.once('value');
            const result = await ref.transaction((current)=>{
                if(!current || current.status !== 'ready_for_driver' || current.driverKey) return undefined;
                const now = Date.now();
                return {
                    ...current,
                    status: 'active',
                    areaStatus: null,
                    driverStatus: `${driverData.key}:active`,
                    ...(current.isShipping ? { shipStatus: 'accepted' } : {}),
                    driverKey: driverData.key,
                    driverName: driverData.name,
                    driverPhone: driverData.phone,
                    driverRole: driverData.role,
                    acceptedAt: now,
                    driverAcceptedAt: now
                };
            }, undefined, false);
            if(!result.committed){
                const latest = result.snapshot ? result.snapshot.val() : null;
                if(latest?.status === 'active') showToast('⚠️ تم قبول هذا الطلب بواسطة سائق آخر','warning');
                else if(latest?.status === 'cancelled') showToast('⚠️ تم إلغاء هذا الطلب من العميل','warning');
                else showToast('تعذر قبول الطلب — تم تحديث حالته','error');
                return;
            }
            showSuccess('تم القبول! ✅','الطلب اتنقل لطلباتك الجارية.');
            void window.TeerNotifications?.push?.notifyCustomerForOrder?.(id, 'accepted');
        }catch(e){
            console.error('Accept order failed:', e);
            showToast('خطأ في قبول الطلب','error');
        }
    });
}
function finishOrder(id){
    const o = allOrdersCache[id]; if(!o) return;
    const filterType = getOrderFilterType(o);
    const isPharma = filterType === 'pharma';
    const hasPrice = o.pharmacyPrice && Number(o.pharmacyPrice) > 0;
    if(isPharma && !hasPrice){ showToast('⏳ لازم تستنى سعر الصيدلية الأول','error'); return; }
    showConfirm('fa-check-double','إنهاء الطلب','هل وصلت للعميل وسلّمت الطلب؟', async ()=>{
        try{
            const ref = db.ref('orders/' + id);
            await ref.once('value');
            const result = await ref.transaction((current)=>{
                if(!current || current.status !== 'active' || !isAssignedToCurrentDriver(current)) return undefined;
                if(getOrderFilterType(current) === 'pharma' && !(Number(current.pharmacyPrice) > 0)) return undefined;
                return {
                    ...current,
                    status: 'completed',
                    driverStatus: `${driverData.key}:completed`,
                    ...(current.isShipping ? { shipStatus: 'delivered' } : {}),
                    completedAt: Date.now()
                };
            }, undefined, false);
            if(!result.committed){
                showToast('تعذر إنهاء الطلب — راجع حالته الحالية','error');
                return;
            }
            showSuccess('تم التسليم! 🎉','الطلب اتمم واتضاف لمحفظتك.');
            void window.TeerNotifications?.push?.notifyCustomerForOrder?.(id, 'completed');
        }catch(e){
            console.error('Finish order failed:', e);
            showToast('خطأ في إنهاء الطلب','error');
        }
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
    const settled = driverData && driverData.settledDebt !== undefined
        ? (Number(driverData.settledDebt) || 0)
        : await getSettledDebtFromFirebase();
    const debt = Math.max(0, commission - settled);
    const w1 = $id('walletMiniValue'); if(w1) w1.innerText = Math.round(earnedToday);
    const w2 = $id('walletBigValue'); if(w2) w2.innerText = Math.round(earnedToday);
    const w3 = $id('walletOrdersCount'); if(w3) w3.innerText = ordersCount;
    const w4 = $id('walletDebt'); if(w4) w4.innerText = Math.round(debt) + ' ج';
}
function checkNewOrdersAlert(){
    const eligibleNew = Object.keys(allOrdersCache)
        .map(id => ({ id, ...allOrdersCache[id] }))
        .filter(o => {
            if(!o || !driverData || o.status !== 'ready_for_driver') return false;
            const orderArea = o.customerArea || o.from;
            if(orderArea && orderArea !== driverData.area) return false;
            return orderBelongsToDriver(o);
        })
        .sort((a, b) => (b.time || 0) - (a.time || 0));

    if(!ordersListenerReady){
        eligibleNew.forEach(o => {
            seenOrderIds.add(o.id);
            if(window.TeerNotifications){
                const orderType = getOrderFilterType(o);
                const meta = TeerNotifications.config.getCategoryMeta('orders', orderType);
                const pickup = String(o.from || o.fromAddr || o.customerArea || '').trim();
                const dropoff = String(o.to || o.toAddr || '').trim();
                if(!TeerNotifications.store.has(`order-${o.id}`)){
                    TeerNotifications.push.ingest({
                        id: `order-${o.id}`,
                        category: 'orders',
                        orderType,
                        orderId: o.id,
                        title: meta.title,
                        body: pickup && dropoff ? `📍 الاستلام: ${pickup} ← 🎯 التوصيل: ${dropoff}` : (o.details || pickup || dropoff || 'طلب جديد متاح الآن'),
                        pickup,
                        dropoff,
                        area: o.customerArea || driverData.area || '',
                        time: o.time || Date.now(),
                        read: false
                    }, { notifyPopup: false, notifySystemIfHidden: false, vibrate: false, sound: false });
                }
            }
        });
        ordersListenerReady = true;
        lastNewOrdersCount = eligibleNew.length;
        if(window.TeerNotifications?.ui) TeerNotifications.ui.updateBellBadge(getOrdersByStatus('new').length);
        return;
    }

    const arrived = eligibleNew.filter(o => !seenOrderIds.has(o.id));
    arrived.forEach(o => {
        seenOrderIds.add(o.id);
        if(window.TeerNotifications){
            const orderType = getOrderFilterType(o);
            const meta = TeerNotifications.config.getCategoryMeta('orders', orderType);
            const pickup = String(o.from || o.fromAddr || o.customerArea || '').trim();
            const dropoff = String(o.to || o.toAddr || '').trim();
            TeerNotifications.push.ingest({
                id: `order-${o.id}`,
                category: 'orders',
                orderType,
                orderId: o.id,
                title: meta.title,
                body: pickup && dropoff ? `📍 الاستلام: ${pickup} ← 🎯 التوصيل: ${dropoff}` : (o.details || pickup || dropoff || 'طلب جديد متاح الآن'),
                pickup,
                dropoff,
                area: o.customerArea || driverData.area || '',
                time: o.time || Date.now(),
                read: false
            }, { notifyPopup: true, notifySystemIfHidden: true, vibrate: true, sound: true });
        } else {
            if(navigator.vibrate) navigator.vibrate([200,100,200]);
            showToast(`🔔 عندك طلب جديد!`,'success');
        }
    });
    lastNewOrdersCount = eligibleNew.length;
}

function openAreaPicker(){
    const list = $id('areasListContainer'); if(!list) return;
    if(cachedAreas.length === 0) list.innerHTML = '<div class="empty-state" style="padding:30px 20px"><i class="fas fa-map"></i><p>لا توجد مناطق متاحة</p></div>';
    else {
        let html = '';
        cachedAreas.forEach(a=>{
            const isSel = (a === selectedArea);
            const safeArea = escapeHtml(a);
            html += `<div class="area-item ${isSel?'selected':''}" data-area="${safeArea}" onclick="pickAreaFromEl(this)"><div class="area-item-icon"><i class="fas fa-map-marker-alt"></i></div><div class="area-item-name">${safeArea}</div>${isSel?'<i class="fas fa-check-circle area-item-check"></i>':''}</div>`;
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
    const regBtn = $id('regAreaTriggerBtn'), regLabel = $id('regAreaTriggerLabel');
    if(regLabel) regLabel.innerText = '📍 ' + area;
    if(regBtn) regBtn.classList.add('filled');
    closeAreaPicker();
}

let confirmCb = null;
function showConfirm(icon, title, msg, cb){
    const i = $id('confirmIcon');
    if(i) i.innerHTML = `<i class="fas ${sanitizeFaIcon(icon)}"></i>`;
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
    const pushApi = window.TeerNotifications?.push;
    const isNative = Boolean(pushApi && pushApi.isNative && pushApi.isNative());
    if(!isNative && !('Notification' in window)){ showToast('المتصفح مش بيدعم الإشعارات','error'); return; }
    if(!driverData || !driverData.area || !driverData.key){ showToast('سجّل الدخول أولاً لتفعيل إشعارات الطلبات','error'); return; }
    try{
        if(isNative){
            const perm = await pushApi.requestNativePermission();
            updateNotifStatus();
            if(window.TeerNotifications?.ui) TeerNotifications.ui.renderCenter();
            if(perm !== 'granted'){
                showToast('لازم توافق على الإشعارات','error');
                return;
            }
            showToast('✅ تم تفعيل إشعارات الطلبات','success');
            return;
        }
        const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if(perm !== 'granted'){
            showToast('لازم توافق على الإشعارات','error');
            updateNotifStatus();
            if(window.TeerNotifications?.ui) TeerNotifications.ui.renderCenter();
            return;
        }
        const messaging = await initializeFirebaseMessaging();
        if(!messaging){ showToast('الإشعارات غير مدعومة في هذا المتصفح','error'); return; }
        await updateDriverFcmToken(messaging);
        showToast('✅ تم تفعيل إشعارات الطلبات','success');
        updateNotifStatus();
        if(window.TeerNotifications?.ui) TeerNotifications.ui.renderCenter();
    }catch(error){
        console.error('Failed to enable push notifications:', error);
        showToast('تعذر تفعيل إشعارات الطلبات. تحقق من الاتصال وحاول مجدداً', 'error');
    }
}
function updateNotifStatus(){
    const pushApi = window.TeerNotifications?.push;
    const perm = pushApi?.getPermissionStatus ? pushApi.getPermissionStatus() : (('Notification' in window) ? Notification.permission : 'unsupported');
    if(perm === 'unsupported' && !pushApi?.isNative?.()) return;
    const label = perm === 'granted'
        ? 'مفعّلة ✅'
        : perm === 'denied'
            ? 'مرفوضة من الإعدادات'
            : 'غير مفعّلة';
    if($id('profileNotifStatus')) $id('profileNotifStatus').innerText = label;
}

if ('serviceWorker' in navigator && window.TeerNotifications?.push) {
    registerAppServiceWorker().catch(error=>console.error('Failed to register service worker:', error));
}
function openWhatsappSupport(){
    const num = supportWhatsapp.replace(/\D/g,'');
    const finalNum = num.startsWith('0') ? '2'+num : num;
    window.open('https://wa.me/'+finalNum+'?text='+encodeURIComponent('السلام عليكم، محتاج مساعدة في تطبيق سائق TEER 🙏'), '_blank', 'noopener,noreferrer');
}
function logout(){
    showConfirm('fa-sign-out-alt','تسجيل الخروج','هل أنت متأكد إنك عايز تخرج من حسابك؟',()=>{
        const clearToken = window.TeerNotifications?.push
            ? TeerNotifications.push.clearDriverToken(driverData, db)
            : Promise.resolve();
        clearToken
            .catch(error=>{
                console.error('Failed to remove the signed-out driver FCM token:', error);
                showToast('تعذر حذف ربط الإشعارات من الحساب', 'error');
            })
            .then(()=>{
                detachAllDriverListeners();
                localStorage.removeItem('driver_data');
                location.reload();
            });
    });
}
document.addEventListener('visibilitychange', ()=>{
    if(!document.hidden){
        renderOrders(); updateStats(); updateWallet();
        if(window.TeerNotifications?.push?.isNative?.()){
            TeerNotifications.push.refreshNativePermission().then((perm)=>{
                updateNotifStatus();
                if(perm === 'granted' && driverData && !driverData.fcmToken){
                    initializeFirebaseMessaging()
                        .then((messaging)=>{ if(messaging) return updateDriverFcmToken(messaging); })
                        .catch(()=>{});
                }
            }).catch(()=>{});
            return;
        }
        if('serviceWorker' in navigator && window.TeerNotifications?.push){
            registerAppServiceWorker().then((reg)=>{ if(reg) reg.update(); }).catch(()=>{});
            if(driverData && 'Notification' in window && Notification.permission === 'granted' && !driverData.fcmToken){
                initializeFirebaseMessaging()
                    .then((messaging)=>{ if(messaging) return updateDriverFcmToken(messaging); })
                    .catch(()=>{});
            }
        }
    }
});
