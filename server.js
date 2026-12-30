import express from 'express';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { openDb, copyFrom, availability, createBooking, getBooking, listBookings, assignEmployee, deleteEmployee, slotPassed, SLOTS, STATUSES } from './db.js';
import { hashPassword, checkPassword, makeSession, readSession, passStamp, DUMMY_HASH, cookieOpts, rateLimit, securityHeaders } from './security.js';
import { notifyCustomer, notifyAdmin, sendReminders, sendBackup, sendEmail, googleReviews, waLink, messages, ampm } from './notify.js';
import { toXlsx } from './xlsx.js';

const PROPERTY_TYPES = ['residencial', 'airbnb', 'oficina', 'comercio', 'area_publica'];
const SERVICES = ['general', 'profunda', 'airbnb', 'post_obra', 'ventanas', 'aire', 'mantenimiento', 'muebles'];
const BOOK_AHEAD_DAYS = 60;
// Excel export: one row per booking, in the panel's words.
const EXPORT_COLUMNS = [
  { key: 'code', header: 'Código', width: 13 }, { key: 'date', header: 'Fecha del servicio', width: 17 }, { key: 'time', header: 'Hora', width: 11 },
  { key: 'status', header: 'Estado', width: 13 }, { key: 'name', header: 'Cliente', width: 26 }, { key: 'phone', header: 'Teléfono', width: 18 },
  { key: 'email', header: 'Correo', width: 30 }, { key: 'address', header: 'Dirección', width: 40 }, { key: 'property_type', header: 'Tipo de propiedad', width: 18 },
  { key: 'service', header: 'Servicio', width: 22 }, { key: 'rooms', header: 'Habitaciones', width: 13 }, { key: 'bathrooms', header: 'Baños', width: 8 },
  { key: 'employee', header: 'Empleado', width: 20 }, { key: 'notes', header: 'Notas', width: 40 }, { key: 'created_at', header: 'Reservó el', width: 17 },
];
const EXPORT_STATUS = { pendiente: 'Pendiente', confirmado: 'Confirmado', en_proceso: 'En proceso', completado: 'Completado', cancelado: 'Cancelado' };
const EXPORT_SERVICE = { general: 'Limpieza general', profunda: 'Limpieza profunda', airbnb: 'Cambio de huéspedes', post_obra: 'Post-obra / mudanza',
  ventanas: 'Ventanas y fachadas', aire: 'Aires acondicionados', mantenimiento: 'Mantenimiento', muebles: 'Sofás y muebles' };
const EXPORT_PROPERTY = { residencial: 'Residencial', airbnb: 'Airbnb', oficina: 'Oficina', comercio: 'Comercio', area_publica: 'Área pública' };

// Today in Santo Domingo (UTC-4 all year).
const sdToday = (now = Date.now()) => new Date(now - 4 * 3600e3).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

export function validDate(date, now) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || isNaN(Date.parse(date + 'T00:00:00Z'))) return false;
  if (new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) return false; // rejects 2026-02-31
  const today = sdToday(now);
  // today too (only the hours not yet started: see validateBooking); never Sunday
  return date >= today && date <= addDays(today, BOOK_AHEAD_DAYS) && new Date(date + 'T00:00:00Z').getUTCDay() !== 0;
}

const str = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max ? v.trim() : null;
const int = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

export function validateBooking(body, now) {
  const errors = [];
  const b = {
    name: str(body.name, 80), phone: str(body.phone, 20), email: str(body.email, 120), address: str(body.address, 200),
    property_type: PROPERTY_TYPES.includes(body.property_type) ? body.property_type : null,
    service: SERVICES.includes(body.service) ? body.service : null,
    rooms: int(body.rooms, 0, 50), bathrooms: int(body.bathrooms, 0, 50),
    date: validDate(body.date, now) ? body.date : null, time: SLOTS.includes(body.time) ? body.time : null,
    notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '', lang: body.lang === 'en' ? 'en' : 'es',
  };
  if (b.date && b.time && slotPassed(b.date, b.time, now)) b.time = null; // same day: only hours not yet started
  if (b.phone && !/^\+?[0-9 ()-]{10,20}$/.test(b.phone)) b.phone = null;
  // one plain address: no commas, quotes or brackets that a mailer could read as several recipients
  if (b.email && !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(b.email)) b.email = null;
  for (const k of ['name', 'phone', 'email', 'address', 'property_type', 'service', 'rooms', 'bathrooms', 'date', 'time']) if (b[k] == null) errors.push(k);
  if (!(body.consent === true || body.consent === 'on')) errors.push('consent');
  return { b, errors };
}

// The code that confirms a password change goes to the business inbox (ADMIN_EMAIL), not to the panel.
const passwordMail = {
  to: () => process.env.ADMIN_EMAIL,
  send: (db, to, username, code) => sendEmail(db, to, {
    subject: `Código para cambiar la contraseña del panel: ${code}`,
    text: `Alguien pidió cambiar la contraseña del usuario "${username}" en el panel de A&C Aura Cleaning.\n\nCódigo de confirmación: ${code}\n\nEscríbelo en el panel para terminar el cambio. Vence en 15 minutos.\n\nSi no fuiste tú, no hagas nada: la contraseña sigue igual. Te recomendamos cambiarla pronto.\n\nA&C Aura Cleaning`,
  }, { kind: 'admin_password' }),
};
const maskEmail = e => String(e).replace(/^(.)[^@]*(@.*)$/, '$1•••$2');

export function createApp(db, { secret = process.env.SESSION_SECRET || randomBytes(32).toString('hex'), secure = process.env.NODE_ENV === 'production', bookingLimit = 10, mail = passwordMail } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(express.json({ limit: '10kb' }));
  app.use('/api', rateLimit({ windowMs: 60e3, max: 300 })); // backstop against floods, far above normal use

  // ---- public API
  app.get('/api/availability', rateLimit({ windowMs: 60e3, max: 60 }), async (req, res) => {
    if (!validDate(req.query.date)) return res.json({ date: req.query.date, slots: [] });
    res.json({ date: req.query.date, slots: await availability(db, req.query.date) });
  });

  app.post('/api/bookings', rateLimit({ windowMs: 3600e3, max: bookingLimit }), async (req, res) => {
    if (!req.is('application/json')) return res.status(415).json({ error: 'json_required' });
    const { b, errors } = validateBooking(req.body || {});
    if (errors.length) return res.status(400).json({ error: 'invalid', fields: errors });
    const booking = await createBooking(db, b);
    if (!booking) return res.status(409).json({ error: 'slot_full' });
    res.status(201).json({ code: booking.code, date: booking.date, time: booking.time, status: booking.status });
    // after the reply: the customer never waits on mail or WhatsApp
    notifyCustomer(db, booking, 'confirm').catch(console.error);
    notifyAdmin(db, booking).catch(console.error);
  });

  app.get('/api/reviews', async (_req, res) => res.json({ reviews: await googleReviews() }));

  // ---- admin auth
  const cookie = req => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).map(c => c.split('=')).filter(([k, v]) => k && v));
  const auth = async (req, res, next) => {
    const s = readSession(secret, cookie(req).aura_session);
    const admin = s && (await db.query('SELECT id, pass_hash FROM admins WHERE id = $1', [s.id])).rows[0];
    if (!admin || passStamp(secret, admin.pass_hash) !== s.stamp) return res.status(401).json({ error: 'login_required' });
    const id = admin.id;
    // CSRF: the cookie is SameSite=Strict and every change must be JSON, which a cross-site form cannot send
    if (req.method !== 'GET' && !req.is('application/json')) return res.status(415).json({ error: 'json_required' });
    req.adminId = id; next();
  };

  app.post('/api/admin/login', rateLimit({ windowMs: 15 * 60e3, max: 10 }), async (req, res) => {
    const { username, password } = req.body || {};
    const a = typeof username === 'string' && (await db.query('SELECT * FROM admins WHERE lower(username) = lower($1)', [username])).rows[0];
    const ok = checkPassword(typeof password === 'string' ? password : '', a ? a.pass_hash : DUMMY_HASH); // same work either way
    if (!a || !ok) return res.status(401).json({ error: 'bad_credentials' });
    res.cookie('aura_session', makeSession(secret, a.id, a.pass_hash), cookieOpts(secure)).json({ username: a.username });
  });
  app.post('/api/admin/logout', (_req, res) => res.clearCookie('aura_session', { path: '/' }).json({ ok: true }));
  // Change password in two steps: (1) current + new password, a 6-digit code goes by email; (2) the code applies it.
  // The new password waits only in memory, as a hash, for 15 minutes; a restart means asking for a new code.
  const pendingPw = new Map();
  app.post('/api/admin/password', rateLimit({ windowMs: 15 * 60e3, max: 5 }), auth, async (req, res) => {
    const { current, next } = req.body || {};
    if (typeof next !== 'string' || next.length < 10 || next.length > 200) return res.status(400).json({ error: 'weak_password' });
    const a = (await db.query('SELECT username, pass_hash FROM admins WHERE id = $1', [req.adminId])).rows[0];
    if (!checkPassword(typeof current === 'string' ? current : '', a.pass_hash)) return res.status(400).json({ error: 'bad_current' });
    if (checkPassword(next, a.pass_hash)) return res.status(400).json({ error: 'same_password' });
    const to = mail.to();
    if (!to) return res.status(503).json({ error: 'no_email' });
    const code = String(randomInt(0, 1e6)).padStart(6, '0');
    if (await mail.send(db, to, a.username, code) !== 'sent') return res.status(502).json({ error: 'email_failed' });
    pendingPw.set(req.adminId, { hash: hashPassword(next), code, expires: Date.now() + 15 * 60e3, tries: 0 });
    res.json({ sentTo: maskEmail(to) });
  });
  app.post('/api/admin/password/confirm', rateLimit({ windowMs: 15 * 60e3, max: 10 }), auth, async (req, res) => {
    const p = pendingPw.get(req.adminId), code = String(req.body?.code ?? '').trim();
    if (!p || p.expires < Date.now()) { pendingPw.delete(req.adminId); return res.status(400).json({ error: 'expired' }); }
    if (!/^\d{6}$/.test(code) || !timingSafeEqual(Buffer.from(code), Buffer.from(p.code))) {
      if (++p.tries >= 5) pendingPw.delete(req.adminId); // five wrong codes: start over
      return res.status(400).json({ error: 'bad_code' });
    }
    pendingPw.delete(req.adminId);
    await db.query('UPDATE admins SET pass_hash = $1 WHERE id = $2', [p.hash, req.adminId]);
    // the new hash ends every other session; this one gets a fresh cookie so the panel stays open
    res.cookie('aura_session', makeSession(secret, req.adminId, p.hash), cookieOpts(secure)).json({ ok: true });
  });
  app.get('/api/admin/me', auth, async (req, res) => res.json((await db.query('SELECT username FROM admins WHERE id = $1', [req.adminId])).rows[0]));

  // ---- admin data
  app.get('/api/admin/bookings', auth, async (req, res) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : undefined;
    const status = STATUSES.includes(req.query.status) ? req.query.status : undefined;
    res.json((await listBookings(db, { date, status })).map(b => ({ ...b, wa: waLink(b.phone, messages.confirm(b).text) })));
  });

  app.patch('/api/admin/bookings/:id', auth, async (req, res) => {
    const id = int(req.params.id, 1, 1e9);
    const before = id && await getBooking(db, id);
    if (!before) return res.status(404).json({ error: 'not_found' });
    const { status, employee_id } = req.body || {};
    if (employee_id !== undefined) {
      const err = await assignEmployee(db, id, employee_id === null ? null : int(employee_id, 1, 1e9));
      if (err) return res.status(409).json({ error: err });
    }
    if (status !== undefined) {
      if (!STATUSES.includes(status)) return res.status(400).json({ error: 'bad_status' });
      await db.query('UPDATE bookings SET status = $1 WHERE id = $2', [status, id]);
    }
    const after = await getBooking(db, id);
    if (after.status === 'completado' && (await db.query('UPDATE bookings SET review_sent = 1 WHERE id = $1 AND review_sent = 0', [id])).rowCount) {
      await notifyCustomer(db, after, 'review');
    }
    res.json(await getBooking(db, id));
  });

  app.get('/api/admin/employees', auth, async (_req, res) => res.json((await db.query(`SELECT e.*,
    (SELECT COUNT(*) FROM bookings b WHERE b.employee_id = e.id AND b.status = 'en_proceso')::int busy FROM employees e ORDER BY e.name`)).rows));
  app.post('/api/admin/employees', auth, async (req, res) => {
    const name = str(req.body?.name, 80), phone = req.body?.phone ? str(req.body.phone, 20) : null;
    if (!name) return res.status(400).json({ error: 'invalid' });
    res.status(201).json((await db.query('INSERT INTO employees (name, phone) VALUES ($1, $2) RETURNING *', [name, phone])).rows[0]);
  });
  app.patch('/api/admin/employees/:id', auth, async (req, res) => {
    const { active, name } = req.body || {}, id = int(req.params.id, 1, 1e9);
    if (name !== undefined) { // rename
      const n = str(name, 80);
      if (!n) return res.status(400).json({ error: 'invalid' });
      const r = await db.query('UPDATE employees SET name = $1 WHERE id = $2', [n, id]);
      return r.rowCount ? res.json({ ok: true }) : res.status(404).json({ error: 'not_found' });
    }
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'invalid' });
    const r = await db.query('UPDATE employees SET active = $1 WHERE id = $2', [active ? 1 : 0, id]);
    if (!r.rowCount) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
  });
  app.delete('/api/admin/employees/:id', auth, async (req, res) =>
    await deleteEmployee(db, int(req.params.id, 1, 1e9)) ? res.json({ ok: true }) : res.status(404).json({ error: 'not_found' }));

  app.get('/api/admin/contacts', auth, async (_req, res) => res.json((await db.query(`SELECT ct.*, b.code FROM contacts ct
    LEFT JOIN bookings b ON b.id = ct.booking_id ORDER BY ct.id DESC LIMIT 200`)).rows));

  // Customer data as an Excel file, for one service day (?period=day&date=YYYY-MM-DD) or month (?period=month&month=YYYY-MM).
  app.get('/api/admin/export', auth, async (req, res) => {
    const { period, date, month } = req.query;
    let match, name;
    if (period === 'day' && typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date + 'T00:00:00Z'))) [match, name] = [date, date];
    else if (period === 'month' && typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) [match, name] = [month + '-%', month];
    else return res.status(400).json({ error: 'bad_period' });
    const { rows } = await db.query(`SELECT b.*, e.name employee FROM bookings b LEFT JOIN employees e ON e.id = b.employee_id
      WHERE b.date LIKE $1 ORDER BY b.date, b.time, b.id`, [match]);
    const sdTime = utc => new Date(Date.parse(utc.replace(' ', 'T') + 'Z') - 4 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
    const data = rows.map(b => ({ ...b, time: ampm(b.time), status: EXPORT_STATUS[b.status] || b.status, service: EXPORT_SERVICE[b.service] || b.service,
      property_type: EXPORT_PROPERTY[b.property_type] || b.property_type, employee: b.employee || '', notes: b.notes || '', created_at: sdTime(b.created_at) }));
    const file = toXlsx(`Clientes ${name}`, EXPORT_COLUMNS, data);
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="clientes-${name}.xlsx"`, 'Cache-Control': 'no-store' }).send(file);
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));
  app.use(express.static(fileURLToPath(new URL('./public', import.meta.url)), { extensions: ['html'] }));
  app.use((err, _req, res, _next) => { if (!(err.status < 500)) console.error(err); res.status(err.status || 500).json({ error: err.status === 400 ? 'bad_request' : 'server_error' }); });
  return app;
}

export async function seedAdmin(db, username, password) {
  if (!username || !password || password.length < 10) throw new Error('El usuario necesita una contraseña de 10 caracteres o más.');
  await db.query('INSERT INTO admins (username, pass_hash) VALUES ($1, $2) ON CONFLICT (lower(username)) DO UPDATE SET pass_hash = excluded.pass_hash',
    [username, hashPassword(password)]);
}

// The client's team (8 employees) so every day starts bookable; the owner renames them in the panel.
export async function seedStaff(db, n = Number(process.env.STAFF_COUNT || 8)) {
  if ((await db.query('SELECT 1 FROM employees LIMIT 1')).rowCount) return;
  for (let i = 1; i <= n; i++) await db.query('INSERT INTO employees (name) VALUES ($1)', [`Empleado ${i}`]);
  console.log(`${n} empleados creados: cámbiales el nombre en el panel.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { process.loadEnvFile(); } catch {}
  if (!process.env.SESSION_SECRET) console.warn('SESSION_SECRET no está en .env: las sesiones se cierran al reiniciar.');
  const db = await openDb();
  // One time, while moving databases: copy everything from the old one (DATABASE_URL) into the new one.
  if (process.env.NEW_DATABASE_URL && process.env.DATABASE_URL && process.env.NEW_DATABASE_URL !== process.env.DATABASE_URL)
    await copyFrom(process.env.DATABASE_URL, db);
  if (!(await db.query('SELECT 1 FROM admins LIMIT 1')).rowCount) {
    if (!process.env.ADMIN_USER) { console.error('No hay administradores. Pon ADMIN_USER y ADMIN_PASSWORD en .env.'); process.exit(1); }
    await seedAdmin(db, process.env.ADMIN_USER, process.env.ADMIN_PASSWORD);
    console.log(`Administrador ${process.env.ADMIN_USER} creado.`);
    await seedStaff(db); // first start only: a team the owner deleted must not come back
  }
  const hourly = () => { sendReminders(db).catch(console.error); sendBackup(db).catch(console.error); };
  setInterval(hourly, 3600e3);
  hourly();
  const port = Number(process.env.PORT || 3000);
  createApp(db).listen(port, () => console.log(`A&C Aura Cleaning en http://localhost:${port}`));
}
