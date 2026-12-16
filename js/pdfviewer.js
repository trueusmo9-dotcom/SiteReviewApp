/*
 * Built-in PDF viewer for design reports and drawings (uses pdf.js, stored in vendor/pdfjs).
 *
 * - All pages in one scrolling column; pinch to zoom in or out, double-tap to zoom, or use - / +.
 * - Big files: the PDF is read from the phone in pieces as needed (never loaded whole into memory),
 *   and only pages near the screen are drawn; pages far away are released.
 * - Find: searches the text of every page and highlights matches. (Drawings whose text was
 *   exported as lines from CAD have no searchable text.)
 */
const PdfViewer = (() => {
  const BASE = new URL('vendor/pdfjs/', document.baseURI).href;
  // Memory budget. iPhones kill a web app that uses too much memory, and big drawing sheets are
  // huge, so each page is drawn once at modest resolution, and when you zoom in only the part
  // on screen is redrawn sharp ("detail" layer). At most a few canvases exist at any time.
  const BASE_PIXELS = 4e6; // whole-page drawing
  const DETAIL_PIXELS = 6e6; // the on-screen part when zoomed in
  const DPR = Math.min(window.devicePixelRatio || 1, 2.5);
  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 10;
  const PAD = 8;

  let lib = null;
  let doc = null;
  let loading = null;
  let pages = []; // { proxy, w, h, div, canvas, layer, scale, task, text }
  let zoom = 1;
  let fitW = 0;
  let observer = null;
  let visible = new Set();
  let matches = [];
  let current = -1;
  let searchToken = 0;
  let el = {};
  let tapHandler = null; // set while placing markers: single taps go here instead of double-tap zoom

  async function loadLib() {
    if (!lib) {
      lib = await import(BASE + 'pdf.min.mjs');
      lib.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.min.mjs';
    }
    return lib;
  }

  // Start loading a PDF, handing pdf.js the file piece by piece straight from storage.
  // Returns the pdf.js loading task (await task.promise; call task.destroy() when done).
  async function load(blob) {
    const pdfjs = await loadLib();
    class BlobTransport extends pdfjs.PDFDataRangeTransport {
      requestDataRange(begin, end) {
        blob.slice(begin, end).arrayBuffer().then((buf) => this.onDataRange(begin, new Uint8Array(buf)));
      }
    }
    const first = new Uint8Array(await blob.slice(0, Math.min(blob.size, 65536)).arrayBuffer());
    return pdfjs.getDocument({
      range: new BlobTransport(blob.size, first),
      length: blob.size,
      rangeChunkSize: 1 << 20,
      disableAutoFetch: true,
      disableStream: true,
      cMapUrl: BASE + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: BASE + 'standard_fonts/',
      wasmUrl: BASE + 'wasm/',
      iccUrl: BASE + 'iccs/',
      isEvalSupported: false,
      enableScripting: false,
    });
  }

  /* ---------- Open / close ---------- */
  async function open(blob, container) {
    await close();
    el = {
      scroll: container.querySelector('.pdf-scroll'),
      pages: container.querySelector('.pdf-pages'),
      status: container.querySelector('.pdf-status'),
      pageNo: container.querySelector('.pdf-pageno'),
    };
    el.pages.innerHTML = '';
    setStatus('Opening…');
    const task = await load(blob);
    loading = task;
    doc = await task.promise;

    fitW = el.scroll.clientWidth - PAD * 2;
    zoom = 1;
    for (let i = 1; i <= doc.numPages; i++) {
      if (i === 1 || i % 10 === 0) setStatus(`Loading page ${i} of ${doc.numPages}…`);
      const proxy = await doc.getPage(i);
      const vp = proxy.getViewport({ scale: 1 });
      const div = document.createElement('div');
      div.className = 'pdf-page';
      div.dataset.i = i - 1;
      const layer = document.createElement('div');
      layer.className = 'pdf-hl';
      layer.style.width = vp.width + 'px';
      layer.style.height = vp.height + 'px';
      div.append(layer);
      el.pages.append(div);
      pages.push({ proxy, w: vp.width, h: vp.height, div, layer, canvas: null, scale: 0, task: null, text: null });
    }
    setStatus('');
    layout();

    observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const i = Number(e.target.dataset.i);
        if (e.isIntersecting) visible.add(i);
        else { visible.delete(i); release(pages[i]); }
      }
      renderVisible();
    }, { root: el.scroll, rootMargin: '25% 10%' });
    pages.forEach((p) => observer.observe(p.div));
    el.scroll.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return doc.numPages;
  }

  async function close() {
    searchToken++;
    if (observer) observer.disconnect();
    observer = null;
    if (el.scroll) el.scroll.removeEventListener('scroll', onScroll);
    clearTimeout(detailTimer);
    dropDetail();
    for (const p of pages) { if (p.task) p.task.cancel(); release(p); }
    pages = [];
    visible = new Set();
    matches = [];
    current = -1;
    if (el.pages) el.pages.innerHTML = '';
    doc = null;
    if (loading) { const t = loading; loading = null; await Promise.resolve(t.destroy()).catch(() => {}); }
  }

  function setStatus(msg) {
    if (el.status) { el.status.textContent = msg; el.status.hidden = !msg; }
  }

  /* ---------- Layout and drawing ---------- */
  const cssScale = (p) => (fitW / p.w) * zoom;

  function layout() {
    for (const p of pages) {
      const s = cssScale(p);
      p.div.style.width = Math.round(p.w * s) + 'px';
      p.div.style.height = Math.round(p.h * s) + 'px';
      p.layer.style.transform = `scale(${s})`;
    }
    el.pages.style.width = Math.max(el.scroll.clientWidth, fitW * zoom + PAD * 2) + 'px';
  }

  function release(p) {
    if (!p) return;
    if (p.task) { p.task.cancel(); p.task = null; }
    if (p.canvas) { p.canvas.width = p.canvas.height = 0; p.canvas.remove(); p.canvas = null; }
    if (detail.page === p) dropDetail();
    p.scale = 0;
    try { p.proxy.cleanup(); } catch { /* still busy; freed later */ }
  }

  /* ---------- Sharp detail for the on-screen area when zoomed in ---------- */
  const detail = { page: null, canvas: null, task: null, token: 0 };
  let detailTimer = null;

  function dropDetail() {
    detail.token++;
    if (detail.task) { detail.task.cancel(); detail.task = null; }
    if (detail.canvas) { detail.canvas.width = detail.canvas.height = 0; detail.canvas.remove(); detail.canvas = null; }
    detail.page = null;
  }

  function scheduleDetail() {
    clearTimeout(detailTimer);
    detailTimer = setTimeout(renderDetail, 300);
  }

  async function renderDetail() {
    const p = pages[pageNow];
    if (!p || !doc) return;
    const need = cssScale(p) * DPR;
    if (p.scale && p.scale >= need * 0.9) { dropDetail(); return; } // whole page is already sharp
    const sc = el.scroll;
    const x0 = Math.max(0, sc.scrollLeft - p.div.offsetLeft);
    const y0 = Math.max(0, sc.scrollTop - p.div.offsetTop);
    const x1 = Math.min(p.div.offsetWidth, sc.scrollLeft + sc.clientWidth - p.div.offsetLeft);
    const y1 = Math.min(p.div.offsetHeight, sc.scrollTop + sc.clientHeight - p.div.offsetTop);
    if (x1 - x0 < 2 || y1 - y0 < 2) { dropDetail(); return; }
    let k = DPR;
    if ((x1 - x0) * (y1 - y0) * k * k > DETAIL_PIXELS) k = Math.sqrt(DETAIL_PIXELS / ((x1 - x0) * (y1 - y0)));
    dropDetail();
    const token = detail.token;
    const vp = p.proxy.getViewport({ scale: cssScale(p) * k, offsetX: -x0 * k, offsetY: -y0 * k });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor((x1 - x0) * k);
    canvas.height = Math.floor((y1 - y0) * k);
    canvas.className = 'pdf-detail';
    detail.task = p.proxy.render({ canvasContext: canvas.getContext('2d'), viewport: vp, canvas });
    try {
      await detail.task.promise;
    } catch {
      canvas.width = canvas.height = 0;
      return;
    }
    if (token !== detail.token || !doc) { canvas.width = canvas.height = 0; return; }
    detail.task = null;
    detail.page = p;
    detail.canvas = canvas;
    Object.assign(canvas.style, { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' });
    p.div.insertBefore(canvas, p.layer);
  }

  let rendering = false;
  let again = false;
  async function renderVisible() {
    if (rendering) { again = true; return; }
    rendering = true;
    try {
      do {
        again = false;
        // Nearest-to-screen first.
        const order = [...visible].sort((a, b) => Math.abs(a - pageNow) - Math.abs(b - pageNow));
        for (const i of order) {
          if (!doc || again) break;
          await renderPage(pages[i]);
        }
      } while (again && doc);
    } finally {
      rendering = false;
    }
  }

  async function renderPage(p) {
    if (!p) return;
    let s = cssScale(p) * DPR;
    if (p.w * p.h * s * s > BASE_PIXELS) s = Math.sqrt(BASE_PIXELS / (p.w * p.h));
    if (Math.abs(p.scale - s) / s < 0.05) return;
    const vp = p.proxy.getViewport({ scale: s });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    p.task = p.proxy.render({ canvasContext: canvas.getContext('2d'), viewport: vp, canvas });
    try {
      await p.task.promise;
    } catch {
      canvas.width = canvas.height = 0;
      return; // cancelled (page scrolled away or zoom changed)
    } finally {
      p.task = null;
    }
    if (!doc || !visible.has(Number(p.div.dataset.i))) { canvas.width = canvas.height = 0; return; }
    if (p.canvas) { p.canvas.width = p.canvas.height = 0; p.canvas.remove(); }
    p.canvas = canvas;
    p.scale = s;
    scheduleDetail();
    p.div.prepend(canvas);
  }

  /* ---------- Zoom ---------- */
  const clampZoom = (z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

  // Zoom keeping the content under screen point (sx, sy) in place.
  function setZoom(z, sx = el.scroll.clientWidth / 2, sy = el.scroll.clientHeight / 2) {
    z = clampZoom(z);
    const cx = el.scroll.scrollLeft + sx;
    const cy = el.scroll.scrollTop + sy;
    const r = z / zoom;
    zoom = z;
    dropDetail();
    layout();
    el.scroll.scrollLeft = cx * r - sx;
    el.scroll.scrollTop = cy * r - sy;
    renderVisible();
  }

  function attachGestures(scroll) {
    let pinch = null;
    let lastTap = 0;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    scroll.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2 && doc) {
        const rect = scroll.getBoundingClientRect();
        const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
        pinch = { d0: dist(e.touches), mx, my, ox: scroll.scrollLeft + mx, oy: scroll.scrollTop + my, ratio: 1 };
        el.pages.style.transformOrigin = `${pinch.ox}px ${pinch.oy}px`;
      }
    }, { passive: true });
    scroll.addEventListener('touchmove', (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      pinch.ratio = clampZoom(zoom * (dist(e.touches) / pinch.d0)) / zoom;
      el.pages.style.transform = `scale(${pinch.ratio})`;
    }, { passive: false });
    scroll.addEventListener('touchend', (e) => {
      if (pinch && e.touches.length < 2) {
        const { ratio, mx, my } = pinch;
        pinch = null;
        el.pages.style.transform = '';
        setZoom(zoom * ratio, mx, my);
        lastTap = 0;
        return;
      }
      // Double-tap: zoom in to 3x there, or back to fit. (Off while placing markers.)
      if (e.touches.length === 0 && e.changedTouches.length === 1 && !tapHandler) {
        const now = Date.now();
        if (now - lastTap < 300) {
          const rect = scroll.getBoundingClientRect();
          const t = e.changedTouches[0];
          setZoom(zoom > 1.5 ? 1 : 3, t.clientX - rect.left, t.clientY - rect.top);
          lastTap = 0;
        } else lastTap = now;
      }
    });
    // Single tap on a page while placing a marker: report the page and where on it (0..1).
    scroll.addEventListener('click', (e) => {
      if (!tapHandler || !doc) return;
      const pg = e.target.closest('.pdf-page');
      if (!pg) return;
      const r = pg.getBoundingClientRect();
      tapHandler(Number(pg.dataset.i), (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    });
    // Stop iPhone's own page zoom while the viewer is open (it can't zoom back out).
    for (const ev of ['gesturestart', 'gesturechange']) {
      scroll.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
    }
  }

  /* ---------- Page indicator ---------- */
  let pageNow = 0;
  function onScroll() {
    if (!pages.length) return;
    const mid = el.scroll.scrollTop + el.scroll.clientHeight / 2;
    let i = pages.findIndex((p) => p.div.offsetTop + p.div.offsetHeight > mid);
    if (i < 0) i = pages.length - 1;
    pageNow = i;
    scheduleDetail();
    if (el.pageNo) el.pageNo.textContent = `${i + 1} / ${pages.length}`;
  }

  /* ---------- Find ---------- */
  async function textOf(p) {
    if (!p.text) {
      const tc = await p.proxy.getTextContent();
      p.text = tc.items.filter((it) => typeof it.str === 'string' && it.str.length);
    }
    return p.text;
  }

  // Returns the number of matches; calls onProgress(pageIndex) while searching.
  async function search(query, onProgress = () => {}) {
    const token = ++searchToken;
    clearHighlights();
    matches = [];
    current = -1;
    const q = query.trim().toLowerCase();
    if (!q || !doc) return 0;
    for (let i = 0; i < pages.length; i++) {
      if (token !== searchToken) return 0;
      onProgress(i, matches.length);
      const items = await textOf(pages[i]);
      items.forEach((it, k) => {
        const s = it.str.toLowerCase();
        let at = s.indexOf(q);
        while (at >= 0) {
          matches.push({ page: i, item: k, start: at, len: q.length });
          at = s.indexOf(q, at + q.length);
        }
      });
    }
    if (token !== searchToken) return 0;
    drawHighlights();
    if (matches.length) goTo(0);
    return matches.length;
  }

  function clearHighlights() {
    for (const p of pages) p.layer.innerHTML = '';
  }

  // Highlight boxes are placed in page units (scale 1) and scaled with the page.
  function boxFor(m) {
    const p = pages[m.page];
    const it = p.text[m.item];
    const vp = p.proxy.getViewport({ scale: 1 });
    const t = lib.Util.transform(vp.transform, it.transform);
    const fontH = Math.hypot(t[2], t[3]) || 10;
    const angle = Math.atan2(t[1], t[0]);
    const per = it.str.length ? (it.width || 0) / it.str.length : 0;
    return { x: t[4], y: t[5], angle, fontH, off: per * m.start, w: Math.max(per * m.len, 4) };
  }

  function drawHighlights() {
    matches.forEach((m, n) => {
      const b = boxFor(m);
      const d = document.createElement('div');
      d.className = 'pdf-mark';
      d.dataset.n = n;
      d.style.left = b.x + 'px';
      d.style.top = b.y + 'px';
      d.style.width = b.w + 'px';
      d.style.height = b.fontH * 1.15 + 'px';
      d.style.transform = `rotate(${b.angle}rad) translate(${b.off}px, ${-b.fontH}px)`;
      pages[m.page].layer.append(d);
    });
  }

  function goTo(n) {
    if (!matches.length) return { n: 0, total: 0 };
    current = (n + matches.length) % matches.length;
    document.querySelectorAll('.pdf-mark.current').forEach((x) => x.classList.remove('current'));
    document.querySelector(`.pdf-mark[data-n="${current}"]`)?.classList.add('current');
    const m = matches[current];
    const p = pages[m.page];
    const b = boxFor(m);
    const s = cssScale(p);
    const px = (b.x + Math.cos(b.angle) * b.off) * s;
    const py = (b.y + Math.sin(b.angle) * b.off - b.fontH) * s;
    el.scroll.scrollTo({
      left: Math.max(0, p.div.offsetLeft + px - el.scroll.clientWidth / 2),
      top: Math.max(0, p.div.offsetTop + py - el.scroll.clientHeight / 3),
    });
    return { n: current + 1, total: matches.length };
  }

  const next = () => goTo(current + 1);
  const prev = () => goTo(current - 1);
  const clearSearch = () => { searchToken++; clearHighlights(); matches = []; current = -1; };

  /* ---------- For markers drawn on top of pages ---------- */
  const pageDiv = (i) => pages[i]?.div || null;

  // Zoom to z and centre the screen on a point of a page (x, y from 0 to 1).
  function showPoint(i, x, y, z = Math.max(zoom, 2.5)) {
    const p = pages[i];
    if (!p) return;
    setZoom(z);
    el.scroll.scrollTo({
      left: Math.max(0, p.div.offsetLeft + x * p.div.offsetWidth - el.scroll.clientWidth / 2),
      top: Math.max(0, p.div.offsetTop + y * p.div.offsetHeight - el.scroll.clientHeight / 2),
    });
  }

  return { load, open, close, pageDiv, showPoint, setTapHandler: (fn) => { tapHandler = fn || null; },
    get pageCount() { return pages.length; }, setZoom, zoomBy: (f) => setZoom(zoom * f), attachGestures, search, next, prev, clearSearch,
    get zoom() { return zoom; } };
})();
