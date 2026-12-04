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

// Stateless session: "adminId.expiry.hmac" in an HttpOnly, SameSite=Strict cookie.
const SESSION_HOURS = 8;
const sign = (secret, data) => createHmac('sha256', secret).update(data).digest('base64url');
export function makeSession(secret, adminId) {
  const data = `${adminId}.${Date.now() + SESSION_HOURS * 3600e3}`;
  return `${data}.${sign(secret, data)}`;
}
export function readSession(secret, token) {
  const [id, exp, mac] = String(token || '').split('.');
  if (!mac) return null;
  const good = sign(secret, `${id}.${exp}`);
  if (mac.length !== good.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  return Number(exp) > Date.now() ? Number(id) : null;
}
export const cookieOpts = secure => ({ httpOnly: true, sameSite: 'strict', secure, path: '/', maxAge: SESSION_HOURS * 3600e3 });

// shortcut: in-memory per-IP limiter, resets on restart and is per-process; move to Redis if you run several instances.
export function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now(), key = req.ip;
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
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com", "img-src 'self' data: https://*.googleusercontent.com", "connect-src 'self'",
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
