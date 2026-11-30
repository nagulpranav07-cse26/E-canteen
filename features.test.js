const test = require('node:test'), assert = require('node:assert');
const os = require('os'), fs = require('fs'), path = require('path');
const { createApp } = require('../server');

test('accounts, cancel, payment, report', async () => {
  const server = createApp(fs.mkdtempSync(path.join(os.tmpdir(), 'ec-'))).listen(0);
  const base = 'http://localhost:' + server.address().port;
  const call = async (method, url, body, token) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  try {
    const staff = (await call('POST', '/api/login', { id: 'STAFF01', pin: '1234' })).data.token;
    assert.strictEqual((await call('POST', '/api/register', { name: 'Asha', password: '12' })).status, 400);
    const asha = (await call('POST', '/api/register', { name: 'Asha', password: 'secret1' })).data.token;
    assert.strictEqual((await call('POST', '/api/register', { name: 'asha', password: 'x1234' })).status, 409);
    assert.strictEqual((await call('POST', '/api/signin', { name: 'Asha', password: 'wrong' })).status, 401);
    assert.ok((await call('POST', '/api/signin', { name: 'asha', password: 'secret1' })).data.token);
    // a registered name needs sign-in
    assert.strictEqual((await call('POST', '/api/orders', { name: 'Asha', items: [{ id: 'm1', qty: 1 }] })).status, 401);
    const o1 = (await call('POST', '/api/orders', { items: [{ id: 'm1', qty: 2 }] }, asha)).data;
    const o2 = (await call('POST', '/api/orders', { items: [{ id: 'm2', qty: 1 }] }, asha)).data;
    assert.strictEqual(o1.name, 'Asha');
    assert.strictEqual((await call('GET', '/api/state?name=Asha')).data.orders.length, 0);
    assert.strictEqual((await call('GET', '/api/state?name=Asha', null, asha)).data.orders.length, 2);
    // cancel: owner only, and only before the kitchen starts or payment
    const ravi = (await call('POST', '/api/register', { name: 'Ravi', password: 'pass99' })).data.token;
    assert.strictEqual((await call('POST', '/api/orders/cancel', { id: o1.id }, ravi)).status, 403);
    assert.strictEqual((await call('POST', '/api/orders/cancel', { id: o1.id }, asha)).status, 200);
    assert.strictEqual((await call('POST', '/api/orders/cancel', { id: o1.id }, asha)).status, 400);
    // payment is staff only; paid orders cannot be cancelled
    assert.strictEqual((await call('POST', '/api/orders/paid', { id: o2.id }, asha)).status, 403);
    assert.strictEqual((await call('POST', '/api/orders/paid', { id: o2.id }, staff)).status, 200);
    assert.strictEqual((await call('POST', '/api/orders/cancel', { id: o2.id }, asha)).status, 400);
    // staff status updates keep working when the list contains cancelled orders
    const all = (await call('GET', '/api/state', null, staff)).data.orders;
    assert.strictEqual((await call('PUT', '/api/orders', all, staff)).status, 200);
    // payment QR settings: staff only; a student's "paid online" note is kept only when QR/UPI is set up
    assert.strictEqual((await call('PUT', '/api/pay', { qr: '', upi: 'canteen@upi' }, asha)).status, 403);
    assert.strictEqual((await call('PUT', '/api/pay', { qr: 'javascript:1', upi: '' }, staff)).status, 400);
    assert.strictEqual((await call('PUT', '/api/pay', { qr: 'data:image/png;base64,AAA', upi: 'canteen@upi' }, staff)).status, 200);
    assert.strictEqual((await call('GET', '/api/state')).data.pay.upi, 'canteen@upi');
    const o3 = (await call('POST', '/api/orders', { items: [{ id: 'm1', qty: 1 }], pay: { ref: 'T123' } }, asha)).data;
    assert.strictEqual(o3.pay.ref, 'T123');
    await call('POST', '/api/orders/cancel', { id: o3.id }, asha);
    // staff accounts: staff add and remove other staff; a removed account loses access at once
    assert.strictEqual((await call('POST', '/api/staff', { id: 'STAFF03', name: 'Mala', pin: '4321' }, asha)).status, 403);
    assert.strictEqual((await call('POST', '/api/staff', { id: 'x', name: 'Mala', pin: '4321' }, staff)).status, 400);
    assert.strictEqual((await call('POST', '/api/staff', { id: 'staff03', name: 'Mala', pin: '4321' }, staff)).status, 201);
    assert.strictEqual((await call('POST', '/api/staff', { id: 'STAFF03', name: 'Mala', pin: '4321' }, staff)).status, 409);
    const mala = (await call('POST', '/api/login', { id: 'STAFF03', pin: '4321' })).data.token;
    assert.ok(mala);
    assert.strictEqual((await call('GET', '/api/staff', null, mala)).data.length, 3);
    assert.strictEqual((await call('DELETE', '/api/staff?id=STAFF01', null, staff)).status, 400);
    assert.strictEqual((await call('DELETE', '/api/staff?id=STAFF03', null, staff)).status, 200);
    assert.strictEqual((await call('GET', '/api/staff', null, mala)).status, 403);
    // canteen timings: anyone can read them, only staff can change them
    assert.strictEqual((await call('GET', '/api/state')).data.timings.open, '08:00');
    assert.strictEqual((await call('PUT', '/api/timings', { open: '09:00', close: '18:00', closedDays: [0] }, asha)).status, 403);
    assert.strictEqual((await call('PUT', '/api/timings', { open: '18:00', close: '09:00', closedDays: [0] }, staff)).status, 400);
    assert.strictEqual((await call('PUT', '/api/timings', { open: '09:00', close: '18:00', closedDays: [0, 6, 9] }, staff)).status, 200);
    assert.deepStrictEqual((await call('GET', '/api/state')).data.timings, { open: '09:00', close: '18:00', closedDays: [0, 6], note: '' });
    // report ignores cancelled orders
    assert.strictEqual((await call('GET', '/api/report')).status, 403);
    const r = (await call('GET', '/api/report', null, staff)).data;
    assert.deepStrictEqual([r.orders, r.cancelled, r.revenue, r.collected], [3, 2, 40, 40]);
    assert.strictEqual(r.topItems[0].name, 'Idli Plate (3)');
  } finally { server.close(); }
});
