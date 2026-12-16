/*
 * Exports: the compact Word report (.docx) for one site visit, and the
 * full backup / restore file. Both are built on the phone, then handed to
 * the iPhone share sheet so you can save to Google Drive, Files or email.
 */
const Export = (() => {
  const xmlEsc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const safeName = (s) => String(s || 'Untitled').replace(/[\\/:*?"<>|]+/g, '-').trim();

  /* ---------- Shrink a photo for the report ---------- */
  async function shrink(blob, maxSide = 640, quality = 0.6) {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error('Could not read a photo.'));
        i.src = url;
      });
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      const out = await new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
      return { blob: out, w, h };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /* ---------- Word (.docx) pieces ---------- */
  const EMU_PER_IN = 914400;
  const TWIP_PER_IN = 1440;
  const PHOTO_W_IN = 2.0; // photo column width: compact working report
  const PHOTO_MAX_H_IN = 1.6;
  const PAGE_TEXT_W_IN = 7.5; // Letter with 0.5" margins

  const para = (text, { style, bold, size, after } = {}) => {
    const ppr = [style ? `<w:pStyle w:val="${style}"/>` : '', after != null ? `<w:spacing w:after="${after}"/>` : ''].join('');
    const rpr = [bold ? '<w:b/>' : '', size ? `<w:sz w:val="${size}"/>` : ''].join('');
    const lines = String(text ?? '').split(/\r?\n/);
    const runs = lines.map((l, i) => `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(l)}</w:t></w:r>`).join('');
    return `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${runs}</w:p>`;
  };

  const imageRun = (rid, n, wIn, hIn) => {
    const cx = Math.round(wIn * EMU_PER_IN);
    const cy = Math.round(hIn * EMU_PER_IN);
    return `<w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">
      <wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Photo ${n}"/>
      <wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>
      <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
        <pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="photo${n}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr>
          <pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
          <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
        </pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  };

  const photoTable = (rows) => {
    const photoW = Math.round(PHOTO_W_IN * TWIP_PER_IN) + 120;
    const textW = Math.round(PAGE_TEXT_W_IN * TWIP_PER_IN) - photoW;
    const border = '<w:top w:val="single" w:sz="4" w:color="D0D0D0"/><w:left w:val="single" w:sz="4" w:color="D0D0D0"/><w:bottom w:val="single" w:sz="4" w:color="D0D0D0"/><w:right w:val="single" w:sz="4" w:color="D0D0D0"/><w:insideH w:val="single" w:sz="4" w:color="D0D0D0"/><w:insideV w:val="single" w:sz="4" w:color="D0D0D0"/>';
    return `<w:tbl><w:tblPr><w:tblW w:w="${photoW + textW}" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders>
      <w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>
      <w:tblGrid><w:gridCol w:w="${photoW}"/><w:gridCol w:w="${textW}"/></w:tblGrid>
      ${rows.map((r) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>
        <w:tc><w:tcPr><w:tcW w:w="${photoW}" w:type="dxa"/></w:tcPr>${r.image}</w:tc>
        <w:tc><w:tcPr><w:tcW w:w="${textW}" w:type="dxa"/></w:tcPr>
          ${para(r.title || '(No title)', { bold: true, after: 40 })}${r.notes ? para(r.notes, { after: 0 }) : '<w:p/>'}</w:tc></w:tr>`).join('')}
    </w:tbl><w:p><w:pPr><w:spacing w:after="60"/></w:pPr></w:p>`;
  };

  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="20"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/>
    <w:pPr><w:spacing w:after="40"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="1F3A5F"/><w:sz w:val="28"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="160" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="2F6DB5"/><w:sz w:val="24"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="120" w:after="40"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:i/><w:sz w:val="22"/></w:rPr></w:style>
</w:styles>`;

  /* ---------- Build the Word report for one visit ---------- */
  async function wordReport(visitId, onProgress = () => {}) {
    const v = await DB.get('visits', visitId);
    const p = await DB.get('projects', v.projectId);
    const folders = await DB.byIndex('folders', 'projectId', v.projectId);
    const photos = (await DB.byIndex('photos', 'visitId', visitId)).sort((a, b) => a.seq - b.seq);

    const media = [];
    const rels = [];
    let n = 0;
    const rowsFor = async (list) => {
      const rows = [];
      for (const ph of list) {
        n++;
        onProgress(n, photos.length);
        const img = await DB.get('images', ph.id);
        let image = '<w:p/>';
        if (img) {
          const small = await shrink(img.full);
          const rid = 'rIdImg' + n;
          media.push({ name: `word/media/photo${n}.jpeg`, data: small.blob });
          rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/photo${n}.jpeg"/>`);
          // Fit inside a 2.0" x 1.6" box so portrait photos stay compact too.
          const k = Math.min(PHOTO_W_IN / small.w, PHOTO_MAX_H_IN / small.h);
          image = imageRun(rid, n, small.w * k, small.h * k);
        }
        rows.push({ image, title: ph.title, notes: ph.notes });
      }
      return rows.length ? photoTable(rows) : '';
    };

    const body = [];
    body.push(para(p.name, { style: 'Title' }));
    if (p.address) body.push(para(p.address, { after: 20 }));
    body.push(para([v.reviewNo ? `Site Review #${v.reviewNo}` : 'Site Review', fmtDate(v.date)].filter(Boolean).join(' — '), { bold: true, after: 160 }));

    const loose = photos.filter((ph) => !ph.folderId || !folders.some((f) => f.id === ph.folderId));
    if (loose.length) {
      body.push(para('General', { style: 'Heading1' }));
      body.push(await rowsFor(loose));
    }
    for (const f of flatTree(folders)) {
      body.push(para(f.name, { style: 'Heading' + Math.min(f.depth + 1, 3) }));
      body.push(await rowsFor(photos.filter((ph) => ph.folderId === f.id)));
    }

    const margin = Math.round(0.5 * TWIP_PER_IN);
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<w:body>${body.join('')}
<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr>
</w:body></w:document>`;

    const files = [
      { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>` },
      { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>` },
      { name: 'word/document.xml', data: documentXml },
      { name: 'word/styles.xml', data: STYLES },
      { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${rels.join('\n  ')}
</Relationships>` },
      ...media,
    ];
    const blob = await Zip.create(files, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const name = `${safeName(p.name)} - Site Review ${v.reviewNo || ''} ${v.date || ''}`.replace(/\s+/g, ' ').trim() + '.docx';
    return new File([blob], name, { type: blob.type });
  }

  /* ---------- Backup ---------- */
  async function backup(onProgress = () => {}) {
    const [projects, visits, folders, photos, settings, astcTests] = await Promise.all(
      ['projects', 'visits', 'folders', 'photos', 'settings', 'astcTests'].map((s) => DB.all(s)));
    const files = [{
      name: 'backup.json',
      data: JSON.stringify({ app: 'site-review', format: 1, appVersion: APP_VERSION, exportedAt: new Date().toISOString(),
        projects, visits, folders, photos, settings, astcTests }),
    }];
    let i = 0;
    for (const ph of photos) {
      onProgress(++i, photos.length);
      const img = await DB.get('images', ph.id);
      if (!img) continue;
      files.push({ name: `photos/${ph.id}.jpg`, data: img.full });
      files.push({ name: `thumbs/${ph.id}.jpg`, data: img.thumb });
    }
    const blob = await Zip.create(files);
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return new File([blob], `Site Review backup ${stamp}.zip`, { type: 'application/zip' });
  }

  // Adds everything from a backup. Items already on the phone with the same id are replaced
  // by the backup's copy; nothing else is deleted.
  async function restore(file) {
    const entries = await Zip.read(file);
    const json = entries.get('backup.json');
    if (!json) throw new Error('This is not a Site Review backup file.');
    const data = JSON.parse(new TextDecoder().decode(json));
    if (data.app !== 'site-review') throw new Error('This is not a Site Review backup file.');
    await DB.putMany('projects', data.projects || []);
    await DB.putMany('visits', data.visits || []);
    await DB.putMany('folders', data.folders || []);
    await DB.putMany('settings', data.settings || []);
    await DB.putMany('astcTests', data.astcTests || []);
    const images = [];
    for (const ph of data.photos || []) {
      const full = entries.get(`photos/${ph.id}.jpg`);
      const thumb = entries.get(`thumbs/${ph.id}.jpg`);
      if (full) images.push({ id: ph.id, full: new Blob([full], { type: 'image/jpeg' }), thumb: new Blob([thumb || full], { type: 'image/jpeg' }) });
    }
    await DB.putMany('images', images);
    await DB.putMany('photos', data.photos || []);
    return { projects: (data.projects || []).length, photos: (data.photos || []).length, exportedAt: data.exportedAt };
  }

  /* ---------- Hand a file to the share sheet (or download) ---------- */
  // Must be called directly from a tap: iPhone only opens the share sheet from a user action.
  async function share(file) {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: file.name });
        return 'shared';
      } catch (err) {
        if (err.name === 'AbortError') return 'cancelled';
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 10000);
    return 'downloaded';
  }

  return { wordReport, backup, restore, share };
})();
