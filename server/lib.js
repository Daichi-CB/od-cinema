import crypto from 'node:crypto';
import { db, one, all, run, now, getSetting } from './db.js';
import { config } from './config.js';

export class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
export const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const rand = (n = 24) => crypto.randomBytes(n).toString('base64url');

// ---------- validation ----------
export function str(v, { min = 0, max = 5000, name = 'Талбар', required = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') fail(422, `${name} буруу байна`);
  v = String(v).trim();
  if (required && !v) fail(422, `${name} шаардлагатай`);
  if (v.length < min) fail(422, `${name} хамгийн багадаа ${min} тэмдэгт байна`);
  if (v.length > max) fail(422, `${name} хэт урт байна (≤${max})`);
  return v;
}
export function int(v, { min = -Infinity, max = Infinity, name = 'Тоо', def } = {}) {
  if ((v === undefined || v === null || v === '') && def !== undefined) return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(422, `${name} буруу байна`);
  return n;
}
export const oneOf = (v, list, name = 'Утга') => (list.includes(v) ? v : fail(422, `${name} буруу байна`));
export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
export function slugify(s) {
  const map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', ө: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ү: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  const base = String(s).toLowerCase().split('').map((c) => map[c] ?? c).join('').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'kino';
  let slug = base, i = 2;
  while (one('SELECT 1 FROM movies WHERE slug=?', slug)) slug = `${base}-${i++}`;
  return slug;
}

// ---------- roles & permissions (checked on the server for every admin route) ----------
const PERMS = {
  admin: ['admin.view', 'movies.manage', 'uploads.review', 'users.manage', 'genres.manage', 'comments.manage', 'settings.manage', 'payments.manage', 'reports.manage', 'upload', 'premium.bypass'],
  moderator: ['admin.view', 'uploads.review', 'comments.manage', 'reports.manage', 'upload', 'premium.bypass'],
  creator: ['upload'], premium: [], user: [],
};
export function can(user, perm) {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  if (perm === 'upload' && (user.can_upload || (user.role === 'creator' && getSetting('creators_can_upload')))) return true;
  return (PERMS[user.role] || []).includes(perm);
}
export const permsOf = (user) => ['admin.view', 'movies.manage', 'uploads.review', 'users.manage', 'genres.manage', 'comments.manage', 'settings.manage', 'payments.manage', 'reports.manage', 'upload', 'premium.bypass'].filter((p) => can(user, p));
export function need(ctx, perm) {
  if (!ctx.user) fail(401, 'Нэвтэрнэ үү');
  if (perm && !can(ctx.user, perm)) fail(403, 'Танд энэ үйлдлийг хийх эрх байхгүй');
  return ctx.user;
}

// ---------- sessions ----------
export const SESSION_COOKIE = 'odc_sid';
export function createSession(userId, remember) {
  const token = rand(32), csrf = rand(18);
  const ttl = remember ? 30 * 86400000 : 86400000;
  run('INSERT INTO sessions(token_hash,user_id,csrf,expires_at,created_at) VALUES (?,?,?,?,?)', sha256(token), userId, csrf, new Date(Date.now() + ttl).toISOString(), now());
  const cookie = `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${config.secureCookies ? '; Secure' : ''}${remember ? `; Max-Age=${ttl / 1000}` : ''}`;
  return { cookie, csrf };
}
export function readSession(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  if (!m) return null;
  const s = one(`SELECT s.id sid, s.csrf, s.expires_at, u.*, r.slug role FROM sessions s JOIN users u ON u.id=s.user_id JOIN roles r ON r.id=u.role_id WHERE s.token_hash=?`, sha256(m[1]));
  if (!s || s.expires_at < now()) return null;
  if (s.status === 'suspended') return null;
  return s;
}
export const clearCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

// ---------- rate limit (in-memory) ----------
// shortcut: per-process buckets; move to Redis when running more than one server instance.
const buckets = new Map();
export function rateLimit(key, limit, windowMs) {
  const t = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < t) { buckets.set(key, { n: 1, reset: t + windowMs }); return; }
  if (++b.n > limit) fail(429, 'Хэт олон хүсэлт илгээлээ. Түр хүлээгээд дахин оролдоно уу.');
}
setInterval(() => { const t = Date.now(); for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k); }, 60000).unref();

// ---------- audit, notifications, mail ----------
export const audit = (ctx, action, target, details) =>
  run('INSERT INTO audit_logs(user_id,action,target,details,ip,created_at) VALUES (?,?,?,?,?,?)', ctx?.user?.id ?? null, action, target == null ? null : String(target), details ? JSON.stringify(details) : null, ctx?.ip ?? null, now());

export function notify(userId, title, body = '', link = '', type = 'info', dedupeKey = null) {
  const r = run('INSERT OR IGNORE INTO notifications(user_id,type,title,body,link,dedupe_key,created_at) VALUES (?,?,?,?,?,?,?)', userId, type, title, body, link, dedupeKey, now());
  if (r.changes && type === 'billing') {
    const u = one('SELECT email FROM users WHERE id=?', userId);
    if (u) sendMail(u.email, title, `${body}\n\n${config.publicUrl}${link}`);
  }
  return r.changes > 0;
}
export const notifyAdmins = (title, body, link) =>
  all("SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE r.slug IN ('super_admin','admin','moderator')").forEach((a) => notify(a.id, title, body, link, 'admin'));

export async function sendMail(to, subject, text) {
  if (!config.mail.resendKey || !config.mail.from) { console.log(`[mail:not-configured] → ${to}: ${subject}\n${text}`); return false; }
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${config.mail.resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.mail.from, to, subject, text }),
    });
    if (!r.ok) console.error('[mail] failed', r.status, await r.text());
    return r.ok;
  } catch (e) { console.error('[mail] error', e.message); return false; }
}

// ---------- subscriptions ----------
export const activeSub = (userId) => one("SELECT * FROM user_subscriptions WHERE user_id=? AND status='active' AND expires_at>? ORDER BY expires_at DESC LIMIT 1", userId, now());
export const hasPremium = (user) => Boolean(user && (can(user, 'premium.bypass') || user.role === 'premium' || activeSub(user.id)));
// Premium titles are locked for free users, except a series' first m.free_episodes episodes (index = 0-based across seasons).
export const isLocked = (m, user, index = Infinity) => Boolean(m.is_premium) && index >= (m.free_episodes || 0) && !hasPremium(user);
export function subscriptionState(user) {
  if (user.status === 'suspended') return { state: 'SUSPENDED' };
  const sub = activeSub(user.id);
  if (sub) return { state: 'ACTIVE', starts_at: sub.starts_at, expires_at: sub.expires_at, days_left: Math.ceil((Date.parse(sub.expires_at) - Date.now()) / 86400000) };
  if (one("SELECT 1 FROM payment_transactions WHERE user_id=? AND status IN ('pending','reviewing') AND (expires_at IS NULL OR expires_at>?)", user.id, now())) return { state: 'PENDING PAYMENT' };
  const last = one('SELECT expires_at FROM user_subscriptions WHERE user_id=? ORDER BY expires_at DESC LIMIT 1', user.id);
  return last ? { state: 'EXPIRED', expires_at: last.expires_at } : { state: 'FREE' };
}

// ---------- movie serialization ----------
export const MOVIE_SELECT = `SELECT m.*,
  (SELECT group_concat(g.slug || ':' || g.name, '|') FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id WHERE mg.movie_id=m.id) AS genre_list,
  (SELECT round(avg(score),1) FROM ratings r WHERE r.movie_id=m.id) AS rating,
  (SELECT count(*) FROM ratings r WHERE r.movie_id=m.id) AS rating_count
  FROM movies m`;
export const img = (file) => (file ? `/media/img/${file}` : null);
export function card(m) {
  const pub = m.published_at || m.created_at;
  return {
    id: m.id, slug: m.slug, title: m.title, title_en: m.title_en, title_mn: m.title_mn, year: m.year, duration_min: m.duration_min, age_rating: m.age_rating,
    kind: m.kind, is_premium: !!m.is_premium, free_episodes: m.is_premium ? m.free_episodes || 0 : 0, is_ai: !!m.is_ai, is_mongolian: !!m.is_mongolian, is_demo: !!m.is_demo, summary: m.summary, country: m.country,
    genres: (m.genre_list || '').split('|').filter(Boolean).map((x) => { const [slug, name] = x.split(':'); return { slug, name }; }),
    rating: m.rating, rating_count: m.rating_count || 0, views: m.views, status: m.status, created_at: m.created_at, published_at: m.published_at,
    is_new: Date.now() - Date.parse(pub) < 14 * 86400000,
    poster: img(m.poster) || `/art/poster/${m.id}.svg`, backdrop: img(m.backdrop) || `/art/backdrop/${m.id}.svg`,
  };
}
export const PUBLISHED = "m.status='published'";

// ---------- generated cinematic artwork (original SVG, no third-party images) ----------
function prng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const hsl = (h, s, l, a = 1) => `hsla(${((h % 360) + 360) % 360},${s}%,${l}%,${a})`;

export function artSvg({ w, h, hue = 265, scene = 'abstract', seed = 1, title = '', subtitle = '' }) {
  const r = prng(seed * 9973 + 17);
  const H = Number(hue) || 265;
  const hz = h * (scene === 'space' ? 0.75 : 0.62); // horizon
  const p = [];
  p.push(`<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hsl(H, 55, 5)}"/><stop offset=".55" stop-color="${hsl(H + 10, 60, 16)}"/><stop offset="1" stop-color="${hsl(H + 35, 75, 38)}"/></linearGradient>
<radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${hsl(H + 40, 100, 85, 0.95)}"/><stop offset=".25" stop-color="${hsl(H + 30, 95, 65, 0.55)}"/><stop offset="1" stop-color="${hsl(H, 90, 50, 0)}"/></radialGradient>
<radialGradient id="vig" cx="50%" cy="45%" r="75%"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".85"/></radialGradient>
<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset=".5" stop-color="#08090E" stop-opacity="0"/><stop offset="1" stop-color="#08090E" stop-opacity=".95"/></linearGradient>
<linearGradient id="ray" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hsl(H + 40, 100, 80, 0.35)}"/><stop offset="1" stop-color="${hsl(H, 100, 70, 0)}"/></linearGradient>
<filter id="blur"><feGaussianBlur stdDeviation="${Math.round(w / 40)}"/></filter>
<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .09 0"/></filter>
</defs><rect width="${w}" height="${h}" fill="url(#sky)"/>`);
  // nebula / atmosphere
  for (let i = 0; i < 4; i++) p.push(`<ellipse cx="${r() * w}" cy="${r() * hz}" rx="${w * (0.2 + r() * 0.3)}" ry="${h * (0.08 + r() * 0.15)}" fill="${hsl(H + (r() * 80 - 40), 90, 45, 0.25)}" filter="url(#blur)"/>`);
  // stars
  const stars = scene === 'space' ? 160 : 50;
  for (let i = 0; i < stars; i++) p.push(`<circle cx="${(r() * w).toFixed(1)}" cy="${(r() * hz * 0.9).toFixed(1)}" r="${(r() * (scene === 'space' ? 1.8 : 1.1)).toFixed(2)}" fill="#fff" opacity="${(0.3 + r() * 0.7).toFixed(2)}"/>`);
  // light source
  const sx = w * (0.3 + r() * 0.4), sy = scene === 'space' ? h * (0.3 + r() * 0.2) : hz - h * (0.05 + r() * 0.12), sr = Math.min(w, h) * (scene === 'space' ? 0.22 : 0.09);
  p.push(`<circle cx="${sx}" cy="${sy}" r="${sr * 4}" fill="url(#glow)"/>`);
  if (scene === 'space') {
    p.push(`<circle cx="${sx}" cy="${sy}" r="${sr}" fill="${hsl(H + 20, 50, 22)}"/><circle cx="${sx - sr * 0.25}" cy="${sy - sr * 0.25}" r="${sr * 0.95}" fill="${hsl(H + 30, 70, 50, 0.35)}"/>`);
    p.push(`<ellipse cx="${sx}" cy="${sy}" rx="${sr * 1.9}" ry="${sr * 0.35}" fill="none" stroke="${hsl(H + 50, 90, 80, 0.6)}" stroke-width="${sr * 0.06}" transform="rotate(-18 ${sx} ${sy})"/>`);
  } else p.push(`<circle cx="${sx}" cy="${sy}" r="${sr}" fill="${hsl(H + 45, 100, 88)}"/>`);
  // light rays
  for (let i = 0; i < 5; i++) { const x = r() * w, s = w * (0.04 + r() * 0.08); p.push(`<polygon points="${x},0 ${x + s},0 ${x + s * 4 - w * 0.2},${h} ${x - w * 0.2},${h}" fill="url(#ray)" opacity="${0.3 + r() * 0.4}"/>`); }
  const layer = (k, n) => hsl(H + 15, 45, Math.max(3, 14 - k * 4), 1) + (n ? '' : '');
  const ridge = (base, amp, k, jag) => {
    let d = `M0 ${h} L0 ${base}`;
    const steps = jag ? 14 : 6;
    for (let i = 1; i <= steps; i++) {
      const x = (w * i) / steps, y = base - r() * amp;
      d += jag ? ` L${x.toFixed(0)} ${y.toFixed(0)}` : ` Q${(x - w / steps / 2).toFixed(0)} ${(y - amp * 0.6).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)}`;
    }
    return `<path d="${d} L${w} ${h} Z" fill="${layer(k)}"/>`;
  };
  if (scene === 'city') {
    for (let k = 0; k < 3; k++) {
      let x = -10;
      while (x < w) {
        const bw = w * (0.03 + r() * 0.06), bh = h * (0.12 + r() * (0.35 - k * 0.08)), y = hz + k * h * 0.08 - bh;
        p.push(`<rect x="${x.toFixed(0)}" y="${y.toFixed(0)}" width="${bw.toFixed(0)}" height="${(h - y).toFixed(0)}" fill="${hsl(H + 15, 40, 9 - k * 2.5)}"/>`);
        if (k > 0) for (let wy = y + 8; wy < hz + 40; wy += 14) for (let wx = x + 5; wx < x + bw - 6; wx += 10) if (r() < 0.22) p.push(`<rect x="${wx.toFixed(0)}" y="${wy.toFixed(0)}" width="4" height="6" fill="${hsl(H + 50 + r() * 40, 100, 70, 0.75)}"/>`);
        x += bw + 2;
      }
    }
  } else if (scene === 'forest') {
    for (let k = 0; k < 3; k++) for (let i = 0; i < 26; i++) {
      const x = r() * w, th = h * (0.18 + r() * 0.22) * (1 + k * 0.3), base = hz + k * h * 0.1;
      p.push(`<polygon points="${x},${base - th} ${x - th * 0.22},${base + 20} ${x + th * 0.22},${base + 20}" fill="${layer(k)}"/>`);
    }
    p.push(`<rect y="${hz + h * 0.2}" width="${w}" height="${h}" fill="${layer(3)}"/>`);
  } else if (scene === 'ocean') {
    p.push(`<rect y="${hz}" width="${w}" height="${h - hz}" fill="${hsl(H + 10, 60, 8)}"/>`);
    for (let i = 0; i < 40; i++) { const y = hz + (r() ** 1.6) * (h - hz), lw = w * (0.03 + r() * 0.12) * (1 - (y - hz) / h); p.push(`<rect x="${sx - lw / 2 + (r() - 0.5) * 60}" y="${y}" width="${lw}" height="2" fill="${hsl(H + 45, 100, 85, 0.5)}"/>`); }
  } else if (scene === 'mountains') {
    p.push(ridge(hz - h * 0.12, h * 0.25, 0, true), ridge(hz, h * 0.18, 1, true), ridge(hz + h * 0.12, h * 0.12, 2, true));
  } else if (scene === 'steppe' || scene === 'desert') {
    p.push(ridge(hz, h * 0.06, 0, false), ridge(hz + h * 0.08, h * 0.05, 1, false));
    if (scene === 'steppe') for (let i = 0; i < 3; i++) { const gx = w * (0.15 + r() * 0.7), gy = hz + h * 0.1 + r() * h * 0.05, gs = w * 0.012 + r() * 6; p.push(`<rect x="${gx - gs}" y="${gy - gs * 0.9}" width="${gs * 2}" height="${gs * 0.9}" fill="${hsl(H, 20, 85, 0.85)}"/><polygon points="${gx - gs * 1.1},${gy - gs * 0.9} ${gx},${gy - gs * 1.5} ${gx + gs * 1.1},${gy - gs * 0.9}" fill="${hsl(H, 20, 90, 0.9)}"/>`); }
    p.push(ridge(hz + h * 0.18, h * 0.05, 2, false));
  } else {
    for (let i = 0; i < 5; i++) p.push(`<circle cx="${w / 2}" cy="${h * 0.45}" r="${Math.min(w, h) * (0.12 + i * 0.09)}" fill="none" stroke="${hsl(H + i * 12, 90, 70, 0.18 - i * 0.025)}" stroke-width="2"/>`);
    p.push(ridge(hz + h * 0.1, h * 0.08, 1, false));
  }
  // silhouette figure for depth
  if (scene !== 'space' && r() < 0.7) { const fx = w * (0.35 + r() * 0.3), fy = hz + h * 0.16, fs = h * 0.05; p.push(`<g fill="#05060a"><circle cx="${fx}" cy="${fy - fs * 1.55}" r="${fs * 0.22}"/><path d="M${fx - fs * 0.32} ${fy - fs * 1.3} h${fs * 0.64} l${fs * 0.12} ${fs * 1.3} h-${fs * 0.88} z"/></g>`); }
  p.push(`<rect width="${w}" height="${h}" fill="url(#vig)"/><rect width="${w}" height="${h}" filter="url(#grain)" opacity=".55"/>`);
  if (title) {
    p.push(`<rect width="${w}" height="${h}" fill="url(#fade)"/>`);
    const words = String(title).toUpperCase().split(/\s+/), lines = [];
    for (const wd of words) { const last = lines[lines.length - 1]; if (last && (last + ' ' + wd).length <= 11) lines[lines.length - 1] = last + ' ' + wd; else lines.push(wd); }
    const fs = Math.min(w * 0.11, (w * 1.6) / Math.max(...lines.map((l) => l.length), 6));
    lines.forEach((l, i) => p.push(`<text x="${w / 2}" y="${h * 0.86 - (lines.length - 1 - i) * fs * 1.08}" text-anchor="middle" font-family="Unbounded, 'Segoe UI', Arial, sans-serif" font-weight="800" font-size="${fs.toFixed(0)}" letter-spacing="${(fs * 0.04).toFixed(1)}" fill="#fff">${xml(l)}</text>`));
    if (subtitle) p.push(`<text x="${w / 2}" y="${h * 0.93}" text-anchor="middle" font-family="'Segoe UI', Arial, sans-serif" font-size="${(w * 0.032).toFixed(0)}" letter-spacing="3" fill="${hsl(H + 40, 90, 85, 0.85)}">${xml(subtitle)}</text>`);
    p.push(`<text x="${w / 2}" y="${h * 0.06}" text-anchor="middle" font-family="'Segoe UI', Arial, sans-serif" font-weight="700" font-size="${(w * 0.028).toFixed(0)}" letter-spacing="6" fill="#fff" opacity=".7">OD CINEMA</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice">${p.join('')}</svg>`;
}
export const GENRE_SCENE = { action: 'city', adventure: 'mountains', thriller: 'city', horror: 'forest', scifi: 'space', drama: 'steppe', comedy: 'abstract', romance: 'ocean', mystery: 'forest', animation: 'abstract', documentary: 'steppe', fantasy: 'mountains', war: 'mountains', crime: 'city', history: 'steppe' };

export { db, one, all, run, now };
