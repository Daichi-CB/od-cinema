// Premium page, checkout (QPay / card / bank transfer), payment success.
import { here, S, $, $$, esc, ic, icons, api, loadMe, toast, errToast, go, setTitle, requireLogin, emptyHtml, loaderHtml, money, fmtDate, fmtDateTime, STATUS_MN, METHOD_MN } from './core.js';
import { fileField } from './upload.js';

export function page(ctx) {
  const p = here();
  if (p === '/premium') return premium(ctx);
  if (p === '/checkout') return requireLogin() && checkout(ctx);
  if (p === '/payment/success') return requireLogin() && success(ctx);
}

function premium({ app }) {
  setTitle('Premium', 'OD CINEMA PREMIUM — сард 3,000₮');
  const plan = S.config.plan, sub = S.me?.subscription;
  const active = sub?.state === 'ACTIVE';
  const rows = [['Үнэгүй кино үзэх', 1, 1], ['Кино хайх, мэдээлэл харах, жагсаалт', 1, 1], ['AI хайлтын үндсэн боломж', 1, 1], ['Premium ангиллын бүх кино', 0, 1], ['720p-ээс дээш бүх чанар', 0, 1], ['Зар сурталчилгаагүй үзэх', 0, 1], ['Онцгой цуглуулга', 0, 1], ['AI туслахын нэмэлт хязгаар', 0, 1]];
  app.innerHTML = `<section class="premium-hero"><span class="pbadge">${ic('crown')} PREMIUM</span><h1>OD CINEMA PREMIUM</h1>
    <p class="lead">Кино ертөнцийг хязгааргүй мэдэр.</p><p class="muted" style="max-width:560px;margin:10px auto 0">Өөрийн дуртай киногоо хүссэн үедээ, хүссэн газраасаа үзээрэй.</p>
    <div class="plan-card"><div class="small" style="letter-spacing:.2em;color:var(--hi);font-weight:700">PREMIUM MONTHLY</div>
      <div style="margin-top:14px"><span class="price">${money(plan.price)}</span> <span class="per">/ ${plan.duration_days} хоног</span></div>
      <ul>${plan.features.map((f) => `<li>${ic('check')}<span>${esc(f)}</span></li>`).join('')}</ul>
      ${active ? `<div class="ok-box">Таны Premium эрх идэвхтэй — ${fmtDate(sub.expires_at)} хүртэл (${sub.days_left} хоног үлдсэн).</div>` : ''}
      <a class="btn btn-primary btn-lg" style="width:100%" href="${S.me ? '/checkout' : '/login?next=/checkout'}">${ic('crown')}${active ? 'ЭРХ СУНГАХ' : 'PREMIUM ЭРХ АВАХ'}</a>
      <p class="small muted" style="text-align:center;margin:12px 0 0">QPay · Банкны карт · Дансны шилжүүлэг. Автомат суутгалгүй — та өөрөө сунгана.</p></div></section>
    <div class="wrap page" style="padding-top:20px;max-width:860px"><h2 style="font-size:22px;margin-bottom:14px">FREE ба PREMIUM</h2>
      <div class="table-wrap"><table class="compare"><tr><th></th><th>FREE</th><th>PREMIUM</th></tr>${rows.map(([l, a, b]) => `<tr><td>${l}</td><td>${a ? ic('check') : '<span class="muted">—</span>'}</td><td style="color:var(--hi)">${b ? ic('check') : ''}</td></tr>`).join('')}</table></div>
      <p class="small muted" style="margin-top:14px">Эрх төлбөр баталгаажсан өдрөөс ${plan.duration_days} хоног хүчинтэй. Идэвхтэй эрх дээр сунгавал одоогийн хугацаан дээр нэмэгдэнэ.</p></div>`;
  icons();
}

async function checkout({ app, query, isCurrent }) {
  setTitle('Premium эрх худалдан авах');
  const plan = S.config.plan, pm = S.config.payments;
  const demo = !pm.qpay.configured && !pm.card.configured;
  const methodCard = (k, icon, title, sub) => {
    const m = pm[k], disabled = !m.enabled;
    const tag = !m.enabled ? '<span class="status bad tag">Идэвхгүй</span>' : !m.configured ? '<span class="status warn tag">DEMO</span>' : '';
    return `<button class="method" data-m="${k}" ${disabled ? 'disabled' : ''}>${tag}<span class="mi">${ic(icon)}</span><b>${title}</b><small>${sub}</small></button>`;
  };
  app.innerHTML = `<header class="ph"><h1>PREMIUM ЭРХ ХУДАЛДАН АВАХ</h1><p>Төлбөрийн аргаа сонгоно уу.</p></header>
  <div class="page wrap" style="max-width:980px">
    ${demo ? `<div class="warn-box"><b>DEMO MODE</b> — QPay болон картын gateway-ийн merchant тохиргоо хийгдээгүй байна. Эдгээр аргаар бодит төлбөр үүсэхгүй, хуурамч амжилттай төлбөр үүсгэх боломжгүй. ${pm.bank.configured ? 'Дансны шилжүүлэг ажиллаж байна.' : ''}</div>` : ''}
    <div class="two-col co">
      <div><div class="methods">${methodCard('qpay', 'qr-code', 'QPay-ээр төлөх', 'QR / банкны апп')}${methodCard('card', 'credit-card', 'Банкны картаар төлөх', 'Visa / Mastercard')}${methodCard('bank', 'landmark', 'Данс руу шилжүүлэх', 'Гүйлгээний утгатай')}</div>
        <div id="payBox" style="margin-top:18px"></div></div>
      <aside><div class="panel"><h3 style="margin-bottom:14px">Захиалгын мэдээлэл</h3><div class="kv"><div><span>Бүтээгдэхүүн</span><b>${esc(plan.name)}</b></div><div><span>Хугацаа</span><b>${plan.duration_days} хоног</b></div><div><span>Үнэ</span><b>${money(plan.price)}</b></div></div>
        <div class="divider"></div><div style="display:flex;justify-content:space-between;align-items:baseline"><span class="muted">Нийт төлөх</span><b class="display" style="font-size:26px">${money(plan.price)}</b></div>
        <p class="small muted" style="margin-top:14px">${ic('shield-check')} Үнийг сервер тооцоолно. Картын мэдээлэл манай серверт хадгалагдахгүй.</p></div></aside></div></div>`;
  icons();
  if (query.cancelled) toast('Картын төлбөр цуцлагдлаа', 'err');
  let poll = null, countdown = null;
  const stop = () => { clearInterval(poll); clearInterval(countdown); };
  const box = $('#payBox');
  const choose = async (k) => {
    stop();
    $$('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === k));
    box.innerHTML = loaderHtml();
    try { const o = await api('/api/payments/checkout', { method: 'POST', body: { method: k } }); if (isCurrent()) show(o); }
    catch (e) { box.innerHTML = `<div class="${e.data?.demo ? 'warn-box' : 'err'}">${e.data?.demo ? '<b>DEMO MODE.</b> ' : ''}${esc(e.message)}</div>`; }
  };
  const watch = (order) => {
    poll = setInterval(async () => {
      try { const o = await api(`/api/payments/${order}`); if (o.status === 'paid') { stop(); await loadMe(); go(`/payment/success?order=${order}`); } else if (['rejected', 'failed', 'expired'].includes(o.status)) { stop(); show(o); } } catch { /* keep polling */ }
    }, 4000);
  };
  const timer = (iso) => { const el = $('#ttl'); if (!el) return; const tick = () => { const s = Math.max(0, Math.floor((Date.parse(iso) - Date.now()) / 1000)); el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; if (!s) clearInterval(countdown); }; tick(); countdown = setInterval(tick, 1000); };
  const copyBtn = (v) => `<button class="btn btn-sm btn-ghost" data-copy="${esc(v)}" aria-label="Хуулах">${ic('copy')}</button>`;
  function show(o) {
    const header = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px"><div><div class="small muted">Захиалгын дугаар</div><b>${esc(o.order_number)}</b></div><span class="status ${o.status}">${STATUS_MN[o.status]}</span></div>`;
    if (['rejected', 'failed', 'expired'].includes(o.status)) { box.innerHTML = `<div class="panel">${header}<p>Энэ захиалга ${STATUS_MN[o.status].toLowerCase()} төлөвтэй. Шинээр төлбөр үүсгэнэ үү.</p><button class="btn btn-primary" id="again">Дахин оролдох</button></div>`; $('#again').onclick = () => choose(o.method); return; }
    if (o.method === 'qpay') {
      const mobile = matchMedia('(max-width: 760px)').matches;
      const apps = o.qpay.urls?.length ? `<h4 style="margin:16px 0 10px">Банкны аппаар төлөх</h4><div class="bank-apps">${o.qpay.urls.map((u) => `<a href="${esc(u.link)}" data-external rel="noopener">${u.logo ? `<img src="${esc(u.logo)}" alt="" loading="lazy">` : ic('landmark')}<span>${esc(u.description || u.name)}</span></a>`).join('')}</div>` : '';
      const qr = `<div class="qr"><img src="data:image/png;base64,${esc(o.qpay.qr_image)}" alt="QPay QR код"></div><p class="small muted" style="text-align:center;margin-top:10px">Банкны аппаараа QR кодыг уншуулна уу.${mobile ? ' Энэ утсаар төлөх бол дээрх банкны аппыг сонгоно уу; QR-г өөр төхөөрөмжөөр уншуулж болно.' : ''}</p>`;
      box.innerHTML = `<div class="panel">${header}<div style="display:flex;justify-content:space-between;margin-bottom:14px" class="small"><span>Төлөх дүн: <b>${money(o.amount)}</b></span><span>Хугацаа: <b id="ttl"></b></span></div>
        ${mobile ? apps + '<div class="divider"></div>' + qr : qr + apps}${o.qpay.short_url ? `<p class="small" style="margin-top:12px"><a href="${esc(o.qpay.short_url)}" data-external target="_blank" rel="noopener" style="color:var(--hi)">QPay холбоосоор нээх</a></p>` : ''}
        <div class="ok-box" style="margin-top:14px">${ic('loader')} Төлбөрийг QPay-ээс автоматаар шалгаж байна…</div><button class="btn btn-sm" id="checkNow">Төлбөр шалгах</button></div>`;
      timer(o.expires_at); watch(o.order_number);
      $('#checkNow').onclick = async () => { const r = await api(`/api/payments/${o.order_number}`); if (r.status === 'paid') { await loadMe(); go(`/payment/success?order=${o.order_number}`); } else toast('Төлбөр хараахан ороогүй байна', 'err'); };
    } else if (o.method === 'card') {
      box.innerHTML = `<div class="panel">${header}<p>Баталгаат төлбөрийн gateway-ийн хуудас руу шилжиж картын мэдээллээ оруулна. Банкны баталгаажуулалт (3-D Secure) хийгдсэний дараа сервер төлбөрийг шалгаж Premium эрхийг идэвхжүүлнэ.</p>
        <a class="btn btn-primary btn-lg" href="${esc(o.card.redirect_url)}" data-external>${ic('credit-card')}Картаар ${money(o.amount)} төлөх</a></div>`;
    } else {
      const b = o.bank;
      box.innerHTML = `<div class="panel">${header}<div class="kv"><div><span>Банк</span><b>${esc(b.bank_name)}</b></div><div><span>Данс эзэмшигч</span><b>${esc(b.holder)}</b></div>
        <div><span>Дансны дугаар</span><b>${esc(b.account)} ${copyBtn(b.account)}</b></div>${b.iban ? `<div><span>IBAN</span><b>${esc(b.iban)} ${copyBtn(b.iban)}</b></div>` : ''}<div><span>Төлбөрийн дүн</span><b>${money(o.amount)} ${copyBtn(o.amount)}</b></div>
        <div style="border-color:var(--accent)"><span>Гүйлгээний утга (заавал)</span><b>${esc(b.reference)} ${copyBtn(b.reference)}</b></div></div>
        ${b.note ? `<p class="small muted" style="margin-top:10px">${esc(b.note)}</p>` : ''}
        ${o.status === 'reviewing' ? `<div class="ok-box" style="margin-top:14px">Таны хүсэлтийг хүлээн авлаа. Админ банкны хуулгаар шалгаж баталгаажуулсны дараа Premium эрх автоматаар идэвхжинэ.</div>`
          : `<div class="warn-box" style="margin-top:14px">Гүйлгээний утгад <b>${esc(b.reference)}</b> гэж заавал бичнэ үү. Шилжүүлгийн баримт нь зөвхөн хүсэлтийн нотолгоо — Premium эрх админ банкны хуулгаар шалгасны дараа идэвхжинэ.</div>
            <div class="field"><span>Шилжүүлгийн баримт (screenshot / PDF)</span><div id="rcpt"></div></div><button class="btn btn-primary" id="sendRcpt" disabled>${ic('send')}Төлбөр баталгаажуулах хүсэлт илгээх</button>
            <button class="btn btn-ghost btn-sm" id="cancelOrder" style="margin-left:6px">Цуцлах</button>`}</div>`;
      if (o.status === 'pending') {
        let rid = null;
        fileField($('#rcpt'), { kind: 'receipt', label: 'Баримт оруулах', hint: 'JPG, PNG, PDF', preview: true, onDone: (id) => { rid = id; $('#sendRcpt').disabled = !id; } });
        $('#sendRcpt').onclick = async () => { try { show(await api(`/api/payments/${o.order_number}/receipt`, { method: 'POST', body: { upload_id: rid } })); toast('Хүсэлт илгээгдлээ'); watch(o.order_number); } catch (e) { errToast(e); } };
        $('#cancelOrder').onclick = async () => { await api(`/api/payments/${o.order_number}/cancel`, { method: 'POST', body: {} }); box.innerHTML = ''; $$('[data-m]').forEach((x) => x.classList.remove('on')); toast('Захиалга цуцлагдлаа'); };
      } else watch(o.order_number);
    }
    icons();
    $$('[data-copy]', box).forEach((c) => (c.onclick = () => navigator.clipboard.writeText(c.dataset.copy).then(() => toast('Хуулагдлаа'))));
  }
  $$('[data-m]').forEach((b) => (b.onclick = () => choose(b.dataset.m)));
  if (query.order) { try { show(await api(`/api/payments/${encodeURIComponent(query.order)}`)); } catch (e) { errToast(e); } }
  return stop;
}

async function success({ app, query, isCurrent }) {
  setTitle('Төлбөр');
  app.innerHTML = `<div class="page wrap">${loaderHtml()}</div>`;
  let t = null;
  const draw = async () => {
    const o = await api(`/api/payments/${encodeURIComponent(query.order || '')}`);
    if (!isCurrent()) return;
    if (o.status !== 'paid') {
      // The page itself never grants anything: only a server-verified "paid" status shows success.
      app.innerHTML = `<div class="page wrap">${emptyHtml(o.status === 'rejected' ? 'circle-x' : 'hourglass', o.status === 'rejected' ? 'Төлбөр татгалзагдсан' : 'Төлбөр баталгаажаагүй байна', `Захиалга ${esc(o.order_number)} — төлөв: ${STATUS_MN[o.status]}. ${o.status === 'pending' || o.status === 'reviewing' ? 'Баталгаажмагц энэ хуудас автоматаар шинэчлэгдэнэ.' : ''}`, `<a class="btn" href="/checkout?order=${esc(o.order_number)}">Төлбөрийн хуудас</a>`)}</div>`;
      icons();
      if (o.status === 'pending' || o.status === 'reviewing') t = setTimeout(draw, 5000);
      return;
    }
    await loadMe();
    app.innerHTML = `<div class="page wrap" style="text-align:center;max-width:640px"><div class="success-icon">${ic('check')}</div><span class="badge badge-premium">OD CINEMA PREMIUM</span>
      <h1 class="display" style="font-size:clamp(34px,6vw,56px);margin:16px 0 8px">БАЯРЛАЛАА!</h1><p class="muted" style="font-size:17px">Таны OD CINEMA PREMIUM эрх амжилттай идэвхжлээ.</p>
      <div class="kv panel" style="text-align:left;margin:24px 0"><div><span>Захиалгын дугаар</span><b>${esc(o.order_number)}</b></div><div><span>Төлсөн дүн</span><b>${money(o.amount)}</b></div><div><span>Төлбөрийн арга</span><b>${METHOD_MN[o.method]}</b></div>
        <div><span>Төлсөн огноо</span><b>${fmtDateTime(o.paid_at)}</b></div><div><span>Эрх эхэлсэн</span><b>${fmtDate(o.subscription?.starts_at)}</b></div><div><span>Эрх дуусах</span><b>${fmtDate(o.subscription?.expires_at)}</b></div></div>
      <a class="btn btn-primary btn-lg" href="/">${ic('play')}КИНО ҮЗЭХ</a></div>`;
    icons();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const c = document.createElement('div'); c.className = 'confetti';
      c.innerHTML = Array.from({ length: 60 }, () => `<i style="left:${Math.random() * 100}%;background:${['#8B5CF6', '#38BDF8', '#E9D5FF', '#fff'][Math.floor(Math.random() * 4)]};animation-delay:${Math.random() * 0.8}s"></i>`).join('');
      document.body.append(c); setTimeout(() => c.remove(), 4000);
    }
  };
  await draw();
  return () => clearTimeout(t);
}
