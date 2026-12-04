import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { openDb } from '../db.js';
import { createApp, seedAdmin, seedStaff, validDate } from '../server.js';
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

test('dates: only Monday-Saturday, from tomorrow to 60 days', () => {
  assert.equal(validDate(nextMonday), true);
  const sunday = new Date(Date.parse(nextMonday) - 864e5).toISOString().slice(0, 10);
  assert.equal(validDate(sunday), false);
  assert.equal(validDate(new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10)), false, 'today');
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
