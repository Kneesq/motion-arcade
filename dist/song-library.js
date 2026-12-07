// Persistent multi-song library shared by Beat Studio and Free Dance.
// Stores raw ArrayBuffer bytes in IndexedDB so saved songs survive reloads on iOS/Android/Desktop.
const dbName = 'motion-party-song-library';
const storeName = 'tracks';
const selectionPrefix = 'motion-party.song-selected.';
const listeners = new Set();

let dbPromise;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(storeName)) {
          req.result.createObjectStore(storeName, {keyPath: 'id'});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

export function formatSongTime(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

export function probeAudioBlob(blob) {
  return new Promise((resolve, reject) => {
    const audio = document.createElement('audio');
    const url = URL.createObjectURL(blob);
    const timer = setTimeout(() => finish(false), 16000);
    function finish(ok) {
      clearTimeout(timer);
      const duration = audio.duration;
      audio.onloadedmetadata = audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      if (ok && Number.isFinite(duration) && duration > 0.15) resolve(duration);
      else reject(Error('读不到音频，请试试 MP3、M4A 或 WAV。'));
    }
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => finish(true);
    audio.onerror = () => finish(false);
    audio.src = url;
  });
}

export function getSongBlob(record) {
  if (!record) return null;
  if (record.bytes instanceof ArrayBuffer) {
    return new Blob([record.bytes], {type: record.type || 'audio/mpeg'});
  }
  if (record.file instanceof Blob) return record.file;
  return null;
}

export async function getSongBuffer(record) {
  if (!record) return null;
  if (record.bytes instanceof ArrayBuffer) return record.bytes.slice(0);
  if (record.file instanceof Blob) return record.file.arrayBuffer();
  return null;
}

export async function listSongs() {
  try {
    const db = await openDb();
    const items = await new Promise((resolve, reject) => {
      const req = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return items
      .filter(it => it && (it.bytes instanceof ArrayBuffer || it.file instanceof Blob))
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  } catch {
    return [];
  }
}

export async function addSongFile(file) {
  const duration = await probeAudioBlob(file);
  const bytes = await file.arrayBuffer();
  const cleanName = file.name.replace(/\.[^.]+$/, '') || file.name;
  const record = {
    id: 'song-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
    name: cleanName,
    type: file.type || 'audio/mpeg',
    duration,
    bytes,
    savedAt: Date.now()
  };
  try {
    navigator.storage?.persist?.().catch(() => {});
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error || Error('浏览器存储空间不足'));
    });
    notifyLibraryChange();
    return {record, persisted: true};
  } catch {
    return {record, persisted: false};
  }
}

export async function removeSong(id) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = resolve;
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
  notifyLibraryChange();
}

export function getSelectedSongId(scope) {
  try { return localStorage.getItem(selectionPrefix + scope) || ''; } catch { return ''; }
}

export function setSelectedSongId(scope, id) {
  try {
    if (id) localStorage.setItem(selectionPrefix + scope, id);
    else localStorage.removeItem(selectionPrefix + scope);
  } catch {}
}

export function onLibraryChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyLibraryChange() {
  for (const fn of listeners) {
    try { fn(); } catch {}
  }
}
