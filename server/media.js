// Uploads (chunked + resumable), protected video delivery (signed URLs, Range), FFmpeg → HLS, subtitles, images.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { route } from './router.js';
import { ROOT, config } from './config.js';
import { one, all, run, now, getSetting } from './db.js';
import { fail, str, int, need, can, hasPremium, isLocked, rand, card, MOVIE_SELECT, rateLimit, notify } from './lib.js';

const STORE = process.env.STORAGE_DIR || path.join(ROOT, 'storage');
const DIRS = { tmp: 'tmp', video: 'video', image: 'image', subtitle: 'subtitle', receipt: 'receipt', hls: 'hls' };
for (const d of Object.values(DIRS)) fs.mkdirSync(path.join(STORE, d), { recursive: true });

const MB = 1024 * 1024;
const CHUNK = 8 * MB;
const KINDS = {
  video: { ext: () => getSetting('allowed_video_ext'), max: () => getSetting('upload_max_mb') * MB, perm: 'upload' },
  image: { ext: () => ['jpg', 'jpeg', 'png', 'webp'], max: () => getSetting('image_max_mb') * MB },
  subtitle: { ext: () => ['vtt', 'srt'], max: () => 2 * MB, perm: 'upload' },
  receipt: { ext: () => ['jpg', 'jpeg', 'png', 'webp', 'pdf'], max: () => 10 * MB },
};

// File signature check: the extension alone is never trusted.
function sniff(file, ext) {
  const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(64); fs.readSync(fd, b, 0, 64, 0); fs.closeSync(fd);
  const s = b.toString('latin1');
  switch (ext) {
    case 'mp4': case 'm4v': case 'mov': return ['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(s.slice(4, 8));
    case 'webm': case 'mkv': return b.readUInt32BE(0) === 0x1a45dfa3;
    case 'jpg': case 'jpeg': return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'png': return b.readUInt32BE(0) === 0x89504e47;
    case 'webp': return s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP';
    case 'pdf': return s.startsWith('%PDF');
    case 'vtt': return s.replace(/^\uFEFF|^ï»¿/, '').startsWith('WEBVTT');
    case 'srt': { const t = fs.readFileSync(file, 'utf8'); return t.includes('-->') && !/<script/i.test(t); }
    default: return false;
  }
}

route('POST', '/api/uploads', (ctx) => {
  const u = need(ctx);
  const kind = ctx.body.kind;
  const K = KINDS[kind] || fail(422, 'Файлын төрөл буруу');
  if (K.perm) need(ctx, K.perm);
  rateLimit(`upl:${u.id}`, 60, 3600000);
  const filename = str(ctx.body.filename, { name: 'Файлын нэр', required: true, max: 200 });
  const ext = (filename.split('.').pop() || '').toLowerCase();
  if (!K.ext().includes(ext)) fail(422, `Зөвшөөрөгдөх төрөл: ${K.ext().join(', ')}`);
  const size = int(ctx.body.size, { min: 1, max: K.max(), name: `Файлын хэмжээ (≤ ${Math.round(K.max() / MB)}MB)` });
  if (one("SELECT count(*) n FROM uploads WHERE user_id=? AND status='uploading'", u.id).n >= 6) fail(429, 'Зэрэг байршуулж буй файл хэт олон байна');
  const id = rand(16);
  run('INSERT INTO uploads(id,user_id,kind,filename,ext,size,path,created_at) VALUES (?,?,?,?,?,?,?,?)', id, u.id, kind, filename, ext, size, path.join(DIRS.tmp, `${id}.part`), now());
  fs.writeFileSync(path.join(STORE, DIRS.tmp, `${id}.part`), '');
  return { id, chunk_size: CHUNK, received: 0 };
});

const ownUpload = (ctx) => {
  const u = need(ctx);
  const up = one('SELECT * FROM uploads WHERE id=?', ctx.params.id);
  if (!up || up.user_id !== u.id) fail(404, 'Upload олдсонгүй');
  return up;
};
route('GET', '/api/uploads/:id', (ctx) => { const up = ownUpload(ctx); return { id: up.id, received: up.received, size: up.size, status: up.status, chunk_size: CHUNK }; });
route('DELETE', '/api/uploads/:id', (ctx) => {
  const up = ownUpload(ctx);
  if (up.status === 'uploading') { fs.rmSync(path.join(STORE, up.path), { force: true }); run("UPDATE uploads SET status='cancelled' WHERE id=?", up.id); }
});

route('PUT', '/api/uploads/:id', async (ctx) => {
  const up = ownUpload(ctx);
  if (up.status !== 'uploading') fail(409, 'Энэ upload дууссан эсвэл цуцлагдсан');
  const offset = int(ctx.query.offset, { min: 0, name: 'offset' });
  if (offset !== up.received) fail(409, 'Offset зөрүүтэй', { received: up.received });
  const file = path.join(STORE, up.path);
  // Partial chunk left by a dropped connection is truncated back to the committed size.
  fs.truncateSync(file, up.received);
  const max = Math.min(CHUNK, up.size - up.received);
  let got = 0;
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(file, { flags: 'a' });
    ctx.req.on('data', (c) => { got += c.length; if (got > max) { ctx.req.destroy(); ws.destroy(); reject(new Error('too big')); } else ws.write(c); });
    ctx.req.on('end', () => ws.end(resolve));
    ctx.req.on('error', reject);
    ws.on('error', reject);
  }).catch(() => fail(413, 'Chunk хэт том эсвэл тасарсан'));
  const received = up.received + got;
  run('UPDATE uploads SET received=? WHERE id=?', received, up.id);
  if (received < up.size) return { received, status: 'uploading' };
  if (!sniff(file, up.ext)) { fs.rmSync(file, { force: true }); run("UPDATE uploads SET status='rejected' WHERE id=?", up.id); fail(422, 'Файлын агуулга түүний төрөлтэй таарахгүй байна'); }
  const final = path.join(DIRS[up.kind], `${up.id}.${up.ext}`);
  fs.renameSync(file, path.join(STORE, final));
  run("UPDATE uploads SET status='complete', path=? WHERE id=?", final, up.id);
  return { received, status: 'complete' };
}, { raw: true });

/** Claim a completed upload for a record. Returns the stored file name (never a user-controlled path). */
export function attachUpload(user, uploadId, kind) {
  const up = one('SELECT * FROM uploads WHERE id=?', String(uploadId || ''));
  if (!up || (up.user_id !== user.id && !can(user, 'movies.manage'))) fail(422, 'Файл олдсонгүй');
  if (up.kind !== kind) fail(422, 'Файлын төрөл таарахгүй');
  if (up.status !== 'complete' && up.status !== 'attached') fail(422, 'Файл бүрэн байршаагүй байна');
  run("UPDATE uploads SET status='attached' WHERE id=?", up.id);
  return path.basename(up.path);
}

// ---------- images & receipts ----------
const IMG_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
function sendFile(res, file, type, cache = 'public, max-age=86400') {
  let st; try { st = fs.statSync(file); } catch { fail(404, 'Файл олдсонгүй'); }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': cache });
  fs.createReadStream(file).pipe(res);
}
route('GET', '/media/img/:file', (ctx) => {
  const f = ctx.params.file;
  if (!/^[\w-]+\.(jpg|jpeg|png|webp)$/.test(f)) fail(404, 'Олдсонгүй');
  sendFile(ctx.res, path.join(STORE, DIRS.image, f), IMG_MIME[f.split('.').pop()]);
});
export function sendReceipt(res, file) {
  if (!/^[\w-]+\.(jpg|jpeg|png|webp|pdf)$/.test(file)) fail(404, 'Олдсонгүй');
  res.setHeader('Content-Disposition', 'inline');
  sendFile(res, path.join(STORE, DIRS.receipt, file), IMG_MIME[file.split('.').pop()], 'private, no-store');
}
route('GET', '/media/sub/:id', (ctx) => {
  const s = one('SELECT * FROM subtitles WHERE id=?', int(String(ctx.params.id).replace(/\.vtt$/, ''))) || fail(404, 'Олдсонгүй');
  let text = fs.readFileSync(path.join(STORE, DIRS.subtitle, s.path), 'utf8').replace(/^\uFEFF/, '');
  if (s.path.endsWith('.srt')) text = 'WEBVTT\n\n' + text.replace(/\r/g, '').replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2');
  ctx.res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  ctx.res.end(text);
});

// ---------- signed video URLs ----------
const sign = (payload) => { const p = Buffer.from(JSON.stringify(payload)).toString('base64url'); return `${p}.${crypto.createHmac('sha256', config.appKey).update(p).digest('base64url')}`; };
function verify(token) {
  const [p, sig] = String(token).split('.');
  if (!p || !sig) return null;
  const want = crypto.createHmac('sha256', config.appKey).update(p).digest('base64url');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  const data = JSON.parse(Buffer.from(p, 'base64url').toString());
  return data.exp > Date.now() ? data : null;
}
const tokenFor = (fileId, userId) => sign({ f: fileId, u: userId, exp: Date.now() + 6 * 3600000 });

route('GET', '/stream/:token', (ctx) => {
  const t = verify(ctx.params.token) || fail(403, 'Хугацаа дууссан холбоос');
  const v = one("SELECT * FROM video_files WHERE id=? AND source='local'", t.f) || fail(404, 'Видео олдсонгүй');
  const file = path.join(STORE, DIRS.video, path.basename(v.location));
  let st; try { st = fs.statSync(file); } catch { fail(404, 'Видео файл олдсонгүй'); }
  const range = ctx.req.headers.range;
  const headers = { 'Content-Type': v.mime || 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' };
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m && m[1] ? Number(m[1]) : 0, end = m && m[2] ? Number(m[2]) : st.size - 1;
    if (m && !m[1] && m[2]) { start = st.size - Number(m[2]); end = st.size - 1; }
    if (start >= st.size || start > end) { ctx.res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return ctx.res.end(); }
    end = Math.min(end, st.size - 1);
    ctx.res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(ctx.res);
  } else {
    ctx.res.writeHead(200, { ...headers, 'Content-Length': st.size });
    fs.createReadStream(file).pipe(ctx.res);
  }
});
route('GET', '/hls/:token/:name', (ctx) => {
  const t = verify(ctx.params.token) || fail(403, 'Хугацаа дууссан холбоос');
  if (!/^[\w-]+\.(m3u8|ts)$/.test(ctx.params.name)) fail(404, 'Олдсонгүй');
  const v = one("SELECT * FROM video_files WHERE id=? AND hls_status='ready'", t.f) || fail(404, 'HLS олдсонгүй');
  sendFile(ctx.res, path.join(STORE, DIRS.hls, v.hls_dir, ctx.params.name), ctx.params.name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t', 'private, max-age=3600');
});

function sourcesFor(files, user) {
  const premium = hasPremium(user);
  // Free users get ≤720p when a lower version exists (premium perk: all qualities).
  let list = files;
  if (!premium) { const low = files.filter((f) => !f.height || f.height <= 720); if (low.length) list = low; }
  return list.sort((a, b) => (b.height || 0) - (a.height || 0)).flatMap((f) => {
    if (f.source === 'external') return [{ type: f.location.endsWith('.m3u8') ? 'hls' : 'mp4', url: f.location, height: f.height }];
    const tok = tokenFor(f.id, user.id), out = [];
    if (f.hls_status === 'ready') out.push({ type: 'hls', url: `/hls/${tok}/index.m3u8`, height: f.height });
    out.push({ type: 'mp4', url: `/stream/${tok}`, height: f.height });
    return out;
  });
}

route('GET', '/api/play/:slug', (ctx) => {
  const u = need(ctx);
  const m = one(`${MOVIE_SELECT} WHERE m.slug=?`, ctx.params.slug) || fail(404, 'Кино олдсонгүй');
  const staff = can(u, 'movies.manage') || can(u, 'uploads.review');
  if (m.status !== 'published' && m.uploader_id !== u.id && !staff) fail(404, 'Кино олдсонгүй');
  const episodes = all('SELECT e.*, s.number season FROM episodes e JOIN seasons s ON s.id=e.season_id WHERE s.movie_id=? ORDER BY s.number, e.number', m.id);
  let epId = 0;
  if (episodes.length) {
    const want = int(ctx.query.ep, { def: 0 });
    const resume = one('SELECT episode_id FROM watch_progress WHERE user_id=? AND movie_id=? AND episode_id>0 ORDER BY updated_at DESC LIMIT 1', u.id, m.id);
    epId = episodes.find((e) => e.id === want)?.id || resume?.episode_id || episodes[0].id;
  }
  if (isLocked(m, u, episodes.length ? episodes.findIndex((e) => e.id === epId) : Infinity)) {
    fail(402, episodes.length && m.free_episodes ? `Энэ анги зөвхөн Premium хэрэглэгчдэд. Эхний ${m.free_episodes} анги үнэгүй.` : 'Энэ кино зөвхөн Premium хэрэглэгчдэд', { premium_required: true });
  }
  const files = all(`SELECT * FROM video_files WHERE movie_id=? AND kind='main' AND ${epId ? 'episode_id=?' : 'episode_id IS NULL'}`, ...(epId ? [m.id, epId] : [m.id]));
  if (!files.length) fail(404, 'Энэ кинонд видео файл хараахан байршаагүй байна');
  const idx = episodes.findIndex((e) => e.id === epId);
  return {
    movie: card(m), episode_id: epId, episodes: episodes.map((e, i) => ({ id: e.id, season: e.season, number: e.number, title: e.title, locked: isLocked(m, u, i), progress: one('SELECT position,duration,completed FROM watch_progress WHERE user_id=? AND movie_id=? AND episode_id=?', u.id, m.id, e.id) || null })),
    next_episode: idx >= 0 && episodes[idx + 1] ? episodes[idx + 1].id : null,
    sources: sourcesFor(files, u),
    subtitles: all(`SELECT id,lang,label FROM subtitles WHERE movie_id=? AND (episode_id IS NULL OR episode_id=?)`, m.id, epId || null).map((s) => ({ ...s, url: `/media/sub/${s.id}.vtt` })),
    progress: one('SELECT position,duration,completed FROM watch_progress WHERE user_id=? AND movie_id=? AND episode_id=?', u.id, m.id, epId) || null,
    processing: files.some((f) => f.hls_status === 'processing'),
  };
});

route('GET', '/api/trailer/:id', (ctx) => {
  const v = one("SELECT v.* FROM video_files v JOIN movies m ON m.id=v.movie_id WHERE v.movie_id=? AND v.kind='trailer' AND m.status='published' ORDER BY v.id DESC LIMIT 1", int(ctx.params.id)) || fail(404, 'Trailer олдсонгүй');
  if (v.source === 'external') { ctx.res.writeHead(302, { Location: v.location }); return ctx.res.end(); }
  ctx.res.writeHead(302, { Location: `/stream/${tokenFor(v.id, 0)}` }); ctx.res.end();
});

route('POST', '/api/progress', (ctx) => {
  const u = need(ctx);
  rateLimit(`prog:${u.id}`, 120, 60000);
  const movieId = int(ctx.body.movie_id), ep = int(ctx.body.episode_id, { def: 0, min: 0 });
  const pos = Math.max(0, Number(ctx.body.position) || 0), dur = Math.max(0, Number(ctx.body.duration) || 0);
  if (!one("SELECT 1 FROM movies WHERE id=? AND status='published'", movieId)) fail(404, 'Кино олдсонгүй');
  const prev = one('SELECT updated_at FROM watch_progress WHERE user_id=? AND movie_id=? AND episode_id=?', u.id, movieId, ep);
  const t = now();
  run(`INSERT INTO watch_progress(user_id,movie_id,episode_id,position,duration,completed,started_at,updated_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id,movie_id,episode_id) DO UPDATE SET position=excluded.position, duration=excluded.duration, completed=excluded.completed, updated_at=excluded.updated_at`,
    u.id, movieId, ep, pos, dur, dur > 0 && pos / dur > 0.92 ? 1 : 0, t, t);
  // One view per user per movie per 30 minutes of inactivity.
  if (!prev || Date.now() - Date.parse(prev.updated_at) > 30 * 60000) {
    run('INSERT INTO views_log(movie_id,user_id,created_at) VALUES (?,?,?)', movieId, u.id, t);
    run('UPDATE movies SET views=views+1 WHERE id=?', movieId);
  }
});

// ---------- FFmpeg processing queue ----------
let ffmpegOk = null;
const hasFfmpeg = () => new Promise((res) => {
  if (ffmpegOk !== null) return res(ffmpegOk);
  const p = spawn(config.ffmpeg, ['-version']);
  p.on('error', () => res((ffmpegOk = false)));
  p.on('exit', (c) => res((ffmpegOk = c === 0)));
});
export const ffmpegStatus = () => hasFfmpeg();
const queue = [];
let busy = false;
export function queueProcessing(videoId) { queue.push(videoId); setImmediate(drain); }
async function drain() {
  if (busy || !queue.length) return;
  busy = true;
  const id = queue.shift();
  try { await processVideo(id); } catch (e) { console.error('[ffmpeg]', e); run("UPDATE video_files SET hls_status='failed', error=? WHERE id=?", String(e.message).slice(0, 500), id); }
  busy = false;
  drain();
}
async function processVideo(id) {
  const v = one("SELECT * FROM video_files WHERE id=? AND source='local'", id);
  if (!v) return;
  if (!(await hasFfmpeg())) { run("UPDATE video_files SET hls_status='unavailable', error='FFmpeg суулгаагүй: эх MP4 файлаар тоглуулна' WHERE id=?", id); return; }
  run("UPDATE video_files SET hls_status='processing', error=NULL WHERE id=?", id);
  const src = path.join(STORE, DIRS.video, path.basename(v.location));
  const dir = `v${id}`, out = path.join(STORE, DIRS.hls, dir);
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  const args = ['-y', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-vf', "scale=-2:'min(1080,ih)'",
    '-c:a', 'aac', '-b:a', '128k', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_filename', path.join(out, 'seg_%05d.ts'), path.join(out, 'index.m3u8')];
  const log = await new Promise((resolve, reject) => {
    let err = '';
    const p = spawn(config.ffmpeg, args);
    p.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
    p.on('error', reject);
    p.on('exit', (c) => (c === 0 ? resolve(err) : reject(new Error(`ffmpeg exit ${c}: ${err.slice(-400)}`))));
  });
  const h = log.match(/Video:.*?(\d{3,4})x(\d{3,4})/);
  const d = log.match(/Duration: (\d+):(\d+):(\d+)/);
  run("UPDATE video_files SET hls_status='ready', hls_dir=?, height=COALESCE(height, ?) WHERE id=?", dir, h ? Math.min(Number(h[2]), 1080) : null, id);
  if (d && v.kind === 'main' && !v.episode_id) run('UPDATE movies SET duration_min=COALESCE(duration_min, ?) WHERE id=?', Math.max(1, Math.round((+d[1] * 3600 + +d[2] * 60 + +d[3]) / 60)), v.movie_id);
  // Thumbnail → backdrop when the uploader did not supply one.
  const m = one('SELECT backdrop, uploader_id, title FROM movies WHERE id=?', v.movie_id);
  if (!m.backdrop && v.kind === 'main') {
    const thumb = `${rand(12)}.jpg`;
    await new Promise((r) => { const p = spawn(config.ffmpeg, ['-y', '-ss', '10', '-i', src, '-frames:v', '1', '-vf', 'scale=1280:-2', path.join(STORE, DIRS.image, thumb)]); p.on('exit', r); p.on('error', r); });
    if (fs.existsSync(path.join(STORE, DIRS.image, thumb))) run('UPDATE movies SET backdrop=? WHERE id=?', thumb, v.movie_id);
  }
  if (m.uploader_id) notify(m.uploader_id, 'Видео боловсруулалт дууслаа', `${m.title} — HLS хувилбар бэлэн боллоо.`, '/profile', 'video');
}
// Re-queue anything interrupted by a restart.
for (const v of all("SELECT id FROM video_files WHERE source='local' AND hls_status IN ('none','processing')")) queueProcessing(v.id);
export { tokenFor };
