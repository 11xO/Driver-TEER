const MAX_LOCATION_LENGTH = 180;
const INVALID_KEY_PATTERN = /[.#$[\]/]/;
const VALID_ORDER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DELEGATE_ORDER_TYPES = new Set(['market', 'pharma', 'grocery', 'custom']);

function location(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_LOCATION_LENGTH) : '';
}

export function cleanPhone(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\D/g, '') : '';
}

export function isValidOrderId(value) {
  return typeof value === 'string' && VALID_ORDER_ID_PATTERN.test(value);
}

export function isValidDatabaseKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || INVALID_KEY_PATTERN.test(trimmed)) return false;
  return [...trimmed].every((char) => {
    const code = char.charCodeAt(0);
    return code >= 32 && code !== 127;
  });
}

export function getDriverType(driver) {
  const role = typeof driver?.role === 'string' ? driver.role : '';
  if (role.includes('توك') || role.includes('مشوار')) return 'tuktuk';
  if (role.includes('شحن')) return 'shipping';
  return 'delegate';
}

export function getDriverTypeForOrder(order) {
  const filter = getOrderFilterType(order);
  if (filter === 'trip') return 'tuktuk';
  if (filter === 'shipping' || order?.isShipping) return 'shipping';
  return 'delegate';
}

export async function buildDriverTopicName(area, driverType) {
  const normalizedArea = String(area || '').trim().toLowerCase();
  const safeType = driverType === 'tuktuk' || driverType === 'shipping' ? driverType : 'delegate';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalizedArea));
  const hex16 = [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `teer_${hex16}_${safeType}`;
}

export function getOrderFilterType(order) {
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

export function orderBelongsToDriver(order, driver) {
  if (!order || !driver || typeof order !== 'object' || typeof driver !== 'object') return false;
  const driverType = getDriverType(driver);
  if (order.isShipping && driverType !== 'shipping') return false;
  if (!order.isShipping && driverType === 'shipping') return false;
  const filter = getOrderFilterType(order);
  if (driverType === 'tuktuk') return filter === 'trip';
  if (driverType === 'shipping') return filter === 'shipping';
  return DELEGATE_ORDER_TYPES.has(filter);
}

const ORDER_NOTIFICATION_TITLES = Object.freeze({
  trip: '🛵 طلب مشوار جديد في منطقتك!',
  market: '🛒 طلب ماركت جديد في منطقتك!',
  pharma: '💊 طلب صيدلية جديد في منطقتك!',
  grocery: '🥕 طلب خضار جديد في منطقتك!',
  shipping: '🚚 شحنة جديدة في منطقتك!',
  custom: '✨ طلب خاص جديد في منطقتك!',
  other: '🔔 طلب جديد في منطقتك!',
});

export function buildOrderNotification(order) {
  if (!order || typeof order !== 'object') return null;
  const area = typeof order.customerArea === 'string' ? order.customerArea.trim() : '';
  const pickup = location(order.from || order.fromAddr);
  const dropoff = location(order.to || order.toAddr);
  if (!isValidDatabaseKey(area) || !pickup || !dropoff) return null;

  const orderType = getOrderFilterType(order);
  const title = ORDER_NOTIFICATION_TITLES[orderType] || ORDER_NOTIFICATION_TITLES.other;

  return {
    area,
    category: 'orders',
    orderType,
    title,
    body: `📍 الاستلام: ${pickup} ← 🎯 التوصيل: ${dropoff}`,
    pickup,
    dropoff,
  };
}

export function isDriverEligible(driver, blacklist = {}) {
  if (!driver || typeof driver !== 'object') return false;
  if (driver.active === false || driver.isSuspended === true || driver.blocked === true) return false;
  const phone = cleanPhone(driver.phone);
  if (phone && blacklist && blacklist[phone] !== null && blacklist[phone] !== undefined) return false;
  return true;
}

export function collectEligibleDriverTargets(providers, order, blacklist = {}) {
  if (!providers || typeof providers !== 'object' || !order || typeof order !== 'object') return [];
  const targetsByToken = new Map();

  for (const [key, driver] of Object.entries(providers)) {
    if (!isDriverEligible(driver, blacklist)) continue;
    if (!orderBelongsToDriver(order, driver)) continue;

    const token = typeof driver.fcmToken === 'string' ? driver.fcmToken.trim() : '';
    if (!token) continue;

    const existing = targetsByToken.get(token);
    if (existing) existing.keys.push(key);
    else targetsByToken.set(token, { token, keys: [key] });
  }

  return [...targetsByToken.values()];
}

export function collectDriverTopicState(providers, order, blacklist = {}, expectedTopic = '') {
  const eligibleTargets = [];
  const topicSubscribedTargets = [];
  const unsubscribedTargets = [];
  const ineligibleSubscribedDrivers = [];

  if (!providers || typeof providers !== 'object' || !order || typeof order !== 'object') {
    return { eligibleTargets, topicSubscribedTargets, unsubscribedTargets, ineligibleSubscribedDrivers };
  }

  const targetsByToken = new Map();
  for (const [key, driver] of Object.entries(providers)) {
    if (!driver || typeof driver !== 'object') continue;
    const token = typeof driver.fcmToken === 'string' ? driver.fcmToken.trim() : '';
    const eligible = isDriverEligible(driver, blacklist) && orderBelongsToDriver(order, driver);
    const matchesTopic = Boolean(expectedTopic && driver.fcmTopic === expectedTopic);

    if (!eligible) {
      if (matchesTopic) {
        ineligibleSubscribedDrivers.push({ key, token, topic: driver.fcmTopic });
      }
      continue;
    }

    if (!token) continue;
    const existing = targetsByToken.get(token);
    if (existing) {
      existing.keys.push(key);
      if (matchesTopic) existing.topicSubscribed = true;
    } else {
      targetsByToken.set(token, { token, keys: [key], topicSubscribed: matchesTopic });
    }
  }

  for (const target of targetsByToken.values()) {
    eligibleTargets.push({ token: target.token, keys: target.keys });
    if (target.topicSubscribed) topicSubscribedTargets.push({ token: target.token, keys: target.keys });
    else unsubscribedTargets.push({ token: target.token, keys: target.keys });
  }

  return { eligibleTargets, topicSubscribedTargets, unsubscribedTargets, ineligibleSubscribedDrivers };
}

export function buildFcmV1Message({ token, topic, orderId, notification, driverUrls }) {
  const tag = `order-${orderId}`;
  const orderType = notification.orderType || 'other';
  const category = notification.category || 'orders';
  const badgeUrl = driverUrls.badge || driverUrls.icon;
  const imageUrl = driverUrls.image || driverUrls.icon;
  const targetUrl = new URL(`#orders?orderId=${encodeURIComponent(String(orderId))}`, driverUrls.link).href;

  return {
    message: {
      ...(topic ? { topic } : { token }),
      notification: {
        title: notification.title,
        body: notification.body,
        image: imageUrl,
      },
      data: {
        title: notification.title,
        body: notification.body,
        url: targetUrl,
        orderId: String(orderId),
        tag,
        area: notification.area,
        category,
        orderType,
        icon: driverUrls.icon,
        badge: badgeUrl,
        image: imageUrl,
        pickup: notification.pickup || '',
        dropoff: notification.dropoff || '',
      },
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '3600',
        },
        notification: {
          title: notification.title,
          body: notification.body,
          icon: driverUrls.icon,
          badge: badgeUrl,
          image: imageUrl,
          dir: 'rtl',
          lang: 'ar',
          tag,
          renotify: true,
          requireInteraction: true,
          vibrate: [200, 100, 200],
          actions: [
            { action: 'open', title: 'عرض الطلب' },
            { action: 'dismiss', title: 'إغلاق' },
          ],
        },
        fcm_options: {
          link: targetUrl,
        },
      },
      android: {
        priority: 'high',
        ttl: '3600s',
        notification: {
          title: notification.title,
          body: notification.body,
          image: imageUrl,
          tag,
          channel_id: 'teer_orders',
          default_sound: true,
          default_vibrate_timings: true,
        },
      },
    },
  };
}

export function buildCustomerOrderNotification(order, event) {
  if (!order || typeof order !== 'object') return null;
  if (event !== 'accepted' && event !== 'completed') return null;
  const phone = cleanPhone(order.customerPhone || order.phone);
  if (!phone || !isValidDatabaseKey(phone)) return null;

  const isShipping = Boolean(order.isShipping || order.orderType === 'shipping');
  const routeHash = isShipping ? '#shipping' : '#orders';
  const driverName = typeof order.driverName === 'string' ? order.driverName.trim().slice(0, 60) : '';
  const typeLabel = typeof order.type === 'string' && order.type.trim() ? order.type.trim().slice(0, 40) : 'طلبك';

  if (event === 'accepted') {
    return {
      phone,
      event,
      routeHash,
      title: isShipping ? '🚚 المندوب قبل شحنتك!' : '🛵 الكابتن قبل طلبك وفي الطريق!',
      body: driverName
        ? `${driverName} قبل ${typeLabel} وبيتحرك نحوك الآن.`
        : `تم قبول ${typeLabel} وجاري التنفيذ الآن.`,
    };
  }

  return {
    phone,
    event,
    routeHash,
    title: isShipping ? '📦 تم تسليم شحنتك بنجاح!' : '✅ تم تسليم طلبك بنجاح!',
    body: `شكراً لاستخدامك TEER! تم إنهاء ${typeLabel}.`,
  };
}

export function buildCustomerFcmV1Message({ token, orderId, notification, customerUrls }) {
  const tag = `customer-order-${orderId}-${notification.event}`;
  const targetUrl = new URL(notification.routeHash || '#orders', customerUrls.link).href;
  return {
    message: {
      token,
      notification: {
        title: notification.title,
        body: notification.body,
      },
      data: {
        title: notification.title,
        body: notification.body,
        url: targetUrl,
        orderId: String(orderId),
        event: notification.event,
        tag,
        icon: customerUrls.icon,
        badge: customerUrls.icon,
      },
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '3600',
        },
        notification: {
          title: notification.title,
          body: notification.body,
          icon: customerUrls.icon,
          badge: customerUrls.icon,
          dir: 'rtl',
          lang: 'ar',
          tag,
          renotify: true,
          requireInteraction: true,
          vibrate: [200, 100, 200],
        },
        fcm_options: {
          link: targetUrl,
        },
      },
      android: {
        priority: 'high',
        ttl: '3600s',
        notification: {
          title: notification.title,
          body: notification.body,
          tag,
          channel_id: 'teer_orders',
          default_sound: true,
          default_vibrate_timings: true,
        },
      },
    },
  };
}

export function buildAdminRegistrationNotification(registration, kind = 'customer') {
  if (!registration || typeof registration !== 'object') return null;
  if (kind !== 'customer' && kind !== 'driver') return null;
  const phone = cleanPhone(registration.phone);
  if (!phone || !isValidDatabaseKey(phone)) return null;

  const rawName = typeof registration.name === 'string' ? registration.name.replace(/\s+/g, ' ').trim() : '';
  const name = (rawName || 'مستخدم جديد').slice(0, 80);
  const rawArea = typeof registration.area === 'string' ? registration.area.replace(/\s+/g, ' ').trim() : '';
  const area = (rawArea || 'غير محدد').slice(0, 80);
  const rawRole = typeof registration.role === 'string' ? registration.role.replace(/\s+/g, ' ').trim() : '';
  const role = kind === 'driver' ? (rawRole || 'سائق').slice(0, 60) : '';

  if (kind === 'driver') {
    return {
      kind: 'driver',
      title: '🛵 طلب تسجيل سائق جديد في TEER!',
      body: `👤 ${name} (${role}) • 📱 ${phone} • 📍 ${area}`,
      name,
      phone,
      area,
      role,
    };
  }

  return {
    kind: 'customer',
    title: '👤 طلب تسجيل عميل جديد في TEER!',
    body: `الاسم: ${name} • 📱 ${phone} • 📍 ${area}`,
    name,
    phone,
    area,
    role: '',
  };
}

export function collectAdminPushTargets(adminTokens) {
  if (!adminTokens || typeof adminTokens !== 'object') return [];
  const targetsByToken = new Map();

  for (const [key, entry] of Object.entries(adminTokens)) {
    if (!entry) continue;
    if (typeof entry === 'object' && entry.enabled === false) continue;
    const token = typeof entry === 'string'
      ? entry.trim()
      : (typeof entry.token === 'string' ? entry.token.trim() : '');
    if (!token) continue;

    const existing = targetsByToken.get(token);
    if (existing) existing.keys.push(key);
    else targetsByToken.set(token, { token, keys: [key] });
  }

  return [...targetsByToken.values()];
}

export function buildAdminRegistrationFcmV1Message({ token, registrationId, notification, adminUrls }) {
  const tag = `admin-reg-${notification.kind}-${registrationId}`;
  const targetUrl = new URL(
    `#registrations?type=${encodeURIComponent(notification.kind)}&id=${encodeURIComponent(String(registrationId))}`,
    adminUrls.link,
  ).href;

  return {
    message: {
      token,
      notification: {
        title: notification.title,
        body: notification.body,
      },
      data: {
        title: notification.title,
        body: notification.body,
        url: targetUrl,
        registrationId: String(registrationId),
        kind: notification.kind,
        tag,
        name: notification.name || '',
        phone: notification.phone || '',
        area: notification.area || '',
        role: notification.role || '',
        icon: adminUrls.icon,
        badge: adminUrls.badge || adminUrls.icon,
      },
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '3600',
        },
        notification: {
          title: notification.title,
          body: notification.body,
          icon: adminUrls.icon,
          badge: adminUrls.badge || adminUrls.icon,
          dir: 'rtl',
          lang: 'ar',
          tag,
          renotify: true,
          requireInteraction: true,
          vibrate: [250, 100, 250],
          actions: [
            { action: 'open', title: 'مراجعة الطلب' },
            { action: 'dismiss', title: 'إغلاق' },
          ],
        },
        fcm_options: {
          link: targetUrl,
        },
      },
      android: {
        priority: 'high',
        ttl: '3600s',
        notification: {
          title: notification.title,
          body: notification.body,
          tag,
          channel_id: 'teer_admin_registrations',
          default_sound: true,
          default_vibrate_timings: true,
        },
      },
    },
  };
}

const VALID_NOTIF_TYPES = new Set(['info', 'success', 'warning', 'error']);

export function buildCustomCustomerNotification(record) {
  if (!record || typeof record !== 'object') return null;
  const title = typeof record.title === 'string' ? record.title.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  const body = typeof record.body === 'string' ? record.body.trim().slice(0, 600) : '';
  if (!title || !body) return null;
  const rawType = typeof record.type === 'string' ? record.type.trim().toLowerCase() : 'info';
  const notifType = VALID_NOTIF_TYPES.has(rawType) ? rawType : 'info';
  return { title, body, notifType };
}

export function collectCustomerPushTargets(customers, { targetType = 'all', area = '', targetPhones = null, blacklist = {} } = {}) {
  if (!customers || typeof customers !== 'object') return [];
  const normalizedArea = typeof area === 'string' ? area.trim() : '';
  const hasExplicitPhones = Boolean(targetPhones && typeof targetPhones === 'object');
  const targetsByToken = new Map();

  for (const [key, customer] of Object.entries(customers)) {
    if (!customer || typeof customer !== 'object') continue;
    const phone = cleanPhone(customer.phone || key);
    if (!phone || !isValidDatabaseKey(phone)) continue;
    if (customer.isSuspended === true) continue;
    if (blacklist && blacklist[phone] !== null && blacklist[phone] !== undefined) continue;
    if (hasExplicitPhones) {
      if (!targetPhones[phone]) continue;
    } else if (targetType === 'area') {
      const custArea = typeof customer.area === 'string' ? customer.area.trim() : '';
      if (!normalizedArea || custArea !== normalizedArea) continue;
    }
    const token = typeof customer.fcmToken === 'string' ? customer.fcmToken.trim() : '';
    if (!token) continue;

    const existing = targetsByToken.get(token);
    if (existing) existing.phones.push(phone);
    else targetsByToken.set(token, { token, phones: [phone] });
  }

  return [...targetsByToken.values()].sort((a, b) => a.token.localeCompare(b.token));
}

export function buildAdminToCustomerFcmV1Message({ token, notificationId, notification, customerUrls }) {
  const tag = `customer-admin-${notificationId}`;
  const targetUrl = new URL('#home', customerUrls.link).href;
  return {
    message: {
      token,
      notification: {
        title: notification.title,
        body: notification.body,
      },
      data: {
        title: notification.title,
        body: notification.body,
        url: targetUrl,
        notificationId: String(notificationId),
        event: 'admin_notification',
        notifType: notification.notifType || 'info',
        tag,
        icon: customerUrls.icon,
        badge: customerUrls.icon,
      },
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '3600',
        },
        notification: {
          title: notification.title,
          body: notification.body,
          icon: customerUrls.icon,
          badge: customerUrls.icon,
          dir: 'rtl',
          lang: 'ar',
          tag,
          renotify: true,
          requireInteraction: true,
          vibrate: [200, 100, 200],
        },
        fcm_options: {
          link: targetUrl,
        },
      },
      android: {
        priority: 'high',
        ttl: '3600s',
        notification: {
          title: notification.title,
          body: notification.body,
          tag,
          channel_id: 'teer_orders',
          default_sound: true,
          default_vibrate_timings: true,
        },
      },
    },
  };
}
