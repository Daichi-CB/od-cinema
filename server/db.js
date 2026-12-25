// SQLite schema + seed. node:sqlite is built in (Node >= 22.13), so the app has no DB server to install.
// shortcut: SQLite instead of MySQL; the schema is plain SQL with FKs/indexes, port it when traffic needs a DB server.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from './config.js';

fs.mkdirSync(path.join(ROOT, 'storage'), { recursive: true });
export const db = new DatabaseSync(process.env.DB_FILE || path.join(ROOT, 'storage', 'odcinema.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
// SQLite lower() is ASCII-only; Cyrillic search needs a Unicode-aware one.
db.function('ulower', { deterministic: true }, (s) => (s == null ? null : String(s).toLowerCase()));

export const now = () => new Date().toISOString();
export const one = (sql, ...p) => db.prepare(sql).get(...p);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

db.exec(`
CREATE TABLE IF NOT EXISTS roles (id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, rank INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, username TEXT UNIQUE NOT NULL, email TEXT UNIQUE NOT NULL COLLATE NOCASE,
  password_hash TEXT NOT NULL, role_id INTEGER NOT NULL REFERENCES roles(id), avatar TEXT, bio TEXT DEFAULT '',
  can_upload INTEGER DEFAULT 0, status TEXT DEFAULT 'active' CHECK (status IN ('active','suspended')),
  comment_banned INTEGER DEFAULT 0, history_public INTEGER DEFAULT 0, lists_public INTEGER DEFAULT 0, profile_public INTEGER DEFAULT 1,
  fav_genres TEXT DEFAULT '[]', created_at TEXT NOT NULL, last_seen_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (id INTEGER PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS password_resets (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS genres (id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, name_en TEXT, hue INTEGER DEFAULT 260, image TEXT, sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS people (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, bio TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS movies (
  id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL, title_mn TEXT, title_en TEXT,
  summary TEXT DEFAULT '', description TEXT DEFAULT '', spoiler TEXT DEFAULT '', keywords TEXT DEFAULT '',
  year INTEGER, country TEXT, duration_min INTEGER, age_rating TEXT DEFAULT '0+', kind TEXT DEFAULT 'movie' CHECK (kind IN ('movie','series','short')),
  language TEXT DEFAULT 'mn', quality TEXT, is_mongolian INTEGER DEFAULT 0, is_ai INTEGER DEFAULT 0, ai_tools TEXT, creator_name TEXT,
  mn_category TEXT, is_premium INTEGER DEFAULT 0,
  status TEXT DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected','published','unpublished')), reject_reason TEXT,
  poster TEXT, backdrop TEXT, trailer_url TEXT, hue INTEGER DEFAULT 265, scene TEXT DEFAULT 'abstract',
  uploader_id INTEGER REFERENCES users(id) ON DELETE SET NULL, license TEXT, rights_confirmed INTEGER DEFAULT 0, is_demo INTEGER DEFAULT 0,
  views INTEGER DEFAULT 0, ai_summary TEXT, created_at TEXT NOT NULL, published_at TEXT);
CREATE INDEX IF NOT EXISTS ix_movies_status ON movies(status, published_at);
CREATE INDEX IF NOT EXISTS ix_movies_views ON movies(views);
CREATE TABLE IF NOT EXISTS movie_genres (movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE, genre_id INTEGER NOT NULL REFERENCES genres(id) ON DELETE CASCADE, PRIMARY KEY (movie_id, genre_id));
CREATE INDEX IF NOT EXISTS ix_mg_genre ON movie_genres(genre_id);
CREATE TABLE IF NOT EXISTS movie_cast (movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE, person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('director','actor')), character TEXT, sort INTEGER DEFAULT 0, PRIMARY KEY (movie_id, person_id, role));
CREATE TABLE IF NOT EXISTS seasons (id INTEGER PRIMARY KEY, movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE, number INTEGER NOT NULL, title TEXT, UNIQUE(movie_id, number));
CREATE TABLE IF NOT EXISTS episodes (id INTEGER PRIMARY KEY, season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE, number INTEGER NOT NULL, title TEXT, duration_min INTEGER, UNIQUE(season_id, number));
CREATE TABLE IF NOT EXISTS video_files (
  id INTEGER PRIMARY KEY, movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE, episode_id INTEGER REFERENCES episodes(id) ON DELETE CASCADE,
  kind TEXT DEFAULT 'main' CHECK (kind IN ('main','trailer')), source TEXT NOT NULL CHECK (source IN ('local','external')), location TEXT NOT NULL,
  mime TEXT, size INTEGER, height INTEGER, hls_status TEXT DEFAULT 'none', hls_dir TEXT, error TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_vf_movie ON video_files(movie_id, episode_id);
CREATE TABLE IF NOT EXISTS subtitles (id INTEGER PRIMARY KEY, movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE, episode_id INTEGER REFERENCES episodes(id) ON DELETE CASCADE,
  lang TEXT NOT NULL, label TEXT NOT NULL, path TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS watch_progress (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  episode_id INTEGER NOT NULL DEFAULT 0, position REAL DEFAULT 0, duration REAL DEFAULT 0, completed INTEGER DEFAULT 0, started_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, movie_id, episode_id));
CREATE INDEX IF NOT EXISTS ix_wp_user ON watch_progress(user_id, updated_at);
CREATE TABLE IF NOT EXISTS views_log (id INTEGER PRIMARY KEY, movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE, user_id INTEGER, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_views_date ON views_log(created_at);
CREATE TABLE IF NOT EXISTS watchlist (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  list TEXT NOT NULL CHECK (list IN ('later','watching','done')), added_at TEXT NOT NULL, PRIMARY KEY (user_id, movie_id, list));
CREATE TABLE IF NOT EXISTS likes (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE, created_at TEXT NOT NULL, PRIMARY KEY (user_id, movie_id));
CREATE TABLE IF NOT EXISTS ratings (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 10), created_at TEXT NOT NULL, PRIMARY KEY (user_id, movie_id));
CREATE TABLE IF NOT EXISTS comments (id INTEGER PRIMARY KEY, movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE, body TEXT NOT NULL, spoiler INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_comments_movie ON comments(movie_id, created_at);
CREATE TABLE IF NOT EXISTS comment_reports (id INTEGER PRIMARY KEY, comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT, status TEXT DEFAULT 'open', created_at TEXT NOT NULL, UNIQUE(comment_id, user_id));
CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, type TEXT, title TEXT NOT NULL, body TEXT, link TEXT,
  dedupe_key TEXT UNIQUE, read_at TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id, created_at);
CREATE TABLE IF NOT EXISTS search_history (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, q TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, filename TEXT NOT NULL, ext TEXT NOT NULL,
  size INTEGER NOT NULL, received INTEGER DEFAULT 0, path TEXT NOT NULL, status TEXT DEFAULT 'uploading', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_conversations (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_messages (id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE, role TEXT NOT NULL,
  content TEXT NOT NULL, movie_ids TEXT DEFAULT '[]', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_recommendations (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, movie_ids TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT NOT NULL, target TEXT, details TEXT, ip TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS copyright_reports (id INTEGER PRIMARY KEY, movie_id INTEGER REFERENCES movies(id) ON DELETE SET NULL, name TEXT NOT NULL, email TEXT NOT NULL,
  details TEXT NOT NULL, status TEXT DEFAULT 'open', created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS subscription_plans (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL CHECK (price > 0), currency TEXT DEFAULT 'MNT',
  duration_days INTEGER NOT NULL CHECK (duration_days > 0), features TEXT DEFAULT '[]', is_active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS payment_methods (code TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, is_enabled INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS payment_transactions (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), plan_id INTEGER NOT NULL REFERENCES subscription_plans(id),
  order_number TEXT UNIQUE NOT NULL, payment_provider TEXT NOT NULL, payment_method TEXT NOT NULL REFERENCES payment_methods(code),
  amount INTEGER NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','reviewing','paid','rejected','expired','failed')),
  provider_invoice_id TEXT, provider_transaction_id TEXT UNIQUE, provider_data TEXT, paid_at TEXT, expires_at TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_pt_user ON payment_transactions(user_id, created_at);
CREATE INDEX IF NOT EXISTS ix_pt_status ON payment_transactions(status, created_at);
CREATE TABLE IF NOT EXISTS user_subscriptions (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, plan_id INTEGER NOT NULL REFERENCES subscription_plans(id),
  transaction_id INTEGER UNIQUE REFERENCES payment_transactions(id), status TEXT NOT NULL CHECK (status IN ('active','expired','suspended')),
  starts_at TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_us_user ON user_subscriptions(user_id, expires_at);
CREATE TABLE IF NOT EXISTS payment_webhook_events (id INTEGER PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL, payload TEXT, processed_at TEXT, status TEXT, UNIQUE(provider, event_id));
CREATE TABLE IF NOT EXISTS bank_transfer_requests (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), transaction_id INTEGER UNIQUE NOT NULL REFERENCES payment_transactions(id),
  receipt_file TEXT NOT NULL, transfer_reference TEXT NOT NULL, status TEXT DEFAULT 'reviewing' CHECK (status IN ('reviewing','approved','rejected')),
  admin_note TEXT, reviewed_by INTEGER REFERENCES users(id), reviewed_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS payment_audit_logs (id INTEGER PRIMARY KEY, transaction_id INTEGER REFERENCES payment_transactions(id), action TEXT NOT NULL, performed_by INTEGER, details TEXT, created_at TEXT NOT NULL);
`);
// Added after the first release: premium series may leave their first N episodes free.
if (!all('PRAGMA table_info(movies)').some((c) => c.name === 'free_episodes')) db.exec('ALTER TABLE movies ADD COLUMN free_episodes INTEGER DEFAULT 0');

// ---------- seed ----------
const ROLES = [['super_admin', 'Super Admin', 100], ['admin', 'Админ', 80], ['moderator', 'Модератор', 60], ['creator', 'Контент бүтээгч', 40], ['premium', 'Premium хэрэглэгч', 20], ['user', 'Энгийн хэрэглэгч', 10]];
for (const [slug, name, rank] of ROLES) run('INSERT OR IGNORE INTO roles(slug,name,rank) VALUES (?,?,?)', slug, name, rank);

const GENRES = [
  ['action', 'Тулаант', 'Action', 8], ['adventure', 'Адал явдал', 'Adventure', 32], ['thriller', 'Триллер', 'Thriller', 350], ['horror', 'Аймшиг', 'Horror', 0],
  ['scifi', 'Шинжлэх ухааны уран зөгнөл', 'Sci-Fi', 200], ['drama', 'Драма', 'Drama', 280], ['comedy', 'Инээдмийн', 'Comedy', 45], ['romance', 'Хайрын', 'Romance', 330],
  ['mystery', 'Нууцлаг', 'Mystery', 250], ['animation', 'Хүүхэлдэйн', 'Animation', 170], ['documentary', 'Баримтат', 'Documentary', 120], ['fantasy', 'Уран зөгнөлт', 'Fantasy', 290],
  ['war', 'Дайны сэдэвт', 'War', 20], ['crime', 'Гэмт хэрэг', 'Crime', 220], ['history', 'Түүхэн', 'History', 38]];
GENRES.forEach(([slug, name, en, hue], i) => run('INSERT OR IGNORE INTO genres(slug,name,name_en,hue,sort) VALUES (?,?,?,?,?)', slug, name, en, hue, i));

const DEFAULT_SETTINGS = {
  site_name: 'OD CINEMA', tagline: 'Кино ертөнц эндээс эхэлнэ.', system_notice: '', hero_ids: [], accent: '#8B5CF6',
  home_sections: { continue: true, trending: true, new: true, genres: true, foryou: true, mongolian: true, ai: true, premium: true, assistant: true },
  ai_enabled: true, default_lang: 'mn', languages: ['mn', 'en'],
  upload_max_mb: 4096, image_max_mb: 10, allowed_video_ext: ['mp4', 'webm', 'mov', 'mkv', 'm4v'], creators_can_upload: true,
  bank: { bank_name: '', holder: '', account: '', iban: '', note: '' }, order_ttl_min: 30, bank_ttl_hours: 72, notify_before_days: [3, 1],
  logo: '', favicon: '', mail_from: '',
};
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) run('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)', k, JSON.stringify(v));

if (!one('SELECT 1 FROM subscription_plans LIMIT 1')) {
  run('INSERT INTO subscription_plans(name,price,currency,duration_days,features) VALUES (?,?,?,?,?)', 'OD CINEMA PREMIUM', 3000, 'MNT', 30,
    JSON.stringify(['Premium киноны бүрэн сан', 'Өндөр чанартай дүрс (720p-ээс дээш)', 'Зар сурталчилгаагүй үзэх', 'Үзэлтийн түүх', 'Үргэлжлүүлэн үзэх', 'AI туслахын нэмэлт боломж']));
}
for (const [code, name, provider] of [['qpay', 'QPay', 'qpay'], ['card', 'Банкны карт', 'stripe'], ['bank', 'Дансны шилжүүлэг', 'manual']])
  run('INSERT OR IGNORE INTO payment_methods(code,name,provider) VALUES (?,?,?)', code, name, provider);

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  const [alg, s, h] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(h, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(s, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}

if (!one('SELECT 1 FROM users LIMIT 1')) {
  const email = process.env.ADMIN_EMAIL || 'admin@odcinema.local';
  const pw = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  const rid = one("SELECT id FROM roles WHERE slug='super_admin'").id;
  run('INSERT INTO users(name,username,email,password_hash,role_id,can_upload,created_at) VALUES (?,?,?,?,?,1,?)', 'Супер админ', 'admin', email, hashPassword(pw), rid, now());
  if (!process.env.ADMIN_PASSWORD) {
    fs.writeFileSync(path.join(ROOT, 'storage', 'ADMIN_PASSWORD.txt'), `${email}\n${pw}\n`);
    console.log(`\n[OD CINEMA] Анхны супер админ үүслээ: ${email} / ${pw}\n  (storage/ADMIN_PASSWORD.txt-д хадгаллаа. Нэвтэрсний дараа устгаарай.)\n`);
  }
}

// Demo catalog. Blender Foundation open movies are real (CC BY); the rest are clearly flagged is_demo.
// No fake ratings or view counts: those start at zero and only grow from real user actions.
// Openly licensed sources (Internet Archive / W3C / Blender / MDN CC0). Fictional demo titles reuse short sample clips.
const AR = 'https://archive.org/download/';
const CLIP = { a: 'https://media.w3.org/2010/05/video/movie_300.mp4', b: 'https://media.w3.org/2010/05/sintel/trailer.mp4', c: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4', d: 'https://media.w3.org/2010/05/bunny/trailer.mp4', e: 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4' };
const DEMO = [
  { slug: 'sintel', title: 'Sintel', title_mn: 'Синтел', title_en: 'Sintel', year: 2010, country: 'Нидерланд', dur: 15, age: '12+', g: ['fantasy', 'adventure', 'animation'], scene: 'mountains', hue: 20,
    summary: 'Ганцаардсан охин Синтел өөрийн өсгөсөн луугаа хайж аюултай аялалд гарна.', dir: ['Colin Levy'], cast: ['Halina Reijn', 'Thom Hoffman'], video: AR + 'Sintel/sintel-2048-surround_512kb.mp4', trailer: 'https://download.blender.org/durian/trailer/sintel_trailer-720p.mp4', license: 'CC BY 3.0 — Blender Foundation', demo: 0 },
  { slug: 'tears-of-steel', title: 'Tears of Steel', title_mn: 'Гангийн нулимс', title_en: 'Tears of Steel', year: 2012, country: 'Нидерланд', dur: 12, age: '12+', g: ['scifi', 'action'], scene: 'city', hue: 200,
    summary: 'Ирээдүйн Амстердамд эрдэмтэд дэлхийг роботуудаас аврахын тулд өнгөрсөн дурсамжаа сэргээнэ.', dir: ['Ian Hubert'], cast: ['Derek de Lint', 'Sergio Hasselbaink', 'Vanja Rukavina'], video: AR + 'Tears-of-Steel/tears_of_steel_720p.mp4', license: 'CC BY 3.0 — Blender Foundation', demo: 0 },
  { slug: 'big-buck-bunny', title: 'Big Buck Bunny', title_mn: 'Том туулай Бак', title_en: 'Big Buck Bunny', year: 2008, country: 'Нидерланд', dur: 10, age: '0+', g: ['comedy', 'animation'], scene: 'forest', hue: 110,
    summary: 'Дээрэлхүү гурван амьтанд дарамтлуулсан эелдэг аварга туулай өшөөгөө хөгжилтэйгээр авна.', dir: ['Sacha Goedegebure'], cast: [], video: AR + 'BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4', trailer: CLIP.d, license: 'CC BY 3.0 — Blender Foundation', demo: 0 },
  { slug: 'elephants-dream', title: 'Elephants Dream', title_mn: 'Зааны зүүд', title_en: 'Elephants Dream', year: 2006, country: 'Нидерланд', dur: 11, age: '6+', g: ['scifi', 'fantasy', 'animation'], scene: 'abstract', hue: 30,
    summary: 'Хоёр хүн төгсгөлгүй механик ертөнцөөр аялж, бодит байдлын тухай маргана.', dir: ['Bassam Kurdali'], cast: ['Tygo Gernandt', 'Cas Jansen'], video: AR + 'ElephantsDream/ed_1024_512kb.mp4', license: 'CC BY 2.5 — Blender Foundation', demo: 0 },
  { slug: 'munkh-tengeriin-dor', title: 'Мөнх тэнгэрийн дор', title_en: 'Under the Eternal Sky', year: 2025, country: 'Монгол', dur: 112, age: '12+', g: ['drama', 'history'], scene: 'steppe', hue: 35, mn: 1, mncat: 'feature', premium: 1,
    summary: 'Тал нутгийн малчин гэр бүл хотжилт ба уламжлалын хооронд өөрийн замаа сонгоно.', dir: ['Демо найруулагч'], cast: [], video: CLIP.a },
  { slug: 'goviin-salhi', title: 'Говийн салхи', title_en: 'Gobi Wind', year: 2024, country: 'Монгол', dur: 98, age: '12+', g: ['adventure', 'drama'], scene: 'desert', hue: 28, mn: 1, mncat: 'feature',
    summary: 'Говийн элсэн шуурганд төөрсөн хоёр найз эх нутгийнхаа үнэ цэнийг дахин нээнэ.', dir: ['Демо найруулагч'], cast: [], video: CLIP.b },
  { slug: 'huiten-tsenher', title: 'Хүйтэн цэнхэр', title_en: 'Cold Blue', year: 2025, country: 'Монгол', dur: 104, age: '16+', g: ['thriller', 'crime'], scene: 'city', hue: 210, mn: 1, mncat: 'new', premium: 1,
    summary: 'Улаанбаатарын хахир өвөл. Залуу мөрдөгч хотын утаан дундаас нэгэн алга болсон хэргийн мөрийг хөөнө.', dir: ['Демо найруулагч'], cast: [], video: CLIP.c },
  { slug: 'tal-nutgiin-domog', title: 'Тал нутгийн домог', title_en: 'Legend of the Steppe', year: 1978, country: 'Монгол', dur: 126, age: '6+', g: ['history', 'adventure'], scene: 'steppe', hue: 45, mn: 1, mncat: 'classic',
    summary: 'Сонгодог Монгол кинонуудын хэв маягаар бүтээсэн, баатарлаг домгийн тухай демо бүтээл.', dir: ['Демо найруулагч'], cast: [], video: CLIP.d },
  { slug: 'morin-khuuriin-egshig', title: 'Морин хуурын эгшиг', title_en: 'Sound of the Horsehead Fiddle', year: 2023, country: 'Монгол', dur: 52, age: '0+', g: ['documentary'], scene: 'mountains', hue: 260, mn: 1, mncat: 'documentary',
    summary: 'Морин хуурын урлаг, түүнийг үеэс үед дамжуулж буй хүмүүсийн тухай баримтат демо кино.', dir: ['Демо найруулагч'], cast: [], video: CLIP.e },
  { slug: 'ulaanbaatar-2049', title: 'Улаанбаатар 2049', title_en: 'Ulaanbaatar 2049', year: 2026, country: 'Монгол', dur: 18, age: '12+', g: ['scifi'], scene: 'city', hue: 280, mn: 1, mncat: 'ai', ai: 1, kind: 'short', ai_tools: 'Видео үүсгэгч AI, дуу хоолойн AI',
    summary: 'Ирээдүйн Улаанбаатарын тухай AI ашиглан бүтээсэн туршилтын богино кино (демо).', dir: ['Демо бүтээгч'], cast: [], video: CLIP.a },
  { slug: 'nuudelchin-code', title: 'Нүүдэлчин код', title_en: 'Nomad Code', year: 2026, country: 'Монгол', dur: 9, age: '6+', g: ['animation', 'scifi'], scene: 'space', hue: 300, mn: 1, mncat: 'ai', ai: 1, kind: 'short', ai_tools: 'Зураг үүсгэгч AI, animation AI',
    summary: 'Нүүдэлчдийн од эрхсийн домгийг AI animation-аар дахин төсөөлсөн бүтээл (демо).', dir: ['Демо бүтээгч'], cast: [], video: CLIP.d },
  { slug: 'oddyn-hoorondokh-zahidal', title: 'Оддын хоорондох захидал', title_en: 'Letters Between Stars', year: 2025, country: 'Олон улс', dur: 131, age: '12+', g: ['scifi', 'drama'], scene: 'space', hue: 230, premium: 1,
    summary: 'Сансрын станцад ганцаар үлдсэн инженер дэлхий дээрх охиндоо захидал илгээсээр...', dir: ['Демо найруулагч'], cast: [], video: CLIP.b },
  { slug: 'suudriin-hot', title: 'Сүүдрийн хот', title_en: 'City of Shadows', year: 2024, country: 'Олон улс', dur: 117, age: '16+', g: ['crime', 'mystery'], scene: 'city', hue: 190,
    summary: 'Бороотой шөнө нэгэн гэрэл зурагчин хотын хамгийн том нууцыг санамсаргүй дурандаа буулгана.', dir: ['Демо найруулагч'], cast: [], video: CLIP.c },
  { slug: 'suulchiin-dohio', title: 'Сүүлчийн дохио', title_en: 'The Last Signal', year: 2026, country: 'Олон улс', dur: 108, age: '12+', g: ['thriller', 'scifi'], scene: 'ocean', hue: 185, premium: 1,
    summary: 'Далайн гүнээс ирсэн тайлагдашгүй дохио хүн төрөлхтний хувь заяаг өөрчилнө.', dir: ['Демо найруулагч'], cast: [], video: CLIP.e },
  { slug: 'shoniin-gerel', title: 'Шөнийн гэрэл', title_en: 'Night Lights', year: 2025, country: 'Олон улс', dur: 101, age: '12+', g: ['romance', 'drama'], scene: 'city', hue: 320,
    summary: 'Хотын шөнийн гэрлүүдийн дунд санамсаргүй учирсан хоёр хүний түүх.', dir: ['Демо найруулагч'], cast: [], video: CLIP.a },
  { slug: 'khar-oin-nuuts', title: 'Хар ойн нууц', title_en: 'Secret of the Black Forest', year: 2023, country: 'Олон улс', dur: 94, age: '18+', g: ['horror', 'mystery'], scene: 'forest', hue: 140,
    summary: 'Ойн гүнд байрлах хаягдсан станцад очсон оюутнууд эргэж ирэх замаа олж чадахгүй.', dir: ['Демо найруулагч'], cast: [], video: CLIP.c },
  { slug: 'ineedtei-hursh', title: 'Инээдтэй хөрш', title_en: 'The Funny Neighbor', year: 2024, country: 'Олон улс', dur: 89, age: '0+', g: ['comedy'], scene: 'abstract', hue: 50,
    summary: 'Шинэ хөршийн хачирхалтай зан нэгэн байрны оршин суугчдыг гайхалтай найзууд болгоно.', dir: ['Демо найруулагч'], cast: [], video: CLIP.d },
  { slug: 'hiliin-daichid', title: 'Хилийн дайчид', title_en: 'Border Warriors', year: 2022, country: 'Олон улс', dur: 138, age: '16+', g: ['war', 'action', 'history'], scene: 'mountains', hue: 10, premium: 1,
    summary: 'Уулын хил дээр бүслэгдсэн цөөн цэрэг найз нөхөрлөл, эр зоригоо сорино.', dir: ['Демо найруулагч'], cast: [], video: CLIP.e },
  { slug: 'hotyn-zurh', title: 'Хотын зүрх', title_en: 'Heart of the City', year: 2026, country: 'Монгол', dur: 45, age: '12+', g: ['drama'], scene: 'city', hue: 300, mn: 1, mncat: 'series', kind: 'series', premium: 1, free_eps: 2,
    summary: 'Нэгэн эмнэлгийн эмч нарын амьдрал, хайр, хариуцлагын тухай цуврал (демо).', dir: ['Демо найруулагч'], cast: [], episodes: [CLIP.e, CLIP.b, CLIP.d] },
];

if (!one('SELECT 1 FROM movies LIMIT 1')) {
  const gid = Object.fromEntries(all('SELECT id, slug FROM genres').map((g) => [g.slug, g.id]));
  const person = (name) => { run('INSERT OR IGNORE INTO people(name) VALUES (?)', name); return one('SELECT id FROM people WHERE name=?', name).id; };
  tx(() => {
    DEMO.forEach((m, i) => {
      const t = new Date(Date.now() - (DEMO.length - i) * 86400000).toISOString();
      const id = run(`INSERT INTO movies(slug,title,title_mn,title_en,summary,description,year,country,duration_min,age_rating,kind,language,is_mongolian,is_ai,ai_tools,creator_name,mn_category,
        is_premium,status,hue,scene,license,rights_confirmed,is_demo,quality,created_at,published_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'published',?,?,?,1,?,?,?,?)`,
        m.slug, m.title, m.title_mn || m.title, m.title_en, m.summary,
        m.demo === 0 ? `${m.summary} Blender Foundation-ийн нээлттэй лицензтэй кино.` : `${m.summary} Энэ бол платформын ажиллагааг харуулах ДЕМО бүтээл бөгөөд жишээ видео ашигласан.`,
        m.year, m.country, m.dur, m.age, m.kind || 'movie', m.mn ? 'mn' : 'en', m.mn || 0, m.ai || 0, m.ai_tools || null, m.ai ? 'OD CINEMA демо' : null, m.mncat || null,
        m.premium || 0, m.hue, m.scene, m.license || 'Демо контент', m.demo === 0 ? 0 : 1, '1080p', t, t).lastInsertRowid;
      if (m.free_eps) run('UPDATE movies SET free_episodes=? WHERE id=?', m.free_eps, id);
      m.g.forEach((g) => run('INSERT INTO movie_genres VALUES (?,?)', id, gid[g]));
      m.dir.forEach((d) => run('INSERT INTO movie_cast(movie_id,person_id,role) VALUES (?,?,?)', id, person(d), 'director'));
      m.cast.forEach((c, k) => run('INSERT INTO movie_cast(movie_id,person_id,role,sort) VALUES (?,?,?,?)', id, person(c), 'actor', k));
      if (m.video) {
        run("INSERT INTO video_files(movie_id,kind,source,location,mime,created_at) VALUES (?,'main','external',?,'video/mp4',?)", id, m.video, t);
        run("INSERT INTO video_files(movie_id,kind,source,location,mime,created_at) VALUES (?,'trailer','external',?,'video/mp4',?)", id, m.trailer || m.video, t);
      }
      if (m.episodes) {
        const sid = run('INSERT INTO seasons(movie_id,number,title) VALUES (?,1,?)', id, '1-р улирал').lastInsertRowid;
        m.episodes.forEach((url, k) => {
          const eid = run('INSERT INTO episodes(season_id,number,title,duration_min) VALUES (?,?,?,?)', sid, k + 1, `${k + 1}-р анги`, 1).lastInsertRowid;
          run("INSERT INTO video_files(movie_id,episode_id,kind,source,location,mime,created_at) VALUES (?,?,'main','external',?,'video/mp4',?)", id, eid, url, t);
        });
        run("INSERT INTO video_files(movie_id,kind,source,location,mime,created_at) VALUES (?,'trailer','external',?,'video/mp4',?)", id, m.episodes[0], t);
      }
    });
  });
  const hero = ['sintel', 'oddyn-hoorondokh-zahidal', 'munkh-tengeriin-dor', 'tears-of-steel'].map((s) => one('SELECT id FROM movies WHERE slug=?', s).id);
  run("UPDATE settings SET value=? WHERE key='hero_ids'", JSON.stringify(hero));
}

export function getSetting(key) { const r = one('SELECT value FROM settings WHERE key=?', key); return r ? JSON.parse(r.value) : undefined; }
export function allSettings() { return Object.fromEntries(all('SELECT key, value FROM settings').map((r) => [r.key, JSON.parse(r.value)])); }
export function setSetting(key, value) { run('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value)); }
