import {panel, ellipse} from './canvas-shapes.js';

// Street Fighter-style camera magic duel:
// - No drawn stick overlay; CV probes the highest visible point of the held wand in frame
// - Requires a large-amplitude swing to launch slow-advancing Lightning (left) or Fire (right)
// - Mid-air spell collisions enter a shake-speed push battle until pushed onto the opponent to explode
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const tau = Math.PI * 2;

const ROUND_SECONDS = 99;
const MAX_HP = 100;
const BEAM_SPEED = 0.34;          // Slow deliberate spell travel (~2.9s across arena)
const DIRECT_HIT_DMG = 18;        // Damage when an unblocked spell reaches the opponent & explodes
const CLASH_EXPLOSION_DMG = 28;   // Heavy explosion damage when clash orb is pushed onto opponent
const CLASH_MAX_PUSH_SPEED = 0.125; // Slow, tense mutual pushing (~4–8s across half-screen)

// Large-amplitude swing trigger thresholds (measured over recent SWING_WINDOW seconds)
const SWING_WINDOW = 0.46;
const SWING_SPAN_MIN = 0.22;      // Must sweep >= 22% of camera frame span
const SWING_PATH_MIN = 0.27;      // Must sweep >= 27% total path length
const SWING_SPEED_MIN = 0.80;     // Must be actively moving (prevents slow drift triggering)

const cpuProfiles = {
  easy:   {label: '容易', restMin: 2.4, restMax: 3.8, reactDelay: 0.55, reactChance: 0.65, shakeBase: 0.65, shakeVar: 0.45},
  normal: {label: '中等', restMin: 1.5, restMax: 2.6, reactDelay: 0.38, reactChance: 0.82, shakeBase: 1.35, shakeVar: 0.65},
  hard:   {label: '困难', restMin: 0.9, restMax: 1.7, reactDelay: 0.22, reactChance: 0.94, shakeBase: 2.25, shakeVar: 0.85}
};

const fighterThemes = [
  {name: 'P1 雷电法师', element: 'lightning', icon: '⚡', main: '#4de8ff', glow: '#9ef5ff', core: '#ffffff', hp: '#5cf28c', bar: '#4de8ff'},
  {name: 'P2 烈焰法师', element: 'fire', icon: '🔥', main: '#ff5a1f', glow: '#ffb84d', core: '#fff5bf', hp: '#ff6b35', bar: '#ff6a2b'}
];

const PROBE_N = 56;
const PROBE_SIZE = PROBE_N * PROBE_N;
const probeGray = new Float32Array(PROBE_SIZE);
const probeGx = new Float32Array(PROBE_SIZE);
const probeGy = new Float32Array(PROBE_SIZE);
const UPWARD_RAYS = [];
for (let deg = -168; deg <= -12; deg += 6.5) {
  const a = (deg * Math.PI) / 180;
  UPWARD_RAYS.push({rx: Math.cos(a), ry: Math.sin(a)});
}

let game = null;
let probeCanvas = null;
let probeCtx = null;
let cachedCameraEl = null;

function getCameraVideo() {
  if (typeof document === 'undefined') return null;
  if (!cachedCameraEl || !cachedCameraEl.isConnected) {
    cachedCameraEl = document.getElementById('camera');
  }
  return cachedCameraEl;
}

function ensureProbeCanvas() {
  if (!probeCanvas && typeof document !== 'undefined') {
    probeCanvas = document.createElement('canvas');
    probeCanvas.width = PROBE_N;
    probeCanvas.height = PROBE_N;
    probeCtx = probeCanvas.getContext('2d', {willReadFrequently: true});
  }
  return probeCtx;
}

// Upward-focused CV probe: ray-traces linear stick/wand ridges extending above the player's
// hand inside the live camera frame and returns the wand's highest visible point (smallest y).
function detectWandHighestTip(video, hand, wrist, elbow, side, prevTip) {
  const dirX = wrist?.score >= 0.35
    ? hand.x - wrist.x
    : (elbow?.score >= 0.35 ? hand.x - elbow.x : (side === 0 ? 0.08 : -0.08));
  const dirY = wrist?.score >= 0.35
    ? hand.y - wrist.y
    : (elbow?.score >= 0.35 ? hand.y - elbow.y : -0.14);
  const len = Math.hypot(dirX, dirY) || 1;
  const ux = dirX / len, uy = dirY / len;

  // Fallback highest point sits cleanly above/slightly ahead of the raised hand
  const fallbackTip = uy < -0.2
    ? {x: clamp(hand.x + ux * 0.12, 0.04, 0.96), y: clamp(hand.y + uy * 0.12, 0.05, 0.92)}
    : {x: clamp(hand.x + ux * 0.06, 0.04, 0.96), y: clamp(hand.y - 0.09, 0.05, 0.92)};

  if (!video || !video.videoWidth || !video.videoHeight || video.readyState < 2) {
    return {tip: fallbackTip, propDetected: false, confidence: 0};
  }
  const pctx = ensureProbeCanvas();
  if (!pctx) return {tip: fallbackTip, propDetected: false, confidence: 0};

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const mirrored = (video.style.transform || '').includes('-1');
  const minDim = Math.min(vw, vh);
  const cropW = clamp(Math.round(minDim * 0.36), PROBE_N, vw);
  const cropH = clamp(Math.round(minDim * 0.42), PROBE_N, vh);

  // Bias crop upward from hand so an upright or tilted wand fits inside the top of the crop
  const handSrcX = (mirrored ? 1 - hand.x : hand.x) * vw;
  const handSrcY = hand.y * vh;
  const biasX = (mirrored ? -ux : ux) * cropW * 0.12;
  const sx = clamp(Math.round(handSrcX + biasX - cropW * 0.5), 0, Math.max(0, vw - cropW));
  const sy = clamp(Math.round(handSrcY - cropH * 0.78), 0, Math.max(0, vh - cropH));
  const sw = Math.min(cropW, vw - sx);
  const sh = Math.min(cropH, vh - sy);
  if (sw < 20 || sh < 20) return {tip: fallbackTip, propDetected: false, confidence: 0};

  try {
    const N = PROBE_N;
    pctx.save();
    if (mirrored) {
      pctx.translate(N, 0);
      pctx.scale(-1, 1);
    }
    pctx.drawImage(video, sx, sy, sw, sh, 0, 0, N, N);
    pctx.restore();

    const img = pctx.getImageData(0, 0, N, N).data;
    const gray = probeGray;
    for (let i = 0; i < PROBE_SIZE; i++) {
      const o = i * 4;
      gray[i] = img[o] * 0.299 + img[o + 1] * 0.587 + img[o + 2] * 0.114;
    }

    // Hand anchor inside the 56x56 mirrored crop coordinates
    const handRelX = (handSrcX - sx) / sw;
    const handLocalX = clamp((mirrored ? 1 - handRelX : handRelX) * N, 3, N - 4);
    const handLocalY = clamp(((handSrcY - sy) / sh) * N, 6, N - 3);

    // Precompute Sobel gradients into reusable buffers for fast upward ray-tracing
    const gxArr = probeGx;
    const gyArr = probeGy;
    for (let y = 1; y < N - 1; y++) {
      const row = y * N;
      for (let x = 1; x < N - 1; x++) {
        const idx = row + x;
        gxArr[idx] = gray[idx + 1] - gray[idx - 1];
        gyArr[idx] = gray[idx + N] - gray[idx - N];
      }
    }

    let bestScore = 0;
    let bestHits = 0;
    let bestTipPx = handLocalX;
    let bestTipPy = handLocalY;

    const totalRays = uy < 0.18 ? UPWARD_RAYS.length + 1 : UPWARD_RAYS.length;
    for (let ai = 0; ai < totalRays; ai++) {
      const rx = ai < UPWARD_RAYS.length ? UPWARD_RAYS[ai].rx : ux;
      const ry = ai < UPWARD_RAYS.length ? UPWARD_RAYS[ai].ry : uy;
      const nx = -ry, ny = rx;
      let score = 0;
      let hits = 0;
      let gap = 0;
      let farX = handLocalX;
      let farY = handLocalY;

      for (let r = 4; r <= 48; r += 1.5) {
        const px = handLocalX + rx * r;
        const py = handLocalY + ry * r;
        if (px < 2 || px >= N - 2 || py < 2 || py >= N - 2) break;

        // Check perpendicular edge strength across a thin stick cross-section (-1.2, 0, +1.2 px)
        let peakPerp = 0;
        for (let off = -1.2; off <= 1.21; off += 1.2) {
          const sxp = Math.round(px + nx * off);
          const syp = Math.round(py + ny * off);
          if (sxp < 1 || sxp >= N - 1 || syp < 1 || syp >= N - 1) continue;
          const idx = syp * N + sxp;
          const perp = Math.abs(gxArr[idx] * nx + gyArr[idx] * ny);
          if (perp > peakPerp) peakPerp = perp;
        }

        if (peakPerp >= 24) {
          hits++;
          gap = 0;
          score += Math.min(peakPerp, 110);
          farX = px;
          farY = py;
        } else {
          gap++;
          if (gap > 2) break;
        }
      }

      if (hits < 5) continue;
      // Favor long continuous upward ridges aligned with the wand & highest tip (smallest farY)
      const riseBonus = 1 + clamp((handLocalY - farY) / N, 0, 0.7) * 0.55;
      const alignDot = rx * ux + ry * uy;
      const alignBonus = 1 + Math.max(0, alignDot) * 0.22;
      let total = score * (1 + hits * 0.055) * riseBonus * alignBonus;

      // Mild temporal continuity with previous highest tip so background edges don't steal lock
      if (prevTip) {
        const candNormX = mirrored
          ? 1 - (sx + (1 - farX / N) * sw) / vw
          : (sx + (farX / N) * sw) / vw;
        const candNormY = (sy + (farY / N) * sh) / vh;
        const distPrev = Math.hypot(candNormX - prevTip.x, candNormY - prevTip.y);
        if (distPrev < 0.14) total *= 1.18;
      }

      if (total > bestScore) {
        bestScore = total;
        bestHits = hits;
        bestTipPx = farX;
        bestTipPy = farY;
      }
    }

    const propDetected = bestHits >= 5 && bestScore >= 240;
    let tip = fallbackTip;
    if (propDetected) {
      const normX = mirrored
        ? 1 - (sx + (1 - bestTipPx / N) * sw) / vw
        : (sx + (bestTipPx / N) * sw) / vw;
      const normY = (sy + (bestTipPy / N) * sh) / vh;
      const extX = clamp(normX, 0.04, 0.96);
      const extY = clamp(normY, 0.05, 0.92);
      const d = Math.hypot(extX - hand.x, extY - hand.y);
      // Keep focused strictly on the wand's highest visible tip above the hand
      if (d >= 0.035 && d <= 0.42 && extY <= hand.y + 0.03) {
        tip = {x: extX, y: extY};
      }
    }
    return {tip, propDetected, confidence: clamp(bestScore / 900, 0, 1)};
  } catch {
    return {tip: fallbackTip, propDetected: false, confidence: 0};
  }
}

function makeFighter(side, isCpu, difficulty) {
  const startX = side === 0 ? 0.22 : 0.78;
  return {
    side,
    isCpu,
    name: isCpu ? `电脑 (${cpuProfiles[difficulty].label})` : fighterThemes[side].name,
    hp: MAX_HP,
    trailHp: MAX_HP,
    casting: false,
    beamHead: 0,
    castSince: -9,
    recoilUntil: 0,
    wandHand: {x: side === 0 ? 0.28 : 0.72, y: 0.54},
    wandTip: {x: side === 0 ? 0.34 : 0.66, y: 0.40},
    targetTip: null,
    bodyPos: {x: startX, y: 0.52},
    activeSide: side === 0 ? 'right' : 'left',
    wandProp: false,
    wandPropUntil: -9,
    lastProbeAt: -9,
    prevTip: null,
    prevHand: null,
    prevVel: {x: 0, y: 0},
    swingHistory: [],
    swingCharge: 0,
    shakeSpeed: 0,
    demoShake: 0,
    hitFlash: 0,
    dmgPop: null,
    // CPU AI brain
    aiSwitchAt: 1.4 + Math.random() * 1.0,
    aiReactAt: -1,
    aiPhase: Math.random() * tau
  };
}

function addExplosion(g, x, y, color, big = true) {
  const count = big ? 42 : 12;
  for (let i = 0; i < count; i++) {
    const a = (tau * i) / count + (Math.random() - 0.5) * 0.3;
    const sp = (big ? 0.24 : 0.11) + Math.random() * (big ? 0.44 : 0.18);
    const life = (big ? 0.58 : 0.30) + Math.random() * 0.28;
    g.sparks.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      color: i % 3 === 0 ? '#ffffff' : (i % 2 === 0 ? '#ffe96b' : color),
      size: big ? 4 + Math.random() * 5.5 : 2.5 + Math.random() * 3,
      life, maxLife: life
    });
  }
  if (big) {
    g.explosions.push({x, y, color, life: 0.60, maxLife: 0.60});
    g.flash = 0.76;
    g.screenShake = 0.38;
  }
}

function launchSpell(g, f) {
  f.casting = true;
  f.beamHead = 0.02;
  f.castSince = g.elapsed;
  f.swingHistory.length = 0;
  f.swingCharge = 0;
  g.lastBeamZap[f.side] = g.elapsed;
  addExplosion(g, f.wandTip.x, f.wandTip.y, fighterThemes[f.side].main, false);
  g.onSfx?.(f.side === 1 ? 'fire' : 'zap', f.side);
}

function updateHumanCameraFighter(g, f, tracked, dt) {
  if (!tracked) {
    f.shakeSpeed *= Math.exp(-dt * 4);
    f.swingCharge *= Math.exp(-dt * 5);
    return;
  }
  if (tracked.center) {
    f.bodyPos.x += (tracked.center.x - f.bodyPos.x) * Math.min(1, dt * 8);
    f.bodyPos.y += (tracked.center.y - f.bodyPos.y) * Math.min(1, dt * 8);
  }

  // Pick whichever visible hand is raised highest inside the camera frame
  const hands = [];
  if (tracked.leftHand?.score >= 0.35) {
    hands.push({key: 'left', hand: tracked.leftHand, wrist: tracked.leftWrist, elbow: tracked.leftElbow});
  }
  if (tracked.rightHand?.score >= 0.35) {
    hands.push({key: 'right', hand: tracked.rightHand, wrist: tracked.rightWrist, elbow: tracked.rightElbow});
  }
  if (!hands.length) {
    f.shakeSpeed *= Math.exp(-dt * 4);
    f.swingCharge *= Math.exp(-dt * 5);
    return;
  }
  let chosen = hands[0];
  if (hands.length === 2) {
    // Prefer higher hand (smaller y) with mild hysteresis so tracking stays rock-steady
    const scoreHand = h => -h.hand.y + (h.key === f.activeSide ? 0.045 : 0);
    chosen = scoreHand(hands[1]) > scoreHand(hands[0]) ? hands[1] : hands[0];
  }
  f.activeSide = chosen.key;

  const smoothHand = 1 - Math.exp(-dt * 22);
  f.wandHand.x += (chosen.hand.x - f.wandHand.x) * smoothHand;
  f.wandHand.y += (chosen.hand.y - f.wandHand.y) * smoothHand;

  // Probe camera frame at ~18Hz for the highest visible tip of the held stick/wand
  if (g.elapsed - f.lastProbeAt >= 0.055) {
    f.lastProbeAt = g.elapsed;
    const video = getCameraVideo();
    const probe = detectWandHighestTip(video, chosen.hand, chosen.wrist, chosen.elbow, f.side, f.wandTip);
    if (probe.propDetected) {
      f.wandProp = true;
      f.wandPropUntil = g.elapsed + 0.55;
    } else if (g.elapsed > f.wandPropUntil) {
      f.wandProp = false;
    }
    f.targetTip = probe.tip;
  }
  if (f.targetTip) {
    const smoothTip = 1 - Math.exp(-dt * 20);
    f.wandTip.x += (f.targetTip.x - f.wandTip.x) * smoothTip;
    f.wandTip.y += (f.targetTip.y - f.wandTip.y) * smoothTip;
  }

  // Measure instantaneous tip & hand motion (direction reversals boost clash shaking!)
  let instSpeed = 0;
  const safeDt = Math.max(0.016, dt);
  if (f.prevTip) {
    const dx = f.wandTip.x - f.prevTip.x;
    const dy = f.wandTip.y - f.prevTip.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.003 && dist < 0.35) {
      const vx = dx / safeDt;
      const vy = dy / safeDt;
      const dot = vx * f.prevVel.x + vy * f.prevVel.y;
      const reversalBoost = (dot < -0.02 && dist > 0.006) ? 1.55 : 1.0;
      instSpeed = (dist / safeDt) * reversalBoost;
      f.prevVel = {x: vx, y: vy};
    }
  }
  if (f.prevHand) {
    const hdx = f.wandHand.x - f.prevHand.x;
    const hdy = f.wandHand.y - f.prevHand.y;
    const hdist = Math.hypot(hdx, hdy);
    if (hdist > 0.004 && hdist < 0.35) {
      instSpeed = Math.max(instSpeed, (hdist / safeDt) * 0.9);
    }
  }
  f.prevTip = {x: f.wandTip.x, y: f.wandTip.y};
  f.prevHand = {x: f.wandHand.x, y: f.wandHand.y};

  // Smooth shake speed for clash pushing (decays cleanly when wand stops shaking)
  const decay = Math.exp(-dt * 3.8);
  const rise = 1 - Math.exp(-dt * 8.5);
  f.shakeSpeed = f.shakeSpeed * decay + Math.min(instSpeed, 5.5) * rise;

  // Record sliding window for large-amplitude swing detection
  const hist = f.swingHistory;
  const prevEntry = hist.length ? hist[hist.length - 1] : null;
  const stepJump = prevEntry ? Math.hypot(f.wandTip.x - prevEntry.tx, f.wandTip.y - prevEntry.ty) : 0;
  if (stepJump < 0.34) {
    hist.push({t: g.elapsed, tx: f.wandTip.x, ty: f.wandTip.y, hx: f.wandHand.x, hy: f.wandHand.y});
  } else {
    hist.length = 0;
    hist.push({t: g.elapsed, tx: f.wandTip.x, ty: f.wandTip.y, hx: f.wandHand.x, hy: f.wandHand.y});
  }
  while (hist.length > 1 && g.elapsed - hist[0].t > SWING_WINDOW) {
    hist.shift();
  }

  if (g.elapsed < f.recoilUntil) {
    f.swingCharge *= Math.exp(-dt * 8);
    if (!g.clash.active) f.casting = false;
    return;
  }

  if (!f.casting) {
    // Evaluate swing amplitude (bounding-box span) and total swept path over the window
    let minTx = Infinity, maxTx = -Infinity, minTy = Infinity, maxTy = -Infinity;
    let minHx = Infinity, maxHx = -Infinity, minHy = Infinity, maxHy = -Infinity;
    let pathLen = 0;
    for (let i = 0; i < hist.length; i++) {
      const p = hist[i];
      if (p.tx < minTx) minTx = p.tx;
      if (p.tx > maxTx) maxTx = p.tx;
      if (p.ty < minTy) minTy = p.ty;
      if (p.ty > maxTy) maxTy = p.ty;
      if (p.hx < minHx) minHx = p.hx;
      if (p.hx > maxHx) maxHx = p.hx;
      if (p.hy < minHy) minHy = p.hy;
      if (p.hy > maxHy) maxHy = p.hy;
      if (i > 0) {
        pathLen += Math.hypot(p.tx - hist[i - 1].tx, p.ty - hist[i - 1].ty);
      }
    }
    const tipSpan = hist.length > 1 ? Math.hypot(maxTx - minTx, maxTy - minTy) : 0;
    const handSpan = hist.length > 1 ? Math.hypot(maxHx - minHx, maxHy - minHy) : 0;
    const swingSpan = Math.max(tipSpan, handSpan);
    f.swingCharge = clamp(swingSpan / SWING_SPAN_MIN, 0, 1);

    // Require a genuinely large-amplitude swing to trigger magic!
    if (swingSpan >= SWING_SPAN_MIN && pathLen >= SWING_PATH_MIN && instSpeed >= SWING_SPEED_MIN) {
      launchSpell(g, f);
    }
  } else {
    f.swingCharge = 0;
  }
}

function updateDemoHumanFighter(g, f, dt) {
  const t = g.elapsed;
  const baseX = f.side === 0 ? 0.22 : 0.78;
  f.bodyPos.x = baseX;
  f.bodyPos.y = 0.56;
  if (g.elapsed < f.recoilUntil && !g.clash.active) f.casting = false;
  f.demoShake *= Math.exp(-dt * 2.4);
  const shakeAmp = Math.min(0.055, f.demoShake * 0.014);
  const handX = f.casting ? (f.side === 0 ? 0.30 : 0.70) : (f.side === 0 ? 0.25 : 0.75);
  const handY = f.casting
    ? 0.46 + Math.sin(t * 28 + f.side) * shakeAmp
    : 0.62 + Math.sin(t * 3 + f.side) * 0.012;
  const smooth = 1 - Math.exp(-dt * 16);
  f.wandHand.x += (handX - f.wandHand.x) * smooth;
  f.wandHand.y += (handY - f.wandHand.y) * smooth;
  f.wandTip.x = f.wandHand.x + (f.side === 0 ? 0.06 : -0.06);
  f.wandTip.y = f.wandHand.y - 0.11 + Math.cos(t * 30 + f.side) * shakeAmp * 1.4;
  f.wandProp = true;
  f.shakeSpeed = f.casting ? Math.max(0.25, f.demoShake) : 0;
}

function updateCpuFighter(g, cpu, opp, dt) {
  const prof = cpuProfiles[g.difficulty] || cpuProfiles.normal;
  const t = g.elapsed;
  cpu.bodyPos.x = 0.79;
  cpu.bodyPos.y = 0.54 + Math.sin(t * 2.4) * 0.015;
  cpu.wandProp = true;

  if (t < cpu.recoilUntil && !g.clash.active) {
    cpu.casting = false;
    cpu.shakeSpeed = 0;
    cpu.aiReactAt = -1;
  } else if (g.clash.active) {
    // Stay locked in clash and shake dynamically based on difficulty!
    cpu.casting = true;
    const wave = 0.5 + 0.5 * Math.sin(t * 3.4 + cpu.aiPhase);
    cpu.shakeSpeed = prof.shakeBase + wave * prof.shakeVar;
  } else if (!cpu.casting) {
    // React to player's advancing spell so mid-air clashes happen organically!
    if (opp.casting && opp.beamHead < 0.78) {
      if (cpu.aiReactAt < 0) {
        if (Math.random() < prof.reactChance) {
          cpu.aiReactAt = t + prof.reactDelay * (0.7 + Math.random() * 0.6);
        } else {
          cpu.aiReactAt = Infinity;
        }
      }
      if (t >= cpu.aiReactAt) {
        cpu.aiReactAt = -1;
        launchSpell(g, cpu);
        cpu.aiSwitchAt = t + prof.restMin + Math.random() * (prof.restMax - prof.restMin);
      }
    } else {
      cpu.aiReactAt = -1;
      if (t >= cpu.aiSwitchAt) {
        launchSpell(g, cpu);
        cpu.aiSwitchAt = t + prof.restMin + Math.random() * (prof.restMax - prof.restMin);
      }
    }
    cpu.shakeSpeed *= Math.exp(-dt * 5);
  } else {
    // Advancing uncontested Fire spell — keep slight shake energy ready for clash
    const wave = 0.5 + 0.5 * Math.sin(t * 3.4 + cpu.aiPhase);
    cpu.shakeSpeed = prof.shakeBase + wave * prof.shakeVar;
  }

  const vib = cpu.casting ? Math.min(0.045, cpu.shakeSpeed * 0.013) : 0.005;
  const targetHandX = cpu.casting ? 0.71 : 0.75;
  const targetHandY = cpu.casting ? 0.47 + Math.sin(t * 24) * vib : 0.62 + Math.sin(t * 2.5) * 0.012;
  const smooth = 1 - Math.exp(-dt * 14);
  cpu.wandHand.x += (targetHandX - cpu.wandHand.x) * smooth;
  cpu.wandHand.y += (targetHandY - cpu.wandHand.y) * smooth;
  cpu.wandTip.x = cpu.wandHand.x - 0.055;
  cpu.wandTip.y = cpu.wandHand.y - 0.11 + Math.cos(t * 28) * vib * 1.4;
}

function applyDamage(g, victim, amount, isBurst, hitX, hitY) {
  victim.hp = Math.max(0, victim.hp - amount);
  victim.hitFlash = Math.min(1, victim.hitFlash + (isBurst ? 1 : 0.35));
  if (isBurst) {
    victim.dmgPop = {at: g.elapsed, text: `-${Math.round(amount)}!`, x: hitX, y: hitY};
  }
}

function drawLightningBolt(ctx, x1, y1, x2, y2, color, glowColor, width, jitter, seed, branches = 1) {
  const dx = x2 - x1, dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return;
  const segs = Math.max(6, Math.min(14, Math.round(dist / 28)));
  const nx = -dy / dist, ny = dx / dist;
  const pts = [[x1, y1]];
  for (let i = 1; i < segs; i++) {
    const f = i / segs;
    const env = Math.sin(f * Math.PI);
    const wave = Math.sin(i * 4.7 + seed * 29) * 0.65 + Math.cos(i * 9.3 - seed * 41) * 0.35;
    const off = wave * jitter * env;
    pts.push([x1 + dx * f + nx * off, y1 + dy * f + ny * off]);
  }
  pts.push([x2, y2]);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const drawPoly = (points, strokeStyle, lw, alpha) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.stroke();
  };
  drawPoly(pts, color, width * 3.1, 0.28);
  drawPoly(pts, glowColor, width * 1.65, 0.72);
  drawPoly(pts, '#ffffff', Math.max(1.5, width * 0.65), 0.96);

  for (let b = 0; b < branches; b++) {
    const bPts = [[x1, y1]];
    for (let i = 1; i < segs; i++) {
      const f = i / segs;
      const env = Math.sin(f * Math.PI);
      const off = Math.sin(i * 7.1 + seed * 37 + b * 2.5) * jitter * 1.35 * env;
      bPts.push([x1 + dx * f + nx * off, y1 + dy * f + ny * off]);
    }
    bPts.push([x2, y2]);
    drawPoly(bPts, glowColor, Math.max(1.2, width * 0.55), 0.65);
  }
  ctx.restore();
}

function drawFireBeam(ctx, x1, y1, x2, y2, width, seed) {
  const dx = x2 - x1, dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return;
  const ux = dx / dist, uy = dy / dist;
  const nx = -uy, ny = ux;
  const segs = Math.max(8, Math.min(26, Math.round(dist / 22)));
  const buildWave = (amp, freq, phase, lift) => {
    const pts = [[x1, y1]];
    for (let i = 1; i < segs; i++) {
      const f = i / segs;
      const env = Math.sin(f * Math.PI);
      const sway = (Math.sin(f * freq - seed * 16 + phase) * 0.65 + Math.cos(f * freq * 1.7 - seed * 24 + phase) * 0.35) * amp * env;
      pts.push([x1 + dx * f + nx * sway, y1 + dy * f + ny * sway - lift * env]);
    }
    pts.push([x2, y2]);
    return pts;
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const strokePoly = (pts, strokeStyle, lw, alpha) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  };

  strokePoly(buildWave(width * 1.35, 11, 0, width * 0.55), '#d92600', width * 3.8, 0.36);
  strokePoly(buildWave(width * 1.15, 14, 1.9, width * 0.35), '#ff5e00', width * 2.55, 0.68);
  strokePoly(buildWave(width * 0.72, 16, 3.7, width * 0.15), '#ffaa1d', width * 1.55, 0.88);
  strokePoly(buildWave(width * 0.38, 19, 5.1, 0), '#fff5b8', Math.max(2, width * 0.72), 0.96);

  const tongues = Math.max(3, Math.min(10, Math.floor(dist / 42)));
  for (let i = 1; i <= tongues; i++) {
    const f = ((i / (tongues + 1)) + (seed * 0.42)) % 0.88 + 0.06;
    const fx = x1 + dx * f;
    const fy = y1 + dy * f;
    const rise = width * (1.5 + 0.9 * Math.sin(seed * 20 + i * 2.3));
    const sway = Math.sin(seed * 17 + i * 3.1) * width * 0.75;
    const r = width * (0.65 + 0.35 * Math.cos(seed * 14 + i));
    ctx.globalAlpha = 0.78;
    ctx.fillStyle = i % 2 === 0 ? '#ff6a00' : '#ffae24';
    ctx.beginPath();
    ctx.moveTo(fx - r, fy);
    ctx.quadraticCurveTo(fx + sway * 0.4 - r * 0.5, fy - rise * 0.65, fx + sway, fy - rise);
    ctx.quadraticCurveTo(fx + sway * 0.4 + r * 0.5, fy - rise * 0.65, fx + r, fy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawSpellHead(ctx, x, y, unit, theme, elapsed) {
  const r = clamp(unit * 0.042, 16, 32) * (1 + Math.sin(elapsed * 26) * 0.12);
  ctx.save();
  const grad = ctx.createRadialGradient(x, y, r * 0.12, x, y, r * 2.2);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.35, theme.glow);
  grad.addColorStop(0.7, theme.main + 'aa');
  grad.addColorStop(1, theme.main + '00');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r * 2.2, 0, tau);
  ctx.fill();

  if (theme.element === 'lightning') {
    ellipse(ctx, x, y, r * 0.52, r * 0.52, '#ffffff', theme.main);
    for (let i = 0; i < 4; i++) {
      const a = elapsed * 8 + (tau * i) / 4;
      drawLightningBolt(
        ctx,
        x + Math.cos(a) * r * 0.35, y + Math.sin(a) * r * 0.35,
        x + Math.cos(a) * r * 1.45, y + Math.sin(a) * r * 1.45,
        theme.main, '#e0fcff', 2.2, 6, elapsed + i * 1.7, 0
      );
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const a = -elapsed * 7 + (tau * i) / 5;
      const px = x + Math.cos(a) * r * 0.55;
      const py = y + Math.sin(a) * r * 0.55;
      const tx = x + Math.cos(a) * r * 1.45;
      const ty = y + Math.sin(a) * r * 1.45 - r * 0.32;
      ctx.fillStyle = i % 2 === 0 ? '#ff5a1f' : '#ffae24';
      ctx.globalAlpha = 0.88;
      ctx.beginPath();
      ctx.arc(px, py, r * 0.28, 0, tau);
      ctx.lineTo(tx, ty);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ellipse(ctx, x, y, r * 0.52, r * 0.52, '#fff5bf', '#ff7a1a');
  }
  ctx.restore();
}

function drawVirtualWizard(ctx, w, h, unit, f, theme, elapsed) {
  const bx = f.bodyPos.x * w;
  const by = f.bodyPos.y * h;
  const tx = f.wandTip.x * w;
  const ty = f.wandTip.y * h;
  const s = clamp(unit * 0.14, 46, 92);
  ctx.save();
  const flashTint = f.hitFlash > 0.15;
  const aura = ctx.createRadialGradient(bx, by, s * 0.15, bx, by, s * 1.65);
  aura.addColorStop(0, (flashTint ? '#ffffff' : theme.main) + '55');
  aura.addColorStop(1, theme.main + '00');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(bx, by, s * 1.65, 0, tau);
  ctx.fill();

  ctx.fillStyle = flashTint ? '#fff3f8' : (f.side === 0 ? '#162b4d' : '#40140f');
  ctx.strokeStyle = theme.main;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(bx - s * 0.42, by - s * 0.25);
  ctx.lineTo(bx + s * 0.42, by - s * 0.25);
  ctx.lineTo(bx + s * 0.66, by + s * 1.15);
  ctx.lineTo(bx - s * 0.66, by + s * 1.15);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ellipse(ctx, bx, by - s * 0.55, s * 0.28, s * 0.28, flashTint ? '#ffffff' : (f.side === 0 ? '#1c243b' : '#331510'), theme.main);
  const eyeDir = f.side === 0 ? 1 : -1;
  ellipse(ctx, bx + eyeDir * s * 0.08, by - s * 0.57, s * 0.045, s * 0.045, theme.glow);
  ellipse(ctx, bx + eyeDir * s * 0.19, by - s * 0.57, s * 0.045, s * 0.045, theme.glow);
  ctx.fillStyle = f.side === 0 ? '#1d3661' : '#5e1c11';
  ctx.strokeStyle = theme.main;
  ctx.beginPath();
  ctx.moveTo(bx - s * 0.46, by - s * 0.72);
  ctx.lineTo(bx + s * 0.46, by - s * 0.72);
  ctx.lineTo(bx - eyeDir * s * 0.14, by - s * 1.42 + Math.sin(elapsed * 4) * 3);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Casting arm raised toward the casting focus point (no drawn stick)
  ctx.strokeStyle = theme.main;
  ctx.lineWidth = Math.max(6, s * 0.14);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(bx + eyeDir * s * 0.22, by - s * 0.12);
  ctx.lineTo(lerp(bx + eyeDir * s * 0.22, tx, 0.72), lerp(by - s * 0.12, ty, 0.72));
  ctx.stroke();
  ctx.restore();
}

// Focused elemental glint strictly at the highest wand tip — no fake wand rod/shaft drawn!
function drawTipFocus(ctx, w, h, unit, f, theme, elapsed) {
  const tx = f.wandTip.x * w, ty = f.wandTip.y * h;
  const charge = f.casting ? 1 : clamp(f.swingCharge, 0, 1);
  const baseR = f.casting
    ? clamp(unit * 0.022, 8, 16)
    : clamp(unit * (0.009 + charge * 0.011), 4, 12);
  const tipR = baseR * (1 + Math.sin(elapsed * 18) * 0.14);

  ctx.save();
  const grad = ctx.createRadialGradient(tx, ty, 1, tx, ty, tipR * 2.4);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.36, theme.glow);
  grad.addColorStop(0.72, theme.main + (f.casting ? '99' : '55'));
  grad.addColorStop(1, theme.main + '00');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(tx, ty, tipR * 2.4, 0, tau);
  ctx.fill();

  // Subtle 4-point star glint so player sees exact highest-tip lock without any stick graphic
  ctx.strokeStyle = '#ffffff';
  ctx.globalAlpha = f.casting ? 0.92 : (0.45 + charge * 0.45);
  ctx.lineWidth = f.casting ? 2.2 : 1.5;
  const ray = tipR * (f.casting ? 1.65 : 1.25);
  ctx.beginPath();
  ctx.moveTo(tx - ray, ty); ctx.lineTo(tx + ray, ty);
  ctx.moveTo(tx, ty - ray); ctx.lineTo(tx, ty + ray);
  ctx.stroke();
  ctx.restore();
}

function drawStreetFighterHud(ctx, w, h, unit, g) {
  const pad = clamp(unit * 0.025, 10, 20);
  const centerR = clamp(unit * 0.056, 24, 38);
  const barY = pad + centerR * 0.32;
  const barH = clamp(unit * 0.044, 18, 28);
  const centerX = w * 0.5;
  const barGap = centerR + 8;
  const barW = Math.max(80, centerX - pad - barGap);
  const fz = clamp(unit * 0.028, 11, 16);

  const left = g.fighters[0];
  const right = g.fighters[1];
  const drawBar = (f, x, alignRight) => {
    const theme = fighterThemes[f.side];
    const hpFrac = clamp(f.hp / MAX_HP, 0, 1);
    const trailFrac = clamp(f.trailHp / MAX_HP, hpFrac, 1);
    ctx.save();
    ctx.lineWidth = 2.4;
    panel(ctx, x, barY, barW, barH, 6, 'rgba(18, 12, 32, 0.86)', f.hitFlash > 0.2 ? '#ffffff' : theme.bar);
    const inset = 3;
    const innerW = barW - inset * 2;
    const innerH = barH - inset * 2;
    if (trailFrac > hpFrac) {
      const tw = innerW * trailFrac;
      const tx = alignRight ? (x + inset + innerW - tw) : (x + inset);
      panel(ctx, tx, barY + inset, tw, innerH, 3, '#e53935');
    }
    if (hpFrac > 0) {
      const hw = Math.max(4, innerW * hpFrac);
      const hx = alignRight ? (x + inset + innerW - hw) : (x + inset);
      const fill = hpFrac > 0.45 ? '#ffe44d' : hpFrac > 0.22 ? '#ff9f43' : '#ff4757';
      panel(ctx, hx, barY + inset, hw, innerH, 3, fill);
      ctx.globalAlpha = 0.35;
      panel(ctx, hx, barY + inset, hw, innerH * 0.42, 2, '#ffffff');
      ctx.globalAlpha = 1;
    }
    const labelY = barY + barH + fz * 0.95;
    ctx.font = `850 ${fz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = alignRight ? 'right' : 'left';
    const statusTag = g.clash.active
      ? `${theme.icon} 晃动推挤中!`
      : f.casting
        ? (theme.element === 'fire' ? '🔥 烈焰推进中' : '⚡ 雷电推进中')
        : '大幅挥动施法';
    const nameText = alignRight
      ? `${statusTag} · ${f.name}`
      : `${f.name} · ${statusTag}`;
    const nameX = alignRight ? x + barW : x;
    ctx.fillStyle = 'rgba(0,0,0,0.82)';
    ctx.fillText(nameText, nameX + 1.2, labelY + 1.2, barW - 44);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(nameText, nameX, labelY, barW - 44);
    ctx.textAlign = alignRight ? 'left' : 'right';
    const hpText = `${Math.ceil(f.hp)}`;
    const hpX = alignRight ? x + 2 : x + barW - 2;
    ctx.fillStyle = 'rgba(0,0,0,0.82)';
    ctx.fillText(hpText, hpX + 1.2, labelY + 1.2);
    ctx.fillStyle = theme.glow;
    ctx.fillText(hpText, hpX, labelY);
    ctx.restore();
  };

  drawBar(left, pad, true);
  drawBar(right, centerX + barGap, false);

  const remain = Math.max(0, Math.ceil(ROUND_SECONDS - g.elapsed));
  ctx.save();
  const pulse = g.clash.active ? 1 + Math.sin(g.elapsed * 26) * 0.08 : 1;
  ctx.translate(centerX, barY + barH * 0.5);
  ctx.scale(pulse, pulse);
  ctx.lineWidth = 3;
  ellipse(ctx, 0, 0, centerR, centerR, '#21133a', g.clash.active ? '#ffe96b' : '#ffffff');
  ctx.font = `900 ${Math.round(centerR * 0.88)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = remain <= 10 ? '#ff6b6b' : '#ffe96b';
  ctx.fillText(String(remain), 0, -2);
  ctx.font = `800 ${Math.round(centerR * 0.38)}px system-ui, sans-serif`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(g.clash.active ? 'CLASH!' : 'VS', 0, centerR * 0.56);
  ctx.restore();
}

function drawClashIndicator(ctx, w, h, unit, g) {
  if (!g.clash.active) return;
  const fz = clamp(unit * 0.035, 13, 21);
  const cx = w * 0.5;
  const cy = h - clamp(unit * 0.13, 56, 86);
  const barW = clamp(w * 0.46, 190, 360);
  const barH = 14;
  ctx.save();
  const pushHint = g.clash.pushDir > 0.012
    ? '⚡ 雷电推进中 >>>'
    : g.clash.pushDir < -0.012
      ? '<<< 🔥 烈焰推进中'
      : '⚡🔥 快速晃动魔杖推向对手！';
  ctx.font = `900 ${fz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
  const bw = Math.min(w - 24, ctx.measureText(pushHint).width + 32);
  panel(ctx, cx - bw * 0.5, cy - fz * 1.45, bw, fz * 1.45, fz * 0.7, 'rgba(26, 13, 46, 0.85)', '#ffe96b');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff59c';
  ctx.fillText(pushHint, cx, cy - fz * 0.72, bw - 16);

  panel(ctx, cx - barW * 0.5, cy + 4, barW, barH, barH * 0.5, 'rgba(20, 12, 34, 0.88)', '#ffffff99');
  const splitX = cx - barW * 0.5 + barW * g.clash.pos;
  panel(ctx, cx - barW * 0.5 + 2, cy + 6, Math.max(4, splitX - (cx - barW * 0.5) - 2), barH - 4, 5, fighterThemes[0].main);
  panel(ctx, splitX, cy + 6, Math.max(4, cx + barW * 0.5 - splitX - 2), barH - 4, 5, fighterThemes[1].main);
  ellipse(ctx, splitX, cy + 4 + barH * 0.5, 9, 9, '#ffffff', '#ffe96b');
  ctx.restore();
}

export const duelGame = {
  start(options = {}) {
    const mode = options.duelMode === 'pvp' ? 'pvp' : 'cpu';
    const difficulty = cpuProfiles[options.duelDifficulty] ? options.duelDifficulty : 'normal';
    game = {
      duelMode: mode,
      difficulty,
      elapsed: 0,
      finished: false,
      koTimer: 0,
      winner: null,
      fighters: [
        makeFighter(0, false, difficulty),
        makeFighter(1, mode === 'cpu', difficulty)
      ],
      clash: {active: false, pos: 0.5, pushDir: 0, lastZapAt: -9},
      lastBeamZap: [-9, -9],
      sparks: [],
      explosions: [],
      flash: 0,
      screenShake: 0,
      onSfx: options.onSfx,
      onFinish: options.onFinish
    };
  },

  update({dt, players = [], cameraVisible = false}) {
    const g = game;
    if (!g || g.finished) return;
    const step = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    g.elapsed += step;
    g.flash = Math.max(0, g.flash - step * 2.4);
    g.screenShake = Math.max(0, g.screenShake - step * 2.8);

    const [left, right] = g.fighters;

    for (const f of g.fighters) {
      f.hitFlash = Math.max(0, f.hitFlash - step * 3.5);
      if (f.trailHp > f.hp) {
        f.trailHp = Math.max(f.hp, f.trailHp - step * 24);
      }
    }

    for (let i = g.sparks.length - 1; i >= 0; i--) {
      const sp = g.sparks[i];
      sp.x += sp.vx * step;
      sp.y += sp.vy * step;
      sp.vx *= Math.exp(-step * 2.6);
      sp.vy = sp.vy * Math.exp(-step * 2.2) + 0.16 * step;
      sp.life -= step;
      if (sp.life <= 0) g.sparks.splice(i, 1);
    }
    for (let i = g.explosions.length - 1; i >= 0; i--) {
      g.explosions[i].life -= step;
      if (g.explosions[i].life <= 0) g.explosions.splice(i, 1);
    }

    if (g.koTimer > 0) {
      g.koTimer -= step;
      if (g.koTimer <= 0) {
        g.finished = true;
        const scores = [Math.round(left.hp), Math.round(right.hp)];
        const tie = scores[0] === scores[1];
        const winner = tie ? null : (scores[0] > scores[1] ? 0 : 1);
        g.onSfx?.('finish');
        g.onFinish?.(scores, {
          duel: true,
          duelMode: g.duelMode,
          difficultyLabel: cpuProfiles[g.difficulty].label,
          winner,
          tie,
          completed: winner === 0 || (g.duelMode === 'pvp' && winner !== null)
        });
      }
      return;
    }

    // Map tracked camera players left-to-right
    const sorted = [...players].sort((a, b) => (a.center?.x ?? 0.5) - (b.center?.x ?? 0.5));
    if (cameraVisible) {
      updateHumanCameraFighter(g, left, sorted[0] || null, step);
      if (g.duelMode === 'pvp') {
        updateHumanCameraFighter(g, right, sorted[1] || null, step);
      } else {
        updateCpuFighter(g, right, left, step);
      }
    } else {
      updateDemoHumanFighter(g, left, step);
      if (g.duelMode === 'pvp') {
        updateDemoHumanFighter(g, right, step);
      } else {
        updateCpuFighter(g, right, left, step);
      }
    }

    // Combat resolution: Slow advancing spells -> Mid-air clash push -> Explosion on impact!
    if (g.clash.active) {
      left.casting = true;
      right.casting = true;
      // Faster wand shaking gradually pushes the clash orb toward the slower player!
      const lPower = clamp(left.shakeSpeed, 0, 5.0);
      const rPower = clamp(right.shakeSpeed, 0, 5.0);
      const rawDiff = lPower - rPower;
      const effDiff = Math.abs(rawDiff) < 0.08 ? 0 : rawDiff;
      const pushVel = Math.tanh(effDiff / 2.2) * CLASH_MAX_PUSH_SPEED;
      g.clash.pushDir = pushVel;
      g.clash.pos = clamp(g.clash.pos + pushVel * step, 0, 1);

      const orbX = lerp(left.wandTip.x, right.wandTip.x, g.clash.pos);
      const orbY = lerp(left.wandTip.y, right.wandTip.y, g.clash.pos);
      if (Math.random() < step * 34) {
        const isFire = Math.random() < 0.5;
        const a = Math.random() * tau;
        const v = 0.14 + Math.random() * 0.24;
        g.sparks.push({
          x: orbX, y: orbY,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v - (isFire ? 0.18 : 0),
          color: isFire
            ? (Math.random() < 0.5 ? '#ff5a1f' : '#ffba3b')
            : (Math.random() < 0.5 ? '#4de8ff' : '#d6fbff'),
          size: 3 + Math.random() * 4,
          life: 0.30, maxLife: 0.30
        });
      }
      if (g.elapsed - g.clash.lastZapAt >= 0.26) {
        g.clash.lastZapAt = g.elapsed;
        g.onSfx?.(g.clash.pos >= 0.5 ? 'zap' : 'fire', g.clash.pos >= 0.5 ? 0 : 1);
      }

      // Explode and deal damage ONLY once pushed all the way to the opponent's position!
      if (g.clash.pos <= 0.04) {
        const hx = lerp(left.wandTip.x, left.bodyPos.x, 0.35);
        const hy = lerp(left.wandTip.y, left.bodyPos.y, 0.35);
        addExplosion(g, hx, hy, fighterThemes[1].main, true);
        applyDamage(g, left, CLASH_EXPLOSION_DMG, true, hx, hy - 0.06);
        g.onSfx?.('boom', 1);
        g.clash.active = false;
        g.clash.pushDir = 0;
        left.casting = false; left.beamHead = 0; left.swingHistory.length = 0;
        right.casting = false; right.beamHead = 0; right.swingHistory.length = 0;
        left.recoilUntil = g.elapsed + 1.0;
        right.recoilUntil = g.elapsed + 0.65;
      } else if (g.clash.pos >= 0.96) {
        const hx = lerp(right.wandTip.x, right.bodyPos.x, 0.35);
        const hy = lerp(right.wandTip.y, right.bodyPos.y, 0.35);
        addExplosion(g, hx, hy, fighterThemes[0].main, true);
        applyDamage(g, right, CLASH_EXPLOSION_DMG, true, hx, hy - 0.06);
        g.onSfx?.('boom', 0);
        g.clash.active = false;
        g.clash.pushDir = 0;
        left.casting = false; left.beamHead = 0; left.swingHistory.length = 0;
        right.casting = false; right.beamHead = 0; right.swingHistory.length = 0;
        right.recoilUntil = g.elapsed + 1.0;
        left.recoilUntil = g.elapsed + 0.65;
      }
    } else {
      // Advance active spells slowly across the arena
      for (const [atk, def] of [[left, right], [right, left]]) {
        if (!atk.casting) continue;
        atk.beamHead = Math.min(1, atk.beamHead + BEAM_SPEED * step);
        const target = def.casting ? def.wandTip : def.bodyPos;
        const fx = lerp(atk.wandTip.x, target.x, atk.beamHead);
        const fy = lerp(atk.wandTip.y, target.y, atk.beamHead);
        if (Math.random() < step * 18) {
          const isFire = atk.side === 1;
          const a = Math.random() * tau;
          const v = 0.08 + Math.random() * 0.14;
          g.sparks.push({
            x: fx, y: fy,
            vx: Math.cos(a) * v,
            vy: Math.sin(a) * v - (isFire ? 0.12 : 0),
            color: isFire ? '#ff9b38' : '#8bf2ff',
            size: 2.5 + Math.random() * 3,
            life: 0.24, maxLife: 0.24
          });
        }
        if (g.elapsed - g.lastBeamZap[atk.side] >= 0.38) {
          g.lastBeamZap[atk.side] = g.elapsed;
          g.onSfx?.(atk.side === 1 ? 'fire' : 'zap', atk.side);
        }
      }

      // Check if both advancing spells meet in mid-air -> begin push-clash battle!
      if (left.casting && right.casting) {
        const leftFront = left.beamHead;
        const rightFront = 1 - right.beamHead;
        if (leftFront >= rightFront) {
          g.clash.active = true;
          g.clash.pos = clamp((leftFront + rightFront) * 0.5, 0.14, 0.86);
          g.clash.pushDir = 0;
          g.clash.lastZapAt = g.elapsed;
          const orbX = lerp(left.wandTip.x, right.wandTip.x, g.clash.pos);
          const orbY = lerp(left.wandTip.y, right.wandTip.y, g.clash.pos);
          addExplosion(g, orbX, orbY, '#ffe96b', false);
          g.onSfx?.('zap', 0);
          g.onSfx?.('fire', 1);
        }
      }

      // If no clash formed, check whether an unblocked spell reached the opponent's position
      if (!g.clash.active) {
        for (const [atk, def] of [[left, right], [right, left]]) {
          if (atk.casting && atk.beamHead >= 1) {
            const hx = def.bodyPos.x;
            const hy = def.bodyPos.y;
            addExplosion(g, hx, hy, fighterThemes[atk.side].main, true);
            applyDamage(g, def, DIRECT_HIT_DMG, true, hx, hy - 0.06);
            g.onSfx?.('boom', atk.side);
            atk.casting = false;
            atk.beamHead = 0;
            atk.swingHistory.length = 0;
            atk.recoilUntil = g.elapsed + 0.6;
            def.recoilUntil = Math.max(def.recoilUntil, g.elapsed + 0.35);
          }
        }
      }
    }

    // Check K.O. or time up
    if (left.hp <= 0 || right.hp <= 0 || g.elapsed >= ROUND_SECONDS) {
      left.casting = false; left.beamHead = 0;
      right.casting = false; right.beamHead = 0;
      g.clash.active = false;
      g.koTimer = 1.25;
      g.winner = left.hp === right.hp ? null : (left.hp > right.hp ? 0 : 1);
      g.onSfx?.('boom');
    }
  },

  draw(ctx, {w, h, cameraVisible}) {
    const g = game;
    if (!g || !w || !h) return;
    const unit = Math.min(w, h);
    ctx.save();

    if (g.screenShake > 0.01) {
      const mag = g.screenShake * unit * 0.028;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    if (!cameraVisible) {
      const bg = ctx.createLinearGradient(0, 0, w, h * 0.4);
      bg.addColorStop(0, '#0d1a33');
      bg.addColorStop(0.5, '#241438');
      bg.addColorStop(1, '#3b120b');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(180, 150, 255, 0.20)';
      ctx.lineWidth = 1.2;
      const floorY = h * 0.74;
      for (let i = 0; i <= 5; i++) {
        const y = floorY + (h - floorY) * (i / 5);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
      for (let i = -4; i <= 4; i++) {
        ctx.beginPath();
        ctx.moveTo(w * 0.5 + i * w * 0.06, floorY);
        ctx.lineTo(w * 0.5 + i * w * 0.24, h);
        ctx.stroke();
      }
    } else if (g.clash.active) {
      ctx.strokeStyle = `rgba(255, 210, 96, ${(0.35 + Math.sin(g.elapsed * 20) * 0.15).toFixed(3)})`;
      ctx.lineWidth = Math.max(5, unit * 0.018);
      ctx.strokeRect(0, 0, w, h);
    }

    const [left, right] = g.fighters;

    // Virtual wizard silhouettes only for CPU (right) or demo mode (both)
    if (!cameraVisible) drawVirtualWizard(ctx, w, h, unit, left, fighterThemes[0], g.elapsed);
    if (!cameraVisible || g.duelMode === 'cpu') drawVirtualWizard(ctx, w, h, unit, right, fighterThemes[1], g.elapsed);

    // Subtle focus glint strictly at the highest point of each wand — no fake wand shaft rendered!
    drawTipFocus(ctx, w, h, unit, left, fighterThemes[0], g.elapsed);
    drawTipFocus(ctx, w, h, unit, right, fighterThemes[1], g.elapsed);

    const lx = left.wandTip.x * w, ly = left.wandTip.y * h;
    const rx = right.wandTip.x * w, ry = right.wandTip.y * h;

    if (g.clash.active) {
      // Subtle high-frequency struggle tremor on the clash orb
      const tremor = unit * 0.005;
      const orbX = lerp(lx, rx, g.clash.pos) + Math.sin(g.elapsed * 53) * tremor;
      const orbY = lerp(ly, ry, g.clash.pos) + Math.cos(g.elapsed * 47) * tremor;
      const jitter = clamp(unit * 0.036, 12, 26);

      drawLightningBolt(ctx, lx, ly, orbX, orbY, fighterThemes[0].main, fighterThemes[0].glow, clamp(unit * 0.012, 4, 8), jitter, g.elapsed, 2);
      drawFireBeam(ctx, rx, ry, orbX, orbY, clamp(unit * 0.016, 6, 11), g.elapsed + 3.1);

      const danger = Math.max(0, 1 - Math.min(g.clash.pos, 1 - g.clash.pos) * 4);
      const orbR = clamp(unit * (0.068 + danger * 0.034), 26, 60) * (1 + Math.sin(g.elapsed * 32) * 0.12);
      const grad = ctx.createRadialGradient(orbX, orbY, orbR * 0.1, orbX, orbY, orbR * 2.2);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.28, '#fff294');
      grad.addColorStop(0.62, g.clash.pos >= 0.5 ? fighterThemes[0].main + 'cc' : fighterThemes[1].main + 'cc');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(orbX, orbY, orbR * 2.2, 0, tau);
      ctx.fill();

      ctx.save();
      ctx.lineWidth = Math.max(4, orbR * 0.14);
      ctx.strokeStyle = fighterThemes[0].main;
      ctx.beginPath();
      ctx.arc(orbX, orbY, orbR * 0.85, Math.PI * 0.5, Math.PI * 1.5);
      ctx.stroke();
      ctx.strokeStyle = fighterThemes[1].main;
      ctx.beginPath();
      ctx.arc(orbX, orbY, orbR * 0.85, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.stroke();
      ctx.restore();
      ellipse(ctx, orbX, orbY, orbR * 0.48, orbR * 0.48, '#ffffff');

      for (let i = 0; i < 4; i++) {
        const a = Math.PI * 0.55 + (Math.PI * 0.9 * i) / 3 + Math.sin(g.elapsed * 14 + i) * 0.25;
        const r1 = orbR * 0.45, r2 = orbR * (1.28 + (i % 2) * 0.35);
        drawLightningBolt(
          ctx,
          orbX + Math.cos(a) * r1, orbY + Math.sin(a) * r1,
          orbX + Math.cos(a) * r2, orbY + Math.sin(a) * r2,
          fighterThemes[0].main, '#d9fcff', 2, 7, g.elapsed + i, 0
        );
      }
      ctx.save();
      for (let i = 0; i < 4; i++) {
        const a = -Math.PI * 0.45 + (Math.PI * 0.9 * i) / 3 + Math.cos(g.elapsed * 12 + i) * 0.22;
        const px = orbX + Math.cos(a) * orbR * 0.72;
        const py = orbY + Math.sin(a) * orbR * 0.72;
        const tx = orbX + Math.cos(a) * orbR * 1.55;
        const ty = orbY + Math.sin(a) * orbR * 1.55 - orbR * 0.32;
        ctx.fillStyle = i % 2 === 0 ? '#ff5a1f' : '#ffae24';
        ctx.globalAlpha = 0.88;
        ctx.beginPath();
        ctx.arc(px, py, orbR * 0.24, 0, tau);
        ctx.lineTo(tx, ty);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else {
      const jitter = clamp(unit * 0.032, 10, 22);
      if (left.casting && left.beamHead > 0.01) {
        const dstX = (right.casting ? right.wandTip.x : right.bodyPos.x) * w;
        const dstY = (right.casting ? right.wandTip.y : right.bodyPos.y) * h;
        const hx = lerp(lx, dstX, left.beamHead);
        const hy = lerp(ly, dstY, left.beamHead);
        drawLightningBolt(ctx, lx, ly, hx, hy, fighterThemes[0].main, fighterThemes[0].glow, clamp(unit * 0.011, 4, 7), jitter, g.elapsed, 2);
        drawSpellHead(ctx, hx, hy, unit, fighterThemes[0], g.elapsed);
      }
      if (right.casting && right.beamHead > 0.01) {
        const dstX = (left.casting ? left.wandTip.x : left.bodyPos.x) * w;
        const dstY = (left.casting ? left.wandTip.y : left.bodyPos.y) * h;
        const hx = lerp(rx, dstX, right.beamHead);
        const hy = lerp(ry, dstY, right.beamHead);
        drawFireBeam(ctx, rx, ry, hx, hy, clamp(unit * 0.015, 6, 10), g.elapsed + 2.4);
        drawSpellHead(ctx, hx, hy, unit, fighterThemes[1], g.elapsed + 1.5);
      }
    }

    for (const ex of g.explosions) {
      const t = 1 - ex.life / ex.maxLife;
      const rad = unit * (0.06 + t * 0.28);
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.92;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, (1 - t) * 12);
      ctx.beginPath();
      ctx.arc(ex.x * w, ex.y * h, rad, 0, tau);
      ctx.stroke();
      ctx.strokeStyle = ex.color;
      ctx.lineWidth = Math.max(2, (1 - t) * 20);
      ctx.globalAlpha = (1 - t) * 0.55;
      ctx.beginPath();
      ctx.arc(ex.x * w, ex.y * h, rad * 1.15, 0, tau);
      ctx.stroke();
      ctx.restore();
    }

    for (const sp of g.sparks) {
      ctx.save();
      ctx.globalAlpha = clamp(sp.life / sp.maxLife, 0, 1);
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x * w, sp.y * h, sp.size, 0, tau);
      ctx.fill();
      ctx.restore();
    }

    for (const f of g.fighters) {
      if (!f.dmgPop) continue;
      const age = g.elapsed - f.dmgPop.at;
      if (age < 0 || age > 0.95) continue;
      const t = age / 0.95;
      const px = clamp(f.dmgPop.x, 0.14, 0.86) * w;
      const py = clamp(f.dmgPop.y, 0.22, 0.78) * h - unit * 0.08 * t;
      const fz = clamp(unit * 0.065, 22, 40);
      ctx.save();
      ctx.globalAlpha = 1 - t * t;
      ctx.font = `900 ${fz}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#1b0f2e';
      ctx.strokeText(f.dmgPop.text, px, py);
      ctx.fillStyle = '#ffe96b';
      ctx.fillText(f.dmgPop.text, px, py);
      ctx.restore();
    }

    if (g.flash > 0.02) {
      ctx.fillStyle = `rgba(255, 250, 220, ${(g.flash * 0.35).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    drawStreetFighterHud(ctx, w, h, unit, g);
    drawClashIndicator(ctx, w, h, unit, g);

    if (g.koTimer > 0) {
      const fz = clamp(unit * 0.18, 52, 120);
      ctx.save();
      ctx.font = `900 italic ${fz}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(6, fz * 0.10);
      ctx.strokeStyle = '#1f0c36';
      const stamp = left.hp <= 0 || right.hp <= 0 ? 'K.O.!' : 'TIME UP!';
      ctx.strokeText(stamp, w * 0.5, h * 0.48);
      ctx.fillStyle = '#ffe44d';
      ctx.fillText(stamp, w * 0.5, h * 0.48);
      ctx.restore();
    }

    ctx.restore();
  },

  action(id, move = 'cast') {
    const g = game;
    if (!g || g.finished || g.koTimer > 0) return;
    const f = g.fighters[id];
    if (!f || f.isCpu) return;
    if (move === 'drop') {
      if (!g.clash.active) {
        f.casting = false;
        f.beamHead = 0;
      }
      f.demoShake = 0;
      return;
    }
    if (g.elapsed < f.recoilUntil && !g.clash.active) return;
    if (!f.casting) {
      launchSpell(g, f);
    }
    f.demoShake = Math.min(4.8, f.demoShake + 1.15);
  },

  tap(x, y, id = 0) {
    const g = game;
    if (!g || g.finished) return;
    const targetId = g.duelMode === 'pvp' ? (x < 0.5 ? 0 : 1) : 0;
    this.action(targetId, 'cast');
  },

  get scores() {
    return game ? game.fighters.map(f => Math.round(f.hp)) : [];
  },

  stop() {
    game = null;
  }
};
