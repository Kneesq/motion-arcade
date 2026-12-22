// Christmas Festive Overlay: delicate fine falling snow (细雪) + live Santa Hats on every player's head!
// Zero GPU-stalling blur calls; works smoothly across Lobby, Camera Calibration, and all 10 games.

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const tau = Math.PI * 2;

const hatTrackCache = new Map();

export function clearSantaHatTracks() {
  hatTrackCache.clear();
}

// Compute pixel-space crown anchor, width, and natural head tilt for a tracked player inside `rect` ({x, y, w, h}).
export function computePlayerHatTransform(player, rect) {
  if (!player || !rect || rect.w <= 0 || rect.h <= 0) return null;
  const nose = player.nose;
  if (!nose || !Number.isFinite(nose.x) || !Number.isFinite(nose.y)) return null;
  if (nose.score != null && nose.score < 0.30) return null;

  const ls = player.leftShoulder && (player.leftShoulder.score == null || player.leftShoulder.score >= 0.30)
    ? player.leftShoulder : null;
  const rs = player.rightShoulder && (player.rightShoulder.score == null || player.rightShoulder.score >= 0.30)
    ? player.rightShoulder : null;

  const noseX = rect.x + nose.x * rect.w;
  const noseY = rect.y + nose.y * rect.h;

  let shoulderPx = 0;
  let neckPx = 0;
  let tilt = 0;

  if (ls && rs) {
    const lsx = rect.x + ls.x * rect.w, lsy = rect.y + ls.y * rect.h;
    const rsx = rect.x + rs.x * rect.w, rsy = rect.y + rs.y * rect.h;
    shoulderPx = Math.hypot(rsx - lsx, rsy - lsy);
    const shMidY = (lsy + rsy) * 0.5;
    neckPx = Math.max(shoulderPx * 0.34, shMidY - noseY);
    // Keep left-to-right orientation consistent regardless of mirror flip
    const dx = Math.abs(rsx - lsx);
    const dy = (rsx >= lsx ? (rsy - lsy) : (lsy - rsy));
    tilt = clamp(Math.atan2(dy, Math.max(12, dx)) * 0.72, -0.34, 0.34);
  } else {
    const fallbackH = Math.max(0.14, player.height || 0.24) * rect.h;
    const fallbackW = Math.max(0.08, player.width || (player.height || 0.24) * 0.54) * rect.w;
    shoulderPx = fallbackW;
    neckPx = fallbackH * 0.36;
  }

  // Hat width scales cleanly with head/shoulder size; crown sits right above the forehead/hairline
  const refSpan = Math.max(shoulderPx * 0.76, neckPx * 1.18);
  const hatW = clamp(refSpan, 34, Math.min(rect.w, rect.h) * 0.42);
  const crownOffset = Math.max(hatW * 0.36, neckPx * 0.42);
  const cx = noseX + Math.sin(tilt) * crownOffset * 0.45;
  const crownY = noseY - crownOffset;
  return {cx, crownY, hatW, tilt};
}

// Draw a crisp, plush vector Santa Hat centered on the player's forehead crown (cx, crownY).
export function drawSantaHat(ctx, cx, crownY, hatW, tilt = 0, time = 0, phase = 0) {
  if (!Number.isFinite(cx) || !Number.isFinite(crownY) || !Number.isFinite(hatW) || hatW < 10) return;
  const hw = hatW * 0.5;
  const h = hatW * 0.86;
  const sway = Math.sin(time * 2.8 + phase) * hatW * 0.045;
  const droopX = hw * 0.96 + sway;
  const droopY = -h * 0.24 + Math.cos(time * 2.4 + phase) * hatW * 0.025;

  ctx.save();
  ctx.translate(cx, crownY);
  ctx.rotate(tilt);

  // Subtle forehead rim shade under the white fur trim
  ctx.fillStyle = 'rgba(20, 24, 36, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, hatW * 0.06, hw * 0.96, hatW * 0.095, 0, 0, tau);
  ctx.fill();

  // Main curved red conical hat body
  const redGrad = ctx.createLinearGradient(-hw * 0.6, -h, hw * 0.8, 0);
  redGrad.addColorStop(0, '#ff3b47');
  redGrad.addColorStop(0.52, '#d91627');
  redGrad.addColorStop(1, '#990c1a');

  ctx.fillStyle = redGrad;
  ctx.strokeStyle = '#780814';
  ctx.lineWidth = Math.max(1.4, hatW * 0.024);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-hw * 0.88, -hatW * 0.02);
  ctx.bezierCurveTo(-hw * 0.72, -h * 0.82, -hw * 0.05, -h * 1.12, hw * 0.42, -h * 0.80);
  ctx.bezierCurveTo(hw * 0.78, -h * 0.55, droopX + hw * 0.08, droopY - h * 0.20, droopX, droopY);
  ctx.bezierCurveTo(hw * 0.68, droopY + h * 0.14, hw * 0.55, -h * 0.26, hw * 0.86, -hatW * 0.02);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Soft velvet highlight sheen on the upper-left curve
  ctx.fillStyle = 'rgba(255, 205, 210, 0.30)';
  ctx.beginPath();
  ctx.moveTo(-hw * 0.58, -hatW * 0.10);
  ctx.bezierCurveTo(-hw * 0.46, -h * 0.66, -hw * 0.04, -h * 0.88, hw * 0.26, -h * 0.66);
  ctx.bezierCurveTo(-hw * 0.02, -h * 0.68, -hw * 0.28, -h * 0.46, -hw * 0.34, -hatW * 0.10);
  ctx.closePath();
  ctx.fill();

  // Subtle folded crease shadow near the drooping tail
  ctx.fillStyle = 'rgba(92, 4, 14, 0.26)';
  ctx.beginPath();
  ctx.moveTo(hw * 0.36, -h * 0.52);
  ctx.quadraticCurveTo(hw * 0.60, -h * 0.36, hw * 0.56, -hatW * 0.08);
  ctx.quadraticCurveTo(hw * 0.44, -h * 0.28, hw * 0.36, -h * 0.52);
  ctx.fill();

  // Fluffy dangling white pom-pom ball at the drooping tip
  const pomR = Math.max(4.5, hatW * 0.145);
  ctx.fillStyle = '#dde5f0';
  ctx.beginPath();
  ctx.arc(droopX + pomR * 0.12, droopY + pomR * 0.18, pomR * 0.96, 0, tau);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#c8d4e3';
  ctx.lineWidth = Math.max(1.1, hatW * 0.018);
  ctx.beginPath();
  ctx.arc(droopX, droopY + pomR * 0.05, pomR, 0, tau);
  ctx.fill();
  ctx.stroke();

  // Extra fluffy pom-pom highlight puff
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(droopX - pomR * 0.24, droopY - pomR * 0.20, pomR * 0.48, 0, tau);
  ctx.fill();

  // Plush scalloped white fur brim band across the forehead
  const brimH = Math.max(7, hatW * 0.21);
  const brimY = 0;
  // Soft underside rim contour
  ctx.fillStyle = '#d3dce8';
  ctx.beginPath();
  ctx.roundRect(-hw * 1.02, brimY - brimH * 0.42 + 2.2, hatW * 1.02, brimH, brimH * 0.5);
  ctx.fill();

  // Core plush band
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#c7d3e2';
  ctx.lineWidth = Math.max(1.2, hatW * 0.018);
  ctx.beginPath();
  ctx.roundRect(-hw * 1.02, brimY - brimH * 0.52, hatW * 1.02, brimH, brimH * 0.5);
  ctx.fill();
  ctx.stroke();

  // Overlapping fluffy fur tufts along the brim for cozy softness
  const puffs = 5;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < puffs; i++) {
    const t = puffs === 1 ? 0 : (i / (puffs - 1)) * 2 - 1;
    const px = t * hw * 0.82;
    const pr = brimH * (0.52 + (i % 2 === 0 ? 0.08 : 0.02));
    ctx.beginPath();
    ctx.arc(px, brimY - brimH * 0.04, pr, 0, tau);
    ctx.fill();
  }

  ctx.restore();
}

// Draw smoothly tracked Santa Hats on EVERY detected player's head inside `rect` ({x, y, w, h}).
export function drawPlayerSantaHats(ctx, players, rect, time = 0, {smooth = true} = {}) {
  if (!ctx || !Array.isArray(players) || !players.length || !rect) return;
  const seen = new Set();
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    const target = computePlayerHatTransform(p, rect);
    if (!target) continue;
    const key = p.id ?? i;
    seen.add(key);

    let cur = target;
    if (smooth) {
      const prev = hatTrackCache.get(key);
      if (prev && Math.hypot(target.cx - prev.cx, target.crownY - prev.crownY) < Math.max(rect.w, rect.h) * 0.28) {
        const a = 0.42;
        cur = {
          cx: prev.cx + (target.cx - prev.cx) * a,
          crownY: prev.crownY + (target.crownY - prev.crownY) * a,
          hatW: prev.hatW + (target.hatW - prev.hatW) * 0.30,
          tilt: prev.tilt + (target.tilt - prev.tilt) * 0.32
        };
      }
      hatTrackCache.set(key, cur);
    }

    drawSantaHat(ctx, cur.cx, cur.crownY, cur.hatW, cur.tilt, time, key * 1.37);
  }
  if (smooth) {
    for (const k of hatTrackCache.keys()) {
      if (!seen.has(k)) hatTrackCache.delete(k);
    }
  }
}

// Delicate fine falling snow system (细雪: tiny 0.8–2.1px flakes drifting softly)
class FineSnowField {
  constructor(count = 64) {
    this.count = count;
    this.flakes = [];
    this.time = 0;
  }

  ensureInit() {
    if (this.flakes.length === this.count) return;
    this.flakes = [];
    for (let i = 0; i < this.count; i++) {
      this.flakes.push(this.spawn(true));
    }
  }

  spawn(randomY = false) {
    const depth = Math.random(); // 0 = distant micro-flake, 1 = closer fine flake
    return {
      x: Math.random(),
      y: randomY ? Math.random() : -0.02 - Math.random() * 0.06,
      r: 0.78 + depth * 1.32,               // ultra-fine 0.78px .. 2.10px!
      vy: 0.026 + depth * 0.056,            // gentle slow drift
      vx: -0.006 + Math.random() * 0.018,   // soft winter breeze
      swayAmp: 0.004 + Math.random() * 0.009,
      swayFreq: 0.7 + Math.random() * 1.3,
      phase: Math.random() * tau,
      alpha: 0.34 + depth * 0.48,
      sparkle: depth > 0.74
    };
  }

  stepAndDraw(ctx, w, h, dt = 0.016) {
    if (!ctx || w <= 0 || h <= 0) return;
    this.ensureInit();
    const step = clamp(Number.isFinite(dt) ? dt : 0.016, 0, 0.05);
    this.time += step;

    ctx.save();
    for (let i = 0; i < this.flakes.length; i++) {
      const f = this.flakes[i];
      f.y += f.vy * step;
      f.x += (f.vx + Math.sin(this.time * f.swayFreq + f.phase) * f.swayAmp) * step;
      if (f.y > 1.03) {
        this.flakes[i] = this.spawn(false);
        continue;
      }
      if (f.x < -0.02) f.x += 1.04;
      else if (f.x > 1.02) f.x -= 1.04;

      const px = f.x * w;
      const py = f.y * h;
      const twinkle = f.sparkle ? (0.78 + 0.22 * Math.sin(this.time * 4.5 + f.phase)) : 1;
      ctx.globalAlpha = f.alpha * twinkle;
      ctx.fillStyle = f.sparkle ? '#f2f9ff' : '#ffffff';
      ctx.beginPath();
      ctx.arc(px, py, f.r, 0, tau);
      ctx.fill();

      // Tiny crisp 4-point ice glint on a few foreground flakes (still ultra-fine!)
      if (f.sparkle && f.r >= 1.75) {
        const arm = f.r * 1.65;
        ctx.strokeStyle = 'rgba(235, 248, 255, 0.55)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(px - arm, py); ctx.lineTo(px + arm, py);
        ctx.moveTo(px, py - arm); ctx.lineTo(px, py + arm);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

const stageSnow = new FineSnowField(62);

export function drawFestiveSnow(ctx, w, h, dt = 0.016) {
  stageSnow.stepAndDraw(ctx, w, h, dt);
}

// Ambient fine snow overlay for the main Lobby (automatically pauses during gameplay to save CPU)
export function mountLobbySnow(hostEl = document.body) {
  if (typeof document === 'undefined' || !hostEl) {
    return {setActive() {}, destroy() {}};
  }
  const canvas = document.createElement('canvas');
  canvas.className = 'festive-snow-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  hostEl.append(canvas);
  const ctx = canvas.getContext('2d');
  const field = new FineSnowField(58);
  let active = true;
  let rafId = 0;
  let lastTs = 0;

  function loop(ts) {
    if (!active) { rafId = 0; return; }
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    field.stepAndDraw(ctx, w, h, dt);
    rafId = requestAnimationFrame(loop);
  }

  rafId = requestAnimationFrame(loop);

  return {
    setActive(flag) {
      const next = Boolean(flag);
      if (next === active) return;
      active = next;
      canvas.hidden = !active;
      if (active && !rafId) {
        lastTs = 0;
        rafId = requestAnimationFrame(loop);
      } else if (!active && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    destroy() {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      canvas.remove();
    }
  };
}
