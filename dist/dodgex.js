import {panel} from './canvas-shapes.js';
import {drawSantaHat, drawPlayerSantaHats} from './festive.js?v=1';

// Dodge the X (躲避红叉):
// - Camera opens -> 3-2-1 countdown -> 3 random striped X hazard blocks appear -> 5-second countdown
// - At 0s: flash + DSLR camera shutter snaps a frozen photo of the live camera feed (or demo room)
// - Players whose bodies in the frozen photo are covered by any of the 3 X blocks lose (OUT!);
//   players who dodged all 3 X blocks score +1 (SAFE!) and advance to the next round!
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

const PLAYER_COLORS = ['#ff5436', '#1484ff', '#22c55e', '#9333ea'];
const PLAYER_LABELS = ['P1', 'P2', 'P3', 'P4'];

const INTRO_SECONDS = 3.0;
const DODGE_SECONDS = 5.0;
const REVIEW_SECONDS = 3.8;

let game = null;

// Compute normalized half-extents of a square X box at aspect (w, h)
export function getBoxExtents(w, h) {
  const safeW = Math.max(1, w || 1280);
  const safeH = Math.max(1, h || 720);
  const px = clamp(Math.min(safeW, safeH) * 0.165, 62, 148);
  return {px, halfW: (px * 0.5) / safeW, halfH: (px * 0.5) / safeH};
}

// Spawn 3 random non-overlapping X boxes distributed across the active play zone
export function spawnThreeXBoxes(w = 1280, h = 720, rng = Math.random) {
  const {halfW, halfH} = getBoxExtents(w, h);
  const minX = Math.max(0.14, halfW + 0.04);
  const maxX = Math.min(0.86, 1 - halfW - 0.04);
  const minY = Math.max(0.26, halfH + 0.14);
  const maxY = Math.min(0.82, 1 - halfH - 0.05);

  const boxes = [];
  for (let i = 0; i < 3; i++) {
    let best = null;
    let bestSep = -1;
    for (let attempt = 0; attempt < 36; attempt++) {
      const cx = minX + rng() * Math.max(0.05, maxX - minX);
      const cy = minY + rng() * Math.max(0.05, maxY - minY);
      let minDist = Infinity;
      for (const b of boxes) {
        const dx = (cx - b.x) / Math.max(0.01, halfW * 2);
        const dy = (cy - b.y) / Math.max(0.01, halfH * 2);
        minDist = Math.min(minDist, Math.hypot(dx, dy));
      }
      if (minDist >= 1.18) {
        best = {x: cx, y: cy, id: i, pop: 0};
        break;
      }
      if (minDist > bestSep) {
        bestSep = minDist;
        best = {x: cx, y: cy, id: i, pop: 0};
      }
    }
    boxes.push(best || {x: 0.25 + i * 0.25, y: 0.52, id: i, pop: 0});
  }
  return boxes;
}

function rectsOverlap(ax1, ay1, ax2, ay2, bx1, by1, bx2, by2) {
  return ax1 <= bx2 && ax2 >= bx1 && ay1 <= by2 && ay2 >= by1;
}

// Pure hit evaluation: returns whether a player's body in the photo is covered by any of the 3 X boxes.
// Checks multi-point body landmarks (head, shoulders, torso center, elbows, hips, hands) AND head/torso bounds.
export function evaluateDodgeXHit(player, boxes, w = 1280, h = 720) {
  if (!player || !Array.isArray(boxes) || !boxes.length) {
    return {hit: false, boxIndex: -1, hitPoint: null};
  }
  const {halfW, halfH} = getBoxExtents(w, h);
  // Slight inner inset (0.90) ensures a hit feels visually fair and unmistakable on the photo
  const hitHW = halfW * 0.90;
  const hitHH = halfH * 0.90;

  const samplePts = [];
  const addPt = (pt, minScore = 0.35) => {
    if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y) && (pt.score == null || pt.score >= minScore)) {
      samplePts.push({x: pt.x, y: pt.y});
    }
  };

  addPt(player.nose, 0.30);
  addPt(player.leftShoulder, 0.32);
  addPt(player.rightShoulder, 0.32);
  addPt(player.leftElbow, 0.38);
  addPt(player.rightElbow, 0.38);
  addPt(player.leftHip, 0.35);
  addPt(player.rightHip, 0.35);
  addPt(player.leftHand, 0.45);
  addPt(player.rightHand, 0.45);
  addPt(player.center, 0);

  // Derive anatomical head + torso bounding boxes from pose measurements (catches X squarely covering chest/head)
  const bodyRects = [];
  const c = player.center;
  const bodyH = Math.max(0.11, player.height || 0.22);
  const bodyW = Math.max(0.075, player.width || bodyH * 0.56);
  if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) {
    bodyRects.push({
      x1: c.x - bodyW * 0.48,
      y1: c.y - bodyH * 0.55,
      x2: c.x + bodyW * 0.48,
      y2: c.y + bodyH * 0.52
    });
    // Mid-chest & upper-torso points
    samplePts.push({x: c.x, y: c.y - bodyH * 0.28});
    samplePts.push({x: c.x, y: c.y + bodyH * 0.22});
  }
  if (player.nose && (player.nose.score == null || player.nose.score >= 0.30)) {
    const hr = Math.max(0.032, bodyW * 0.32);
    bodyRects.push({
      x1: player.nose.x - hr,
      y1: player.nose.y - hr * 1.15,
      x2: player.nose.x + hr,
      y2: player.nose.y + hr * 1.05
    });
  }

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const bx1 = b.x - hitHW, bx2 = b.x + hitHW;
    const by1 = b.y - hitHH, by2 = b.y + hitHH;
    for (const pt of samplePts) {
      if (pt.x >= bx1 && pt.x <= bx2 && pt.y >= by1 && pt.y <= by2) {
        return {hit: true, boxIndex: i, hitPoint: {x: pt.x, y: pt.y}};
      }
    }
    for (const r of bodyRects) {
      if (rectsOverlap(r.x1, r.y1, r.x2, r.y2, bx1, by1, bx2, by2)) {
        return {
          hit: true,
          boxIndex: i,
          hitPoint: {x: clamp(b.x, r.x1, r.x2), y: clamp(b.y, r.y1, r.y2)}
        };
      }
    }
  }
  return {hit: false, boxIndex: -1, hitPoint: null};
}

function makeDemoAvatars(count) {
  const list = [];
  for (let i = 0; i < count; i++) {
    const baseX = count === 1 ? 0.50 : (0.20 + (i / Math.max(1, count - 1)) * 0.60);
    list.push({
      id: i,
      x: baseX,
      targetX: baseX,
      y: 0.62,
      targetY: 0.62,
      crouch: 0,
      jump: 0,
      jumpVy: 0
    });
  }
  return list;
}

function demoAvatarToPlayer(av) {
  const h = av.crouch > 0.3 ? 0.14 : 0.25;
  const w = 0.095;
  const cy = clamp(av.y - av.jump * 0.18 + av.crouch * 0.11, 0.22, 0.86);
  const cx = clamp(av.x, 0.08, 0.92);
  const headY = cy - h * 0.64;
  return {
    id: av.id,
    center: {x: cx, y: cy},
    height: h,
    width: w,
    nose: {x: cx, y: headY, score: 1},
    leftShoulder: {x: cx - w * 0.5, y: cy - h * 0.36, score: 1},
    rightShoulder: {x: cx + w * 0.5, y: cy - h * 0.36, score: 1},
    leftElbow: {x: cx - w * 0.72, y: cy - h * 0.05, score: 1},
    rightElbow: {x: cx + w * 0.72, y: cy - h * 0.05, score: 1},
    leftHand: {x: cx - w * 0.85, y: cy + h * 0.12, score: 1},
    rightHand: {x: cx + w * 0.85, y: cy + h * 0.12, score: 1},
    leftHip: {x: cx - w * 0.36, y: cy + h * 0.38, score: 1},
    rightHip: {x: cx + w * 0.36, y: cy + h * 0.38, score: 1}
  };
}

function startNextRound(g, w, h) {
  g.round += 1;
  g.phase = 'intro';
  g.timer = INTRO_SECONDS;
  g.lastBeepSec = 4;
  g.boxes = [];
  g.roundResults = [];
  g.snapCanvas = null;
  g.flashT = 0;
  g.overlapBoxes = new Set();
  g.banner = g.round === 1 ? '准备躲避红叉！' : `第 ${g.round} 局！准备躲避！`;
  g.lastW = w || g.lastW || 1280;
  g.lastH = h || g.lastH || 720;
}

// Draw cozy stylized living-room scene in Demo mode (matches viral TV room vibe in IMG_6818.png)
function drawDemoRoom(ctx, w, h, g, players) {
  const wallGrad = ctx.createLinearGradient(0, 0, 0, h * 0.68);
  wallGrad.addColorStop(0, '#f0e6d2');
  wallGrad.addColorStop(1, '#dfd1b8');
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, w, h * 0.68);

  // Subtle wall window glow + picture frame
  ctx.fillStyle = '#fff9eb';
  ctx.fillRect(w * 0.08, h * 0.12, w * 0.14, h * 0.22);
  ctx.strokeStyle = '#c4a982';
  ctx.lineWidth = 4;
  ctx.strokeRect(w * 0.08, h * 0.12, w * 0.14, h * 0.22);

  // Warm wood floor
  const floorGrad = ctx.createLinearGradient(0, h * 0.66, 0, h);
  floorGrad.addColorStop(0, '#cbb392');
  floorGrad.addColorStop(1, '#a98d68');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, h * 0.66, w, h * 0.34);

  // Cozy left sofa & right cabinet silhouettes
  ctx.fillStyle = '#b9c1cc';
  panel(ctx, w * 0.02, h * 0.56, w * 0.25, h * 0.22, 16);
  ctx.fill();
  ctx.fillStyle = '#9aa5b5';
  panel(ctx, w * 0.02, h * 0.52, w * 0.06, h * 0.26, 12);
  ctx.fill();

  ctx.fillStyle = '#d47353';
  panel(ctx, w * 0.76, h * 0.54, w * 0.20, h * 0.22, 10);
  ctx.fill();

  // Draw animated player avatars
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    const alive = g.alive[i];
    if (!alive && g.phase !== 'review') continue;
    const cx = p.center.x * w;
    const cy = p.center.y * h;
    const bh = p.height * h;
    const bw = p.width * w;
    const col = PLAYER_COLORS[i % PLAYER_COLORS.length];

    ctx.save();
    // Ground shadow
    ctx.fillStyle = 'rgba(20, 28, 45, 0.22)';
    ctx.beginPath();
    ctx.ellipse(cx, Math.min(h * 0.88, cy + bh * 0.62), bw * 0.65, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    // Limbs
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(8, bw * 0.22);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.leftShoulder.x * w, p.leftShoulder.y * h);
    ctx.lineTo(p.leftElbow.x * w, p.leftElbow.y * h);
    ctx.lineTo(p.leftHand.x * w, p.leftHand.y * h);
    ctx.moveTo(p.rightShoulder.x * w, p.rightShoulder.y * h);
    ctx.lineTo(p.rightElbow.x * w, p.rightElbow.y * h);
    ctx.lineTo(p.rightHand.x * w, p.rightHand.y * h);
    // Legs
    ctx.moveTo(p.leftHip.x * w, p.leftHip.y * h);
    ctx.lineTo((p.leftHip.x - 0.015) * w, Math.min(h * 0.90, p.leftHip.y * h + bh * 0.42));
    ctx.moveTo(p.rightHip.x * w, p.rightHip.y * h);
    ctx.lineTo((p.rightHip.x + 0.015) * w, Math.min(h * 0.90, p.rightHip.y * h + bh * 0.42));
    ctx.stroke();

    // Torso
    ctx.fillStyle = col;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.5;
    panel(ctx, cx - bw * 0.52, cy - bh * 0.42, bw * 1.04, bh * 0.82, Math.min(18, bw * 0.35));
    ctx.fill();
    ctx.stroke();

    // Head
    const headR = Math.max(15, bw * 0.38);
    ctx.fillStyle = '#ffe0bd';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(p.nose.x * w, p.nose.y * h, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cute eyes + Santa Hat + P-badge
    ctx.fillStyle = '#1b2432';
    ctx.beginPath();
    ctx.arc(p.nose.x * w - headR * 0.32, p.nose.y * h - headR * 0.08, 3, 0, Math.PI * 2);
    ctx.arc(p.nose.x * w + headR * 0.32, p.nose.y * h - headR * 0.08, 3, 0, Math.PI * 2);
    ctx.fill();

    drawSantaHat(ctx, p.nose.x * w, p.nose.y * h - headR * 0.78, headR * 2.35, 0.06, g.elapsed || 0, i * 1.4);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(PLAYER_LABELS[i], cx, cy);
    ctx.restore();
  }
}

// Capture the exact freeze-frame photo (from live <video> in camera mode, or stylized room in demo mode)
function capturePhotoSnapshot(g, frame, activePlayers) {
  if (typeof document === 'undefined') return null;
  const sw = Math.max(320, Math.min(960, Math.round(frame.w || 800)));
  const sh = Math.max(180, Math.min(540, Math.round(frame.h || 450)));
  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const sctx = c.getContext('2d');
  if (!sctx) return null;

  const cam = frame.cameraEl;
  if (frame.cameraVisible && cam && cam.readyState >= 2 && cam.videoWidth > 0 && cam.videoHeight > 0) {
    const vw = cam.videoWidth;
    const vh = cam.videoHeight;
    const srcAspect = vw / vh;
    const dstAspect = sw / sh;
    let sx = 0, sy = 0, sWidth = vw, sHeight = vh;
    if (srcAspect > dstAspect) {
      sWidth = vh * dstAspect;
      sx = (vw - sWidth) * 0.5;
    } else if (srcAspect < dstAspect) {
      sHeight = vw / dstAspect;
      sy = (vh - sHeight) * 0.5;
    }
    sctx.save();
    if (g.mirror) {
      sctx.translate(sw, 0);
      sctx.scale(-1, 1);
    }
    sctx.drawImage(cam, sx, sy, sWidth, sHeight, 0, 0, sw, sh);
    sctx.restore();
    // Preserve every player's festive Santa Hat inside the frozen Polaroid photo!
    drawPlayerSantaHats(sctx, activePlayers, {x: 0, y: 0, w: sw, h: sh}, g.elapsed || 0, {smooth: false});
  } else {
    drawDemoRoom(sctx, sw, sh, g, activePlayers);
  }
  return c;
}

// Draw a striped hazard X box inspired directly by IMG_6818.png (GPU-friendly flat strokes)
function drawHazardXBox(ctx, box, px, w, h, {urgent = false, dangerHit = false, pop = 1, pulse = 0} = {}) {
  const cx = box.x * w;
  const cy = box.y * h;
  const scale = clamp(pop, 0.01, 1.18) * (1 + pulse * 0.04);
  const size = px * scale;
  const half = size * 0.5;
  const rad = Math.max(12, size * 0.14);

  ctx.save();
  ctx.translate(cx, cy);

  // Soft outer glow halo via crisp translucent layered ring
  ctx.fillStyle = dangerHit
    ? 'rgba(255, 36, 94, 0.38)'
    : (urgent ? 'rgba(255, 72, 120, 0.28)' : 'rgba(56, 189, 255, 0.24)');
  panel(ctx, -half - 9, -half - 9, size + 18, size + 18, rad + 6);
  ctx.fill();

  // Outer striped hazard border
  ctx.save();
  panel(ctx, -half, -half, size, size, rad);
  ctx.clip();

  ctx.fillStyle = dangerHit ? '#ff245e' : '#1877ff';
  ctx.fillRect(-half, -half, size, size);

  // Crisp diagonal cyan/white warning stripes
  ctx.strokeStyle = dangerHit ? '#ff9eb8' : '#6be3ff';
  ctx.lineWidth = Math.max(8, size * 0.095);
  const step = Math.max(18, size * 0.20);
  for (let d = -size * 1.4; d < size * 1.4; d += step) {
    ctx.beginPath();
    ctx.moveTo(d - half, -half - 8);
    ctx.lineTo(d + half, half + 8);
    ctx.stroke();
  }
  ctx.restore();

  // Crisp white outer border
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = dangerHit ? 5.5 : 3.8;
  panel(ctx, -half, -half, size, size, rad);
  ctx.stroke();

  // Inner dark translucent glass panel so the pink-red X pops clearly over any room background
  const inset = Math.max(7, size * 0.11);
  const inner = size - inset * 2;
  ctx.fillStyle = dangerHit ? 'rgba(72, 10, 28, 0.78)' : 'rgba(14, 34, 78, 0.72)';
  ctx.strokeStyle = dangerHit ? '#ff85a8' : '#8ae8ff';
  ctx.lineWidth = 2.2;
  panel(ctx, -inner * 0.5, -inner * 0.5, inner, inner, Math.max(6, rad * 0.6));
  ctx.fill();
  ctx.stroke();

  // Bold hot pink-red X with crisp white outline (matches IMG_6818.png!)
  const arm = inner * 0.30;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(10, size * 0.165);
  ctx.beginPath();
  ctx.moveTo(-arm, -arm); ctx.lineTo(arm, arm);
  ctx.moveTo(arm, -arm); ctx.lineTo(-arm, arm);
  ctx.stroke();

  ctx.strokeStyle = dangerHit ? '#ff1756' : '#ff337a';
  ctx.lineWidth = Math.max(6.5, size * 0.115);
  ctx.beginPath();
  ctx.moveTo(-arm, -arm); ctx.lineTo(arm, arm);
  ctx.moveTo(arm, -arm); ctx.lineTo(-arm, arm);
  ctx.stroke();

  // Live danger warning tag when someone is currently touching this X
  if (dangerHit) {
    const tagW = Math.max(84, size * 0.78);
    ctx.fillStyle = '#ff1756';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    panel(ctx, -tagW * 0.5, -half - 28, tagW, 24, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 13px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚠️ 遮到了！', 0, -half - 16);
  }

  ctx.restore();
}

// Draw giant TV-party comic countdown number (white fill + thick electric blue/pink stroke, matching IMG_6818.png!)
function drawComicCountdown(ctx, text, cx, cy, fontSize, strokeColor, popT = 1) {
  const s = 0.85 + Math.sin(clamp(popT, 0, 1) * Math.PI) * 0.24;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.font = `900 ${Math.round(fontSize)}px system-ui, "PingFang SC", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(10, fontSize * 0.13);
  ctx.strokeStyle = strokeColor;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function drawTopScoreboard(ctx, w, g) {
  ctx.save();
  const count = g.playerCount;
  const pillW = count > 2 ? 64 : 74;
  const pillH = 44;
  const topY = 12;

  // Center brand & round pill
  const centerW = 200;
  ctx.fillStyle = 'rgba(11, 18, 36, 0.78)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = 2;
  panel(ctx, w * 0.5 - centerW * 0.5, topY, centerW, pillH, 22);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 15px system-ui, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`🚨 DODGE THE X · 第 ${g.round} 局`, w * 0.5, topY + pillH * 0.5 + 0.5);

  // Flanking colorful score badges (matching IMG_6818.png top orange/blue rounded counters!)
  for (let i = 0; i < count; i++) {
    const isLeft = i % 2 === 0;
    const slot = Math.floor(i / 2);
    const x = isLeft
      ? w * 0.5 - centerW * 0.5 - 14 - pillW - slot * (pillW + 10)
      : w * 0.5 + centerW * 0.5 + 14 + slot * (pillW + 10);
    const alive = g.alive[i];

    ctx.fillStyle = alive ? PLAYER_COLORS[i % PLAYER_COLORS.length] : '#475569';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    panel(ctx, x, topY, pillW, pillH, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(alive ? String(g.scores[i]) : '✕', x + pillW * 0.5, topY + pillH * 0.5 + 1);

    // Compact P1..P4 mini label below badge
    ctx.fillStyle = 'rgba(11, 18, 36, 0.78)';
    panel(ctx, x + pillW * 0.5 - 16, topY + pillH + 3, 32, 16, 8);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '800 10px system-ui, sans-serif';
    ctx.fillText(PLAYER_LABELS[i], x + pillW * 0.5, topY + pillH + 11.5);
  }
  ctx.restore();
}

export const dodgeXGame = {
  get scores() {
    return game ? [...game.scores] : [];
  },

  get _stateForTest() {
    if (!game) return null;
    return {
      phase: game.phase,
      round: game.round,
      timer: game.timer,
      boxes: game.boxes.map(b => ({x: b.x, y: b.y, id: b.id})),
      alive: [...game.alive],
      scores: [...game.scores],
      roundResults: game.roundResults.map(r => ({...r})),
      finished: game.finished
    };
  },

  async start(opts) {
    const count = clamp(Number(opts.players) || 1, 1, 4);
    game = {
      playerCount: count,
      mode: opts.mode || 'camera',
      mirror: opts.camera === 'user' ? true : opts.rearMirror === 'mirror',
      onSfx: opts.onSfx,
      onFinish: opts.onFinish,
      scores: new Array(count).fill(0),
      alive: new Array(count).fill(true),
      eliminatedRound: new Array(count).fill(0),
      round: 0,
      phase: 'intro',
      timer: INTRO_SECONDS,
      elapsed: 0,
      lastBeepSec: 4,
      boxes: [],
      overlapBoxes: new Set(),
      roundResults: [],
      snapCanvas: null,
      flashT: 0,
      banner: '准备躲避红叉！',
      finished: false,
      lastW: 1280,
      lastH: 720,
      lastPlayers: [],
      demoAvatars: makeDemoAvatars(count)
    };
    startNextRound(game, 1280, 720);
  },

  stop() {
    if (game) game.snapCanvas = null;
    game = null;
  },

  pause() {},
  resume() {},

  action(playerIndex, act) {
    if (!game || game.mode !== 'demo') return;
    const av = game.demoAvatars[clamp(playerIndex || 0, 0, game.demoAvatars.length - 1)];
    if (!av) return;
    if (act === 'left') av.targetX = clamp(av.targetX - 0.16, 0.10, 0.90);
    else if (act === 'right') av.targetX = clamp(av.targetX + 0.16, 0.10, 0.90);
    else if (act === 'duck') {
      av.crouch = av.crouch > 0.5 ? 0 : 1;
      av.targetY = av.crouch > 0.5 ? 0.78 : 0.62;
    } else if (act === 'jump') {
      av.crouch = 0;
      av.targetY = 0.62;
      av.jumpVy = 2.4;
    }
  },

  tap(nx, ny, playerIndex = 0) {
    if (!game || game.mode !== 'demo') return;
    const av = game.demoAvatars[clamp(playerIndex || 0, 0, game.demoAvatars.length - 1)];
    if (!av) return;
    av.targetX = clamp(nx, 0.08, 0.92);
    av.targetY = clamp(ny, 0.28, 0.84);
    av.crouch = ny > 0.70 ? 1 : 0;
  },

  pointer(nx, ny, playerIndex = 0) {
    this.tap(nx, ny, playerIndex);
  },

  update(frame) {
    if (!game || game.finished) return;
    const dt = clamp(frame.dt || 0.016, 0, 0.1);
    const w = frame.w || game.lastW || 1280;
    const h = frame.h || game.lastH || 720;
    game.lastW = w;
    game.lastH = h;
    game.elapsed += dt;
    if (game.flashT > 0) game.flashT = Math.max(0, game.flashT - dt * 2.8);

    // Update demo avatars smoothly when in Demo mode
    let activePlayers;
    if (game.mode === 'demo') {
      const k = 1 - Math.exp(-11 * dt);
      for (const av of game.demoAvatars) {
        av.x += (av.targetX - av.x) * k;
        av.y += (av.targetY - av.y) * k;
        if (av.jump > 0 || av.jumpVy > 0) {
          av.jump += av.jumpVy * dt;
          av.jumpVy -= 7.2 * dt;
          if (av.jump <= 0) { av.jump = 0; av.jumpVy = 0; }
        }
      }
      activePlayers = game.demoAvatars.map(demoAvatarToPlayer);
    } else {
      activePlayers = frame.players || [];
    }
    game.lastPlayers = activePlayers;

    // Phase 1: 3-2-1 Intro Countdown
    if (game.phase === 'intro') {
      game.timer -= dt;
      const sec = Math.ceil(Math.max(0, game.timer));
      if (sec >= 1 && sec < game.lastBeepSec) {
        game.lastBeepSec = sec;
        game.onSfx?.('tick', 0);
      }
      if (game.timer <= 0) {
        game.phase = 'dodge';
        game.timer = DODGE_SECONDS;
        game.lastBeepSec = 6;
        game.boxes = spawnThreeXBoxes(w, h);
        game.banner = '快躲开 3 个红叉！5 秒后拍照！';
        game.onSfx?.('clear', 0);
      }
      return;
    }

    // Phase 2: 3 Random X Appear + 5-Second Dodge Countdown
    if (game.phase === 'dodge') {
      game.timer -= dt;
      for (const b of game.boxes) {
        b.pop = Math.min(1, (b.pop || 0) + dt * 5.5);
      }

      // Live overlap warning so players immediately see if they're inside an X
      const overlaps = new Set();
      for (let i = 0; i < game.playerCount; i++) {
        if (!game.alive[i]) continue;
        const p = activePlayers.find(pl => pl.id === i) || activePlayers[i];
        if (!p) continue;
        const res = evaluateDodgeXHit(p, game.boxes, w, h);
        if (res.hit) overlaps.add(res.boxIndex);
      }
      game.overlapBoxes = overlaps;

      const sec = Math.ceil(Math.max(0, game.timer));
      if (sec >= 1 && sec < game.lastBeepSec) {
        game.lastBeepSec = sec;
        game.onSfx?.('tick', sec <= 2 ? 1 : 0);
      }

      // Time's up -> SNAP PHOTO & JUDGE!
      if (game.timer <= 0) {
        game.phase = 'review';
        game.timer = REVIEW_SECONDS;
        game.flashT = 1.0;
        game.snapCanvas = capturePhotoSnapshot(game, frame, activePlayers);
        game.onSfx?.('shutter', 0);

        const results = [];
        let anyHit = false;
        let anySafe = false;
        const hitBoxes = new Set();

        for (let i = 0; i < game.playerCount; i++) {
          if (!game.alive[i]) {
            results.push({id: i, alreadyOut: true, hit: false, boxIndex: -1, pos: null});
            continue;
          }
          const p = activePlayers.find(pl => pl.id === i) || activePlayers[i] || null;
          const verdict = evaluateDodgeXHit(p, game.boxes, w, h);
          const pos = p?.nose && (p.nose.score == null || p.nose.score >= 0.30)
            ? {x: p.nose.x, y: p.nose.y}
            : (p?.center ? {x: p.center.x, y: p.center.y} : null);

          if (verdict.hit) {
            anyHit = true;
            hitBoxes.add(verdict.boxIndex);
            game.alive[i] = false;
            game.eliminatedRound[i] = game.round;
            results.push({id: i, hit: true, boxIndex: verdict.boxIndex, pos: verdict.hitPoint || pos});
          } else {
            anySafe = true;
            game.scores[i] += 1;
            results.push({id: i, hit: false, boxIndex: -1, pos});
          }
        }
        game.roundResults = results;
        game.overlapBoxes = hitBoxes;

        if (anyHit) {
          game.onSfx?.('miss', 0);
          const caughtLabels = results.filter(r => r.hit).map(r => PLAYER_LABELS[r.id]).join('、');
          game.banner = game.playerCount === 1
            ? '📸 抓拍判定：被红叉遮到了！输了！'
            : `📸 抓拍判定：${caughtLabels} 被红叉遮到出局！`;
        } else if (anySafe) {
          game.onSfx?.('star', 0);
          game.banner = '📸 抓拍判定：全部安全躲过！+1 分！';
        }
      }
      return;
    }

    // Phase 3: Frozen Photo Showcase & Verdict -> Next Round or Game Over
    if (game.phase === 'review') {
      game.timer -= dt;
      if (game.timer <= 0) {
        const survivors = [];
        for (let i = 0; i < game.playerCount; i++) {
          if (game.alive[i]) survivors.push(i);
        }

        const shouldEnd = game.playerCount === 1
          ? survivors.length === 0
          : survivors.length <= 1;

        if (shouldEnd) {
          game.finished = true;
          const winner = game.playerCount > 1 && survivors.length === 1 ? survivors[0] : null;
          const caughtIds = game.roundResults.filter(r => r.hit).map(r => r.id);
          game.onFinish?.([...game.scores], {
            dodgeX: true,
            completed: game.playerCount > 1 ? winner !== null : false,
            multiplayer: game.playerCount > 1,
            winner,
            caughtIds,
            rounds: game.round,
            survivedRounds: Math.max(...game.scores)
          });
        } else {
          startNextRound(game, w, h);
        }
      }
    }
  },

  draw(ctx, frame) {
    if (!game) return;
    const w = frame.w || 1280;
    const h = frame.h || 720;
    const {px} = getBoxExtents(w, h);

    // Background: live camera feed is already underneath in camera mode; draw stylized room in demo mode!
    if (!frame.cameraVisible && game.phase !== 'review') {
      drawDemoRoom(ctx, w, h, game, game.lastPlayers);
    }

    // Phase 3: Render Frozen Polaroid Photo Frame with X Boxes & Hit/Safe Stamps!
    if (game.phase === 'review') {
      ctx.fillStyle = 'rgba(6, 10, 22, 0.84)';
      ctx.fillRect(0, 0, w, h);

      // Polaroid frame bounds (keeps exact aspect ratio so normalized X & player coords align 1:1!)
      const padX = Math.max(18, w * 0.055);
      const topBar = 72;
      const botBar = 58;
      const availW = Math.max(160, w - padX * 2);
      const availH = Math.max(120, h - topBar - botBar);
      const scale = Math.min(availW / w, availH / h);
      const fw = w * scale;
      const fh = h * scale;
      const fx = (w - fw) * 0.5;
      const fy = topBar + (availH - fh) * 0.5;

      // White Polaroid outer frame
      ctx.fillStyle = '#f8fafc';
      panel(ctx, fx - 10, fy - 10, fw + 20, fh + 42, 16);
      ctx.fill();

      // Clip & draw frozen photograph + exact X overlays + hit/safe stamps in scaled photo space
      ctx.save();
      panel(ctx, fx, fy, fw, fh, 10);
      ctx.clip();
      ctx.translate(fx, fy);
      ctx.scale(scale, scale);

      if (game.snapCanvas) {
        ctx.drawImage(game.snapCanvas, 0, 0, w, h);
      } else {
        drawDemoRoom(ctx, w, h, game, game.lastPlayers);
      }

      // Draw the 3 X boxes in their exact frozen snapshot positions
      const pulse = Math.sin(game.elapsed * 14) * 0.5 + 0.5;
      for (const b of game.boxes) {
        drawHazardXBox(ctx, b, px, w, h, {
          dangerHit: game.overlapBoxes.has(b.id),
          pop: 1,
          pulse: game.overlapBoxes.has(b.id) ? pulse : 0
        });
      }

      // Pin clear SAFE / OUT verdict badges onto every player in the frozen photo!
      for (const res of game.roundResults) {
        if (res.alreadyOut || !res.pos) continue;
        const pxX = clamp(res.pos.x * w, 72, w - 72);
        const pxY = clamp(res.pos.y * h, 46, h - 46);

        if (res.hit) {
          // Dramatic pulsing red target ring over caught player
          ctx.strokeStyle = '#ff1756';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(pxX, pxY, 34 + pulse * 6, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = '#ff1756';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          panel(ctx, pxX - 66, pxY - 64, 132, 34, 17);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = '900 16px system-ui, "PingFang SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`❌ ${PLAYER_LABELS[res.id]} 输了！`, pxX, pxY - 47);
        } else {
          ctx.fillStyle = '#16a34a';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          panel(ctx, pxX - 64, pxY - 58, 128, 32, 16);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = '900 15px system-ui, "PingFang SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`✅ ${PLAYER_LABELS[res.id]} 安全`, pxX, pxY - 42);
        }
      }
      ctx.restore();

      // Polaroid bottom caption bar
      ctx.fillStyle = '#0f172a';
      ctx.font = '900 16px system-ui, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(game.banner, w * 0.5, fy + fh + 16);
    } else {
      // Subtle camera viewfinder corner brackets on live view
      const m = 18, len = 28;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(m, m + len); ctx.lineTo(m, m); ctx.lineTo(m + len, m);
      ctx.moveTo(w - m - len, m); ctx.lineTo(w - m, m); ctx.lineTo(w - m, m + len);
      ctx.moveTo(m, h - m - len); ctx.lineTo(m, h - m); ctx.lineTo(m + len, h - m);
      ctx.moveTo(w - m - len, h - m); ctx.lineTo(w - m, h - m); ctx.lineTo(w - m, h - m - len);
      ctx.stroke();

      // Phase 1: 3-2-1 Countdown
      if (game.phase === 'intro') {
        const sec = Math.max(1, Math.ceil(game.timer));
        const frac = game.timer - Math.floor(game.timer);
        drawComicCountdown(ctx, String(sec), w * 0.5, h * 0.46, clamp(Math.min(w, h) * 0.30, 88, 175), '#1877ff', 1 - frac);

        ctx.fillStyle = 'rgba(11, 18, 36, 0.80)';
        ctx.strokeStyle = 'rgba(107, 227, 255, 0.65)';
        ctx.lineWidth = 2;
        panel(ctx, w * 0.5 - 140, h * 0.68, 280, 40, 20);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 16px system-ui, "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('即将随机出现 3 个红叉，准备躲避！', w * 0.5, h * 0.68 + 20);
      }

      // Phase 2: 3 Random Striped X Boxes + Giant 5-Second Countdown
      if (game.phase === 'dodge') {
        const sec = Math.max(1, Math.ceil(game.timer));
        const frac = game.timer - Math.floor(game.timer);
        const urgent = sec <= 2;
        const pulse = Math.sin(game.elapsed * (urgent ? 18 : 8)) * 0.5 + 0.5;

        for (const b of game.boxes) {
          drawHazardXBox(ctx, b, px, w, h, {
            urgent,
            dangerHit: game.overlapBoxes.has(b.id),
            pop: b.pop,
            pulse: game.overlapBoxes.has(b.id) ? pulse : (urgent ? pulse * 0.5 : 0)
          });
        }

        // Giant crisp countdown above center (exact IMG_6818.png composition!)
        drawComicCountdown(
          ctx,
          String(sec),
          w * 0.5,
          h * 0.28,
          clamp(Math.min(w, h) * 0.24, 72, 140),
          urgent ? '#ff245e' : '#1877ff',
          1 - frac
        );

        // Compact bottom progress bar showing remaining time before SNAP!
        const barW = Math.min(320, w * 0.55);
        const barX = (w - barW) * 0.5;
        const barY = h - 30;
        const pct = clamp(game.timer / DODGE_SECONDS, 0, 1);
        ctx.fillStyle = 'rgba(11, 18, 36, 0.72)';
        panel(ctx, barX, barY, barW, 12, 6);
        ctx.fill();
        ctx.fillStyle = urgent ? '#ff245e' : '#38bdf8';
        panel(ctx, barX + 2, barY + 2, Math.max(6, (barW - 4) * pct), 8, 4);
        ctx.fill();
      }
    }

    // Top Scoreboard always crisp and readable
    drawTopScoreboard(ctx, w, game);

    // Camera Shutter White Flash Overlay!
    if (game.flashT > 0.01) {
      ctx.fillStyle = `rgba(255, 255, 255, ${clamp(game.flashT * 0.92, 0, 0.92)})`;
      ctx.fillRect(0, 0, w, h);
    }
  }
};
