// Postgres (Railway; before, Supabase). The tables live in their own schema.
import pg from 'pg';
import { readFileSync } from 'node:fs';

export const SLOTS = Array.from({ length: 13 }, (_, i) => `${String(7 + i).padStart(2, '0')}:00`); // 07:00 to 19:00, every hour
export const STATUSES = ['pendiente', 'confirmado', 'en_proceso', 'completado', 'cancelado'];
const ACTIVE = "('pendiente','confirmado','en_proceso')"; // statuses that hold a staff member

const ID = 'id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY';
const CREATED = "created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS')";

// Supabase needs its CA; Railway's database is reached over the private network, without SSL.
const sslFor = url => /supabase\.(co|com)/.test(url) ? { ca: readFileSync(new URL('./supabase-ca.crt', import.meta.url)) } : false;
const pool = (url, schema) => new pg.Pool({ connectionString: url, ssl: sslFor(url), options: `-c search_path=${schema}`, max: 5, allowExitOnIdle: true });
// While moving databases, NEW_DATABASE_URL is the new one and DATABASE_URL still the old one.
export const dbUrl = () => process.env.NEW_DATABASE_URL || process.env.DATABASE_URL;

export async function openDb(schema = 'aura_2', url = dbUrl()) {
  if (!url) throw new Error('Falta DATABASE_URL en .env.');
  const db = pool(url, schema);
  db.on('error', e => console.error('db:', e.message)); // a dropped idle connection must not stop the server
  await db.query(`
    CREATE SCHEMA IF NOT EXISTS ${schema};
    CREATE TABLE IF NOT EXISTS customers (
      ${ID}, name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL, ${CREATED});
    CREATE UNIQUE INDEX IF NOT EXISTS customers_email ON customers (lower(email));
    CREATE TABLE IF NOT EXISTS employees (
      ${ID}, name TEXT NOT NULL, phone TEXT, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS bookings (
      ${ID}, code TEXT NOT NULL UNIQUE, customer_id INTEGER NOT NULL REFERENCES customers(id),
      name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL, address TEXT NOT NULL, property_type TEXT NOT NULL, service TEXT NOT NULL, rooms INTEGER NOT NULL, bathrooms INTEGER NOT NULL,
      date TEXT NOT NULL, time TEXT NOT NULL, notes TEXT, lang TEXT NOT NULL DEFAULT 'es',
      status TEXT NOT NULL DEFAULT 'confirmado', employee_id INTEGER REFERENCES employees(id),
      reminder_sent INTEGER NOT NULL DEFAULT 0, review_sent INTEGER NOT NULL DEFAULT 0,
      ${CREATED});
    CREATE INDEX IF NOT EXISTS bookings_slot ON bookings(date, time);
    CREATE TABLE IF NOT EXISTS contacts (
      ${ID}, customer_id INTEGER REFERENCES customers(id), booking_id INTEGER REFERENCES bookings(id),
      channel TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, detail TEXT,
      ${CREATED});
    CREATE TABLE IF NOT EXISTS admins (
      ${ID}, username TEXT NOT NULL, pass_hash TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS admins_username ON admins (lower(username));
  `);
  return db;
}

// Copies every row from the old database into a new, empty one, keeping the ids. Does nothing if the new one has data.
const TABLES = ['customers', 'employees', 'bookings', 'contacts', 'admins'];
export async function copyFrom(fromUrl, db, schema = 'aura_2') {
  const count = async (d, t) => (await d.query(`SELECT COUNT(*)::int n FROM ${t}`)).rows[0].n;
  for (const t of TABLES) if (await count(db, t)) { console.log(`copia: la base nueva ya tiene datos en ${t}; no se copia nada.`); return false; }
  const src = pool(fromUrl, schema), c = await db.connect();
  try {
    await c.query('BEGIN');
    for (const t of TABLES) {
      const { rows } = await src.query(`SELECT * FROM ${t} ORDER BY id`);
      for (const r of rows) {
        const cols = Object.keys(r);
        await c.query(`INSERT INTO ${t} (${cols.join(',')}) OVERRIDING SYSTEM VALUE VALUES (${cols.map((_, i) => '$' + (i + 1)).join(',')})`, cols.map(k => r[k]));
      }
      await c.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`);
      console.log(`copia: ${t} ${rows.length} filas`);
    }
    await c.query('COMMIT');
    return true;
  } catch (e) { await c.query('ROLLBACK'); throw e; }
  finally { c.release(); await src.end(); }
}

const activeStaff = async db => (await db.query('SELECT COUNT(*)::int n FROM employees WHERE active = 1')).rows[0].n;
const taken = async (db, date, time) =>
  (await db.query(`SELECT COUNT(*)::int n FROM bookings WHERE date = $1 AND time = $2 AND status IN ${ACTIVE}`, [date, time])).rows[0].n;

// Santo Domingo is UTC-4 all year: 'YYYY-MM-DDTHH:MM' there, right now.
export const sdNow = (now = Date.now()) => new Date(now - 4 * 3600e3).toISOString().slice(0, 16);
export const slotPassed = (date, time, now) => `${date}T${time}` <= sdNow(now);

// Places used in a slot. Same day: an hour already started is closed, and every job 'en_proceso' today keeps its
// employee out of all the remaining hours (on site or on the way) until the admin marks it completado or cancelado.
async function used(db, date, time, now) {
  if (date !== sdNow(now).slice(0, 10)) return taken(db, date, time);
  if (slotPassed(date, time, now)) return Infinity;
  const { rows: [r] } = await db.query(`SELECT
      COUNT(*) FILTER (WHERE time = $2 AND status IN ('pendiente','confirmado'))::int slot,
      COUNT(DISTINCT COALESCE(employee_id, -id)) FILTER (WHERE status = 'en_proceso')::int busy
    FROM bookings WHERE date = $1`, [date, time]);
  return r.slot + r.busy;
}

// Runs fn in a transaction; two changes to the same date and time wait for each other.
async function lockSlot(db, date, time, fn) {
  const c = await db.connect();
  let broken;
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${date} ${time}`]);
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK').catch(err => { broken = err; });
    throw e;
  } finally { c.release(broken); }
}

// Same rules as used(), in two queries for the whole day (this endpoint is public and called on every date change).
export async function availability(db, date, now = Date.now()) {
  const cap = await activeStaff(db), today = date === sdNow(now).slice(0, 10);
  const { rows } = await db.query(`SELECT time,
      COUNT(*) FILTER (WHERE status IN ${ACTIVE})::int held,
      COUNT(*) FILTER (WHERE status IN ('pendiente','confirmado'))::int waiting
    FROM bookings WHERE date = $1 GROUP BY time`, [date]);
  const at = Object.fromEntries(rows.map(r => [r.time, r]));
  const busy = today ? (await db.query(`SELECT COUNT(DISTINCT COALESCE(employee_id, -id))::int n
    FROM bookings WHERE date = $1 AND status = 'en_proceso'`, [date])).rows[0].n : 0;
  return SLOTS.map(time => {
    if (slotPassed(date, time, now)) return { time, free: 0, past: true };
    const n = today ? (at[time]?.waiting ?? 0) + busy : at[time]?.held ?? 0;
    return { time, free: Math.max(0, cap - n) };
  });
}

// Under the slot lock, so two requests cannot both take the last free place.
export const createBooking = (db, b, now = Date.now()) => lockSlot(db, b.date, b.time, async c => {
  if (await used(c, b.date, b.time, now) >= await activeStaff(c)) return null;
  const { rows: [customer] } = await c.query(`INSERT INTO customers (name, phone, email) VALUES ($1, $2, $3)
    ON CONFLICT (lower(email)) DO UPDATE SET name = excluded.name, phone = excluded.phone RETURNING id`, [b.name, b.phone, b.email]);
  const code = 'AC-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  const { rows: [{ id }] } = await c.query(`INSERT INTO bookings
    (code, customer_id, name, phone, email, address, property_type, service, rooms, bathrooms, date, time, notes, lang)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`, [code, customer.id, b.name, b.phone, b.email, b.address,
    b.property_type, b.service, b.rooms, b.bathrooms, b.date, b.time, b.notes || null, b.lang]);
  return getBooking(c, id);
});

export const getBooking = async (db, id) => (await db.query(`SELECT b.*, e.name employee
  FROM bookings b LEFT JOIN employees e ON e.id = b.employee_id WHERE b.id = $1`, [id])).rows[0];

export async function listBookings(db, { date, status } = {}) {
  const where = [], args = [];
  if (date) where.push(`b.date = $${args.push(date)}`);
  if (status) where.push(`b.status = $${args.push(status)}`);
  return (await db.query(`SELECT b.*, e.name employee
    FROM bookings b LEFT JOIN employees e ON e.id = b.employee_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY b.date, b.time, b.id`, args)).rows;
}

// Returns an error string, or null when the employee may take this booking.
export async function assignEmployee(db, bookingId, employeeId) {
  const b = await getBooking(db, bookingId);
  if (!b) return 'not_found';
  return lockSlot(db, b.date, b.time, async c => {
    if (employeeId != null) {
      const { rows: [emp] } = await c.query('SELECT * FROM employees WHERE id = $1', [employeeId]);
      if (!emp || !emp.active) return 'employee_unavailable';
      const clash = await c.query(`SELECT 1 FROM bookings WHERE employee_id = $1 AND date = $2 AND time = $3 AND id != $4 AND status IN ${ACTIVE}`,
        [employeeId, b.date, b.time, bookingId]);
      if (clash.rowCount) return 'employee_busy';
    }
    await c.query('UPDATE bookings SET employee_id = $1 WHERE id = $2', [employeeId, bookingId]);
    return null;
  });
}

// Their bookings stay, without an employee. Returns false when there is no such employee.
export const deleteEmployee = async (db, id) => (await db.query(`WITH freed AS (UPDATE bookings SET employee_id = NULL WHERE employee_id = $1)
  DELETE FROM employees WHERE id = $1`, [id])).rowCount > 0;

export const logContact = (db, c) => db.query(`INSERT INTO contacts (customer_id, booking_id, channel, kind, status, detail)
  VALUES ($1, $2, $3, $4, $5, $6)`, [c.customer_id ?? null, c.booking_id ?? null, c.channel, c.kind, c.status, c.detail ?? null]);
