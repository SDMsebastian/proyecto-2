// Booking form (live availability, JSON submit) and Google reviews.
const form = document.getElementById('booking-form');
const dateEl = document.getElementById('f-date');
const timeEl = document.getElementById('f-time');
const statusEl = form.querySelector('[data-form-status]');
const en = () => document.documentElement.lang === 'en';
const t = (es, eng) => (en() ? eng : es);

// Santo Domingo is UTC-4 all year: bookable from today to 60 days ahead.
const sdDay = offset => new Date(Date.now() - 4 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);
dateEl.min = sdDay(0); // same-day bookings: the hours not yet started
dateEl.max = sdDay(60);

// No server (the static copy on GitHub Pages): every slot is offered and the booking goes out by WhatsApp.
let noServer = false;
const SLOTS = Array.from({ length: 13 }, (_, i) => `${String(7 + i).padStart(2, '0')}:00`); // 07:00 to 19:00, every hour
const ampm = time => { const h = Number(time.slice(0, 2)); return `${String(h % 12 || 12).padStart(2, '0')}:${time.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`; };
function bookByWhatsApp(data) {
  const pick = name => form.elements[name].selectedOptions?.[0]?.text || data[name];
  const lines = [t('Hola, quiero reservar una limpieza:', 'Hi, I would like to book a cleaning:'),
    `${t('Nombre', 'Name')}: ${data.name}`, `WhatsApp: ${data.phone}`, `Email: ${data.email}`,
    `${t('Servicio', 'Service')}: ${pick('service')}`, `${t('Propiedad', 'Property')}: ${pick('property_type')} · ${data.rooms} ${t('hab.', 'rooms')} · ${data.bathrooms} ${t('baños', 'baths')}`,
    `${t('Fecha', 'Date')}: ${data.date} ${ampm(data.time)}`, `${t('Dirección', 'Address')}: ${data.address}`];
  if (data.notes) lines.push(`${t('Notas', 'Notes')}: ${data.notes}`);
  const url = 'https://wa.me/18296199555?text=' + encodeURIComponent(lines.join('\n'));
  if (!window.open(url, '_blank', 'noopener')) location.href = url;
  say(t('Abrimos WhatsApp con tu reserva: envía el mensaje y te confirmamos la hora.', 'We opened WhatsApp with your booking: send the message and we will confirm the time.'), 'ok');
}

async function loadSlots() {
  timeEl.innerHTML = '';
  const add = (value, label, disabled) => { const o = new Option(label, value); o.disabled = disabled; timeEl.add(o); };
  if (!dateEl.value) return add('', t('Primero elige el día', 'Pick a day first'));
  if (new Date(dateEl.value + 'T00:00:00Z').getUTCDay() === 0) return add('', t('Domingo cerrado: elige otro día', 'Closed on Sunday: pick another day'));
  add('', t('Cargando horas…', 'Loading times…'), true);
  try {
    const r = await fetch(`/api/availability?date=${encodeURIComponent(dateEl.value)}`);
    if (!r.ok) throw new Error(r.status);
    const { slots } = await r.json();
    timeEl.innerHTML = '';
    if (!slots.length) return add('', t('Ese día no está disponible', 'That day is not available'));
    const open = slots.filter(s => !s.past);
    if (!open.length) return add('', t('Ya no quedan horas hoy: elige otro día', 'No hours left today: pick another day'));
    add('', open.some(s => s.free) ? t('Elige una hora', 'Choose a time') : t('Día completo: elige otro', 'Fully booked: pick another day'));
    for (const s of open) add(s.time, s.free ? ampm(s.time) : `${ampm(s.time)} — ${t('ocupado', 'taken')}`, !s.free);
  } catch {
    noServer = true; timeEl.innerHTML = '';
    add('', t('Elige una hora', 'Choose a time'));
    const nowSD = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 16);
    for (const time of SLOTS) if (`${dateEl.value}T${time}` > nowSD) add(time, ampm(time), false);
  }
}
dateEl.addEventListener('change', loadSlots);
document.addEventListener('langchange', loadSlots);

const say = (text, kind) => { statusEl.textContent = text; statusEl.className = 'form__status' + (kind ? ` is-${kind}` : ''); };

// ui.js validates first (registered earlier); it calls preventDefault when a field is wrong.
form.addEventListener('submit', async e => {
  if (e.defaultPrevented) return;
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  data.rooms = Number(data.rooms); data.bathrooms = Number(data.bathrooms);
  data.consent = form.elements.consent.checked; data.lang = en() ? 'en' : 'es';
  if (noServer) return bookByWhatsApp(data);
  const button = form.querySelector('[type="submit"]');
  button.disabled = true; say(t('Enviando…', 'Sending…'));
  try {
    const r = await fetch('/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const body = await r.json().catch(() => ({}));
    if (r.status === 201) {
      form.reset(); loadSlots();
      say(t(`Reserva confirmada. Tu código es ${body.code} para el ${body.date} a las ${body.time}. Te llegó un correo con los detalles.`,
            `Booking confirmed. Your code is ${body.code} for ${body.date} at ${body.time}. We emailed you the details.`), 'ok');
    } else if (r.status === 409) {
      loadSlots(); say(t('Esa hora se acaba de ocupar. Elige otra hora.', 'That time was just taken. Choose another time.'), 'err');
    } else if (r.status === 404 || r.status === 405) {
      noServer = true; bookByWhatsApp(data);
    } else if (r.status === 429) {
      say(t('Demasiados intentos. Escríbenos por WhatsApp.', 'Too many attempts. Message us on WhatsApp.'), 'err');
    } else {
      say(t('Revisa los datos: ', 'Check your details: ') + (body.fields || []).join(', '), 'err');
    }
  } catch {
    say(t('No se envió: falló la conexión. Tus datos siguen aquí; intenta de nuevo.', 'Not sent: the connection failed. Your details are still here; try again.'), 'err');
  } finally { button.disabled = false; }
});

// Google reviews (> 3.5 stars); the section stays hidden when there are none.
fetch('/api/reviews').then(r => r.json()).then(({ reviews }) => {
  if (!reviews?.length) return;
  const list = document.getElementById('reviews-list');
  for (const v of reviews.slice(0, 6)) {
    const card = document.createElement('figure');
    card.className = 'card review';
    const stars = document.createElement('div'); stars.className = 'review__stars'; stars.textContent = '★'.repeat(Math.round(v.rating));
    stars.setAttribute('aria-label', `${v.rating} / 5`);
    const q = document.createElement('blockquote'); q.textContent = v.text; // textContent: review text is untrusted
    const who = document.createElement('figcaption'); who.className = 'review__who'; who.textContent = `${v.author} · ${v.when}`;
    card.append(stars, q, who); list.append(card);
  }
  document.getElementById('resenas').hidden = false;
}).catch(() => {});
