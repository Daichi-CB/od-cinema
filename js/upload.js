// Chunked, resumable uploads (pause / resume / cancel / retry, speed + ETA). Resume survives page reloads via localStorage.
import { S, esc, ic, icons, api, fmtSize, toast } from './core.js';

const key = (f, kind) => `up:${kind}:${f.name}:${f.size}:${f.lastModified}`;

export class Upload {
  constructor(file, kind, onUpdate) { Object.assign(this, { file, kind, onUpdate, id: null, received: 0, state: 'idle', speed: 0, error: '' }); }
  emit() { this.onUpdate?.(this); }
  async start() {
    this.state = 'uploading'; this.paused = false; this.error = ''; this.emit();
    try {
      const saved = localStorage.getItem(key(this.file, this.kind));
      if (saved && !this.id) { try { const r = await api(`/api/uploads/${saved}`); if (r.status === 'uploading' || r.status === 'complete') { this.id = saved; this.received = r.received; this.chunk = r.chunk_size; } } catch { /* stale */ } }
      if (!this.id) {
        const r = await api('/api/uploads', { method: 'POST', body: { kind: this.kind, filename: this.file.name, size: this.file.size } });
        Object.assign(this, { id: r.id, chunk: r.chunk_size, received: 0 });
        localStorage.setItem(key(this.file, this.kind), r.id);
      }
      let fails = 0;
      while (this.received < this.file.size) {
        if (this.paused || this.cancelled) { this.state = this.cancelled ? 'cancelled' : 'paused'; return this.emit(); }
        try { await this.putChunk(); fails = 0; } catch (e) {
          if (e.status === 409 && e.data?.received !== undefined) { this.received = e.data.received; continue; }
          if (e.status && e.status < 500 && e.status !== 429) throw e;
          if (++fails > 5) throw e;
          await new Promise((r) => setTimeout(r, 1000 * 2 ** fails)); // backoff then resume from server offset
          const r = await api(`/api/uploads/${this.id}`).catch(() => null); if (r) this.received = r.received;
        }
      }
      this.state = 'complete'; localStorage.removeItem(key(this.file, this.kind)); this.emit();
    } catch (e) { if (this.cancelled) return; this.state = 'error'; this.error = e.message; this.emit(); }
  }
  putChunk() {
    return new Promise((resolve, reject) => {
      const start = this.received, end = Math.min(this.file.size, start + this.chunk), t0 = performance.now();
      const xhr = (this.xhr = new XMLHttpRequest());
      xhr.open('PUT', `/api/uploads/${this.id}?offset=${start}`);
      xhr.setRequestHeader('X-CSRF-Token', S.csrf);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => { this.inflight = e.loaded; const dt = (performance.now() - t0) / 1000; if (dt > 0.3) this.speed = this.speed ? this.speed * 0.7 + (e.loaded / dt) * 0.3 : e.loaded / dt; this.emit(); };
      xhr.onload = () => { this.inflight = 0; let data = null; try { data = JSON.parse(xhr.responseText); } catch { /* */ }
        if (xhr.status >= 200 && xhr.status < 300) { this.received = data.received; resolve(); } else reject(Object.assign(new Error(data?.error || `Upload алдаа (${xhr.status})`), { status: xhr.status, data })); };
      xhr.onerror = () => { this.inflight = 0; reject(Object.assign(new Error('Сүлжээ тасарлаа'), { status: 0 })); };
      xhr.onabort = () => { this.inflight = 0; resolve(); };
      xhr.send(this.file.slice(start, end));
    });
  }
  pause() { this.paused = true; this.xhr?.abort(); }
  resume() { if (this.state !== 'uploading') this.start(); }
  async cancel() { this.cancelled = true; this.xhr?.abort(); this.state = 'cancelled'; localStorage.removeItem(key(this.file, this.kind)); if (this.id) await api(`/api/uploads/${this.id}`, { method: 'DELETE' }).catch(() => {}); this.emit(); }
  get loaded() { return this.received + (this.inflight || 0); }
}

const ACCEPT = { video: 'video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.mov,.mkv,.m4v', image: 'image/jpeg,image/png,image/webp', subtitle: '.vtt,.srt', receipt: 'image/jpeg,image/png,image/webp,application/pdf' };

/** Drop zone + file picker + progress UI. Returns { id, busy, reset }. */
export function fileField(el, { kind, label, hint = '', onDone, preview }) {
  let up = null;
  const draw = () => {
    if (!up) {
      el.innerHTML = `<label class="drop" tabindex="0">${ic(kind === 'video' ? 'film' : kind === 'subtitle' ? 'captions' : kind === 'receipt' ? 'receipt' : 'image')}<b>${esc(label)}</b>
        <span class="small muted">Чирж оруулах эсвэл дарж сонгох${hint ? ` · ${esc(hint)}` : ''}</span><input type="file" accept="${ACCEPT[kind]}" hidden></label>`;
      const drop = el.querySelector('.drop'), input = el.querySelector('input');
      input.onchange = () => input.files[0] && begin(input.files[0]);
      drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
      drop.ondragleave = () => drop.classList.remove('over');
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) begin(f); };
      icons(); return;
    }
    const pct = Math.round((up.loaded / up.file.size) * 100);
    const eta = up.speed > 0 && up.state === 'uploading' ? Math.ceil((up.file.size - up.loaded) / up.speed) : 0;
    el.innerHTML = `<div class="filebox"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><div style="min-width:0"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(up.file.name)}</b>
      <span class="small muted">${fmtSize(up.file.size)} · ${esc(up.file.type || up.file.name.split('.').pop())}</span></div>
      <span class="status ${up.state === 'complete' ? 'ok' : up.state === 'error' ? 'bad' : 'warn'}">${{ uploading: 'Байршуулж байна', paused: 'Түр зогссон', complete: 'Бэлэн', error: 'Алдаа', cancelled: 'Цуцалсан', idle: '...' }[up.state]}</span></div>
      ${up.state !== 'complete' ? `<div class="upbar"><i style="width:${pct}%"></i></div><div class="small muted" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px"><span>${pct}% · ${fmtSize(up.loaded)} / ${fmtSize(up.file.size)}</span>
        <span>${up.state === 'uploading' && up.speed ? `${fmtSize(up.speed)}/с · ~${eta > 90 ? `${Math.ceil(eta / 60)} мин` : `${eta} сек`} үлдсэн` : ''}</span></div>` : ''}
      ${up.error ? `<div class="err" style="margin:8px 0 0">${esc(up.error)}</div>` : ''}
      ${preview && up.state === 'complete' && up.file.type.startsWith('image/') ? `<img src="${URL.createObjectURL(up.file)}" alt="" style="max-height:140px;border-radius:10px;margin-top:10px">` : ''}
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        ${up.state === 'uploading' ? `<button type="button" class="btn btn-sm" data-u="pause">${ic('pause')}Түр зогсоох</button>` : ''}
        ${up.state === 'paused' ? `<button type="button" class="btn btn-sm btn-primary" data-u="resume">${ic('play')}Үргэлжлүүлэх</button>` : ''}
        ${up.state === 'error' ? `<button type="button" class="btn btn-sm btn-primary" data-u="retry">${ic('rotate-cw')}Дахин оролдох</button>` : ''}
        ${up.state !== 'complete' ? `<button type="button" class="btn btn-sm btn-danger" data-u="cancel">${ic('x')}Цуцлах</button>` : `<button type="button" class="btn btn-sm" data-u="change">${ic('replace')}Өөр файл</button>`}</div></div>`;
    icons();
    el.querySelectorAll('[data-u]').forEach((b) => (b.onclick = () => {
      const a = b.dataset.u;
      if (a === 'pause') up.pause(); if (a === 'resume' || a === 'retry') up.resume();
      if (a === 'cancel') { up.cancel(); up = null; draw(); } if (a === 'change') { up = null; draw(); onDone?.(null); }
    }));
  };
  let raf = 0;
  const begin = (file) => {
    up = new Upload(file, kind, () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); if (up?.state === 'complete') onDone?.(up.id, file); if (up?.state === 'error') toast(up.error, 'err'); });
    draw(); up.start();
  };
  draw();
  return { get id() { return up?.state === 'complete' ? up.id : null; }, get busy() { return Boolean(up && up.state !== 'complete'); }, reset() { up = null; draw(); } };
}
