import {panel, ellipse} from './canvas-shapes.js';

// Magic Adventure (魔法冒险): wave a magic wand / stick prop (or hand) to trace
// randomized glowing magic rune patterns (square, triangle, circle, star, heart, etc.).
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const tau = Math.PI * 2;
const ROUND_SECONDS = 75;
const COMPLETE_RATIO = 0.80;
const wandColors = ['#74e4ff', '#ff92c8', '#d5f75a', '#ffd26a'];

const encounters = [
  {icon: '🔮', title: '解封水晶之门'},
  {icon: '💎', title: '开启魔法宝箱'},
  {icon: '👻', title: '驱散调皮影怪'},
  {icon: '🐉', title: '唤醒星辰幼龙'},
  {icon: '🏰', title: '点亮浮空城堡'},
  {icon: '🌈', title: '召唤彩虹传送门'},
  {icon: '🛡️', title: '凝聚星光护盾'},
  {icon: '👑', title: '收集星辉皇冠'}
];

// Resample a list of 2D polyline vertices (in unit coordinates [-1, 1]) into N evenly spaced checkpoints.
function resamplePolyline(verts, count) {
  const segLens = [];
  let total = 0;
  for (let i = 1; i < verts.length; i++) {
    const d = Math.hypot(verts[i][0] - verts[i - 1][0], verts[i][1] - verts[i - 1][1]);
    segLens.push(d);
    total += d;
  }
  if (total < 1e-6) return verts.map(([x, y]) => ({x, y}));
  const pts = [];
  for (let k = 0; k < count; k++) {
    const target = (total * k) / Math.max(1, count - 1);
    let acc = 0;
    let placed = false;
    for (let i = 0; i < segLens.length; i++) {
      if (acc + segLens[i] >= target || i === segLens.length - 1) {
        const t = segLens[i] > 1e-6 ? clamp((target - acc) / segLens[i], 0, 1) : 0;
        const a = verts[i], b = verts[i + 1];
        pts.push({x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t});
        placed = true;
        break;
      }
      acc += segLens[i];
    }
    if (!placed) {
      const last = verts[verts.length - 1];
      pts.push({x: last[0], y: last[1]});
    }
  }
  return pts;
}

function makeCircleVerts(steps = 40) {
  const v = [];
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (tau * i) / steps;
    v.push([Math.cos(a) * 0.92, Math.sin(a) * 0.92]);
  }
  return v;
}

function makePolygonVerts(sides, startAngle = -Math.PI / 2, radius = 0.95) {
  const v = [];
  for (let i = 0; i <= sides; i++) {
    const a = startAngle + (tau * (i % sides)) / sides;
    v.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return v;
}

function makeStarVerts() {
  // Classic 1-stroke 5-point magic star (order: 0 -> 2 -> 4 -> 1 -> 3 -> 0)
  const corners = [];
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (tau * i) / 5;
    corners.push([Math.cos(a) * 0.98, Math.sin(a) * 0.98]);
  }
  return [corners[0], corners[2], corners[4], corners[1], corners[3], corners[0]];
}

function makeHeartVerts(steps = 44) {
  const v = [];
  for (let i = 0; i <= steps; i++) {
    const t = (tau * i) / steps;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    v.push([x / 17.5, (y - 1.5) / 16.5]);
  }
  return v;
}

const patternCatalog = [
  {id: 'circle', name: '圆形', closed: true, color: '#74e4ff', verts: makeCircleVerts(), dots: 28},
  {id: 'square', name: '正方形', closed: true, color: '#ffe45e', verts: [[-0.82, -0.82], [0.82, -0.82], [0.82, 0.82], [-0.82, 0.82], [-0.82, -0.82]], dots: 28},
  {id: 'triangle', name: '三角形', closed: true, color: '#a8ff60', verts: [[0, -0.92], [0.92, 0.78], [-0.92, 0.78], [0, -0.92]], dots: 24},
  {id: 'diamond', name: '菱形', closed: true, color: '#c78dff', verts: [[0, -0.95], [0.84, 0], [0, 0.95], [-0.84, 0], [0, -0.95]], dots: 24},
  {id: 'star', name: '五角星', closed: true, color: '#ffd84d', verts: makeStarVerts(), dots: 32},
  {id: 'heart', name: '爱心', closed: true, color: '#ff7db8', verts: makeHeartVerts(), dots: 28},
  {id: 'lightning', name: '闪电', closed: false, color: '#5ef2ff', verts: [[0.32, -0.95], [-0.48, -0.02], [0.22, -0.02], [-0.36, 0.95]], dots: 22},
  {id: 'hexagon', name: '六边形', closed: true, color: '#7bffc4', verts: makePolygonVerts(6, -Math.PI / 2, 0.92), dots: 28},
  {id: 'hourglass', name: '沙漏', closed: true, color: '#ffae5c', verts: [[-0.78, -0.85], [0.78, -0.85], [-0.78, 0.85], [0.78, 0.85], [-0.78, -0.85]], dots: 28},
  {id: 'house', name: '魔法屋', closed: true, color: '#ff96d5', verts: [[0, -0.95], [0.84, -0.22], [0.64, 0.86], [-0.64, 0.86], [-0.84, -0.22], [0, -0.95]], dots: 28}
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

// Lightweight 48x48 Sobel structure-tensor wand/stick prop detector around the player's hand
// with smooth forearm-extrapolation fallback when playing bare-handed.
function detectWandTip(video, hand, wrist, elbow) {
  const dirX = wrist?.score >= 0.35
    ? hand.x - wrist.x
    : (elbow?.score >= 0.35 ? hand.x - elbow.x : 0);
  const dirY = wrist?.score >= 0.35
    ? hand.y - wrist.y
    : (elbow?.score >= 0.35 ? hand.y - elbow.y : -0.10);
  const len = Math.hypot(dirX, dirY) || 1;
  const ux = dirX / len, uy = dirY / len;
  const fallbackTip = {
    x: clamp(hand.x + ux * 0.11, 0.03, 0.97),
    y: clamp(hand.y + uy * 0.11, 0.06, 0.94)
  };
  if (!video || !video.videoWidth || !video.videoHeight || video.readyState < 2) {
    return {tip: fallbackTip, propDetected: false};
  }
  const pctx = ensureProbeCanvas();
  if (!pctx) return {tip: fallbackTip, propDetected: false};

  const mirrored = (video.style.transform || '').includes('-1');
  const cxNorm = clamp(hand.x + ux * 0.055, 0.06, 0.94);
  const cyNorm = clamp(hand.y + uy * 0.055, 0.06, 0.94);
  const srcCx = (mirrored ? 1 - cxNorm : cxNorm) * video.videoWidth;
  const srcCy = cyNorm * video.videoHeight;
  const cropPx = Math.max(48, Math.round(Math.min(video.videoWidth, video.videoHeight) * 0.22));
  const sx = clamp(Math.round(srcCx - cropPx * 0.5), 0, Math.max(0, video.videoWidth - cropPx));
  const sy = clamp(Math.round(srcCy - cropPx * 0.5), 0, Math.max(0, video.videoHeight - cropPx));
  const sw = Math.min(cropPx, video.videoWidth - sx);
  const sh = Math.min(cropPx, video.videoHeight - sy);
  if (sw < 16 || sh < 16) return {tip: fallbackTip, propDetected: false};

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
    let jxx = 0, jyy = 0, jxy = 0, strongEdges = 0;
    let tipWeight = 0, tipSumX = 0, tipSumY = 0;
    const handLocalX = 24 - ux * 11;
    const handLocalY = 24 - uy * 11;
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
        const rx = x - handLocalX, ry = y - handLocalY;
        const proj = rx * ux + ry * uy;
        const perp = Math.abs(rx * -uy + ry * ux);
        if (proj > 5 && perp < 11) {
          const w = mag * (proj / 24);
          tipWeight += w;
          tipSumX += x * w;
          tipSumY += y * w;
        }
      }
    }
    const trace = jxx + jyy;
    if (strongEdges < 32 || trace < 1) return {tip: fallbackTip, propDetected: false};
    const diff = jxx - jyy;
    const coherence = Math.sqrt(diff * diff + 4 * jxy * jxy) / trace;
    const propDetected = coherence > 0.30 && tipWeight > 2800;
    if (!propDetected) return {tip: fallbackTip, propDetected: false};

    const localTipX = tipSumX / tipWeight;
    const localTipY = tipSumY / tipWeight;
    const dxNorm = ((localTipX - 24) / 48) * (sw / video.videoWidth);
    const dyNorm = ((localTipY - 24) / 48) * (sh / video.videoHeight);
    return {
      tip: {
        x: clamp(cxNorm + dxNorm * 1.15, 0.03, 0.97),
        y: clamp(cyNorm + dyNorm * 1.15, 0.06, 0.94)
      },
      propDetected: true
    };
  } catch {
    return {tip: fallbackTip, propDetected: false};
  }
}

function nextShuffledPattern(g) {
  if (!g.bag.length) {
    g.bag = patternCatalog.map((_, i) => i);
    for (let i = g.bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [g.bag[i], g.bag[j]] = [g.bag[j], g.bag[i]];
    }
    // Avoid immediate repeat across bag boundary
    if (g.pattern && patternCatalog[g.bag[g.bag.length - 1]].id === g.pattern.id && g.bag.length > 1) {
      [g.bag[0], g.bag[g.bag.length - 1]] = [g.bag[g.bag.length - 1], g.bag[0]];
    }
  }
  const tpl = patternCatalog[g.bag.pop()];
  const checkpoints = resamplePolyline(tpl.verts, tpl.dots).map(p => ({x: p.x, y: p.y, hit: false, hitAt: -9}));
  const enc = encounters[g.cleared % encounters.length];
  g.pattern = {
    ...tpl,
    checkpoints,
    encounter: enc,
    startedAt: g.elapsed,
    solved: false,
    solvedAt: -9,
    guidePhase: 0
  };
  // Clear old trails slightly on new rune
  for (const w of g.wands) w.trail = [];
}

function makeWandState(id) {
  return {
    id,
    active: false,
    propDetected: false,
    propUntil: -9,
    lastProbeAt: -9,
    hand: {x: 0.5, y: 0.72},
    tip: {x: 0.5, y: 0.58},
    prevTip: null,
    targetTip: null,
    activeSide: 'right',
    trail: [],
    color: wandColors[id % wandColors.length]
  };
}

function spawnSparkles(g, x, y, color, count = 8, speed = 0.22) {
  for (let i = 0; i < count; i++) {
    const a = (tau * i) / count + (Math.random() - 0.5) * 0.45;
    const v = speed * (0.45 + Math.random() * 0.85);
    const life = 0.38 + Math.random() * 0.35;
    g.particles.push({
      x, y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - 0.04,
      size: 3 + Math.random() * 4.5,
      rot: Math.random() * tau,
      vrot: (Math.random() - 0.5) * 8,
      color: i % 3 === 0 ? '#ffffff' : (i % 2 === 0 ? '#ffe970' : color),
      life, maxLife: life
    });
  }
  if (g.particles.length > 220) g.particles.splice(0, g.particles.length - 220);
}

// Convert pattern unit coord [-1, 1] into pixel space centered on stage
function patternLayout(w, h) {
  const unit = Math.min(w, h);
  return {
    cx: w * 0.5,
    cy: h * 0.51,
    radius: clamp(unit * 0.265, 76, 210),
    unit
  };
}

// Minimum distance from point (px, py) to segment (ax, ay)-(bx, by)
function distPointToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function traceCheckpoints(g, wand, w, h) {
  const pat = g.pattern;
  if (!pat || pat.solved || !w || !h) return;
  const {cx, cy, radius, unit} = patternLayout(w, h);
  const ax = (wand.prevTip?.x ?? wand.tip.x) * w;
  const ay = (wand.prevTip?.y ?? wand.tip.y) * h;
  const bx = wand.tip.x * w;
  const by = wand.tip.y * h;
  const hitR = clamp(unit * 0.088, 30, 62);

  let newlyLit = 0;
  for (const cp of pat.checkpoints) {
    if (cp.hit) continue;
    const px = cx + cp.x * radius;
    const py = cy + cp.y * radius;
    if (distPointToSeg(px, py, ax, ay, bx, by) <= hitR) {
      cp.hit = true;
      cp.hitAt = g.elapsed;
      newlyLit++;
      spawnSparkles(g, px / w, py / h, pat.color, 6, 0.16);
    }
  }
  if (newlyLit > 0) {
    g.scores[wand.id] = (g.scores[wand.id] || 0) + newlyLit * 3;
    if (g.elapsed - g.lastTickSfx > 0.11) {
      g.lastTickSfx = g.elapsed;
      g.onSfx?.('coin', wand.id);
    }
    const litCount = pat.checkpoints.filter(c => c.hit).length;
    if (litCount / pat.checkpoints.length >= COMPLETE_RATIO) {
      // Complete! Light all remaining checkpoints for full golden flash!
      for (const cp of pat.checkpoints) {
        if (!cp.hit) { cp.hit = true; cp.hitAt = g.elapsed; }
      }
      pat.solved = true;
      pat.solvedAt = g.elapsed;
      g.cleared++;
      g.combo++;
      g.shapesDrawn.push(pat.name);
      const bonus = 100 + Math.min(100, (g.combo - 1) * 20);
      g.scores[wand.id] = (g.scores[wand.id] || 0) + bonus;
      g.banner = {
        text: `✨ ${pat.name} 施法成功！+${bonus}`,
        sub: `${pat.encounter.icon} ${pat.encounter.title} 完成！`,
        at: g.elapsed,
        color: pat.color
      };
      g.rings.push({x: cx / w, y: cy / h, color: pat.color, life: 0.72, maxLife: 0.72});
      spawnSparkles(g, cx / w, cy / h, pat.color, 36, 0.36);
      g.onSfx?.('star', wand.id);
    }
  }
}

function drawMiniStar(ctx, x, y, r, rot, color, points = 4) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? r : r * 0.38;
    const a = rot + (Math.PI * i) / points - Math.PI / 2;
    const px = x + Math.cos(a) * rad;
    const py = y + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawWandVisual(ctx, w, h, unit, wand, elapsed) {
  if (!wand.active) return;
  const hx = wand.hand.x * w, hy = wand.hand.y * h;
  const tx = wand.tip.x * w, ty = wand.tip.y * h;

  // Shimmering magic ink ribbon trail
  if (wand.trail.length >= 2) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < wand.trail.length; i++) {
      const a = wand.trail[i - 1], b = wand.trail[i];
      const f = i / wand.trail.length;
      const sq = f * f;
      ctx.strokeStyle = wand.color;
      ctx.globalAlpha = sq * 0.34;
      ctx.lineWidth = Math.max(4, unit * 0.024 * f);
      ctx.beginPath(); ctx.moveTo(a.x * w, a.y * h); ctx.lineTo(b.x * w, b.y * h); ctx.stroke();

      ctx.strokeStyle = '#ffef99';
      ctx.globalAlpha = sq * 0.75;
      ctx.lineWidth = Math.max(2, unit * 0.011 * f);
      ctx.beginPath(); ctx.moveTo(a.x * w, a.y * h); ctx.lineTo(b.x * w, b.y * h); ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = sq * 0.94;
      ctx.lineWidth = Math.max(1.2, unit * 0.005 * f);
      ctx.beginPath(); ctx.moveTo(a.x * w, a.y * h); ctx.lineTo(b.x * w, b.y * h); ctx.stroke();
    }
    ctx.restore();
  }

  // Wand wooden shaft + glowing crystal tip star
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#6c3f22';
  ctx.lineWidth = Math.max(6, unit * 0.012);
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();

  ctx.strokeStyle = '#f2c17e';
  ctx.lineWidth = Math.max(2.5, unit * 0.0045);
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();

  const tipR = clamp(unit * 0.022, 8, 16) * (1 + Math.sin(elapsed * 14) * 0.14);
  const grad = ctx.createRadialGradient(tx, ty, 1, tx, ty, tipR * 2.2);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.45, '#fff099cc');
  grad.addColorStop(0.78, wand.color + '66');
  grad.addColorStop(1, wand.color + '00');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(tx, ty, tipR * 2.2, 0, tau); ctx.fill();
  drawMiniStar(ctx, tx, ty, tipR * 1.15, elapsed * 3.5, '#ffffff', 4);
  ctx.restore();
}

export const adventureGame = {
  start(options = {}) {
    const count = clamp(Number(options.players) || 1, 1, 4);
    game = {
      playersCount: count,
      elapsed: 0,
      finished: false,
      cleared: 0,
      combo: 0,
      shapesDrawn: [],
      bag: [],
      pattern: null,
      scores: Array(count).fill(0),
      wands: Array.from({length: count}, (_, i) => makeWandState(i)),
      particles: [],
      rings: [],
      banner: null,
      lastTickSfx: -9,
      lastW: 800,
      lastH: 600,
      onSfx: options.onSfx,
      onFinish: options.onFinish
    };
    nextShuffledPattern(game);
  },

  update({w, h, dt, players = [], cameraVisible = false}) {
    const g = game;
    if (!g || g.finished) return;
    if (w && h) { g.lastW = w; g.lastH = h; }
    const step = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    g.elapsed += step;

    if (g.pattern) {
      g.pattern.guidePhase = (g.pattern.guidePhase + step * 0.34) % 1;
      if (g.pattern.solved && g.elapsed - g.pattern.solvedAt >= 0.85) {
        nextShuffledPattern(g);
      }
    }

    // Update particles & magic shockwaves
    for (let i = g.particles.length - 1; i >= 0; i--) {
      const p = g.particles[i];
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.vx *= Math.exp(-step * 2.4);
      p.vy = p.vy * Math.exp(-step * 2.0) + 0.08 * step;
      p.rot += p.vrot * step;
      p.life -= step;
      if (p.life <= 0) g.particles.splice(i, 1);
    }
    for (let i = g.rings.length - 1; i >= 0; i--) {
      g.rings[i].life -= step;
      if (g.rings[i].life <= 0) g.rings.splice(i, 1);
    }

    if (cameraVisible) {
      const seen = new Set();
      const video = typeof document !== 'undefined' ? document.getElementById('camera') : null;
      const smooth = 1 - Math.exp(-step * 20);
      for (const p of players) {
        const wand = g.wands[p.id];
        if (!wand) continue;
        seen.add(p.id);
        const candidates = [];
        if (p.leftHand?.score >= 0.35) candidates.push({key: 'left', hand: p.leftHand, wrist: p.leftWrist, elbow: p.leftElbow});
        if (p.rightHand?.score >= 0.35) candidates.push({key: 'right', hand: p.rightHand, wrist: p.rightWrist, elbow: p.rightElbow});
        if (!candidates.length) {
          wand.active = false;
          continue;
        }
        let chosen = candidates[0];
        if (candidates.length === 2) {
          // Prefer whichever hand is raised higher (smaller y), with small hysteresis to prevent flickering
          const scoreH = c => -c.hand.y + (c.key === wand.activeSide ? 0.045 : 0);
          chosen = scoreH(candidates[1]) > scoreH(candidates[0]) ? candidates[1] : candidates[0];
        }
        wand.activeSide = chosen.key;
        wand.active = true;
        wand.prevTip = {x: wand.tip.x, y: wand.tip.y};
        wand.hand.x += (chosen.hand.x - wand.hand.x) * smooth;
        wand.hand.y += (chosen.hand.y - wand.hand.y) * smooth;

        if (g.elapsed - wand.lastProbeAt >= 0.062) {
          wand.lastProbeAt = g.elapsed;
          const probe = detectWandTip(video, chosen.hand, chosen.wrist, chosen.elbow);
          if (probe.propDetected) {
            wand.propDetected = true;
            wand.propUntil = g.elapsed + 0.6;
          } else if (g.elapsed > wand.propUntil) {
            wand.propDetected = false;
          }
          wand.targetTip = probe.tip;
        }
        if (wand.targetTip) {
          wand.tip.x += (wand.targetTip.x - wand.tip.x) * smooth;
          wand.tip.y += (wand.targetTip.y - wand.tip.y) * smooth;
        }
        const moveDist = Math.hypot(wand.tip.x - wand.prevTip.x, wand.tip.y - wand.prevTip.y);
        if (moveDist > 0.004 && moveDist < 0.35) {
          wand.trail.push({x: wand.tip.x, y: wand.tip.y, t: g.elapsed});
          if (wand.trail.length > 26) wand.trail.shift();
          if (Math.random() < 0.45) spawnSparkles(g, wand.tip.x, wand.tip.y, wand.color, 1, 0.08);
        }
        traceCheckpoints(g, wand, g.lastW, g.lastH);
      }
      for (const wand of g.wands) {
        if (!seen.has(wand.id)) wand.active = false;
      }
    }

    // Expire old ink trail segments
    for (const wand of g.wands) {
      wand.trail = wand.trail.filter(pt => g.elapsed - pt.t < 0.65);
    }

    if (g.elapsed >= ROUND_SECONDS) {
      g.finished = true;
      const finishCb = g.onFinish;
      const scores = g.scores.slice();
      const details = {
        adventure: true,
        cleared: g.cleared,
        shapesDrawn: g.shapesDrawn.slice(),
        completed: g.cleared >= 2
      };
      finishCb?.(scores, details);
    }
  },

  draw(ctx, {w, h, cameraVisible}) {
    const g = game;
    if (!g || !w || !h) return;
    g.lastW = w;
    g.lastH = h;
    const {cx, cy, radius, unit} = patternLayout(w, h);
    ctx.save();

    // Enchanted adventure backdrop in demo mode, or subtle magical vignette over live camera
    if (!cameraVisible) {
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#131033');
      bg.addColorStop(0.52, '#27154f');
      bg.addColorStop(1, '#122c45');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      // Twinkling enchanted starfield
      for (let i = 0; i < 28; i++) {
        const sx = ((i * 197.3) % 100) / 100 * w;
        const sy = ((i * 89.7 + 17) % 100) / 100 * h;
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(g.elapsed * (1.2 + (i % 5) * 0.4) + i));
        ctx.fillStyle = i % 3 === 0 ? '#ffe970' : '#b7e8ff';
        ctx.globalAlpha = tw * 0.6;
        ctx.beginPath(); ctx.arc(sx, sy, 1.5 + (i % 3), 0, tau); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else {
      // Gentle dark halo behind the rune so glowing lines stay super legible over live camera
      const halo = ctx.createRadialGradient(cx, cy, radius * 0.25, cx, cy, radius * 1.55);
      halo.addColorStop(0, 'rgba(20, 12, 42, 0.36)');
      halo.addColorStop(0.7, 'rgba(20, 12, 42, 0.16)');
      halo.addColorStop(1, 'rgba(20, 12, 42, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(cx, cy, radius * 1.55, 0, tau); ctx.fill();
    }

    // Outer subtle magic circle around the target pattern
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(g.elapsed * 0.16);
    ctx.strokeStyle = 'rgba(180, 165, 255, 0.28)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.18, 0, tau);
    ctx.stroke();
    ctx.restore();

    // Target Magic Pattern Rune!
    const pat = g.pattern;
    if (pat) {
      const solvedAge = pat.solved ? Math.min(1, (g.elapsed - pat.solvedAt) / 0.85) : 0;
      const scaleBoost = pat.solved ? 1 + Math.sin(solvedAge * Math.PI) * 0.12 : 1;
      const r = radius * scaleBoost;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Base translucent dashed pattern outline
      ctx.beginPath();
      pat.verts.forEach(([vx, vy], idx) => {
        const px = cx + vx * r, py = cy + vy * r;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = pat.solved ? '#ffe970' : 'rgba(255, 255, 255, 0.32)';
      ctx.lineWidth = pat.solved ? Math.max(8, unit * 0.022) : Math.max(5, unit * 0.014);
      if (!pat.solved) ctx.setLineDash([12, 10]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Illuminated golden magic lines connecting adjacent lit checkpoints
      const cps = pat.checkpoints;
      for (let i = 1; i < cps.length; i++) {
        if (!cps[i - 1].hit || !cps[i].hit) continue;
        const ax = cx + cps[i - 1].x * r, ay = cy + cps[i - 1].y * r;
        const bx = cx + cps[i].x * r, by = cy + cps[i].y * r;
        ctx.strokeStyle = pat.color;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = Math.max(12, unit * 0.028);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();

        ctx.strokeStyle = '#fff5ad';
        ctx.globalAlpha = 0.92;
        ctx.lineWidth = Math.max(5, unit * 0.011);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Glowing checkpoint pearls along the pattern
      const dotR = clamp(unit * 0.013, 5, 10);
      for (const cp of cps) {
        const px = cx + cp.x * r, py = cy + cp.y * r;
        if (cp.hit) {
          ellipse(ctx, px, py, dotR * 1.35, dotR * 1.35, '#ffffff', pat.color);
        } else {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
          ctx.beginPath(); ctx.arc(px, py, dotR * 0.72, 0, tau); ctx.fill();
        }
      }

      // Animated guide fairy comet orbiting the pattern to show how to draw it
      if (!pat.solved && cps.length >= 2) {
        const idxF = pat.guidePhase * (cps.length - 1);
        const i0 = Math.floor(idxF);
        const i1 = Math.min(cps.length - 1, i0 + 1);
        const t = idxF - i0;
        const gx = cx + (cps[i0].x + (cps[i1].x - cps[i0].x) * t) * r;
        const gy = cy + (cps[i0].y + (cps[i1].y - cps[i0].y) * t) * r;
        const gr = clamp(unit * 0.022, 8, 15);
        const gg = ctx.createRadialGradient(gx, gy, 1, gx, gy, gr * 2.1);
        gg.addColorStop(0, '#ffffff');
        gg.addColorStop(0.5, pat.color + 'bb');
        gg.addColorStop(1, pat.color + '00');
        ctx.fillStyle = gg;
        ctx.beginPath(); ctx.arc(gx, gy, gr * 2.1, 0, tau); ctx.fill();
        drawMiniStar(ctx, gx, gy, gr, g.elapsed * 4, '#ffffff', 4);
      }
      ctx.restore();
    }

    // Expanding spell completion rings
    for (const ring of g.rings) {
      const t = 1 - ring.life / ring.maxLife;
      const rad = radius * (0.9 + t * 0.65);
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(3, (1 - t) * 14);
      ctx.beginPath(); ctx.arc(ring.x * w, ring.y * h, rad, 0, tau); ctx.stroke();
      ctx.restore();
    }

    // Sparkling stardust particles
    for (const p of g.particles) {
      ctx.save();
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      drawMiniStar(ctx, p.x * w, p.y * h, p.size, p.rot, p.color, 4);
      ctx.restore();
    }

    // Active player magic wands + glowing ink trails
    for (const wand of g.wands) {
      drawWandVisual(ctx, w, h, unit, wand, g.elapsed);
    }

    // Top Adventure HUD (left: encounter & cleared count, center: timer, right: total score)
    const pad = clamp(unit * 0.022, 10, 18);
    const hudH = clamp(unit * 0.068, 30, 42);
    const fz = clamp(unit * 0.029, 12, 16);
    const remain = Math.max(0, Math.ceil(ROUND_SECONDS - g.elapsed));

    ctx.save();
    ctx.font = `800 ${fz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textBaseline = 'middle';

    // Left badge: current adventure encounter
    const leftText = pat ? `${pat.encounter.icon} ${pat.encounter.title} · 已画 ${g.cleared}` : `🔮 已画 ${g.cleared}`;
    const leftW = Math.min(w * 0.42, ctx.measureText(leftText).width + 24);
    panel(ctx, pad, pad, leftW, hudH, hudH * 0.5, 'rgba(24, 15, 48, 0.82)', '#a78bfa88');
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8f5ff';
    ctx.fillText(leftText, pad + 12, pad + hudH * 0.5, leftW - 24);

    // Center timer pill
    const timerW = clamp(unit * 0.14, 58, 80);
    panel(ctx, w * 0.5 - timerW * 0.5, pad, timerW, hudH, hudH * 0.5, 'rgba(24, 15, 48, 0.88)', remain <= 10 ? '#ff6b6b' : '#ffe45e');
    ctx.textAlign = 'center';
    ctx.fillStyle = remain <= 10 ? '#ff7b7b' : '#ffe970';
    ctx.fillText(`${remain}s`, w * 0.5, pad + hudH * 0.5);

    // Right score pill
    const totalScore = g.scores.reduce((a, b) => a + b, 0);
    const rightText = g.playersCount > 1
      ? g.scores.map((s, i) => `P${i + 1}:${s}`).join(' · ')
      : `⭐ ${totalScore} 分`;
    const rightW = Math.min(w * 0.36, Math.max(92, ctx.measureText(rightText).width + 24));
    panel(ctx, w - pad - rightW, pad, rightW, hudH, hudH * 0.5, 'rgba(24, 15, 48, 0.82)', '#74e4ff88');
    ctx.textAlign = 'right';
    ctx.fillStyle = '#fff5b3';
    ctx.fillText(rightText, w - pad - 12, pad + hudH * 0.5, rightW - 24);

    // Bottom target shape prompt + live trace completion progress bar
    if (pat) {
      const lit = pat.checkpoints.filter(c => c.hit).length;
      const pct = Math.min(100, Math.round((lit / Math.max(1, pat.checkpoints.length * COMPLETE_RATIO)) * 100));
      const boxW = Math.min(w - pad * 2, clamp(unit * 0.62, 230, 380));
      const boxH = clamp(unit * 0.115, 48, 66);
      const bx = w * 0.5 - boxW * 0.5;
      const by = h - boxH - pad;
      panel(ctx, bx, by, boxW, boxH, 16, 'rgba(22, 14, 46, 0.88)', pat.solved ? '#ffe970' : pat.color);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = `850 ${clamp(unit * 0.034, 14, 19)}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const promptLine = pat.solved
        ? `✨ ${pat.name} 施法成功！`
        : `🪄 用魔法棒画出：${pat.name}（${pct}%）`;
      ctx.fillText(promptLine, w * 0.5, by + boxH * 0.36, boxW - 24);
      // Progress track inside bottom card
      const barW = boxW - 32;
      const barH = 8;
      const barX = bx + 16;
      const barY = by + boxH - 16;
      panel(ctx, barX, barY, barW, barH, 4, 'rgba(255, 255, 255, 0.18)');
      if (pct > 0) {
        panel(ctx, barX, barY, Math.max(8, barW * (pct / 100)), barH, 4, pat.solved ? '#ffe970' : pat.color);
      }
    }

    // Floating spell cast celebration banner
    if (g.banner && g.elapsed - g.banner.at < 1.15) {
      const age = (g.elapsed - g.banner.at) / 1.15;
      const by = h * 0.22 - unit * 0.05 * age;
      const bfz = clamp(unit * 0.048, 17, 28);
      ctx.globalAlpha = 1 - age * age;
      ctx.font = `900 ${bfz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const bw = Math.min(w - 24, ctx.measureText(g.banner.text).width + 36);
      panel(ctx, w * 0.5 - bw * 0.5, by - bfz * 0.9, bw, bfz * 1.8, bfz * 0.9, 'rgba(28, 14, 54, 0.92)', '#ffe970');
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff59c';
      ctx.fillText(g.banner.text, w * 0.5, by, bw - 20);
    }

    ctx.restore();
    ctx.restore();
  },

  pointer(x, y, id = 0, tap = false) {
    const g = game;
    if (!g || g.finished) return;
    const wand = g.wands[id] || g.wands[0];
    if (!wand) return;
    const nx = clamp(x, 0.03, 0.97);
    const ny = clamp(y, 0.06, 0.94);
    wand.active = true;
    wand.prevTip = tap ? {x: nx, y: ny} : {x: wand.tip.x, y: wand.tip.y};
    wand.tip = {x: nx, y: ny};
    wand.hand = {x: clamp(nx + 0.06, 0.03, 0.97), y: clamp(ny + 0.11, 0.06, 0.97)};
    wand.trail.push({x: nx, y: ny, t: g.elapsed});
    if (wand.trail.length > 26) wand.trail.shift();
    if (tap || Math.random() < 0.4) spawnSparkles(g, nx, ny, wand.color, tap ? 5 : 1, 0.12);
    traceCheckpoints(g, wand, g.lastW, g.lastH);
  },

  action(id = 0, move = 'trace') {
    const g = game;
    if (!g || g.finished || !g.pattern) return;
    if (move === 'skip') {
      g.combo = 0;
      nextShuffledPattern(g);
      return;
    }
    if (g.pattern.solved) return;
    const wand = g.wands[id] || g.wands[0];
    const pat = g.pattern;
    const {cx, cy, radius} = patternLayout(g.lastW, g.lastH);
    const unlit = pat.checkpoints.filter(c => !c.hit);
    const batch = Math.max(4, Math.ceil(pat.checkpoints.length * 0.28));
    const slice = unlit.slice(0, batch);
    wand.active = true;
    for (const cp of slice) {
      const nx = clamp((cx + cp.x * radius) / g.lastW, 0.03, 0.97);
      const ny = clamp((cy + cp.y * radius) / g.lastH, 0.06, 0.94);
      wand.prevTip = {x: wand.tip.x, y: wand.tip.y};
      wand.tip = {x: nx, y: ny};
      wand.hand = {x: clamp(nx + 0.06, 0.03, 0.97), y: clamp(ny + 0.11, 0.06, 0.97)};
      wand.trail.push({x: nx, y: ny, t: g.elapsed});
      if (wand.trail.length > 26) wand.trail.shift();
      traceCheckpoints(g, wand, g.lastW, g.lastH);
      if (pat.solved) break;
    }
  },

  get scores() {
    return game ? game.scores.slice() : [];
  },

  stop() {
    game = null;
  }
};
