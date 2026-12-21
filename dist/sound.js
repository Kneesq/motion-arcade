// Short procedural effects keep the game self-contained on mobile.
import {getSongById, getSongBuffer, getSongTrim} from './song-library.js?v=8';

const preferenceKey = 'motion-arcade-sound-v1';
const effects = new Set(['balloon', 'bubble', 'minion', 'wrong', 'coin', 'star', 'clear', 'miss', 'finish', 'zap', 'fire', 'boom', 'cleave', 'singularity', 'tornado', 'frost', 'growth', 'splash', 'hook', 'web', 'shutter', 'tick']);
let enabled = true;
try { enabled = localStorage.getItem(preferenceKey) !== '0'; } catch {}

let context;
let output;
let popNoise;
const sources = new Map();
const bursts = new Map();

// Switch iOS Safari into AVAudioSessionCategoryPlayback so Web Audio BGM, SFX,
// and uploaded songs play on both iPhone and AirPlay Screen Mirroring TV even when
// the phone's physical Silent/Mute switch is ON.
// IMPORTANT: On iOS 16.4+/17+/18+/26+ where navigator.audioSession exists, we MUST NOT
// loop a dummy <audio> element (especially with x-webkit-airplay="deny"), because an active
// HTMLAudioElement hijacks or blocks AirPlay Screen Mirroring TV audio!
const hasAudioSessionApi = typeof navigator !== 'undefined' && 'audioSession' in navigator;
const isLegacyIOS = (() => {
  if (hasAudioSessionApi || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iP(hone|od|ad)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
})();

let silentAudio = null;
let silentWavUrl = null;
let manualPause = false;
let lastRecommitAt = 0;
let activeBgmChoice = null;
let routeNeedsCheck = false;
let recoveryTimers = [];
let clockCheckTimer = 0;
let rebuilding = null;
const resetListeners = new Set();

export function onAudioContextReset(listener) {
  if (typeof listener !== 'function') return () => {};
  resetListeners.add(listener);
  return () => resetListeners.delete(listener);
}

function createSilentWavUrl() {
  if (silentWavUrl) return silentWavUrl;
  const sampleRate = 44100;
  const channels = 2;
  const bitsPerSample = 16;
  const blockAlign = channels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataBytes = sampleRate * blockAlign;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  silentWavUrl = URL.createObjectURL(new Blob([buf], {type: 'audio/wav'}));
  return silentWavUrl;
}

function commitAudioSessionPlayback(force = false) {
  try {
    if (!hasAudioSessionApi) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // WebKit bug 323104: RemoteAudioSession dedups unchanged category IPCs after route
    // changes or GPU relaunches. Cycling 'ambient' -> 'playback' forces WebKit to push
    // AVAudioSessionCategoryPlayback down to CoreAudio for both Silent switch & AirPlay.
    if (force && now - lastRecommitAt > 350) {
      lastRecommitAt = now;
      try { navigator.audioSession.type = 'ambient'; } catch {}
    }
    if (navigator.audioSession.type !== 'playback') {
      navigator.audioSession.type = 'playback';
    }
  } catch {}
}

function ensureLegacySilentAudio() {
  if (!isLegacyIOS || typeof document === 'undefined') return null;
  if (!silentAudio) {
    const el = document.createElement('audio');
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    el.setAttribute('aria-hidden', 'true');
    el.loop = true;
    el.preload = 'auto';
    el.muted = false;
    el.volume = 0.001;
    el.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    el.src = createSilentWavUrl();
    silentAudio = el;
  }
  if (document.body && !silentAudio.isConnected) {
    document.body.appendChild(silentAudio);
  }
  return silentAudio;
}

export function enablePlaybackAudioSession(forceRecommit = false) {
  if (!enabled) return;
  manualPause = false;
  commitAudioSessionPlayback(forceRecommit);
  if (!isLegacyIOS || typeof document === 'undefined' || document.hidden) return;
  try {
    const el = ensureLegacySilentAudio();
    if (el && el.paused) {
      const p = el.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  } catch {}
}

function pausePlaybackAudioSession() {
  manualPause = true;
  clearRecoveryTimers();
  try { silentAudio?.pause(); } catch {}
}

function clearRecoveryTimers() {
  for (const id of recoveryTimers) clearTimeout(id);
  recoveryTimers = [];
  if (clockCheckTimer) {
    clearTimeout(clockCheckTimer);
    clockCheckTimer = 0;
  }
}

function verifyAudioClockOrRebuild() {
  if (!enabled || !context || (typeof document !== 'undefined' && document.hidden)) return;
  if (clockCheckTimer) {
    clearTimeout(clockCheckTimer);
    clockCheckTimer = 0;
  }
  if (context.state !== 'running') {
    resetForOutputRoute(false);
    return;
  }
  const trackedCtx = context;
  const t0 = trackedCtx.currentTime;
  clockCheckTimer = setTimeout(() => {
    clockCheckTimer = 0;
    if (!enabled || context !== trackedCtx || (typeof document !== 'undefined' && document.hidden)) return;
    // If CoreAudio detached after switching Phone Speaker (48kHz) -> AirPlay TV (44.1kHz),
    // AudioContext reports 'running' while currentTime stays completely frozen.
    if (trackedCtx.state !== 'running' || trackedCtx.currentTime <= t0 + 0.001) {
      resetForOutputRoute(false);
    } else {
      routeNeedsCheck = false;
      if (bgmTimer) scheduleBgm();
    }
  }, 380);
}

function scheduleRouteRecovery() {
  if (!enabled || !context || (typeof document !== 'undefined' && document.hidden)) return;
  clearRecoveryTimers();
  routeNeedsCheck = true;
  // AirPlay Screen Mirroring handshakes take ~0.4-1.8s; immediate resume() rejects during
  // Safari's 'interrupted' state, so retry with staged delays and verify the audio clock.
  const delays = [180, 580, 1250, 2100];
  delays.forEach((delay, idx) => {
    const id = setTimeout(async () => {
      if (!enabled || !context || (typeof document !== 'undefined' && document.hidden)) return;
      commitAudioSessionPlayback(true);
      if (context.state !== 'running') {
        try { await context.resume(); } catch {}
      }
      if (!context) return;
      if (context.state === 'running') {
        clearRecoveryTimers();
        if (bgmTimer) scheduleBgm();
        verifyAudioClockOrRebuild();
      } else if (idx === delays.length - 1) {
        resetForOutputRoute(false);
      }
    }, delay);
    recoveryTimers.push(id);
  });
}

// Configure Web Audio Session API upfront on browsers that support it (iOS Safari 16.4+/17+)
commitAudioSessionPlayback(false);

function prepare() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return false;
  if (context && context.state !== 'closed') return true;
  commitAudioSessionPlayback(false);
  context = new Audio();
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 15;
  compressor.ratio.value = 6;
  compressor.attack.value = .003;
  compressor.release.value = .1;
  output = context.createGain();
  output.gain.value = .75;
  output.connect(compressor);
  compressor.connect(context.destination);
  const createdCtx = context;
  createdCtx.onstatechange = () => {
    if (!enabled || context !== createdCtx) return;
    if (createdCtx.state === 'running') {
      if (bgmTimer) scheduleBgm();
      if (routeNeedsCheck) verifyAudioClockOrRebuild();
    } else if (createdCtx.state === 'interrupted' || (createdCtx.state === 'suspended' && typeof document !== 'undefined' && !document.hidden)) {
      // AirPlay route switch or getUserMedia camera startup can temporarily interrupt AudioContext.
      scheduleRouteRecovery();
    }
  };
  popNoise = context.createBuffer(1, Math.ceil(context.sampleRate * .085), context.sampleRate);
  const samples = popNoise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
  return true;
}

export function getSharedAudioContext() {
  return prepare() ? context : null;
}

async function unlock(forceRecommit = false) {
  if (!enabled) return false;
  enablePlaybackAudioSession(forceRecommit);
  try {
    if (!prepare()) return false;
    if (context.state !== 'running') {
      // Resume and start the silent sample inside the original tap on iOS.
      // Never hang indefinitely if called outside a direct user gesture.
      const resumed = context.resume().catch(() => {});
      const silent = context.createBufferSource();
      silent.buffer = context.createBuffer(1, 1, context.sampleRate);
      silent.connect(output);
      silent.onended = () => silent.disconnect();
      silent.start();
      await Promise.race([resumed, new Promise(resolve => setTimeout(resolve, 250))]);
    }
    return context.state === 'running';
  } catch { return false; }
}

async function resetForOutputRoute(playTestChime = false) {
  if (!enabled) return false;
  if (rebuilding) return rebuilding;
  rebuilding = (async () => {
    clearRecoveryTimers();
    const resumeChoice = activeBgmChoice;
    stopBgm();
    for (const [source, release] of sources) {
      try { source.stop(); } catch {}
      release();
    }
    bursts.clear();
    cloudBufferCache.clear();
    const oldCtx = context;
    context = null;
    output = null;
    popNoise = null;
    if (oldCtx) {
      try { oldCtx.onstatechange = null; } catch {}
      try { await Promise.race([oldCtx.close().catch(() => {}), new Promise(r => setTimeout(r, 200))]); } catch {}
    }
    // Re-commit AVAudioSessionCategoryPlayback BEFORE constructing the new AudioContext
    // so WebKit binds directly to the active AirPlay TV output route & hardware sample rate.
    commitAudioSessionPlayback(true);
    const ok = await unlock(false);
    routeNeedsCheck = false;
    for (const listener of resetListeners) {
      try { listener(context); } catch {}
    }
    if (enabled && resumeChoice && resumeChoice !== 'off') {
      startBgm(resumeChoice);
    }
    if (playTestChime && enabled && context?.state === 'running') {
      play('clear');
    }
    return ok;
  })().finally(() => {
    rebuilding = null;
  });
  return rebuilding;
}

function playSource(source, start, duration, volume, filter) {
  const gain = context.createGain();
  const end = start + duration;
  gain.gain.setValueAtTime(.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + .004);
  gain.gain.exponentialRampToValueAtTime(.0001, end);
  if (filter) {
    source.connect(filter);
    filter.connect(gain);
  } else source.connect(gain);
  gain.connect(output);

  function release() {
    source.onended = null;
    source.disconnect();
    filter?.disconnect();
    gain.disconnect();
    sources.delete(source);
  }
  sources.set(source, release);
  source.onended = release;
  try {
    source.start(start);
    source.stop(end + .005);
  } catch { release(); }
}

function tone(start, duration, hz, endHz, volume, type = 'sine') {
  const oscillator = context.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(hz, start);
  if (endHz !== hz) oscillator.frequency.exponentialRampToValueAtTime(endHz, start + duration * .85);
  playSource(oscillator, start, duration, volume);
}

function balloon(start) {
  const snap = context.createBufferSource();
  snap.buffer = popNoise;
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = .75;
  filter.frequency.setValueAtTime(2700, start);
  filter.frequency.exponentialRampToValueAtTime(560, start + .06);
  playSource(snap, start, .075, .59, filter);
  tone(start, .12, 205 + Math.random() * 26, 54, .34, 'triangle');
}

function play(name, playerId) {
  if (!enabled || context?.state !== 'running' || !effects.has(name)) return;
  // Coalesce only rapid repeats from the same player and type of contact.
  const hasPlayer = Number.isInteger(playerId) && playerId >= 0 && playerId < 4;
  const key = name + (hasPlayer ? playerId : '');
  const now = context.currentTime;
  let burst = bursts.get(key);
  if (!burst || now - burst.at >= .055) {
    burst = {at:now, count:0};
    bursts.set(key, burst);
  }
  if (burst.count >= (hasPlayer ? 2 : 4)) return;
  const start = now + .003 + .008 * burst.count++;
  try {
    switch (name) {
      case 'balloon':
        balloon(start);
        break;
      case 'bubble': {
        const pitch = .96 + Math.random() * .08;
        tone(start, .15, 580 * pitch, 1470 * pitch, .29);
        tone(start + .064, .11, 1170 * pitch, 800 * pitch, .11);
        break;
      }
      case 'minion': {
        const pitch = .94 + Math.random() * .14;
        balloon(start);
        tone(start + .01, .09, 680 * pitch, 1320 * pitch, .24, 'triangle');
        tone(start + .085, .12, 920 * pitch, 1580 * pitch, .22, 'sine');
        break;
      }
      case 'wrong':
        tone(start, .12, 320, 270, .26, 'triangle');
        tone(start + .12, .18, 233, 180, .24, 'triangle');
        break;
      case 'coin':
        tone(start, .085, 1046.5, 1046.5, .23, 'triangle');
        tone(start + .065, .22, 1568, 1568, .21);
        tone(start + .065, .075, 3136, 3136, .06);
        break;
      case 'star':
        for (const [i, hz] of [659.25, 830.61, 987.77, 1318.51].entries()) {
          tone(start + i * .071, i === 3 ? .35 : .18, hz, hz, .21);
          tone(start + i * .071, .12, hz * 2, hz * 2, .065, 'triangle');
        }
        break;
      case 'clear':
        tone(start, .10, 587.33, 587.33, .18, 'triangle');
        tone(start + .07, .18, 880, 880, .20, 'triangle');
        break;
      case 'miss': {
        const snap = context.createBufferSource();
        snap.buffer = popNoise;
        const filter = context.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1200, start);
        filter.frequency.exponentialRampToValueAtTime(280, start + .12);
        playSource(snap, start, .14, .48, filter);
        tone(start, .18, 195, 78, .28, 'sawtooth');
        break;
      }
      case 'finish': {
        // Festive fanfare arpeggio + celebratory firework pop sparkles
        const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
        notes.forEach((hz, i) => {
          tone(start + i * .085, .24, hz, hz * 1.005, .20, 'triangle');
          tone(start + i * .085, .18, hz * 2, hz * 2, .06, 'sine');
        });
        const burst = context.createBufferSource();
        burst.buffer = popNoise;
        const hp = context.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(2400, start + .34);
        hp.frequency.exponentialRampToValueAtTime(650, start + .48);
        playSource(burst, start + .34, .16, .28, hp);
        break;
      }
      case 'zap': {
        const crack = context.createBufferSource();
        crack.buffer = popNoise;
        const bp = context.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 3.2;
        bp.frequency.setValueAtTime(3200, start);
        bp.frequency.exponentialRampToValueAtTime(950, start + .09);
        playSource(crack, start, .09, .30, bp);
        tone(start, .09, 920 + Math.random() * 240, 340, .14, 'sawtooth');
        break;
      }
      case 'fire': {
        const roar = context.createBufferSource();
        roar.buffer = popNoise;
        const lp = context.createBiquadFilter();
        lp.type = 'bandpass';
        lp.Q.value = 1.1;
        lp.frequency.setValueAtTime(620 + Math.random() * 180, start);
        lp.frequency.exponentialRampToValueAtTime(240, start + .16);
        playSource(roar, start, .16, .42, lp);
        tone(start, .14, 240 + Math.random() * 40, 115, .16, 'triangle');
        break;
      }
      case 'boom': {
        const blast = context.createBufferSource();
        blast.buffer = popNoise;
        const lp = context.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(950, start);
        lp.frequency.exponentialRampToValueAtTime(140, start + .32);
        playSource(blast, start, .34, .62, lp);
        tone(start, .32, 180, 42, .42, 'sawtooth');
        tone(start + .03, .22, 520, 140, .20, 'triangle');
        break;
      }
      case 'cleave': {
        // Crisp anime blade flash + sub-bass reality slice
        const slash = context.createBufferSource();
        slash.buffer = popNoise;
        const hp = context.createBiquadFilter();
        hp.type = 'bandpass';
        hp.Q.value = 3.6;
        hp.frequency.setValueAtTime(4200, start);
        hp.frequency.exponentialRampToValueAtTime(900, start + .16);
        playSource(slash, start, .16, .42, hp);
        tone(start, .14, 2400, 1180, .18, 'triangle');
        tone(start + .04, .22, 170, 55, .28, 'sine');
        break;
      }
      case 'singularity': {
        // Deep resonant gravitational void hum
        tone(start, .42, 130, 48, .36, 'sawtooth');
        tone(start + .02, .38, 260, 96, .22, 'sine');
        tone(start + .06, .30, 520, 210, .12, 'triangle');
        break;
      }
      case 'tornado': {
        // Swirling filtered wind vortex
        const wind = context.createBufferSource();
        wind.buffer = popNoise;
        const bp = context.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 2.4;
        bp.frequency.setValueAtTime(340, start);
        bp.frequency.exponentialRampToValueAtTime(1450, start + .18);
        bp.frequency.exponentialRampToValueAtTime(420, start + .34);
        playSource(wind, start, .36, .44, bp);
        tone(start, .28, 220, 390, .14, 'triangle');
        break;
      }
      case 'frost': {
        // Crystalline ice chimes sweeping across the meadow
        for (const [i, hz] of [1318.5, 1760, 2093, 2637].entries()) {
          tone(start + i * .045, .24, hz, hz * 1.01, .16, 'sine');
          tone(start + i * .045, .14, hz * 1.5, hz * 1.5, .06, 'triangle');
        }
        break;
      }
      case 'growth': {
        // Warm ascending life-magic & time-rewind harp arpeggio
        for (const [i, hz] of [392, 493.88, 587.33, 783.99, 987.77, 1174.66].entries()) {
          tone(start + i * .055, .30, hz, hz, .17, 'triangle');
          tone(start + i * .055, .22, hz * 2, hz * 2, .05, 'sine');
        }
        break;
      }
      case 'splash': {
        // Crisp water plop + sparkling splash spray
        tone(start, .10, 420, 175, .24, 'sine');
        tone(start + .035, .09, 260, 520, .18, 'sine');
        const spray = context.createBufferSource();
        spray.buffer = popNoise;
        const bp = context.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 1.2;
        bp.frequency.setValueAtTime(1900, start);
        bp.frequency.exponentialRampToValueAtTime(650, start + .16);
        playSource(spray, start, .18, .38, bp);
        break;
      }
      case 'hook': {
        // Crisp reel-zip + bright celebratory catch arpeggio
        for (const [i, hz] of [523.25, 659.25, 783.99, 1046.5].entries()) {
          tone(start + i * .05, i === 3 ? .28 : .14, hz, hz, .22, 'triangle');
        }
        tone(start + .16, .22, 1567.98, 1567.98, .12, 'sine');
        break;
      }
      case 'web': {
        // Crisp Spider-Man THWIP! web-shooter burst + upward silk zip sweep
        const burst = context.createBufferSource();
        burst.buffer = popNoise;
        const hp = context.createBiquadFilter();
        hp.type = 'bandpass';
        hp.Q.value = 1.6;
        hp.frequency.setValueAtTime(3400, start);
        hp.frequency.exponentialRampToValueAtTime(1100, start + .07);
        playSource(burst, start, .085, .44, hp);
        tone(start, .095, 520, 1480, .18, 'triangle');
        tone(start + .02, .11, 980, 2150, .09, 'sine');
        break;
      }
      case 'shutter': {
        // Crisp DSLR mechanical shutter double-click + flash charge pop
        const clickA = context.createBufferSource();
        clickA.buffer = popNoise;
        const hpA = context.createBiquadFilter();
        hpA.type = 'bandpass';
        hpA.Q.value = 1.8;
        hpA.frequency.setValueAtTime(3600, start);
        hpA.frequency.exponentialRampToValueAtTime(1200, start + .04);
        playSource(clickA, start, .048, .55, hpA);
        const clickB = context.createBufferSource();
        clickB.buffer = popNoise;
        const hpB = context.createBiquadFilter();
        hpB.type = 'bandpass';
        hpB.Q.value = 2.0;
        hpB.frequency.setValueAtTime(2900, start + .055);
        hpB.frequency.exponentialRampToValueAtTime(850, start + .10);
        playSource(clickB, start + .055, .052, .48, hpB);
        tone(start, .055, 1650, 720, .14, 'triangle');
        tone(start + .055, .07, 1320, 480, .12, 'triangle');
        break;
      }
      case 'tick': {
        const urgent = playerId === 1;
        tone(start, .085, urgent ? 980 : 740, urgent ? 880 : 660, .20, 'triangle');
        tone(start, .04, urgent ? 1960 : 1480, urgent ? 1760 : 1320, .07, 'sine');
        break;
      }
    }
  } catch { /* Sound is optional on a device with interrupted audio output. */ }
}

const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);
const nurserySongs = {
  babyshark: {
    label: 'Baby Shark',
    bpm: 124,
    bass: [43, 48, 40, 50],
    notes: [
      [62,.5],[64,.5],[67,.5],[67,.5],[67,.5],[67,.25],[67,.25],[67,.5],[67,.5],
      [62,.5],[64,.5],[67,.5],[67,.5],[67,.5],[67,.25],[67,.25],[67,.5],[67,.5],
      [62,.5],[64,.5],[67,.5],[67,.5],[67,.5],[67,.25],[67,.25],[67,.5],[67,.5],
      [67,.5],[67,.5],[66,1.5],[0,1.5],
      [74,.5],[76,.5],[79,.5],[79,.5],[79,.5],[79,.25],[79,.25],[79,.5],[79,.5],
      [74,.5],[76,.5],[79,.5],[79,.5],[79,.5],[79,.25],[79,.25],[79,.5],[79,.5],
      [74,.5],[76,.5],[79,.5],[79,.5],[79,.5],[79,.25],[79,.25],[79,.5],[79,.5],
      [79,.5],[79,.5],[78,1.5],[0,1.5]
    ]
  },
  twinkle: {
    label: '小星星',
    bpm: 134,
    bass: [48, 45, 41, 43],
    notes: [
      [60,1],[60,1],[67,1],[67,1],[69,1],[69,1],[67,2],
      [65,1],[65,1],[64,1],[64,1],[62,1],[62,1],[60,2],
      [67,1],[67,1],[65,1],[65,1],[64,1],[64,1],[62,2],
      [67,1],[67,1],[65,1],[65,1],[64,1],[64,1],[62,2],
      [60,1],[60,1],[67,1],[67,1],[69,1],[69,1],[67,2],
      [65,1],[65,1],[64,1],[64,1],[62,1],[62,1],[60,2]
    ]
  },
  tigers: {
    label: '两只老虎',
    bpm: 138,
    bass: [48, 48, 43, 48],
    notes: [
      [60,1],[62,1],[64,1],[60,1],[60,1],[62,1],[64,1],[60,1],
      [64,1],[65,1],[67,2],[64,1],[65,1],[67,2],
      [67,.5],[69,.5],[67,.5],[65,.5],[64,1],[60,1],
      [67,.5],[69,.5],[67,.5],[65,.5],[64,1],[60,1],
      [60,1],[55,1],[60,2],[60,1],[55,1],[60,2]
    ]
  },
  lamb: {
    label: '小羊羔',
    bpm: 138,
    bass: [48, 43, 48, 43],
    notes: [
      [64,1],[62,1],[60,1],[62,1],[64,1],[64,1],[64,2],
      [62,1],[62,1],[62,2],[64,1],[67,1],[67,2],
      [64,1],[62,1],[60,1],[62,1],[64,1],[64,1],[64,1],[64,1],
      [62,1],[62,1],[64,1],[62,1],[60,4]
    ]
  },
  happy: {
    label: '幸福拍手',
    bpm: 144,
    bass: [48, 43, 41, 48],
    notes: [
      [55,.5],[55,.5],[60,1],[60,1],[60,1],[60,1],[60,1],[60,1],[59,1],[60,1],[62,2],[0,2],
      [55,.5],[55,.5],[62,1],[62,1],[62,1],[62,1],[62,1],[62,1],[60,1],[62,1],[64,2],[0,2],
      [64,.5],[64,.5],[65,1],[65,1],[65,1],[65,1],[65,1],[65,1],[64,1],[62,1],[60,2],[0,2]
    ]
  },
  bee: {
    label: '小蜜蜂',
    bpm: 142,
    bass: [48, 43, 48, 43, 43, 43, 48, 48, 48, 43, 48, 48],
    notes: [
      [67,1],[64,1],[64,2],[65,1],[62,1],[62,2],
      [60,1],[62,1],[64,1],[65,1],[67,1],[67,1],[67,2],
      [62,1],[62,1],[62,1],[62,1],[62,1],[64,1],[65,2],
      [64,1],[64,1],[64,1],[64,1],[64,1],[65,1],[67,2],
      [67,1],[64,1],[64,2],[65,1],[62,1],[62,2],
      [60,1],[64,1],[67,1],[67,1],[60,4]
    ]
  },
  painter: {
    label: '粉刷匠',
    bpm: 136,
    bass: [48, 43, 48, 48, 43, 43, 48, 48],
    notes: [
      [67,.5],[64,.5],[67,.5],[64,.5],[67,.5],[64,.5],[60,1],
      [62,.5],[65,.5],[64,.5],[62,.5],[67,2],
      [67,.5],[64,.5],[67,.5],[64,.5],[67,.5],[64,.5],[60,1],
      [62,.5],[65,.5],[64,.5],[62,.5],[60,2],
      [62,.5],[62,.5],[65,.5],[65,.5],[64,.5],[60,.5],[67,1],
      [62,.5],[65,.5],[64,.5],[62,.5],[67,2],
      [67,.5],[64,.5],[67,.5],[64,.5],[67,.5],[64,.5],[60,1],
      [62,.5],[65,.5],[64,.5],[62,.5],[60,2]
    ]
  },
  friends: {
    label: '找朋友',
    bpm: 132,
    bass: [48, 48, 45, 43],
    notes: [
      [67,.5],[69,.5],[67,.5],[69,.5],[67,.5],[69,.5],[67,1],
      [67,.5],[72,.5],[71,.5],[69,.5],[67,.5],[67,.5],[64,1],
      [67,.5],[67,.5],[64,1],[67,.5],[67,.5],[64,1],
      [62,.5],[65,.5],[64,.5],[62,.5],[60,.5],[64,.5],[60,1],
      [67,.5],[69,.5],[67,.5],[69,.5],[67,.5],[69,.5],[67,1],
      [67,.5],[72,.5],[71,.5],[69,.5],[67,.5],[67,.5],[64,1],
      [67,.5],[67,.5],[64,1],[67,.5],[67,.5],[64,1],
      [62,.5],[65,.5],[64,.5],[62,.5],[60,.5],[64,.5],[60,1]
    ]
  },
  donkey: {
    label: '小毛驴',
    bpm: 134,
    bass: [48, 41, 48, 43],
    notes: [
      [60,.5],[60,.5],[60,.5],[64,.5],[67,.5],[67,.5],[67,.5],[67,.5],
      [69,.5],[69,.5],[69,.5],[72,.5],[67,2],
      [65,.5],[65,.5],[65,.5],[65,.5],[64,.5],[64,.5],[64,.5],[64,.5],
      [62,.5],[62,.5],[62,.5],[55,.5],[60,2],
      [60,.5],[60,.5],[60,.5],[64,.5],[67,.5],[67,.5],[67,.5],[67,.5],
      [69,.5],[69,.5],[69,.5],[72,.5],[67,2],
      [65,.5],[65,.5],[65,.5],[65,.5],[64,.25],[64,.25],[64,.5],[64,.5],[64,.5],
      [62,.5],[62,.5],[62,.5],[55,.5],[60,2]
    ]
  },
  doll: {
    label: '洋娃娃跳舞',
    bpm: 136,
    bass: [48, 43, 48, 48, 41, 43, 41, 48],
    notes: [
      [60,.5],[62,.5],[64,.5],[65,.5],[67,.5],[67,.5],[67,.5],[64,.5],
      [65,.5],[65,.5],[65,.5],[62,.5],[64,.5],[64,.5],[60,1],
      [60,.5],[62,.5],[64,.5],[65,.5],[67,.5],[67,.5],[67,.5],[64,.5],
      [65,.5],[65,.5],[65,.5],[62,.5],[60,.5],[60,.5],[60,1],
      [69,.5],[69,.5],[69,.5],[65,.5],[67,.5],[67,.5],[67,.5],[64,.5],
      [65,.5],[65,.5],[65,.5],[62,.5],[64,.5],[64,.5],[60,1],
      [69,.5],[69,.5],[69,.5],[65,.5],[67,.5],[67,.5],[67,.5],[64,.5],
      [65,.5],[65,.5],[65,.5],[62,.5],[60,.5],[60,.5],[60,1]
    ]
  },
  jingle: {
    label: '🎄 铃儿响叮当',
    christmas: true,
    bpm: 146,
    bass: [48, 48, 48, 48, 41, 48, 43, 43, 48, 48, 48, 48, 41, 48, 43, 48],
    notes: [
      [64,1],[64,1],[64,2],[64,1],[64,1],[64,2],
      [64,1],[67,1],[60,1.5],[62,.5],[64,4],
      [65,1],[65,1],[65,1.5],[65,.5],[65,1],[64,1],[64,1],[64,.5],[64,.5],
      [64,1],[62,1],[62,1],[64,1],[62,2],[67,2],
      [64,1],[64,1],[64,2],[64,1],[64,1],[64,2],
      [64,1],[67,1],[60,1.5],[62,.5],[64,4],
      [65,1],[65,1],[65,1.5],[65,.5],[65,1],[64,1],[64,1],[64,.5],[64,.5],
      [67,1],[67,1],[65,1],[62,1],[60,4]
    ]
  },
  merryxmas: {
    label: '🎄 祝你圣诞快乐',
    christmas: true,
    beatsPerBar: 3,
    bpm: 144,
    bass: [48, 45, 50, 43, 40, 45, 41, 48, 48, 47, 45, 43, 48, 43, 41, 48],
    notes: [
      [67,1],[72,1],[72,.5],[74,.5],[72,.5],[71,.5],
      [69,1],[69,1],[69,1],[74,1],[74,.5],[76,.5],[74,.5],[72,.5],
      [71,1],[67,1],[67,1],[76,1],[76,.5],[77,.5],[76,.5],[74,.5],
      [72,1],[69,1],[67,.5],[67,.5],[69,1],[74,1],[71,1],
      [72,2],[67,1],[72,1],[72,1],[72,1],
      [71,2],[71,1],[72,1],[71,1],[69,1],
      [67,2],[74,1],[76,1],[74,1],[72,1],
      [79,1],[67,1],[67,.5],[67,.5],[69,1],[74,1],[71,1],
      [72,2]
    ]
  },
  deckhalls: {
    label: '🎄 欢庆圣诞',
    christmas: true,
    bpm: 146,
    bass: [41, 41, 46, 48, 41, 41, 46, 41, 48, 41, 46, 48, 41, 41, 46, 41],
    notes: [
      [72,1.5],[70,.5],[69,1],[67,1],[65,1],[67,1],[69,1],[65,1],
      [67,.5],[69,.5],[70,.5],[67,.5],[69,1.5],[67,.5],[65,1],[64,1],[65,2],
      [72,1.5],[70,.5],[69,1],[67,1],[65,1],[67,1],[69,1],[65,1],
      [67,.5],[69,.5],[70,.5],[67,.5],[69,1.5],[67,.5],[65,1],[64,1],[65,2],
      [67,1.5],[69,.5],[70,1],[67,1],[69,1.5],[70,.5],[72,1],[67,1],
      [69,.5],[70,.5],[72,1],[74,.5],[76,.5],[77,1],[76,1],[74,1],[72,2],
      [72,1.5],[70,.5],[69,1],[67,1],[65,1],[67,1],[69,1],[65,1],
      [74,.5],[74,.5],[74,.5],[74,.5],[72,1.5],[70,.5],[69,1],[67,1],[65,2]
    ]
  },
  xmastree: {
    label: '🎄 圣诞树',
    christmas: true,
    beatsPerBar: 3,
    bpm: 126,
    bass: [41, 41, 48, 41, 41, 41, 48, 41, 46, 46, 48, 41, 41, 41, 48, 41],
    notes: [
      [60,1],[65,.75],[65,.25],[65,1],[67,1],
      [69,.75],[69,.25],[69,1.5],[69,.5],[67,.5],[69,.5],
      [70,1],[64,1],[67,1],[65,1],[0,1],[60,1],
      [65,.75],[65,.25],[65,1],[67,1],
      [69,.75],[69,.25],[69,1.5],[69,.5],[67,.5],[69,.5],
      [70,1],[64,1],[67,1],[65,1],[0,1],[72,1],
      [72,.5],[69,.5],[74,1.5],[72,.5],[72,.5],[70,.5],
      [70,1.5],[70,.5],[70,.5],[67,.5],[72,1.5],[70,.5],[70,.5],[69,.5],
      [69,1],[0,1],[60,1],
      [65,.75],[65,.25],[65,1],[67,1],
      [69,.75],[69,.25],[69,1.5],[69,.5],[67,.5],[69,.5],
      [70,1],[64,1],[67,1],[65,2]
    ]
  },
  joyworld: {
    label: '🎄 普世欢腾',
    christmas: true,
    bpm: 138,
    bass: [48, 43, 41, 48, 41, 43, 48, 48, 48, 48, 48, 48, 43, 43, 43, 48, 41, 43, 48],
    notes: [
      [72,2],[71,1.5],[69,.5],[67,3],[65,1],[64,2],[62,2],[60,3],[67,1],
      [69,3],[69,1],[71,3],[71,1],[72,3],[72,1],[72,1],[71,1],[69,1],[67,1],
      [67,1.5],[65,.5],[64,1],[72,1],[72,1],[71,1],[69,1],[67,1],[67,1.5],[65,.5],[64,1],[64,1],
      [64,1],[64,1],[64,1],[64,.5],[65,.5],[67,3],[65,.5],[64,.5],
      [62,1],[62,1],[62,1],[62,.5],[64,.5],[65,3],[64,.5],[62,.5],
      [64,1],[72,2],[69,1],[67,1.5],[65,.5],[64,1],[65,1],[64,2],[62,2],[60,4]
    ]
  },
  silentnight: {
    label: '🎄 平安夜',
    christmas: true,
    beatsPerBar: 3,
    bpm: 114,
    bass: [48, 48, 48, 48, 43, 43, 48, 48, 41, 41, 48, 48, 41, 41, 48, 48, 43, 43, 48, 48, 48, 43, 48, 48],
    notes: [
      [67,1.5],[69,.5],[67,1],[64,3],[67,1.5],[69,.5],[67,1],[64,3],
      [74,2],[74,1],[71,3],[72,2],[72,1],[67,3],
      [69,2],[69,1],[72,1.5],[71,.5],[69,1],[67,1.5],[69,.5],[67,1],[64,3],
      [69,2],[69,1],[72,1.5],[71,.5],[69,1],[67,1.5],[69,.5],[67,1],[64,3],
      [74,2],[74,1],[77,1.5],[74,.5],[71,1],[72,3],[76,3],
      [72,1.5],[67,.5],[64,1],[67,1.5],[65,.5],[62,1],[60,3],[60,3]
    ]
  },
  oldmac: {
    label: '王老先生',
    bpm: 142,
    bass: [43, 48, 43, 43, 43, 48, 43, 43, 43, 43, 48, 50, 43, 48, 50, 43],
    notes: [
      [67,1],[67,1],[67,1],[62,1],[64,1],[64,1],[62,2],
      [71,1],[71,1],[69,1],[69,1],[67,3],[62,1],
      [67,1],[67,1],[67,1],[62,1],[64,1],[64,1],[62,2],
      [71,1],[71,1],[69,1],[69,1],[67,3],[62,.5],[62,.5],
      [67,1],[67,1],[67,1],[62,.5],[62,.5],[67,1],[67,1],[67,2],
      [67,.5],[67,.5],[67,1],[67,.5],[67,.5],[67,1],
      [67,.5],[67,.5],[67,.5],[67,.5],[67,1],[67,1],
      [67,1],[67,1],[67,1],[62,1],[64,1],[64,1],[62,2],
      [71,1],[71,1],[69,1],[69,1],[67,4]
    ]
  },
  london: {
    label: '伦敦桥',
    bpm: 142,
    bass: [48, 48, 43, 48, 48, 48, 43, 48],
    notes: [
      [67,1.5],[69,.5],[67,1],[65,1],[64,1],[65,1],[67,2],
      [62,1],[64,1],[65,2],[64,1],[65,1],[67,2],
      [67,1.5],[69,.5],[67,1],[65,1],[64,1],[65,1],[67,2],
      [62,2],[67,2],[64,1],[60,3]
    ]
  },
  wheels: {
    label: '巴士轮子',
    bpm: 138,
    bass: [41, 41, 48, 41, 41, 41, 48, 41],
    notes: [
      [65,1],[65,.5],[65,.5],[65,1],[69,1],[72,1],[69,1],[65,2],
      [67,1],[64,1],[60,2],[72,1],[69,1],[65,1],[60,1],
      [65,1],[65,.5],[65,.5],[65,1],[69,1],[72,1],[69,1],[65,2],
      [67,2],[60,1],[60,1],[65,3],[60,1]
    ]
  },
  tenlittle: {
    label: '十个小朋友',
    bpm: 140,
    bass: [41, 41, 48, 48, 41, 41, 48, 41],
    notes: [
      [65,1],[65,.5],[65,.5],[65,1],[65,.5],[65,.5],[69,1],[72,.5],[72,.5],[69,1],[65,1],
      [67,1],[67,.5],[67,.5],[67,1],[67,.5],[67,.5],[64,1],[67,.5],[67,.5],[64,1],[60,1],
      [65,1],[65,.5],[65,.5],[65,1],[65,.5],[65,.5],[69,1],[72,.5],[72,.5],[69,1],[65,1],
      [67,1],[67,.5],[67,.5],[69,.5],[67,.5],[64,1],[65,4]
    ]
  },
  joy: {
    label: '欢乐颂',
    bpm: 136,
    bass: [48, 43, 48, 43, 48, 43, 48, 48, 43, 43, 43, 43, 48, 43, 48, 48],
    notes: [
      [64,1],[64,1],[65,1],[67,1],[67,1],[65,1],[64,1],[62,1],
      [60,1],[60,1],[62,1],[64,1],[64,1.5],[62,.5],[62,2],
      [64,1],[64,1],[65,1],[67,1],[67,1],[65,1],[64,1],[62,1],
      [60,1],[60,1],[62,1],[64,1],[62,1.5],[60,.5],[60,2],
      [62,1],[62,1],[64,1],[60,1],[62,1],[64,.5],[65,.5],[64,1],[60,1],
      [62,1],[64,.5],[65,.5],[64,1],[62,1],[60,1],[62,1],[55,2],
      [64,1],[64,1],[65,1],[67,1],[67,1],[65,1],[64,1],[62,1],
      [60,1],[60,1],[62,1],[64,1],[62,1.5],[60,.5],[60,2]
    ]
  },
  yankee: {
    label: '扬基歌',
    bpm: 148,
    bass: [43, 43, 43, 50, 43, 48, 50, 43, 48, 48, 43, 43, 48, 48, 50, 43],
    notes: [
      [67,1],[67,1],[69,1],[71,1],[67,1],[71,1],[69,2],
      [67,1],[67,1],[69,1],[71,1],[67,2],[66,2],
      [67,1],[67,1],[69,1],[71,1],[72,1],[71,1],[69,1],[67,1],
      [66,1],[62,1],[64,1],[66,1],[67,2],[67,2],
      [64,1.5],[66,.5],[64,1],[62,1],[64,1],[66,1],[67,2],
      [62,1.5],[64,.5],[62,1],[60,1],[59,2],[62,2],
      [64,1.5],[66,.5],[64,1],[62,1],[64,1],[66,1],[67,1],[64,1],
      [62,1],[67,1],[66,1],[69,1],[67,2],[67,2]
    ]
  },
  susanna: {
    label: '哦苏珊娜',
    bpm: 142,
    bass: [48, 48, 48, 43, 48, 48, 43, 48, 41, 41, 48, 43, 48, 48, 43, 48],
    notes: [
      [64,1],[67,1],[67,1.5],[69,.5],[67,1],[64,1],[60,1.5],[62,.5],
      [64,1],[64,1],[62,1],[60,1],[62,3],[60,.5],[62,.5],
      [64,1],[67,1],[67,1.5],[69,.5],[67,1],[64,1],[60,1.5],[62,.5],
      [64,1],[64,1],[62,1],[62,1],[60,4],
      [65,2],[65,2],[69,1],[69,2],[69,1],
      [67,1],[67,1],[64,1],[60,1],[62,3],[60,.5],[62,.5],
      [64,1],[67,1],[67,1.5],[69,.5],[67,1],[64,1],[60,1.5],[62,.5],
      [64,1],[64,1],[62,1],[62,1],[60,3],[60,.5],[62,.5]
    ]
  }
};
const songOrder = Object.keys(nurserySongs);
export const nurserySongList = songOrder.map(key => ({
  key,
  label: nurserySongs[key].label,
  christmas: Boolean(nurserySongs[key].christmas)
}));
const songTotalBeats = Object.fromEntries(
  songOrder.map(key => [key, nurserySongs[key].notes.reduce((sum, [, beats]) => sum + beats, 0)])
);
let bgmTimer = 0;
let bgmPreviewStop = 0;
let bgmSession = 0;
let bgmMode = 'auto';
let bgmSongIndex = 0;
let bgmNoteIndex = 0;
let bgmNextTime = 0;
let bgmDrumTime = 0;
let bgmDrumStep = 0;
let bgmSongEndTime = 0;

function activeSongKey() {
  return bgmMode === 'auto' ? songOrder[bgmSongIndex % songOrder.length] : bgmMode;
}

function playKick(start) {
  tone(start, 0.11, 145, 42, 0.30, 'sine');
}

function playClap(start) {
  const snap = context.createBufferSource();
  snap.buffer = popNoise;
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1700, start);
  filter.Q.value = 1.1;
  playSource(snap, start, 0.08, 0.22, filter);
}

function playHat(start) {
  const snap = context.createBufferSource();
  snap.buffer = popNoise;
  const filter = context.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.setValueAtTime(6800, start);
  playSource(snap, start, 0.032, 0.09, filter);
}

function playSleighBell(start) {
  // Crisp festive sleigh-bell shimmer (high metallic chime + soft bell jingle)
  const snap = context.createBufferSource();
  snap.buffer = popNoise;
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(5600, start);
  filter.Q.value = 3.2;
  playSource(snap, start, 0.065, 0.14, filter);
  tone(start, 0.09, 2637, 2637, 0.045, 'sine');
  tone(start, 0.075, 3520, 3520, 0.035, 'sine');
}

function playSynthLead(start, duration, midi, festive = false) {
  if (!midi) return;
  const hz = midiHz(midi);
  const len = Math.min(duration * 0.82, festive ? 0.52 : 0.42);
  if (festive) {
    // Bright holiday glockenspiel / celesta sparkle layered over warm triangle melody
    tone(start, len, hz, hz, 0.19, 'triangle');
    tone(start, Math.min(len * 0.85, 0.34), hz * 2, hz * 2, 0.085, 'sine');
    tone(start, Math.min(len * 0.45, 0.16), hz * 3, hz * 3, 0.032, 'sine');
    return;
  }
  const osc = context.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(hz, start);
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2400, start);
  filter.frequency.exponentialRampToValueAtTime(950, start + len);
  playSource(osc, start, len, 0.14, filter);
  tone(start, len, hz, hz, 0.16, 'triangle');
  tone(start, Math.min(len * 0.7, 0.22), hz * 2, hz * 2, 0.045, 'sine');
}

function playBassPulse(start, stepDuration, song, step, stepsPerBar = 8) {
  const bar = Math.floor(step / stepsPerBar);
  const root = song.bass[bar % song.bass.length];
  const octave = step % 2 === 1 ? 12 : 0;
  tone(start, stepDuration * 0.85, midiHz(root + octave), midiHz(root + octave), step % 2 === 0 ? 0.15 : 0.09, 'triangle');
}

function scheduleBgm() {
  if (!enabled || !bgmTimer || !context) return;
  if (context.state !== 'running') {
    context.resume().catch(() => {});
    return;
  }
  const now = context.currentTime;
  const initialKey = activeSongKey();
  const initialSong = nurserySongs[initialKey] || nurserySongs.babyshark;
  if (bgmNextTime < now) {
    bgmNextTime = now + 0.04;
    bgmDrumTime = bgmNextTime;
    const remainingBeats = initialSong.notes.slice(bgmNoteIndex).reduce((sum, [, beats]) => sum + beats, 0);
    bgmSongEndTime = bgmNextTime + remainingBeats * (60 / initialSong.bpm);
  }
  if (bgmDrumTime < now) bgmDrumTime = now + 0.04;
  const horizon = now + 0.32;

  while (bgmNextTime < horizon || bgmDrumTime < Math.min(horizon, bgmSongEndTime - 0.001)) {
    const key = activeSongKey();
    const song = nurserySongs[key] || nurserySongs.babyshark;
    const beatSec = 60 / song.bpm;
    const eighthSec = beatSec * 0.5;
    const stepsPerBar = (song.beatsPerBar || 4) * 2;
    const festive = Boolean(song.christmas);
    const drumLimit = Math.min(horizon, bgmSongEndTime - 0.001);

    while (bgmDrumTime < drumLimit) {
      const step = bgmDrumStep % stepsPerBar;
      if (stepsPerBar === 6) {
        // 3/4 Holiday Waltz groove (OOM-pah-pah + sleigh bells!)
        if (step === 0) playKick(bgmDrumTime);
        if (step === 2 || step === 4) {
          if (festive) playSleighBell(bgmDrumTime);
          else playClap(bgmDrumTime);
        }
        if (step % 2 === 1 && !festive) playHat(bgmDrumTime);
      } else {
        if (step % 2 === 0) playKick(bgmDrumTime);
        if (step === 2 || step === 6) playClap(bgmDrumTime);
        if (step % 2 === 1) {
          if (festive) playSleighBell(bgmDrumTime);
          else playHat(bgmDrumTime);
        }
      }
      playBassPulse(bgmDrumTime, eighthSec, song, bgmDrumStep, stepsPerBar);
      bgmDrumTime += eighthSec;
      bgmDrumStep++;
    }

    if (bgmNextTime >= horizon) break;
    const [midi, beats] = song.notes[bgmNoteIndex];
    const sec = beats * beatSec;
    playSynthLead(bgmNextTime, sec, midi, festive);
    bgmNextTime += sec;
    bgmNoteIndex++;
    if (bgmNoteIndex >= song.notes.length) {
      bgmNoteIndex = 0;
      if (bgmMode === 'auto') bgmSongIndex = (bgmSongIndex + 1) % songOrder.length;
      const nextKey = activeSongKey();
      const nextSong = nurserySongs[nextKey] || nurserySongs.babyshark;
      bgmDrumStep = 0;
      bgmDrumTime = bgmNextTime;
      bgmSongEndTime = bgmNextTime + songTotalBeats[nextKey] * (60 / nextSong.bpm);
    }
  }
}

let cloudBgmSource = null;
let cloudBgmGain = null;
const cloudBufferCache = new Map();

function stopCloudBgm() {
  if (cloudBgmSource) {
    try { cloudBgmSource.stop(); } catch {}
    try { cloudBgmSource.disconnect(); } catch {}
    cloudBgmSource = null;
  }
  if (cloudBgmGain) {
    try { cloudBgmGain.disconnect(); } catch {}
    cloudBgmGain = null;
  }
}

async function startCloudBgm(songId, sessionId) {
  try {
    const record = await getSongById(songId);
    if (!record || sessionId !== bgmSession || !enabled) return;
    if (!prepare()) return;
    if (context.state !== 'running') await unlock();
    if (sessionId !== bgmSession || !enabled) return;
    let buffer = cloudBufferCache.get(songId);
    if (!buffer) {
      const bytes = await getSongBuffer(record);
      if (!bytes || sessionId !== bgmSession || !enabled) return;
      buffer = await new Promise((resolve, reject) => context.decodeAudioData(bytes, resolve, reject));
      if (cloudBufferCache.size >= 6) {
        const firstKey = cloudBufferCache.keys().next().value;
        cloudBufferCache.delete(firstKey);
      }
      cloudBufferCache.set(songId, buffer);
    }
    if (sessionId !== bgmSession || !enabled) return;
    stopCloudBgm();
    const trim = getSongTrim(record, buffer.duration);
    const startSec = Math.max(0, Math.min(buffer.duration - 0.1, trim.start || 0));
    const endSec = Math.max(startSec + 0.25, Math.min(buffer.duration, trim.end || buffer.duration));
    const src = context.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = startSec;
    src.loopEnd = endSec;
    const gain = context.createGain();
    gain.gain.value = 0.72;
    src.connect(gain);
    gain.connect(output);
    src.start(0, startSec);
    cloudBgmSource = src;
    cloudBgmGain = gain;
  } catch { /* Fallback silently if cloud song fails to decode. */ }
}

function startBgm(choice = 'auto') {
  stopBgm();
  const sessionId = ++bgmSession;
  if (!enabled || choice === 'off') return;
  activeBgmChoice = choice;
  if (!prepare()) return;
  if (context.state !== 'running') {
    unlock(true).then(ok => {
      if (ok && bgmTimer) scheduleBgm();
    });
  }
  if (typeof choice === 'string' && choice.startsWith('cloud:')) {
    startCloudBgm(choice.slice(6), sessionId);
    return;
  }
  bgmMode = nurserySongs[choice] ? choice : 'auto';
  bgmNoteIndex = 0;
  bgmDrumStep = 0;
  bgmNextTime = context.currentTime + 0.06;
  bgmDrumTime = bgmNextTime;
  const key = activeSongKey();
  const song = nurserySongs[key] || nurserySongs.babyshark;
  bgmSongEndTime = bgmNextTime + songTotalBeats[key] * (60 / song.bpm);
  bgmTimer = setInterval(scheduleBgm, 90);
  scheduleBgm();
}

async function previewBgm(choice = 'auto') {
  stop();
  const id = ++bgmSession;
  if (!enabled || choice === 'off') return;
  await unlock();
  if (id !== bgmSession) return;
  startBgm(choice);
  const playId = bgmSession;
  const previewMs = typeof choice === 'string' && choice.startsWith('cloud:') ? 5000 : 3200;
  bgmPreviewStop = setTimeout(() => {
    if (playId === bgmSession) stop();
  }, previewMs);
}

function stopBgm() {
  activeBgmChoice = null;
  stopCloudBgm();
  if (bgmPreviewStop) {
    clearTimeout(bgmPreviewStop);
    bgmPreviewStop = 0;
  }
  if (bgmTimer) {
    clearInterval(bgmTimer);
    bgmTimer = 0;
  }
}

function stop() {
  bgmSession++;
  stopBgm();
  for (const [source, release] of sources) {
    try { source.stop(); } catch {}
    release();
  }
  bursts.clear();
}

function wakeAudio() {
  if (!enabled) return;
  const legacyNeeds = isLegacyIOS && (!silentAudio || silentAudio.paused);
  const ctxPaused = Boolean(context && context.state !== 'running');
  if (context && context.state === 'interrupted') {
    // Rebuilding inside a direct user tap guarantees iOS Safari binds to the active AirPlay TV route.
    resetForOutputRoute(false);
    return;
  }
  enablePlaybackAudioSession(legacyNeeds || ctxPaused || routeNeedsCheck);
  if (ctxPaused) {
    unlock(true).then(ok => {
      if (ok) {
        if (bgmTimer) scheduleBgm();
        if (routeNeedsCheck) verifyAudioClockOrRebuild();
      } else {
        resetForOutputRoute(false);
      }
    });
  } else if (routeNeedsCheck && context) {
    verifyAudioClockOrRebuild();
  }
}
function recoverAfterRouteOrFocus(fromDeviceChange = false) {
  if (!enabled || (typeof document !== 'undefined' && document.hidden)) return;
  routeNeedsCheck = true;
  enablePlaybackAudioSession(true);
  if (!context) return;
  if (fromDeviceChange || context.state !== 'running') {
    scheduleRouteRecovery();
  } else {
    verifyAudioClockOrRebuild();
  }
}
if (typeof window !== 'undefined') {
  for (const evt of ['touchend', 'click', 'pointerup', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(evt, wakeAudio, {capture: true, passive: true});
  }
  // Opening Control Center on iPhone to toggle AirPlay Screen Mirroring fires blur -> focus
  // without hiding the page; mark routeNeedsCheck so we verify/rebind AudioContext on return.
  window.addEventListener('blur', () => { if (context) routeNeedsCheck = true; });
  window.addEventListener('focus', () => recoverAfterRouteOrFocus(false));
  window.addEventListener('pageshow', () => recoverAfterRouteOrFocus(false));
  window.addEventListener('pagehide', pausePlaybackAudioSession);
}
if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
  try {
    navigator.mediaDevices.addEventListener('devicechange', () => recoverAfterRouteOrFocus(true));
  } catch {}
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pausePlaybackAudioSession();
    else recoverAfterRouteOrFocus(false);
  });
}

export const gameAudio = {
  get enabled() { return enabled; },
  setEnabled(value) {
    enabled = Boolean(value);
    if (!enabled) {
      stop();
      pausePlaybackAudioSession();
    } else if (context) {
      resetForOutputRoute(true);
    } else {
      enablePlaybackAudioSession(true);
    }
    try { localStorage.setItem(preferenceKey, enabled ? '1' : '0'); } catch {}
  },
  unlock, play, stop, startBgm, stopBgm, previewBgm, resetForOutputRoute
};
