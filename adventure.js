import {panel, ellipse} from './canvas-shapes.js';

// Magic Adventure (魔法冒险): Small Magic painted-meadow rune-drawing adventure!
// - Supports 1 to 4 players: displays one glowing magic pattern per player side-by-side
//   (e.g., 2 players -> Left P1 & Right P2)
// - In multiplayer (2+ players), when one player finishes first they earn the round score
//   and wait until EVERY player finishes before advancing together to the next stage!
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const tau = Math.PI * 2;
const ROUND_SECONDS = 75;
const COMPLETE_RATIO = 0.80;
const MULTI_WIN_POINTS = 100;
const wandColors = ['#74e4ff', '#ff92c8', '#d5f75a', '#ffd26a'];

const encounters = [
  {icon: '🏰', title: '点亮草原城堡'},
  {icon: '🌀', title: '激活远古巨石阵'},
  {icon: '🌸', title: '唤醒草原花灵'},
  {icon: '⚡', title: '驱动风车风灵'},
  {icon: '🐉', title: '唤醒山谷幼龙'},
  {icon: '🔥', title: '点燃魔法篝火'},
  {icon: '🛡️', title: '凝聚星光护盾'},
  {icon: '👑', title: '收集星辉皇冠'}
];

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
  {id: 'circle', name: '圆形', closed: true, color: '#74e4ff', verts: makeCircleVerts(), dots: 26},
  {id: 'square', name: '正方形', closed: true, color: '#ffe45e', verts: [[-0.82, -0.82], [0.82, -0.82], [0.82, 0.82], [-0.82, 0.82], [-0.82, -0.82]], dots: 26},
  {id: 'triangle', name: '三角形', closed: true, color: '#8eff6b', verts: [[0, -0.92], [0.92, 0.78], [-0.92, 0.78], [0, -0.92]], dots: 22},
  {id: 'diamond', name: '菱形', closed: true, color: '#d094ff', verts: [[0, -0.95], [0.84, 0], [0, 0.95], [-0.84, 0], [0, -0.95]], dots: 22},
  {id: 'star', name: '五角星', closed: true, color: '#ffd84d', verts: makeStarVerts(), dots: 30},
  {id: 'heart', name: '爱心', closed: true, color: '#ff7db8', verts: makeHeartVerts(), dots: 26},
  {id: 'lightning', name: '闪电', closed: false, color: '#5ef2ff', verts: [[0.32, -0.95], [-0.48, -0.02], [0.22, -0.02], [-0.36, 0.95]], dots: 20},
  {id: 'hexagon', name: '六边形', closed: true, color: '#7bffc4', verts: makePolygonVerts(6, -Math.PI / 2, 0.92), dots: 26},
  {id: 'hourglass', name: '沙漏', closed: true, color: '#ffae5c', verts: [[-0.78, -0.85], [0.78, -0.85], [-0.78, 0.85], [0.78, 0.85], [-0.78, -0.85]], dots: 26},
  {id: 'house', name: '魔法屋', closed: true, color: '#ff96d5', verts: [[0, -0.95], [0.84, -0.22], [0.64, 0.86], [-0.64, 0.86], [-0.84, -0.22], [0, -0.95]], dots: 26}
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

const probeGray = new Float32Array(48 * 48);
let cachedCameraEl = null;

function getCameraVideo() {
  if (typeof document === 'undefined') return null;
  if (!cachedCameraEl || !cachedCameraEl.isConnected) {
    cachedCameraEl = document.getElementById('camera');
  }
  return cachedCameraEl;
}

// Lightweight 48x48 Sobel structure-tensor wand/stick prop detector around the player's hand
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
    const gray = probeGray;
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
    if (g.stage && patternCatalog[g.bag[g.bag.length - 1]].id === g.stage.tpl.id && g.bag.length > 1) {
      [g.bag[0], g.bag[g.bag.length - 1]] = [g.bag[g.bag.length - 1], g.bag[0]];
    }
  }
  const tpl = patternCatalog[g.bag.pop()];
  const basePts = resamplePolyline(tpl.verts, tpl.dots);
  const enc = encounters[g.cleared % encounters.length];
  const slots = Array.from({length: g.playersCount}, (_, i) => ({
    playerId: i,
    checkpoints: basePts.map(p => ({x: p.x, y: p.y, hit: false, hitAt: -9})),
    solved: false,
    solvedAt: -9,
    rank: 0,
    guidePhase: (i * 0.25) % 1
  }));
  g.stage = {
    tpl,
    encounter: enc,
    slots,
    startedAt: g.elapsed,
    firstWinnerId: null,
    finishedOrder: [],
    allSolved: false,
    allSolvedAt: -9
  };
  for (const w of g.wands) w.trail = [];
}

function makeWandState(id, count) {
  const cx = (id + 0.5) / count;
  return {
    id,
    active: false,
    propDetected: false,
    propUntil: -9,
    lastProbeAt: -9,
    hand: {x: cx, y: 0.72},
    tip: {x: cx, y: 0.54},
    prevTip: null,
    targetTip: null,
    activeSide: 'right',
    trail: [],
    color: wandColors[id % wandColors.length]
  };
}

function makeMeadowProps() {
  const flowerPalette = ['#2d68ff', '#3c7cff', '#2b5ee6', '#ffffff', '#e85bc8', '#ff4c4c'];
  const flowers = Array.from({length: 76}, (_, i) => ({
    x: 0.02 + ((i * 0.6180339) % 0.96),
    y: 0.78 + ((i * 0.371) % 0.19),
    r: 2.6 + (i % 4) * 1.1,
    color: flowerPalette[i % flowerPalette.length],
    phase: (i * 1.37) % tau
  }));
  const motes = Array.from({length: 24}, (_, i) => ({
    x: (i * 0.417) % 1,
    y: 0.12 + ((i * 0.531) % 0.62),
    r: 1.8 + (i % 3) * 0.9,
    phase: i * 1.1,
    speed: 0.007 + (i % 4) * 0.004
  }));
  return {flowers, motes};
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
  if (g.particles.length > 260) g.particles.splice(0, g.particles.length - 260);
}

// Per-player rune center & radius: 1P centered; 2P left & right; 3-4P side-by-side columns!
export function patternLayoutForPlayer(playerIndex, count, w, h) {
  const unit = Math.min(w, h);
  if (count <= 1) {
    return {
      cx: w * 0.5,
      cy: h * 0.49,
      radius: clamp(unit * 0.255, 74, 200),
      unit
    };
  }
  const colW = w / count;
  const cx = count === 2
    ? (playerIndex === 0 ? w * 0.26 : w * 0.74)
    : colW * (playerIndex + 0.5);
  const maxByCol = colW * (count === 2 ? 0.37 : 0.39);
  const maxByHeight = h * (count === 2 ? 0.245 : 0.215);
  return {
    cx,
    cy: h * 0.49,
    radius: clamp(Math.min(maxByCol, maxByHeight), count === 2 ? 56 : 42, count === 2 ? 168 : 132),
    unit
  };
}

function distPointToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function traceCheckpoints(g, wand, w, h) {
  const st = g.stage;
  if (!st || st.allSolved || !w || !h) return;
  const slot = st.slots[wand.id];
  if (!slot || slot.solved) return;

  const {cx, cy, radius} = patternLayoutForPlayer(wand.id, g.playersCount, w, h);
  const ax = (wand.prevTip?.x ?? wand.tip.x) * w;
  const ay = (wand.prevTip?.y ?? wand.tip.y) * h;
  const bx = wand.tip.x * w;
  const by = wand.tip.y * h;
  // Forgiving proportional hit radius scaled to each player's rune size
  const hitR = clamp(radius * 0.34, 22, 58);

  let newlyLit = 0;
  for (const cp of slot.checkpoints) {
    if (cp.hit) continue;
    const px = cx + cp.x * radius;
    const py = cy + cp.y * radius;
    if (distPointToSeg(px, py, ax, ay, bx, by) <= hitR) {
      cp.hit = true;
      cp.hitAt = g.elapsed;
      newlyLit++;
      spawnSparkles(g, px / w, py / h, st.tpl.color, 5, 0.15);
    }
  }
  if (newlyLit > 0) {
    // Solo mode awards gentle checkpoint trickle points; Multiplayer strictly scores ONLY the first finisher!
    if (g.playersCount === 1) {
      g.scores[wand.id] = (g.scores[wand.id] || 0) + newlyLit * 3;
    }
    if (g.elapsed - g.lastTickSfx > 0.11) {
      g.lastTickSfx = g.elapsed;
      g.onSfx?.('coin', wand.id);
    }
    const litCount = slot.checkpoints.filter(c => c.hit).length;
    if (litCount / slot.checkpoints.length >= COMPLETE_RATIO) {
      // Complete this player's rune!
      for (const cp of slot.checkpoints) {
        if (!cp.hit) { cp.hit = true; cp.hitAt = g.elapsed; }
      }
      slot.solved = true;
      slot.solvedAt = g.elapsed;
      st.finishedOrder.push(wand.id);
      slot.rank = st.finishedOrder.length;

      const isFirst = st.firstWinnerId === null;
      if (isFirst) {
        st.firstWinnerId = wand.id;
        g.wins[wand.id] = (g.wins[wand.id] || 0) + 1;
        if (g.playersCount === 1) {
          g.combo++;
          const bonus = 100 + Math.min(100, (g.combo - 1) * 20);
          g.scores[wand.id] = (g.scores[wand.id] || 0) + bonus;
          g.banner = {
            text: `✨ ${st.tpl.name} 施法成功！+${bonus}`,
            at: g.elapsed,
            color: st.tpl.color
          };
        } else {
          // Multiplayer: ONLY the first player to finish gets the score!
          g.scores[wand.id] = (g.scores[wand.id] || 0) + MULTI_WIN_POINTS;
          const sideLabel = g.playersCount === 2 ? (wand.id === 0 ? '左侧 P1' : '右侧 P2') : `P${wand.id + 1}`;
          g.banner = {
            text: `👑 ${sideLabel} 率先完成！+${MULTI_WIN_POINTS} 分！等待其他玩家…`,
            at: g.elapsed,
            color: '#ffe970'
          };
        }
        g.onSfx?.('star', wand.id);
      } else {
        g.onSfx?.('clear', wand.id);
      }

      g.rings.push({x: cx / w, y: cy / h, radius, color: isFirst ? '#ffe970' : st.tpl.color, life: 0.75, maxLife: 0.75});
      spawnSparkles(g, cx / w, cy / h, isFirst ? '#ffe970' : st.tpl.color, isFirst ? 34 : 22, 0.34);

      // Advance to the next stage ONLY when ALL players have finished!
      if (st.slots.every(s => s.solved)) {
        st.allSolved = true;
        st.allSolvedAt = g.elapsed;
        g.cleared++;
        g.shapesDrawn.push(st.tpl.name);
        if (g.playersCount > 1) {
          const wId = st.firstWinnerId;
          const winnerLabel = g.playersCount === 2 ? (wId === 0 ? '左侧 P1' : '右侧 P2') : `P${wId + 1}`;
          g.banner = {
            text: `✨ 全员完成「${st.tpl.name}」！${winnerLabel} 得分，进入下一关！`,
            at: g.elapsed,
            color: '#9bffa8'
          };
        }
      }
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

// Small Magic painted-meadow backdrop (full painterly world in demo mode; subtle meadow frame over camera!)
function drawSmallMagicBackdrop(ctx, w, h, g, cameraVisible) {
  if (!cameraVisible) {
    // Full Small Magic sunlit cobalt sky
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
    sky.addColorStop(0, '#2a5bb8');
    sky.addColorStop(0.52, '#699de0');
    sky.addColorStop(1, '#c8e0f7');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Drifting sunlit clouds
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    for (let i = 0; i < 4; i++) {
      const cx = ((w * (0.12 + i * 0.27) + g.elapsed * (5 + i * 1.8)) % (w * 1.25)) - w * 0.12;
      const cy = h * (0.14 + (i % 2) * 0.06);
      ctx.beginPath();
      ctx.ellipse(cx, cy, w * 0.10, h * 0.032, 0, 0, tau);
      ctx.ellipse(cx + w * 0.055, cy + h * 0.01, w * 0.065, h * 0.024, 0, 0, tau);
      ctx.fill();
    }

    // Distant misty snow-capped mountain peak
    const peakX = w * 0.58, peakY = h * 0.22;
    ctx.fillStyle = 'rgba(155, 186, 226, 0.72)';
    ctx.beginPath();
    ctx.moveTo(w * 0.30, h * 0.72);
    ctx.lineTo(peakX, peakY);
    ctx.lineTo(w * 0.88, h * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(238, 246, 255, 0.62)';
    ctx.beginPath();
    ctx.moveTo(peakX, peakY);
    ctx.lineTo(peakX + w * 0.062, peakY + h * 0.12);
    ctx.lineTo(peakX + w * 0.02, peakY + h * 0.10);
    ctx.lineTo(peakX, peakY + h * 0.13);
    ctx.lineTo(peakX - w * 0.028, peakY + h * 0.095);
    ctx.lineTo(peakX - w * 0.058, peakY + h * 0.12);
    ctx.closePath();
    ctx.fill();

    // Far painted emerald hills
    const farG = ctx.createLinearGradient(0, h * 0.60, 0, h * 0.88);
    farG.addColorStop(0, '#4fa148');
    farG.addColorStop(1, '#265c2e');
    ctx.fillStyle = farG;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.70);
    ctx.quadraticCurveTo(w * 0.24, h * 0.60, w * 0.50, h * 0.66);
    ctx.quadraticCurveTo(w * 0.76, h * 0.72, w, h * 0.64);
    ctx.lineTo(w, h); ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Left painted stone keep silhouette
    const kx = w * 0.10, ky = h * 0.67;
    const ks = Math.min(w, h) * 0.11;
    ctx.fillStyle = '#8b95a1'; ctx.strokeStyle = '#4e5864'; ctx.lineWidth = 1.6;
    ctx.fillRect(kx - ks * 0.5, ky - ks * 0.6, ks, ks * 0.65);
    ctx.fillRect(kx - ks * 0.65, ky - ks * 0.85, ks * 0.3, ks * 0.9);
    ctx.fillRect(kx + ks * 0.35, ky - ks * 0.82, ks * 0.3, ks * 0.87);
    ctx.fillStyle = '#c94c38';
    ctx.beginPath(); ctx.moveTo(kx - ks * 0.7, ky - ks * 0.84); ctx.lineTo(kx - ks * 0.5, ky - ks * 1.15); ctx.lineTo(kx - ks * 0.3, ky - ks * 0.84); ctx.fill();
    ctx.beginPath(); ctx.moveTo(kx + ks * 0.3, ky - ks * 0.81); ctx.lineTo(kx + ks * 0.5, ky - ks * 1.10); ctx.lineTo(kx + ks * 0.7, ky - ks * 0.81); ctx.fill();

    // Right painted windmill with spinning sails
    const mx = w * 0.88, my = h * 0.68;
    ctx.fillStyle = '#cfc5b2'; ctx.strokeStyle = '#6c6252'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(mx - ks * 0.28, my + ks * 0.05); ctx.lineTo(mx - ks * 0.16, my - ks * 0.82); ctx.lineTo(mx + ks * 0.16, my - ks * 0.82); ctx.lineTo(mx + ks * 0.28, my + ks * 0.05); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#c24e38';
    ctx.beginPath(); ctx.moveTo(mx - ks * 0.22, my - ks * 0.80); ctx.lineTo(mx, my - ks * 1.08); ctx.lineTo(mx + ks * 0.22, my - ks * 0.80); ctx.closePath(); ctx.fill();
    ctx.save();
    ctx.translate(mx, my - ks * 0.72);
    ctx.rotate(g.elapsed * 0.65);
    ctx.strokeStyle = '#6e4422'; ctx.lineWidth = Math.max(2.5, ks * 0.06);
    for (let s = 0; s < 4; s++) {
      ctx.rotate(Math.PI * 0.5);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -ks * 0.52); ctx.stroke();
    }
    ctx.restore();

    // Near painted emerald meadow ground
    const nearG = ctx.createLinearGradient(0, h * 0.72, 0, h);
    nearG.addColorStop(0, '#73c93f');
    nearG.addColorStop(0.55, '#3d9932');
    nearG.addColorStop(1, '#1d5724');
    ctx.fillStyle = nearG;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.76);
    ctx.quadraticCurveTo(w * 0.5, h * 0.70, w, h * 0.77);
    ctx.lineTo(w, h); ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Winding warm tan dirt path
    const pathG = ctx.createLinearGradient(0, h * 0.72, 0, h);
    pathG.addColorStop(0, '#d7a872');
    pathG.addColorStop(1, '#8c6240');
    ctx.fillStyle = pathG;
    ctx.beginPath();
    ctx.moveTo(w * 0.485, h * 0.725);
    ctx.bezierCurveTo(w * 0.46, h * 0.82, w * 0.56, h * 0.89, w * 0.62, h);
    ctx.lineTo(w * 0.44, h);
    ctx.bezierCurveTo(w * 0.43, h * 0.89, w * 0.42, h * 0.81, w * 0.515, h * 0.725);
    ctx.closePath();
    ctx.fill();
  } else {
    // Camera mode: preserve clear live camera with subtle Small Magic painterly meadow border at bottom!
    const botTint = ctx.createLinearGradient(0, h * 0.82, 0, h);
    botTint.addColorStop(0, 'rgba(34, 96, 40, 0)');
    botTint.addColorStop(1, 'rgba(26, 74, 34, 0.52)');
    ctx.fillStyle = botTint;
    ctx.fillRect(0, h * 0.82, w, h * 0.18);
  }

  // Painted swaying wildflowers along foreground meadow edge (in both demo & subtle bottom edge in camera mode)
  const flowers = g.meadow.flowers;
  for (const fl of flowers) {
    if (cameraVisible && fl.y < 0.89) continue;
    const sway = Math.sin(g.elapsed * 2.5 + fl.phase) * 2.2;
    const fx = fl.x * w + sway;
    const fy = fl.y * h;
    ctx.fillStyle = fl.color;
    ctx.beginPath(); ctx.arc(fx, fy, fl.r, 0, tau); ctx.fill();
    if (fl.color === '#ffffff') {
      ctx.fillStyle = '#ffd94a';
      ctx.beginPath(); ctx.arc(fx, fy, fl.r * 0.42, 0, tau); ctx.fill();
    }
  }

  // Floating golden Small Magic fireflies / motes
  ctx.fillStyle = '#ffe98a';
  for (const mt of g.meadow.motes) {
    const mx = ((mt.x + g.elapsed * mt.speed) % 1) * w;
    const my = (mt.y + Math.sin(g.elapsed * 1.4 + mt.phase) * 0.02) * h;
    ctx.globalAlpha = (cameraVisible ? 0.38 : 0.65) * (0.5 + 0.5 * Math.sin(g.elapsed * 2.4 + mt.phase));
    ctx.beginPath(); ctx.arc(mx, my, mt.r, 0, tau); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawWandVisual(ctx, w, h, unit, wand, elapsed) {
  if (!wand.active) return;
  const hx = wand.hand.x * w, hy = wand.hand.y * h;
  const tx = wand.tip.x * w, ty = wand.tip.y * h;

  // Shimmering Small Magic golden-arcane ink ribbon trail
  if (wand.trail.length >= 2) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < wand.trail.length; i++) {
      const a = wand.trail[i - 1], b = wand.trail[i];
      const f = i / wand.trail.length;
      const sq = f * f;
      ctx.strokeStyle = wand.color;
      ctx.globalAlpha = sq * 0.36;
      ctx.lineWidth = Math.max(4, unit * 0.022 * f);
      ctx.beginPath(); ctx.moveTo(a.x * w, a.y * h); ctx.lineTo(b.x * w, b.y * h); ctx.stroke();

      ctx.strokeStyle = '#ffef99';
      ctx.globalAlpha = sq * 0.78;
      ctx.lineWidth = Math.max(2, unit * 0.010 * f);
      ctx.beginPath(); ctx.moveTo(a.x * w, a.y * h); ctx.lineTo(b.x * w, b.y * h); ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = sq * 0.94;
      ctx.lineWidth = Math.max(1.2, unit * 0.0045 * f);
      ctx.beginPath(); ctx.moveTo(a.x * w, a.y * h); ctx.lineTo(b.x * w, b.y * h); ctx.stroke();
    }
    ctx.restore();
  }

  // Small Magic crooked wooden staff tip + glowing amber-gold & player-color crystal
  ctx.save();
  ctx.lineCap = 'round';
  const midX = (hx + tx) * 0.5 + (ty - hy) * 0.10;
  const midY = (hy + ty) * 0.5 - (tx - hx) * 0.10;
  ctx.strokeStyle = '#5c361a';
  ctx.lineWidth = Math.max(6, unit * 0.012);
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.quadraticCurveTo(midX, midY, tx, ty); ctx.stroke();

  ctx.strokeStyle = '#b87c44';
  ctx.lineWidth = Math.max(2.5, unit * 0.0045);
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.quadraticCurveTo(midX, midY, tx, ty); ctx.stroke();

  const tipR = clamp(unit * 0.020, 8, 15) * (1 + Math.sin(elapsed * 14) * 0.14);
  const grad = ctx.createRadialGradient(tx, ty, 1, tx, ty, tipR * 2.3);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.42, '#ffdb78dd');
  grad.addColorStop(0.76, wand.color + '66');
  grad.addColorStop(1, wand.color + '00');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(tx, ty, tipR * 2.3, 0, tau); ctx.fill();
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
      stage: null,
      scores: Array(count).fill(0),
      wins: Array(count).fill(0),
      wands: Array.from({length: count}, (_, i) => makeWandState(i, count)),
      meadow: makeMeadowProps(),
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

    if (g.stage) {
      for (const slot of g.stage.slots) {
        if (!slot.solved) slot.guidePhase = (slot.guidePhase + step * 0.34) % 1;
      }
      const nextDelay = g.playersCount > 1 ? 0.95 : 0.85;
      if (g.stage.allSolved && g.elapsed - g.stage.allSolvedAt >= nextDelay) {
        nextShuffledPattern(g);
      }
    }

    // Update particles & shockwave rings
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
      // Map tracked players left-to-right so physical left player controls left rune, right controls right rune!
      const ordered = g.playersCount > 1
        ? [...players].sort((a, b) => (a.center?.x ?? 0.5) - (b.center?.x ?? 0.5))
        : players;
      const seen = new Set();
      const video = getCameraVideo();
      const smooth = 1 - Math.exp(-step * 20);
      ordered.forEach((p, idx) => {
        const slotId = g.playersCount > 1 ? idx : p.id;
        const wand = g.wands[slotId];
        if (!wand) return;
        seen.add(slotId);
        const candidates = [];
        if (p.leftHand?.score >= 0.35) candidates.push({key: 'left', hand: p.leftHand, wrist: p.leftWrist, elbow: p.leftElbow});
        if (p.rightHand?.score >= 0.35) candidates.push({key: 'right', hand: p.rightHand, wrist: p.rightWrist, elbow: p.rightElbow});
        if (!candidates.length) {
          wand.active = false;
          return;
        }
        let chosen = candidates[0];
        if (candidates.length === 2) {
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
      });
      for (const wand of g.wands) {
        if (!seen.has(wand.id)) wand.active = false;
      }
    }

    for (const wand of g.wands) {
      wand.trail = wand.trail.filter(pt => g.elapsed - pt.t < 0.65);
    }

    if (g.elapsed >= ROUND_SECONDS) {
      g.finished = true;
      const finishCb = g.onFinish;
      const scores = g.scores.slice();
      let winner = null;
      if (g.playersCount > 1) {
        const best = Math.max(...scores);
        const topPlayers = scores.map((s, i) => (s === best ? i : -1)).filter(i => i >= 0);
        if (topPlayers.length === 1 && best > 0) winner = topPlayers[0];
      }
      const details = {
        adventure: true,
        multiplayer: g.playersCount > 1,
        winner,
        wins: g.wins.slice(),
        cleared: g.cleared,
        shapesDrawn: g.shapesDrawn.slice(),
        completed: g.cleared >= 1 || Math.max(...scores) > 0
      };
      finishCb?.(scores, details);
    }
  },

  draw(ctx, {w, h, cameraVisible}) {
    const g = game;
    if (!g || !w || !h) return;
    g.lastW = w;
    g.lastH = h;
    const unit = Math.min(w, h);
    ctx.save();

    // Small Magic painted-meadow backdrop / camera frame
    drawSmallMagicBackdrop(ctx, w, h, g, cameraVisible);

    // Subtle vertical golden rune dividers when 2+ players are racing side-by-side
    if (g.playersCount > 1) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 233, 138, 0.34)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 10]);
      for (let i = 1; i < g.playersCount; i++) {
        const x = (w * i) / g.playersCount;
        ctx.beginPath();
        ctx.moveTo(x, h * 0.14);
        ctx.lineTo(x, h * 0.84);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Draw each player's magic rune slot!
    const st = g.stage;
    if (st) {
      const tpl = st.tpl;
      for (let i = 0; i < st.slots.length; i++) {
        const slot = st.slots[i];
        const {cx, cy, radius} = patternLayoutForPlayer(i, g.playersCount, w, h);
        const pColor = wandColors[i % wandColors.length];

        // Soft arcane slate-indigo halo behind each rune so glowing gold/cyan lines pop cleanly!
        const halo = ctx.createRadialGradient(cx, cy, radius * 0.18, cx, cy, radius * 1.48);
        halo.addColorStop(0, cameraVisible ? 'rgba(18, 22, 42, 0.42)' : 'rgba(18, 26, 48, 0.48)');
        halo.addColorStop(0.7, cameraVisible ? 'rgba(18, 22, 42, 0.18)' : 'rgba(18, 26, 48, 0.22)');
        halo.addColorStop(1, 'rgba(18, 22, 42, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath(); ctx.arc(cx, cy, radius * 1.48, 0, tau); ctx.fill();

        // Rotating ancient stone-circle arcane ring
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(g.elapsed * (i % 2 === 0 ? 0.18 : -0.18));
        ctx.strokeStyle = slot.solved ? 'rgba(255, 233, 117, 0.72)' : 'rgba(255, 238, 175, 0.34)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 9]);
        ctx.beginPath(); ctx.arc(0, 0, radius * 1.16, 0, tau); ctx.stroke();
        ctx.restore();

        // Per-player zone label above rune in multiplayer
        if (g.playersCount > 1) {
          const lit = slot.checkpoints.filter(c => c.hit).length;
          const pct = slot.solved ? 100 : Math.min(99, Math.round((lit / Math.max(1, slot.checkpoints.length * COMPLETE_RATIO)) * 100));
          const tagY = cy - radius * 1.26;
          const tagText = slot.solved
            ? (slot.rank === 1 ? `👑 P${i + 1} 先画完 +${MULTI_WIN_POINTS}` : `✓ P${i + 1} 已完成`)
            : `P${i + 1} · ${pct}%`;
          ctx.save();
          const tfz = clamp(unit * 0.026, 11, 15);
          ctx.font = `850 ${tfz}px system-ui, "PingFang SC", sans-serif`;
          const tw = ctx.measureText(tagText).width + 22;
          panel(ctx, cx - tw * 0.5, tagY - 13, tw, 26, 13, 'rgba(18, 22, 36, 0.84)', slot.rank === 1 ? '#ffe970' : pColor);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = slot.rank === 1 ? '#fff49c' : '#f7f9ff';
          ctx.fillText(tagText, cx, tagY);
          ctx.restore();
        }

        const solvedAge = slot.solved ? Math.min(1, (g.elapsed - slot.solvedAt) / 0.85) : 0;
        const r = radius * (slot.solved ? 1 + Math.sin(solvedAge * Math.PI) * 0.10 : 1);

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Dashed rune template outline
        ctx.beginPath();
        tpl.verts.forEach(([vx, vy], idx) => {
          const px = cx + vx * r, py = cy + vy * r;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = slot.solved ? '#ffe970' : 'rgba(255, 248, 225, 0.42)';
        ctx.lineWidth = slot.solved ? Math.max(6, r * 0.095) : Math.max(4, r * 0.065);
        if (!slot.solved) ctx.setLineDash([10, 9]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Glowing illuminated segments between hit checkpoints
        const cps = slot.checkpoints;
        for (let k = 1; k < cps.length; k++) {
          if (!cps[k - 1].hit || !cps[k].hit) continue;
          const ax = cx + cps[k - 1].x * r, ay = cy + cps[k - 1].y * r;
          const bx = cx + cps[k].x * r, by = cy + cps[k].y * r;
          ctx.strokeStyle = slot.rank === 1 ? '#ffe970' : tpl.color;
          ctx.globalAlpha = 0.46;
          ctx.lineWidth = Math.max(10, r * 0.13);
          ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();

          ctx.strokeStyle = '#fff7bd';
          ctx.globalAlpha = 0.94;
          ctx.lineWidth = Math.max(4, r * 0.055);
          ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        }
        ctx.globalAlpha = 1;

        // Checkpoint pearls
        const dotR = clamp(r * 0.052, 4, 9);
        for (const cp of cps) {
          const px = cx + cp.x * r, py = cy + cp.y * r;
          if (cp.hit) {
            ellipse(ctx, px, py, dotR * 1.32, dotR * 1.32, '#ffffff', slot.rank === 1 ? '#ffe970' : tpl.color);
          } else {
            ctx.fillStyle = 'rgba(255, 250, 232, 0.55)';
            ctx.beginPath(); ctx.arc(px, py, dotR * 0.72, 0, tau); ctx.fill();
          }
        }

        // Orbiting golden fairy comet guide while this player is still tracing
        if (!slot.solved && cps.length >= 2) {
          const idxF = slot.guidePhase * (cps.length - 1);
          const i0 = Math.floor(idxF);
          const i1 = Math.min(cps.length - 1, i0 + 1);
          const t = idxF - i0;
          const gx = cx + (cps[i0].x + (cps[i1].x - cps[i0].x) * t) * r;
          const gy = cy + (cps[i0].y + (cps[i1].y - cps[i0].y) * t) * r;
          const gr = clamp(r * 0.095, 7, 14);
          const gg = ctx.createRadialGradient(gx, gy, 1, gx, gy, gr * 2.1);
          gg.addColorStop(0, '#ffffff');
          gg.addColorStop(0.5, tpl.color + 'cc');
          gg.addColorStop(1, tpl.color + '00');
          ctx.fillStyle = gg;
          ctx.beginPath(); ctx.arc(gx, gy, gr * 2.1, 0, tau); ctx.fill();
          drawMiniStar(ctx, gx, gy, gr, g.elapsed * 4, '#ffffff', 4);
        }

        // Waiting status stamp when this player finished early and waits for others!
        if (slot.solved && !st.allSolved && g.playersCount > 1) {
          const waitText = slot.rank === 1 ? '👑 先画完得分！等待队友…' : '✓ 已完成！等待其他玩家…';
          const wfz = clamp(unit * 0.025, 11, 15);
          ctx.font = `850 ${wfz}px system-ui, "PingFang SC", sans-serif`;
          const ww = ctx.measureText(waitText).width + 24;
          panel(ctx, cx - ww * 0.5, cy - 16, ww, 32, 16, 'rgba(20, 24, 38, 0.88)', '#ffe970');
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#fff5a6';
          ctx.fillText(waitText, cx, cy);
        }
        ctx.restore();
      }
    }

    // Expanding completion rings
    for (const ring of g.rings) {
      const t = 1 - ring.life / ring.maxLife;
      const rad = (ring.radius || unit * 0.2) * (0.9 + t * 0.65);
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(3, (1 - t) * 12);
      ctx.beginPath(); ctx.arc(ring.x * w, ring.y * h, rad, 0, tau); ctx.stroke();
      ctx.restore();
    }

    // Sparkling golden stardust particles
    for (const p of g.particles) {
      ctx.save();
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      drawMiniStar(ctx, p.x * w, p.y * h, p.size, p.rot, p.color, 4);
      ctx.restore();
    }

    // Active crooked wooden wands + glowing trails
    for (const wand of g.wands) {
      drawWandVisual(ctx, w, h, unit, wand, g.elapsed);
    }

    // Top HUD (Small Magic warm twilight-gold pills)
    const pad = clamp(unit * 0.022, 10, 18);
    const hudH = clamp(unit * 0.068, 30, 42);
    const fz = clamp(unit * 0.028, 12, 16);
    const remain = Math.max(0, Math.ceil(ROUND_SECONDS - g.elapsed));

    ctx.save();
    ctx.font = `800 ${fz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textBaseline = 'middle';

    const leftText = st ? `${st.encounter.icon} 第 ${g.cleared + 1} 关 · ${st.tpl.name}` : `🔮 第 ${g.cleared + 1} 关`;
    const leftW = Math.min(w * 0.42, ctx.measureText(leftText).width + 24);
    panel(ctx, pad, pad, leftW, hudH, hudH * 0.5, 'rgba(18, 22, 34, 0.84)', '#ffe97588');
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fff8e8';
    ctx.fillText(leftText, pad + 12, pad + hudH * 0.5, leftW - 24);

    const timerW = clamp(unit * 0.14, 58, 80);
    panel(ctx, w * 0.5 - timerW * 0.5, pad, timerW, hudH, hudH * 0.5, 'rgba(18, 22, 34, 0.88)', remain <= 10 ? '#ff6b6b' : '#ffe45e');
    ctx.textAlign = 'center';
    ctx.fillStyle = remain <= 10 ? '#ff7b7b' : '#ffe970';
    ctx.fillText(`${remain}s`, w * 0.5, pad + hudH * 0.5);

    const totalScore = g.scores.reduce((a, b) => a + b, 0);
    const rightText = g.playersCount > 1
      ? g.scores.map((s, i) => `P${i + 1}:${s}`).join(' · ')
      : `⭐ ${totalScore} 分`;
    const rightW = Math.min(w * 0.38, Math.max(96, ctx.measureText(rightText).width + 24));
    panel(ctx, w - pad - rightW, pad, rightW, hudH, hudH * 0.5, 'rgba(18, 22, 34, 0.84)', '#74e4ff88');
    ctx.textAlign = 'right';
    ctx.fillStyle = '#fff5b3';
    ctx.fillText(rightText, w - pad - 12, pad + hudH * 0.5, rightW - 24);

    // Bottom prompt card
    if (st) {
      const boxW = Math.min(w - pad * 2, clamp(unit * 0.72, 260, 460));
      const boxH = clamp(unit * 0.105, 44, 60);
      const bx = w * 0.5 - boxW * 0.5;
      const by = h - boxH - pad;
      panel(ctx, bx, by, boxW, boxH, 16, 'rgba(18, 22, 34, 0.86)', st.allSolved ? '#ffe970' : st.tpl.color);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fffaf0';
      ctx.font = `850 ${clamp(unit * 0.030, 13, 18)}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;

      let promptLine = '';
      let pct = 0;
      if (g.playersCount === 1) {
        const slot = st.slots[0];
        const lit = slot.checkpoints.filter(c => c.hit).length;
        pct = slot.solved ? 100 : Math.min(99, Math.round((lit / Math.max(1, slot.checkpoints.length * COMPLETE_RATIO)) * 100));
        promptLine = slot.solved ? `✨ ${st.tpl.name} 施法成功！` : `🪄 用魔杖画出：${st.tpl.name}（${pct}%）`;
      } else {
        const doneCount = st.slots.filter(s => s.solved).length;
        pct = Math.round((doneCount / g.playersCount) * 100);
        promptLine = st.allSolved
          ? `✨ 全员完成「${st.tpl.name}」！即将进入下一关`
          : st.firstWinnerId !== null
            ? `👑 P${st.firstWinnerId + 1} 率先得分！等待其余玩家画完（${doneCount}/${g.playersCount}）`
            : `🪄 ${g.playersCount}人竞速画出「${st.tpl.name}」· 先画完得分！`;
      }
      ctx.fillText(promptLine, w * 0.5, by + boxH * 0.36, boxW - 24);
      const barW = boxW - 32;
      const barH = 7;
      const barX = bx + 16;
      const barY = by + boxH - 14;
      panel(ctx, barX, barY, barW, barH, 3.5, 'rgba(255, 255, 255, 0.18)');
      if (pct > 0) {
        panel(ctx, barX, barY, Math.max(8, barW * (pct / 100)), barH, 3.5, st.allSolved ? '#ffe970' : st.tpl.color);
      }
    }

    // Floating celebration banner
    if (g.banner && g.elapsed - g.banner.at < 1.35) {
      const age = (g.elapsed - g.banner.at) / 1.35;
      const by = h * 0.17 - unit * 0.04 * age;
      const bfz = clamp(unit * 0.038, 15, 24);
      ctx.globalAlpha = 1 - age * age;
      ctx.font = `900 ${bfz}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const bw = Math.min(w - 24, ctx.measureText(g.banner.text).width + 36);
      panel(ctx, w * 0.5 - bw * 0.5, by - bfz * 0.9, bw, bfz * 1.8, bfz * 0.9, 'rgba(20, 22, 38, 0.92)', '#ffe970');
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
    const nx = clamp(x, 0.03, 0.97);
    const ny = clamp(y, 0.06, 0.94);
    // In multiplayer demo mode, route pointer directly to whichever player column it touches!
    const slotId = g.playersCount > 1
      ? clamp(Math.floor(nx * g.playersCount), 0, g.playersCount - 1)
      : id;
    const wand = g.wands[slotId] || g.wands[0];
    if (!wand) return;
    wand.active = true;
    wand.prevTip = tap ? {x: nx, y: ny} : {x: wand.tip.x, y: wand.tip.y};
    wand.tip = {x: nx, y: ny};
    wand.hand = {x: clamp(nx + 0.05, 0.03, 0.97), y: clamp(ny + 0.10, 0.06, 0.97)};
    wand.trail.push({x: nx, y: ny, t: g.elapsed});
    if (wand.trail.length > 26) wand.trail.shift();
    if (tap || Math.random() < 0.4) spawnSparkles(g, nx, ny, wand.color, tap ? 5 : 1, 0.12);
    traceCheckpoints(g, wand, g.lastW, g.lastH);
  },

  action(id = 0, move = 'trace') {
    const g = game;
    if (!g || g.finished || !g.stage) return;
    if (move === 'skip') {
      g.combo = 0;
      nextShuffledPattern(g);
      return;
    }
    const wand = g.wands[id] || g.wands[0];
    const slot = g.stage.slots[wand.id];
    if (!slot || slot.solved) return;
    const {cx, cy, radius} = patternLayoutForPlayer(wand.id, g.playersCount, g.lastW, g.lastH);
    const unlit = slot.checkpoints.filter(c => !c.hit);
    const batch = Math.max(4, Math.ceil(slot.checkpoints.length * 0.30));
    const slice = unlit.slice(0, batch);
    wand.active = true;
    for (const cp of slice) {
      const nx = clamp((cx + cp.x * radius) / g.lastW, 0.03, 0.97);
      const ny = clamp((cy + cp.y * radius) / g.lastH, 0.06, 0.94);
      wand.prevTip = {x: wand.tip.x, y: wand.tip.y};
      wand.tip = {x: nx, y: ny};
      wand.hand = {x: clamp(nx + 0.05, 0.03, 0.97), y: clamp(ny + 0.10, 0.06, 0.97)};
      wand.trail.push({x: nx, y: ny, t: g.elapsed});
      if (wand.trail.length > 26) wand.trail.shift();
      traceCheckpoints(g, wand, g.lastW, g.lastH);
      if (slot.solved) break;
    }
  },

  get scores() {
    return game ? game.scores.slice() : [];
  },

  stop() {
    game = null;
  }
};
