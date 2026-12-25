// Builds dist/: a read-only static demo of OD CINEMA for GitHub Pages (no server there).
// It seeds a throwaway database, runs the real route handlers as an anonymous visitor and saves
// their answers to dist/data.json; public/js/static.js answers the app's /api calls from that file.
// Usage: BASE_PATH=/od-cinema node scripts/build-static.mjs   (BASE_PATH="" for a root domain)
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'dist');
const BASE = (process.env.BASE_PATH ?? '/od-cinema').replace(/\/$/, '');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'odc-static-'));
Object.assign(process.env, { NODE_ENV: 'test', DB_FILE: path.join(TMP, 'db.sqlite'), STORAGE_DIR: TMP, ADMIN_PASSWORD: crypto.randomUUID() },
  // No AI / payment / mail keys in a public static build, whatever this machine's .env says (set values win over .env).
  Object.fromEntries(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'QPAY_CLIENT_ID', 'QPAY_CLIENT_SECRET', 'QPAY_INVOICE_CODE', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY'].map((k) => [k, ''])));
const { artFor } = await import('../server/server.js'); // registers every route; does not listen under NODE_ENV=test
const { routes } = await import('../server/router.js');
const { all, db } = await import('../server/db.js');
const { card, MOVIE_SELECT, PUBLISHED } = await import('../server/lib.js');

const VISITOR = { id: 0, role: 'user', name: 'Зочин' }; // a logged-in free user, only for /api/play
async function call(url, user = null) {
  const u = new URL(url, 'http://x');
  const r = routes.find((x) => x.method === 'GET' && x.re.test(u.pathname));
  const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(u.pathname.match(r.re)[i + 1])]));
  try {
    return { status: 200, body: await r.handler({ params, query: Object.fromEntries(u.searchParams), user, ip: 'build', body: {}, url: u }) };
  } catch (e) {
    if (!e.status) throw e;
    return { status: e.status, body: { error: e.message, ...e.extra } };
  }
}
const ok = async (url) => { const r = await call(url); if (r.status !== 200) throw new Error(`${url} -> ${r.status} ${r.body.error}`); return r.body; };

const rows = all(`${MOVIE_SELECT} WHERE ${PUBLISHED} ORDER BY m.id`);
const D = {
  config: { ...(await ok('/api/config')), static: true, notice: 'Статик демо (GitHub Pages): кино үзэх, хайх ажиллана. Нэвтрэх, upload, төлбөр сервер шаарддаг.' },
  home: await ok('/api/home'), genres: await ok('/api/genres'), recs: await ok('/api/recommendations'),
  trending: (await ok('/api/movies?sort=trending&limit=60')).items.map((m) => m.id),
  cards: rows.map((m) => ({ ...card(m), keywords: m.keywords, mn_category: m.mn_category,
    cast: all('SELECT p.name FROM movie_cast mc JOIN people p ON p.id=mc.person_id WHERE mc.movie_id=?', m.id).map((x) => x.name) })),
  movies: {}, comments: {}, play: {}, trailers: {},
};
D.genreEn = Object.fromEntries(D.genres.map((g) => [g.slug, g.name_en]));
for (const m of rows) {
  D.movies[m.slug] = await ok(`/api/movies/${m.slug}`);
  D.comments[m.id] = await ok(`/api/movies/${m.id}/comments`);
  D.play[m.slug] = await call(`/api/play/${m.slug}`, VISITOR);
  for (const e of all('SELECT e.id FROM episodes e JOIN seasons s ON s.id=e.season_id WHERE s.movie_id=?', m.id)) D.play[`${m.slug}?ep=${e.id}`] = await call(`/api/play/${m.slug}?ep=${e.id}`, VISITOR);
  const t = all("SELECT location FROM video_files WHERE movie_id=? AND kind='trailer' AND source='external' ORDER BY id DESC LIMIT 1", m.id)[0];
  if (t) D.trailers[m.id] = t.location;
}
for (const [k, r] of Object.entries(D.play)) if (r.status !== 200 && r.status !== 402) throw new Error(`play ${k} -> ${r.status} ${r.body.error}`);

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'data.json'), JSON.stringify(D).replaceAll('"/art/', `"${BASE}/art/`));
for (const kind of ['poster', 'backdrop']) {
  fs.mkdirSync(path.join(OUT, 'art', kind), { recursive: true });
  for (const id of [0, ...rows.map((m) => m.id)]) fs.writeFileSync(path.join(OUT, 'art', kind, `${id}.svg`), artFor(kind, id));
}
fs.mkdirSync(path.join(OUT, 'art', 'genre'));
for (const g of D.genres) fs.writeFileSync(path.join(OUT, 'art', 'genre', `${g.slug}.svg`), artFor('genre', g.slug));

const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')
  .replace('<!--HEAD-->', `<title>${D.config.site_name} — ${D.config.tagline}</title>\n<meta name="description" content="Монгол хэл дээрх кино стриминг платформын статик демо.">`)
  .replaceAll(/(href|src)="\/(?!\/)/g, `$1="${BASE}/`)
  .replace(`<script type="module" src="${BASE}/js/app.js">`, `<script>window.ODC_BASE = ${JSON.stringify(BASE)};</script>\n<script type="module" src="${BASE}/js/static.js"></script>\n<script type="module" src="${BASE}/js/app.js">`);
fs.writeFileSync(path.join(OUT, 'index.html'), html);
fs.writeFileSync(path.join(OUT, '404.html'), html); // Pages serves this for deep links like /movie/sintel; the SPA router takes over
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
const mf = path.join(OUT, 'manifest.webmanifest');
fs.writeFileSync(mf, fs.readFileSync(mf, 'utf8').replaceAll('"/', `"${BASE}/`));

db.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`dist/ ready: ${rows.length} movies, ${Object.keys(D.play).length} play entries, base "${BASE || '/'}"`);
process.exit(0); // timers (sweeps) would keep node alive
