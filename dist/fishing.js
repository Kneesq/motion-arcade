import {panel, ellipse} from './canvas-shapes.js';

// Motion-controlled Lakeside Fishing Race (体感钓鱼 · FISHING RUSH):
// - Every round begins with a crisp 3 -> 2 -> 1 countdown before casting the bobber
// - Red-and-white bobber floats on sunlit pond water with circling underwater shadows
// - After a random wait, the bobber plunges underwater ("浮球下沉！") — players yank hands UP to pull
// - First puller hooks a large randomized fish or seafood (never repeating back-to-back)
// - Slow, satisfying 3-stage trophy sequence: leap out -> big center showcase -> glide into winner's pocket
// - After landing in the player's pocket, starts the next round with 3 -> 2 -> 1!
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeInOutCubic = t => {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const tau = Math.PI * 2;

const ROUND_SECONDS = 90;
const COUNTDOWN_STEP = 0.85;      // 0.85s per beat (3 -> 2 -> 1 = 2.55s)
const COUNTDOWN_TOTAL = COUNTDOWN_STEP * 3;
const CAST_DURATION = 0.52;
const BITE_WINDOW = 2.85;
const EARLY_PULL_LOCK = 1.25;
const PULL_MIN_DISP = 0.085;      // 8.5% frame height upward yank
const PULL_MIN_VEL = 0.42;        // Crisp upward stroke speed (normalized height/sec)

// Slow, unhurried 3-stage trophy choreography timings (total 4.95s):
const CAUGHT_LEAP_END = 0.90;     // 0.00 -> 0.90s: burst out of water to center
const CAUGHT_SHOW_END = 3.25;     // 0.90 -> 3.25s: 2.35s big center showcase
const CAUGHT_POCKET_AT = 4.60;    // 3.25 -> 4.60s: 1.35s curved glide into winner's pocket
const CAUGHT_TOTAL = 4.95;        // 4.60 -> 4.95s: pocket bounce + settle before next 3-2-1

const playerColors = ['#d5f75a', '#ff9d78', '#78dcff', '#dba6ff'];

export const FISH_CATALOG = [
  {id: 'carp',    kind: 'fish',    name: '蓝尾大鲫鱼', pts: 10, weight: 16, body: '#4ba8e8', fin: '#245f9e', belly: '#dff4ff', scale: 1.08, rare: false},
  {id: 'clown',   kind: 'clown',   name: '珊瑚小丑鱼', pts: 15, weight: 15, body: '#ff7b2b', fin: '#d94412', belly: '#fff8ef', scale: 1.06, rare: false},
  {id: 'crab',    kind: 'crab',    name: '帝王大红蟹', pts: 20, weight: 15, body: '#ea4636', fin: '#a82218', belly: '#ffd6ba', scale: 1.16, rare: false},
  {id: 'lobster', kind: 'lobster', name: '波士顿大龙虾', pts: 25, weight: 14, body: '#d93226', fin: '#8c1711', belly: '#ffbc8c', scale: 1.20, rare: false},
  {id: 'squid',   kind: 'squid',   name: '荧光大鱿鱼', pts: 20, weight: 14, body: '#c76bff', fin: '#8132b8', belly: '#f4dcff', scale: 1.15, rare: false},
  {id: 'puffer',  kind: 'puffer',  name: '黄金胖河豚', pts: 20, weight: 13, body: '#f5cc3b', fin: '#c98816', belly: '#fff8d4', scale: 1.14, rare: false},
  {id: 'octopus', kind: 'octopus', name: '粉红大章鱼', pts: 25, weight: 13, body: '#ff6ba8', fin: '#c73471', belly: '#ffd8e9', scale: 1.18, rare: false},
  {id: 'shell',   kind: 'shell',   name: '珍珠大扇贝', pts: 30, weight: 10, body: '#e888c8', fin: '#9e3e82', belly: '#fff6fb', scale: 1.15, rare: true},
  {id: 'shark',   kind: 'shark',   name: '霸气小蓝鲨', pts: 35, weight: 9,  body: '#4876b5', fin: '#24416b', belly: '#e4f0ff', scale: 1.26, rare: true},
  {id: 'goldkoi', kind: 'koi',     name: '黄金锦鲤王', pts: 50, weight: 7,  body: '#ffd038', fin: '#ff7d14', belly: '#fff8c8', scale: 1.32, rare: true}
];

let game = null;

function pickNextFish(recentIds = []) {
  // Avoid repeating the last up to 4 catches so every round feels fresh & diverse!
  const avoid = new Set(recentIds.slice(-4));
  let pool = FISH_CATALOG.filter(f => !avoid.has(f.id));
  if (!pool.length) pool = FISH_CATALOG;
  const total = pool.reduce((s, f) => s + f.weight, 0);
  let r = Math.random() * total;
  for (const fish of pool) {
    r -= fish.weight;
    if (r <= 0) return fish;
  }
  return pool[0];
}

function makeAngler(id, count) {
  const anchorX = count === 1 ? 0.50 : lerp(0.16, 0.84, id / (count - 1));
  return {
    id,
    anchorX,
    score: 0,
    catches: 0,
    pocketItems: [],     // List of caught FISH_CATALOG entries stored in this player's pocket
    pocketBounce: 0,     // Spring pop animation when a trophy lands in the pocket
    bestReactMs: null,
    handX: anchorX,
    handY: 0.62,
    smoothLift: 0,       // Visual rod lift [0..1]
    pullFlash: 0,
    earlyLockUntil: -9,
    lastPullAt: -9,
    history: [],         // Rolling {t, y} samples for upward yank detection
    active: false,
    badgeText: '',
    badgeAt: -9,
    badgeColor: '#fff4a8'
  };
}

function getPlayerCardLayout(w, h, unit, count, index) {
  const pad = clamp(unit * 0.022, 10, 18);
  const gap = clamp(unit * 0.018, 8, 14);
  const cardW = Math.min(238, (w - pad * 2 - gap * (count - 1)) / count);
  const cardH = clamp(unit * 0.128, 56, 74);
  const startX = (w - cardW * count - gap * (count - 1)) / 2;
  const x = startX + index * (cardW + gap);
  const y = h - cardH - 10;
  // Pocket pouch sits on the left side of each player's dock card
  const pocketR = clamp(cardH * 0.36, 18, 25);
  const pocketX = x + pocketR + 10;
  const pocketY = y + cardH * 0.52;
  return {x, y, cardW, cardH, pocketX, pocketY, pocketR};
}

function spawnRipple(g, x, y, maxR = 0.12, color = 'rgba(255,255,255,0.78)', life = 1.0) {
  g.ripples.push({x, y, maxR, color, life, maxLife: life});
  if (g.ripples.length > 26) g.ripples.shift();
}

function spawnSplash(g, x, y, count = 18, power = 0.34, color = '#e8fbff') {
  for (let i = 0; i < count; i++) {
    const a = -Math.PI * (0.15 + Math.random() * 0.70);
    const sp = power * (0.35 + Math.random() * 0.95);
    const life = 0.42 + Math.random() * 0.48;
    g.droplets.push({
      x, y,
      vx: Math.cos(a) * sp * 0.65,
      vy: Math.sin(a) * sp,
      size: 2.5 + Math.random() * 4.8,
      color: i % 3 === 0 ? '#ffffff' : color,
      life, maxLife: life
    });
  }
  if (g.droplets.length > 160) g.droplets.splice(0, g.droplets.length - 160);
}

function spawnSparkles(g, x, y, count = 16, color = '#ffe96b') {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * tau + Math.random() * 0.35;
    const sp = 0.08 + Math.random() * 0.18;
    const life = 0.55 + Math.random() * 0.45;
    g.sparkles.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 0.05,
      size: 3 + Math.random() * 4.5,
      color: i % 2 === 0 ? '#ffffff' : color,
      life, maxLife: life
    });
  }
  if (g.sparkles.length > 120) g.sparkles.splice(0, g.sparkles.length - 120);
}

function startCountdown(g, isFirst = false) {
  if (!isFirst) g.roundNum += 1;
  g.phase = 'countdown';
  g.phaseTimer = COUNTDOWN_TOTAL;
  g.countdownNum = 3;
  g.bobberSink = 0;
  g.nibbleDip = 0;
  g.caught = null;
  g.banner = `第 ${g.roundNum} 局 · 准备拉竿！`;
  g.bannerColor = '#fff7d6';
  for (const a of g.anglers) a.earlyLockUntil = -9;
  g.onSfx?.('coin');
}

function scheduleNextCast(g) {
  g.phase = 'cast';
  g.phaseTimer = CAST_DURATION;
  g.nextFish = pickNextFish(g.recentFishIds);
  g.bobberX = 0.50 + (Math.random() - 0.5) * 0.14;
  g.bobberY = 0.55 + (Math.random() - 0.5) * 0.05;
  g.bobberSink = 0;
  g.nibbleDip = 0;
  g.caught = null;
  g.banner = '';
  g.bannerColor = '#fff7d6';
  g.shadowAngle = Math.random() * tau;
  g.shadowDist = 0.17;
  spawnRipple(g, g.bobberX, g.bobberY, 0.10, 'rgba(255,255,255,0.78)', 0.9);
  spawnSplash(g, g.bobberX, g.bobberY, 10, 0.20);
  g.onSfx?.('splash');
}

function enterFloatPhase(g) {
  g.phase = 'float';
  g.floatWait = 1.65 + Math.random() * 2.55;
  g.phaseTimer = g.floatWait;
  g.nextNibble = 0.55 + Math.random() * 0.9;
  g.biteAt = 0;
}

function triggerBite(g) {
  g.phase = 'bite';
  g.phaseTimer = BITE_WINDOW;
  g.biteAt = g.elapsed;
  g.bobberSink = 1;
  g.screenShake = 0.35;
  g.banner = g.nextFish.rare ? '✨ 稀有大海鲜咬钩！浮球下沉，快拉竿！' : '❗ 浮球下沉！快往上拉竿！';
  g.bannerColor = g.nextFish.rare ? '#ffe966' : '#ffef94';
  spawnRipple(g, g.bobberX, g.bobberY, 0.20, 'rgba(255,255,255,0.92)', 1.1);
  spawnRipple(g, g.bobberX, g.bobberY, 0.13, g.nextFish.rare ? 'rgba(255,224,96,0.92)' : 'rgba(130,235,255,0.88)', 0.78);
  spawnSplash(g, g.bobberX, g.bobberY, 24, 0.38, g.nextFish.rare ? '#fff2a6' : '#d6f8ff');
  g.onSfx?.('splash');
}

function finishMatch(g) {
  if (g.finished) return;
  g.finished = true;
  const scores = g.anglers.map(a => a.score);
  const totalFish = g.anglers.reduce((s, a) => s + a.catches, 0);
  let winner = null;
  if (g.anglers.length > 1) {
    const top = Math.max(...scores);
    const winners = scores.map((s, idx) => s === top ? idx : -1).filter(i => i >= 0);
    if (winners.length === 1 && top > 0) winner = winners[0];
  }
  const finishCb = g.onFinish;
  finishCb?.(scores, {
    fishing: true,
    multiplayer: g.anglers.length > 1,
    winner,
    totalFish,
    catches: g.anglers.map(a => a.catches),
    completed: totalFish > 0
  });
}

function handlePullAttempt(g, angler) {
  if (!angler || g.finished) return false;
  if (g.phase === 'countdown' || g.phase === 'cast' || g.phase === 'caught' || g.phase === 'escaped') return false;
  if (g.elapsed < angler.earlyLockUntil) return false;
  if (g.elapsed - angler.lastPullAt < 0.28) return false;
  angler.lastPullAt = g.elapsed;
  angler.pullFlash = 1;
  angler.smoothLift = 1;

  if (g.phase === 'bite') {
    // FIRST player to pull up hooks & lands the randomized fish / seafood!
    const fish = g.nextFish || FISH_CATALOG[0];
    g.recentFishIds.push(fish.id);
    if (g.recentFishIds.length > 6) g.recentFishIds.shift();

    const reactSec = Math.max(0.05, g.elapsed - g.biteAt);
    const reactMs = Math.round(reactSec * 1000);
    const speedBonus = reactSec < 0.45 ? 5 : 0;
    const totalPts = fish.pts + speedBonus;
    angler.score += totalPts;
    angler.catches += 1;
    if (angler.bestReactMs == null || reactMs < angler.bestReactMs) angler.bestReactMs = reactMs;
    angler.badgeText = `+${totalPts} 分 (${reactSec.toFixed(2)}s)`;
    angler.badgeAt = g.elapsed;
    angler.badgeColor = fish.rare ? '#ffe766' : '#a8ff8a';

    g.phase = 'caught';
    g.phaseTimer = CAUGHT_TOTAL;
    g.bobberSink = 0;
    g.screenShake = fish.rare ? 0.52 : 0.30;
    g.caught = {
      winnerId: angler.id,
      fish,
      startX: g.bobberX,
      startY: g.bobberY,
      time: 0,
      pocketed: false,
      reactSec,
      pts: totalPts,
      speedBonus
    };
    const who = g.anglers.length > 1 ? `玩家 ${angler.id + 1} ` : '';
    g.banner = `🎣 ${who}钓到【${fish.name}】+${totalPts} 分${speedBonus ? ' · 神速!' : ''}`;
    g.bannerColor = fish.rare ? '#ffe766' : '#b8ff9c';
    spawnRipple(g, g.bobberX, g.bobberY, 0.24, 'rgba(255,255,255,0.96)', 1.2);
    spawnSplash(g, g.bobberX, g.bobberY, fish.rare ? 38 : 28, 0.48, fish.rare ? '#ffe88a' : '#d8f9ff');
    spawnSparkles(g, g.bobberX, g.bobberY - 0.04, fish.rare ? 22 : 14, fish.rare ? '#ffe866' : playerColors[angler.id]);
    g.onSfx?.('hook', angler.id);
    g.onSfx?.('splash', angler.id);
    return true;
  }

  if (g.phase === 'float') {
    // Pulled too early before the bobber sank!
    angler.earlyLockUntil = g.elapsed + EARLY_PULL_LOCK;
    angler.badgeText = '太早拉竿！等球下沉';
    angler.badgeAt = g.elapsed;
    angler.badgeColor = '#ff9a85';
    g.nibbleDip = Math.max(g.nibbleDip, 0.35);
    spawnRipple(g, g.bobberX, g.bobberY, 0.08, 'rgba(255,215,180,0.72)', 0.65);
    g.onSfx?.('wrong', angler.id);
    return false;
  }

  return false;
}

// Track all players' hands and detect sharp upward pull-up strokes ("拉起来的动作")
function updateCameraAnglers(g, players, dt) {
  const ordered = g.anglers.length > 1
    ? [...players].sort((a, b) => (a.center?.x ?? 0.5) - (b.center?.x ?? 0.5))
    : players;

  const pullCandidates = [];
  const smooth = 1 - Math.exp(-dt * 16);
  const safeDt = Math.max(0.016, dt);

  for (const a of g.anglers) a.active = false;

  ordered.forEach((p, idx) => {
    const slotId = g.anglers.length > 1 ? idx : p.id;
    const a = g.anglers[slotId];
    if (!a) return;

    const lh = p.leftHand?.score >= 0.35 ? p.leftHand : (p.leftWrist?.score >= 0.35 ? p.leftWrist : null);
    const rh = p.rightHand?.score >= 0.35 ? p.rightHand : (p.rightWrist?.score >= 0.35 ? p.rightWrist : null);
    if (!lh && !rh) return;

    a.active = true;
    let hx, hy;
    if (lh && rh) {
      hy = Math.min(lh.y, rh.y) * 0.65 + ((lh.y + rh.y) * 0.5) * 0.35;
      hx = (lh.x + rh.x) * 0.5;
    } else {
      const h = lh || rh;
      hx = h.x;
      hy = h.y;
    }

    const prevY = a.history.length ? a.history[a.history.length - 1].y : hy;
    a.handX += (hx - a.handX) * smooth;
    a.handY += (hy - a.handY) * smooth;

    const targetLift = clamp((0.76 - hy) / 0.45, 0, 1);
    a.smoothLift += (targetLift - a.smoothLift) * smooth;

    a.history.push({t: g.elapsed, y: hy});
    while (a.history.length > 1 && g.elapsed - a.history[0].t > 0.24) {
      a.history.shift();
    }

    let maxOlderY = hy;
    for (let i = 0; i < a.history.length - 1; i++) {
      if (a.history[i].y > maxOlderY) maxOlderY = a.history[i].y;
    }
    const upwardDisp = maxOlderY - hy;
    const upwardVel = (prevY - hy) / safeDt;

    if (upwardDisp >= PULL_MIN_DISP && upwardVel >= PULL_MIN_VEL && g.elapsed >= a.earlyLockUntil && g.elapsed - a.lastPullAt >= 0.30) {
      pullCandidates.push({angler: a, strength: upwardVel + upwardDisp * 4});
    }
  });

  if (pullCandidates.length) {
    pullCandidates.sort((x, y) => y.strength - x.strength);
    for (const c of pullCandidates) {
      const caught = handlePullAttempt(g, c.angler);
      if (caught) break;
    }
  }
}

// =====================================================================
// PAINTERLY SUNLIT LAKESIDE POND, BOBBER, BIG SEAFOOD & POCKETS
// =====================================================================
function drawLakeBackdrop(ctx, w, h, g) {
  const horizon = h * 0.34;

  // 1. Radiant sunlit sky
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#3a84db');
  sky.addColorStop(0.65, '#86c6f5');
  sky.addColorStop(1, '#dcf2ff');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizon + 6);

  // Soft 3D volumetric radial-shaded clouds
  const drift = (g.elapsed * 5) % (w * 1.25);
  for (let i = 0; i < 3; i++) {
    const cx = ((w * (0.18 + i * 0.34) + drift * (0.18 + i * 0.05)) % (w * 1.2)) - w * 0.1;
    const cy = h * (0.10 + (i % 2) * 0.06);
    const sc = w * (0.055 + (i % 2) * 0.015);
    const cg = ctx.createLinearGradient(cx, cy - sc * 0.5, cx, cy + sc * 0.45);
    cg.addColorStop(0, 'rgba(255, 255, 252, 0.94)');
    cg.addColorStop(0.7, 'rgba(240, 248, 255, 0.84)');
    cg.addColorStop(1, 'rgba(182, 214, 240, 0.68)');
    ctx.fillStyle = cg;
    for (const [ox, oy, rx, ry] of [
      [0, 0, sc * 1.5, sc * 0.45],
      [-sc * 0.7, sc * 0.1, sc * 0.9, sc * 0.36],
      [sc * 0.75, sc * 0.08, sc * 0.95, sc * 0.34]
    ]) {
      ctx.beginPath();
      ctx.ellipse(cx + ox, cy + oy, rx, ry, 0, 0, tau);
      ctx.fill();
    }
  }

  // Distant 3D dual-face snow-capped alpine peaks behind the lakeside hills!
  for (const [px, pw, ph] of [[0.24, 0.34, 0.22], [0.58, 0.42, 0.26], [0.84, 0.30, 0.20]]) {
    const mx = w * px, my = horizon - h * ph;
    // Lit left slope
    ctx.fillStyle = '#8cb4db';
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx - w * pw * 0.52, horizon + 4);
    ctx.lineTo(mx + w * pw * 0.06, horizon + 4);
    ctx.closePath(); ctx.fill();
    // Shaded right slope
    ctx.fillStyle = '#5c84b0';
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx + w * pw * 0.06, horizon + 4);
    ctx.lineTo(mx + w * pw * 0.54, horizon + 4);
    ctx.closePath(); ctx.fill();
    // Snow cap
    ctx.fillStyle = 'rgba(246, 252, 255, 0.88)';
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx - w * pw * 0.14, my + h * ph * 0.34);
    ctx.lineTo(mx + w * pw * 0.02, my + h * ph * 0.28);
    ctx.lineTo(mx + w * pw * 0.15, my + h * ph * 0.36);
    ctx.closePath(); ctx.fill();
  }

  // Distant emerald lakeside hills & 3D radial-shaded shoreline tree canopies
  const hillGrad = ctx.createLinearGradient(0, horizon - h * 0.10, 0, horizon + 8);
  hillGrad.addColorStop(0, '#6dc464');
  hillGrad.addColorStop(0.6, '#3a8c49');
  hillGrad.addColorStop(1, '#1d5432');
  ctx.fillStyle = hillGrad;
  ctx.beginPath();
  ctx.moveTo(0, horizon);
  ctx.quadraticCurveTo(w * 0.22, horizon - h * 0.11, w * 0.48, horizon - h * 0.04);
  ctx.quadraticCurveTo(w * 0.76, horizon - h * 0.13, w, horizon - h * 0.03);
  ctx.lineTo(w, horizon + 8);
  ctx.lineTo(0, horizon + 8);
  ctx.closePath();
  ctx.fill();

  for (const [tx, tr] of [[0.08, 0.042], [0.16, 0.036], [0.29, 0.030], [0.71, 0.034], [0.84, 0.046], [0.94, 0.038]]) {
    const cx = w * tx, cy = horizon - h * 0.025, r = w * tr;
    const tg = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.35, r * 0.08, cx, cy, r * 1.05);
    tg.addColorStop(0, '#8ce063');
    tg.addColorStop(0.55, '#3b8c42');
    tg.addColorStop(1, '#194a24');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, tau);
    ctx.fill();
  }

  // 2. Sparkling Sunlit Turquoise-Emerald Lake Water
  const water = ctx.createLinearGradient(0, horizon, 0, h);
  water.addColorStop(0, '#56c2d6');
  water.addColorStop(0.28, '#299eb8');
  water.addColorStop(0.72, '#156e8f');
  water.addColorStop(1, '#0d4764');
  ctx.fillStyle = water;
  ctx.fillRect(0, horizon, w, h - horizon);

  const sunGlow = ctx.createRadialGradient(w * 0.50, horizon + h * 0.06, 8, w * 0.50, horizon + h * 0.12, w * 0.36);
  sunGlow.addColorStop(0, 'rgba(255, 250, 205, 0.45)');
  sunGlow.addColorStop(0.55, 'rgba(170, 242, 255, 0.14)');
  sunGlow.addColorStop(1, 'rgba(120, 220, 255, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, horizon, w, h * 0.42);

  ctx.fillStyle = 'rgba(220, 252, 255, 0.24)';
  for (let i = 0; i < 16; i++) {
    const f = i / 16;
    const wy = horizon + (h - horizon) * (0.06 + f * 0.72);
    const wx = ((w * (0.12 + ((i * 37) % 100) * 0.008) + Math.sin(g.elapsed * 1.4 + i) * 18) % w);
    const glW = (18 + f * 44) * (0.7 + 0.3 * Math.sin(g.elapsed * 2.4 + i * 1.3));
    ctx.beginPath();
    ctx.roundRect(wx - glW * 0.5, wy, glW, 2.5 + f * 2, 2);
    ctx.fill();
  }

  // Decorative floating lily pads
  const pads = [
    {x: 0.11, y: 0.52, r: 0.036, a: 0.4, flower: true},
    {x: 0.17, y: 0.58, r: 0.026, a: 2.1, flower: false},
    {x: 0.87, y: 0.50, r: 0.034, a: 3.7, flower: true},
    {x: 0.82, y: 0.57, r: 0.025, a: 1.2, flower: false}
  ];
  for (const pd of pads) {
    const px = pd.x * w + Math.sin(g.elapsed * 1.5 + pd.a) * 3;
    const py = pd.y * h + Math.cos(g.elapsed * 1.2 + pd.a) * 1.8;
    const rx = pd.r * w, ry = rx * 0.48;
    ctx.save();
    ctx.translate(px, py);
    ctx.fillStyle = '#389948';
    ctx.strokeStyle = '#1f5e2c';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.ellipse(0, 0, rx, ry, 0, pd.a, pd.a + tau - 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (pd.flower) {
      ctx.fillStyle = '#ff9ec6';
      for (let p = 0; p < 5; p++) {
        const pa = p * (tau / 5) + g.elapsed * 0.2;
        ctx.beginPath();
        ctx.ellipse(Math.cos(pa) * 5, -4 + Math.sin(pa) * 3, 5.5, 3.2, pa, 0, tau);
        ctx.fill();
      }
      ctx.fillStyle = '#ffe966';
      ctx.beginPath();
      ctx.arc(0, -4, 3, 0, tau);
      ctx.fill();
    }
    ctx.restore();
  }

  // Golden shimmer aura when a rare catch is circling
  if ((g.phase === 'float' || g.phase === 'bite') && g.nextFish?.rare) {
    const gx = g.bobberX * w, gy = g.bobberY * h;
    const gr = Math.min(w, h) * (0.16 + 0.03 * Math.sin(g.elapsed * 6));
    const aura = ctx.createRadialGradient(gx, gy, 4, gx, gy, gr);
    aura.addColorStop(0, 'rgba(255, 232, 92, 0.40)');
    aura.addColorStop(1, 'rgba(255, 220, 60, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, tau);
    ctx.fill();
  }

  // Larger circling dark underwater shadow approaching the bobber during 'float'
  if (g.phase === 'float') {
    const sx = (g.bobberX + Math.cos(g.shadowAngle) * g.shadowDist) * w;
    const sy = (g.bobberY + Math.sin(g.shadowAngle) * g.shadowDist * 0.45) * h;
    const heading = Math.atan2(Math.cos(g.shadowAngle) * 0.45, -Math.sin(g.shadowAngle));
    const len = Math.min(w, h) * 0.072 * (g.nextFish?.scale || 1);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(heading);
    ctx.fillStyle = g.nextFish?.rare ? 'rgba(218, 160, 32, 0.46)' : 'rgba(6, 36, 56, 0.40)';
    ctx.beginPath();
    ctx.ellipse(0, 0, len * 0.58, len * 0.24, 0, 0, tau);
    ctx.fill();
    const wag = Math.sin(g.elapsed * 10) * 5;
    ctx.beginPath();
    ctx.moveTo(-len * 0.48, 0);
    ctx.lineTo(-len * 0.90, -len * 0.22 + wag);
    ctx.lineTo(-len * 0.90, len * 0.22 + wag);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Warm 3D beveled wooden dock edge + water cast shadow along bottom foreground
  const dockY = h * 0.85;
  ctx.fillStyle = 'rgba(7, 28, 42, 0.42)';
  ctx.fillRect(0, dockY - 10, w, 12);
  const dockGrad = ctx.createLinearGradient(0, dockY, 0, h);
  dockGrad.addColorStop(0, '#be8b59');
  dockGrad.addColorStop(0.10, '#9c6c42');
  dockGrad.addColorStop(0.35, '#7c512d');
  dockGrad.addColorStop(1, '#3d2312');
  ctx.fillStyle = dockGrad;
  ctx.fillRect(0, dockY, w, h - dockY);
  // Sunlit front timber bevel highlight
  ctx.fillStyle = 'rgba(255, 224, 178, 0.48)';
  ctx.fillRect(0, dockY, w, 3.5);
  ctx.strokeStyle = 'rgba(42, 24, 12, 0.62)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, dockY);
  ctx.lineTo(w, dockY);
  for (let px = w * 0.1; px < w; px += w * 0.1) {
    ctx.moveTo(px, dockY);
    ctx.lineTo(px, h);
  }
  ctx.stroke();
  // Brass plank nail heads
  ctx.fillStyle = '#472a16';
  for (let px = w * 0.05; px < w; px += w * 0.1) {
    ctx.beginPath();
    ctx.arc(px - 10, dockY + 10, 2.2, 0, tau);
    ctx.arc(px + 10, dockY + 10, 2.2, 0, tau);
    ctx.fill();
  }
}

function drawBobberAndRipples(ctx, w, h, unit, g) {
  for (const rp of g.ripples) {
    const t = 1 - rp.life / rp.maxLife;
    const rx = (0.015 + t * rp.maxR) * Math.min(w, h) * 1.4;
    const ry = rx * 0.44;
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.85;
    ctx.strokeStyle = rp.color;
    ctx.lineWidth = Math.max(1.5, (1 - t) * 4.5);
    ctx.beginPath();
    ctx.ellipse(rp.x * w, rp.y * h, rx, ry, 0, 0, tau);
    ctx.stroke();
    ctx.restore();
  }

  if (g.phase === 'cast' || g.phase === 'float' || g.phase === 'bite' || g.phase === 'escaped') {
    const bx = g.bobberX * w;
    const bobWave = g.phase === 'float'
      ? Math.sin(g.elapsed * 3.4) * 4 + g.nibbleDip * 12
      : 0;
    const r = clamp(unit * 0.048, 20, 36);
    const waterlineY = g.bobberY * h;
    const sinkOffset = g.bobberSink * (r * 1.95);
    const by = waterlineY + bobWave + sinkOffset;

    // Soft underwater reflection of the floating bobber beneath the waterline!
    if (g.phase !== 'bite') {
      ctx.save();
      ctx.globalAlpha = 0.28;
      const refGrad = ctx.createRadialGradient(bx, waterlineY + r * 0.65, 2, bx, waterlineY + r * 0.65, r * 1.15);
      refGrad.addColorStop(0, '#ff6a5c');
      refGrad.addColorStop(0.55, '#d6f4ff');
      refGrad.addColorStop(1, 'rgba(20, 110, 145, 0)');
      ctx.fillStyle = refGrad;
      ctx.beginPath();
      ctx.ellipse(bx + Math.sin(g.elapsed * 4) * 2, waterlineY + r * 0.68, r * 0.92, r * 0.42, 0, 0, tau);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, waterlineY + r * 0.35);
    ctx.clip();

    // Top stick pin
    ctx.strokeStyle = '#fff9df';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, by - r * 1.44);
    ctx.lineTo(bx, by - r * 0.85);
    ctx.stroke();

    // 3D glossy spherical red upper hemisphere
    const redGrad = ctx.createRadialGradient(bx - r * 0.34, by - r * 0.42, r * 0.08, bx, by, r * 1.15);
    redGrad.addColorStop(0, '#ff7d6e');
    redGrad.addColorStop(0.42, '#e8382c');
    redGrad.addColorStop(1, '#8c150f');
    ctx.fillStyle = redGrad;
    ctx.beginPath();
    ctx.arc(bx, by, r, Math.PI, 0);
    ctx.closePath();
    ctx.fill();

    // 3D glossy pearl-white lower hemisphere
    const whiteGrad = ctx.createRadialGradient(bx - r * 0.25, by - r * 0.1, r * 0.1, bx, by + r * 0.2, r * 1.15);
    whiteGrad.addColorStop(0, '#ffffff');
    whiteGrad.addColorStop(0.65, '#e8f1fa');
    whiteGrad.addColorStop(1, '#9ab4cc');
    ctx.fillStyle = whiteGrad;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI);
    ctx.closePath();
    ctx.fill();

    // Glossy specular shine crescent & crisp rim
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.beginPath();
    ctx.ellipse(bx - r * 0.33, by - r * 0.38, r * 0.29, r * 0.15, -0.52, 0, tau);
    ctx.fill();
    ctx.strokeStyle = '#3b1c18';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, tau);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = g.phase === 'bite' ? 'rgba(255, 255, 255, 0.96)' : 'rgba(220, 250, 255, 0.65)';
    ctx.lineWidth = g.phase === 'bite' ? 4 : 2;
    const foamR = r * (g.phase === 'bite' ? 1.35 + Math.sin(g.elapsed * 22) * 0.2 : 0.95);
    ctx.beginPath();
    ctx.ellipse(bx, waterlineY + r * 0.25, foamR, foamR * 0.34, 0, 0, tau);
    ctx.stroke();

    if (g.phase === 'bite') {
      const pulse = 1 + Math.sin(g.elapsed * 24) * 0.12;
      const ey = waterlineY - r * 1.55;
      ctx.translate(bx, ey);
      ctx.scale(pulse, pulse);
      ellipse(ctx, 0, 0, r * 0.80, r * 0.80, '#ff432e', '#fff4a8');
      ctx.font = `900 ${Math.round(r * 0.95)}px system-ui, "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff9d6';
      ctx.fillText('拉!', 0, 1);
    }
    ctx.restore();
  }
}

// Hand-drawn colorful vector illustrations for all 10 fish & seafood trophies!
function drawFishSprite(ctx, fish, x, y, size, angle, elapsed = 0) {
  ctx.save();
  ctx.translate(x, y);
  const wiggle = Math.sin(elapsed * 8) * 0.08;

  if (fish.kind === 'crab') {
    ctx.rotate(wiggle);
    // 6 jointed crab legs
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = Math.max(2.6, size * 0.065);
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const ly = -size * 0.05 + i * size * 0.16;
        const kick = Math.sin(elapsed * 10 + i * 1.1) * size * 0.05;
        ctx.beginPath();
        ctx.moveTo(side * size * 0.38, ly);
        ctx.lineTo(side * size * 0.68, ly + size * 0.06 + kick);
        ctx.lineTo(side * size * 0.82, ly + size * 0.22 + kick);
        ctx.stroke();
      }
      // Raised big snapping pincer arms
      const wave = Math.sin(elapsed * 7 + side) * size * 0.05;
      ctx.strokeStyle = fish.body;
      ctx.lineWidth = Math.max(3.5, size * 0.09);
      ctx.beginPath();
      ctx.moveTo(side * size * 0.34, -size * 0.18);
      ctx.quadraticCurveTo(side * size * 0.60, -size * 0.42, side * size * 0.56, -size * 0.58 + wave);
      ctx.stroke();
      // Pincer claw (open C-shape)
      ctx.fillStyle = fish.body;
      ctx.strokeStyle = fish.fin;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(side * size * 0.54, -size * 0.62 + wave, size * 0.22, side > 0 ? 0.55 : -Math.PI + 0.55, side > 0 ? tau - 0.55 : Math.PI - 0.55);
      ctx.lineTo(side * size * 0.54, -size * 0.62 + wave);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    // Wide round crab shell
    ctx.fillStyle = fish.body;
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, size * 0.04, size * 0.52, size * 0.36, 0, 0, tau);
    ctx.fill();
    ctx.stroke();
    // Glossy shell highlight & belly curve
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.ellipse(-size * 0.14, -size * 0.12, size * 0.20, size * 0.10, -0.25, 0, tau);
    ctx.fill();
    // Cute stalk eyes + happy smile
    for (const side of [-1, 1]) {
      ctx.strokeStyle = fish.fin;
      ctx.lineWidth = Math.max(2.5, size * 0.055);
      ctx.beginPath();
      ctx.moveTo(side * size * 0.18, -size * 0.28);
      ctx.lineTo(side * size * 0.22, -size * 0.46);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(side * size * 0.22, -size * 0.48, size * 0.11, 0, tau);
      ctx.fill();
      ctx.fillStyle = '#181c28';
      ctx.beginPath();
      ctx.arc(side * size * 0.23, -size * 0.48, size * 0.055, 0, tau);
      ctx.fill();
    }
    ctx.strokeStyle = '#5e1410';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, size * 0.06, size * 0.16, 0.2, Math.PI - 0.2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (fish.kind === 'lobster') {
    ctx.rotate(wiggle * 0.9);
    // Long sweeping antennae
    ctx.strokeStyle = '#ff9c66';
    ctx.lineWidth = Math.max(2, size * 0.036);
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * size * 0.10, -size * 0.42);
      ctx.quadraticCurveTo(side * size * 0.56, -size * 0.82, side * size * 0.80, -size * 0.48);
      ctx.stroke();
    }
    // Tail fan at bottom
    ctx.fillStyle = fish.fin;
    for (const a of [-0.45, 0, 0.45]) {
      ctx.save();
      ctx.translate(0, size * 0.62);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.ellipse(0, size * 0.14, size * 0.14, size * 0.20, 0, 0, tau);
      ctx.fill();
      ctx.restore();
    }
    // Segmented curved lobster abdomen
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = 2.4;
    for (let s = 3; s >= 0; s--) {
      const sy = size * (0.14 + s * 0.14);
      const sw = size * (0.28 - s * 0.035);
      ctx.fillStyle = s % 2 === 0 ? fish.body : '#eb4435';
      ctx.beginPath();
      ctx.ellipse(0, sy, sw, size * 0.13, 0, 0, tau);
      ctx.fill();
      ctx.stroke();
    }
    // Side walking legs
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = Math.max(2.2, size * 0.048);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const ly = -size * 0.08 + i * size * 0.15;
        ctx.beginPath();
        ctx.moveTo(side * size * 0.24, ly);
        ctx.lineTo(side * size * 0.52, ly + size * 0.12);
        ctx.stroke();
      }
      // Huge meaty front claws
      const clw = Math.sin(elapsed * 7 + side) * size * 0.04;
      ctx.fillStyle = fish.body;
      ctx.strokeStyle = fish.fin;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(side * size * 0.48, -size * 0.42 + clw, size * 0.19, size * 0.28, side * 0.35, 0, tau);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = fish.belly;
      ctx.beginPath();
      ctx.ellipse(side * size * 0.43, -size * 0.48 + clw, size * 0.07, size * 0.12, side * 0.35, 0, tau);
      ctx.fill();
    }
    // Main armored carapace
    ctx.fillStyle = fish.body;
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.ellipse(0, -size * 0.14, size * 0.32, size * 0.38, 0, 0, tau);
    ctx.fill();
    ctx.stroke();
    // Eyes
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(side * size * 0.15, -size * 0.42, size * 0.085, 0, tau);
      ctx.fill();
      ctx.fillStyle = '#181c28';
      ctx.beginPath();
      ctx.arc(side * size * 0.15, -size * 0.43, size * 0.046, 0, tau);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (fish.kind === 'squid') {
    ctx.rotate(wiggle);
    // Flowing tentacles
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = Math.max(3, size * 0.075);
    ctx.lineCap = 'round';
    for (let t = -2; t <= 2; t++) {
      const sway = Math.sin(elapsed * 9 + t * 0.9) * size * 0.08;
      ctx.beginPath();
      ctx.moveTo(t * size * 0.11, size * 0.18);
      ctx.quadraticCurveTo(t * size * 0.18 + sway, size * 0.48, t * size * 0.14 - sway * 0.6, size * 0.74);
      ctx.stroke();
    }
    // Side diamond fins at top of squid head
    ctx.fillStyle = fish.fin;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.74);
    ctx.lineTo(size * 0.46, -size * 0.34);
    ctx.lineTo(0, -size * 0.12);
    ctx.lineTo(-size * 0.46, -size * 0.34);
    ctx.closePath();
    ctx.fill();
    // Sleek conical mantle
    ctx.fillStyle = fish.body;
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.70);
    ctx.quadraticCurveTo(size * 0.38, -size * 0.18, size * 0.28, size * 0.22);
    ctx.lineTo(-size * 0.28, size * 0.22);
    ctx.quadraticCurveTo(-size * 0.38, -size * 0.18, 0, -size * 0.70);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Glowing belly highlight & big cute eyes
    ctx.fillStyle = 'rgba(255,255,255,0.30)';
    ctx.beginPath();
    ctx.ellipse(-size * 0.08, -size * 0.22, size * 0.09, size * 0.22, 0.12, 0, tau);
    ctx.fill();
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(side * size * 0.14, size * 0.06, size * 0.11, 0, tau);
      ctx.fill();
      ctx.fillStyle = '#1b1630';
      ctx.beginPath();
      ctx.arc(side * size * 0.14, size * 0.07, size * 0.058, 0, tau);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (fish.kind === 'octopus') {
    ctx.rotate(wiggle);
    // 6 curly tentacles with pale suction dots
    ctx.strokeStyle = fish.body;
    ctx.lineWidth = Math.max(4.5, size * 0.11);
    ctx.lineCap = 'round';
    for (let t = -2.5; t <= 2.5; t += 1) {
      const sway = Math.sin(elapsed * 8 + t) * size * 0.08;
      ctx.beginPath();
      ctx.moveTo(t * size * 0.14, size * 0.12);
      ctx.quadraticCurveTo(t * size * 0.28 + sway, size * 0.44, t * size * 0.20 - sway, size * 0.66);
      ctx.stroke();
    }
    ctx.fillStyle = fish.body;
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(0, -size * 0.08, size * 0.46, 0, tau);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.ellipse(-size * 0.15, -size * 0.26, size * 0.15, size * 0.09, -0.4, 0, tau);
    ctx.fill();
    for (const ex of [-size * 0.16, size * 0.16]) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex, -size * 0.04, size * 0.115, 0, tau);
      ctx.fill();
      ctx.fillStyle = '#1d1c2e';
      ctx.beginPath();
      ctx.arc(ex + size * 0.02, -size * 0.04, size * 0.058, 0, tau);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (fish.kind === 'shell') {
    ctx.rotate(wiggle * 0.6);
    // Upper scalloped shell fan
    ctx.fillStyle = fish.body;
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(0, size * 0.14, size * 0.60, Math.PI * 1.06, -0.06);
    ctx.lineTo(size * 0.22, size * 0.34);
    ctx.lineTo(-size * 0.22, size * 0.34);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Rib lines
    ctx.strokeStyle = 'rgba(130, 38, 102, 0.45)';
    ctx.lineWidth = 2;
    for (let r = -2; r <= 2; r++) {
      const ra = -Math.PI * 0.5 + r * 0.34;
      ctx.beginPath();
      ctx.moveTo(0, size * 0.28);
      ctx.lineTo(Math.cos(ra) * size * 0.56, size * 0.14 + Math.sin(ra) * size * 0.56);
      ctx.stroke();
    }
    // Lower velvet rim opening
    ctx.fillStyle = '#6d1f59';
    ctx.beginPath();
    ctx.ellipse(0, size * 0.16, size * 0.46, size * 0.20, 0, 0, tau);
    ctx.fill();
    // Gleaming giant pearl inside!
    const pg = ctx.createRadialGradient(-size * 0.08, size * 0.06, size * 0.03, 0, size * 0.12, size * 0.24);
    pg.addColorStop(0, '#ffffff');
    pg.addColorStop(0.55, '#fff5e6');
    pg.addColorStop(1, '#d8d4f2');
    ctx.fillStyle = pg;
    ctx.strokeStyle = '#fff9d6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, size * 0.12, size * 0.23, 0, tau);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Fish types: carp, clown, puffer, shark, koi
  ctx.rotate(angle);
  if (Math.cos(angle) < 0) ctx.scale(1, -1);

  const isPuffer = fish.kind === 'puffer';
  const isShark = fish.kind === 'shark';
  const isKoi = fish.kind === 'koi';
  const isClown = fish.kind === 'clown';

  // Tail fin
  ctx.fillStyle = fish.fin;
  ctx.beginPath();
  ctx.moveTo(-size * 0.48, 0);
  ctx.lineTo(-size * 1.00, -size * 0.42);
  ctx.lineTo(-size * 0.80, 0);
  ctx.lineTo(-size * 1.00, size * 0.42);
  ctx.closePath();
  ctx.fill();

  // Top dorsal fin
  ctx.beginPath();
  ctx.moveTo(-size * 0.20, -size * 0.32);
  ctx.quadraticCurveTo(0, -size * (isShark ? 0.84 : 0.66), size * 0.24, -size * 0.28);
  ctx.closePath();
  ctx.fill();

  // Puffer radial spines
  if (isPuffer) {
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = 2.6;
    for (let i = 0; i < 12; i++) {
      const sa = (i / 12) * tau;
      ctx.beginPath();
      ctx.moveTo(Math.cos(sa) * size * 0.50, Math.sin(sa) * size * 0.42);
      ctx.lineTo(Math.cos(sa) * size * 0.68, Math.sin(sa) * size * 0.58);
      ctx.stroke();
    }
  }

  // Body
  const rx = size * (isPuffer ? 0.56 : 0.68);
  const ry = size * (isPuffer ? 0.48 : 0.38);
  ctx.fillStyle = fish.body;
  ctx.strokeStyle = fish.fin;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, tau);
  ctx.fill();
  ctx.stroke();

  // Belly highlight
  ctx.fillStyle = fish.belly;
  ctx.beginPath();
  ctx.ellipse(size * 0.06, ry * 0.36, rx * 0.62, ry * 0.36, 0, 0, tau);
  ctx.fill();

  // Species markings
  if (isClown) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-size * 0.16, -ry * 0.86, size * 0.15, ry * 1.72);
    ctx.fillRect(size * 0.18, -ry * 0.72, size * 0.13, ry * 1.44);
  } else if (isShark) {
    // Gill slits + cheeky grin
    ctx.strokeStyle = '#1b3457';
    ctx.lineWidth = 2.2;
    for (let gIdx = 0; gIdx < 3; gIdx++) {
      ctx.beginPath();
      ctx.moveTo(size * (0.04 + gIdx * 0.07), -ry * 0.18);
      ctx.lineTo(size * (0.02 + gIdx * 0.07), ry * 0.18);
      ctx.stroke();
    }
  } else if (isKoi) {
    // Ornate vermilion koi spots
    ctx.fillStyle = '#ff5722';
    ctx.beginPath();
    ctx.ellipse(-size * 0.16, -ry * 0.16, size * 0.18, size * 0.11, 0.2, 0, tau);
    ctx.ellipse(size * 0.18, -ry * 0.22, size * 0.14, size * 0.09, -0.2, 0, tau);
    ctx.fill();
  }

  // Side pectoral fin
  ctx.fillStyle = fish.fin;
  ctx.beginPath();
  ctx.ellipse(size * 0.02, ry * 0.18, size * 0.18, size * 0.10, 0.45, 0, tau);
  ctx.fill();

  // Eye
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(rx * 0.54, -ry * 0.18, size * 0.12, 0, tau);
  ctx.fill();
  ctx.fillStyle = '#171c28';
  ctx.beginPath();
  ctx.arc(rx * 0.58, -ry * 0.18, size * 0.062, 0, tau);
  ctx.fill();

  // Royal golden crown on Golden Koi King!
  if (isKoi) {
    ctx.fillStyle = '#fff18c';
    ctx.strokeStyle = '#cc7a00';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-size * 0.14, -ry - 2);
    ctx.lineTo(-size * 0.20, -ry - size * 0.32);
    ctx.lineTo(0, -ry - size * 0.15);
    ctx.lineTo(size * 0.20, -ry - size * 0.32);
    ctx.lineTo(size * 0.14, -ry - 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

// Draw a tactile woven Fishing Pocket ("口袋") for each player's dock slot!
function drawPlayerPocket(ctx, cx, cy, r, color, count, bounce, openAmount) {
  ctx.save();
  ctx.translate(cx, cy);
  const sx = 1 + bounce * 0.26 - openAmount * 0.08;
  const sy = 1 - bounce * 0.18 + openAmount * 0.16;
  ctx.scale(sx, sy);

  // Subtle welcoming glow ring when a fish is gliding into THIS pocket
  if (openAmount > 0.05 || bounce > 0.05) {
    ctx.globalAlpha = Math.max(openAmount * 0.65, bounce * 0.8);
    ctx.strokeStyle = '#ffe96b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.24, 0, tau);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Sack body (warm canvas / leather pouch)
  const pouchGrad = ctx.createLinearGradient(0, -r * 0.7, 0, r * 0.9);
  pouchGrad.addColorStop(0, '#d9a45b');
  pouchGrad.addColorStop(1, '#8c5624');
  ctx.fillStyle = pouchGrad;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-r * 0.64, -r * 0.44);
  ctx.quadraticCurveTo(-r * 0.96, r * 0.25, -r * 0.68, r * 0.78);
  ctx.quadraticCurveTo(0, r * 1.02, r * 0.68, r * 0.78);
  ctx.quadraticCurveTo(r * 0.96, r * 0.25, r * 0.64, -r * 0.44);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Open mouth oval at top of pocket (widens when receiving a catch!)
  const mouthRy = r * (0.20 + openAmount * 0.18);
  ctx.fillStyle = '#331c0b';
  ctx.strokeStyle = '#ffdf9e';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.ellipse(0, -r * 0.46, r * (0.64 + openAmount * 0.14), mouthRy, 0, 0, tau);
  ctx.fill();
  ctx.stroke();

  // Drawstring tie + pocket count text right on pouch
  ctx.font = `900 ${Math.max(10, Math.round(r * 0.62))}px system-ui, "PingFang SC", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff9df';
  ctx.fillText(count > 0 ? `${count}` : '袋', 0, r * 0.24);
  ctx.restore();
}

function drawRodsAndTrophy(ctx, w, h, unit, g) {
  const bobberPxX = g.bobberX * w;
  const bobberPxY = g.bobberY * h + g.bobberSink * clamp(unit * 0.048, 20, 36) * 1.2;
  const count = g.anglers.length;

  // Compute current trophy position if a catch is in flight / showcase / pocketing
  let trophyPos = null;
  if (g.caught) {
    const c = g.caught;
    const winnerLayout = getPlayerCardLayout(w, h, unit, count, c.winnerId);
    const centerX = w * 0.50;
    const centerY = h * 0.41;
    const baseBigSize = clamp(unit * 0.21, 84, 160) * c.fish.scale;

    if (c.time <= CAUGHT_LEAP_END) {
      // Stage 1: Leap out of water up to center showcase!
      const p = easeOutCubic(c.time / CAUGHT_LEAP_END);
      const fx = lerp(c.startX * w, centerX, p);
      const fy = lerp(c.startY * h, centerY, p) - Math.sin(p * Math.PI) * h * 0.14;
      const sz = baseBigSize * lerp(0.50, 1.04, p);
      const ang = lerp(-0.85, -0.06, p);
      trophyPos = {stage: 'leap', x: fx, y: fy, size: sz, angle: ang, alpha: 1, showFactor: 0, pocketOpen: 0};
    } else if (c.time <= CAUGHT_SHOW_END) {
      // Stage 2: Proud slow center showcase with sunbeams & trophy label!
      const localT = (c.time - CAUGHT_LEAP_END) / (CAUGHT_SHOW_END - CAUGHT_LEAP_END);
      const bob = Math.sin(c.time * 4.2) * unit * 0.012;
      const pop = 1 + Math.sin(Math.min(1, localT * 5) * Math.PI) * 0.08;
      const sz = baseBigSize * 1.08 * pop;
      const ang = Math.sin(c.time * 3.2) * 0.08;
      const showFactor = Math.min(1, localT * 5) * Math.min(1, (1 - localT) * 6);
      trophyPos = {stage: 'showcase', x: centerX, y: centerY + bob, size: sz, angle: ang, alpha: 1, showFactor, pocketOpen: 0};
    } else {
      // Stage 3: Smooth unhurried curved glide from center into the winner's pocket!
      const rawP = clamp((c.time - CAUGHT_SHOW_END) / (CAUGHT_POCKET_AT - CAUGHT_SHOW_END), 0, 1);
      const p = easeInOutCubic(rawP);
      // Graceful curved path arching slightly before dropping vertically into the pocket mouth
      const midX = lerp(centerX, winnerLayout.pocketX, 0.65);
      const midY = Math.min(centerY, winnerLayout.pocketY - h * 0.22);
      const inv = 1 - p;
      const fx = inv * inv * centerX + 2 * inv * p * midX + p * p * winnerLayout.pocketX;
      const fy = inv * inv * centerY + 2 * inv * p * midY + p * p * (winnerLayout.pocketY - winnerLayout.pocketR * 0.45);
      const sz = baseBigSize * lerp(1.06, 0.24, p);
      const ang = Math.atan2(winnerLayout.pocketY - centerY, winnerLayout.pocketX - centerX) * p;
      const alpha = c.time >= CAUGHT_POCKET_AT ? clamp(1 - (c.time - CAUGHT_POCKET_AT) / 0.14, 0, 1) : 1;
      trophyPos = {
        stage: 'pocket',
        x: fx, y: fy, size: sz, angle: ang, alpha,
        showFactor: 0,
        pocketOpen: c.time < CAUGHT_POCKET_AT ? clamp(rawP * 1.4, 0, 1) : 0
      };
    }
  }

  // Draw each player's color-coded fishing rod + fishing line
  for (const a of g.anglers) {
    const col = playerColors[a.id];
    const baseX = a.anchorX * w;
    const baseY = h * 1.02;
    const locked = g.elapsed < a.earlyLockUntil;
    const lift = clamp(a.smoothLift + a.pullFlash * 0.5, 0, 1.35);
    const wobble = locked ? Math.sin(g.elapsed * 32) * 14 : 0;

    const dirToCenter = a.anchorX < 0.45 ? 1 : a.anchorX > 0.55 ? -1 : 0;
    const tipX = baseX + dirToCenter * unit * 0.12 + wobble;
    const tipY = h * (0.81 - lift * 0.15);
    const ctrlX = lerp(baseX, tipX, 0.55);
    const ctrlY = lerp(baseY, tipY, 0.52) - lift * 22;

    const showLine = !locked && (g.phase === 'cast' || g.phase === 'float' || g.phase === 'bite' || (g.caught?.winnerId === a.id && trophyPos?.stage === 'leap'));
    if (showLine) {
      let lineEndX = bobberPxX, lineEndY = bobberPxY;
      if (g.caught?.winnerId === a.id && trophyPos) {
        lineEndX = trophyPos.x;
        lineEndY = trophyPos.y;
      }
      ctx.save();
      ctx.strokeStyle = g.caught?.winnerId === a.id ? '#fff6a6' : 'rgba(255, 255, 255, 0.62)';
      ctx.lineWidth = g.caught?.winnerId === a.id ? 2.6 : 1.5;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      const sag = g.caught?.winnerId === a.id || g.phase === 'bite' ? 0 : 18;
      ctx.quadraticCurveTo((tipX + lineEndX) * 0.5, (tipY + lineEndY) * 0.5 + sag, lineEndX, lineEndY);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#3a2212';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(baseX, baseY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
    ctx.stroke();

    ctx.strokeStyle = locked ? '#b86258' : '#b87f47';
    ctx.lineWidth = 5.5;
    ctx.stroke();

    ellipse(ctx, tipX, tipY, 6, 6, col, '#1c242b');
    ctx.restore();
  }

  // Draw bottom player scorecards & visible pockets BEFORE trophy so flying fish drops cleanly into pocket
  drawPlayerCardsAndPockets(ctx, w, h, unit, g, trophyPos);

  // Draw the BIG trophy showcase / leaping fish / pocket-gliding seafood ON TOP of everything!
  if (g.caught && trophyPos && trophyPos.alpha > 0.01) {
    const c = g.caught;
    const winnerCol = playerColors[c.winnerId];

    // Radiant rotating sunburst & backdrop dim during center showcase
    if (trophyPos.stage === 'showcase' || trophyPos.stage === 'leap') {
      const raysAlpha = trophyPos.stage === 'showcase'
        ? clamp(trophyPos.showFactor * 0.85, 0, 0.85)
        : clamp((c.time / CAUGHT_LEAP_END) * 0.45, 0, 0.45);
      if (raysAlpha > 0.02) {
        ctx.save();
        ctx.translate(trophyPos.x, trophyPos.y);
        const haloR = trophyPos.size * 1.38;
        const glow = ctx.createRadialGradient(0, 0, trophyPos.size * 0.12, 0, 0, haloR);
        glow.addColorStop(0, c.fish.rare ? `rgba(255, 232, 96, ${0.56 * raysAlpha})` : `rgba(255, 248, 200, ${0.46 * raysAlpha})`);
        glow.addColorStop(0.65, `rgba(120, 230, 255, ${0.18 * raysAlpha})`);
        glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, haloR, 0, tau);
        ctx.fill();

        // 12 slowly rotating sunlit victory rays (fast polygon fill)
        ctx.rotate(g.elapsed * 0.55);
        ctx.fillStyle = c.fish.rare ? `rgba(255, 236, 128, ${0.26 * raysAlpha})` : `rgba(255, 255, 255, ${0.20 * raysAlpha})`;
        for (let rIdx = 0; rIdx < 12; rIdx++) {
          ctx.rotate(tau / 12);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(-trophyPos.size * 0.12, -haloR * 0.96);
          ctx.lineTo(trophyPos.size * 0.12, -haloR * 0.96);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Draw the big fish / seafood trophy itself!
    ctx.save();
    ctx.globalAlpha = trophyPos.alpha;
    drawFishSprite(ctx, c.fish, trophyPos.x, trophyPos.y, trophyPos.size, trophyPos.angle, g.elapsed);
    ctx.restore();

    // Rich trophy nameplate underneath during center showcase
    if (trophyPos.stage === 'showcase' && trophyPos.showFactor > 0.05) {
      ctx.save();
      ctx.globalAlpha = trophyPos.showFactor;
      const plateW = clamp(w * 0.68, 230, 390);
      const plateH = clamp(unit * 0.135, 64, 84);
      const plateX = (w - plateW) * 0.5;
      const plateY = Math.min(h * 0.66, trophyPos.y + trophyPos.size * 0.72);
      panel(ctx, plateX, plateY, plateW, plateH, 18, 'rgba(11, 24, 38, 0.90)', c.fish.rare ? '#ffe252' : winnerCol);

      const who = g.anglers.length > 1 ? `玩家 ${c.winnerId + 1} 获得战利品！` : '🎉 获得战利品！';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${clamp(unit * 0.025, 12, 16)}px system-ui, "PingFang SC", sans-serif`;
      ctx.fillStyle = winnerCol;
      ctx.fillText(who, w * 0.5, plateY + plateH * 0.28);

      ctx.font = `900 ${clamp(unit * 0.040, 17, 26)}px system-ui, "PingFang SC", sans-serif`;
      ctx.fillStyle = c.fish.rare ? '#ffe96b' : '#ffffff';
      const titleLine = `【${c.fish.name}】  +${c.pts} 分`;
      ctx.fillText(titleLine, w * 0.5, plateY + plateH * 0.68, plateW - 24);
      ctx.restore();
    }
  }

  // Sparkling water splash droplets & golden pocket-entry sparkles
  for (let i = 0; i < g.droplets.length; i++) {
    const d = g.droplets[i];
    ctx.globalAlpha = clamp(d.life / d.maxLife, 0, 1);
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.arc(d.x * w, d.y * h, d.size, 0, tau);
    ctx.fill();
  }
  for (let i = 0; i < g.sparkles.length; i++) {
    const s = g.sparkles[i];
    const alpha = clamp(s.life / s.maxLife, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(s.x * w, s.y * h);
    ctx.fillStyle = s.color;
    const r = s.size;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.35, -r * 0.35);
    ctx.lineTo(r, 0);
    ctx.lineTo(r * 0.35, r * 0.35);
    ctx.lineTo(0, r);
    ctx.lineTo(-r * 0.35, r * 0.35);
    ctx.lineTo(-r, 0);
    ctx.lineTo(-r * 0.35, -r * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawPlayerCardsAndPockets(ctx, w, h, unit, g, trophyPos) {
  const count = g.anglers.length;
  for (let i = 0; i < count; i++) {
    const a = g.anglers[i];
    const {x, y, cardW, cardH, pocketX, pocketY, pocketR} = getPlayerCardLayout(w, h, unit, count, i);
    const col = playerColors[i];
    const locked = g.elapsed < a.earlyLockUntil;
    const isReceiving = g.caught?.winnerId === i && trophyPos?.stage === 'pocket';

    ctx.save();
    ctx.lineWidth = locked ? 2.4 : (isReceiving ? 2.8 : 1.8);
    panel(ctx, x, y, cardW, cardH, 14, 'rgba(14, 26, 40, 0.88)', locked ? '#ff6f61' : (isReceiving ? '#ffe96b' : col));

    // Visible woven fishing pocket ("口袋") inside the left side of this player's dock slot!
    const openAmt = isReceiving ? trophyPos.pocketOpen : 0;
    drawPlayerPocket(ctx, pocketX, pocketY, pocketR, col, a.pocketItems.length, a.pocketBounce, openAmt);

    const textLeft = pocketX + pocketR + 10;
    const textMaxW = Math.max(40, x + cardW - textLeft - 10);

    ctx.font = `850 ${clamp(unit * 0.027, 12, 16)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = col;
    ctx.fillText(`P${i + 1}`, textLeft, y + cardH * 0.33);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${a.score} 分`, x + cardW - 10, y + cardH * 0.33);

    ctx.font = `700 ${clamp(unit * 0.019, 10, 12.5)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'left';
    const showBadge = g.elapsed - a.badgeAt < 1.8 && a.badgeText;
    const latest = a.pocketItems[a.pocketItems.length - 1];
    const sub = showBadge
      ? a.badgeText
      : locked
        ? '太早啦 · 等下沉'
        : latest
          ? `口袋:${a.pocketItems.length} · ${latest.name}`
          : '口袋空空 · 等鱼上钩';
    ctx.fillStyle = showBadge ? a.badgeColor : (locked ? '#ff9a8c' : '#cde4f5');
    ctx.fillText(sub, textLeft, y + cardH * 0.72, textMaxW);
    ctx.restore();
  }
}

function drawCountdownOverlay(ctx, w, h, unit, g) {
  if (g.phase !== 'countdown') return;
  const num = clamp(Math.ceil(g.phaseTimer / COUNTDOWN_STEP), 1, 3);
  const fracInStep = (g.phaseTimer % COUNTDOWN_STEP) / COUNTDOWN_STEP || 1;
  const pop = 1 + Math.pow(fracInStep, 2) * 0.32;
  const cx = w * 0.5;
  const cy = h * 0.44;
  const r = clamp(unit * 0.13, 52, 92);

  ctx.save();
  // Round title badge right above the giant countdown number
  const roundLabel = `第 ${g.roundNum} 局 · 准备开始`;
  const rfz = clamp(unit * 0.032, 14, 22);
  ctx.font = `900 ${rfz}px system-ui, "PingFang SC", sans-serif`;
  const rw = Math.min(w - 40, ctx.measureText(roundLabel).width + 38);
  panel(ctx, cx - rw * 0.5, cy - r - rfz * 2.2, rw, rfz * 1.65, rfz * 0.82, 'rgba(11, 24, 38, 0.86)', '#78dcff');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#eaf8ff';
  ctx.fillText(roundLabel, cx, cy - r - rfz * 1.38);

  // Expanding ripple ring + big crisp countdown medallion
  ctx.globalAlpha = clamp(fracInStep * 0.75, 0, 0.75);
  ctx.strokeStyle = '#ffe96b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, r * (1.05 + (1 - fracInStep) * 0.55), 0, tau);
  ctx.stroke();

  ctx.globalAlpha = 1;
  ctx.translate(cx, cy);
  ctx.scale(pop, pop);
  ellipse(ctx, 0, 0, r, r, 'rgba(12, 28, 46, 0.90)', num === 1 ? '#ffe45e' : '#78dcff');
  ctx.font = `950 ${Math.round(r * 1.25)}px system-ui, "PingFang SC", sans-serif`;
  ctx.fillStyle = num === 1 ? '#ffe96b' : '#ffffff';
  ctx.fillText(String(num), 0, 4);
  ctx.restore();
}

function drawHud(ctx, w, h, unit, g) {
  const pad = clamp(unit * 0.022, 10, 18);
  const fz = clamp(unit * 0.025, 12, 16);
  const remain = Math.max(0, Math.ceil(ROUND_SECONDS - g.elapsed));

  // Top-left round + timer pill
  const topText = `🎣 第 ${g.roundNum} 局 · 剩余 ${remain}s`;
  ctx.save();
  ctx.font = `800 ${fz}px system-ui, "PingFang SC", sans-serif`;
  const tw = Math.min(w * 0.68, ctx.measureText(topText).width + 26);
  panel(ctx, pad, pad, tw, 34, 17, 'rgba(13, 30, 46, 0.78)', remain <= 10 ? '#ff6f61' : 'rgba(170, 238, 255, 0.55)');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = remain <= 10 ? '#ff968a' : '#f4fbff';
  ctx.fillText(topText, pad + 13, pad + 17, tw - 24);
  ctx.restore();

  // Center top cue banner (hidden during countdown since countdown shows its own clear center card)
  if (g.phase !== 'countdown') {
    const cueText = g.banner || (g.phase === 'float' ? '👀 盯紧水面浮球，下沉再往上拉！' : '');
    if (cueText) {
      const bfz = clamp(unit * 0.034, 14, 22);
      ctx.save();
      ctx.font = `900 ${bfz}px system-ui, "PingFang SC", sans-serif`;
      const bw = Math.min(w - 28, ctx.measureText(cueText).width + 34);
      const bx = (w - bw) * 0.5;
      const by = h * 0.12;
      const borderCol = g.phase === 'bite' ? '#ffe45e' : g.phase === 'caught' ? '#9bff8a' : 'rgba(255,255,255,0.35)';
      panel(ctx, bx, by, bw, bfz * 1.65, bfz * 0.82, 'rgba(12, 24, 38, 0.82)', borderCol);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = g.phase === 'bite' ? '#ffe970' : (g.banner ? g.bannerColor : '#eaf7ff');
      ctx.fillText(cueText, w * 0.5, by + bfz * 0.84, bw - 20);
      ctx.restore();
    }
  }
}

export const fishingGame = {
  start(options = {}) {
    const count = clamp(Math.floor(Number(options.players) || 1), 1, 4);
    game = {
      elapsed: 0,
      roundNum: 1,
      finished: false,
      screenShake: 0,
      phase: 'countdown',
      phaseTimer: COUNTDOWN_TOTAL,
      countdownNum: 3,
      floatWait: 2.0,
      nextNibble: 0.8,
      biteAt: 0,
      bobberX: 0.5,
      bobberY: 0.55,
      bobberSink: 0,
      nibbleDip: 0,
      shadowAngle: 0,
      shadowDist: 0.17,
      recentFishIds: [],
      nextFish: pickNextFish(),
      caught: null,
      banner: '',
      bannerColor: '#fff7d6',
      ripples: [],
      droplets: [],
      sparkles: [],
      anglers: Array.from({length: count}, (_, id) => makeAngler(id, count)),
      onSfx: options.onSfx,
      onFinish: options.onFinish
    };
    startCountdown(game, true);
  },

  update({dt, players = [], cameraVisible = false}) {
    const g = game;
    if (!g || g.finished) return;
    const step = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    g.elapsed += step;
    g.screenShake = Math.max(0, g.screenShake - step * 2.8);
    g.nibbleDip = Math.max(0, g.nibbleDip - step * 3.5);

    for (const a of g.anglers) {
      a.pullFlash = Math.max(0, a.pullFlash - step * 3.2);
      a.pocketBounce = Math.max(0, a.pocketBounce - step * 2.6);
      if (!cameraVisible) {
        a.smoothLift = Math.max(0, a.smoothLift - step * 2.5);
      }
    }

    if (cameraVisible) {
      updateCameraAnglers(g, players, step);
    }

    // Round & fishing phase machine
    g.phaseTimer -= step;
    if (g.phase === 'countdown') {
      const nextNum = clamp(Math.ceil(Math.max(0.001, g.phaseTimer) / COUNTDOWN_STEP), 1, 3);
      if (nextNum !== g.countdownNum && g.phaseTimer > 0) {
        g.countdownNum = nextNum;
        g.onSfx?.('coin');
      }
      if (g.phaseTimer <= 0) {
        scheduleNextCast(g);
      }
    } else if (g.phase === 'cast') {
      if (g.phaseTimer <= 0) enterFloatPhase(g);
    } else if (g.phase === 'float') {
      g.shadowAngle += step * (g.nextFish?.rare ? 1.55 : 1.05);
      const frac = clamp(g.phaseTimer / Math.max(0.5, g.floatWait), 0, 1);
      g.shadowDist = lerp(0.035, 0.17, frac);
      g.nextNibble -= step;
      if (g.nextNibble <= 0 && g.phaseTimer > 0.45) {
        g.nibbleDip = 0.75;
        g.nextNibble = 0.75 + Math.random() * 0.9;
        spawnRipple(g, g.bobberX, g.bobberY, 0.08, 'rgba(255,255,255,0.62)', 0.7);
      }
      if (g.phaseTimer <= 0) triggerBite(g);
    } else if (g.phase === 'bite') {
      if (Math.random() < step * 6) {
        spawnRipple(g, g.bobberX, g.bobberY, 0.14, 'rgba(255,255,255,0.75)', 0.65);
      }
      if (g.phaseTimer <= 0) {
        g.phase = 'escaped';
        g.phaseTimer = 1.35;
        g.bobberSink = 0;
        g.banner = '💨 慢了一步，战利品跑掉了！';
        g.bannerColor = '#ffd0b8';
        g.onSfx?.('miss');
      }
    } else if (g.phase === 'caught') {
      if (g.caught) {
        g.caught.time += step;
        // Emit gentle sparkle trail while gliding into the winner's pocket!
        if (g.caught.time > CAUGHT_SHOW_END && g.caught.time < CAUGHT_POCKET_AT && Math.random() < step * 18) {
          const p = easeInOutCubic((g.caught.time - CAUGHT_SHOW_END) / (CAUGHT_POCKET_AT - CAUGHT_SHOW_END));
          const winner = g.anglers[g.caught.winnerId];
          const px = lerp(0.50, winner ? winner.anchorX : 0.50, p);
          const py = lerp(0.41, 0.90, p);
          spawnSparkles(g, px, py, 2, playerColors[g.caught.winnerId]);
        }
        // Right when the fish drops into the winner's pocket, store it & trigger pocket bounce!
        if (!g.caught.pocketed && g.caught.time >= CAUGHT_POCKET_AT) {
          g.caught.pocketed = true;
          const winner = g.anglers[g.caught.winnerId];
          if (winner) {
            winner.pocketItems.push(g.caught.fish);
            winner.pocketBounce = 1.0;
            winner.badgeText = `🎒 已装入口袋！`;
            winner.badgeAt = g.elapsed;
            winner.badgeColor = '#ffe96b';
            spawnSparkles(g, winner.anchorX, 0.91, 18, playerColors[winner.id]);
          }
          g.onSfx?.('star', g.caught.winnerId);
        }
      }
      if (g.phaseTimer <= 0) {
        if (g.elapsed >= ROUND_SECONDS) {
          finishMatch(g);
          return;
        }
        startCountdown(g, false);
      }
    } else if (g.phase === 'escaped') {
      if (g.phaseTimer <= 0) {
        if (g.elapsed >= ROUND_SECONDS) {
          finishMatch(g);
          return;
        }
        startCountdown(g, false);
      }
    }

    // Decay ripples, droplets & sparkles in-place
    let rw = 0;
    for (let i = 0; i < g.ripples.length; i++) {
      g.ripples[i].life -= step;
      if (g.ripples[i].life > 0) g.ripples[rw++] = g.ripples[i];
    }
    g.ripples.length = rw;

    let dw = 0;
    for (let i = 0; i < g.droplets.length; i++) {
      const d = g.droplets[i];
      d.life -= step;
      if (d.life <= 0) continue;
      d.vy += 1.05 * step;
      d.x += d.vx * step;
      d.y += d.vy * step;
      g.droplets[dw++] = d;
    }
    g.droplets.length = dw;

    let sw = 0;
    for (let i = 0; i < g.sparkles.length; i++) {
      const s = g.sparkles[i];
      s.life -= step;
      if (s.life <= 0) continue;
      s.vy += 0.28 * step;
      s.x += s.vx * step;
      s.y += s.vy * step;
      g.sparkles[sw++] = s;
    }
    g.sparkles.length = sw;

    // Never cut off a celebratory trophy showcase mid-animation; finish after it enters the pocket!
    if (g.elapsed >= ROUND_SECONDS && g.phase !== 'caught') {
      finishMatch(g);
    }
  },

  draw(ctx, {w, h}) {
    const g = game;
    if (!g || !w || !h) return;
    const unit = Math.min(w, h);
    ctx.save();
    if (g.screenShake > 0.01) {
      const mag = g.screenShake * unit * 0.018;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }
    drawLakeBackdrop(ctx, w, h, g);
    drawBobberAndRipples(ctx, w, h, unit, g);
    drawRodsAndTrophy(ctx, w, h, unit, g);
    drawHud(ctx, w, h, unit, g);
    drawCountdownOverlay(ctx, w, h, unit, g);
    ctx.restore();
  },

  action(id = 0, move = 'pull') {
    const g = game;
    if (!g || g.finished) return;
    if (move === 'pull' || move === 'jump' || move === 'cast') {
      handlePullAttempt(g, g.anglers[id] || g.anglers[0]);
    }
  },

  tap(_x, _y, id = 0) {
    const g = game;
    if (!g || g.finished) return;
    handlePullAttempt(g, g.anglers[id] || g.anglers[0]);
  },

  // Exposed for deterministic regression testing
  _forceBiteForTest() {
    if (game) triggerBite(game);
  },

  get _stateForTest() {
    if (!game) return null;
    return {
      phase: game.phase,
      roundNum: game.roundNum,
      countdownNum: game.countdownNum,
      nextFishId: game.nextFish?.id || null,
      caught: game.caught ? {
        winnerId: game.caught.winnerId,
        fishId: game.caught.fish.id,
        time: game.caught.time,
        pocketed: game.caught.pocketed
      } : null,
      pockets: game.anglers.map(a => a.pocketItems.map(f => f.id))
    };
  },

  get scores() {
    return game ? game.anglers.map(a => a.score) : [];
  },

  stop() {
    game = null;
  }
};
