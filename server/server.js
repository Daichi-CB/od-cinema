import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config } from './config.js';
import { HttpError, readSession, one, card, MOVIE_SELECT, artSvg, GENRE_SCENE } from './lib.js';
import { getSetting } from './db.js';
import { routes, sendJson, readBody } from './router.js';
// Route modules register themselves through route().
import './api.js';
import './media.js';
import './ai.js';
import './payments.js';
import './admin.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };
const CSP = ["default-src 'self'", "script-src 'self' https://unpkg.com https://cdn.jsdelivr.net", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com", "img-src 'self' data: blob: https:", "media-src 'self' blob: https:", "connect-src 'self' blob: https://commondatastorage.googleapis.com",
  "worker-src 'self' blob:", "frame-ancestors 'none'", "form-action 'self' https://checkout.stripe.com", "base-uri 'self'"].join('; ');

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', CSP);
}
function serveStatic(req, res, pathname) {
  const file = path.normalize(path.join(ROOT, 'public', decodeURIComponent(pathname)));
  if (!file.startsWith(path.join(ROOT, 'public') + path.sep)) return false;
  let st; try { st = fs.statSync(file); } catch { return false; }
  if (!st.isFile()) return false;
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'public, max-age=300' });
  fs.createReadStream(file).pipe(res);
  return true;
}

const escHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const indexTpl = () => fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
// Server-rendered <head> per page so link previews and crawlers get real titles/OG data.
function renderIndex(pathname) {
  const site = getSetting('site_name') || 'OD CINEMA';
  let title = `${site} — ${getSetting('tagline')}`, desc = 'Монгол хэл дээрх AI-тай кино стриминг платформ. Кино үзэх, хайх, байршуулах.', image = `${config.publicUrl}/art/backdrop/0.svg`, ld = '';
  const m = pathname.match(/^\/(?:movie|watch)\/([^/]+)$/);
  if (m) {
    const mv = one(`${MOVIE_SELECT} WHERE m.slug=? AND m.status='published'`, decodeURIComponent(m[1]));
    if (mv) {
      const c = card(mv);
      title = `${mv.title}${mv.year ? ` (${mv.year})` : ''} — ${site}`; desc = mv.summary || desc; image = config.publicUrl + c.backdrop;
      ld = JSON.stringify({ '@context': 'https://schema.org', '@type': mv.kind === 'series' ? 'TVSeries' : 'Movie', name: mv.title, alternateName: mv.title_en, description: mv.summary, dateCreated: String(mv.year || ''), image: config.publicUrl + c.poster, genre: c.genres.map((g) => g.name), ...(c.rating_count ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: c.rating, ratingCount: c.rating_count, bestRating: 10 } } : {}) }).replace(/</g, '\\u003c');
    }
  }
  const head = `<title>${escHtml(title)}</title><meta name="description" content="${escHtml(desc)}"><meta property="og:title" content="${escHtml(title)}"><meta property="og:description" content="${escHtml(desc)}"><meta property="og:image" content="${escHtml(image)}"><meta property="og:url" content="${escHtml(config.publicUrl + pathname)}"><meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="${escHtml(config.publicUrl + pathname)}">${ld ? `<script type="application/ld+json">${ld}</script>` : ''}`;
  return indexTpl().replace('<!--HEAD-->', head);
}

// Also used by scripts/build-static.mjs to pre-render the artwork for GitHub Pages.
export function artFor(kind, id) {
  let svg;
  if (kind === 'genre') {
    const g = one('SELECT * FROM genres WHERE slug=?', id);
    if (!g) return null;
    svg = artSvg({ w: 800, h: 500, hue: g.hue, scene: GENRE_SCENE[g.slug] || 'abstract', seed: g.id * 31 });
  } else {
    const m = Number(id) ? one('SELECT id,title,title_en,hue,scene,year FROM movies WHERE id=?', Number(id)) : null;
    const base = m || { id: 7, hue: 265, scene: 'space', title: 'OD CINEMA' };
    svg = kind === 'poster'
      ? artSvg({ w: 600, h: 900, hue: base.hue, scene: base.scene, seed: base.id, title: base.title, subtitle: base.title_en && base.title_en !== base.title ? base.title_en : base.year ? String(base.year) : '' })
      : artSvg({ w: 1600, h: 900, hue: base.hue, scene: base.scene, seed: base.id });
  }
  return svg;
}
function serveArt(res, kind, id) {
  const svg = artFor(kind, id);
  if (!svg) return false;
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
  res.end(svg);
  return true;
}

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  const url = new URL(req.url, 'http://x');
  const pathname = url.pathname;
  const ip = (config.trustProxy && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress;
  try {
    const art = pathname.match(/^\/art\/(poster|backdrop|genre)\/([\w-]+)\.svg$/);
    if (art && req.method === 'GET') { if (serveArt(res, art[1], art[2])) return; }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = pathname.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const session = readSession(req);
      const ctx = { req, res, params, query: Object.fromEntries(url.searchParams), user: session, ip, url };
      if (req.method !== 'GET' && pathname.startsWith('/api/') && !r.opts.noCsrf) {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'CSRF: буруу эх сурвалж');
        const token = req.headers['x-csrf-token'];
        if (!token || (session ? token !== session.csrf : token !== 'anon')) throw new HttpError(403, 'CSRF шалгалт амжилтгүй. Хуудсаа дахин ачаална уу.');
      }
      if (!r.opts.raw && req.method !== 'GET') {
        const raw = await readBody(req, r.opts.limit);
        ctx.rawBody = raw;
        if (!r.opts.rawJson && raw.length) { try { ctx.body = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'JSON буруу'); } }
      }
      ctx.body ||= {};
      if (session) ctx.user.last_seen_at = session.last_seen_at;
      const out = await r.handler(ctx);
      if (!res.writableEnded && !res.headersSent) sendJson(res, 200, out ?? { ok: true });
      return;
    }
    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'API олдсонгүй' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
    if (pathname !== '/' && serveStatic(req, res, pathname)) return;
    if (/\.\w{2,5}$/.test(pathname)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(renderIndex(pathname));
  } catch (e) {
    if (e instanceof HttpError) { if (!res.headersSent) sendJson(res, e.status, { error: e.message, ...(e.extra || {}) }); else res.end(); return; }
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: 'Серверийн алдаа гарлаа' }); else res.end();
  }
});


if (process.env.NODE_ENV !== 'test') {
  server.listen(config.port, config.host, () => console.log(`OD CINEMA → ${config.publicUrl}  (AI: ${config.ai.enabled ? 'on' : 'off'}, QPay: ${config.qpay.configured ? 'on' : 'DEMO'}, Card: ${config.stripe.configured ? 'on' : 'DEMO'})`));
}
export { server };
