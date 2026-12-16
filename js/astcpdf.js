/*
 * Export an ASTC test as a PDF: every drawing page that has markers, with the markers drawn on
 * (colour per type, file number inside), a strip above each page with the test name and legend,
 * then a summary page with the file list and the notes for the test.
 *
 * Drawing pages are rendered to an image one at a time (pdf.js), so even huge sheets stay within
 * the iPhone's memory. The PDF is written here directly; no library needed.
 */
const AstcPdf = (() => {
  const TYPES = [
    ['source', 'Source', [214, 40, 40]],
    ['receiver', 'Receiver', [29, 111, 214]],
    ['ambient', 'Ambient', [42, 157, 63]],
    ['reverb', 'Reverb', [142, 68, 173]],
  ];
  const typeInfo = (t) => TYPES.find((x) => x[0] === t) || [t, t, [80, 80, 80]];
  // Pixels per drawing page image. iPhone canvases top out near 16.7 million pixels,
  // and memory is tight with big drawings, so stay well under.
  const MAX_PIXELS = 10e6;
  const MAX_SCALE = 3; // about 216 dpi; more only makes the file bigger

  /* ---------- Text helpers (standard Helvetica, WinAnsi encoding) ---------- */
  const WIN = { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153 };
  function ansi(str) {
    let out = '';
    for (const ch of String(str ?? '')) {
      const c = ch.codePointAt(0);
      let b = WIN[ch] ?? (c < 256 && (c >= 32 || c === 9) && !(c >= 127 && c < 160) ? c : 63);
      if (b === 9) b = 32;
      const s = String.fromCharCode(b);
      out += s === '(' || s === ')' || s === '\\' ? '\\' + s : s;
    }
    return out;
  }

  const measureCtx = document.createElement('canvas').getContext('2d');
  function textWidth(str, size, bold) {
    measureCtx.font = `${bold ? 'bold ' : ''}${size}px Helvetica, Arial, sans-serif`;
    return measureCtx.measureText(String(str)).width;
  }

  function wrap(text, size, maxW, bold = false) {
    const lines = [];
    for (const para of String(text ?? '').split(/\r?\n/)) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const tryLine = line ? line + ' ' + word : word;
        if (line && textWidth(tryLine, size, bold) > maxW) { lines.push(line); line = word; } else line = tryLine;
      }
      lines.push(line);
    }
    return lines;
  }

  const n2 = (v) => (Math.round(v * 100) / 100).toString();
  const rgb = (c) => c.map((v) => n2(v / 255)).join(' ');

  // PDF drawing commands for a filled circle (centre x, y; radius r).
  function circle(x, y, r) {
    const k = 0.5523 * r;
    return [`${n2(x + r)} ${n2(y)} m`,
      `${n2(x + r)} ${n2(y + k)} ${n2(x + k)} ${n2(y + r)} ${n2(x)} ${n2(y + r)} c`,
      `${n2(x - k)} ${n2(y + r)} ${n2(x - r)} ${n2(y + k)} ${n2(x - r)} ${n2(y)} c`,
      `${n2(x - r)} ${n2(y - k)} ${n2(x - k)} ${n2(y - r)} ${n2(x)} ${n2(y - r)} c`,
      `${n2(x + k)} ${n2(y - r)} ${n2(x + r)} ${n2(y - k)} ${n2(x + r)} ${n2(y)} c`, 'f'].join('\n');
  }
  const text = (x, y, size, str, bold = false, color = [0, 0, 0]) =>
    `BT /${bold ? 'F2' : 'F1'} ${n2(size)} Tf ${rgb(color)} rg ${n2(x)} ${n2(y)} Td (${ansi(str)}) Tj ET`;

  // Legend: coloured dot + label for each type, starting at x; returns commands.
  function legend(x, y, size, counts) {
    const out = [];
    for (const [k, label, c] of TYPES) {
      out.push(`${rgb(c)} rg`, circle(x + size * 0.4, y + size * 0.35, size * 0.4));
      const s = counts ? `${label} (${counts[k] || 0})` : label;
      out.push(text(x + size * 1.1, y, size, s));
      x += size * 1.1 + textWidth(s, size) + size * 1.2;
    }
    return out.join('\n');
  }

  /* ---------- Minimal PDF writer ---------- */
  function pdfWriter() {
    const enc = (s) => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    const parts = [enc('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
    let size = parts[0].length;
    const offsets = [];
    const push = (p) => { parts.push(p); size += p.size ?? p.length; };
    let next = 1;
    const reserve = () => next++;
    function obj(num, dict, stream) {
      offsets[num] = size;
      if (stream == null) { push(enc(`${num} 0 obj\n${dict}\nendobj\n`)); return num; }
      const body = typeof stream === 'string' ? enc(stream) : stream;
      push(enc(`${num} 0 obj\n${dict.replace(/>>$/, ` /Length ${body.size ?? body.length} >>`)}\nstream\n`));
      push(body);
      push(enc('\nendstream\nendobj\n'));
      return num;
    }
    const add = (dict, stream) => obj(reserve(), dict, stream);
    function finish(rootNum, infoNum) {
      const xref = size;
      let x = `xref\n0 ${next}\n0000000000 65535 f \n`;
      for (let i = 1; i < next; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
      x += `trailer\n<< /Size ${next} /Root ${rootNum} 0 R /Info ${infoNum} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      push(enc(x));
      return new Blob(parts, { type: 'application/pdf' });
    }
    return { reserve, obj, add, finish };
  }

  /* ---------- Draw markers on a rendered page ---------- */
  function drawMarkers(ctx, w, h, markers) {
    const d = Math.max(18, 0.018 * Math.max(w, h));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.round(d * 0.55)}px Helvetica, Arial, sans-serif`;
    for (const m of markers) {
      const [, , c] = typeInfo(m.type);
      const label = String(m.fileNo || '?');
      const pw = Math.max(d, ctx.measureText(label).width + d * 0.55);
      const x = m.x * w;
      const y = m.y * h;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x - pw / 2, y - d / 2, pw, d, d / 2);
      else ctx.arc(x, y, pw / 2, 0, Math.PI * 2);
      ctx.fillStyle = `rgb(${c.join(',')})`;
      ctx.fill();
      ctx.lineWidth = d * 0.1;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x, y + d * 0.03);
    }
  }

  const toJpeg = (canvas) => new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The phone ran out of memory drawing this page.'))), 'image/jpeg', 0.85));

  /* ---------- Build the export ---------- */
  async function build(test, project, docMeta, file, onProgress = () => {}) {
    const markers = test.markers;
    const counts = {};
    for (const m of markers) counts[m.type] = (counts[m.type] || 0) + 1;
    const pdf = pdfWriter();
    const pagesNum = pdf.reserve();
    const fontsDict = `<< /F1 ${pdf.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')} 0 R `
      + `/F2 ${pdf.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')} 0 R >>`;
    const kids = [];
    const addPage = (w, h, content, xobjects = '') => {
      const c = pdf.add('<< >>', content);
      kids.push(pdf.add(`<< /Type /Page /Parent ${pagesNum} 0 R /MediaBox [0 0 ${n2(w)} ${n2(h)}] `
        + `/Resources << /Font ${fontsDict}${xobjects ? ` /XObject << ${xobjects} >>` : ''} >> /Contents ${c} 0 R >>`));
    };

    // Drawing pages: only the ones with markers (or page 1 if there are none yet).
    let pageList = [...new Set(markers.map((m) => m.page))].sort((a, b) => a - b);
    if (!pageList.length) pageList = [0];
    if (file) {
      const task = await PdfViewer.load(file);
      try {
        const doc = await task.promise;
        pageList = pageList.filter((i) => i < doc.numPages);
        let k = 0;
        for (const i of pageList) {
          onProgress(`Drawing page ${i + 1} (${++k} of ${pageList.length})…`);
          const page = await doc.getPage(i + 1);
          const vp1 = page.getViewport({ scale: 1 });
          const s = Math.min(MAX_SCALE, Math.sqrt(MAX_PIXELS / (vp1.width * vp1.height)));
          const vp = page.getViewport({ scale: s });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(vp.width);
          canvas.height = Math.floor(vp.height);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
          drawMarkers(ctx, canvas.width, canvas.height, markers.filter((m) => m.page === i));
          const jpeg = await toJpeg(canvas);
          const [cw, ch] = [canvas.width, canvas.height];
          canvas.width = canvas.height = 0; // free the memory now
          page.cleanup();
          const img = pdf.add(`<< /Type /XObject /Subtype /Image /Width ${cw} /Height ${ch} /ColorSpace /DeviceRGB `
            + `/BitsPerComponent 8 /Filter /DCTDecode >>`, jpeg);

          // Page = drawing at its real size, plus a strip on top for the title and legend.
          const W = vp1.width;
          const H = vp1.height;
          const band = Math.max(40, Math.min(H * 0.06, 90));
          const fs = band * 0.32;
          const title = `ASTC: ${test.name}${project?.name ? ' · ' + project.name : ''}${test.date ? ' · ' + fmtDate(test.date) : ''}`;
          const right = `${docMeta.name} · page ${i + 1}`;
          addPage(W, H + band, [
            `q ${n2(W)} 0 0 ${n2(H)} 0 0 cm /Im0 Do Q`,
            `0.6 G 0.5 w 0 ${n2(H)} m ${n2(W)} ${n2(H)} l S`,
            text(fs, H + band * 0.56, fs, title, true),
            legend(fs, H + band * 0.16, fs * 0.85),
            text(W - fs - textWidth(right, fs * 0.8), H + band * 0.16, fs * 0.8, right, false, [90, 90, 90]),
          ].join('\n'), `/Im0 ${img} 0 R`);
        }
      } finally {
        await Promise.resolve(task.destroy()).catch(() => {});
      }
    }

    // Summary pages (US Letter): details, file list, notes.
    onProgress('Adding the file list and notes…');
    const PW = 612;
    const PH = 792;
    const M = 48;
    let cmds = [];
    let y = PH - M;
    const newPage = () => { addPage(PW, PH, cmds.join('\n')); cmds = []; y = PH - M; };
    const need = (h) => { if (y - h < M) newPage(); };
    const line = (str, size, bold, color) => { need(size * 1.4); y -= size * 1.4; cmds.push(text(M, y, size, str, bold, color)); };

    line(`ASTC test: ${test.name}`, 18, true);
    y -= 4;
    for (const [label, val] of [['Project', [project?.name, project?.number].filter(Boolean).join(' · ')],
      ['Address', project?.address], ['Date', test.date ? fmtDate(test.date) : ''], ['Drawing', docMeta?.name]]) {
      if (val) line(`${label}: ${val}`, 11);
    }
    y -= 10;
    need(20);
    y -= 14;
    cmds.push(legend(M, y, 11, counts));
    y -= 14;

    // File list table.
    const cols = [M, M + 70, M + 180, M + 270];
    const row = (vals, bold, dot) => {
      need(18);
      y -= 18;
      if (dot) cmds.push(`${rgb(dot)} rg`, circle(cols[0] + 5, y + 4, 4.5));
      vals.forEach((v, k) => cmds.push(text(cols[k] + (k === 0 && dot ? 14 : 0), y, 11, v, bold)));
    };
    line(`Files (${markers.length})`, 13, true);
    if (markers.length) {
      row(['File', 'Type', 'Level (dB)', 'Page'], true);
      cmds.push(`0.7 G 0.5 w ${M} ${n2(y - 5)} m ${PW - M} ${n2(y - 5)} l S`);
      y -= 2;
      const sorted = [...markers].sort((a, b) => String(a.fileNo).localeCompare(String(b.fileNo), undefined, { numeric: true }));
      for (const m of sorted) {
        const [, label, c] = typeInfo(m.type);
        row([String(m.fileNo), label, m.level !== '' && m.level != null ? String(m.level) : '', String(m.page + 1)], false, c);
      }
    } else line('No files marked yet.', 11, false, [100, 100, 100]);

    y -= 14;
    line('Notes', 13, true);
    const notes = (test.notes || '').trim();
    for (const l of notes ? wrap(notes, 11, PW - 2 * M) : ['No notes.']) line(l, 11, false, notes ? [0, 0, 0] : [100, 100, 100]);
    newPage();

    pdf.obj(pagesNum, `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
    const root = pdf.add(`<< /Type /Catalog /Pages ${pagesNum} 0 R >>`);
    const info = pdf.add(`<< /Title (${ansi('ASTC ' + test.name)}) /Producer (Site Review) >>`);
    const blob = pdf.finish(root, info);
    const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '-').trim();
    const name = `${[safe(project?.name), 'ASTC', safe(test.name), test.date].filter(Boolean).join(' - ')}.pdf`;
    return new File([blob], name, { type: 'application/pdf' });
  }

  return { build };
})();
