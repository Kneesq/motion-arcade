import {panel, ellipse} from './canvas-shapes.js';

// Street Fighter-style camera magic wand duel with rod/wand prop detection,
// sustained lightning beams while held up, and shake-speed beam-clash battles.
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const tau = Math.PI * 2;

const ROUND_SECONDS = 99;
const MAX_HP = 100;
const BEAM_DPS = 17;          // Continuous HP/s drained when hitting an undefended opponent
const CLASH_EXPLOSION_DMG = 26;
const CLASH_PUSH_RATE = 0.145;

const cpuProfiles = {
  easy:   {label: '容易', castMin: 2.2, castMax: 3.6, restMin: 2.0, restMax: 3.2, reactChance: 0.45, shakeBase: 1.05, shakeVar: 0.55},
  normal: {label: '中等', castMin: 2.6, castMax: 4.2, restMin: 1.2, restMax: 2.2, reactChance: 0.72, shakeBase: 1.95, shakeVar: 0.75},
  hard:   {label: '困难', castMin: 3.2, castMax: 5.0, restMin: 0.7, restMax: 1.4, reactChance: 0.92, shakeBase: 3.05, shakeVar: 0.95}
};

const fighterThemes = [
  {name: 'P1 雷电法师', element: 'lightning', icon: '⚡', main: '#4de8ff', glow: '#9ef5ff', core: '#ffffff', hp: '#5cf28c', bar: '#4de8ff', wood: '#b8824c'},
  {name: 'P2 烈焰法师', element: 'fire', icon: '🔥', main: '#ff5a1f', glow: '#ffb84d', core: '#fff5bf', hp: '#ff6b35', bar: '#ff6a2b', wood: '#7a331d'}
];

let game = null;
let probeCanvas = null;
let probeCtx = null;

function ensureProbeCanvas() {
  if (!probeCanvas && typeof document !== 'undefined') {
    probeCanvas = document.createElement('canvas');
    probeCanvas.width = 48;
    probeCanvas.height = 48;
    probeCtx = probeCanvas.getContext('2d', {willReadFrequently: true});
  }
  return probeCtx;
}

// Lightweight on-device CV wand/rod detector: inspects a small 48x48 crop around the
// player's hand on the live camera video for an elongated high-contrast rod/stick shape.
function detectWandProp(video, hand, wrist, elbow, side) {
  const dirX = wrist?.score >= 0.35
    ? hand.x - wrist.x
    : (elbow?.score >= 0.35 ? hand.x - elbow.x : (side === 0 ? 0.12 : -0.12));
  const dirY = wrist?.score >= 0.35
    ? hand.y - wrist.y
    : (elbow?.score >= 0.35 ? hand.y - elbow.y : -0.04);
  const len = Math.hypot(dirX, dirY) || 1;
  const ux = dirX / len, uy = dirY / len;
  const fallbackTip = {
    x: clamp(hand.x + ux * 0.13, 0.03, 0.97),
    y: clamp(hand.y + uy * 0.13, 0.08, 0.92)
  };
  if (!video || !video.videoWidth || !video.videoHeight || video.readyState < 2) {
    return {tip: fallbackTip, propDetected: false, confidence: 0};
  }
  const pctx = ensureProbeCanvas();
  if (!pctx) return {tip: fallbackTip, propDetected: false, confidence: 0};

  const mirrored = (video.style.transform || '').includes('-1');
  // Center crop slightly ahead of the hand along the forearm direction where a held stick extends
  const cxNorm = clamp(hand.x + ux * 0.065, 0.06, 0.94);
  const cyNorm = clamp(hand.y + uy * 0.065, 0.06, 0.94);
  const srcCx = (mirrored ? 1 - cxNorm : cxNorm) * video.videoWidth;
  const srcCy = cyNorm * video.videoHeight;
  const cropPx = Math.max(48, Math.round(Math.min(video.videoWidth, video.videoHeight) * 0.24));
  const sx = clamp(Math.round(srcCx - cropPx * 0.5), 0, Math.max(0, video.videoWidth - cropPx));
  const sy = clamp(Math.round(srcCy - cropPx * 0.5), 0, Math.max(0, video.videoHeight - cropPx));
  const sw = Math.min(cropPx, video.videoWidth - sx);
  const sh = Math.min(cropPx, video.videoHeight - sy);
  if (sw < 16 || sh < 16) return {tip: fallbackTip, propDetected: false, confidence: 0};

  try {
    pctx.save();
    if (mirrored) {
      pctx.translate(48, 0);
      pctx.scale(-1, 1);
    }
    pctx.drawImage(video, sx, sy, sw, sh, 0, 0, 48, 48);
    pctx.restore();
    const img = pctx.getImageData(0, 0, 48, 48).data;
    const gray = new Float32Array(48 * 48);
    for (let i = 0; i < 48 * 48; i++) {
      const o = i * 4;
      gray[i] = img[o] * 0.299 + img[o + 1] * 0.587 + img[o + 2] * 0.114;
    }
    // Structure tensor of strong edges -> detects straight elongated rod/stick ridges
    let jxx = 0, jyy = 0, jxy = 0, strongEdges = 0;
    let tipWeight = 0, tipSumX = 0, tipSumY = 0;
    const handLocalX = 24 - ux * 12;
    const handLocalY = 24 - uy * 12;
    for (let y = 2; y < 46; y++) {
      for (let x = 2; x < 46; x++) {
        const idx = y * 48 + x;
        const gx = gray[idx + 1] - gray[idx - 1];
        const gy = gray[idx + 48] - gray[idx - 48];
        const mag = Math.hypot(gx, gy);
        if (mag < 26) continue;
        jxx += gx * gx;
        jyy += gy * gy;
        jxy += gx * gy;
        strongEdges++;
        // Edges extending ahead of the hand along forearm axis contribute to rod tip
        const rx = x - handLocalX, ry = y - handLocalY;
        const proj = rx * ux + ry * uy;
        const perp = Math.abs(rx * -uy + ry * ux);
        if (proj > 6 && perp < 11) {
          const w = mag * (proj / 24);
          tipWeight += w;
          tipSumX += x * w;
          tipSumY += y * w;
        }
      }
    }
    const trace = jxx + jyy;
    if (strongEdges < 35 || trace < 1) {
      return {tip: fallbackTip, propDetected: false, confidence: 0};
    }
    const diff = jxx - jyy;
    const disc = Math.hypot(diff, 2 * jxy);
    const coherence = disc / trace; // 0 = isotropic clutter, ~1 = crisp linear rod/stick
    const propDetected = coherence >= 0.44 && tipWeight > 1200;
    let tip = fallbackTip;
    if (propDetected && tipWeight > 0) {
      const lx = tipSumX / tipWeight;
      const ly = tipSumY / tipWeight;
      const dxCrop = (lx - 24) / 48 * (sw / video.videoWidth);
      const dyCrop = (ly - 24) / 48 * (sh / video.videoHeight);
      const extX = clamp(cxNorm + dxCrop * 1.45, 0.03, 0.97);
      const extY = clamp(cyNorm + dyCrop * 1.45, 0.08, 0.92);
      // Ensure wand tip stays at a natural stick length from the hand
      const d = Math.hypot(extX - hand.x, extY - hand.y);
      if (d >= 0.06 && d <= 0.26) tip = {x: extX, y: extY};
    }
    return {tip, propDetected, confidence: clamp(coherence, 0, 1)};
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
    castSince: -9,
    lowSince: -9,
    recoilUntil: 0,
    wandHand: {x: side === 0 ? 0.28 : 0.72, y: 0.52},
    wandTip: {x: side === 0 ? 0.39 : 0.61, y: 0.48},
    bodyPos: {x: startX, y: 0.50},
    activeSide: side === 0 ? 'right' : 'left',
    wandProp: false,
    wandPropUntil: -9,
    lastProbeAt: -9,
    prevTip: null,
    prevVel: {x: 0, y: 0},
    shakeSpeed: 0,
    demoShake: 0,
    hitFlash: 0,
    dmgPop: null,
    // CPU AI brain
    aiState: 'idle',
    aiSwitchAt: 1.2 + Math.random() * 0.9,
    aiPhase: Math.random() * tau
  };
}

function addExplosion(g, x, y, color, big = true) {
  const count = big ? 36 : 12;
  for (let i = 0; i < count; i++) {
    const a = (tau * i) / count + (Math.random() - 0.5) * 0.3;
    const sp = (big ? 0.24 : 0.12) + Math.random() * (big ? 0.42 : 0.20);
    const life = (big ? 0.55 : 0.32) + Math.random() * 0.28;
    g.sparks.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      color: i % 3 === 0 ? '#ffffff' : (i % 2 === 0 ? '#ffe96b' : color),
      size: big ? 4 + Math.random() * 5 : 2.5 + Math.random() * 3,
      life, maxLife: life
    });
  }
  if (big) {
    g.explosions.push({x, y, color, life: 0.55, maxLife: 0.55});
    g.flash = 0.72;
    g.screenShake = 0.35;
  }
}

function updateHumanCameraFighter(g, f, tracked, dt) {
  if (!tracked) {
    f.shakeSpeed *= Math.exp(-dt * 4);
    if (f.casting && g.elapsed - f.castSince > 0.6) f.casting = false;
    return;
  }
  const ls = tracked.leftShoulder, rs = tracked.rightShoulder;
  const lh = tracked.leftHip, rh = tracked.rightHip;
  const sMidY = ls?.score >= 0.35 && rs?.score >= 0.35 ? (ls.y + rs.y) * 0.5 : (tracked.center?.y ?? 0.46) - 0.12;
  const hMidY = lh?.score >= 0.35 && rh?.score >= 0.35 ? (lh.y + rh.y) * 0.5 : sMidY + 0.28;
  const torsoH = Math.max(0.10, hMidY - sMidY);
  if (tracked.center) {
    f.bodyPos.x += (tracked.center.x - f.bodyPos.x) * Math.min(1, dt * 8);
    f.bodyPos.y += (tracked.center.y - f.bodyPos.y) * Math.min(1, dt * 8);
  }

  // Pick whichever visible hand is raised higher / extended toward the opponent
  const hands = [];
  if (tracked.leftHand?.score >= 0.35) {
    hands.push({key: 'left', hand: tracked.leftHand, wrist: tracked.leftWrist, elbow: tracked.leftElbow});
  }
  if (tracked.rightHand?.score >= 0.35) {
    hands.push({key: 'right', hand: tracked.rightHand, wrist: tracked.rightWrist, elbow: tracked.rightElbow});
  }
  if (!hands.length) {
    f.shakeSpeed *= Math.exp(-dt * 4);
    return;
  }
  let chosen = hands[0];
  if (hands.length === 2) {
    const scoreHand = h => {
      const raised = (hMidY - h.hand.y) / torsoH;
      const reach = f.side === 0 ? h.hand.x - f.bodyPos.x : f.bodyPos.x - h.hand.x;
      const keepBonus = h.key === f.activeSide ? 0.18 : 0;
      return raised * 1.1 + reach * 1.4 + keepBonus;
    };
    chosen = scoreHand(hands[1]) > scoreHand(hands[0]) ? hands[1] : hands[0];
  }
  f.activeSide = chosen.key;

  const smooth = 1 - Math.exp(-dt * 20);
  f.wandHand.x += (chosen.hand.x - f.wandHand.x) * smooth;
  f.wandHand.y += (chosen.hand.y - f.wandHand.y) * smooth;

  // Probe camera frame at ~16Hz for held rod/stick/wand prop
  if (g.elapsed - f.lastProbeAt >= 0.062) {
    f.lastProbeAt = g.elapsed;
    const video = typeof document !== 'undefined' ? document.getElementById('camera') : null;
    const probe = detectWandProp(video, chosen.hand, chosen.wrist, chosen.elbow, f.side);
    if (probe.propDetected) {
      f.wandProp = true;
      f.wandPropUntil = g.elapsed + 0.55;
    } else if (g.elapsed > f.wandPropUntil) {
      f.wandProp = false;
    }
    f.targetTip = probe.tip;
  }
  if (f.targetTip) {
    f.wandTip.x += (f.targetTip.x - f.wandTip.x) * smooth;
    f.wandTip.y += (f.targetTip.y - f.wandTip.y) * smooth;
  }

  // Measure hand/wand swing & vibration speed (direction reversals count extra for shaking!)
  let instSpeed = 0;
  if (f.prevTip) {
    const dx = f.wandTip.x - f.prevTip.x;
    const dy = f.wandTip.y - f.prevTip.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.45) {
      const vx = dx / Math.max(0.016, dt);
      const vy = dy / Math.max(0.016, dt);
      const dot = vx * f.prevVel.x + vy * f.prevVel.y;
      const reversalBoost = (dot < -0.05 && dist > 0.008) ? 1.55 : 1.0;
      instSpeed = (dist / Math.max(0.016, dt)) * reversalBoost;
      f.prevVel = {x: vx, y: vy};
    }
  }
  f.prevTip = {x: f.wandTip.x, y: f.wandTip.y};
  f.shakeSpeed = f.shakeSpeed * Math.exp(-dt * 4.5) + instSpeed * (1 - Math.exp(-dt * 9));

  // Is hand+wand raised up (not lowered to side)?
  const handUp = chosen.hand.y < hMidY + torsoH * 0.14;
  const reachedOut = (f.side === 0 ? chosen.hand.x > f.bodyPos.x + 0.03 : chosen.hand.x < f.bodyPos.x - 0.03) ||
    chosen.hand.y < sMidY + torsoH * 0.45;
  const swung = instSpeed > 0.45;

  if (g.elapsed < f.recoilUntil) {
    f.casting = false;
    return;
  }

  if (!f.casting) {
    // Cast when player waves/swings the wand out (or holds wand raised forward)
    if (handUp && (swung || (reachedOut && f.wandProp))) {
      f.casting = true;
      f.castSince = g.elapsed;
      f.lowSince = -9;
      g.onSfx?.(f.side === 1 ? 'fire' : 'zap', f.side);
    }
  } else {
    // Keep spell continuously active as long as hand & wand stay raised!
    if (handUp) {
      f.lowSince = -9;
    } else {
      if (f.lowSince < 0) f.lowSince = g.elapsed;
      if (g.elapsed - f.lowSince > 0.35) {
        f.casting = false;
        f.lowSince = -9;
      }
    }
  }
}

function updateDemoHumanFighter(g, f, dt) {
  const t = g.elapsed;
  const baseX = f.side === 0 ? 0.22 : 0.78;
  f.bodyPos.x = baseX;
  f.bodyPos.y = 0.56;
  if (g.elapsed < f.recoilUntil) f.casting = false;
  f.demoShake *= Math.exp(-dt * 2.8);
  const shakeAmp = Math.min(0.045, f.demoShake * 0.012);
  const handX = f.casting ? (f.side === 0 ? 0.31 : 0.69) : (f.side === 0 ? 0.25 : 0.75);
  const handY = f.casting
    ? 0.49 + Math.sin(t * 28 + f.side) * shakeAmp
    : 0.65 + Math.sin(t * 3 + f.side) * 0.012;
  const smooth = 1 - Math.exp(-dt * 16);
  f.wandHand.x += (handX - f.wandHand.x) * smooth;
  f.wandHand.y += (handY - f.wandHand.y) * smooth;
  f.wandTip.x = f.wandHand.x + (f.side === 0 ? 0.11 : -0.11);
  f.wandTip.y = f.wandHand.y - (f.casting ? 0.04 : -0.05) + Math.cos(t * 32 + f.side) * shakeAmp * 1.4;
  f.wandProp = true;
  f.shakeSpeed = f.casting ? Math.max(0.65, f.demoShake) : 0;
}

function updateCpuFighter(g, cpu, opp, dt) {
  const prof = cpuProfiles[g.difficulty] || cpuProfiles.normal;
  const t = g.elapsed;
  cpu.bodyPos.x = 0.79;
  cpu.bodyPos.y = 0.54 + Math.sin(t * 2.4) * 0.015;
  cpu.wandProp = true;

  if (t < cpu.recoilUntil) {
    cpu.casting = false;
    cpu.shakeSpeed = 0;
  } else {
    // React to player's cast to trigger exciting beam clashes!
    if (!cpu.casting && opp.casting && t >= cpu.aiSwitchAt - 0.55) {
      if (Math.random() < prof.reactChance * dt * 4.5) {
        cpu.casting = true;
        cpu.castSince = t;
        cpu.aiSwitchAt = t + prof.castMin + Math.random() * (prof.castMax - prof.castMin);
        g.onSfx?.('fire', cpu.side);
      }
    }
    if (t >= cpu.aiSwitchAt) {
      cpu.casting = !cpu.casting;
      if (cpu.casting) {
        cpu.castSince = t;
        cpu.aiSwitchAt = t + prof.castMin + Math.random() * (prof.castMax - prof.castMin);
        g.onSfx?.('fire', cpu.side);
      } else {
        cpu.aiSwitchAt = t + prof.restMin + Math.random() * (prof.restMax - prof.restMin);
      }
    }
    if (cpu.casting) {
      // Dynamic shaking cadence during clash
      const wave = 0.5 + 0.5 * Math.sin(t * 3.8 + cpu.aiPhase);
      cpu.shakeSpeed = prof.shakeBase + wave * prof.shakeVar;
    } else {
      cpu.shakeSpeed *= Math.exp(-dt * 5);
    }
  }

  const vib = cpu.casting ? Math.min(0.042, cpu.shakeSpeed * 0.011) : 0.005;
  const targetHandX = cpu.casting ? 0.70 : 0.75;
  const targetHandY = cpu.casting ? 0.49 + Math.sin(t * 24) * vib : 0.64 + Math.sin(t * 2.5) * 0.012;
  const smooth = 1 - Math.exp(-dt * 14);
  cpu.wandHand.x += (targetHandX - cpu.wandHand.x) * smooth;
  cpu.wandHand.y += (targetHandY - cpu.wandHand.y) * smooth;
  cpu.wandTip.x = cpu.wandHand.x - 0.115;
  cpu.wandTip.y = cpu.wandHand.y - (cpu.casting ? 0.045 : -0.05) + Math.cos(t * 29) * vib * 1.4;
}

function applyDamage(g, victim, amount, isBurst, hitX, hitY) {
  victim.hp = Math.max(0, victim.hp - amount);
  victim.hitFlash = Math.min(1, victim.hitFlash + (isBurst ? 1 : 0.35));
  if (isBurst) {
    victim.dmgPop = {at: g.elapsed, text: `-${Math.round(amount)}!`, x: hitX, y: hitY};
  }
}

function drawLightningBolt(ctx, x1, y1, x2, y2, color, glowColor, width, jitter, seed, branches = 1) {
  const segs = 11;
  const dx = x2 - x1, dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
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

  // Secondary crackling electric tendrils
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
  const segs = Math.max(10, Math.min(26, Math.round(dist / 22)));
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

  // Outer crimson-orange roaring fire plume
  const outerPts = buildWave(width * 1.35, 11, 0, width * 0.55);
  strokePoly(outerPts, '#d92600', width * 3.8, 0.36);
  // Secondary swirling flame ribbon
  const flamePts = buildWave(width * 1.15, 14, 1.9, width * 0.35);
  strokePoly(flamePts, '#ff5e00', width * 2.55, 0.68);
  // Bright golden-amber inner flame
  const midPts = buildWave(width * 0.72, 16, 3.7, width * 0.15);
  strokePoly(midPts, '#ffaa1d', width * 1.55, 0.88);
  // Incandescent white-yellow flame core
  const corePts = buildWave(width * 0.38, 19, 5.1, 0);
  strokePoly(corePts, '#fff5b8', Math.max(2, width * 0.72), 0.96);

  // Licking flame tongues rising off the fire stream
  const tongues = Math.max(4, Math.min(10, Math.floor(dist / 42)));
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

function drawVirtualWizard(ctx, w, h, unit, f, theme, elapsed) {
  const bx = f.bodyPos.x * w;
  const by = f.bodyPos.y * h;
  const hx = f.wandHand.x * w;
  const hy = f.wandHand.y * h;
  const s = clamp(unit * 0.14, 46, 92);
  ctx.save();
  const flashTint = f.hitFlash > 0.15;
  // Soft magical aura behind wizard
  const aura = ctx.createRadialGradient(bx, by, s * 0.15, bx, by, s * 1.65);
  aura.addColorStop(0, (flashTint ? '#ffffff' : theme.main) + '55');
  aura.addColorStop(1, theme.main + '00');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(bx, by, s * 1.65, 0, tau);
  ctx.fill();

  // Flowing wizard cloak silhouette (Blue Storm Cloak vs Crimson Flame Cloak)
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

  // Wizard head & pointed magic hat
  ellipse(ctx, bx, by - s * 0.55, s * 0.28, s * 0.28, flashTint ? '#ffffff' : (f.side === 0 ? '#1c243b' : '#331510'), theme.main);
  // Glowing eyes facing opponent
  const eyeDir = f.side === 0 ? 1 : -1;
  ellipse(ctx, bx + eyeDir * s * 0.08, by - s * 0.57, s * 0.045, s * 0.045, theme.glow);
  ellipse(ctx, bx + eyeDir * s * 0.19, by - s * 0.57, s * 0.045, s * 0.045, theme.glow);
  // Pointed wizard hat
  ctx.fillStyle = f.side === 0 ? '#1d3661' : '#5e1c11';
  ctx.strokeStyle = theme.main;
  ctx.beginPath();
  ctx.moveTo(bx - s * 0.46, by - s * 0.72);
  ctx.lineTo(bx + s * 0.46, by - s * 0.72);
  ctx.lineTo(bx - eyeDir * s * 0.14, by - s * 1.42 + Math.sin(elapsed * 4) * 3);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Casting arm reaching out to wand hand
  ctx.strokeStyle = theme.main;
  ctx.lineWidth = Math.max(6, s * 0.14);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(bx + eyeDir * s * 0.22, by - s * 0.12);
  ctx.lineTo(hx, hy);
  ctx.stroke();
  ctx.restore();
}

function drawWand(ctx, w, h, unit, f, theme, elapsed) {
  const hx = f.wandHand.x * w, hy = f.wandHand.y * h;
  const tx = f.wandTip.x * w, ty = f.wandTip.y * h;
  ctx.save();
  ctx.lineCap = 'round';
  // Glowing magic wand shaft aligned with detected rod / hand
  ctx.strokeStyle = theme.main;
  ctx.globalAlpha = f.casting ? 0.58 : 0.32;
  ctx.lineWidth = Math.max(10, unit * 0.022);
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(tx, ty);
  ctx.stroke();

  ctx.globalAlpha = 0.95;
  ctx.strokeStyle = theme.wood;
  ctx.lineWidth = Math.max(5, unit * 0.010);
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(tx, ty);
  ctx.stroke();

  ctx.strokeStyle = '#fff5d6';
  ctx.lineWidth = Math.max(2, unit * 0.004);
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(tx, ty);
  ctx.stroke();

  // Glowing magic crystal / flame tip at wand end
  const tipR = clamp(unit * (f.casting ? 0.025 : 0.015), 7, 17) * (1 + Math.sin(elapsed * 18) * 0.14);
  const grad = ctx.createRadialGradient(tx, ty, 1, tx, ty, tipR * 2.3);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.38, theme.glow);
  grad.addColorStop(0.74, theme.main + '77');
  grad.addColorStop(1, theme.main + '00');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(tx, ty, tipR * 2.3, 0, tau);
  ctx.fill();

  if (theme.element === 'fire') {
    // Flickering fire teardrop dancing on the Fire Mage's wand tip
    const fh = tipR * (f.casting ? 2.6 : 1.8) * (1 + Math.sin(elapsed * 26) * 0.16);
    const sway = Math.sin(elapsed * 21) * tipR * 0.35;
    ctx.fillStyle = '#ff6a1a';
    ctx.beginPath();
    ctx.moveTo(tx - tipR * 0.72, ty + tipR * 0.15);
    ctx.quadraticCurveTo(tx - tipR * 0.7, ty - fh * 0.55, tx + sway, ty - fh);
    ctx.quadraticCurveTo(tx + tipR * 0.7, ty - fh * 0.55, tx + tipR * 0.72, ty + tipR * 0.15);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fff19c';
    ctx.beginPath();
    ctx.arc(tx, ty - tipR * 0.15, tipR * 0.45, 0, tau);
    ctx.fill();
  }

  // Hand anchor ring
  ctx.lineWidth = 2;
  ctx.strokeStyle = f.wandProp ? '#ffe96b' : theme.main;
  ctx.beginPath();
  ctx.arc(hx, hy, clamp(unit * 0.014, 6, 10), 0, tau);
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

  // Left Fighter HP bar (drains from outer-left inward toward center VS like Street Fighter!)
  const left = g.fighters[0];
  const right = g.fighters[1];
  const drawBar = (f, x, alignRight) => {
    const theme = fighterThemes[f.side];
    const hpFrac = clamp(f.hp / MAX_HP, 0, 1);
    const trailFrac = clamp(f.trailHp / MAX_HP, hpFrac, 1);
    ctx.save();
    // Skewed arcade bar frame
    ctx.lineWidth = 2.4;
    panel(ctx, x, barY, barW, barH, 6, 'rgba(18, 12, 32, 0.86)', f.hitFlash > 0.2 ? '#ffffff' : theme.bar);
    const inset = 3;
    const innerW = barW - inset * 2;
    const innerH = barH - inset * 2;
    // Delayed red damage trail
    if (trailFrac > hpFrac) {
      const tw = innerW * trailFrac;
      const tx = alignRight ? (x + inset + innerW - tw) : (x + inset);
      panel(ctx, tx, barY + inset, tw, innerH, 3, '#e53935');
    }
    // Live HP fill (bright yellow-green -> orange -> crimson when low)
    if (hpFrac > 0) {
      const hw = Math.max(4, innerW * hpFrac);
      const hx = alignRight ? (x + inset + innerW - hw) : (x + inset);
      const fill = hpFrac > 0.45 ? '#ffe44d' : hpFrac > 0.22 ? '#ff9f43' : '#ff4757';
      panel(ctx, hx, barY + inset, hw, innerH, 3, fill);
      // Glossy arcade top highlight
      ctx.globalAlpha = 0.35;
      panel(ctx, hx, barY + inset, hw, innerH * 0.42, 2, '#ffffff');
      ctx.globalAlpha = 1;
    }
    // Fighter name & HP readout beneath bar
    const labelY = barY + barH + fz * 0.95;
    ctx.font = `850 ${fz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur = 5;
    ctx.textAlign = alignRight ? 'right' : 'left';
    const castWord = theme.element === 'fire' ? '🔥 烈焰施法' : '⚡ 雷电施法';
    const readyWord = theme.element === 'fire' ? '🔥 魔杖就绪' : '⚡ 魔杖就绪';
    const statusTag = f.casting ? castWord : (f.wandProp ? readyWord : '挥杖施法');
    const nameText = alignRight
      ? `${statusTag} · ${f.name}`
      : `${f.name} · ${statusTag}`;
    ctx.fillText(nameText, alignRight ? x + barW : x, labelY, barW - 44);
    ctx.textAlign = alignRight ? 'left' : 'right';
    ctx.fillStyle = theme.glow;
    ctx.fillText(`${Math.ceil(f.hp)}`, alignRight ? x + 2 : x + barW - 2, labelY);
    ctx.restore();
  };

  drawBar(left, pad, true);          // Left bar fills towards center (drains from left edge)
  drawBar(right, centerX + barGap, false); // Right bar fills towards center (drains from right edge)

  // Center Street Fighter Timer + VS medallion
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
  const fz = clamp(unit * 0.036, 14, 22);
  const cx = w * 0.5;
  const cy = h - clamp(unit * 0.13, 56, 86);
  const barW = clamp(w * 0.44, 180, 340);
  const barH = 14;
  ctx.save();
  // Flashing tug-of-war prompt
  const banner = '⚡🔥 雷火交锋！快震动魔杖推过去！';
  ctx.font = `900 ${fz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
  const bw = Math.min(w - 24, ctx.measureText(banner).width + 28);
  panel(ctx, cx - bw * 0.5, cy - fz * 1.45, bw, fz * 1.45, fz * 0.7, 'rgba(26, 13, 46, 0.85)', '#ffe96b');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff59c';
  ctx.fillText(banner, cx, cy - fz * 0.72, bw - 16);

  // Clash orb balance meter (Lightning Cyan vs Fire Orange)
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
      clash: {active: false, pos: 0.5, lastZapAt: -9},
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

    // Smooth Street Fighter red trailing damage bar
    for (const f of g.fighters) {
      f.hitFlash = Math.max(0, f.hitFlash - step * 3.5);
      if (f.trailHp > f.hp) {
        f.trailHp = Math.max(f.hp, f.trailHp - step * 24);
      }
    }

    // Update particles & explosion rings even during KO freeze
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

    // Map tracked camera players left-to-right so screen left = Left Mage, screen right = Right Mage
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

    // Combat resolution: Simultaneous clash OR sustained direct lightning hit!
    if (left.casting && right.casting) {
      if (!g.clash.active) {
        g.clash.active = true;
        g.clash.pos = 0.5;
        g.onSfx?.('zap', 0);
        g.onSfx?.('fire', 1);
      }
      // Clash orb moves toward the slower-shaking player's wand!
      const diff = left.shakeSpeed - right.shakeSpeed;
      g.clash.pos = clamp(g.clash.pos + diff * CLASH_PUSH_RATE * step, 0, 1);

      // Periodic electric sparks & rising fire embers around the clash orb
      const orbX = lerp(left.wandTip.x, right.wandTip.x, g.clash.pos);
      const orbY = lerp(left.wandTip.y, right.wandTip.y, g.clash.pos);
      if (Math.random() < step * 32) {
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
      if (g.elapsed - g.clash.lastZapAt >= 0.24) {
        g.clash.lastZapAt = g.elapsed;
        g.onSfx?.(g.clash.pos >= 0.5 ? 'zap' : 'fire', g.clash.pos >= 0.5 ? 0 : 1);
      }

      // Explosion when clash orb reaches either player's wand!
      if (g.clash.pos <= 0.04) {
        addExplosion(g, left.wandTip.x, left.wandTip.y, fighterThemes[1].main, true);
        applyDamage(g, left, CLASH_EXPLOSION_DMG, true, left.wandTip.x, left.wandTip.y - 0.06);
        g.onSfx?.('boom', 1);
        g.clash.active = false;
        left.casting = false;
        right.casting = false;
        left.recoilUntil = g.elapsed + 0.9;
        right.recoilUntil = g.elapsed + 0.65;
      } else if (g.clash.pos >= 0.96) {
        addExplosion(g, right.wandTip.x, right.wandTip.y, fighterThemes[0].main, true);
        applyDamage(g, right, CLASH_EXPLOSION_DMG, true, right.wandTip.x, right.wandTip.y - 0.06);
        g.onSfx?.('boom', 0);
        g.clash.active = false;
        left.casting = false;
        right.casting = false;
        right.recoilUntil = g.elapsed + 0.9;
        left.recoilUntil = g.elapsed + 0.65;
      }
    } else {
      g.clash.active = false;
      // Direct sustained elemental hit: continuously drains opponent HP while wand stays raised!
      for (const [atk, def] of [[left, right], [right, left]]) {
        if (!atk.casting) continue;
        applyDamage(g, def, BEAM_DPS * step, false, def.bodyPos.x, def.bodyPos.y);
        if (Math.random() < step * 24) {
          addExplosion(g, def.bodyPos.x + (Math.random() - 0.5) * 0.06, def.bodyPos.y + (Math.random() - 0.5) * 0.08, fighterThemes[atk.side].main, false);
        }
        if (g.elapsed - g.lastBeamZap[atk.side] >= 0.28) {
          g.lastBeamZap[atk.side] = g.elapsed;
          g.onSfx?.(atk.side === 1 ? 'fire' : 'zap', atk.side);
        }
      }
    }

    // Check K.O. or time up
    if (left.hp <= 0 || right.hp <= 0 || g.elapsed >= ROUND_SECONDS) {
      left.casting = false;
      right.casting = false;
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

    // Subtle impact screen shake on clash explosion
    if (g.screenShake > 0.01) {
      const mag = g.screenShake * unit * 0.028;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    if (!cameraVisible) {
      // Magical Street Fighter arena backdrop: Storm Blue (left) vs Ember Crimson (right)
      const bg = ctx.createLinearGradient(0, 0, w, h * 0.4);
      bg.addColorStop(0, '#0d1a33');
      bg.addColorStop(0.5, '#241438');
      bg.addColorStop(1, '#3b120b');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      // Perspective arena floor grid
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
      // Dramatic energy edge vignette over camera during beam clash
      ctx.strokeStyle = `rgba(255, 210, 96, ${(0.35 + Math.sin(g.elapsed * 20) * 0.15).toFixed(3)})`;
      ctx.lineWidth = Math.max(5, unit * 0.018);
      ctx.strokeRect(0, 0, w, h);
    }

    const [left, right] = g.fighters;

    // Draw virtual wizard avatars when in CPU mode (right) or demo mode (both)
    if (!cameraVisible) drawVirtualWizard(ctx, w, h, unit, left, fighterThemes[0], g.elapsed);
    if (!cameraVisible || g.duelMode === 'cpu') drawVirtualWizard(ctx, w, h, unit, right, fighterThemes[1], g.elapsed);

    // Draw glowing magic wands on both players' hands
    drawWand(ctx, w, h, unit, left, fighterThemes[0], g.elapsed);
    drawWand(ctx, w, h, unit, right, fighterThemes[1], g.elapsed);

    // Draw active elemental beams (Left = Lightning ⚡, Right = Fire 🔥) & central clash orb!
    const lx = left.wandTip.x * w, ly = left.wandTip.y * h;
    const rx = right.wandTip.x * w, ry = right.wandTip.y * h;
    if (g.clash.active) {
      const orbX = lerp(lx, rx, g.clash.pos);
      const orbY = lerp(ly, ry, g.clash.pos);
      const jitter = clamp(unit * 0.036, 12, 26);
      // Left fires crackling Lightning, Right fires roaring Fire!
      drawLightningBolt(ctx, lx, ly, orbX, orbY, fighterThemes[0].main, fighterThemes[0].glow, clamp(unit * 0.012, 4, 8), jitter, g.elapsed, 2);
      drawFireBeam(ctx, rx, ry, orbX, orbY, clamp(unit * 0.016, 6, 11), g.elapsed + 3.1);

      // Dual-element Fire-vs-Lightning Clash Orb
      const danger = Math.max(0, 1 - Math.min(g.clash.pos, 1 - g.clash.pos) * 4);
      const orbR = clamp(unit * (0.068 + danger * 0.032), 26, 58) * (1 + Math.sin(g.elapsed * 32) * 0.12);
      const grad = ctx.createRadialGradient(orbX, orbY, orbR * 0.1, orbX, orbY, orbR * 2.2);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.28, '#fff294');
      grad.addColorStop(0.62, g.clash.pos >= 0.5 ? fighterThemes[0].main + 'cc' : fighterThemes[1].main + 'cc');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(orbX, orbY, orbR * 2.2, 0, tau);
      ctx.fill();
      // Left cyan storm crescent + Right blazing fire crescent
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
      // Crackling lightning arcs on left half + swirling fire tongues on right half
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
      if (left.casting) {
        const tx = right.bodyPos.x * w, ty = right.bodyPos.y * h;
        drawLightningBolt(ctx, lx, ly, tx, ty, fighterThemes[0].main, fighterThemes[0].glow, clamp(unit * 0.011, 4, 7), jitter, g.elapsed, 2);
        // Electric shock impact on target
        ellipse(ctx, tx, ty, unit * 0.045, unit * 0.045, 'rgba(158, 245, 255, 0.58)');
      }
      if (right.casting) {
        const tx = left.bodyPos.x * w, ty = left.bodyPos.y * h;
        drawFireBeam(ctx, rx, ry, tx, ty, clamp(unit * 0.015, 6, 10), g.elapsed + 2.4);
        // Blazing fire impact glow on target
        const impact = ctx.createRadialGradient(tx, ty, 2, tx, ty, unit * 0.085);
        impact.addColorStop(0, '#fff4b3dd');
        impact.addColorStop(0.45, '#ff731abb');
        impact.addColorStop(1, 'rgba(255, 60, 0, 0)');
        ctx.fillStyle = impact;
        ctx.beginPath();
        ctx.arc(tx, ty, unit * 0.085, 0, tau);
        ctx.fill();
      }
    }

    // Explosion shockwaves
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

    // Electric sparks
    for (const sp of g.sparks) {
      ctx.save();
      ctx.globalAlpha = clamp(sp.life / sp.maxLife, 0, 1);
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x * w, sp.y * h, sp.size, 0, tau);
      ctx.fill();
      ctx.restore();
    }

    // Floating damage popups on explosion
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

    // Explosion screen flash
    if (g.flash > 0.02) {
      ctx.fillStyle = `rgba(255, 250, 220, ${(g.flash * 0.35).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // Street Fighter HUD + Clash Tug-of-War meter
    drawStreetFighterHud(ctx, w, h, unit, g);
    drawClashIndicator(ctx, w, h, unit, g);

    // K.O. arcade stamp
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
      f.casting = false;
      f.demoShake = 0;
      return;
    }
    if (g.elapsed < f.recoilUntil) return;
    if (!f.casting) {
      f.casting = true;
      f.castSince = g.elapsed;
      g.onSfx?.(f.side === 1 ? 'fire' : 'zap', f.side);
    }
    f.demoShake = Math.min(4.8, f.demoShake + 1.35);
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
