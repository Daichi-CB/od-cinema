// Shared runtime: state, API client, router, UI helpers, components.
import { t, getLang } from './i18n.js';
export { t };

// BASE is "/od-cinema" in the static GitHub Pages build (set by static.js), empty on the Node server.
export const BASE = window.ODC_BASE || "";
export const unbase = (p) => (BASE && (p === BASE || p.startsWith(BASE + "/")) ? p.slice(BASE.length) || "/" : p);
export const here = () => unbase(location.pathname);
export const S = { me: null, csrf: 'anon', config: null, unread: 0 };
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const icons = () => window.lucide?.createIcons({ attrs: { 'stroke-width': 1.9 } });
export const ic = (name) => `<i data-lucide="${name}"></i>`;
export const fmtNum = (n) => new Intl.NumberFormat('mn-MN').format(n || 0);
export const money = (n) => `${fmtNum(n)}₮`;
export const fmtDate = (s) => (s ? new Date(s).toLocaleDateString('mn-MN', { year: 'numeric', month: '2-digit', day: '2-digit' }) : '—');
export const fmtDateTime = (s) => (s ? new Date(s).toLocaleString('mn-MN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtTime = (sec) => { sec = Math.max(0, Math.floor(sec || 0)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : m) + ':' + String(s).padStart(2, '0'); };
export const fmtDur = (min) => (min ? (min >= 60 ? `${Math.floor(min / 60)}ц ${min % 60 ? `${min % 60}мин` : ''}` : `${min} мин`) : '');
export const fmtSize = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
export const STATUS_MN = { draft: 'Ноорог', pending: 'Шалгалт хүлээгдэж байна', approved: 'Зөвшөөрсөн', rejected: 'Татгалзсан', published: 'Нийтлэгдсэн', unpublished: 'Түр зогсоосон',
  paid: 'Баталгаажсан', reviewing: 'Шалгаж байна', expired: 'Хугацаа дууссан', failed: 'Амжилтгүй', active: 'Идэвхтэй', suspended: 'Түдгэлзүүлсэн',
  ready: 'HLS бэлэн', processing: 'Боловсруулж байна', unavailable: 'Эх файлаар', none: 'Дараалалд', FREE: 'FREE', ACTIVE: 'PREMIUM ACTIVE', EXPIRED: 'EXPIRED', 'PENDING PAYMENT': 'PENDING PAYMENT', SUSPENDED: 'SUSPENDED' };
export const METHOD_MN = { qpay: 'QPay', card: 'Банкны карт', bank: 'Дансны шилжүүлэг' };

export async function api(path, { method = 'GET', body, raw, headers = {} } = {}) {
  const opts = { method, headers: { 'X-CSRF-Token': S.csrf, ...headers }, credentials: 'same-origin' };
  if (body !== undefined && !raw) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  if (raw) opts.body = raw;
  let res;
  try { res = await fetch(path, opts); } catch { throw Object.assign(new Error('Сүлжээний алдаа. Интернэт холболтоо шалгана уу.'), { status: 0 }); }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw Object.assign(new Error(data?.error || `Алдаа (${res.status})`), { status: res.status, data });
  return data;
}
export async function loadMe() {
  const r = await api('/api/me');
  S.me = r.user; S.csrf = r.csrf; S.unread = r.unread || 0;
  document.dispatchEvent(new Event('me'));
  return S.me;
}

// ---------- toast / modal ----------
export function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${ic(type === 'err' ? 'circle-alert' : 'circle-check')}<span>${esc(msg)}</span>`;
  $('#toasts').append(el); icons();
  setTimeout(() => el.remove(), 4200);
}
export const errToast = (e) => toast(e.message || String(e), 'err');
export function modal(html, { wide } = {}) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><button class="icon-btn x" aria-label="Хаах">${ic('x')}</button>${html}</div>`;
  const prev = document.activeElement;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  back.addEventListener('click', (e) => { if (e.target === back || e.target.closest('.x')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(back); icons();
  back.querySelector('input,textarea,button:not(.x)')?.focus();
  return { el: back.firstElementChild, close };
}
export function confirmBox(text, { ok = 'Тийм', danger, input } = {}) {
  return new Promise((resolve) => {
    const m = modal(`<h3 style="margin-bottom:12px">${esc(text)}</h3>${input ? `<textarea class="input" id="cbIn" placeholder="${esc(input)}"></textarea>` : ''}
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px"><button class="btn" data-no>Болих</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(ok)}</button></div>`);
    m.el.querySelector('[data-no]').onclick = () => { m.close(); resolve(null); };
    m.el.querySelector('[data-ok]').onclick = () => { const v = input ? m.el.querySelector('#cbIn').value.trim() : true; if (input && !v) return toast('Тайлбар бичнэ үү', 'err'); m.close(); resolve(v); };
  });
}

// ---------- router ----------
const routes = [];
export const route = (pattern, fn) => routes.push({ re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '/?$'), fn });
let cleanup = null, navId = 0;
export function go(url, { replace } = {}) {
  url = unbase(url);
  if (url === here() + location.search) return render();
  history[replace ? 'replaceState' : 'pushState']({}, '', BASE + url);
  render();
}
export async function render() {
  const id = ++navId;
  if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } }
  cleanup = null;
  document.body.classList.remove('watching');
  const path = here(), query = Object.fromEntries(new URLSearchParams(location.search));
  const app = $('#app');
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    const params = Object.fromEntries(Object.entries(m.groups || {}).map(([k, v]) => [k, decodeURIComponent(v)]));
    try {
      cleanup = await r.fn({ app, params, query, isCurrent: () => id === navId });
    } catch (e) {
      if (id !== navId) return;
      console.error(e);
      app.innerHTML = e.status === 404 ? notFoundHtml() : `<div class="page wrap">${emptyHtml('circle-alert', 'Алдаа гарлаа', esc(e.message), '<button class="btn btn-primary" data-reload>Дахин ачаалах</button>')}</div>`;
    }
    if (id === navId) { icons(); markActive(); if (!location.hash) window.scrollTo({ top: 0, behavior: 'instant' }); }
    return;
  }
  app.innerHTML = notFoundHtml(); icons(); markActive();
}
export const notFoundHtml = () => `<div class="page wrap">${emptyHtml('film', '404 — Хуудас олдсонгүй', 'Таны хайсан хуудас байхгүй эсвэл зөөгдсөн байна.', '<a class="btn btn-primary" href="/">Нүүр хуудас</a>')}</div>`;
function markActive() {
  const p = here();
  $$('.nav-links a').forEach((a) => a.classList.toggle('active', unbase(a.pathname) === p));
  $$('.bottom-nav a').forEach((a) => { const tab = a.dataset.tab; a.classList.toggle('active', tab === '/' ? p === '/' : p.startsWith(tab)); });
}
export function setTitle(title, desc) {
  document.title = title ? `${title} — ${S.config?.site_name || 'OD CINEMA'}` : `${S.config?.site_name || 'OD CINEMA'} — ${S.config?.tagline || ''}`;
  if (desc) document.querySelector('meta[name="description"]')?.setAttribute('content', desc);
}
export function requireLogin() {
  if (S.me) return true;
  go(`/login?next=${encodeURIComponent(here() + location.search)}`, { replace: true });
  return false;
}

// ---------- components ----------
export const emptyHtml = (icon, title, text = '', action = '') => `<div class="empty"><div class="em-icon">${ic(icon)}</div><h3>${title}</h3>${text ? `<p>${text}</p>` : ''}${action}</div>`;
export const loaderHtml = () => '<div class="loader"><div class="spinner" role="status" aria-label="Ачаалж байна"></div></div>';
export const skeletonGrid = (n = 12) => `<div class="grid">${Array.from({ length: n }, () => '<div><div class="skel skel-poster"></div><div class="skel skel-line"></div></div>').join('')}</div>`;
export const skeletonRail = (n = 8) => `<div class="rail">${Array.from({ length: n }, () => '<div><div class="skel skel-poster"></div><div class="skel skel-line"></div></div>').join('')}</div>`;
export const ratingHtml = (m) => (m.rating_count ? `<span class="rating" title="${m.rating_count} үнэлгээ">${ic('star')}${m.rating}</span>` : '');
export function badges(m, { compact } = {}) {
  return [m.is_new && !compact ? '<span class="badge badge-new">NEW</span>' : '', m.is_premium ? `<span class="badge badge-premium">${m.free_episodes && !compact ? `Premium · ${m.free_episodes} анги үнэгүй` : 'Premium'}</span>` : '', m.is_ai ? '<span class="badge badge-ai">AI</span>' : '',
    m.is_demo ? '<span class="badge badge-demo" title="Платформын ажиллагааг харуулах жишээ контент">Демо</span>' : ''].join('');
}
export function movieCard(m, { progress } = {}) {
  const pct = progress && progress.duration ? Math.min(100, (progress.position / progress.duration) * 100) : 0;
  const meta = [m.year, m.genres?.[0]?.name, m.kind === 'series' ? 'Цуврал' : ''].filter(Boolean).join(' · ');
  return `<article class="card">
    <a href="/movie/${esc(m.slug)}" class="poster" aria-label="${esc(m.title)}">
      <img src="${esc(m.poster)}" alt="" loading="lazy" decoding="async">
      <div class="badges">${badges(m)}</div>
      ${pct ? `<div class="progress"><i style="width:${pct}%"></i></div>` : ''}
      <div class="overlay"><p>${esc(m.summary || '')}</p>
        <div class="acts"><span class="btn btn-white" data-play="${esc(m.slug)}">${ic('play')}Үзэх</span><span class="btn btn-icon" data-list="${m.id}" title="Миний жагсаалтад нэмэх" aria-label="Миний жагсаалтад нэмэх">${ic('plus')}</span><span class="btn btn-icon" data-trailer="${m.id}" title="Trailer" aria-label="Trailer үзэх">${ic('clapperboard')}</span></div></div>
    </a>
    <div class="info"><h3>${esc(m.title)}</h3><div class="sub">${ratingHtml(m)}<span>${esc(meta)}</span>${m.views ? `<span>${ic('eye').replace('<i', '<i style="width:12px;height:12px"')} ${fmtNum(m.views)}</span>` : ''}</div></div>
  </article>`;
}
export function wideCard(m) {
  const p = m.progress || {}, pct = p.duration ? Math.min(100, (p.position / p.duration) * 100) : 0;
  const left = p.duration ? Math.max(0, Math.round((p.duration - p.position) / 60)) : 0;
  return `<a class="wcard" href="/watch/${esc(m.slug)}${p.episode_id ? `?ep=${p.episode_id}` : ''}"><div class="thumb"><img src="${esc(m.backdrop)}" alt="" loading="lazy"><div class="play"><span>${ic('play')}</span></div><div class="progress"><i style="width:${pct}%"></i></div></div>
    <h3>${esc(m.title)}</h3><small>${left ? `${left} минут үлдсэн` : 'Үргэлжлүүлэн үзэх'}</small></a>`;
}
export function rail(title, items, { more, sub, wide, render: r } = {}) {
  if (!items?.length) return '';
  return `<section class="section wrap"><div class="section-head"><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${more ? `<a class="more" href="${more}">Бүгдийг үзэх ${ic('chevron-right')}</a>` : ''}</div>
    <div class="rail-wrap"><button class="rail-btn l" aria-label="Өмнөх">${ic('chevron-left')}</button><div class="rail ${wide ? 'wide' : ''}">${items.map(r || ((m) => movieCard(m))).join('')}</div><button class="rail-btn r" aria-label="Дараах">${ic('chevron-right')}</button></div></section>`;
}
export const grid = (items, opts) => `<div class="grid">${items.map((m) => movieCard(m, opts)).join('')}</div>`;

// Card actions (event delegation, works for every page)
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-open-chat]')) return window.openChat?.();
  if (e.target.closest('[data-reload]')) return location.reload();
  const rb = e.target.closest('.rail-btn');
  if (rb) { const r = rb.parentElement.querySelector('.rail'); r.scrollBy({ left: (rb.classList.contains('l') ? -1 : 1) * r.clientWidth * 0.85, behavior: 'smooth' }); return; }
  const play = e.target.closest('[data-play]');
  if (play) { e.preventDefault(); go(`/watch/${play.dataset.play}`); return; }
  const add = e.target.closest('[data-list]');
  if (add) {
    e.preventDefault();
    if (!S.me) return go(`/login?next=${encodeURIComponent(here())}`);
    try { const r = await api(`/api/movies/${add.dataset.list}/watchlist`, { method: 'POST', body: {} }); toast(r.in_list ? 'Миний жагсаалтад нэмлээ' : 'Жагсаалтаас хаслаа'); add.innerHTML = ic(r.in_list ? 'check' : 'plus'); icons(); } catch (err) { errToast(err); }
    return;
  }
  const tr = e.target.closest('[data-trailer]');
  if (tr) { e.preventDefault(); openTrailer(`/api/trailer/${tr.dataset.trailer}`); }
});
export function openTrailer(url, title = 'Trailer') {
  const m = modal(`<h3 style="margin:0 40px 14px 0">${esc(title)}</h3><video src="${esc(url)}" controls autoplay playsinline preload="metadata"></video>`, { wide: true });
  m.el.querySelector('video').onerror = () => { m.el.querySelector('video').outerHTML = emptyHtml('video-off', 'Trailer олдсонгүй', 'Энэ кинонд trailer байршаагүй байна.'); icons(); };
}
// Long rail → horizontal swipe on mobile; translate vertical wheel on desktop is left native.
export const lang = getLang;
