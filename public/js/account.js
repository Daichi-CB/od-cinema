// Auth, profile, lists, history, notifications, movie upload.
import { here, S, $, $$, esc, ic, icons, api, loadMe, toast, errToast, go, setTitle, requireLogin, emptyHtml, loaderHtml, skeletonGrid, grid, movieCard, wideCard,
  fmtDate, fmtDateTime, fmtNum, money, fmtSize, STATUS_MN, METHOD_MN, confirmBox, notFoundHtml } from './core.js';
import { fileField } from './upload.js';

export async function page(ctx) {
  const p = here();
  if (p === '/login') return login(ctx);
  if (p === '/register') return register(ctx);
  if (p === '/forgot') return forgot(ctx);
  if (p === '/reset') return reset(ctx);
  if (p.startsWith('/u/')) return profile(ctx, ctx.params.username);
  if (!requireLogin()) return;
  if (p === '/profile') return profile(ctx, S.me.username);
  if (p === '/my-list') return myList(ctx);
  if (p === '/history') return history(ctx);
  if (p === '/notifications') return notifications(ctx);
  if (p === '/upload') return upload(ctx);
}

// ================= auth =================
const authShell = (title, sub, body) => `<div class="auth"><div class="box glass"><a href="/" class="brand" style="margin-bottom:22px"><img src="/logo.svg" alt="" width="34" height="34"><span class="brand-name">OD <b>CINEMA</b></span></a>
  <h1>${title}</h1><p class="muted">${sub}</p><div id="msg"></div>${body}</div></div>`;
const safeNext = (n) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/');

function login({ app, query }) {
  if (S.me) return go(safeNext(query.next), { replace: true });
  setTitle('Нэвтрэх');
  app.innerHTML = authShell('Нэвтрэх', 'Кино ертөнц рүүгээ буцаад тавтай морил.', `<form id="f">
    <label class="field"><span>И-мэйл</span><input class="input" type="email" name="email" autocomplete="email" required></label>
    <label class="field"><span>Нууц үг</span><input class="input" type="password" name="password" autocomplete="current-password" required></label>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><label class="check"><input type="checkbox" name="remember" checked>Намайг санах</label><a href="/forgot" class="small" style="color:var(--hi)">Нууц үг мартсан?</a></div>
    <button class="btn btn-primary btn-lg" style="width:100%;margin-top:12px">Нэвтрэх</button>
    <p class="muted small" style="text-align:center;margin-top:16px">Бүртгэлгүй юу? <a href="/register${query.next ? `?next=${encodeURIComponent(query.next)}` : ''}" style="color:var(--hi)">Бүртгүүлэх</a></p></form>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target, b = f.querySelector('button'); b.disabled = true;
    try { await api('/api/auth/login', { method: 'POST', body: { email: f.email.value, password: f.password.value, remember: f.remember.checked } }); await loadMe(); toast(`Тавтай морил, ${S.me.name}!`); go(safeNext(query.next), { replace: true }); }
    catch (err) { $('#msg').innerHTML = `<div class="err">${esc(err.message)}</div>`; b.disabled = false; }
  };
}
function register({ app, query }) {
  if (S.me) return go('/', { replace: true });
  setTitle('Бүртгүүлэх');
  app.innerHTML = authShell('Бүртгүүлэх', 'Үнэгүй бүртгүүлээд жагсаалт, үнэлгээ, AI зөвлөмжөө аваарай.', `<form id="f">
    <label class="field"><span>Нэр</span><input class="input" name="name" autocomplete="name" required minlength="2" maxlength="60"></label>
    <label class="field"><span>И-мэйл</span><input class="input" type="email" name="email" autocomplete="email" required></label>
    <label class="field"><span>Нууц үг (8+ тэмдэгт, үсэг ба тоо)</span><input class="input" type="password" name="password" autocomplete="new-password" required minlength="8"></label>
    <label class="field"><span>Нууц үг давтах</span><input class="input" type="password" name="password2" autocomplete="new-password" required></label>
    <label class="check"><input type="checkbox" name="terms" required><span><a href="/terms" target="_blank" style="color:var(--hi)">Үйлчилгээний нөхцөл</a> болон <a href="/privacy" target="_blank" style="color:var(--hi)">нууцлалын бодлого</a>-г зөвшөөрч байна</span></label>
    <button class="btn btn-primary btn-lg" style="width:100%;margin-top:8px">Бүртгүүлэх</button>
    <p class="muted small" style="text-align:center;margin-top:16px">Бүртгэлтэй юу? <a href="/login" style="color:var(--hi)">Нэвтрэх</a></p></form>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    if (f.password.value !== f.password2.value) return ($('#msg').innerHTML = '<div class="err">Нууц үг таарахгүй байна</div>');
    try { await api('/api/auth/register', { method: 'POST', body: { name: f.name.value, email: f.email.value, password: f.password.value, password2: f.password2.value, terms: f.terms.checked } }); await loadMe(); toast('Бүртгэл амжилттай!'); go(safeNext(query.next), { replace: true }); }
    catch (err) { $('#msg').innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  };
}
function forgot({ app }) {
  setTitle('Нууц үг сэргээх');
  app.innerHTML = authShell('Нууц үг сэргээх', 'Бүртгэлтэй и-мэйлээ оруулбал сэргээх холбоос илгээнэ.', `<form id="f"><label class="field"><span>И-мэйл</span><input class="input" type="email" name="email" required></label><button class="btn btn-primary btn-lg" style="width:100%">Холбоос илгээх</button><p class="small" style="text-align:center;margin-top:14px"><a href="/login" class="muted">← Нэвтрэх</a></p></form>`);
  $('#f').onsubmit = async (e) => { e.preventDefault(); try { const r = await api('/api/auth/forgot', { method: 'POST', body: { email: e.target.email.value } }); $('#msg').innerHTML = `<div class="ok-box">${esc(r.message)}</div>`; } catch (err) { $('#msg').innerHTML = `<div class="err">${esc(err.message)}</div>`; } };
}
function reset({ app, query }) {
  setTitle('Шинэ нууц үг');
  app.innerHTML = authShell('Шинэ нууц үг', 'Шинэ нууц үгээ оруулна уу.', `<form id="f"><label class="field"><span>Шинэ нууц үг</span><input class="input" type="password" name="password" minlength="8" required autocomplete="new-password"></label><button class="btn btn-primary btn-lg" style="width:100%">Хадгалах</button></form>`);
  $('#f').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/auth/reset', { method: 'POST', body: { token: query.token, password: e.target.password.value } }); toast('Нууц үг шинэчлэгдлээ. Нэвтэрнэ үү.'); go('/login'); } catch (err) { $('#msg').innerHTML = `<div class="err">${esc(err.message)}</div>`; } };
}

// ================= profile =================
function subCard(sub) {
  const st = sub.state;
  return `<div class="panel" style="background:${st === 'ACTIVE' ? 'radial-gradient(500px 200px at 0 0, rgba(139,92,246,.35), transparent 70%), var(--card)' : 'var(--card)'}">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><div class="small muted">Эрхийн төлөв</div><h3 class="display" style="font-size:22px;margin-top:4px">${STATUS_MN[st]}</h3></div>${ic('crown')}</div>
    ${st === 'ACTIVE' ? `<div class="kv" style="margin-top:14px"><div><span>Эхэлсэн</span><b>${fmtDate(sub.starts_at)}</b></div><div><span>Дуусах</span><b>${fmtDate(sub.expires_at)}</b></div><div><span>Үлдсэн</span><b>${sub.days_left} хоног</b></div></div>` : ''}
    ${st === 'EXPIRED' ? `<p class="muted small" style="margin-top:10px">Эрх ${fmtDate(sub.expires_at)}-нд дууссан.</p>` : ''}${st === 'PENDING PAYMENT' ? '<p class="muted small" style="margin-top:10px">Таны төлбөр баталгаажуулалт хүлээж байна.</p>' : ''}
    <a class="btn ${st === 'ACTIVE' ? '' : 'btn-primary'}" style="margin-top:14px;width:100%" href="/premium">${ic('crown')}${st === 'ACTIVE' ? 'Эрх сунгах' : 'Premium эрх авах'}</a></div>`;
}
async function profile({ app, isCurrent }, username) {
  app.innerHTML = `<div class="page wrap">${loaderHtml()}</div>`;
  const d = await api(`/api/users/${encodeURIComponent(username)}`);
  if (!isCurrent()) return;
  const u = d.user;
  setTitle(u.name);
  const av = u.avatar ? `<img class="avatar avatar-lg" src="${esc(u.avatar)}" alt="">` : `<span class="avatar avatar-lg">${esc(u.name[0])}</span>`;
  const tabs = [['watched', 'Үзсэн кино', d.watched], ['liked', 'Таалагдсан', d.liked], ['list', 'Миний жагсаалт', d.list], ['uploads', 'Оруулсан кино', d.uploads], ['ratings', 'Үнэлгээ', d.ratings], ['comments', 'Сэтгэгдэл', d.comments],
    ...(d.self ? [['payments', 'Төлбөрийн түүх', d.payments], ['settings', 'Тохиргоо', true]] : [])].filter((t) => t[2] !== null);
  app.innerHTML = `<header class="ph"><div style="display:flex;gap:20px;align-items:center;flex-wrap:wrap">${av}<div><h1 style="font-size:clamp(24px,4vw,40px)">${esc(u.name)}</h1><div class="muted">@${esc(u.username)} · ${fmtDate(u.created_at)}-нээс хойш</div>${u.bio ? `<p style="margin-top:8px;max-width:600px">${esc(u.bio)}</p>` : ''}</div></div>
    <div class="chips" style="margin-top:18px"><span class="chip">${ic('eye')}${d.stats.watched} үзсэн</span><span class="chip">${ic('heart')}${d.stats.likes} таалагдсан</span><span class="chip">${ic('star')}${d.stats.ratings} үнэлгээ</span><span class="chip">${ic('message-circle')}${d.stats.comments} сэтгэгдэл</span></div></header>
    <div class="page wrap"><div class="${d.self ? 'two-col' : ''}"><div><div class="tabs" role="tablist">${tabs.map(([k, l], i) => `<button role="tab" class="${i ? '' : 'on'}" data-tab="${k}">${l}</button>`).join('')}</div><div id="tabBody"></div></div>
    ${d.self ? `<aside style="display:grid;gap:14px;align-content:start">${subCard(d.subscription)}<div class="panel" style="display:grid;gap:8px"><a class="btn" href="/history">${ic('history')}Үзэлтийн түүх</a><a class="btn" href="/my-list">${ic('bookmark')}Миний жагсаалт</a>${S.me.can_upload ? `<a class="btn" href="/upload">${ic('upload')}Кино оруулах</a>` : ''}<button class="btn btn-danger" id="logout2">${ic('log-out')}Гарах</button></div></aside>` : ''}</div></div>`;
  icons();
  const body = $('#tabBody');
  const show = (k) => {
    $$('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === k));
    const data = tabs.find((t) => t[0] === k)[2];
    if (k === 'settings') return settingsForm(body);
    if (k === 'ratings') body.innerHTML = data.length ? `<div class="table-wrap"><table class="t"><tr><th>Кино</th><th>Үнэлгээ</th><th>Огноо</th></tr>${data.map((r) => `<tr><td><a href="/movie/${esc(r.slug)}">${esc(r.title)}</a></td><td><span class="rating">${ic('star')}${r.score}/10</span></td><td>${fmtDate(r.created_at)}</td></tr>`).join('')}</table></div>` : emptyHtml('star', 'Үнэлгээ алга');
    else if (k === 'comments') body.innerHTML = data.length ? data.map((c) => `<div class="comment"><div class="body"><a href="/movie/${esc(c.slug)}#comments"><b>${esc(c.title)}</b></a> <span class="small muted">${fmtDateTime(c.created_at)}</span><p>${c.spoiler ? '<i class="muted">[spoiler]</i> ' : ''}${esc(c.body)}</p></div></div>`).join('') : emptyHtml('message-circle', 'Сэтгэгдэл алга');
    else if (k === 'payments') body.innerHTML = data.length ? `<div class="table-wrap"><table class="t"><tr><th>Захиалга</th><th>Дүн</th><th>Арга</th><th>Төлөв</th><th>Огноо</th></tr>${data.map((p) => `<tr><td><a href="/payment/success?order=${esc(p.order_number)}">${esc(p.order_number)}</a></td><td>${money(p.amount)}</td><td>${METHOD_MN[p.payment_method]}</td><td><span class="status ${p.status}">${STATUS_MN[p.status]}</span></td><td>${fmtDateTime(p.paid_at || p.created_at)}</td></tr>`).join('')}</table></div>` : emptyHtml('receipt', 'Төлбөрийн түүх алга', '', '<a class="btn btn-primary" href="/premium">Premium авах</a>');
    else if (k === 'uploads') body.innerHTML = data.length ? `<div class="grid">${data.map((m) => `<div>${movieCard(m)}<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;align-items:center"><span class="status ${m.status}">${STATUS_MN[m.status]}</span>${d.self && m.status !== 'published' ? `<a class="btn btn-sm" href="/upload?edit=${m.id}">Засах</a>` : ''}</div>${m.reject_reason ? `<p class="small" style="color:#fca5a5;margin-top:6px">${esc(m.reject_reason)}</p>` : ''}</div>`).join('')}</div>` : emptyHtml('film', 'Оруулсан кино алга', '', S.me?.can_upload && d.self ? '<a class="btn btn-primary" href="/upload">Кино оруулах</a>' : '');
    else body.innerHTML = data.length ? grid(data) : emptyHtml('film', 'Энд одоогоор хоосон байна');
    icons();
  };
  $$('[data-tab]').forEach((b) => (b.onclick = () => show(b.dataset.tab)));
  show(tabs[0][0]);
  $('#logout2')?.addEventListener('click', async () => { await api('/api/auth/logout', { method: 'POST', body: {} }); await loadMe(); go('/'); });
}
async function settingsForm(el) {
  const me = S.me, genres = await api('/api/genres');
  el.innerHTML = `<form class="panel" id="pf"><h3 style="margin-bottom:14px">Профайл засах</h3>
    <div class="field"><span>Профайл зураг</span><div id="avatarUp"></div></div>
    <div class="row-2"><label class="field"><span>Нэр</span><input class="input" name="name" value="${esc(me.name)}" required></label><label class="field"><span>Username</span><input class="input" name="username" value="${esc(me.username)}" pattern="[a-z0-9_]{3,24}" required></label></div>
    <label class="field"><span>Bio</span><textarea class="input" name="bio" maxlength="500">${esc(me.bio || '')}</textarea></label>
    <div class="field"><span>Дуртай жанр (AI зөвлөмжид ашиглана)</span><div class="chips">${genres.map((g) => `<button type="button" class="chip ${me.fav_genres.includes(g.slug) ? 'on' : ''}" data-g="${g.slug}">${esc(g.name)}</button>`).join('')}</div></div>
    <h3 style="margin:18px 0 8px">Хувийн нууц</h3>
    <label class="check"><input type="checkbox" name="profile_public" ${me.profile_public ? 'checked' : ''}>Профайлыг бусдад харуулах</label>
    <label class="check"><input type="checkbox" name="history_public" ${me.history_public ? 'checked' : ''}>Үзсэн киноны түүхийг бусдад харуулах</label>
    <label class="check"><input type="checkbox" name="lists_public" ${me.lists_public ? 'checked' : ''}>Жагсаалт, таалагдсан, үнэлгээг бусдад харуулах</label>
    <button class="btn btn-primary" style="margin-top:12px">Хадгалах</button></form>
    <form class="panel" id="pw" style="margin-top:16px"><h3 style="margin-bottom:14px">Нууц үг солих</h3><div class="row-2"><label class="field"><span>Одоогийн нууц үг</span><input class="input" type="password" name="current" required autocomplete="current-password"></label><label class="field"><span>Шинэ нууц үг</span><input class="input" type="password" name="password" minlength="8" required autocomplete="new-password"></label></div><button class="btn">Солих</button></form>`;
  icons();
  let avatarId = null;
  fileField($('#avatarUp'), { kind: 'image', label: 'Зураг сонгох', hint: 'JPG, PNG, WEBP', preview: true, onDone: (id) => (avatarId = id) });
  $$('[data-g]', el).forEach((b) => (b.onclick = () => b.classList.toggle('on')));
  $('#pf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api('/api/my/profile', { method: 'PUT', body: { name: f.name.value, username: f.username.value, bio: f.bio.value, avatar_upload: avatarId || undefined, fav_genres: $$('[data-g].on', el).map((b) => b.dataset.g), profile_public: f.profile_public.checked, history_public: f.history_public.checked, lists_public: f.lists_public.checked } }); await loadMe(); toast('Хадгалагдлаа'); go(`/profile`, { replace: true }); } catch (err) { errToast(err); }
  };
  $('#pw').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/my/password', { method: 'PUT', body: { current: e.target.current.value, password: e.target.password.value } }); toast('Нууц үг солигдлоо'); e.target.reset(); } catch (err) { errToast(err); } };
}

// ================= my list / history / notifications =================
async function myList({ app, isCurrent }) {
  setTitle('Миний жагсаалт');
  app.innerHTML = `<header class="ph"><h1>Миний жагсаалт</h1><p>Дараа үзэх, үзэж байгаа, үзэж дууссан, таалагдсан, үнэлсэн кинонууд.</p></header><div class="page wrap">${skeletonGrid()}</div>`;
  const d = await api('/api/my/list');
  if (!isCurrent()) return;
  const tabs = [['later', 'Дараа үзэх'], ['watching', 'Үзэж байгаа'], ['done', 'Үзэж дууссан'], ['liked', 'Таалагдсан'], ['rated', 'Миний үнэлсэн']];
  $('.page').innerHTML = `<div class="tabs">${tabs.map(([k, l], i) => `<button class="${i ? '' : 'on'}" data-t="${k}">${l} <span class="muted">${d[k].length}</span></button>`).join('')}</div><div id="lb"></div>`;
  const show = (k) => {
    $$('[data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === k));
    const items = d[k];
    $('#lb').innerHTML = !items.length ? emptyHtml('bookmark', 'Энд хоосон байна', 'Кинон дээрх "+" товчоор жагсаалтдаа нэмээрэй.', '<a class="btn btn-primary" href="/movies">Кино үзэх</a>')
      : k === 'watching' ? `<div class="grid cols-4">${items.map(wideCard).join('')}</div>`
      : `<div class="grid">${items.map((m) => `<div>${movieCard(m)}${k === 'rated' ? `<div class="small muted" style="margin-top:4px">Таны үнэлгээ: ${m.my_score}/10</div>` : ''}${k === 'later' || k === 'liked' ? `<button class="btn btn-sm btn-ghost" style="margin-top:4px" data-rm="${m.id}" data-k="${k}">${ic('trash-2')}Хасах</button>` : ''}</div>`).join('')}</div>`;
    icons();
    $$('[data-rm]').forEach((b) => (b.onclick = async () => {
      try { await api(`/api/movies/${b.dataset.rm}/${b.dataset.k === 'later' ? 'watchlist' : 'like'}`, { method: 'POST', body: {} }); d[k] = d[k].filter((m) => String(m.id) !== b.dataset.rm); show(k); toast('Хаслаа'); } catch (e) { errToast(e); }
    }));
  };
  $$('[data-t]').forEach((b) => (b.onclick = () => show(b.dataset.t)));
  show('later');
}
async function history({ app, isCurrent }) {
  setTitle('Үзэлтийн түүх');
  const draw = async () => {
    const items = await api('/api/my/history');
    if (!isCurrent()) return;
    app.innerHTML = `<header class="ph"><h1>Үзэлтийн түүх</h1><p>Таны үзсэн кинонууд. Түүхээ хэзээ ч цэвэрлэж болно.</p>${items.length ? `<button class="btn btn-danger" style="margin-top:14px" id="clear">${ic('trash-2')}Түүх цэвэрлэх</button>` : ''}</header>
      <div class="page wrap">${items.length ? `<div class="table-wrap"><table class="t"><tr><th></th><th>Кино</th><th>Явц</th><th>Сүүлд үзсэн</th><th></th></tr>${items.map((m) => `<tr><td><img class="mini" src="${esc(m.poster)}" alt=""></td><td><a href="/movie/${esc(m.slug)}"><b>${esc(m.title)}</b></a><div class="small muted">${m.year || ''}</div></td>
        <td>${m.progress.completed ? '<span class="status ok">Дууссан</span>' : `${Math.round((m.progress.position / (m.progress.duration || 1)) * 100)}%`}</td><td>${fmtDateTime(m.progress.updated_at)}</td>
        <td style="white-space:nowrap"><a class="btn btn-sm" href="/watch/${esc(m.slug)}${m.progress.episode_id ? `?ep=${m.progress.episode_id}` : ''}">${ic('play')}</a> <button class="btn btn-sm btn-ghost" data-rm="${m.id}" aria-label="Устгах">${ic('x')}</button></td></tr>`).join('')}</table></div>`
        : emptyHtml('history', 'Үзэлтийн түүх хоосон', 'Кино үзэж эхлэхэд энд харагдана.', '<a class="btn btn-primary" href="/movies">Кино үзэх</a>')}</div>`;
    icons();
    $('#clear')?.addEventListener('click', async () => { if (await confirmBox('Үзэлтийн болон хайлтын түүхийг бүрэн цэвэрлэх үү?', { ok: 'Цэвэрлэх', danger: true })) { await api('/api/my/history', { method: 'DELETE' }); toast('Түүх цэвэрлэгдлээ'); draw(); } });
    $$('[data-rm]').forEach((b) => (b.onclick = async () => { await api(`/api/my/history/${b.dataset.rm}`, { method: 'DELETE' }); draw(); }));
  };
  app.innerHTML = `<div class="page wrap">${loaderHtml()}</div>`;
  await draw();
}
async function notifications({ app }) {
  setTitle('Мэдэгдэл');
  const items = await api('/api/notifications');
  app.innerHTML = `<header class="ph"><h1>Мэдэгдэл</h1>${items.some((n) => !n.read_at) ? `<button class="btn" style="margin-top:14px" id="readAll">${ic('check-check')}Бүгдийг уншсан болгох</button>` : ''}</header>
    <div class="page wrap" style="max-width:820px">${items.length ? items.map((n) => `<a class="panel" href="${esc(n.link || '#')}" data-id="${n.id}" style="display:flex;gap:14px;margin-bottom:10px;padding:16px;${n.read_at ? 'opacity:.7' : 'border-color:rgba(139,92,246,.5)'}">
      <span class="avatar" style="flex:none">${ic({ billing: 'crown', upload: 'upload', reply: 'message-circle', admin: 'shield', video: 'film', welcome: 'sparkles' }[n.type] || 'bell')}</span>
      <div style="flex:1;min-width:0"><b>${esc(n.title)}</b>${n.body ? `<div class="small muted">${esc(n.body)}</div>` : ''}<div class="small muted">${fmtDateTime(n.created_at)}</div></div>${n.read_at ? '' : '<span class="badge badge-new">Шинэ</span>'}</a>`).join('') : emptyHtml('bell', 'Мэдэгдэл алга')}</div>`;
  icons();
  $('#readAll')?.addEventListener('click', async () => { await api('/api/notifications/read', { method: 'POST', body: {} }); await loadMe(); go('/notifications', { replace: true }); });
  $$('[data-id]').forEach((a) => a.addEventListener('click', () => api('/api/notifications/read', { method: 'POST', body: { id: Number(a.dataset.id) } }).then(loadMe).catch(() => {})));
}

// ================= upload movie =================
async function upload({ app, query, isCurrent }) {
  setTitle('Кино оруулах');
  if (!S.me.can_upload) {
    app.innerHTML = `<div class="page wrap">${emptyHtml('lock', 'Кино оруулах эрх байхгүй', 'Кино байршуулах эрхийг админ олгоно (Content Creator эрх). Админтай холбогдоно уу.', '<a class="btn" href="/">Нүүр хуудас</a>')}</div>`; icons(); return;
  }
  const [genres, cfg] = await Promise.all([api('/api/genres'), api('/api/config')]);
  let m = null, files = null;
  if (query.edit) { m = await api(`/api/movies/${query.edit}`); files = await api(`/api/movies/${m.id}/files`); }
  if (!isCurrent()) return;
  const v = (k, d = '') => esc(m?.[k] ?? d);
  const sel = (k, val, d) => ((m?.[k] ?? d) === val ? 'selected' : '');
  const isAdmin = S.me.perms.includes('movies.manage');
  app.innerHTML = `<header class="ph"><h1>${m ? 'Кино засах' : 'Кино оруулах'}</h1><p>Видео байршуулсны дараа шууд нийтлэгдэхгүй — админы шалгалтад орж, зөвшөөрөгдсөний дараа нийтэд харагдана.</p></header>
  <div class="page wrap" style="max-width:980px">${m ? `<div class="warn-box">Төлөв: <b>${STATUS_MN[m.status]}</b>${m.reject_reason ? ` — ${esc(m.reject_reason)}` : ''}</div>` : ''}
  <form id="uf" novalidate>
    <div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px"><h3>1. Үндсэн мэдээлэл</h3>
      <button type="button" class="btn btn-sm" id="aiMeta" ${cfg.ai.available ? '' : 'title="AI key тохируулаагүй"'}>${ic('sparkles')}AI метадата туслах</button></div>
      <div id="aiBox"></div>
      <label class="field"><span>Киноны үндсэн нэр *</span><input class="input" name="title" required maxlength="160" value="${v('title')}"></label>
      <div class="row-2"><label class="field"><span>Монгол нэр</span><input class="input" name="title_mn" value="${v('title_mn')}"></label><label class="field"><span>Англи нэр</span><input class="input" name="title_en" value="${v('title_en')}"></label></div>
      <label class="field"><span>Товч тайлбар * (≤400)</span><textarea class="input" name="summary" maxlength="400" required style="min-height:80px">${v('summary')}</textarea></label>
      <label class="field"><span>Дэлгэрэнгүй тайлбар</span><textarea class="input" name="description" maxlength="8000">${v('description')}</textarea></label>
      <label class="field"><span>Spoiler-тэй бүрэн тайлбар (анхааруулгатай харагдана)</span><textarea class="input" name="spoiler" maxlength="8000">${v('spoiler')}</textarea></label>
      <label class="field"><span>Түлхүүр үг (таслалаар)</span><input class="input" name="keywords" value="${v('keywords')}"></label>
      <div class="row-3"><label class="field"><span>Гарсан он</span><input class="input" type="number" name="year" min="1888" max="2100" value="${v('year')}"></label><label class="field"><span>Улс</span><input class="input" name="country" value="${v('country', 'Монгол')}"></label><label class="field"><span>Үргэлжлэх хугацаа (мин)</span><input class="input" type="number" name="duration_min" min="1" value="${v('duration_min')}"></label></div>
      <div class="row-2"><label class="field"><span>Найруулагч (таслалаар)</span><input class="input" name="directors" value="${esc(m?.directors?.map((x) => x.name).join(', ') || '')}"></label><label class="field"><span>Жүжигчид (таслалаар)</span><input class="input" name="cast" value="${esc(m?.cast?.map((x) => x.name).join(', ') || '')}"></label></div>
      <div class="field"><span>Жанр</span><div class="chips">${genres.map((g) => `<button type="button" class="chip ${m?.genres?.some((x) => x.slug === g.slug) ? 'on' : ''}" data-g="${g.slug}">${esc(g.name)}</button>`).join('')}</div></div>
      <div class="row-3"><label class="field"><span>Насны ангилал</span><select class="input" name="age_rating">${['0+', '6+', '12+', '16+', '18+'].map((a) => `<option ${sel('age_rating', a, '0+')}>${a}</option>`).join('')}</select></label>
        <label class="field"><span>Киноны төрөл</span><select class="input" name="kind"><option value="movie" ${sel('kind', 'movie', 'movie')}>Уран сайхны кино</option><option value="series" ${sel('kind', 'series')}>Цуврал</option><option value="short" ${sel('kind', 'short')}>Богино кино</option></select></label>
        <label class="field"><span>Хэл</span><select class="input" name="language"><option value="mn" ${sel('language', 'mn', 'mn')}>Монгол</option><option value="en" ${sel('language', 'en')}>Англи</option><option value="other" ${sel('language', 'other')}>Бусад</option></select></label></div>
      <div class="row-3"><label class="field"><span>Видео чанар</span><select class="input" name="quality">${['', '480p', '720p', '1080p', '1440p', '4K'].map((q) => `<option value="${q}" ${sel('quality', q, '')}>${q || 'Сонгох'}</option>`).join('')}</select></label>
        <label class="field"><span>Монгол киноны ангилал</span><select class="input" name="mn_category"><option value="">—</option>${Object.entries({ feature: 'Уран сайхны', short: 'Богино', documentary: 'Баримтат', series: 'Цуврал', new: 'Шинэ', classic: 'Сонгодог', ai: 'AI бүтээл' }).map(([k, l]) => `<option value="${k}" ${sel('mn_category', k)}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>Лиценз / эрхийн мэдээлэл</span><input class="input" name="license" value="${v('license')}" placeholder="Жишээ: Өөрийн бүтээл"></label></div>
      <label class="check"><input type="checkbox" name="is_mongolian" ${m ? (m.is_mongolian ? 'checked' : '') : 'checked'}>Монгол кино</label>
      <label class="check"><input type="checkbox" name="is_ai" ${m?.is_ai || query.ai ? 'checked' : ''}>AI-аар бүтээсэн</label>
      <div class="row-2" id="aiFields" ${m?.is_ai || query.ai ? '' : 'hidden'}><label class="field"><span>Бүтээгч</span><input class="input" name="creator_name" value="${v('creator_name', S.me.name)}"></label><label class="field"><span>Ашигласан AI хэрэгслүүд</span><input class="input" name="ai_tools" value="${v('ai_tools')}"></label></div>
      ${isAdmin ? `<label class="check"><input type="checkbox" name="is_premium" ${m?.is_premium ? 'checked' : ''}>Premium кино (зөвхөн Premium хэрэглэгч үзнэ)</label>
      <label class="field"><span>Үнэгүй ангийн тоо (цувралд: эхний N анги бүх хэрэглэгчид үнэгүй, үлдсэн нь Premium)</span><input class="input" type="number" name="free_episodes" min="0" max="500" value="${m?.free_episodes || 0}" style="max-width:140px"></label>` : ''}
    </div>
    <div class="panel" style="margin-top:16px"><h3 style="margin-bottom:14px">2. Файлууд</h3>
      ${files?.videos?.length ? `<div class="table-wrap" style="margin-bottom:14px"><table class="t"><tr><th>Төрөл</th><th>Хэмжээ</th><th>Боловсруулалт</th><th></th></tr>${files.videos.map((x) => `<tr><td>${x.kind === 'trailer' ? 'Trailer' : x.episode_id ? `Анги #${x.episode_id}` : 'Үндсэн видео'}</td><td>${x.size ? fmtSize(x.size) : x.source}</td><td><span class="status ${x.hls_status}">${STATUS_MN[x.hls_status] || x.hls_status}</span>${x.error ? `<div class="small muted">${esc(x.error)}</div>` : ''}</td><td><button type="button" class="btn btn-sm btn-ghost" data-delvid="${x.id}">${ic('trash-2')}</button></td></tr>`).join('')}</table></div>` : ''}
      <div class="field"><span>Киноны видео файл ${m ? '(солих бол шинээр оруулна)' : '*'} — ${cfg.upload.video_ext.join(', ')} · ≤ ${cfg.upload.max_mb} MB</span><div id="upVideo"></div></div>
      <div class="row-2"><div class="field"><span>Постер зураг (2:3)</span><div id="upPoster"></div></div><div class="field"><span>Background зураг (16:9)</span><div id="upBackdrop"></div></div></div>
      <div class="row-2"><div class="field"><span>Trailer видео</span><div id="upTrailer"></div></div><label class="field"><span>…эсвэл trailer холбоос (https://)</span><input class="input" name="trailer_url" value="${v('trailer_url')}"></label></div>
      <div class="row-2"><div class="field"><span>Монгол хадмал (.vtt / .srt)</span><div id="upSubMn"></div></div><div class="field"><span>Англи хадмал (.vtt / .srt)</span><div id="upSubEn"></div></div></div>
      ${files?.subtitles?.length ? `<p class="small muted">Одоо байгаа хадмал: ${files.subtitles.map((s) => esc(s.label)).join(', ')}</p>` : ''}
      ${m?.kind === 'series' ? `<div class="divider"></div><h4 style="margin-bottom:10px">Ангиуд</h4>${files.seasons.map((s) => `<div class="small">${s.number}-р улирал: ${s.episodes.map((e) => `${e.number}. ${esc(e.title || '')}`).join(' · ') || '—'}</div>`).join('')}
        <div class="row-3" style="margin-top:10px"><label class="field"><span>Улирал</span><input class="input" type="number" id="epS" value="1" min="1"></label><label class="field"><span>Анги</span><input class="input" type="number" id="epN" min="1"></label><label class="field"><span>Нэр</span><input class="input" id="epT"></label></div><div id="upEp"></div><button type="button" class="btn btn-sm" id="addEp" style="margin-top:10px">${ic('plus')}Анги нэмэх</button>` : ''}
    </div>
    <div class="panel" style="margin-top:16px"><h3 style="margin-bottom:10px">3. Эрхийн баталгаажуулалт</h3>
      <label class="check"><input type="checkbox" name="rights_confirmed" ${m ? 'checked' : ''}><span>Би энэ контентыг нийтлэх, түгээх эрхтэй гэдгээ баталж байна. Зөвшөөрөлгүй зохиогчийн эрхээр хамгаалагдсан контент байршуулбал устгагдаж, бүртгэл хязгаарлагдана.</span></label>
      <div id="formMsg"></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px"><button type="button" class="btn" data-submit="0">${ic('save')}Ноорог хадгалах</button><button type="button" class="btn btn-primary" data-submit="1">${ic('send')}Шалгалтад илгээх</button></div></div>
  </form></div>`;
  icons();
  const f = $('#uf');
  const fields = {
    video: fileField($('#upVideo'), { kind: 'video', label: 'Видео файл', hint: 'Том файл хэсэгчлэн, тасарвал үргэлжлүүлэн байршина' }),
    poster: fileField($('#upPoster'), { kind: 'image', label: 'Постер', preview: true }),
    backdrop: fileField($('#upBackdrop'), { kind: 'image', label: 'Background', preview: true }),
    trailer: fileField($('#upTrailer'), { kind: 'video', label: 'Trailer' }),
    subMn: fileField($('#upSubMn'), { kind: 'subtitle', label: 'Монгол хадмал' }),
    subEn: fileField($('#upSubEn'), { kind: 'subtitle', label: 'English subtitle' }),
  };
  f.is_ai.onchange = () => ($('#aiFields').hidden = !f.is_ai.checked);
  $$('[data-g]', f).forEach((b) => (b.onclick = () => b.classList.toggle('on')));
  $$('[data-delvid]').forEach((b) => (b.onclick = async () => { if (await confirmBox('Энэ видеог устгах уу?', { danger: true, ok: 'Устгах' })) { await api(`/api/videos/${b.dataset.delvid}`, { method: 'DELETE' }); go(here() + location.search, { replace: true }); } }));
  if ($('#upEp')) {
    const ep = fileField($('#upEp'), { kind: 'video', label: 'Ангийн видео' });
    $('#addEp').onclick = async () => { try { await api(`/api/movies/${m.id}/episodes`, { method: 'POST', body: { season: $('#epS').value, number: $('#epN').value, title: $('#epT').value, upload_id: ep.id || undefined } }); toast('Анги нэмэгдлээ'); go(here() + location.search, { replace: true }); } catch (e) { errToast(e); } };
  }
  $('#aiMeta').onclick = async () => {
    const box = $('#aiBox');
    if (!f.title.value.trim()) return toast('Эхлээд киноны нэрээ бичнэ үү', 'err');
    box.innerHTML = '<div class="ai-reply"><span class="typing"><i></i><i></i><i></i></span></div>';
    try {
      const r = await api('/api/ai/metadata', { method: 'POST', body: { title: f.title.value, description: f.description.value || f.summary.value } });
      box.innerHTML = `<div class="ai-reply" style="display:block"><b>${ic('sparkles')} AI санал</b> <span class="small muted">— ${esc(r.note)}</span>
        <div class="small" style="margin-top:8px">Нэрийн санал: ${r.title_suggestions.map(esc).join(' · ')}</div><p style="margin:8px 0">${esc(r.summary)}</p>
        <div class="small muted">Түлхүүр үг: ${r.keywords.map(esc).join(', ')} · Жанр: ${r.genres.join(', ')} · Нас: ${esc(r.age_rating)} (${esc(r.age_reason)})</div>
        <button type="button" class="btn btn-sm btn-primary" style="margin-top:10px" id="applyAi">Саналыг талбарт оруулах</button></div>`;
      icons();
      $('#applyAi').onclick = () => { f.summary.value = r.summary.slice(0, 400); f.keywords.value = r.keywords.join(', '); f.age_rating.value = r.age_rating; $$('[data-g]', f).forEach((b) => b.classList.toggle('on', r.genres.includes(b.dataset.g))); toast('Талбарт орууллаа — шалгаад хадгална уу'); };
    } catch (e) { box.innerHTML = `<div class="warn-box">${esc(e.message)}</div>`; }
  };
  $$('[data-submit]').forEach((b) => (b.onclick = async () => {
    const submit = b.dataset.submit === '1';
    const msg = $('#formMsg');
    if (Object.values(fields).some((x) => x.busy)) return (msg.innerHTML = '<div class="err">Файлууд байршиж дуусаагүй байна.</div>');
    if (!f.rights_confirmed.checked) return (msg.innerHTML = '<div class="err">Эрхийн баталгаажуулалтыг зөвшөөрнө үү.</div>');
    if (submit && !m && !fields.video.id) return (msg.innerHTML = '<div class="err">Шалгалтад илгээхийн тулд видео файл байршуулна уу.</div>');
    const body = Object.fromEntries(['title', 'title_mn', 'title_en', 'summary', 'description', 'spoiler', 'keywords', 'year', 'country', 'duration_min', 'directors', 'cast', 'age_rating', 'kind', 'language', 'quality', 'mn_category', 'license', 'creator_name', 'ai_tools', 'trailer_url'].map((k) => [k, f[k]?.value ?? '']));
    Object.assign(body, { is_mongolian: f.is_mongolian.checked, is_ai: f.is_ai.checked, is_premium: f.is_premium?.checked, free_episodes: f.free_episodes ? Number(f.free_episodes.value) || 0 : undefined, genres: $$('[data-g].on', f).map((x) => x.dataset.g), rights_confirmed: true, submit,
      video_upload: fields.video.id || undefined, poster_upload: fields.poster.id || undefined, backdrop_upload: fields.backdrop.id || undefined, trailer_upload: fields.trailer.id || undefined,
      subtitles: [fields.subMn.id && { upload_id: fields.subMn.id, lang: 'mn', label: 'Монгол' }, fields.subEn.id && { upload_id: fields.subEn.id, lang: 'en', label: 'English' }].filter(Boolean) });
    $$('[data-submit]').forEach((x) => (x.disabled = true));
    try {
      if (m) {
        await api(`/api/movies/${m.id}`, { method: 'PUT', body });
        for (const s of body.subtitles) await api(`/api/movies/${m.id}/subtitles`, { method: 'POST', body: s });
        if (submit && m.status !== 'pending' && m.status !== 'published') await api(`/api/movies/${m.id}/submit`, { method: 'POST', body: {} });
        toast(submit ? 'Шалгалтад илгээлээ' : 'Хадгалагдлаа'); go(isAdmin ? `/movie/${m.slug}` : '/profile');
      } else {
        const r = await api('/api/movies', { method: 'POST', body });
        toast(submit ? 'Кино шалгалтад илгээгдлээ! Админ зөвшөөрсний дараа нийтлэгдэнэ.' : 'Ноорог хадгалагдлаа');
        go(`/upload?edit=${r.id}`, { replace: true });
      }
    } catch (e) { msg.innerHTML = `<div class="err">${esc(e.message)}</div>`; $$('[data-submit]').forEach((x) => (x.disabled = false)); }
  }));
}
