// GitHub Pages build only (scripts/build-static.mjs adds this script): there is no server, so the app's
// /api calls are answered in the browser from data.json, which the build fills from the real server code.
// Anything that needs a server (login, upload, payments, admin...) gets a 503 with a clear explanation.
import { parseQuery, ruleReply } from './query.js';

const BASE = window.ODC_BASE || '';
const real = window.fetch.bind(window);
const data = real(`${BASE}/data.json`).then((r) => r.json());
const OFF = 'Энэ бол GitHub Pages дээрх статик демо. Нэвтрэх, бүртгүүлэх, үнэлгээ, сэтгэгдэл, upload, төлбөр, админ зэрэг нь Node.js сервер дээр ажиллана (README-г үзнэ үү).';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const lc = (s) => String(s ?? '').toLowerCase();
const DAY = 86400000;

function matchQ(D, c, q) {
  const fields = [c.title, c.title_mn, c.title_en, c.keywords, c.summary, c.country, ...c.cast, ...c.genres.flatMap((g) => [g.name, D.genreEn[g.slug]])].map(lc);
  return String(q).trim().split(/\s+/).slice(0, 6).every((t) => String(c.year) === t || fields.some((f) => f.includes(lc(t))));
}
const byNew = (a, b) => Date.parse(b.published_at) - Date.parse(a.published_at);
const byRating = (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || b.views - a.views;
const SORTS = {
  new: byNew, views: (a, b) => b.views - a.views, rating: byRating, az: (a, b) => a.title.localeCompare(b.title),
  old: (a, b) => (a.year || 0) - (b.year || 0) || -byNew(a, b),
};

// Mirrors GET /api/movies in server/api.js.
function list(D, q) {
  const sort = q.sort || 'new';
  if (!SORTS[sort] && sort !== 'trending') return [{ error: 'Эрэмбэ буруу' }, 422];
  const items = D.cards.filter((c) => (!q.q || matchQ(D, c, q.q))
    && (!q.genre || c.genres.some((g) => g.slug === q.genre))
    && (!q.year_from || c.year >= +q.year_from) && (!q.year_to || c.year <= +q.year_to)
    && (!q.country || c.country === q.country) && (!q.rating_min || (c.rating ?? -1) >= +q.rating_min)
    && (!q.dur_max || c.duration_min <= +q.dur_max) && (!q.dur_min || c.duration_min >= +q.dur_min)
    && (q.origin !== 'mn' || c.is_mongolian) && (q.origin !== 'foreign' || !c.is_mongolian)
    && (!q.mncat || c.mn_category === q.mncat) && (!q.kind || c.kind === q.kind)
    && (q.ai !== '1' || c.is_ai) && (q.ai !== '0' || !c.is_ai)
    && (q.premium !== '1' || c.is_premium) && (q.premium !== '0' || !c.is_premium)
    && (q.new !== '1' || Date.now() - Date.parse(c.published_at) < 30 * DAY));
  items.sort(sort === 'trending' ? (a, b) => D.trending.indexOf(a.id) - D.trending.indexOf(b.id) : SORTS[sort]);
  const limit = Math.min(60, Math.max(1, +q.limit || 24)), page = Math.max(1, +q.page || 1);
  return [{ total: items.length, items: items.slice((page - 1) * limit, page * limit), page, pages: Math.max(1, Math.ceil(items.length / limit)) }];
}

// Mirrors GET /api/suggest.
function suggest(D, q) {
  const l = lc(String(q || '').trim());
  if (!l) return { movies: [], people: [], genres: [] };
  return {
    movies: D.cards.filter((c) => [c.title, c.title_en, c.title_mn].some((t) => lc(t).includes(l))).sort(SORTS.views).slice(0, 6),
    people: [...new Set(D.cards.flatMap((c) => c.cast))].filter((n) => lc(n).includes(l)).slice(0, 4),
    genres: D.genres.filter((g) => lc(g.name).includes(l) || lc(g.name_en).includes(l)).slice(0, 4).map((g) => ({ slug: g.slug, name: g.name })),
  };
}

// Mirrors ruleSearch() in server/ai.js (the no-API-key CINE AI path).
function ruleSearch(D, q) {
  const find = (t) => D.cards.find((c) => lc(c.title).includes(lc(t)) || lc(c.title_en).includes(lc(t)));
  const f = parseQuery(q, (t) => { const c = find(t) || find(t.split(' ').pop()); return c && { id: c.id, title: c.title, genres: c.genres.map((g) => g.slug) }; });
  const structured = f.genres.length || f.maxDur || f.family || f.mongolian || f.ai || f.kind || f.year || f.similar;
  let items;
  if (structured) {
    const score = (c) => c.genres.filter((g) => f.genres.includes(g.slug)).length;
    items = D.cards.filter((c) => (!f.genres.length || score(c) > 0) && (!f.maxDur || (c.duration_min != null && c.duration_min <= f.maxDur))
      && (!f.family || ['0+', '6+', '12+'].includes(c.age_rating)) && (!f.mongolian || c.is_mongolian) && (!f.ai || c.is_ai)
      && (!f.kind || c.kind === f.kind) && (!f.year || c.year === f.year) && (!f.similar || c.id !== f.similar.id))
      .sort(f.sort === 'rating' ? byRating : f.sort === 'new' ? byNew : (a, b) => score(b) - score(a) || b.views - a.views || byNew(a, b)).slice(0, 8);
  } else items = list(D, { q, limit: 8 })[0].items;
  const names = f.genres.map((s) => D.genres.find((g) => g.slug === s)?.name).filter(Boolean);
  return { reply: ruleReply(f, items, names), movies: items, source: 'rules' };
}

window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return real(input, init);
  const D = await data, p = url.pathname, q = Object.fromEntries(url.searchParams), method = (init.method || 'GET').toUpperCase();
  let m;
  if (method === 'GET') {
    if (p === '/api/me') return json({ user: null, csrf: 'anon', unread: 0 });
    if (p === '/api/config') return json(D.config);
    if (p === '/api/home') return json(D.home);
    if (p === '/api/genres') return json(D.genres);
    if (p === '/api/recommendations') return json(D.recs);
    if (p === '/api/movies') return json(...list(D, q));
    if (p === '/api/suggest') return json(suggest(D, q.q));
    if ((m = p.match(/^\/api\/movies\/(\d+)\/comments$/))) return json(D.comments[m[1]] || { items: [], total: 0 });
    if ((m = p.match(/^\/api\/movies\/([^/]+)$/))) return D.movies[decodeURIComponent(m[1])] ? json(D.movies[decodeURIComponent(m[1])]) : json({ error: 'Кино олдсонгүй' }, 404);
    if ((m = p.match(/^\/api\/play\/([^/]+)$/))) {
      const slug = decodeURIComponent(m[1]), r = D.play[q.ep ? `${slug}?ep=${q.ep}` : slug] || D.play[slug];
      return r ? json(r.body, r.status) : json({ error: 'Кино олдсонгүй' }, 404);
    }
  }
  if (method === 'POST' && p === '/api/progress') return json({ ok: true });
  if (method === 'POST' && (p === '/api/ai/search' || p === '/api/ai/chat')) {
    const b = JSON.parse(init.body || '{}');
    return json({ ...ruleSearch(D, String(b.q || b.message || '').slice(0, 1000)), conversation_id: null });
  }
  return json({ error: OFF }, 503);
};

// The app writes root-relative links ("/movie/x"); on Pages they must live under BASE ("/od-cinema/movie/x").
const fixUrl = (u) => (u.startsWith('/') && !u.startsWith('//') && !u.startsWith(BASE + '/') ? BASE + u : u);
async function fix(el) {
  const els = [el, ...el.querySelectorAll('a[href], img[src], video[src]')];
  for (const n of els) {
    if (n.tagName === 'A' && n.getAttribute('href')) n.setAttribute('href', fixUrl(n.getAttribute('href')));
    else if (n.tagName === 'IMG' && n.getAttribute('src')) n.setAttribute('src', fixUrl(n.getAttribute('src')));
    else if (n.tagName === 'VIDEO') {
      const t = n.getAttribute('src')?.match(/^\/api\/trailer\/(\d+)$/); // trailer modal: point straight at the video file
      if (t) n.src = (await data).trailers[t[1]] || '';
    }
  }
}
new MutationObserver((muts) => muts.forEach((mu) => mu.addedNodes.forEach((n) => n.nodeType === 1 && fix(n)))).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('DOMContentLoaded', () => fix(document.body));
