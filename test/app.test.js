import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { openDb } from '../db.js';
import { createApp, seedAdmin, seedStaff, validDate, validateBooking } from '../server.js';
import { sendReminders, sendEmail, notifyCustomer, messages, ampm } from '../notify.js';

// Only the database address: the rest of .env could send real messages.
process.env.DATABASE_URL ||= parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8')).DATABASE_URL;
// Each database is a throwaway schema, so the tests never touch the real tables.
const schemas = [];
const testDb = async () => {
  const schema = `test_${process.pid}_${Date.now()}_${schemas.length}`;
  const d = await openDb(schema);
  schemas.push([d, schema]);
  return d;
};

let db, server, base, cookie = '';
const nextMonday = (() => { // a bookable Monday 7-13 days ahead (Santo Domingo time)
  const d = new Date(Date.now() - 4 * 3600e3 + 7 * 864e5);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
})();
const booking = (o = {}) => ({ name: 'Ana Pérez', phone: '+1 809 555 1234', email: 'ana@test.do', address: 'Calle 1 #2, Piantini',
  property_type: 'residencial', service: 'general', rooms: 2, bathrooms: 1, date: nextMonday, time: '08:00', consent: true, ...o });
const req = (path, { method = 'GET', body, headers = {} } = {}) => fetch(base + path, {
  method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
  body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });

before(async () => {
  db = await testDb();
  await seedAdmin(db, 'dueno', 'una-clave-larga-123');
  server = createApp(db, { secret: 'test-secret', bookingLimit: 1000 }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  for (const [d, schema] of schemas) { await d.query(`DROP SCHEMA ${schema} CASCADE`); await d.end(); }
});

test('dates: only Monday-Saturday, from today to 60 days', () => {
  assert.equal(validDate(nextMonday), true);
  const sunday = new Date(Date.parse(nextMonday) - 864e5).toISOString().slice(0, 10);
  assert.equal(validDate(sunday), false);
  const today = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
  assert.equal(validDate(today), new Date(today + 'T00:00:00Z').getUTCDay() !== 0, 'today is bookable unless Sunday');
  assert.equal(validDate(new Date(Date.now() - 4 * 3600e3 - 864e5).toISOString().slice(0, 10)), false, 'yesterday');
  assert.equal(validDate('2026-02-31'), false);
  assert.equal(validDate('2099-01-05'), false, 'too far');
  assert.equal(validDate("2026-01-01' OR 1=1"), false);
});

test('no active staff: every slot is full', async () => {
  const { slots } = await (await req(`/api/availability?date=${nextMonday}`)).json();
  assert.deepEqual(slots.map(s => s.free), Array(13).fill(0));
  assert.equal((await req('/api/bookings', { method: 'POST', body: booking() })).status, 409);
});

test('admin API needs login', async () => {
  assert.equal((await req('/api/admin/bookings')).status, 401);
  assert.equal((await req('/api/admin/login', { method: 'POST', body: { username: 'dueno', password: 'mal' } })).status, 401);
  const r = await req('/api/admin/login', { method: 'POST', body: { username: 'dueno', password: 'una-clave-larga-123' } });
  assert.equal(r.status, 200);
  const set = r.headers.get('set-cookie');
  assert.match(set, /HttpOnly/i); assert.match(set, /SameSite=Strict/i);
  cookie = set.split(';')[0];
  assert.equal((await req('/api/admin/me')).status, 200);
});

test('forged session cookie is rejected', async () => {
  const r = await fetch(base + '/api/admin/me', { headers: { Cookie: 'aura_session=1.9999999999999.forged' } });
  assert.equal(r.status, 401);
});

test('booking: capacity = active employees, full slot disabled, auto-confirmed', async () => {
  for (const name of ['Luis', 'María']) assert.equal((await req('/api/admin/employees', { method: 'POST', body: { name } })).status, 201);
  const a = await req('/api/bookings', { method: 'POST', body: booking() });
  assert.equal(a.status, 201);
  const ja = await a.json();
  assert.match(ja.code, /^AC-[A-Z0-9]{6}$/); assert.equal(ja.status, 'confirmado');
  assert.equal((await req('/api/bookings', { method: 'POST', body: booking({ email: 'b@test.do' }) })).status, 201);
  assert.equal((await req('/api/bookings', { method: 'POST', body: booking({ email: 'c@test.do' }) })).status, 409);
  const { slots } = await (await req(`/api/availability?date=${nextMonday}`)).json();
  assert.equal(slots.length, 13, 'every hour from 07:00 to 19:00');
  assert.equal(slots[0].time, '07:00'); assert.equal(slots.at(-1).time, '19:00');
  assert.deepEqual(slots.filter(s => s.free === 0).map(s => s.time), ['08:00']);
  assert.ok(slots.every(s => s.time === '08:00' || s.free === 2));
});

test('two clients racing for the last place: exactly one wins', async () => {
  const rs = await Promise.all(['x@t.do', 'y@t.do', 'z@t.do'].map(email => req('/api/bookings', { method: 'POST', body: booking({ email, time: '11:00' }) })));
  assert.deepEqual(rs.map(r => r.status).sort(), [201, 201, 409]);
});

test('booking validation at the server', async () => {
  const r = await req('/api/bookings', { method: 'POST', body: booking({ consent: false, email: 'nope', time: '09:30', rooms: -1, service: 'x' }) });
  assert.equal(r.status, 400);
  assert.deepEqual((await r.json()).fields.sort(), ['consent', 'email', 'rooms', 'service', 'time']);
  assert.equal((await req('/api/bookings', { method: 'POST', body: 'name=x', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
  assert.equal((await req('/api/bookings', { method: 'POST', body: '{bad json' })).status, 400);
});

test('admin: assign employee, no double assignment, completed frees slot and sends review', async () => {
  const list = await (await req(`/api/admin/bookings?date=${nextMonday}&status=confirmado`)).json();
  const at8 = list.filter(b => b.time === '08:00');
  assert.equal(at8.length, 2);
  assert.match(at8[0].wa, /^https:\/\/wa\.me\/18095551234\?text=/);
  const emps = await (await req('/api/admin/employees')).json();
  let r = await req(`/api/admin/bookings/${at8[0].id}`, { method: 'PATCH', body: { employee_id: emps[0].id, status: 'en_proceso' } });
  assert.equal(r.status, 200); assert.equal((await r.json()).employee, emps[0].name);
  r = await req(`/api/admin/bookings/${at8[1].id}`, { method: 'PATCH', body: { employee_id: emps[0].id } });
  assert.equal(r.status, 409); assert.equal((await r.json()).error, 'employee_busy');
  assert.equal((await req(`/api/admin/bookings/${at8[0].id}`, { method: 'PATCH', body: { status: 'volando' } })).status, 400);
  // CSRF guard: a non-JSON change is refused even with a valid cookie
  assert.equal((await req(`/api/admin/bookings/${at8[0].id}`, { method: 'PATCH', body: 'status=cancelado', headers: { 'Content-Type': 'text/plain' } })).status, 415);
  r = await req(`/api/admin/bookings/${at8[0].id}`, { method: 'PATCH', body: { status: 'completado' } });
  assert.equal((await r.json()).review_sent, 1);
  const { slots } = await (await req(`/api/availability?date=${nextMonday}`)).json();
  assert.equal(slots.find(s => s.time === '08:00').free, 1, 'completed job frees a place');
  const log = await (await req('/api/admin/contacts')).json();
  assert.ok(log.some(c => c.kind === 'review' && c.channel === 'email'));
  assert.ok(log.some(c => c.kind === 'confirm' && c.channel === 'email'));
  assert.ok(!log.some(c => c.channel === 'whatsapp'), 'WhatsApp is manual only');
});

test('inactive employee lowers capacity', async () => {
  const emps = await (await req('/api/admin/employees')).json();
  assert.equal((await req(`/api/admin/employees/${emps[1].id}`, { method: 'PATCH', body: { active: false } })).status, 200);
  const { slots } = await (await req(`/api/availability?date=${nextMonday}`)).json();
  assert.equal(slots[2].free, 1);
});

test('deleting an employee keeps their bookings, unassigned', async () => {
  const { id } = await (await req('/api/admin/employees', { method: 'POST', body: { name: 'Temporal' } })).json();
  const { rows: [b] } = await db.query('SELECT id, employee_id FROM bookings LIMIT 1');
  await db.query('UPDATE bookings SET employee_id = $1 WHERE id = $2', [id, b.id]);
  const del = () => req(`/api/admin/employees/${id}`, { method: 'DELETE', body: {} });
  assert.equal((await del()).status, 200);
  assert.equal((await db.query('SELECT employee_id FROM bookings WHERE id = $1', [b.id])).rows[0].employee_id, null);
  assert.equal((await del()).status, 404);
  await db.query('UPDATE bookings SET employee_id = $1 WHERE id = $2', [b.employee_id, b.id]);
});

test('reminders go once, the day before', async () => {
  const dayBefore = new Date(Date.parse(nextMonday + 'T12:00:00Z') - 864e5); // noon the day before, UTC
  const n = await sendReminders(db, dayBefore);
  assert.ok(n >= 1);
  assert.equal(await sendReminders(db, dayBefore), 0);
});

test('security headers, no private files served, no reviews without key', async () => {
  const r = await req('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-powered-by'), null);
  for (const p of ['/data/aura.db', '/.env', '/server.js', '/../server.js']) assert.notEqual((await req(p)).status, 200, p);
  assert.deepEqual(await (await req('/api/reviews')).json(), { reviews: [] });
});

test('SMTP settings loaded after startup are used', async () => {
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1' }); // nothing listens there: trying to send fails
  try { assert.equal(await sendEmail(db, 'a@test.do', { subject: 's', text: 't' }, { kind: 'test' }), 'failed'); }
  finally { delete process.env.SMTP_HOST; delete process.env.SMTP_PORT; }
});

test('logout ends the session', async () => {
  await req('/api/admin/logout', { method: 'POST', body: {} });
  cookie = '';
  assert.equal((await req('/api/admin/me')).status, 401);
});

test('a later booking with the same email cannot change an earlier booking contact', async () => {
  const { createBooking, getBooking } = await import('../db.js');
  const d = await testDb();
  await d.query("INSERT INTO employees (name) VALUES ('A'), ('B')");
  const first = await createBooking(d, { ...booking(), notes: '', lang: 'es' });
  await createBooking(d, { ...booking(), phone: '+1 829 000 0000', name: 'Otro', notes: '', lang: 'es' });
  assert.equal((await getBooking(d, first.id)).phone, '+1 809 555 1234');
});

test('seeded staff: a full slot on one day leaves the other days free', async () => {
  const { createBooking, availability } = await import('../db.js');
  const d = await testDb();
  await seedStaff(d, 2); await seedStaff(d, 2); // second call does nothing
  assert.equal((await d.query('SELECT COUNT(*)::int n FROM employees')).rows[0].n, 2);
  for (const email of ['a@t.do', 'b@t.do']) assert.ok(await createBooking(d, { ...booking({ email }), notes: '', lang: 'es' }));
  assert.equal(await createBooking(d, { ...booking({ email: 'c@t.do' }), notes: '', lang: 'es' }), null);
  assert.deepEqual((await availability(d, nextMonday)).map(s => s.free), [2, 0, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
  const tuesday = new Date(Date.parse(nextMonday) + 864e5).toISOString().slice(0, 10);
  assert.deepEqual((await availability(d, tuesday)).map(s => s.free), Array(13).fill(2));
});

test('times show as AM/PM in emails; 07:00 and 19:00 are bookable, 06:00 and 20:00 are not', async () => {
  assert.equal(ampm('07:00'), '07:00 AM'); assert.equal(ampm('12:00'), '12:00 PM'); assert.equal(ampm('19:00'), '07:00 PM');
  const b = { name: 'Ana', code: 'AC-X', service: 'muebles', date: '2026-12-10', time: '14:00', address: 'Calle 1', lang: 'es' };
  assert.match(messages.confirm(b).text, /a las 02:00 PM/); assert.match(messages.confirm(b).text, /Sofás, muebles y colchones/);
  assert.match(messages.confirm({ ...b, lang: 'en' }).text, /at 02:00 PM/);
  for (const [time, status] of [['07:00', 201], ['19:00', 201], ['06:00', 400], ['20:00', 400]])
    assert.equal((await req('/api/bookings', { method: 'POST', body: booking({ email: `h${time.slice(0, 2)}@t.do`, time, service: 'muebles' }) })).status, status, time);
});

test('review email: never sent without the Google link, carries the link when set', async () => {
  const d = await testDb();
  const b = { id: null, customer_id: null, name: 'Ana', email: 'ana@t.do', code: 'AC-R', lang: 'es' };
  const saved = process.env.GOOGLE_REVIEW_URL;
  try {
    delete process.env.GOOGLE_REVIEW_URL;
    await notifyCustomer(d, b, 'review');
    let { rows } = await d.query("SELECT status, detail FROM contacts WHERE kind = 'review'");
    assert.equal(rows.length, 1); assert.equal(rows[0].status, 'skipped'); assert.match(rows[0].detail, /GOOGLE_REVIEW_URL/);
    process.env.GOOGLE_REVIEW_URL = 'https://g.page/r/test/review';
    assert.match(messages.review(b).text, /https:\/\/g\.page\/r\/test\/review/);
    await notifyCustomer(d, b, 'review'); // no SMTP in tests: logged as an email, not sent
    ({ rows } = await d.query("SELECT detail FROM contacts WHERE kind = 'review' ORDER BY id"));
    assert.equal(rows.length, 2); assert.doesNotMatch(rows[1].detail, /GOOGLE_REVIEW_URL/);
  } finally { if (saved === undefined) delete process.env.GOOGLE_REVIEW_URL; else process.env.GOOGLE_REVIEW_URL = saved; }
});

test('same day: only hours not yet started; a job en_proceso keeps its employee out until completado or cancelado', async () => {
  const { createBooking, availability, assignEmployee } = await import('../db.js');
  const d = await testDb();
  await seedStaff(d, 2);
  const at = hhmm => Date.parse(`${nextMonday}T${hhmm}:00Z`) + 4 * 3600e3; // that Monday, hh:mm in Santo Domingo
  const now = at('10:30');
  const free = async () => Object.fromEntries((await availability(d, nextMonday, now)).map(s => [s.time, s.past ? 'past' : s.free]));
  let f = await free();
  assert.deepEqual([f['07:00'], f['10:00'], f['11:00'], f['19:00']], ['past', 'past', 2, 2]);
  // the server refuses an hour that already started, and accepts the next one
  assert.ok(validateBooking(booking({ time: '10:00' }), now).errors.includes('time'));
  assert.deepEqual(validateBooking(booking({ time: '11:00' }), now).errors, []);
  assert.equal(await createBooking(d, { ...booking({ time: '09:00' }), notes: '', lang: 'es' }, now), null, 'past hour');
  // a job booked earlier is already under way: its employee is out for every hour left today
  const job = await createBooking(d, { ...booking({ email: 'job@t.do', time: '12:00' }), notes: '', lang: 'es' }, at('07:00'));
  const [emp] = (await d.query('SELECT id FROM employees ORDER BY id')).rows;
  assert.equal(await assignEmployee(d, job.id, emp.id), null);
  await d.query("UPDATE bookings SET status = 'en_proceso' WHERE id = $1", [job.id]);
  f = await free();
  assert.deepEqual([f['11:00'], f['12:00'], f['18:00']], [1, 1, 1]);
  assert.ok(await createBooking(d, { ...booking({ email: 'n1@t.do', time: '15:00' }), notes: '', lang: 'es' }, now), 'one agent still free');
  assert.equal(await createBooking(d, { ...booking({ email: 'n2@t.do', time: '15:00' }), notes: '', lang: 'es' }, now), null, 'both agents taken at 15:00');
  // marked completado: the employee is free again right away
  await d.query("UPDATE bookings SET status = 'completado' WHERE id = $1", [job.id]);
  f = await free();
  assert.deepEqual([f['11:00'], f['15:00'], f['18:00']], [2, 1, 2]);
  // other days are not affected by today's jobs
  assert.ok((await availability(d, nextMonday, at('10:30') - 864e5)).every(s => !s.past));
});

test('security: one plain email address only; a password change ends old sessions', async () => {
  for (const email of ['a,victima@x.com', '"x"@b.com', 'a@b.com;c@d.com', 'a@b', 'a b@c.com', '<a@b.com>'])
    assert.ok(validateBooking(booking({ email })).errors.includes('email'), email);
  for (const email of ['ana.perez+casa@gmail.com', 'info@acauracleaning.com', 'x_y-z@mail.co.do'])
    assert.ok(!validateBooking(booking({ email })).errors.includes('email'), email);
  const d = await testDb();
  await seedAdmin(d, 'jefa', 'primera-clave-123');
  const srv = createApp(d, { secret: 'otro-secreto' }).listen(0);
  await new Promise(r => srv.once('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const login = await fetch(url + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'jefa', password: 'primera-clave-123' }) });
    const c = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(url + '/api/admin/me', { headers: { Cookie: c } })).status, 200);
    await seedAdmin(d, 'jefa', 'segunda-clave-456'); // what add-admin.js does
    assert.equal((await fetch(url + '/api/admin/me', { headers: { Cookie: c } })).status, 401, 'old session ended');
  } finally { srv.close(); }
});

test('security: the rate limit follows X-Real-IP behind Railway, never X-Forwarded-For', async () => {
  const { rateLimit, clientIp } = await import('../security.js');
  const fake = h => ({ ip: '10.0.0.1', get: k => h[k.toLowerCase()] });
  const saved = process.env.TRUST_PROXY;
  try {
    process.env.TRUST_PROXY = '1';
    assert.equal(clientIp(fake({ 'x-real-ip': '200.1.2.3', 'x-forwarded-for': '9.9.9.9' })), '200.1.2.3');
    const limit = rateLimit({ windowMs: 60e3, max: 2 }); let blocked = 0;
    const res = { status: () => ({ json: () => { blocked++; } }) };
    for (let i = 0; i < 3; i++) limit(fake({ 'x-real-ip': '200.1.2.3', 'x-forwarded-for': `9.9.9.${i}` }), res, () => {});
    assert.equal(blocked, 1, 'changing X-Forwarded-For does not reset the count');
    limit(fake({ 'x-real-ip': '200.9.9.9' }), res, () => {});
    assert.equal(blocked, 1, 'another visitor has their own count');
    delete process.env.TRUST_PROXY;
    assert.equal(clientIp(fake({ 'x-real-ip': '200.1.2.3' })), '10.0.0.1', 'without a proxy the header is ignored');
  } finally { if (saved === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = saved; }
});

test('admin: Excel export of customers by day and by month; customer text never becomes a formula', async () => {
  const { rows: [c] } = await db.query("INSERT INTO customers (name, phone, email) VALUES ('Excel', '809', 'excel@test.do') RETURNING id");
  const code = 'AC-EXCEL1';
  await db.query(`INSERT INTO bookings (code, customer_id, name, phone, email, address, property_type, service, rooms, bathrooms, date, time, notes)
    VALUES ($1, $2, '=HYPERLINK("http://x")', '809', 'excel@test.do', 'Calle 1', 'residencial', 'muebles', 3, 2, $3, '11:00', '<b>&</b>')`, [code, c.id, nextMonday]);
  assert.equal((await fetch(`${base}/api/admin/export?period=day&date=${nextMonday}`)).status, 401, 'needs login');
  const login = await req('/api/admin/login', { method: 'POST', body: { username: 'dueno', password: 'una-clave-larga-123' } });
  cookie = login.headers.get('set-cookie').split(';')[0];
  for (const [q, name] of [[`period=day&date=${nextMonday}`, nextMonday], [`period=month&month=${nextMonday.slice(0, 7)}`, nextMonday.slice(0, 7)]]) {
    const r = await req(`/api/admin/export?${q}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /spreadsheetml\.sheet/);
    assert.equal(r.headers.get('content-disposition'), `attachment; filename="clientes-${name}.xlsx"`);
    const text = Buffer.from(await r.arrayBuffer()).toString('utf8');
    assert.ok(text.startsWith('PK'), 'a zip file');
    assert.ok(text.includes(code) && text.includes('excel@test.do') && text.includes('11:00 AM') && text.includes('Sofás y muebles'));
    assert.ok(text.includes('=HYPERLINK(&quot;http://x&quot;)') && text.includes('&lt;b&gt;&amp;&lt;/b&gt;'), 'escaped, stored as text');
    assert.ok(!/<f>/.test(text), 'no formulas');
  }
  const other = await (await req('/api/admin/export?period=day&date=2001-01-01')).arrayBuffer();
  assert.ok(!Buffer.from(other).toString('utf8').includes(code), 'other days are not included');
  for (const q of ['period=week', 'period=day&date=2026-1-5', "period=month&month=2026-13", "period=day&date=2026-01-01' OR 1=1"])
    assert.equal((await req(`/api/admin/export?${q}`)).status, 400, q);
});

test('admin changes the password with a code sent by email', async () => {
  const d = await testDb();
  await seedAdmin(d, 'encargado', 'clave-vieja-12345');
  const sent = [];
  const mail = { to: () => 'reservas@acauracleaning.com', send: async (_db, to, username, code) => { sent.push({ to, username, code }); return 'sent'; } };
  const srv = createApp(d, { secret: 's2', mail }).listen(0);
  await new Promise(r => srv.once('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}/api/admin/`;
  const post = (path, body, ck) => fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(ck ? { Cookie: ck } : {}) }, body: JSON.stringify(body) });
  const login = async pw => { const r = await post('login', { username: 'encargado', password: pw }); return r.ok ? r.headers.get('set-cookie').split(';')[0] : null; };
  try {
    const ck = await login('clave-vieja-12345'), other = await login('clave-vieja-12345');
    assert.ok(ck);
    assert.equal((await post('password', { current: 'clave-vieja-12345', next: 'corta' }, ck)).status, 400);
    assert.equal((await (await post('password', { current: 'mala-clave-0000', next: 'clave-nueva-67890' }, ck)).json()).error, 'bad_current');
    assert.equal(sent.length, 0, 'no email before the current password checks out');
    assert.equal((await post('password', { current: 'x', next: 'clave-nueva-67890' })).status, 401, 'needs a session');
    const r = await post('password', { current: 'clave-vieja-12345', next: 'clave-nueva-67890' }, ck);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).sentTo, 'r•••@acauracleaning.com');
    assert.equal(sent.length, 1); assert.match(sent[0].code, /^\d{6}$/); assert.equal(sent[0].username, 'encargado');
    assert.ok(await login('clave-vieja-12345'), 'nothing changes until the code is confirmed');
    const wrong = sent[0].code === '000000' ? '111111' : '000000';
    assert.equal((await (await post('password/confirm', { code: wrong }, ck)).json()).error, 'bad_code');
    const ok = await post('password/confirm', { code: sent[0].code }, ck);
    assert.equal(ok.status, 200);
    const fresh = ok.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(url + 'me', { headers: { Cookie: fresh } })).status, 200, 'this panel stays open');
    assert.equal((await fetch(url + 'me', { headers: { Cookie: other } })).status, 401, 'other sessions end');
    assert.equal(await login('clave-vieja-12345'), null);
    assert.ok(await login('clave-nueva-67890'));
    assert.equal((await (await post('password/confirm', { code: sent[0].code }, fresh)).json()).error, 'expired', 'a code works once');
  } finally { srv.close(); }
});
