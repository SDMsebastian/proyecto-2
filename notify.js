// Email (SMTP), WhatsApp (Meta Cloud API) and the Google review link. Every send is logged in `contacts`.
// Without credentials in .env a send is logged as "skipped" and printed, so the booking flow never fails on it.
import nodemailer from 'nodemailer';
import { logContact } from './db.js';

const env = process.env;
let mailer; // created on the first email: .env is loaded after this file
const getMailer = () => env.SMTP_HOST ? mailer ??= nodemailer.createTransport({
  host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: Number(env.SMTP_PORT) === 465,
  auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
}) : null;

export const waNumber = phone => String(phone).replace(/\D/g, '').replace(/^(\d{10})$/, '1$1'); // DR numbers: country code 1
export const waLink = (phone, text) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;

const SERVICE = {
  es: { general: 'Limpieza general', profunda: 'Limpieza profunda', airbnb: 'Cambio de huéspedes', post_obra: 'Post-obra o mudanza', ventanas: 'Ventanas y fachadas', aire: 'Aires acondicionados', mantenimiento: 'Mantenimiento o impermeabilización' },
  en: { general: 'General cleaning', profunda: 'Deep cleaning', airbnb: 'Guest turnover', post_obra: 'Post-construction or move', ventanas: 'Windows and facades', aire: 'Air conditioners', mantenimiento: 'Maintenance or waterproofing' },
};

export const messages = {
  confirm: b => b.lang === 'en'
    ? { subject: `Booking ${b.code} confirmed – A&C Aura Cleaning`, text: `Hi ${b.name}, your booking is confirmed.\n\nCode: ${b.code}\nService: ${SERVICE.en[b.service]}\nDate: ${b.date} at ${b.time}\nAddress: ${b.address}\n\nWe will message you on WhatsApp with the quote. To change or cancel, write to +1 829 619 9555.\n\nA&C Aura Cleaning` }
    : { subject: `Reserva ${b.code} confirmada – A&C Aura Cleaning`, text: `Hola ${b.name}, tu reserva está confirmada.\n\nCódigo: ${b.code}\nServicio: ${SERVICE.es[b.service]}\nFecha: ${b.date} a las ${b.time}\nDirección: ${b.address}\n\nTe escribiremos por WhatsApp con la cotización. Para cambiar o cancelar, escribe al +1 829 619 9555.\n\nA&C Aura Cleaning` },
  reminder: b => b.lang === 'en'
    ? { subject: `Reminder: cleaning tomorrow at ${b.time}`, text: `Hi ${b.name}, we remind you of your cleaning (${b.code}) tomorrow, ${b.date}, at ${b.time}, at ${b.address}. See you there!\n\nA&C Aura Cleaning` }
    : { subject: `Recordatorio: limpieza mañana a las ${b.time}`, text: `Hola ${b.name}, te recordamos tu limpieza (${b.code}) mañana ${b.date} a las ${b.time} en ${b.address}. ¡Nos vemos!\n\nA&C Aura Cleaning` },
  review: b => b.lang === 'en'
    ? { subject: 'How did we do? – A&C Aura Cleaning', text: `Hi ${b.name}, thank you for trusting us. Would you leave us a review on Google? It takes a minute:\n${env.GOOGLE_REVIEW_URL || ''}\n\nA&C Aura Cleaning` }
    : { subject: '¿Cómo lo hicimos? – A&C Aura Cleaning', text: `Hola ${b.name}, gracias por confiar en nosotros. ¿Nos dejas una reseña en Google? Toma un minuto:\n${env.GOOGLE_REVIEW_URL || ''}\n\nA&C Aura Cleaning` },
  admin: b => ({ subject: `Nueva reserva ${b.code}: ${b.date} ${b.time}`, text: `Nueva reserva ${b.code}\n${b.name} · ${b.phone} · ${b.email}\n${SERVICE.es[b.service]} · ${b.property_type} · ${b.rooms} hab. / ${b.bathrooms} baños\n${b.date} ${b.time}\n${b.address}\nNotas: ${b.notes || '-'}` }),
};

export async function sendEmail(db, to, { subject, text }, ref = {}) {
  let status = 'skipped', detail = null;
  try {
    if (getMailer()) { await mailer.sendMail({ from: env.MAIL_FROM || env.SMTP_USER, to, subject, text }); status = 'sent'; }
    else console.log(`[email skipped] to ${to}: ${subject}`);
  } catch (e) { status = 'failed'; detail = e.message; console.error('email failed:', e.message); }
  await logContact(db, { ...ref, channel: 'email', status, detail: detail || subject });
  return status;
}

export async function sendWhatsApp(db, phone, text, ref = {}) {
  let status = 'skipped', detail = null;
  try {
    if (env.WA_TOKEN && env.WA_PHONE_ID) {
      const r = await fetch(`https://graph.facebook.com/v21.0/${env.WA_PHONE_ID}/messages`, {
        method: 'POST', headers: { Authorization: `Bearer ${env.WA_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: waNumber(phone), type: 'text', text: { body: text } }),
      });
      if (!r.ok) throw new Error(`WhatsApp API ${r.status}: ${await r.text()}`);
      status = 'sent';
    } else console.log(`[whatsapp skipped] to ${phone}: ${text.split('\n')[0]}`);
  } catch (e) { status = 'failed'; detail = e.message; console.error('whatsapp failed:', e.message); }
  await logContact(db, { ...ref, channel: 'whatsapp', status, detail: detail || text.slice(0, 200) });
  return status;
}

// One message to the customer on both channels.
export async function notifyCustomer(db, b, kind) {
  const m = messages[kind](b), ref = { customer_id: b.customer_id, booking_id: b.id, kind };
  await Promise.all([sendEmail(db, b.email, m, ref), sendWhatsApp(db, b.phone, m.text, ref)]);
}

export async function notifyAdmin(db, b) {
  const m = messages.admin(b), ref = { booking_id: b.id, kind: 'admin_new' };
  await Promise.all([
    env.ADMIN_EMAIL ? sendEmail(db, env.ADMIN_EMAIL, m, ref) : null,
    env.ADMIN_WHATSAPP ? sendWhatsApp(db, env.ADMIN_WHATSAPP, m.text, ref) : null,
  ]);
}

// Hourly: reminders for tomorrow's confirmed bookings (Santo Domingo time, UTC-4, no DST).
export async function sendReminders(db, now = new Date()) {
  const tomorrow = new Date(now.getTime() - 4 * 3600e3 + 24 * 3600e3).toISOString().slice(0, 10);
  const { rows: due } = await db.query(`SELECT b.* FROM bookings b
    WHERE b.date = $1 AND b.status = 'confirmado' AND b.reminder_sent = 0`, [tomorrow]);
  for (const b of due) {
    await db.query('UPDATE bookings SET reminder_sent = 1 WHERE id = $1', [b.id]);
    await notifyCustomer(db, b, 'reminder');
  }
  return due.length;
}

// Google reviews above 3.5 stars, cached 12 h. Needs GOOGLE_PLACES_KEY and GOOGLE_PLACE_ID.
let cache = { at: 0, data: [] };
export async function googleReviews() {
  if (!env.GOOGLE_PLACES_KEY || !env.GOOGLE_PLACE_ID) return [];
  if (Date.now() - cache.at < 12 * 3600e3) return cache.data;
  try {
    const r = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(env.GOOGLE_PLACE_ID)}?languageCode=es`, {
      headers: { 'X-Goog-Api-Key': env.GOOGLE_PLACES_KEY, 'X-Goog-FieldMask': 'reviews' },
    });
    if (!r.ok) throw new Error(`Places API ${r.status}`);
    const { reviews = [] } = await r.json();
    cache = { at: Date.now(), data: reviews.filter(v => v.rating > 3.5).map(v => ({
      author: v.authorAttribution?.displayName || 'Google', photo: v.authorAttribution?.photoUri || null,
      rating: v.rating, text: v.text?.text || v.originalText?.text || '', when: v.relativePublishTimeDescription || '',
    })) };
  } catch (e) { console.error('reviews:', e.message); cache.at = Date.now() - 11 * 3600e3; } // retry in 1 h
  return cache.data;
}
