import { route } from './router.js';
import { config } from './config.js';
import { one, all, run, now, tx, allSettings, setSetting } from './db.js';
import { fail, str, int, oneOf, need, can, audit, notify, card, MOVIE_SELECT, img } from './lib.js';
import { attachUpload, ffmpegStatus, queueProcessing } from './media.js';

const since = (d) => new Date(Date.now() - d * 86400000).toISOString();
const days = (n) => Array.from({ length: n }, (_, i) => new Date(Date.now() - (n - 1 - i) * 86400000).toISOString().slice(0, 10));
const series = (rows, n) => { const m = Object.fromEntries(rows.map((r) => [r.d, r.n])); return days(n).map((d) => ({ d, n: m[d] || 0 })); };

route('GET', '/api/admin/stats', async (ctx) => {
  need(ctx, 'admin.view');
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const c = (sql, ...p) => one(sql, ...p).n;
  return {
    users: c('SELECT count(*) n FROM users'), users_today: c('SELECT count(*) n FROM users WHERE created_at>=?', today.toISOString()),
    active_users: c('SELECT count(*) n FROM users WHERE last_seen_at>=?', since(7)),
    movies: c("SELECT count(*) n FROM movies WHERE status='published'"), movies_all: c('SELECT count(*) n FROM movies'),
    views: c('SELECT count(*) n FROM views_log'), views_month: c('SELECT count(*) n FROM views_log WHERE created_at>=?', since(30)),
    uploads: c("SELECT count(*) n FROM video_files WHERE source='local'"), pending: c("SELECT count(*) n FROM movies WHERE status='pending'"),
    comments: c('SELECT count(*) n FROM comments'), reports: c("SELECT count(*) n FROM comment_reports WHERE status='open'") + c("SELECT count(*) n FROM copyright_reports WHERE status='open'"),
    views_daily: series(all('SELECT substr(created_at,1,10) d, count(*) n FROM views_log WHERE created_at>=? GROUP BY d', since(14)), 14),
    signups_daily: series(all('SELECT substr(created_at,1,10) d, count(*) n FROM users WHERE created_at>=? GROUP BY d', since(14)), 14),
    top_movies: all("SELECT m.id, m.title, m.slug, count(v.id) n FROM views_log v JOIN movies m ON m.id=v.movie_id WHERE v.created_at>=? GROUP BY m.id ORDER BY n DESC LIMIT 5", since(30)),
    system: { ai: config.ai.enabled, ai_model: config.ai.model, qpay: config.qpay.configured, card: config.stripe.configured, mail: Boolean(config.mail.resendKey), ffmpeg: await ffmpegStatus(), public_url: config.publicUrl },
  };
});

// ---------- movies ----------
route('GET', '/api/admin/movies', (ctx) => {
  need(ctx, 'movies.manage');
  const q = ctx.query, w = ['1=1'], p = [];
  if (q.status) { w.push('m.status=?'); p.push(q.status); }
  if (q.q) { w.push('(ulower(m.title) LIKE ? OR ulower(m.title_en) LIKE ?)'); p.push(`%${q.q.toLowerCase()}%`, `%${q.q.toLowerCase()}%`); }
  if (q.genre) { w.push('EXISTS (SELECT 1 FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id WHERE mg.movie_id=m.id AND g.slug=?)'); p.push(q.genre); }
  const pg = int(q.page, { min: 1, def: 1 });
  const total = one(`SELECT count(*) n FROM movies m WHERE ${w.join(' AND ')}`, ...p).n;
  const items = all(`${MOVIE_SELECT} WHERE ${w.join(' AND ')} ORDER BY m.created_at DESC LIMIT 25 OFFSET ?`, ...p, (pg - 1) * 25)
    .map((m) => ({ ...card(m), uploader: m.uploader_id ? one('SELECT name FROM users WHERE id=?', m.uploader_id)?.name : null, hls: one("SELECT group_concat(hls_status) s FROM video_files WHERE movie_id=? AND source='local'", m.id).s }));
  return { items, total, page: pg, pages: Math.max(1, Math.ceil(total / 25)) };
});
route('POST', '/api/admin/movies/bulk', (ctx) => {
  need(ctx, 'movies.manage');
  const ids = (Array.isArray(ctx.body.ids) ? ctx.body.ids : []).map((x) => int(x)).slice(0, 200);
  const action = oneOf(ctx.body.action, ['publish', 'unpublish', 'delete', 'premium', 'free', 'hero'], 'Үйлдэл');
  if (!ids.length) fail(422, 'Кино сонгоно уу');
  tx(() => {
    for (const id of ids) {
      if (action === 'publish') run("UPDATE movies SET status='published', published_at=COALESCE(published_at, ?), reject_reason=NULL WHERE id=?", now(), id);
      if (action === 'unpublish') run("UPDATE movies SET status='unpublished' WHERE id=?", id);
      if (action === 'delete') run('DELETE FROM movies WHERE id=?', id);
      if (action === 'premium') run('UPDATE movies SET is_premium=1 WHERE id=?', id);
      if (action === 'free') run('UPDATE movies SET is_premium=0 WHERE id=?', id);
    }
    if (action === 'hero') setSetting('hero_ids', ids.slice(0, 6));
  });
  audit(ctx, `movies.${action}`, ids.join(','));
  return { ok: true, count: ids.length };
});
route('POST', '/api/admin/movies/:id/review', (ctx) => {
  need(ctx, 'uploads.review');
  const m = one('SELECT * FROM movies WHERE id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  const action = oneOf(ctx.body.action, ['approve', 'reject'], 'Үйлдэл');
  if (!['pending', 'approved', 'rejected', 'draft'].includes(m.status)) fail(409, 'Энэ кино шалгалтын төлөвт байхгүй');
  if (action === 'approve') {
    if (!one("SELECT 1 FROM video_files WHERE movie_id=? AND kind='main'", m.id)) fail(422, 'Видео файлгүй киног нийтлэх боломжгүй');
    run("UPDATE movies SET status='published', published_at=?, reject_reason=NULL WHERE id=?", now(), m.id);
    if (m.uploader_id) notify(m.uploader_id, 'Таны кино нийтлэгдлээ', m.title, `/movie/${m.slug}`, 'upload');
  } else {
    const reason = str(ctx.body.reason, { name: 'Татгалзсан шалтгаан', required: true, min: 5, max: 1000 });
    run("UPDATE movies SET status='rejected', reject_reason=? WHERE id=?", reason, m.id);
    if (m.uploader_id) notify(m.uploader_id, 'Таны кино татгалзагдлаа', `${m.title}: ${reason}`, '/profile', 'upload');
  }
  audit(ctx, `movie.${action}`, m.id, { reason: ctx.body.reason });
});
route('GET', '/api/admin/approvals', (ctx) => {
  need(ctx, 'uploads.review');
  const status = oneOf(ctx.query.status || 'pending', ['pending', 'published', 'rejected', 'draft'], 'Төлөв');
  return all(`${MOVIE_SELECT} WHERE m.status=? AND m.uploader_id IS NOT NULL ORDER BY m.created_at DESC LIMIT 100`, status).map((m) => ({
    ...card(m), description: m.description, reject_reason: m.reject_reason, rights_confirmed: !!m.rights_confirmed, license: m.license,
    uploader: one('SELECT id,name,email,username FROM users WHERE id=?', m.uploader_id),
    videos: all('SELECT id,kind,size,height,hls_status,error FROM video_files WHERE movie_id=?', m.id),
  }));
});
route('POST', '/api/admin/videos/:id/reprocess', (ctx) => {
  need(ctx, 'movies.manage');
  const v = one("SELECT id FROM video_files WHERE id=? AND source='local'", int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  run("UPDATE video_files SET hls_status='none', error=NULL WHERE id=?", v.id);
  queueProcessing(v.id);
});

// ---------- users ----------
route('GET', '/api/admin/users', (ctx) => {
  need(ctx, 'users.manage');
  const q = ctx.query, w = ['1=1'], p = [];
  if (q.q) { w.push('(ulower(u.name) LIKE ? OR u.email LIKE ? OR u.username LIKE ?)'); p.push(`%${q.q.toLowerCase()}%`, `%${q.q}%`, `%${q.q}%`); }
  if (q.role) { w.push('r.slug=?'); p.push(q.role); }
  if (q.status) { w.push('u.status=?'); p.push(q.status); }
  const pg = int(q.page, { min: 1, def: 1 });
  const total = one(`SELECT count(*) n FROM users u JOIN roles r ON r.id=u.role_id WHERE ${w.join(' AND ')}`, ...p).n;
  const items = all(`SELECT u.id,u.name,u.username,u.email,u.status,u.can_upload,u.comment_banned,u.created_at,u.last_seen_at,r.slug role,
    (SELECT max(expires_at) FROM user_subscriptions s WHERE s.user_id=u.id AND s.status='active') premium_until
    FROM users u JOIN roles r ON r.id=u.role_id WHERE ${w.join(' AND ')} ORDER BY u.created_at DESC LIMIT 30 OFFSET ?`, ...p, (pg - 1) * 30);
  return { items, total, page: pg, pages: Math.max(1, Math.ceil(total / 30)), roles: all('SELECT slug,name FROM roles ORDER BY rank DESC') };
});
route('PUT', '/api/admin/users/:id', (ctx) => {
  const a = need(ctx, 'users.manage');
  const u = one('SELECT u.*, r.slug role, r.rank FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  const myRank = one('SELECT rank FROM roles WHERE slug=?', a.role).rank;
  if (u.id === a.id && (ctx.body.status === 'suspended' || (ctx.body.role && ctx.body.role !== a.role))) fail(409, 'Өөрийн эрх/төлөвийг өөрчлөх боломжгүй');
  if (u.rank >= myRank && a.role !== 'super_admin') fail(403, 'Өөртэй ижил буюу дээд эрхтэй хэрэглэгчийг өөрчлөх боломжгүй');
  const changes = {};
  if (ctx.body.role !== undefined) {
    const r = one('SELECT id, rank, slug FROM roles WHERE slug=?', ctx.body.role) || fail(422, 'Role буруу');
    if (r.rank >= myRank && a.role !== 'super_admin') fail(403, 'Ийм эрх олгох боломжгүй');
    changes.role_id = r.id;
  }
  if (ctx.body.status !== undefined) changes.status = oneOf(ctx.body.status, ['active', 'suspended'], 'Төлөв');
  if (ctx.body.can_upload !== undefined) changes.can_upload = ctx.body.can_upload ? 1 : 0;
  if (ctx.body.comment_banned !== undefined) changes.comment_banned = ctx.body.comment_banned ? 1 : 0;
  if (!Object.keys(changes).length) fail(422, 'Өөрчлөлт алга');
  run(`UPDATE users SET ${Object.keys(changes).map((k) => `${k}=?`).join(',')} WHERE id=?`, ...Object.values(changes), u.id);
  if (changes.status === 'suspended') run('DELETE FROM sessions WHERE user_id=?', u.id);
  audit(ctx, 'user.update', u.id, changes);
});
route('GET', '/api/admin/users/:id/activity', (ctx) => {
  need(ctx, 'users.manage');
  const id = int(ctx.params.id);
  return {
    audit: all('SELECT action,target,ip,created_at FROM audit_logs WHERE user_id=? ORDER BY id DESC LIMIT 30', id),
    watched: all('SELECT m.title, wp.updated_at FROM watch_progress wp JOIN movies m ON m.id=wp.movie_id WHERE wp.user_id=? ORDER BY wp.updated_at DESC LIMIT 20', id),
    comments: all('SELECT c.body, c.hidden, c.created_at, m.title FROM comments c JOIN movies m ON m.id=c.movie_id WHERE c.user_id=? ORDER BY c.id DESC LIMIT 20', id),
    payments: all('SELECT order_number, amount, payment_method, status, created_at FROM payment_transactions WHERE user_id=? ORDER BY id DESC LIMIT 20', id),
    uploads: all('SELECT title, status, created_at FROM movies WHERE uploader_id=? ORDER BY id DESC LIMIT 20', id),
  };
});

// ---------- genres ----------
function genreFields(ctx) {
  const b = ctx.body;
  const f = { name: str(b.name, { name: 'Нэр', required: true, max: 60 }), name_en: str(b.name_en, { max: 60 }), hue: int(b.hue, { min: 0, max: 360, def: 260 }), sort: int(b.sort, { def: 0 }) };
  if (b.image_upload) f.image = attachUpload(ctx.user, b.image_upload, 'image');
  return f;
}
route('POST', '/api/admin/genres', (ctx) => {
  need(ctx, 'genres.manage');
  const f = genreFields(ctx);
  const slug = str(ctx.body.slug, { name: 'Slug', required: true, max: 40 }).toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slug)) fail(422, 'Slug зөвхөн латин жижиг үсэг, тоо, - агуулна');
  if (one('SELECT 1 FROM genres WHERE slug=?', slug)) fail(409, 'Ийм slug байна');
  const id = run(`INSERT INTO genres(slug,${Object.keys(f).join(',')}) VALUES (?,${Object.keys(f).map(() => '?').join(',')})`, slug, ...Object.values(f)).lastInsertRowid;
  audit(ctx, 'genre.create', id);
  return { id };
});
route('PUT', '/api/admin/genres/:id', (ctx) => {
  need(ctx, 'genres.manage');
  const f = genreFields(ctx);
  run(`UPDATE genres SET ${Object.keys(f).map((k) => `${k}=?`).join(',')} WHERE id=?`, ...Object.values(f), int(ctx.params.id));
  audit(ctx, 'genre.update', ctx.params.id);
});
route('DELETE', '/api/admin/genres/:id', (ctx) => {
  need(ctx, 'genres.manage');
  run('DELETE FROM genres WHERE id=?', int(ctx.params.id));
  audit(ctx, 'genre.delete', ctx.params.id);
});

// ---------- comments ----------
route('GET', '/api/admin/comments', (ctx) => {
  need(ctx, 'comments.manage');
  const f = ctx.query.filter || 'reported';
  const where = f === 'reported' ? "EXISTS (SELECT 1 FROM comment_reports r WHERE r.comment_id=c.id AND r.status='open')" : f === 'hidden' ? 'c.hidden=1' : '1=1';
  return all(`SELECT c.*, u.name, u.username, u.id uid, u.comment_banned, m.title, m.slug,
    (SELECT count(*) FROM comment_reports r WHERE r.comment_id=c.id AND r.status='open') reports,
    (SELECT group_concat(reason, ' | ') FROM comment_reports r WHERE r.comment_id=c.id AND r.status='open') reasons
    FROM comments c JOIN users u ON u.id=c.user_id JOIN movies m ON m.id=c.movie_id WHERE ${where} ORDER BY c.created_at DESC LIMIT 200`);
});
route('POST', '/api/admin/comments/:id', (ctx) => {
  need(ctx, 'comments.manage');
  const c = one('SELECT * FROM comments WHERE id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  const action = oneOf(ctx.body.action, ['hide', 'unhide', 'delete', 'dismiss', 'ban_user', 'unban_user'], 'Үйлдэл');
  if (action === 'hide') run('UPDATE comments SET hidden=1 WHERE id=?', c.id);
  if (action === 'unhide') run('UPDATE comments SET hidden=0 WHERE id=?', c.id);
  if (action === 'delete') run('DELETE FROM comments WHERE id=?', c.id);
  if (action === 'ban_user') run('UPDATE users SET comment_banned=1 WHERE id=?', c.user_id);
  if (action === 'unban_user') run('UPDATE users SET comment_banned=0 WHERE id=?', c.user_id);
  if (action !== 'delete') run("UPDATE comment_reports SET status='closed' WHERE comment_id=?", c.id);
  audit(ctx, `comment.${action}`, c.id);
});

// ---------- copyright reports & audit ----------
route('GET', '/api/admin/reports', (ctx) => {
  need(ctx, 'reports.manage');
  return all('SELECT r.*, m.title, m.slug, m.status movie_status FROM copyright_reports r LEFT JOIN movies m ON m.id=r.movie_id ORDER BY r.created_at DESC LIMIT 200');
});
route('POST', '/api/admin/reports/:id', (ctx) => {
  need(ctx, 'reports.manage');
  const r = one('SELECT * FROM copyright_reports WHERE id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  const action = oneOf(ctx.body.action, ['hide_movie', 'delete_movie', 'resolve', 'reject'], 'Үйлдэл');
  if (action === 'hide_movie' && r.movie_id) run("UPDATE movies SET status='unpublished' WHERE id=?", r.movie_id);
  if (action === 'delete_movie' && r.movie_id) { need(ctx, 'movies.manage'); run('DELETE FROM movies WHERE id=?', r.movie_id); }
  run('UPDATE copyright_reports SET status=? WHERE id=?', action === 'reject' ? 'rejected' : action === 'hide_movie' ? 'content_hidden' : 'resolved', r.id);
  audit(ctx, `copyright.${action}`, r.id);
});
route('GET', '/api/admin/audit', (ctx) => {
  need(ctx, 'settings.manage');
  return all('SELECT a.*, u.name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 300');
});

// ---------- settings, plans, payment methods ----------
route('GET', '/api/admin/settings', (ctx) => {
  need(ctx, 'settings.manage');
  const s = allSettings();
  return {
    settings: { ...s, logo_url: img(s.logo), favicon_url: img(s.favicon) },
    plans: all('SELECT * FROM subscription_plans').map((p) => ({ ...p, features: JSON.parse(p.features) })),
    payment_methods: all('SELECT * FROM payment_methods'),
    movies: all("SELECT id, title FROM movies WHERE status='published' ORDER BY title"),
    // Secrets live only in environment variables; the admin sees whether they are set, never their values.
    env: { ANTHROPIC_API_KEY: config.ai.enabled, QPAY: config.qpay.configured, QPAY_BASE_URL: config.qpay.baseUrl, STRIPE_SECRET_KEY: config.stripe.configured, STRIPE_WEBHOOK_SECRET: Boolean(config.stripe.webhookSecret), RESEND_API_KEY: Boolean(config.mail.resendKey), PUBLIC_URL: config.publicUrl },
  };
});
route('PUT', '/api/admin/settings', (ctx) => {
  need(ctx, 'settings.manage');
  const b = ctx.body, s = allSettings(), out = {};
  if (b.site_name !== undefined) out.site_name = str(b.site_name, { name: 'Сайтын нэр', required: true, max: 40 });
  if (b.tagline !== undefined) out.tagline = str(b.tagline, { max: 120 });
  if (b.system_notice !== undefined) out.system_notice = str(b.system_notice, { max: 300 });
  if (b.accent !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(b.accent)) fail(422, 'Өнгө #RRGGBB хэлбэртэй'); out.accent = b.accent; }
  if (b.hero_ids !== undefined) out.hero_ids = (Array.isArray(b.hero_ids) ? b.hero_ids : []).map((x) => int(x)).slice(0, 6);
  if (b.home_sections !== undefined) out.home_sections = Object.fromEntries(Object.keys(s.home_sections).map((k) => [k, Boolean(b.home_sections[k])]));
  if (b.ai_enabled !== undefined) out.ai_enabled = Boolean(b.ai_enabled);
  if (b.default_lang !== undefined) out.default_lang = oneOf(b.default_lang, ['mn', 'en'], 'Хэл');
  if (b.upload_max_mb !== undefined) out.upload_max_mb = int(b.upload_max_mb, { min: 10, max: 100000, name: 'Upload хязгаар' });
  if (b.image_max_mb !== undefined) out.image_max_mb = int(b.image_max_mb, { min: 1, max: 50, name: 'Зургийн хязгаар' });
  if (b.allowed_video_ext !== undefined) out.allowed_video_ext = (Array.isArray(b.allowed_video_ext) ? b.allowed_video_ext : []).filter((e) => ['mp4', 'webm', 'mov', 'mkv', 'm4v'].includes(e));
  if (b.creators_can_upload !== undefined) out.creators_can_upload = Boolean(b.creators_can_upload);
  if (b.bank !== undefined) out.bank = { bank_name: str(b.bank.bank_name, { max: 80 }), holder: str(b.bank.holder, { max: 120 }), account: str(b.bank.account, { max: 40 }), iban: str(b.bank.iban, { max: 40 }), note: str(b.bank.note, { max: 300 }) };
  if (b.order_ttl_min !== undefined) out.order_ttl_min = int(b.order_ttl_min, { min: 5, max: 1440 });
  if (b.bank_ttl_hours !== undefined) out.bank_ttl_hours = int(b.bank_ttl_hours, { min: 1, max: 720 });
  if (b.notify_before_days !== undefined) out.notify_before_days = (Array.isArray(b.notify_before_days) ? b.notify_before_days : []).map((x) => int(x, { min: 1, max: 30 })).slice(0, 5);
  if (b.logo_upload) out.logo = attachUpload(ctx.user, b.logo_upload, 'image');
  if (b.favicon_upload) out.favicon = attachUpload(ctx.user, b.favicon_upload, 'image');
  if (b.remove_logo) out.logo = '';
  tx(() => { for (const [k, v] of Object.entries(out)) setSetting(k, v); });
  audit(ctx, 'settings.update', null, Object.keys(out));
});
route('PUT', '/api/admin/plans/:id', (ctx) => {
  need(ctx, 'payments.manage');
  const b = ctx.body;
  run('UPDATE subscription_plans SET name=?, price=?, duration_days=?, features=?, is_active=? WHERE id=?', str(b.name, { required: true, max: 80, name: 'Нэр' }),
    int(b.price, { min: 100, max: 10000000, name: 'Үнэ' }), int(b.duration_days, { min: 1, max: 366, name: 'Хугацаа' }),
    JSON.stringify((Array.isArray(b.features) ? b.features : []).map((f) => str(f, { max: 120 })).filter(Boolean).slice(0, 12)), b.is_active === false ? 0 : 1, int(ctx.params.id));
  audit(ctx, 'plan.update', ctx.params.id, { price: b.price, duration_days: b.duration_days });
});
route('PUT', '/api/admin/payment-methods/:code', (ctx) => {
  need(ctx, 'payments.manage');
  run('UPDATE payment_methods SET is_enabled=? WHERE code=?', ctx.body.is_enabled ? 1 : 0, ctx.params.code);
  audit(ctx, 'payment_method.toggle', ctx.params.code, { enabled: !!ctx.body.is_enabled });
});
