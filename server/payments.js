// Premium subscriptions: QPay v2, card via hosted checkout (Stripe adapter), manual bank transfer with admin review.
// Rules: price comes from the DB plan, never the browser; activation is idempotent (UNIQUE transaction_id + status check in one DB transaction);
// "paid" is set only from provider-verified data or an admin approval. With no provider configured the method reports DEMO MODE and cannot succeed.
import crypto from 'node:crypto';
import { route } from './router.js';
import { config } from './config.js';
import { one, all, run, now, tx, getSetting } from './db.js';
import { fail, str, int, need, can, rateLimit, notify, notifyAdmins, audit, img } from './lib.js';
import { attachUpload, sendReceipt } from './media.js';

const plan = () => one('SELECT * FROM subscription_plans WHERE is_active=1 ORDER BY id LIMIT 1') || fail(503, 'Premium багц идэвхгүй байна');
const methodOn = (code) => Boolean(one('SELECT is_enabled FROM payment_methods WHERE code=?', code)?.is_enabled);
const plog = (txId, action, by, details) => run('INSERT INTO payment_audit_logs(transaction_id,action,performed_by,details,created_at) VALUES (?,?,?,?,?)', txId, action, by ?? null, details ? JSON.stringify(details) : null, now());
const addDays = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString();
function orderNumber() {
  for (;;) {
    const d = new Date(), n = `OD${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}${crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6)}`;
    if (!one('SELECT 1 FROM payment_transactions WHERE order_number=?', n)) return n;
  }
}

/** Mark a transaction paid and grant/extend Premium exactly once. */
export function activate(txId, by, details) {
  return tx(() => {
    const t = one('SELECT * FROM payment_transactions WHERE id=?', txId) || fail(404, 'Төлбөр олдсонгүй');
    if (t.status === 'paid') return { already: true };
    // 'expired' is allowed: a provider-confirmed payment that lands after our local order TTL is still real money.
    if (!['pending', 'reviewing', 'expired'].includes(t.status)) fail(409, `Энэ төлбөрийн төлөв (${t.status}) баталгаажуулах боломжгүй`);
    const p = one('SELECT * FROM subscription_plans WHERE id=?', t.plan_id);
    const latest = one("SELECT expires_at FROM user_subscriptions WHERE user_id=? AND status='active' AND expires_at>? ORDER BY expires_at DESC LIMIT 1", t.user_id, now());
    const start = latest ? latest.expires_at : now();
    const expires = addDays(start, p.duration_days);
    run("INSERT INTO user_subscriptions(user_id,plan_id,transaction_id,status,starts_at,expires_at,created_at) VALUES (?,?,?,'active',?,?,?)", t.user_id, p.id, t.id, start, expires, now());
    run("UPDATE payment_transactions SET status='paid', paid_at=?, provider_transaction_id=COALESCE(?, provider_transaction_id) WHERE id=?", now(), details?.provider_transaction_id ?? null, t.id);
    plog(t.id, 'paid', by, details);
    notify(t.user_id, 'Premium эрх идэвхжлээ', `Таны эрх ${expires.slice(0, 10)} хүртэл хүчинтэй.`, `/payment/success?order=${t.order_number}`, 'billing', `paid:${t.id}`);
    return { activated: true, starts_at: start, expires_at: expires };
  });
}

// ---------------- QPay v2 ----------------
let qpayToken = null;
async function qpay(pathname, body, method = 'POST') {
  if (!qpayToken || qpayToken.exp < Date.now()) {
    const r = await fetch(`${config.qpay.baseUrl}/v2/auth/token`, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${config.qpay.clientId}:${config.qpay.clientSecret}`).toString('base64') } });
    if (!r.ok) throw new Error(`QPay auth ${r.status}`);
    const j = await r.json();
    qpayToken = { token: j.access_token, exp: Date.now() + 50 * 60000 };
  }
  const r = await fetch(`${config.qpay.baseUrl}${pathname}`, { method, headers: { Authorization: `Bearer ${qpayToken.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`QPay ${pathname} ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}
async function qpayCheck(t) {
  if (!t.provider_invoice_id || !config.qpay.configured) return;
  const r = await qpay('/v2/payment/check', { object_type: 'INVOICE', object_id: t.provider_invoice_id, offset: { page_number: 1, page_limit: 100 } });
  const paid = (r.rows || []).filter((x) => x.payment_status === 'PAID');
  const total = paid.reduce((a, x) => a + Number(x.payment_amount || 0), 0);
  if (paid.length && total >= t.amount) activate(t.id, null, { provider: 'qpay', provider_transaction_id: String(paid[0].payment_id), paid_amount: total });
}

// ---------------- Card: Stripe hosted Checkout (PCI handled by the gateway; card data never touches this server) ----------------
async function stripe(pathname, form, method = 'POST', idem) {
  const r = await fetch(`https://api.stripe.com/v1${pathname}`, {
    method, headers: { Authorization: `Bearer ${config.stripe.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded', ...(idem ? { 'Idempotency-Key': idem } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Stripe ${r.status}: ${j.error?.message}`);
  return j;
}
function stripeSessionPaid(t, s) {
  return s && s.payment_status === 'paid' && s.client_reference_id === t.order_number && Number(s.amount_total) === t.amount * 100 && String(s.currency).toUpperCase() === t.currency;
}
export function verifyStripeSignature(raw, header, secret, toleranceSec = 300) {
  const parts = Object.fromEntries(String(header || '').split(',').map((kv) => kv.split('=')).filter((x) => x.length === 2).map(([k, v]) => [k, v]));
  const sigs = String(header || '').split(',').filter((x) => x.startsWith('v1=')).map((x) => x.slice(3));
  if (!parts.t || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > toleranceSec) return false;
  const want = crypto.createHmac('sha256', secret).update(`${parts.t}.${raw}`).digest('hex');
  return sigs.some((s) => s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want)));
}

// ---------------- checkout ----------------
function pub(t) {
  const sub = one('SELECT starts_at, expires_at FROM user_subscriptions WHERE transaction_id=?', t.id);
  const data = t.provider_data ? JSON.parse(t.provider_data) : {};
  const bank = one('SELECT status, admin_note, created_at FROM bank_transfer_requests WHERE transaction_id=?', t.id);
  return {
    order_number: t.order_number, amount: t.amount, currency: t.currency, method: t.payment_method, status: t.status, created_at: t.created_at, paid_at: t.paid_at, expires_at: t.expires_at,
    plan: one('SELECT name, duration_days FROM subscription_plans WHERE id=?', t.plan_id), subscription: sub || null,
    qpay: t.payment_method === 'qpay' ? { qr_image: data.qr_image, qr_text: data.qr_text, short_url: data.qPay_shortUrl, urls: (data.urls || []).map((u) => ({ name: u.name, description: u.description, logo: u.logo, link: u.link })) } : undefined,
    card: t.payment_method === 'card' ? { redirect_url: data.url } : undefined,
    bank: t.payment_method === 'bank' ? { ...getSetting('bank'), reference: t.order_number, request: bank || null } : undefined,
  };
}

route('POST', '/api/payments/checkout', async (ctx) => {
  const u = need(ctx);
  rateLimit(`checkout:${u.id}`, 15, 600000);
  const method = ctx.body.method;
  if (!['qpay', 'card', 'bank'].includes(method)) fail(422, 'Төлбөрийн арга буруу');
  if (!methodOn(method)) fail(403, 'Энэ төлбөрийн арга түр идэвхгүй байна');
  if (method === 'qpay' && !config.qpay.configured) fail(503, 'DEMO MODE: QPay merchant тохиргоо (QPAY_CLIENT_ID, QPAY_CLIENT_SECRET, QPAY_INVOICE_CODE) хийгдээгүй тул төлбөр үүсгэх боломжгүй.', { demo: true });
  if (method === 'card' && !config.stripe.configured) fail(503, 'DEMO MODE: Картын төлбөрийн gateway (STRIPE_SECRET_KEY) тохируулаагүй тул картын төлбөр хүлээн авах боломжгүй.', { demo: true });
  const bank = getSetting('bank');
  if (method === 'bank' && !(bank?.account && bank?.bank_name)) fail(503, 'Админ дансны мэдээллийг хараахан тохируулаагүй байна.', { demo: true });
  const p = plan();
  // Reuse an open order for the same method instead of creating duplicate invoices.
  const open = one("SELECT * FROM payment_transactions WHERE user_id=? AND payment_method=? AND status='pending' AND expires_at>? AND amount=? ORDER BY id DESC LIMIT 1", u.id, method, now(), p.price);
  if (open) return pub(open);
  const ttl = method === 'bank' ? getSetting('bank_ttl_hours') * 3600000 : getSetting('order_ttl_min') * 60000;
  const order = orderNumber();
  const id = run('INSERT INTO payment_transactions(user_id,plan_id,order_number,payment_provider,payment_method,amount,currency,status,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    u.id, p.id, order, { qpay: 'qpay', card: 'stripe', bank: 'manual' }[method], method, p.price, p.currency, 'pending', new Date(Date.now() + ttl).toISOString(), now()).lastInsertRowid;
  plog(id, 'created', u.id, { method, amount: p.price });
  try {
    if (method === 'qpay') {
      const inv = await qpay('/v2/invoice', {
        invoice_code: config.qpay.invoiceCode, sender_invoice_no: order, invoice_receiver_code: String(u.id), invoice_description: `${p.name} ${p.duration_days} хоног (${order})`,
        amount: p.price, callback_url: `${config.publicUrl}/api/payments/qpay/callback?order=${order}`,
      });
      run('UPDATE payment_transactions SET provider_invoice_id=?, provider_data=? WHERE id=?', inv.invoice_id, JSON.stringify({ qr_image: inv.qr_image, qr_text: inv.qr_text, qPay_shortUrl: inv.qPay_shortUrl, urls: inv.urls }), id);
    } else if (method === 'card') {
      const s = await stripe('/checkout/sessions', {
        mode: 'payment', client_reference_id: order, 'metadata[order]': order, customer_email: u.email,
        'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': p.currency.toLowerCase(), 'line_items[0][price_data][unit_amount]': String(p.price * 100),
        'line_items[0][price_data][product_data][name]': `${p.name} — ${p.duration_days} хоног`,
        success_url: `${config.publicUrl}/payment/success?order=${order}`, cancel_url: `${config.publicUrl}/checkout?cancelled=${order}`,
      }, 'POST', order);
      run('UPDATE payment_transactions SET provider_invoice_id=?, provider_data=? WHERE id=?', s.id, JSON.stringify({ url: s.url }), id);
    }
  } catch (e) {
    console.error('[payment]', e.message);
    run("UPDATE payment_transactions SET status='failed' WHERE id=?", id);
    plog(id, 'provider_error', null, { error: e.message.slice(0, 300) });
    fail(502, 'Төлбөрийн үйлчилгээтэй холбогдож чадсангүй. Дахин оролдоно уу.');
  }
  audit(ctx, 'payment.create', order, { method });
  return pub(one('SELECT * FROM payment_transactions WHERE id=?', id));
});

const lastCheck = new Map();
route('GET', '/api/payments/:order', async (ctx) => {
  const u = need(ctx);
  let t = one('SELECT * FROM payment_transactions WHERE order_number=?', ctx.params.order);
  if (!t || (t.user_id !== u.id && !can(u, 'payments.manage'))) fail(404, 'Төлбөр олдсонгүй');
  if (['pending', 'expired'].includes(t.status) && Date.now() - (lastCheck.get(t.id) || 0) > 3000) {
    lastCheck.set(t.id, Date.now());
    try {
      if (t.payment_method === 'qpay') await qpayCheck(t);
      if (t.payment_method === 'card' && config.stripe.configured && t.provider_invoice_id) { const s = await stripe(`/checkout/sessions/${t.provider_invoice_id}`, null, 'GET'); if (stripeSessionPaid(t, s)) activate(t.id, null, { provider: 'stripe', provider_transaction_id: s.payment_intent }); }
    } catch (e) { console.error('[payment check]', e.message); }
    t = one('SELECT * FROM payment_transactions WHERE id=?', t.id);
  }
  return pub(t);
});

route('POST', '/api/payments/:order/cancel', (ctx) => {
  const u = need(ctx);
  const t = one("SELECT * FROM payment_transactions WHERE order_number=? AND user_id=? AND status='pending'", ctx.params.order, u.id) || fail(404, 'Цуцлах боломжтой захиалга олдсонгүй');
  run("UPDATE payment_transactions SET status='failed' WHERE id=?", t.id);
  plog(t.id, 'cancelled_by_user', u.id);
});

route('POST', '/api/payments/:order/receipt', (ctx) => {
  const u = need(ctx);
  const t = one("SELECT * FROM payment_transactions WHERE order_number=? AND user_id=? AND payment_method='bank'", ctx.params.order, u.id) || fail(404, 'Захиалга олдсонгүй');
  if (t.status !== 'pending') fail(409, 'Энэ захиалгад баримт илгээх боломжгүй (төлөв: ' + t.status + ')');
  const file = attachUpload(u, ctx.body.upload_id, 'receipt');
  tx(() => {
    run('INSERT INTO bank_transfer_requests(user_id,transaction_id,receipt_file,transfer_reference,created_at) VALUES (?,?,?,?,?)', u.id, t.id, file, t.order_number, now());
    run("UPDATE payment_transactions SET status='reviewing' WHERE id=?", t.id);
    plog(t.id, 'receipt_uploaded', u.id, { note: str(ctx.body.note, { max: 300 }) });
  });
  notifyAdmins('Дансны шилжүүлэг шалгах хүсэлт', `${t.order_number} — ${t.amount}₮`, '/admin/payments?status=reviewing');
  // A receipt is evidence of a request only; Premium is granted after an admin checks the bank statement.
  return pub(one('SELECT * FROM payment_transactions WHERE id=?', t.id));
});

route('GET', '/api/payments/:order/receipt', (ctx) => {
  const u = need(ctx);
  const t = one('SELECT * FROM payment_transactions WHERE order_number=?', ctx.params.order);
  if (!t || (t.user_id !== u.id && !can(u, 'payments.manage'))) fail(404, 'Олдсонгүй');
  const b = one('SELECT receipt_file FROM bank_transfer_requests WHERE transaction_id=?', t.id) || fail(404, 'Баримт олдсонгүй');
  sendReceipt(ctx.res, b.receipt_file);
});

route('GET', '/api/my/payments', (ctx) => {
  const u = need(ctx);
  return all('SELECT * FROM payment_transactions WHERE user_id=? ORDER BY created_at DESC LIMIT 100', u.id).map((t) => ({ order_number: t.order_number, amount: t.amount, currency: t.currency, method: t.payment_method, status: t.status, created_at: t.created_at, paid_at: t.paid_at }));
});

// ---------------- provider callbacks ----------------
const qpayCallback = async (ctx) => {
  const order = String(ctx.query.order || '');
  const t = one("SELECT * FROM payment_transactions WHERE order_number=? AND payment_method='qpay'", order);
  const eventId = String(ctx.query.qpay_payment_id || ctx.body?.payment_id || `${order}:${Date.now()}`);
  run('INSERT OR IGNORE INTO payment_webhook_events(provider,event_id,payload,status) VALUES (?,?,?,?)', 'qpay', eventId, JSON.stringify({ query: ctx.query, body: ctx.body }).slice(0, 5000), 'received');
  // QPay callbacks are unsigned, so they only trigger a server-to-server check; the callback itself proves nothing.
  if (t) { try { await qpayCheck(t); } catch (e) { console.error('[qpay callback]', e.message); } }
  run("UPDATE payment_webhook_events SET processed_at=?, status='processed' WHERE provider='qpay' AND event_id=?", now(), eventId);
  ctx.res.writeHead(200, { 'Content-Type': 'text/plain' }); ctx.res.end('SUCCESS');
};
route('GET', '/api/payments/qpay/callback', qpayCallback);
route('POST', '/api/payments/qpay/callback', qpayCallback, { noCsrf: true, rawJson: true });

route('POST', '/api/payments/stripe/webhook', (ctx) => {
  if (!config.stripe.webhookSecret) fail(503, 'Webhook secret тохируулаагүй');
  const raw = ctx.rawBody.toString('utf8');
  if (!verifyStripeSignature(raw, ctx.req.headers['stripe-signature'], config.stripe.webhookSecret)) fail(400, 'Signature буруу');
  const ev = JSON.parse(raw);
  const ins = run('INSERT OR IGNORE INTO payment_webhook_events(provider,event_id,payload,status) VALUES (?,?,?,?)', 'stripe', ev.id, raw.slice(0, 20000), 'received');
  if (!ins.changes) return { duplicate: true };
  if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') {
    const s = ev.data.object;
    const t = one("SELECT * FROM payment_transactions WHERE order_number=? AND payment_method='card'", s.client_reference_id);
    if (t && stripeSessionPaid(t, s)) activate(t.id, null, { provider: 'stripe', provider_transaction_id: s.payment_intent, event: ev.id });
  }
  run("UPDATE payment_webhook_events SET processed_at=?, status='processed' WHERE provider='stripe' AND event_id=?", now(), ev.id);
  return { received: true };
}, { noCsrf: true, rawJson: true });

// ---------------- admin ----------------
route('GET', '/api/admin/payments/stats', (ctx) => {
  need(ctx, 'payments.manage');
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const month = new Date(day.getFullYear(), day.getMonth(), 1);
  const sum = (where, ...p) => one(`SELECT coalesce(sum(amount),0) s, count(*) n FROM payment_transactions WHERE ${where}`, ...p);
  return {
    total: sum("status='paid'"), today: sum("status='paid' AND paid_at>=?", day.toISOString()), month: sum("status='paid' AND paid_at>=?", month.toISOString()),
    active_premium: one("SELECT count(DISTINCT user_id) n FROM user_subscriptions WHERE status='active' AND expires_at>?", now()).n,
    pending: sum("status IN ('pending','reviewing')").n, reviewing: sum("status='reviewing'").n, paid: sum("status='paid'").n, rejected: sum("status='rejected'").n,
    by_method: all("SELECT payment_method method, count(*) n, coalesce(sum(CASE WHEN status='paid' THEN amount END),0) revenue FROM payment_transactions GROUP BY payment_method"),
    daily: all("SELECT substr(paid_at,1,10) d, sum(amount) s FROM payment_transactions WHERE status='paid' AND paid_at>=? GROUP BY d ORDER BY d", new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)),
    providers: { qpay: config.qpay.configured, card: config.stripe.configured, bank: Boolean(getSetting('bank')?.account) },
  };
});

route('GET', '/api/admin/payments', (ctx) => {
  need(ctx, 'payments.manage');
  const q = ctx.query, w = ['1=1'], p = [];
  if (q.status) { w.push('t.status=?'); p.push(q.status); }
  if (q.method) { w.push('t.payment_method=?'); p.push(q.method); }
  if (q.from) { w.push('t.created_at>=?'); p.push(q.from); }
  if (q.to) { w.push('t.created_at<=?'); p.push(q.to + 'T23:59:59'); }
  if (q.q) { w.push('(t.order_number LIKE ? OR u.email LIKE ? OR u.name LIKE ?)'); p.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`); }
  const pg = int(q.page, { min: 1, def: 1 });
  const total = one(`SELECT count(*) n FROM payment_transactions t JOIN users u ON u.id=t.user_id WHERE ${w.join(' AND ')}`, ...p).n;
  const items = all(`SELECT t.id, t.order_number, t.amount, t.currency, t.payment_method method, t.status, t.created_at, t.paid_at, u.name, u.email, (SELECT 1 FROM bank_transfer_requests b WHERE b.transaction_id=t.id) has_receipt
    FROM payment_transactions t JOIN users u ON u.id=t.user_id WHERE ${w.join(' AND ')} ORDER BY t.created_at DESC LIMIT 30 OFFSET ?`, ...p, (pg - 1) * 30);
  return { items, total, page: pg, pages: Math.max(1, Math.ceil(total / 30)) };
});

route('GET', '/api/admin/payments/:id', (ctx) => {
  need(ctx, 'payments.manage');
  const t = one('SELECT t.*, u.name, u.email, u.username FROM payment_transactions t JOIN users u ON u.id=t.user_id WHERE t.id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  return {
    ...pub(t), id: t.id, user: { name: t.name, email: t.email, username: t.username }, provider_invoice_id: t.provider_invoice_id, provider_transaction_id: t.provider_transaction_id,
    bank_request: one('SELECT b.*, r.name reviewer FROM bank_transfer_requests b LEFT JOIN users r ON r.id=b.reviewed_by WHERE b.transaction_id=?', t.id) || null,
    logs: all('SELECT l.*, u.name actor FROM payment_audit_logs l LEFT JOIN users u ON u.id=l.performed_by WHERE transaction_id=? ORDER BY l.id', t.id),
  };
});

route('POST', '/api/admin/payments/:id/approve', (ctx) => {
  const a = need(ctx, 'payments.manage');
  const t = one('SELECT * FROM payment_transactions WHERE id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  if (t.payment_method !== 'bank') fail(409, 'Зөвхөн дансны шилжүүлгийг гараар баталгаажуулна. QPay/картын төлбөр provider-оос шалгагдана.');
  const note = str(ctx.body.note, { name: 'Тайлбар', required: true, min: 3, max: 500 });
  const r = activate(t.id, a.id, { provider: 'manual', note, verified_against: 'bank_statement' });
  run("UPDATE bank_transfer_requests SET status='approved', admin_note=?, reviewed_by=?, reviewed_at=? WHERE transaction_id=?", note, a.id, now(), t.id);
  audit(ctx, 'payment.approve', t.order_number, { note });
  return r;
});

route('POST', '/api/admin/payments/:id/reject', (ctx) => {
  const a = need(ctx, 'payments.manage');
  const t = one('SELECT * FROM payment_transactions WHERE id=?', int(ctx.params.id)) || fail(404, 'Олдсонгүй');
  if (!['pending', 'reviewing'].includes(t.status)) fail(409, 'Энэ төлөвөөс татгалзах боломжгүй');
  const note = str(ctx.body.note, { name: 'Татгалзсан шалтгаан', required: true, min: 3, max: 500 });
  tx(() => {
    run("UPDATE payment_transactions SET status='rejected' WHERE id=?", t.id);
    run("UPDATE bank_transfer_requests SET status='rejected', admin_note=?, reviewed_by=?, reviewed_at=? WHERE transaction_id=?", note, a.id, now(), t.id);
    plog(t.id, 'rejected', a.id, { note });
  });
  notify(t.user_id, 'Төлбөр баталгаажсангүй', `${t.order_number}: ${note}`, '/profile', 'billing', `rej:${t.id}`);
  audit(ctx, 'payment.reject', t.order_number, { note });
});

// ---------------- expiry + reminders ----------------
export function subscriptionSweep() {
  const t = now();
  for (const s of all("SELECT * FROM user_subscriptions WHERE status='active' AND expires_at<=?", t)) {
    run("UPDATE user_subscriptions SET status='expired' WHERE id=?", s.id);
    if (!one("SELECT 1 FROM user_subscriptions WHERE user_id=? AND status='active' AND expires_at>?", s.user_id, t))
      notify(s.user_id, 'Premium эрхийн хугацаа дууслаа', 'Таны эрх FREE болж шилжлээ. Дахин сунгаж болно.', '/premium', 'billing', `exp:${s.id}`);
  }
  for (const days of getSetting('notify_before_days') || [3, 1]) {
    for (const s of all("SELECT * FROM user_subscriptions WHERE status='active' AND expires_at>? AND expires_at<=?", t, addDays(t, days))) {
      if (one("SELECT 1 FROM user_subscriptions WHERE user_id=? AND status='active' AND expires_at>?", s.user_id, s.expires_at)) continue; // already renewed
      notify(s.user_id, `Premium эрх ${days} хоногийн дараа дуусна`, `Дуусах огноо: ${s.expires_at.slice(0, 10)}. Тасралтгүй үзэхийн тулд эрхээ сунгаарай.`, '/premium', 'billing', `exp${days}:${s.id}`);
    }
  }
  run("UPDATE payment_transactions SET status='expired' WHERE status='pending' AND expires_at<=?", t);
}
subscriptionSweep();
setInterval(subscriptionSweep, 10 * 60000).unref();
export { img };
