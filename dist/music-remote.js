// Music Remote (双端音乐遥控播放机):
// Windows Chrome acts as the Audio Player (local multi-file upload + shared song-library.js + 4-digit Room & QR Code),
// Mobile Browser acts as the Dark-Mode Blind-Tap Remote Controller via Supabase Realtime Broadcast (`music-remote-${roomCode}`).
import {
  listSongs,
  addSongFile,
  getSongStreamUrl,
  formatSongTime,
  onLibraryChange
} from './song-library.js?v=8';
import {renderQrSvg} from './qr-svg.js?v=1';
import {createMusicRemoteChannel, resolveSupabaseConfig} from './music-remote-realtime.js?v=1';
import {enablePlaybackAudioSession} from './sound.js?v=16';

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
    unlocked: false,
    updatedAt: Date.now()
  };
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
  } else if (type === 'PAUSE') {
    state.playing = false;
    effect = 'pause';
  } else if (type === 'PLAY') {
    if (count > 0) {
      if (state.currentIndex < 0 || state.currentIndex >= count) state.currentIndex = 0;
      state.playing = true;
      effect = 'play';
    }
  } else if (type === 'RESTART') {
    if (count > 0) {
      if (state.currentIndex < 0 || state.currentIndex >= count) state.currentIndex = 0;
      state.currentTime = 0;
      state.playing = true;
      effect = 'restart';
    }
  } else if (type === 'SELECT_TRACK') {
    const idx = Number(cmd.index);
    if (Number.isInteger(idx) && idx >= 0 && idx < count) {
      state.currentIndex = idx;
      state.currentTime = 0;
      state.playing = cmd.autoPlay !== false;
      effect = 'select';
    }
  } else if (type === 'NEXT_TRACK') {
    if (count > 0) {
      state.currentIndex = (state.currentIndex + 1 + count) % count;
      state.currentTime = 0;
      state.playing = true;
      effect = 'select';
    }
  } else if (type === 'PREV_TRACK') {
    if (count > 0) {
      state.currentIndex = state.currentIndex <= 0 ? count - 1 : state.currentIndex - 1;
      state.currentTime = 0;
      state.playing = true;
      effect = 'select';
    }
  }
  state.updatedAt = Date.now();
  return {state, effect};
}

export function serializeSyncState(state) {
  const cur = state.tracks[state.currentIndex] || null;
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
    duration: Number.isFinite(state.duration) ? state.duration : (Number(cur?.duration) || 0),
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
  let loadedTrackId = '';
  let activeBlobUrl = '';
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
    tracks: []
  };
  let connInfo = {status: 'connecting', detail: '等待连接…', configured: resolveSupabaseConfig().configured};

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

  function broadcastPlayerState() {
    if (role !== 'player' || !channel) return;
    playerState.currentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : playerState.currentTime;
    playerState.duration = Number.isFinite(audio.duration) ? audio.duration : playerState.duration;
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
    audio.loop = playerState.loop;
    audio.volume = playerState.volume;
    if (forceRestart) {
      try { audio.currentTime = 0; } catch {}
      playerState.currentTime = 0;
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
        SET_VOLUME: `🔊 远程音量 ${Math.round(playerState.volume * 100)}%`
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
      audio.loop = playerState.loop;
      broadcastPlayerState();
      renderView();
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
    if (playerState.tracks[playerState.currentIndex] && !playerState.duration) {
      playerState.duration = Number(playerState.tracks[playerState.currentIndex].duration) || 0;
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
        remoteState = {
          connectedToPlayer: true,
          playing: Boolean(sync.playing),
          loop: Boolean(sync.loop),
          volume: Number.isFinite(Number(sync.volume)) ? clamp(Number(sync.volume), 0, 1) : remoteState.volume,
          unlocked: sync.unlocked !== false,
          currentIndex: Number.isInteger(sync.currentIndex) ? sync.currentIndex : -1,
          currentTrackName: sync.currentTrackName || '',
          currentTime: Number(sync.currentTime) || 0,
          duration: Number(sync.duration) || 0,
          tracks: Array.isArray(sync.tracks) ? sync.tracks : []
        };
        updateConnectionUI();
        renderView();
      }
    });
  }

  function switchRole(nextRole) {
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

  // Wire HTMLAudio lifecycle events
  audio.addEventListener('timeupdate', () => {
    playerState.currentTime = audio.currentTime || 0;
    if (Number.isFinite(audio.duration)) playerState.duration = audio.duration;
    if (role === 'player') updateLiveProgressBar();
  });
  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration)) playerState.duration = audio.duration;
    broadcastPlayerState();
    if (role === 'player') updateLiveProgressBar();
  });
  audio.addEventListener('play', () => {
    playerState.playing = true;
    playerState.unlocked = true;
    broadcastPlayerState();
    if (role === 'player') renderView();
  });
  audio.addEventListener('pause', () => {
    if (!audio.ended) {
      playerState.playing = false;
      broadcastPlayerState();
      if (role === 'player') renderView();
    }
  });
  audio.addEventListener('ended', () => {
    if (playerState.loop) return;
    if (playerState.tracks.length > 1) {
      executePlayerControl({type: 'NEXT_TRACK'}, false);
    } else {
      playerState.playing = false;
      broadcastPlayerState();
      renderView();
    }
  });

  function updateLiveProgressBar() {
    const fill = elView.querySelector('[data-mr="prog-fill"]');
    const curEl = elView.querySelector('[data-mr="prog-cur"]');
    const durEl = elView.querySelector('[data-mr="prog-dur"]');
    const cur = role === 'player' ? playerState.currentTime : remoteState.currentTime;
    const dur = role === 'player' ? playerState.duration : remoteState.duration;
    if (fill) fill.style.width = (dur > 0 ? clamp((cur / dur) * 100, 0, 100) : 0).toFixed(1) + '%';
    if (curEl) curEl.textContent = formatSongTime(cur);
    if (durEl) durEl.textContent = formatSongTime(dur);
  }

  function renderPlayerView() {
    const cur = playerState.tracks[playerState.currentIndex] || null;
    const pairUrl = buildPairingUrl(playerState.roomCode);
    let qrSvg = '';
    try { qrSvg = renderQrSvg(pairUrl); } catch { qrSvg = '<div class="mr-empty">QR 生成失败</div>'; }
    const pct = playerState.duration > 0 ? clamp((playerState.currentTime / playerState.duration) * 100, 0, 100) : 0;

    const listHtml = playerState.tracks.length
      ? playerState.tracks.map((t, idx) => `
          <button type="button" class="mr-track-item" data-mr-track="${idx}" aria-current="${idx === playerState.currentIndex ? 'true' : 'false'}">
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
            </div>
            <div class="mr-progress-row">
              <span data-mr="prog-cur">${formatSongTime(playerState.currentTime)}</span>
              <div class="mr-progress-bar" data-mr="prog-bar"><div class="mr-progress-fill" data-mr="prog-fill" style="width:${pct.toFixed(1)}%"></div></div>
              <span data-mr="prog-dur">${formatSongTime(playerState.duration)}</span>
            </div>
            <div class="mr-deck-controls">
              <button type="button" class="mr-deck-btn" data-mr-act="PREV_TRACK" title="上一首">⏮</button>
              <button type="button" class="mr-deck-btn primary" data-mr-act="${playerState.playing ? 'PAUSE' : 'PLAY'}">${playerState.playing ? '⏸ 暂停' : '▶ 播放'}</button>
              <button type="button" class="mr-deck-btn" data-mr-act="RESTART" title="重新开始">↺ 重播</button>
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
            <h3>🎵 播放歌单（${playerState.tracks.length} 首）</h3>
          </div>
          <div class="mr-upload-row">
            <label class="mr-upload-label">
              <span>＋ 上传 / 选取多首本地音乐</span>
              <input type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac" multiple hidden data-mr="file-input">
            </label>
            <span class="mr-upload-status">${escapeHtml(uploadNotice || '已复用现有云端/本地歌库，支持多选 MP3/WAV/OGG')}</span>
          </div>
          <div class="mr-track-list">${listHtml}</div>
        </div>
      </div>
    `;
  }

  function renderRemoteView() {
    const pct = remoteState.duration > 0 ? clamp((remoteState.currentTime / remoteState.duration) * 100, 0, 100) : 0;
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
            </div>
            <div class="mr-progress-row">
              <span data-mr="prog-cur">${formatSongTime(remoteState.currentTime)}</span>
              <div class="mr-progress-bar"><div class="mr-progress-fill" data-mr="prog-fill" style="width:${pct.toFixed(1)}%"></div></div>
              <span data-mr="prog-dur">${formatSongTime(remoteState.duration)}</span>
            </div>
          </div>

          <!-- Blind-tap Oversized Core Controls -->
          <button type="button" class="mr-blind-play" data-mr-remote-cmd="${remoteState.playing ? 'PAUSE' : 'PLAY'}" data-playing="${remoteState.playing ? 'true' : 'false'}">
            ${remoteState.playing ? '⏸ 暂停播放' : '▶ 立即播放'}
          </button>

          <div class="mr-blind-pair">
            <button type="button" class="mr-blind-btn" data-mr-remote-cmd="RESTART">
              <span>↺ 重新开始</span>
              <small>从 00:00 立即重播</small>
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
    if (progBar && role === 'player' && playerState.duration > 0) {
      const r = progBar.getBoundingClientRect();
      const frac = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
      try { audio.currentTime = frac * playerState.duration; } catch {}
      playerState.currentTime = audio.currentTime;
      broadcastPlayerState();
      updateLiveProgressBar();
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
      else if (type === 'RESTART') { remoteState.playing = true; remoteState.currentTime = 0; }
      else if (type === 'TOGGLE_LOOP') remoteState.loop = !remoteState.loop;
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

  unsubLibrary = onLibraryChange(() => {
    if (role === 'player' && !destroyed) refreshSongs();
  });

  // Periodic lightweight progress broadcast (1 Hz while playing)
  progressTimer = setInterval(() => {
    if (destroyed) return;
    if (role === 'player' && playerState.playing) {
      broadcastPlayerState();
    } else if (role === 'remote' && remoteState.connectedToPlayer && remoteState.playing && Date.now() - lastRemoteSyncAt > 1200) {
      remoteState.currentTime = Math.min(remoteState.duration || 9999, remoteState.currentTime + 1);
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
      clearInterval(progressTimer);
      progressTimer = 0;
      unsubLibrary?.();
      unsubLibrary = null;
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
