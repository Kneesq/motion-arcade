import {panel} from './canvas-shapes.js';
import {
  listSongs, addSongFile, removeSong, getSongPreviewUrl, getSongBuffer,
  getSelectedSongId, setSelectedSongId, onLibraryChange, formatSongTime,
  getSongTrim, onTrimChange
} from './song-library.js?v=4';
import {mountSongTrimmer} from './song-trimmer.js?v=4';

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

function makeDancerState(id) {
  return {
    id, score: 0, energy: 0, groove: 0, combo: 0, maxCombo: 0,
    moves: 0, lastMoveAt: -9, lastPoseKey: '', poseStreak: 0,
    prev: null, trails: {leftHand: [], rightHand: [], leftFoot: [], rightFoot: []},
    praise: '', praiseAt: -9, praisePos: {x: 0.5, y: 0.3}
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

const praises = ['炫酷舞姿!', '超燃律动!', '节奏满分!', '自由舞王!', '活力爆表!', '帅气连击!'];

function awardBurst(g, st, amount, labelText, px, py) {
  const mult = st.combo >= 24 ? 4 : st.combo >= 14 ? 3 : st.combo >= 6 ? 2 : 1;
  const pts = Math.round(amount * mult);
  st.score += pts;
  st.moves++;
  st.combo++;
  if (st.combo > st.maxCombo) st.maxCombo = st.combo;
  st.lastMoveAt = g.elapsed;
  st.praise = labelText + (mult > 1 ? ` ×${mult}` : '') + ` +${pts}`;
  st.praiseAt = g.elapsed;
  st.praisePos = {x: clamp(px, 0.14, 0.86), y: clamp(py, 0.22, 0.72)};
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * 2 * i) / 8 + Math.random() * 0.4;
    const v = 0.14 + Math.random() * 0.18;
    g.sparks.push({
      x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      color: i % 2 ? colors[st.id] : '#fff8d6', life: 0.55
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
  game = {
    master, analyser, freqData, buffer, clock,
    noise: master ? createNoiseBuffer(context) : null,
    songTitle: selected ? selected.name : '内置动感节拍',
    hasSong: Boolean(selected), source: null,
    clipStart, duration, points: Number(options.points) === 4 ? 4 : 2,
    elapsed: 0, origin: clock(), paused: false, nextStep: 0,
    audioEnergy: 0, beatPulse: 0,
    dancers: Array.from({length: count}, (_, id) => makeDancerState(id)),
    sparks: [],
    onFinish: options.onFinish
  };
  attachMusic(game);
}

function tickTime(g) {
  return g.paused ? g.elapsed : Math.min(g.duration, Math.max(0, g.clock() - g.origin));
}

function poseSignature(p) {
  const sY = ((p.leftShoulder?.y ?? p.center.y) + (p.rightShoulder?.y ?? p.center.y)) / 2;
  const h = Math.max(0.05, Math.abs(((p.leftHip?.y ?? p.center.y) + (p.rightHip?.y ?? p.center.y)) / 2 - sY));
  const band = pt => {
    if (!pt || pt.score < 0.35) return 'x';
    const relY = (pt.y - sY) / h;
    return relY < -0.25 ? 'H' : relY < 0.45 ? 'M' : 'L';
  };
  const spread = p.leftHand?.score >= 0.35 && p.rightHand?.score >= 0.35
    ? (Math.abs(p.leftHand.x - p.rightHand.x) / h > 1.15 ? 'W' : 'N')
    : 'x';
  const body = p.gestures?.jump ? 'J' : p.gestures?.duck ? 'D' : p.gestures?.left ? 'L' : p.gestures?.right ? 'R' : 'C';
  return band(p.leftHand) + band(p.rightHand) + spread + body;
}

function update(frame) {
  const g = game;
  if (!g || g.paused) return;
  const dt = Math.max(0, Math.min(0.2, frame.dt || 0));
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

  // Live audio reactivity from AnalyserNode (works with uploaded songs and built-in beat)
  if (g.analyser && g.freqData) {
    g.analyser.getByteFrequencyData(g.freqData);
    let bass = 0;
    for (let i = 0; i < 8; i++) bass += g.freqData[i];
    const level = bass / (8 * 255);
    if (level > g.audioEnergy + 0.10 && level > 0.35) g.beatPulse = 1;
    g.audioEnergy += (level - g.audioEnergy) * Math.min(1, dt * 12);
  } else {
    g.audioEnergy = 0.45 + 0.35 * Math.abs(Math.sin(g.elapsed * 6.5));
  }
  g.beatPulse = Math.max(0, g.beatPulse - dt * 3.8);

  const limbKeys = g.points === 4 ? ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] : ['leftHand', 'rightHand'];
  const players = frame.players || [];
  for (const p of players) {
    const st = g.dancers[p.id];
    if (!st) continue;
    const sY = ((p.leftShoulder?.y ?? p.center.y) + (p.rightShoulder?.y ?? p.center.y)) / 2;
    const hY = ((p.leftHip?.y ?? p.center.y) + (p.rightHip?.y ?? p.center.y)) / 2;
    const scale = Math.max(0.05, Math.abs(hY - sY));

    let motion = 0;
    let activePoints = 0;
    const currPts = {};
    for (const key of limbKeys) {
      const pt = p[key];
      if (!pt || pt.score < 0.35 || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      currPts[key] = {x: pt.x, y: pt.y};
      st.trails[key].push({x: pt.x, y: pt.y, t: g.elapsed});
      if (st.trails[key].length > 14) st.trails[key].shift();
      const prev = st.prev?.[key];
      if (prev) {
        const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y) / scale;
        if (dist > 0.035 && dist < 3.5) {
          motion += dist;
          activePoints++;
        }
      }
    }
    if (st.prev?.center && p.center) {
      const bodyDist = Math.hypot(p.center.x - st.prev.center.x, p.center.y - st.prev.center.y) / scale;
      if (bodyDist > 0.03 && bodyDist < 2.2) motion += bodyDist * 1.1;
    }
    if (p.gestures?.jump || p.gestures?.duck) motion += 0.28;
    currPts.center = p.center ? {x: p.center.x, y: p.center.y} : null;
    st.prev = currPts;

    const sig = poseSignature(p);
    const changedPose = st.lastPoseKey && sig !== st.lastPoseKey && motion > 0.14;
    st.lastPoseKey = sig;

    const boost = 1 + g.beatPulse * 0.45;
    st.energy = clamp(st.energy * Math.exp(-dt * 1.8) + motion * 0.95 * boost, 0, 1.5);
    st.groove += motion * 1.15 * boost + (changedPose ? 0.38 : 0);

    // Award rhythmic freestyle score bursts as the dancer grooves & varies poses
    if (st.groove >= 1.45 && g.elapsed - st.lastMoveAt >= 0.42) {
      const stylePts = Math.min(45, Math.round(14 + st.groove * 9 + (changedPose ? 8 : 0)));
      st.groove = 0;
      const labelText = p.gestures?.jump ? '跃动满分!'
        : p.gestures?.duck ? '酷炫律动!'
        : changedPose ? praises[(st.moves + st.id) % praises.length]
        : '动感节拍!';
      const anchorX = p.center?.x ?? (st.id + 0.5) / g.dancers.length;
      const anchorY = (p.center?.y ?? 0.45) - scale * 0.9;
      awardBurst(g, st, stylePts, labelText, anchorX, anchorY);
    }

    // Gentle continuous groove score while actively moving
    if (activePoints > 0 && motion > 0.06) {
      st.score += Math.round(motion * 2.5);
    }
  }

  for (const st of g.dancers) {
    if (g.elapsed - st.lastMoveAt > 3.2) st.combo = 0;
    for (const key of limbKeys) {
      st.trails[key] = st.trails[key].filter(pt => g.elapsed - pt.t < 0.42);
    }
    if (!players.length) st.energy *= Math.exp(-dt * 2.2);
  }

  for (const sp of g.sparks) {
    sp.x += sp.vx * dt;
    sp.y += sp.vy * dt;
    sp.vy += 0.25 * dt;
    sp.life -= dt;
  }
  g.sparks = g.sparks.filter(sp => sp.life > 0);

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

function action(id) {
  const g = game;
  if (!g || g.paused) return;
  const st = g.dancers[id];
  if (!st) return;
  st.energy = Math.min(1.4, st.energy + 0.55);
  const px = (st.id + 0.5) / g.dancers.length + (Math.random() - 0.5) * 0.14;
  const py = 0.34 + (Math.random() - 0.5) * 0.16;
  awardBurst(g, st, 22 + Math.floor(Math.random() * 14), praises[st.moves % praises.length], px, py);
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

function draw(ctx, {w, h, cameraVisible, players = []}) {
  const g = game;
  if (!g || !w || !h) return;
  const unit = Math.min(w, h);
  ctx.save();

  // Studio disco backdrop when in demo/touch mode (no camera)
  if (!cameraVisible) {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#251340');
    bg.addColorStop(0.55, '#642060');
    bg.addColorStop(1, '#26143b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    // Pulsing disco spotlights
    for (let i = 0; i < 3; i++) {
      const sx = w * (0.2 + i * 0.3 + Math.sin(g.elapsed * (0.9 + i * 0.3) + i) * 0.08);
      const sy = h * (0.28 + Math.cos(g.elapsed * 0.8 + i) * 0.06);
      const rad = unit * (0.28 + g.audioEnergy * 0.16);
      const spot = ctx.createRadialGradient(sx, sy, 2, sx, sy, rad);
      spot.addColorStop(0, colors[i] + '44');
      spot.addColorStop(1, colors[i] + '00');
      ctx.fillStyle = spot;
      ctx.fillRect(0, 0, w, h);
    }
  } else if (g.beatPulse > 0.05) {
    // Subtle neon stage border pulse over live camera on beats
    ctx.strokeStyle = `rgba(255, 168, 224, ${(g.beatPulse * 0.42).toFixed(3)})`;
    ctx.lineWidth = Math.max(4, unit * 0.018);
    ctx.strokeRect(0, 0, w, h);
  }

  // Glowing neon motion trails & pose energy rings over dancers
  const limbKeys = g.points === 4 ? ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] : ['leftHand', 'rightHand'];
  for (const st of g.dancers) {
    const col = colors[st.id];
    for (const key of limbKeys) {
      const trail = st.trails[key];
      if (trail.length < 2) continue;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1], b = trail[i];
        const frac = i / trail.length;
        ctx.strokeStyle = col;
        ctx.globalAlpha = frac * 0.78;
        ctx.lineWidth = Math.max(3, unit * 0.022 * frac);
        ctx.beginPath();
        ctx.moveTo(a.x * w, a.y * h);
        ctx.lineTo(b.x * w, b.y * h);
        ctx.stroke();
      }
      const head = trail[trail.length - 1];
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(head.x * w, head.y * h, Math.max(5, unit * 0.015), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Subtle glowing skeleton overlay on active players
  for (const p of players) {
    const col = colors[p.id] || '#ffffff';
    const pairs = [
      [p.leftShoulder, p.rightShoulder], [p.leftShoulder, p.leftHand],
      [p.rightShoulder, p.rightHand], [p.leftShoulder, p.leftHip],
      [p.rightShoulder, p.rightHip], [p.leftHip, p.rightHip]
    ];
    if (g.points === 4) pairs.push([p.leftHip, p.leftFoot], [p.rightHip, p.rightFoot]);
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(2.5, unit * 0.008);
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

  // Burst sparks
  for (const sp of g.sparks) {
    ctx.save();
    ctx.globalAlpha = clamp(sp.life * 2, 0, 1);
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.arc(sp.x * w, sp.y * h, Math.max(3, unit * 0.011), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Floating praise popups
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
    panel(ctx, px - tw / 2, py - fz * 0.72, tw, fz * 1.44, fz * 0.72, 'rgba(34,20,52,.84)', colors[st.id]);
    label(ctx, st.praise, px, py, fz * 0.85, colors[st.id], 'center', 850);
    ctx.restore();
  }

  // Top bar: Song name & countdown
  const pad = clamp(unit * 0.025, 8, 18);
  const topH = clamp(unit * 0.088, 36, 52);
  const remain = formatTime(Math.max(0, g.duration - g.elapsed));
  const titleText = `♪ ${g.songTitle}  ·  剩余 ${remain}`;
  const titleSize = clamp(unit * 0.036, 13, 20);
  ctx.font = `750 ${titleSize}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
  const topW = Math.min(w - pad * 2, ctx.measureText(titleText).width + titleSize * 2.2);
  ctx.lineWidth = 1.4;
  panel(ctx, (w - topW) / 2, pad, topW, topH, topH / 2, 'rgba(34,20,52,.82)', '#ffafd999');
  label(ctx, titleText, w / 2, pad + topH / 2, titleSize, '#fff8fb', 'center', 750, topW - 20);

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
  const cardW = Math.min(230, (w - pad * 2 - gap * (count - 1)) / count);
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
    const status = st.combo >= 3 ? `🔥 ${st.combo} 连击` : '自由舞动得分';
    label(ctx, status, x + 12, cardY + fz * 2.35, Math.max(10, fz * 0.72), '#e3d5f5', 'left', 650, cardW - 24);
    // Live energy bar
    const bx = x + 12, by = cardY + footH - 16, bw = cardW - 24, bh = 6;
    panel(ctx, bx, by, bw, bh, 3, 'rgba(255,255,255,.18)');
    panel(ctx, bx, by, Math.max(bh, bw * clamp(st.energy, 0, 1)), bh, 3, col);
  });

  // Bottom song progress bar
  const prog = clamp(g.elapsed / Math.max(1, g.duration), 0, 1);
  ctx.fillStyle = '#453554';
  ctx.fillRect(0, h - 4, w, 4);
  ctx.fillStyle = '#ff92c8';
  ctx.fillRect(0, h - 4, w * prog, 4);
  ctx.restore();
}

export const freestyleGame = {
  start, update, draw, stop, pause, resume, unlockAudio, action,
  get scores() { return game?.dancers.map(d => d.score) || []; }
};
