import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';

export function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pw, salt, 64).toString('hex')}`;
}
export function checkPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  return timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(pw, salt, 64));
}

// A real hash of a random password: a login for a user that does not exist checks against it, so the answer
// takes as long as for a real user and does not reveal which usernames exist.
export const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'));

// Stateless session: "adminId.expiry.stamp.hmac" in an HttpOnly, SameSite=Strict cookie. The stamp comes from the
// admin's password hash, so changing the password (npm run add-admin) ends every session opened with the old one.
const SESSION_HOURS = 8;
const sign = (secret, data) => createHmac('sha256', secret).update(data).digest('base64url');
export const passStamp = (secret, passHash) => sign(secret, 'pw:' + passHash).slice(0, 16);
export function makeSession(secret, adminId, passHash) {
  const data = `${adminId}.${Date.now() + SESSION_HOURS * 3600e3}.${passStamp(secret, passHash)}`;
  return `${data}.${sign(secret, data)}`;
}
// Returns { id, stamp } or null. The caller checks the stamp against the admin's current password hash.
export function readSession(secret, token) {
  const [id, exp, stamp, mac] = String(token || '').split('.');
  if (!mac) return null;
  const good = sign(secret, `${id}.${exp}.${stamp}`);
  if (mac.length !== good.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  return Number(exp) > Date.now() ? { id: Number(id), stamp } : null;
}
export const cookieOpts = secure => ({ httpOnly: true, sameSite: 'strict', secure, path: '/', maxAge: SESSION_HOURS * 3600e3 });

// The visitor's IP. Behind Railway (TRUST_PROXY set) it is X-Real-IP: Railway's edge overwrites it with the real client
// address, so a visitor cannot fake it. X-Forwarded-For can carry Railway's own IP, which would put every visitor in one bucket.
export const clientIp = req => (process.env.TRUST_PROXY && req.get('x-real-ip')?.trim()) || req.ip;

// shortcut: in-memory per-IP limiter, resets on restart and is per-process; move to Redis if you run several instances.
export function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now(), key = clientIp(req);
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + windowMs });
    else if (++h.n > max) return res.status(429).json({ error: 'too_many_requests' });
    if (hits.size > 10000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    next();
  };
}

export function securityHeaders(_req, res, next) {
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'", "script-src 'self' https://www.googletagmanager.com", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com", "img-src 'self' data: https://*.googleusercontent.com https://*.google-analytics.com https://*.googletagmanager.com", "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
      "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  });
  if (process.env.NODE_ENV === 'production') res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}
