import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function createFakeDom() {
  const els = new Map();
  const get = (id) => {
    if (!els.has(id)) {
      els.set(id, {
        id,
        innerText: '',
        innerHTML: '',
        src: '',
        style: { display: '', transform: '' },
        classList: {
          add() {},
          remove() {},
          toggle() {},
          contains() { return false; },
        },
        setAttribute() {},
        querySelector() { return { className: '' }; },
      });
    }
    return els.get(id);
  };
  return {
    get,
    document: {
      hidden: false,
      body: { style: {} },
      documentElement: { dataset: {} },
      getElementById: get,
      querySelectorAll: () => [],
      addEventListener() {},
    },
  };
}

function createFakeFirebase(rxRecords = {}) {
  const listeners = [];
  const detached = [];
  const onceCalls = [];

  function makeQuery(path, filter = null) {
    return {
      path,
      filter,
      orderByChild(child) {
        return makeQuery(path, { child, value: undefined });
      },
      equalTo(value) {
        return makeQuery(path, { child: filter?.child, value });
      },
      on(event, cb) {
        listeners.push({ path, filter, event, cb });
        return cb;
      },
      off(event, cb) {
        detached.push({ path, filter, event, cb });
      },
      async once() {
        onceCalls.push(path);
        const val = rxRecords[path] ?? null;
        return {
          exists: () => val !== null && val !== undefined,
          val: () => val,
          forEach: (fn) => {
            if (val && typeof val === 'object') {
              Object.entries(val).forEach(([k, v]) => fn({ key: k, val: () => v }));
            }
          },
        };
      },
    };
  }

  return {
    listeners,
    detached,
    onceCalls,
    db: { ref: (path) => makeQuery(path) },
  };
}

test('Driver-TEER uses indexed order queries, detaches duplicates, lazy-loads Rx, and paginates history', async () => {
  const fakeDom = createFakeDom();
  const fakeFb = createFakeFirebase({
    'order_rx_images/ord-rx-detached': { data: 'data:image/webp;base64,DETACHED123' },
  });
  const stored = {
    driver_data: JSON.stringify({
      key: 'drv1',
      name: 'كابتن',
      phone: '01012345678',
      area: 'برج النور',
      role: 'مندوب عام',
      settledDebt: 25,
    }),
  };

  const ctx = {
    console,
    scrollTo() {},
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout() {},
    navigator: {},
    localStorage: {
      getItem: (k) => stored[k] || null,
      setItem: (k, v) => { stored[k] = v; },
      removeItem: (k) => { delete stored[k]; },
    },
    location: { reload() {}, hash: '', search: '' },
    document: fakeDom.document,
    db: fakeFb.db,
    db2: fakeFb.db,
  };
  ctx.window = ctx;
  ctx.TeerNotifications = {
    ui: { init() {}, updateBellBadge() {}, renderCenter() {}, openCenter() {} },
    store: { load() {}, has: () => false },
    push: {
      isNative: () => false,
      readOrderIdFromLocation: () => '',
      initializeMessaging: async () => null,
      registerServiceWorker: async () => null,
      ingest() {},
    },
    config: {
      escapeHtml: (v) => String(v ?? ''),
      getDriverType: () => 'delegate',
      getOrderFilterType: (o) => o?.orderType || 'market',
      orderBelongsToDriver: (o) => o?.orderType !== 'trip' && !o?.isShipping,
      getCategoryMeta: () => ({ title: 'طلب جديد' }),
    },
  };

  const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, ctx);

  const ordersListeners = fakeFb.listeners.filter((l) => l.path === 'orders');
  assert.equal(ordersListeners.length, 2, 'Expected exactly 2 targeted order listeners');
  assert.equal(ordersListeners.some((l) => !l.filter), false, 'Root /orders listener must NOT exist');
  assert.ok(ordersListeners.some((l) => l.filter?.child === 'status' && l.filter?.value === 'ready_for_driver'));
  assert.ok(ordersListeners.some((l) => l.filter?.child === 'driverKey' && l.filter?.value === 'drv1'));

  const initialCount = fakeFb.listeners.length;
  ctx.startApp();
  assert.equal(fakeFb.detached.length, initialCount, 'Re-starting app must detach previous listeners');

  // Verify lazy Rx loading and legacy inline Rx compatibility.
  const myOrdersListener = fakeFb.listeners.filter((l) => l.path === 'orders' && l.filter?.child === 'driverKey').at(-1);
  const completedOrders = {};
  for (let i = 0; i < 25; i += 1) {
    completedOrders[`hist-${i}`] = {
      status: 'completed',
      orderType: 'market',
      type: 'طلب ماركت',
      driverKey: 'drv1',
      driverPhone: '01012345678',
      customerArea: 'برج النور',
      price: 50,
      time: 1000 + i,
    };
  }
  completedOrders['ord-rx-detached'] = {
    status: 'active',
    orderType: 'pharma',
    type: 'طلب صيدلية',
    hasRx: true,
    rxImageRef: 'order_rx_images/ord-rx-detached',
    driverKey: 'drv1',
    driverPhone: '01012345678',
    customerArea: 'برج النور',
    price: 30,
    time: 2000,
  };

  myOrdersListener.cb({
    forEach(fn) {
      Object.entries(completedOrders).forEach(([k, v]) => fn({ key: k, val: () => v }));
    },
  });

  // Settled debt should NOT have been re-read from Firebase when present on driverData.
  assert.equal(fakeFb.onceCalls.includes('providers/برج النور/drv1/settledDebt'), false);

  // Switch to orders -> history and confirm pagination caps at 20 initially.
  ctx.switchPage('orders');
  ctx.switchOrdersTab('history');
  const htmlPage1 = fakeDom.get('historyOrdersContainer').innerHTML;
  assert.ok(htmlPage1.includes('loadMoreHistoryOrders()'), 'Expected Load More button for >20 history items');
  assert.ok(htmlPage1.includes('متبقي 5'));
  ctx.loadMoreHistoryOrders();
  const htmlPage2 = fakeDom.get('historyOrdersContainer').innerHTML;
  assert.equal(htmlPage2.includes('loadMoreHistoryOrders()'), false, 'Expected Load More button gone after loading all 25');

  // Open detached prescription lazily.
  await ctx.openPrescriptionImage('ord-rx-detached');
  assert.equal(fakeDom.get('imageViewerImg').src, 'data:image/webp;base64,DETACHED123');
});
