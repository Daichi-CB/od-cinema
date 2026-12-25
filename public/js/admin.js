// Admin panel. Every action is permission-checked again on the server; hiding links here is only UX.
import { here, S, $, $$, esc, ic, icons, api, toast, errToast, go, setTitle, emptyHtml, loaderHtml, modal, confirmBox, fmtNum, fmtDate, fmtDateTime, money, fmtSize, STATUS_MN, METHOD_MN } from './core.js';
import { fileField } from './upload.js';

const NAV = [['', 'layout-dashboard', 'Хянах самбар', 'admin.view'], ['movies', 'film', 'Кино удирдах', 'movies.manage'], ['approvals', 'badge-check', 'Upload approval', 'uploads.review'],
  ['users', 'users', 'Хэрэглэгч', 'users.manage'], ['genres', 'tags', 'Жанр', 'genres.manage'], ['comments', 'message-square', 'Сэтгэгдэл', 'comments.manage'],
  ['payments', 'wallet', 'Төлбөр', 'payments.manage'], ['reports', 'flag', 'Гомдол, аудит', 'reports.manage'], ['settings', 'settings', 'Тохиргоо', 'settings.manage']];

export async function page(ctx) {
  if (!S.me) return go(`/login?next=${encodeURIComponent(here())}`, { replace: true });
  if (!S.me.perms.includes('admin.view')) { ctx.app.innerHTML = `<div class="page wrap">${emptyHtml('shield-x', 'Хандах эрхгүй', 'Энэ хэсэг зөвхөн админд зориулагдсан.')}</div>`; icons(); return; }
  const section = ctx.params.section || '';
  setTitle('Админы удирдлага');
  ctx.app.innerHTML = `<div class="page wrap"><div class="admin"><nav class="aside" aria-label="Админ цэс">${NAV.filter((n) => S.me.perms.includes(n[3])).map(([k, i, l]) => `<a href="/admin${k ? `/${k}` : ''}" class="${k === section ? 'on' : ''}">${ic(i)}${l}</a>`).join('')}</nav><div id="adm">${loaderHtml()}</div></div></div>`;
  icons();
  const el = $('#adm');
  const fn = { '': dashboard, movies, approvals, users, genres, comments, payments, reports, settings }[section];
  if (!fn) { el.innerHTML = emptyHtml('search-x', 'Хэсэг олдсонгүй'); icons(); return; }
  await fn(el, ctx);
  icons();
}
const head = (title, sub = '', right = '') => `<div class="section-head" style="margin-bottom:18px"><div><h1 class="display" style="font-size:clamp(22px,3vw,30px)">${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${right}</div>`;
const stat = (icon, label, value) => `<div class="stat"><small>${ic(icon)}${label}</small><b>${value}</b></div>`;
const reload = () => go(here() + location.search, { replace: true });
const pager = (r, base) => (r.pages > 1 ? `<div class="pager">${Array.from({ length: r.pages }, (_, i) => i + 1).map((p) => `<a class="btn btn-sm ${p === r.page ? 'btn-primary' : ''}" href="${base}${base.includes('?') ? '&' : '?'}page=${p}">${p}</a>`).join('')}</div>` : '');
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();

// Single-series bar chart: one hue, thin rounded bars with 2px gaps, recessive grid, per-bar hover tooltip, table view below.
function barChart(rows, { label, fmt = fmtNum }) {
  const W = 640, H = 220, P = { l: 40, r: 8, t: 12, b: 26 }, max = Math.max(1, ...rows.map((r) => r.n));
  const nice = Math.ceil(max / 4) * 4 || 4, bw = (W - P.l - P.r) / rows.length;
  const y = (v) => H - P.b - (v / nice) * (H - P.t - P.b);
  const grid = [0, 0.5, 1].map((f) => `<line class="grid-l" x1="${P.l}" x2="${W - P.r}" y1="${y(nice * f)}" y2="${y(nice * f)}"/><text x="${P.l - 6}" y="${y(nice * f) + 4}" text-anchor="end">${fmt(nice * f)}</text>`).join('');
  const bars = rows.map((r, i) => {
    const x = P.l + i * bw + 1, w = Math.max(2, bw - 2), h = Math.max(r.n ? 2 : 0, H - P.b - y(r.n)), top = H - P.b - h;
    const rad = Math.min(4, w / 2, h);
    const d = h ? `M${x},${H - P.b} V${top + rad} Q${x},${top} ${x + rad},${top} H${x + w - rad} Q${x + w},${top} ${x + w},${top + rad} V${H - P.b} Z` : '';
    return `<g class="hit"><rect x="${P.l + i * bw}" y="${P.t}" width="${bw}" height="${H - P.t - P.b}" fill="transparent"><title>${r.d}: ${fmt(r.n)} ${label}</title></rect>${d ? `<path d="${d}" fill="#8B5CF6"/>` : ''}</g>`;
  }).join('');
  const ticks = rows.map((r, i) => (i % Math.ceil(rows.length / 7) === 0 ? `<text x="${P.l + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle">${r.d.slice(5)}</text>` : '')).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${grid}${bars}${ticks}</svg>
    <details><summary class="small muted" style="cursor:pointer">Хүснэгтээр харах</summary><div class="table-wrap" style="margin-top:8px"><table class="t" style="min-width:0"><tr><th>Огноо</th><th>${label}</th></tr>${rows.map((r) => `<tr><td>${r.d}</td><td>${fmt(r.n)}</td></tr>`).join('')}</table></div></details>`;
}

async function dashboard(el) {
  const s = await api('/api/admin/stats');
  const sys = (on, label, hint) => `<div><i class="d ${on ? 'on' : 'off'}"></i><div><b>${label}</b><div class="small muted">${on ? 'Идэвхтэй' : hint}</div></div></div>`;
  el.innerHTML = head('Хянах самбар', 'Бодит өгөгдлийн сангаас шууд тооцоолсон үзүүлэлтүүд.') +
    `<div class="stats">${stat('users', 'Нийт хэрэглэгч', fmtNum(s.users))}${stat('user-plus', 'Өнөөдөр бүртгүүлсэн', fmtNum(s.users_today))}${stat('activity', 'Идэвхтэй (7 хоног)', fmtNum(s.active_users))}
      ${stat('film', 'Нийтлэгдсэн кино', `${fmtNum(s.movies)}<span class="small muted"> / ${s.movies_all}</span>`)}${stat('eye', 'Нийт үзэлт', fmtNum(s.views))}${stat('calendar', 'Сарын үзэлт', fmtNum(s.views_month))}
      ${stat('upload', 'Байршуулсан видео', fmtNum(s.uploads))}${stat('hourglass', 'Хүлээгдэж буй кино', fmtNum(s.pending))}${stat('message-square', 'Нийт сэтгэгдэл', fmtNum(s.comments))}${stat('flag', 'Нээлттэй гомдол', fmtNum(s.reports))}</div>
    <div class="row-2" style="margin-top:18px"><div class="panel"><h3 style="margin-bottom:10px">Өдрийн үзэлт (14 хоног)</h3>${barChart(s.views_daily, { label: 'үзэлт' })}</div>
      <div class="panel"><h3 style="margin-bottom:10px">Шинэ бүртгэл (14 хоног)</h3>${barChart(s.signups_daily, { label: 'бүртгэл' })}</div></div>
    <div class="row-2" style="margin-top:18px"><div class="panel"><h3 style="margin-bottom:10px">Сарын топ кино</h3>${s.top_movies.length ? s.top_movies.map((m, i) => `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--line)"><a href="/movie/${esc(m.slug)}">${i + 1}. ${esc(m.title)}</a><b>${fmtNum(m.n)}</b></div>`).join('') : '<p class="muted">Үзэлт хараахан алга.</p>'}</div>
      <div class="panel"><h3 style="margin-bottom:10px">Системийн төлөв</h3><div class="sys">${sys(s.system.ai, `CINE AI (${esc(s.system.ai_model)})`, 'ANTHROPIC_API_KEY тохируулаагүй — дүрмийн хайлт ажиллаж байна')}
        ${sys(s.system.qpay, 'QPay', 'DEMO MODE — QPAY_* тохиргоо хэрэгтэй')}${sys(s.system.card, 'Картын gateway', 'DEMO MODE — STRIPE_SECRET_KEY хэрэгтэй')}${sys(s.system.mail, 'Имэйл', 'RESEND_API_KEY байхгүй — log-д бичнэ')}
        ${sys(s.system.ffmpeg, 'FFmpeg / HLS', 'FFmpeg суугаагүй — MP4 эх файлаар тоглуулна')}</div><p class="small muted" style="margin-top:10px">PUBLIC_URL: ${esc(s.system.public_url)}</p></div></div>`;
}

async function movies(el, { query }) {
  const r = await api(`/api/admin/movies?${qs({ q: query.q, status: query.status, page: query.page })}`);
  el.innerHTML = head('Кино удирдах', `${r.total} кино`, `<a class="btn btn-primary" href="/upload">${ic('plus')}Кино нэмэх</a>`) +
    `<form class="toolbar" id="mf"><div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" name="q" placeholder="Кино хайх" value="${esc(query.q || '')}" style="width:220px"><select class="input" name="status" style="width:auto"><option value="">Бүх төлөв</option>${['published', 'pending', 'draft', 'rejected', 'unpublished'].map((s) => `<option value="${s}" ${query.status === s ? 'selected' : ''}>${STATUS_MN[s]}</option>`).join('')}</select><button class="btn">${ic('search')}</button></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><select class="input" id="bulkAct" style="width:auto"><option value="">Сонгосныг…</option><option value="publish">Нийтлэх</option><option value="unpublish">Түр зогсоох</option><option value="premium">Premium болгох</option><option value="free">Үнэгүй болгох</option><option value="hero">Hero болгох</option><option value="delete">Устгах</option></select><button type="button" class="btn" id="bulkGo">Хэрэгжүүлэх</button></div></form>
    <div class="table-wrap"><table class="t"><tr><th><input type="checkbox" id="all" aria-label="Бүгдийг сонгох"></th><th></th><th>Кино</th><th>Төлөв</th><th>Үзэлт</th><th>Үнэлгээ</th><th>Видео</th><th></th></tr>
    ${r.items.map((m) => `<tr><td><input type="checkbox" class="sel" value="${m.id}" aria-label="Сонгох"></td><td><img class="mini" src="${esc(m.poster)}" alt=""></td><td><a href="/movie/${esc(m.slug)}"><b>${esc(m.title)}</b></a><div class="small muted">${m.year || ''} · ${esc(m.genres.map((g) => g.name).join(', '))}${m.uploader ? ` · ${esc(m.uploader)}` : ''}</div><div style="margin-top:4px">${m.is_premium ? '<span class="badge badge-premium">Premium</span> ' : ''}${m.is_demo ? '<span class="badge badge-demo">Демо</span>' : ''}</div></td>
      <td><span class="status ${m.status}">${STATUS_MN[m.status]}</span></td><td>${fmtNum(m.views)}</td><td>${m.rating_count ? `${m.rating} (${m.rating_count})` : '—'}</td><td class="small">${m.hls ? esc(m.hls) : 'гадаад/байхгүй'}</td>
      <td style="white-space:nowrap"><a class="btn btn-sm" href="/upload?edit=${m.id}">${ic('pencil')}</a></td></tr>`).join('')}</table></div>${pager(r, `/admin/movies?${qs({ q: query.q, status: query.status })}`)}`;
  icons();
  $('#mf').onsubmit = (e) => { e.preventDefault(); go(`/admin/movies?${qs({ q: e.target.q.value, status: e.target.status.value })}`); };
  $('#all').onchange = (e) => $$('.sel').forEach((c) => (c.checked = e.target.checked));
  $('#bulkGo').onclick = async () => {
    const ids = $$('.sel:checked').map((c) => Number(c.value)), action = $('#bulkAct').value;
    if (!ids.length || !action) return toast('Кино болон үйлдэл сонгоно уу', 'err');
    if (action === 'delete' && !(await confirmBox(`${ids.length} киног бүр мөсөн устгах уу? Холбоотой видео, сэтгэгдэл, үзэлтийн түүх устна.`, { danger: true, ok: 'Устгах' }))) return;
    try { await api('/api/admin/movies/bulk', { method: 'POST', body: { ids, action } }); toast('Амжилттай'); reload(); } catch (e) { errToast(e); }
  };
}

async function approvals(el, { query }) {
  const status = query.status || 'pending';
  const list = await api(`/api/admin/approvals?status=${status}`);
  el.innerHTML = head('Upload approval', 'Хэрэглэгчийн оруулсан кинонуудыг шалгаж нийтлэх.') +
    `<div class="tabs">${[['pending', 'Pending'], ['published', 'Approved'], ['rejected', 'Rejected'], ['draft', 'Draft']].map(([k, l]) => `<a href="/admin/approvals?status=${k}" class="${status === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    ${list.length ? list.map((m) => `<div class="panel" style="display:grid;grid-template-columns:110px 1fr;gap:18px;margin-bottom:14px"><img src="${esc(m.poster)}" alt="" style="border-radius:12px;aspect-ratio:2/3;object-fit:cover">
      <div><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><h3>${esc(m.title)}</h3><span class="status ${m.status}">${STATUS_MN[m.status]}</span></div>
      <div class="small muted">${esc(m.uploader?.name || '')} (${esc(m.uploader?.email || '')}) · ${fmtDateTime(m.created_at)} · ${m.year || ''} · ${esc(m.genres.map((g) => g.name).join(', '))} · ${esc(m.age_rating)}</div>
      <p style="margin:8px 0">${esc(m.summary)}</p><div class="small">Эрх баталгаажуулсан: ${m.rights_confirmed ? '✓' : '✗'} · Лиценз: ${esc(m.license || '—')}</div>
      <div class="small" style="margin-top:4px">Видео: ${m.videos.length ? m.videos.map((v) => `${v.kind} ${v.size ? fmtSize(v.size) : ''} <span class="status ${v.hls_status}">${STATUS_MN[v.hls_status] || v.hls_status}</span>${v.hls_status === 'failed' ? ` <button class="btn btn-sm" data-rep="${v.id}">Дахин боловсруулах</button>` : ''}`).join(' · ') : '<span style="color:#fca5a5">видео байхгүй</span>'}</div>
      ${m.reject_reason ? `<div class="warn-box" style="margin-top:8px">Шалтгаан: ${esc(m.reject_reason)}</div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><a class="btn btn-sm" href="/watch/${esc(m.slug)}">${ic('play')}Видео шалгах</a><a class="btn btn-sm" href="/movie/${esc(m.slug)}">${ic('eye')}Хуудас</a><a class="btn btn-sm" href="/upload?edit=${m.id}">${ic('pencil')}Засах</a>
        ${m.status !== 'published' ? `<button class="btn btn-sm btn-primary" data-ok="${m.id}">${ic('check')}Зөвшөөрч нийтлэх</button>` : ''}${m.status !== 'rejected' ? `<button class="btn btn-sm btn-danger" data-no="${m.id}">${ic('x')}Татгалзах</button>` : ''}</div></div></div>`).join('') : emptyHtml('inbox', 'Хоосон байна')}`;
  icons();
  $$('[data-ok]').forEach((b) => (b.onclick = async () => { try { await api(`/api/admin/movies/${b.dataset.ok}/review`, { method: 'POST', body: { action: 'approve' } }); toast('Нийтлэгдлээ — хэрэглэгчид мэдэгдлээ'); reload(); } catch (e) { errToast(e); } }));
  $$('[data-no]').forEach((b) => (b.onclick = async () => { const reason = await confirmBox('Татгалзах шалтгаан (хэрэглэгчид илгээгдэнэ)', { danger: true, ok: 'Татгалзах', input: 'Шалтгаан...' }); if (!reason) return; try { await api(`/api/admin/movies/${b.dataset.no}/review`, { method: 'POST', body: { action: 'reject', reason } }); toast('Татгалзлаа'); reload(); } catch (e) { errToast(e); } }));
  $$('[data-rep]').forEach((b) => (b.onclick = async () => { await api(`/api/admin/videos/${b.dataset.rep}/reprocess`, { method: 'POST', body: {} }); toast('Дараалалд орлоо'); reload(); }));
}

async function users(el, { query }) {
  const r = await api(`/api/admin/users?${qs({ q: query.q, role: query.role, status: query.status, page: query.page })}`);
  el.innerHTML = head('Хэрэглэгч удирдах', `${r.total} хэрэглэгч`) +
    `<form class="toolbar" id="uf"><div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" name="q" placeholder="Нэр, и-мэйл, username" value="${esc(query.q || '')}" style="width:240px"><select class="input" name="role" style="width:auto"><option value="">Бүх эрх</option>${r.roles.map((x) => `<option value="${x.slug}" ${query.role === x.slug ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select><select class="input" name="status" style="width:auto"><option value="">Бүх төлөв</option><option value="active" ${query.status === 'active' ? 'selected' : ''}>Идэвхтэй</option><option value="suspended" ${query.status === 'suspended' ? 'selected' : ''}>Түдгэлзүүлсэн</option></select><button class="btn">${ic('search')}</button></div></form>
    <div class="table-wrap"><table class="t"><tr><th>Хэрэглэгч</th><th>Эрх</th><th>Төлөв</th><th>Upload</th><th>Сэтгэгдэл</th><th>Premium</th><th>Сүүлд</th><th></th></tr>
    ${r.items.map((u) => `<tr data-u="${u.id}"><td><b>${esc(u.name)}</b><div class="small muted">${esc(u.email)} · @${esc(u.username)}</div></td>
      <td><select class="input" data-f="role" style="min-height:36px;width:auto">${r.roles.map((x) => `<option value="${x.slug}" ${u.role === x.slug ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></td>
      <td><button class="btn btn-sm ${u.status === 'active' ? '' : 'btn-danger'}" data-f="status" data-v="${u.status === 'active' ? 'suspended' : 'active'}">${u.status === 'active' ? 'Идэвхтэй' : 'Түдгэлзсэн'}</button></td>
      <td><label class="check" style="margin:0"><input type="checkbox" data-f="can_upload" ${u.can_upload ? 'checked' : ''}>эрх</label></td>
      <td><label class="check" style="margin:0"><input type="checkbox" data-f="comment_banned" ${u.comment_banned ? 'checked' : ''}>хориг</label></td>
      <td class="small">${u.premium_until ? fmtDate(u.premium_until) : '—'}</td><td class="small">${fmtDateTime(u.last_seen_at)}</td><td><button class="btn btn-sm" data-act="${u.id}" aria-label="Үйл ажиллагаа">${ic('activity')}</button></td></tr>`).join('')}</table></div>${pager(r, `/admin/users?${qs({ q: query.q, role: query.role, status: query.status })}`)}`;
  icons();
  $('#uf').onsubmit = (e) => { e.preventDefault(); const f = e.target; go(`/admin/users?${qs({ q: f.q.value, role: f.role.value, status: f.status.value })}`); };
  const save = async (id, body) => { try { await api(`/api/admin/users/${id}`, { method: 'PUT', body }); toast('Хадгалагдлаа'); } catch (e) { errToast(e); reload(); } };
  $$('[data-u]').forEach((tr) => {
    const id = tr.dataset.u;
    tr.querySelector('[data-f="role"]').onchange = (e) => save(id, { role: e.target.value });
    tr.querySelector('[data-f="status"]').onclick = async (e) => { if (e.currentTarget.dataset.v === 'suspended' && !(await confirmBox('Энэ хэрэглэгчийг түдгэлзүүлэх үү? Бүх session хаагдана.', { danger: true, ok: 'Түдгэлзүүлэх' }))) return; await save(id, { status: e.currentTarget.dataset.v }); reload(); };
    tr.querySelector('[data-f="can_upload"]').onchange = (e) => save(id, { can_upload: e.target.checked });
    tr.querySelector('[data-f="comment_banned"]').onchange = (e) => save(id, { comment_banned: e.target.checked });
  });
  $$('[data-act]').forEach((b) => (b.onclick = async () => {
    const a = await api(`/api/admin/users/${b.dataset.act}/activity`);
    const list = (title, rows, f) => `<h4 style="margin:14px 0 6px">${title}</h4>${rows.length ? rows.map(f).join('') : '<p class="small muted">—</p>'}`;
    modal(`<h3>Хэрэглэгчийн үйл ажиллагаа</h3>${list('Аудит', a.audit, (x) => `<div class="small">${fmtDateTime(x.created_at)} · ${esc(x.action)} ${esc(x.target || '')} · ${esc(x.ip || '')}</div>`)}${list('Үзсэн', a.watched, (x) => `<div class="small">${esc(x.title)} · ${fmtDateTime(x.updated_at)}</div>`)}
      ${list('Сэтгэгдэл', a.comments, (x) => `<div class="small">${esc(x.title)}: ${esc(x.body.slice(0, 80))}${x.hidden ? ' (нуусан)' : ''}</div>`)}${list('Төлбөр', a.payments, (x) => `<div class="small">${esc(x.order_number)} · ${money(x.amount)} · ${METHOD_MN[x.payment_method]} · ${STATUS_MN[x.status]}</div>`)}${list('Оруулсан кино', a.uploads, (x) => `<div class="small">${esc(x.title)} · ${STATUS_MN[x.status]}</div>`)}`, { wide: true });
  }));
}

async function genres(el) {
  const list = await api('/api/genres');
  el.innerHTML = head('Жанр удирдах', `${list.length} жанр`, `<button class="btn btn-primary" id="addG">${ic('plus')}Жанр нэмэх</button>`) +
    `<div class="grid cols-4">${list.map((g) => `<div><div class="gcard"><img src="${esc(g.image)}" alt=""><div class="gin"><small>${esc(g.name_en || '')} · ${g.count}</small><h3>${esc(g.name)}</h3></div></div>
      <div style="display:flex;gap:6px;margin-top:8px"><button class="btn btn-sm" data-ed="${g.id}">${ic('pencil')}Засах</button><button class="btn btn-sm btn-danger" data-del="${g.id}">${ic('trash-2')}</button></div></div>`).join('')}</div>`;
  icons();
  const form = (g) => {
    const m = modal(`<h3 style="margin-bottom:14px">${g ? 'Жанр засах' : 'Шинэ жанр'}</h3><form id="gf">${g ? '' : '<label class="field"><span>Slug (латин)</span><input class="input" name="slug" pattern="[a-z0-9-]+" required></label>'}
      <div class="row-2"><label class="field"><span>Нэр</span><input class="input" name="name" value="${esc(g?.name || '')}" required></label><label class="field"><span>Англи нэр</span><input class="input" name="name_en" value="${esc(g?.name_en || '')}"></label></div>
      <div class="row-2"><label class="field"><span>Өнгө (hue 0-360)</span><input class="input" type="number" name="hue" min="0" max="360" value="${g?.hue ?? 260}"></label><label class="field"><span>Эрэмбэ</span><input class="input" type="number" name="sort" value="${g ? list.indexOf(g) : list.length}"></label></div>
      <div class="field"><span>Ангиллын зураг</span><div id="gimg"></div></div><button class="btn btn-primary">Хадгалах</button></form>`);
    let img = null; fileField($('#gimg', m.el), { kind: 'image', label: 'Зураг', preview: true, onDone: (id) => (img = id) });
    $('#gf', m.el).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target, body = { name: f.name.value, name_en: f.name_en.value, hue: f.hue.value, sort: f.sort.value, image_upload: img || undefined, slug: f.slug?.value };
      try { await api(g ? `/api/admin/genres/${g.id}` : '/api/admin/genres', { method: g ? 'PUT' : 'POST', body }); m.close(); toast('Хадгалагдлаа'); reload(); } catch (err) { errToast(err); }
    };
  };
  $('#addG').onclick = () => form(null);
  $$('[data-ed]').forEach((b) => (b.onclick = () => form(list.find((g) => String(g.id) === b.dataset.ed))));
  $$('[data-del]').forEach((b) => (b.onclick = async () => { if (await confirmBox('Жанрыг устгах уу? Кинонуудаас энэ жанр хасагдана.', { danger: true, ok: 'Устгах' })) { await api(`/api/admin/genres/${b.dataset.del}`, { method: 'DELETE' }); reload(); } }));
}

async function comments(el, { query }) {
  const filter = query.filter || 'reported';
  const list = await api(`/api/admin/comments?filter=${filter}`);
  el.innerHTML = head('Сэтгэгдэл удирдах') + `<div class="tabs">${[['reported', 'Мэдээлэгдсэн'], ['hidden', 'Нуусан'], ['all', 'Бүгд']].map(([k, l]) => `<a href="/admin/comments?filter=${k}" class="${filter === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    ${list.length ? `<div class="table-wrap"><table class="t"><tr><th>Сэтгэгдэл</th><th>Хэрэглэгч</th><th>Кино</th><th>Report</th><th></th></tr>${list.map((c) => `<tr><td style="max-width:360px">${esc(c.body)}${c.hidden ? ' <span class="status bad">нуусан</span>' : ''}<div class="small muted">${fmtDateTime(c.created_at)}</div></td>
      <td>${esc(c.name)}${c.comment_banned ? ' <span class="status bad">хоригтой</span>' : ''}</td><td><a href="/movie/${esc(c.slug)}#comments">${esc(c.title)}</a></td><td>${c.reports ? `<b>${c.reports}</b><div class="small muted">${esc(c.reasons || '')}</div>` : '—'}</td>
      <td style="white-space:nowrap">${c.hidden ? `<button class="btn btn-sm" data-a="unhide" data-id="${c.id}">Ил болгох</button>` : `<button class="btn btn-sm" data-a="hide" data-id="${c.id}">Нуух</button>`} ${c.reports ? `<button class="btn btn-sm" data-a="dismiss" data-id="${c.id}">Хэвээр</button>` : ''}
        <button class="btn btn-sm" data-a="${c.comment_banned ? 'unban_user' : 'ban_user'}" data-id="${c.id}">${c.comment_banned ? 'Хориг цуцлах' : 'Хязгаарлах'}</button> <button class="btn btn-sm btn-danger" data-a="delete" data-id="${c.id}">${ic('trash-2')}</button></td></tr>`).join('')}</table></div>` : emptyHtml('message-square', 'Хоосон')}`;
  icons();
  $$('[data-a]').forEach((b) => (b.onclick = async () => { try { await api(`/api/admin/comments/${b.dataset.id}`, { method: 'POST', body: { action: b.dataset.a } }); toast('Хийгдлээ'); reload(); } catch (e) { errToast(e); } }));
}

async function payments(el, { query }) {
  const [s, r] = await Promise.all([api('/api/admin/payments/stats'), api(`/api/admin/payments?${qs({ status: query.status, method: query.method, q: query.q, from: query.from, to: query.to, page: query.page })}`)]);
  const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10));
  const daily = days.map((d) => ({ d, n: s.daily.find((x) => x.d === d)?.s || 0 }));
  el.innerHTML = head('Төлбөрийн удирдлага', `QPay: ${s.providers.qpay ? 'холбогдсон' : 'DEMO'} · Карт: ${s.providers.card ? 'холбогдсон' : 'DEMO'} · Данс: ${s.providers.bank ? 'тохируулсан' : 'тохируулаагүй'}`) +
    `<div class="stats">${stat('wallet', 'Нийт орлого', money(s.total.s))}${stat('sun', 'Өнөөдрийн орлого', money(s.today.s))}${stat('calendar', 'Энэ сарын орлого', money(s.month.s))}${stat('crown', 'Идэвхтэй Premium', fmtNum(s.active_premium))}
      ${stat('hourglass', 'Хүлээгдэж буй', fmtNum(s.pending))}${stat('search-check', 'Шалгах шилжүүлэг', fmtNum(s.reviewing))}${stat('circle-check', 'Баталгаажсан', fmtNum(s.paid))}${stat('circle-x', 'Татгалзсан', fmtNum(s.rejected))}</div>
    <div class="row-2" style="margin-top:18px"><div class="panel"><h3 style="margin-bottom:10px">Өдрийн орлого (30 хоног)</h3>${barChart(daily, { label: '₮', fmt: (n) => fmtNum(Math.round(n)) })}</div>
      <div class="panel"><h3 style="margin-bottom:10px">Төлбөрийн аргаар</h3>${s.by_method.length ? `<table class="t" style="min-width:0"><tr><th>Арга</th><th>Гүйлгээ</th><th>Орлого</th></tr>${s.by_method.map((m) => `<tr><td>${METHOD_MN[m.method]}</td><td>${m.n}</td><td>${money(m.revenue)}</td></tr>`).join('')}</table>` : '<p class="muted">Гүйлгээ алга.</p>'}</div></div>
    <form class="toolbar" id="pf" style="margin-top:22px"><div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" name="q" placeholder="Захиалга, и-мэйл, нэр" value="${esc(query.q || '')}" style="width:200px">
      <select class="input" name="status" style="width:auto"><option value="">Бүх төлөв</option>${['pending', 'reviewing', 'paid', 'rejected', 'expired', 'failed'].map((x) => `<option value="${x}" ${query.status === x ? 'selected' : ''}>${STATUS_MN[x]}</option>`).join('')}</select>
      <select class="input" name="method" style="width:auto"><option value="">Бүх арга</option>${Object.entries(METHOD_MN).map(([k, l]) => `<option value="${k}" ${query.method === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <input class="input" type="date" name="from" value="${esc(query.from || '')}" style="width:auto" aria-label="Эхлэх огноо"><input class="input" type="date" name="to" value="${esc(query.to || '')}" style="width:auto" aria-label="Дуусах огноо"><button class="btn">${ic('filter')}Шүүх</button></div></form>
    <div class="table-wrap"><table class="t"><tr><th>Захиалга</th><th>Хэрэглэгч</th><th>И-мэйл</th><th>Дүн</th><th>Арга</th><th>Үүсгэсэн</th><th>Төлөв</th><th></th></tr>
    ${r.items.map((t) => `<tr><td><b>${esc(t.order_number)}</b></td><td>${esc(t.name)}</td><td class="small">${esc(t.email)}</td><td>${money(t.amount)}</td><td>${METHOD_MN[t.method]}${t.has_receipt ? ` ${ic('paperclip')}` : ''}</td><td class="small">${fmtDateTime(t.created_at)}</td><td><span class="status ${t.status}">${STATUS_MN[t.status]}</span></td><td><button class="btn btn-sm" data-det="${t.id}">Дэлгэрэнгүй</button></td></tr>`).join('') || '<tr><td colspan="8" class="muted">Гүйлгээ олдсонгүй</td></tr>'}</table></div>${pager(r, `/admin/payments?${qs({ status: query.status, method: query.method, q: query.q, from: query.from, to: query.to })}`)}`;
  icons();
  $('#pf').onsubmit = (e) => { e.preventDefault(); const f = e.target; go(`/admin/payments?${qs({ q: f.q.value, status: f.status.value, method: f.method.value, from: f.from.value, to: f.to.value })}`); };
  $$('[data-det]').forEach((b) => (b.onclick = async () => {
    const t = await api(`/api/admin/payments/${b.dataset.det}`);
    const br = t.bank_request, canReview = t.method === 'bank' && ['pending', 'reviewing'].includes(t.status);
    const m = modal(`<h3>Төлбөр ${esc(t.order_number)}</h3><div class="kv" style="margin:14px 0"><div><span>Хэрэглэгч</span><b>${esc(t.user.name)} · ${esc(t.user.email)}</b></div><div><span>Дүн</span><b>${money(t.amount)}</b></div><div><span>Арга</span><b>${METHOD_MN[t.method]}</b></div><div><span>Төлөв</span><b><span class="status ${t.status}">${STATUS_MN[t.status]}</span></b></div>
      <div><span>Үүсгэсэн</span><b>${fmtDateTime(t.created_at)}</b></div><div><span>Төлсөн</span><b>${fmtDateTime(t.paid_at)}</b></div>${t.provider_transaction_id ? `<div><span>Provider ID</span><b>${esc(t.provider_transaction_id)}</b></div>` : ''}${t.subscription ? `<div><span>Эрх</span><b>${fmtDate(t.subscription.starts_at)} → ${fmtDate(t.subscription.expires_at)}</b></div>` : ''}</div>
      ${br ? `<h4>Шилжүүлгийн баримт</h4><p class="small muted">Гүйлгээний утга: <b>${esc(br.transfer_reference)}</b> · ${fmtDateTime(br.created_at)}${br.reviewer ? ` · Шалгасан: ${esc(br.reviewer)} (${esc(br.admin_note || '')})` : ''}</p>
        ${/\.pdf$/.test(br.receipt_file) ? `<a class="btn btn-sm" href="/api/payments/${esc(t.order_number)}/receipt" target="_blank" data-external>${ic('file')}PDF нээх</a>` : `<a href="/api/payments/${esc(t.order_number)}/receipt" target="_blank" data-external><img src="/api/payments/${esc(t.order_number)}/receipt" alt="Баримт" style="max-height:360px;border-radius:12px;margin:8px 0"></a>`}` : ''}
      ${canReview ? `<div class="warn-box" style="margin-top:12px">Баримт бол зөвхөн нотолгоо. Банкны хуулга дээр <b>${money(t.amount)}</b>, гүйлгээний утга <b>${esc(t.order_number)}</b> орж ирснийг шалгаад баталгаажуулна уу.</div>
        <label class="field"><span>Тайлбар (заавал)</span><textarea class="input" id="note" placeholder="Жишээ: Хаан банкны хуулгаар 2026-12-24 14:05 орж ирсэн"></textarea></label>
        <div style="display:flex;gap:8px"><button class="btn btn-primary" id="apr">${ic('check')}Баталгаажуулах</button><button class="btn btn-danger" id="rej">${ic('x')}Татгалзах</button></div>` : ''}
      <h4 style="margin-top:16px">Төлбөрийн лог</h4>${t.logs.map((l) => `<div class="small">${fmtDateTime(l.created_at)} · <b>${esc(l.action)}</b> ${esc(l.actor || 'систем')} ${l.details ? `<span class="muted">${esc(l.details)}</span>` : ''}</div>`).join('')}`, { wide: true });
    const act = async (kind) => { const note = $('#note', m.el).value.trim(); if (note.length < 3) return toast('Тайлбар бичнэ үү', 'err'); try { await api(`/api/admin/payments/${t.id}/${kind}`, { method: 'POST', body: { note } }); m.close(); toast(kind === 'approve' ? 'Баталгаажлаа — Premium идэвхжлээ' : 'Татгалзлаа'); reload(); } catch (e) { errToast(e); } };
    $('#apr', m.el)?.addEventListener('click', () => act('approve'));
    $('#rej', m.el)?.addEventListener('click', () => act('reject'));
  }));
}

async function reports(el) {
  const [list, auditLog] = await Promise.all([api('/api/admin/reports'), S.me.perms.includes('settings.manage') ? api('/api/admin/audit') : Promise.resolve(null)]);
  el.innerHTML = head('Зохиогчийн эрхийн гомдол ба аудит') +
    `<h3 style="margin-bottom:10px">Takedown хүсэлтүүд</h3>${list.length ? `<div class="table-wrap"><table class="t"><tr><th>Огноо</th><th>Гомдол гаргагч</th><th>Кино</th><th>Дэлгэрэнгүй</th><th>Төлөв</th><th></th></tr>${list.map((r) => `<tr><td class="small">${fmtDateTime(r.created_at)}</td><td>${esc(r.name)}<div class="small muted">${esc(r.email)}</div></td><td>${r.slug ? `<a href="/movie/${esc(r.slug)}">${esc(r.title)}</a> <span class="status ${r.movie_status}">${STATUS_MN[r.movie_status]}</span>` : '—'}</td><td style="max-width:320px" class="small">${esc(r.details)}</td><td><span class="status">${esc(r.status)}</span></td>
      <td style="white-space:nowrap">${r.status === 'open' || r.status === 'content_hidden' ? `${r.movie_id && r.movie_status === 'published' ? `<button class="btn btn-sm" data-r="hide_movie" data-id="${r.id}">Түр нуух</button>` : ''} <button class="btn btn-sm" data-r="resolve" data-id="${r.id}">Шийдсэн</button> <button class="btn btn-sm" data-r="reject" data-id="${r.id}">Үндэслэлгүй</button> ${r.movie_id ? `<button class="btn btn-sm btn-danger" data-r="delete_movie" data-id="${r.id}">Кино устгах</button>` : ''}` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Гомдол алга.</p>'}
    ${auditLog ? `<h3 style="margin:26px 0 10px">Аудит лог</h3><div class="table-wrap"><table class="t"><tr><th>Огноо</th><th>Хэрэглэгч</th><th>Үйлдэл</th><th>Объект</th><th>IP</th></tr>${auditLog.map((a) => `<tr><td class="small">${fmtDateTime(a.created_at)}</td><td>${esc(a.name || '—')}</td><td>${esc(a.action)}</td><td class="small">${esc(a.target || '')} ${a.details ? `<span class="muted">${esc(a.details.slice(0, 120))}</span>` : ''}</td><td class="small">${esc(a.ip || '')}</td></tr>`).join('')}</table></div>` : ''}`;
  icons();
  $$('[data-r]').forEach((b) => (b.onclick = async () => { if (b.dataset.r === 'delete_movie' && !(await confirmBox('Киног бүр мөсөн устгах уу?', { danger: true, ok: 'Устгах' }))) return; try { await api(`/api/admin/reports/${b.dataset.id}`, { method: 'POST', body: { action: b.dataset.r } }); toast('Хийгдлээ'); reload(); } catch (e) { errToast(e); } }));
}

async function settings(el) {
  const d = await api('/api/admin/settings'), s = d.settings, plan = d.plans[0];
  const canPay = S.me.perms.includes('payments.manage');
  const env = (on, k) => `<div><i class="d ${on ? 'on' : 'off'}"></i><div><b>${k}</b><div class="small muted">${on ? 'тохируулсан' : 'тохируулаагүй'}</div></div></div>`;
  el.innerHTML = head('Системийн тохиргоо', 'Код өөрчлөхгүйгээр сайтыг удирдана. Нууц түлхүүрүүд (API key, secret) зөвхөн серверийн environment variable-д хадгалагдана.') + `
  <form id="sf">
    <div class="panel"><h3 style="margin-bottom:14px">Ерөнхий</h3>
      <div class="row-2"><label class="field"><span>Сайтын нэр</span><input class="input" name="site_name" value="${esc(s.site_name)}"></label><label class="field"><span>Уриа</span><input class="input" name="tagline" value="${esc(s.tagline)}"></label></div>
      <div class="row-2"><label class="field"><span>Үндсэн өнгө</span><input class="input" type="color" name="accent" value="${esc(s.accent)}" style="padding:4px"></label><label class="field"><span>Үндсэн хэл</span><select class="input" name="default_lang"><option value="mn" ${s.default_lang === 'mn' ? 'selected' : ''}>Монгол</option><option value="en" ${s.default_lang === 'en' ? 'selected' : ''}>English</option></select></label></div>
      <label class="field"><span>Системийн мэдэгдэл (дээд талд харагдана, хоосон бол нуугдана)</span><input class="input" name="system_notice" value="${esc(s.system_notice)}"></label>
      <div class="row-2"><div class="field"><span>Лого ${s.logo_url ? `<img src="${esc(s.logo_url)}" alt="" style="height:24px;display:inline">` : ''}</span><div id="logoUp"></div></div><div class="field"><span>Favicon</span><div id="favUp"></div></div></div></div>
    <div class="panel" style="margin-top:16px"><h3 style="margin-bottom:14px">Нүүр хуудас</h3>
      <div class="field"><span>Hero кинонууд (дээд тал нь 6, дарааллаар)</span><select class="input" name="hero_ids" multiple size="8">${d.movies.map((m) => `<option value="${m.id}" ${s.hero_ids.includes(m.id) ? 'selected' : ''}>${esc(m.title)}</option>`).join('')}</select><span class="small muted">Ctrl/⌘ дарж олныг сонгоно</span></div>
      <div class="chips">${Object.entries({ continue: 'Үргэлжлүүлэн үзэх', trending: 'Тренд', new: 'Шинэ', assistant: 'CINE AI блок', foryou: 'Танд зориулсан', genres: 'Жанр', mongolian: 'Монгол кино', ai: 'AI кино', premium: 'Premium кино' }).map(([k, l]) => `<label class="chip"><input type="checkbox" data-sec="${k}" ${s.home_sections[k] ? 'checked' : ''} style="accent-color:var(--accent)">${l}</label>`).join('')}</div></div>
    <div class="panel" style="margin-top:16px"><h3 style="margin-bottom:14px">AI ба Upload</h3>
      <label class="check"><input type="checkbox" name="ai_enabled" ${s.ai_enabled ? 'checked' : ''}>CINE AI идэвхтэй (ANTHROPIC_API_KEY шаардлагатай; унтраавал дүрмийн хайлт ажиллана)</label>
      <label class="check"><input type="checkbox" name="creators_can_upload" ${s.creators_can_upload ? 'checked' : ''}>Content Creator эрхтэй хэрэглэгч кино оруулж болно</label>
      <div class="row-3"><label class="field"><span>Видео upload хязгаар (MB)</span><input class="input" type="number" name="upload_max_mb" value="${s.upload_max_mb}"></label><label class="field"><span>Зургийн хязгаар (MB)</span><input class="input" type="number" name="image_max_mb" value="${s.image_max_mb}"></label>
        <div class="field"><span>Зөвшөөрөх видео төрөл</span><div class="chips">${['mp4', 'webm', 'mov', 'mkv', 'm4v'].map((e) => `<label class="chip"><input type="checkbox" data-ext="${e}" ${s.allowed_video_ext.includes(e) ? 'checked' : ''}>${e}</label>`).join('')}</div></div></div></div>
    ${canPay ? `<div class="panel" style="margin-top:16px"><h3 style="margin-bottom:14px">Premium ба төлбөр</h3>
      <div class="row-3"><label class="field"><span>Багцын нэр</span><input class="input" id="plName" value="${esc(plan.name)}"></label><label class="field"><span>Үнэ (₮)</span><input class="input" type="number" id="plPrice" value="${plan.price}"></label><label class="field"><span>Хугацаа (хоног)</span><input class="input" type="number" id="plDays" value="${plan.duration_days}"></label></div>
      <label class="field"><span>Боломжууд (мөр бүрт нэг)</span><textarea class="input" id="plFeat">${esc(plan.features.join('\n'))}</textarea></label>
      <div class="field"><span>Төлбөрийн аргууд</span><div class="chips">${d.payment_methods.map((p) => `<label class="chip"><input type="checkbox" data-pm="${p.code}" ${p.is_enabled ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</div></div>
      <div class="row-3"><label class="field"><span>QPay/карт захиалгын хугацаа (мин)</span><input class="input" type="number" name="order_ttl_min" value="${s.order_ttl_min}"></label><label class="field"><span>Шилжүүлгийн хугацаа (цаг)</span><input class="input" type="number" name="bank_ttl_hours" value="${s.bank_ttl_hours}"></label><label class="field"><span>Дуусахаас өмнө мэдэгдэх (хоног, таслалаар)</span><input class="input" name="notify_before_days" value="${s.notify_before_days.join(',')}"></label></div>
      <h4 style="margin:10px 0">Банкны дансны мэдээлэл (шилжүүлгээр төлөхөд харагдана)</h4>
      <div class="row-2"><label class="field"><span>Банкны нэр</span><input class="input" data-bank="bank_name" value="${esc(s.bank.bank_name)}"></label><label class="field"><span>Данс эзэмшигч</span><input class="input" data-bank="holder" value="${esc(s.bank.holder)}"></label></div>
      <div class="row-2"><label class="field"><span>Дансны дугаар</span><input class="input" data-bank="account" value="${esc(s.bank.account)}"></label><label class="field"><span>IBAN</span><input class="input" data-bank="iban" value="${esc(s.bank.iban)}"></label></div>
      <label class="field"><span>Нэмэлт тайлбар</span><input class="input" data-bank="note" value="${esc(s.bank.note)}"></label></div>` : ''}
    <div class="panel" style="margin-top:16px"><h3 style="margin-bottom:6px">Гадаад үйлчилгээ (environment variables)</h3><p class="small muted">Утгыг энд харуулахгүй — зөвхөн тохируулсан эсэх. <code>.env</code> файлд тохируулаад серверийг дахин эхлүүлнэ.</p>
      <div class="sys">${env(d.env.ANTHROPIC_API_KEY, 'ANTHROPIC_API_KEY')}${env(d.env.QPAY, 'QPAY_CLIENT_ID / SECRET / INVOICE_CODE')}${env(d.env.STRIPE_SECRET_KEY, 'STRIPE_SECRET_KEY')}${env(d.env.STRIPE_WEBHOOK_SECRET, 'STRIPE_WEBHOOK_SECRET')}${env(d.env.RESEND_API_KEY, 'RESEND_API_KEY (имэйл)')}</div>
      <p class="small muted" style="margin-top:10px">QPay endpoint: ${esc(d.env.QPAY_BASE_URL)} · Callback: ${esc(d.env.PUBLIC_URL)}/api/payments/qpay/callback</p></div>
    <div style="position:sticky;bottom:${matchMedia('(max-width:980px)').matches ? 'calc(var(--bottom-h) + 10px)' : '16px'};margin-top:16px;display:flex;justify-content:flex-end"><button class="btn btn-primary btn-lg">${ic('save')}Хадгалах</button></div>
  </form>`;
  icons();
  let logo = null, fav = null;
  fileField($('#logoUp'), { kind: 'image', label: 'Лого', preview: true, onDone: (id) => (logo = id) });
  fileField($('#favUp'), { kind: 'image', label: 'Favicon', preview: true, onDone: (id) => (fav = id) });
  $('#sf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    const body = { site_name: f.site_name.value, tagline: f.tagline.value, accent: f.accent.value, default_lang: f.default_lang.value, system_notice: f.system_notice.value,
      hero_ids: [...f.hero_ids.selectedOptions].map((o) => Number(o.value)), home_sections: Object.fromEntries($$('[data-sec]').map((c) => [c.dataset.sec, c.checked])),
      ai_enabled: f.ai_enabled.checked, creators_can_upload: f.creators_can_upload.checked, upload_max_mb: f.upload_max_mb.value, image_max_mb: f.image_max_mb.value, allowed_video_ext: $$('[data-ext]:checked').map((c) => c.dataset.ext),
      logo_upload: logo || undefined, favicon_upload: fav || undefined };
    try {
      if (canPay) {
        Object.assign(body, { order_ttl_min: f.order_ttl_min.value, bank_ttl_hours: f.bank_ttl_hours.value, notify_before_days: f.notify_before_days.value.split(',').map((x) => x.trim()).filter(Boolean), bank: Object.fromEntries($$('[data-bank]').map((i) => [i.dataset.bank, i.value])) });
        await api(`/api/admin/plans/${plan.id}`, { method: 'PUT', body: { name: $('#plName').value, price: $('#plPrice').value, duration_days: $('#plDays').value, features: $('#plFeat').value.split('\n').map((x) => x.trim()).filter(Boolean) } });
        for (const c of $$('[data-pm]')) await api(`/api/admin/payment-methods/${c.dataset.pm}`, { method: 'PUT', body: { is_enabled: c.checked } });
      }
      await api('/api/admin/settings', { method: 'PUT', body });
      toast('Тохиргоо хадгалагдлаа'); S.config = await api('/api/config');
    } catch (err) { errToast(err); }
  };
}
