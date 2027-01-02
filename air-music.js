// Air Music (空气音乐 · AIR MUSIC):
// Live-camera MediaPipe HandLandmarker (2 hands × 21 landmarks) musical instrument sandbox!
// - Renders crisp hand skeleton dots & bone lines over the live camera feed.
// - Mode 1 (Strings / 空气琴弦): Pinch thumb + index on both hands & pull apart anywhere on screen
//   to stretch a glowing musical string; release to anchor in mid-air. Shorter = higher pitch,
//   longer = lower pitch. Swipe fingertips across any string to pluck & vibrate it!
// - Mode 2 (Drums & Cymbals / 空气鼓组): Screen splits vertically into Top 1/3 Cymbals (碟/钹)
//   and Bottom 2/3 Drums (鼓). Pinch & pull with both hands to size & place cymbals or drums
//   anywhere; different sizes synthesize distinct drum/cymbal voices & pitches!
import {getSharedAudioContext, enablePlaybackAudioSession, gameAudio} from './sound.js?v=17';

const TAU = Math.PI * 2;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const dist2 = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
// Aspect-corrected isotropic distance so 16:9 landscape & 9:16 portrait hands stay 100% rotation-invariant!
const distA = (ax, ay, bx, by, aspect = 1) => Math.hypot((ax - bx) * aspect, ay - by);

export const AIR_MUSIC_MODES = {
  STRINGS: 'strings',
  DRUMS: 'drums',
  DRAW: 'draw'
};

export const DRAW_SPEED_PRESETS = {
  slow: {sec: 8.0, label: '慢 8s'},
  normal: {sec: 6.0, label: '中 6s'},
  fast: {sec: 4.0, label: '快 4s'}
};

// Exact vertical zone boundary: Top 1/3 = Cymbals (碟), Bottom 2/3 = Drums (鼓)
export const CYMBAL_ZONE_Y = 1 / 3;

// Standard MediaPipe 21-landmark hand skeleton connections
export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],           // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],           // Index
  [0, 9], [9, 10], [10, 11], [11, 12],      // Middle
  [0, 13], [13, 14], [14, 15], [15, 16],    // Ring
  [0, 17], [17, 18], [18, 19], [19, 20],    // Pinky
  [5, 9], [9, 13], [13, 17]                 // Palm arch
];

const MAX_STRINGS = 12;
const MAX_PADS = 12;
const MAX_STROKES = 28;
const MIN_STRETCH_DIST = 0.075;
// Strict 3D thumb[4]+index[8] touching thresholds + rotation-proof release confirmation
export const PINCH_HOLD_SEC = 0.5;
export const PINCH_ON_RATIO = 0.30;
export const PINCH_OFF_RATIO = 0.56;
export const RELEASE_CONFIRM_SEC = 0.08;
export const DRAW_RELEASE_GRACE_SEC = 0.14;
export const DRAW_MISSING_GRACE_SEC = 0.30;
const STRETCH_MISSING_GRACE_SEC = 0.28;
const CLAP_COOLDOWN_SEC = 0.9;

/**
 * Lightweight 2D One-Euro adaptive low-pass filter:
 * - Silky steady with zero micro-jitter when aiming or drawing slowly
 * - Near-zero latency when sweeping rapidly across the screen
 */
export function createOneEuroFilter2D({minCutoff = 1.8, beta = 20.0, dCutoff = 1.0, deadzone = 0.0022} = {}) {
  let xPrev = null, yPrev = null;
  let dxPrev = 0, dyPrev = 0;

  const alpha = (cutoff, dt) => {
    const r = TAU * cutoff * dt;
    return r / (r + 1);
  };

  return {
    reset() {
      xPrev = null;
      yPrev = null;
      dxPrev = 0;
      dyPrev = 0;
    },
    filter(x, y, dt = 0.016) {
      const safeDt = clamp(Number(dt) || 0.016, 0.004, 0.12);
      if (xPrev == null || yPrev == null) {
        xPrev = x;
        yPrev = y;
        dxPrev = 0;
        dyPrev = 0;
        return {x, y};
      }
      const rawDx = x - xPrev;
      const rawDy = y - yPrev;
      if (Math.hypot(rawDx, rawDy) < deadzone) {
        return {x: xPrev, y: yPrev};
      }
      const aD = alpha(dCutoff, safeDt);
      const edx = dxPrev + aD * (rawDx / safeDt - dxPrev);
      const edy = dyPrev + aD * (rawDy / safeDt - dyPrev);
      dxPrev = edx;
      dyPrev = edy;
      const speed = Math.hypot(edx, edy);
      const cutoff = minCutoff + beta * speed;
      const a = alpha(cutoff, safeDt);
      xPrev = xPrev + a * rawDx;
      yPrev = yPrev + a * rawDy;
      return {x: xPrev, y: yPrev};
    }
  };
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const AIR_MUSIC_STRING_SETS = {
  // 7根弦: C4、D4、E4、F4、G4、A4、B4
  strings7: {label: '7根弦', range: 'C4–B4', midis: [60, 62, 64, 65, 67, 69, 71]},
  // 8根弦: C4、D4、E4、F4、G4、A4、B4、C5
  strings8: {label: '8根弦', range: 'C4–C5', midis: [60, 62, 64, 65, 67, 69, 71, 72]},
  // 10根弦: G3、A3、C4、D4、E4、F4、G4、A4、B4、C5
  strings10: {label: '10根弦', range: 'G3–C5', midis: [55, 57, 60, 62, 64, 65, 67, 69, 71, 72]}
};
const SCALES = {
  strings7: AIR_MUSIC_STRING_SETS.strings7.midis,
  strings8: AIR_MUSIC_STRING_SETS.strings8.midis,
  strings10: AIR_MUSIC_STRING_SETS.strings10.midis,
  // C3 .. E5 (12 harmonious notes, always musical!)
  pentatonic: [48, 50, 52, 55, 57, 60, 62, 64, 67, 69, 72, 76],
  // C3 .. C5 C Major (15 notes)
  major: [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72],
  // C3 .. C5 Chromatic (25 notes)
  chromatic: Array.from({length: 25}, (_, i) => 48 + i)
};

const STRING_COLORS = [
  '#ff6fa8', '#ff8e53', '#ffd447', '#73f57d', '#38e8ff', '#62a4ff', '#b37dff'
];

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToName(midi) {
  const n = Math.round(midi);
  return NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
}

/**
 * Map normalized vertical position y (0=top .. 1=bottom) to the 10-string arrangement:
 * Top (row 0) = C5 (highest), Bottom (row 9) = G3 (lowest).
 */
export function yToTenStringNote(ny) {
  const midis = AIR_MUSIC_STRING_SETS.strings10.midis;
  const n = midis.length; // 10
  // Slight top/bottom margin so HUD & toolbar stay clear while full screen maps cleanly to 10 lanes
  const frac = clamp((ny - 0.08) / 0.82, 0, 0.9999);
  const row = clamp(Math.floor(frac * n), 0, n - 1); // 0 = top (C5), 9 = bottom (G3)
  const scaleIndex = n - 1 - row;
  const midi = midis[scaleIndex];
  const freq = Math.round(midiToFreq(midi) * 100) / 100;
  const color = STRING_COLORS[scaleIndex % STRING_COLORS.length];
  return {row, scaleIndex, midi, freq, noteName: midiToName(midi), color};
}

/**
 * Map normalized string length (0..1) inversely to a musical note:
 * shorter string -> higher pitch, longer string -> lower pitch.
 */
export function lengthToStringNote(normLen, scaleKey = 'pentatonic') {
  const scale = SCALES[scaleKey] || SCALES.pentatonic;
  // Shorter (~0.08) -> highest index; Longer (~0.76) -> lowest index (0)
  const t = clamp((normLen - 0.08) / 0.66, 0, 1);
  const idx = Math.round((1 - t) * (scale.length - 1));
  const midi = scale[clamp(idx, 0, scale.length - 1)];
  const freq = Math.round(midiToFreq(midi) * 100) / 100;
  const color = STRING_COLORS[idx % STRING_COLORS.length];
  return {midi, freq, noteName: midiToName(midi), color, scaleIndex: idx};
}

/**
 * Classify a drum or cymbal pad by vertical zone (`cymbal` for top 1/3, `drum` for bottom 2/3)
 * and normalized diameter (`diameter` = 2 * radius). Larger diameter -> deeper voice & lower pitch!
 */
export function classifyPercussionBySize(zone, diameter) {
  const d = clamp(Number(diameter) || 0.18, 0.08, 0.50);
  if (zone === 'cymbal') {
    if (d < 0.165) {
      const pitchScale = 1.18 - clamp((d - 0.08) / 0.085, 0, 1) * 0.22;
      return {
        zone: 'cymbal',
        kind: 'hihat',
        label: '小水镲',
        en: 'SPLASH',
        baseFreq: Math.round(620 * pitchScale),
        endFreq: Math.round(480 * pitchScale),
        decay: 0.19,
        color: '#ffe885',
        rimColor: '#fff6c7'
      };
    }
    if (d < 0.265) {
      const pitchScale = 1.12 - clamp((d - 0.165) / 0.10, 0, 1) * 0.22;
      return {
        zone: 'cymbal',
        kind: 'crash',
        label: '中吊镲',
        en: 'CRASH',
        baseFreq: Math.round(420 * pitchScale),
        endFreq: Math.round(310 * pitchScale),
        decay: 0.68,
        color: '#f5be48',
        rimColor: '#ffea9c'
      };
    }
    const pitchScale = 1.06 - clamp((d - 0.265) / 0.20, 0, 1) * 0.20;
    return {
      zone: 'cymbal',
      kind: 'ride',
      label: '大叮叮镲',
      en: 'RIDE',
      baseFreq: Math.round(305 * pitchScale),
      endFreq: Math.round(230 * pitchScale),
      decay: 1.08,
      color: '#de9a2b',
      rimColor: '#ffe08a'
    };
  }

  // Bottom 2/3 Drums: smaller = higher/snappier, larger = deeper/punchier
  if (d < 0.165) {
    const t = clamp((d - 0.08) / 0.085, 0, 1);
    return {
      zone: 'drum',
      kind: 'snare',
      label: '脆军鼓',
      en: 'SNARE',
      baseFreq: Math.round(255 - t * 40),
      endFreq: Math.round(140 - t * 20),
      decay: 0.22,
      color: '#38e8ff',
      rimColor: '#b8f7ff'
    };
  }
  if (d < 0.245) {
    const t = clamp((d - 0.165) / 0.08, 0, 1);
    return {
      zone: 'drum',
      kind: 'tom_high',
      label: '高音鼓',
      en: 'HI TOM',
      baseFreq: Math.round(270 - t * 55),
      endFreq: Math.round(150 - t * 30),
      decay: 0.30,
      color: '#5cf29c',
      rimColor: '#c9ffe0'
    };
  }
  if (d < 0.335) {
    const t = clamp((d - 0.245) / 0.09, 0, 1);
    return {
      zone: 'drum',
      kind: 'tom_low',
      label: '中低鼓',
      en: 'LOW TOM',
      baseFreq: Math.round(182 - t * 42),
      endFreq: Math.round(92 - t * 20),
      decay: 0.38,
      color: '#b47bff',
      rimColor: '#e4ceff'
    };
  }
  const t = clamp((d - 0.335) / 0.165, 0, 1);
  return {
    zone: 'drum',
    kind: 'kick',
    label: '重低音大鼓',
    en: 'KICK',
    baseFreq: Math.round(126 - t * 28),
    endFreq: Math.round(52 - t * 12),
    decay: 0.46,
    color: '#ff6ca8',
    rimColor: '#ffc9df'
  };
}

/**
 * Aspect-ratio isotropic 3D scale-invariant Thumb tip (4) + Index tip (8) pinch detector with rotation-proof release.
 * - Engage (!prevPinched): strict aspect-corrected 3D touching + trailing-bone proximity check.
 * - Hold/Release (prevPinched): ignores monocular z jitter, protects against palm foreshortening via lockedRefScale,
 *   and inspects BOTH fingertips (4, 8) AND trailing thumb/index bones (3—4 vs 6—7—8). Rotating fingers or wrist
 *   NEVER falsely cuts a stroke or stretch!
 */
export function detectHandPinch(hand, prevPinched = false, activeHold = false, opts = {}) {
  const lm = hand?.landmarks;
  if (!Array.isArray(lm) || lm.length < 21) {
    return {pinched: false, explicitlyReleased: true, point: null, ratio: 99, segRatio: 99, refScale: 0};
  }
  const aspect = clamp(Number(opts?.aspect) || 1, 0.45, 2.5);
  const thumb = lm[4];
  const index = lm[8];
  const rawPalmA = distA(lm[0].x, lm[0].y, lm[9].x, lm[9].y, aspect);
  const palmWidthA = distA(lm[5].x, lm[5].y, lm[17].x, lm[17].y, aspect);
  const fallbackScale = Number(hand.palmScale) || 0;
  const palmScale = Math.max(rawPalmA, palmWidthA * 1.12, fallbackScale * (aspect >= 1 ? 1 : aspect));
  if (!Number.isFinite(palmScale) || palmScale < 0.04) {
    return {pinched: false, explicitlyReleased: true, point: null, ratio: 99, segRatio: 99, refScale: 0};
  }

  // Rotation-stable reference length combining palm + thumb/index chains + locked pre-rotation scale
  const thumbChain = distA(lm[2].x, lm[2].y, lm[3].x, lm[3].y, aspect) + distA(lm[3].x, lm[3].y, lm[4].x, lm[4].y, aspect);
  const indexChain = distA(lm[5].x, lm[5].y, lm[6].x, lm[6].y, aspect) + distA(lm[6].x, lm[6].y, lm[7].x, lm[7].y, aspect) + distA(lm[7].x, lm[7].y, lm[8].x, lm[8].y, aspect);
  const boneRef = Math.max(palmScale, thumbChain * 0.85, indexChain * 0.72);
  const lockedRef = Number(opts?.lockedRefScale) || 0;
  const effectiveRef = prevPinched ? Math.max(boneRef, lockedRef * 0.82) : boneRef;

  const dxA = (thumb.x - index.x) * aspect;
  const dy = thumb.y - index.y;
  const dz = (Number.isFinite(thumb.z) && Number.isFinite(index.z)) ? Math.abs(thumb.z - index.z) * aspect : 0;
  const d2 = Math.hypot(dxA, dy);
  const d3 = Math.hypot(dxA, dy, dz * 0.75);
  const ratio = d3 / palmScale;
  const ratio2d = d2 / palmScale;
  const zRatio = dz / palmScale;

  // Trailing finger segments behind the tips: thumb [3—4] vs index [7—8] and [6—7] (。—。—)
  const tipRatio = d2 / effectiveRef;
  const jointRatio = distA(lm[3].x, lm[3].y, lm[7].x, lm[7].y, aspect) / effectiveRef;
  const seg34_78 = segmentToSegmentDistA(lm[3].x, lm[3].y, lm[4].x, lm[4].y, lm[7].x, lm[7].y, lm[8].x, lm[8].y, aspect);
  const seg34_67 = segmentToSegmentDistA(lm[3].x, lm[3].y, lm[4].x, lm[4].y, lm[6].x, lm[6].y, lm[7].x, lm[7].y, aspect);
  const segRatio = Math.min(seg34_78, seg34_67) / effectiveRef;
  const knuckleDist = distA(lm[3].x, lm[3].y, lm[6].x, lm[6].y, aspect);
  // Closed "O" pinch loop check: tips are closer together than the knuckles right behind them
  const closedLoop = knuckleDist > 0.015 && d2 <= knuckleDist * 0.92 && tipRatio < 0.72;

  const point = {x: (thumb.x + index.x) * 0.5, y: (thumb.y + index.y) * 0.5};

  if (!prevPinched) {
    // Engage: aspect-corrected 3D touching + trailing bone closeness (rejects loose/open & angled z-separation)
    const pinched = ratio < PINCH_ON_RATIO && ratio2d < 0.28 && zRatio < 0.34 && (segRatio < 0.26 || ratio2d < 0.22);
    return {pinched, explicitlyReleased: !pinched, point, ratio, tipRatio, segRatio, jointRatio, refScale: effectiveRef};
  }

  // Already pinched: ignore monocular z rotation jitter & require BOTH tips AND trailing bones to open wide!
  const tipsWide = tipRatio >= (activeHold ? PINCH_OFF_RATIO : 0.44);
  const bonesWide = segRatio >= (activeHold ? 0.34 : 0.26) && jointRatio >= (activeHold ? 0.42 : 0.32);
  const superWide = tipRatio >= (activeHold ? 0.82 : 0.60);
  const explicitlyReleased = !closedLoop && ((tipsWide && bonesWide) || superWide);
  return {
    pinched: !explicitlyReleased,
    explicitlyReleased,
    point,
    ratio: tipRatio,
    tipRatio,
    segRatio,
    jointRatio,
    refScale: effectiveRef
  };
}

/**
 * Check if all 4 required fingertips — Left thumb(4), Left index(8), Right thumb(4), Right index(8) —
 * are gathered tightly together at one shared spot (aspect-corrected).
 */
export function detectFourPointCluster(h0, h1, aspect = 1) {
  if (!h0 || !h1 || !h0.pinched || !h1.pinched) {
    return {together: false, center: null, spread: 99, maxRad: 99};
  }
  const lm0 = h0.hand?.landmarks;
  const lm1 = h1.hand?.landmarks;
  if (!Array.isArray(lm0) || lm0.length < 21 || !Array.isArray(lm1) || lm1.length < 21) {
    return {together: false, center: null, spread: 99, maxRad: 99};
  }
  const asp = clamp(Number(aspect) || 1, 0.45, 2.5);
  const s0 = Math.max(0.04, distA(lm0[0].x, lm0[0].y, lm0[9].x, lm0[9].y, asp), Number(h0.hand?.palmScale) || 0);
  const s1 = Math.max(0.04, distA(lm1[0].x, lm1[0].y, lm1[9].x, lm1[9].y, asp), Number(h1.hand?.palmScale) || 0);
  const avgScale = (s0 + s1) * 0.5;

  const pts = [lm0[4], lm0[8], lm1[4], lm1[8]];
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25;
  let maxRad = 0;
  for (const p of pts) {
    const d = distA(p.x, p.y, cx, cy, asp);
    if (d > maxRad) maxRad = d;
  }
  const pinchDist = distA(h0.pinchPoint.x, h0.pinchPoint.y, h1.pinchPoint.x, h1.pinchPoint.y, asp);
  const maxPinchDist = Math.max(0.11, avgScale * 1.18);
  const maxClusterRad = Math.max(0.08, avgScale * 0.88);
  const together = pinchDist <= maxPinchDist && maxRad <= maxClusterRad;
  return {together, center: {x: cx, y: cy}, spread: pinchDist, maxRad};
}

/**
 * Pure helper evaluating whether two open palms are merged/clapped together (双掌合并, aspect-corrected).
 */
export function detectPalmClap(h0, h1, aspect = 1) {
  if (!h0 || !h1) return {clapping: false, separated: false, palmDist: 99, mid: null};
  const asp = clamp(Number(aspect) || 1, 0.45, 2.5);
  const lm0 = h0.hand?.landmarks;
  const lm1 = h1.hand?.landmarks;
  const s0 = Math.max(0.04, lm0?.[0] && lm0?.[9] ? distA(lm0[0].x, lm0[0].y, lm0[9].x, lm0[9].y, asp) : (Number(h0.hand?.palmScale) || 0.08));
  const s1 = Math.max(0.04, lm1?.[0] && lm1?.[9] ? distA(lm1[0].x, lm1[0].y, lm1[9].x, lm1[9].y, asp) : (Number(h1.hand?.palmScale) || 0.08));
  const avgScale = (s0 + s1) * 0.5;
  const palmDist = distA(h0.palm.x, h0.palm.y, h1.palm.x, h1.palm.y, asp);
  const midKnuckleDist = (lm0?.[9] && lm1?.[9])
    ? distA(lm0[9].x, lm0[9].y, lm1[9].x, lm1[9].y, asp)
    : palmDist;
  const wristDist = (lm0?.[0] && lm1?.[0])
    ? distA(lm0[0].x, lm0[0].y, lm1[0].x, lm1[0].y, asp)
    : palmDist;
  const effectiveDist = Math.min(palmDist, midKnuckleDist);
  const mid = {x: (h0.palm.x + h1.palm.x) * 0.5, y: (h0.palm.y + h1.palm.y) * 0.5};
  const openBoth = !h0.pinched && !h1.pinched;
  const palmsMerged = effectiveDist <= Math.max(0.115, avgScale * 1.18) && wristDist <= Math.max(0.20, avgScale * 2.1);
  const clapping = openBoth && palmsMerged;
  const separated = effectiveDist >= Math.max(0.16, avgScale * 1.55);
  return {clapping, separated, palmDist: effectiveDist, avgScale, mid};
}

/**
 * 2D segment intersection test (p1->p2 vs a->b) for crisp fingertip string plucking.
 */
export function segmentsIntersect(p1x, p1y, p2x, p2y, ax, ay, bx, by) {
  const rX = p2x - p1x, rY = p2y - p1y;
  const sX = bx - ax, sY = by - ay;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-7) return false;
  const qpx = ax - p1x, qpy = ay - p1y;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  return t >= 0 && t <= 1 && u >= -0.02 && u <= 1.02;
}

function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return {dist: Math.hypot(px - ax, py - ay), t: 0, cx: ax, cy: ay};
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const cx = ax + dx * t, cy = ay + dy * t;
  return {dist: Math.hypot(px - cx, py - cy), t, cx, cy};
}

function segmentToSegmentDistA(ax, ay, bx, by, cx, cy, dx, dy, aspect = 1) {
  const aax = ax * aspect, bbx = bx * aspect, ccx = cx * aspect, ddx = dx * aspect;
  if (segmentsIntersect(aax, ay, bbx, by, ccx, cy, ddx, dy)) return 0;
  return Math.min(
    pointToSegmentDist(aax, ay, ccx, cy, ddx, dy).dist,
    pointToSegmentDist(bbx, by, ccx, cy, ddx, dy).dist,
    pointToSegmentDist(ccx, cy, aax, ay, bbx, by).dist,
    pointToSegmentDist(ddx, dy, aax, ay, bbx, by).dist
  );
}

// =====================================================================
// WEB AUDIO SYNTHESIZER (Shared AudioContext — iOS & AirPlay Safe!)
// =====================================================================
let cachedNoiseCtx = null;
let cachedNoiseBuf = null;

function getAudioCtxSafe() {
  if (!gameAudio.enabled) return null;
  try {
    enablePlaybackAudioSession();
    const ctx = getSharedAudioContext();
    if (!ctx) return null;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx) {
  if (cachedNoiseCtx === ctx && cachedNoiseBuf) return cachedNoiseBuf;
  const len = Math.floor(ctx.sampleRate * 1.2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  cachedNoiseCtx = ctx;
  cachedNoiseBuf = buf;
  return buf;
}

function synthStringPluck(freq, velocity = 0.8, timbre = 'harp') {
  const ctx = getAudioCtxSafe();
  if (!ctx) return;
  const now = ctx.currentTime;
  const vel = clamp(velocity, 0.25, 1.0);
  const decay = timbre === 'synth' ? 1.15 : timbre === 'guitar' ? 1.35 : 1.75;

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(0.28 * vel, now + 0.008);
  master.gain.exponentialRampToValueAtTime(0.0001, now + decay);

  // Low-pass filter sweeps down naturally like a real vibrating string!
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(7200, freq * (timbre === 'guitar' ? 8 : 6.5)), now);
  filter.frequency.exponentialRampToValueAtTime(Math.max(240, freq * 1.7), now + decay * 0.72);
  filter.Q.value = timbre === 'synth' ? 3.2 : 1.4;

  filter.connect(master);
  master.connect(ctx.destination);

  // Primary string oscillator
  const osc1 = ctx.createOscillator();
  osc1.type = timbre === 'guitar' ? 'sawtooth' : timbre === 'synth' ? 'sawtooth' : 'triangle';
  osc1.frequency.setValueAtTime(freq, now);
  osc1.connect(filter);

  // Harmonic overtone oscillator (2nd or 3rd harmonic shimmer)
  const osc2 = ctx.createOscillator();
  const ovGain = ctx.createGain();
  osc2.type = 'sine';
  osc2.frequency.setValueAtTime(freq * (timbre === 'synth' ? 2.004 : 2), now);
  ovGain.gain.setValueAtTime(timbre === 'harp' ? 0.34 : 0.24, now);
  ovGain.gain.exponentialRampToValueAtTime(0.001, now + decay * 0.55);
  osc2.connect(ovGain);
  ovGain.connect(filter);

  // Short finger/pick transient pluck burst
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const nFilter = ctx.createBiquadFilter();
  nFilter.type = 'bandpass';
  nFilter.frequency.value = clamp(freq * 3.2, 600, 4800);
  nFilter.Q.value = 1.8;
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.16 * vel, now);
  nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
  noise.connect(nFilter);
  nFilter.connect(nGain);
  nGain.connect(master);

  osc1.start(now);
  osc2.start(now);
  noise.start(now);
  osc1.stop(now + decay + 0.05);
  osc2.stop(now + decay + 0.05);
  noise.stop(now + 0.045);
}

function synthPercussionHit(spec, velocity = 0.85) {
  const ctx = getAudioCtxSafe();
  if (!ctx || !spec) return;
  const now = ctx.currentTime;
  const vel = clamp(velocity, 0.3, 1.0);
  const decay = spec.decay || 0.35;

  if (spec.zone === 'cymbal') {
    // Metallic multi-ratio square oscillators + highpass shimmer noise
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.24 * vel, now + 0.004);
    master.gain.exponentialRampToValueAtTime(0.0001, now + decay);

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = spec.kind === 'hihat' ? 5400 : spec.kind === 'crash' ? 2800 : 2100;
    hp.connect(master);
    master.connect(ctx.destination);

    const ratios = [1, 1.342, 1.612, 1.984, 2.536, 3.112];
    const base = spec.baseFreq || 380;
    for (const r of ratios) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(base * r, now);
      const g = ctx.createGain();
      g.gain.value = 0.09;
      osc.connect(g);
      g.connect(hp);
      osc.start(now);
      osc.stop(now + decay + 0.04);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = spec.kind === 'hihat' ? 8400 : spec.kind === 'crash' ? 5600 : 4200;
    bp.Q.value = 0.7;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.32 * vel, now);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + decay * 0.92);
    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(master);
    noise.start(now);
    noise.stop(now + decay + 0.04);
    return;
  }

  // Drum synthesis (Kick / Toms / Snare)
  const osc = ctx.createOscillator();
  const bodyGain = ctx.createGain();
  osc.type = spec.kind === 'kick' ? 'sine' : 'triangle';
  osc.frequency.setValueAtTime(spec.baseFreq || 160, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(28, spec.endFreq || 60), now + (spec.kind === 'kick' ? 0.14 : decay * 0.65));

  bodyGain.gain.setValueAtTime(0.0001, now);
  bodyGain.gain.linearRampToValueAtTime((spec.kind === 'kick' ? 0.56 : 0.36) * vel, now + 0.005);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + decay);

  osc.connect(bodyGain);
  bodyGain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + decay + 0.04);

  // Stick attack click / snare wires
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const nf = ctx.createBiquadFilter();
  nf.type = spec.kind === 'snare' ? 'highpass' : 'bandpass';
  nf.frequency.value = spec.kind === 'snare' ? 1450 : spec.kind === 'kick' ? 420 : 1100;
  nf.Q.value = spec.kind === 'snare' ? 0.7 : 1.4;
  const ng = ctx.createGain();
  const noisePeak = spec.kind === 'snare' ? 0.34 * vel : 0.12 * vel;
  const noiseDur = spec.kind === 'snare' ? 0.19 : 0.035;
  ng.gain.setValueAtTime(noisePeak, now);
  ng.gain.exponentialRampToValueAtTime(0.0001, now + noiseDur);
  noise.connect(nf);
  nf.connect(ng);
  ng.connect(ctx.destination);
  noise.start(now);
  noise.stop(now + noiseDur + 0.02);
}

function synthPinchArmed() {
  const ctx = getAudioCtxSafe();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(660, now);
  osc.frequency.exponentialRampToValueAtTime(990, now + 0.08);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.14, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.16);
}

function synthClapClear() {
  const ctx = getAudioCtxSafe();
  if (!ctx) return;
  const now = ctx.currentTime;
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(1450, now);
  bp.frequency.exponentialRampToValueAtTime(380, now + 0.22);
  bp.Q.value = 1.2;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.32, now + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
  noise.connect(bp).connect(gain).connect(ctx.destination);
  noise.start(now);
  noise.stop(now + 0.27);
}

// =====================================================================
// GAME STATE & LOGIC
// =====================================================================
let g = null;
let nextId = 1;

function createState(options = {}) {
  const mode = options.airMusicMode === AIR_MUSIC_MODES.DRUMS
    ? AIR_MUSIC_MODES.DRUMS
    : options.airMusicMode === AIR_MUSIC_MODES.DRAW
      ? AIR_MUSIC_MODES.DRAW
      : AIR_MUSIC_MODES.STRINGS;
  const scale = SCALES[options.airMusicScale] ? options.airMusicScale : 'strings8';
  const timbre = ['harp', 'guitar', 'synth'].includes(options.airMusicTimbre) ? options.airMusicTimbre : 'harp';
  const drawSpeed = DRAW_SPEED_PRESETS[options.airMusicDrawSpeed] ? options.airMusicDrawSpeed : 'normal';
  const drawSnap = options.airMusicDrawSnap === true || options.airMusicDrawSnap === 'true';
  return {
    mode,
    scale,
    timbre,
    drawSpeed,
    drawSnap,
    aspect: 1,
    time: 0,
    strings: [],
    pads: [],
    strokes: [],            // Mode 3 (DRAW) freehand musical strokes
    pendingDrawStrokes: [], // Brief dropout bridge so fast hand spin never fractures a stroke
    playheadX: 0,           // Mode 3 full-height vertical scan line x (0..1)
    rowFlash: new Array(10).fill(0),
    rowLastPlay: new Array(10).fill(-10),
    lastDrawNote: '',
    demoDrawStroke: null,
    stretch: null,          // Active 2-hand pinch stretch preview (ONLY after 4-point 0.5s hold!)
    stretchReleaseTime: 0,  // Explicit finger-open confirmation timer during active stretch
    stretchMissingTime: 0,  // Brief occlusion grace if a rotated hand flickers out during stretch
    pinchHoldTime: 0,       // Continuous seconds all 4 points (L4,L8,R4,R8) are together
    pinchGraceTime: 0,      // Tiny 70ms occlusion grace during 4-point hold
    lastPinchClusterAt: -10,// Prevents palm-merge clear right after canceling a 4-point cluster
    pinchCharge: null,      // Visual 4-point charge progress {cx,cy,x1,y1,x2,y2,progress,remaining}
    clapArmed: true,        // Ready for first palm-merge clear; re-arms after separating hands
    clapHoldTime: 0,        // Hold timer for calm two-palm merge (双掌合并)
    lastClapAt: -10,        // Cooldown timestamp
    prevTwoPalmDist: null,
    prevTwoPalmMid: null,
    prevClosingSpeed: 0,
    clapClearCount: 0,
    trackedHands: [],
    latestHands: [],
    particles: [],
    ripples: [],
    floats: [],
    banner: '',
    bannerTimer: 0,
    noteCount: 0,
    hitCount: 0,
    demoDrag: null,
    onUiChange: options.onUiChange || null,
    onSfx: options.onSfx || null
  };
}

function showBanner(text, sec = 2.4) {
  if (!g) return;
  g.banner = text;
  g.bannerTimer = sec;
}

function spawnSparks(x, y, color, count = 10) {
  if (!g) return;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + Math.random() * 0.45;
    const sp = 0.08 + Math.random() * 0.22;
    g.particles.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      r: 2.5 + Math.random() * 3.5,
      color,
      life: 0.45 + Math.random() * 0.25,
      maxLife: 0.70
    });
  }
  if (g.particles.length > 96) g.particles.splice(0, g.particles.length - 96);
}

function spawnFloat(x, y, text, color) {
  if (!g) return;
  g.floats.push({x, y, text, color, life: 0.95, maxLife: 0.95});
  if (g.floats.length > 24) g.floats.shift();
}

function addString(x1, y1, x2, y2, playPreview = true, fixedNote = null) {
  if (!g) return null;
  const length = dist2(x1, y1, x2, y2);
  if (length < MIN_STRETCH_DIST) return null;
  const note = fixedNote || lengthToStringNote(length, g.scale);
  const s = {
    id: nextId++,
    x1, y1, x2, y2,
    length,
    midi: note.midi,
    freq: note.freq,
    noteName: note.noteName,
    color: note.color,
    vibAmp: playPreview ? 10 : 0,
    vibPhase: 0,
    glow: playPreview ? 1 : 0,
    lastPluckAt: playPreview ? g.time : -1
  };
  g.strings.push(s);
  if (g.strings.length > MAX_STRINGS) g.strings.shift();
  const mx = (x1 + x2) * 0.5, my = (y1 + y2) * 0.5;
  if (playPreview) {
    synthStringPluck(s.freq, 0.72, g.timbre);
    spawnSparks(mx, my, s.color, 10);
    spawnFloat(mx, my - 0.03, `♪ ${s.noteName}`, s.color);
    showBanner(`✨ 已拉出 ${s.noteName} 琴弦！挥动手指拨响它`, 2.0);
  }
  return s;
}

function addPercussionPad(x1, y1, x2, y2, playPreview = true) {
  if (!g) return null;
  const d = dist2(x1, y1, x2, y2);
  if (d < MIN_STRETCH_DIST) return null;
  const cx = clamp((x1 + x2) * 0.5, 0.06, 0.94);
  const cy = clamp((y1 + y2) * 0.5, 0.06, 0.94);
  const radius = clamp(d * 0.5, 0.055, 0.23);
  const zone = cy < CYMBAL_ZONE_Y ? 'cymbal' : 'drum';
  const spec = classifyPercussionBySize(zone, radius * 2);
  const pad = {
    id: nextId++,
    cx, cy,
    radius,
    diameter: radius * 2,
    ...spec,
    hit: playPreview ? 0.85 : 0,
    wobble: playPreview && zone === 'cymbal' ? 1 : 0,
    wobblePhase: 0,
    lastHitAt: playPreview ? g.time : -1
  };
  g.pads.push(pad);
  if (g.pads.length > MAX_PADS) g.pads.shift();
  if (playPreview) {
    synthPercussionHit(pad, 0.75);
    g.ripples.push({x: cx, y: cy, r: radius, maxR: radius * 1.65, color: pad.color, life: 0.42, maxLife: 0.42});
    spawnFloat(cx, cy - radius * 0.7, `${zone === 'cymbal' ? '✨' : '🥁'} ${pad.label}`, pad.color);
    showBanner(`${zone === 'cymbal' ? '✨ 已放置碟：' : '🥁 已放置鼓：'}${pad.label}（${pad.en}）`, 2.0);
  }
  return pad;
}

function triggerPluck(s, cx, cy, speed = 0.6) {
  if (!g || !s) return false;
  if (g.time - s.lastPluckAt < 0.11) return false;
  const vel = clamp(0.45 + speed * 0.55, 0.45, 1.0);
  s.lastPluckAt = g.time;
  s.vibAmp = 10 + vel * 16;
  s.vibPhase = 0;
  s.glow = 1.0;
  g.noteCount++;
  synthStringPluck(s.freq, vel, g.timbre);
  spawnSparks(cx, cy, s.color, 12);
  spawnFloat(cx, cy - 0.025, `♪ ${s.noteName}`, s.color);
  return true;
}

function triggerPadStrike(pad, speed = 0.75) {
  if (!g || !pad) return false;
  if (g.time - pad.lastHitAt < 0.115) return false;
  const vel = clamp(0.48 + speed * 0.52, 0.48, 1.0);
  pad.lastHitAt = g.time;
  pad.hit = 1.0;
  if (pad.zone === 'cymbal') {
    pad.wobble = 1.0;
    pad.wobblePhase = 0;
  }
  g.hitCount++;
  synthPercussionHit(pad, vel);
  g.ripples.push({x: pad.cx, y: pad.cy, r: pad.radius * 0.9, maxR: pad.radius * 1.85, color: pad.color, life: 0.46, maxLife: 0.46});
  spawnSparks(pad.cx, pad.cy, pad.color, pad.zone === 'cymbal' ? 14 : 10);
  spawnFloat(pad.cx, pad.cy - pad.radius * 0.75, `${pad.zone === 'cymbal' ? '✨' : '🥁'} ${pad.label}`, pad.color);
  return true;
}

function rowCenterY(row) {
  return 0.08 + ((row + 0.5) / 10) * 0.82;
}

function applyDrawLaneSnap(y, prevRow = -1) {
  const cy = clamp(y, 0.04, 0.96);
  if (!g?.drawSnap) return cy;
  const note = yToTenStringNote(cy);
  // Gentle hysteresis when staying close to the previous lane so horizontal notes stay rock-steady
  if (prevRow >= 0 && Math.abs(cy - rowCenterY(prevRow)) < 0.052) {
    return cy * 0.15 + rowCenterY(prevRow) * 0.85;
  }
  return cy * 0.18 + rowCenterY(note.row) * 0.82;
}

function beginDrawStroke(x, y, useSnap = true) {
  if (!g) return null;
  const cx = clamp(x, 0.02, 0.98);
  const cy = useSnap ? applyDrawLaneSnap(y, -1) : clamp(y, 0.04, 0.96);
  const note = yToTenStringNote(cy);
  const stroke = {
    id: nextId++,
    points: [{x: cx, y: cy, ...note}],
    glow: 0.7,
    activeInSweep: false,
    lastHitRow: -1,
    lastHitAt: -10
  };
  g.strokes.push(stroke);
  if (g.strokes.length > MAX_STROKES) g.strokes.shift();
  return stroke;
}

function appendDrawPoint(stroke, x, y, useSnap = true) {
  if (!stroke || !stroke.points.length) return;
  const last = stroke.points[stroke.points.length - 1];
  const cx = clamp(x, 0.02, 0.98);
  const cy = useSnap ? applyDrawLaneSnap(y, last.row) : clamp(y, 0.04, 0.96);
  if (dist2(last.x, last.y, cx, cy) < 0.0085) return;
  const note = yToTenStringNote(cy);
  stroke.points.push({x: cx, y: cy, ...note});
  if (stroke.points.length > 220) stroke.points.shift();
}

function finishDrawStroke(stroke) {
  if (!stroke || !stroke.points.length) return;
  if (stroke.points.length === 1) {
    const p0 = stroke.points[0];
    const x2 = clamp(p0.x + 0.018, 0.02, 0.98);
    stroke.points.push({...p0, x: x2});
  }
}

function updateDrawPlayhead(dt) {
  if (!g || g.mode !== AIR_MUSIC_MODES.DRAW) return;
  for (let i = 0; i < g.rowFlash.length; i++) {
    if (g.rowFlash[i] > 0) g.rowFlash[i] = Math.max(0, g.rowFlash[i] - dt * 3.4);
  }
  for (const s of g.strokes) {
    if (s.glow > 0) s.glow = Math.max(0, s.glow - dt * 2.8);
  }

  const loopSec = DRAW_SPEED_PRESETS[g.drawSpeed]?.sec || 6.0;
  const prevX = g.playheadX;
  const nextX = (prevX + dt / loopSec) % 1;
  const wrapped = nextX < prevX;
  if (wrapped) {
    for (const s of g.strokes) {
      s.activeInSweep = false;
      s.lastHitRow = -1;
    }
  }
  const spans = wrapped ? [[prevX, 1.0], [0.0, nextX]] : [[prevX, nextX]];

  for (const s of g.strokes) {
    const pts = s.points;
    if (!pts || pts.length === 0) continue;
    let hitY = null;
    let hitX = nextX;

    for (const [xa, xb] of spans) {
      if (pts.length === 1) {
        if (pts[0].x >= xa && pts[0].x <= xb) {
          hitY = pts[0].y;
          hitX = pts[0].x;
          break;
        }
        continue;
      }
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const minX = Math.min(p0.x, p1.x);
        const maxX = Math.max(p0.x, p1.x);
        if (maxX < xa || minX > xb) continue;
        const dx = p1.x - p0.x;
        let t = 0.5;
        if (Math.abs(dx) > 1e-4) {
          const scanX = clamp(xb, minX, maxX);
          t = clamp((scanX - p0.x) / dx, 0, 1);
          hitX = scanX;
        } else {
          hitX = p0.x;
        }
        hitY = p0.y + (p1.y - p0.y) * t;
        break;
      }
      if (hitY != null) break;
    }

    if (hitY != null) {
      const note = yToTenStringNote(hitY);
      const entering = !s.activeInSweep;
      const changedRow = note.row !== s.lastHitRow;
      const heldPulse = (g.time - s.lastHitAt) >= 0.36;
      if ((entering || changedRow || heldPulse) && (g.time - g.rowLastPlay[note.row] >= 0.095)) {
        g.rowLastPlay[note.row] = g.time;
        s.lastHitAt = g.time;
        s.lastHitRow = note.row;
        s.glow = 1.0;
        g.rowFlash[note.row] = 1.0;
        g.noteCount++;
        g.lastDrawNote = note.noteName;
        synthStringPluck(note.freq, 0.78, g.timbre);
        spawnSparks(hitX, hitY, note.color, 9);
        spawnFloat(hitX, Math.max(0.11, hitY - 0.028), `♪ ${note.noteName}`, note.color);
      }
      s.activeInSweep = true;
    } else if (!wrapped) {
      s.activeInSweep = false;
      s.lastHitRow = -1;
    }
  }

  g.playheadX = nextX;
}

function applyPreset() {
  if (!g) return;
  if (g.mode === AIR_MUSIC_MODES.DRAW) {
    g.strokes = [];
    g.pendingDrawStrokes = [];
    g.demoDrawStroke = null;
    for (const th of g.trackedHands || []) {
      th.drawStroke = null;
      th.drawReleaseTime = 0;
    }
    // Musical 10-string starry melody (Twinkle motif + gentle cascading wave across C5..G3!)
    // Rows: 0=C5, 1=B4, 2=A4, 3=G4, 4=F4, 5=E4, 6=D4, 7=C4, 8=A3, 9=G3
    const motif = [
      [0.08, 7], [0.15, 7], [0.22, 3], [0.29, 3], [0.36, 2], [0.43, 2], [0.50, 3],
      [0.60, 4], [0.66, 5], [0.72, 6], [0.78, 7], [0.84, 8], [0.90, 9]
    ];
    for (const [x, row] of motif) {
      const y = rowCenterY(row);
      const st = beginDrawStroke(x - 0.022, y, false);
      appendDrawPoint(st, x + 0.022, y, false);
      finishDrawStroke(st);
    }
    // Add a graceful ascending arpeggio ribbon on top!
    const ribbon = beginDrawStroke(0.12, rowCenterY(7), false);
    for (let i = 1; i <= 7; i++) {
      appendDrawPoint(ribbon, 0.12 + i * 0.055, rowCenterY(7 - i), false);
    }
    finishDrawStroke(ribbon);
    g.playheadX = 0;
    showBanner('✨ 已绘好 10 弦示范旋律！竖线扫过自动按高低发声', 3.0);
    return;
  }
  if (g.mode === AIR_MUSIC_MODES.STRINGS) {
    g.strings = [];
    const customSet = AIR_MUSIC_STRING_SETS[g.scale];
    if (customSet) {
      // Lay out exact 7 / 8 / 10 strings top (shortest / highest note) -> bottom (longest / lowest note)
      const midis = customSet.midis;
      const n = midis.length;
      const topY = 0.14;
      const botY = 0.84;
      for (let row = 0; row < n; row++) {
        const scaleIndex = n - 1 - row; // top = highest pitch, bottom = lowest pitch
        const midi = midis[scaleIndex];
        const frac = n > 1 ? row / (n - 1) : 0.5;
        const y = topY + (botY - topY) * frac;
        const len = 0.26 + 0.52 * frac; // shorter on top -> longer on bottom
        const x1 = 0.5 - len * 0.5;
        const x2 = 0.5 + len * 0.5;
        const note = {
          midi,
          freq: Math.round(midiToFreq(midi) * 100) / 100,
          noteName: midiToName(midi),
          color: STRING_COLORS[scaleIndex % STRING_COLORS.length],
          scaleIndex
        };
        addString(x1, y, x2, y, false, note);
      }
      showBanner(`✨ 已摆好 ${customSet.label}（${customSet.range}）！挥手直接拨弦`, 3.0);
    } else {
      // 5 harp-like strings of increasing length (top = high pitch, bottom = bass)
      const specs = [
        [0.34, 0.24, 0.62, 0.24],
        [0.28, 0.37, 0.68, 0.37],
        [0.22, 0.50, 0.74, 0.50],
        [0.16, 0.64, 0.80, 0.64],
        [0.12, 0.78, 0.86, 0.78]
      ];
      for (const [x1, y1, x2, y2] of specs) addString(x1, y1, x2, y2, false);
      showBanner('✨ 已摆好 5 根琴弦！挥手直接拨弦，或 4 指贴合 0.5 秒拉新弦', 3.0);
    }
  } else {
    g.pads = [];
    // Top 1/3: 3 cymbals (Splash, Crash, Ride)
    addPercussionPad(0.14, 0.17, 0.28, 0.17, false); // Small Splash
    addPercussionPad(0.40, 0.16, 0.60, 0.16, false); // Medium Crash
    addPercussionPad(0.68, 0.17, 0.94, 0.17, false); // Large Ride
    // Bottom 2/3: 4 drums of increasing size (Snare, High Tom, Low Tom, Bass Kick)
    addPercussionPad(0.12, 0.54, 0.26, 0.54, false); // Snare
    addPercussionPad(0.32, 0.48, 0.52, 0.48, false); // High Tom
    addPercussionPad(0.55, 0.52, 0.83, 0.52, false); // Low Tom
    addPercussionPad(0.31, 0.78, 0.69, 0.78, false); // Big Bass Kick
    showBanner('✨ 已摆好标准空气鼓组（上 1/3 碟 · 下 2/3 鼓）！挥手即敲', 3.0);
  }
}

function triggerClapClear(mx = 0.5, my = 0.5) {
  if (!g) return false;
  const isStrings = g.mode === AIR_MUSIC_MODES.STRINGS;
  const isDraw = g.mode === AIR_MUSIC_MODES.DRAW;
  const count = isStrings ? g.strings.length : isDraw ? g.strokes.length : g.pads.length;
  g.clapArmed = false;
  g.clapHoldTime = 0;
  g.prevTwoPalmDist = null;
  g.prevClosingSpeed = 0;
  g.lastClapAt = g.time;
  g.stretch = null;
  g.stretchReleaseTime = 0;
  g.stretchMissingTime = 0;
  g.pinchHoldTime = 0;
  g.pinchCharge = null;
  g.demoDrawStroke = null;
  g.pendingDrawStrokes = [];
  for (const th of g.trackedHands || []) {
    th.drawStroke = null;
    th.drawReleaseTime = 0;
  }
  if (count === 0) return false;

  if (isStrings) {
    g.strings = [];
  } else if (isDraw) {
    g.strokes = [];
  } else {
    g.pads = [];
  }
  g.clapClearCount++;
  synthClapClear();
  g.ripples.push({x: mx, y: my, r: 0.04, maxR: 0.42, color: '#ffe885', life: 0.52, maxLife: 0.52});
  spawnSparks(mx, my, '#ffe885', 22);
  spawnFloat(mx, Math.max(0.14, my - 0.06), '🙌 双掌合并 · 全部清空', '#ffe885');
  showBanner(
    isStrings ? '🙌 双掌合并！已清空全部琴弦'
      : isDraw ? '🙌 双掌合并！已清空全部画线'
        : '🙌 双掌合并！已清空全部鼓与碟',
    2.4
  );
  return true;
}

// Match incoming 1-2 hands to previous frame's tracked hands so velocity, One-Euro filter, locked scale & active strokes stay rock-solid
function matchTrackedHands(hands, activeStretch = false, dt = 0.016) {
  const prev = g.trackedHands || [];
  const used = new Set();
  const next = [];
  const aspect = g.aspect || 1;
  const isDraw = g.mode === AIR_MUSIC_MODES.DRAW;

  for (const hand of hands || []) {
    const pc = hand?.palmCenter || hand?.landmarks?.[9] || {x: 0.5, y: 0.5};
    // Filter out rare MediaPipe duplicate bounding box on the exact same hand
    if (next.length > 0 && hand?.handedness) {
      const dup = next.some(other =>
        other.hand?.handedness === hand.handedness &&
        distA(pc.x, pc.y, other.palm.x, other.palm.y, aspect) < 0.075
      );
      if (dup) continue;
    }

    let bestIdx = -1, bestDist = 0.52;
    for (let i = 0; i < prev.length; i++) {
      if (used.has(i)) continue;
      const d = dist2(pc.x, pc.y, prev[i].palm.x, prev[i].palm.y);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const matched = bestIdx >= 0 ? prev[bestIdx] : null;
    if (bestIdx >= 0) used.add(bestIdx);

    // If a drawing hand just reappeared after a brief rotation/motion-blur dropout (<0.30s), re-attach its stroke seamlessly!
    let resumedPending = null;
    if (!matched && isDraw && g.pendingDrawStrokes?.length > 0) {
      let pIdx = -1, pBest = 0.34;
      for (let i = 0; i < g.pendingDrawStrokes.length; i++) {
        const pend = g.pendingDrawStrokes[i];
        const sameHand = pend.handedness && hand?.handedness && pend.handedness === hand.handedness;
        const d = dist2(pc.x, pc.y, pend.palmX, pend.palmY);
        const effD = sameHand ? d * 0.72 : d;
        if (effD < pBest) {
          pBest = effD;
          pIdx = i;
        }
      }
      if (pIdx >= 0) {
        resumedPending = g.pendingDrawStrokes.splice(pIdx, 1)[0];
      }
    }

    const activeStroke = matched?.drawStroke || resumedPending?.stroke || null;
    const prevPinched = Boolean(matched?.pinched || activeStroke || activeStretch);
    const prevRefScale = matched?.lockedRefScale || resumedPending?.refScale || 0;
    const pinch = detectHandPinch(hand, prevPinched, Boolean(activeStretch || activeStroke), {
      aspect,
      lockedRefScale: prevRefScale
    });

    const idxTip = hand.landmarks?.[8] || hand.indexTip || pc;
    const midTip = hand.landmarks?.[12] || pc;
    const rawPinchPt = pinch.point || {x: idxTip.x, y: idxTip.y};
    const pinchFilter = matched?.pinchFilter || resumedPending?.filter || createOneEuroFilter2D();
    const smoothPinchPt = pinchFilter.filter(rawPinchPt.x, rawPinchPt.y, dt);
    const lockedRefScale = pinch.pinched ? Math.max(prevRefScale * 0.94, pinch.refScale || 0) : (pinch.refScale || 0);

    next.push({
      hand,
      palm: {x: pc.x, y: pc.y},
      prevPalm: matched ? matched.palm : {x: pc.x, y: pc.y},
      indexTip: {x: idxTip.x, y: idxTip.y},
      prevIndexTip: matched ? matched.indexTip : {x: idxTip.x, y: idxTip.y},
      middleTip: {x: midTip.x, y: midTip.y},
      prevMiddleTip: matched ? matched.middleTip : {x: midTip.x, y: midTip.y},
      pinched: pinch.pinched,
      explicitlyReleased: pinch.explicitlyReleased,
      rawPinchPoint: rawPinchPt,
      pinchPoint: smoothPinchPt,
      pinchFilter,
      lockedRefScale,
      pinchRatio: pinch.ratio,
      segRatio: pinch.segRatio,
      drawStroke: activeStroke,
      drawReleaseTime: matched ? (matched.drawReleaseTime || 0) : 0,
      insidePadIds: matched ? new Set(matched.insidePadIds) : new Set()
    });
  }

  // Any drawing hand that momentarily vanished due to wrist rotation/motion blur moves to pendingDrawStrokes (0.30s bridge!)
  for (let i = 0; i < prev.length; i++) {
    if (!used.has(i) && prev[i].drawStroke) {
      if (isDraw) {
        g.pendingDrawStrokes.push({
          stroke: prev[i].drawStroke,
          handedness: prev[i].hand?.handedness || '',
          palmX: prev[i].palm.x,
          palmY: prev[i].palm.y,
          age: 0,
          filter: prev[i].pinchFilter,
          refScale: prev[i].lockedRefScale
        });
      } else {
        finishDrawStroke(prev[i].drawStroke);
      }
    }
  }

  g.trackedHands = next;
  return next;
}

function updateHandsInteraction(hands, dt) {
  const safeDt = Math.max(0.012, dt || 0.016);
  const activeStretch = Boolean(g.stretch);
  const aspect = g.aspect || 1;
  const tracked = matchTrackedHands(hands, activeStretch, safeDt);
  const pinchedHands = tracked.filter(t => t.pinched);

  // Age & finalize any pending draw strokes whose hand stayed missing > DRAW_MISSING_GRACE_SEC (0.30s)
  if (g.pendingDrawStrokes.length > 0) {
    for (let i = g.pendingDrawStrokes.length - 1; i >= 0; i--) {
      const pend = g.pendingDrawStrokes[i];
      pend.age += dt;
      if (pend.age >= DRAW_MISSING_GRACE_SEC || g.mode !== AIR_MUSIC_MODES.DRAW) {
        finishDrawStroke(pend.stroke);
        g.pendingDrawStrokes.splice(i, 1);
      }
    }
  }

  // Mode 3 (DRAW / 旋律画线): pinch thumb+index to draw silky continuous strokes (immune to finger/wrist rotation!)
  if (g.mode === AIR_MUSIC_MODES.DRAW) {
    const anyDrawing = tracked.some(t => Boolean(t.drawStroke)) || g.pendingDrawStrokes.length > 0;
    // Allow two-palm merge (双掌合并) to clear all drawn strokes when neither hand is pinching or drawing
    if (tracked.length >= 2 && pinchedHands.length === 0 && !anyDrawing) {
      const clap = detectPalmClap(tracked[0], tracked[1], aspect);
      const closingSpeed = g.prevTwoPalmDist != null ? (g.prevTwoPalmDist - clap.palmDist) / safeDt : 0;
      if (clap.clapping) {
        g.clapHoldTime += dt;
        const cooldownOk = g.time - g.lastClapAt >= CLAP_COOLDOWN_SEC;
        if (g.clapArmed && cooldownOk && (closingSpeed >= 0.25 || g.clapHoldTime >= 0.08)) {
          if (triggerClapClear(clap.mid.x, clap.mid.y)) return;
        }
      } else {
        g.clapHoldTime = 0;
        if (clap.separated) g.clapArmed = true;
      }
      g.prevTwoPalmDist = clap.palmDist;
      g.prevTwoPalmMid = clap.mid;
      g.prevClosingSpeed = closingSpeed;
      g.prevOpenBoth = true;
    } else {
      g.clapHoldTime = 0;
      g.prevTwoPalmDist = null;
      g.prevClosingSpeed = 0;
      g.prevOpenBoth = false;
    }

    for (const th of tracked) {
      if (th.drawStroke) {
        if (!th.explicitlyReleased && th.pinched) {
          // Still pinched (even while rotating wrist/fingers!) -> reset release timer & append smoothed point
          th.drawReleaseTime = 0;
          appendDrawPoint(th.drawStroke, th.pinchPoint.x, th.pinchPoint.y, true);
        } else {
          // Pause appending during release confirmation so neither rotation glitches nor finger opening add hooks!
          th.drawReleaseTime += dt;
          if (th.drawReleaseTime >= DRAW_RELEASE_GRACE_SEC) {
            finishDrawStroke(th.drawStroke);
            th.drawStroke = null;
            th.drawReleaseTime = 0;
          }
        }
      } else if (th.pinched) {
        th.drawReleaseTime = 0;
        th.drawStroke = beginDrawStroke(th.pinchPoint.x, th.pinchPoint.y, true);
      }
    }
    return;
  }

  // 1. Strict 4-point cluster (Left thumb+index & Right thumb+index ALL together >= 0.5s) -> pull apart -> explicit finger-open release
  if (g.stretch) {
    if (tracked.length >= 2) {
      g.stretchMissingTime = 0;
      const anyExplicitlyReleased = tracked[0].explicitlyReleased || tracked[1].explicitlyReleased;
      if (!anyExplicitlyReleased && pinchedHands.length >= 2) {
        // Both hands' thumb+index points & trailing bones (。—。—) are still closed -> keep pulling smoothly!
        g.stretchReleaseTime = 0;
        const a = pinchedHands[0].pinchPoint;
        const b = pinchedHands[1].pinchPoint;
        g.stretch = {x1: a.x, y1: a.y, x2: b.x, y2: b.y, length: dist2(a.x, a.y, b.x, b.y)};
        g.clapHoldTime = 0;
        g.prevTwoPalmDist = null;
        g.prevClosingSpeed = 0;
        return;
      }
      // At least one hand explicitly separated tips & trailing bones -> freeze endpoints during RELEASE_CONFIRM_SEC (0.08s) to prevent snap drift!
      g.stretchReleaseTime += dt;
      if (g.stretchReleaseTime < RELEASE_CONFIRM_SEC) {
        g.clapHoldTime = 0;
        return;
      }
    } else {
      // Momentary single-hand occlusion during fast wrist/palm rotation: hold current stretch up to 0.28s
      g.stretchMissingTime += dt;
      if (g.stretchMissingTime < STRETCH_MISSING_GRACE_SEC) {
        g.clapHoldTime = 0;
        return;
      }
    }

    // Confirmed release -> anchor string or drum/cymbal ONLY if pulled apart enough
    const st = g.stretch;
    g.stretch = null;
    g.stretchReleaseTime = 0;
    g.stretchMissingTime = 0;
    g.pinchHoldTime = 0;
    g.pinchGraceTime = 0;
    g.pinchCharge = null;
    if (st.length >= MIN_STRETCH_DIST) {
      if (g.mode === AIR_MUSIC_MODES.STRINGS) {
        addString(st.x1, st.y1, st.x2, st.y2, true);
      } else {
        addPercussionPad(st.x1, st.y1, st.x2, st.y2, true);
      }
    }
  } else if (pinchedHands.length >= 2) {
    const a = pinchedHands[0].pinchPoint;
    const b = pinchedHands[1].pinchPoint;
    const cluster = detectFourPointCluster(pinchedHands[0], pinchedHands[1], aspect);
    if (cluster.together) {
      g.pinchHoldTime += dt;
      g.pinchGraceTime = 0;
      g.lastPinchClusterAt = g.time;
      if (g.pinchHoldTime >= PINCH_HOLD_SEC) {
        g.stretch = {x1: a.x, y1: a.y, x2: b.x, y2: b.y, length: dist2(a.x, a.y, b.x, b.y)};
        g.pinchCharge = null;
        synthPinchArmed();
        spawnSparks(cluster.center.x, cluster.center.y, '#ffe46b', 14);
        g.ripples.push({x: cluster.center.x, y: cluster.center.y, r: 0.02, maxR: 0.14, color: '#6dffb3', life: 0.35, maxLife: 0.35});
        showBanner(
          g.mode === AIR_MUSIC_MODES.STRINGS
            ? '✨ 4 点贴合满 0.5 秒！向两侧拉开再松手固定琴弦'
            : '✨ 4 点贴合满 0.5 秒！向两侧拉开（上 1/3 碟 · 下 2/3 鼓）',
          2.2
        );
      } else {
        g.pinchCharge = {
          cx: cluster.center.x, cy: cluster.center.y,
          x1: a.x, y1: a.y,
          x2: b.x, y2: b.y,
          progress: clamp(g.pinchHoldTime / PINCH_HOLD_SEC, 0, 1),
          remaining: Math.max(0, PINCH_HOLD_SEC - g.pinchHoldTime)
        };
      }
    } else {
      // Hands are apart before 0.5s completed -> reset immediately so no phantom line/drum can arm!
      g.pinchHoldTime = 0;
      g.pinchGraceTime = 0;
      g.pinchCharge = null;
    }
    g.clapHoldTime = 0;
    g.prevTwoPalmDist = null;
    g.prevClosingSpeed = 0;
    return;
  } else if (g.pinchHoldTime > 0) {
    // Tiny 70ms occlusion grace while 4 fingertips touch; releasing early still never creates anything
    g.pinchGraceTime += dt;
    if (g.pinchGraceTime > 0.07) {
      g.pinchHoldTime = 0;
      g.pinchGraceTime = 0;
      g.pinchCharge = null;
    } else {
      return;
    }
  }

  // 2. Two-hand palm merge (双掌合并) -> clear all placed strings or drums!
  const pinchGraceClear = g.time - g.lastPinchClusterAt > 0.35;
  if (tracked.length >= 2) {
    const clap = detectPalmClap(tracked[0], tracked[1], aspect);
    const closingSpeed = g.prevTwoPalmDist != null ? (g.prevTwoPalmDist - clap.palmDist) / safeDt : 0;
    if (clap.clapping) {
      g.clapHoldTime += dt;
      const cooldownOk = g.time - g.lastClapAt >= CLAP_COOLDOWN_SEC;
      if (g.clapArmed && cooldownOk && pinchGraceClear && (closingSpeed >= 0.25 || g.clapHoldTime >= 0.08)) {
        if (triggerClapClear(clap.mid.x, clap.mid.y)) return;
      }
    } else {
      g.clapHoldTime = 0;
      if (clap.separated) g.clapArmed = true;
    }
    g.prevTwoPalmDist = clap.palmDist;
    g.prevTwoPalmMid = clap.mid;
    g.prevClosingSpeed = closingSpeed;
    g.prevOpenBoth = !tracked[0].pinched && !tracked[1].pinched;
  } else {
    // Fast-clap occlusion fallback: two open palms rushed together & merged into 1 detected hand at midpoint
    if (
      tracked.length === 1 &&
      !tracked[0].pinched &&
      g.clapArmed &&
      pinchGraceClear &&
      g.prevOpenBoth &&
      g.prevTwoPalmDist != null &&
      g.prevTwoPalmDist <= 0.25 &&
      g.prevClosingSpeed >= 0.70 &&
      g.prevTwoPalmMid &&
      g.time - g.lastClapAt >= CLAP_COOLDOWN_SEC &&
      dist2(tracked[0].palm.x, tracked[0].palm.y, g.prevTwoPalmMid.x, g.prevTwoPalmMid.y) <= 0.13
    ) {
      if (triggerClapClear(g.prevTwoPalmMid.x, g.prevTwoPalmMid.y)) return;
    }
    g.clapHoldTime = 0;
    g.prevTwoPalmDist = null;
    g.prevTwoPalmMid = null;
    g.prevClosingSpeed = 0;
    g.prevOpenBoth = false;
  }

  // 3. Instrument playback via non-pinching hands
  for (const th of tracked) {
    if (th.pinched) continue;

    if (g.mode === AIR_MUSIC_MODES.STRINGS) {
      // Check index & middle fingertips crossing any placed string
      const strikers = [
        [th.prevIndexTip, th.indexTip],
        [th.prevMiddleTip, th.middleTip]
      ];
      for (const [p0, p1] of strikers) {
        const move = dist2(p0.x, p0.y, p1.x, p1.y);
        if (move < 0.002) continue;
        const speed = move / safeDt;
        for (const s of g.strings) {
          let hit = segmentsIntersect(p0.x, p0.y, p1.x, p1.y, s.x1, s.y1, s.x2, s.y2);
          let hitX = (p0.x + p1.x) * 0.5, hitY = (p0.y + p1.y) * 0.5;
          if (!hit && speed > 0.25) {
            const near = pointToSegmentDist(p1.x, p1.y, s.x1, s.y1, s.x2, s.y2);
            if (near.dist < 0.015) {
              hit = true;
              hitX = near.cx;
              hitY = near.cy;
            }
          }
          if (hit) triggerPluck(s, hitX, hitY, clamp(speed / 2.2, 0.2, 1.0));
        }
      }
    } else {
      // Drums & Cymbals strike detection via fingertip or palm entering the pad circle
      const pts = [
        [th.prevIndexTip, th.indexTip],
        [th.prevPalm, th.palm]
      ];
      const nowInside = new Set();
      for (const pad of g.pads) {
        let bestSpeed = 0;
        let insideAny = false;
        let entered = false;
        for (const [p0, p1] of pts) {
          const d0 = dist2(p0.x, p0.y, pad.cx, pad.cy);
          const d1 = dist2(p1.x, p1.y, pad.cx, pad.cy);
          const move = dist2(p0.x, p0.y, p1.x, p1.y);
          const speed = move / safeDt;
          const hitR = pad.radius * 1.06;
          if (d1 <= hitR) {
            insideAny = true;
            if (d0 > hitR * 0.92 || !th.insidePadIds.has(pad.id)) {
              entered = true;
              bestSpeed = Math.max(bestSpeed, speed);
            } else if (speed > 0.95 && (p1.y - p0.y) > 0.012) {
              // Fast downward drumstick motion while already inside large drum
              entered = true;
              bestSpeed = Math.max(bestSpeed, speed);
            }
          }
        }
        if (insideAny) nowInside.add(pad.id);
        if (entered && bestSpeed > 0.14) {
          triggerPadStrike(pad, clamp(bestSpeed / 2.4, 0.25, 1.0));
        }
      }
      th.insidePadIds = nowInside;
    }
  }
}

// =====================================================================
// RENDERING (GPU-friendly crisp layered strokes & radial gradients)
// =====================================================================
function drawHandSkeleton(ctx, w, h, th, handIndex) {
  const lm = th.hand?.landmarks;
  if (!Array.isArray(lm) || lm.length < 21) return;
  const baseCol = handIndex === 0 ? '#4beeff' : '#d28eff';
  const glowCol = handIndex === 0 ? 'rgba(75, 238, 255, 0.28)' : 'rgba(210, 142, 255, 0.28)';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Soft outer bone glow stroke
  ctx.strokeStyle = glowCol;
  ctx.lineWidth = 8;
  ctx.beginPath();
  for (const [a, b] of HAND_CONNECTIONS) {
    ctx.moveTo(lm[a].x * w, lm[a].y * h);
    ctx.lineTo(lm[b].x * w, lm[b].y * h);
  }
  ctx.stroke();

  // Crisp inner bone lines
  ctx.strokeStyle = baseCol;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  for (const [a, b] of HAND_CONNECTIONS) {
    ctx.moveTo(lm[a].x * w, lm[a].y * h);
    ctx.lineTo(lm[b].x * w, lm[b].y * h);
  }
  ctx.stroke();

  // While actively pulling a string/drum or drawing a Mode 3 stroke, highlight thumb (2-3-4) & index (5-6-7-8) trailing lines so rotation-lock state is crystal clear
  const drawLocked = g?.mode === AIR_MUSIC_MODES.DRAW && (th.pinched || Boolean(th.drawStroke));
  if ((g?.stretch && th.pinched) || drawLocked) {
    ctx.strokeStyle = '#6dffb3';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    for (const [a, b] of [[2, 3], [3, 4], [5, 6], [6, 7], [7, 8]]) {
      ctx.moveTo(lm[a].x * w, lm[a].y * h);
      ctx.lineTo(lm[b].x * w, lm[b].y * h);
    }
    ctx.stroke();
  }

  // 21 landmark dots (fingertips larger; thumb[4] & index[8] turn bright gold when pinched!)
  const tips = new Set([4, 8, 12, 16, 20]);
  for (let i = 0; i < 21; i++) {
    const px = lm[i].x * w;
    const py = lm[i].y * h;
    const isPinchTip = (th.pinched || Boolean(th.drawStroke)) && (i === 4 || i === 8);
    const isTip = tips.has(i);
    const r = isPinchTip ? 7 : isTip ? 5.2 : 3.4;

    ctx.beginPath();
    ctx.arc(px, py, r + 2.2, 0, TAU);
    ctx.fillStyle = isPinchTip ? 'rgba(255, 224, 96, 0.36)' : 'rgba(8, 14, 28, 0.55)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fillStyle = isPinchTip ? '#ffe46b' : isTip ? '#ffffff' : baseCol;
    ctx.fill();
  }

  // Mode 3 (DRAW): Live aiming reticle + 10-string note pill at smoothed pinch point (hover preview & glowing active brush tip!)
  if (g?.mode === AIR_MUSIC_MODES.DRAW && th.pinchPoint) {
    const isDrawing = Boolean(th.drawStroke);
    const rawX = th.pinchPoint.x;
    const rawY = th.pinchPoint.y;
    const drawY = g.drawSnap ? applyDrawLaneSnap(rawY) : rawY;
    const cx = rawX * w;
    const cy = (isDrawing ? drawY : rawY) * h;
    const note = yToTenStringNote(drawY);

    // Subtle magnetic guide target on lane center when snap is enabled and hovering
    if (g.drawSnap && !isDrawing && Math.abs(drawY - rawY) > 0.004) {
      ctx.strokeStyle = note.color;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, rawY * h);
      ctx.lineTo(cx, drawY * h);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(cx, drawY * h, 4.5, 0, TAU);
      ctx.fillStyle = note.color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    if (isDrawing) {
      // Glowing active neon paintbrush nib
      ctx.fillStyle = note.color;
      ctx.globalAlpha = 0.30;
      ctx.beginPath();
      ctx.arc(cx, cy, 18, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#6dffb3';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(cx, cy, 12, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, TAU);
      ctx.fill();
    } else {
      // Crisp hover aiming crosshair ring
      ctx.strokeStyle = note.color;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 18, cy);
      ctx.lineTo(cx - 9, cy);
      ctx.moveTo(cx + 9, cy);
      ctx.lineTo(cx + 18, cy);
      ctx.moveTo(cx, cy - 18);
      ctx.lineTo(cx, cy - 9);
      ctx.moveTo(cx, cy + 9);
      ctx.lineTo(cx, cy + 18);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Floating 10-string note preview badge right above reticle
    const tag = isDrawing ? `🎨 ${note.noteName}` : `♪ ${note.noteName}`;
    ctx.font = '800 12px system-ui, "PingFang SC", sans-serif';
    const pw = Math.max(48, ctx.measureText(tag).width + 16);
    const ph = 22;
    const bx = clamp(cx - pw * 0.5, 8, Math.max(8, w - pw - 8));
    const by = clamp(cy - 36, 48, Math.max(48, h - ph - 8));
    ctx.fillStyle = 'rgba(8, 14, 28, 0.84)';
    ctx.strokeStyle = isDrawing ? '#6dffb3' : note.color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(bx, by, pw, ph, 11);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, bx + pw * 0.5, by + ph * 0.5 + 0.5);
  } else if (th.pinched && th.pinchPoint) {
    // Pinch indicator ring around thumb+index midpoint (shows 0.5s charge arc while arming!)
    const px = th.pinchPoint.x * w;
    const py = th.pinchPoint.y * h;
    if (g?.pinchCharge && !g?.stretch) {
      const prog = clamp(g.pinchCharge.progress || 0, 0, 1);
      ctx.strokeStyle = 'rgba(255, 228, 107, 0.28)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(px, py, 19, 0, TAU);
      ctx.stroke();

      ctx.strokeStyle = '#ffe46b';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.arc(px, py, 19, -Math.PI * 0.5, -Math.PI * 0.5 + TAU * prog);
      ctx.stroke();
    } else {
      ctx.strokeStyle = g?.stretch ? '#6dffb3' : '#ffe46b';
      ctx.lineWidth = g?.stretch ? 3.4 : 2.6;
      ctx.beginPath();
      ctx.arc(px, py, g?.stretch ? 17 : 14, 0, TAU);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawPinchChargeGuide(ctx, w, h, ch) {
  if (!ch) return;
  const cx = (ch.cx ?? (ch.x1 + ch.x2) * 0.5) * w;
  const cy = (ch.cy ?? (ch.y1 + ch.y2) * 0.5) * h;
  const prog = clamp(ch.progress || 0, 0, 1);

  ctx.save();
  // Soft golden core halo at the 4-fingertip convergence spot
  ctx.fillStyle = `rgba(255, 228, 107, ${(0.12 + prog * 0.22).toFixed(2)})`;
  ctx.beginPath();
  ctx.arc(cx, cy, 30, 0, TAU);
  ctx.fill();

  // Outer track ring
  ctx.strokeStyle = 'rgba(255, 228, 107, 0.30)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 32, 0, TAU);
  ctx.stroke();

  // Live 0.5s progress arc
  ctx.strokeStyle = '#ffe46b';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, 32, -Math.PI * 0.5, -Math.PI * 0.5 + TAU * prog);
  ctx.stroke();

  const pillW = 166, pillH = 26;
  const px = clamp(cx - pillW * 0.5, 12, Math.max(12, w - pillW - 12));
  const py = clamp(cy - 56, 52, Math.max(52, h - 64));
  ctx.fillStyle = 'rgba(8, 14, 28, 0.86)';
  ctx.strokeStyle = 'rgba(255, 228, 107, 0.82)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, 13);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(px + 2, py + 2, pillW - 4, pillH - 4, 11);
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 220, 88, 0.30)';
  ctx.fillRect(px + 2, py + 2, (pillW - 4) * prog, pillH - 4);
  ctx.restore();

  ctx.fillStyle = '#fff5c4';
  ctx.font = '800 12px system-ui, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`✨ 4 点在一起蓄力 ${(ch.remaining || 0).toFixed(1)}s`, px + pillW * 0.5, py + pillH * 0.5 + 0.5);
  ctx.restore();
}

function drawStringItem(ctx, w, h, s, isPreview = false) {
  const x1 = s.x1 * w, y1 = s.y1 * h;
  const x2 = s.x2 * w, y2 = s.y2 * h;
  const mx = (x1 + x2) * 0.5, my = (y1 + y2) * 0.5;
  const dx = x2 - x1, dy = y2 - y1;
  const segLen = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / segLen, ny = dx / segLen;
  const amp = isPreview ? 0 : Math.sin(s.vibPhase) * s.vibAmp;

  ctx.save();
  ctx.lineCap = 'round';

  // Outer translucent glow ribbon (layered stroke)
  ctx.strokeStyle = s.color;
  ctx.globalAlpha = isPreview ? 0.32 : (0.24 + s.glow * 0.38);
  ctx.lineWidth = isPreview ? 12 : (10 + s.glow * 12);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(mx + nx * amp * 1.5, my + ny * amp * 1.5, x2, y2);
  ctx.stroke();

  // Core vibrant string
  ctx.globalAlpha = isPreview ? 0.92 : 1.0;
  ctx.strokeStyle = s.glow > 0.25 ? '#ffffff' : s.color;
  ctx.lineWidth = isPreview ? 3.2 : (3.2 + s.glow * 2.2);
  if (isPreview) ctx.setLineDash([10, 6]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(mx + nx * amp * 1.5, my + ny * amp * 1.5, x2, y2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Anchor peg endpoints
  for (const [px, py] of [[x1, y1], [x2, y2]]) {
    ctx.beginPath();
    ctx.arc(px, py, isPreview ? 8 : 7, 0, TAU);
    ctx.fillStyle = '#0d1526';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = s.color;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, 3, 0, TAU);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }

  // Note pill at midpoint
  const pillW = isPreview ? 96 : 56;
  const pillH = 24;
  const pillY = my + ny * amp * 0.7 - 12;
  ctx.fillStyle = 'rgba(8, 14, 28, 0.80)';
  ctx.strokeStyle = s.color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(mx - pillW * 0.5, pillY, pillW, pillH, 12);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 13px system-ui, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(isPreview ? `松手固定 · ${s.noteName}` : s.noteName, mx, pillY + pillH * 0.5 + 0.5);

  ctx.restore();
}

function drawPercussionPad(ctx, w, h, pad, isPreview = false) {
  const cx = pad.cx * w;
  const cy = pad.cy * h;
  const r = pad.radius * Math.min(w, h);
  const pulse = isPreview ? 0 : pad.hit;
  const drawR = r * (1 + pulse * 0.08);

  ctx.save();
  ctx.translate(cx, cy);

  if (pad.zone === 'cymbal') {
    // Shimmering metallic cymbal (碟) with subtle perspective tilt wobble on hit
    const tilt = isPreview ? 0 : Math.sin(pad.wobblePhase) * pad.wobble * 0.16;
    ctx.rotate(tilt);
    const ry = drawR * 0.72;

    const grad = ctx.createRadialGradient(-drawR * 0.18, -ry * 0.22, drawR * 0.08, 0, 0, drawR);
    grad.addColorStop(0, '#fffbe0');
    grad.addColorStop(0.42, pad.color);
    grad.addColorStop(0.84, 'rgba(150, 96, 16, 0.82)');
    grad.addColorStop(1, 'rgba(92, 56, 8, 0.90)');

    ctx.globalAlpha = isPreview ? 0.62 : (0.76 + pulse * 0.24);
    ctx.beginPath();
    ctx.ellipse(0, 0, drawR, ry, 0, 0, TAU);
    ctx.fillStyle = grad;
    ctx.fill();

    // Metallic rim & concentric lathe grooves
    ctx.lineWidth = 3 + pulse * 2.5;
    ctx.strokeStyle = pulse > 0.25 ? '#ffffff' : pad.rimColor;
    if (isPreview) ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = 'rgba(255, 250, 210, 0.42)';
    ctx.lineWidth = 1.2;
    for (const frac of [0.72, 0.48]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, drawR * frac, ry * frac, 0, 0, TAU);
      ctx.stroke();
    }

    // Center bell dome
    ctx.beginPath();
    ctx.ellipse(0, 0, drawR * 0.22, ry * 0.22, 0, 0, TAU);
    ctx.fillStyle = '#fff5c0';
    ctx.fill();
    ctx.strokeStyle = '#8b570c';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.fillStyle = '#241402';
    ctx.font = `900 ${Math.max(11, Math.round(r * 0.24))}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isPreview ? `松手固定·${pad.label}` : pad.label, 0, ry * 0.50);
  } else {
    // Glowing translucent air drumhead (鼓) with rim lugs & responsive flash
    const grad = ctx.createRadialGradient(0, 0, drawR * 0.1, 0, 0, drawR);
    grad.addColorStop(0, pulse > 0.15 ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.20)');
    grad.addColorStop(0.68, pad.color + '55');
    grad.addColorStop(1, pad.color + 'cc');

    ctx.globalAlpha = isPreview ? 0.68 : 0.92;
    ctx.beginPath();
    ctx.arc(0, 0, drawR, 0, TAU);
    ctx.fillStyle = grad;
    ctx.fill();

    // Outer metallic hoop
    ctx.lineWidth = 4 + pulse * 3;
    ctx.strokeStyle = pulse > 0.25 ? '#ffffff' : pad.rimColor;
    if (isPreview) ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Inner drum skin ring
    ctx.beginPath();
    ctx.arc(0, 0, drawR * 0.78, 0, TAU);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.40)';
    ctx.stroke();

    // 8 drum rim tension lugs
    ctx.fillStyle = pad.rimColor;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * (drawR + 1), Math.sin(a) * (drawR + 1), 3.2, 0, TAU);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.max(12, Math.round(r * 0.26))}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isPreview ? `松手固定·${pad.label}` : pad.label, 0, -5);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.80)';
    ctx.font = `700 ${Math.max(10, Math.round(r * 0.16))}px system-ui, sans-serif`;
    ctx.fillText(pad.en, 0, Math.max(11, r * 0.20));
  }

  ctx.restore();
}

function drawDrumsZoneOverlay(ctx, w, h) {
  const splitY = h * CYMBAL_ZONE_Y;
  ctx.save();
  // Subtle golden tint for top 1/3 Cymbal zone
  ctx.fillStyle = 'rgba(255, 206, 86, 0.06)';
  ctx.fillRect(0, 0, w, splitY);

  // Clear horizontal divider at exactly 1/3 height
  ctx.strokeStyle = 'rgba(255, 224, 128, 0.58)';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(0, splitY);
  ctx.lineTo(w, splitY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Zone badges
  const drawPill = (x, y, text, borderCol, textCol) => {
    ctx.font = '800 12px system-ui, "PingFang SC", sans-serif';
    const tw = ctx.measureText(text).width + 18;
    ctx.fillStyle = 'rgba(8, 14, 28, 0.72)';
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(x, y, tw, 24, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = textCol;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 9, y + 12.5);
  };

  drawPill(14, Math.max(54, splitY - 34), '✨ 上 1/3 · 碟 / 钹区（拉开生成不同大小碟）', 'rgba(255, 224, 128, 0.75)', '#ffe89c');
  drawPill(14, splitY + 10, '🥁 下 2/3 · 鼓区（拉开生成不同大小鼓）', 'rgba(92, 232, 255, 0.70)', '#a8f4ff');
  ctx.restore();
}

function drawSequencerOverlay(ctx, w, h) {
  const midis = AIR_MUSIC_STRING_SETS.strings10.midis;
  const n = midis.length; // 10 rows: top = C5 (row 0), bottom = G3 (row 9)
  const topPx = h * 0.08;
  const bandH = (h * 0.82) / n;

  ctx.save();
  for (let row = 0; row < n; row++) {
    const scaleIndex = n - 1 - row;
    const midi = midis[scaleIndex];
    const name = midiToName(midi);
    const col = STRING_COLORS[scaleIndex % STRING_COLORS.length];
    const y0 = topPx + row * bandH;
    const cy = y0 + bandH * 0.5;
    const flash = g.rowFlash?.[row] || 0;

    // Subtle alternating lane tint + active row illumination when playhead plays this note!
    ctx.fillStyle = flash > 0.02 ? col : 'rgba(255, 255, 255, 1)';
    ctx.globalAlpha = flash > 0.02 ? (0.10 + flash * 0.22) : (row % 2 === 0 ? 0.03 : 0.015);
    ctx.fillRect(0, y0, w, bandH);

    // Subtle horizontal guide string across screen
    ctx.globalAlpha = flash > 0.02 ? (0.45 + flash * 0.50) : 0.22;
    ctx.strokeStyle = col;
    ctx.lineWidth = flash > 0.02 ? 2.2 : 1.0;
    ctx.beginPath();
    ctx.moveTo(46, cy);
    ctx.lineTo(w - 10, cy);
    ctx.stroke();

    // Left 10-string note pill
    ctx.globalAlpha = 1;
    const pillW = 36, pillH = Math.min(20, Math.max(15, bandH - 4));
    ctx.fillStyle = flash > 0.05 ? col : 'rgba(8, 14, 28, 0.72)';
    ctx.strokeStyle = col;
    ctx.lineWidth = flash > 0.05 ? 2 : 1.2;
    ctx.beginPath();
    ctx.roundRect(6, cy - pillH * 0.5, pillW, pillH, pillH * 0.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = flash > 0.05 ? '#07101f' : '#eef7ff';
    ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 24, cy + 0.5);
  }
  ctx.restore();
}

function drawSequencerStrokes(ctx, w, h) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawSegmentPass = (pts, glow, outerPass) => {
    if (pts.length === 2) {
      const a = pts[0], b = pts[1];
      const col = b.color;
      ctx.strokeStyle = outerPass ? col : (glow > 0.35 ? '#ffffff' : col);
      ctx.globalAlpha = outerPass ? (0.26 + glow * 0.36) : 0.96;
      ctx.lineWidth = outerPass ? (11 + glow * 8) : (4.2 + glow * 2);
      ctx.beginPath();
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
      ctx.stroke();
      return;
    }

    // Smooth C1 Quadratic Midpoint Spline preserving exact per-point 10-string pitch color!
    const lastIdx = pts.length - 1;
    const mx0 = (pts[0].x + pts[1].x) * 0.5 * w;
    const my0 = (pts[0].y + pts[1].y) * 0.5 * h;

    // Opening half-segment: P0 -> M0
    ctx.strokeStyle = outerPass ? pts[0].color : (glow > 0.35 ? '#ffffff' : pts[0].color);
    ctx.globalAlpha = outerPass ? (0.26 + glow * 0.36) : 0.96;
    ctx.lineWidth = outerPass ? (11 + glow * 8) : (4.2 + glow * 2);
    ctx.beginPath();
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    ctx.lineTo(mx0, my0);
    ctx.stroke();

    // Smooth interior quadratic arcs: M_{i-1} --(ctrl P_i)--> M_i
    let prevMx = mx0, prevMy = my0;
    for (let i = 1; i < lastIdx; i++) {
      const cur = pts[i];
      const next = pts[i + 1];
      const curMx = (cur.x + next.x) * 0.5 * w;
      const curMy = (cur.y + next.y) * 0.5 * h;
      const col = cur.color;
      ctx.strokeStyle = outerPass ? col : (glow > 0.35 ? '#ffffff' : col);
      ctx.globalAlpha = outerPass ? (0.26 + glow * 0.36) : 0.96;
      ctx.lineWidth = outerPass ? (11 + glow * 8) : (4.2 + glow * 2);
      ctx.beginPath();
      ctx.moveTo(prevMx, prevMy);
      ctx.quadraticCurveTo(cur.x * w, cur.y * h, curMx, curMy);
      ctx.stroke();
      prevMx = curMx;
      prevMy = curMy;
    }

    // Closing half-segment: M_{n-2} -> P_{n-1}
    const tailCol = pts[lastIdx].color;
    ctx.strokeStyle = outerPass ? tailCol : (glow > 0.35 ? '#ffffff' : tailCol);
    ctx.globalAlpha = outerPass ? (0.26 + glow * 0.36) : 0.96;
    ctx.lineWidth = outerPass ? (11 + glow * 8) : (4.2 + glow * 2);
    ctx.beginPath();
    ctx.moveTo(prevMx, prevMy);
    ctx.lineTo(pts[lastIdx].x * w, pts[lastIdx].y * h);
    ctx.stroke();
  };

  for (const s of g.strokes) {
    const pts = s.points;
    if (!pts || pts.length === 0) continue;
    const glow = s.glow || 0;

    if (pts.length === 1) {
      const p = pts[0];
      ctx.fillStyle = p.color;
      ctx.globalAlpha = 0.35 + glow * 0.4;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, 10 + glow * 5, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = glow > 0.25 ? '#ffffff' : p.color;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, 5, 0, TAU);
      ctx.fill();
      continue;
    }

    // Outer translucent glow pass first, then crisp bright neon core pass on top
    drawSegmentPass(pts, glow, true);
    drawSegmentPass(pts, glow, false);

    // Bright endpoint dots
    const first = pts[0], last = pts[pts.length - 1];
    ctx.globalAlpha = 1;
    for (const ep of [first, last]) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ep.x * w, ep.y * h, 3.6, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawPlayhead(ctx, w, h) {
  const px = g.playheadX * w;
  ctx.save();

  // Soft trailing gradient wake to the left of the sweeping playhead
  const wakeW = 52;
  const grad = ctx.createLinearGradient(px - wakeW, 0, px, 0);
  grad.addColorStop(0, 'rgba(75, 238, 255, 0)');
  grad.addColorStop(1, 'rgba(75, 238, 255, 0.26)');
  ctx.fillStyle = grad;
  ctx.fillRect(Math.max(0, px - wakeW), 0, Math.min(wakeW, px), h);

  // Outer translucent laser halo (full screen height 0 -> h)
  ctx.strokeStyle = 'rgba(130, 245, 255, 0.42)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(px, 0);
  ctx.lineTo(px, h);
  ctx.stroke();

  // Crisp bright white-cyan vertical scan line
  ctx.strokeStyle = '#e8fcff';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(px, 0);
  ctx.lineTo(px, h);
  ctx.stroke();

  // Glowing top & bottom playhead chevrons
  ctx.fillStyle = '#ffe885';
  ctx.beginPath();
  ctx.moveTo(px, 12);
  ctx.lineTo(px - 6, 3);
  ctx.lineTo(px + 6, 3);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(px, h - 12);
  ctx.lineTo(px - 6, h - 3);
  ctx.lineTo(px + 6, h - 3);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawHud(ctx, w, h, cameraVisible) {
  ctx.save();
  const isStrings = g.mode === AIR_MUSIC_MODES.STRINGS;
  const isDraw = g.mode === AIR_MUSIC_MODES.DRAW;
  const count = isStrings ? g.strings.length : isDraw ? g.strokes.length : g.pads.length;
  const speedMeta = DRAW_SPEED_PRESETS[g.drawSpeed] || DRAW_SPEED_PRESETS.normal;
  const modeLabel = isStrings
    ? `🎸 空气琴弦 · ${count} 根`
    : isDraw
      ? `🎨 旋律画线 · ${count} 笔 · ${speedMeta.label}${g.drawSnap ? ' · 🧲' : ''}`
      : `🥁 空气鼓组 · ${count} 件`;
  const pinchCount = g.trackedHands.filter(t => t.pinched).length;
  const drawingNow = g.trackedHands.some(t => Boolean(t.drawStroke));

  let tip = '';
  if (g.banner && g.bannerTimer > 0) {
    tip = g.banner;
  } else if (isDraw) {
    if (!cameraVisible) {
      tip = '触控试玩：按住任意处自由画线，竖线扫过按 10 弦高低自动发声！';
    } else if (g.trackedHands.length === 0) {
      tip = '✋ 请将手伸入镜头 · 拇指+食指贴合即可在空中自由画线！';
    } else if (drawingNow || pinchCount > 0) {
      tip = '🎨 顺滑画线中（旋转手指不断线）· 松开拇指食指即完成！';
    } else if (count === 0) {
      tip = '👌 任意一只手拇指+食指贴合即可画线，竖线扫过自动按高低播音！';
    } else {
      tip = '🎵 竖线循环扫过发声 · 拇指食指贴合继续画 · 🙌 双掌合并清空';
    }
  } else if (g.pinchCharge && !g.stretch) {
    tip = `✨ 左右手 4 个指尖贴在一起… ${(g.pinchHoldTime).toFixed(1)}s / 0.5s`;
  } else if (g.stretch) {
    tip = isStrings ? '✨ 已激活！向两侧拉开后松手固定琴弦' : '✨ 已激活！向两侧拉开（上 1/3 碟 · 下 2/3 鼓）';
  } else if (!cameraVisible) {
    tip = isStrings
      ? '触控试玩：空白处拖拽拉琴弦，划过琴弦拨响！'
      : '触控试玩：上 1/3 拖拽生碟、下 2/3 拖拽生鼓，点按敲击！';
  } else if (g.trackedHands.length === 0) {
    tip = '✋ 请将双手伸入镜头画面（支持识别手掌与 5 指点线）';
  } else if (pinchCount >= 2) {
    tip = '👌 请把左右手捏合的 4 个指尖靠在一起保持 0.5 秒！';
  } else if (pinchCount === 1) {
    tip = '👌 另一只手也捏合拇指+食指，4 个指尖靠在一起 0.5 秒';
  } else if (count === 0) {
    tip = isStrings
      ? '👌 左右手拇指+食指 4 点贴在一起 0.5 秒后再拉开拉弦！'
      : '👌 左右手拇指+食指 4 点贴在一起 0.5 秒后再拉开（上 1/3 碟 · 下 2/3 鼓）';
  } else {
    tip = isStrings
      ? '🎵 挥指拨弦 · 4 指贴合 0.5 秒拉开拉新弦 · 🙌 双掌合并清空'
      : '🥁 挥手敲击 · 4 指贴合 0.5 秒拉开加新鼓 · 🙌 双掌合并清空';
  }

  // Top-left mode badge
  ctx.font = '800 13px system-ui, "PingFang SC", sans-serif';
  const badgeW = ctx.measureText(modeLabel).width + 24;
  ctx.fillStyle = 'rgba(8, 14, 28, 0.78)';
  ctx.strokeStyle = isStrings
    ? 'rgba(92, 232, 255, 0.75)'
    : isDraw
      ? 'rgba(180, 128, 255, 0.80)'
      : 'rgba(255, 214, 102, 0.75)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(14, 14, badgeW, 30, 15);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(modeLabel, 26, 29.5);

  // Top-center/right live hint pill
  const maxTipW = Math.max(180, w - badgeW - 44);
  ctx.font = '700 13px system-ui, "PingFang SC", sans-serif';
  const tipW = Math.min(maxTipW, ctx.measureText(tip).width + 26);
  const tipX = Math.max(badgeW + 24, (w - tipW) * 0.5);
  ctx.fillStyle = 'rgba(8, 14, 28, 0.74)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(tipX, 14, tipW, 30, 15);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#eef7ff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tip, tipX + tipW * 0.5, 29.5, tipW - 18);

  ctx.restore();
}

export const airMusicGame = {
  id: 'airmusic',
  name: '空气音乐',
  get scores() {
    return g ? [g.noteCount + g.hitCount] : [0];
  },
  get _stateForTest() {
    return g;
  },

  start(options = {}) {
    g = createState(options);
    showBanner(
      g.mode === AIR_MUSIC_MODES.STRINGS
        ? '🎸 空气琴弦：左右手 4 指贴合 0.5 秒拉开拉弦 · 双掌合并清空'
        : g.mode === AIR_MUSIC_MODES.DRAW
          ? '🎨 旋律画线：拇指+食指贴合任意画线，竖线从左到右扫过按 10 弦发声！'
          : '🥁 空气鼓组：左右手 4 指贴合 0.5 秒拉开（上 1/3 碟 · 下 2/3 鼓）· 双掌合并清空',
      3.4
    );
  },

  update(frame = {}) {
    if (!g) return;
    const dt = Math.min(0.1, Math.max(0.001, Number(frame.dt) || 0.016));
    if (frame.w > 0 && frame.h > 0) {
      g.aspect = clamp(frame.w / frame.h, 0.45, 2.5);
    }
    g.time += dt;
    if (g.bannerTimer > 0) g.bannerTimer = Math.max(0, g.bannerTimer - dt);

    // Update string vibration decay
    for (const s of g.strings) {
      if (s.vibAmp > 0.05) {
        s.vibPhase += dt * 44;
        s.vibAmp *= Math.exp(-dt * 4.2);
      } else {
        s.vibAmp = 0;
      }
      if (s.glow > 0) s.glow = Math.max(0, s.glow - dt * 2.2);
    }

    // Update drum & cymbal hit flash & wobble decay
    for (const pad of g.pads) {
      if (pad.hit > 0) pad.hit = Math.max(0, pad.hit - dt * 4.5);
      if (pad.wobble > 0.02) {
        pad.wobblePhase += dt * 26;
        pad.wobble *= Math.exp(-dt * 3.0);
      } else {
        pad.wobble = 0;
      }
    }

    // Update Mode 3 sweeping playhead & play crossed strokes
    if (g.mode === AIR_MUSIC_MODES.DRAW) {
      updateDrawPlayhead(dt);
    }

    // Update particles, ripples, floats
    for (let i = g.particles.length - 1; i >= 0; i--) {
      const p = g.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) g.particles.splice(i, 1);
    }
    for (let i = g.ripples.length - 1; i >= 0; i--) {
      const rp = g.ripples[i];
      rp.life -= dt;
      if (rp.life <= 0) g.ripples.splice(i, 1);
    }
    for (let i = g.floats.length - 1; i >= 0; i--) {
      const fl = g.floats[i];
      fl.y -= dt * 0.05;
      fl.life -= dt;
      if (fl.life <= 0) g.floats.splice(i, 1);
    }

    // Process live camera hand tracking frames
    if (Array.isArray(frame.hands)) {
      g.latestHands = frame.hands;
      if (frame.cameraVisible) {
        updateHandsInteraction(frame.hands, dt);
      }
    }
  },

  draw(ctx, frame = {}) {
    if (!g) return;
    const w = frame.w || ctx.canvas.clientWidth || 640;
    const h = frame.h || ctx.canvas.clientHeight || 360;

    // In Demo mode (no camera background), draw a sleek neon studio backdrop
    if (!frame.cameraVisible) {
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#070c1c');
      bg.addColorStop(0.5, '#101830');
      bg.addColorStop(1, '#1a0f2a');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
    }

    // Mode overlays & placed instruments
    if (g.mode === AIR_MUSIC_MODES.DRUMS) {
      drawDrumsZoneOverlay(ctx, w, h);
      for (const pad of g.pads) drawPercussionPad(ctx, w, h, pad, false);
      if (g.stretch && g.stretch.length >= 0.02) {
        const cx = clamp((g.stretch.x1 + g.stretch.x2) * 0.5, 0.06, 0.94);
        const cy = clamp((g.stretch.y1 + g.stretch.y2) * 0.5, 0.06, 0.94);
        const radius = clamp(g.stretch.length * 0.5, 0.055, 0.23);
        const zone = cy < CYMBAL_ZONE_Y ? 'cymbal' : 'drum';
        const spec = classifyPercussionBySize(zone, radius * 2);
        drawPercussionPad(ctx, w, h, {cx, cy, radius, ...spec, hit: 0, wobble: 0, wobblePhase: 0}, true);
      }
    } else if (g.mode === AIR_MUSIC_MODES.DRAW) {
      drawSequencerOverlay(ctx, w, h);
      drawSequencerStrokes(ctx, w, h);
      drawPlayhead(ctx, w, h);
    } else {
      for (const s of g.strings) drawStringItem(ctx, w, h, s, false);
      if (g.stretch && g.stretch.length >= 0.02) {
        const note = lengthToStringNote(g.stretch.length, g.scale);
        drawStringItem(ctx, w, h, {...g.stretch, ...note, vibAmp: 0, vibPhase: 0, glow: 0.6}, true);
      }
    }

    // Render 0.5s pinch hold charging guide between both hands before stretch activates
    if (frame.cameraVisible && g.pinchCharge && !g.stretch && g.mode !== AIR_MUSIC_MODES.DRAW) {
      drawPinchChargeGuide(ctx, w, h, g.pinchCharge);
    }

    // Render expanding percussion shockwave ripples
    for (const rp of g.ripples) {
      const t = 1 - rp.life / rp.maxLife;
      const rad = (rp.r + (rp.maxR - rp.r) * t) * Math.min(w, h);
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.72;
      ctx.strokeStyle = rp.color;
      ctx.lineWidth = 3 * (1 - t) + 1;
      ctx.beginPath();
      ctx.arc(rp.x * w, rp.y * h, rad, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Render spark particles
    for (const p of g.particles) {
      ctx.save();
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, p.r, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // Render live camera 21-point hand skeleton dots & lines ON TOP so hands are always clearly visible
    if (frame.cameraVisible && g.trackedHands.length > 0) {
      g.trackedHands.forEach((th, idx) => drawHandSkeleton(ctx, w, h, th, idx));
    }

    // Render floating note / percussion labels
    for (const fl of g.floats) {
      ctx.save();
      ctx.globalAlpha = clamp(fl.life / fl.maxLife, 0, 1);
      ctx.font = '900 18px system-ui, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(6, 10, 22, 0.85)';
      ctx.strokeText(fl.text, fl.x * w, fl.y * h);
      ctx.fillStyle = fl.color;
      ctx.fillText(fl.text, fl.x * w, fl.y * h);
      ctx.restore();
    }

    drawHud(ctx, w, h, Boolean(frame.cameraVisible));
  },

  action(_player, cmd) {
    if (!g) return;
    const resetActiveDraw = () => {
      g.demoDrawStroke = null;
      g.pendingDrawStrokes = [];
      for (const th of g.trackedHands || []) {
        if (th.drawStroke) finishDrawStroke(th.drawStroke);
        th.drawStroke = null;
        th.drawReleaseTime = 0;
      }
    };
    if (cmd === 'mode:strings') {
      resetActiveDraw();
      g.mode = AIR_MUSIC_MODES.STRINGS;
      g.stretch = null;
      g.stretchReleaseTime = 0;
      g.stretchMissingTime = 0;
      g.pinchHoldTime = 0;
      g.pinchCharge = null;
      g.demoDrag = null;
      showBanner('🎸 空气琴弦：左右手 4 指贴合 0.5 秒拉开拉弦 · 双掌合并清空', 2.6);
      g.onUiChange?.();
    } else if (cmd === 'mode:drums') {
      resetActiveDraw();
      g.mode = AIR_MUSIC_MODES.DRUMS;
      g.stretch = null;
      g.stretchReleaseTime = 0;
      g.stretchMissingTime = 0;
      g.pinchHoldTime = 0;
      g.pinchCharge = null;
      g.demoDrag = null;
      showBanner('🥁 空气鼓组：左右手 4 指贴合 0.5 秒拉开（上 1/3 碟 · 下 2/3 鼓）· 双掌合并清空', 2.6);
      g.onUiChange?.();
    } else if (cmd === 'mode:draw') {
      resetActiveDraw();
      g.mode = AIR_MUSIC_MODES.DRAW;
      g.stretch = null;
      g.stretchReleaseTime = 0;
      g.stretchMissingTime = 0;
      g.pinchHoldTime = 0;
      g.pinchCharge = null;
      g.demoDrag = null;
      showBanner('🎨 旋律画线：拇指+食指贴合任意画线，竖线扫过按 10 弦高低自动发声！', 2.8);
      g.onUiChange?.();
    } else if (cmd === 'toggleMode') {
      const nextCmd = g.mode === AIR_MUSIC_MODES.STRINGS
        ? 'mode:drums'
        : g.mode === AIR_MUSIC_MODES.DRUMS
          ? 'mode:draw'
          : 'mode:strings';
      this.action(0, nextCmd);
    } else if (cmd === 'cycleSpeed') {
      const order = ['slow', 'normal', 'fast'];
      const curIdx = order.indexOf(g.drawSpeed);
      g.drawSpeed = order[(curIdx + 1) % order.length];
      const meta = DRAW_SPEED_PRESETS[g.drawSpeed] || DRAW_SPEED_PRESETS.normal;
      showBanner(`⏱ 扫线速度已切换：${meta.label}`, 1.8);
      g.onUiChange?.();
    } else if (cmd === 'toggleSnap') {
      g.drawSnap = !g.drawSnap;
      showBanner(
        g.drawSnap
          ? '🧲 音轨吸附已开启：画线轻吸至 10 弦音高中心，更容易画出准音！'
          : '🧲 音轨吸附已关闭：恢复完全自由手绘曲线',
        2.0
      );
      g.onUiChange?.();
    } else if (cmd === 'preset') {
      applyPreset();
    } else if (cmd === 'undo') {
      if (g.mode === AIR_MUSIC_MODES.STRINGS && g.strings.length > 0) {
        g.strings.pop();
        showBanner('↩ 已撤销上一根琴弦', 1.5);
      } else if (g.mode === AIR_MUSIC_MODES.DRUMS && g.pads.length > 0) {
        g.pads.pop();
        showBanner('↩ 已撤销上一个鼓 / 碟', 1.5);
      } else if (g.mode === AIR_MUSIC_MODES.DRAW && g.strokes.length > 0) {
        g.strokes.pop();
        showBanner('↩ 已撤销上一笔画线', 1.5);
      }
    } else if (cmd === 'clear') {
      if (g.mode === AIR_MUSIC_MODES.STRINGS) {
        g.strings = [];
        showBanner('🗑 已清空所有琴弦', 1.6);
      } else if (g.mode === AIR_MUSIC_MODES.DRAW) {
        g.strokes = [];
        g.demoDrawStroke = null;
        g.pendingDrawStrokes = [];
        for (const th of g.trackedHands || []) {
          th.drawStroke = null;
          th.drawReleaseTime = 0;
        }
        showBanner('🗑 已清空所有画线', 1.6);
      } else {
        g.pads = [];
        showBanner('🗑 已清空所有鼓与碟', 1.6);
      }
      g.stretch = null;
      g.stretchReleaseTime = 0;
      g.stretchMissingTime = 0;
      g.pinchHoldTime = 0;
      g.pinchCharge = null;
    } else if (String(cmd).startsWith('play:')) {
      const idx = Number(String(cmd).slice(5));
      if (g.mode === AIR_MUSIC_MODES.STRINGS) {
        const s = g.strings[idx];
        if (s) triggerPluck(s, (s.x1 + s.x2) * 0.5, (s.y1 + s.y2) * 0.5, 0.85);
      } else if (g.mode === AIR_MUSIC_MODES.DRUMS) {
        const pad = g.pads[idx];
        if (pad) triggerPadStrike(pad, 0.85);
      } else if (g.mode === AIR_MUSIC_MODES.DRAW) {
        const row = clamp(idx, 0, 9);
        const y = rowCenterY(row);
        const note = yToTenStringNote(y);
        g.rowFlash[row] = 1.0;
        g.noteCount++;
        synthStringPluck(note.freq, 0.82, g.timbre);
        spawnFloat(g.playheadX, y, `♪ ${note.noteName}`, note.color);
      }
    }
  },

  // Pointer support for touch/mouse Demo Mode (drag to create strings/drums, draw strokes in DRAW mode!)
  pointer(nx, ny, _player = 0, down = false, up = false) {
    if (!g) return;
    const x = clamp(nx, 0.02, 0.98);
    const y = clamp(ny, 0.02, 0.98);

    if (g.mode === AIR_MUSIC_MODES.DRAW) {
      if (down) {
        g.demoDrawStroke = beginDrawStroke(x, y, true);
        return;
      }
      if (up) {
        if (g.demoDrawStroke) {
          finishDrawStroke(g.demoDrawStroke);
          g.demoDrawStroke = null;
        }
        return;
      }
      if (g.demoDrawStroke) {
        appendDrawPoint(g.demoDrawStroke, x, y, true);
      }
      return;
    }

    if (down) {
      if (g.mode === AIR_MUSIC_MODES.DRUMS) {
        // Check if user tapped an existing drum/cymbal first
        for (let i = g.pads.length - 1; i >= 0; i--) {
          const pad = g.pads[i];
          if (dist2(x, y, pad.cx, pad.cy) <= pad.radius * 1.05) {
            triggerPadStrike(pad, 0.85);
            g.demoDrag = null;
            return;
          }
        }
      }
      g.demoDrag = {startX: x, startY: y, prevX: x, prevY: y, pluckedAny: false};
      return;
    }

    if (up) {
      if (g.demoDrag) {
        const d = dist2(g.demoDrag.startX, g.demoDrag.startY, x, y);
        if (!g.demoDrag.pluckedAny && d >= MIN_STRETCH_DIST) {
          if (g.mode === AIR_MUSIC_MODES.STRINGS) {
            addString(g.demoDrag.startX, g.demoDrag.startY, x, y, true);
          } else {
            addPercussionPad(g.demoDrag.startX, g.demoDrag.startY, x, y, true);
          }
        }
        g.demoDrag = null;
      }
      g.stretch = null;
      return;
    }

    // Drag move
    if (!g.demoDrag) return;
    if (g.mode === AIR_MUSIC_MODES.STRINGS) {
      let crossed = false;
      for (const s of g.strings) {
        if (segmentsIntersect(g.demoDrag.prevX, g.demoDrag.prevY, x, y, s.x1, s.y1, s.x2, s.y2)) {
          triggerPluck(s, x, y, 0.82);
          crossed = true;
        }
      }
      if (crossed) {
        g.demoDrag.pluckedAny = true;
        g.stretch = null;
      } else if (!g.demoDrag.pluckedAny) {
        const d = dist2(g.demoDrag.startX, g.demoDrag.startY, x, y);
        g.stretch = d >= 0.03 ? {x1: g.demoDrag.startX, y1: g.demoDrag.startY, x2: x, y2: y, length: d} : null;
      }
    } else {
      const d = dist2(g.demoDrag.startX, g.demoDrag.startY, x, y);
      g.stretch = d >= 0.03 ? {x1: g.demoDrag.startX, y1: g.demoDrag.startY, x2: x, y2: y, length: d} : null;
    }
    g.demoDrag.prevX = x;
    g.demoDrag.prevY = y;
  },

  pause() {
    if (g) {
      g.stretch = null;
      g.stretchReleaseTime = 0;
      g.stretchMissingTime = 0;
      g.pinchHoldTime = 0;
      g.pinchCharge = null;
      g.clapHoldTime = 0;
      g.demoDrag = null;
      if (g.demoDrawStroke) {
        finishDrawStroke(g.demoDrawStroke);
        g.demoDrawStroke = null;
      }
      for (const pend of g.pendingDrawStrokes || []) finishDrawStroke(pend.stroke);
      g.pendingDrawStrokes = [];
      for (const th of g.trackedHands || []) {
        if (th.drawStroke) finishDrawStroke(th.drawStroke);
        th.drawStroke = null;
        th.drawReleaseTime = 0;
      }
    }
  },
  resume() {},
  stop() {
    g = null;
  }
};
