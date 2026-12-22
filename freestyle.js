import {panel} from './canvas-shapes.js';
import {
  listSongs, addSongFile, getSongPreviewUrl, getSongStreamUrl,
  getSelectedSongId, setSelectedSongId, onLibraryChange, formatSongTime,
  getSongTrim, onTrimChange
} from './song-library.js?v=8';
import {mountSongTrimmer} from './song-trimmer.js?v=8';
import {mountSongListUI} from './song-list-ui.js?v=8';
import {enablePlaybackAudioSession, getSharedAudioContext, onAudioContextReset, gameAudio} from './sound.js?v=16';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const colors = ['#d5f75a', '#74e4ff', '#ff92c8', '#ffd26a'];
const prefsKey = 'motion-party.freestyle.v1';

let settings = loadSettings();
let savedSongs = [];
let song = null;
let ready;
let songChange = 0;
let mediaLoading = false;
let editor = null;
let context;
let game = null;
let generation = 0;

function loadSettings() {
  try {
    const data = JSON.parse(localStorage.getItem(prefsKey));
    return {
      duration: [45, 60, 90].includes(Number(data?.duration)) ? Number(data.duration) : 60
    };
  } catch {
    return {duration: 60};
  }
}

function saveSettings() {
  try { localStorage.setItem(prefsKey, JSON.stringify(settings)); } catch {}
}

const formatTime = formatSongTime;

function describeSongTiming(record) {
  const trim = getSongTrim(record);
  if (trim.trimmed) {
    return `${formatTime(trim.start)}–${formatTime(trim.end)} (${formatTime(trim.end - trim.start)})`;
  }
  return formatTime(record.duration);
}

async function syncSongs() {
  savedSongs = await listSongs();
  const wantedId = getSelectedSongId('freestyle');
  if (wantedId) {
    const match = savedSongs.find(s => s.id === wantedId);
    if (match) {
      song = match;
    } else if (song?.id === wantedId) {
      song = null;
    }
  } else if (song && !savedSongs.some(s => s.id === song.id)) {
    // Keep unsaved in-memory song only if persistence failed; otherwise clear.
    if (song.persisted) song = null;
  }
  editor?.refreshSong();
}

export function refreshFreestyleSongs() {
  return syncSongs();
}

function restoreSong() {
  if (!ready) ready = syncSongs();
  return ready;
}

export function mountFreestyleEditor(container) {
  editor?.unmount();
  container.classList.add('dance-editor');
  container.innerHTML =
    '<section class="de-audio">' +
      '<div class="de-heading"><h3>自选热舞歌曲</h3><span class="de-song"></span></div>' +
      '<div class="de-source">' +
        '<label class="de-upload">上传到云端歌单<input type="file" multiple accept="audio/*,.mp3,.m4a,.wav,.ogg,.aac"></label>' +
        '<button class="de-default" type="button">用内置动感节拍</button>' +
      '</div>' +
      '<div class="de-saved-wrap" hidden><div class="de-saved-title">☁ 云端共享歌单（所有设备打开直接可用）</div><div class="de-saved"></div></div>' +
      '<audio class="de-preview" controls preload="none" hidden></audio>' +
      '<div class="de-trim-slot"></div>' +
      '<p class="de-notice" role="status"></p>' +
    '</section>' +
    '<div class="de-timing">' +
      '<label>无歌曲时长度<select class="fs-duration">' +
        '<option value="45">45 秒</option><option value="60">60 秒</option><option value="90">90 秒</option>' +
      '</select></label>' +
    '</div>' +
    '<p class="de-hint">没有固定舞姿！上传的歌曲会自动保存到云端，拖动进度条可设定开始与结束秒数并保存，下次打开自动从同一位置开跳。</p>';

  const $ = sel => container.querySelector(sel);
  const songLabel = $('.de-song'), defaultBtn = $('.de-default'), preview = $('.de-preview');
  const savedWrap = $('.de-saved-wrap'), savedList = $('.de-saved'), trimSlot = $('.de-trim-slot');
  const input = $('input[type=file]'), notice = $('.de-notice'), durSelect = $('.fs-duration');
  const listeners = [];
  let previewUrl = '', previewRevoke = false, previewSongId = '';
  function listen(el, type, fn) {
    el.addEventListener(type, fn);
    listeners.push(() => el.removeEventListener(type, fn));
  }
  function notify(msg) { notice.textContent = msg; }
  const trimmer = mountSongTrimmer(trimSlot, {
    preview,
    onNotify: notify,
    onSaved: () => refreshSong(false)
  });
  const songListUI = mountSongListUI(savedList, {
    onNotify: notify,
    onSelect(found) {
      song = found;
      setSelectedSongId('freestyle', found.id);
      refreshSong();
      notify('已选择「' + found.name + '」，可直接开始热舞！');
    },
    onRenamed(id, newName) {
      if (song?.id === id) song.name = newName;
      syncSongs();
    },
    onDeleted(id) {
      if (song?.id === id) {
        song = null;
        setSelectedSongId('freestyle', '');
      }
      syncSongs();
    }
  });
  function refreshSong(syncTrimmer = true) {
    songLabel.textContent = song ? song.name + ' · ' + describeSongTiming(song) : '内置动感节拍 · ' + settings.duration + ' 秒';
    defaultBtn.hidden = !song;
    durSelect.closest('.de-timing').hidden = Boolean(song);
    savedWrap.hidden = savedSongs.length === 0;
    songListUI.update(savedSongs, song?.id || '');
    const nextId = song?.id || '';
    if (nextId !== previewSongId) {
      preview.pause();
      if (previewUrl && previewRevoke) URL.revokeObjectURL(previewUrl);
      const nextPreview = getSongPreviewUrl(song);
      previewUrl = nextPreview.url;
      previewRevoke = nextPreview.revoke;
      previewSongId = nextId;
      if (previewUrl) preview.src = previewUrl;
      else preview.removeAttribute('src');
    }
    preview.hidden = !song;
    if (syncTrimmer) trimmer.setSong(song);
  }

  durSelect.value = String(settings.duration);
  listen(durSelect, 'change', () => {
    settings.duration = Number(durSelect.value) || 60;
    saveSettings();
    refreshSong();
  });

  listen(input, 'change', async () => {
    const files = Array.from(input.files || []);
    if (!files.length) return;
    const rev = ++songChange;
    mediaLoading = true;
    notify('正在上传到云端歌单…');
    try {
      let lastRecord = null, allCloud = true, lastErr = '';
      for (const file of files) {
        const {record, persisted, cloud, cloudError} = await addSongFile(file);
        if (rev !== songChange) return;
        record.persisted = persisted;
        lastRecord = record;
        if (!cloud) { allCloud = false; lastErr = cloudError; }
      }
      if (lastRecord) {
        song = lastRecord;
        if (lastRecord.persisted) setSelectedSongId('freestyle', lastRecord.id);
        await syncSongs();
        notify(allCloud
          ? `☁ 已上传「${lastRecord.name}」到云端歌单，所有游戏和设备打开均可直接点选！`
          : `已保存在本机（云端同步未完成：${lastErr || '请检查网络'}）。`);
      }
    } catch (err) {
      if (rev === songChange) notify(err.message || '无法读取这首歌曲。');
    } finally {
      if (rev === songChange) mediaLoading = false;
      input.value = '';
    }
  });

  listen(defaultBtn, 'click', () => {
    songChange++;
    mediaLoading = false;
    song = null;
    setSelectedSongId('freestyle', '');
    refreshSong();
    notify('已切换到内置动感节拍（已保存的歌单仍会保留）。');
  });

  const unsub = onLibraryChange(() => { syncSongs(); });
  const unsubTrim = onTrimChange(() => { refreshSong(false); });
  listeners.push(unsub, unsubTrim);

  editor = {
    container,
    refreshSong,
    stopPreview() { preview.pause(); },
    unmount() {
      preview.pause();
      if (previewUrl && previewRevoke) URL.revokeObjectURL(previewUrl);
      trimmer.unmount();
      songListUI.unmount();
      listeners.forEach(off => off());
      editor = null;
    }
  };
  refreshSong();
  syncSongs();
}

let songAudio = null;
let songAudioUrl = '';
let songAudioRevoke = false;
let songAudioBlessed = false;

function ensureSongAudio() {
  if (typeof document === 'undefined') return null;
  if (!songAudio) {
    const el = document.createElement('audio');
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    // Allow AirPlay Screen Mirroring to carry song audio cleanly to the TV.
    el.setAttribute('x-webkit-airplay', 'allow');
    el.setAttribute('aria-hidden', 'true');
    el.preload = 'auto';
    el.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    el.addEventListener('pause', () => {
      // iOS briefly pauses <audio> during AirPlay Screen Mirroring route handshakes;
      // resume automatically if a round is still actively playing.
      if (game && !game.paused && !game.finished && game.mediaEl === el && !document.hidden) {
        setTimeout(() => {
          if (game && !game.paused && !game.finished && game.mediaEl === el && el.paused && !document.hidden) {
            el.play()?.catch?.(() => {});
          }
        }, 200);
      }
    });
    songAudio = el;
  }
  if (document.body && !songAudio.isConnected) {
    document.body.appendChild(songAudio);
  }
  return songAudio;
}

onAudioContextReset(nextCtx => {
  context = nextCtx || null;
  if (game && context && !game.mediaEl) {
    try { game.master?.disconnect(); } catch {}
    game.master = context.createGain();
    game.master.gain.value = 0.85;
    game.master.connect(context.destination);
    game.noiseBuf = createNoiseBuffer(context);
    game.audioOrigin = context.currentTime - game.elapsed;
  }
});

function setSongAudioSource(url, revoke = false) {
  const el = ensureSongAudio();
  if (!el) return null;
  if (songAudioUrl !== url) {
    el.pause();
    if (songAudioUrl && songAudioRevoke) {
      try { URL.revokeObjectURL(songAudioUrl); } catch {}
    }
    songAudioUrl = url || '';
    songAudioRevoke = Boolean(revoke);
    if (url) el.src = url;
    else el.removeAttribute('src');
  }
  return el;
}

function getContext() {
  context = getSharedAudioContext();
  return context;
}

async function unlockAudio() {
  enablePlaybackAudioSession(true);
  // Bless the persistent <audio> element inside the original user gesture so iOS Safari
  // allows async playback after camera calibration finishes!
  const el = ensureSongAudio();
  if (el && !songAudioBlessed && !game) {
    songAudioBlessed = true;
    try {
      const target = song ? getSongPreviewUrl(song) : {url: '', revoke: false};
      if (target.url) {
        setSongAudioSource(target.url, target.revoke);
      } else if (!el.src) {
        // Tiny valid 1-sample silent WAV to unlock iOS media element playback
        el.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      }
      el.muted = true;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (!game) { el.pause(); el.muted = false; }
        }).catch(() => {
          el.muted = false;
          songAudioBlessed = false;
        });
      } else {
        el.pause();
        el.muted = false;
      }
    } catch {
      el.muted = false;
      songAudioBlessed = false;
    }
  }
  const ctx = getContext();
  if (!ctx) return false;
  try {
    if (ctx.state !== 'running') {
      await gameAudio.unlock(true);
    }
    return ctx.state === 'running';
  } catch { return false; }
}

function seekAndPlayMedia(g) {
  const el = g.mediaEl;
  if (!el) return;
  const targetTime = Math.max(0, (g.clipStart || 0) + g.elapsed);
  el.muted = false;
  el.volume = 1;
  const applySeek = () => {
    try {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        const clamped = Math.min(Math.max(0, targetTime), Math.max(0, el.duration - 0.05));
        if (Math.abs(el.currentTime - clamped) > 0.25) el.currentTime = clamped;
      } else if (targetTime > 0.05) {
        el.currentTime = targetTime;
      }
    } catch {}
  };
  if (el.readyState >= 1) {
    applySeek();
  } else {
    el.addEventListener('loadedmetadata', applySeek, {once: true});
    el.addEventListener('canplay', applySeek, {once: true});
  }
  const p = el.play();
  if (p && typeof p.catch === 'function') p.catch(() => {});
}

function attachMusic(g) {
  if (g.duration - g.elapsed <= 0.02 || !g.mediaEl) return;
  seekAndPlayMedia(g);
}

function stop() {
  ++generation;
  if (!game) return;
  if (game.mediaEl) {
    try { game.mediaEl.pause(); } catch {}
  }
  game.analyser?.disconnect();
  game.master?.disconnect();
  game = null;
}

function createNoiseBuffer(ctx) {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.08), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function discoBeat(g, at, step) {
  if (!g.master || !context) return;
  function tone(hz, endHz, vol, decay, type) {
    const osc = context.createOscillator(), env = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(hz, at);
    if (endHz !== hz) osc.frequency.exponentialRampToValueAtTime(endHz, at + decay);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(vol, at + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(env);
    env.connect(g.master);
    osc.start(at);
    osc.stop(at + decay + 0.01);
    osc.onended = () => { osc.disconnect(); env.disconnect(); };
  }
  const s = step % 8;
  // Punchy 124 BPM disco kick / clap / hi-hat / funky bassline
  if (s % 2 === 0) tone(152, 44, 0.42, 0.14, 'sine');
  if (s === 2 || s === 6) {
    const n = context.createBufferSource();
    n.buffer = g.noise;
    const f = context.createBiquadFilter(), env = context.createGain();
    f.type = 'bandpass'; f.frequency.setValueAtTime(1750, at); f.Q.value = 1.0;
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(0.24, at + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.085);
    n.connect(f); f.connect(env); env.connect(g.master);
    n.start(at); n.stop(at + 0.09);
    n.onended = () => { n.disconnect(); f.disconnect(); env.disconnect(); };
  } else if (s % 2 === 1) {
    const n = context.createBufferSource();
    n.buffer = g.noise;
    const f = context.createBiquadFilter(), env = context.createGain();
    f.type = 'highpass'; f.frequency.setValueAtTime(6800, at);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(0.09, at + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.035);
    n.connect(f); f.connect(env); env.connect(g.master);
    n.start(at); n.stop(at + 0.04);
    n.onended = () => { n.disconnect(); f.disconnect(); env.disconnect(); };
  }
  const prog = [110, 130.81, 146.83, 98];
  const root = prog[Math.floor(step / 8) % prog.length];
  tone(root * (s % 2 ? 2 : 1), root * (s % 2 ? 2 : 1), s % 2 ? 0.09 : 0.14, 0.18, 'triangle');
  if (s === 0 || s === 3 || s === 6) {
    const chord = [440, 523.25, 587.33, 392][Math.floor(step / 8) % 4];
    tone(chord, chord, 0.075, 0.16, 'sine');
  }
}

const MAX_STAR_PARTICLES = 180;
const praises = ['跳得好!', '炫酷舞姿!', '超燃律动!', '节奏满分!', '自由舞王!', '活力爆表!', '帅气连击!'];

// Compute exact camera video rect + left/right black sidebar zones so praise text & dancing ghost silhouettes
// live cleanly in the left & right black pillarbox areas in landscape mode without blocking the player!
export function computeFreestyleStageLayout(w, h, cameraEl = null, cameraVisible = false) {
  const safeW = Math.max(1, w || 1280);
  const safeH = Math.max(1, h || 720);
  const isLandscape = safeW > safeH * 1.15;

  if (cameraVisible && cameraEl && cameraEl.videoWidth > 0 && cameraEl.videoHeight > 0) {
    const scale = Math.min(safeW / cameraEl.videoWidth, safeH / cameraEl.videoHeight);
    const vw = cameraEl.videoWidth * scale;
    const vh = cameraEl.videoHeight * scale;
    const vx = (safeW - vw) * 0.5;
    const vy = (safeH - vh) * 0.5;
    const videoRect = {x: vx, y: vy, w: vw, h: vh};

    if (vx >= 54) {
      return {
        videoRect,
        hasSidebars: true,
        nativeBlackBars: true,
        leftBar: {x: 0, y: 0, w: vx, h: safeH},
        rightBar: {x: vx + vw, y: 0, w: safeW - (vx + vw), h: safeH}
      };
    }
    if (isLandscape) {
      const wingW = clamp(safeW * 0.16, 96, 190);
      return {
        videoRect,
        hasSidebars: true,
        nativeBlackBars: false,
        leftBar: {x: 0, y: 0, w: wingW, h: safeH},
        rightBar: {x: safeW - wingW, y: 0, w: wingW, h: safeH}
      };
    }
    return {
      videoRect,
      hasSidebars: false,
      nativeBlackBars: false,
      leftBar: null,
      rightBar: null
    };
  }

  // Demo mode (or camera not yet ready): create dedicated left/right black disco wing bars in landscape!
  if (isLandscape) {
    const wingW = clamp(safeW * 0.19, 128, 224);
    const videoRect = {x: wingW, y: 0, w: safeW - wingW * 2, h: safeH};
    return {
      videoRect,
      hasSidebars: true,
      nativeBlackBars: true,
      leftBar: {x: 0, y: 0, w: wingW, h: safeH},
      rightBar: {x: safeW - wingW, y: 0, w: wingW, h: safeH}
    };
  }

  return {
    videoRect: {x: 0, y: 0, w: safeW, h: safeH},
    hasSidebars: false,
    nativeBlackBars: false,
    leftBar: null,
    rightBar: null
  };
}

function makeDefaultGhostPose(t, phaseOffset = 0) {
  const s = Math.sin((t + phaseOffset) * 4.4);
  const c = Math.cos((t + phaseOffset) * 2.2);
  const bounce = Math.abs(Math.sin((t + phaseOffset) * 4.4)) * 0.04;
  return {
    head: {x: c * 0.05, y: -0.44 + bounce},
    lShoulder: {x: -0.17 + c * 0.03, y: -0.25 + bounce},
    rShoulder: {x: 0.17 + c * 0.03, y: -0.25 + bounce},
    lElbow: {x: -0.34 + c * 0.06, y: -0.14 - s * 0.08 + bounce},
    rElbow: {x: 0.34 + c * 0.06, y: -0.14 + s * 0.08 + bounce},
    lHand: {x: -0.44 + c * 0.10, y: -0.30 - s * 0.14 + bounce},
    rHand: {x: 0.44 + c * 0.10, y: -0.30 + s * 0.14 + bounce},
    lHip: {x: -0.11 - c * 0.03, y: 0.08 + bounce * 0.6},
    rHip: {x: 0.11 - c * 0.03, y: 0.08 + bounce * 0.6},
    lFoot: {x: -0.17 - s * 0.06, y: 0.45 - Math.max(0, s) * 0.07},
    rFoot: {x: 0.17 - s * 0.06, y: 0.45 - Math.max(0, -s) * 0.07}
  };
}

// Normalize a live tracked camera player into centered [-0.55..0.55] ghost-dancer coordinates
function captureGhostPoseFromPlayer(p, elapsed) {
  const ok = pt => pt && (pt.score == null || pt.score >= 0.32) && Number.isFinite(pt.x) && Number.isFinite(pt.y);
  const ls = ok(p.leftShoulder) ? p.leftShoulder : null;
  const rs = ok(p.rightShoulder) ? p.rightShoulder : null;
  const lh = ok(p.leftHip) ? p.leftHip : null;
  const rh = ok(p.rightHip) ? p.rightHip : null;

  const shoulderMid = ls && rs
    ? {x: (ls.x + rs.x) * 0.5, y: (ls.y + rs.y) * 0.5}
    : (p.center ? {x: p.center.x, y: p.center.y - 0.11} : {x: 0.5, y: 0.38});
  const hipMid = lh && rh
    ? {x: (lh.x + rh.x) * 0.5, y: (lh.y + rh.y) * 0.5}
    : {x: shoulderMid.x, y: shoulderMid.y + Math.max(0.16, (p.height || 0.24) * 0.85)};

  const torsoH = Math.max(0.11, Math.hypot(hipMid.x - shoulderMid.x, hipMid.y - shoulderMid.y));
  const scale = torsoH * 2.85; // maps full body neatly into roughly [-0.46..+0.46]
  const ox = (shoulderMid.x + hipMid.x) * 0.5;
  const oy = shoulderMid.y + torsoH * 0.58;

  const norm = (pt, fx, fy) => ok(pt)
    ? {x: clamp((pt.x - ox) / scale, -0.58, 0.58), y: clamp((pt.y - oy) / scale, -0.56, 0.54)}
    : {x: fx, y: fy};

  const groove = Math.sin(elapsed * 4.6 + (p.id || 0) * 1.4);
  const head = norm(p.nose, 0, -0.43);
  const lShoulder = norm(ls, -0.17, -0.25);
  const rShoulder = norm(rs, 0.17, -0.25);
  const lHand = norm(p.leftHand, -0.36, -0.08 + groove * 0.09);
  const rHand = norm(p.rightHand, 0.36, -0.08 - groove * 0.09);
  const lElbow = norm(p.leftElbow, (lShoulder.x + lHand.x) * 0.52 - 0.04, (lShoulder.y + lHand.y) * 0.52 + 0.04);
  const rElbow = norm(p.rightElbow, (rShoulder.x + rHand.x) * 0.52 + 0.04, (rShoulder.y + rHand.y) * 0.52 + 0.04);
  const lHip = norm(lh, -0.11, 0.09);
  const rHip = norm(rh, 0.11, 0.09);
  const lFoot = norm(p.leftFoot, lHip.x - 0.05 - groove * 0.05, 0.45 - Math.max(0, groove) * 0.07);
  const rFoot = norm(p.rightFoot, rHip.x + 0.05 - groove * 0.05, 0.45 - Math.max(0, -groove) * 0.07);

  return {head, lShoulder, rShoulder, lElbow, rElbow, lHand, rHand, lHip, rHip, lFoot, rFoot};
}

function captureGhostPoseFromDemo(st, count, elapsed) {
  const cx = (st.id + 0.5) / count;
  const zoneW = 1 / count;
  const lh = st.demoHands.leftHand;
  const rh = st.demoHands.rightHand;
  const lf = st.demoHands.leftFoot;
  const rf = st.demoHands.rightFoot;
  const sway = Math.sin(elapsed * 3.1 + st.id) * 0.05;
  const bounce = Math.abs(Math.sin(elapsed * 4.4 + st.id)) * 0.035;
  const mapX = v => clamp(((v - cx) / Math.max(0.22, zoneW)) * 0.92, -0.54, 0.54);
  const mapY = v => clamp((v - 0.52) * 1.15, -0.50, 0.48);

  const lShoulder = {x: -0.17 + sway * 0.5, y: -0.24 + bounce};
  const rShoulder = {x: 0.17 + sway * 0.5, y: -0.24 + bounce};
  const lHand = {x: mapX(lh.x), y: mapY(lh.y)};
  const rHand = {x: mapX(rh.x), y: mapY(rh.y)};
  const lElbow = {x: (lShoulder.x + lHand.x) * 0.52 - 0.04, y: (lShoulder.y + lHand.y) * 0.52 + 0.04};
  const rElbow = {x: (rShoulder.x + rHand.x) * 0.52 + 0.04, y: (rShoulder.y + rHand.y) * 0.52 + 0.04};
  const lHip = {x: -0.11 - sway * 0.4, y: 0.08 + bounce * 0.5};
  const rHip = {x: 0.11 - sway * 0.4, y: 0.08 + bounce * 0.5};
  const lFoot = {x: clamp(mapX(lf.x) * 0.55 - 0.08, -0.35, 0.05), y: clamp(mapY(lf.y) + 0.22, 0.24, 0.48)};
  const rFoot = {x: clamp(mapX(rf.x) * 0.55 + 0.08, -0.05, 0.35), y: clamp(mapY(rf.y) + 0.22, 0.24, 0.48)};
  return {
    head: {x: sway, y: -0.43 + bounce},
    lShoulder, rShoulder, lElbow, rElbow, lHand, rHand, lHip, rHip, lFoot, rFoot
  };
}

function pushGhostPose(st, pose, elapsed) {
  st.ghostPose = pose;
  if (elapsed - st.lastGhostAt >= 0.075) {
    st.lastGhostAt = elapsed;
    st.ghostHistory.push(pose);
    if (st.ghostHistory.length > 3) st.ghostHistory.shift();
  }
}

function extractSongBeats(_unused, _clipStart, duration) {
  // 124 BPM rhythmic beat pulses every 2 beats
  const beats = [];
  const twoBeats = (60 / 124) * 2;
  for (let t = twoBeats * 1.5; t < duration - 0.35; t += twoBeats) {
    beats.push(Number(t.toFixed(3)));
  }
  return beats;
}

function makeDancerState(id, count) {
  const cx = (id + 0.5) / count;
  return {
    id, score: 0, energy: 0, groove: 0, combo: 0, maxCombo: 0,
    moves: 0, lastMoveAt: -9,
    prev: null,
    hands: {leftHand: null, rightHand: null, leftFoot: null, rightFoot: null},
    handSpeed: {leftHand: 0, rightHand: 0, leftFoot: 0, rightFoot: 0},
    trails: {leftHand: [], rightHand: [], leftFoot: [], rightFoot: []},
    ghostPose: makeDefaultGhostPose(0, id * 1.1),
    ghostHistory: [],
    lastGhostAt: -1,
    demoTarget: null, demoActiveUntil: -9,
    demoHands: {
      leftHand: {x: clamp(cx - 0.14, 0.12, 0.88), y: 0.44},
      rightHand: {x: clamp(cx + 0.14, 0.12, 0.88), y: 0.44},
      leftFoot: {x: clamp(cx - 0.10, 0.12, 0.88), y: 0.72},
      rightFoot: {x: clamp(cx + 0.10, 0.12, 0.88), y: 0.72}
    },
    praise: '', praiseAt: -9, praisePos: {x: cx, y: 0.3}
  };
}

function gradeFor(score, duration) {
  const perMin = score / Math.max(0.4, duration / 60);
  if (perMin >= 1800) return 'S+';
  if (perMin >= 1350) return 'S';
  if (perMin >= 950) return 'A';
  if (perMin >= 550) return 'B';
  return 'C';
}

function emitMeteorStars(g, x0, y0, x1, y1, color, speed, count) {
  const dx = x1 - x0, dy = y1 - y0;
  for (let i = 0; i < count; i++) {
    const f = Math.random();
    const jitter = (Math.random() - 0.5) * 0.014;
    const life = 0.48 + Math.random() * 0.42;
    g.starParticles.push({
      x: x0 + dx * f + jitter,
      y: y0 + dy * f + (Math.random() - 0.5) * 0.014,
      vx: -dx * (0.35 + Math.random() * 0.65) + (Math.random() - 0.5) * 0.07,
      vy: -dy * (0.35 + Math.random() * 0.65) + 0.04 + Math.random() * 0.08,
      size: 0.0062 + Math.random() * 0.0085 + Math.min(0.005, speed * 0.004),
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 3.8,
      points: 6,
      color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#c8f1ff' : '#e6f9ff',
      life, maxLife: life,
      twinkle: 9 + Math.random() * 12,
      phase: Math.random() * Math.PI * 2
    });
  }
  if (g.starParticles.length > MAX_STAR_PARTICLES) {
    g.starParticles.splice(0, g.starParticles.length - MAX_STAR_PARTICLES);
  }
}

function awardDanceBurst(g, st, basePts, labelText, px, py) {
  const mult = st.combo >= 20 ? 4 : st.combo >= 12 ? 3 : st.combo >= 5 ? 2 : 1;
  const pts = Math.round(basePts * mult);
  st.score += pts;
  st.moves++;
  st.combo++;
  if (st.combo > st.maxCombo) st.maxCombo = st.combo;
  st.lastMoveAt = g.elapsed;
  const text = labelText + (mult > 1 ? ` ×${mult}` : '') + ` +${pts}`;
  st.praise = text;
  st.praiseAt = g.elapsed;
  st.praisePos = {x: clamp(px, 0.15, 0.85), y: clamp(py, 0.18, 0.72)};

  // Route praise callouts to left & right black sidebars (never blocking the player inside the camera feed!)
  const side = g.dancers.length === 1
    ? (st.moves % 2 === 1 ? 'left' : 'right')
    : (st.id % 2 === 0 ? 'left' : 'right');
  g.sidePopups.push({
    text,
    sub: g.dancers.length > 1 ? `P${st.id + 1}` : (st.combo >= 3 ? `🔥 ${st.combo} 连击` : ''),
    side,
    color: colors[st.id],
    at: g.elapsed,
    slot: (g.sidePopupSeq++ % 3)
  });
  if (g.sidePopups.length > 6) g.sidePopups.shift();

  for (let i = 0; i < 10; i++) {
    const a = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.3;
    const v = 0.12 + Math.random() * 0.18;
    const life = 0.50 + Math.random() * 0.32;
    g.starParticles.push({
      x: px, y: py,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      size: 0.0078 + Math.random() * 0.009,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 4.5,
      points: 6,
      color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#bfefff' : colors[st.id],
      life, maxLife: life,
      twinkle: 10 + Math.random() * 10,
      phase: Math.random() * Math.PI * 2
    });
  }
  if (g.starParticles.length > MAX_STAR_PARTICLES) {
    g.starParticles.splice(0, g.starParticles.length - MAX_STAR_PARTICLES);
  }
}

async function start(options = {}) {
  stop();
  const rev = generation;
  editor?.stopPreview();
  if (mediaLoading) throw Error('歌曲正在读取，请稍后再开始。');
  const audible = options.soundEnabled !== false;
  options.onStatus?.('正在准备音乐…');
  // Never block startup indefinitely on cloud/IndexedDB sync if song is already selected
  const restoreTask = song
    ? Promise.resolve()
    : Promise.race([restoreSong().catch(() => {}), new Promise(r => setTimeout(r, 2500))]);
  await Promise.all([audible ? unlockAudio().catch(() => false) : undefined, restoreTask]);
  if (generation !== rev) return;

  const selected = song;
  let mediaEl = null;
  let mediaDuration = Number(selected?.duration) || 0;

  if (selected && audible) {
    options.onStatus?.('正在载入「' + selected.name + '」…');
    const fallbackUrl = selected.url || '';
    const stream = await Promise.race([
      getSongStreamUrl(selected).catch(() => ({url: fallbackUrl, revoke: false})),
      new Promise(r => setTimeout(() => r({url: fallbackUrl, revoke: false}), 2500))
    ]);
    if (generation !== rev) return;
    if (stream?.url) {
      mediaEl = setSongAudioSource(stream.url, stream.revoke);
      if (mediaEl && !(mediaDuration > 0)) {
        // Wait briefly for metadata ONLY if duration wasn't already saved
        await new Promise(resolve => {
          if (mediaEl.readyState >= 1 && Number.isFinite(mediaEl.duration) && mediaEl.duration > 0) {
            mediaDuration = mediaEl.duration;
            resolve();
            return;
          }
          const done = () => {
            clearTimeout(timer);
            mediaEl.removeEventListener('loadedmetadata', done);
            mediaEl.removeEventListener('error', done);
            if (Number.isFinite(mediaEl.duration) && mediaEl.duration > 0) mediaDuration = mediaEl.duration;
            resolve();
          };
          const timer = setTimeout(done, 2000);
          mediaEl.addEventListener('loadedmetadata', done, {once: true});
          mediaEl.addEventListener('error', done, {once: true});
        });
        if (generation !== rev) return;
      }
    }
  }

  const count = clamp(Number(options.players) || 1, 1, 4);
  const useBuiltInBeat = Boolean(audible && !mediaEl && context);
  const master = useBuiltInBeat ? context.createGain() : null;
  let analyser = null, freqData = null;
  if (master) {
    analyser = context.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    master.connect(analyser);
    analyser.connect(context.destination);
    freqData = new Uint8Array(analyser.frequencyBinCount);
  }
  // Resilient monotonic wall-clock (never freezes if iOS temporarily suspends AudioContext)
  const clock = () => performance.now() / 1000;
  const fullDuration = mediaDuration > 0 ? mediaDuration : (selected?.duration || settings.duration);
  const trim = selected ? getSongTrim(selected, fullDuration) : null;
  const clipStart = trim ? trim.start : 0;
  const duration = trim ? Math.max(0.5, trim.end - trim.start) : fullDuration;
  const beatSchedule = extractSongBeats(null, clipStart, duration);
  game = {
    master, analyser, freqData, mediaEl, clock,
    noise: master ? createNoiseBuffer(context) : null,
    songTitle: selected ? selected.name : '内置动感节拍',
    hasSong: Boolean(selected),
    clipStart, duration, points: Number(options.points) === 4 ? 4 : 2,
    elapsed: 0, origin: clock(), paused: false, nextStep: 0,
    audioEnergy: 0, beatPulse: 0,
    beatSchedule, nextBeatIdx: 0,
    dancers: Array.from({length: count}, (_, id) => makeDancerState(id, count)),
    starParticles: [],
    sidePopups: [],
    sidePopupSeq: 0,
    onSfx: options.onSfx,
    onFinish: options.onFinish
  };
  attachMusic(game);
}

function tickTime(g) {
  if (g.paused) return g.elapsed;
  if (g.mediaEl && !g.mediaEl.paused && g.mediaEl.readyState >= 2 && Number.isFinite(g.mediaEl.currentTime)) {
    const mediaElapsed = Math.max(0, g.mediaEl.currentTime - (g.clipStart || 0));
    if (g.mediaEl.ended) return g.duration;
    // Keep wall-clock origin synced to actual song playback position
    if (mediaElapsed > 0.05 || g.elapsed > 0.05) {
      g.origin = g.clock() - mediaElapsed;
      return Math.min(g.duration, mediaElapsed);
    }
  }
  return Math.min(g.duration, Math.max(0, g.clock() - g.origin));
}

function updateHandTrail(g, st, key, pt, dt) {
  const col = colors[st.id];
  const prev = st.prev?.[key];
  let speed = 0;
  if (prev) {
    const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
    if (dist < 0.75) {
      speed = dist / Math.max(0.016, dt);
      if (dist > 0.005) {
        const count = Math.min(5, Math.max(1, Math.round(dist * 34)));
        emitMeteorStars(g, prev.x, prev.y, pt.x, pt.y, col, speed, count);
      }
    }
  }
  st.handSpeed[key] = st.handSpeed[key] * 0.72 + speed * 0.28;
  st.hands[key] = {x: pt.x, y: pt.y};
  st.trails[key].push({x: pt.x, y: pt.y, t: g.elapsed, speed});
  if (st.trails[key].length > 22) st.trails[key].shift();
  return speed;
}

function update(frame) {
  const g = game;
  if (!g || g.paused) return;
  const dt = Math.max(0, Math.min(0.2, frame.dt || 0));
  g.elapsed = tickTime(g);

  // Built-in upbeat groove if user didn't upload a song
  if (g.master && !g.mediaEl && context) {
    const eighth = 60 / 124 / 2;
    const curr = Math.floor(g.elapsed / eighth);
    g.nextStep = Math.max(g.nextStep, curr);
    while (g.nextStep * eighth <= g.elapsed + 0.12 && g.nextStep * eighth < g.duration) {
      const delay = Math.max(0.004, g.nextStep * eighth - g.elapsed);
      discoBeat(g, context.currentTime + delay, g.nextStep++);
    }
  }

  // Trigger subtle beat pulse right on extracted song beats
  while (g.nextBeatIdx < g.beatSchedule.length && g.beatSchedule[g.nextBeatIdx] <= g.elapsed) {
    g.beatPulse = 1;
    g.nextBeatIdx++;
  }

  // Live audio reactivity + beat pulse sync
  if (g.analyser && g.freqData) {
    g.analyser.getByteFrequencyData(g.freqData);
    let bass = 0;
    for (let i = 0; i < 8; i++) bass += g.freqData[i];
    const level = bass / (8 * 255);
    if (level > g.audioEnergy + 0.10 && level > 0.35) g.beatPulse = 1;
    g.audioEnergy += (level - g.audioEnergy) * Math.min(1, dt * 12);
  } else {
    const beatPhase = (g.elapsed / (60 / 124)) % 1;
    if (beatPhase < 0.12) g.beatPulse = Math.max(g.beatPulse, 0.9);
    g.audioEnergy = 0.42 + 0.36 * Math.abs(Math.sin(g.elapsed * 6.5));
  }
  g.beatPulse = Math.max(0, g.beatPulse - dt * 3.6);

  const limbKeys = g.points === 4 ? ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] : ['leftHand', 'rightHand'];
  const players = frame.players || [];

  if (frame.cameraVisible) {
    const seen = new Set();
    for (const p of players) {
      const st = g.dancers[p.id];
      if (!st) continue;
      seen.add(p.id);
      const currPts = {};
      let limbMotion = 0;
      for (const key of limbKeys) {
        const pt = p[key];
        if (!pt || pt.score < 0.35 || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
          st.hands[key] = null;
          continue;
        }
        currPts[key] = {x: pt.x, y: pt.y};
        limbMotion += updateHandTrail(g, st, key, pt, dt) * dt;
      }
      if (g.points !== 4) {
        st.hands.leftFoot = null;
        st.hands.rightFoot = null;
      }
      st.prev = currPts;
      pushGhostPose(st, captureGhostPoseFromPlayer(p, g.elapsed), g.elapsed);
      const boost = 1 + g.beatPulse * 0.55;
      st.energy = clamp(st.energy * Math.exp(-dt * 1.8) + limbMotion * 2.2 * boost, 0, 1.5);
      st.groove += limbMotion * 2.6 * boost;
      if (limbMotion > 0.012) {
        st.score += Math.max(1, Math.round(limbMotion * 18 * boost));
      }
      if (st.groove >= 1.15 && g.elapsed - st.lastMoveAt >= 0.55) {
        const onBeat = g.beatPulse > 0.25;
        const pts = Math.min(45, Math.round(16 + st.groove * 8 + (onBeat ? 10 : 0)));
        st.groove = 0;
        const labelText = onBeat ? '✨ 跳得好!' : praises[(st.moves + st.id) % praises.length];
        const anchor = st.hands.rightHand || st.hands.leftHand || st.hands.rightFoot || st.hands.leftFoot || p.center || {x: (st.id + 0.5) / g.dancers.length, y: 0.36};
        awardDanceBurst(g, st, pts, labelText, anchor.x, anchor.y - 0.06);
      }
    }
    for (const st of g.dancers) {
      if (!seen.has(st.id)) {
        st.hands.leftHand = null;
        st.hands.rightHand = null;
        st.hands.leftFoot = null;
        st.hands.rightFoot = null;
        st.energy *= Math.exp(-dt * 2.2);
        pushGhostPose(st, makeDefaultGhostPose(g.elapsed, st.id * 1.3), g.elapsed);
      }
    }
  } else {
    // Demo / touch mode: smooth star limbs following pointer or dancing in graceful waves
    const count = g.dancers.length;
    for (const st of g.dancers) {
      const cx = (st.id + 0.5) / count;
      const zoneW = 1 / count;
      const t = g.elapsed + st.id * 1.3;
      const pointerActive = st.demoTarget && g.elapsed < st.demoActiveUntil;
      const targetR = pointerActive
        ? st.demoTarget
        : {
            x: cx + Math.sin(t * 2.6) * zoneW * 0.24,
            y: 0.40 + Math.cos(t * 5.2) * 0.10
          };
      const targetL = pointerActive
        ? {
            x: clamp(cx * 2 - st.demoTarget.x, st.id / count + 0.08, (st.id + 1) / count - 0.08),
            y: clamp(st.demoTarget.y + Math.sin(t * 4.5) * 0.06, 0.18, 0.72)
          }
        : {
            x: cx - Math.sin(t * 2.6) * zoneW * 0.24,
            y: 0.40 - Math.cos(t * 5.2) * 0.10
          };
      const smooth = 1 - Math.exp(-dt * (pointerActive ? 18 : 8));
      st.demoHands.rightHand.x += (targetR.x - st.demoHands.rightHand.x) * smooth;
      st.demoHands.rightHand.y += (targetR.y - st.demoHands.rightHand.y) * smooth;
      st.demoHands.leftHand.x += (targetL.x - st.demoHands.leftHand.x) * smooth;
      st.demoHands.leftHand.y += (targetL.y - st.demoHands.leftHand.y) * smooth;
      const currPts = {
        leftHand: {x: st.demoHands.leftHand.x, y: st.demoHands.leftHand.y},
        rightHand: {x: st.demoHands.rightHand.x, y: st.demoHands.rightHand.y}
      };
      let totalSpeed = updateHandTrail(g, st, 'leftHand', currPts.leftHand, dt)
        + updateHandTrail(g, st, 'rightHand', currPts.rightHand, dt);
      if (g.points === 4) {
        const footTargetL = {
          x: cx - zoneW * 0.14 + Math.cos(t * 3.0) * zoneW * 0.09,
          y: 0.70 - Math.max(0, Math.sin(t * 4.8)) * 0.10
        };
        const footTargetR = {
          x: cx + zoneW * 0.14 - Math.cos(t * 3.0) * zoneW * 0.09,
          y: 0.70 - Math.max(0, -Math.sin(t * 4.8)) * 0.10
        };
        const footSmooth = 1 - Math.exp(-dt * 10);
        st.demoHands.leftFoot.x += (footTargetL.x - st.demoHands.leftFoot.x) * footSmooth;
        st.demoHands.leftFoot.y += (footTargetL.y - st.demoHands.leftFoot.y) * footSmooth;
        st.demoHands.rightFoot.x += (footTargetR.x - st.demoHands.rightFoot.x) * footSmooth;
        st.demoHands.rightFoot.y += (footTargetR.y - st.demoHands.rightFoot.y) * footSmooth;
        currPts.leftFoot = {x: st.demoHands.leftFoot.x, y: st.demoHands.leftFoot.y};
        currPts.rightFoot = {x: st.demoHands.rightFoot.x, y: st.demoHands.rightFoot.y};
        totalSpeed += updateHandTrail(g, st, 'leftFoot', currPts.leftFoot, dt)
          + updateHandTrail(g, st, 'rightFoot', currPts.rightFoot, dt);
      } else {
        st.hands.leftFoot = null;
        st.hands.rightFoot = null;
      }
      st.prev = currPts;
      pushGhostPose(st, captureGhostPoseFromDemo(st, count, g.elapsed), g.elapsed);
      st.energy = clamp(st.energy * Math.exp(-dt * 1.8) + totalSpeed * dt * 0.30, 0, 1.5);
    }
  }

  // Prune expired sidebar praise popups
  if (g.sidePopups.length) {
    g.sidePopups = g.sidePopups.filter(pop => g.elapsed - pop.at <= 1.35);
  }

  // Decay trails, combos & star particles in-place
  for (const st of g.dancers) {
    if (g.elapsed - st.lastMoveAt > 4.2) st.combo = 0;
    for (const key of limbKeys) {
      const tr = st.trails[key];
      let cut = 0;
      while (cut < tr.length && g.elapsed - tr[cut].t >= 0.46) cut++;
      if (cut > 0) tr.splice(0, cut);
    }
  }

  let write = 0;
  for (let i = 0; i < g.starParticles.length; i++) {
    const sp = g.starParticles[i];
    sp.x += sp.vx * dt;
    sp.y += sp.vy * dt;
    sp.vx *= Math.exp(-dt * 2.2);
    sp.vy = sp.vy * Math.exp(-dt * 1.8) + 0.10 * dt;
    sp.rot += sp.vrot * dt;
    sp.life -= dt;
    if (sp.life > 0) g.starParticles[write++] = sp;
  }
  g.starParticles.length = write;

  if (g.elapsed >= g.duration) {
    const scores = g.dancers.map(d => d.score);
    const details = {
      freestyle: true,
      songTitle: g.songTitle,
      grades: g.dancers.map(d => ({
        grade: gradeFor(d.score, g.duration),
        maxCombo: d.maxCombo,
        moves: d.moves
      }))
    };
    const finishCb = g.onFinish;
    stop();
    finishCb?.(scores, details);
  }
}

function pointer(x, y, id = 0, tap = false) {
  const g = game;
  if (!g || g.paused) return;
  const st = g.dancers[id];
  if (!st) return;
  const nx = clamp(x, 0.04, 0.96);
  const ny = clamp(y, 0.08, 0.88);
  st.demoTarget = {x: nx, y: ny};
  st.demoActiveUntil = g.elapsed + 3.5;
  if (tap) {
    const prev = st.demoHands.rightHand;
    emitMeteorStars(g, prev.x, prev.y, nx, ny, colors[st.id], 2.0, 8);
    st.demoHands.rightHand.x = nx;
    st.demoHands.rightHand.y = ny;
    st.hands.rightHand = {x: nx, y: ny};
    st.energy = Math.min(1.4, st.energy + 0.45);
    awardDanceBurst(g, st, 24 + Math.floor(Math.random() * 14), praises[st.moves % praises.length], nx, ny - 0.05);
    g.onSfx?.('star', st.id);
  }
}

function action(id) {
  const g = game;
  if (!g || g.paused) return;
  const st = g.dancers[id];
  if (!st) return;
  const px = (st.id + 0.5) / g.dancers.length + (Math.random() - 0.5) * 0.28;
  const py = 0.34 + (Math.random() - 0.5) * 0.16;
  pointer(px, py, id, true);
}

function pause() {
  const g = game;
  if (!g || g.paused) return;
  g.elapsed = tickTime(g);
  g.paused = true;
  if (g.mediaEl) {
    try { g.mediaEl.pause(); } catch {}
  }
}

async function resume() {
  const g = game;
  if (!g || !g.paused) return;
  if (g.master || g.mediaEl) await unlockAudio();
  if (game !== g || !g.paused) return;
  g.paused = false;
  g.origin = g.clock() - g.elapsed;
  g.nextStep = Math.ceil(g.elapsed / (60 / 124 / 2));
  attachMusic(g);
}

function label(ctx, text, x, y, size, color, align = 'center', weight = 750, maxW) {
  ctx.font = `${weight} ${size}px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  if (maxW) ctx.fillText(text, x, y, maxW);
  else ctx.fillText(text, x, y);
}

function drawSnowflake(ctx, x, y, r, rot, strokeColor = '#ffffff', detailed = true, lineWidth = 1.6) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const branchA = 0.92; // ~52 deg chevron branch angle
  const outerPos = r * 0.65;
  const outerLen = r * 0.30;
  const innerPos = r * 0.36;
  const innerLen = r * 0.21;

  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI * i) / 3;
    const ca = Math.cos(a), sa = Math.sin(a);
    // Main crystal arm
    ctx.moveTo(0, 0);
    ctx.lineTo(ca * r, sa * r);
    // Outer V-chevron branch
    const ox = ca * outerPos, oy = sa * outerPos;
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + Math.cos(a + branchA) * outerLen, oy + Math.sin(a + branchA) * outerLen);
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + Math.cos(a - branchA) * outerLen, oy + Math.sin(a - branchA) * outerLen);
    // Inner V-chevron branch for full snowflakes
    if (detailed) {
      const ix = ca * innerPos, iy = sa * innerPos;
      ctx.moveTo(ix, iy);
      ctx.lineTo(ix + Math.cos(a + branchA) * innerLen, iy + Math.sin(a + branchA) * innerLen);
      ctx.moveTo(ix, iy);
      ctx.lineTo(ix + Math.cos(a - branchA) * innerLen, iy + Math.sin(a - branchA) * innerLen);
    }
  }
  ctx.stroke();

  if (detailed) {
    // Delicate crystalline hexagonal core
    const coreR = r * 0.22;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * i) / 3 + Math.PI / 6;
      const cx = Math.cos(a) * coreR, cy = Math.sin(a) * coreR;
      if (i === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    }
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
  ctx.restore();
}

function drawHandSnowflake(ctx, x, y, unit, color, elapsed, beatPulse, speed) {
  const boost = 1 + beatPulse * 0.14 + Math.min(0.20, speed * 0.15);
  const outerR = clamp(unit * 0.023, 10, 17) * boost;
  const rot = elapsed * 1.35;
  ctx.save();
  // Soft frosty ice-crystal aura
  const halo = ctx.createRadialGradient(x, y, outerR * 0.08, x, y, outerR * 1.95);
  halo.addColorStop(0, '#ffffffd8');
  halo.addColorStop(0.38, '#bfefff88');
  halo.addColorStop(0.74, color + '36');
  halo.addColorStop(1, color + '00');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, outerR * 1.95, 0, Math.PI * 2);
  ctx.fill();

  // Ice-blue contrast under-stroke so snow arms pop over bright/dark camera frames
  drawSnowflake(ctx, x, y, outerR, rot, 'rgba(108, 212, 255, 0.78)', true, Math.max(2.4, outerR * 0.22));
  // Crisp pure white foreground snowflake crystal pinned onto the hand
  drawSnowflake(ctx, x, y, outerR, rot, '#ffffff', true, Math.max(1.3, outerR * 0.12));
  ctx.restore();
}

function drawGhostBody(ctx, pose, cx, cy, scaleX, scaleY, mirrorX, strokeCol, fillCol, alpha, elapsed, isPrimary) {
  if (!pose) return;
  const px = pt => cx + (mirrorX ? -pt.x : pt.x) * scaleX;
  const py = pt => cy + pt.y * scaleY;

  const headX = px(pose.head), headY = py(pose.head);
  const lsX = px(pose.lShoulder), lsY = py(pose.lShoulder);
  const rsX = px(pose.rShoulder), rsY = py(pose.rShoulder);
  const leX = px(pose.lElbow), leY = py(pose.lElbow);
  const reX = px(pose.rElbow), reY = py(pose.rElbow);
  const lhX = px(pose.lHand), lhY = py(pose.lHand);
  const rhX = px(pose.rHand), rhY = py(pose.rHand);
  const lHipX = px(pose.lHip), lHipY = py(pose.lHip);
  const rHipX = px(pose.rHip), rHipY = py(pose.rHip);
  const lfX = px(pose.lFoot), lfY = py(pose.lFoot);
  const rfX = px(pose.rFoot), rfY = py(pose.rFoot);

  const limbW = clamp(scaleY * 0.055, 6, 14);
  const headR = clamp(scaleY * 0.088, 10, 22);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer translucent neon aura strokes
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = limbW * 1.65;
  ctx.globalAlpha = alpha * 0.32;
  ctx.beginPath();
  ctx.moveTo(lsX, lsY); ctx.lineTo(leX, leY); ctx.lineTo(lhX, lhY);
  ctx.moveTo(rsX, rsY); ctx.lineTo(reX, reY); ctx.lineTo(rhX, rhY);
  ctx.moveTo(lHipX, lHipY); ctx.lineTo(lfX, lfY);
  ctx.moveTo(rHipX, rHipY); ctx.lineTo(rfX, rfY);
  ctx.stroke();

  // Translucent sculpted silhouette torso
  ctx.globalAlpha = alpha * 0.65;
  ctx.fillStyle = fillCol;
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = Math.max(1.8, limbW * 0.24);
  ctx.beginPath();
  ctx.moveTo(lsX, lsY);
  ctx.lineTo(rsX, rsY);
  ctx.lineTo(rHipX, rHipY);
  ctx.lineTo(lHipX, lHipY);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Main articulated arms & legs
  ctx.globalAlpha = alpha * 0.88;
  ctx.strokeStyle = fillCol;
  ctx.lineWidth = limbW;
  ctx.beginPath();
  ctx.moveTo(lsX, lsY); ctx.lineTo(leX, leY); ctx.lineTo(lhX, lhY);
  ctx.moveTo(rsX, rsY); ctx.lineTo(reX, reY); ctx.lineTo(rhX, rhY);
  ctx.moveTo(lHipX, lHipY); ctx.lineTo(lfX, lfY);
  ctx.moveTo(rHipX, rHipY); ctx.lineTo(rfX, rfY);
  ctx.stroke();

  // Crisp luminous rim highlights along limbs
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = Math.max(1.5, limbW * 0.28);
  ctx.beginPath();
  ctx.moveTo(lsX, lsY); ctx.lineTo(leX, leY); ctx.lineTo(lhX, lhY);
  ctx.moveTo(rsX, rsY); ctx.lineTo(reX, reY); ctx.lineTo(rhX, rhY);
  ctx.moveTo(lHipX, lHipY); ctx.lineTo(lfX, lfY);
  ctx.moveTo(rHipX, rHipY); ctx.lineTo(rfX, rfY);
  ctx.stroke();

  // Glowing ghost head
  ctx.fillStyle = fillCol;
  ctx.beginPath();
  ctx.arc(headX, headY, headR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Delicate snowflakes on primary ghost's hands!
  if (isPrimary) {
    const rFlake = Math.max(5, limbW * 0.72);
    ctx.globalAlpha = Math.min(1, alpha * 1.15);
    drawSnowflake(ctx, lhX, lhY, rFlake, elapsed * 1.8, '#ffffff', false, Math.max(1.1, rFlake * 0.16));
    drawSnowflake(ctx, rhX, rhY, rFlake, -elapsed * 1.8, '#ffffff', false, Math.max(1.1, rFlake * 0.16));
  }
  ctx.restore();
}

function drawSidebarWing(ctx, bar, side, dancer, g, nativeBlackBars) {
  if (!bar || bar.w < 44) return;
  const isLeft = side === 'left';
  const col = colors[dancer.id % colors.length];
  const altCol = isLeft ? '#74e4ff' : '#ff92c8';
  const pulse = g.beatPulse;

  ctx.save();
  ctx.beginPath();
  ctx.rect(bar.x, bar.y, bar.w, bar.h);
  ctx.clip();

  if (nativeBlackBars) {
    // Deep pure black pillarbox backdrop with subtle beat-reactive concert spotlight
    ctx.fillStyle = '#04040a';
    ctx.fillRect(bar.x, bar.y, bar.w, bar.h);

    const cx = bar.x + bar.w * 0.5;
    const spotY = bar.y + bar.h * 0.62;
    const spotR = Math.max(bar.w * 0.95, bar.h * 0.34) * (1 + pulse * 0.14);
    const glow = ctx.createRadialGradient(cx, spotY, 4, cx, spotY, spotR);
    glow.addColorStop(0, altCol + '36');
    glow.addColorStop(0.55, col + '18');
    glow.addColorStop(1, '#04040a00');
    ctx.fillStyle = glow;
    ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
  } else {
    // Subtle dark feathered wing vignette over full-bleed landscape camera edges
    const edgeGrad = ctx.createLinearGradient(
      isLeft ? bar.x : bar.x + bar.w, 0,
      isLeft ? bar.x + bar.w : bar.x, 0
    );
    edgeGrad.addColorStop(0, 'rgba(4, 4, 12, 0.76)');
    edgeGrad.addColorStop(0.75, 'rgba(4, 4, 12, 0.32)');
    edgeGrad.addColorStop(1, 'rgba(4, 4, 12, 0)');
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
  }

  // Beat-synced neon floor halo under the dancing ghost silhouette
  const cx = bar.x + bar.w * 0.5;
  const ghostCy = bar.y + bar.h * 0.60;
  const scaleY = clamp(bar.h * 0.44, 120, 290);
  const scaleX = Math.min(scaleY * 0.86, bar.w * 0.78);
  const floorY = ghostCy + scaleY * 0.47;

  ctx.save();
  ctx.globalAlpha = 0.28 + pulse * 0.26;
  ctx.strokeStyle = altCol;
  ctx.lineWidth = 2 + pulse * 2;
  ctx.beginPath();
  ctx.ellipse(cx, floorY, scaleX * (0.42 + pulse * 0.08), Math.max(6, scaleY * 0.042), 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Layered trailing afterimage echoes (虚影!) mirroring the real player dancing live!
  const mirrorX = !isLeft && g.dancers.length === 1;
  const history = dancer.ghostHistory || [];
  const echoConfigs = [
    {offsetX: (isLeft ? -14 : 14), alpha: 0.16, stroke: '#b87cff', fill: 'rgba(130, 68, 255, 0.35)'},
    {offsetX: (isLeft ? -7 : 7), alpha: 0.30, stroke: altCol, fill: 'rgba(78, 210, 255, 0.38)'}
  ];
  for (let i = 0; i < Math.min(history.length, echoConfigs.length); i++) {
    const ec = echoConfigs[i];
    const pose = history[i];
    drawGhostBody(
      ctx, pose,
      cx + ec.offsetX, ghostCy - (echoConfigs.length - i) * 3,
      scaleX, scaleY, mirrorX,
      ec.stroke, ec.fill,
      ec.alpha * (nativeBlackBars ? 1 : 0.75),
      g.elapsed, false
    );
  }

  // Primary translucent neon dancing ghost silhouette
  const primaryPose = dancer.ghostPose || makeDefaultGhostPose(g.elapsed, dancer.id);
  const primaryAlpha = (nativeBlackBars ? 0.82 : 0.58) * (0.92 + pulse * 0.08);
  drawGhostBody(
    ctx, primaryPose,
    cx, ghostCy,
    scaleX * (1 + pulse * 0.03), scaleY * (1 + pulse * 0.03), mirrorX,
    '#ffffff', col + '88',
    primaryAlpha,
    g.elapsed, true
  );

  // Crisp subtle neon divider line on the inner edge of native black bars
  if (nativeBlackBars) {
    const edgeX = isLeft ? bar.x + bar.w - 1 : bar.x + 1;
    const lineGrad = ctx.createLinearGradient(0, 0, 0, bar.h);
    lineGrad.addColorStop(0, altCol + '00');
    lineGrad.addColorStop(0.35, altCol + '66');
    lineGrad.addColorStop(0.65, col + '77');
    lineGrad.addColorStop(1, col + '00');
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(edgeX, 0);
    ctx.lineTo(edgeX, bar.h);
    ctx.stroke();
  }

  ctx.restore();
}

function drawSidebarPopups(ctx, layout, g, w, h, unit) {
  if (!g.sidePopups.length) return;
  for (const pop of g.sidePopups) {
    const age = g.elapsed - pop.at;
    if (age < 0 || age > 1.35) continue;
    const t = age / 1.35;
    const alpha = t < 0.14 ? t / 0.14 : clamp(1 - Math.pow((t - 0.14) / 0.86, 1.8), 0, 1);
    const scalePop = t < 0.16 ? (0.78 + 0.28 * (t / 0.16)) : 1;

    ctx.save();
    ctx.globalAlpha = alpha;

    if (layout.hasSidebars) {
      const bar = pop.side === 'left' ? layout.leftBar : layout.rightBar;
      if (!bar || bar.w < 44) { ctx.restore(); continue; }
      const cx = bar.x + bar.w * 0.5;
      const baseY = bar.y + bar.h * (0.20 + pop.slot * 0.075);
      const py = baseY - 26 * t;
      const maxPillW = Math.max(64, bar.w - 14);
      const fz = clamp(bar.w * 0.125, 13, 22);

      ctx.translate(cx, py);
      ctx.scale(scalePop, scalePop);
      ctx.font = `900 ${fz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const rawW = ctx.measureText(pop.text).width + fz * 1.1;
      const pillW = Math.min(maxPillW, rawW);
      const pillH = pop.sub ? fz * 2.25 : fz * 1.65;

      ctx.lineWidth = 2;
      panel(ctx, -pillW * 0.5, -pillH * 0.5, pillW, pillH, pillH * 0.45, 'rgba(18, 12, 34, 0.92)', '#ffe970');
      if (pop.sub) {
        label(ctx, pop.text, 0, -pillH * 0.16, fz * 0.86, '#fff5a6', 'center', 900, pillW - 14);
        label(ctx, pop.sub, 0, pillH * 0.24, Math.max(10, fz * 0.58), pop.color, 'center', 800, pillW - 14);
      } else {
        label(ctx, pop.text, 0, 1, fz * 0.88, '#fff5a6', 'center', 900, pillW - 14);
      }
    } else {
      // Portrait fallback: pin praise callout cleanly in top-right corner clear of player face/body
      const pad = clamp(unit * 0.022, 8, 16);
      const fz = clamp(unit * 0.036, 13, 20);
      ctx.font = `900 ${fz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const pillW = Math.min(w * 0.48, ctx.measureText(pop.text).width + fz * 1.1);
      const pillH = fz * 1.6;
      const cx = w - pad - pillW * 0.5;
      const py = pad + pillH * 0.5 + pop.slot * (pillH + 6) - 10 * t;
      ctx.translate(cx, py);
      ctx.scale(scalePop, scalePop);
      ctx.lineWidth = 1.8;
      panel(ctx, -pillW * 0.5, -pillH * 0.5, pillW, pillH, pillH * 0.5, 'rgba(18, 12, 34, 0.90)', '#ffe970');
      label(ctx, pop.text, 0, 1, fz * 0.86, '#fff5a6', 'center', 900, pillW - 14);
    }

    ctx.restore();
  }
}

function draw(ctx, {w, h, cameraEl = null, cameraVisible = false, players = []}) {
  const g = game;
  if (!g || !w || !h) return;
  const layout = computeFreestyleStageLayout(w, h, cameraEl, cameraVisible);
  const vr = layout.videoRect;
  const unit = Math.min(vr.w, vr.h);
  const fullUnit = Math.min(w, h);
  const mx = nx => vr.x + nx * vr.w;
  const my = ny => vr.y + ny * vr.h;

  ctx.save();

  // Studio disco backdrop when in demo/touch mode (no camera) inside center stage rect
  if (!cameraVisible) {
    const bg = ctx.createLinearGradient(vr.x, vr.y, vr.x + vr.w, vr.y + vr.h);
    bg.addColorStop(0, '#1e0f38');
    bg.addColorStop(0.55, '#541b58');
    bg.addColorStop(1, '#1d0f32');
    ctx.fillStyle = bg;
    ctx.fillRect(vr.x, vr.y, vr.w, vr.h);
    // Pulsing disco spotlights
    for (let i = 0; i < 3; i++) {
      const sx = vr.x + vr.w * (0.2 + i * 0.3 + Math.sin(g.elapsed * (0.9 + i * 0.3) + i) * 0.08);
      const sy = vr.y + vr.h * (0.28 + Math.cos(g.elapsed * 0.8 + i) * 0.06);
      const rad = unit * (0.28 + g.audioEnergy * 0.16);
      const spot = ctx.createRadialGradient(sx, sy, 2, sx, sy, rad);
      spot.addColorStop(0, colors[i] + '40');
      spot.addColorStop(1, colors[i] + '00');
      ctx.fillStyle = spot;
      ctx.fillRect(vr.x, vr.y, vr.w, vr.h);
    }
  } else if (g.beatPulse > 0.05) {
    // Subtle neon stage border pulse framing the center camera stage on beats
    ctx.strokeStyle = `rgba(255, 224, 130, ${(g.beatPulse * 0.42).toFixed(3)})`;
    ctx.lineWidth = Math.max(3, unit * 0.012);
    ctx.strokeRect(vr.x, vr.y, vr.w, vr.h);
  }

  // Left & Right Black Sidebars with real-time dancing neon ghost silhouettes (虚影)!
  if (layout.hasSidebars) {
    const leftDancer = g.dancers[0];
    const rightDancer = g.dancers[1] || g.dancers[0];
    drawSidebarWing(ctx, layout.leftBar, 'left', leftDancer, g, layout.nativeBlackBars);
    drawSidebarWing(ctx, layout.rightBar, 'right', rightDancer, g, layout.nativeBlackBars);
  }

  // Keep camera video clean: show only hand/foot snowflakes & frosty snow trails (no body/arm skeleton lines)

  // Frosty snow-ribbon tails (雪花拖尾) following hands (and feet in 4-point mode)
  const limbKeys = g.points === 4 ? ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] : ['leftHand', 'rightHand'];
  for (const st of g.dancers) {
    const col = colors[st.id];
    for (const key of limbKeys) {
      const trail = st.trails[key];
      if (trail.length >= 2) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < trail.length; i++) {
          const a = trail[i - 1], b = trail[i];
          const frac = i / trail.length;
          const sq = frac * frac;
          // Outer subtle player-tinted frost aura
          ctx.strokeStyle = col;
          ctx.globalAlpha = sq * 0.24;
          ctx.lineWidth = Math.max(2, unit * 0.022 * frac);
          ctx.beginPath();
          ctx.moveTo(mx(a.x), my(a.y));
          ctx.lineTo(mx(b.x), my(b.y));
          ctx.stroke();
          // Icy frost-blue streak
          ctx.strokeStyle = '#b8eeff';
          ctx.globalAlpha = sq * 0.72;
          ctx.lineWidth = Math.max(1.5, unit * 0.010 * frac);
          ctx.beginPath();
          ctx.moveTo(mx(a.x), my(a.y));
          ctx.lineTo(mx(b.x), my(b.y));
          ctx.stroke();
          // Pure snow-white core
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = sq * 0.94;
          ctx.lineWidth = Math.max(1, unit * 0.0045 * frac);
          ctx.beginPath();
          ctx.moveTo(mx(a.x), my(a.y));
          ctx.lineTo(mx(b.x), my(b.y));
          ctx.stroke();
        }
      }
    }
  }
  ctx.globalAlpha = 1;

  // Drifting crystalline snow particles (飘散雪晶)
  for (const sp of g.starParticles) {
    const lifeFrac = clamp(sp.life / sp.maxLife, 0, 1);
    const twinkle = 0.62 + 0.38 * Math.sin(g.elapsed * sp.twinkle + sp.phase);
    const outerR = Math.max(2.6, sp.size * unit * (0.48 + 0.56 * lifeFrac) * twinkle);
    ctx.globalAlpha = lifeFrac * twinkle;
    drawSnowflake(ctx, mx(sp.x), my(sp.y), outerR, sp.rot, sp.color, outerR >= 6.5, Math.max(0.95, outerR * 0.14));
  }
  ctx.globalAlpha = 1;

  // Limb-pinned glowing snowflakes (手上与4点模式下脚上的定位雪花❄️)
  for (const st of g.dancers) {
    const col = colors[st.id];
    for (const key of limbKeys) {
      const pt = st.hands[key];
      if (!pt) continue;
      drawHandSnowflake(ctx, mx(pt.x), my(pt.y), unit, col, g.elapsed, g.beatPulse, st.handSpeed[key] || 0);
    }
  }

  // Floating praise popups ("跳得好!" etc.) strictly inside left & right black sidebars (NEVER blocking player!)
  drawSidebarPopups(ctx, layout, g, w, h, fullUnit);

  // Compact top-left corner song badge (sits cleanly inside left black bar when present!)
  const pad = clamp(fullUnit * 0.022, 8, 16);
  const topH = clamp(fullUnit * 0.054, 26, 34);
  const remain = formatTime(Math.max(0, g.duration - g.elapsed));
  const titleSize = clamp(fullUnit * 0.024, 11, 14);
  ctx.font = `700 ${titleSize}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
  const timeSuffix = ` · ${remain}`;
  const maxBadgeW = layout.hasSidebars && layout.leftBar && layout.leftBar.w >= 112
    ? Math.max(96, layout.leftBar.w - pad * 1.4)
    : Math.min(w * 0.36, 210);
  const innerPad = 16;
  const suffixW = ctx.measureText(timeSuffix).width;
  const maxNameW = Math.max(36, maxBadgeW - innerPad - suffixW);
  let shortTitle = `♪ ${g.songTitle}`;
  if (ctx.measureText(shortTitle).width > maxNameW) {
    while (shortTitle.length > 3 && ctx.measureText(shortTitle + '…').width > maxNameW) {
      shortTitle = shortTitle.slice(0, -1);
    }
    shortTitle += '…';
  }
  const badgeText = shortTitle + timeSuffix;
  const topW = Math.min(maxBadgeW, ctx.measureText(badgeText).width + innerPad);
  ctx.lineWidth = 1.2;
  panel(ctx, pad, pad, topW, topH, topH / 2, 'rgba(30,18,46,.76)', '#ffafd977');
  label(ctx, badgeText, pad + innerPad * 0.5, pad + topH / 2, titleSize, '#fff8fb', 'left', 700, topW - innerPad);

  // Live audio visualizer bars above score strip (centered inside center stage width)
  const footH = clamp(fullUnit * 0.135, 56, 82);
  const vizBaseY = h - footH - pad * 0.55;
  const barCount = 24;
  const barGap = 4;
  const vizMaxSpan = Math.max(160, vr.w - pad * 2);
  const barW = Math.max(3, Math.min(13, (vizMaxSpan - barGap * (barCount - 1)) / barCount));
  const vizW = barCount * barW + (barCount - 1) * barGap;
  const vizStartX = vr.x + (vr.w - vizW) / 2;
  for (let i = 0; i < barCount; i++) {
    let amp = 0.14;
    if (g.freqData) {
      amp = g.freqData[Math.min(g.freqData.length - 1, i + 1)] / 255;
    } else {
      amp = 0.25 + 0.55 * Math.abs(Math.sin(g.elapsed * 5 + i * 0.45));
    }
    const bh = Math.max(4, amp * clamp(fullUnit * 0.075, 20, 48));
    ctx.fillStyle = colors[i % colors.length];
    ctx.globalAlpha = 0.65;
    panel(ctx, vizStartX + i * (barW + barGap), vizBaseY - bh, barW, bh, barW / 2, colors[i % colors.length]);
  }
  ctx.globalAlpha = 1;

  // Bottom player scorecards with live energy bar, combo & grade
  const count = g.dancers.length;
  const gap = clamp(fullUnit * 0.018, 6, 12);
  const cardW = Math.min(230, (Math.max(220, vr.w) - pad * 2 - gap * (count - 1)) / count);
  const startX = vr.x + (vr.w - cardW * count - gap * (count - 1)) / 2;
  const cardY = h - footH - 6;
  const fz = clamp(fullUnit * 0.034, 12, 17);
  g.dancers.forEach((st, i) => {
    const x = startX + i * (cardW + gap);
    const col = colors[i];
    ctx.lineWidth = 1.6;
    panel(ctx, x, cardY, cardW, footH - 4, 14, 'rgba(30,19,46,.86)', col);
    const grade = gradeFor(st.score, Math.max(15, g.elapsed));
    label(ctx, `P${i + 1} · ${grade}`, x + 12, cardY + fz * 1.15, fz * 0.92, col, 'left', 850);
    label(ctx, `${st.score} 分`, x + cardW - 12, cardY + fz * 1.15, fz, '#ffffff', 'right', 850);
    const status = st.combo >= 2 ? `❄️ ${st.combo} 连击` : (g.points === 4 ? '挥动手脚 · 雪花随舞得分' : '挥动双手 · 雪花随舞得分');
    label(ctx, status, x + 12, cardY + fz * 2.35, Math.max(10, fz * 0.68), '#e3d5f5', 'left', 650, cardW - 24);
    // Live energy bar
    const bx = x + 12, by = cardY + footH - 16, bw = cardW - 24, bh = 6;
    panel(ctx, bx, by, bw, bh, 3, 'rgba(255,255,255,.18)');
    panel(ctx, bx, by, Math.max(bh, bw * clamp(st.energy, 0, 1)), bh, 3, col);
  });

  // Bottom song progress bar
  const prog = clamp(g.elapsed / Math.max(1, g.duration), 0, 1);
  ctx.fillStyle = '#453554';
  ctx.fillRect(0, h - 4, w, 4);
  ctx.fillStyle = '#ffe970';
  ctx.fillRect(0, h - 4, w * prog, 4);
  ctx.restore();
}

export {extractSongBeats};
export const freestyleGame = {
  start, update, draw, stop, pause, resume, unlockAudio, action, pointer,
  get scores() { return game?.dancers.map(d => d.score) || []; },
  get _stateForTest() {
    if (!game) return null;
    return {
      sidePopups: game.sidePopups.map(p => ({...p})),
      dancers: game.dancers.map(d => ({
        id: d.id,
        score: d.score,
        hasGhostPose: Boolean(d.ghostPose),
        ghostHistoryLen: d.ghostHistory.length
      }))
    };
  }
};
