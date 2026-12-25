import { BASE, unbase, here, S, $, $$, esc, ic, icons, api, loadMe, toast, errToast, modal, route, go, render, setTitle, requireLogin, emptyHtml, loaderHtml, skeletonGrid, skeletonRail,
  movieCard, wideCard, rail, grid, ratingHtml, badges, fmtDur, fmtNum, fmtDate, fmtDateTime, openTrailer, notFoundHtml, STATUS_MN, money } from './core.js';
import { setLang, getLang, apply as applyLang } from './i18n.js';

const lazy = (file, fn) => (ctx) => import(file).then((m) => m[fn](ctx));

// ================= shell =================
function renderUserSlot() {
  const slot = $('#userSlot'), me = S.me;
  $('#bellBtn').hidden = !me;
  $('#bellBtn .dot').hidden = !S.unread;
  if (!me) { slot.innerHTML = `<a class="btn btn-primary btn-sm" href="/login">${ic('log-in')}<span class="hide-mobile">Нэвтрэх</span></a>`; icons(); return; }
  const av = me.avatar ? `<img class="avatar" src="${esc(me.avatar)}" alt="">` : `<span class="avatar">${esc(me.name[0] || '?')}</span>`;
  slot.innerHTML = `<div class="menu"><button class="icon-btn" id="meBtn" aria-haspopup="true" aria-expanded="false" aria-label="Хэрэглэгчийн цэс">${av}</button>
    <div class="menu-pop" id="mePop" hidden>
      <div style="padding:8px 12px 10px"><b>${esc(me.name)}</b><div class="small muted">${me.premium ? '<span class="badge badge-premium">Premium</span>' : 'FREE хэрэглэгч'}</div></div>
      <a href="/profile">${ic('user-round')}Профайл</a><a href="/my-list">${ic('bookmark')}Миний жагсаалт</a><a href="/history">${ic('history')}Үзэлтийн түүх</a>
      <a href="/notifications">${ic('bell')}Мэдэгдэл ${S.unread ? `<span class="badge badge-new">${S.unread}</span>` : ''}</a>
      ${me.can_upload ? `<a href="/upload">${ic('upload')}Кино оруулах</a>` : ''}<a href="/premium">${ic('crown')}${me.premium ? 'Premium эрх' : 'Premium авах'}</a>
      ${me.perms.includes('admin.view') ? `<a href="/admin">${ic('layout-dashboard')}Админы удирдлага</a>` : ''}
      <button id="logoutBtn">${ic('log-out')}Гарах</button></div></div>`;
  icons();
  const pop = $('#mePop');
  $('#meBtn').onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; $('#meBtn').setAttribute('aria-expanded', String(!pop.hidden)); };
  $('#logoutBtn').onclick = async () => { await api('/api/auth/logout', { method: 'POST', body: {} }); await loadMe(); toast('Системээс гарлаа'); go('/'); };
}
document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) $('#mePop')?.setAttribute('hidden', ''); });
document.addEventListener('me', renderUserSlot);

// Shared autocomplete for nav + browse search
export function attachSuggest(input, box, onPick) {
  let timer, items = [], sel = -1;
  const close = () => { box.hidden = true; sel = -1; };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) return close();
    timer = setTimeout(async () => {
      try {
        const r = await api(`/api/suggest?q=${encodeURIComponent(q)}`);
        items = [...r.movies.map((m) => ({ href: `/movie/${m.slug}`, html: `<img src="${esc(m.poster)}" alt=""><div>${esc(m.title)}<small>${[m.year, m.genres[0]?.name].filter(Boolean).join(' · ')}</small></div>` })),
          ...r.people.map((p) => ({ href: `/movies?q=${encodeURIComponent(p)}`, html: `${ic('user-round')}<div>${esc(p)}<small>Жүжигчин / найруулагч</small></div>` })),
          ...r.genres.map((g) => ({ href: `/genre/${g.slug}`, html: `${ic('tag')}<div>${esc(g.name)}<small>Төрөл жанр</small></div>` }))];
        box.innerHTML = items.length ? items.map((it, i) => `<a href="${it.href}" data-i="${i}">${it.html}</a>`).join('') + `<a href="/movies?q=${encodeURIComponent(q)}">${ic('search')}<div>«${esc(q)}» бүх үр дүн</div></a>` : `<div class="muted small" style="padding:10px">Санал олдсонгүй</div>`;
        box.hidden = false; icons();
      } catch { close(); }
    }, 180);
  });
  input.addEventListener('keydown', (e) => {
    const links = $$('a', box);
    if (box.hidden || !links.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length; links.forEach((a, i) => a.classList.toggle('sel', i === sel)); }
    if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); close(); go(links[sel].getAttribute('href')); }
    if (e.key === 'Escape') close();
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
  box.addEventListener('click', () => { close(); onPick?.(); });
}

function setupShell() {
  const nav = $('#nav');
  const onScroll = () => nav.classList.toggle('compact', window.scrollY > 30);
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
  const form = $('.nav-search');
  form.addEventListener('submit', (e) => { e.preventDefault(); const q = form.q.value.trim(); go(q ? `/movies?q=${encodeURIComponent(q)}` : '/movies'); form.q.blur(); });
  attachSuggest(form.q, $('.suggest', form), () => { form.q.value = ''; });
  $('#langBtn').textContent = getLang().toUpperCase();
  $('#langBtn').onclick = () => { setLang(getLang() === 'mn' ? 'en' : 'mn'); $('#langBtn').textContent = getLang().toUpperCase(); };
  applyLang();
  $('#year').textContent = new Date().getFullYear();
  // SPA link interception
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.hasAttribute('download') || a.dataset.external !== undefined) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) return;
    if (unbase(url.pathname) === here() && url.hash) return;
    e.preventDefault(); go(unbase(url.pathname) + url.search);
  });
  window.addEventListener('popstate', render);
  setupChat();
}

// ================= CINE AI chat =================
let chatConv = null, chatLoaded = false;
function chatMsg(role, text, movies = []) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  el.innerHTML = esc(text) + (movies.length ? `<div class="mlist">${movies.map((m) => `<a href="/movie/${esc(m.slug)}"><img src="${esc(m.poster)}" alt=""><div><b>${esc(m.title)}</b><div class="small muted">${[m.year, m.genres.map((g) => g.name).slice(0, 2).join(', '), fmtDur(m.duration_min)].filter(Boolean).join(' · ')}</div></div></a>`).join('')}</div>` : '');
  $('#chatLog').append(el);
  $('#chatLog').scrollTop = 1e9;
  return el;
}
function setupChat() {
  const chat = $('#chat'), fab = $('#chatFab');
  const open = async () => {
    chat.hidden = false; fab.hidden = true;
    $('#chatMode').textContent = S.config?.ai.available ? 'Claude AI · зөвхөн манай сангаас санал болгоно' : 'Дүрэмд суурилсан горим (AI key тохируулаагүй)';
    if (!chatLoaded) {
      chatLoaded = true;
      if (S.me) { try { const r = await api('/api/ai/conversations/latest'); chatConv = r.conversation_id; r.messages.slice(-12).forEach((m) => chatMsg(m.role === 'user' ? 'user' : 'ai', m.content, m.movies)); } catch { /* ignore */ } }
      if (!$('#chatLog').children.length) chatMsg('ai', 'Сайн байна уу! Би CINE AI. Ямар кино үзмээр байна? Жишээ нь: "Гэр бүлээрээ үзэх инээдмийн кино", "2 цаг хүрэхгүй адал явдалт кино".');
    }
    $('#chatForm input').focus();
  };
  const close = () => { chat.hidden = true; fab.hidden = false; };
  fab.onclick = open; $('#chatClose').onclick = close;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !chat.hidden) close(); });
  $('#chatForm').onsubmit = async (e) => {
    e.preventDefault();
    const input = e.target.m, text = input.value.trim();
    if (!text) return;
    input.value = ''; chatMsg('user', text);
    const typing = chatMsg('ai', ''); typing.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    const slug = here().match(/^\/movie\/([^/]+)/)?.[1];
    try {
      const r = await api('/api/ai/chat', { method: 'POST', body: { message: text, conversation_id: chatConv, movie_slug: slug ? decodeURIComponent(slug) : undefined } });
      chatConv = r.conversation_id; typing.remove(); chatMsg('ai', r.reply + (r.note ? `\n(${r.note})` : ''), r.movies);
    } catch (err) { typing.remove(); chatMsg('ai', err.message); }
  };
  window.openChat = open;
}

// ================= home =================
function heroHtml(list) {
  if (!list.length) return '';
  return `<section class="hero" aria-roledescription="carousel" aria-label="Онцлох кино">${list.map((m, i) => `<div class="hero-slide ${i ? '' : 'on'}"><img src="${esc(m.backdrop)}" alt="" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}></div>`).join('')}
    <div class="hero-content" id="heroContent"></div>
    ${list.length > 1 ? `<div class="hero-dots">${list.map((m, i) => `<button class="${i ? '' : 'on'}" aria-label="${esc(m.title)}"></button>`).join('')}</div>` : ''}</section>`;
}
function heroContent(m) {
  return `<div class="hero-kicker">${m.is_premium ? 'Premium · ' : ''}Онцлох ${m.kind === 'series' ? 'цуврал' : 'кино'}</div>
    <h1>${esc(m.title)}</h1>
    <div class="meta">${ratingHtml(m) || '<span class="muted small">Үнэлгээ хараахан алга</span>'}<span class="sep"></span><span>${m.year || ''}</span><span class="sep"></span><span>${esc(m.genres.map((g) => g.name).slice(0, 3).join(', '))}</span>
      ${m.duration_min ? `<span class="sep"></span><span>${fmtDur(m.duration_min)}</span>` : ''}<span class="age">${esc(m.age_rating)}</span>${badges(m, { compact: true })}</div>
    <p class="sum">${esc(m.summary)}</p>
    <div class="actions"><a class="btn btn-white btn-lg" href="/watch/${esc(m.slug)}">${ic('play')}ҮЗЭХ</a>
      <button class="btn btn-lg" data-list="${m.id}">${ic('plus')}Миний жагсаалт</button>
      <a class="btn btn-lg btn-ghost btn-more" href="/movie/${esc(m.slug)}">${ic('info')}Дэлгэрэнгүй</a></div>`;
}
function startHero(list) {
  const content = $('#heroContent');
  if (!content) return () => {};
  let i = 0, timer;
  const show = (n) => {
    i = (n + list.length) % list.length;
    $$('.hero-slide').forEach((s, k) => s.classList.toggle('on', k === i));
    $$('.hero-dots button').forEach((b, k) => b.classList.toggle('on', k === i));
    content.style.opacity = 0;
    setTimeout(() => { content.innerHTML = heroContent(list[i]); content.style.opacity = 1; icons(); }, 220);
  };
  content.style.transition = 'opacity .25s';
  content.innerHTML = heroContent(list[0]);
  const reset = () => { clearInterval(timer); if (list.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) timer = setInterval(() => show(i + 1), 8000); };
  $$('.hero-dots button').forEach((b, k) => (b.onclick = () => { show(k); reset(); }));
  const hero = $('.hero'); let x0 = null;
  hero.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
  hero.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) { show(i + (dx < 0 ? 1 : -1)); reset(); } x0 = null; });
  reset();
  return () => clearInterval(timer);
}

export function aiBlock({ full } = {}) {
  const examples = ['Сэтгэл хөдөлгөм дайны кино санал болго', 'Tears of Steel шиг шинжлэх ухааны кино', 'Гэр бүлээрээ үзэж болох инээдмийн кино', 'Сүүлийн үеийн шилдэг триллер', '2 цаг хүрэхгүй адал явдалт кино'];
  return `<section class="${full ? '' : 'section'} wrap"><div class="ai-block">
    <div class="ai-title"><span class="orb">${ic('sparkles')}</span><div><h2>CINE AI туслах</h2><div class="small muted">${S.config.ai.available ? 'Claude AI · зөвхөн OD CINEMA-н сангаас хайна' : 'Дүрэмд суурилсан ухаалаг хайлт · AI key тохируулбал Claude AI идэвхжинэ'}</div></div></div>
    <p class="muted" style="max-width:640px">Юу үзмээр байгаагаа энгийн үгээр бичээрэй — төрөл, урт, сэтгэл хөдлөл, ижил төстэй кино гээд.</p>
    <form class="ai-input" id="aiForm"><input name="q" placeholder="Жишээ: Interstellar шиг сансрын кино..." maxlength="500" aria-label="CINE AI хүсэлт"><button class="btn btn-primary">${ic('sparkles')}<span class="hide-mobile">Хайх</span></button></form>
    <div class="chips">${examples.map((x) => `<button class="chip" data-ex="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <div id="aiOut"></div></div></section>`;
}
export function bindAiBlock() {
  const f = $('#aiForm');
  if (!f) return;
  const run = async (q) => {
    const out = $('#aiOut');
    out.innerHTML = `<div class="ai-reply"><span class="typing"><i></i><i></i><i></i></span></div>${skeletonGrid(6)}`;
    try {
      const r = await api('/api/ai/search', { method: 'POST', body: { q } });
      out.innerHTML = `<div class="ai-reply">${ic('sparkles')}<div style="flex:1">${esc(r.reply)}${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}</div><span class="source-tag">${r.source === 'ai' ? 'Claude AI' : 'Дүрмийн хайлт'}</span></div>${r.movies.length ? grid(r.movies) : ''}`;
      icons();
    } catch (e) { out.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  };
  f.onsubmit = (e) => { e.preventDefault(); const q = f.q.value.trim(); if (q) run(q); };
  $$('[data-ex]').forEach((b) => (b.onclick = () => { f.q.value = b.dataset.ex; run(b.dataset.ex); }));
}

route('/', async ({ app, isCurrent }) => {
  setTitle();
  app.innerHTML = `<div class="hero skel" style="border-radius:0"></div><div class="section wrap">${skeletonRail()}</div>`;
  const d = await api('/api/home');
  if (!isCurrent()) return;
  const s = S.config.sections || {};
  const genreCards = d.genres.map((g) => `<a class="gcard" href="/genre/${g.slug}"><img src="${esc(g.image)}" alt="" loading="lazy"><div class="gin"><small>${esc(g.name_en || '')}</small><h3>${esc(g.name)}</h3></div></a>`);
  app.innerHTML = heroHtml(d.hero)
    + (s.continue && d.continue.length ? rail('Үргэлжлүүлэн үзэх', d.continue, { wide: true, render: wideCard, more: '/history', sub: 'Та өмнө нь зогсоосон газраасаа үргэлжлүүлээрэй' }) : '')
    + (s.trending ? rail('Одоо тренд болж байна', d.trending, { more: '/trending' }) : '')
    + (s.new ? rail('Шинээр нэмэгдсэн', d.new, { more: '/new' }) : '')
    + (s.assistant ? aiBlock() : '')
    + (s.foryou ? rail('Танд зориулсан кино', d.foryou.items, { sub: d.foryou.source === 'ai' ? `Таны сонирхолд нийцүүлэн AI сонголоо. ${esc(d.foryou.reason || '')}` : esc(d.foryou.reason) }) : '')
    + (s.genres ? `<section class="section wrap"><div class="section-head"><h2>Төрөл жанр</h2><a class="more" href="/genres">Бүгд ${ic('chevron-right')}</a></div><div class="rail-wrap"><button class="rail-btn l" aria-label="Өмнөх">${ic('chevron-left')}</button><div class="rail wide">${genreCards.join('')}</div><button class="rail-btn r" aria-label="Дараах">${ic('chevron-right')}</button></div></section>` : '')
    + (s.mongolian ? rail('Монгол кино', d.mongolian, { more: '/mongolian', sub: 'Монгол уран бүтээлчдийн шилдэг бүтээлүүд' }) : '')
    + (s.ai ? rail('AI бүтээлүүд', d.ai, { more: '/ai-films', sub: 'Хиймэл оюун ухаан ашиглан бүтээсэн кино, богино бүтээл' }) : '')
    + (s.premium ? rail('Premium кино', d.premium, { more: '/movies?premium=1' }) : '')
    + (S.me?.premium ? '' : `<section class="section wrap"><div class="ai-block" style="display:flex;flex-wrap:wrap;gap:20px;align-items:center;justify-content:space-between"><div><div class="badge badge-premium">OD CINEMA PREMIUM</div><h2 style="margin-top:12px;font-size:clamp(22px,3vw,34px)">Кино ертөнцийг хязгааргүй мэдэр.</h2><p class="muted" style="margin:8px 0 0">Сард ердөө ${money(S.config.plan?.price)} — Premium сан, өндөр чанар, зар сурталчилгаагүй.</p></div><a class="btn btn-primary btn-lg" href="/premium">${ic('crown')}PREMIUM ЭРХ АВАХ</a></div></section>`);
  icons();
  bindAiBlock();
  return startHero(d.hero);
});

// ================= browse =================
let genresCache = null;
const getGenres = async () => (genresCache ||= await api('/api/genres'));
const MNCAT = { feature: 'Уран сайхны', short: 'Богино', documentary: 'Баримтат', series: 'Цуврал', new: 'Шинэ Монгол', classic: 'Сонгодог', ai: 'Монгол AI' };

async function browse({ app, query, isCurrent }, cfg) {
  const genres = await getGenres();
  const q = { ...cfg.preset, ...query };
  setTitle(cfg.title, cfg.sub);
  const f = (k, v) => (String(q[k] ?? '') === String(v) ? 'on' : '');
  app.innerHTML = `<header class="ph"><h1>${esc(cfg.title)}</h1>${cfg.sub ? `<p>${esc(cfg.sub)}</p>` : ''}${cfg.extra || ''}</header>
  <div class="page wrap"><div class="browse">
    <aside class="filters" id="filters" aria-label="Шүүлтүүр">
      <div style="display:flex;justify-content:space-between;align-items:center"><b>Шүүлтүүр</b><button class="btn btn-sm btn-ghost" id="fReset">Цэвэрлэх</button></div>
      <h4>Төрөл жанр</h4><div class="chips">${genres.map((g) => `<button class="chip ${f('genre', g.slug)}" data-k="genre" data-v="${g.slug}">${esc(g.name)}</button>`).join('')}</div>
      <h4>Он</h4><div class="row-2"><input class="input" type="number" data-in="year_from" placeholder="Эхлэх" value="${esc(q.year_from || '')}" min="1900" max="2100"><input class="input" type="number" data-in="year_to" placeholder="Дуусах" value="${esc(q.year_to || '')}"></div>
      <h4>Улс</h4><select class="input" data-in="country"><option value="">Бүгд</option>${['Монгол', 'Олон улс', 'Нидерланд', 'АНУ', 'Солонгос', 'Япон', 'Франц', 'Их Британи'].map((c) => `<option ${q.country === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <h4>Үнэлгээ</h4><div class="chips">${[0, 6, 7, 8, 9].map((r) => `<button class="chip ${String(q.rating_min || 0) === String(r) ? 'on' : ''}" data-k="rating_min" data-v="${r || ''}">${r ? `${r}+` : 'Бүгд'}</button>`).join('')}</div>
      <h4>Үргэлжлэх хугацаа</h4><div class="chips">${[['', 'Бүгд'], ['30', '30 мин хүртэл'], ['90', '1.5 цаг хүртэл'], ['120', '2 цаг хүртэл']].map(([v, l]) => `<button class="chip ${String(q.dur_max || '') === v ? 'on' : ''}" data-k="dur_max" data-v="${v}">${l}</button>`).join('')}</div>
      <h4>Гарал</h4><div class="chips">${[['', 'Бүгд'], ['mn', 'Монгол'], ['foreign', 'Гадаад']].map(([v, l]) => `<button class="chip ${String(q.origin || '') === v ? 'on' : ''}" data-k="origin" data-v="${v}">${l}</button>`).join('')}</div>
      <h4>Төрөл</h4><div class="chips">${[['', 'Бүгд'], ['movie', 'Кино'], ['series', 'Цуврал'], ['short', 'Богино кино']].map(([v, l]) => `<button class="chip ${String(q.kind || '') === v ? 'on' : ''}" data-k="kind" data-v="${v}">${l}</button>`).join('')}</div>
      <h4>Бүтээл</h4><div class="chips">${[['', 'Бүгд'], ['1', 'AI бүтээл'], ['0', 'Энгийн кино']].map(([v, l]) => `<button class="chip ${String(q.ai || '') === v ? 'on' : ''}" data-k="ai" data-v="${v}">${l}</button>`).join('')}</div>
      <h4>Бусад</h4><label class="check"><input type="checkbox" data-cb="new" ${q.new === '1' ? 'checked' : ''}>Шинээр нэмэгдсэн (30 хоног)</label><label class="check"><input type="checkbox" data-cb="premium" ${q.premium === '1' ? 'checked' : ''}>Зөвхөн Premium</label>
      <button class="btn btn-primary only-mobile" style="width:100%;margin-top:14px" id="fDone">Үр дүн харах</button>
    </aside>
    <div>
      <form class="big-search" id="bigSearch" role="search">${ic('search')}<input name="q" type="search" value="${esc(q.q || '')}" placeholder="Киноны нэр, жүжигчин, найруулагч эсвэл төрлөөр хайх..." aria-label="Хайх" autocomplete="off"><div class="suggest" hidden></div></form>
      ${cfg.chips || ''}
      <div class="toolbar"><span class="muted small" id="count"></span><div style="display:flex;gap:8px"><button class="btn btn-sm filter-toggle" id="fOpen">${ic('sliders-horizontal')}Шүүлтүүр</button>
        <select class="input" id="sort" style="min-height:40px;width:auto" aria-label="Эрэмбэлэх">${[['new', 'Шинэ нь эхэндээ'], ['old', 'Хуучин нь эхэндээ'], ['views', 'Хамгийн их үзэлттэй'], ['rating', 'Хамгийн өндөр үнэлгээтэй'], ['az', 'Цагаан толгойн дарааллаар'], ['trending', 'Тренд']].map(([v, l]) => `<option value="${v}" ${(q.sort || 'new') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <div id="results">${skeletonGrid()}</div>
    </div></div></div>`;
  icons();
  const update = (patch) => {
    const next = { ...Object.fromEntries(new URLSearchParams(location.search)), ...patch };
    delete next.page; if (patch.page) next.page = patch.page;
    for (const k of Object.keys(next)) if (next[k] === '' || next[k] == null || next[k] === cfg.preset?.[k]) delete next[k];
    history.replaceState({}, '', `${BASE}${here()}${Object.keys(next).length ? '?' + new URLSearchParams(next) : ''}`);
    Object.keys(q).forEach((k) => delete q[k]); Object.assign(q, cfg.preset, next);
    load();
  };
  const load = async () => {
    const res = $('#results'); res.innerHTML = skeletonGrid();
    const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '' && v != null));
    params.delete('focus');
    try {
      const r = await api(`/api/movies?${params}`);
      if (!isCurrent()) return;
      $('#count').textContent = `${fmtNum(r.total)} бүтээл`;
      res.innerHTML = r.items.length ? grid(r.items) + (r.pages > 1 ? `<nav class="pager" aria-label="Хуудаслалт">${Array.from({ length: r.pages }, (_, i) => i + 1).filter((p) => Math.abs(p - r.page) < 4 || p === 1 || p === r.pages).map((p) => `<button class="btn btn-sm ${p === r.page ? 'btn-primary' : ''}" data-page="${p}">${p}</button>`).join('')}</nav>` : '')
        : emptyHtml('search-x', 'Үр дүн олдсонгүй', q.q ? `«${esc(q.q)}» хайлтад тохирох кино алга. Өөр үгээр эсвэл CINE AI-аар хайгаад үзээрэй.` : 'Шүүлтүүрээ өөрчилж үзнэ үү.', `<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><button class="btn" id="clearAll">Шүүлтүүр цэвэрлэх</button><button class="btn btn-primary" data-open-chat>${ic('sparkles')}CINE AI-аас асуух</button></div>`);
      icons();
      $$('[data-page]', res).forEach((b) => (b.onclick = () => { update({ page: b.dataset.page }); window.scrollTo({ top: 0, behavior: 'smooth' }); }));
      $('#clearAll')?.addEventListener('click', () => go(here()));
    } catch (e) { res.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  };
  $$('#filters [data-k]').forEach((b) => (b.onclick = () => {
    const on = b.classList.contains('on') && b.dataset.k === 'genre';
    $$(`#filters [data-k="${b.dataset.k}"]`).forEach((x) => x.classList.remove('on'));
    if (!on) b.classList.add('on');
    update({ [b.dataset.k]: on ? '' : b.dataset.v });
  }));
  $$('#filters [data-in]').forEach((i) => (i.onchange = () => update({ [i.dataset.in]: i.value })));
  $$('#filters [data-cb]').forEach((i) => (i.onchange = () => update({ [i.dataset.cb]: i.checked ? '1' : '' })));
  $('#sort').onchange = (e) => update({ sort: e.target.value });
  $('#fReset').onclick = () => go(here());
  const sheet = $('#filters');
  const closeSheet = () => { sheet.classList.remove('open'); $('.scrim')?.remove(); };
  $('#fOpen').onclick = () => { sheet.classList.add('open'); const s = document.createElement('div'); s.className = 'scrim'; s.onclick = closeSheet; document.body.append(s); };
  $('#fDone').onclick = closeSheet;
  const bs = $('#bigSearch');
  bs.onsubmit = (e) => { e.preventDefault(); update({ q: bs.q.value.trim() }); bs.q.blur(); };
  attachSuggest(bs.q, $('.suggest', bs));
  if (query.focus) bs.q.focus();
  $$('[data-mncat]').forEach((b) => (b.onclick = () => { $$('[data-mncat]').forEach((x) => x.classList.toggle('on', x === b)); update({ mncat: b.dataset.mncat }); }));
  load();
  return closeSheet;
}

route('/movies', (c) => browse(c, { title: c.query.q ? `«${c.query.q}» хайлтын үр дүн` : 'Бүх кино', sub: 'Мэргэжлийн кино сан — хайж, шүүж, эрэмбэлээрэй.' }));
route('/search', (c) => browse(c, { title: 'Хайлт', sub: 'Нэр, жүжигчин, найруулагч, төрөл, оноор хайна.' }));
route('/new', (c) => browse(c, { title: 'Шинээр нэмэгдсэн', sub: 'Хамгийн сүүлд нэмэгдсэн бүтээлүүд.', preset: { sort: 'new' } }));
route('/trending', (c) => browse(c, { title: 'Тренд болж буй', sub: 'Сүүлийн 14 хоногт хамгийн их үзэгдсэн бүтээлүүд.', preset: { sort: 'trending' } }));
route('/series', (c) => browse(c, { title: 'Цуврал кино', preset: { kind: 'series' } }));
route('/ai-films', (c) => browse(c, { title: 'AI кино', sub: 'Хиймэл оюун ухаан ашиглан бүтээсэн кино, богино бүтээл, animation, туршилтын видео. Бүтээл бүр "AI" тэмдэглэгээтэй.', preset: { ai: '1' },
  extra: `<div style="margin-top:16px"><a class="btn btn-primary" href="/upload?ai=1">${ic('upload')}Өөрийн AI бүтээлээ оруулах</a></div>` }));
route('/mongolian', (c) => browse(c, { title: 'Монгол кино', sub: 'Монголын уран сайхны, богино, баримтат кино, цуврал, сонгодог болон AI бүтээлүүд.', preset: { origin: 'mn' },
  chips: `<div class="chips" style="margin-bottom:16px"><button class="chip ${!c.query.mncat ? 'on' : ''}" data-mncat="">Бүгд</button>${Object.entries(MNCAT).map(([k, v]) => `<button class="chip ${c.query.mncat === k ? 'on' : ''}" data-mncat="${k}">${v}</button>`).join('')}</div>` }));
route('/genre/:slug', async (c) => {
  const g = (await getGenres()).find((x) => x.slug === c.params.slug);
  if (!g) throw Object.assign(new Error('not found'), { status: 404 });
  return browse(c, { title: g.name, sub: `${g.name_en || ''} · ${g.count} бүтээл`, preset: { genre: g.slug } });
});
route('/genres', async ({ app }) => {
  setTitle('Төрөл жанр');
  const genres = await getGenres();
  app.innerHTML = `<header class="ph"><h1>Төрөл жанр</h1><p>Сэтгэл хөдлөлөө сонгоод кино ертөнц рүүгээ ороорой.</p></header><div class="page wrap"><div class="grid cols-4">${genres.map((g) => `<a class="gcard" href="/genre/${g.slug}"><img src="${esc(g.image)}" alt="" loading="lazy"><div class="gin"><small>${esc(g.name_en || '')} · ${g.count}</small><h3>${esc(g.name)}</h3></div></a>`).join('')}</div></div>`;
});
route('/ai', async ({ app }) => {
  setTitle('CINE AI туслах');
  app.innerHTML = `<div class="page">${aiBlock({ full: true })}<section class="section wrap"><div class="panel"><h3 style="margin-bottom:8px">CINE AI юу хийж чадах вэ?</h3><ul class="muted" style="margin:0;padding-left:18px;display:grid;gap:6px">
    <li>Байгалийн хэлээр кино хайх: жанр, урт, нас, "X шиг" төстэй кино</li><li>Таны үзсэн, таалагдсан кинонд үндэслэн санал болгох</li><li>Киноны дэлгэрэнгүй хуудсанд spoiler-тэй/spoiler-гүй товч танилцуулга гаргах</li><li>Кино оруулахад нэр, тайлбар, түлхүүр үг, жанр, насны ангиллын санал өгөх</li></ul>
    <p class="small muted" style="margin-top:12px">CINE AI зөвхөн OD CINEMA-д бүртгэлтэй кинонуудаас санал болгоно, киноны мэдээллийг зохиож гаргахгүй.</p>
    <button class="btn" data-open-chat>${ic('message-circle')}Чатаар ярилцах</button></div></section></div>`;
  icons(); bindAiBlock();
});

// ================= movie detail =================
function stars(score) { return `<div class="stars" role="radiogroup" aria-label="Үнэлгээ өгөх (1-10)">${Array.from({ length: 10 }, (_, i) => `<button class="${score && i < score ? 'on' : ''}" data-star="${i + 1}" role="radio" aria-checked="${score === i + 1}" aria-label="${i + 1}">${ic('star')}</button>`).join('')}</div>`; }
function commentHtml(c) {
  const av = c.user.avatar ? `<img class="avatar" src="${esc(c.user.avatar)}" alt="">` : `<span class="avatar">${esc(c.user.name[0])}</span>`;
  return `<div class="comment" id="c${c.id}">${av}<div class="body"><div><a href="/u/${esc(c.user.username)}"><b>${esc(c.user.name)}</b></a> <span class="small muted">${fmtDateTime(c.created_at)}</span>${c.hidden ? ' <span class="status bad">нуусан</span>' : ''}</div>
    ${c.spoiler ? `<p class="spoiler" title="Spoiler — харахын тулд дарна уу">${esc(c.body)}</p>` : `<p>${esc(c.body)}</p>`}
    <div class="cacts">${S.me ? `<button data-reply="${c.id}">${ic('reply')} Хариулах</button>` : ''}${S.me && !c.mine ? `<button data-report="${c.id}">${ic('flag')} Мэдээлэх</button>` : ''}${c.mine || S.me?.perms.includes('comments.manage') ? `<button data-del="${c.id}">${ic('trash-2')} Устгах</button>` : ''}</div>
    ${c.replies.length ? `<div class="replies">${c.replies.map(commentHtml).join('')}</div>` : ''}</div></div>`;
}
async function loadComments(m) {
  const box = $('#comments');
  const list = await api(`/api/movies/${m.id}/comments`);
  box.innerHTML = (S.me ? `<form id="cForm" style="margin-bottom:10px"><input type="hidden" name="parent_id"><div id="replyTo" class="small muted" hidden></div><textarea class="input" name="body" maxlength="2000" placeholder="Сэтгэгдлээ бичээрэй..." required></textarea>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:8px;flex-wrap:wrap"><label class="check" style="margin:0"><input type="checkbox" name="spoiler">Spoiler агуулсан</label><button class="btn btn-primary btn-sm">${ic('send')}Илгээх</button></div></form>`
    : `<p class="muted"><a href="/login?next=${encodeURIComponent(here())}" style="color:var(--hi)">Нэвтэрч</a> сэтгэгдэл үлдээгээрэй.</p>`)
    + (list.length ? list.map(commentHtml).join('') : '<p class="muted">Одоогоор сэтгэгдэл алга. Анхны сэтгэгдлийг та үлдээгээрэй!</p>');
  icons();
  const form = $('#cForm');
  if (form) form.onsubmit = async (e) => {
    e.preventDefault();
    try { await api(`/api/movies/${m.id}/comments`, { method: 'POST', body: { body: form.body.value, spoiler: form.spoiler.checked, parent_id: form.parent_id.value || undefined } }); toast('Сэтгэгдэл нэмэгдлээ'); loadComments(m); } catch (err) { errToast(err); }
  };
  box.onclick = async (e) => {
    const sp = e.target.closest('.spoiler'); if (sp) sp.classList.toggle('shown');
    const r = e.target.closest('[data-reply]');
    if (r && form) { form.parent_id.value = r.dataset.reply; $('#replyTo').hidden = false; $('#replyTo').textContent = 'Хариулт бичиж байна…'; form.body.focus(); }
    const rep = e.target.closest('[data-report]');
    if (rep) { const reason = prompt('Мэдээлэх шалтгаан (заавал биш):'); if (reason !== null) { try { await api(`/api/comments/${rep.dataset.report}/report`, { method: 'POST', body: { reason } }); toast('Мэдээлэл илгээгдлээ. Баярлалаа!'); } catch (err) { errToast(err); } } }
    const d = e.target.closest('[data-del]');
    if (d && confirm('Сэтгэгдлийг устгах уу?')) { try { await api(`/api/comments/${d.dataset.del}`, { method: 'DELETE' }); loadComments(m); } catch (err) { errToast(err); } }
  };
}

route('/movie/:slug', async ({ app, params, isCurrent }) => {
  app.innerHTML = `<div class="detail-hero"><div class="detail-grid"><div class="dposter skel"></div><div><div class="skel" style="height:50px;width:60%"></div><div class="skel skel-line"></div></div></div></div>`;
  const m = await api(`/api/movies/${encodeURIComponent(params.slug)}`);
  if (!isCurrent()) return;
  setTitle(m.title, m.summary);
  const me = m.me;
  const watchBtn = !m.has_video ? `<button class="btn btn-lg" disabled>${ic('clock')}Видео удахгүй</button>`
    : me && !me.can_watch ? `<a class="btn btn-primary btn-lg" href="/premium">${ic('crown')}Premium-аар үзэх</a>`
    : `<a class="btn btn-white btn-lg" href="/watch/${esc(m.slug)}">${ic('play')}${me?.progress && !me.progress.completed && me.progress.position > 5 ? 'ҮРГЭЛЖЛҮҮЛЭХ' : 'КИНО ҮЗЭХ'}</a>`;
  const people = (list) => list.map((p) => `<a class="person" href="/movies?q=${encodeURIComponent(p.name)}"><span class="avatar">${esc(p.name[0])}</span><div><b class="small">${esc(p.name)}</b>${p.character ? `<div class="small muted">${esc(p.character)}</div>` : ''}</div></a>`).join('');
  const statusBar = m.status !== 'published' ? `<div class="warn-box wrap" style="margin-top:16px">Төлөв: <b>${STATUS_MN[m.status]}</b>. Энэ кино нийтэд харагдахгүй байна.${m.reject_reason ? `<br>Татгалзсан шалтгаан: ${esc(m.reject_reason)}` : ''}${me?.can_edit ? ` <a href="/upload?edit=${m.id}" style="text-decoration:underline">Засах</a>` : ''}</div>` : '';
  app.innerHTML = `<section class="detail-hero detail"><img class="bg" src="${esc(m.backdrop)}" alt="">
    <div class="detail-grid"><div class="dposter"><img src="${esc(m.poster)}" alt="${esc(m.title)} постер"></div>
    <div><div class="chips" style="margin-bottom:12px">${badges(m)}${m.is_mongolian ? '<span class="badge">Монгол</span>' : ''}</div>
      <h1>${esc(m.title)}</h1><div class="alt">${[m.title_mn !== m.title ? m.title_mn : '', m.title_en !== m.title ? m.title_en : ''].filter(Boolean).map(esc).join(' · ')}</div>
      <div class="meta">${ratingHtml(m) ? `${ratingHtml(m)}<span class="muted small">(${m.rating_count})</span>` : '<span class="muted small">Үнэлгээ хараахан алга</span>'}<span>${m.year || ''}</span><span>${esc(m.country || '')}</span><span>${esc(m.genres.map((g) => g.name).join(', '))}</span>${m.duration_min ? `<span>${fmtDur(m.duration_min)}</span>` : ''}<span class="age">${esc(m.age_rating)}</span>${m.views ? `<span>${ic('eye')} ${fmtNum(m.views)} үзэлт</span>` : ''}</div>
      <p style="max-width:720px;color:#e4e4e7">${esc(m.summary)}</p>
      <div class="actions">${watchBtn}
        ${m.trailer ? `<button class="btn btn-lg" id="trailerBtn">${ic('clapperboard')}TRAILER</button>` : ''}
        <button class="btn btn-lg ${me?.in_list ? 'on' : ''}" id="listBtn">${ic(me?.in_list ? 'check' : 'plus')}ЖАГСААЛТ</button>
        <button class="btn btn-lg btn-icon ${me?.liked ? 'on' : ''}" id="likeBtn" aria-label="Таалагдсан" title="Таалагдсан">${ic('heart')}</button>
        <button class="btn btn-lg btn-icon" id="shareBtn" aria-label="Хуваалцах" title="Хуваалцах">${ic('share-2')}</button>
        <a class="btn btn-lg btn-icon" href="#rate" aria-label="Үнэлгээ өгөх" title="Үнэлгээ өгөх">${ic('star')}</a></div>
    </div></div></section>${statusBar}
  <div class="wrap section two-col">
    <div>
      ${m.seasons.length ? `<h2 style="font-size:20px;margin-bottom:14px">Ангиуд</h2>${(() => { let i = 0; return m.seasons.map((s) => `<h4 class="muted" style="margin:10px 0">${esc(s.title || `${s.number}-р улирал`)}</h4><div class="episodes">${s.episodes.map((e) => `<a class="ep${e.locked ? ' locked' : ''}" href="/watch/${esc(m.slug)}?ep=${e.id}"><span class="num">${e.number}</span><div style="flex:1;min-width:0"><b>${esc(e.title || `${e.number}-р анги`)}</b><div class="small muted">${e.duration_min ? fmtDur(e.duration_min) : ''} ${e.progress?.completed ? '· ✓ Үзсэн' : ''}${m.is_premium && i++ < m.free_episodes ? ' <span class="badge badge-new">Үнэгүй</span>' : ''}</div>${e.progress?.duration ? `<div class="bar"><i style="width:${Math.min(100, (e.progress.position / e.progress.duration) * 100)}%"></i></div>` : ''}</div>${e.locked ? `<span class="small muted">${ic('lock')} Premium</span>` : ic('play')}</a>`).join('')}</div>`).join(''); })()}<div class="divider"></div>` : ''}
      <h2 style="font-size:20px;margin-bottom:12px">Тойм</h2>
      <p style="white-space:pre-wrap;color:#d4d4d8">${esc(m.description || m.summary)}</p>
      ${m.spoiler ? `<details class="panel" style="margin:14px 0"><summary style="cursor:pointer;font-weight:600">${ic('triangle-alert')} Бүрэн тайлбар (SPOILER агуулсан)</summary><p style="white-space:pre-wrap;margin-top:12px">${esc(m.spoiler)}</p></details>` : ''}
      <div class="panel" style="margin:18px 0" id="aiSum"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><b>${ic('sparkles')} AI товч танилцуулга</b>${m.ai_summary ? '' : `<button class="btn btn-sm" id="aiSumBtn">Үүсгэх</button>`}</div><div id="aiSumBody">${m.ai_summary ? aiSummaryHtml(m.ai_summary) : `<p class="small muted" style="margin:8px 0 0">Бүртгэлтэй мэдээлэлд үндэслэн spoiler-гүй болон spoiler-тэй товчлол гаргана.</p>`}</div></div>
      ${m.cast.length ? `<h2 style="font-size:20px;margin:24px 0 12px">Жүжигчид</h2><div class="people">${people(m.cast)}</div>` : ''}
      <h2 style="font-size:20px;margin:28px 0 8px" id="rate">Үнэлгээ өгөх</h2>${S.me ? `${stars(me.rating)}<p class="small muted">${me.rating ? `Таны үнэлгээ: ${me.rating}/10` : '1-10 одоор үнэлнэ үү'}</p>` : `<p class="muted"><a href="/login?next=${encodeURIComponent(here())}" style="color:var(--hi)">Нэвтэрч</a> үнэлгээ өгнө үү.</p>`}
      <h2 style="font-size:20px;margin:28px 0 8px" id="comments-h">Сэтгэгдэл <span class="muted">(${m.comments_count})</span></h2><div id="comments">${loaderHtml()}</div>
    </div>
    <aside><div class="panel"><dl class="facts">
      ${m.directors.length ? `<dt>Найруулагч</dt><dd>${m.directors.map((d) => `<a href="/movies?q=${encodeURIComponent(d.name)}">${esc(d.name)}</a>`).join(', ')}</dd>` : ''}
      ${m.cast.length ? `<dt>Жүжигчид</dt><dd>${m.cast.slice(0, 6).map((d) => esc(d.name)).join(', ')}</dd>` : ''}
      <dt>Он</dt><dd>${m.year || '—'}</dd><dt>Улс</dt><dd>${esc(m.country || '—')}</dd><dt>Жанр</dt><dd>${m.genres.map((g) => `<a href="/genre/${g.slug}">${esc(g.name)}</a>`).join(', ') || '—'}</dd>
      <dt>Хугацаа</dt><dd>${fmtDur(m.duration_min) || '—'}</dd><dt>Нас</dt><dd>${esc(m.age_rating)}</dd><dt>Хэл</dt><dd>${esc(m.language || '—')}</dd>${m.quality ? `<dt>Чанар</dt><dd>${esc(m.quality)}</dd>` : ''}
      ${m.is_ai ? `<dt>AI бүтээл</dt><dd>${esc(m.creator_name || '')}${m.ai_tools ? `<div class="small muted">Хэрэгсэл: ${esc(m.ai_tools)}</div>` : ''}</dd>` : ''}
      ${m.uploader ? `<dt>Оруулсан</dt><dd><a href="/u/${esc(m.uploader.username)}">${esc(m.uploader.name)}</a></dd>` : ''}
      <dt>Лиценз</dt><dd class="small">${esc(m.license || '—')}</dd><dt>Таалагдсан</dt><dd id="likeCount">${fmtNum(m.likes)}</dd></dl>
      <div class="divider"></div><a class="small muted" href="/copyright?movie=${esc(m.slug)}">${ic('flag')} Зохиогчийн эрхийн гомдол гаргах</a></div></aside>
  </div>
  ${rail('Ижил төрлийн кино', m.similar)}
  ${rail('Энэ кинонд дуртай хэрэглэгчдийн үзсэн кино', m.also_liked)}`;
  icons();
  const needLogin = () => { if (!S.me) { go(`/login?next=${encodeURIComponent(here())}`); return true; } };
  $('#trailerBtn')?.addEventListener('click', () => openTrailer(m.trailer, `${m.title} — Trailer`));
  $('#listBtn').onclick = async () => { if (needLogin()) return; try { const r = await api(`/api/movies/${m.id}/watchlist`, { method: 'POST', body: {} }); $('#listBtn').classList.toggle('on', r.in_list); $('#listBtn').innerHTML = `${ic(r.in_list ? 'check' : 'plus')}ЖАГСААЛТ`; icons(); toast(r.in_list ? 'Миний жагсаалтад нэмлээ' : 'Жагсаалтаас хаслаа'); } catch (e) { errToast(e); } };
  $('#likeBtn').onclick = async () => { if (needLogin()) return; try { const r = await api(`/api/movies/${m.id}/like`, { method: 'POST', body: {} }); $('#likeBtn').classList.toggle('on', r.liked); $('#likeCount').textContent = fmtNum(r.likes); } catch (e) { errToast(e); } };
  $('#shareBtn').onclick = async () => { const url = location.href; try { if (navigator.share) await navigator.share({ title: m.title, text: m.summary, url }); else { await navigator.clipboard.writeText(url); toast('Холбоос хуулагдлаа'); } } catch { /* cancelled */ } };
  $$('[data-star]').forEach((b) => (b.onclick = async () => { try { const r = await api(`/api/movies/${m.id}/rate`, { method: 'POST', body: { score: Number(b.dataset.star) } }); $$('[data-star]').forEach((x) => x.classList.toggle('on', Number(x.dataset.star) <= Number(b.dataset.star))); b.closest('.stars').nextElementSibling.textContent = `Таны үнэлгээ: ${b.dataset.star}/10 · Дундаж ${r.rating} (${r.rating_count})`; toast('Үнэлгээ хадгалагдлаа'); } catch (e) { errToast(e); } }));
  $('#aiSumBtn')?.addEventListener('click', async (e) => {
    if (needLogin()) return;
    e.target.disabled = true; $('#aiSumBody').innerHTML = '<div class="typing" style="margin-top:10px"><i></i><i></i><i></i></div>';
    try { const r = await api(`/api/ai/summary/${m.id}`, { method: 'POST', body: {} }); $('#aiSumBody').innerHTML = aiSummaryHtml(r); e.target.remove(); } catch (err) { $('#aiSumBody').innerHTML = `<p class="small muted" style="margin:8px 0 0">${esc(err.message)}</p>`; e.target.disabled = false; }
  });
  loadComments(m);
  if (location.hash === '#comments') setTimeout(() => $('#comments-h')?.scrollIntoView(), 300);
});
const aiSummaryHtml = (s) => `<p style="margin:10px 0 6px">${esc(s.spoiler_free)}</p><details><summary class="small" style="cursor:pointer;color:var(--hi)">Spoiler-тэй хувилбар</summary><p class="small" style="margin-top:8px">${esc(s.with_spoilers)}</p></details><p class="small muted" style="margin:6px 0 0">AI-аар бүртгэлтэй мэдээлэлд үндэслэн үүсгэсэн.</p>`;

// ================= static pages =================
const staticPage = (title, html) => ({ app }) => { setTitle(title); app.innerHTML = `<header class="ph"><h1>${title}</h1></header><div class="page wrap prose">${html}</div>`; };
route('/privacy', staticPage('Нууцлалын бодлого', `<p>OD CINEMA таны хувийн мэдээллийг зөвхөн үйлчилгээ үзүүлэх зорилгоор ашиглана.</p>
  <h2>Цуглуулах мэдээлэл</h2><p>Нэр, и-мэйл, нууц үгийн hash (нууц үгийг өөрийг нь хадгалахгүй), үзэлтийн түүх, жагсаалт, үнэлгээ, сэтгэгдэл, хайлтын түүх, төлбөрийн захиалгын мэдээлэл.</p>
  <h2>Картын мэдээлэл</h2><p>Банкны картын мэдээлэл OD CINEMA-н серверт хэзээ ч хадгалагдахгүй. Картын төлбөрийг баталгаажсан төлбөрийн gateway-ийн hosted checkout хуудсаар хийнэ.</p>
  <h2>AI</h2><p>CINE AI нь таны зөвшөөрсөн мэдээлэл (үзсэн, таалагдсан кино, үнэлгээ, хайлт)-д тулгуурлан санал болгоно. Үзэлтийн түүхээ "Үзэлтийн түүх" хэсгээс бүрэн цэвэрлэх боломжтой.</p>
  <h2>Таны эрх</h2><p>Профайлын тохиргооноос үзэлтийн түүх, жагсаалт, профайлын харагдах байдлыг удирдана. Бүртгэлээ устгуулах хүсэлтээ админд илгээж болно.</p>`));
route('/terms', staticPage('Үйлчилгээний нөхцөл', `<h2>1. Ерөнхий</h2><p>OD CINEMA-г ашигласнаар та эдгээр нөхцөлийг зөвшөөрч байна.</p>
  <h2>2. Контент байршуулах</h2><p>Та зөвхөн өөрийн бүтээсэн эсвэл нийтлэх, түгээх эрхтэй контентоо байршуулна. Зөвшөөрөлгүй зохиогчийн эрхээр хамгаалагдсан контентыг байршуулахыг хориглоно. Байршуулсан бүх контент админы шалгалтын дараа нийтлэгдэнэ.</p>
  <h2>3. Premium эрх</h2><p>Premium эрх төлбөр баталгаажсан өдрөөс эхлэн ${S.config?.plan?.duration_days || 30} хоног хүчинтэй. Автомат сунгалт хийгдэхгүй; хэрэглэгч өөрөө сунгана. Хугацаа дуусахад FREE эрх рүү автоматаар шилжинэ.</p>
  <h2>4. Хориглох үйлдэл</h2><p>Бусдыг доромжлох, spoiler-ийг тэмдэглэлгүй нийтлэх, спам, системийн аюулгүй байдалд халдах үйлдлийг хориглоно. Зөрчсөн тохиолдолд бүртгэлийг түдгэлзүүлнэ.</p>
  <h2>5. Зохиогчийн эрх</h2><p>Зохиогчийн эрхийн гомдлыг <a href="/copyright" style="color:var(--hi)">энэ маягтаар</a> хүлээн авч, шалгах хугацаанд контентыг түр нууж болно.</p>`));
route('/copyright', ({ app, query }) => {
  setTitle('Зохиогчийн эрхийн гомдол');
  app.innerHTML = `<header class="ph"><h1>Зохиогчийн эрхийн гомдол</h1><p>Таны зохиогчийн эрх зөрчигдсөн гэж үзвэл доорх маягтыг бөглөнө үү. Гомдлыг шалгах хугацаанд контентыг түр нууж болно.</p></header>
  <div class="page wrap" style="max-width:720px"><form class="panel" id="crForm"><div id="crMsg"></div>
    <label class="field"><span>Киноны холбоос эсвэл slug</span><input class="input" name="movie" value="${esc(query.movie || '')}"></label>
    <div class="row-2"><label class="field"><span>Нэр / байгууллага *</span><input class="input" name="name" required maxlength="120"></label><label class="field"><span>И-мэйл *</span><input class="input" type="email" name="email" required></label></div>
    <label class="field"><span>Дэлгэрэнгүй (эрхийн нотолгоо, зөрчлийн тайлбар) *</span><textarea class="input" name="details" required minlength="20" maxlength="5000"></textarea></label>
    <button class="btn btn-primary">${ic('send')}Гомдол илгээх</button></form></div>`;
  $('#crForm').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api('/api/copyright', { method: 'POST', body: { movie: f.movie.value.replace(/.*\/movie\//, ''), name: f.name.value, email: f.email.value, details: f.details.value } }); $('#crMsg').innerHTML = '<div class="ok-box">Гомдол хүлээн авлаа. Бид шалгаад и-мэйлээр хариу өгнө.</div>'; f.reset(); } catch (err) { $('#crMsg').innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  };
});

// lazy chunks
route('/watch/:slug', lazy('./player.js', 'watchPage'));
for (const p of ['/login', '/register', '/forgot', '/reset', '/profile', '/u/:username', '/my-list', '/history', '/notifications', '/upload']) route(p, lazy('./account.js', 'page'));
for (const p of ['/premium', '/checkout', '/payment/success']) route(p, lazy('./pay.js', 'page'));
route('/admin', lazy('./admin.js', 'page'));
route('/admin/:section', lazy('./admin.js', 'page'));
route('/admin/:section/:id', lazy('./admin.js', 'page'));

// ================= boot =================
(async function boot() {
  try { [S.config] = await Promise.all([api('/api/config'), loadMe()]); } catch (e) { $('#app').innerHTML = `<div class="page wrap">${emptyHtml('wifi-off', 'Сервертэй холбогдож чадсангүй', esc(e.message), '<button class="btn btn-primary" data-reload>Дахин оролдох</button>')}</div>`; icons(); return; }
  if (S.config.notice) { const n = $('#notice'); n.textContent = S.config.notice; n.hidden = false; document.documentElement.style.setProperty('--nav-top', '28px'); $('#nav').style.top = '28px'; }
  if (S.config.accent) document.documentElement.style.setProperty('--accent', S.config.accent);
  if (S.config.logo) $$('.brand img').forEach((i) => (i.src = S.config.logo));
  if (S.config.favicon) document.querySelector('link[rel=icon]').href = S.config.favicon;
  $('#footTagline').textContent = S.config.tagline;
  setupShell();
  renderUserSlot();
  await render();
  setInterval(() => { if (S.me && document.visibilityState === 'visible') loadMe().catch(() => {}); }, 60000);
  window.addEventListener('load', icons);
})();
export { notFoundHtml, money, fmtDate };
