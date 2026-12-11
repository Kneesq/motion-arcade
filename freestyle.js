import {panel} from './canvas-shapes.js';
import {
  listSongs, addSongFile, removeSong, getSongPreviewUrl, getSongStreamUrl,
  getSelectedSongId, setSelectedSongId, onLibraryChange, formatSongTime,
  getSongTrim, onTrimChange
} from './song-library.js?v=7';
import {mountSongTrimmer} from './song-trimmer.js?v=7';
import {mountSongListUI} from './song-list-ui.js?v=7';
import {enablePlaybackAudioSession, getSharedAudioContext, gameAudio} from './sound.js?v=10';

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
let decoded = null;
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
      if (song?.id !== match.id) decoded = null;
      song = match;
    } else if (song?.id === wantedId) {
      song = null;
      decoded = null;
    }
  } else if (song && !savedSongs.some(s => s.id === song.id)) {
    // Keep unsaved in-memory song only if persistence failed; otherwise clear.
    if (song.persisted) { song = null; decoded = null; }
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
      decoded = null;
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
        decoded = null;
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
        decoded = null;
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
    decoded = null;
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
    // Keep AirPlay Screen Mirroring audio synced with TV & bypass iOS Silent switch
    el.setAttribute('x-webkit-airplay', 'deny');
    el.setAttribute('disableremoteplayback', '');
    el.setAttribute('aria-hidden', 'true');
    el.disableRemotePlayback = true;
    el.preload = 'auto';
    el.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    songAudio = el;
  }
  if (document.body && !songAudio.isConnected) {
    document.body.appendChild(songAudio);
  }
  return songAudio;
}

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

function stopSource(source) {
  if (!source) return;
  try { source.stop(); } catch {}
  source.disconnect();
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
  const remaining = g.duration - g.elapsed;
  if (remaining <= 0.02) return;
  if (g.mediaEl) {
    seekAndPlayMedia(g);
    return;
  }
  const offset = (g.clipStart || 0) + g.elapsed;
  if (!g.buffer || !g.master || offset >= g.buffer.duration) return;
  const source = context.createBufferSource();
  source.buffer = g.buffer;
  source.connect(g.master);
  source.start(0, offset, Math.min(remaining, g.buffer.duration - offset));
  g.source = source;
}

function stop() {
  ++generation;
  if (!game) return;
  if (game.mediaEl) {
    try { game.mediaEl.pause(); } catch {}
  }
  stopSource(game.source);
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
const praises = ['炫酷舞姿!', '超燃律动!', '节奏满分!', '自由舞王!', '活力爆表!', '帅气连击!'];

function extractSongBeats(buffer, clipStart, duration) {
  const beats = [];
  if (!buffer) {
    // Built-in 124 BPM disco beat: strong downbeats every 2 beats
    const twoBeats = (60 / 124) * 2;
    for (let t = twoBeats * 1.5; t < duration - 0.35; t += twoBeats) {
      beats.push(Number(t.toFixed(3)));
    }
    return beats;
  }
  const sr = buffer.sampleRate || 44100;
  const chCount = Math.min(2, buffer.numberOfChannels || 1);
  const startIdx = Math.max(0, Math.floor(clipStart * sr));
  const endIdx = Math.min(buffer.length, Math.floor((clipStart + duration) * sr));
  const winSec = 0.025;
  const step = Math.max(1, Math.floor(sr * winSec));
  const totalWins = Math.floor((endIdx - startIdx) / step);
  if (totalWins < 10) {
    for (let t = 1.1; t < duration - 0.35; t += 0.96) beats.push(Number(t.toFixed(3)));
    return beats;
  }
  const ch0 = buffer.getChannelData(0);
  const ch1 = chCount > 1 ? buffer.getChannelData(1) : null;
  const energy = new Float32Array(totalWins);
  for (let w = 0; w < totalWins; w++) {
    const base = startIdx + w * step;
    let sum = 0;
    const stride = Math.max(1, Math.floor(step / 64));
    let n = 0;
    for (let i = 0; i < step; i += stride) {
      const s = ch1 ? (ch0[base + i] + ch1[base + i]) * 0.5 : ch0[base + i];
      sum += s * s;
      n++;
    }
    energy[w] = Math.sqrt(sum / Math.max(1, n));
  }
  const flux = new Float32Array(totalWins);
  for (let w = 1; w < totalWins; w++) {
    let prevSum = 0;
    const look = Math.min(w, 12);
    for (let k = 1; k <= look; k++) prevSum += energy[w - k];
    flux[w] = Math.max(0, energy[w] - prevSum / look);
  }
  const minGap = 0.82;
  let lastBeat = -1;
  for (let w = 2; w < totalWins - 2; w++) {
    const t = w * winSec;
    if (t < 0.95 || t > duration - 0.35) continue;
    if (t - lastBeat < minGap) continue;
    const v = flux[w];
    if (v <= 0.008 || energy[w] < 0.018) continue;
    if (v < flux[w - 1] || v < flux[w + 1]) continue;
    const lo = Math.max(0, w - 36), hi = Math.min(totalWins - 1, w + 36);
    let mean = 0;
    for (let k = lo; k <= hi; k++) mean += flux[k];
    mean /= (hi - lo + 1);
    let variance = 0;
    for (let k = lo; k <= hi; k++) {
      const d = flux[k] - mean;
      variance += d * d;
    }
    const std = Math.sqrt(variance / (hi - lo + 1));
    if (v > mean + std * 0.72) {
      beats.push(Number(t.toFixed(3)));
      lastBeat = t;
    }
  }
  const filled = [];
  let cursor = 1.05;
  for (const b of beats) {
    while (b - cursor > 1.85) {
      filled.push(Number(cursor.toFixed(3)));
      cursor += 1.02;
    }
    filled.push(b);
    cursor = b + 1.02;
  }
  while (duration - 0.45 - cursor > 0.2) {
    filled.push(Number(cursor.toFixed(3)));
    cursor += 1.02;
  }
  return filled;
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
    const life = 0.44 + Math.random() * 0.38;
    g.starParticles.push({
      x: x0 + dx * f + jitter,
      y: y0 + dy * f + (Math.random() - 0.5) * 0.014,
      vx: -dx * (0.4 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.08,
      vy: -dy * (0.4 + Math.random() * 0.8) + 0.03 + Math.random() * 0.07,
      size: 0.0055 + Math.random() * 0.0085 + Math.min(0.005, speed * 0.004),
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 6,
      points: i % 2 === 0 ? 4 : 5,
      color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#fff3a6' : color,
      life, maxLife: life,
      twinkle: 10 + Math.random() * 14,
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
  st.praise = labelText + (mult > 1 ? ` ×${mult}` : '') + ` +${pts}`;
  st.praiseAt = g.elapsed;
  st.praisePos = {x: clamp(px, 0.15, 0.85), y: clamp(py, 0.18, 0.72)};
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.3;
    const v = 0.12 + Math.random() * 0.18;
    const life = 0.45 + Math.random() * 0.3;
    g.starParticles.push({
      x: px, y: py,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      size: 0.007 + Math.random() * 0.009,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 8,
      points: i % 2 === 0 ? 5 : 4,
      color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#ffe875' : colors[st.id],
      life, maxLife: life,
      twinkle: 12 + Math.random() * 12,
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
  let buffer = null;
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
  const beatSchedule = extractSongBeats(buffer, clipStart, duration);
  game = {
    master, analyser, freqData, buffer, mediaEl, clock,
    noise: master ? createNoiseBuffer(context) : null,
    songTitle: selected ? selected.name : '内置动感节拍',
    hasSong: Boolean(selected), source: null,
    clipStart, duration, points: Number(options.points) === 4 ? 4 : 2,
    elapsed: 0, origin: clock(), paused: false, nextStep: 0,
    audioEnergy: 0, beatPulse: 0,
    beatSchedule, nextBeatIdx: 0,
    dancers: Array.from({length: count}, (_, id) => makeDancerState(id, count)),
    starParticles: [],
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
  if (g.master && !g.buffer && !g.mediaEl && context) {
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
        const labelText = onBeat ? '✨ 踩中节拍!' : praises[(st.moves + st.id) % praises.length];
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
      st.energy = clamp(st.energy * Math.exp(-dt * 1.8) + totalSpeed * dt * 0.30, 0, 1.5);
    }
  }

  // Decay trails, combos & star particles
  for (const st of g.dancers) {
    if (g.elapsed - st.lastMoveAt > 4.2) st.combo = 0;
    for (const key of limbKeys) {
      st.trails[key] = st.trails[key].filter(pt => g.elapsed - pt.t < 0.46);
    }
  }

  for (const sp of g.starParticles) {
    sp.x += sp.vx * dt;
    sp.y += sp.vy * dt;
    sp.vx *= Math.exp(-dt * 2.2);
    sp.vy = sp.vy * Math.exp(-dt * 1.8) + 0.10 * dt;
    sp.rot += sp.vrot * dt;
    sp.life -= dt;
  }
  g.starParticles = g.starParticles.filter(sp => sp.life > 0);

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
  stopSource(g.source);
  g.source = null;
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

function drawStar(ctx, x, y, outerR, innerR, points, rot, fill, strokeColor, lineWidth = 1.5) {
  ctx.beginPath();
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rot + (Math.PI * i) / points - Math.PI / 2;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (strokeColor) {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function drawHandStar(ctx, x, y, unit, color, elapsed, beatPulse, speed) {
  const boost = 1 + beatPulse * 0.14 + Math.min(0.20, speed * 0.15);
  const outerR = clamp(unit * 0.019, 8, 14) * boost;
  const innerR = outerR * 0.44;
  ctx.save();
  // Compact radial starlight aura
  const halo = ctx.createRadialGradient(x, y, outerR * 0.1, x, y, outerR * 1.9);
  halo.addColorStop(0, '#ffffffdd');
  halo.addColorStop(0.4, '#fff09999');
  halo.addColorStop(0.75, color + '44');
  halo.addColorStop(1, color + '00');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, outerR * 1.9, 0, Math.PI * 2);
  ctx.fill();

  // Twinkling 4-point cross flare rays behind main star
  const flareRot = elapsed * 1.8;
  drawStar(ctx, x, y, outerR * 1.38, outerR * 0.13, 4, flareRot, 'rgba(255, 250, 210, 0.72)');
  // Main rotating 5-point golden-white star pinned onto the hand
  const rot = elapsed * 2.4;
  drawStar(ctx, x, y, outerR, innerR, 5, rot, '#fff5a8', color, Math.max(1.2, outerR * 0.11));
  // Bright white inner star core
  drawStar(ctx, x, y, outerR * 0.54, innerR * 0.50, 5, rot, '#ffffff');
  ctx.restore();
}

function draw(ctx, {w, h, cameraVisible, players = []}) {
  const g = game;
  if (!g || !w || !h) return;
  const unit = Math.min(w, h);
  ctx.save();

  // Studio disco backdrop when in demo/touch mode (no camera)
  if (!cameraVisible) {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#1e0f38');
    bg.addColorStop(0.55, '#541b58');
    bg.addColorStop(1, '#1d0f32');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    // Pulsing disco spotlights
    for (let i = 0; i < 3; i++) {
      const sx = w * (0.2 + i * 0.3 + Math.sin(g.elapsed * (0.9 + i * 0.3) + i) * 0.08);
      const sy = h * (0.28 + Math.cos(g.elapsed * 0.8 + i) * 0.06);
      const rad = unit * (0.28 + g.audioEnergy * 0.16);
      const spot = ctx.createRadialGradient(sx, sy, 2, sx, sy, rad);
      spot.addColorStop(0, colors[i] + '40');
      spot.addColorStop(1, colors[i] + '00');
      ctx.fillStyle = spot;
      ctx.fillRect(0, 0, w, h);
    }
  } else if (g.beatPulse > 0.05) {
    // Subtle neon stage border pulse over live camera on beats
    ctx.strokeStyle = `rgba(255, 224, 130, ${(g.beatPulse * 0.42).toFixed(3)})`;
    ctx.lineWidth = Math.max(3, unit * 0.014);
    ctx.strokeRect(0, 0, w, h);
  }

  // Subtle glowing skeleton overlay on active camera players
  for (const p of players) {
    const col = colors[p.id] || '#ffffff';
    const pairs = [
      [p.leftShoulder, p.rightShoulder], [p.leftShoulder, p.leftHand],
      [p.rightShoulder, p.rightHand], [p.leftShoulder, p.leftHip],
      [p.rightShoulder, p.rightHip], [p.leftHip, p.rightHip]
    ];
    if (g.points === 4) pairs.push([p.leftHip, p.leftFoot], [p.rightHip, p.rightFoot]);
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.32;
    ctx.lineWidth = Math.max(2, unit * 0.006);
    ctx.lineCap = 'round';
    for (const [a, b] of pairs) {
      if (!a || !b || a.score < 0.4 || b.score < 0.4) continue;
      ctx.beginPath();
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // Shooting-star meteor tails (流星拖尾) following hands (and feet in 4-point mode)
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
          // Outer neon meteor aura
          ctx.strokeStyle = col;
          ctx.globalAlpha = sq * 0.28;
          ctx.lineWidth = Math.max(2, unit * 0.022 * frac);
          ctx.beginPath();
          ctx.moveTo(a.x * w, a.y * h);
          ctx.lineTo(b.x * w, b.y * h);
          ctx.stroke();
          // Warm starlight golden streak
          ctx.strokeStyle = '#ffef99';
          ctx.globalAlpha = sq * 0.70;
          ctx.lineWidth = Math.max(1.5, unit * 0.010 * frac);
          ctx.beginPath();
          ctx.moveTo(a.x * w, a.y * h);
          ctx.lineTo(b.x * w, b.y * h);
          ctx.stroke();
          // Pure white meteor core
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = sq * 0.92;
          ctx.lineWidth = Math.max(1, unit * 0.0045 * frac);
          ctx.beginPath();
          ctx.moveTo(a.x * w, a.y * h);
          ctx.lineTo(b.x * w, b.y * h);
          ctx.stroke();
        }
      }
    }
  }
  ctx.globalAlpha = 1;

  // Sparkling shooting-star particles (流星碎星)
  for (const sp of g.starParticles) {
    const lifeFrac = clamp(sp.life / sp.maxLife, 0, 1);
    const twinkle = 0.58 + 0.42 * Math.sin(g.elapsed * sp.twinkle + sp.phase);
    const outerR = Math.max(2, sp.size * unit * (0.45 + 0.55 * lifeFrac) * twinkle);
    const innerR = outerR * (sp.points === 4 ? 0.28 : 0.45);
    ctx.save();
    ctx.globalAlpha = lifeFrac * twinkle;
    drawStar(ctx, sp.x * w, sp.y * h, outerR, innerR, sp.points, sp.rot, sp.color);
    ctx.restore();
  }

  // Limb-pinned glowing stars (手上与4点模式下脚上的定位闪亮小星星)
  for (const st of g.dancers) {
    const col = colors[st.id];
    for (const key of limbKeys) {
      const pt = st.hands[key];
      if (!pt) continue;
      drawHandStar(ctx, pt.x * w, pt.y * h, unit, col, g.elapsed, g.beatPulse, st.handSpeed[key] || 0);
    }
  }

  // Floating beat-hit praise popups
  for (const st of g.dancers) {
    const dtPraise = g.elapsed - st.praiseAt;
    if (dtPraise < 0 || dtPraise > 0.95 || !st.praise) continue;
    const t = dtPraise / 0.95;
    const px = st.praisePos.x * w;
    const py = st.praisePos.y * h - unit * 0.07 * t;
    const fz = clamp(unit * 0.048, 16, 28);
    ctx.save();
    ctx.globalAlpha = 1 - t * t;
    ctx.font = `850 ${fz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
    const tw = ctx.measureText(st.praise).width + fz * 1.1;
    panel(ctx, px - tw / 2, py - fz * 0.72, tw, fz * 1.44, fz * 0.72, 'rgba(34,20,52,.88)', '#ffe970');
    label(ctx, st.praise, px, py, fz * 0.85, '#fff5a6', 'center', 850);
    ctx.restore();
  }

  // Compact top-left corner song badge so center camera view stays completely clear
  const pad = clamp(unit * 0.022, 8, 16);
  const topH = clamp(unit * 0.056, 26, 34);
  const remain = formatTime(Math.max(0, g.duration - g.elapsed));
  const titleSize = clamp(unit * 0.025, 11, 14);
  ctx.font = `700 ${titleSize}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
  const timeSuffix = ` · ${remain}`;
  const maxBadgeW = Math.min(w * 0.36, 210);
  const innerPad = 18;
  const suffixW = ctx.measureText(timeSuffix).width;
  const maxNameW = Math.max(40, maxBadgeW - innerPad - suffixW);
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
  panel(ctx, pad, pad, topW, topH, topH / 2, 'rgba(30,18,46,.68)', '#ffafd977');
  label(ctx, badgeText, pad + innerPad * 0.5, pad + topH / 2, titleSize, '#fff8fb', 'left', 700, topW - innerPad);

  // Live audio visualizer bars above score strip
  const footH = clamp(unit * 0.145, 58, 86);
  const vizBaseY = h - footH - pad * 0.6;
  const barCount = 24;
  const barGap = 4;
  const barW = Math.max(3, Math.min(14, (w - pad * 2 - barGap * (barCount - 1)) / barCount));
  const vizW = barCount * barW + (barCount - 1) * barGap;
  const vizStartX = (w - vizW) / 2;
  for (let i = 0; i < barCount; i++) {
    let amp = 0.14;
    if (g.freqData) {
      amp = g.freqData[Math.min(g.freqData.length - 1, i + 1)] / 255;
    } else {
      amp = 0.25 + 0.55 * Math.abs(Math.sin(g.elapsed * 5 + i * 0.45));
    }
    const bh = Math.max(4, amp * clamp(unit * 0.085, 22, 54));
    ctx.fillStyle = colors[i % colors.length];
    ctx.globalAlpha = 0.68;
    panel(ctx, vizStartX + i * (barW + barGap), vizBaseY - bh, barW, bh, barW / 2, colors[i % colors.length]);
  }
  ctx.globalAlpha = 1;

  // Bottom player scorecards with live energy bar, combo & grade
  const count = g.dancers.length;
  const gap = clamp(unit * 0.018, 6, 12);
  const cardW = Math.min(240, (w - pad * 2 - gap * (count - 1)) / count);
  const startX = (w - cardW * count - gap * (count - 1)) / 2;
  const cardY = h - footH - 6;
  const fz = clamp(unit * 0.036, 12, 18);
  g.dancers.forEach((st, i) => {
    const x = startX + i * (cardW + gap);
    const col = colors[i];
    ctx.lineWidth = 1.6;
    panel(ctx, x, cardY, cardW, footH - 4, 14, 'rgba(30,19,46,.86)', col);
    const grade = gradeFor(st.score, Math.max(15, g.elapsed));
    label(ctx, `P${i + 1} · ${grade}`, x + 12, cardY + fz * 1.15, fz * 0.92, col, 'left', 850);
    label(ctx, `${st.score} 分`, x + cardW - 12, cardY + fz * 1.15, fz, '#ffffff', 'right', 850);
    const status = st.combo >= 2 ? `⭐ ${st.combo} 连击` : (g.points === 4 ? '挥动手脚 · 流星随舞得分' : '挥动双手 · 流星随舞得分');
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
  get scores() { return game?.dancers.map(d => d.score) || []; }
};
