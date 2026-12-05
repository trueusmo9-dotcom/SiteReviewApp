/* Site Review: main app (screens, camera, notes). No build step; plain JS. */
const APP_VERSION = '0.1.0';

/* ---------- Defaults (first guesses; editable in Settings) ---------- */
const DEFAULT_TAGS = [
  'HVAC', 'Mechanical noise', 'Plumbing', 'Wall assembly', 'Floor/ceiling',
  'Doors', 'Windows/glazing', 'Penetrations', 'Flanking', 'Acoustic ceiling',
  'Isolation mounts', 'Electrical', 'Finishes'
];
const ITEM_TYPES = ['Observation', 'Deficiency', 'Recommendation', 'Follow-up'];
const WEIGHTINGS = ['dBA', 'dBC', 'dBZ'];
const METRICS = ['Leq', 'Lmax', 'L90', 'L10', 'NC', 'RC'];

/* ---------- Small helpers ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtDate = (d) => {
  if (!d) return '';
  const dt = typeof d === 'number' ? new Date(d) : new Date(d + 'T12:00:00');
  return dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};
const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

// Object URLs for images on the current screen; released on navigation.
let liveUrls = [];
function blobUrl(blob) {
  const u = URL.createObjectURL(blob);
  liveUrls.push(u);
  return u;
}
function releaseUrls() {
  liveUrls.forEach((u) => URL.revokeObjectURL(u));
  liveUrls = [];
}

function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); return fn(...a); };
  return d;
}

/* ---------- Top bar ---------- */
function setBar({ title, back = null, action = null }) {
  $('#title').textContent = title;
  document.title = title + ' · Site Review';
  const b = $('#backBtn');
  b.hidden = !back;
  b.onclick = back ? () => go(back) : null;
  const a = $('#actionBtn');
  a.hidden = !action;
  if (action) { a.textContent = action.label; a.onclick = action.onClick; }
}

/* ---------- Sheet (simple form dialog) ---------- */
function sheet(title, fields, okLabel = 'Save') {
  const dlg = $('#sheet');
  $('#sheetTitle').textContent = title;
  $('#sheetOk').textContent = okLabel;
  $('#sheetBody').innerHTML = fields.map((f) => `
    <label class="field">
      <span>${esc(f.label)}${f.guess ? ' <em class="guess">draft field</em>' : ''}</span>
      ${f.type === 'textarea'
        ? `<textarea name="${f.name}" rows="3" placeholder="${esc(f.placeholder || '')}">${esc(f.value)}</textarea>`
        : `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value)}"
             placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''}
             autocapitalize="${f.type === 'email' ? 'off' : 'sentences'}">`}
    </label>`).join('');
  return new Promise((resolve) => {
    dlg.onclose = () => {
      if (dlg.returnValue !== 'ok') return resolve(null);
      const data = {};
      for (const f of fields) data[f.name] = $(`[name="${f.name}"]`, dlg).value.trim();
      resolve(data);
    };
    dlg.returnValue = '';
    dlg.showModal();
  });
}

/* ---------- Router ---------- */
function go(hash) { location.hash = hash; }

async function route() {
  releaseUrls();
  window.scrollTo(0, 0);
  const [, screen, id] = (location.hash || '#/').split('/');
  try {
    if (screen === 'project') await showProject(id);
    else if (screen === 'visit') await showVisit(id);
    else if (screen === 'photo') await showPhoto(id);
    else if (screen === 'settings') await showSettings();
    else await showProjects();
  } catch (err) {
    console.error(err);
    view.innerHTML = `<p class="empty">Something went wrong: ${esc(err.message)}</p>`;
  }
}
window.addEventListener('hashchange', route);

/* ---------- Screen: project list ---------- */
async function showProjects() {
  setBar({ title: 'Projects', action: { label: 'Settings', onClick: () => go('#/settings') } });
  const projects = (await DB.all('projects')).sort((a, b) => b.updatedAt - a.updatedAt);
  view.innerHTML = `
    ${projects.length ? `<ul class="list">${projects.map((p) => `
      <li><a href="#/project/${p.id}">
        <strong>${esc(p.name)}</strong>
        <small>${esc([p.number, p.client].filter(Boolean).join(' · ') || p.address || '')}</small>
      </a></li>`).join('')}</ul>`
    : `<div class="empty"><p>No projects yet.</p><p>Create one to start a site visit.</p></div>`}
    <div class="bottom-bar"><button class="btn primary big" id="newProject">+ New project</button></div>`;
  $('#newProject').onclick = async () => {
    const p = await editProject({});
    if (p) go('#/project/' + p.id);
  };
}

async function editProject(p) {
  const data = await sheet(p.id ? 'Edit project' : 'New project', [
    { name: 'name', label: 'Project name', value: p.name, required: true, placeholder: 'e.g. 123 King St Condos' },
    { name: 'number', label: 'Project number', value: p.number, placeholder: 'e.g. 26-104' },
    { name: 'client', label: 'Client', value: p.client },
    { name: 'address', label: 'Site address', value: p.address },
  ]);
  if (!data) return null;
  if (!data.name) return null;
  return DB.put('projects', { ...p, ...data, id: p.id || DB.uid() });
}

/* ---------- Screen: one project (its site visits) ---------- */
async function showProject(id) {
  const p = await DB.get('projects', id);
  if (!p) return go('#/');
  setBar({ title: p.name, back: '#/', action: { label: 'Edit', onClick: async () => { if (await editProject(p)) route(); } } });
  const visits = (await DB.byIndex('visits', 'projectId', id)).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
  const photos = await DB.byIndex('photos', 'projectId', id);
  const count = (vid) => photos.filter((ph) => ph.visitId === vid).length;
  view.innerHTML = `
    <section class="card info">
      ${p.number ? `<div><span>Project #</span>${esc(p.number)}</div>` : ''}
      ${p.client ? `<div><span>Client</span>${esc(p.client)}</div>` : ''}
      ${p.address ? `<div><span>Address</span>${esc(p.address)}</div>` : ''}
    </section>
    <h3 class="section-title">Site visits</h3>
    ${visits.length ? `<ul class="list">${visits.map((v) => `
      <li><a href="#/visit/${v.id}">
        <strong>${esc(fmtDate(v.date))}${v.purpose ? ' · ' + esc(v.purpose) : ''}</strong>
        <small>${count(v.id)} photo${count(v.id) === 1 ? '' : 's'}</small>
      </a></li>`).join('')}</ul>`
    : `<div class="empty"><p>No site visits yet.</p></div>`}
    <button class="btn danger-link" id="delProject">Delete project</button>
    <div class="bottom-bar"><button class="btn primary big" id="newVisit">+ Start site visit</button></div>`;
  $('#newVisit').onclick = async () => {
    const v = await editVisit({ projectId: id, date: today() });
    if (v) { await DB.put('projects', p); go('#/visit/' + v.id); }
  };
  $('#delProject').onclick = async () => {
    if (!confirm(`Delete "${p.name}" and all its visits and photos? This cannot be undone.`)) return;
    await DB.deleteProject(id);
    go('#/');
  };
}

async function editVisit(v) {
  const data = await sheet(v.id ? 'Edit site visit' : 'New site visit', [
    { name: 'date', label: 'Date', type: 'date', value: v.date, required: true },
    { name: 'purpose', label: 'Purpose', value: v.purpose, placeholder: 'e.g. Construction review #2', guess: true },
    { name: 'attendees', label: 'Attendees', value: v.attendees, placeholder: 'Who was on site', guess: true },
    { name: 'notes', label: 'General notes', type: 'textarea', value: v.notes, guess: true },
  ], v.id ? 'Save' : 'Start');
  if (!data) return null;
  return DB.put('visits', { ...v, ...data, id: v.id || DB.uid() });
}

/* ---------- Screen: a site visit (photo grid + camera) ---------- */
let currentVisit = null;

async function showVisit(id) {
  const v = await DB.get('visits', id);
  if (!v) return go('#/');
  currentVisit = v;
  const p = await DB.get('projects', v.projectId);
  setBar({
    title: fmtDate(v.date),
    back: '#/project/' + v.projectId,
    action: { label: 'Edit', onClick: async () => { if (await editVisit(v)) route(); } },
  });
  const photos = (await DB.byIndex('photos', 'visitId', id)).sort((a, b) => a.seq - b.seq);
  view.innerHTML = `
    <div class="visit-head">
      <strong>${esc(p?.name || '')}</strong>
      ${v.purpose ? `<span>${esc(v.purpose)}</span>` : ''}
    </div>
    ${photos.length ? `<div class="grid">${photos.map((ph) => `
      <a class="tile" href="#/photo/${ph.id}" data-id="${ph.id}">
        <img alt="" loading="lazy">
        <span class="num">${ph.seq}</span>
        ${ph.itemType === 'Deficiency' ? '<span class="flag" title="Deficiency">!</span>' : ''}
        <span class="cap">${esc(ph.location || ph.notes || 'No notes yet')}</span>
      </a>`).join('')}</div>`
    : `<div class="empty"><p>No photos yet.</p><p>Tap <b>Take photo</b> below.</p></div>`}
    <button class="btn danger-link" id="delVisit">Delete this site visit</button>
    <div class="bottom-bar two">
      <button class="btn secondary" id="fromLibrary">Library</button>
      <button class="btn primary big" id="takePhoto">📷 Take photo</button>
    </div>`;
  // Load thumbnails
  for (const ph of photos) {
    DB.get('images', ph.id).then((img) => {
      const el = $(`.tile[data-id="${ph.id}"] img`);
      if (img && el) el.src = blobUrl(img.thumb);
    });
  }
  $('#takePhoto').onclick = () => $('#cameraInput').click();
  $('#fromLibrary').onclick = () => $('#libraryInput').click();
  $('#delVisit').onclick = async () => {
    if (!confirm('Delete this site visit and all its photos? This cannot be undone.')) return;
    await DB.deleteVisit(id);
    go('#/project/' + v.projectId);
  };
}

/* ---------- Camera / image handling ---------- */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')); };
    img.src = url;
  });
}

function resize(img, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return new Promise((resolve) => c.toBlob((b) => resolve({ blob: b, w, h }), 'image/jpeg', quality));
}

async function savePhotos(files) {
  const v = currentVisit;
  if (!v || !files.length) return;
  const maxSide = Number(await DB.getSetting('photoMaxSide', 2400));
  const existing = await DB.byIndex('photos', 'visitId', v.id);
  let seq = existing.reduce((m, p) => Math.max(m, p.seq || 0), 0);
  const last = existing.sort((a, b) => b.seq - a.seq)[0];
  let firstId = null;
  toast(files.length > 1 ? `Saving ${files.length} photos…` : 'Saving photo…');
  for (const file of files) {
    const img = await loadImage(file);
    const full = maxSide > 0 ? await resize(img, maxSide, 0.85)
      : { blob: file, w: img.naturalWidth, h: img.naturalHeight };
    const thumb = await resize(img, 400, 0.7);
    const meta = await DB.addPhoto({
      id: DB.uid(),
      projectId: v.projectId,
      visitId: v.id,
      seq: ++seq,
      takenAt: file.lastModified || Date.now(),
      location: last?.location || '', // carry the room forward: usually the same as the last photo
      tags: [],
      notes: '',
      itemType: 'Observation',
      reading: null,
      width: full.w,
      height: full.h,
    }, full.blob, thumb.blob);
    firstId = firstId || meta.id;
  }
  const p = await DB.get('projects', v.projectId);
  if (p) DB.put('projects', p); // bump "recently used"
  toast('Saved');
  if (files.length === 1) go('#/photo/' + firstId);
  else route();
}

for (const id of ['cameraInput', 'libraryInput']) {
  $('#' + id).addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    try { await savePhotos(files); } catch (err) { alert(err.message); }
  });
}

/* ---------- Screen: one photo and its notes ---------- */
async function showPhoto(id) {
  const ph = await DB.get('photos', id);
  if (!ph) return go('#/');
  const v = await DB.get('visits', ph.visitId);
  currentVisit = v;
  const tags = await DB.getSetting('tags', DEFAULT_TAGS);
  const siblings = (await DB.byIndex('photos', 'visitId', ph.visitId)).sort((a, b) => a.seq - b.seq);
  const projectPhotos = await DB.byIndex('photos', 'projectId', ph.projectId);
  const rooms = [...new Set(projectPhotos.map((x) => x.location).filter(Boolean))].sort();
  const idx = siblings.findIndex((x) => x.id === id);
  const prev = siblings[idx - 1];
  const next = siblings[idx + 1];
  const r = ph.reading || {};

  setBar({ title: `Photo ${ph.seq} of ${siblings.length}`, back: '#/visit/' + ph.visitId });
  view.innerHTML = `
    <div class="photo-wrap"><img id="photoImg" alt="Photo ${ph.seq}"></div>
    <div class="photo-meta">${fmtDate(ph.takenAt)} · ${fmtTime(ph.takenAt)}
      <span class="pager">
        <button class="pill" id="prevBtn" ${prev ? '' : 'disabled'}>‹ Prev</button>
        <button class="pill" id="nextBtn" ${next ? '' : 'disabled'}>Next ›</button>
      </span>
    </div>
    <form id="noteForm" class="note-form" autocomplete="off">
      <label class="field">
        <span>Location / room <em class="guess">draft field</em></span>
        <input name="location" list="rooms" value="${esc(ph.location)}" placeholder="e.g. Unit 504, bedroom">
        <datalist id="rooms">${rooms.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      </label>
      <div class="field">
        <span>Type <em class="guess">draft field</em></span>
        <div class="seg" id="typeSeg">${ITEM_TYPES.map((t) => `
          <button type="button" class="${ph.itemType === t ? 'on' : ''}" data-v="${t}">${t}</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <span>Tags <em class="guess">draft list</em></span>
        <div class="chips" id="tagChips">${tags.map((t) => `
          <button type="button" class="chip ${ph.tags.includes(t) ? 'on' : ''}" data-v="${esc(t)}">${esc(t)}</button>`).join('')}
        </div>
      </div>
      <label class="field">
        <span>Notes</span>
        <textarea name="notes" rows="5" placeholder="What did you see? (Tip: tap the mic on the keyboard to dictate.)">${esc(ph.notes)}</textarea>
      </label>
      <div class="field">
        <span>Sound level reading (optional) <em class="guess">draft field</em></span>
        <div class="reading">
          <input name="rValue" type="number" inputmode="decimal" step="0.1" placeholder="dB" value="${esc(r.value ?? '')}">
          <select name="rWeighting">${WEIGHTINGS.map((w) => `<option ${r.weighting === w ? 'selected' : ''}>${w}</option>`).join('')}</select>
          <select name="rMetric">${METRICS.map((m) => `<option ${r.metric === m ? 'selected' : ''}>${m}</option>`).join('')}</select>
        </div>
      </div>
      <div class="saved-note" id="savedNote">Saves automatically</div>
      <button type="button" class="btn danger-link" id="delPhoto">Delete photo</button>
    </form>
    <div class="bottom-bar two">
      <button class="btn secondary" id="doneBtn">Done</button>
      <button class="btn primary big" id="nextPhoto">📷 Next photo</button>
    </div>`;

  DB.get('images', id).then((img) => {
    if (!img) return;
    const u = blobUrl(img.full);
    $('#photoImg').src = u;
    $('#photoImg').onclick = () => openViewer(u);
  });

  const form = $('#noteForm');
  const save = debounce(async () => {
    const f = new FormData(form);
    ph.location = f.get('location').trim();
    ph.notes = f.get('notes');
    const val = f.get('rValue');
    ph.reading = val === '' ? null : { value: Number(val), weighting: f.get('rWeighting'), metric: f.get('rMetric') };
    await DB.put('photos', ph);
    $('#savedNote').textContent = 'Saved ' + fmtTime(Date.now());
  }, 400);
  form.addEventListener('input', save);
  form.addEventListener('change', save);

  $('#typeSeg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    ph.itemType = b.dataset.v;
    $('#typeSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    save();
  };
  $('#tagChips').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const t = b.dataset.v;
    ph.tags = ph.tags.includes(t) ? ph.tags.filter((x) => x !== t) : [...ph.tags, t];
    b.classList.toggle('on');
    save();
  };

  const leave = async (hash) => { await save.flush(); go(hash); };
  $('#prevBtn').onclick = () => prev && leave('#/photo/' + prev.id);
  $('#nextBtn').onclick = () => next && leave('#/photo/' + next.id);
  $('#doneBtn').onclick = () => leave('#/visit/' + ph.visitId);
  $('#nextPhoto').onclick = async () => { await save.flush(); $('#cameraInput').click(); };
  $('#backBtn').onclick = () => leave('#/visit/' + ph.visitId);
  $('#delPhoto').onclick = async () => {
    if (!confirm('Delete this photo and its notes?')) return;
    await DB.deletePhoto(id);
    go('#/visit/' + ph.visitId);
  };
}

/* ---------- Full-screen photo viewer ---------- */
function openViewer(src) {
  $('#viewerImg').src = src;
  $('#viewer').hidden = false;
}
$('#viewerClose').onclick = () => { $('#viewer').hidden = true; };
$('#viewer').onclick = (e) => { if (e.target.id === 'viewer') $('#viewer').hidden = true; };

/* ---------- Screen: settings ---------- */
async function showSettings() {
  setBar({ title: 'Settings', back: '#/' });
  const tags = await DB.getSetting('tags', DEFAULT_TAGS);
  const maxSide = Number(await DB.getSetting('photoMaxSide', 2400));
  const name = await DB.getSetting('inspector', '');
  let usage = '';
  if (navigator.storage?.estimate) {
    const est = await navigator.storage.estimate();
    usage = `${(est.usage / 1048576).toFixed(1)} MB used on this device`;
  }
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  view.innerHTML = `
    <form class="note-form" id="settingsForm">
      <label class="field"><span>Your name (for reports later)</span>
        <input name="inspector" value="${esc(name)}" placeholder="e.g. Evan">
      </label>
      <label class="field"><span>Tags (one per line)</span>
        <textarea name="tags" rows="10">${esc(tags.join('\n'))}</textarea>
      </label>
      <label class="field"><span>Photo size saved</span>
        <select name="maxSide">
          <option value="1600" ${maxSide === 1600 ? 'selected' : ''}>Small (1600 px, saves space)</option>
          <option value="2400" ${maxSide === 2400 ? 'selected' : ''}>Medium (2400 px, recommended)</option>
          <option value="0" ${maxSide === 0 ? 'selected' : ''}>Full size</option>
        </select>
      </label>
      <div class="saved-note" id="setSaved">Saves automatically</div>
    </form>
    <section class="card info">
      <div><span>Storage</span>${esc(usage || 'Unknown')}</div>
      <div><span>Protected</span>${persisted ? 'Yes' : 'Not yet (add to Home Screen)'}</div>
      <div><span>Version</span>${APP_VERSION}</div>
    </section>
    <p class="hint">Photos and notes are stored only on this phone for now. Export and reports come in the next phase.</p>`;
  const form = $('#settingsForm');
  const save = debounce(async () => {
    const f = new FormData(form);
    const list = f.get('tags').split('\n').map((s) => s.trim()).filter(Boolean);
    await DB.setSetting('tags', list.length ? list : DEFAULT_TAGS);
    await DB.setSetting('photoMaxSide', Number(f.get('maxSide')));
    await DB.setSetting('inspector', f.get('inspector').trim());
    $('#setSaved').textContent = 'Saved';
  }, 400);
  form.addEventListener('input', save);
  form.addEventListener('change', save);
}

/* ---------- Toast ---------- */
let toastEl;
function toast(msg) {
  if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'toast'; document.body.append(toastEl); }
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 1500);
}

/* ---------- Service worker: offline + auto-update ---------- */
if ('serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const showUpdate = (worker) => {
      $('#updateBanner').hidden = false;
      $('#updateBtn').onclick = () => worker.postMessage('skipWaiting');
    };
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate(w);
      });
    });
    // Check for a new version whenever the app comes back to the foreground.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  });
}

// Ask the browser not to clear our data when space is low.
navigator.storage?.persist?.().catch(() => {});

route();
