import {
  buildAdminRegistrationFcmV1Message,
  buildAdminRegistrationNotification,
  buildAdminToCustomerFcmV1Message,
  buildCustomCustomerNotification,
  buildCustomerFcmV1Message,
  buildCustomerOrderNotification,
  buildDriverTopicName,
  buildFcmV1Message,
  buildOrderNotification,
  cleanPhone,
  collectAdminPushTargets,
  collectCustomerPushTargets,
  collectDriverTopicState,
  getDriverType,
  getDriverTypeForOrder,
  isDriverEligible,
  isValidDatabaseKey,
  isValidOrderId,
} from './notifications.js';
import {
  batchClearStaleAdminTokens,
  batchClearStaleCustomerTokens,
  batchClearStaleProviderTokens,
  getAccessToken,
  parseServiceAccount,
  patchRtdb,
  readRtdb,
  sendFcmV1,
  subscribeTokenToTopic,
  unsubscribeTokenFromTopic,
} from './fcm.js';

const DEFAULT_DATABASE_URL = 'https://family-4ff2a-default-rtdb.firebaseio.com';
const DEFAULT_DRIVER_APP_ORIGIN = 'https://11xo.github.io/Driver-TEER/';
const DEFAULT_CUSTOMER_APP_ORIGIN = 'https://11xo.github.io/TEER/';
const DEFAULT_ADMIN_APP_ORIGIN = 'https://11xo.github.io/Registrations/';
const DEFAULT_ALLOWED_ORIGINS = 'https://11xo.github.io,https://localhost,https://family-4ff2a.web.app,https://family-4ff2a.firebaseapp.com,https://teer-driver-4ff2a.web.app,https://teer-driver-4ff2a.firebaseapp.com';
const MAX_ORDER_AGE_MS = 10 * 60 * 1000;
const MAX_REGISTRATION_AGE_MS = 15 * 60 * 1000;
const MAX_CONCURRENCY = 15;
const MAX_EXTERNAL_SUBREQUESTS = 46;
const RESERVED_FINAL_PATCH_SUBREQUESTS = 2;
const RECENT_ORDER_TTL_MS = 5 * 60 * 1000;
const BLACKLIST_CACHE_TTL_MS = 30 * 1000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

const recentlyNotified = new Map();
const rateLimitBuckets = new Map();
let cachedBlacklist = null;

function clientIpFrom(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
}

function checkRateLimit(bucketKey, limit, windowMs, now) {
  let entry = rateLimitBuckets.get(bucketKey);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    rateLimitBuckets.set(bucketKey, entry);
  }
  entry.count += 1;
  if (entry.count > limit) {
    return { limited: true, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { limited: false, retryAfterSeconds: 0 };
}

function pruneRecent(now) {
  for (const [orderId, expiresAt] of recentlyNotified) {
    if (expiresAt <= now) recentlyNotified.delete(orderId);
  }
}

async function readBlacklistCached(databaseUrl, accessToken, { fetchImpl, nowMs, useCache }) {
  const now = nowMs();
  if (useCache && cachedBlacklist && cachedBlacklist.expiresAt > now) {
    return { data: cachedBlacklist.data, usedSubrequest: false };
  }
  const data = await readRtdb(databaseUrl, ['blacklist'], accessToken, fetchImpl);
  if (useCache) {
    cachedBlacklist = { data: data || {}, expiresAt: now + BLACKLIST_CACHE_TTL_MS };
  }
  return { data: data || {}, usedSubrequest: true };
}

function allowedOrigins(env) {
  return new Set(
    String(env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

function corsHeaders(origin, allowed) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    Vary: 'Origin',
  };
  if (origin && allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'POST, GET, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function jsonResponse(payload, status, origin, allowed, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders(origin, allowed), ...extraHeaders },
  });
}

function driverAppUrls(env) {
  let base;
  try { base = new URL(env.DRIVER_APP_ORIGIN || DEFAULT_DRIVER_APP_ORIGIN); }
  catch { throw new Error('DRIVER_APP_ORIGIN must be a valid HTTPS URL.'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('DRIVER_APP_ORIGIN must be a valid HTTPS base URL.');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return {
    icon: new URL('icon-192.png', base).href,
    badge: new URL('badge-96.png', base).href,
    image: new URL('notification-image.png', base).href,
    link: base.href,
  };
}

function customerAppUrls(env) {
  let base;
  try { base = new URL(env.CUSTOMER_APP_ORIGIN || DEFAULT_CUSTOMER_APP_ORIGIN); }
  catch { throw new Error('CUSTOMER_APP_ORIGIN must be a valid HTTPS URL.'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('CUSTOMER_APP_ORIGIN must be a valid HTTPS base URL.');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return {
    icon: new URL('icons/logo-192.webp', base).href,
    link: base.href,
  };
}

function adminAppUrls(env) {
  let base;
  try { base = new URL(env.ADMIN_APP_ORIGIN || DEFAULT_ADMIN_APP_ORIGIN); }
  catch { throw new Error('ADMIN_APP_ORIGIN must be a valid HTTPS URL.'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('ADMIN_APP_ORIGIN must be a valid HTTPS base URL.');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return {
    icon: new URL('logo.webp', base).href,
    badge: new URL('logo.webp', base).href,
    link: base.href,
  };
}

function databaseUrlFor(env) {
  const raw = env.FIREBASE_DATABASE_URL || DEFAULT_DATABASE_URL;
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('FIREBASE_DATABASE_URL must be a valid HTTPS URL.');
  }
  return parsed.href.replace(/\/+$/, '');
}

async function readJsonPayload(request) {
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) return null;
  const text = await request.text();
  if (text.length > 4096) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function clearStaleCustomerTokenIfUnchanged(databaseUrl, phone, staleToken, accessToken, fetchImpl) {
  const current = await readRtdb(databaseUrl, ['customers', phone, 'fcmToken'], accessToken, fetchImpl).catch(() => null);
  if (current === staleToken) {
    await patchRtdb(databaseUrl, ['customers', phone], { fcmToken: null, fcmTokenUpdatedAt: null }, accessToken, fetchImpl).catch(() => {});
  }
}

async function handleSyncDriverTopic(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache, enforceRateLimit }) {
  if (!origin || !allowed.has(origin)) {
    return jsonResponse({ error: 'INVALID_ORIGIN' }, 403, origin, allowed);
  }
  const payload = await readJsonPayload(request);
  const area = typeof payload?.area === 'string' ? payload.area.trim() : '';
  const driverKey = typeof payload?.driverKey === 'string' ? payload.driverKey.trim() : '';
  const action = payload?.action === 'unsubscribe' ? 'unsubscribe' : payload?.action === 'subscribe' ? 'subscribe' : '';
  const explicitToken = typeof payload?.token === 'string' ? payload.token.trim() : '';
  if (!isValidDatabaseKey(area) || !isValidDatabaseKey(driverKey) || !action) {
    return jsonResponse({ error: 'INVALID_REQUEST' }, 400, origin, allowed);
  }
  if (enforceRateLimit) {
    const rl = checkRateLimit(`topic:${clientIpFrom(request)}:${driverKey}`, 15, RATE_LIMIT_WINDOW_MS, nowMs());
    if (rl.limited) {
      return jsonResponse({ error: 'RATE_LIMITED', retryAfterSeconds: rl.retryAfterSeconds }, 429, origin, allowed, { 'Retry-After': String(rl.retryAfterSeconds) });
    }
  }
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return jsonResponse({ error: 'PUSH_NOT_CONFIGURED' }, 503, origin, allowed);
  }

  let serviceAccount;
  let databaseUrl;
  try {
    serviceAccount = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    databaseUrl = databaseUrlFor(env);
  } catch (error) {
    return jsonResponse({ error: 'SERVER_CONFIG_ERROR', message: error.message }, 500, origin, allowed);
  }

  const now = nowMs();
  const accessToken = await getAccessToken(serviceAccount, { fetchImpl, nowMs, useCache: useTokenCache });
  const [driver, blacklistResult] = await Promise.all([
    readRtdb(databaseUrl, ['providers', area, driverKey], accessToken, fetchImpl),
    readBlacklistCached(databaseUrl, accessToken, { fetchImpl, nowMs, useCache: useTokenCache }),
  ]);

  const driverToken = typeof driver?.fcmToken === 'string' ? driver.fcmToken.trim() : '';
  const activeToken = explicitToken || driverToken;
  const expectedTopic = await buildDriverTopicName(area, getDriverType(driver));

  if (action === 'unsubscribe' || !driver || !isDriverEligible(driver, blacklistResult.data)) {
    const topicToRemove = (typeof driver?.fcmTopic === 'string' && driver.fcmTopic) || expectedTopic;
    if (activeToken && topicToRemove) {
      await unsubscribeTokenFromTopic({
        projectId: serviceAccount.projectId,
        accessToken,
        token: activeToken,
        topic: topicToRemove,
        fetchImpl,
      }).catch(() => {});
    }
    if (driver?.fcmTopic) {
      await patchRtdb(databaseUrl, ['providers', area, driverKey], {
        fcmTopic: null,
        fcmTopicSyncedAt: null,
      }, accessToken, fetchImpl).catch(() => {});
    }
    return jsonResponse({
      status: 'unsubscribed',
      topic: topicToRemove,
      eligible: Boolean(driver && isDriverEligible(driver, blacklistResult.data)),
    }, 200, origin, allowed);
  }

  if (!driverToken) {
    return jsonResponse({ status: 'no_token', topic: expectedTopic }, 200, origin, allowed);
  }

  if (driver.fcmTopic && driver.fcmTopic !== expectedTopic) {
    await unsubscribeTokenFromTopic({
      projectId: serviceAccount.projectId,
      accessToken,
      token: driverToken,
      topic: driver.fcmTopic,
      fetchImpl,
    }).catch(() => {});
  }

  const subResult = await subscribeTokenToTopic({
    projectId: serviceAccount.projectId,
    accessToken,
    token: driverToken,
    topic: expectedTopic,
    fetchImpl,
  });

  if (subResult.ok) {
    await patchRtdb(databaseUrl, ['providers', area, driverKey], {
      fcmTopic: expectedTopic,
      fcmTopicSyncedAt: now,
    }, accessToken, fetchImpl).catch(() => {});
    return jsonResponse({ status: 'subscribed', topic: expectedTopic }, 200, origin, allowed);
  }

  if (subResult.invalidToken) {
    await batchClearStaleProviderTokens(databaseUrl, area, [driverKey], accessToken, fetchImpl).catch(() => {});
    return jsonResponse({ status: 'invalid_token', removedStaleToken: true }, 200, origin, allowed);
  }

  return jsonResponse({ status: 'failed', code: subResult.code }, 200, origin, allowed);
}

async function handleNotifyCustomer(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache, enforceRateLimit }) {
  if (!origin || !allowed.has(origin)) {
    return jsonResponse({ error: 'INVALID_ORIGIN' }, 403, origin, allowed);
  }
  if (enforceRateLimit) {
    const rl = checkRateLimit(`cust:${clientIpFrom(request)}`, 30, RATE_LIMIT_WINDOW_MS, nowMs());
    if (rl.limited) {
      return jsonResponse({ error: 'RATE_LIMITED', retryAfterSeconds: rl.retryAfterSeconds }, 429, origin, allowed, { 'Retry-After': String(rl.retryAfterSeconds) });
    }
  }
  const payload = await readJsonPayload(request);
  const orderId = isValidOrderId(payload?.orderId) ? payload.orderId : null;
  const event = payload?.event === 'accepted' || payload?.event === 'completed' ? payload.event : null;
  if (!orderId || !event) {
    return jsonResponse({ error: 'INVALID_REQUEST' }, 400, origin, allowed);
  }
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return jsonResponse({ error: 'PUSH_NOT_CONFIGURED' }, 503, origin, allowed);
  }

  const now = nowMs();
  pruneRecent(now);
  const dedupeKey = `customer:${orderId}:${event}`;
  if (recentlyNotified.has(dedupeKey)) {
    return jsonResponse({ status: 'already_notified', orderId, event }, 200, origin, allowed);
  }

  let serviceAccount;
  let databaseUrl;
  let customerUrls;
  try {
    serviceAccount = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    databaseUrl = databaseUrlFor(env);
    customerUrls = customerAppUrls(env);
  } catch (error) {
    return jsonResponse({ error: 'SERVER_CONFIG_ERROR', message: error.message }, 500, origin, allowed);
  }

  const accessToken = await getAccessToken(serviceAccount, { fetchImpl, nowMs, useCache: useTokenCache });
  const order = await readRtdb(databaseUrl, ['orders', orderId], accessToken, fetchImpl);
  const expectedStatus = event === 'accepted' ? 'active' : 'completed';
  const sentField = event === 'accepted' ? 'customerAcceptedPushSentAt' : 'customerCompletedPushSentAt';
  if (!order || order.status !== expectedStatus) {
    return jsonResponse({ status: 'skipped', reason: 'order_not_ready' }, 200, origin, allowed);
  }
  if (order[sentField]) {
    recentlyNotified.set(dedupeKey, now + RECENT_ORDER_TTL_MS);
    return jsonResponse({ status: 'already_notified', orderId, event }, 200, origin, allowed);
  }

  const notification = buildCustomerOrderNotification(order, event);
  if (!notification) {
    return jsonResponse({ status: 'skipped', reason: 'incomplete_order' }, 200, origin, allowed);
  }

  const rawToken = await readRtdb(databaseUrl, ['customers', notification.phone, 'fcmToken'], accessToken, fetchImpl);
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token) {
    return jsonResponse({ status: 'no_token', orderId, event }, 200, origin, allowed);
  }

  const message = buildCustomerFcmV1Message({
    token,
    orderId,
    notification,
    customerUrls,
  });
  const result = await sendFcmV1({
    projectId: serviceAccount.projectId,
    accessToken,
    message,
    fetchImpl,
  });

  if (result.ok) {
    recentlyNotified.set(dedupeKey, now + RECENT_ORDER_TTL_MS);
    await patchRtdb(databaseUrl, ['orders', orderId], { [sentField]: now }, accessToken, fetchImpl).catch(() => {});
    return jsonResponse({
      status: 'sent',
      orderId,
      event,
      successCount: 1,
      failureCount: 0,
    }, 200, origin, allowed);
  }

  if (result.invalidToken) {
    await clearStaleCustomerTokenIfUnchanged(databaseUrl, notification.phone, token, accessToken, fetchImpl);
    return jsonResponse({
      status: 'invalid_token',
      orderId,
      event,
      removedStaleToken: true,
    }, 200, origin, allowed);
  }

  return jsonResponse({
    status: 'failed',
    orderId,
    event,
    successCount: 0,
    failureCount: 1,
  }, 200, origin, allowed);
}

async function handleNotifyAdminRegistration(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache, enforceRateLimit }) {
  if (!origin || !allowed.has(origin)) {
    return jsonResponse({ error: 'INVALID_ORIGIN' }, 403, origin, allowed);
  }
  if (enforceRateLimit) {
    const rl = checkRateLimit(`admin-reg:${clientIpFrom(request)}`, 20, RATE_LIMIT_WINDOW_MS, nowMs());
    if (rl.limited) {
      return jsonResponse({ error: 'RATE_LIMITED', retryAfterSeconds: rl.retryAfterSeconds }, 429, origin, allowed, { 'Retry-After': String(rl.retryAfterSeconds) });
    }
  }
  const payload = await readJsonPayload(request);
  const registrationId = isValidOrderId(payload?.registrationId) ? payload.registrationId : null;
  const rawKind = payload?.kind === undefined || payload?.kind === null || payload?.kind === '' ? 'customer' : payload.kind;
  const kind = rawKind === 'customer' || rawKind === 'driver' ? rawKind : null;
  if (!registrationId || !kind) {
    return jsonResponse({ error: 'INVALID_REQUEST' }, 400, origin, allowed);
  }
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return jsonResponse({ error: 'PUSH_NOT_CONFIGURED' }, 503, origin, allowed);
  }

  const now = nowMs();
  pruneRecent(now);
  const dedupeKey = `admin-reg:${kind}:${registrationId}`;
  if (recentlyNotified.has(dedupeKey)) {
    return jsonResponse({ status: 'already_notified', registrationId, kind }, 200, origin, allowed);
  }

  let serviceAccount;
  let databaseUrl;
  let adminUrls;
  try {
    serviceAccount = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    databaseUrl = databaseUrlFor(env);
    adminUrls = adminAppUrls(env);
  } catch (error) {
    return jsonResponse({ error: 'SERVER_CONFIG_ERROR', message: error.message }, 500, origin, allowed);
  }

  const rtdbNode = kind === 'driver' ? 'driver_registrations' : 'pending_registrations';
  const accessToken = await getAccessToken(serviceAccount, { fetchImpl, nowMs, useCache: useTokenCache });
  const registration = await readRtdb(databaseUrl, [rtdbNode, registrationId], accessToken, fetchImpl);
  if (!registration || registration.status !== 'pending') {
    return jsonResponse({ status: 'skipped', reason: 'registration_not_pending' }, 200, origin, allowed);
  }
  if (registration.adminPushSentAt) {
    recentlyNotified.set(dedupeKey, now + RECENT_ORDER_TTL_MS);
    return jsonResponse({ status: 'already_notified', registrationId, kind }, 200, origin, allowed);
  }
  if (Number.isFinite(Number(registration.requestedAt)) && now - Number(registration.requestedAt) > MAX_REGISTRATION_AGE_MS) {
    return jsonResponse({ status: 'skipped', reason: 'registration_too_old' }, 200, origin, allowed);
  }

  const notification = buildAdminRegistrationNotification(registration, kind);
  if (!notification) {
    return jsonResponse({ status: 'skipped', reason: 'incomplete_registration' }, 200, origin, allowed);
  }

  const adminTokens = await readRtdb(databaseUrl, ['admin_push_tokens'], accessToken, fetchImpl);
  const targets = collectAdminPushTargets(adminTokens);
  if (!targets.length) {
    return jsonResponse({ status: 'no_admin_tokens', registrationId, kind }, 200, origin, allowed);
  }

  const sendBudget = Math.max(0, MAX_EXTERNAL_SUBREQUESTS - 3 - RESERVED_FINAL_PATCH_SUBREQUESTS);
  const sendSlice = targets.slice(0, sendBudget);
  let successCount = 0;
  let failureCount = 0;
  const staleKeys = [];

  for (let i = 0; i < sendSlice.length; i += MAX_CONCURRENCY) {
    const batch = sendSlice.slice(i, i + MAX_CONCURRENCY);
    const results = await Promise.allSettled(batch.map(async (target) => {
      const message = buildAdminRegistrationFcmV1Message({
        token: target.token,
        registrationId,
        notification,
        adminUrls,
      });
      const result = await sendFcmV1({
        projectId: serviceAccount.projectId,
        accessToken,
        message,
        fetchImpl,
      });
      return { target, result };
    }));

    for (const settled of results) {
      if (settled.status !== 'fulfilled') {
        failureCount += 1;
        continue;
      }
      const { target, result } = settled.value;
      if (result.ok) successCount += 1;
      else {
        failureCount += 1;
        if (result.invalidToken) {
          for (const key of target.keys) staleKeys.push(key);
        }
      }
    }
  }

  const uniqueStaleKeys = [...new Set(staleKeys)];
  const cleanupTasks = [];
  if (uniqueStaleKeys.length > 0) {
    cleanupTasks.push(batchClearStaleAdminTokens(databaseUrl, uniqueStaleKeys, accessToken, fetchImpl).catch(() => {}));
  }
  if (successCount > 0) {
    recentlyNotified.set(dedupeKey, now + RECENT_ORDER_TTL_MS);
    cleanupTasks.push(patchRtdb(databaseUrl, [rtdbNode, registrationId], { adminPushSentAt: now }, accessToken, fetchImpl).catch(() => {}));
  }
  if (cleanupTasks.length > 0) {
    await Promise.all(cleanupTasks);
  }

  return jsonResponse({
    status: 'sent',
    registrationId,
    kind,
    targetCount: targets.length,
    successCount,
    failureCount,
    removedStaleTokens: uniqueStaleKeys.length,
  }, 200, origin, allowed);
}

async function handleNotifyCustomerCustom(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache, enforceRateLimit }) {
  if (!origin || !allowed.has(origin)) {
    return jsonResponse({ error: 'INVALID_ORIGIN' }, 403, origin, allowed);
  }
  if (enforceRateLimit) {
    const rl = checkRateLimit(`cust-custom:${clientIpFrom(request)}`, 30, RATE_LIMIT_WINDOW_MS, nowMs());
    if (rl.limited) {
      return jsonResponse({ error: 'RATE_LIMITED', retryAfterSeconds: rl.retryAfterSeconds }, 429, origin, allowed, { 'Retry-After': String(rl.retryAfterSeconds) });
    }
  }
  const payload = await readJsonPayload(request);
  const targetType = payload?.targetType === 'single' || payload?.targetType === 'all' || payload?.targetType === 'area'
    ? payload.targetType
    : null;
  if (!targetType) {
    return jsonResponse({ error: 'INVALID_REQUEST' }, 400, origin, allowed);
  }
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return jsonResponse({ error: 'PUSH_NOT_CONFIGURED' }, 503, origin, allowed);
  }

  let serviceAccount;
  let databaseUrl;
  let customerUrls;
  try {
    serviceAccount = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    databaseUrl = databaseUrlFor(env);
    customerUrls = customerAppUrls(env);
  } catch (error) {
    return jsonResponse({ error: 'SERVER_CONFIG_ERROR', message: error.message }, 500, origin, allowed);
  }

  const now = nowMs();
  pruneRecent(now);

  if (targetType === 'single') {
    const phone = cleanPhone(payload?.phone);
    const notificationId = isValidOrderId(payload?.notificationId) ? payload.notificationId : null;
    if (!phone || !isValidDatabaseKey(phone) || !notificationId) {
      return jsonResponse({ error: 'INVALID_REQUEST' }, 400, origin, allowed);
    }
    const dedupeKey = `cust-custom:single:${phone}:${notificationId}`;
    if (recentlyNotified.has(dedupeKey)) {
      return jsonResponse({ status: 'already_notified', targetType: 'single', phone, notificationId }, 200, origin, allowed);
    }

    const accessToken = await getAccessToken(serviceAccount, { fetchImpl, nowMs, useCache: useTokenCache });
    const [record, blacklistResult] = await Promise.all([
      readRtdb(databaseUrl, ['user_notifications', phone, notificationId], accessToken, fetchImpl),
      readBlacklistCached(databaseUrl, accessToken, { fetchImpl, nowMs, useCache: useTokenCache }),
    ]);
    if (!record || typeof record !== 'object') {
      return jsonResponse({ status: 'skipped', reason: 'notification_not_found' }, 200, origin, allowed);
    }
    if (record.pushSentAt) {
      recentlyNotified.set(dedupeKey, now + RECENT_ORDER_TTL_MS);
      return jsonResponse({ status: 'already_notified', targetType: 'single', phone, notificationId }, 200, origin, allowed);
    }
    if (Number.isFinite(Number(record.sentAt)) && now - Number(record.sentAt) > MAX_REGISTRATION_AGE_MS) {
      return jsonResponse({ status: 'skipped', reason: 'notification_too_old' }, 200, origin, allowed);
    }
    if (blacklistResult.data && blacklistResult.data[phone] !== null && blacklistResult.data[phone] !== undefined) {
      return jsonResponse({ status: 'skipped', reason: 'customer_blacklisted' }, 200, origin, allowed);
    }
    const notification = buildCustomCustomerNotification(record);
    if (!notification) {
      return jsonResponse({ status: 'skipped', reason: 'incomplete_notification' }, 200, origin, allowed);
    }
    const rawToken = await readRtdb(databaseUrl, ['customers', phone, 'fcmToken'], accessToken, fetchImpl);
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!token) {
      return jsonResponse({ status: 'no_token', targetType: 'single', phone, notificationId }, 200, origin, allowed);
    }
    const message = buildAdminToCustomerFcmV1Message({
      token,
      notificationId,
      notification,
      customerUrls,
    });
    const result = await sendFcmV1({
      projectId: serviceAccount.projectId,
      accessToken,
      message,
      fetchImpl,
    });
    if (result.ok) {
      recentlyNotified.set(dedupeKey, now + RECENT_ORDER_TTL_MS);
      await patchRtdb(databaseUrl, ['user_notifications', phone, notificationId], { pushSentAt: now }, accessToken, fetchImpl).catch(() => {});
      return jsonResponse({
        status: 'sent',
        targetType: 'single',
        phone,
        notificationId,
        successCount: 1,
        failureCount: 0,
      }, 200, origin, allowed);
    }
    if (result.invalidToken) {
      await clearStaleCustomerTokenIfUnchanged(databaseUrl, phone, token, accessToken, fetchImpl);
      return jsonResponse({
        status: 'invalid_token',
        targetType: 'single',
        phone,
        notificationId,
        removedStaleToken: true,
      }, 200, origin, allowed);
    }
    return jsonResponse({
      status: 'failed',
      targetType: 'single',
      phone,
      notificationId,
      successCount: 0,
      failureCount: 1,
    }, 200, origin, allowed);
  }

  const broadcastId = isValidOrderId(payload?.broadcastId) ? payload.broadcastId : null;
  if (!broadcastId) {
    return jsonResponse({ error: 'INVALID_REQUEST' }, 400, origin, allowed);
  }
  const offset = Number.isInteger(payload?.offset) && payload.offset >= 0 ? payload.offset : 0;
  const dedupeKey = `cust-custom:broadcast:${broadcastId}`;
  if (offset === 0 && recentlyNotified.has(dedupeKey)) {
    return jsonResponse({ status: 'already_notified', broadcastId }, 200, origin, allowed);
  }

  let subrequestsUsed = 0;
  const accessToken = await getAccessToken(serviceAccount, { fetchImpl, nowMs, useCache: useTokenCache });
  subrequestsUsed += 1;
  const [broadcast, customers, blacklistResult] = await Promise.all([
    readRtdb(databaseUrl, ['customer_broadcasts', broadcastId], accessToken, fetchImpl),
    readRtdb(databaseUrl, ['customers'], accessToken, fetchImpl),
    readBlacklistCached(databaseUrl, accessToken, { fetchImpl, nowMs, useCache: useTokenCache }),
  ]);
  subrequestsUsed += 2 + (blacklistResult.usedSubrequest ? 1 : 0);

  if (!broadcast || typeof broadcast !== 'object') {
    return jsonResponse({ status: 'skipped', reason: 'broadcast_not_found' }, 200, origin, allowed);
  }
  if (broadcast.pushSentAt) {
    recentlyNotified.set(dedupeKey, now + RECENT_ORDER_TTL_MS);
    return jsonResponse({ status: 'already_notified', broadcastId }, 200, origin, allowed);
  }
  if (Number.isFinite(Number(broadcast.sentAt)) && now - Number(broadcast.sentAt) > MAX_REGISTRATION_AGE_MS) {
    return jsonResponse({ status: 'skipped', reason: 'broadcast_too_old' }, 200, origin, allowed);
  }
  const notification = buildCustomCustomerNotification(broadcast);
  if (!notification) {
    return jsonResponse({ status: 'skipped', reason: 'incomplete_broadcast' }, 200, origin, allowed);
  }
  const effectiveTargetType = broadcast.targetType === 'area' ? 'area' : 'all';
  const effectiveArea = typeof broadcast.area === 'string' ? broadcast.area.trim() : '';
  const targets = collectCustomerPushTargets(customers, {
    targetType: effectiveTargetType,
    area: effectiveArea,
    targetPhones: broadcast.targetPhones && typeof broadcast.targetPhones === 'object' ? broadcast.targetPhones : null,
    blacklist: blacklistResult.data,
  });

  if (!targets.length) {
    recentlyNotified.set(dedupeKey, now + RECENT_ORDER_TTL_MS);
    await patchRtdb(databaseUrl, ['customer_broadcasts', broadcastId], {
      pushSentAt: now,
      pushTargetCount: 0,
      pushSuccessCount: 0,
      pushFailureCount: 0,
    }, accessToken, fetchImpl).catch(() => {});
    return jsonResponse({
      status: 'no_tokens',
      broadcastId,
      targetType: effectiveTargetType,
      area: effectiveArea,
      targetCount: 0,
      successCount: 0,
      failureCount: 0,
    }, 200, origin, allowed);
  }

  const availableBudget = Math.max(0, MAX_EXTERNAL_SUBREQUESTS - subrequestsUsed - RESERVED_FINAL_PATCH_SUBREQUESTS);
  const remainingTargets = targets.slice(offset);
  const directSlice = remainingTargets.slice(0, availableBudget);
  let successCount = 0;
  let failureCount = 0;
  const stalePhones = [];

  for (let i = 0; i < directSlice.length; i += MAX_CONCURRENCY) {
    const batch = directSlice.slice(i, i + MAX_CONCURRENCY);
    const results = await Promise.allSettled(batch.map(async (target) => {
      const message = buildAdminToCustomerFcmV1Message({
        token: target.token,
        notificationId: broadcastId,
        notification,
        customerUrls,
      });
      const result = await sendFcmV1({
        projectId: serviceAccount.projectId,
        accessToken,
        message,
        fetchImpl,
      });
      return { target, result };
    }));
    for (const settled of results) {
      if (settled.status !== 'fulfilled') {
        failureCount += 1;
        continue;
      }
      const { target, result } = settled.value;
      if (result.ok) successCount += 1;
      else {
        failureCount += 1;
        if (result.invalidToken) {
          for (const p of target.phones) stalePhones.push(p);
        }
      }
    }
  }

  const remainingCount = Math.max(0, remainingTargets.length - directSlice.length);
  const hasMore = remainingCount > 0;
  const uniqueStalePhones = [...new Set(stalePhones)];
  const cleanupTasks = [];
  if (uniqueStalePhones.length > 0) {
    cleanupTasks.push(batchClearStaleCustomerTokens(databaseUrl, uniqueStalePhones, accessToken, fetchImpl).catch(() => {}));
  }
  if (!hasMore) {
    recentlyNotified.set(dedupeKey, now + RECENT_ORDER_TTL_MS);
    cleanupTasks.push(patchRtdb(databaseUrl, ['customer_broadcasts', broadcastId], { pushSentAt: now }, accessToken, fetchImpl).catch(() => {}));
  }
  if (cleanupTasks.length > 0) {
    await Promise.all(cleanupTasks);
  }

  if (hasMore) {
    return jsonResponse({
      status: 'partial',
      partial: true,
      broadcastId,
      targetType: effectiveTargetType,
      area: effectiveArea,
      targetCount: targets.length,
      processedCount: directSlice.length,
      remainingCount,
      nextOffset: offset + directSlice.length,
      successCount,
      failureCount,
      removedStaleTokens: uniqueStalePhones.length,
    }, 200, origin, allowed);
  }

  return jsonResponse({
    status: 'sent',
    broadcastId,
    targetType: effectiveTargetType,
    area: effectiveArea,
    targetCount: targets.length,
    successCount,
    failureCount,
    removedStaleTokens: uniqueStalePhones.length,
  }, 200, origin, allowed);
}

export async function handleRequest(request, env, { fetchImpl = fetch, nowMs = Date.now, useTokenCache = true, enforceRateLimit = useTokenCache } = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin') || '';
  const allowed = allowedOrigins(env);

  if (request.method === 'OPTIONS') {
    if (!origin || !allowed.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: corsHeaders(origin, allowed) });
  }

  if (request.method === 'GET' && url.pathname === '/api/health') {
    return jsonResponse({
      status: 'ok',
      service: 'teer-driver-push',
      configured: Boolean(env.FIREBASE_SERVICE_ACCOUNT_JSON),
    }, 200, origin, allowed);
  }

  if (request.method === 'POST' && url.pathname === '/api/notify-customer') {
    return handleNotifyCustomer(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache, enforceRateLimit });
  }

  if (request.method === 'POST' && url.pathname === '/api/sync-driver-topic') {
    return handleSyncDriverTopic(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache, enforceRateLimit });
  }

  if (request.method === 'POST' && url.pathname === '/api/notify-admin-registration') {
    return handleNotifyAdminRegistration(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache, enforceRateLimit });
  }

  if (request.method === 'POST' && url.pathname === '/api/notify-customer-custom') {
    return handleNotifyCustomerCustom(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache, enforceRateLimit });
  }

  if (request.method !== 'POST' || url.pathname !== '/api/notify-drivers') {
    return jsonResponse({ error: 'NOT_FOUND' }, 404, origin, allowed);
  }

  if (!origin || !allowed.has(origin)) {
    return jsonResponse({ error: 'INVALID_ORIGIN' }, 403, origin, allowed);
  }

  if (enforceRateLimit) {
    const rl = checkRateLimit(`drv:${clientIpFrom(request)}`, 30, RATE_LIMIT_WINDOW_MS, nowMs());
    if (rl.limited) {
      return jsonResponse({ error: 'RATE_LIMITED', retryAfterSeconds: rl.retryAfterSeconds }, 429, origin, allowed, { 'Retry-After': String(rl.retryAfterSeconds) });
    }
  }

  const bodyPayload = await readJsonPayload(request);
  const orderId = isValidOrderId(bodyPayload?.orderId) ? bodyPayload.orderId : null;
  if (!orderId) return jsonResponse({ error: 'INVALID_ORDER_ID' }, 400, origin, allowed);
  const offset = Number.isInteger(bodyPayload?.offset) && bodyPayload.offset >= 0 ? bodyPayload.offset : 0;

  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return jsonResponse({ error: 'PUSH_NOT_CONFIGURED' }, 503, origin, allowed);
  }

  const now = nowMs();
  pruneRecent(now);
  if (offset === 0 && recentlyNotified.has(orderId)) {
    return jsonResponse({ status: 'already_notified', orderId }, 200, origin, allowed);
  }

  let serviceAccount;
  let databaseUrl;
  let driverUrls;
  try {
    serviceAccount = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    databaseUrl = databaseUrlFor(env);
    driverUrls = driverAppUrls(env);
  } catch (error) {
    return jsonResponse({ error: 'SERVER_CONFIG_ERROR', message: error.message }, 500, origin, allowed);
  }

  let subrequestsUsed = 0;
  const accessToken = await getAccessToken(serviceAccount, { fetchImpl, nowMs, useCache: useTokenCache });
  if (!useTokenCache) subrequestsUsed += 1;
  else subrequestsUsed += 1; // Conservative count for potential OAuth refresh.

  const order = await readRtdb(databaseUrl, ['orders', orderId], accessToken, fetchImpl);
  subrequestsUsed += 1;
  if (!order || order.status !== 'ready_for_driver') {
    return jsonResponse({ status: 'skipped', reason: 'order_not_ready' }, 200, origin, allowed);
  }
  if (order.driverPushSentAt) {
    recentlyNotified.set(orderId, now + RECENT_ORDER_TTL_MS);
    return jsonResponse({ status: 'already_notified', orderId }, 200, origin, allowed);
  }
  if (Number.isFinite(Number(order.time)) && now - Number(order.time) > MAX_ORDER_AGE_MS) {
    return jsonResponse({ status: 'skipped', reason: 'order_too_old' }, 200, origin, allowed);
  }

  const notification = buildOrderNotification(order);
  if (!notification) {
    return jsonResponse({ status: 'skipped', reason: 'incomplete_order' }, 200, origin, allowed);
  }

  const [providers, blacklistResult] = await Promise.all([
    readRtdb(databaseUrl, ['providers', notification.area], accessToken, fetchImpl),
    readBlacklistCached(databaseUrl, accessToken, { fetchImpl, nowMs, useCache: useTokenCache }),
  ]);
  subrequestsUsed += 1 + (blacklistResult.usedSubrequest ? 1 : 0);

  const expectedTopic = await buildDriverTopicName(notification.area, getDriverTypeForOrder(order));
  const topicState = collectDriverTopicState(providers, order, blacklistResult.data, expectedTopic);
  const { eligibleTargets, topicSubscribedTargets, unsubscribedTargets, ineligibleSubscribedDrivers } = topicState;

  if (!eligibleTargets.length) {
    return jsonResponse({ status: 'no_drivers', orderId, area: notification.area }, 200, origin, allowed);
  }

  let availableBudget = Math.max(0, MAX_EXTERNAL_SUBREQUESTS - subrequestsUsed - RESERVED_FINAL_PATCH_SUBREQUESTS);
  let successCount = 0;
  let failureCount = 0;
  let topicSent = false;
  let deliveryMode = 'direct';
  const staleKeys = [];
  const topicClearedKeys = [];

  let remainingDirectTargets = eligibleTargets.slice(offset);

  const shouldUseHybridTopic = offset === 0
    && eligibleTargets.length > availableBudget
    && topicSubscribedTargets.length > 0;

  if (shouldUseHybridTopic) {
    let ineligibleClean = true;
    if (ineligibleSubscribedDrivers.length > 0) {
      const cleanupSlice = ineligibleSubscribedDrivers.slice(0, Math.max(0, availableBudget - 1));
      if (cleanupSlice.length < ineligibleSubscribedDrivers.length) {
        ineligibleClean = false;
      }
      if (cleanupSlice.length > 0) {
        const unsubResults = await Promise.allSettled(cleanupSlice.map(async (entry) => {
          if (!entry.token) return { entry, ok: true };
          const res = await unsubscribeTokenFromTopic({
            projectId: serviceAccount.projectId,
            accessToken,
            token: entry.token,
            topic: entry.topic || expectedTopic,
            fetchImpl,
          });
          return { entry, ok: res.ok || res.invalidToken };
        }));
        availableBudget = Math.max(0, availableBudget - cleanupSlice.length);
        for (const settled of unsubResults) {
          if (settled.status === 'fulfilled' && settled.value.ok) {
            topicClearedKeys.push(settled.value.entry.key);
          } else {
            ineligibleClean = false;
          }
        }
      }
    }

    if (ineligibleClean && availableBudget >= 1) {
      const topicMessage = buildFcmV1Message({
        topic: expectedTopic,
        orderId,
        notification,
        driverUrls,
      });
      const topicResult = await sendFcmV1({
        projectId: serviceAccount.projectId,
        accessToken,
        message: topicMessage,
        fetchImpl,
      });
      availableBudget = Math.max(0, availableBudget - 1);
      if (topicResult.ok) {
        topicSent = true;
        deliveryMode = unsubscribedTargets.length > 0 ? 'hybrid_topic' : 'topic';
        successCount += topicSubscribedTargets.length;
        remainingDirectTargets = unsubscribedTargets;
      }
    }
  }

  const directSlice = remainingDirectTargets.slice(0, availableBudget);
  for (let i = 0; i < directSlice.length; i += MAX_CONCURRENCY) {
    const batch = directSlice.slice(i, i + MAX_CONCURRENCY);
    const results = await Promise.allSettled(batch.map(async (target) => {
      const message = buildFcmV1Message({
        token: target.token,
        orderId,
        notification,
        driverUrls,
      });
      const result = await sendFcmV1({
        projectId: serviceAccount.projectId,
        accessToken,
        message,
        fetchImpl,
      });
      return { target, result };
    }));

    for (const settled of results) {
      if (settled.status !== 'fulfilled') {
        failureCount += 1;
        continue;
      }
      const { target, result } = settled.value;
      if (result.ok) successCount += 1;
      else {
        failureCount += 1;
        if (result.invalidToken) {
          for (const key of target.keys) staleKeys.push(key);
        }
      }
    }
  }

  const remainingCount = Math.max(0, remainingDirectTargets.length - directSlice.length);
  const hasMore = remainingCount > 0;

  const uniqueStaleKeys = [...new Set(staleKeys)];
  const providerCleanup = {};
  for (const key of topicClearedKeys) {
    providerCleanup[`${key}/fcmTopic`] = null;
    providerCleanup[`${key}/fcmTopicSyncedAt`] = null;
  }
  for (const key of uniqueStaleKeys) {
    providerCleanup[`${key}/fcmToken`] = null;
    providerCleanup[`${key}/fcmTokenUpdatedAt`] = null;
    providerCleanup[`${key}/fcmTopic`] = null;
  }

  const cleanupTasks = [];
  if (Object.keys(providerCleanup).length > 0) {
    cleanupTasks.push(patchRtdb(databaseUrl, ['providers', notification.area], providerCleanup, accessToken, fetchImpl).catch(() => {}));
  }
  if (!hasMore) {
    recentlyNotified.set(orderId, now + RECENT_ORDER_TTL_MS);
    if (successCount > 0) {
      cleanupTasks.push(patchRtdb(databaseUrl, ['orders', orderId], { driverPushSentAt: now }, accessToken, fetchImpl).catch(() => {}));
    }
  }
  if (cleanupTasks.length > 0) {
    await Promise.all(cleanupTasks);
  }

  if (hasMore) {
    return jsonResponse({
      status: 'partial',
      partial: true,
      orderId,
      area: notification.area,
      targetCount: eligibleTargets.length,
      processedCount: directSlice.length + (topicSent ? topicSubscribedTargets.length : 0),
      remainingCount,
      nextOffset: offset + directSlice.length,
      successCount,
      failureCount,
      removedStaleTokens: uniqueStaleKeys.length,
      deliveryMode,
      topicSent,
    }, 200, origin, allowed);
  }

  return jsonResponse({
    status: 'sent',
    orderId,
    area: notification.area,
    targetCount: eligibleTargets.length,
    successCount,
    failureCount,
    removedStaleTokens: uniqueStaleKeys.length,
    ...(deliveryMode !== 'direct' ? { deliveryMode, topicSent } : {}),
  }, 200, origin, allowed);
}

export function resetRecentOrdersForTest() {
  recentlyNotified.clear();
  rateLimitBuckets.clear();
  cachedBlacklist = null;
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      console.error(JSON.stringify({
        event: 'worker_error',
        path: new URL(request.url).pathname,
        error: error instanceof Error ? error.message : String(error),
      }));
      const origin = request.headers.get('Origin') || '';
      return jsonResponse({ error: 'INTERNAL_ERROR' }, 500, origin, allowedOrigins(env));
    }
  },
};
