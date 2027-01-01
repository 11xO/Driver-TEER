import assert from 'node:assert/strict';
import test from 'node:test';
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
  collectAdminPushTargets,
  collectCustomerPushTargets,
  collectEligibleDriverTargets,
  getDriverType,
  getOrderFilterType,
  isValidDatabaseKey,
  isValidOrderId,
  orderBelongsToDriver,
} from '../worker/notifications.js';
import {
  clearAccessTokenCache,
  createServiceAccountJwt,
  isInvalidTokenError,
  parseServiceAccount,
} from '../worker/fcm.js';
import { handleRequest, resetRecentOrdersForTest } from '../worker/index.js';

async function generateTestServiceAccount() {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  const base64 = btoa(String.fromCharCode(...pkcs8)).match(/.{1,64}/g).join('\n');
  const privateKey = `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----\n`;
  return {
    publicKey: keyPair.publicKey,
    json: JSON.stringify({
      project_id: 'family-4ff2a',
      client_email: 'firebase-adminsdk@family-4ff2a.iam.gserviceaccount.com',
      private_key: privateKey,
      token_uri: 'https://oauth2.googleapis.com/token',
    }),
  };
}

function base64UrlToBytes(input) {
  const normalized = input.replaceAll('-', '+').replaceAll('_', '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

test('order notification requires customerArea and includes categorized title and locations', () => {
  const marketNotif = buildOrderNotification({
    customerArea: 'مدينة نصر',
    type: 'طلب ماركت',
    orderType: 'market',
    from: 'شارع عباس العقاد',
    to: 'مكرم عبيد',
  });
  assert.equal(marketNotif.area, 'مدينة نصر');
  assert.equal(marketNotif.category, 'orders');
  assert.equal(marketNotif.orderType, 'market');
  assert.ok(marketNotif.title.includes('ماركت'));
  assert.ok(marketNotif.body.includes('الاستلام: شارع عباس العقاد'));
  assert.ok(marketNotif.body.includes('التوصيل: مكرم عبيد'));

  const tripNotif = buildOrderNotification({
    customerArea: 'القاهرة',
    orderType: 'trip',
    fromAddr: 'التحرير',
    toAddr: 'المعادي',
  });
  assert.equal(tripNotif.orderType, 'trip');
  assert.ok(tripNotif.title.includes('مشوار'));

  assert.equal(buildOrderNotification({ customerArea: 'القاهرة', from: 'التحرير' }), null);
  assert.equal(buildOrderNotification({ from: 'التحرير', to: 'المعادي' }), null);
});

test('key and orderId validators block RTDB forbidden characters and traversal', () => {
  assert.equal(isValidDatabaseKey('مدينة نصر'), true);
  assert.equal(isValidDatabaseKey('a/b'), false);
  assert.equal(isValidDatabaseKey('a.b'), false);
  assert.equal(isValidDatabaseKey('a$b'), false);
  assert.equal(isValidDatabaseKey('a#b'), false);
  assert.equal(isValidDatabaseKey('a[b]'), false);
  assert.equal(isValidDatabaseKey('  '), false);

  assert.equal(isValidOrderId('-OK123_abc'), true);
  assert.equal(isValidOrderId('../providers'), false);
  assert.equal(isValidOrderId('order/1'), false);
  assert.equal(isValidOrderId(''), false);
});

test('driver and order matching mirrors Driver-TEER rules', () => {
  assert.equal(getDriverType({ role: 'سائق توك توك' }), 'tuktuk');
  assert.equal(getDriverType({ role: 'مندوب شحن' }), 'shipping');
  assert.equal(getDriverType({ role: 'مندوب عام' }), 'delegate');

  assert.equal(getOrderFilterType({ type: 'مشوار', orderType: 'trip' }), 'trip');
  assert.equal(getOrderFilterType({ type: 'طلب ماركت', orderType: 'market' }), 'market');
  assert.equal(getOrderFilterType({ type: 'طلب صيدلية', orderType: 'pharma' }), 'pharma');
  assert.equal(getOrderFilterType({ type: 'طلب خضار', orderType: 'grocery' }), 'grocery');
  assert.equal(getOrderFilterType({ type: 'متجر خاص', orderType: 'custom' }), 'custom');
  assert.equal(getOrderFilterType({ type: 'شحنة', isShipping: true }), 'shipping');

  assert.equal(orderBelongsToDriver({ type: 'مشوار', orderType: 'trip' }, { role: 'توك توك' }), true);
  assert.equal(orderBelongsToDriver({ type: 'مشوار', orderType: 'trip' }, { role: 'مندوب عام' }), false);
  assert.equal(orderBelongsToDriver({ type: 'طلب ماركت', orderType: 'market' }, { role: 'مندوب عام' }), true);
  assert.equal(orderBelongsToDriver({ type: 'طلب ماركت', orderType: 'market' }, { role: 'شحن' }), false);
  assert.equal(orderBelongsToDriver({ type: 'شحنة', isShipping: true }, { role: 'مندوب شحن' }), true);
  assert.equal(orderBelongsToDriver({ type: 'شحنة', isShipping: true }, { role: 'مندوب عام' }), false);
});

test('collectEligibleDriverTargets filters by role, status, blacklist, and deduplicates tokens', () => {
  const providers = {
    d1: { role: 'مندوب عام', phone: '01000000001', fcmToken: 'tok-a' },
    d2: { role: 'مندوب عام', phone: '01000000002', fcmToken: 'tok-a' },
    d3: { role: 'مندوب عام', phone: '01000000003', fcmToken: 'tok-b' },
    d4: { role: 'سائق توك توك', phone: '01000000004', fcmToken: 'tok-tuktuk' },
    d5: { role: 'مندوب عام', phone: '01000000005', fcmToken: 'tok-banned' },
    d6: { role: 'مندوب عام', phone: '01000000006', fcmToken: 'tok-suspended', isSuspended: true },
    d7: { role: 'مندوب عام', phone: '01000000007', fcmToken: 'tok-inactive', active: false },
    d8: { role: 'مندوب عام', phone: '01000000008' },
  };
  const order = { type: 'طلب ماركت', orderType: 'market', customerArea: 'مدينة نصر' };
  const targets = collectEligibleDriverTargets(providers, order, { '01000000005': true });
  assert.deepEqual(targets, [
    { token: 'tok-a', keys: ['d1', 'd2'] },
    { token: 'tok-b', keys: ['d3'] },
  ]);
});

test('buildFcmV1Message includes TEER image, badge, category metadata, and actions', () => {
  const notification = buildOrderNotification({
    customerArea: 'مدينة نصر',
    type: 'طلب ماركت',
    orderType: 'market',
    from: 'ماركت teer',
    to: 'شارع الطيران',
  });
  const payload = buildFcmV1Message({
    token: 'tok-a',
    orderId: 'order-123',
    notification,
    driverUrls: {
      link: 'https://11xo.github.io/Driver-TEER/',
      icon: 'https://11xo.github.io/Driver-TEER/icon-192.png',
      badge: 'https://11xo.github.io/Driver-TEER/badge-96.png',
      image: 'https://11xo.github.io/Driver-TEER/notification-image.png',
    },
  });

  assert.equal(payload.message.token, 'tok-a');
  assert.equal(payload.message.notification.image, 'https://11xo.github.io/Driver-TEER/notification-image.png');
  assert.equal(payload.message.data.category, 'orders');
  assert.equal(payload.message.data.orderType, 'market');
  assert.equal(payload.message.data.image, 'https://11xo.github.io/Driver-TEER/notification-image.png');
  assert.equal(payload.message.data.badge, 'https://11xo.github.io/Driver-TEER/badge-96.png');
  assert.equal(payload.message.data.url, 'https://11xo.github.io/Driver-TEER/#orders?orderId=order-123');
  assert.equal(payload.message.webpush.headers.Urgency, 'high');
  assert.equal(payload.message.webpush.notification.icon, 'https://11xo.github.io/Driver-TEER/icon-192.png');
  assert.equal(payload.message.webpush.notification.badge, 'https://11xo.github.io/Driver-TEER/badge-96.png');
  assert.equal(payload.message.webpush.notification.image, 'https://11xo.github.io/Driver-TEER/notification-image.png');
  assert.equal(payload.message.webpush.notification.requireInteraction, true);
  assert.equal(payload.message.webpush.notification.renotify, true);
  assert.equal(payload.message.webpush.notification.actions.length, 2);
  assert.equal(payload.message.webpush.fcm_options.link, 'https://11xo.github.io/Driver-TEER/#orders?orderId=order-123');
  assert.equal(payload.message.android.priority, 'high');
  assert.equal(payload.message.android.notification.image, 'https://11xo.github.io/Driver-TEER/notification-image.png');
  assert.equal(payload.message.android.notification.channel_id, 'teer_orders');
});

test('createServiceAccountJwt signs a valid RS256 assertion using Web Crypto', async () => {
  const sa = await generateTestServiceAccount();
  const parsed = parseServiceAccount(sa.json);
  const jwt = await createServiceAccountJwt(parsed, 1700000000);
  const [header, claim, signature] = jwt.split('.');
  const verified = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    sa.publicKey,
    base64UrlToBytes(signature),
    new TextEncoder().encode(`${header}.${claim}`),
  );
  assert.equal(verified, true);
  const decodedClaim = JSON.parse(new TextDecoder().decode(base64UrlToBytes(claim)));
  assert.equal(decodedClaim.iss, parsed.clientEmail);
  assert.match(decodedClaim.scope, /firebase\.messaging/);
  assert.match(decodedClaim.scope, /firebase\.database/);
});

test('Worker sends FCM HTTP v1 pushes with image, marks order notified, clears stale tokens, and rejects bad origins', async () => {
  resetRecentOrdersForTest();
  clearAccessTokenCache();
  const sa = await generateTestServiceAccount();
  const now = 1_750_000_000_000;
  const fcmCalls = [];
  const patches = [];
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: sa.json,
    ALLOWED_ORIGINS: 'https://11xo.github.io,https://localhost',
    FIREBASE_DATABASE_URL: 'https://family-4ff2a-default-rtdb.firebaseio.com',
    DRIVER_APP_ORIGIN: 'https://11xo.github.io/Driver-TEER/',
  };

  const mockFetch = async (url, options = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'mock-oauth-token', expires_in: 3600 });
    }
    if (url.endsWith('/orders/ord_1.json') && (!options.method || options.method === 'GET')) {
      return Response.json({
        status: 'ready_for_driver',
        type: 'طلب ماركت',
        orderType: 'market',
        customerArea: 'مدينة نصر',
        from: 'ماركت teer',
        to: 'شارع النصر',
        time: now - 2000,
      });
    }
    if (url.endsWith('/orders/ord_1.json') && options.method === 'PATCH') {
      patches.push({ url, body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    }
    if (url.includes('/providers/') && url.endsWith('/fcmToken.json')) {
      return Response.json('tok-stale');
    }
    if (url.includes('/providers/') && options.method === 'PATCH') {
      patches.push({ url, body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    }
    if (url.includes('/providers/')) {
      return Response.json({
        d1: { role: 'مندوب عام', phone: '01000000001', fcmToken: 'tok-live' },
        d2: { role: 'مندوب عام', phone: '01000000002', fcmToken: 'tok-stale' },
        d3: { role: 'سائق توك توك', phone: '01000000003', fcmToken: 'tok-tuktuk' },
      });
    }
    if (url.endsWith('/blacklist.json')) {
      return Response.json({});
    }
    if (url === 'https://fcm.googleapis.com/v1/projects/family-4ff2a/messages:send') {
      const sent = JSON.parse(options.body);
      fcmCalls.push(sent);
      if (sent.message.token === 'tok-stale') {
        return Response.json({
          error: {
            status: 'NOT_FOUND',
            details: [{ errorCode: 'UNREGISTERED' }],
          },
        }, { status: 404 });
      }
      return Response.json({ name: 'projects/family-4ff2a/messages/1' });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const forbidden = await handleRequest(new Request('https://worker.test/api/notify-drivers', {
    method: 'POST',
    headers: { Origin: 'https://evil.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_1' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now, useTokenCache: false });
  assert.equal(forbidden.status, 403);
  assert.equal(fcmCalls.length, 0);

  const ok = await handleRequest(new Request('https://worker.test/api/notify-drivers', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_1' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now, useTokenCache: false });
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.deepEqual(data, {
    status: 'sent',
    orderId: 'ord_1',
    area: 'مدينة نصر',
    targetCount: 2,
    successCount: 1,
    failureCount: 1,
    removedStaleTokens: 1,
  });
  assert.equal(fcmCalls.length, 2);
  assert.equal(fcmCalls[0].message.webpush.notification.image, 'https://11xo.github.io/Driver-TEER/notification-image.png');
  assert.ok(patches.some((item) => item.url.endsWith('/orders/ord_1.json') && item.body.driverPushSentAt === now));
  assert.ok(patches.some((item) => item.url.includes('/providers/') && item.url.endsWith('.json') && item.body['d2/fcmToken'] === null && item.body['d2/fcmTopic'] === null));
});

test('isInvalidTokenError detects UNREGISTERED and INVALID_ARGUMENT responses only', () => {
  assert.equal(isInvalidTokenError(404, { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), true);
  assert.equal(isInvalidTokenError(400, { error: { details: [{ errorCode: 'INVALID_ARGUMENT' }] } }), true);
  assert.equal(isInvalidTokenError(500, { error: { status: 'INTERNAL' } }), false);
});

test('buildCustomerOrderNotification and buildCustomerFcmV1Message build valid customer push payloads', () => {
  const accepted = buildCustomerOrderNotification({
    customerPhone: '01012345678',
    driverName: 'أحمد',
    type: 'مشوار',
    orderType: 'trip',
  }, 'accepted');
  assert.equal(accepted.phone, '01012345678');
  assert.equal(accepted.routeHash, '#orders');
  assert.ok(accepted.title.includes('قبل طلبك'));
  assert.ok(accepted.body.includes('أحمد'));

  const shippingDone = buildCustomerOrderNotification({
    phone: '01012345678',
    isShipping: true,
    type: 'شحنة',
  }, 'completed');
  assert.equal(shippingDone.routeHash, '#shipping');
  assert.ok(shippingDone.title.includes('شحنتك'));

  assert.equal(buildCustomerOrderNotification({ customerPhone: '01012345678' }, 'unknown'), null);
  assert.equal(buildCustomerOrderNotification({}, 'accepted'), null);

  const payload = buildCustomerFcmV1Message({
    token: 'cust-tok-1',
    orderId: 'ord_99',
    notification: accepted,
    customerUrls: {
      link: 'https://11xo.github.io/TEER/',
      icon: 'https://11xo.github.io/TEER/icons/logo-192.webp',
    },
  });
  assert.equal(payload.message.token, 'cust-tok-1');
  assert.equal(payload.message.data.url, 'https://11xo.github.io/TEER/#orders');
  assert.equal(payload.message.webpush.headers.TTL, '3600');
  assert.equal(payload.message.webpush.fcm_options.link, 'https://11xo.github.io/TEER/#orders');
  assert.equal(payload.message.android.ttl, '3600s');
  assert.equal(payload.message.android.notification.channel_id, 'teer_orders');
});

test('Worker /api/notify-customer sends pushes, dedups, checks status, clears stale tokens, and rejects bad origins', async () => {
  resetRecentOrdersForTest();
  clearAccessTokenCache();
  const sa = await generateTestServiceAccount();
  const now = 1_750_000_000_000;
  const fcmCalls = [];
  const patches = [];
  let currentOrder = { status: 'active', customerPhone: '01012345678', driverName: 'محمود', type: 'مشوار', orderType: 'trip' };
  let currentToken = 'cust-live';
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: sa.json,
    ALLOWED_ORIGINS: 'https://11xo.github.io,https://localhost',
    FIREBASE_DATABASE_URL: 'https://family-4ff2a-default-rtdb.firebaseio.com',
    DRIVER_APP_ORIGIN: 'https://11xo.github.io/Driver-TEER/',
    CUSTOMER_APP_ORIGIN: 'https://11xo.github.io/TEER/',
  };

  const mockFetch = async (url, options = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'mock-oauth-token', expires_in: 3600 });
    }
    if (url.endsWith('/orders/ord_c1.json') && (!options.method || options.method === 'GET')) {
      return Response.json(currentOrder);
    }
    if (url.endsWith('/orders/ord_c1.json') && options.method === 'PATCH') {
      patches.push({ url, body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    }
    if (url.endsWith('/customers/01012345678/fcmToken.json')) {
      return Response.json(currentToken);
    }
    if (url.endsWith('/customers/01012345678.json') && options.method === 'PATCH') {
      patches.push({ url, body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    }
    if (url === 'https://fcm.googleapis.com/v1/projects/family-4ff2a/messages:send') {
      const sent = JSON.parse(options.body);
      fcmCalls.push(sent);
      if (sent.message.token === 'cust-stale') {
        return Response.json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 });
      }
      return Response.json({ name: 'projects/family-4ff2a/messages/2' });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const badOrigin = await handleRequest(new Request('https://worker.test/api/notify-customer', {
    method: 'POST',
    headers: { Origin: 'https://evil.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_c1', event: 'accepted' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now, useTokenCache: false });
  assert.equal(badOrigin.status, 403);

  const wrongStatus = await handleRequest(new Request('https://worker.test/api/notify-customer', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_c1', event: 'completed' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now, useTokenCache: false });
  assert.equal((await wrongStatus.json()).status, 'skipped');

  const ok = await handleRequest(new Request('https://worker.test/api/notify-customer', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_c1', event: 'accepted' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now, useTokenCache: false });
  assert.equal((await ok.json()).status, 'sent');
  assert.equal(fcmCalls.length, 1);
  assert.ok(patches.some((p) => p.url.endsWith('/orders/ord_c1.json') && p.body.customerAcceptedPushSentAt === now));

  const dup = await handleRequest(new Request('https://worker.test/api/notify-customer', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_c1', event: 'accepted' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now + 1000, useTokenCache: false });
  assert.equal((await dup.json()).status, 'already_notified');
  assert.equal(fcmCalls.length, 1);

  currentOrder = { ...currentOrder, status: 'completed' };
  currentToken = 'cust-stale';
  const stale = await handleRequest(new Request('https://worker.test/api/notify-customer', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_c1', event: 'completed' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now + 2000, useTokenCache: false });
  assert.equal((await stale.json()).removedStaleToken, true);
  assert.ok(patches.some((p) => p.url.endsWith('/customers/01012345678.json') && p.body.fcmToken === null));
});

test('buildDriverTopicName generates deterministic ASCII-safe FCM topics for Arabic areas', async () => {
  const t1 = await buildDriverTopicName('برج النور', 'tuktuk');
  const t2 = await buildDriverTopicName('  برج النور  ', 'tuktuk');
  const t3 = await buildDriverTopicName('برج النور', 'delegate');
  assert.equal(t1, t2);
  assert.notEqual(t1, t3);
  assert.match(t1, /^teer_[a-f0-9]{16}_tuktuk$/);
  assert.match(t3, /^teer_[a-f0-9]{16}_delegate$/);
});

test('Worker /api/sync-driver-topic subscribes eligible drivers and unsubscribes blacklisted drivers', async () => {
  resetRecentOrdersForTest();
  clearAccessTokenCache();
  const sa = await generateTestServiceAccount();
  const topicCalls = [];
  const patches = [];
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: sa.json,
    ALLOWED_ORIGINS: 'https://11xo.github.io,https://localhost',
    FIREBASE_DATABASE_URL: 'https://family-4ff2a-default-rtdb.firebaseio.com',
  };

  let currentDriver = { role: 'سائق توك توك', phone: '01000000001', fcmToken: 'tok-drv-1' };
  let currentBlacklist = {};

  const mockFetch = async (url, options = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'mock', expires_in: 3600 });
    if (url.includes('/providers/') && (!options.method || options.method === 'GET')) return Response.json(currentDriver);
    if (url.includes('/providers/') && options.method === 'PATCH') {
      patches.push(JSON.parse(options.body));
      return Response.json({ ok: true });
    }
    if (url.endsWith('/blacklist.json')) return Response.json(currentBlacklist);
    if (url.includes('/topicSubscriptions')) {
      topicCalls.push({ method: options.method, url });
      return Response.json({ topicName: 'ok' });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const expectedTopic = await buildDriverTopicName('برج النور', 'tuktuk');
  const subRes = await handleRequest(new Request('https://worker.test/api/sync-driver-topic', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ area: 'برج النور', driverKey: 'd1', action: 'subscribe' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => 1000, useTokenCache: false });
  const subData = await subRes.json();
  assert.equal(subData.status, 'subscribed');
  assert.equal(subData.topic, expectedTopic);
  assert.equal(topicCalls[0].method, 'POST');
  assert.ok(patches[0].fcmTopic === expectedTopic);

  currentDriver = { ...currentDriver, fcmTopic: expectedTopic };
  currentBlacklist = { '01000000001': true };
  const unsubRes = await handleRequest(new Request('https://worker.test/api/sync-driver-topic', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ area: 'برج النور', driverKey: 'd1', action: 'subscribe' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => 2000, useTokenCache: false });
  const unsubData = await unsubRes.json();
  assert.equal(unsubData.status, 'unsubscribed');
  assert.equal(unsubData.eligible, false);
  assert.equal(topicCalls[1].method, 'DELETE');
  assert.equal(patches[1].fcmTopic, null);
});

test('Worker uses hybrid topic send when eligible drivers exceed subrequest budget and unsubscribes blacklisted topic holders', async () => {
  resetRecentOrdersForTest();
  clearAccessTokenCache();
  const sa = await generateTestServiceAccount();
  const now = 1_750_000_000_000;
  const expectedTopic = await buildDriverTopicName('مدينة نصر', 'delegate');
  const providers = {};
  for (let i = 0; i < 48; i += 1) {
    providers[`d${i}`] = { role: 'مندوب عام', phone: `0100000${String(i).padStart(4, '0')}`, fcmToken: `tok-${i}`, fcmTopic: expectedTopic };
  }
  providers.direct1 = { role: 'مندوب عام', phone: '01099990001', fcmToken: 'tok-direct-1' };
  providers.banned1 = { role: 'مندوب عام', phone: '01088880001', fcmToken: 'tok-banned-1', fcmTopic: expectedTopic };

  const fcmMessages = [];
  const topicDeletes = [];
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: sa.json,
    ALLOWED_ORIGINS: 'https://11xo.github.io,https://localhost',
    FIREBASE_DATABASE_URL: 'https://family-4ff2a-default-rtdb.firebaseio.com',
  };

  const mockFetch = async (url, options = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'mock', expires_in: 3600 });
    if (url.endsWith('/orders/ord_h1.json') && (!options.method || options.method === 'GET')) {
      return Response.json({ status: 'ready_for_driver', type: 'طلب ماركت', orderType: 'market', customerArea: 'مدينة نصر', from: 'A', to: 'B', time: now - 1000 });
    }
    if (url.endsWith('/orders/ord_h1.json') && options.method === 'PATCH') return Response.json({ ok: true });
    if (url.includes('/providers/') && (!options.method || options.method === 'GET')) return Response.json(providers);
    if (url.includes('/providers/') && options.method === 'PATCH') return Response.json({ ok: true });
    if (url.endsWith('/blacklist.json')) return Response.json({ '01088880001': true });
    if (url.includes('/topicSubscriptions') && options.method === 'DELETE') {
      topicDeletes.push(url);
      return Response.json({ ok: true });
    }
    if (url.endsWith('/messages:send')) {
      fcmMessages.push(JSON.parse(options.body).message);
      return Response.json({ name: 'ok' });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await handleRequest(new Request('https://worker.test/api/notify-drivers', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_h1' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now, useTokenCache: false });
  const data = await res.json();
  assert.equal(data.status, 'sent');
  assert.equal(data.deliveryMode, 'hybrid_topic');
  assert.equal(data.topicSent, true);
  assert.equal(data.successCount, 49);
  assert.equal(topicDeletes.length, 1);
  assert.equal(fcmMessages.length, 2);
  assert.equal(fcmMessages[0].topic, expectedTopic);
  assert.equal(fcmMessages[1].token, 'tok-direct-1');
});

test('Worker returns partial continuation when unsubscribed drivers exceed subrequest budget', async () => {
  resetRecentOrdersForTest();
  clearAccessTokenCache();
  const sa = await generateTestServiceAccount();
  const now = 1_750_000_000_000;
  const providers = {};
  for (let i = 0; i < 45; i += 1) {
    providers[`d${i}`] = { role: 'مندوب عام', phone: `0100000${String(i).padStart(4, '0')}`, fcmToken: `tok-${i}` };
  }
  const fcmCalls = [];
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: sa.json,
    ALLOWED_ORIGINS: 'https://11xo.github.io,https://localhost',
    FIREBASE_DATABASE_URL: 'https://family-4ff2a-default-rtdb.firebaseio.com',
  };
  let orderPatched = false;
  const mockFetch = async (url, options = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'mock', expires_in: 3600 });
    if (url.endsWith('/orders/ord_p1.json') && (!options.method || options.method === 'GET')) {
      return Response.json({ status: 'ready_for_driver', type: 'طلب ماركت', orderType: 'market', customerArea: 'مدينة نصر', from: 'A', to: 'B', time: now - 1000 });
    }
    if (url.endsWith('/orders/ord_p1.json') && options.method === 'PATCH') {
      orderPatched = true;
      return Response.json({ ok: true });
    }
    if (url.includes('/providers/') && (!options.method || options.method === 'GET')) return Response.json(providers);
    if (url.endsWith('/blacklist.json')) return Response.json({});
    if (url.endsWith('/messages:send')) {
      fcmCalls.push(JSON.parse(options.body).message.token);
      if (fcmCalls.length === 1) return Response.json({ error: { status: 'INTERNAL' } }, { status: 500 });
      return Response.json({ name: 'ok' });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const first = await (await handleRequest(new Request('https://worker.test/api/notify-drivers', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_p1' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now, useTokenCache: false })).json();
  assert.equal(first.status, 'partial');
  assert.equal(first.partial, true);
  assert.equal(first.failureCount, 1);
  assert.ok(first.nextOffset > 0 && first.remainingCount > 0);
  assert.equal(orderPatched, false);

  const second = await (await handleRequest(new Request('https://worker.test/api/notify-drivers', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_p1', offset: first.nextOffset }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now + 500, useTokenCache: false })).json();
  assert.equal(second.status, 'sent');
  assert.equal(orderPatched, true);
  assert.equal(fcmCalls.length, 45);
});

test('Worker enforces rate limiting (429), security headers, and Firebase Hosting CORS origins', async () => {
  resetRecentOrdersForTest();
  clearAccessTokenCache();
  const env = {};

  const preflight = await handleRequest(new Request('https://worker.test/api/notify-drivers', {
    method: 'OPTIONS',
    headers: { Origin: 'https://family-4ff2a.web.app' },
  }), env, { useTokenCache: false, enforceRateLimit: true });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://family-4ff2a.web.app');
  assert.equal(preflight.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(preflight.headers.get('Referrer-Policy'), 'no-referrer');

  const evilPreflight = await handleRequest(new Request('https://worker.test/api/notify-drivers', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' },
  }), env, { useTokenCache: false, enforceRateLimit: true });
  assert.equal(evilPreflight.status, 403);

  let lastStatus = 0;
  for (let i = 0; i < 16; i += 1) {
    const res = await handleRequest(new Request('https://worker.test/api/sync-driver-topic', {
      method: 'POST',
      headers: { Origin: 'https://teer-driver-4ff2a.web.app', 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
      body: JSON.stringify({ area: 'برج النور', driverKey: 'drv1', action: 'subscribe' }),
    }), env, { useTokenCache: false, enforceRateLimit: true });
    lastStatus = res.status;
  }
  assert.equal(lastStatus, 429, 'Expected 429 RATE_LIMITED after 15 requests per minute');
});

test('Worker /api/notify-admin-registration sends FCM pushes for driver and customer registrations and clears stale tokens', async () => {
  resetRecentOrdersForTest();
  clearAccessTokenCache();
  const sa = await generateTestServiceAccount();
  const now = 1_750_000_000_000;
  const driverNotif = buildAdminRegistrationNotification({
    name: 'كابتن عمر',
    phone: '01033334444',
    area: 'برج النور',
    role: 'مندوب عام',
  }, 'driver');
  assert.equal(driverNotif.kind, 'driver');
  const targets = collectAdminPushTargets({
    a1: { token: 'tok-1', enabled: true },
    a2: { token: 'tok-1' },
    a3: { token: 'tok-2', enabled: false },
  });
  assert.equal(targets.length, 1);
  const fcmMsg = buildAdminRegistrationFcmV1Message({
    token: 'tok-1',
    registrationId: 'dr_1',
    notification: driverNotif,
    adminUrls: {
      link: 'https://11xo.github.io/Registrations/',
      icon: 'https://11xo.github.io/Registrations/logo.webp',
      badge: 'https://11xo.github.io/Registrations/logo.webp',
    },
  });
  assert.equal(fcmMsg.message.data.tag, 'admin-reg-driver-dr_1');

  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: sa.json,
    ALLOWED_ORIGINS: 'https://11xo.github.io,https://localhost',
    FIREBASE_DATABASE_URL: 'https://family-4ff2a-default-rtdb.firebaseio.com',
    ADMIN_APP_ORIGIN: 'https://11xo.github.io/Registrations/',
  };
  const patches = [];
  const mockFetch = async (url, options = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'mock', expires_in: 3600 });
    if (url.endsWith('/driver_registrations/dr_1.json') && (!options.method || options.method === 'GET')) {
      return Response.json({ status: 'pending', name: 'كابتن عمر', phone: '01033334444', area: 'برج النور', role: 'مندوب عام', requestedAt: now - 1000 });
    }
    if (url.endsWith('/driver_registrations/dr_1.json') && options.method === 'PATCH') {
      patches.push({ url, body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    }
    if (url.endsWith('/admin_push_tokens.json') && (!options.method || options.method === 'GET')) {
      return Response.json({ adm1: { token: 'tok-live', enabled: true }, adm2: { token: 'tok-bad', enabled: true } });
    }
    if (url.endsWith('/admin_push_tokens.json') && options.method === 'PATCH') {
      patches.push({ url, body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    }
    if (url === 'https://fcm.googleapis.com/v1/projects/family-4ff2a/messages:send') {
      const sent = JSON.parse(options.body);
      if (sent.message.token === 'tok-bad') {
        return Response.json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 });
      }
      return Response.json({ name: 'ok' });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res = await (await handleRequest(new Request('https://worker.test/api/notify-admin-registration', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: 'dr_1', kind: 'driver' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now, useTokenCache: false })).json();
  assert.equal(res.status, 'sent');
  assert.equal(res.removedStaleTokens, 1);
  assert.ok(patches.some((p) => p.url.endsWith('/driver_registrations/dr_1.json') && p.body.adminPushSentAt === now));
  assert.ok(patches.some((p) => p.url.endsWith('/admin_push_tokens.json') && p.body.adm2 === null));
});

test('Worker /api/notify-customer-custom supports single and broadcast customer pushes', async () => {
  resetRecentOrdersForTest();
  clearAccessTokenCache();
  const sa = await generateTestServiceAccount();
  const now = 1_750_000_000_000;
  const notif = buildCustomCustomerNotification({ title: 'تنبيه', body: 'رسالة جديدة', type: 'warning' });
  assert.equal(notif.notifType, 'warning');
  const targets = collectCustomerPushTargets({
    '01011112222': { phone: '01011112222', area: 'اجا', fcmToken: 'tok-1' },
    '01033334444': { phone: '01033334444', area: 'برج النور', fcmToken: 'tok-2' },
  }, { targetType: 'area', area: 'اجا' });
  assert.equal(targets.length, 1);
  const built = buildAdminToCustomerFcmV1Message({
    token: 'tok-1',
    notificationId: 'n_1',
    notification: notif,
    customerUrls: { link: 'https://family-4ff2a.web.app/', icon: 'https://family-4ff2a.web.app/icons/logo-192.webp' },
  });
  assert.equal(built.message.data.event, 'admin_notification');

  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: sa.json,
    ALLOWED_ORIGINS: 'https://11xo.github.io,https://localhost',
    FIREBASE_DATABASE_URL: 'https://family-4ff2a-default-rtdb.firebaseio.com',
    CUSTOMER_APP_ORIGIN: 'https://family-4ff2a.web.app/',
  };
  const patches = [];
  const mockFetch = async (url, options = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'mock', expires_in: 3600 });
    if (url.endsWith('/blacklist.json')) return Response.json({});
    if (url.endsWith('/user_notifications/01011112222/n_1.json') && (!options.method || options.method === 'GET')) {
      return Response.json({ title: 'تنبيه', body: 'رسالة جديدة', type: 'warning', sentAt: now - 1000 });
    }
    if (url.endsWith('/user_notifications/01011112222/n_1.json') && options.method === 'PATCH') {
      patches.push(JSON.parse(options.body));
      return Response.json({ ok: true });
    }
    if (url.endsWith('/customers/01011112222/fcmToken.json')) return Response.json('tok-1');
    if (url.endsWith('/messages:send')) return Response.json({ name: 'ok' });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res = await (await handleRequest(new Request('https://worker.test/api/notify-customer-custom', {
    method: 'POST',
    headers: { Origin: 'https://11xo.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetType: 'single', phone: '01011112222', notificationId: 'n_1' }),
  }), env, { fetchImpl: mockFetch, nowMs: () => now, useTokenCache: false })).json();
  assert.equal(res.status, 'sent');
  assert.equal(patches[0].pushSentAt, now);
});
