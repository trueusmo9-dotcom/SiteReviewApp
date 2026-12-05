/*
 * Local storage for Site Review, using IndexedDB (stays on the phone).
 *
 * Data model (kept simple and ready for report generation later):
 *   projects : { id, name, number, client, address, createdAt, updatedAt }
 *   visits   : { id, projectId, date, purpose, attendees, notes, createdAt, updatedAt }
 *   photos   : { id, projectId, visitId, seq, createdAt, updatedAt, takenAt,
 *                location, tags[], notes, itemType,
 *                reading: { value, weighting, metric } | null,
 *                width, height }
 *   images   : { id (same as photo id), full: Blob (JPEG), thumb: Blob (JPEG) }
 *   settings : { key, value }
 *
 * Photo metadata and image bytes are stored separately so lists stay fast.
 */
const DB = (() => {
  const NAME = 'site-review';
  const VERSION = 1;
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

  async function deleteProject(id) {
    const visits = await byIndex('visits', 'projectId', id);
    for (const v of visits) await deleteVisit(v.id);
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

  async function getSetting(key, fallback) {
    const row = await get('settings', key);
    return row ? row.value : fallback;
  }
  async function setSetting(key, value) {
    return wrap((await store('settings', 'readwrite')).put({ key, value }));
  }

  return { open, uid, get, all, byIndex, put, addPhoto, deletePhoto, deleteVisit, deleteProject, getSetting, setSetting };
})();
