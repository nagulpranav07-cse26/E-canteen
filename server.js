const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const ST = ['Received', 'Preparing', 'Ready', 'Delivered'];
const SECRET = process.env.SECRET || 'dev-secret';
const STAFF = process.env.STAFF ? JSON.parse(process.env.STAFF) : { STAFF01: { pw: '1234', name: 'Lakshmi' }, STAFF02: { pw: '5678', name: 'Ravi' } };
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const mk = o => { const p = Buffer.from(JSON.stringify({ ...o, exp: Date.now() + 30 * 864e5 })).toString('base64url'); return p + '.' + sign(p); };
const rd = t => {
  if (!t) return null;
  const [p, s] = t.split('.'); if (!p || !s) return null;
  const a = Buffer.from(s), b = Buffer.from(sign(p));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url')); return o.exp > Date.now() ? o : null; } catch { return null; }
};
const hashPw = (pw, salt = crypto.randomBytes(8).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
const okPw = (pw, h) => { const a = Buffer.from(hashPw(pw, h.split(':')[0])), b = Buffer.from(h); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const IST = 19800000, day = t => new Date(t + IST).toISOString().slice(0, 10), sum = a => a.reduce((s, o) => s + o.total, 0);
const cleanMenu = a => {
  if (!Array.isArray(a) || a.length > 200) return null;
  const ids = new Set(), out = [];
  for (const m of a) {
    if (!m || typeof m.id !== 'string' || typeof m.name !== 'string' || !m.name.trim() || ids.has(m.id)) return null;
    const price = Number(m.price); if (!(price >= 0)) return null;
    ids.add(m.id);
    out.push({ id: m.id.slice(0, 40), name: m.name.trim().slice(0, 60), price, cat: String(m.cat || 'Other').slice(0, 30), em: String(m.em || '').slice(0, 8), desc: String(m.desc || '').slice(0, 200),
      img: typeof m.img === 'string' && m.img.length < 400000 && /^(data:image\/|https?:\/\/)/.test(m.img) ? m.img : '', on: m.on !== false });
  }
  return out;
};

function createApp(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'db.json');
  const db = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : { menu: JSON.parse(fs.readFileSync(path.join(__dirname, 'seed', 'menu.json'))), orders: [], seq: 100 };
  const save = () => { fs.writeFileSync(file + '.tmp', JSON.stringify(db)); fs.renameSync(file + '.tmp', file); };
  db.students = db.students || {};
  db.pay = db.pay || { qr: '', upi: '' };
  db.staff = db.staff || {};
  db.timings = db.timings || { open: '08:00', close: '17:00', closedDays: [0], note: '' };
  // accounts from the STAFF setting are always kept in sync; accounts added in the console are stored in the data file
  for (const [id, u] of Object.entries(STAFF)) db.staff[id.toUpperCase()] = { name: String(u.name || id), pw: hashPw(String(u.pw)), env: true };
  save();
  const fails = new Map();

  async function handle(req, res) {
    const send = (c, d) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    const url = new URL(req.url, 'http://x'), p = url.pathname, m = req.method;
    if (!p.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html')));
    }
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 6e6) return send(413, { error: 'Too large' }); }
    let b = {}; try { b = raw ? JSON.parse(raw) : {}; } catch { return send(400, { error: 'Bad JSON' }); }
    const tk = rd((req.headers.authorization || '').replace('Bearer ', '')), staff = tk && !tk.role && db.staff[tk.id] ? tk : null, stu = tk && tk.role === 'student' ? tk : null;
    // a registered student name is private: only that student (signed in) or staff can see or use it
    const canSee = n => staff || !db.students[n.toLowerCase()] || (stu && stu.name.toLowerCase() === n.toLowerCase());

    if (p === '/api/health') return send(200, { ok: true });
    if (p === '/api/me' && m === 'GET') return staff ? send(200, { id: staff.id, name: staff.name }) : send(401, { error: 'Not signed in' });
    if (p === '/api/login' && m === 'POST') {
      const ip = req.socket.remoteAddress, f = fails.get(ip);
      if (f && f.n >= 8 && Date.now() - f.t < 6e5) return send(429, { error: 'Too many attempts. Try later.' });
      const id = String(b.id || '').trim().toUpperCase(), u = db.staff[id];
      if (!u || !okPw(String(b.pin || ''), u.pw)) { fails.set(ip, { n: (f && Date.now() - f.t < 6e5 ? f.n : 0) + 1, t: Date.now() }); return send(401, { error: 'Wrong ID or PIN' }); }
      fails.delete(ip);
      return send(200, { token: mk({ id, name: u.name }), id, name: u.name });
    }
    if ((p === '/api/register' || p === '/api/signin') && m === 'POST') {
      const name = String(b.name || '').trim().slice(0, 40), pw = String(b.password || ''), k = name.toLowerCase();
      if (!name || pw.length < 4) return send(400, { error: 'Enter your name and a password of at least 4 characters' });
      if (p === '/api/register') { if (db.students[k]) return send(409, { error: 'That name already has an account. Sign in instead.' }); db.students[k] = { name, pw: hashPw(pw) }; save(); }
      else if (!db.students[k] || !okPw(pw, db.students[k].pw)) return send(401, { error: 'Wrong name or password' });
      return send(200, { token: mk({ role: 'student', name: db.students[k].name }), name: db.students[k].name });
    }
    if (p === '/api/staff') {
      if (!staff) return send(403, { error: 'Staff sign-in required' });
      if (m === 'GET') return send(200, Object.entries(db.staff).map(([id, u]) => ({ id, name: u.name, env: !!u.env })));
      if (m === 'POST') {
        const id = String(b.id || '').trim().toUpperCase(), name = String(b.name || '').trim().slice(0, 40), pin = String(b.pin || '');
        if (!/^[A-Z0-9_-]{3,20}$/.test(id)) return send(400, { error: 'Staff ID must be 3 to 20 letters or numbers' });
        if (!name) return send(400, { error: 'Enter the staff name' });
        if (pin.length < 4 || pin.length > 20) return send(400, { error: 'PIN must be 4 to 20 characters' });
        if (db.staff[id]) return send(409, { error: 'That staff ID already exists' });
        db.staff[id] = { name, pw: hashPw(pin) }; save(); return send(201, { id, name });
      }
      if (m === 'DELETE') {
        const id = String(url.searchParams.get('id') || '').toUpperCase(), u = db.staff[id];
        if (!u) return send(404, { error: 'Staff account not found' });
        if (id === staff.id) return send(400, { error: 'You cannot remove your own account' });
        if (u.env) return send(400, { error: 'This account is set on the server and cannot be removed here' });
        delete db.staff[id]; save(); return send(200, { ok: true });
      }
    }
    if (p === '/api/report' && m === 'GET') {
      if (!staff) return send(403, { error: 'Staff sign-in required' });
      const date = url.searchParams.get('date') || day(Date.now()), os = db.orders.filter(o => day(o.time) === date), live = os.filter(o => o.status !== 'Cancelled'), top = {};
      live.forEach(o => o.items.forEach(i => { top[i.name] = (top[i.name] || 0) + i.qty; }));
      return send(200, { date, orders: os.length, cancelled: os.length - live.length, revenue: sum(live), collected: sum(live.filter(o => o.paid)),
        topItems: Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, qty]) => ({ name, qty })) });
    }
    if (p === '/api/orders/cancel' && m === 'POST') {
      const o = db.orders.find(x => x.id === b.id); if (!o) return send(404, { error: 'Order not found' });
      const mine = stu ? stu.name.toLowerCase() === o.name.toLowerCase() : !db.students[o.name.toLowerCase()] && String(b.name || '').trim().toLowerCase() === o.name.toLowerCase();
      if (!staff && !mine) return send(403, { error: 'This is not your order' });
      if (o.status !== 'Received' || o.paid) return send(400, { error: 'Too late to cancel: the kitchen has started or it is paid' });
      o.status = 'Cancelled'; save(); return send(200, { ok: true });
    }
    if (p === '/api/orders/paid' && m === 'POST') {
      if (!staff) return send(403, { error: 'Staff sign-in required' });
      const o = db.orders.find(x => x.id === b.id); if (!o || o.status === 'Cancelled') return send(400, { error: 'Cannot mark this order paid' });
      o.paid = true; save(); return send(200, { ok: true });
    }
    if (p === '/api/state' && m === 'GET') {
      const name = (url.searchParams.get('name') || '').trim().toLowerCase();
      const orders = staff ? db.orders : name && canSee(name) ? db.orders.filter(o => o.name.toLowerCase() === name) : [];
      return send(200, { menu: db.menu, orders, pay: db.pay, timings: db.timings });
    }
    if (p === '/api/orders' && m === 'POST') {
      const name = stu ? stu.name : String(b.name || '').trim().slice(0, 40);
      if (!name) return send(400, { error: 'Enter your name or roll number first' });
      if (!canSee(name)) return send(401, { error: 'This name has an account. Please sign in to order.' });
      if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) return send(400, { error: 'Cart is empty' });
      const items = [];
      for (const it of b.items) {
        const f = db.menu.find(x => x.id === it.id), qty = Number(it.qty);
        if (!f || !f.on) return send(400, { error: (f ? f.name : 'An item') + ' is sold out' });
        if (!Number.isInteger(qty) || qty < 1 || qty > 20) return send(400, { error: 'Quantity must be 1 to 20' });
        items.push({ id: f.id, name: f.name, price: f.price, qty });
      }
      const o = { id: 'o' + Date.now() + Math.random().toString(36).slice(2, 6), token: ++db.seq, name, items, total: items.reduce((s, i) => s + i.price * i.qty, 0), note: String(b.note || '').trim().slice(0, 200), pay: b.pay && (db.pay.qr || db.pay.upi) ? { ref: String(b.pay.ref || '').trim().slice(0, 60) } : null, status: 'Received', paid: false, time: Date.now() };
      db.orders.push(o); save();
      return send(201, o);
    }
    if (p === '/api/timings' && m === 'PUT') {
      if (!staff) return send(403, { error: 'Staff sign-in required' });
      const hm = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (!hm.test(b.open) || !hm.test(b.close) || b.close <= b.open) return send(400, { error: 'Closing time must be after opening time' });
      if (!Array.isArray(b.closedDays)) return send(400, { error: 'Invalid days' });
      const cd = [...new Set(b.closedDays.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort();
      db.timings = { open: b.open, close: b.close, closedDays: cd, note: '' }; save(); return send(200, { ok: true });
    }
    if (p === '/api/pay' && m === 'PUT') {
      if (!staff) return send(403, { error: 'Staff sign-in required' });
      const qr = typeof b.qr === 'string' && b.qr.length < 900000 && (b.qr === '' || /^data:image\//.test(b.qr)) ? b.qr : null;
      if (qr === null) return send(400, { error: 'Invalid QR image' });
      db.pay = { qr, upi: String(b.upi || '').trim().slice(0, 60) }; save(); return send(200, { ok: true });
    }
    if (p === '/api/menu' && m === 'PUT') {
      if (!staff) return send(403, { error: 'Staff sign-in required' });
      const menu = cleanMenu(b); if (!menu) return send(400, { error: 'Invalid menu' });
      db.menu = menu; save(); return send(200, { ok: true });
    }
    if (p === '/api/orders' && m === 'PUT') {
      if (!staff) return send(403, { error: 'Staff sign-in required' });
      if (!Array.isArray(b) || b.length > 2000) return send(400, { error: 'Orders can only change status' });
      // match by id so a staff screen that is a few seconds behind (a new order arrived meanwhile) still works
      const upd = new Map();
      for (const x of b) { if (!x || typeof x.id !== 'string' || x.status === 'Cancelled') continue; if (!ST.includes(x.status)) return send(400, { error: 'Invalid status' }); upd.set(x.id, x.status); }
      db.orders = db.orders.map(o => upd.has(o.id) && o.status !== 'Cancelled' ? { ...o, status: upd.get(o.id) } : o);
      save(); return send(200, { ok: true });
    }
    send(404, { error: 'Not found' });
  }
  return http.createServer((q, r) => handle(q, r).catch(e => { r.writeHead(500); r.end(JSON.stringify({ error: e.message })); }));
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  createApp(process.env.DATA_DIR || path.join(__dirname, 'data')).listen(port, () => console.log('ECANTEEN running on port ' + port));
}
module.exports = { createApp };
