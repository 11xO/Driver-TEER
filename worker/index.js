import {
  buildCustomerFcmV1Message,
  buildCustomerOrderNotification,
  buildFcmV1Message,
  buildOrderNotification,
  collectEligibleDriverTargets,
  isValidOrderId,
} from './notifications.js';
import {
  getAccessToken,
  parseServiceAccount,
  patchRtdb,
  readRtdb,
  sendFcmV1,
} from './fcm.js';

const DEFAULT_DATABASE_URL = 'https://family-4ff2a-default-rtdb.firebaseio.com';
const DEFAULT_DRIVER_APP_ORIGIN = 'https://11xo.github.io/Driver-TEER/';
const DEFAULT_CUSTOMER_APP_ORIGIN = 'https://11xo.github.io/TEER/';
const DEFAULT_ALLOWED_ORIGINS = 'https://11xo.github.io,https://localhost';
const MAX_ORDER_AGE_MS = 10 * 60 * 1000;
const MAX_CONCURRENCY = 20;
const RECENT_ORDER_TTL_MS = 5 * 60 * 1000;

const recentlyNotified = new Map();

function pruneRecent(now) {
  for (const [orderId, expiresAt] of recentlyNotified) {
    if (expiresAt <= now) recentlyNotified.delete(orderId);
  }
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

function jsonResponse(payload, status, origin, allowed) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: corsHeaders(origin, allowed),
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
  if (text.length > 2048) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function readOrderId(request) {
  const parsed = await readJsonPayload(request);
  return isValidOrderId(parsed?.orderId) ? parsed.orderId : null;
}

async function clearStaleTokenIfUnchanged(databaseUrl, area, key, staleToken, accessToken, fetchImpl) {
  const current = await readRtdb(databaseUrl, ['providers', area, key, 'fcmToken'], accessToken, fetchImpl).catch(() => null);
  if (current === staleToken) {
    await patchRtdb(databaseUrl, ['providers', area, key], { fcmToken: null, fcmTokenUpdatedAt: null }, accessToken, fetchImpl).catch(() => {});
  }
}

async function clearStaleCustomerTokenIfUnchanged(databaseUrl, phone, staleToken, accessToken, fetchImpl) {
  const current = await readRtdb(databaseUrl, ['customers', phone, 'fcmToken'], accessToken, fetchImpl).catch(() => null);
  if (current === staleToken) {
    await patchRtdb(databaseUrl, ['customers', phone], { fcmToken: null, fcmTokenUpdatedAt: null }, accessToken, fetchImpl).catch(() => {});
  }
}

async function handleNotifyCustomer(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache }) {
  if (!origin || !allowed.has(origin)) {
    return jsonResponse({ error: 'INVALID_ORIGIN' }, 403, origin, allowed);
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

export async function handleRequest(request, env, { fetchImpl = fetch, nowMs = Date.now, useTokenCache = true } = {}) {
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
    return handleNotifyCustomer(request, env, origin, allowed, { fetchImpl, nowMs, useTokenCache });
  }

  if (request.method !== 'POST' || url.pathname !== '/api/notify-drivers') {
    return jsonResponse({ error: 'NOT_FOUND' }, 404, origin, allowed);
  }

  if (!origin || !allowed.has(origin)) {
    return jsonResponse({ error: 'INVALID_ORIGIN' }, 403, origin, allowed);
  }

  const orderId = await readOrderId(request);
  if (!orderId) return jsonResponse({ error: 'INVALID_ORDER_ID' }, 400, origin, allowed);

  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return jsonResponse({ error: 'PUSH_NOT_CONFIGURED' }, 503, origin, allowed);
  }

  const now = nowMs();
  pruneRecent(now);
  if (recentlyNotified.has(orderId)) {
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

  const accessToken = await getAccessToken(serviceAccount, { fetchImpl, nowMs, useCache: useTokenCache });
  const order = await readRtdb(databaseUrl, ['orders', orderId], accessToken, fetchImpl);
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

  const [providers, blacklist] = await Promise.all([
    readRtdb(databaseUrl, ['providers', notification.area], accessToken, fetchImpl),
    readRtdb(databaseUrl, ['blacklist'], accessToken, fetchImpl),
  ]);

  const targets = collectEligibleDriverTargets(providers, order, blacklist);
  if (!targets.length) {
    return jsonResponse({ status: 'no_drivers', orderId, area: notification.area }, 200, origin, allowed);
  }

  let successCount = 0;
  let failureCount = 0;
  const staleEntries = [];

  for (let i = 0; i < targets.length; i += MAX_CONCURRENCY) {
    const batch = targets.slice(i, i + MAX_CONCURRENCY);
    const results = await Promise.all(batch.map(async (target) => {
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

    for (const { target, result } of results) {
      if (result.ok) successCount += 1;
      else {
        failureCount += 1;
        if (result.invalidToken) {
          for (const key of target.keys) staleEntries.push({ key, token: target.token });
        }
      }
    }
  }

  recentlyNotified.set(orderId, now + RECENT_ORDER_TTL_MS);

  await Promise.all([
    successCount > 0
      ? patchRtdb(databaseUrl, ['orders', orderId], { driverPushSentAt: now }, accessToken, fetchImpl).catch(() => {})
      : Promise.resolve(),
    ...staleEntries.map(({ key, token }) => clearStaleTokenIfUnchanged(databaseUrl, notification.area, key, token, accessToken, fetchImpl)),
  ]);

  return jsonResponse({
    status: 'sent',
    orderId,
    area: notification.area,
    targetCount: targets.length,
    successCount,
    failureCount,
    removedStaleTokens: staleEntries.length,
  }, 200, origin, allowed);
}

export function resetRecentOrdersForTest() {
  recentlyNotified.clear();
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
