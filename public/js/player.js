// OD CINEMA custom video player: HLS (native or hls.js) / MP4, quality, speed, subtitles, PiP, keyboard, resume, next episode.
import { here, S, $, $$, esc, ic, icons, api, go, setTitle, emptyHtml, fmtTime, toast } from './core.js';

const HLS_JS = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';
const loadHlsJs = () => window.Hls ? Promise.resolve(window.Hls) : new Promise((res, rej) => { const s = document.createElement('script'); s.src = HLS_JS; s.onload = () => res(window.Hls); s.onerror = rej; document.head.append(s); });
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const qLabel = (h) => (h >= 2160 ? '4K' : h >= 1440 ? '1440p' : `${h}p`);

export async function watchPage({ app, params, query, isCurrent }) {
  document.body.classList.add('watching');
  app.innerHTML = `<div class="player-page"><div class="player"><div class="pspin"><div class="spinner"></div></div></div></div>`;
  let d;
  try { d = await api(`/api/play/${encodeURIComponent(params.slug)}${query.ep ? `?ep=${encodeURIComponent(query.ep)}` : ''}`); } catch (e) {
    document.body.classList.remove('watching');
    if (e.status === 401) return go(`/login?next=${encodeURIComponent(here() + location.search)}`, { replace: true });
    const premium = e.status === 402;
    app.innerHTML = `<div class="page wrap">${emptyHtml(premium ? 'crown' : 'video-off', premium ? 'Premium кино' : 'Видео тоглуулах боломжгүй', esc(e.message),
      `<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">${premium ? `<a class="btn btn-primary" href="/premium">${ic('crown')}PREMIUM ЭРХ АВАХ</a>` : ''}<a class="btn" href="/movie/${esc(params.slug)}">Киноны хуудас</a></div>`)}</div>`;
    icons(); return;
  }
  if (!isCurrent()) return;
  const m = d.movie, ep = d.episodes.find((e) => e.id === d.episode_id);
  setTitle(`${m.title}${ep ? ` — ${ep.season}x${ep.number}` : ''} үзэх`);
  const root = $('.player');
  root.innerHTML = `<video playsinline preload="metadata" poster="${esc(m.backdrop)}">${d.subtitles.map((s) => `<track kind="subtitles" src="${esc(s.url)}" srclang="${esc(s.lang)}" label="${esc(s.label)}">`).join('')}</video>
    <div class="pspin" hidden><div class="spinner"></div></div>
    <div class="pc">
      <div class="ptop"><button class="icon-btn" data-a="back" aria-label="Буцах">${ic('arrow-left')}</button><div style="min-width:0;flex:1"><h2>${esc(m.title)}</h2><small>${ep ? `${ep.season}-р улирал · ${ep.number}-р анги${ep.title ? ` · ${esc(ep.title)}` : ''}` : [m.year, m.genres.map((g) => g.name).slice(0, 2).join(', ')].filter(Boolean).join(' · ')}</small></div>
        ${d.processing ? '<span class="status warn hide-sm">HLS боловсруулж байна — эх файлаар тоглуулж байна</span>' : ''}<button class="icon-btn" data-a="lock" aria-label="Дэлгэц түгжих" title="Хяналт түгжих">${ic('lock-open')}</button></div>
      <div class="pmid"><button data-a="back10" aria-label="10 секунд ухраах">${ic('rotate-ccw')}<small>10</small></button><button class="big" data-a="play" aria-label="Тоглуулах">${ic('play')}</button><button data-a="fwd10" aria-label="10 секунд урагшлуулах">${ic('rotate-cw')}<small>10</small></button></div>
      <div class="pbot">
        <div class="seek" role="slider" tabindex="0" aria-label="Явц" aria-valuemin="0"><div class="track"><div class="buf"></div><div class="fill"></div><div class="knob"></div></div><div class="tip" hidden></div></div>
        <div class="pbar"><button class="icon-btn" data-a="play2" aria-label="Тоглуулах/Зогсоох">${ic('play')}</button>
          <button class="icon-btn" data-a="mute" aria-label="Дуу хаах">${ic('volume-2')}</button><input class="vol" type="range" min="0" max="1" step="0.05" value="1" aria-label="Дууны түвшин">
          <span class="time">0:00 / 0:00</span><span class="grow"></span>
          ${d.next_episode ? `<button class="icon-btn" data-a="next" aria-label="Дараагийн анги" title="Дараагийн анги">${ic('skip-forward')}</button>` : ''}
          ${d.episodes.length ? `<button class="icon-btn" data-a="eps" aria-label="Ангиуд" title="Ангиуд">${ic('list-video')}</button>` : ''}
          <button class="icon-btn" data-a="subs" aria-label="Хадмал" title="Хадмал (C)">${ic('captions')}</button>
          <button class="icon-btn" data-a="settings" aria-label="Тохиргоо" title="Чанар, хурд">${ic('settings')}</button>
          ${document.pictureInPictureEnabled ? `<button class="icon-btn hide-sm" data-a="pip" aria-label="Picture-in-Picture" title="Picture-in-Picture (P)">${ic('picture-in-picture-2')}</button>` : ''}
          <button class="icon-btn" data-a="fs" aria-label="Бүтэн дэлгэц" title="Бүтэн дэлгэц (F)">${ic('maximize')}</button></div>
      </div>
    </div>`;
  icons();
  const v = $('video', root), spin = $('.pspin', root);
  let hls = null, quality = 'auto', lastSaved = 0, destroyed = false, idleT, nextT;

  // ---------- source ----------
  const hlsSrc = d.sources.find((s) => s.type === 'hls'), mp4s = d.sources.filter((s) => s.type === 'mp4');
  async function attach(src, at = 0) {
    hls?.destroy(); hls = null;
    if (src.type === 'hls' && !v.canPlayType('application/vnd.apple.mpegurl')) {
      try {
        const Hls = await loadHlsJs();
        if (Hls.isSupported()) {
          hls = new Hls({ startPosition: at || -1, capLevelToPlayerSize: true });
          hls.loadSource(src.url); hls.attachMedia(v);
          hls.on(Hls.Events.ERROR, (_, e) => { if (e.fatal) { if (mp4s.length) { toast('HLS алдаа — MP4 руу шилжлээ', 'err'); attach(mp4s[0], v.currentTime); } else showError('Видео ачаалахад алдаа гарлаа.'); } });
          return;
        }
      } catch { /* fall through to MP4 */ }
      if (mp4s.length) return attach(mp4s[0], at);
    }
    v.src = src.url;
    if (at) v.addEventListener('loadedmetadata', () => { v.currentTime = at; }, { once: true });
  }
  attach(hlsSrc || mp4s[0]);

  // ---------- UI state ----------
  const setIcon = (sel, name) => $$(sel, root).forEach((b) => { b.innerHTML = ic(name) + (b.querySelector('small')?.outerHTML || ''); });
  const syncPlay = () => { const n = v.paused ? 'play' : 'pause'; setIcon('[data-a="play"]', n); setIcon('[data-a="play2"]', n); };
  const fmt = () => { $('.time', root).textContent = `${fmtTime(v.currentTime)} / ${fmtTime(v.duration)}`; const p = v.duration ? (v.currentTime / v.duration) * 100 : 0; $('.fill', root).style.width = `${p}%`; $('.knob', root).style.left = `${p}%`; $('.seek', root).setAttribute('aria-valuenow', Math.floor(v.currentTime)); $('.seek', root).setAttribute('aria-valuemax', Math.floor(v.duration || 0)); };
  const flash = (txt) => { const f = document.createElement('div'); f.className = 'flash'; f.textContent = txt; root.append(f); setTimeout(() => f.remove(), 650); };
  const toggle = () => (v.paused ? v.play().catch(() => {}) : v.pause());
  const seekBy = (s) => { v.currentTime = Math.max(0, Math.min((v.duration || 0) - 0.5, v.currentTime + s)); flash(`${s > 0 ? '+' : ''}${s} сек`); };
  const showError = (msg) => { const e = document.createElement('div'); e.className = 'perr'; e.innerHTML = `<div>${ic('triangle-alert')}<h3 style="margin:10px 0">Видео тоглуулахад алдаа гарлаа</h3><p class="muted">${esc(msg)}</p><button class="btn btn-primary" data-a="retry">Дахин оролдох</button></div>`; root.append(e); icons(); };
  const wake = () => { root.classList.remove('idle'); clearTimeout(idleT); if (!v.paused) idleT = setTimeout(() => root.classList.add('idle'), 3000); };

  v.addEventListener('play', () => { syncPlay(); wake(); });
  v.addEventListener('pause', () => { syncPlay(); wake(); save(); });
  v.addEventListener('timeupdate', () => { fmt(); if (Date.now() - lastSaved > 10000) save(); });
  v.addEventListener('progress', () => { if (v.buffered.length && v.duration) $('.buf', root).style.width = `${(v.buffered.end(v.buffered.length - 1) / v.duration) * 100}%`; });
  v.addEventListener('waiting', () => (spin.hidden = false));
  v.addEventListener('playing', () => (spin.hidden = true));
  v.addEventListener('canplay', () => (spin.hidden = true));
  v.addEventListener('loadedmetadata', fmt);
  v.addEventListener('volumechange', () => { setIcon('[data-a="mute"]', v.muted || v.volume === 0 ? 'volume-x' : v.volume < 0.5 ? 'volume-1' : 'volume-2'); $('.vol', root).value = v.muted ? 0 : v.volume; localStorage.setItem('vol', v.volume); });
  v.addEventListener('error', () => { if (!hls) { if (v.currentSrc && mp4s.length > 1 && !v.dataset.retried) { v.dataset.retried = 1; return attach(mp4s[1], v.currentTime); } showError(navigator.onLine ? 'Файлыг тоглуулах боломжгүй байна эсвэл холбоосын хугацаа дууссан.' : 'Интернэт холболт тасарсан байна.'); } });
  v.addEventListener('ended', () => { save(true); if (d.next_episode) nextUp(); });
  v.volume = Number(localStorage.getItem('vol') ?? 1);

  // ---------- progress ----------
  function save(force) {
    if (!v.duration || (!force && v.currentTime < 3)) return;
    lastSaved = Date.now();
    fetch('/api/progress', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': S.csrf }, body: JSON.stringify({ movie_id: m.id, episode_id: d.episode_id || 0, position: v.currentTime, duration: v.duration }) }).catch(() => {});
  }
  const p = d.progress;
  if (p && !p.completed && p.position > 10) {
    const box = document.createElement('div'); box.className = 'resume';
    box.innerHTML = `<span>Та үргэлжлүүлэн үзэх үү? <b>${fmtTime(p.position)}</b>-оос</span><button class="btn btn-primary btn-sm" data-r="1">${ic('play')}Үргэлжлүүлэх</button><button class="btn btn-sm" data-r="0">Эхнээс нь</button>`;
    root.append(box); icons();
    box.onclick = (e) => { const b = e.target.closest('[data-r]'); if (!b) return; if (b.dataset.r === '1') { if (v.readyState >= 1) v.currentTime = p.position; else v.addEventListener('loadedmetadata', () => (v.currentTime = p.position), { once: true }); } box.remove(); v.play().catch(() => {}); };
  } else v.play().catch(() => {});

  function nextUp() {
    let n = 8;
    const box = document.createElement('div'); box.className = 'next-up resume'; box.style.left = 'auto'; box.style.transform = 'none';
    const tick = () => { box.innerHTML = `<span>Дараагийн анги <b>${n}</b> секундэд</span><button class="btn btn-primary btn-sm" data-n="go">${ic('skip-forward')}Одоо үзэх</button><button class="btn btn-sm" data-n="x">Болих</button>`; icons(); if (n-- <= 0) goNext(); };
    root.append(box); tick(); nextT = setInterval(tick, 1000);
    box.onclick = (e) => { const b = e.target.closest('[data-n]'); if (!b) return; clearInterval(nextT); b.dataset.n === 'go' ? goNext() : box.remove(); };
  }
  const goNext = () => { clearInterval(nextT); go(`/watch/${m.slug}?ep=${d.next_episode}`, { replace: true }); };

  // ---------- menus ----------
  const closeMenu = () => $('.pmenu', root)?.remove();
  function menu(html, bind) {
    const had = $('.pmenu', root); closeMenu(); if (had?.dataset.k === html.k) return;
    const el = document.createElement('div'); el.className = 'pmenu'; el.dataset.k = html.k; el.innerHTML = html.body; root.append(el); bind(el);
  }
  function qualityOptions() {
    if (hls?.levels?.length) return [['auto', 'Auto'], ...hls.levels.map((l, i) => [String(i), qLabel(l.height)]).reverse()];
    const hs = [...new Set(mp4s.map((s) => s.height).filter(Boolean))];
    return [['auto', `Auto${!hs.length && v.videoHeight ? ` (${qLabel(v.videoHeight)})` : ''}`], ...hs.map((h) => [String(h), qLabel(h)])];
  }
  function settingsMenu() {
    menu({ k: 'set', body: `<h4>Чанар</h4>${qualityOptions().map(([k, l]) => `<button data-q="${k}" class="${quality === k ? 'on' : ''}">${l}</button>`).join('')}
      ${S.me?.premium ? '' : '<p class="small muted" style="padding:4px 10px">720p-ээс дээш чанар Premium эрхэд</p>'}
      <h4>Хурд</h4>${SPEEDS.map((s) => `<button data-s="${s}" class="${v.playbackRate === s ? 'on' : ''}">${s === 1 ? 'Хэвийн' : `${s}x`}</button>`).join('')}` }, (el) => {
      el.onclick = (e) => {
        const q = e.target.closest('[data-q]'), s = e.target.closest('[data-s]');
        if (s) { v.playbackRate = Number(s.dataset.s); flash(`${s.dataset.s}x`); }
        if (q) {
          quality = q.dataset.q;
          if (hls) hls.currentLevel = quality === 'auto' ? -1 : Number(quality);
          else if (quality !== 'auto') { const src = mp4s.find((x) => String(x.height) === quality); if (src) { const t = v.currentTime, playing = !v.paused; attach(src, t); if (playing) v.play().catch(() => {}); } }
        }
        closeMenu();
      };
    });
  }
  function subsMenu() {
    const tracks = [...v.textTracks];
    menu({ k: 'sub', body: `<h4>Хадмал</h4><button data-t="-1" class="${tracks.every((t) => t.mode !== 'showing') ? 'on' : ''}">Унтраах</button>${tracks.map((t, i) => `<button data-t="${i}" class="${t.mode === 'showing' ? 'on' : ''}">${esc(t.label)}</button>`).join('')}${tracks.length ? '' : '<p class="small muted" style="padding:4px 10px">Энэ кинонд хадмал байршаагүй байна</p>'}` }, (el) => {
      el.onclick = (e) => { const b = e.target.closest('[data-t]'); if (!b) return; tracks.forEach((t, i) => (t.mode = String(i) === b.dataset.t ? 'showing' : 'hidden')); localStorage.setItem('sub', tracks[b.dataset.t]?.language || ''); closeMenu(); };
    });
  }
  // Restore preferred subtitle language (Mongolian first)
  v.addEventListener('loadedmetadata', () => { const want = localStorage.getItem('sub'); [...v.textTracks].forEach((t) => (t.mode = want && t.language === want ? 'showing' : 'hidden')); }, { once: true });
  function epsMenu() {
    menu({ k: 'eps', body: `<h4>Ангиуд</h4>${d.episodes.map((e) => `<button data-e="${e.id}" class="${e.id === d.episode_id ? 'on' : ''}">${e.season}x${e.number} ${esc(e.title || '')}${e.progress?.completed ? ' ✓' : ''}${e.locked ? ' · Premium' : ''}</button>`).join('')}` }, (el) => {
      el.onclick = (e) => { const b = e.target.closest('[data-e]'); if (b) { save(); go(`/watch/${m.slug}?ep=${b.dataset.e}`, { replace: true }); } };
    });
  }

  // ---------- fullscreen / pip / lock ----------
  const isFs = () => document.fullscreenElement || document.webkitFullscreenElement;
  async function toggleFs() {
    try {
      if (isFs()) { await (document.exitFullscreen || document.webkitExitFullscreen).call(document); screen.orientation?.unlock?.(); }
      else if (root.requestFullscreen || root.webkitRequestFullscreen) { await (root.requestFullscreen || root.webkitRequestFullscreen).call(root); await screen.orientation?.lock?.('landscape').catch(() => {}); }
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen(); // iOS Safari
    } catch { /* user gesture/permission issues */ }
  }
  const onFs = () => setIcon('[data-a="fs"]', isFs() ? 'minimize' : 'maximize');
  document.addEventListener('fullscreenchange', onFs);

  // ---------- events ----------
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) { if (e.target === v || e.target.classList.contains('pc') || e.target.classList.contains('pmid')) { if (matchMedia('(hover: none)').matches) { root.classList.contains('idle') ? wake() : root.classList.add('idle'); } else toggle(); } closeMenu(); return; }
    e.stopPropagation(); wake();
    const a = b.dataset.a;
    if (a === 'play' || a === 'play2') toggle();
    if (a === 'back10') seekBy(-10);
    if (a === 'fwd10') seekBy(10);
    if (a === 'mute') v.muted = !v.muted;
    if (a === 'fs') toggleFs();
    if (a === 'pip') (document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture()).catch(() => toast('PiP дэмжигдэхгүй байна', 'err'));
    if (a === 'settings') settingsMenu();
    if (a === 'subs') subsMenu();
    if (a === 'eps') epsMenu();
    if (a === 'next') goNext();
    if (a === 'retry') { $('.perr', root)?.remove(); go(here() + location.search, { replace: true }); }
    if (a === 'back') { save(); history.length > 1 ? history.back() : go(`/movie/${m.slug}`); }
    if (a === 'lock') { root.classList.toggle('locked'); setIcon('[data-a="lock"]', root.classList.contains('locked') ? 'lock' : 'lock-open'); }
  });
  // double-tap left/right third to seek on touch
  let lastTap = 0;
  root.addEventListener('touchend', (e) => {
    if (e.target.closest('[data-a], .pmenu, .seek, .resume') || root.classList.contains('locked')) return;
    const now = Date.now(), x = e.changedTouches[0].clientX / root.clientWidth;
    if (now - lastTap < 300 && (x < 0.35 || x > 0.65)) { seekBy(x < 0.35 ? -10 : 10); lastTap = 0; } else lastTap = now;
  }, { passive: true });
  root.addEventListener('pointermove', wake);
  $('.vol', root).oninput = (e) => { v.volume = Number(e.target.value); v.muted = v.volume === 0; };

  const seek = $('.seek', root), tip = $('.tip', root);
  const posAt = (x) => { const r = seek.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)); };
  let dragging = false;
  seek.addEventListener('pointerdown', (e) => { dragging = true; seek.setPointerCapture(e.pointerId); v.currentTime = posAt(e.clientX) * (v.duration || 0); });
  seek.addEventListener('pointermove', (e) => { const p2 = posAt(e.clientX); tip.hidden = false; tip.style.left = `${p2 * 100}%`; tip.textContent = fmtTime(p2 * (v.duration || 0)); if (dragging) v.currentTime = p2 * (v.duration || 0); });
  seek.addEventListener('pointerup', () => (dragging = false));
  seek.addEventListener('pointerleave', () => (tip.hidden = true));
  seek.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-10); } if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(10); } });

  const onKey = (e) => {
    if (e.target.matches('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase(); wake();
    if (k === ' ' || k === 'k') { e.preventDefault(); toggle(); }
    else if (k === 'arrowleft' || k === 'j') { e.preventDefault(); seekBy(-10); }
    else if (k === 'arrowright' || k === 'l') { e.preventDefault(); seekBy(10); }
    else if (k === 'arrowup') { e.preventDefault(); v.volume = Math.min(1, v.volume + 0.1); flash(`Дуу ${Math.round(v.volume * 100)}%`); }
    else if (k === 'arrowdown') { e.preventDefault(); v.volume = Math.max(0, v.volume - 0.1); flash(`Дуу ${Math.round(v.volume * 100)}%`); }
    else if (k === 'm') v.muted = !v.muted;
    else if (k === 'f') toggleFs();
    else if (k === 'c') { const tr = [...v.textTracks]; if (tr.length) { const on = tr.findIndex((t) => t.mode === 'showing'); tr.forEach((t, i) => (t.mode = i === (on + 1) % (tr.length + 1) ? 'showing' : 'hidden')); flash(tr.find((t) => t.mode === 'showing')?.label || 'Хадмал унтарлаа'); } }
    else if (k === 'p' && document.pictureInPictureEnabled) v.requestPictureInPicture().catch(() => {});
    else if (k === 'n' && d.next_episode) goNext();
    else if (k === 'escape' && !isFs()) { closeMenu(); }
    else if (/^[0-9]$/.test(k) && v.duration) v.currentTime = (Number(k) / 10) * v.duration;
  };
  document.addEventListener('keydown', onKey);
  const onHide = () => { if (document.visibilityState === 'hidden') save(); };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', save);
  wake();

  return () => {
    if (destroyed) return; destroyed = true;
    save(); clearInterval(nextT); clearTimeout(idleT);
    document.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', onHide); document.removeEventListener('fullscreenchange', onFs); window.removeEventListener('pagehide', save);
    hls?.destroy(); v.pause(); v.removeAttribute('src'); v.load();
    if (isFs()) document.exitFullscreen?.().catch(() => {});
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  };
}
