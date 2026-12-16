/*
 * ASTC field testing: mark on a drawing (PDF) where each Norsonic file was taken.
 *
 * A test belongs to a project and has a name, date, notes for the whole test, one drawing
 * (a PDF from the project's Documents) and a list of markers. Each marker stores its page and
 * its position on that page from 0 to 1 (so it stays put at any zoom), the file number,
 * what was measured (source, receiver, ambient, reverb) and an optional sound level in dB.
 * Kept in the astcTests store; see db.js. Ready for a report later.
 */
const Astc = (() => {
  const TYPES = {
    source: 'Source',
    receiver: 'Receiver',
    ambient: 'Ambient',
    reverb: 'Reverb',
  };
  const typeLabel = (t) => TYPES[t] || t;
  const byFileNo = (a, b) => String(a.fileNo).localeCompare(String(b.fileNo), undefined, { numeric: true })
    || a.createdAt - b.createdAt;

  async function save(test) {
    await DB.put('astcTests', test);
  }

  /* ---------- New / edit test ---------- */
  async function editTest(t) {
    const data = await sheet(t.id ? 'Edit ASTC test' : 'New ASTC test', [
      { name: 'name', label: 'Test name', value: t.name, required: true, placeholder: 'e.g. Suite 604 to 605, demising wall' },
      { name: 'date', label: 'Date', type: 'date', value: t.date, required: true },
    ], t.id ? 'Save' : 'Create');
    if (!data || !data.name) return null;
    return DB.put('astcTests', { markers: [], notes: '', docId: null, ...t, ...data, id: t.id || DB.uid() });
  }

  async function create(projectId) {
    const t = await editTest({ projectId, date: today() });
    if (t) go('#/astc/' + t.id);
  }

  /* ---------- Screen: one test ---------- */
  async function show(id) {
    const test = await DB.get('astcTests', id);
    if (!test) return go('#/');
    const [p, doc, pdfs] = await Promise.all([
      DB.get('projects', test.projectId),
      test.docId ? DB.get('docs', test.docId) : null,
      DB.byIndex('docs', 'projectId', test.projectId)]);
    setBar({
      title: test.name,
      back: '#/project/' + test.projectId,
      action: { label: 'Edit', onClick: async () => { if (await editTest(test)) route(); } },
    });
    const markers = [...test.markers].sort(byFileNo);
    const counts = Object.keys(TYPES).map((k) => [k, markers.filter((m) => m.type === k).length]);
    const drawing = doc
      ? `<div class="astc-doc"><strong>📕 ${esc(doc.name)}</strong>
          <small>${fmtSize(doc.size)}${doc.tooBig ? ' · <span class="warn">Closed the app once before. If it does again, use a smaller PDF (just the floor plan you need).</span>' : ''}</small>
          <button class="btn link" id="changeDoc">Change drawing</button></div>`
      : `<p class="hint">${test.docId ? 'The drawing was removed from this phone. Choose it again (the markers are kept).' : 'No drawing yet. Add the floor plan PDF to start marking where files were taken.'}</p>`;

    view.innerHTML = `
      <div class="visit-head"><strong>${esc(p?.name || '')}</strong><span>${esc(fmtDate(test.date))}</span></div>
      <h3 class="section-title">Drawing</h3>
      <section class="card">${drawing}</section>
      <h3 class="section-title">Files (${markers.length})</h3>
      ${markers.length ? `
        <div class="astc-legend">${counts.map(([k, n]) => `<span data-type="${k}"><i></i>${TYPES[k]} ${n}</span>`).join('')}</div>
        <ul class="list astc-list">${markers.map((m) => `
          <li><button data-id="${m.id}">
            <span class="astc-dot" data-type="${m.type}">${esc(m.fileNo)}</span>
            <span><strong>File ${esc(m.fileNo)} · ${esc(typeLabel(m.type))}</strong>
            <small>${[m.level !== '' && m.level != null ? esc(m.level) + ' dB' : '', `Page ${m.page + 1}`].filter(Boolean).join(' · ')}</small></span>
          </button></li>`).join('')}</ul>`
      : `<p class="hint">No files marked yet. Open the drawing, tap a type, then tap where the file was taken.</p>`}
      ${doc ? '<button class="btn secondary wide" id="exportPdf">📄 Export marked-up PDF</button>' : ''}
      <h3 class="section-title">Notes for this test</h3>
      <form class="note-form" id="astcNotes" autocomplete="off">
        <textarea name="notes" rows="6" placeholder="Rooms, partition, meter settings, conditions… (Tip: tap the mic on the keyboard to dictate.)">${esc(test.notes)}</textarea>
        <div class="saved-note" id="astcSaved">Saves automatically</div>
      </form>
      <button class="btn danger-link" id="delTest">Delete this ASTC test</button>
      <div class="bottom-bar"><button class="btn primary big" id="openDrawing">${doc ? '📍 Open drawing to mark files' : '+ Add drawing PDF'}</button></div>`;

    const form = $('#astcNotes');
    const saveNotes = debounce(async () => {
      test.notes = form.elements.notes.value;
      await save(test);
      $('#astcSaved').textContent = 'Saved ' + fmtTime(Date.now());
    }, 400);
    form.elements.notes.addEventListener('input', saveNotes);
    $('#backBtn').onclick = async () => { await saveNotes.flush(); go('#/project/' + test.projectId); };

    const openIt = async (focus) => { await saveNotes.flush(); openDrawing(test, focus); };
    $('#openDrawing').onclick = () => (doc ? openIt() : pickDrawing(test, pdfs));
    if (doc) $('#changeDoc').onclick = () => pickDrawing(test, pdfs);
    if (doc) {
      $('#exportPdf').onclick = async () => {
        await saveNotes.flush();
        makeFile(async (prog) => {
          const file = await docFile(doc);
          if (!file) throw new Error('The drawing is missing from this phone. Choose it again.');
          return AstcPdf.build(test, p, doc, file, prog);
        }, 'Marked-up PDF ready', 'Tap <b>Save or share</b>, then pick <b>Save to Files</b>, <b>Drive</b> or <b>Mail</b>.');
      };
    }
    view.querySelectorAll('.astc-list button').forEach((b) => {
      b.onclick = () => (doc ? openIt(test.markers.find((m) => m.id === b.dataset.id)) : pickDrawing(test, pdfs));
    });
    $('#delTest').onclick = async () => {
      if (!confirm(`Delete "${test.name}" and its ${plural(test.markers.length, 'marker')} and notes? The drawing stays in Documents.`)) return;
      await DB.del('astcTests', test.id);
      go('#/project/' + test.projectId);
    };
  }

  /* ---------- Choose or add the drawing PDF ---------- */
  function pickDrawing(test, docs) {
    const dlg = $('#pickDlg');
    const pdfs = docs.filter(isPdf).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    $('#pickList').innerHTML = pdfs.length
      ? pdfs.map((d) => `<button type="button" data-id="${d.id}" class="${d.id === test.docId ? 'on' : ''}">
          <strong>📕 ${esc(d.name)}</strong><small>${fmtSize(d.size)}</small></button>`).join('')
      : '<p class="hint">No PDFs in this project yet.</p>';
    const use = async (docId) => {
      test.docId = docId;
      await save(test);
      route();
      openDrawing(test);
    };
    $('#pickList').querySelectorAll('button').forEach((b) => {
      b.onclick = () => { dlg.close(); use(b.dataset.id); };
    });
    // Must open the file picker straight from the tap (iPhone rule).
    $('#pickNew').onclick = () => { $('#astcPdfInput').click(); dlg.close(); };
    $('#astcPdfInput').onchange = async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      toast('Saving ' + f.name);
      try {
        const d = await DB.addDoc({ id: DB.uid(), projectId: test.projectId, name: f.name, size: f.size, type: f.type || 'application/pdf' }, f);
        use(d.id);
      } catch (err) {
        alert(`Could not save ${f.name}: ${err.message}. The phone may be out of space for the app; remove old documents and try again.`);
      }
    };
    dlg.showModal();
  }

  /* ---------- Drawing with markers ---------- */
  let cur = null; // { test, armed, layers: [] }

  async function openDrawing(test, focus) {
    const doc = test.docId && await DB.get('docs', test.docId);
    if (!doc) return;
    const ok = await openDoc(doc);
    if (!ok || !PdfViewer.pageCount) return;
    cur = { test, armed: null, layers: [] };
    onDocClose = () => {
      cur = null;
      if (location.hash === '#/astc/' + test.id) route();
    };
    $('#astcBar').hidden = false;
    for (let i = 0; i < PdfViewer.pageCount; i++) {
      const layer = document.createElement('div');
      layer.className = 'astc-layer';
      PdfViewer.pageDiv(i).append(layer);
      cur.layers.push(layer);
    }
    test.markers.forEach(drawMarker);
    arm(null);
    if (focus) {
      PdfViewer.showPoint(focus.page, focus.x, focus.y);
      flash(focus.id);
    }
  }

  function arm(type) {
    if (!cur) return;
    cur.armed = type;
    document.querySelectorAll('#astcBar .astc-types button').forEach((b) => b.classList.toggle('on', b.dataset.type === type));
    $('#astcHint').textContent = type
      ? `Now tap the drawing where the ${typeLabel(type).toLowerCase()} file was taken.`
      : 'Tap a type, then tap the drawing. Tap a marker to edit it, or drag it to move it.';
    PdfViewer.setTapHandler(type ? place : null);
  }
  document.querySelectorAll('#astcBar .astc-types button').forEach((b) => {
    b.onclick = () => arm(cur && cur.armed === b.dataset.type ? null : b.dataset.type);
  });

  function nextFileNo(markers) {
    const nums = markers.map((m) => parseInt(m.fileNo, 10)).filter((n) => !Number.isNaN(n));
    return nums.length ? String(Math.max(...nums) + 1) : '';
  }

  async function place(page, x, y) {
    if (!cur || !cur.armed) return;
    const { test } = cur;
    const m = { id: DB.uid(), page, x: clamp01(x), y: clamp01(y), type: cur.armed, fileNo: nextFileNo(test.markers), level: '', createdAt: Date.now() };
    arm(null);
    const el = drawMarker(m);
    el.classList.add('new');
    const r = await editMarker(m, true);
    if (r !== 'save' || !cur) { el.remove(); return; }
    test.markers.push(m);
    await save(test);
    el.classList.remove('new');
    refreshMarker(m);
  }

  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  function markerEl(id) {
    return cur?.layers.flatMap((l) => [...l.children]).find((e) => e.dataset.id === id) || null;
  }

  function refreshMarker(m) {
    const el = markerEl(m.id);
    if (!el) return;
    el.dataset.type = m.type;
    el.textContent = m.fileNo || '?';
    el.style.left = m.x * 100 + '%';
    el.style.top = m.y * 100 + '%';
    el.setAttribute('aria-label', `File ${m.fileNo}, ${typeLabel(m.type)}`);
  }

  function flash(id) {
    const el = markerEl(id);
    if (!el) return;
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 2000);
  }

  function drawMarker(m) {
    const layer = cur.layers[m.page];
    if (!layer) return null;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'astc-pin';
    el.dataset.id = m.id;
    layer.append(el);
    refreshMarker(m);

    // Tap to edit, drag to move.
    let start = null;
    el.addEventListener('pointerdown', (e) => {
      // While a type is chosen, a tap on a marker places the new one there too
      // (e.g. ambient taken at a receiver position).
      if (!e.isPrimary || cur?.armed) return;
      e.stopPropagation();
      start = { x: e.clientX, y: e.clientY, mx: m.x, my: m.y, dragging: false };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!start) return;
      if (!start.dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 8) return;
      start.dragging = true;
      el.classList.add('dragging');
      const r = layer.getBoundingClientRect();
      m.x = clamp01((e.clientX - r.left) / r.width);
      m.y = clamp01((e.clientY - r.top) / r.height);
      refreshMarker(m);
    });
    const end = async (e, cancelled) => {
      if (!start) return;
      const s = start;
      start = null;
      el.classList.remove('dragging');
      if (cancelled) { m.x = s.mx; m.y = s.my; refreshMarker(m); return; }
      if (s.dragging) { if (cur?.test.markers.includes(m)) await save(cur.test); return; }
      if (!cur?.test.markers.includes(m)) return; // a new marker still being filled in
      const r = await editMarker(m, false);
      if (!cur) return;
      if (r === 'delete') {
        cur.test.markers = cur.test.markers.filter((x) => x !== m);
        el.remove();
        await save(cur.test);
      } else if (r === 'save') {
        refreshMarker(m);
        await save(cur.test);
      }
    };
    el.addEventListener('pointerup', (e) => end(e, false));
    el.addEventListener('pointercancel', (e) => end(e, true));
    el.addEventListener('click', (e) => { if (!cur?.armed) e.stopPropagation(); }); // not a tap on the drawing
    return el;
  }

  // Pinching with a finger on a marker must not drag it.
  $('#pdfScroll').addEventListener('touchstart', (e) => {
    if (e.touches.length > 1) document.querySelectorAll('.astc-pin.dragging').forEach((el) => el.dispatchEvent(new PointerEvent('pointercancel')));
  }, { passive: true });

  /* ---------- Marker form ---------- */
  function editMarker(m, isNew) {
    const dlg = $('#markerDlg');
    const form = $('#markerForm');
    let type = m.type;
    const segs = dlg.querySelectorAll('#markerType button');
    const showType = () => segs.forEach((b) => b.classList.toggle('on', b.dataset.type === type));
    segs.forEach((b) => { b.onclick = () => { type = b.dataset.type; showType(); }; });
    showType();
    $('#markerTitle').textContent = isNew ? 'New file' : `File ${m.fileNo}`;
    form.elements.fileNo.value = m.fileNo;
    form.elements.level.value = m.level ?? '';
    $('#markerDel').hidden = isNew;
    $('#markerDel').onclick = () => {
      if (confirm(`Delete the marker for file ${m.fileNo}?`)) dlg.close('delete');
    };
    return new Promise((resolve) => {
      dlg.onclose = () => {
        const r = dlg.returnValue;
        if (r === 'ok') {
          m.type = type;
          m.fileNo = form.elements.fileNo.value.trim();
          m.level = form.elements.level.value.trim().replace(',', '.');
          resolve('save');
        } else resolve(r === 'delete' ? 'delete' : null);
      };
      dlg.returnValue = '';
      dlg.showModal();
      if (isNew && !m.fileNo) form.elements.fileNo.focus();
    });
  }

  return { create, show };
})();
