// End-to-end acceptance test against a throwaway DB. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'odc-test-'));
const DB = path.join(TMP, 'test.db');
const PORT = 3900 + (process.pid % 90);
const BASE = `http://localhost:${PORT}`;
let srv;

function client() {
  let cookie = '', csrf = 'anon';
  const call = async (p, { method = 'GET', body, raw, headers = {} } = {}) => {
    const r = await fetch(BASE + p, { method, redirect: 'manual', headers: { cookie, 'x-csrf-token': csrf, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
    return { status: r.status, data };
  };
  call.refresh = async () => { const r = await call('/api/me'); csrf = r.data.csrf; return r.data.user; };
  call.setCsrf = (v) => (csrf = v);
  return call;
}

before(async () => {
  srv = spawn(process.execPath, ['server/server.js'], { cwd: ROOT, env: { ...process.env, DB_FILE: DB, STORAGE_DIR: TMP, PORT: String(PORT), ADMIN_EMAIL: 'root@test.local', ADMIN_PASSWORD: 'Root12345', ANTHROPIC_API_KEY: '', QPAY_CLIENT_ID: '', STRIPE_SECRET_KEY: '' }, stdio: 'pipe' });
  srv.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/config'); return; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  throw new Error('server did not start');
});
after(async () => { const exited = new Promise((r) => srv.once('exit', r)); srv.kill(); await exited; fs.rmSync(TMP, { recursive: true, force: true }); });

const admin = client(), user = client(), anon = client();

test('pages, SEO and catalog', async () => {
  const home = await anon('/movie/sintel');
  assert.match(home.data, /<title>Sintel \(2010\)/);
  assert.match(home.data, /application\/ld\+json/);
  const r = await anon('/api/movies?genre=scifi&sort=new');
  assert.ok(r.data.total >= 3);
  const empty = await anon('/api/movies?q=zzzzqqq');
  assert.equal(empty.data.total, 0);
  assert.equal((await anon('/api/nope')).status, 404);
});

test('auth: register, login, CSRF, admin route protection', async () => {
  const bad = await user('/api/auth/register', { method: 'POST', body: { name: 'Bat', email: 'bat@test.local', password: 'short', password2: 'short', terms: true } });
  assert.equal(bad.status, 422);
  const ok = await user('/api/auth/register', { method: 'POST', body: { name: 'Бат', email: 'bat@test.local', password: 'Kino12345', password2: 'Kino12345', terms: true } });
  assert.equal(ok.status, 200);
  const me = await user.refresh();
  assert.equal(me.subscription.state, 'FREE');
  user.setCsrf('wrong');
  assert.equal((await user('/api/movies/1/like', { method: 'POST', body: {} })).status, 403, 'bad CSRF rejected');
  await user.refresh();
  assert.equal((await user('/api/admin/stats')).status, 403, 'normal user cannot reach admin API');
  assert.equal((await admin('/api/auth/login', { method: 'POST', body: { email: 'root@test.local', password: 'nope' } })).status, 401);
  assert.equal((await admin('/api/auth/login', { method: 'POST', body: { email: 'root@test.local', password: 'Root12345' } })).status, 200);
  await admin.refresh();
  assert.equal((await admin('/api/admin/stats')).status, 200);
});

test('upload → approval → play → progress/resume', async () => {
  assert.equal((await user('/api/uploads', { method: 'POST', body: { kind: 'video', filename: 'a.mp4', size: 100 } })).status, 403, 'needs upload permission');
  const uid = (await admin('/api/admin/users?q=bat')).data.items[0].id;
  await admin(`/api/admin/users/${uid}`, { method: 'PUT', body: { can_upload: true } });
  await user.refresh();
  // fake-but-valid MP4 header: ftyp box
  const buf = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(9000, 1)]);
  const up = await user('/api/uploads', { method: 'POST', body: { kind: 'video', filename: 'film.mp4', size: buf.length } });
  assert.equal(up.status, 200);
  const half = 4000;
  assert.equal((await user(`/api/uploads/${up.data.id}?offset=0`, { method: 'PUT', raw: buf.subarray(0, half), headers: { 'content-type': 'application/octet-stream' } })).data.received, half);
  assert.equal((await user(`/api/uploads/${up.data.id}?offset=0`, { method: 'PUT', raw: buf.subarray(0, half) })).status, 409, 'wrong offset rejected (resume uses server offset)');
  const fin = await user(`/api/uploads/${up.data.id}?offset=${half}`, { method: 'PUT', raw: buf.subarray(half) });
  assert.equal(fin.data.status, 'complete');
  // a .mp4 that is really text is rejected
  const fake = await user('/api/uploads', { method: 'POST', body: { kind: 'video', filename: 'x.mp4', size: 20 } });
  assert.equal((await user(`/api/uploads/${fake.data.id}?offset=0`, { method: 'PUT', raw: Buffer.from('<script>alert(1)</script>').subarray(0, 20) })).status, 422);

  const mv = await user('/api/movies', { method: 'POST', body: { title: 'Миний кино', summary: 'Туршилтын кино', genres: ['drama'], rights_confirmed: true, submit: true, video_upload: up.data.id, is_premium: true } });
  assert.equal(mv.status, 200);
  assert.equal(mv.data.status, 'pending');
  assert.equal((await anon(`/api/movies/${mv.data.slug}`)).status, 404, 'pending movie is not public');
  const rej = await admin(`/api/admin/movies/${mv.data.id}/review`, { method: 'POST', body: { action: 'reject', reason: 'Постер дутуу байна' } });
  assert.equal(rej.status, 200);
  assert.ok((await user('/api/notifications')).data.some((n) => n.title.includes('татгалзагдлаа')));
  await user(`/api/movies/${mv.data.id}/submit`, { method: 'POST', body: {} });
  await admin(`/api/admin/movies/${mv.data.id}/review`, { method: 'POST', body: { action: 'approve' } });
  const pub = await anon(`/api/movies/${mv.data.slug}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.is_premium, false, 'uploader cannot self-mark premium');

  const play = await user(`/api/play/${mv.data.slug}`);
  assert.equal(play.status, 200);
  const src = play.data.sources.find((s) => s.type === 'mp4').url;
  const ranged = await fetch(BASE + src, { headers: { range: 'bytes=0-99' } });
  assert.equal(ranged.status, 206);
  assert.equal((await fetch(BASE + src.replace(/.$/, 'x'))).status, 403, 'tampered stream token rejected');

  await user('/api/progress', { method: 'POST', body: { movie_id: mv.data.id, position: 2700, duration: 7200 } });
  const again = await user(`/api/play/${mv.data.slug}`);
  assert.equal(again.data.progress.position, 2700, 'resume position stored');
  assert.ok((await user('/api/home')).data.continue.some((m) => m.id === mv.data.id), 'continue watching row');
  assert.ok((await user('/api/my/history')).data.length >= 1);
  assert.equal((await user('/api/movies/1/watchlist', { method: 'POST', body: {} })).data.in_list, true);
  assert.equal((await user('/api/my/list')).data.later.length, 1);
});

test('AI search falls back to rules without an API key and only returns catalog movies', async () => {
  const r = await anon('/api/ai/search', { method: 'POST', body: { q: 'Гэр бүлээрээ үзэж болох инээдмийн кино' } });
  assert.equal(r.data.source, 'rules');
  assert.ok(r.data.movies.length > 0);
  assert.ok(r.data.movies.every((m) => m.genres.some((g) => g.slug === 'comedy')));
  assert.equal((await user('/api/ai/metadata', { method: 'POST', body: { title: 'x' } })).status, 503, 'metadata says AI not configured');
});

test('premium gating + payments: demo mode, bank transfer, admin approval, idempotency, expiry', async () => {
  const premiumSlug = 'munkh-tengeriin-dor';
  assert.equal((await user(`/api/play/${premiumSlug}`)).status, 402, 'free user blocked from premium movie');
  // Premium series with 2 free episodes: 1-2 play, 3 is locked, and the lock shows in the lists.
  const ser = (await user('/api/movies/hotyn-zurh')).data, eps = ser.seasons[0].episodes;
  assert.deepEqual(eps.map((e) => e.locked), [false, false, true]);
  assert.equal(ser.me.can_watch, true);
  assert.equal((await user(`/api/play/hotyn-zurh?ep=${eps[1].id}`)).status, 200, 'free episode plays');
  const locked = await user(`/api/play/hotyn-zurh?ep=${eps[2].id}`);
  assert.equal(locked.status, 402); assert.equal(locked.data.premium_required, true);
  const q = await user('/api/payments/checkout', { method: 'POST', body: { method: 'qpay' } });
  assert.equal(q.status, 503); assert.equal(q.data.demo, true, 'QPay without config = DEMO MODE, no fake success');
  assert.equal((await user('/api/payments/checkout', { method: 'POST', body: { method: 'card' } })).status, 503);
  assert.equal((await user('/api/payments/checkout', { method: 'POST', body: { method: 'bank' } })).status, 503, 'bank needs admin account details');
  await admin('/api/admin/settings', { method: 'PUT', body: { bank: { bank_name: 'Тест банк', holder: 'OD CINEMA ХХК', account: '5000000000', iban: '', note: '' } } });
  const o = await user('/api/payments/checkout', { method: 'POST', body: { method: 'bank', amount: 1 } });
  assert.equal(o.status, 200);
  assert.equal(o.data.amount, 3000, 'price comes from server, not client');
  assert.equal(o.data.bank.reference, o.data.order_number, 'unique transfer reference');
  const again = await user('/api/payments/checkout', { method: 'POST', body: { method: 'bank' } });
  assert.equal(again.data.order_number, o.data.order_number, 'open order reused');

  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
  const up = await user('/api/uploads', { method: 'POST', body: { kind: 'receipt', filename: 'r.png', size: png.length } });
  await user(`/api/uploads/${up.data.id}?offset=0`, { method: 'PUT', raw: png });
  const sent = await user(`/api/payments/${o.data.order_number}/receipt`, { method: 'POST', body: { upload_id: up.data.id } });
  assert.equal(sent.data.status, 'reviewing');
  assert.equal((await user('/api/me')).data.user.premium, false, 'receipt alone does not activate premium');
  assert.equal((await user(`/api/play/${premiumSlug}`)).status, 402);
  assert.equal((await user('/payment/success')).status, 200);
  assert.equal((await user(`/api/payments/${o.data.order_number}`)).data.status, 'reviewing', 'visiting success page grants nothing');

  const txId = (await admin(`/api/admin/payments?q=${o.data.order_number}`)).data.items[0].id;
  assert.equal((await user(`/api/admin/payments/${txId}/approve`, { method: 'POST', body: { note: 'hack' } })).status, 403);
  const ap = await admin(`/api/admin/payments/${txId}/approve`, { method: 'POST', body: { note: 'Банкны хуулгаар шалгав' } });
  assert.equal(ap.data.activated, true);
  const dup = await admin(`/api/admin/payments/${txId}/approve`, { method: 'POST', body: { note: 'дахин' } });
  assert.equal(dup.data.already, true, 'double approval does not extend twice');
  const me = (await user('/api/me')).data.user;
  assert.equal(me.subscription.state, 'ACTIVE');
  assert.ok(me.subscription.days_left === 30 || me.subscription.days_left === 31);
  assert.equal((await user(`/api/play/${premiumSlug}`)).status, 200, 'premium unlocks');
  assert.equal((await user(`/api/play/hotyn-zurh?ep=${eps[2].id}`)).status, 200, 'premium unlocks later episodes');
  const st = (await admin('/api/admin/payments/stats')).data;
  assert.equal(st.total.s, 3000);
  assert.equal(st.active_premium, 1);

  // 30-day expiry: move the subscription into the past and run the sweep through the DB module.
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(DB);
  db.prepare("UPDATE user_subscriptions SET expires_at=?, starts_at=?").run(new Date(Date.now() - 1000).toISOString(), new Date(Date.now() - 31 * 86400000).toISOString());
  db.close();
  const me2 = (await user('/api/me')).data.user;
  assert.equal(me2.subscription.state, 'EXPIRED', 'access ends after 30 days');
  assert.equal((await user(`/api/play/${premiumSlug}`)).status, 402);
});
