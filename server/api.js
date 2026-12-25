import { route } from './router.js';
import { config } from './config.js';
import { db, one, all, run, now, tx, getSetting, allSettings, hashPassword, verifyPassword } from './db.js';
import {
  fail, str, int, oneOf, isEmail, slugify, need, can, permsOf, createSession, clearCookie, rateLimit, audit, notify, notifyAdmins, sendMail,
  sha256, rand, card, MOVIE_SELECT, PUBLISHED, img, subscriptionState, hasPremium, isLocked,
} from './lib.js';
import { attachUpload, queueProcessing } from './media.js';
import { recommendFor } from './ai.js';

const STAFF = (u) => can(u, 'movies.manage') || can(u, 'uploads.review');
const likeEsc = (s) => `%${String(s).toLowerCase().replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const page = (q) => int(q.page, { min: 1, max: 10000, def: 1 });

export function userPublic(u) {
  return { id: u.id, name: u.name, username: u.username, avatar: img(u.avatar), bio: u.bio, role: u.role, created_at: u.created_at };
}
function me(u) {
  return {
    ...userPublic(u), email: u.email, can_upload: can(u, 'upload'), perms: permsOf(u), subscription: subscriptionState(u), premium: hasPremium(u),
    history_public: !!u.history_public, lists_public: !!u.lists_public, profile_public: !!u.profile_public, fav_genres: JSON.parse(u.fav_genres || '[]'),
  };
}

// ================= public config =================
route('GET', '/api/config', () => {
  const s = allSettings();
  const plan = one('SELECT id,name,price,currency,duration_days,features FROM subscription_plans WHERE is_active=1 ORDER BY id LIMIT 1');
  const methods = Object.fromEntries(all('SELECT code,is_enabled FROM payment_methods').map((m) => [m.code, !!m.is_enabled]));
  return {
    site_name: s.site_name, tagline: s.tagline, notice: s.system_notice, sections: s.home_sections, languages: s.languages, default_lang: s.default_lang,
    logo: img(s.logo), favicon: img(s.favicon), accent: s.accent,
    ai: { available: config.ai.enabled && s.ai_enabled },
    plan: plan && { ...plan, features: JSON.parse(plan.features) },
    payments: {
      qpay: { enabled: methods.qpay, configured: config.qpay.configured },
      card: { enabled: methods.card, configured: config.stripe.configured },
      bank: { enabled: methods.bank, configured: Boolean(s.bank?.account && s.bank?.bank_name) },
    },
    upload: { max_mb: s.upload_max_mb, image_max_mb: s.image_max_mb, video_ext: s.allowed_video_ext },
  };
});

// ================= auth =================
route('GET', '/api/me', (ctx) => {
  if (!ctx.user) return { user: null, csrf: 'anon' };
  run('UPDATE users SET last_seen_at=? WHERE id=?', now(), ctx.user.id);
  const unread = one('SELECT count(*) n FROM notifications WHERE user_id=? AND read_at IS NULL', ctx.user.id).n;
  return { user: me(ctx.user), csrf: ctx.user.csrf, unread };
});

route('POST', '/api/auth/register', (ctx) => {
  rateLimit(`reg:${ctx.ip}`, 10, 3600000);
  const b = ctx.body;
  const name = str(b.name, { name: 'Нэр', required: true, min: 2, max: 60 });
  const email = str(b.email, { name: 'И-мэйл', required: true, max: 120 }).toLowerCase();
  if (!isEmail(email)) fail(422, 'И-мэйл хаяг буруу байна');
  const pw = str(b.password, { name: 'Нууц үг', required: true, min: 8, max: 200 });
  if (!/[A-Za-zА-Яа-яӨөҮү]/.test(pw) || !/\d/.test(pw)) fail(422, 'Нууц үг үсэг болон тоо агуулсан байх ёстой');
  if (pw !== b.password2) fail(422, 'Нууц үг таарахгүй байна');
  if (b.terms !== true) fail(422, 'Үйлчилгээний нөхцөлийг зөвшөөрнө үү');
  if (one('SELECT 1 FROM users WHERE email=?', email)) fail(409, 'Энэ и-мэйлээр бүртгэл үүссэн байна');
  let base = email.split('@')[0].replace(/[^a-z0-9_]/gi, '').toLowerCase().slice(0, 20) || 'user', username = base, i = 1;
  while (one('SELECT 1 FROM users WHERE username=?', username)) username = `${base}${++i}`;
  const role = one("SELECT id FROM roles WHERE slug='user'").id;
  const id = run('INSERT INTO users(name,username,email,password_hash,role_id,created_at) VALUES (?,?,?,?,?,?)', name, username, email, hashPassword(pw), role, now()).lastInsertRowid;
  const s = createSession(id, true);
  ctx.res.setHeader('Set-Cookie', s.cookie);
  notify(id, 'OD CINEMA-д тавтай морил!', 'Дуртай киногоо хайж, жагсаалтдаа нэмээрэй.', '/movies', 'welcome');
  audit({ ...ctx, user: { id } }, 'user.register', id);
  return { ok: true };
});

route('POST', '/api/auth/login', (ctx) => {
  const email = str(ctx.body.email, { name: 'И-мэйл', required: true, max: 120 }).toLowerCase();
  rateLimit(`login:${ctx.ip}`, 20, 900000);
  rateLimit(`login:${email}`, 8, 900000);
  const u = one('SELECT * FROM users WHERE email=?', email);
  if (!u || !verifyPassword(String(ctx.body.password || ''), u.password_hash)) fail(401, 'И-мэйл эсвэл нууц үг буруу байна');
  if (u.status === 'suspended') fail(403, 'Таны бүртгэл түр хаагдсан байна. Админтай холбогдоно уу.');
  const s = createSession(u.id, ctx.body.remember === true);
  ctx.res.setHeader('Set-Cookie', s.cookie);
  audit({ ...ctx, user: u }, 'user.login', u.id);
  return { ok: true };
});

route('POST', '/api/auth/logout', (ctx) => {
  if (ctx.user) run('DELETE FROM sessions WHERE id=?', ctx.user.sid);
  ctx.res.setHeader('Set-Cookie', clearCookie);
  return { ok: true };
});

route('POST', '/api/auth/forgot', async (ctx) => {
  rateLimit(`forgot:${ctx.ip}`, 5, 3600000);
  const email = str(ctx.body.email, { name: 'И-мэйл', required: true, max: 120 }).toLowerCase();
  const u = one('SELECT id,email FROM users WHERE email=?', email);
  let sent = false;
  if (u) {
    const token = rand(32);
    run('INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES (?,?,?)', sha256(token), u.id, new Date(Date.now() + 3600000).toISOString());
    sent = await sendMail(u.email, 'OD CINEMA — нууц үг сэргээх', `Нууц үгээ сэргээх холбоос (1 цаг хүчинтэй):\n${config.publicUrl}/reset?token=${token}`);
  }
  // Same answer whether or not the account exists (no account enumeration).
  return { ok: true, mail_configured: Boolean(config.mail.resendKey), message: 'Хэрэв энэ и-мэйлээр бүртгэл байгаа бол сэргээх холбоос илгээгдлээ.' + (config.mail.resendKey || sent ? '' : ' (Имэйл үйлчилгээ тохируулаагүй тул холбоосыг серверийн log-д бичлээ.)') };
});

route('POST', '/api/auth/reset', (ctx) => {
  const token = str(ctx.body.token, { required: true, name: 'Token' });
  const pw = str(ctx.body.password, { name: 'Нууц үг', required: true, min: 8, max: 200 });
  const r = one('SELECT * FROM password_resets WHERE token_hash=?', sha256(token));
  if (!r || r.expires_at < now()) fail(400, 'Холбоосын хугацаа дууссан эсвэл буруу байна');
  tx(() => {
    run('UPDATE users SET password_hash=? WHERE id=?', hashPassword(pw), r.user_id);
    run('DELETE FROM password_resets WHERE user_id=?', r.user_id);
    run('DELETE FROM sessions WHERE user_id=?', r.user_id);
  });
  return { ok: true };
});

// ================= catalog =================
const listMovies = (where, params, order, limit) => all(`${MOVIE_SELECT} WHERE ${where} ORDER BY ${order} LIMIT ${limit}`, ...params).map(card);
const trendingSql = `(SELECT count(*) FROM views_log v WHERE v.movie_id=m.id AND v.created_at>?) DESC, m.views DESC, m.published_at DESC`;
const since = (days) => new Date(Date.now() - days * 86400000).toISOString();

export function continueWatching(userId, limit = 20) {
  return all(`SELECT wp.movie_id, wp.episode_id, wp.position, wp.duration, wp.updated_at FROM watch_progress wp JOIN movies m ON m.id=wp.movie_id
    WHERE wp.user_id=? AND wp.completed=0 AND wp.position>5 AND ${PUBLISHED} ORDER BY wp.updated_at DESC LIMIT ?`, userId, limit)
    .map((p) => ({ ...card(one(`${MOVIE_SELECT} WHERE m.id=?`, p.movie_id)), progress: { position: p.position, duration: p.duration, episode_id: p.episode_id, updated_at: p.updated_at } }));
}

route('GET', '/api/home', async (ctx) => {
  const heroIds = (getSetting('hero_ids') || []).map(Number).filter(Boolean);
  let hero = heroIds.map((id) => one(`${MOVIE_SELECT} WHERE m.id=? AND ${PUBLISHED}`, id)).filter(Boolean).map(card);
  if (!hero.length) hero = listMovies(PUBLISHED, [], 'm.published_at DESC', 4);
  return {
    hero,
    continue: ctx.user ? continueWatching(ctx.user.id, 12) : [],
    trending: listMovies(PUBLISHED, [since(14)], trendingSql, 16),
    new: listMovies(PUBLISHED, [], 'm.published_at DESC', 16),
    mongolian: listMovies(`${PUBLISHED} AND m.is_mongolian=1`, [], 'm.published_at DESC', 16),
    ai: listMovies(`${PUBLISHED} AND m.is_ai=1`, [], 'm.published_at DESC', 16),
    premium: listMovies(`${PUBLISHED} AND m.is_premium=1`, [], 'm.published_at DESC', 16),
    foryou: await recommendFor(ctx.user),
    genres: all('SELECT g.*, (SELECT count(*) FROM movie_genres mg JOIN movies m ON m.id=mg.movie_id WHERE mg.genre_id=g.id AND m.status=\'published\') n FROM genres g ORDER BY sort, id')
      .map((g) => ({ slug: g.slug, name: g.name, name_en: g.name_en, count: g.n, image: img(g.image) || `/art/genre/${g.slug}.svg` })),
  };
});

route('GET', '/api/genres', () => all('SELECT g.*, (SELECT count(*) FROM movie_genres mg JOIN movies m ON m.id=mg.movie_id WHERE mg.genre_id=g.id AND m.status=\'published\') n FROM genres g ORDER BY sort, id')
  .map((g) => ({ id: g.id, slug: g.slug, name: g.name, name_en: g.name_en, hue: g.hue, count: g.n, image: img(g.image) || `/art/genre/${g.slug}.svg` })));

export function searchMovies(q, { limit = 24, offset = 0, extraWhere = [], extraParams = [], order, orderParams = [] } = {}) {
  const where = [PUBLISHED, ...extraWhere], params = [...extraParams];
  if (q) {
    const terms = String(q).trim().split(/\s+/).slice(0, 6);
    for (const t of terms) {
      const l = likeEsc(t);
      where.push(`(ulower(m.title) LIKE ? ESCAPE '\\' OR ulower(m.title_mn) LIKE ? ESCAPE '\\' OR ulower(m.title_en) LIKE ? ESCAPE '\\' OR ulower(m.keywords) LIKE ? ESCAPE '\\'
        OR ulower(m.summary) LIKE ? ESCAPE '\\' OR ulower(m.country) LIKE ? ESCAPE '\\' OR CAST(m.year AS TEXT)=?
        OR EXISTS (SELECT 1 FROM movie_cast mc JOIN people p ON p.id=mc.person_id WHERE mc.movie_id=m.id AND ulower(p.name) LIKE ? ESCAPE '\\')
        OR EXISTS (SELECT 1 FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id WHERE mg.movie_id=m.id AND (ulower(g.name) LIKE ? ESCAPE '\\' OR ulower(g.name_en) LIKE ? ESCAPE '\\')))`);
      params.push(l, l, l, l, l, l, t, l, l, l);
    }
  }
  const w = where.join(' AND ');
  const total = one(`SELECT count(*) n FROM movies m WHERE ${w}`, ...params).n;
  const items = all(`${MOVIE_SELECT} WHERE ${w} ORDER BY ${order || 'm.published_at DESC'} LIMIT ? OFFSET ?`, ...params, ...orderParams, limit, offset).map(card);
  return { total, items };
}

route('GET', '/api/movies', (ctx) => {
  const q = ctx.query, w = [], p = [];
  if (q.genre) { w.push('EXISTS (SELECT 1 FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id WHERE mg.movie_id=m.id AND g.slug=?)'); p.push(q.genre); }
  if (q.year_from) { w.push('m.year>=?'); p.push(int(q.year_from, { name: 'Он' })); }
  if (q.year_to) { w.push('m.year<=?'); p.push(int(q.year_to, { name: 'Он' })); }
  if (q.country) { w.push('m.country=?'); p.push(String(q.country)); }
  if (q.rating_min) { w.push('(SELECT avg(score) FROM ratings r WHERE r.movie_id=m.id)>=?'); p.push(Number(q.rating_min)); }
  if (q.dur_max) { w.push('m.duration_min<=?'); p.push(int(q.dur_max)); }
  if (q.dur_min) { w.push('m.duration_min>=?'); p.push(int(q.dur_min)); }
  if (q.origin === 'mn') w.push('m.is_mongolian=1'); else if (q.origin === 'foreign') w.push('m.is_mongolian=0');
  if (q.mncat) { w.push('m.mn_category=?'); p.push(String(q.mncat)); }
  if (q.kind) { w.push('m.kind=?'); p.push(oneOf(q.kind, ['movie', 'series', 'short'], 'Төрөл')); }
  if (q.ai === '1') w.push('m.is_ai=1'); else if (q.ai === '0') w.push('m.is_ai=0');
  if (q.premium === '1') w.push('m.is_premium=1'); else if (q.premium === '0') w.push('m.is_premium=0');
  if (q.new === '1') { w.push('m.published_at>?'); p.push(since(30)); }
  const order = { new: 'm.published_at DESC', old: 'm.year ASC, m.published_at ASC', views: 'm.views DESC', rating: '(SELECT avg(score) FROM ratings r WHERE r.movie_id=m.id) DESC NULLS LAST, m.views DESC', az: 'm.title COLLATE NOCASE ASC', trending: trendingSql }[q.sort || 'new'];
  if (!order) fail(422, 'Эрэмбэ буруу');
  const limit = int(q.limit, { min: 1, max: 60, def: 24 }), pg = page(q);
  const res = searchMovies(q.q, { limit, offset: (pg - 1) * limit, extraWhere: w, extraParams: p, order, orderParams: q.sort === 'trending' ? [since(14)] : [] });
  if (ctx.user && q.q && String(q.q).length >= 2 && pg === 1) run('INSERT INTO search_history(user_id,q,created_at) VALUES (?,?,?)', ctx.user.id, String(q.q).slice(0, 200), now());
  return { ...res, page: pg, pages: Math.max(1, Math.ceil(res.total / limit)) };
});

route('GET', '/api/suggest', (ctx) => {
  const q = String(ctx.query.q || '').trim();
  if (q.length < 1) return { movies: [], people: [], genres: [] };
  const l = likeEsc(q);
  return {
    movies: all(`${MOVIE_SELECT} WHERE ${PUBLISHED} AND (ulower(m.title) LIKE ? ESCAPE '\\' OR ulower(m.title_en) LIKE ? ESCAPE '\\' OR ulower(m.title_mn) LIKE ? ESCAPE '\\') ORDER BY m.views DESC LIMIT 6`, l, l, l).map(card),
    people: all(`SELECT DISTINCT p.name FROM people p JOIN movie_cast mc ON mc.person_id=p.id JOIN movies m ON m.id=mc.movie_id WHERE ${PUBLISHED} AND ulower(p.name) LIKE ? ESCAPE '\\' LIMIT 4`, l).map((r) => r.name),
    genres: all("SELECT slug,name FROM genres WHERE ulower(name) LIKE ? ESCAPE '\\' OR ulower(name_en) LIKE ? ESCAPE '\\' LIMIT 4", l, l),
  };
});

export function loadMovieFor(ctx, key) {
  const m = one(`${MOVIE_SELECT} WHERE ${/^\d+$/.test(key) ? 'm.id=?' : 'm.slug=?'}`, /^\d+$/.test(key) ? Number(key) : key);
  if (!m) fail(404, 'Кино олдсонгүй');
  if (m.status !== 'published' && !(ctx.user && (m.uploader_id === ctx.user.id || STAFF(ctx.user)))) fail(404, 'Кино олдсонгүй');
  return m;
}

route('GET', '/api/movies/:slug', (ctx) => {
  const m = loadMovieFor(ctx, ctx.params.slug);
  const c = card(m);
  const people = all('SELECT p.id,p.name,p.bio,mc.role,mc.character FROM movie_cast mc JOIN people p ON p.id=mc.person_id WHERE mc.movie_id=? ORDER BY mc.role, mc.sort', m.id);
  let epIndex = 0;
  const seasons = all('SELECT * FROM seasons WHERE movie_id=? ORDER BY number', m.id).map((s) => ({
    ...s, episodes: all('SELECT e.*, (SELECT 1 FROM video_files v WHERE v.episode_id=e.id LIMIT 1) has_video FROM episodes e WHERE season_id=? ORDER BY number', s.id)
      .map((e) => ({ ...e, locked: isLocked(m, ctx.user, epIndex++), progress: ctx.user ? one('SELECT position,duration,completed FROM watch_progress WHERE user_id=? AND movie_id=? AND episode_id=?', ctx.user.id, m.id, e.id) : null })),
  }));
  const gids = all('SELECT genre_id FROM movie_genres WHERE movie_id=?', m.id).map((g) => g.genre_id);
  const similar = gids.length ? all(`${MOVIE_SELECT} WHERE ${PUBLISHED} AND m.id<>? AND EXISTS (SELECT 1 FROM movie_genres mg WHERE mg.movie_id=m.id AND mg.genre_id IN (${gids.map(() => '?').join(',')}))
    ORDER BY (SELECT count(*) FROM movie_genres mg WHERE mg.movie_id=m.id AND mg.genre_id IN (${gids.map(() => '?').join(',')})) DESC, m.views DESC LIMIT 12`, m.id, ...gids, ...gids).map(card) : [];
  const alsoLiked = all(`${MOVIE_SELECT} WHERE ${PUBLISHED} AND m.id<>? AND m.id IN (SELECT l2.movie_id FROM likes l1 JOIN likes l2 ON l2.user_id=l1.user_id WHERE l1.movie_id=? GROUP BY l2.movie_id ORDER BY count(*) DESC LIMIT 12)`, m.id, m.id).map(card);
  const trailer = one("SELECT source, location FROM video_files WHERE movie_id=? AND kind='trailer' ORDER BY id DESC LIMIT 1", m.id);
  const u = ctx.user;
  return {
    ...c, description: m.description, spoiler: m.spoiler, keywords: m.keywords, language: m.language, quality: m.quality, ai_tools: m.ai_tools, creator_name: m.creator_name,
    license: m.license, status: m.status, reject_reason: (u && (u.id === m.uploader_id || STAFF(u))) ? m.reject_reason : undefined, mn_category: m.mn_category,
    directors: people.filter((p) => p.role === 'director'), cast: people.filter((p) => p.role === 'actor'), seasons, similar, also_liked: alsoLiked,
    has_video: Boolean(one("SELECT 1 FROM video_files WHERE movie_id=? AND kind='main'", m.id)),
    trailer: trailer ? (trailer.source === 'external' ? trailer.location : `/api/trailer/${m.id}`) : (m.trailer_url || null),
    ai_summary: m.ai_summary ? JSON.parse(m.ai_summary) : null,
    uploader: m.uploader_id ? (one('SELECT username,name FROM users WHERE id=?', m.uploader_id) || null) : null,
    comments_count: one('SELECT count(*) n FROM comments WHERE movie_id=? AND hidden=0', m.id).n,
    me: u ? {
      liked: !!one('SELECT 1 FROM likes WHERE user_id=? AND movie_id=?', u.id, m.id),
      in_list: !!one("SELECT 1 FROM watchlist WHERE user_id=? AND movie_id=? AND list='later'", u.id, m.id),
      rating: one('SELECT score FROM ratings WHERE user_id=? AND movie_id=?', u.id, m.id)?.score || null,
      progress: one('SELECT position,duration,completed,episode_id FROM watch_progress WHERE user_id=? AND movie_id=? ORDER BY updated_at DESC LIMIT 1', u.id, m.id) || null,
      can_watch: !isLocked(m, u, 0), can_edit: u.id === m.uploader_id || can(u, 'movies.manage'),
    } : null,
    likes: one('SELECT count(*) n FROM likes WHERE movie_id=?', m.id).n,
  };
});

// ================= interactions =================
const pubMovie = (id) => one(`SELECT id,title,uploader_id FROM movies WHERE id=? AND status='published'`, int(id)) || fail(404, 'Кино олдсонгүй');

route('POST', '/api/movies/:id/like', (ctx) => {
  const u = need(ctx), m = pubMovie(ctx.params.id);
  const had = one('SELECT 1 FROM likes WHERE user_id=? AND movie_id=?', u.id, m.id);
  if (had) run('DELETE FROM likes WHERE user_id=? AND movie_id=?', u.id, m.id); else run('INSERT INTO likes VALUES (?,?,?)', u.id, m.id, now());
  return { liked: !had, likes: one('SELECT count(*) n FROM likes WHERE movie_id=?', m.id).n };
});
route('POST', '/api/movies/:id/watchlist', (ctx) => {
  const u = need(ctx), m = pubMovie(ctx.params.id);
  const had = one("SELECT 1 FROM watchlist WHERE user_id=? AND movie_id=? AND list='later'", u.id, m.id);
  if (had) run("DELETE FROM watchlist WHERE user_id=? AND movie_id=? AND list='later'", u.id, m.id); else run("INSERT INTO watchlist VALUES (?,?,'later',?)", u.id, m.id, now());
  return { in_list: !had };
});
route('POST', '/api/movies/:id/rate', (ctx) => {
  const u = need(ctx), m = pubMovie(ctx.params.id);
  if (ctx.body.score === null) run('DELETE FROM ratings WHERE user_id=? AND movie_id=?', u.id, m.id);
  else run('INSERT INTO ratings VALUES (?,?,?,?) ON CONFLICT(user_id,movie_id) DO UPDATE SET score=excluded.score, created_at=excluded.created_at', u.id, m.id, int(ctx.body.score, { min: 1, max: 10, name: 'Үнэлгээ' }), now());
  return one('SELECT round(avg(score),1) rating, count(*) rating_count FROM ratings WHERE movie_id=?', m.id);
});

route('GET', '/api/movies/:id/comments', (ctx) => {
  const staff = ctx.user && can(ctx.user, 'comments.manage');
  const rows = all(`SELECT c.*, u.name, u.username, u.avatar FROM comments c JOIN users u ON u.id=c.user_id WHERE c.movie_id=? ${staff ? '' : 'AND c.hidden=0'} ORDER BY c.created_at ASC LIMIT 500`, int(ctx.params.id));
  const map = new Map(rows.map((r) => [r.id, { id: r.id, body: r.body, spoiler: !!r.spoiler, hidden: !!r.hidden, created_at: r.created_at, parent_id: r.parent_id, user: { name: r.name, username: r.username, avatar: img(r.avatar) }, mine: ctx.user?.id === r.user_id, replies: [] }]));
  const roots = [];
  for (const c of map.values()) (c.parent_id && map.get(c.parent_id) ? map.get(c.parent_id).replies : roots).push(c);
  return roots.reverse();
});
route('POST', '/api/movies/:id/comments', (ctx) => {
  const u = need(ctx), m = pubMovie(ctx.params.id);
  if (u.comment_banned) fail(403, 'Танд сэтгэгдэл бичих эрх хязгаарлагдсан байна');
  rateLimit(`comment:${u.id}`, 8, 60000);
  const body = str(ctx.body.body, { name: 'Сэтгэгдэл', required: true, max: 2000 });
  let parent = null;
  if (ctx.body.parent_id) {
    parent = one('SELECT id,user_id FROM comments WHERE id=? AND movie_id=?', int(ctx.body.parent_id), m.id) || fail(404, 'Хариулах сэтгэгдэл олдсонгүй');
  }
  const id = run('INSERT INTO comments(movie_id,user_id,parent_id,body,spoiler,created_at) VALUES (?,?,?,?,?,?)', m.id, u.id, parent?.id ?? null, body, ctx.body.spoiler ? 1 : 0, now()).lastInsertRowid;
  if (parent && parent.user_id !== u.id) notify(parent.user_id, `${u.name} таны сэтгэгдэлд хариулав`, body.slice(0, 120), `/movie/${one('SELECT slug FROM movies WHERE id=?', m.id).slug}#comments`, 'reply');
  return { id };
});
route('DELETE', '/api/comments/:id', (ctx) => {
  const u = need(ctx), c = one('SELECT * FROM comments WHERE id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  if (c.user_id !== u.id && !can(u, 'comments.manage')) fail(403, 'Эрх байхгүй');
  run('DELETE FROM comments WHERE id=?', c.id);
  if (c.user_id !== u.id) audit(ctx, 'comment.delete', c.id);
});
route('POST', '/api/comments/:id/report', (ctx) => {
  const u = need(ctx);
  rateLimit(`report:${u.id}`, 20, 3600000);
  const c = one('SELECT id FROM comments WHERE id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  run('INSERT OR IGNORE INTO comment_reports(comment_id,user_id,reason,created_at) VALUES (?,?,?,?)', c.id, u.id, str(ctx.body.reason, { max: 300 }), now());
  return { ok: true };
});

// ================= my stuff =================
route('GET', '/api/my/list', (ctx) => {
  const u = need(ctx);
  const q = (sql, ...p) => all(sql, ...p).map((r) => card(one(`${MOVIE_SELECT} WHERE m.id=?`, r.movie_id)));
  return {
    later: q("SELECT movie_id FROM watchlist w JOIN movies m ON m.id=w.movie_id WHERE w.user_id=? AND w.list='later' AND m.status='published' ORDER BY w.added_at DESC", u.id),
    watching: continueWatching(u.id, 100),
    done: q("SELECT DISTINCT wp.movie_id FROM watch_progress wp JOIN movies m ON m.id=wp.movie_id WHERE wp.user_id=? AND wp.completed=1 AND m.status='published' ORDER BY wp.updated_at DESC", u.id),
    liked: q("SELECT l.movie_id FROM likes l JOIN movies m ON m.id=l.movie_id WHERE l.user_id=? AND m.status='published' ORDER BY l.created_at DESC", u.id),
    rated: all("SELECT r.movie_id, r.score FROM ratings r JOIN movies m ON m.id=r.movie_id WHERE r.user_id=? AND m.status='published' ORDER BY r.created_at DESC", u.id).map((r) => ({ ...card(one(`${MOVIE_SELECT} WHERE m.id=?`, r.movie_id)), my_score: r.score })),
  };
});
route('GET', '/api/my/history', (ctx) => {
  const u = need(ctx);
  return all("SELECT wp.* FROM watch_progress wp JOIN movies m ON m.id=wp.movie_id WHERE wp.user_id=? AND m.status='published' ORDER BY wp.updated_at DESC LIMIT 300", u.id)
    .map((p) => ({ ...card(one(`${MOVIE_SELECT} WHERE m.id=?`, p.movie_id)), progress: { position: p.position, duration: p.duration, completed: !!p.completed, episode_id: p.episode_id, updated_at: p.updated_at } }));
});
route('DELETE', '/api/my/history', (ctx) => { const u = need(ctx); run('DELETE FROM watch_progress WHERE user_id=?', u.id); run('DELETE FROM search_history WHERE user_id=?', u.id); run('DELETE FROM ai_recommendations WHERE user_id=?', u.id); });
route('DELETE', '/api/my/history/:movieId', (ctx) => { const u = need(ctx); run('DELETE FROM watch_progress WHERE user_id=? AND movie_id=?', u.id, int(ctx.params.movieId)); });

route('GET', '/api/notifications', (ctx) => {
  const u = need(ctx);
  return all('SELECT id,type,title,body,link,read_at,created_at FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100', u.id);
});
route('POST', '/api/notifications/read', (ctx) => {
  const u = need(ctx);
  if (ctx.body.id) run('UPDATE notifications SET read_at=? WHERE id=? AND user_id=?', now(), int(ctx.body.id), u.id);
  else run('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', now(), u.id);
});

route('GET', '/api/users/:username', (ctx) => {
  const u = one('SELECT u.*, r.slug role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.username=?', ctx.params.username) || fail(404, 'Хэрэглэгч олдсонгүй');
  const self = ctx.user?.id === u.id, staff = ctx.user && can(ctx.user, 'users.manage');
  if (!u.profile_public && !self && !staff) fail(403, 'Энэ профайл нууцлагдсан байна');
  const cards = (sql, ...p) => all(sql, ...p).map((r) => card(one(`${MOVIE_SELECT} WHERE m.id=?`, r.movie_id)));
  const showLists = self || staff || u.lists_public, showHist = self || staff || u.history_public;
  return {
    user: userPublic(u), self,
    stats: { watched: one('SELECT count(DISTINCT movie_id) n FROM watch_progress WHERE user_id=?', u.id).n, likes: one('SELECT count(*) n FROM likes WHERE user_id=?', u.id).n, ratings: one('SELECT count(*) n FROM ratings WHERE user_id=?', u.id).n, comments: one('SELECT count(*) n FROM comments WHERE user_id=? AND hidden=0', u.id).n },
    watched: showHist ? cards("SELECT DISTINCT wp.movie_id FROM watch_progress wp JOIN movies m ON m.id=wp.movie_id WHERE wp.user_id=? AND m.status='published' ORDER BY wp.updated_at DESC LIMIT 30", u.id) : null,
    liked: showLists ? cards("SELECT l.movie_id FROM likes l JOIN movies m ON m.id=l.movie_id WHERE l.user_id=? AND m.status='published' ORDER BY l.created_at DESC LIMIT 30", u.id) : null,
    list: showLists ? cards("SELECT w.movie_id FROM watchlist w JOIN movies m ON m.id=w.movie_id WHERE w.user_id=? AND m.status='published' ORDER BY w.added_at DESC LIMIT 30", u.id) : null,
    uploads: all(`${MOVIE_SELECT} WHERE m.uploader_id=? ${self || staff ? '' : `AND ${PUBLISHED}`} ORDER BY m.created_at DESC LIMIT 60`, u.id).map((m) => ({ ...card(m), reject_reason: self || staff ? m.reject_reason : undefined })),
    ratings: showLists ? all("SELECT r.score, r.created_at, m.slug, m.title FROM ratings r JOIN movies m ON m.id=r.movie_id WHERE r.user_id=? AND m.status='published' ORDER BY r.created_at DESC LIMIT 30", u.id) : null,
    comments: all("SELECT c.body, c.spoiler, c.created_at, m.slug, m.title FROM comments c JOIN movies m ON m.id=c.movie_id WHERE c.user_id=? AND c.hidden=0 AND m.status='published' ORDER BY c.created_at DESC LIMIT 20", u.id),
    payments: self ? all('SELECT order_number, amount, currency, payment_method, status, paid_at, created_at FROM payment_transactions WHERE user_id=? ORDER BY created_at DESC LIMIT 50', u.id) : null,
    subscription: self ? subscriptionState(ctx.user) : null,
  };
});

route('PUT', '/api/my/profile', (ctx) => {
  const u = need(ctx), b = ctx.body;
  const name = str(b.name, { name: 'Нэр', required: true, min: 2, max: 60 });
  const username = str(b.username, { name: 'Username', required: true, min: 3, max: 24 }).toLowerCase();
  if (!/^[a-z0-9_]+$/.test(username)) fail(422, 'Username зөвхөн латин үсэг, тоо, _ агуулна');
  if (one('SELECT 1 FROM users WHERE username=? AND id<>?', username, u.id)) fail(409, 'Энэ username бүртгэлтэй байна');
  const avatar = b.avatar_upload ? attachUpload(u, b.avatar_upload, 'image') : u.avatar;
  const favs = Array.isArray(b.fav_genres) ? b.fav_genres.filter((s) => one('SELECT 1 FROM genres WHERE slug=?', s)).slice(0, 15) : JSON.parse(u.fav_genres || '[]');
  run('UPDATE users SET name=?, username=?, bio=?, avatar=?, fav_genres=?, history_public=?, lists_public=?, profile_public=? WHERE id=?',
    name, username, str(b.bio, { max: 500 }), avatar, JSON.stringify(favs), b.history_public ? 1 : 0, b.lists_public ? 1 : 0, b.profile_public === false ? 0 : 1, u.id);
  run('DELETE FROM ai_recommendations WHERE user_id=?', u.id);
});
route('PUT', '/api/my/password', (ctx) => {
  const u = need(ctx);
  if (!verifyPassword(String(ctx.body.current || ''), u.password_hash)) fail(400, 'Одоогийн нууц үг буруу');
  const pw = str(ctx.body.password, { name: 'Шинэ нууц үг', required: true, min: 8, max: 200 });
  run('UPDATE users SET password_hash=? WHERE id=?', hashPassword(pw), u.id);
  run('DELETE FROM sessions WHERE user_id=? AND id<>?', u.id, u.sid);
  audit(ctx, 'user.password_change', u.id);
});

// ================= upload movie (create / edit) =================
const KINDS = ['movie', 'series', 'short'], AGES = ['0+', '6+', '12+', '16+', '18+'], MNCATS = ['feature', 'short', 'documentary', 'series', 'new', 'classic', 'ai'];
function movieFields(b, user, existing) {
  const f = {
    title: str(b.title, { name: 'Киноны нэр', required: true, max: 160 }), title_mn: str(b.title_mn, { max: 160 }), title_en: str(b.title_en, { max: 160 }),
    summary: str(b.summary, { name: 'Товч тайлбар', required: true, max: 400 }), description: str(b.description, { max: 8000 }), spoiler: str(b.spoiler, { max: 8000 }),
    keywords: str(b.keywords, { max: 500 }), year: int(b.year, { min: 1888, max: new Date().getFullYear() + 2, name: 'Он', def: null }), country: str(b.country, { max: 60 }),
    duration_min: int(b.duration_min, { min: 1, max: 1000, name: 'Үргэлжлэх хугацаа', def: null }), age_rating: oneOf(b.age_rating || '0+', AGES, 'Насны ангилал'),
    kind: oneOf(b.kind || 'movie', KINDS, 'Киноны төрөл'), language: str(b.language, { max: 30 }) || 'mn', quality: str(b.quality, { max: 20 }),
    is_mongolian: b.is_mongolian ? 1 : 0, is_ai: b.is_ai ? 1 : 0, ai_tools: str(b.ai_tools, { max: 300 }), creator_name: str(b.creator_name, { max: 100 }),
    mn_category: b.mn_category ? oneOf(b.mn_category, MNCATS, 'Монгол ангилал') : null, license: str(b.license, { max: 300 }),
    trailer_url: b.trailer_url ? str(b.trailer_url, { max: 500 }) : null,
  };
  if (f.trailer_url && !/^https:\/\//.test(f.trailer_url)) fail(422, 'Trailer холбоос https:// -ээр эхлэх ёстой');
  if (can(user, 'movies.manage')) { f.is_premium = b.is_premium ? 1 : 0; f.free_episodes = int(b.free_episodes, { min: 0, max: 500, name: 'Үнэгүй анги', def: 0 }); f.hue = int(b.hue, { min: 0, max: 360, def: existing?.hue ?? Math.floor(Math.random() * 360) }); f.scene = b.scene ? oneOf(b.scene, ['space', 'city', 'steppe', 'desert', 'mountains', 'forest', 'ocean', 'abstract'], 'Scene') : (existing?.scene || 'abstract'); }
  if (b.poster_upload) f.poster = attachUpload(user, b.poster_upload, 'image');
  if (b.backdrop_upload) f.backdrop = attachUpload(user, b.backdrop_upload, 'image');
  return f;
}
function saveRelations(movieId, b) {
  if (Array.isArray(b.genres)) {
    run('DELETE FROM movie_genres WHERE movie_id=?', movieId);
    for (const slug of b.genres.slice(0, 8)) { const g = one('SELECT id FROM genres WHERE slug=?', slug); if (g) run('INSERT OR IGNORE INTO movie_genres VALUES (?,?)', movieId, g.id); }
  }
  const people = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => String(s).trim()).filter(Boolean).slice(0, 40);
  if (b.directors !== undefined || b.cast !== undefined) {
    run('DELETE FROM movie_cast WHERE movie_id=?', movieId);
    const add = (name, role, i) => { const n = name.slice(0, 100); run('INSERT OR IGNORE INTO people(name) VALUES (?)', n); run('INSERT OR IGNORE INTO movie_cast(movie_id,person_id,role,sort) VALUES (?,?,?,?)', movieId, one('SELECT id FROM people WHERE name=?', n).id, role, i); };
    people(b.directors).forEach((n, i) => add(n, 'director', i));
    people(b.cast).forEach((n, i) => add(n, 'actor', i));
  }
}
export function addVideo(user, movieId, uploadId, kind = 'main', episodeId = null, height = null) {
  const file = attachUpload(user, uploadId, 'video');
  const meta = one('SELECT size FROM uploads WHERE id=?', uploadId);
  const id = run("INSERT INTO video_files(movie_id,episode_id,kind,source,location,mime,size,height,created_at) VALUES (?,?,?,'local',?,?,?,?,?)",
    movieId, episodeId, kind, file, 'video/' + (file.endsWith('.webm') ? 'webm' : 'mp4'), meta?.size ?? null, height, now()).lastInsertRowid;
  queueProcessing(id);
  return id;
}
export function addSubtitle(user, movieId, uploadId, lang, label, episodeId = null) {
  const file = attachUpload(user, uploadId, 'subtitle');
  return run('INSERT INTO subtitles(movie_id,episode_id,lang,label,path) VALUES (?,?,?,?,?)', movieId, episodeId, oneOf(lang, ['mn', 'en', 'other'], 'Хадмалын хэл'), str(label, { max: 40 }) || (lang === 'mn' ? 'Монгол' : 'English'), file).lastInsertRowid;
}

route('POST', '/api/movies', (ctx) => {
  const u = need(ctx, 'upload'), b = ctx.body;
  rateLimit(`newmovie:${u.id}`, 20, 3600000);
  if (b.rights_confirmed !== true) fail(422, 'Контентыг нийтлэх, түгээх эрхтэй гэдгээ баталгаажуулна уу');
  const f = movieFields(b, u);
  const status = b.submit ? 'pending' : 'draft';
  const id = tx(() => {
    const cols = Object.keys(f);
    const id = run(`INSERT INTO movies(${cols.join(',')},slug,status,uploader_id,rights_confirmed,created_at) VALUES (${cols.map(() => '?').join(',')},?,?,?,1,?)`,
      ...Object.values(f), slugify(f.title_en || f.title), status, u.id, now()).lastInsertRowid;
    saveRelations(id, b);
    if (b.video_upload) addVideo(u, id, b.video_upload, 'main', null, b.video_height ? int(b.video_height, { min: 144, max: 4320 }) : null);
    if (b.trailer_upload) addVideo(u, id, b.trailer_upload, 'trailer');
    for (const s of (Array.isArray(b.subtitles) ? b.subtitles : []).slice(0, 6)) addSubtitle(u, id, s.upload_id, s.lang, s.label);
    return id;
  });
  audit(ctx, 'movie.create', id, { status });
  if (status === 'pending') notifyAdmins('Шинэ кино шалгалт хүлээж байна', f.title, '/admin/approvals');
  return { id, slug: one('SELECT slug FROM movies WHERE id=?', id).slug, status };
});

route('PUT', '/api/movies/:id', (ctx) => {
  const u = need(ctx);
  const m = one('SELECT * FROM movies WHERE id=?', int(ctx.params.id)) || fail(404, 'Кино олдсонгүй');
  const admin = can(u, 'movies.manage');
  if (!admin && !(m.uploader_id === u.id && ['draft', 'rejected', 'pending'].includes(m.status))) fail(403, 'Энэ киног засах эрх байхгүй');
  const f = movieFields(ctx.body, u, m);
  tx(() => {
    run(`UPDATE movies SET ${Object.keys(f).map((k) => `${k}=?`).join(',')} WHERE id=?`, ...Object.values(f), m.id);
    saveRelations(m.id, ctx.body);
    if (ctx.body.video_upload) addVideo(u, m.id, ctx.body.video_upload, 'main', null, ctx.body.video_height ? int(ctx.body.video_height, { min: 144, max: 4320 }) : null);
    if (ctx.body.trailer_upload) addVideo(u, m.id, ctx.body.trailer_upload, 'trailer');
    if (!admin && m.status === 'rejected') run("UPDATE movies SET status='draft' WHERE id=?", m.id);
  });
  audit(ctx, 'movie.update', m.id);
  return { ok: true, slug: m.slug };
});
route('POST', '/api/movies/:id/submit', (ctx) => {
  const u = need(ctx, 'upload');
  const m = one('SELECT * FROM movies WHERE id=? AND uploader_id=?', int(ctx.params.id), u.id) || fail(404, 'Кино олдсонгүй');
  if (!['draft', 'rejected'].includes(m.status)) fail(409, 'Энэ төлөвөөс илгээх боломжгүй');
  if (!one("SELECT 1 FROM video_files WHERE movie_id=? AND kind='main'", m.id)) fail(422, 'Эхлээд видео файлаа байршуулна уу');
  run("UPDATE movies SET status='pending', reject_reason=NULL WHERE id=?", m.id);
  notifyAdmins('Шинэ кино шалгалт хүлээж байна', m.title, '/admin/approvals');
  return { status: 'pending' };
});
const ownerOrAdmin = (u, movieId) => {
  const m = one('SELECT * FROM movies WHERE id=?', int(movieId)) || fail(404, 'Кино олдсонгүй');
  if (!can(u, 'movies.manage') && !(m.uploader_id === u.id && m.status !== 'published')) fail(403, 'Эрх байхгүй');
  return m;
};
route('POST', '/api/movies/:id/videos', (ctx) => {
  const u = need(ctx, 'upload'), m = ownerOrAdmin(u, ctx.params.id), b = ctx.body;
  const ep = b.episode_id ? (one('SELECT e.id FROM episodes e JOIN seasons s ON s.id=e.season_id WHERE e.id=? AND s.movie_id=?', int(b.episode_id), m.id) || fail(404, 'Анги олдсонгүй')).id : null;
  const id = addVideo(u, m.id, b.upload_id, b.kind === 'trailer' ? 'trailer' : 'main', ep, b.height ? int(b.height, { min: 144, max: 4320 }) : null);
  audit(ctx, 'video.add', m.id, { video: id });
  return { id };
});
route('DELETE', '/api/videos/:id', (ctx) => {
  const u = need(ctx, 'upload');
  const v = one('SELECT * FROM video_files WHERE id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  ownerOrAdmin(u, v.movie_id);
  run('DELETE FROM video_files WHERE id=?', v.id);
  audit(ctx, 'video.delete', v.movie_id, { video: v.id });
});
route('POST', '/api/movies/:id/subtitles', (ctx) => {
  const u = need(ctx, 'upload'), m = ownerOrAdmin(u, ctx.params.id);
  return { id: addSubtitle(u, m.id, ctx.body.upload_id, ctx.body.lang, ctx.body.label, ctx.body.episode_id ? int(ctx.body.episode_id) : null) };
});
route('DELETE', '/api/subtitles/:id', (ctx) => {
  const u = need(ctx, 'upload');
  const s = one('SELECT * FROM subtitles WHERE id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  ownerOrAdmin(u, s.movie_id);
  run('DELETE FROM subtitles WHERE id=?', s.id);
});
route('GET', '/api/movies/:id/files', (ctx) => {
  const u = need(ctx, 'upload'), m = ownerOrAdmin(u, ctx.params.id);
  return {
    videos: all('SELECT id,episode_id,kind,source,location,size,height,hls_status,error,created_at FROM video_files WHERE movie_id=? ORDER BY id', m.id).map((v) => ({ ...v, location: v.source === 'external' ? v.location : '(хамгаалагдсан файл)' })),
    subtitles: all('SELECT id,episode_id,lang,label FROM subtitles WHERE movie_id=?', m.id),
    seasons: all('SELECT * FROM seasons WHERE movie_id=? ORDER BY number', m.id).map((s) => ({ ...s, episodes: all('SELECT * FROM episodes WHERE season_id=? ORDER BY number', s.id) })),
  };
});
route('POST', '/api/movies/:id/episodes', (ctx) => {
  const u = need(ctx, 'upload'), m = ownerOrAdmin(u, ctx.params.id), b = ctx.body;
  if (m.kind !== 'series') fail(422, 'Зөвхөн цуврал кинонд анги нэмнэ');
  const sn = int(b.season, { min: 1, max: 100, name: 'Улирал' }), en = int(b.number, { min: 1, max: 1000, name: 'Анги' });
  const id = tx(() => {
    run('INSERT OR IGNORE INTO seasons(movie_id,number,title) VALUES (?,?,?)', m.id, sn, `${sn}-р улирал`);
    const sid = one('SELECT id FROM seasons WHERE movie_id=? AND number=?', m.id, sn).id;
    if (one('SELECT 1 FROM episodes WHERE season_id=? AND number=?', sid, en)) fail(409, 'Ийм дугаартай анги байна');
    const eid = run('INSERT INTO episodes(season_id,number,title,duration_min) VALUES (?,?,?,?)', sid, en, str(b.title, { max: 120 }) || `${en}-р анги`, int(b.duration_min, { min: 1, max: 600, def: null })).lastInsertRowid;
    if (b.upload_id) addVideo(u, m.id, b.upload_id, 'main', eid);
    return eid;
  });
  return { id };
});
route('DELETE', '/api/episodes/:id', (ctx) => {
  const u = need(ctx, 'upload');
  const e = one('SELECT e.id, s.movie_id FROM episodes e JOIN seasons s ON s.id=e.season_id WHERE e.id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  ownerOrAdmin(u, e.movie_id);
  run('DELETE FROM episodes WHERE id=?', e.id);
});

// ================= copyright / takedown =================
route('POST', '/api/copyright', (ctx) => {
  rateLimit(`dmca:${ctx.ip}`, 5, 3600000);
  const b = ctx.body;
  const email = str(b.email, { name: 'И-мэйл', required: true, max: 120 });
  if (!isEmail(email)) fail(422, 'И-мэйл буруу');
  const movie = b.movie ? one('SELECT id FROM movies WHERE slug=? OR CAST(id AS TEXT)=?', String(b.movie), String(b.movie)) : null;
  run('INSERT INTO copyright_reports(movie_id,name,email,details,created_at) VALUES (?,?,?,?,?)', movie?.id ?? null, str(b.name, { name: 'Нэр', required: true, max: 120 }), email, str(b.details, { name: 'Дэлгэрэнгүй', required: true, min: 20, max: 5000 }), now());
  notifyAdmins('Зохиогчийн эрхийн шинэ гомдол', str(b.details, { max: 5000 }).slice(0, 100), '/admin/reports');
  return { ok: true };
});

// ================= sitemap / robots =================
route('GET', '/sitemap.xml', (ctx) => {
  const urls = ['/', '/movies', '/new', '/trending', '/mongolian', '/ai-films', '/genres', '/premium', ...all("SELECT slug FROM movies WHERE status='published'").map((m) => `/movie/${m.slug}`)];
  ctx.res.writeHead(200, { 'Content-Type': 'application/xml' });
  ctx.res.end(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${config.publicUrl}${encodeURI(u)}</loc></url>`).join('')}</urlset>`);
});
route('GET', '/robots.txt', (ctx) => { ctx.res.writeHead(200, { 'Content-Type': 'text/plain' }); ctx.res.end(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: ${config.publicUrl}/sitemap.xml\n`); });
