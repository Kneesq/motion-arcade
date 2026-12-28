// Music Remote (双端音乐遥控播放机):
// Windows Chrome acts as the Audio Player (local multi-file upload + shared song-library.js + 4-digit Room & QR Code),
// Mobile Browser acts as the Dark-Mode Blind-Tap Remote Controller via Supabase Realtime Broadcast (`music-remote-${roomCode}`).
import {
  listSongs,
  addSongFile,
  reorderSongs,
  attachLongPressReorder,
  getSongStreamUrl,
  formatSongTime,
  onLibraryChange,
  getSongTrim,
  setSongTrim,
  clearSongTrim,
  normalizeTrim
} from './song-library.js?v=9';
import {renderQrSvg} from './qr-svg.js?v=1';
import {createMusicRemoteChannel, resolveSupabaseConfig} from './music-remote-realtime.js?v=2';
import {enablePlaybackAudioSession} from './sound.js?v=17';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const ROOM_STORAGE_KEY = 'motion-arcade.music-remote.room';

export function generateRoomCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export function normalizeRoomCode(raw) {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 4);
  return digits.length === 4 ? digits : '';
}

export function parseMusicRemoteUrl(search = '') {
  const q = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const rawMode = (q.get('mode') || '').toLowerCase();
  const room = normalizeRoomCode(q.get('room') || '');
  const gameParam = (q.get('game') || '').toLowerCase();
  if (rawMode === 'remote') return {autoOpen: true, role: 'remote', room};
  if (rawMode === 'player') return {autoOpen: true, role: 'player', room};
  if (gameParam === 'musicremote' || gameParam === 'music-remote') {
    return {autoOpen: true, role: room ? 'remote' : 'player', room};
  }
  return {autoOpen: false, role: '', room: ''};
}

export function buildPairingUrl(roomCode, baseHref = '') {
  const cleanRoom = normalizeRoomCode(roomCode) || '0000';
  const fallbackBase = (typeof location !== 'undefined' && location.href) ? location.href : 'https://kneesq.github.io/motion-arcade/';
  try {
    const u = new URL(baseHref || fallbackBase);
    u.hash = '';
    u.search = `?mode=remote&room=${cleanRoom}`;
    return u.toString();
  } catch {
    return `?mode=remote&room=${cleanRoom}`;
  }
}

export function createPlayerState(roomCode = '0000') {
  return {
    roomCode: normalizeRoomCode(roomCode) || generateRoomCode(),
    tracks: [],
    currentIndex: -1,
    playing: false,
    loop: false,
    volume: 0.9,
    currentTime: 0,
    duration: 0,
    trimStart: 0,
    trimEnd: 0,
    trimmed: false,
    unlocked: false,
    updatedAt: Date.now()
  };
}

function hydrateTrackTrim(state, track) {
  const dur = Number(track?.duration) > 0 ? Number(track.duration) : (Number(state.duration) || 0);
  if (Number(track?.duration) > 0) state.duration = Number(track.duration);
  const t = track ? getSongTrim(track, dur) : normalizeTrim(0, dur, dur);
  state.trimStart = t.start;
  state.trimEnd = t.end;
  state.trimmed = t.trimmed;
}

// Pure deterministic reducer for incoming Remote `control` commands (used by Player & unit tests)
export function applyControlCommand(state, cmd) {
  if (!state || !cmd || typeof cmd !== 'object') return {state, effect: 'none'};
  const type = String(cmd.type || '').toUpperCase();
  const count = state.tracks.length;
  let effect = 'sync';

  if (type === 'REQUEST_SYNC') {
    return {state, effect: 'sync'};
  }
  if (type === 'SET_VOLUME') {
    const v = Number(cmd.volume);
    if (Number.isFinite(v)) state.volume = clamp(v, 0, 1);
    effect = 'volume';
  } else if (type === 'TOGGLE_LOOP') {
    state.loop = typeof cmd.loop === 'boolean' ? cmd.loop : !state.loop;
    effect = 'loop';
  } else if (type === 'SET_TRIM') {
    const cur = state.tracks[state.currentIndex] || null;
    const dur = state.duration > 0 ? state.duration : (Number(cur?.duration) || 0);
    if (dur > 0) {
      const nextStart = cmd.reset ? 0 : cmd.start;
      const nextEnd = cmd.reset ? dur : cmd.end;
      const norm = normalizeTrim(nextStart, nextEnd, dur);
      state.trimStart = norm.start;
      state.trimEnd = norm.end;
      state.trimmed = norm.trimmed;
      if (state.currentTime < norm.start || state.currentTime >= norm.end) {
        state.currentTime = norm.start;
      }
      effect = 'trim';
    }
  } else if (type === 'SEEK') {
    const cur = state.tracks[state.currentIndex] || null;
    const dur = state.duration > 0 ? state.duration : (Number(cur?.duration) || 0);
    const t = Number(cmd.time);
    if (Number.isFinite(t) && dur > 0) {
      const lo = state.trimmed ? state.trimStart : 0;
      const hi = state.trimmed && state.trimEnd > lo ? state.trimEnd : dur;
      state.currentTime = clamp(t, lo, hi);
      effect = 'seek';
    }
  } else if (type === 'PAUSE') {
    state.playing = false;
    effect = 'pause';
  } else if (type === 'PLAY') {
    if (count > 0) {
      if (state.currentIndex < 0 || state.currentIndex >= count) {
        state.currentIndex = 0;
        hydrateTrackTrim(state, state.tracks[0]);
      }
      if (state.trimmed && (state.currentTime < state.trimStart - 0.1 || state.currentTime >= state.trimEnd - 0.05)) {
        state.currentTime = state.trimStart;
      }
      state.playing = true;
      effect = 'play';
    }
  } else if (type === 'RESTART') {
    if (count > 0) {
      if (state.currentIndex < 0 || state.currentIndex >= count) {
        state.currentIndex = 0;
        hydrateTrackTrim(state, state.tracks[0]);
      }
      state.currentTime = state.trimmed ? state.trimStart : 0;
      state.playing = true;
      effect = 'restart';
    }
  } else if (type === 'SELECT_TRACK') {
    const idx = Number(cmd.index);
    if (Number.isInteger(idx) && idx >= 0 && idx < count) {
      state.currentIndex = idx;
      hydrateTrackTrim(state, state.tracks[idx]);
      state.currentTime = state.trimmed ? state.trimStart : 0;
      state.playing = cmd.autoPlay !== false;
      effect = 'select';
    }
  } else if (type === 'NEXT_TRACK') {
    if (count > 0) {
      state.currentIndex = (state.currentIndex + 1 + count) % count;
      hydrateTrackTrim(state, state.tracks[state.currentIndex]);
      state.currentTime = state.trimmed ? state.trimStart : 0;
      state.playing = true;
      effect = 'select';
    }
  } else if (type === 'PREV_TRACK') {
    if (count > 0) {
      state.currentIndex = state.currentIndex <= 0 ? count - 1 : state.currentIndex - 1;
      hydrateTrackTrim(state, state.tracks[state.currentIndex]);
      state.currentTime = state.trimmed ? state.trimStart : 0;
      state.playing = true;
      effect = 'select';
    }
  }
  state.updatedAt = Date.now();
  return {state, effect};
}

export function serializeSyncState(state) {
  const cur = state.tracks[state.currentIndex] || null;
  const dur = Number.isFinite(state.duration) && state.duration > 0 ? state.duration : (Number(cur?.duration) || 0);
  const trimEnd = state.trimmed && state.trimEnd > state.trimStart ? state.trimEnd : dur;
  return {
    roomCode: state.roomCode,
    playing: Boolean(state.playing),
    loop: Boolean(state.loop),
    volume: clamp(Number(state.volume ?? 0.9), 0, 1),
    unlocked: Boolean(state.unlocked),
    currentIndex: state.currentIndex,
    currentTrackId: cur?.id || '',
    currentTrackName: cur?.name || '',
    currentTime: Number.isFinite(state.currentTime) ? state.currentTime : 0,
    duration: dur,
    trimStart: state.trimmed ? state.trimStart : 0,
    trimEnd,
    trimmed: Boolean(state.trimmed && dur > 0),
    tracks: state.tracks.map((t, index) => ({
      index,
      id: t.id,
      name: t.name,
      duration: Number(t.duration) || 0,
      localOnly: Boolean(t.localOnly)
    })),
    updatedAt: Date.now()
  };
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getSavedRoomCode() {
  try {
    const saved = normalizeRoomCode(localStorage.getItem(ROOM_STORAGE_KEY) || '');
    if (saved) return saved;
  } catch {}
  const fresh = generateRoomCode();
  try { localStorage.setItem(ROOM_STORAGE_KEY, fresh); } catch {}
  return fresh;
}

function saveRoomCode(code) {
  try { localStorage.setItem(ROOM_STORAGE_KEY, code); } catch {}
}

export function mountMusicRemote(container, {onExit, initialRole = '', initialRoom = ''} = {}) {
  let destroyed = false;
  let role = initialRole === 'remote' ? 'remote' : 'player';
  let channel = null;
  let unsubLibrary = null;
  let progressTimer = 0;
  let boundaryTimer = 0;
  let loadedTrackId = '';
  let activeBlobUrl = '';
  let pendingSeekTime = null;
  let uploadNotice = '';
  let lastRemoteSyncAt = 0;
  let lastCommandHint = '';
  const localUploadedTracks = []; // Instant local tracks kept in session even if cloud upload is offline

  const playerState = createPlayerState(normalizeRoomCode(initialRoom) || getSavedRoomCode());
  let remoteRoom = normalizeRoomCode(initialRoom) || '';
  let remoteState = {
    connectedToPlayer: false,
    playing: false,
    loop: false,
    volume: 0.9,
    unlocked: true,
    currentIndex: -1,
    currentTrackName: '',
    currentTime: 0,
    duration: 0,
    trimStart: 0,
    trimEnd: 0,
    trimmed: false,
    tracks: []
  };
  let connInfo = {status: 'connecting', detail: '等待连接…', configured: resolveSupabaseConfig().configured};
  let trimDrag = null;

  // Dedicated HTML5 <audio> element for Player mode (never sets x-webkit-airplay="deny")
  const audio = document.createElement('audio');
  audio.preload = 'auto';
  audio.crossOrigin = 'anonymous';
  audio.volume = playerState.volume;

  // Build static shell DOM once
  container.innerHTML = `
    <header class="mr-topbar">
      <button type="button" class="mr-back-btn" data-mr="back">← 大厅</button>
      <div class="mr-title-group">
        <strong>音乐遥控播放机</strong>
        <small lang="en">MUSIC REMOTE</small>
      </div>
      <span class="mr-conn-pill" data-mr="conn" data-state="connecting">
        <i class="mr-conn-dot"></i>
        <span data-mr="conn-text">连接中…</span>
      </span>
    </header>
    <div class="mr-body">
      <div class="mr-role-tabs" role="group" aria-label="设备角色切换">
        <button type="button" class="mr-role-btn" data-mr-role="player" aria-pressed="true">
          <strong>🖥 我是播放机（Windows / PC）</strong>
          <span>上传并播放音乐 · 生成 4 位房间码与二维码</span>
        </button>
        <button type="button" class="mr-role-btn" data-mr-role="remote" aria-pressed="false">
          <strong>📱 我是遥控器（手机）</strong>
          <span>盲按大按钮 · 实时控制播放 / 暂停 / 重播 / 切歌</span>
        </button>
      </div>
      <div class="mr-alert" data-mr="env-alert" role="alert" hidden></div>
      <div data-mr="view"></div>
    </div>
  `;

  const elConn = container.querySelector('[data-mr="conn"]');
  const elConnText = container.querySelector('[data-mr="conn-text"]');
  const elEnvAlert = container.querySelector('[data-mr="env-alert"]');
  const elView = container.querySelector('[data-mr="view"]');
  const roleBtns = [...container.querySelectorAll('[data-mr-role]')];

  function revokeActiveBlob() {
    if (activeBlobUrl) {
      try { URL.revokeObjectURL(activeBlobUrl); } catch {}
      activeBlobUrl = '';
    }
  }

  function updateConnectionUI() {
    if (destroyed) return;
    elConn.dataset.state = connInfo.status || 'connecting';
    const labelMap = {
      connected: role === 'remote'
        ? (remoteState.connectedToPlayer ? '已配对播放机' : '频道已连 · 等播放机')
        : 'Realtime 已就绪',
      connecting: '连接中…',
      disconnected: '断线重连中…',
      error: '连接异常',
      unconfigured: '未配置 Supabase'
    };
    elConnText.textContent = labelMap[connInfo.status] || connInfo.detail || '连接中…';
    elEnvAlert.hidden = connInfo.configured && connInfo.status !== 'unconfigured';
    if (!elEnvAlert.hidden) {
      elEnvAlert.textContent = connInfo.detail || '未检测到 Supabase 配置（VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY），跨设备遥控不可用。';
    }
  }

  function syncAudioLoopFlag() {
    // Native audio.loop restarts at 0:00; when trimmed we handle looping manually at trimEnd -> trimStart
    audio.loop = Boolean(playerState.loop && !playerState.trimmed);
  }

  function seekAudioSafely(targetSec) {
    const sec = Math.max(0, Number(targetSec) || 0);
    playerState.currentTime = sec;
    if (audio.readyState >= 1) {
      pendingSeekTime = null;
      try { audio.currentTime = sec; } catch {}
    } else {
      pendingSeekTime = sec;
    }
  }

  function broadcastPlayerState() {
    if (role !== 'player' || !channel) return;
    if (audio.readyState >= 1 && Number.isFinite(audio.currentTime)) {
      playerState.currentTime = audio.currentTime;
    }
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      playerState.duration = audio.duration;
    }
    channel.sendStateSync(serializeSyncState(playerState));
  }

  async function unlockPlayerAudio() {
    try { enablePlaybackAudioSession(); } catch {}
    // Silent Web Audio unlock + HTMLAudio play/pause gesture unlock for Chrome Autoplay Policy
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        const ac = new AC();
        if (ac.state === 'suspended') await ac.resume();
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        gain.gain.value = 0.0001;
        osc.connect(gain);
        gain.connect(ac.destination);
        osc.start();
        osc.stop(ac.currentTime + 0.02);
        setTimeout(() => ac.close?.().catch?.(() => {}), 80);
      }
    } catch {}
    try {
      if (!audio.src) {
        // Tiny valid silent WAV data URI to bless the <audio> element inside this user gesture
        audio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        await audio.play();
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
    } catch {}
    playerState.unlocked = true;
    lastCommandHint = '音频已解锁，手机端随时可遥控播放！';
    renderView();
    broadcastPlayerState();
  }

  async function loadTrackOnAudio(track, autoPlay = false, forceRestart = false) {
    if (!track) return;
    const needLoad = loadedTrackId !== track.id || !audio.src;
    if (needLoad) {
      hydrateTrackTrim(playerState, track);
      revokeActiveBlob();
      let streamUrl = track.localBlobUrl || '';
      if (!streamUrl) {
        const res = await getSongStreamUrl(track);
        streamUrl = res.url;
        if (res.revoke) activeBlobUrl = streamUrl;
      }
      if (!streamUrl) {
        uploadNotice = `无法读取「${track.name}」音频源`;
        renderView();
        return;
      }
      loadedTrackId = track.id;
      audio.src = streamUrl;
      audio.load();
    }
    syncAudioLoopFlag();
    audio.volume = playerState.volume;
    const startAt = playerState.trimmed ? playerState.trimStart : 0;
    const endAt = playerState.trimmed && playerState.trimEnd > startAt ? playerState.trimEnd : playerState.duration;
    if (forceRestart || needLoad || (playerState.trimmed && (playerState.currentTime < startAt - 0.1 || (endAt > 0 && playerState.currentTime >= endAt - 0.05)))) {
      seekAudioSafely(startAt);
    }
    if (autoPlay) {
      try {
        await audio.play();
        playerState.playing = true;
        playerState.unlocked = true;
      } catch (err) {
        playerState.playing = false;
        uploadNotice = '浏览器拦截了自动播放：请在 Windows 端先点一次「启动播放机 / 解锁音频」。';
      }
    } else {
      audio.pause();
      playerState.playing = false;
    }
    broadcastPlayerState();
    renderView();
  }

  async function executePlayerControl(cmd, fromRemote = false) {
    const {effect} = applyControlCommand(playerState, cmd);
    const cur = playerState.tracks[playerState.currentIndex] || null;
    if (fromRemote && cmd?.type && cmd.type !== 'REQUEST_SYNC') {
      const names = {
        PLAY: '▶ 远程播放',
        PAUSE: '⏸ 远程暂停',
        RESTART: '↺ 远程重新开始',
        TOGGLE_LOOP: playerState.loop ? '🔂 远程开启单曲重复' : '➡ 远程关闭单曲重复',
        SELECT_TRACK: `🎵 远程切歌：${cur?.name || ''}`,
        NEXT_TRACK: `⏭ 远程下一首：${cur?.name || ''}`,
        PREV_TRACK: `⏮ 远程上一首：${cur?.name || ''}`,
        SET_VOLUME: `🔊 远程音量 ${Math.round(playerState.volume * 100)}%`,
        SET_TRIM: playerState.trimmed
          ? `✂ 远程区间 ${formatSongTime(playerState.trimStart)} — ${formatSongTime(playerState.trimEnd)}`
          : '✂ 远程恢复全曲区间',
        SEEK: `⏩ 远程定位 ${formatSongTime(playerState.currentTime)}`
      };
      lastCommandHint = names[String(cmd.type).toUpperCase()] || '';
    }

    if (effect === 'sync') {
      broadcastPlayerState();
      return;
    }
    if (effect === 'volume') {
      audio.volume = playerState.volume;
      broadcastPlayerState();
      renderView();
      return;
    }
    if (effect === 'loop') {
      syncAudioLoopFlag();
      broadcastPlayerState();
      renderView();
      return;
    }
    if (effect === 'trim') {
      const dur = playerState.duration > 0 ? playerState.duration : (Number(cur?.duration) || 0);
      if (cur && dur > 0) {
        if (playerState.trimmed) setSongTrim(cur.id, playerState.trimStart, playerState.trimEnd, dur);
        else clearSongTrim(cur.id);
      }
      syncAudioLoopFlag();
      if (audio.readyState >= 1) {
        const edge = cmd?.previewEdge;
        if (edge === 'start') {
          seekAudioSafely(playerState.trimStart);
        } else if (edge === 'end' && !audio.paused) {
          seekAudioSafely(Math.max(playerState.trimStart, playerState.trimEnd - 2));
        } else if (audio.currentTime < playerState.trimStart || audio.currentTime >= playerState.trimEnd) {
          seekAudioSafely(playerState.trimStart);
        }
      }
      broadcastPlayerState();
      renderView();
      return;
    }
    if (effect === 'seek') {
      seekAudioSafely(playerState.currentTime);
      broadcastPlayerState();
      updateLiveProgressBar();
      return;
    }
    if (effect === 'pause') {
      audio.pause();
      playerState.playing = false;
      broadcastPlayerState();
      renderView();
      return;
    }
    if (effect === 'play') {
      if (cur) await loadTrackOnAudio(cur, true, false);
      return;
    }
    if (effect === 'restart') {
      if (cur) await loadTrackOnAudio(cur, true, true);
      return;
    }
    if (effect === 'select') {
      if (cur) await loadTrackOnAudio(cur, playerState.playing, true);
    }
  }

  function mergeTracks(librarySongs) {
    const prevId = playerState.tracks[playerState.currentIndex]?.id || '';
    const merged = [];
    const seen = new Set();
    for (const loc of localUploadedTracks) {
      merged.push(loc);
      seen.add(loc.id);
    }
    for (const s of librarySongs || []) {
      if (!seen.has(s.id)) {
        merged.push(s);
        seen.add(s.id);
      }
    }
    playerState.tracks = merged;
    if (prevId) {
      const idx = merged.findIndex(t => t.id === prevId);
      playerState.currentIndex = idx >= 0 ? idx : (merged.length ? 0 : -1);
    } else if (playerState.currentIndex < 0 && merged.length > 0) {
      playerState.currentIndex = 0;
    }
    if (playerState.currentIndex >= merged.length) {
      playerState.currentIndex = merged.length - 1;
    }
    const cur = playerState.tracks[playerState.currentIndex];
    if (cur) {
      if (!playerState.duration && Number(cur.duration) > 0) {
        playerState.duration = Number(cur.duration);
      }
      if (!loadedTrackId || loadedTrackId === cur.id) {
        hydrateTrackTrim(playerState, cur);
      }
    }
  }

  async function refreshSongs() {
    try {
      const list = await listSongs();
      if (destroyed) return;
      mergeTracks(list);
      renderView();
      broadcastPlayerState();
    } catch {}
  }

  async function handleFileUpload(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    uploadNotice = `正在加载 ${files.length} 首音频…`;
    renderView();
    let added = 0;
    for (const file of files) {
      try {
        const res = await addSongFile(file);
        if (res?.record) {
          added++;
          if (playerState.tracks.length === 0) playerState.currentIndex = 0;
        }
      } catch {
        // Fallback: instant local object URL so large or offline WAV/OGG/MP3 still plays immediately!
        const localUrl = URL.createObjectURL(file);
        const cleanName = (file.name.replace(/\.[^.]+$/, '') || file.name).slice(0, 140);
        localUploadedTracks.unshift({
          id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          name: cleanName,
          duration: 0,
          localBlobUrl: localUrl,
          localOnly: true
        });
        added++;
      }
    }
    uploadNotice = added > 0 ? `已添加 ${added} 首音乐到播放列表并同步给遥控器！` : '未读取到有效音频文件，请选择 MP3 / WAV / OGG / M4A。';
    await refreshSongs();
    if (added > 0 && playerState.tracks.length > 0 && playerState.currentIndex < 0) {
      playerState.currentIndex = 0;
      broadcastPlayerState();
      renderView();
    }
  }

  function connectChannel(code) {
    if (channel) {
      channel.close();
      channel = null;
    }
    const clean = normalizeRoomCode(code);
    if (!clean) {
      connInfo = {status: 'disconnected', detail: '请输入 4 位数字房间码', configured: resolveSupabaseConfig().configured};
      updateConnectionUI();
      return;
    }
    channel = createMusicRemoteChannel(clean, {
      onStatus(info) {
        connInfo = info;
        updateConnectionUI();
        if (info.status === 'connected') {
          if (role === 'remote') {
            channel?.sendControl('REQUEST_SYNC');
          } else {
            broadcastPlayerState();
          }
        }
      },
      onControl(cmd) {
        if (role === 'player') {
          executePlayerControl(cmd, true);
        }
      },
      onStateSync(sync) {
        if (role !== 'remote' || !sync) return;
        lastRemoteSyncAt = Date.now();
        const dur = Number(sync.duration) || 0;
        const trimStart = Number.isFinite(Number(sync.trimStart)) ? Math.max(0, Number(sync.trimStart)) : 0;
        const trimEnd = Number.isFinite(Number(sync.trimEnd)) && Number(sync.trimEnd) > trimStart ? Number(sync.trimEnd) : dur;
        remoteState = {
          connectedToPlayer: true,
          playing: Boolean(sync.playing),
          loop: Boolean(sync.loop),
          volume: Number.isFinite(Number(sync.volume)) ? clamp(Number(sync.volume), 0, 1) : remoteState.volume,
          unlocked: sync.unlocked !== false,
          currentIndex: Number.isInteger(sync.currentIndex) ? sync.currentIndex : -1,
          currentTrackName: sync.currentTrackName || '',
          currentTime: Number(sync.currentTime) || 0,
          duration: dur,
          trimStart: trimDrag ? remoteState.trimStart : trimStart,
          trimEnd: trimDrag ? remoteState.trimEnd : trimEnd,
          trimmed: trimDrag ? remoteState.trimmed : Boolean(sync.trimmed && dur > 0),
          tracks: Array.isArray(sync.tracks) ? sync.tracks : []
        };
        updateConnectionUI();
        if (!trimDrag) renderView();
        else updateLiveProgressBar();
      }
    });
  }

  function switchRole(nextRole) {
    trimDrag = null;
    role = nextRole === 'remote' ? 'remote' : 'player';
    roleBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mrRole === role)));
    if (role === 'remote') {
      audio.pause();
      playerState.playing = false;
      connectChannel(remoteRoom || playerState.roomCode);
      if (!remoteRoom) remoteRoom = playerState.roomCode;
    } else {
      saveRoomCode(playerState.roomCode);
      connectChannel(playerState.roomCode);
      refreshSongs();
    }
    renderView();
  }

  function enforceTrimBoundary() {
    if (role !== 'player' || !playerState.playing || audio.paused) return;
    if (!playerState.trimmed || !(playerState.trimEnd > playerState.trimStart)) return;
    if (audio.currentTime >= playerState.trimEnd - 0.06) {
      if (playerState.loop) {
        seekAudioSafely(playerState.trimStart);
        audio.play().catch(() => {});
        broadcastPlayerState();
        updateLiveProgressBar();
      } else if (playerState.tracks.length > 1) {
        executePlayerControl({type: 'NEXT_TRACK'}, false);
      } else {
        audio.pause();
        seekAudioSafely(playerState.trimStart);
        playerState.playing = false;
        broadcastPlayerState();
        renderView();
      }
    }
  }

  // Wire HTMLAudio lifecycle events
  audio.addEventListener('timeupdate', () => {
    playerState.currentTime = audio.currentTime || 0;
    if (Number.isFinite(audio.duration) && audio.duration > 0) playerState.duration = audio.duration;
    enforceTrimBoundary();
    if (role === 'player') updateLiveProgressBar();
  });
  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      playerState.duration = audio.duration;
      const cur = playerState.tracks[playerState.currentIndex] || null;
      if (cur) {
        cur.duration = audio.duration;
        hydrateTrackTrim(playerState, cur);
      }
      syncAudioLoopFlag();
    }
    if (pendingSeekTime !== null) {
      const sec = clamp(pendingSeekTime, 0, playerState.duration || pendingSeekTime);
      pendingSeekTime = null;
      try { audio.currentTime = sec; } catch {}
      playerState.currentTime = sec;
    }
    broadcastPlayerState();
    if (role === 'player' && !trimDrag) renderView();
  });
  audio.addEventListener('play', () => {
    if (playerState.trimmed && (audio.currentTime < playerState.trimStart - 0.1 || audio.currentTime >= playerState.trimEnd - 0.05)) {
      seekAudioSafely(playerState.trimStart);
    }
    playerState.playing = true;
    playerState.unlocked = true;
    syncAudioLoopFlag();
    broadcastPlayerState();
    if (role === 'player' && !trimDrag) renderView();
  });
  audio.addEventListener('pause', () => {
    if (!audio.ended) {
      playerState.playing = false;
      broadcastPlayerState();
      if (role === 'player' && !trimDrag) renderView();
    }
  });
  audio.addEventListener('ended', () => {
    if (playerState.loop) {
      seekAudioSafely(playerState.trimmed ? playerState.trimStart : 0);
      audio.play().catch(() => {});
      return;
    }
    if (playerState.tracks.length > 1) {
      executePlayerControl({type: 'NEXT_TRACK'}, false);
    } else {
      playerState.playing = false;
      seekAudioSafely(playerState.trimmed ? playerState.trimStart : 0);
      broadcastPlayerState();
      renderView();
    }
  });

  function getActiveState() {
    return role === 'player' ? playerState : remoteState;
  }

  function getTrimMetrics(st) {
    const dur = Math.max(0, Number(st.duration) || 0);
    const start = dur > 0 ? clamp(Number(st.trimStart) || 0, 0, dur) : 0;
    const rawEnd = Number(st.trimEnd);
    const end = dur > 0 ? clamp(rawEnd > start ? rawEnd : dur, start, dur) : 0;
    const trimmed = Boolean(dur > 0 && (start > 0.05 || end < dur - 0.05));
    const startPct = dur > 0 ? clamp((start / dur) * 100, 0, 100) : 0;
    const endPct = dur > 0 ? clamp((end / dur) * 100, 0, 100) : 100;
    return {dur, start, end, trimmed, startPct, endPct, clipLen: Math.max(0, end - start)};
  }

  function updateLiveProgressBar() {
    const st = getActiveState();
    const fill = elView.querySelector('[data-mr="prog-fill"]');
    const curEl = elView.querySelector('[data-mr="prog-cur"]');
    const durEl = elView.querySelector('[data-mr="prog-dur"]');
    const trimPlayhead = elView.querySelector('[data-mr="trim-playhead"]');
    const cur = Number(st.currentTime) || 0;
    const dur = Number(st.duration) || 0;
    const pct = dur > 0 ? clamp((cur / dur) * 100, 0, 100) : 0;
    if (fill) fill.style.width = pct.toFixed(1) + '%';
    if (curEl) curEl.textContent = formatSongTime(cur);
    if (durEl) durEl.textContent = formatSongTime(dur);
    if (trimPlayhead) {
      trimPlayhead.style.left = pct.toFixed(2) + '%';
      trimPlayhead.hidden = dur <= 0;
    }
  }

  function updateLiveTrimDom(start, end, dur) {
    const norm = normalizeTrim(start, end, dur);
    const startPct = dur > 0 ? clamp((norm.start / dur) * 100, 0, 100) : 0;
    const endPct = dur > 0 ? clamp((norm.end / dur) * 100, 0, 100) : 100;
    const box = elView.querySelector('[data-mr="trim-box"]');
    const fill = elView.querySelector('[data-mr="trim-fill"]');
    const hStart = elView.querySelector('[data-mr-trim="start"]');
    const hEnd = elView.querySelector('[data-mr-trim="end"]');
    const progTrim = elView.querySelector('[data-mr="prog-trim"]');
    const sum = elView.querySelector('[data-mr="trim-summary"]');
    const tStart = elView.querySelector('[data-mr="trim-start-time"]');
    const tEnd = elView.querySelector('[data-mr="trim-end-time"]');
    const resetBtn = elView.querySelector('[data-mr="trim-reset"]');
    if (box) box.classList.toggle('is-trimmed', norm.trimmed);
    if (fill) {
      fill.style.left = startPct.toFixed(2) + '%';
      fill.style.width = Math.max(0, endPct - startPct).toFixed(2) + '%';
    }
    if (progTrim) {
      progTrim.style.left = startPct.toFixed(2) + '%';
      progTrim.style.width = Math.max(0, endPct - startPct).toFixed(2) + '%';
    }
    if (hStart) hStart.style.left = startPct.toFixed(2) + '%';
    if (hEnd) hEnd.style.left = endPct.toFixed(2) + '%';
    if (sum) {
      const clipLen = Math.max(0, norm.end - norm.start);
      sum.textContent = `${formatSongTime(norm.start)} — ${formatSongTime(norm.end)}（共 ${formatSongTime(clipLen)}）`;
    }
    if (tStart) tStart.textContent = formatSongTime(norm.start);
    if (tEnd) tEnd.textContent = formatSongTime(norm.end);
    if (resetBtn) resetBtn.disabled = !norm.trimmed;
  }

  function renderTrimBarHtml(st) {
    const m = getTrimMetrics(st);
    const disabledAttr = m.dur <= 0 ? 'disabled' : '';
    const pct = m.dur > 0 ? clamp((Number(st.currentTime) / m.dur) * 100, 0, 100) : 0;
    return `
      <div class="mr-trim-box ${m.trimmed ? 'is-trimmed' : ''}" data-mr="trim-box">
        <div class="mr-trim-head">
          <span class="mr-trim-title">✂ 播放区间（拖动滑块控制开始 / 结束）</span>
          <span class="mr-trim-summary" data-mr="trim-summary">${m.dur > 0 ? `${formatSongTime(m.start)} — ${formatSongTime(m.end)}（共 ${formatSongTime(m.clipLen)}）` : '播放歌曲后自动获取总时长'}</span>
          <button type="button" class="mr-trim-reset" data-mr="trim-reset" ${m.trimmed ? '' : 'disabled'}>恢复全曲</button>
        </div>
        <div class="mr-trim-track" data-mr-trim-track aria-label="歌曲开始与结束区间进度条">
          <div class="mr-trim-rail"></div>
          <div class="mr-trim-fill" data-mr="trim-fill" style="left:${m.startPct.toFixed(2)}%;width:${Math.max(0, m.endPct - m.startPct).toFixed(2)}%"></div>
          <div class="mr-trim-playhead" data-mr="trim-playhead" style="left:${pct.toFixed(2)}%" ${m.dur <= 0 ? 'hidden' : ''}></div>
          <button type="button" class="mr-trim-handle is-start" data-mr-trim="start" role="slider" aria-label="开始时间" style="left:${m.startPct.toFixed(2)}%" ${disabledAttr}></button>
          <button type="button" class="mr-trim-handle is-end" data-mr-trim="end" role="slider" aria-label="结束时间" style="left:${m.endPct.toFixed(2)}%" ${disabledAttr}></button>
        </div>
        <div class="mr-trim-controls">
          <div class="mr-trim-edge is-start">
            <span class="mr-trim-edge-label">开始</span>
            <span class="mr-trim-edge-time" data-mr="trim-start-time">${formatSongTime(m.start)}</span>
            <span class="mr-trim-step-group">
              <button type="button" class="mr-trim-step" data-mr-trim-nudge="start:-1" ${disabledAttr}>−1s</button>
              <button type="button" class="mr-trim-step" data-mr-trim-nudge="start:1" ${disabledAttr}>+1s</button>
              <button type="button" class="mr-trim-step" data-mr-trim-here="start" title="以当前播放位置作为开始" ${disabledAttr}>设当前</button>
            </span>
          </div>
          <div class="mr-trim-edge is-end">
            <span class="mr-trim-edge-label">结束</span>
            <span class="mr-trim-edge-time" data-mr="trim-end-time">${formatSongTime(m.end)}</span>
            <span class="mr-trim-step-group">
              <button type="button" class="mr-trim-step" data-mr-trim-nudge="end:-1" ${disabledAttr}>−1s</button>
              <button type="button" class="mr-trim-step" data-mr-trim-nudge="end:1" ${disabledAttr}>+1s</button>
              <button type="button" class="mr-trim-step" data-mr-trim-here="end" title="以当前播放位置作为结束" ${disabledAttr}>设当前</button>
            </span>
          </div>
        </div>
      </div>
    `;
  }

  function commitTrimRange(nextStart, nextEnd, previewEdge = '', reset = false) {
    const st = getActiveState();
    const dur = Number(st.duration) || 0;
    if (dur <= 0) return;
    const norm = reset ? normalizeTrim(0, dur, dur) : normalizeTrim(nextStart, nextEnd, dur);
    if (role === 'player') {
      executePlayerControl({
        type: 'SET_TRIM',
        start: norm.start,
        end: norm.end,
        reset,
        previewEdge
      }, false);
    } else {
      remoteState.trimStart = norm.start;
      remoteState.trimEnd = norm.end;
      remoteState.trimmed = norm.trimmed;
      if (remoteState.currentTime < norm.start || remoteState.currentTime >= norm.end) {
        remoteState.currentTime = norm.start;
      }
      if (!channel && normalizeRoomCode(remoteRoom)) connectChannel(remoteRoom);
      channel?.sendControl('SET_TRIM', {
        start: norm.start,
        end: norm.end,
        reset,
        previewEdge
      });
      renderView();
    }
  }

  let detachMrReorder = null;

  function bindPlayerListReorder() {
    detachMrReorder?.();
    detachMrReorder = null;
    const listEl = elView.querySelector('.mr-track-list');
    if (!listEl || playerState.tracks.length < 2) return;
    detachMrReorder = attachLongPressReorder(listEl, {
      itemSelector: '.mr-track-item',
      getId: el => el.dataset.mrTrackId || '',
      async onReorder(ids) {
        const curId = playerState.tracks[playerState.currentIndex]?.id || '';
        const byId = new Map(playerState.tracks.map(t => [t.id, t]));
        const nextTracks = ids.map(id => byId.get(id)).filter(Boolean);
        for (const t of playerState.tracks) {
          if (!nextTracks.includes(t)) nextTracks.push(t);
        }
        playerState.tracks = nextTracks;
        if (curId) {
          const idx = playerState.tracks.findIndex(t => t.id === curId);
          if (idx >= 0) playerState.currentIndex = idx;
        }
        uploadNotice = '☁ 已保存新的歌单排序并同步给遥控器！';
        broadcastPlayerState();
        renderView();
        const cloudIds = playerState.tracks.filter(t => !t.localOnly).map(t => t.id);
        if (cloudIds.length) await reorderSongs(cloudIds);
      }
    });
  }

  function renderPlayerView() {
    const cur = playerState.tracks[playerState.currentIndex] || null;
    const pairUrl = buildPairingUrl(playerState.roomCode);
    let qrSvg = '';
    try { qrSvg = renderQrSvg(pairUrl); } catch { qrSvg = '<div class="mr-empty">QR 生成失败</div>'; }
    const pct = playerState.duration > 0 ? clamp((playerState.currentTime / playerState.duration) * 100, 0, 100) : 0;
    const tm = getTrimMetrics(playerState);

    const listHtml = playerState.tracks.length
      ? playerState.tracks.map((t, idx) => `
          <button type="button" class="mr-track-item" data-mr-track="${idx}" data-mr-track-id="${escapeHtml(t.id)}" aria-current="${idx === playerState.currentIndex ? 'true' : 'false'}">
            <span class="mr-track-name">${idx === playerState.currentIndex && playerState.playing ? '▶ ' : ''}${t.cloud ? '☁ ' : '♪ '}${escapeHtml(t.name)}</span>
            <span class="mr-track-dur">${t.duration > 0 ? formatSongTime(t.duration) : '本地'}</span>
          </button>
        `).join('')
      : '<div class="mr-empty">歌单为空：点击上方「选择 / 上传本地音乐」支持一次选取多首 MP3 / WAV / OGG。</div>';

    elView.innerHTML = `
      <div class="mr-unlock-bar ${playerState.unlocked ? 'is-unlocked' : ''}">
        <div class="mr-unlock-text">
          <strong>${playerState.unlocked ? '✅ 播放机音频已解锁（待命响应手机遥控）' : '🔊 首次使用请先点击一次「启动播放机 / 解锁音频」'}</strong>
          <small>${lastCommandHint || '解除浏览器 Autoplay 限制后，手机点击 PLAY / RESTART 即可稳定出声。'}</small>
        </div>
        <button type="button" class="mr-unlock-btn" data-mr="unlock">${playerState.unlocked ? '音频已就绪 ✓' : '启动播放机 / 解锁音频'}</button>
      </div>

      <div class="mr-player-grid">
        <div class="mr-card">
          <div class="mr-card-head">
            <h3>📡 手机扫码配对</h3>
            <button type="button" class="mr-mini-btn" data-mr="regen-room">换房间码</button>
          </div>
          <div class="mr-pair-row">
            <div class="mr-qr-box">${qrSvg}</div>
            <div class="mr-room-meta">
              <span class="mr-room-label">4 位房间码（手机端输入或扫码直连）</span>
              <div class="mr-room-code">${playerState.roomCode}</div>
              <div class="mr-room-actions">
                <button type="button" class="mr-mini-btn" data-mr="copy-url">复制配对网址</button>
                <button type="button" class="mr-mini-btn" data-mr="push-sync">同步给手机</button>
              </div>
            </div>
          </div>
          <div class="mr-pair-url">${escapeHtml(pairUrl)}</div>

          <div class="mr-now-box">
            <div class="mr-now-title">${cur ? escapeHtml(cur.name) : '尚未选择曲目'}</div>
            <div class="mr-badges">
              <span class="mr-badge ${playerState.playing ? 'is-playing' : ''}">${playerState.playing ? '▶ 播放中' : '⏸ 已暂停'}</span>
              <span class="mr-badge ${playerState.loop ? 'is-loop' : ''}">${playerState.loop ? '🔂 单曲重复开' : '➡ 顺序播放'}</span>
              ${tm.trimmed ? `<span class="mr-badge is-loop">✂ ${formatSongTime(tm.start)}–${formatSongTime(tm.end)}</span>` : ''}
            </div>
            <div class="mr-progress-row">
              <span data-mr="prog-cur">${formatSongTime(playerState.currentTime)}</span>
              <div class="mr-progress-bar" data-mr="prog-bar">
                <div class="mr-progress-trim" data-mr="prog-trim" style="left:${tm.startPct.toFixed(2)}%;width:${Math.max(0, tm.endPct - tm.startPct).toFixed(2)}%"></div>
                <div class="mr-progress-fill" data-mr="prog-fill" style="width:${pct.toFixed(1)}%"></div>
              </div>
              <span data-mr="prog-dur">${formatSongTime(playerState.duration)}</span>
            </div>
            ${renderTrimBarHtml(playerState)}
            <div class="mr-deck-controls">
              <button type="button" class="mr-deck-btn" data-mr-act="PREV_TRACK" title="上一首">⏮</button>
              <button type="button" class="mr-deck-btn primary" data-mr-act="${playerState.playing ? 'PAUSE' : 'PLAY'}">${playerState.playing ? '⏸ 暂停' : '▶ 播放'}</button>
              <button type="button" class="mr-deck-btn" data-mr-act="RESTART" title="从起点重新开始">↺ 重播</button>
              <button type="button" class="mr-deck-btn ${playerState.loop ? 'active' : ''}" data-mr-act="TOGGLE_LOOP" title="单曲重复">🔂 ${playerState.loop ? '重复开' : '重复'}</button>
              <button type="button" class="mr-deck-btn" data-mr-act="NEXT_TRACK" title="下一首">⏭</button>
            </div>
            <label class="mr-vol-row">
              <span>🔊 音量</span>
              <input type="range" min="0" max="1" step="0.02" value="${playerState.volume.toFixed(2)}" data-mr="vol">
              <span>${Math.round(playerState.volume * 100)}%</span>
            </label>
          </div>
        </div>

        <div class="mr-card">
          <div class="mr-card-head">
            <h3>🎵 播放歌单（${playerState.tracks.length} 首 · 长按拖动排序）</h3>
          </div>
          <div class="mr-upload-row">
            <label class="mr-upload-label">
              <span>＋ 上传 / 选取多首本地音乐</span>
              <input type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac" multiple hidden data-mr="file-input">
            </label>
            <span class="mr-upload-status">${escapeHtml(uploadNotice || '已复用现有云端/本地歌库，长按歌曲可拖动换排序')}</span>
          </div>
          <div class="mr-track-list">${listHtml}</div>
        </div>
      </div>
    `;
    bindPlayerListReorder();
  }

  function renderRemoteView() {
    const pct = remoteState.duration > 0 ? clamp((remoteState.currentTime / remoteState.duration) * 100, 0, 100) : 0;
    const tm = getTrimMetrics(remoteState);
    const listHtml = remoteState.tracks.length
      ? remoteState.tracks.map(t => `
          <button type="button" class="mr-track-item" data-mr-remote-track="${t.index}" aria-current="${t.index === remoteState.currentIndex ? 'true' : 'false'}">
            <span class="mr-track-name">${t.index === remoteState.currentIndex && remoteState.playing ? '▶ ' : '♪ '}${escapeHtml(t.name)}</span>
            <span class="mr-track-dur">${t.duration > 0 ? formatSongTime(t.duration) : ''}</span>
          </button>
        `).join('')
      : `<div class="mr-empty">${remoteState.connectedToPlayer ? 'Windows 播放机尚未添加歌曲' : '输入 Windows 端显示的 4 位房间码并连接，将自动同步歌单。'}</div>`;

    const unlockWarn = remoteState.connectedToPlayer && !remoteState.unlocked
      ? '<div class="mr-alert">提示：Windows 播放机端尚未解锁音频，若点击播放无声，请先在 PC 端点击一次「启动播放机 / 解锁音频」。</div>'
      : '';

    elView.innerHTML = `
      <div class="mr-remote-wrap">
        <div class="mr-card">
          <div class="mr-join-bar">
            <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" class="mr-room-input" placeholder="4位码" value="${escapeHtml(remoteRoom)}" data-mr="room-input" aria-label="4 位房间码">
            <button type="button" class="mr-join-btn" data-mr="join-room">连接房间</button>
          </div>
          ${unlockWarn}
          <div class="mr-now-box">
            <div class="mr-now-title">${escapeHtml(remoteState.currentTrackName || (remoteState.connectedToPlayer ? '已连线 · 请选择曲目' : '等待与播放机同步…'))}</div>
            <div class="mr-badges">
              <span class="mr-badge ${remoteState.playing ? 'is-playing' : ''}">${remoteState.playing ? '▶ 播放中' : '⏸ 已暂停'}</span>
              <span class="mr-badge ${remoteState.loop ? 'is-loop' : ''}">${remoteState.loop ? '🔂 单曲重复：开' : '➡ 单曲重复：关'}</span>
              ${tm.trimmed ? `<span class="mr-badge is-loop">✂ ${formatSongTime(tm.start)}–${formatSongTime(tm.end)}</span>` : ''}
            </div>
            <div class="mr-progress-row">
              <span data-mr="prog-cur">${formatSongTime(remoteState.currentTime)}</span>
              <div class="mr-progress-bar" data-mr="prog-bar">
                <div class="mr-progress-trim" data-mr="prog-trim" style="left:${tm.startPct.toFixed(2)}%;width:${Math.max(0, tm.endPct - tm.startPct).toFixed(2)}%"></div>
                <div class="mr-progress-fill" data-mr="prog-fill" style="width:${pct.toFixed(1)}%"></div>
              </div>
              <span data-mr="prog-dur">${formatSongTime(remoteState.duration)}</span>
            </div>
            ${renderTrimBarHtml(remoteState)}
          </div>

          <!-- Blind-tap Oversized Core Controls -->
          <button type="button" class="mr-blind-play" data-mr-remote-cmd="${remoteState.playing ? 'PAUSE' : 'PLAY'}" data-playing="${remoteState.playing ? 'true' : 'false'}">
            ${remoteState.playing ? '⏸ 暂停播放' : '▶ 立即播放'}
          </button>

          <div class="mr-blind-pair">
            <button type="button" class="mr-blind-btn" data-mr-remote-cmd="RESTART">
              <span>↺ 重新开始</span>
              <small>从 ${formatSongTime(tm.trimmed ? tm.start : 0)} 立即重播</small>
            </button>
            <button type="button" class="mr-blind-btn" data-mr-remote-cmd="TOGGLE_LOOP" aria-pressed="${remoteState.loop ? 'true' : 'false'}">
              <span>🔂 单曲重复</span>
              <small>${remoteState.loop ? '已开启 (Loop ON)' : '已关闭 (Loop OFF)'}</small>
            </button>
          </div>

          <div class="mr-blind-nav">
            <button type="button" class="mr-blind-sub" data-mr-remote-cmd="PREV_TRACK">⏮ 上一首</button>
            <button type="button" class="mr-blind-sub" data-mr-remote-cmd="NEXT_TRACK">⏭ 下一首</button>
            <button type="button" class="mr-blind-sub" data-mr-remote-cmd="REQUEST_SYNC" title="重新同步状态">↻ 同步</button>
          </div>

          <label class="mr-vol-row">
            <span>🔊 PC 音量</span>
            <input type="range" min="0" max="1" step="0.02" value="${remoteState.volume.toFixed(2)}" data-mr="remote-vol">
            <span>${Math.round(remoteState.volume * 100)}%</span>
          </label>
        </div>

        <div class="mr-card">
          <div class="mr-card-head">
            <h3>📋 同步歌单（点击切歌）</h3>
          </div>
          <div class="mr-track-list">${listHtml}</div>
        </div>
      </div>
    `;
  }

  function renderView() {
    if (destroyed) return;
    roleBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mrRole === role)));
    if (role === 'player') renderPlayerView();
    else renderRemoteView();
    updateConnectionUI();
  }

  function applyTrimPointerX(trackEl, clientX) {
    if (!trimDrag) return;
    const rect = trackEl.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const sec = Math.round(ratio * trimDrag.dur * 10) / 10;
    const minGap = Math.min(trimDrag.dur, trimDrag.dur >= 2 ? 1 : 0.5);
    if (trimDrag.which === 'start') {
      trimDrag.start = clamp(Math.min(sec, trimDrag.end - minGap), 0, trimDrag.dur);
    } else {
      trimDrag.end = clamp(Math.max(sec, trimDrag.start + minGap), 0, trimDrag.dur);
    }
    updateLiveTrimDom(trimDrag.start, trimDrag.end, trimDrag.dur);
  }

  function onPointerDown(e) {
    const trackEl = e.target.closest('[data-mr-trim-track]');
    if (!trackEl) return;
    const st = getActiveState();
    const m = getTrimMetrics(st);
    if (m.dur <= 0) return;
    e.preventDefault();
    const handleBtn = e.target.closest('[data-mr-trim]');
    let which = handleBtn?.dataset?.mrTrim || '';
    if (!which) {
      const rect = trackEl.getBoundingClientRect();
      const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const sec = ratio * m.dur;
      which = Math.abs(sec - m.start) <= Math.abs(sec - m.end) ? 'start' : 'end';
    }
    trimDrag = {which, start: m.start, end: m.end, dur: m.dur, trackEl, pointerId: e.pointerId};
    const activeHandle = trackEl.querySelector(`[data-mr-trim="${which}"]`);
    if (activeHandle) activeHandle.classList.add('is-dragging');
    try { trackEl.setPointerCapture(e.pointerId); } catch {}
    applyTrimPointerX(trackEl, e.clientX);
  }

  function onPointerMove(e) {
    if (!trimDrag || e.pointerId !== trimDrag.pointerId) return;
    e.preventDefault();
    applyTrimPointerX(trimDrag.trackEl, e.clientX);
  }

  function onPointerUp(e) {
    if (!trimDrag || e.pointerId !== trimDrag.pointerId) return;
    const finished = trimDrag;
    trimDrag = null;
    try { finished.trackEl.releasePointerCapture(e.pointerId); } catch {}
    finished.trackEl.querySelectorAll('.is-dragging').forEach(el => el.classList.remove('is-dragging'));
    commitTrimRange(finished.start, finished.end, finished.which, false);
  }

  function onClick(e) {
    const back = e.target.closest('[data-mr="back"]');
    if (back) { onExit?.(); return; }

    const roleBtn = e.target.closest('[data-mr-role]');
    if (roleBtn) {
      switchRole(roleBtn.dataset.mrRole);
      return;
    }

    if (e.target.closest('[data-mr="unlock"]')) {
      unlockPlayerAudio();
      return;
    }

    if (e.target.closest('[data-mr="regen-room"]')) {
      playerState.roomCode = generateRoomCode();
      saveRoomCode(playerState.roomCode);
      connectChannel(playerState.roomCode);
      renderView();
      return;
    }

    if (e.target.closest('[data-mr="copy-url"]')) {
      const url = buildPairingUrl(playerState.roomCode);
      navigator.clipboard?.writeText?.(url).then(() => {
        lastCommandHint = '已复制配对网址，发给手机直接打开即可遥控！';
        renderView();
      }).catch(() => {});
      return;
    }

    if (e.target.closest('[data-mr="push-sync"]')) {
      broadcastPlayerState();
      lastCommandHint = '已主动推送歌单与播放状态到手机端。';
      renderView();
      return;
    }

    if (e.target.closest('[data-mr="trim-reset"]')) {
      const st = getActiveState();
      commitTrimRange(0, Number(st.duration) || 0, 'start', true);
      return;
    }

    const nudgeBtn = e.target.closest('[data-mr-trim-nudge]');
    if (nudgeBtn) {
      const [which, deltaStr] = String(nudgeBtn.dataset.mrTrimNudge || '').split(':');
      const delta = Number(deltaStr) || 0;
      const st = getActiveState();
      const m = getTrimMetrics(st);
      if (m.dur > 0) {
        const minGap = Math.min(m.dur, m.dur >= 2 ? 1 : 0.5);
        const nextStart = which === 'start' ? clamp(Math.min(m.start + delta, m.end - minGap), 0, m.dur) : m.start;
        const nextEnd = which === 'end' ? clamp(Math.max(m.end + delta, m.start + minGap), 0, m.dur) : m.end;
        commitTrimRange(nextStart, nextEnd, which, false);
      }
      return;
    }

    const hereBtn = e.target.closest('[data-mr-trim-here]');
    if (hereBtn) {
      const which = hereBtn.dataset.mrTrimHere;
      const st = getActiveState();
      const m = getTrimMetrics(st);
      if (m.dur > 0) {
        const curSec = clamp(Number(st.currentTime) || 0, 0, m.dur);
        const minGap = Math.min(m.dur, m.dur >= 2 ? 1 : 0.5);
        const nextStart = which === 'start' ? clamp(Math.min(curSec, m.end - minGap), 0, m.dur) : m.start;
        const nextEnd = which === 'end' ? clamp(Math.max(curSec, m.start + minGap), 0, m.dur) : m.end;
        commitTrimRange(nextStart, nextEnd, which, false);
      }
      return;
    }

    const deckAct = e.target.closest('[data-mr-act]');
    if (deckAct) {
      executePlayerControl({type: deckAct.dataset.mrAct}, false);
      return;
    }

    const trackBtn = e.target.closest('[data-mr-track]');
    if (trackBtn) {
      executePlayerControl({type: 'SELECT_TRACK', index: Number(trackBtn.dataset.mrTrack), autoPlay: true}, false);
      return;
    }

    const progBar = e.target.closest('[data-mr="prog-bar"]');
    if (progBar) {
      const st = getActiveState();
      const dur = Number(st.duration) || 0;
      if (dur > 0) {
        const r = progBar.getBoundingClientRect();
        const frac = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
        const targetTime = frac * dur;
        if (role === 'player') {
          executePlayerControl({type: 'SEEK', time: targetTime}, false);
        } else {
          const m = getTrimMetrics(remoteState);
          remoteState.currentTime = clamp(targetTime, m.trimmed ? m.start : 0, m.trimmed ? m.end : dur);
          channel?.sendControl('SEEK', {time: remoteState.currentTime});
          updateLiveProgressBar();
        }
      }
      return;
    }

    if (e.target.closest('[data-mr="join-room"]')) {
      const input = elView.querySelector('[data-mr="room-input"]');
      const code = normalizeRoomCode(input?.value || '');
      if (!code) {
        connInfo = {status: 'error', detail: '请输入 4 位数字房间码', configured: resolveSupabaseConfig().configured};
        updateConnectionUI();
        return;
      }
      remoteRoom = code;
      remoteState.connectedToPlayer = false;
      connectChannel(remoteRoom);
      renderView();
      return;
    }

    const remoteCmd = e.target.closest('[data-mr-remote-cmd]');
    if (remoteCmd) {
      const type = remoteCmd.dataset.mrRemoteCmd;
      if (!channel && normalizeRoomCode(remoteRoom)) connectChannel(remoteRoom);
      channel?.sendControl(type);
      // Optimistic tactile feedback on Remote UI while waiting for Player's state_sync confirmation
      if (type === 'PLAY') remoteState.playing = true;
      else if (type === 'PAUSE') remoteState.playing = false;
      else if (type === 'RESTART') {
        remoteState.playing = true;
        remoteState.currentTime = remoteState.trimmed ? remoteState.trimStart : 0;
      } else if (type === 'TOGGLE_LOOP') remoteState.loop = !remoteState.loop;
      renderView();
      return;
    }

    const remoteTrack = e.target.closest('[data-mr-remote-track]');
    if (remoteTrack) {
      const idx = Number(remoteTrack.dataset.mrRemoteTrack);
      channel?.sendControl('SELECT_TRACK', {index: idx, autoPlay: true});
      remoteState.currentIndex = idx;
      remoteState.playing = true;
      if (remoteState.tracks[idx]) remoteState.currentTrackName = remoteState.tracks[idx].name;
      renderView();
    }
  }

  function onChange(e) {
    if (e.target.matches('[data-mr="file-input"]')) {
      handleFileUpload(e.target.files);
      e.target.value = '';
    }
  }

  function onInput(e) {
    if (e.target.matches('[data-mr="vol"]')) {
      executePlayerControl({type: 'SET_VOLUME', volume: Number(e.target.value)}, false);
    } else if (e.target.matches('[data-mr="remote-vol"]')) {
      const vol = clamp(Number(e.target.value), 0, 1);
      remoteState.volume = vol;
      channel?.sendControl('SET_VOLUME', {volume: vol});
      const label = e.target.parentElement?.querySelector('span:last-child');
      if (label) label.textContent = `${Math.round(vol * 100)}%`;
    }
  }

  container.addEventListener('click', onClick);
  container.addEventListener('change', onChange);
  container.addEventListener('input', onInput);
  container.addEventListener('pointerdown', onPointerDown);
  container.addEventListener('pointermove', onPointerMove);
  container.addEventListener('pointerup', onPointerUp);
  container.addEventListener('pointercancel', onPointerUp);

  unsubLibrary = onLibraryChange(() => {
    if (role === 'player' && !destroyed) refreshSongs();
  });

  // High-precision end-boundary watcher while trimmed playback is active (10 Hz)
  boundaryTimer = setInterval(() => {
    if (!destroyed) enforceTrimBoundary();
  }, 100);

  // Periodic lightweight progress broadcast (1 Hz while playing)
  progressTimer = setInterval(() => {
    if (destroyed) return;
    if (role === 'player' && playerState.playing) {
      broadcastPlayerState();
    } else if (role === 'remote' && remoteState.connectedToPlayer && remoteState.playing && Date.now() - lastRemoteSyncAt > 1200) {
      const limit = remoteState.trimmed && remoteState.trimEnd > remoteState.trimStart
        ? remoteState.trimEnd
        : (remoteState.duration || 9999);
      remoteState.currentTime = Math.min(limit, remoteState.currentTime + 1);
      updateLiveProgressBar();
    }
  }, 1000);

  // Initial boot
  if (role === 'remote') {
    connectChannel(remoteRoom);
    renderView();
  } else {
    saveRoomCode(playerState.roomCode);
    connectChannel(playerState.roomCode);
    renderView();
    refreshSongs();
  }

  return {
    getState: () => (role === 'player' ? serializeSyncState(playerState) : {...remoteState, roomCode: remoteRoom}),
    unmount() {
      destroyed = true;
      trimDrag = null;
      clearInterval(progressTimer);
      clearInterval(boundaryTimer);
      progressTimer = 0;
      boundaryTimer = 0;
      unsubLibrary?.();
      unsubLibrary = null;
      detachMrReorder?.();
      detachMrReorder = null;
      channel?.close();
      channel = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      revokeActiveBlob();
      for (const t of localUploadedTracks) {
        if (t.localBlobUrl) {
          try { URL.revokeObjectURL(t.localBlobUrl); } catch {}
        }
      }
      container.removeEventListener('click', onClick);
      container.removeEventListener('change', onChange);
      container.removeEventListener('input', onInput);
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', onPointerUp);
      container.removeEventListener('pointercancel', onPointerUp);
      container.innerHTML = '';
    }
  };
}

// Lifecycle export matching Motion Arcade game contract
export const musicRemoteGame = {
  id: 'musicremote',
  name: '音乐遥控',
  start() {},
  update() {},
  draw() {},
  stop() {}
};
