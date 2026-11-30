const test = require('node:test'), assert = require('node:assert');
const os = require('os'), fs = require('fs'), path = require('path');
const { createApp } = require('../server');

test('ECANTEEN backend flow', async () => {
  const server = createApp(fs.mkdtempSync(path.join(os.tmpdir(), 'ec-'))).listen(0);
  const base = 'http://localhost:' + server.address().port;
  const call = async (method, url, body, token) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  try {
    const page = await fetch(base + '/');
    assert.strictEqual(page.status, 200);
    const s0 = await call('GET', '/api/state?name=Asha');
    assert.ok(s0.data.menu.length >= 8);
    assert.strictEqual((await call('POST', '/api/login', { id: 'STAFF01', pin: 'bad' })).status, 401);
    const staff = (await call('POST', '/api/login', { id: 'staff01', pin: '1234' })).data.token;
    assert.ok(staff);
    assert.strictEqual((await call('GET', '/api/me', null, staff)).data.name, 'Lakshmi');
    assert.strictEqual((await call('GET', '/api/me')).status, 401);
    // students cannot change the menu or order status
    assert.strictEqual((await call('PUT', '/api/menu', s0.data.menu)).status, 403);
    // order: price is taken from the server, not the client
    const food = s0.data.menu.find(m => m.on);
    const o = await call('POST', '/api/orders', { name: 'Asha', items: [{ id: food.id, qty: 2, price: 1 }] });
    assert.strictEqual(o.status, 201);
    assert.strictEqual(o.data.total, food.price * 2);
    assert.strictEqual((await call('POST', '/api/orders', { name: 'Asha', items: [] })).status, 400);
    const soldOut = s0.data.menu.find(m => !m.on);
    if (soldOut) assert.strictEqual((await call('POST', '/api/orders', { name: 'Asha', items: [{ id: soldOut.id, qty: 1 }] })).status, 400);
    // privacy: students only see their own orders; staff see all
    assert.strictEqual((await call('GET', '/api/state?name=Asha')).data.orders.length, 1);
    assert.strictEqual((await call('GET', '/api/state?name=Ravi')).data.orders.length, 0);
    const all = (await call('GET', '/api/state', null, staff)).data.orders;
    assert.strictEqual(all.length, 1);
    // staff updates status; cannot add or tamper with orders
    assert.strictEqual((await call('PUT', '/api/orders', [{ ...all[0], status: 'Preparing', total: 0 }], staff)).status, 200);
    const after = (await call('GET', '/api/state?name=Asha')).data.orders[0];
    assert.strictEqual(after.status, 'Preparing');
    assert.strictEqual(after.total, food.price * 2);
    assert.strictEqual((await call('PUT', '/api/orders', [{ ...all[0], status: 'Hacked' }], staff)).status, 400);
    // a new order arrives while staff still holds the old list: update must still work
    await call('POST', '/api/orders', { name: 'Ravi', items: [{ id: food.id, qty: 1 }] });
    assert.strictEqual((await call('PUT', '/api/orders', [{ ...all[0], status: 'Ready' }], staff)).status, 200);
    assert.strictEqual((await call('GET', '/api/state?name=Asha')).data.orders[0].status, 'Ready');
    assert.strictEqual((await call('GET', '/api/state?name=Ravi')).data.orders[0].status, 'Received');
    // staff adds a menu item (live challenge)
    const menu = [...s0.data.menu, { id: 'veg-sandwich', name: 'Veg Sandwich', price: 40, cat: 'Snacks', em: '', desc: 'Grilled', on: true }];
    assert.strictEqual((await call('PUT', '/api/menu', menu, staff)).status, 200);
    assert.ok((await call('GET', '/api/state')).data.menu.some(m => m.name === 'Veg Sandwich'));
    assert.strictEqual((await call('PUT', '/api/menu', [{ id: 'x', name: '', price: 5 }], staff)).status, 400);
  } finally { server.close(); }
});
