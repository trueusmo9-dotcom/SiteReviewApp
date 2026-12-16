/* Site Review: main app (screens, folders, camera, notes). No build step; plain JS. */
const APP_VERSION = '0.6.0';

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
const visitLabel = (v) => [v.reviewNo ? `Site Review #${v.reviewNo}` : '', fmtDate(v.date)].filter(Boolean).join(' · ');
const fmtSize = (b) => b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB'
  : b >= 1048576 ? Math.round(b / 1048576) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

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

/* ---------- Folders (levels > areas, any depth) ---------- */
// Folders are kept in the order they were created, so you can type levels in building order.
const byCreated = (a, b) => a.createdAt - b.createdAt;

function childrenOf(folders, parentId) {
  return folders.filter((f) => (f.parentId || null) === (parentId || null)).sort(byCreated);
}

function pathOf(folders, id) {
  const path = [];
  let f = folders.find((x) => x.id === id);
  while (f) {
    path.unshift(f);
    f = folders.find((x) => x.id === f.parentId);
  }
  return path;
}

const folderLabel = (folders, id) => pathOf(folders, id).map((f) => f.name).join(' › ');

// All ids in a folder's subtree (itself included).
function subtreeIds(folders, id) {
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) if (ids.has(f.parentId) && !ids.has(f.id)) { ids.add(f.id); grew = true; }
  }
  return ids;
}

// Flattened tree for drop-downs (shown as full paths, e.g. "L6 › Suite 604")
function flatTree(folders, parentId = null, depth = 0, out = []) {
  for (const f of childrenOf(folders, parentId)) {
    out.push({ id: f.id, name: f.name, depth });
    flatTree(folders, f.id, depth + 1, out);
  }
  return out;
}

function folderOptions(folders, selected, { none = '— No folder —' } = {}) {
  return `<option value="">${esc(none)}</option>` + flatTree(folders).map((f) =>
    `<option value="${f.id}" ${f.id === selected ? 'selected' : ''}>${esc(folderLabel(folders, f.id))}</option>`).join('');
}

async function newFolder(projectId, parentId) {
  const folders = await DB.byIndex('folders', 'projectId', projectId);
  const where = parentId ? `inside ${folderLabel(folders, parentId)}` : 'at the top level';
  const data = await sheet('New folder', [
    { name: 'name', label: `Folder name (${where})`, required: true, placeholder: parentId ? 'e.g. Suite 604, Electrical room' : 'e.g. P1, L6, MPH, Roof' },
  ], 'Add');
  if (!data || !data.name) return null;
  return DB.put('folders', { id: DB.uid(), projectId, parentId: parentId || null, name: data.name });
}

// Breadcrumb: "All folders › L6 › Suite 604", each part a link.
function crumbs(folders, folderId, base) {
  const parts = [`<a href="${base}">All folders</a>`];
  for (const f of pathOf(folders, folderId)) parts.push(`<a href="${base}/${f.id}">${esc(f.name)}</a>`);
  return `<nav class="crumbs">${parts.join('<span>›</span>')}</nav>`;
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
      <span>${esc(f.label)}</span>
      ${f.type === 'textarea'
        ? `<textarea name="${f.name}" rows="3" placeholder="${esc(f.placeholder || '')}">${esc(f.value)}</textarea>`
        : `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value)}"
             placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''} autocapitalize="sentences">`}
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
function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

async function route() {
  releaseUrls();
  if (!$('#docViewer').hidden) closeDoc(true);
  window.scrollTo(0, 0);
  const [, screen, id, sub] = (location.hash || '#/').split('/');
  try {
    if (screen === 'project') await showProject(id);
    else if (screen === 'folders') await showFolderSetup(id, sub || null);
    else if (screen === 'docs') await showDocs(id);
    else if (screen === 'visit') await showVisit(id, sub || null);
    else if (screen === 'photo') await showPhoto(id);
    else if (screen === 'settings') await showSettings();
    else if (screen === 'astc') await Astc.show(id);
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
  if (!data || !data.name) return null;
  return DB.put('projects', { ...p, ...data, id: p.id || DB.uid() });
}

/* ---------- Screen: one project (folders + site visits) ---------- */
async function showProject(id) {
  const p = await DB.get('projects', id);
  if (!p) return go('#/');
  setBar({ title: p.name, back: '#/', action: { label: 'Edit', onClick: async () => { if (await editProject(p)) route(); } } });
  const [visitsRaw, photos, folders, docs, tests] = await Promise.all([
    DB.byIndex('visits', 'projectId', id), DB.byIndex('photos', 'projectId', id), DB.byIndex('folders', 'projectId', id),
    DB.byIndex('docs', 'projectId', id), DB.byIndex('astcTests', 'projectId', id)]);
  tests.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
  const docsSize = docs.reduce((n, d) => n + d.size, 0);
  const visits = visitsRaw.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
  const count = (vid) => photos.filter((ph) => ph.visitId === vid).length;
  const top = childrenOf(folders, null).map((f) => f.name);
  view.innerHTML = `
    <section class="card info">
      ${p.number ? `<div><span>Project #</span>${esc(p.number)}</div>` : ''}
      ${p.client ? `<div><span>Client</span>${esc(p.client)}</div>` : ''}
      ${p.address ? `<div><span>Address</span>${esc(p.address)}</div>` : ''}
    </section>
    <h3 class="section-title">Folders</h3>
    <ul class="list"><li><a href="#/folders/${id}">
      <strong>📁 Set up folders</strong>
      <small>${top.length ? esc(top.join(', ')) : 'Levels and rooms, e.g. P1, L6, MPH, Roof'}</small>
    </a></li></ul>
    <h3 class="section-title">Documents</h3>
    <ul class="list"><li><a href="#/docs/${id}">
      <strong>📄 Reports and drawings</strong>
      <small>${docs.length ? `${plural(docs.length, 'file')} · ${fmtSize(docsSize)}` : 'Add the design report and drawings to open them on site'}</small>
    </a></li></ul>
    <h3 class="section-title">ASTC tests</h3>
    ${tests.length ? `<ul class="list">${tests.map((t) => `
      <li><a href="#/astc/${t.id}">
        <strong>📍 ${esc(t.name)}</strong>
        <small>${esc([fmtDate(t.date), plural(t.markers.length, 'file')].filter(Boolean).join(' · '))}</small>
      </a></li>`).join('')}</ul>` : ''}
    <button class="btn link" id="newAstc">+ New ASTC test</button>
    <h3 class="section-title">Site visits</h3>
    ${visits.length ? `<ul class="list">${visits.map((v) => `
      <li><a href="#/visit/${v.id}">
        <strong>${esc(visitLabel(v))}</strong>
        ${v.purpose ? `<small>${esc(v.purpose)}</small>` : ''}
        <small>${plural(count(v.id), 'photo')}</small>
      </a></li>`).join('')}</ul>`
    : `<div class="empty"><p>No site visits yet.</p></div>`}
    <button class="btn danger-link" id="delProject">Delete project</button>
    <div class="bottom-bar"><button class="btn primary big" id="newVisit">+ Start site visit</button></div>`;
  $('#newVisit').onclick = async () => {
    const nextNo = visits.reduce((m, x) => Math.max(m, Number(x.reviewNo) || 0), 0) + 1;
    const v = await editVisit({ projectId: id, date: today(), reviewNo: String(nextNo) });
    if (v) { await DB.put('projects', p); go('#/visit/' + v.id); }
  };
  $('#newAstc').onclick = () => Astc.create(id);
  $('#delProject').onclick = async () => {
    if (!confirm(`Delete "${p.name}" and all its folders, visits and photos? This cannot be undone.`)) return;
    await DB.deleteProject(id);
    go('#/');
  };
}

async function editVisit(v) {
  const data = await sheet(v.id ? 'Edit site visit' : 'New site visit', [
    { name: 'reviewNo', label: 'Site review #', type: 'number', value: v.reviewNo, placeholder: 'e.g. 3' },
    { name: 'date', label: 'Date', type: 'date', value: v.date, required: true },
    { name: 'purpose', label: 'Purpose (optional)', value: v.purpose, placeholder: 'e.g. Construction review #2' },
  ], v.id ? 'Save' : 'Start');
  if (!data) return null;
  return DB.put('visits', { ...v, ...data, id: v.id || DB.uid() });
}

/* ---------- Screen: project documents (design report, drawings) ---------- */
// Stored on the phone so they open offline on site. Not included in backups.
async function showDocs(projectId) {
  const p = await DB.get('projects', projectId);
  if (!p) return go('#/');
  setBar({ title: 'Documents', back: '#/project/' + projectId });
  const docs = (await DB.byIndex('docs', 'projectId', projectId))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const total = docs.reduce((n, d) => n + d.size, 0);
  let free = '';
  if (navigator.storage?.estimate) {
    const est = await navigator.storage.estimate();
    if (est.quota) free = ` · ${fmtSize(Math.max(0, est.quota - est.usage))} free for the app`;
  }
  view.innerHTML = `
    <div class="visit-head"><strong>${esc(p.name)}</strong>
      <span>${docs.length ? `${plural(docs.length, 'file')} · ${fmtSize(total)} on this phone` : 'No documents yet'}${free}</span></div>
    ${docs.length ? `<ul class="list docs">${docs.map((d) => `
      <li data-id="${d.id}">
        <button class="doc-open" data-id="${d.id}">
          <strong>${isPdf(d) ? '📕' : '📄'} ${esc(d.name)}</strong>
          <small>${fmtSize(d.size)} · added ${esc(fmtDate(d.createdAt))}</small>
          ${d.tooBig ? '<small class="warn">Too big for the built-in viewer on this phone. Tapping opens it in another app.</small>' : ''}
        </button>
        <div class="doc-actions">
          ${d.tooBig ? `<button class="doc-view" data-id="${d.id}">Try built-in viewer</button>` : ''}
          <button class="doc-ext" data-id="${d.id}">Open in another app</button>
          <button class="doc-del" data-id="${d.id}">Remove</button>
        </div>
      </li>`).join('')}</ul>`
    : `<div class="empty"><p>Add the acoustical design report and the mechanical or architectural drawings.</p>
       <p>They're saved on this phone, so they open on site with no signal.</p></div>`}
    <p class="hint">Documents are not included in backups. Remove old ones here to free up space.</p>
    <input type="file" id="docInput" multiple hidden>
    <div class="bottom-bar"><button class="btn primary big" id="addDocs">+ Add documents</button></div>`;

  $('#addDocs').onclick = () => $('#docInput').click();
  $('#docInput').onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    const need = files.reduce((n, f) => n + f.size, 0);
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (est.quota && need > est.quota - est.usage) {
        alert(`Not enough space: these need ${fmtSize(need)}, and the app has ${fmtSize(Math.max(0, est.quota - est.usage))} free. Remove some documents first.`);
        return;
      }
    }
    let i = 0;
    for (const f of files) {
      toast(`Saving ${++i} of ${files.length}: ${f.name}`);
      try {
        await DB.addDoc({ id: DB.uid(), projectId, name: f.name, size: f.size, type: f.type || '' }, f);
      } catch (err) {
        alert(`Could not save ${f.name}: ${err.message}`);
      }
    }
    toast('Saved');
    route();
  };
  const docById = (id) => docs.find((d) => d.id === id);
  view.querySelectorAll('.doc-open').forEach((b) => {
    b.onclick = () => {
      const d = docById(b.dataset.id);
      if (d.tooBig) shareDoc(d); else openDoc(d);
    };
  });
  view.querySelectorAll('.doc-view').forEach((b) => { b.onclick = () => openDoc(docById(b.dataset.id)); });
  view.querySelectorAll('.doc-ext').forEach((b) => { b.onclick = () => shareDoc(docById(b.dataset.id)); });
  view.querySelectorAll('.doc-del').forEach((b) => {
    b.onclick = async () => {
      const d = docs.find((x) => x.id === b.dataset.id);
      if (!confirm(`Remove "${d.name}" from this phone? (${fmtSize(d.size)})`)) return;
      await DB.deleteDoc(d.id);
      route();
    };
  });
}

// Full-screen viewer. PDFs use the built-in viewer (all pages, pinch zoom, find);
// other files show in a frame. "Open in…" hands the file to another app.
let docUrl = null;
const isPdf = (d) => d.type === 'application/pdf' || /\.pdf$/i.test(d.name);

async function docFile(d) {
  const row = await DB.get('docFiles', d.id);
  if (!row) { alert('This file is missing. Remove it and add it again.'); return null; }
  return new File([row.blob], d.name, { type: d.type || row.blob.type || 'application/octet-stream' });
}

// Hand a document to another app (Files, Acrobat, PDF Expert…) through the share sheet.
// Never falls back to a download: in a home-screen app that leaves you stuck with no way back.
async function shareDoc(d) {
  const file = await docFile(d);
  if (!file) return;
  const hint = 'Tap <b>Save or share</b>, then pick your PDF app (for example Acrobat or PDF Expert), or <b>Save to Files</b>.';
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (err) {
      if (err.name === 'AbortError') return;
      // The tap "expired" while the file loaded: offer a fresh button to tap.
    }
  }
  makeFile(async () => file, 'Open in another app', hint);
}

// If the app restarts while a document is open, the phone ran out of memory showing it.
// Remember that, and send that document to another app next time.
const VIEWING_KEY = 'site-review-viewing-doc';
async function checkViewerCrash() {
  const id = localStorage.getItem(VIEWING_KEY);
  if (!id) return;
  localStorage.removeItem(VIEWING_KEY);
  const d = await DB.get('docs', id);
  if (!d) return;
  await DB.put('docs', { ...d, tooBig: true });
  alert(`"${d.name}" was too big for the built-in viewer and closed the app. From now on, tapping it opens it in another app (you can still try the built-in viewer from its row).`);
}

async function openDoc(d) {
  const file = await docFile(d);
  if (!file) return false;
  $('#astcBar').hidden = true;
  PdfViewer.setTapHandler(null);
  if (isPdf(d)) localStorage.setItem(VIEWING_KEY, d.id);
  $('#docName').textContent = d.name;
  $('#docShare').onclick = () => shareDoc(d);
  $('#docViewer').hidden = false;
  closeFind();
  const pdf = isPdf(d);
  $('#pdfTools').hidden = !pdf;
  $('#pdfScroll').hidden = !pdf;
  $('#docFrame').hidden = pdf;
  if (pdf) {
    try {
      await PdfViewer.open(file, $('#docViewer'));
    } catch (err) {
      console.error(err);
      $('.pdf-status').hidden = false;
      $('.pdf-status').textContent = 'Could not open this PDF here. Tap "Open in…" to view it in another app.';
      return false;
    }
  } else {
    docUrl = URL.createObjectURL(file);
    $('#docFrame').src = docUrl;
  }
  return true;
}

// Called once when the viewer closes (the ASTC screen uses it to refresh its list).
let onDocClose = null;

function closeDoc(navigating = false) {
  localStorage.removeItem(VIEWING_KEY);
  $('#docViewer').hidden = true;
  $('#astcBar').hidden = true;
  PdfViewer.setTapHandler(null);
  const cb = onDocClose;
  onDocClose = null;
  if (cb && !navigating) cb();
  PdfViewer.close();
  $('#docFrame').src = 'about:blank';
  if (docUrl) { URL.revokeObjectURL(docUrl); docUrl = null; }
}
$('#docClose').onclick = () => closeDoc();
$('#zoomIn').onclick = () => PdfViewer.zoomBy(1.5);
$('#zoomOut').onclick = () => PdfViewer.zoomBy(1 / 1.5);
PdfViewer.attachGestures($('#pdfScroll'));

/* Find in document */
function closeFind() {
  $('#findBar').hidden = true;
  $('#pdfTools').classList.remove('hidden-by-find');
  $('#findInput').value = '';
  $('#findCount').textContent = '';
  lastFind = '';
  PdfViewer.clearSearch();
}
$('#findBtn').onclick = () => {
  $('#findBar').hidden = false;
  $('#pdfTools').classList.add('hidden-by-find');
  $('#findInput').focus();
};
$('#findDone').onclick = closeFind;
let lastFind = '';
const runFind = async () => {
  const q = $('#findInput').value;
  if (q === lastFind) return; // already searched (Enter after typing)
  lastFind = q;
  if (!q.trim()) { PdfViewer.clearSearch(); $('#findCount').textContent = ''; return; }
  const n = await PdfViewer.search(q, (i) => { $('#findCount').textContent = `Searching p.${i + 1}…`; });
  if ($('#findInput').value !== q) return; // a newer search is running
  $('#findCount').textContent = n ? `1 of ${n}` : 'No matches';
};
$('#findBar').onsubmit = (e) => { e.preventDefault(); $('#findInput').blur(); runFind(); };
$('#findInput').addEventListener('input', debounce(runFind, 500));
const showStep = (r) => { if (r.total) $('#findCount').textContent = `${r.n} of ${r.total}`; };
$('#findNext').onclick = () => showStep(PdfViewer.next());
$('#findPrev').onclick = () => showStep(PdfViewer.prev());

/* ---------- Folder list (shared by setup and visit screens) ---------- */
function folderListHtml(folders, parentId, base, countFor) {
  const kids = childrenOf(folders, parentId);
  if (!kids.length) return '';
  return `<ul class="list folders">${kids.map((f) => {
    const sub = childrenOf(folders, f.id).length;
    const meta = [sub ? plural(sub, 'folder') : '', countFor && countFor(f.id) ? plural(countFor(f.id), 'photo') : ''].filter(Boolean).join(' · ');
    return `<li><a href="${base}/${f.id}"><strong>📁 ${esc(f.name)}</strong>${meta ? `<small>${meta}</small>` : ''}</a></li>`;
  }).join('')}</ul>`;
}

async function renameFolder(f) {
  const data = await sheet('Rename folder', [{ name: 'name', label: 'Folder name', value: f.name, required: true }]);
  if (!data || !data.name) return false;
  await DB.put('folders', { ...f, name: data.name });
  return true;
}

async function deleteFolder(f) {
  if (!confirm(`Delete folder "${f.name}"? Its photos and subfolders are kept and move up one level.`)) return false;
  await DB.deleteFolder(f.id);
  return true;
}

/* ---------- Screen: set up folders before the visit ---------- */
async function showFolderSetup(projectId, folderId) {
  const p = await DB.get('projects', projectId);
  if (!p) return go('#/');
  const folders = await DB.byIndex('folders', 'projectId', projectId);
  const cur = folders.find((f) => f.id === folderId) || null;
  const base = '#/folders/' + projectId;
  setBar({
    title: cur ? cur.name : 'Folders',
    back: cur ? (cur.parentId ? `${base}/${cur.parentId}` : base) : '#/project/' + projectId,
    action: cur ? { label: 'Rename', onClick: async () => { if (await renameFolder(cur)) route(); } } : null,
  });
  const list = folderListHtml(folders, folderId, base);
  view.innerHTML = `
    ${crumbs(folders, folderId, base)}
    ${list || `<div class="empty"><p>${cur ? `No folders inside ${esc(cur.name)} yet.` : 'No folders yet.'}</p>
      <p>${cur ? 'Add areas like Suite 604, Electrical room, Mechanical room.' : 'Add the levels first, like P1, L6, L8, MPH, UMPH, Roof. Then tap a level to add rooms inside it.'}</p></div>`}
    ${cur ? '<button class="btn danger-link" id="delFolder">Delete this folder</button>' : ''}
    <div class="bottom-bar"><button class="btn primary big" id="addFolder">+ New folder${cur ? ' in ' + esc(cur.name) : ''}</button></div>`;
  $('#addFolder').onclick = async () => { if (await newFolder(projectId, folderId)) route(); };
  if (cur) $('#delFolder').onclick = async () => { if (await deleteFolder(cur)) go(cur.parentId ? `${base}/${cur.parentId}` : base); };
}

/* ---------- Screen: a site visit, browsing folders (photo grid + camera) ---------- */
let currentVisit = null;
let currentFolderId = null;

async function showVisit(id, folderId) {
  const v = await DB.get('visits', id);
  if (!v) return go('#/');
  currentVisit = v;
  const [p, folders, allPhotos] = await Promise.all([
    DB.get('projects', v.projectId), DB.byIndex('folders', 'projectId', v.projectId), DB.byIndex('photos', 'visitId', id)]);
  const cur = folders.find((f) => f.id === folderId) || null;
  currentFolderId = cur ? cur.id : null;
  const base = '#/visit/' + id;
  setBar({
    title: cur ? cur.name : (v.reviewNo ? `Site Review #${v.reviewNo}` : fmtDate(v.date)),
    back: cur ? (cur.parentId ? `${base}/${cur.parentId}` : base) : '#/project/' + v.projectId,
    action: cur
      ? { label: 'Rename', onClick: async () => { if (await renameFolder(cur)) route(); } }
      : { label: 'Edit', onClick: async () => { if (await editVisit(v)) route(); } },
  });
  const countFor = (fid) => {
    const ids = subtreeIds(folders, fid);
    return allPhotos.filter((ph) => ids.has(ph.folderId)).length;
  };
  const photos = allPhotos.filter((ph) => (ph.folderId || null) === currentFolderId).sort((a, b) => a.seq - b.seq);
  const list = folderListHtml(folders, currentFolderId, base, countFor);
  view.innerHTML = `
    <div class="visit-head">
      <strong>${esc(p?.name || '')}</strong>
      <span>${esc(visitLabel(v))}${v.purpose ? ' · ' + esc(v.purpose) : ''}</span>
    </div>
    ${crumbs(folders, currentFolderId, base)}
    ${list}
    <button class="btn link" id="addFolder">+ New folder${cur ? ' in ' + esc(cur.name) : ''}</button>
    ${photos.length ? `<h3 class="section-title">${cur ? 'Photos in ' + esc(cur.name) : 'Photos not in a folder'}</h3>
      <div class="grid">${photos.map((ph) => `
      <a class="tile" href="#/photo/${ph.id}" data-id="${ph.id}">
        <img alt="" loading="lazy">
        <span class="num">${ph.seq}</span>
        <span class="cap">${esc(ph.title || ph.notes || 'No title yet')}</span>
      </a>`).join('')}</div>`
    : (list ? '' : `<div class="empty"><p>No photos here yet.</p><p>Tap <b>Take photo</b> and it goes ${cur ? 'in <b>' + esc(cur.name) + '</b>' : 'here'}.</p></div>`)}
    ${cur ? '' : `<button class="btn secondary wide" id="reportBtn">📄 Make Word report</button>
      <button class="btn danger-link" id="delVisit">Delete this site visit</button>`}
    <div class="bottom-bar two">
      <button class="btn secondary" id="fromLibrary">Library</button>
      <button class="btn primary big" id="takePhoto">📷 Take photo</button>
    </div>`;
  for (const ph of photos) {
    DB.get('images', ph.id).then((img) => {
      const el = $(`.tile[data-id="${ph.id}"] img`);
      if (img && el) el.src = blobUrl(img.thumb);
    });
  }
  $('#takePhoto').onclick = () => $('#cameraInput').click();
  $('#fromLibrary').onclick = () => $('#libraryInput').click();
  $('#addFolder').onclick = async () => {
    const f = await newFolder(v.projectId, currentFolderId);
    if (f) go(`${base}/${f.id}`);
  };
  if (!cur) {
    $('#reportBtn').onclick = () => makeFile(
      (prog) => Export.wordReport(id, (i, n) => prog(`Adding photo ${i} of ${n}…`)),
      'Word report ready',
      'Tap <b>Save or share</b>, then pick <b>Save to Files</b>, <b>Drive</b> or <b>Mail</b>.');
    $('#delVisit').onclick = async () => {
      if (!confirm('Delete this site visit and all its photos? Folders are kept. This cannot be undone.')) return;
      await DB.deleteVisit(id);
      go('#/project/' + v.projectId);
    };
  }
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
      folderId: currentFolderId, // the folder you're in when you take it
      seq: ++seq,
      takenAt: file.lastModified || Date.now(),
      title: '',
      notes: '',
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

/* ---------- Screen: one photo (folder, title, notes) ---------- */
async function showPhoto(id) {
  const ph = await DB.get('photos', id);
  if (!ph) return go('#/');
  currentVisit = await DB.get('visits', ph.visitId);
  let folders = await DB.byIndex('folders', 'projectId', ph.projectId);
  const siblings = (await DB.byIndex('photos', 'visitId', ph.visitId))
    .filter((x) => (x.folderId || null) === (ph.folderId || null)).sort((a, b) => a.seq - b.seq);
  const idx = siblings.findIndex((x) => x.id === id);
  const prev = siblings[idx - 1];
  const next = siblings[idx + 1];
  const folderHash = () => '#/visit/' + ph.visitId + (ph.folderId ? '/' + ph.folderId : '');
  const newOpt = '<option value="__new">+ New folder…</option>';

  setBar({ title: `Photo ${ph.seq}`, back: folderHash() });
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
        <span>Folder</span>
        <select name="folderId" id="folderSelect">${folderOptions(folders, ph.folderId)}${newOpt}</select>
      </label>
      <label class="field">
        <span>Title</span>
        <input name="title" value="${esc(ph.title)}" placeholder="e.g. Unsealed duct penetration">
      </label>
      <label class="field">
        <span>Notes</span>
        <textarea name="notes" rows="6" placeholder="What did you see? (Tip: tap the mic on the keyboard to dictate.)">${esc(ph.notes)}</textarea>
      </label>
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
  const sel = $('#folderSelect');
  const save = debounce(async () => {
    ph.title = form.elements.title.value.trim();
    ph.notes = form.elements.notes.value;
    await DB.put('photos', ph);
    $('#savedNote').textContent = 'Saved ' + fmtTime(Date.now());
  }, 400);
  form.elements.title.addEventListener('input', save);
  form.elements.notes.addEventListener('input', save);

  sel.addEventListener('change', async () => {
    if (sel.value === '__new') {
      // The new folder goes inside the photo's current folder (or top level if it has none).
      const f = await newFolder(ph.projectId, ph.folderId);
      if (f) {
        folders = await DB.byIndex('folders', 'projectId', ph.projectId);
        ph.folderId = f.id;
        sel.innerHTML = folderOptions(folders, f.id) + newOpt;
      }
      sel.value = ph.folderId || '';
    } else {
      ph.folderId = sel.value || null;
    }
    save.flush();
  });

  const leave = async (hash) => { await save.flush(); go(hash); };
  $('#prevBtn').onclick = () => prev && leave('#/photo/' + prev.id);
  $('#nextBtn').onclick = () => next && leave('#/photo/' + next.id);
  $('#doneBtn').onclick = () => leave(folderHash());
  $('#backBtn').onclick = () => leave(folderHash());
  // The next photo goes in the same folder as this one.
  // Open the camera right away (iPhone only allows it straight from the tap); saving runs alongside.
  $('#nextPhoto').onclick = () => {
    currentFolderId = ph.folderId || null;
    $('#cameraInput').click();
    save.flush();
  };
  $('#delPhoto').onclick = async () => {
    if (!confirm('Delete this photo and its notes?')) return;
    await DB.deletePhoto(id);
    go(folderHash());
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
  const maxSide = Number(await DB.getSetting('photoMaxSide', 2400));
  const name = await DB.getSetting('inspector', '');
  const lastBackup = await DB.getSetting('lastBackup', null);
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
    <h3 class="section-title">Backup</h3>
    <section class="card">
      <p class="hint">Everything is stored on this phone. Back up to Google Drive now and then so nothing is lost if the phone is.</p>
      <p class="hint">Last backup: <b>${lastBackup ? esc(fmtDate(lastBackup) + ', ' + fmtTime(lastBackup)) : 'never'}</b></p>
      <button class="btn primary wide" id="backupBtn">Back up now</button>
      <button class="btn secondary wide" id="restoreBtn">Restore from a backup file</button>
      <input type="file" id="restoreInput" accept=".zip,application/zip" hidden>
    </section>`;
  $('#backupBtn').onclick = () => makeFile(
    (prog) => Export.backup((i, n) => prog(`Packing photo ${i} of ${n}…`)),
    'Backup ready',
    'Tap <b>Save or share</b>, then pick <b>Drive</b> (or <b>Save to Files</b> → Google Drive).',
    async () => { await DB.setSetting('lastBackup', Date.now()); route(); });
  $('#restoreBtn').onclick = () => $('#restoreInput').click();
  $('#restoreInput').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!confirm('Restore from this backup? Its projects and photos are added to this phone. Nothing already on the phone is deleted.')) return;
    toast('Restoring…');
    try {
      const r = await Export.restore(file);
      alert(`Restored ${plural(r.projects, 'project')} and ${plural(r.photos, 'photo')}.`);
      go('#/');
    } catch (err) {
      alert(err.message);
    }
  };
  const form = $('#settingsForm');
  const save = debounce(async () => {
    const f = new FormData(form);
    await DB.setSetting('photoMaxSide', Number(f.get('maxSide')));
    await DB.setSetting('inspector', f.get('inspector').trim());
    $('#setSaved').textContent = 'Saved';
  }, 400);
  form.addEventListener('input', save);
  form.addEventListener('change', save);
}

/* ---------- Build a file, then offer it to the share sheet ---------- */
// The share sheet has to open from a tap, so building and sharing are two steps.
async function makeFile(build, readyTitle, readyHint, onShared) {
  const dlg = $('#fileDlg');
  $('#fileTitle').textContent = 'Preparing…';
  $('#fileMsg').textContent = 'Getting things ready…';
  $('#fileShare').hidden = true;
  dlg.showModal();
  let file;
  try {
    file = await build((msg) => { $('#fileMsg').textContent = msg; });
  } catch (err) {
    $('#fileTitle').textContent = 'Something went wrong';
    $('#fileMsg').textContent = err.message;
    return;
  }
  $('#fileTitle').textContent = readyTitle;
  $('#fileMsg').innerHTML = `${esc(file.name)} · ${file.size < 1048576 ? Math.max(1, Math.round(file.size / 1024)) + ' KB' : (file.size / 1048576).toFixed(1) + ' MB'}<br>${readyHint}`;
  $('#fileShare').hidden = false;
  $('#fileShare').onclick = async () => {
    const result = await Export.share(file);
    if (result !== 'cancelled') {
      dlg.close();
      if (onShared) onShared();
    }
  };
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

// Start once every script (astc.js too) has loaded.
window.addEventListener('DOMContentLoaded', () => {
  checkViewerCrash().then(() => { if (location.hash.startsWith('#/docs/') || location.hash.startsWith('#/astc/')) route(); });
  route();
});
