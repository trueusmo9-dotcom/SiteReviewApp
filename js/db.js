/*
 * Local storage for Site Review, using IndexedDB (stays on the phone).
 *
 * Data model (kept simple and ready for report generation later):
 *   projects : { id, name, number, client, address, createdAt, updatedAt }
 *   visits   : { id, projectId, reviewNo (site review number), date, purpose, createdAt, updatedAt }
 *   folders  : { id, projectId, parentId (null = top level), name, createdAt, updatedAt }
 *              Set up per project (e.g. "L6" > "Suite 604"), reused on every visit.
 *   photos   : { id, projectId, visitId, folderId (null = not in a folder), seq,
 *                createdAt, updatedAt, takenAt, title, notes, width, height }
 *   docs     : { id, projectId, name, size, type, createdAt, updatedAt }  (design reports, drawings)
 *   docFiles : { id (same as doc id), blob }  (kept on the phone, NOT in backups)
 *   images   : { id (same as photo id), full: Blob (JPEG), thumb: Blob (JPEG) }
 *   settings : { key, value }
 *   astcTests: { id, projectId, name, date, notes, docId (the drawing PDF, from docs), createdAt, updatedAt,
 *                markers: [{ id, page (0-based), x, y (0..1 across / down the page), fileNo (Norsonic file #),
 *                            type ('source' | 'receiver' | 'ambient' | 'reverb'), level (dB, '' if none) }] }
 *              ASTC field tests marked on a drawing. Backed up (the drawing itself is not).
 *
 * Photo metadata and image bytes are stored separately so lists stay fast.
 */
const DB = (() => {
  const NAME = 'site-review';
  const VERSION = 4;
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) {
          db.createObjectStore('projects', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('visits')) {
          const s = db.createObjectStore('visits', { keyPath: 'id' });
          s.createIndex('projectId', 'projectId');
        }
        if (!db.objectStoreNames.contains('photos')) {
          const s = db.createObjectStore('photos', { keyPath: 'id' });
          s.createIndex('visitId', 'visitId');
          s.createIndex('projectId', 'projectId');
        }
        if (!db.objectStoreNames.contains('images')) {
          db.createObjectStore('images', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('folders')) {
          const s = db.createObjectStore('folders', { keyPath: 'id' });
          s.createIndex('projectId', 'projectId');
        }
        if (!db.objectStoreNames.contains('docs')) {
          const s = db.createObjectStore('docs', { keyPath: 'id' });
          s.createIndex('projectId', 'projectId');
        }
        if (!db.objectStoreNames.contains('docFiles')) {
          db.createObjectStore('docFiles', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('astcTests')) {
          const s = db.createObjectStore('astcTests', { keyPath: 'id' });
          s.createIndex('projectId', 'projectId');
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function done(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function store(name, mode = 'readonly') {
    const db = await open();
    return db.transaction(name, mode).objectStore(name);
  }

  const uid = () =>
    (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  async function get(name, id) { return wrap((await store(name)).get(id)); }
  async function all(name) { return wrap((await store(name)).getAll()); }
  async function byIndex(name, index, value) {
    return wrap((await store(name)).index(index).getAll(value));
  }
  async function put(name, obj) {
    obj.updatedAt = Date.now();
    if (!obj.createdAt) obj.createdAt = obj.updatedAt;
    await wrap((await store(name, 'readwrite')).put(obj));
    return obj;
  }

  // Write records exactly as given (used by restore from backup).
  async function putMany(name, rows) {
    const db = await open();
    const tx = db.transaction(name, 'readwrite');
    for (const r of rows) tx.objectStore(name).put(r);
    return done(tx);
  }

  async function addDoc(meta, blob) {
    const db = await open();
    meta.createdAt = meta.updatedAt = Date.now();
    const tx = db.transaction(['docs', 'docFiles'], 'readwrite');
    tx.objectStore('docs').put(meta);
    tx.objectStore('docFiles').put({ id: meta.id, blob });
    await done(tx);
    return meta;
  }

  async function deleteDoc(id) {
    const db = await open();
    const tx = db.transaction(['docs', 'docFiles'], 'readwrite');
    tx.objectStore('docs').delete(id);
    tx.objectStore('docFiles').delete(id);
    return done(tx);
  }

  async function deletePhoto(id) {
    const db = await open();
    const tx = db.transaction(['photos', 'images'], 'readwrite');
    tx.objectStore('photos').delete(id);
    tx.objectStore('images').delete(id);
    return done(tx);
  }

  async function deleteVisit(id) {
    const photos = await byIndex('photos', 'visitId', id);
    const db = await open();
    const tx = db.transaction(['visits', 'photos', 'images'], 'readwrite');
    for (const p of photos) {
      tx.objectStore('photos').delete(p.id);
      tx.objectStore('images').delete(p.id);
    }
    tx.objectStore('visits').delete(id);
    return done(tx);
  }

  // Deleting a folder keeps its photos and subfolders: they move up one level.
  async function deleteFolder(id) {
    const f = await get('folders', id);
    if (!f) return;
    const parent = f.parentId || null;
    const [folders, photos] = await Promise.all([
      byIndex('folders', 'projectId', f.projectId), byIndex('photos', 'projectId', f.projectId)]);
    const db = await open();
    const tx = db.transaction(['folders', 'photos'], 'readwrite');
    for (const c of folders) if (c.parentId === id) tx.objectStore('folders').put({ ...c, parentId: parent });
    for (const p of photos) if (p.folderId === id) tx.objectStore('photos').put({ ...p, folderId: parent });
    tx.objectStore('folders').delete(id);
    return done(tx);
  }

  async function deleteProject(id) {
    const visits = await byIndex('visits', 'projectId', id);
    for (const v of visits) await deleteVisit(v.id);
    for (const d of await byIndex('docs', 'projectId', id)) await deleteDoc(d.id);
    const folders = await byIndex('folders', 'projectId', id);
    const tests = await byIndex('astcTests', 'projectId', id);
    const db = await open();
    const tx = db.transaction(['folders', 'astcTests'], 'readwrite');
    for (const f of folders) tx.objectStore('folders').delete(f.id);
    for (const t of tests) tx.objectStore('astcTests').delete(t.id);
    await done(tx);
    return wrap((await store('projects', 'readwrite')).delete(id));
  }

  async function addPhoto(meta, full, thumb) {
    const db = await open();
    const now = Date.now();
    meta.createdAt = meta.updatedAt = now;
    const tx = db.transaction(['photos', 'images'], 'readwrite');
    tx.objectStore('photos').put(meta);
    tx.objectStore('images').put({ id: meta.id, full, thumb });
    await done(tx);
    return meta;
  }

  async function del(name, id) { return wrap((await store(name, 'readwrite')).delete(id)); }

  async function getSetting(key, fallback) {
    const row = await get('settings', key);
    return row ? row.value : fallback;
  }
  async function setSetting(key, value) {
    return wrap((await store('settings', 'readwrite')).put({ key, value }));
  }

  return { open, uid, get, all, del, byIndex, put, putMany, addPhoto, addDoc, deleteDoc, deletePhoto, deleteVisit, deleteFolder, deleteProject, getSetting, setSetting };
})();
