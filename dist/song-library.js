// Cross-device cloud song library backed by Supabase Storage + Postgres,
// with automatic local IndexedDB caching & offline fallback.
export const SUPABASE_URL = 'https://zohbwabkehyqdcwwoblf.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_exVrDA0ZjvvP38o0T_B7pA_EWe4WwfE';
const BUCKET = 'songs';

const dbName = 'motion-party-song-library';
const storeName = 'tracks';
const selectionPrefix = 'motion-party.song-selected.';
const orderKey = 'motion-party.song-order-v1';
const listeners = new Set();

let dbPromise;

function fetchWithTimeout(url, init = {}, timeoutMs = 8000) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
  return fetch(url, ctrl ? {...init, signal: ctrl.signal} : init)
    .finally(() => { if (timer) clearTimeout(timer); });
}

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(val);
      };
      const timer = setTimeout(() => {
        dbPromise = null;
        done(reject, Error('本地歌库打开超时'));
      }, 2500);
      try {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(storeName)) {
            req.result.createObjectStore(storeName, {keyPath: 'id'});
          }
        };
        req.onsuccess = () => done(resolve, req.result);
        req.onerror = () => { dbPromise = null; done(reject, req.error); };
        req.onblocked = () => { dbPromise = null; done(reject, Error('本地歌库被占用')); };
      } catch (err) {
        dbPromise = null;
        done(reject, err);
      }
    });
  }
  return dbPromise;
}

function publicFileUrl(storagePath) {
  return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${encodeURIComponent(storagePath)}`;
}

function safeExt(file) {
  const m = (file.name || '').toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  if (m && ['mp3', 'm4a', 'wav', 'ogg', 'aac', 'webm', 'flac', 'mp4'].includes(m[1])) return m[1];
  const t = (file.type || '').toLowerCase();
  if (t.includes('wav')) return 'wav';
  if (t.includes('ogg')) return 'ogg';
  if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'm4a';
  if (t.includes('webm')) return 'webm';
  return 'mp3';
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

export function getSongPreviewUrl(record) {
  if (!record) return {url: '', revoke: false};
  const blob = getSongBlob(record);
  if (blob) return {url: URL.createObjectURL(blob), revoke: true};
  if (record.url) return {url: record.url, revoke: false};
  return {url: '', revoke: false};
}

async function saveLocalRecord(record) {
  try {
    navigator.storage?.persist?.().catch(() => {});
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

async function getLocalSongRecord(id) {
  if (!id) return null;
  try {
    const db = await openDb();
    return await Promise.race([
      new Promise((resolve, reject) => {
        const req = db.transaction(storeName, 'readonly').objectStore(storeName).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      }),
      new Promise(resolve => setTimeout(() => resolve(null), 2500))
    ]);
  } catch {
    return null;
  }
}

async function listLocalSongs() {
  try {
    const db = await openDb();
    const items = await Promise.race([
      new Promise((resolve, reject) => {
        const out = [];
        const req = db.transaction(storeName, 'readonly').objectStore(storeName).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) { resolve(out); return; }
          const it = cursor.value;
          if (it && (it.bytes instanceof ArrayBuffer || it.file instanceof Blob)) {
            // Keep metadata only in memory; fetch heavy audio bytes per-song on demand!
            out.push({
              id: it.id,
              name: it.name,
              storagePath: it.storagePath || '',
              type: it.type || 'audio/mpeg',
              duration: Number(it.duration) || 0,
              url: it.url || '',
              savedAt: it.savedAt || 0,
              cloud: Boolean(it.cloud),
              persisted: Boolean(it.persisted),
              hasLocalBytes: true
            });
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      }),
      new Promise(resolve => setTimeout(() => resolve([]), 3000))
    ]);
    return items;
  } catch {
    return [];
  }
}

async function deleteLocalSong(id) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(id);
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

export async function getSongStreamUrl(record) {
  if (!record) return {url: '', revoke: false};
  const memBlob = getSongBlob(record);
  if (memBlob) return {url: URL.createObjectURL(memBlob), revoke: true};
  if (record.hasLocalBytes || !record.url) {
    const local = await getLocalSongRecord(record.id);
    const localBlob = getSongBlob(local);
    if (localBlob) return {url: URL.createObjectURL(localBlob), revoke: true};
  }
  if (record.url) return {url: record.url, revoke: false};
  return {url: '', revoke: false};
}

export async function getSongBuffer(record) {
  if (!record) return null;
  if (record.bytes instanceof ArrayBuffer) return record.bytes.slice(0);
  if (record.file instanceof Blob) return record.file.arrayBuffer();
  const local = await getLocalSongRecord(record.id);
  if (local?.bytes instanceof ArrayBuffer) return local.bytes.slice(0);
  if (local?.file instanceof Blob) return local.file.arrayBuffer();
  if (record.url) {
    const res = await fetchWithTimeout(record.url, {}, 15000);
    if (!res.ok) throw Error('云端歌曲下载失败，请检查网络连接。');
    const bytes = await res.arrayBuffer();
    saveLocalRecord({...record, bytes});
    return bytes.slice(0);
  }
  return null;
}

function readLocalOrder() {
  try {
    const parsed = JSON.parse(localStorage.getItem(orderKey));
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function saveLocalOrder(ids) {
  try { localStorage.setItem(orderKey, JSON.stringify(ids)); } catch {}
}

async function listCloudSongs() {
  const url = `${SUPABASE_URL}/rest/v1/songs?select=id,name,storage_path,mime_type,duration,sort_order,created_at&order=sort_order.asc.nullslast,created_at.desc`;
  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetchWithTimeout(url, {headers: {apikey: SUPABASE_KEY}, cache: 'no-store'}, 6000);
      if (res.ok) break;
    } catch (err) {
      if (attempt === 1) throw err;
    }
    if (attempt === 0) await new Promise(r => setTimeout(r, 400));
  }
  if (!res || !res.ok) throw Error('云端列表读取失败');
  const rows = await res.json();
  return rows.map((row, idx) => ({
    id: row.id,
    name: row.name,
    storagePath: row.storage_path,
    type: row.mime_type || 'audio/mpeg',
    duration: Number(row.duration) || 0,
    sortOrder: Number.isFinite(row.sort_order) ? row.sort_order : 100000 + idx,
    url: publicFileUrl(row.storage_path),
    savedAt: Date.parse(row.created_at) || Date.now(),
    cloud: true,
    persisted: true
  }));
}

const nameOverrideKey = 'motion-party.song-names.v1';

function readNameMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(nameOverrideKey));
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
}

function writeNameMap(map) {
  try { localStorage.setItem(nameOverrideKey, JSON.stringify(map)); } catch {}
}

let cachedSongList = [];

export async function listSongs() {
  const [cloudResult, localItems] = await Promise.all([
    listCloudSongs().catch(() => null),
    listLocalSongs()
  ]);
  const nameMap = readNameMap();
  const localById = new Map(localItems.map(item => [item.id, item]));
  const merged = [];
  const seen = new Set();
  if (cloudResult) {
    for (const c of cloudResult) {
      const cached = localById.get(c.id);
      if (cached?.hasLocalBytes) c.hasLocalBytes = true;
      if (nameMap[c.id]) c.name = nameMap[c.id];
      merged.push(c);
      seen.add(c.id);
    }
  }
  // Keep locally cached songs when offline, or local-only songs uploaded offline
  for (const loc of localItems) {
    if (!seen.has(loc.id) && (!cloudResult || !loc.cloud)) {
      if (nameMap[loc.id]) loc.name = nameMap[loc.id];
      merged.push(loc);
    }
  }
  const localOrder = readLocalOrder();
  const orderMap = new Map(localOrder.map((id, i) => [id, i]));
  merged.sort((a, b) => {
    const aCloud = a.cloud && Number.isFinite(a.sortOrder);
    const bCloud = b.cloud && Number.isFinite(b.sortOrder);
    if (aCloud && bCloud && a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    const ai = orderMap.has(a.id) ? orderMap.get(a.id) : Infinity;
    const bi = orderMap.has(b.id) ? orderMap.get(b.id) : Infinity;
    if (ai !== bi) return ai - bi;
    return (b.savedAt || 0) - (a.savedAt || 0);
  });
  cachedSongList = merged;
  return merged;
}

export async function getSongById(id) {
  if (!id) return null;
  let found = cachedSongList.find(s => s.id === id);
  if (found) return found;
  const list = await listSongs();
  return list.find(s => s.id === id) || null;
}

export async function addSongFile(file) {
  const duration = await probeAudioBlob(file);
  const bytes = await file.arrayBuffer();
  const cleanName = (file.name.replace(/\.[^.]+$/, '') || file.name).slice(0, 140);
  const id = 'song-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  const storagePath = `${id}.${safeExt(file)}`;
  const mimeType = file.type || 'audio/mpeg';

  let cloud = false;
  let cloudError = '';
  try {
    if (bytes.byteLength > 25 * 1024 * 1024) {
      throw Error('歌曲超过 25 MB 云端上限');
    }
    const uploadRes = await fetchWithTimeout(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodeURIComponent(storagePath)}`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        'Content-Type': mimeType,
        'x-upsert': 'true'
      },
      body: bytes
    }, 30000);
    if (!uploadRes.ok) {
      const txt = await uploadRes.text().catch(() => '');
      throw Error(txt || '云端存储上传失败');
    }
    const dbRes = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/songs`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify({
        id,
        name: cleanName,
        storage_path: storagePath,
        mime_type: mimeType,
        duration,
        sort_order: 0
      })
    }, 10000);
    if (!dbRes.ok) {
      const txt = await dbRes.text().catch(() => '');
      throw Error(txt || '云端歌单写入失败');
    }
    cloud = true;
  } catch (err) {
    cloudError = err?.message || '云端同步失败';
  }

  const record = {
    id,
    name: cleanName,
    storagePath: cloud ? storagePath : '',
    type: mimeType,
    duration,
    url: cloud ? publicFileUrl(storagePath) : '',
    bytes,
    savedAt: Date.now(),
    cloud,
    persisted: cloud
  };
  const savedLocal = await saveLocalRecord(record);
  record.persisted = cloud || savedLocal;
  notifyLibraryChange();
  return {record, persisted: record.persisted, cloud, cloudError};
}

export async function renameSong(id, newName) {
  const cleanName = String(newName || '').trim().slice(0, 140);
  if (!id || !cleanName) return {ok: false, cloud: false};
  let cloud = false;
  try {
    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/songs?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: {
        apikey: SUPABASE_KEY,
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      },
      body: JSON.stringify({name: cleanName})
    }, 10000);
    if (res.ok) {
      const rows = await res.json().catch(() => []);
      if (Array.isArray(rows) && rows.length > 0) cloud = true;
    }
  } catch {}
  // Update local IndexedDB record if cached locally (preserving audio bytes)
  try {
    const loc = await getLocalSongRecord(id);
    if (loc) await saveLocalRecord({...loc, name: cleanName});
  } catch {}
  const map = readNameMap();
  if (cloud) delete map[id];
  else map[id] = cleanName;
  writeNameMap(map);
  for (const item of cachedSongList) {
    if (item.id === id) item.name = cleanName;
  }
  notifyLibraryChange();
  return {ok: true, cloud, name: cleanName};
}

export async function removeSong(id, storagePath) {
  await deleteLocalSong(id);
  clearSongTrim(id);
  const map = readNameMap();
  if (id in map) {
    delete map[id];
    writeNameMap(map);
  }
  try {
    await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/songs?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: {apikey: SUPABASE_KEY}
    }, 10000);
    if (storagePath) {
      await fetchWithTimeout(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodeURIComponent(storagePath)}`, {
        method: 'DELETE',
        headers: {apikey: SUPABASE_KEY}
      }, 10000);
    }
  } catch {}
  notifyLibraryChange();
}

const trimStorageKey = 'motion-party.song-trims.v1';
const trimListeners = new Set();

function readTrimMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(trimStorageKey));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeTrimMap(map) {
  try {
    localStorage.setItem(trimStorageKey, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

export function normalizeTrim(start, end, duration) {
  const full = Math.max(0, Number(duration) || 0);
  if (full <= 0) return {start: 0, end: 0, fullDuration: 0, trimmed: false};
  const minGap = Math.min(full, full >= 2 ? 1 : 0.5);
  let s = Number.isFinite(Number(start)) ? Number(start) : 0;
  let e = Number.isFinite(Number(end)) ? Number(end) : full;
  s = Math.max(0, Math.min(full - minGap, s));
  e = Math.max(s + minGap, Math.min(full, e));
  s = Math.round(s * 10) / 10;
  e = Math.round(e * 10) / 10;
  if (e > full) e = full;
  if (e - s < minGap) s = Math.max(0, Math.round((e - minGap) * 10) / 10);
  const trimmed = s >= 0.1 || (full - e) >= 0.1;
  return {start: s, end: e, fullDuration: full, trimmed};
}

export function getSongTrim(record, overrideDuration) {
  const full = Math.max(0, Number(overrideDuration) || Number(record?.duration) || 0);
  if (!record?.id || full <= 0) return normalizeTrim(0, full, full);
  const map = readTrimMap();
  const saved = map[record.id];
  if (!saved) return normalizeTrim(0, full, full);
  return normalizeTrim(saved.start, saved.end, full);
}

export function setSongTrim(songId, start, end, duration) {
  if (!songId) return null;
  const norm = normalizeTrim(start, end, duration);
  const map = readTrimMap();
  if (!norm.trimmed) {
    delete map[songId];
  } else {
    map[songId] = {start: norm.start, end: norm.end};
  }
  const saved = writeTrimMap(map);
  notifyTrimChange(songId);
  return {...norm, saved};
}

export function clearSongTrim(songId) {
  if (!songId) return;
  const map = readTrimMap();
  if (songId in map) {
    delete map[songId];
    writeTrimMap(map);
    notifyTrimChange(songId);
  }
}

export function onTrimChange(fn) {
  trimListeners.add(fn);
  return () => trimListeners.delete(fn);
}

function notifyTrimChange(songId) {
  for (const fn of trimListeners) {
    try { fn(songId); } catch {}
  }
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

export async function reorderSongs(orderedIds) {
  const ids = (Array.isArray(orderedIds) ? orderedIds : []).filter(Boolean);
  if (!ids.length) return {ok: false, cloud: false};
  saveLocalOrder(ids);
  const prevById = new Map(cachedSongList.map(item => [item.id, item]));
  const toPatch = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const nextOrder = i + 1;
    const existing = prevById.get(id);
    if (!existing || existing.cloud) {
      if (!existing || existing.sortOrder !== nextOrder) {
        toPatch.push({id, sortOrder: nextOrder});
      }
    }
    if (existing) existing.sortOrder = nextOrder;
  }
  cachedSongList.sort((a, b) => (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity));
  let cloud = toPatch.length === 0;
  if (toPatch.length) {
    try {
      const results = await Promise.all(toPatch.map(({id, sortOrder}) =>
        fetchWithTimeout(`${SUPABASE_URL}/rest/v1/songs?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: {
            apikey: SUPABASE_KEY,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal'
          },
          body: JSON.stringify({sort_order: sortOrder})
        }, 10000).then(r => r.ok).catch(() => false)
      ));
      cloud = results.every(Boolean);
    } catch {}
  }
  notifyLibraryChange();
  return {ok: true, cloud};
}

export function attachLongPressReorder(listEl, {
  itemSelector,
  getId,
  ignoreSelector = '',
  holdMs = 260,
  onStart,
  onReorder
} = {}) {
  if (!listEl || !itemSelector || !getId) return () => {};
  let pressTimer = 0;
  let draggingEl = null;
  let ghostEl = null;
  let pointerId = null;
  let startX = 0, startY = 0;
  let offsetX = 0, offsetY = 0;
  let movedOrder = false;
  let suppressClickUntil = 0;

  function clearTimer() {
    if (pressTimer) { clearTimeout(pressTimer); pressTimer = 0; }
  }

  function startDrag(item, cx, cy) {
    onStart?.();
    draggingEl = item;
    movedOrder = false;
    const rect = item.getBoundingClientRect();
    offsetX = cx - rect.left;
    offsetY = cy - rect.top;

    ghostEl = item.cloneNode(true);
    ghostEl.classList.add('is-dragging-ghost');
    ghostEl.style.position = 'fixed';
    ghostEl.style.left = rect.left + 'px';
    ghostEl.style.top = rect.top + 'px';
    ghostEl.style.width = rect.width + 'px';
    ghostEl.style.height = rect.height + 'px';
    ghostEl.style.margin = '0';
    ghostEl.style.pointerEvents = 'none';
    ghostEl.style.zIndex = '9999';
    (listEl.closest('dialog') || document.body).appendChild(ghostEl);

    item.classList.add('is-drag-placeholder');
    listEl.classList.add('is-reordering');
    try { listEl.setPointerCapture(pointerId); } catch {}
    navigator.vibrate?.(18);
  }

  function moveGhost(clientX, clientY) {
    if (!ghostEl || !draggingEl) return;
    ghostEl.style.left = (clientX - offsetX) + 'px';
    ghostEl.style.top = (clientY - offsetY) + 'px';

    const items = Array.from(listEl.querySelectorAll(itemSelector));
    const listRect = listEl.getBoundingClientRect();
    if (clientY < listRect.top + 36) listEl.scrollTop -= 8;
    else if (clientY > listRect.bottom - 36) listEl.scrollTop += 8;

    let target = null;
    let insertAfter = false;
    for (const candidate of items) {
      if (candidate === draggingEl) continue;
      const r = candidate.getBoundingClientRect();
      if (clientX >= r.left - 8 && clientX <= r.right + 8 && clientY >= r.top - 8 && clientY <= r.bottom + 8) {
        target = candidate;
        const multiCol = items.length > 1 && Math.abs(items[0].getBoundingClientRect().top - items[1].getBoundingClientRect().top) < 8;
        insertAfter = multiCol
          ? (clientX > r.left + r.width * 0.5)
          : (clientY > r.top + r.height * 0.5);
        break;
      }
    }
    if (target) {
      const nextSibling = insertAfter ? target.nextSibling : target;
      if (nextSibling !== draggingEl && target !== draggingEl) {
        listEl.insertBefore(draggingEl, nextSibling);
        movedOrder = true;
      }
    }
  }

  function endDrag() {
    clearTimer();
    if (!draggingEl) { pointerId = null; return; }
    const item = draggingEl;
    draggingEl = null;
    item.classList.remove('is-drag-placeholder');
    listEl.classList.remove('is-reordering');
    if (ghostEl) { ghostEl.remove(); ghostEl = null; }
    if (pointerId != null) {
      try { listEl.releasePointerCapture(pointerId); } catch {}
    }
    pointerId = null;
    suppressClickUntil = performance.now() + 360;
    if (movedOrder) {
      const ids = Array.from(listEl.querySelectorAll(itemSelector)).map(el => getId(el)).filter(Boolean);
      onReorder?.(ids);
    }
  }

  function onPointerDown(e) {
    if (e.button && e.button !== 0) return;
    if (ignoreSelector && e.target.closest(ignoreSelector)) return;
    const item = e.target.closest(itemSelector);
    if (!item || listEl.querySelectorAll(itemSelector).length < 2) return;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    clearTimer();
    pressTimer = setTimeout(() => {
      pressTimer = 0;
      startDrag(item, startX, startY);
    }, holdMs);
  }

  function onPointerMove(e) {
    if (pointerId === null || e.pointerId !== pointerId) return;
    if (draggingEl) {
      e.preventDefault();
      moveGhost(e.clientX, e.clientY);
      return;
    }
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
      clearTimer();
      pointerId = null;
    }
  }

  function onPointerUp(e) {
    if (pointerId === null || e.pointerId !== pointerId) return;
    endDrag();
  }

  function onClickCapture(e) {
    if (performance.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function onContextMenu(e) {
    if (e.target.closest(itemSelector)) e.preventDefault();
  }

  listEl.addEventListener('pointerdown', onPointerDown);
  listEl.addEventListener('pointermove', onPointerMove, {passive: false});
  listEl.addEventListener('pointerup', onPointerUp);
  listEl.addEventListener('pointercancel', onPointerUp);
  listEl.addEventListener('click', onClickCapture, true);
  listEl.addEventListener('contextmenu', onContextMenu);

  return () => {
    endDrag();
    listEl.removeEventListener('pointerdown', onPointerDown);
    listEl.removeEventListener('pointermove', onPointerMove);
    listEl.removeEventListener('pointerup', onPointerUp);
    listEl.removeEventListener('pointercancel', onPointerUp);
    listEl.removeEventListener('click', onClickCapture, true);
    listEl.removeEventListener('contextmenu', onContextMenu);
  };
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
