import {panel} from './canvas-shapes.js';
import {
  listSongs, addSongFile, removeSong, getSongPreviewUrl, getSongBuffer,
  getSelectedSongId, setSelectedSongId, onLibraryChange, formatSongTime,
  getSongTrim, onTrimChange
} from './song-library.js?v=5';
import {mountSongTrimmer} from './song-trimmer.js?v=5';
import {enablePlaybackAudioSession} from './sound.js?v=5';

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
  function refreshSong(syncTrimmer = true) {
    songLabel.textContent = song ? song.name + ' · ' + describeSongTiming(song) : '内置动感节拍 · ' + settings.duration + ' 秒';
    defaultBtn.hidden = !song;
    durSelect.closest('.de-timing').hidden = Boolean(song);
    savedWrap.hidden = savedSongs.length === 0;
    savedList.replaceChildren(...savedSongs.map(item => {
      const wrap = document.createElement('span');
      wrap.className = 'de-saved-item';
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'de-saved-pick';
      pick.dataset.pick = item.id;
      pick.setAttribute('aria-pressed', String(song?.id === item.id));
      const itemTrim = getSongTrim(item);
      const timeTag = itemTrim.trimmed ? `${formatTime(itemTrim.start)}–${formatTime(itemTrim.end)}` : formatTime(item.duration);
      pick.textContent = (item.cloud ? '☁ ' : '♪ ') + item.name + ' (' + timeTag + ')';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'de-saved-del';
      del.dataset.del = item.id;
      del.dataset.path = item.storagePath || '';
      del.setAttribute('aria-label', '删除 ' + item.name);
      del.textContent = '×';
      wrap.append(pick, del);
      return wrap;
    }));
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

  listen(savedList, 'click', async e => {
    const pickBtn = e.target.closest('[data-pick]');
    if (pickBtn) {
      const found = savedSongs.find(s => s.id === pickBtn.dataset.pick);
      if (found) {
        song = found;
        decoded = null;
        setSelectedSongId('freestyle', found.id);
        refreshSong();
        notify('已选择「' + found.name + '」，可直接开始热舞！');
      }
      return;
    }
    const delBtn = e.target.closest('[data-del]');
    if (delBtn) {
      const id = delBtn.dataset.del;
      const path = delBtn.dataset.path || '';
      if (song?.id === id) {
        song = null;
        decoded = null;
        setSelectedSongId('freestyle', '');
      }
      await removeSong(id, path).catch(() => {});
      await syncSongs();
      notify('已从云端歌单中移除该歌曲。');
    }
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
          ? `☁ 已上传「${lastRecord.name}」到云端歌单，其他设备浏览器打开即可直接播放！`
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
      listeners.forEach(off => off());
      editor = null;
    }
  };
  refreshSong();
  syncSongs();
}

function getContext() {
  if (!context) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) context = new AudioCtx();
  }
  return context;
}

async function unlockAudio() {
  enablePlaybackAudioSession();
  const ctx = getContext();
  if (!ctx) return false;
  try {
    if (ctx.state !== 'running') {
      const resumed = ctx.resume().catch(() => {});
      const silent = ctx.createBufferSource();
      silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      silent.connect(ctx.destination);
      silent.onended = () => silent.disconnect();
      silent.start();
      await Promise.race([resumed, new Promise(r => setTimeout(r, 300))]);
    }
    return ctx.state === 'running';
  } catch { return false; }
}

function stopSource(source) {
  if (!source) return;
  try { source.stop(); } catch {}
  source.disconnect();
}

function attachMusic(g) {
  const remaining = g.duration - g.elapsed;
  const offset = (g.clipStart || 0) + g.elapsed;
  if (!g.buffer || !g.master || remaining <= 0.02 || offset >= g.buffer.duration) return;
  const source = context.createBufferSource();
  source.buffer = g.buffer;
  source.connect(g.master);
  source.start(0, offset, Math.min(remaining, g.buffer.duration - offset));
  g.source = source;
}

function stop() {
  ++generation;
  if (!game) return;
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

const BEAT_LEAD = 1.08;
const BEAT_WINDOW_PERFECT = 0.11;
const BEAT_WINDOW_GREAT = 0.24;
const NODE_VISUAL_R = 0.068;
const NODE_HIT_R = 0.098;
const MAX_STAR_PARTICLES = 180;

// Choreographed dance arc offsets around the player's zone so waving both hands feels natural
const nodeOffsets = [
  {dx: -0.30, y: 0.30}, {dx: 0.30, y: 0.30},
  {dx: -0.34, y: 0.48}, {dx: 0.34, y: 0.48},
  {dx: -0.20, y: 0.23}, {dx: 0.20, y: 0.23},
  {dx: -0.28, y: 0.54}, {dx: 0.28, y: 0.54}
];

function extractSongBeats(buffer, clipStart, duration) {
  const beats = [];
  if (!buffer) {
    // Built-in 124 BPM disco beat: spawn a rhythm node every 2 beats (strong downbeats)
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
  // Onset flux = positive energy increase over short trailing average
  const flux = new Float32Array(totalWins);
  for (let w = 1; w < totalWins; w++) {
    let prevSum = 0;
    const look = Math.min(w, 12);
    for (let k = 1; k <= look; k++) prevSum += energy[w - k];
    flux[w] = Math.max(0, energy[w] - prevSum / look);
  }
  // Adaptive peak picking with danceable minimum beat spacing (~0.82s)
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
  // Fill quiet gaps (> 1.85s) so every section of the song stays engaging and rhythmic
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
    id, score: 0, energy: 0, combo: 0, maxCombo: 0,
    moves: 0, beatHits: 0, lastMoveAt: -9,
    prev: null,
    hands: {leftHand: null, rightHand: null},
    handSpeed: {leftHand: 0, rightHand: 0},
    trails: {leftHand: [], rightHand: [], leftFoot: [], rightFoot: []},
    anchor: {x: cx, y: 0.46, span: 0.28},
    demoTarget: null, demoActiveUntil: -9,
    demoHands: {
      leftHand: {x: clamp(cx - 0.14, 0.12, 0.88), y: 0.44},
      rightHand: {x: clamp(cx + 0.14, 0.12, 0.88), y: 0.44}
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
    const jitter = (Math.random() - 0.5) * 0.018;
    const life = 0.48 + Math.random() * 0.42;
    g.starParticles.push({
      x: x0 + dx * f + jitter,
      y: y0 + dy * f + (Math.random() - 0.5) * 0.018,
      vx: -dx * (0.4 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.09,
      vy: -dy * (0.4 + Math.random() * 0.8) + 0.04 + Math.random() * 0.08,
      size: 0.008 + Math.random() * 0.012 + Math.min(0.008, speed * 0.006),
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

function spawnBeatExplosion(g, x, y, color, perfect) {
  g.rings.push({
    x, y, color: perfect ? '#fff29c' : color,
    life: 0.52, maxLife: 0.52,
    r0: NODE_VISUAL_R * 0.85, r1: NODE_VISUAL_R * (perfect ? 2.8 : 2.2)
  });
  const burstCount = perfect ? 20 : 14;
  for (let i = 0; i < burstCount; i++) {
    const a = (Math.PI * 2 * i) / burstCount + (Math.random() - 0.5) * 0.25;
    const v = 0.16 + Math.random() * 0.26;
    const life = 0.55 + Math.random() * 0.35;
    g.starParticles.push({
      x, y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      size: 0.011 + Math.random() * 0.014,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 9,
      points: i % 2 === 0 ? 5 : 4,
      color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#ffe875' : color,
      life, maxLife: life,
      twinkle: 14 + Math.random() * 12,
      phase: Math.random() * Math.PI * 2
    });
  }
  if (g.starParticles.length > MAX_STAR_PARTICLES) {
    g.starParticles.splice(0, g.starParticles.length - MAX_STAR_PARTICLES);
  }
}

function awardBeatHit(g, st, node, perfect) {
  const mult = st.combo >= 20 ? 4 : st.combo >= 12 ? 3 : st.combo >= 5 ? 2 : 1;
  const basePts = perfect ? 50 : 30;
  const pts = Math.round(basePts * mult);
  st.score += pts;
  st.moves++;
  st.beatHits++;
  st.combo++;
  if (st.combo > st.maxCombo) st.maxCombo = st.combo;
  st.lastMoveAt = g.elapsed;
  st.energy = clamp(st.energy + (perfect ? 0.55 : 0.38), 0, 1.5);
  node.hit = true;
  node.hitAtActual = g.elapsed;
  node.hitQuality = perfect ? 'perfect' : 'great';
  const title = perfect ? '✨ 完美节拍!' : '⭐ 踩中节拍!';
  st.praise = title + (mult > 1 ? ` ×${mult}` : '') + ` +${pts}`;
  st.praiseAt = g.elapsed;
  st.praisePos = {x: clamp(node.x, 0.15, 0.85), y: clamp(node.y - 0.08, 0.18, 0.72)};
  spawnBeatExplosion(g, node.x, node.y, colors[st.id], perfect);
  g.onSfx?.('star', st.id);
}

function spawnBeatNodesForTime(g, hitAt, beatIndex) {
  const count = g.dancers.length;
  for (let id = 0; id < count; id++) {
    const st = g.dancers[id];
    const zoneMin = id / count;
    const zoneMax = (id + 1) / count;
    const zoneW = zoneMax - zoneMin;
    const pattern = nodeOffsets[(beatIndex + id * 3) % nodeOffsets.length];
    const padX = Math.min(0.11, zoneW * 0.18);
    // Anchor around the player's tracked position if available, staying cleanly inside their lane
    const baseCenter = clamp(st.anchor.x, zoneMin + padX, zoneMax - padX);
    const spreadX = Math.min(zoneW * 0.42, Math.max(0.16, st.anchor.span * 1.15));
    const jitterX = (Math.random() - 0.5) * 0.04;
    const jitterY = (Math.random() - 0.5) * 0.04;
    const x = clamp(baseCenter + pattern.dx * (spreadX / 0.32) + jitterX, zoneMin + padX, zoneMax - padX);
    const y = clamp(pattern.y + jitterY, 0.20, 0.64);
    g.beatNodes.push({
      id: g.nextNodeId++,
      playerId: id,
      x, y,
      r: NODE_VISUAL_R * (count === 1 ? 1 : count === 2 ? 0.88 : 0.76),
      spawnAt: hitAt - BEAT_LEAD,
      hitAt,
      hover: false,
      hoverSince: -9,
      hit: false,
      hitAtActual: -9,
      hitQuality: null,
      missed: false,
      missAt: -9
    });
  }
}

async function start(options = {}) {
  stop();
  const rev = generation;
  editor?.stopPreview();
  if (mediaLoading) throw Error('歌曲正在读取，请稍后再开始。');
  const audible = options.soundEnabled !== false;
  await Promise.all([audible ? unlockAudio() : undefined, restoreSong()]);
  if (generation !== rev) return;
  const selected = song;
  let buffer = null;
  if (selected && audible) {
    if (decoded?.songId === selected.id) buffer = decoded.buffer;
    else {
      const bytes = await getSongBuffer(selected);
      if (generation !== rev) return;
      try {
        buffer = await new Promise((resolve, reject) => context.decodeAudioData(bytes, resolve, reject));
      } catch {
        throw Error('此浏览器无法解码这首歌。请选择 MP3 或 M4A，或切换到内置节拍。');
      }
      if (generation !== rev) return;
      if (song?.id === selected.id) decoded = {songId: selected.id, buffer};
    }
  }
  const count = clamp(Number(options.players) || 1, 1, 4);
  const master = audible && context ? context.createGain() : null;
  let analyser = null, freqData = null;
  if (master) {
    analyser = context.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    master.connect(analyser);
    analyser.connect(context.destination);
    freqData = new Uint8Array(analyser.frequencyBinCount);
  }
  const clock = audible && context ? () => context.currentTime : () => performance.now() / 1000;
  const fullDuration = buffer?.duration ?? selected?.duration ?? settings.duration;
  const trim = selected ? getSongTrim(selected, fullDuration) : null;
  const clipStart = trim ? trim.start : 0;
  const duration = trim ? Math.max(0.5, trim.end - trim.start) : fullDuration;
  const beatSchedule = extractSongBeats(buffer, clipStart, duration);
  game = {
    master, analyser, freqData, buffer, clock,
    noise: master ? createNoiseBuffer(context) : null,
    songTitle: selected ? selected.name : '内置动感节拍',
    hasSong: Boolean(selected), source: null,
    clipStart, duration, points: Number(options.points) === 4 ? 4 : 2,
    elapsed: 0, origin: clock(), paused: false, nextStep: 0,
    audioEnergy: 0, beatPulse: 0, aspect: 1.6,
    beatSchedule, nextBeatIdx: 0, nextNodeId: 1,
    beatNodes: [],
    dancers: Array.from({length: count}, (_, id) => makeDancerState(id, count)),
    starParticles: [],
    rings: [],
    onSfx: options.onSfx,
    onFinish: options.onFinish
  };
  attachMusic(game);
}

function tickTime(g) {
  return g.paused ? g.elapsed : Math.min(g.duration, Math.max(0, g.clock() - g.origin));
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
  if (frame.w > 0 && frame.h > 0) g.aspect = frame.w / frame.h;
  g.elapsed = tickTime(g);

  // Built-in upbeat groove if user didn't upload a song
  if (g.master && !g.buffer) {
    const eighth = 60 / 124 / 2;
    const curr = Math.floor(g.elapsed / eighth);
    g.nextStep = Math.max(g.nextStep, curr);
    while (g.nextStep * eighth <= g.elapsed + 0.12 && g.nextStep * eighth < g.duration) {
      discoBeat(g, Math.max(context.currentTime + 0.004, g.origin + g.nextStep * eighth), g.nextStep++);
    }
  }

  // Spawn upcoming beat nodes ahead of each song beat
  while (g.nextBeatIdx < g.beatSchedule.length && g.beatSchedule[g.nextBeatIdx] - BEAT_LEAD <= g.elapsed) {
    spawnBeatNodesForTime(g, g.beatSchedule[g.nextBeatIdx], g.nextBeatIdx);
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
  for (const node of g.beatNodes) {
    if (!node.hit && !node.missed && Math.abs(g.elapsed - node.hitAt) < 0.04) {
      g.beatPulse = Math.max(g.beatPulse, 1);
    }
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
      if (p.center) {
        st.anchor.x += (p.center.x - st.anchor.x) * Math.min(1, dt * 3);
        st.anchor.y += (p.center.y - st.anchor.y) * Math.min(1, dt * 3);
      }
      if (p.leftShoulder?.score >= 0.35 && p.rightShoulder?.score >= 0.35) {
        const span = Math.hypot(p.leftShoulder.x - p.rightShoulder.x, p.leftShoulder.y - p.rightShoulder.y);
        st.anchor.span += (clamp(span * 1.4, 0.18, 0.36) - st.anchor.span) * Math.min(1, dt * 3);
      }
      const currPts = {};
      let handEnergy = 0;
      for (const key of limbKeys) {
        const pt = p[key];
        if (!pt || pt.score < 0.35 || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
          if (key === 'leftHand' || key === 'rightHand') st.hands[key] = null;
          continue;
        }
        currPts[key] = {x: pt.x, y: pt.y};
        if (key === 'leftHand' || key === 'rightHand') {
          handEnergy += updateHandTrail(g, st, key, pt, dt);
        } else {
          st.trails[key].push({x: pt.x, y: pt.y, t: g.elapsed, speed: 0});
          if (st.trails[key].length > 14) st.trails[key].shift();
        }
      }
      st.prev = currPts;
      st.energy = clamp(st.energy * Math.exp(-dt * 1.8) + handEnergy * dt * 0.45, 0, 1.5);
    }
    for (const st of g.dancers) {
      if (!seen.has(st.id)) {
        st.hands.leftHand = null;
        st.hands.rightHand = null;
        st.energy *= Math.exp(-dt * 2.2);
      }
    }
  } else {
    // Demo / touch mode: smooth dual star-hands following pointer or dancing in graceful waves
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
      const eL = updateHandTrail(g, st, 'leftHand', currPts.leftHand, dt);
      const eR = updateHandTrail(g, st, 'rightHand', currPts.rightHand, dt);
      st.prev = currPts;
      st.energy = clamp(st.energy * Math.exp(-dt * 1.8) + (eL + eR) * dt * 0.35, 0, 1.5);
    }
  }

  // Evaluate beat nodes: score when player's hand lands/holds on the node right on the song's beat!
  const aspectX = Math.max(1, g.aspect);
  const aspectY = Math.max(1, 1 / g.aspect);
  for (const node of g.beatNodes) {
    if (node.hit || node.missed) continue;
    const st = g.dancers[node.playerId];
    if (!st) continue;
    const hitR = (node.r / NODE_VISUAL_R) * NODE_HIT_R;
    let inside = false;
    for (const key of ['leftHand', 'rightHand']) {
      const h = st.hands[key];
      if (!h) continue;
      const d = Math.hypot((h.x - node.x) * aspectX, (h.y - node.y) * aspectY);
      if (d <= hitR) {
        inside = true;
        break;
      }
    }
    const wasHover = node.hover;
    node.hover = inside;
    if (inside && !wasHover) node.hoverSince = g.elapsed;
    if (!inside) node.hoverSince = -9;

    const delta = g.elapsed - node.hitAt;
    if (inside) {
      // If hand was already parked/waiting on the node, trigger right on the beat!
      const parked = node.hoverSince >= 0 && node.hoverSince < node.hitAt - 0.14;
      if (parked && delta >= -0.05 && delta <= BEAT_WINDOW_GREAT) {
        awardBeatHit(g, st, node, true);
      } else if (!parked && Math.abs(delta) <= BEAT_WINDOW_GREAT) {
        awardBeatHit(g, st, node, Math.abs(delta) <= BEAT_WINDOW_PERFECT);
      }
    } else if (delta > BEAT_WINDOW_GREAT) {
      node.missed = true;
      node.missAt = g.elapsed;
    }
  }
  g.beatNodes = g.beatNodes.filter(n => {
    if (n.hit) return g.elapsed - n.hitAtActual < 0.45;
    if (n.missed) return g.elapsed - n.missAt < 0.28;
    return true;
  });

  // Decay trails, combos, star particles & shockwave rings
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

  for (const rg of g.rings) rg.life -= dt;
  g.rings = g.rings.filter(rg => rg.life > 0);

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
    // Immediate snap + meteor flare on direct tap/click
    const prev = st.demoHands.rightHand;
    emitMeteorStars(g, prev.x, prev.y, nx, ny, colors[st.id], 2.2, 10);
    st.demoHands.rightHand.x = nx;
    st.demoHands.rightHand.y = ny;
    st.hands.rightHand = {x: nx, y: ny};
    // Check if tapping a beat node inside its beat window
    const aspectX = Math.max(1, g.aspect);
    const aspectY = Math.max(1, 1 / g.aspect);
    for (const node of g.beatNodes) {
      if (node.hit || node.missed || node.playerId !== id) continue;
      const hitR = (node.r / NODE_VISUAL_R) * NODE_HIT_R * 1.15;
      const d = Math.hypot((nx - node.x) * aspectX, (ny - node.y) * aspectY);
      const delta = Math.abs(g.elapsed - node.hitAt);
      if (d <= hitR && delta <= BEAT_WINDOW_GREAT + 0.08) {
        awardBeatHit(g, st, node, delta <= BEAT_WINDOW_PERFECT + 0.03);
        break;
      }
    }
  }
}

function action(id) {
  const g = game;
  if (!g || g.paused) return;
  const st = g.dancers[id];
  if (!st) return;
  // Find the nearest upcoming/active beat node for this player and sweep the star hand to it!
  let target = null;
  let bestDelta = Infinity;
  for (const node of g.beatNodes) {
    if (node.hit || node.missed || node.playerId !== id) continue;
    const d = Math.abs(node.hitAt - g.elapsed);
    if (d < bestDelta) {
      bestDelta = d;
      target = node;
    }
  }
  if (target) {
    pointer(target.x, target.y, id, bestDelta <= BEAT_WINDOW_GREAT + 0.10);
  } else {
    const px = (st.id + 0.5) / g.dancers.length + (Math.random() - 0.5) * 0.24;
    const py = 0.34 + (Math.random() - 0.5) * 0.16;
    pointer(px, py, id, true);
  }
}

function pause() {
  const g = game;
  if (!g || g.paused) return;
  g.elapsed = tickTime(g);
  g.paused = true;
  stopSource(g.source);
  g.source = null;
}

async function resume() {
  const g = game;
  if (!g || !g.paused) return;
  if (g.master) await unlockAudio();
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
  const boost = 1 + beatPulse * 0.22 + Math.min(0.32, speed * 0.22);
  const outerR = clamp(unit * 0.036, 14, 26) * boost;
  const innerR = outerR * 0.44;
  ctx.save();
  // Soft radial starlight aura
  const halo = ctx.createRadialGradient(x, y, outerR * 0.1, x, y, outerR * 2.5);
  halo.addColorStop(0, '#ffffffdd');
  halo.addColorStop(0.35, '#fff099aa');
  halo.addColorStop(0.7, color + '55');
  halo.addColorStop(1, color + '00');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, outerR * 2.5, 0, Math.PI * 2);
  ctx.fill();

  // Twinkling 4-point cross flare rays behind main star
  const flareRot = elapsed * 1.8;
  drawStar(ctx, x, y, outerR * 1.48, outerR * 0.14, 4, flareRot, 'rgba(255, 250, 210, 0.72)');
  // Main rotating 5-point golden-white star pinned onto the hand
  const rot = elapsed * 2.4;
  drawStar(ctx, x, y, outerR, innerR, 5, rot, '#fff5a8', color, Math.max(1.8, outerR * 0.12));
  // Bright white inner star core
  drawStar(ctx, x, y, outerR * 0.56, innerR * 0.52, 5, rot, '#ffffff');
  ctx.restore();
}

function drawBeatNodes(ctx, w, h, unit, g) {
  const count = g.dancers.length;
  for (const node of g.beatNodes) {
    const col = colors[node.playerId];
    const cx = node.x * w;
    const cy = node.y * h;
    const baseR = node.r * unit;

    if (node.hit) continue;

    if (node.missed) {
      const mt = clamp((g.elapsed - node.missAt) / 0.28, 0, 1);
      ctx.save();
      ctx.globalAlpha = (1 - mt) * 0.45;
      ctx.strokeStyle = '#ff9cb5';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * (1 + mt * 0.2), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      continue;
    }

    const timeLeft = node.hitAt - g.elapsed;
    const progress = clamp(1 - timeLeft / BEAT_LEAD, 0, 1.18);
    const fadeIn = clamp(progress * 4.5, 0, 1);
    const nearBeat = Math.abs(timeLeft) <= BEAT_WINDOW_GREAT;
    const ringScale = Math.max(0.92, 2.35 - Math.min(1, progress) * 1.35);

    ctx.save();
    ctx.globalAlpha = fadeIn;

    // Soft target disc backdrop
    const disc = ctx.createRadialGradient(cx, cy, baseR * 0.1, cx, cy, baseR * 1.15);
    if (node.hover) {
      disc.addColorStop(0, 'rgba(255, 245, 160, 0.62)');
      disc.addColorStop(0.65, col + '55');
      disc.addColorStop(1, col + '00');
    } else {
      disc.addColorStop(0, 'rgba(28, 16, 48, 0.46)');
      disc.addColorStop(0.75, col + '33');
      disc.addColorStop(1, col + '00');
    }
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * 1.15, 0, Math.PI * 2);
    ctx.fill();

    // Target circle border
    ctx.lineWidth = node.hover ? 3.5 : 2.4;
    ctx.strokeStyle = node.hover ? '#fff59c' : col;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
    ctx.stroke();

    // Shrinking beat approach ring that snaps onto baseR right on the song's beat!
    const ringR = baseR * ringScale;
    ctx.lineWidth = nearBeat ? 4.2 : 3;
    ctx.strokeStyle = nearBeat ? '#ffe970' : '#ffffff';
    ctx.globalAlpha = fadeIn * (nearBeat ? 0.96 : 0.72);
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    // Center rotating target star (glows solid gold when player's hand is parked on it)
    const starR = baseR * (nearBeat ? 0.56 : 0.48);
    drawStar(
      ctx, cx, cy, starR, starR * 0.44, 5,
      g.elapsed * 1.6 + node.id,
      node.hover ? '#fff5a2' : (nearBeat ? 'rgba(255, 238, 130, 0.75)' : 'rgba(255, 255, 255, 0.30)'),
      node.hover ? '#ffffff' : col,
      2
    );

    // Subtle label: show player tag in multiplayer, or "停住!" / "BEAT" cue
    const tagText = node.hover
      ? '✨ 停住!'
      : count > 1 ? `P${node.playerId + 1} BEAT` : (nearBeat ? 'BEAT!' : '节拍点');
    const tagSize = clamp(baseR * 0.28, 10, 15);
    label(ctx, tagText, cx, cy + baseR + tagSize * 0.95, tagSize, node.hover ? '#fff59c' : '#ffffff', 'center', 800);
    ctx.restore();
  }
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
    ctx.strokeStyle = `rgba(255, 224, 130, ${(g.beatPulse * 0.48).toFixed(3)})`;
    ctx.lineWidth = Math.max(4, unit * 0.018);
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
    ctx.globalAlpha = 0.38;
    ctx.lineWidth = Math.max(2, unit * 0.007);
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

  // Rhythm beat nodes (targets synced to the song's beat!)
  drawBeatNodes(ctx, w, h, unit, g);

  // Expanding beat-hit supernova shockwave rings
  for (const rg of g.rings) {
    const t = 1 - clamp(rg.life / rg.maxLife, 0, 1);
    const r = (rg.r0 + (rg.r1 - rg.r0) * (1 - (1 - t) * (1 - t))) * unit;
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.strokeStyle = rg.color;
    ctx.lineWidth = Math.max(2, (1 - t) * 7);
    ctx.beginPath();
    ctx.arc(rg.x * w, rg.y * h, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Shooting-star meteor tails (流星拖尾) following both hands!
  const limbKeys = g.points === 4 ? ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] : ['leftHand', 'rightHand'];
  for (const st of g.dancers) {
    const col = colors[st.id];
    for (const key of limbKeys) {
      const trail = st.trails[key];
      const isHand = key === 'leftHand' || key === 'rightHand';
      if (trail.length >= 2) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < trail.length; i++) {
          const a = trail[i - 1], b = trail[i];
          const frac = i / trail.length;
          const sq = frac * frac;
          if (isHand) {
            // Outer neon meteor aura
            ctx.strokeStyle = col;
            ctx.globalAlpha = sq * 0.30;
            ctx.lineWidth = Math.max(3, unit * 0.036 * frac);
            ctx.beginPath();
            ctx.moveTo(a.x * w, a.y * h);
            ctx.lineTo(b.x * w, b.y * h);
            ctx.stroke();
            // Warm starlight golden streak
            ctx.strokeStyle = '#ffef99';
            ctx.globalAlpha = sq * 0.72;
            ctx.lineWidth = Math.max(2, unit * 0.017 * frac);
            ctx.beginPath();
            ctx.moveTo(a.x * w, a.y * h);
            ctx.lineTo(b.x * w, b.y * h);
            ctx.stroke();
            // Pure white meteor core
            ctx.strokeStyle = '#ffffff';
            ctx.globalAlpha = sq * 0.95;
            ctx.lineWidth = Math.max(1.2, unit * 0.007 * frac);
            ctx.beginPath();
            ctx.moveTo(a.x * w, a.y * h);
            ctx.lineTo(b.x * w, b.y * h);
            ctx.stroke();
          } else {
            ctx.strokeStyle = col;
            ctx.globalAlpha = frac * 0.65;
            ctx.lineWidth = Math.max(2.5, unit * 0.018 * frac);
            ctx.beginPath();
            ctx.moveTo(a.x * w, a.y * h);
            ctx.lineTo(b.x * w, b.y * h);
            ctx.stroke();
          }
        }
      }
    }
  }
  ctx.globalAlpha = 1;

  // Sparkling shooting-star particles (流星碎星)
  for (const sp of g.starParticles) {
    const lifeFrac = clamp(sp.life / sp.maxLife, 0, 1);
    const twinkle = 0.58 + 0.42 * Math.sin(g.elapsed * sp.twinkle + sp.phase);
    const outerR = Math.max(2.5, sp.size * unit * (0.45 + 0.55 * lifeFrac) * twinkle);
    const innerR = outerR * (sp.points === 4 ? 0.28 : 0.45);
    ctx.save();
    ctx.globalAlpha = lifeFrac * twinkle;
    drawStar(ctx, sp.x * w, sp.y * h, outerR, innerR, sp.points, sp.rot, sp.color);
    ctx.restore();
  }

  // Hand-pinned glowing stars (手上定位闪亮星星)
  for (const st of g.dancers) {
    const col = colors[st.id];
    for (const key of ['leftHand', 'rightHand']) {
      const hPt = st.hands[key];
      if (!hPt) continue;
      drawHandStar(ctx, hPt.x * w, hPt.y * h, unit, col, g.elapsed, g.beatPulse, st.handSpeed[key]);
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
    const status = st.combo >= 2 ? `⭐ ${st.combo} 连击 · 踩点 ${st.beatHits}` : '挥手画流星 · 节拍停在节点得分';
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
