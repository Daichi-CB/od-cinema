// CINE AI: natural-language search, chat, recommendations, metadata + summaries.
// Claude only ever picks from movies in our DB (ids are re-checked), so it cannot invent titles.
// Without ANTHROPIC_API_KEY everything falls back to the rule-based parser below.
import Anthropic from '@anthropic-ai/sdk';
import { route } from './router.js';
import { config } from './config.js';
import { one, all, run, now, getSetting } from './db.js';
import { fail, str, need, can, card, MOVIE_SELECT, PUBLISHED, rateLimit, hasPremium } from './lib.js';
import { searchMovies } from './api.js';
import { parseQuery as sharedParse, ruleReply } from '../public/js/query.js';

const client = config.ai.enabled ? new Anthropic() : null;
const aiOn = () => Boolean(client && getSetting('ai_enabled'));

async function askClaude(system, messages, schema, maxTokens = 4000) {
  const fallbackCapable = /^claude-(opus-5|fable|sonnet-5-[56])/.test(config.ai.model);
  const resp = await client.beta.messages.create({
    model: config.ai.model, max_tokens: maxTokens, system, messages,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    ...(fallbackCapable ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
  });
  if (resp.stop_reason !== 'end_turn') throw new Error(`AI stop: ${resp.stop_reason}`);
  const text = resp.content.find((b) => b.type === 'text')?.text;
  return JSON.parse(text);
}
async function safeAsk(...a) {
  try { return await askClaude(...a); } catch (e) {
    if (e instanceof Anthropic.RateLimitError) console.warn('[ai] rate limited');
    else if (e instanceof Anthropic.AuthenticationError) console.error('[ai] invalid API key');
    else if (e instanceof Anthropic.APIError) console.error(`[ai] API error ${e.status}:`, e.message);
    else console.error('[ai]', e.message);
    return null;
  }
}

// Compact catalog lines for the model. shortcut: whole published catalog up to 400 titles; add embedding search before that grows.
function catalog(limit = 400) {
  return all(`${MOVIE_SELECT} WHERE ${PUBLISHED} ORDER BY m.views DESC, m.published_at DESC LIMIT ?`, limit).map((m) => {
    const c = card(m);
    return `${m.id}|${m.title}${m.title_en && m.title_en !== m.title ? ` / ${m.title_en}` : ''}|${m.year || ''}|${c.genres.map((g) => g.name).join(',')}|${m.duration_min || '?'}мин|${m.age_rating}|${m.kind}${m.is_mongolian ? '|Монгол' : ''}${m.is_ai ? '|AI бүтээл' : ''}${m.is_premium ? '|Premium' : ''}|${(m.summary || '').slice(0, 160)}`;
  }).join('\n');
}
const validIds = (ids) => [...new Set((ids || []).map(Number))].map((id) => one(`${MOVIE_SELECT} WHERE m.id=? AND ${PUBLISHED}`, id)).filter(Boolean).map(card);

const RESULT_SCHEMA = { type: 'object', properties: { reply: { type: 'string' }, movie_ids: { type: 'array', items: { type: 'integer' } } }, required: ['reply', 'movie_ids'], additionalProperties: false };
const SYSTEM = (extra = '') => `Чи бол OD CINEMA платформын "CINE AI" кино туслах. Үргэлж Монгол хэлээр, найрсаг, товч (2-4 өгүүлбэр) хариул.
Дүрэм: Зөвхөн доорх КАТАЛОГ дахь кинонуудыг санал болго, movie_ids-д тэдгээрийн id-г бич (дээд тал нь 8). Каталогт байхгүй кино, жүжигчин, үйл явдал, үнэлгээг бүү зохио.
Тохирох кино байхгүй бол үүнийг шударгаар хэлж, хамгийн ойрыг санал болго. "Демо" гэж тэмдэглэсэн бүтээлүүдийг жинхэнэ кино мэтээр магтахгүй.
КАТАЛОГ (id|нэр|он|жанр|хугацаа|нас|төрөл|...|товч):
${catalog()}
${extra}`;

// ---------- rule-based fallback (Mongolian keyword parser) ----------
const findRef = (t) => {
  const ref = one(`SELECT id,title FROM movies WHERE ${PUBLISHED.replace('m.', '')} AND (ulower(title) LIKE ? OR ulower(title_en) LIKE ?)`, `%${t}%`, `%${t}%`)
    || one(`SELECT id,title FROM movies WHERE status='published' AND (ulower(title) LIKE ? OR ulower(title_en) LIKE ?)`, `%${t.split(' ').pop()}%`, `%${t.split(' ').pop()}%`);
  return ref && { ...ref, genres: all('SELECT g.slug FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id WHERE mg.movie_id=?', ref.id).map((g) => g.slug) };
};
export const parseQuery = (q) => sharedParse(q, findRef);
function ruleSearch(q) {
  const f = parseQuery(q), w = [], p = [];
  if (f.genres.length) { w.push(`EXISTS (SELECT 1 FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id WHERE mg.movie_id=m.id AND g.slug IN (${f.genres.map(() => '?').join(',')}))`); p.push(...f.genres); }
  if (f.maxDur) { w.push('m.duration_min<=?'); p.push(f.maxDur); }
  if (f.family) w.push("m.age_rating IN ('0+','6+','12+')");
  if (f.mongolian) w.push('m.is_mongolian=1');
  if (f.ai) w.push('m.is_ai=1');
  if (f.kind) { w.push('m.kind=?'); p.push(f.kind); }
  if (f.year) { w.push('m.year=?'); p.push(f.year); }
  if (f.similar) { w.push('m.id<>?'); p.push(f.similar.id); }
  const genreScore = f.genres.length ? `(SELECT count(*) FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id WHERE mg.movie_id=m.id AND g.slug IN (${f.genres.map(() => '?').join(',')})) DESC,` : '';
  const order = f.sort === 'rating' ? '(SELECT avg(score) FROM ratings r WHERE r.movie_id=m.id) DESC NULLS LAST, m.views DESC' : f.sort === 'new' ? 'm.published_at DESC' : `${genreScore} m.views DESC, m.published_at DESC`;
  const structured = w.length > 0;
  let items = structured ? searchMovies('', { limit: 8, extraWhere: w, extraParams: p, order, orderParams: genreScore ? f.genres : [] }).items : [];
  if (!structured) items = searchMovies(q, { limit: 8 }).items;
  const genreNames = f.genres.map((g) => one('SELECT name FROM genres WHERE slug=?', g)?.name).filter(Boolean);
  return { reply: ruleReply(f, items, genreNames), movies: items, source: 'rules' };
}

function aiLimit(ctx) {
  const premium = hasPremium(ctx.user);
  rateLimit(`ai:${ctx.user?.id || ctx.ip}`, premium ? 120 : ctx.user ? 30 : 10, 3600000);
}

route('POST', '/api/ai/search', async (ctx) => {
  aiLimit(ctx);
  const q = str(ctx.body.q, { name: 'Хүсэлт', required: true, max: 500 });
  if (ctx.user) run('INSERT INTO search_history(user_id,q,created_at) VALUES (?,?,?)', ctx.user.id, q, now());
  if (!aiOn()) return ruleSearch(q);
  const r = await safeAsk(SYSTEM(), [{ role: 'user', content: q }], RESULT_SCHEMA);
  if (!r) return { ...ruleSearch(q), note: 'AI үйлчилгээ түр ажиллахгүй байгаа тул энгийн хайлтаар үр дүн гаргалаа.' };
  return { reply: r.reply, movies: validIds(r.movie_ids).slice(0, 8), source: 'ai' };
});

route('POST', '/api/ai/chat', async (ctx) => {
  aiLimit(ctx);
  const msg = str(ctx.body.message, { name: 'Мессеж', required: true, max: 1000 });
  const movie = ctx.body.movie_slug ? one(`${MOVIE_SELECT} WHERE m.slug=? AND ${PUBLISHED}`, String(ctx.body.movie_slug)) : null;
  let convId = null, history = [];
  if (ctx.user) {
    convId = Number(ctx.body.conversation_id) || null;
    if (convId && !one('SELECT 1 FROM ai_conversations WHERE id=? AND user_id=?', convId, ctx.user.id)) convId = null;
    if (!convId) convId = run('INSERT INTO ai_conversations(user_id,created_at) VALUES (?,?)', ctx.user.id, now()).lastInsertRowid;
    history = all('SELECT role, content FROM ai_messages WHERE conversation_id=? ORDER BY id DESC LIMIT 10', convId).reverse();
    run('INSERT INTO ai_messages(conversation_id,role,content,created_at) VALUES (?,?,?,?)', convId, 'user', msg, now());
  }
  let out;
  if (!aiOn()) {
    if (movie && /тухай|ярь|юу вэ|танилцуул/i.test(msg)) out = { reply: `«${movie.title}» (${movie.year || ''}) — ${movie.summary}`, movies: [card(movie)], source: 'rules' };
    else if (/үзсэн|миний/i.test(msg) && ctx.user) { const rec = await recommendFor(ctx.user); out = { reply: 'Таны үзсэн, таалагдсан кинонд үндэслэн эдгээрийг санал болгож байна.', movies: rec.items.slice(0, 8), source: 'rules' }; }
    else out = ruleSearch(msg);
  } else {
    const profile = ctx.user ? userProfileText(ctx.user.id) : '';
    const extra = `${movie ? `\nОДОО ХАРЖ БУЙ КИНО: id=${movie.id}, ${movie.title}. Тайлбар: ${movie.description || movie.summary}` : ''}${profile ? `\nХЭРЭГЛЭГЧИЙН СОНИРХОЛ: ${profile}` : ''}`;
    const r = await safeAsk(SYSTEM(extra), [...history.map((h) => ({ role: h.role, content: h.content })), { role: 'user', content: msg }], RESULT_SCHEMA);
    out = r ? { reply: r.reply, movies: validIds(r.movie_ids).slice(0, 8), source: 'ai' } : { ...ruleSearch(msg), note: 'AI түр ажиллахгүй байна — энгийн хайлт ашиглалаа.' };
  }
  if (convId) run('INSERT INTO ai_messages(conversation_id,role,content,movie_ids,created_at) VALUES (?,?,?,?,?)', convId, 'assistant', out.reply, JSON.stringify(out.movies.map((m) => m.id)), now());
  return { ...out, conversation_id: convId };
});

route('POST', '/api/ai/metadata', async (ctx) => {
  need(ctx, 'upload');
  aiLimit(ctx);
  if (!aiOn()) fail(503, 'AI туслах идэвхгүй байна: серверт ANTHROPIC_API_KEY тохируулаагүй эсвэл админ унтраасан.');
  const title = str(ctx.body.title, { name: 'Нэр', required: true, max: 160 }), desc = str(ctx.body.description, { max: 6000 });
  const slugs = all('SELECT slug, name FROM genres').map((g) => g.slug);
  const r = await safeAsk(`Чи кино платформын метадата туслах. Хэрэглэгчийн өгсөн мэдээлэлд л тулгуурлан Монгол хэлээр санал гарга. Мэдээлэлд байхгүй баримт (жүжигчин, он, шагнал) бүү зохио.`,
    [{ role: 'user', content: `Киноны нэр: ${title}\nХэрэглэгчийн тайлбар: ${desc || '(байхгүй)'}\nЖанрын боломжит утгууд: ${slugs.join(', ')}` }],
    { type: 'object', properties: { title_suggestions: { type: 'array', items: { type: 'string' } }, summary: { type: 'string' }, keywords: { type: 'array', items: { type: 'string' } }, genres: { type: 'array', items: { type: 'string', enum: slugs } }, age_rating: { type: 'string', enum: ['0+', '6+', '12+', '16+', '18+'] }, age_reason: { type: 'string' } }, required: ['title_suggestions', 'summary', 'keywords', 'genres', 'age_rating', 'age_reason'], additionalProperties: false });
  if (!r) fail(502, 'AI хариу өгсөнгүй. Дахин оролдоно уу.');
  return { ...r, note: 'AI-ийн санал. Шалгаж, засаад хадгална уу — автоматаар нийтлэгдэхгүй.' };
});

route('POST', '/api/ai/summary/:id', async (ctx) => {
  need(ctx);
  aiLimit(ctx);
  const m = one(`SELECT * FROM movies WHERE id=? AND status='published'`, Number(ctx.params.id)) || fail(404, 'Кино олдсонгүй');
  if (m.ai_summary) return JSON.parse(m.ai_summary);
  if (!aiOn()) fail(503, 'AI туслах идэвхгүй байна (ANTHROPIC_API_KEY тохируулаагүй).');
  const r = await safeAsk('Чи кино танилцуулагч. Зөвхөн өгөгдсөн бүртгэлийн мэдээлэлд тулгуурлан Монгол хэлээр бич. Мэдээлэлд байхгүй үйл явдлыг бүү зохио; мэдээлэл хангалтгүй бол товч бич.',
    [{ role: 'user', content: `Нэр: ${m.title} (${m.year || ''})\nТовч: ${m.summary}\nДэлгэрэнгүй: ${m.description}\nSpoiler-тэй тайлбар: ${m.spoiler || '(байхгүй)'}` }],
    { type: 'object', properties: { spoiler_free: { type: 'string' }, with_spoilers: { type: 'string' } }, required: ['spoiler_free', 'with_spoilers'], additionalProperties: false }, 2000);
  if (!r) fail(502, 'AI хариу өгсөнгүй.');
  const out = { ...r, generated_at: now(), source: 'ai' };
  run('UPDATE movies SET ai_summary=? WHERE id=?', JSON.stringify(out), m.id);
  return out;
});

route('GET', '/api/ai/conversations/latest', (ctx) => {
  const u = need(ctx);
  const c = one('SELECT id FROM ai_conversations WHERE user_id=? ORDER BY id DESC LIMIT 1', u.id);
  if (!c) return { conversation_id: null, messages: [] };
  return { conversation_id: c.id, messages: all('SELECT role, content, movie_ids FROM ai_messages WHERE conversation_id=? ORDER BY id', c.id).map((m) => ({ role: m.role, content: m.content, movies: validIds(JSON.parse(m.movie_ids)) })) };
});

// ---------- recommendations ----------
function genreWeights(userId) {
  const w = {};
  const add = (sql, weight, ...p) => all(sql, ...p).forEach((r) => { w[r.genre_id] = (w[r.genre_id] || 0) + (typeof weight === 'function' ? weight(r) : weight); });
  add('SELECT mg.genre_id FROM likes l JOIN movie_genres mg ON mg.movie_id=l.movie_id WHERE l.user_id=?', 3, userId);
  add('SELECT mg.genre_id, r.score FROM ratings r JOIN movie_genres mg ON mg.movie_id=r.movie_id WHERE r.user_id=?', (r) => (r.score >= 7 ? 2 : r.score <= 4 ? -2 : 0), userId);
  add('SELECT mg.genre_id FROM watch_progress wp JOIN movie_genres mg ON mg.movie_id=wp.movie_id WHERE wp.user_id=?', 1, userId);
  add("SELECT mg.genre_id FROM watchlist wl JOIN movie_genres mg ON mg.movie_id=wl.movie_id WHERE wl.user_id=?", 1, userId);
  const fav = JSON.parse(one('SELECT fav_genres FROM users WHERE id=?', userId)?.fav_genres || '[]');
  fav.forEach((s) => { const g = one('SELECT id FROM genres WHERE slug=?', s); if (g) w[g.id] = (w[g.id] || 0) + 2; });
  all('SELECT q FROM search_history WHERE user_id=? ORDER BY id DESC LIMIT 20', userId).forEach((h) => parseQuery(h.q).genres.forEach((s) => { const g = one('SELECT id FROM genres WHERE slug=?', s); if (g) w[g.id] = (w[g.id] || 0) + 1; }));
  return w;
}
function userProfileText(userId) {
  const w = genreWeights(userId);
  const top = Object.entries(w).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => one('SELECT name FROM genres WHERE id=?', Number(id))?.name).filter(Boolean);
  const seen = all("SELECT m.title FROM watch_progress wp JOIN movies m ON m.id=wp.movie_id WHERE wp.user_id=? ORDER BY wp.updated_at DESC LIMIT 8", userId).map((r) => r.title);
  return [top.length ? `дуртай жанр: ${top.join(', ')}` : '', seen.length ? `сүүлд үзсэн: ${seen.join(', ')}` : ''].filter(Boolean).join('; ');
}
function ruleRecommend(user) {
  const trending = () => all(`${MOVIE_SELECT} WHERE ${PUBLISHED} ORDER BY m.views DESC, m.published_at DESC LIMIT 12`).map(card);
  if (!user) return { items: trending(), source: 'popular', reason: 'Одоо хамгийн их үзэгдэж буй бүтээлүүд.' };
  const w = genreWeights(user.id);
  if (!Object.values(w).some((v) => v > 0)) return { items: trending(), source: 'popular', reason: 'Кино үзэж, үнэлэх тусам санал илүү оновчтой болно.' };
  const done = new Set(all('SELECT movie_id FROM watch_progress WHERE user_id=? AND completed=1', user.id).map((r) => r.movie_id));
  const scored = all(`SELECT m.id, m.views, (SELECT group_concat(genre_id) FROM movie_genres WHERE movie_id=m.id) gids FROM movies m WHERE ${PUBLISHED}`)
    .filter((m) => !done.has(m.id))
    .map((m) => ({ id: m.id, s: String(m.gids || '').split(',').reduce((a, g) => a + (w[g] || 0), 0) + Math.log1p(m.views) * 0.3 }))
    .sort((a, b) => b.s - a.s).slice(0, 12);
  return { items: scored.map((x) => card(one(`${MOVIE_SELECT} WHERE m.id=?`, x.id))), source: 'rules', reason: 'Таны үзсэн, таалагдсан, үнэлсэн кинонд үндэслэв.' };
}
const refreshing = new Set();
async function refreshAiRecs(user, candidates) {
  if (refreshing.has(user.id)) return;
  refreshing.add(user.id);
  try {
    const list = candidates.map((c) => `${c.id}|${c.title}|${c.genres.map((g) => g.name).join(',')}|${c.year || ''}`).join('\n');
    const r = await safeAsk(`Чи кино зөвлөгч. Хэрэглэгчийн сонирхолд хамгийн тохирох 10 киног ЗӨВХӨН нэр дэвшигчдээс сонго, тохирох дарааллаар id-г нь буцаа. reply-д нэг өгүүлбэрээр (Монголоор) яагаад сонгосноо бич.`,
      [{ role: 'user', content: `Хэрэглэгч: ${userProfileText(user.id) || 'мэдээлэл бага'}\nНэр дэвшигчид:\n${list}` }], RESULT_SCHEMA, 1500);
    const ids = (r?.movie_ids || []).filter((id) => candidates.some((c) => c.id === id));
    if (ids.length) run('INSERT INTO ai_recommendations(user_id,movie_ids,reason,created_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET movie_ids=excluded.movie_ids, reason=excluded.reason, created_at=excluded.created_at', user.id, JSON.stringify(ids), r.reply, now());
  } finally { refreshing.delete(user.id); }
}
export async function recommendFor(user) {
  const base = ruleRecommend(user);
  if (!user || !aiOn() || base.source !== 'rules') return base;
  const cached = one('SELECT * FROM ai_recommendations WHERE user_id=?', user.id);
  if (!cached || Date.now() - Date.parse(cached.created_at) > 86400000) {
    const wide = ruleRecommendWide(user);
    refreshAiRecs(user, wide); // background; page never waits on the model
  }
  if (cached) { const items = validIds(JSON.parse(cached.movie_ids)); if (items.length) return { items, source: 'ai', reason: cached.reason }; }
  return base;
}
function ruleRecommendWide(user) {
  const done = new Set(all('SELECT movie_id FROM watch_progress WHERE user_id=? AND completed=1', user.id).map((r) => r.movie_id));
  return all(`${MOVIE_SELECT} WHERE ${PUBLISHED} ORDER BY m.views DESC LIMIT 60`).map(card).filter((c) => !done.has(c.id));
}
route('GET', '/api/recommendations', async (ctx) => recommendFor(ctx.user));
