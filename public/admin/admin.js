// Admin panel. Every value from the server goes in with textContent (customer input is untrusted).
const $ = s => document.querySelector(s);
const api = async (path, opts = {}) => {
  const r = await fetch('/api/admin/' + path, { ...opts, headers: { 'Content-Type': 'application/json' }, body: opts.body && JSON.stringify(opts.body) });
  if (r.status === 401) { showLogin(); throw new Error('login'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || r.status);
  return data;
};
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
// one table cell; data-label names it when the table turns into cards on a phone
const cell = (label, ...kids) => { const td = el('td', {}, el('div', {}, ...kids)); td.dataset.label = label; return td; };
const sdToday = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10); // Santo Domingo, UTC-4
$('#today').textContent = new Date().toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Santo_Domingo' });

const STATUS = { pendiente: 'Pendiente', confirmado: 'Confirmado', en_proceso: 'En proceso', completado: 'Completado', cancelado: 'Cancelado' };
const ampm = time => { const h = Number(String(time).slice(0, 2)); return `${String(h % 12 || 12).padStart(2, '0')}:${String(time).slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`; };
const SERVICE = { general: 'Limpieza general', profunda: 'Limpieza profunda', airbnb: 'Cambio de huéspedes', post_obra: 'Post-obra / mudanza', ventanas: 'Ventanas y fachadas', aire: 'Aires acondicionados', mantenimiento: 'Mantenimiento', muebles: 'Sofás y muebles' };
const ERR = { employee_busy: 'Ese empleado ya tiene otra reserva a esa hora.', employee_unavailable: 'Ese empleado está inactivo.', not_found: 'La reserva ya no existe.' };

let employees = [], seen = new Set(JSON.parse(localStorage.getItem('seen') || '[]'));

function showLogin() { $('#login-screen').hidden = false; $('#app').hidden = true; $('#who').textContent = ''; }
async function start() {
  try { const me = await api('me'); $('#who').textContent = me.username; $('#who-initial').textContent = me.username.slice(0, 1); } catch { return; }
  $('#login-screen').hidden = true; $('#app').hidden = false;
  await loadEmployees(); await loadBookings();
}

$('#login').addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(f)) });
  if (r.ok) { e.target.reset(); $('#login-err').textContent = ''; start(); }
  else $('#login-err').textContent = r.status === 429 ? 'Demasiados intentos. Espera 15 minutos.' : 'Usuario o contraseña incorrectos.';
});
$('#logout').addEventListener('click', async () => { await fetch('/api/admin/logout', { method: 'POST' }); showLogin(); });

document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-pressed', x === b));
  document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== b.dataset.tab; });
  $('#page-title').textContent = b.dataset.title;
  ({ bookings: loadBookings, employees: loadEmployees, contacts: loadContacts })[b.dataset.tab]();
}));

// ---- bookings
async function loadBookings() {
  const all = await api('bookings'), day = $('#filter-date').value, status = $('#filter-status').value, today = sdToday();
  const live = b => b.status !== 'cancelado' && b.status !== 'completado';
  $('#stat-today').textContent = all.filter(b => b.date === today && b.status !== 'cancelado').length;
  $('#stat-upcoming').textContent = all.filter(b => b.date >= today && live(b)).length;
  $('#stat-unassigned').textContent = all.filter(b => b.date >= today && live(b) && !b.employee_id).length;
  $('#stat-done').textContent = all.filter(b => b.status === 'completado').length;
  const rows = all.filter(b => (!day || b.date === day) && (!status || b.status === status));
  $('#bookings-empty').hidden = rows.length > 0;
  const fresh = all.filter(b => !seen.has(b.id));
  $('#new-count').hidden = !fresh.length; $('#new-count').textContent = fresh.length ? `${fresh.length} nuevas` : '';
  document.title = (fresh.length ? `(${fresh.length}) ` : '') + 'Panel · A&C Aura Cleaning';
  $('#bookings').replaceChildren(...rows.map(b => bookingRow(b, !seen.has(b.id))));
  all.forEach(b => seen.add(b.id)); localStorage.setItem('seen', JSON.stringify([...seen]));
}

function bookingRow(b, isNew) {
  const emp = el('select', { ariaLabel: `Empleado para ${b.code}` }, el('option', { value: '', textContent: '— Sin asignar —' }),
    ...employees.filter(e => e.active || e.id === b.employee_id).map(e => el('option', { value: e.id, textContent: e.name, selected: e.id === b.employee_id })));
  emp.addEventListener('change', () => update(b.id, { employee_id: emp.value ? Number(emp.value) : null }));
  const st = el('select', { ariaLabel: `Estado de ${b.code}` }, ...Object.entries(STATUS).map(([v, t]) => el('option', { value: v, textContent: t, selected: v === b.status })));
  st.addEventListener('change', () => update(b.id, { status: st.value }));
  const tr = el('tr', { className: isNew ? 'is-new' : '' },
    cell('Código', el('strong', { textContent: b.code }), isNew ? el('span', { className: 'new-tag', textContent: 'nueva' }) : '', el('small', { textContent: new Date(b.created_at + 'Z').toLocaleString('es-DO') })),
    cell('Fecha', el('strong', { textContent: b.date }), el('small', { textContent: ampm(b.time) })),
    cell('Cliente', el('span', { textContent: b.name }), el('small', { textContent: b.phone }), el('small', { textContent: b.email })),
    cell('Servicio', el('span', { textContent: SERVICE[b.service] || b.service }), el('small', { textContent: `${b.property_type} · ${b.rooms} hab. · ${b.bathrooms} baños` }), b.notes ? el('small', { textContent: 'Notas: ' + b.notes }) : ''),
    cell('Dirección', el('span', { textContent: b.address })),
    cell('Empleado', emp),
    cell('Estado', el('span', { className: `st st-${b.status}`, textContent: STATUS[b.status] }), st),
    cell('Contacto', el('a', { className: 'wa', href: b.wa, target: '_blank', rel: 'noopener', textContent: 'WhatsApp' })),
  );
  return tr;
}

async function update(id, body) {
  $('#bookings-err').textContent = '';
  try { await api(`bookings/${id}`, { method: 'PATCH', body }); }
  catch (e) { if (e.message !== 'login') $('#bookings-err').textContent = ERR[e.message] || 'No se pudo guardar: ' + e.message; }
  loadBookings();
}
$('#filter-date').addEventListener('change', loadBookings);
$('#filter-status').addEventListener('change', loadBookings);
$('#clear-filters').addEventListener('click', () => { $('#filter-date').value = ''; $('#filter-status').value = ''; loadBookings(); });

// ---- Excel export (one day or one month, by service date)
{
  const [y, m] = sdToday().split('-').map(Number);
  $('#export-month').replaceChildren(...Array.from({ length: 24 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1)), value = d.toISOString().slice(0, 7);
    return el('option', { value, textContent: d.toLocaleDateString('es-DO', { month: 'long', year: 'numeric', timeZone: 'UTC' }) });
  }));
  $('#export-day').value = sdToday();
  $('#export-period').addEventListener('change', () => {
    const byDay = $('#export-period').value === 'day';
    $('#export-day-field').hidden = !byDay; $('#export-month-field').hidden = byDay;
  });
  $('#export-btn').addEventListener('click', async () => {
    const byDay = $('#export-period').value === 'day', value = byDay ? $('#export-day').value : $('#export-month').value;
    $('#export-err').textContent = '';
    if (!value) { $('#export-err').textContent = 'Elige un día.'; return; }
    const btn = $('#export-btn'); btn.disabled = true;
    try {
      const r = await fetch(`/api/admin/export?period=${byDay ? 'day' : 'month'}&${byDay ? 'date' : 'month'}=${encodeURIComponent(value)}`);
      if (r.status === 401) { showLogin(); return; }
      if (!r.ok) throw new Error(r.status);
      const url = URL.createObjectURL(await r.blob());
      el('a', { href: url, download: `clientes-${value}.xlsx` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10e3);
    } catch { $('#export-err').textContent = 'No se pudo descargar el Excel. Inténtalo de nuevo.'; }
    finally { btn.disabled = false; }
  });
}

// ---- employees
async function loadEmployees() {
  employees = await api('employees');
  $('#employees').replaceChildren(...employees.map(e => {
    const box = el('input', { type: 'checkbox', className: 'switch', checked: !!e.active, ariaLabel: `Activo: ${e.name}` });
    box.addEventListener('change', async () => { await api(`employees/${e.id}`, { method: 'PATCH', body: { active: box.checked } }); loadEmployees(); });
    const name = el('input', { className: 'name-input', value: e.name, maxLength: 80, ariaLabel: `Nombre de ${e.name}` });
    name.addEventListener('change', async () => { if (name.value.trim()) await api(`employees/${e.id}`, { method: 'PATCH', body: { name: name.value } }); loadEmployees(); });
    const del = el('button', { type: 'button', className: 'btn btn--danger', textContent: 'Eliminar', ariaLabel: `Eliminar a ${e.name}` });
    del.addEventListener('click', async () => {
      if (!confirm(`¿Eliminar a ${e.name}? No se puede deshacer.

Sus reservas, también las completadas, quedarán sin empleado. Si quieres conservar su historial, desactívalo.`)) return;
      try { await api(`employees/${e.id}`, { method: 'DELETE', body: {} }); } // the server only takes changes sent as JSON
      catch (err) { if (err.message === 'login') return; if (err.message !== 'not_found') alert('No se pudo eliminar. Inténtalo de nuevo.'); }
      loadEmployees();
    });
    return el('tr', {}, cell('Nombre', name), cell('Teléfono', el('span', { textContent: e.phone || '—' })),
      cell('Ahora', el('span', { textContent: e.busy ? 'En un servicio' : 'Disponible' })), cell('Activo', box), cell('Eliminar', del));
  }));
}
$('#add-employee').addEventListener('submit', async e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  await api('employees', { method: 'POST', body: f }); e.target.reset(); loadEmployees();
});

// ---- contacts log
async function loadContacts() {
  const rows = await api('contacts');
  $('#contacts').replaceChildren(...rows.map(c => el('tr', {},
    cell('Fecha', el('span', { textContent: new Date(c.created_at + 'Z').toLocaleString('es-DO') })), cell('Reserva', el('span', { textContent: c.code || '—' })),
    cell('Canal', el('span', { textContent: c.channel })), cell('Tipo', el('span', { textContent: c.kind })),
    cell('Estado', el('span', { className: `ch-${c.status}`, textContent: c.status })), cell('Detalle', el('span', { textContent: c.detail || '' })))));
}

// New bookings show up without reloading (the owner also gets email/WhatsApp from the server).
setInterval(() => { if (!$('#app').hidden && !$('[data-panel="bookings"]').hidden) loadBookings().catch(() => {}); }, 60e3);
start();

// ---- change password (confirmed with a code sent by email)
const PW_ERR = { bad_current: 'La contraseña actual no es correcta.', weak_password: 'La contraseña nueva necesita 10 caracteres o más.',
  same_password: 'La contraseña nueva es igual a la actual.', no_email: 'No hay un correo configurado para enviar el código.',
  email_failed: 'No se pudo enviar el correo. Inténtalo de nuevo.', bad_code: 'Ese código no es correcto.',
  expired: 'El código venció o se usó demasiadas veces. Empieza de nuevo.', too_many_requests: 'Demasiados intentos. Espera 15 minutos.' };
const pwShow = step => ['#pw-step1', '#pw-step2', '#pw-done'].forEach(s => { $(s).hidden = s !== step; });
$('#pw-open').addEventListener('click', () => {
  $('#pw-step1').reset(); $('#pw-step2').reset(); $('#pw-err1').textContent = ''; $('#pw-err2').textContent = '';
  pwShow('#pw-step1'); $('#pw-dialog').showModal();
});
document.querySelectorAll('[data-pw-close]').forEach(b => b.addEventListener('click', () => $('#pw-dialog').close()));
$('#pw-step1').addEventListener('submit', async e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target)), btn = e.submitter;
  if (f.next !== f.again) { $('#pw-err1').textContent = 'Las dos contraseñas nuevas no coinciden.'; return; }
  btn.disabled = true; $('#pw-err1').textContent = '';
  try {
    const r = await api('password', { method: 'POST', body: { current: f.current, next: f.next } });
    $('#pw-sent').textContent = `Enviamos un código a ${r.sentTo}. Vence en 15 minutos.`;
    pwShow('#pw-step2'); $('#pw-step2 input').focus();
  } catch (err) { if (err.message !== 'login') $('#pw-err1').textContent = PW_ERR[err.message] || 'No se pudo enviar el código.'; }
  finally { btn.disabled = false; }
});
$('#pw-step2').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.submitter; btn.disabled = true; $('#pw-err2').textContent = '';
  try {
    await api('password/confirm', { method: 'POST', body: { code: new FormData(e.target).get('code') } });
    $('#pw-step1').reset(); e.target.reset(); pwShow('#pw-done');
  } catch (err) {
    if (err.message === 'expired') { pwShow('#pw-step1'); $('#pw-err1').textContent = PW_ERR.expired; }
    else if (err.message !== 'login') $('#pw-err2').textContent = PW_ERR[err.message] || 'No se pudo cambiar la contraseña.';
  } finally { btn.disabled = false; }
});
