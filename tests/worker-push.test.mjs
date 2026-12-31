import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFcmV1Message,
  buildOrderNotification,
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
  assert.ok(patches.some((item) => item.url.includes('/d2.json') && item.body.fcmToken === null));
});

test('isInvalidTokenError detects UNREGISTERED and INVALID_ARGUMENT responses only', () => {
  assert.equal(isInvalidTokenError(404, { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), true);
  assert.equal(isInvalidTokenError(400, { error: { details: [{ errorCode: 'INVALID_ARGUMENT' }] } }), true);
  assert.equal(isInvalidTokenError(500, { error: { status: 'INTERNAL' } }), false);
});
