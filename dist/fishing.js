import {panel, ellipse} from './canvas-shapes.js';

// Motion-controlled Lakeside Fishing Race (体感钓鱼 · FISHING RUSH):
// - Red-and-white bobber floats on sunlit pond water with circling fish shadows
// - When the bobber plunges underwater ("浮球下沉！"), players yank their hands UP to pull the rod
// - Multiplayer reflex race: whoever pulls up first hooks & lands the leaping fish!
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const tau = Math.PI * 2;

const ROUND_SECONDS = 60;
const BITE_WINDOW = 2.6;
const EARLY_PULL_LOCK = 1.25;
const PULL_MIN_DISP = 0.085; // 8.5% frame height upward yank
const PULL_MIN_VEL = 0.42;   // Crisp upward stroke speed (normalized height/sec)

const playerColors = ['#d5f75a', '#ff9d78', '#78dcff', '#dba6ff'];

export const FISH_CATALOG = [
  {id: 'carp',      name: '蓝尾鲫鱼',   pts: 10, weight: 30, body: '#4ba8e8', fin: '#2768a8', belly: '#dff4ff', scale: 0.92, rare: false},
  {id: 'clown',     name: '珊瑚小丑鱼', pts: 15, weight: 26, body: '#ff7b2b', fin: '#e84c14', belly: '#fff8ef', scale: 0.95, stripe: true, rare: false},
  {id: 'puffer',    name: '胖河豚',     pts: 20, weight: 18, body: '#f5cc3b', fin: '#d99a1e', belly: '#fff6cc', scale: 1.04, round: true, rare: false},
  {id: 'octopus',   name: '粉红小章鱼', pts: 25, weight: 12, body: '#ff6ba8', fin: '#d43f7d', belly: '#ffd6e8', scale: 1.05, octo: true, rare: false},
  {id: 'shark',     name: '迷你小蓝鲨', pts: 35, weight: 8,  body: '#4876b5', fin: '#2a4a78', belly: '#e4f0ff', scale: 1.22, shark: true, rare: true},
  {id: 'goldkoi',   name: '黄金锦鲤王', pts: 50, weight: 6,  body: '#ffd038', fin: '#ff8a14', belly: '#fff8c8', scale: 1.32, crown: true, rare: true}
];

let game = null;

function pickNextFish() {
  const total = FISH_CATALOG.reduce((s, f) => s + f.weight, 0);
  let r = Math.random() * total;
  for (const fish of FISH_CATALOG) {
    r -= fish.weight;
    if (r <= 0) return fish;
  }
  return FISH_CATALOG[0];
}

function makeAngler(id, count) {
  const anchorX = count === 1 ? 0.50 : lerp(0.16, 0.84, id / (count - 1));
  return {
    id,
    anchorX,
    score: 0,
    catches: 0,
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

function spawnRipple(g, x, y, maxR = 0.12, color = 'rgba(255,255,255,0.78)', life = 1.0) {
  g.ripples.push({x, y, maxR, color, life, maxLife: life});
  if (g.ripples.length > 24) g.ripples.shift();
}

function spawnSplash(g, x, y, count = 18, power = 0.34, color = '#e8fbff') {
  for (let i = 0; i < count; i++) {
    const a = -Math.PI * (0.15 + Math.random() * 0.70);
    const sp = power * (0.35 + Math.random() * 0.95);
    const life = 0.42 + Math.random() * 0.45;
    g.droplets.push({
      x, y,
      vx: Math.cos(a) * sp * 0.65,
      vy: Math.sin(a) * sp,
      size: 2.5 + Math.random() * 4.5,
      color: i % 3 === 0 ? '#ffffff' : color,
      life, maxLife: life
    });
  }
  if (g.droplets.length > 140) g.droplets.splice(0, g.droplets.length - 140);
}

function scheduleNextCast(g) {
  g.phase = 'cast';
  g.phaseTimer = 0.52;
  g.nextFish = pickNextFish();
  g.bobberX = 0.50 + (Math.random() - 0.5) * 0.14;
  g.bobberY = 0.54 + (Math.random() - 0.5) * 0.05;
  g.bobberSink = 0;
  g.nibbleDip = 0;
  g.caught = null;
  g.banner = '';
  g.bannerColor = '#fff7d6';
  g.shadowAngle = Math.random() * tau;
  g.shadowDist = 0.16;
  spawnRipple(g, g.bobberX, g.bobberY, 0.09, 'rgba(255,255,255,0.75)', 0.9);
  spawnSplash(g, g.bobberX, g.bobberY, 8, 0.18);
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
  g.banner = g.nextFish.rare ? '✨ 大鱼咬钩！浮球下沉，快拉竿！' : '❗ 浮球下沉！快往上拉竿！';
  g.bannerColor = g.nextFish.rare ? '#ffe966' : '#ffef94';
  spawnRipple(g, g.bobberX, g.bobberY, 0.18, 'rgba(255,255,255,0.92)', 1.1);
  spawnRipple(g, g.bobberX, g.bobberY, 0.12, g.nextFish.rare ? 'rgba(255,224,96,0.9)' : 'rgba(130,235,255,0.85)', 0.75);
  spawnSplash(g, g.bobberX, g.bobberY, 22, 0.36, g.nextFish.rare ? '#fff2a6' : '#d6f8ff');
  g.onSfx?.('splash');
}

function handlePullAttempt(g, angler, pullStrength = 1) {
  if (!angler || g.finished) return false;
  if (g.elapsed < angler.earlyLockUntil) return false;
  if (g.elapsed - angler.lastPullAt < 0.28) return false;
  angler.lastPullAt = g.elapsed;
  angler.pullFlash = 1;
  angler.smoothLift = 1;

  if (g.phase === 'bite') {
    // FIRST player to pull up hooks & lands the fish!
    const fish = g.nextFish || FISH_CATALOG[0];
    const reactSec = Math.max(0.05, g.elapsed - g.biteAt);
    const reactMs = Math.round(reactSec * 1000);
    const speedBonus = reactSec < 0.45 ? 5 : 0;
    const totalPts = fish.pts + speedBonus;
    angler.score += totalPts;
    angler.catches += 1;
    if (angler.bestReactMs == null || reactMs < angler.bestReactMs) angler.bestReactMs = reactMs;
    angler.badgeText = `+${totalPts} 分 (${(reactSec).toFixed(2)}s)`;
    angler.badgeAt = g.elapsed;
    angler.badgeColor = fish.rare ? '#ffe766' : '#a8ff8a';

    g.phase = 'caught';
    g.phaseTimer = 1.70;
    g.bobberSink = 0;
    g.screenShake = fish.rare ? 0.52 : 0.28;
    g.caught = {
      winnerId: angler.id,
      fish,
      startX: g.bobberX,
      startY: g.bobberY,
      targetX: angler.anchorX,
      targetY: 0.88,
      t: 0,
      reactSec,
      pts: totalPts
    };
    const who = g.anglers.length > 1 ? `玩家 ${angler.id + 1} 抢先` : '';
    g.banner = `🎣 ${who}钓到【${fish.name}】+${totalPts} 分${speedBonus ? ' · 神速奖励!' : ''}`;
    g.bannerColor = fish.rare ? '#ffe766' : '#b8ff9c';
    spawnRipple(g, g.bobberX, g.bobberY, 0.22, 'rgba(255,255,255,0.95)', 1.15);
    spawnSplash(g, g.bobberX, g.bobberY, fish.rare ? 34 : 24, 0.46, fish.rare ? '#ffe88a' : '#d8f9ff');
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
    // Works naturally whether player holds imaginary rod with 1 hand or 2 hands!
    let hx, hy;
    if (lh && rh) {
      // Use the higher hand (smaller y) weighted toward average so raising either or both hands reads cleanly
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

    // Live visual lift of fishing rod mirroring player's hand elevation!
    const targetLift = clamp((0.76 - hy) / 0.45, 0, 1);
    a.smoothLift += (targetLift - a.smoothLift) * smooth;

    a.history.push({t: g.elapsed, y: hy});
    while (a.history.length > 1 && g.elapsed - a.history[0].t > 0.24) {
      a.history.shift();
    }

    // Measure upward stroke displacement over recent 0.24s + instantaneous upward velocity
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

  // Multiplayer tie-breaker: strongest/earliest upward yank on the same frame claims the fish first!
  if (pullCandidates.length) {
    pullCandidates.sort((x, y) => y.strength - x.strength);
    for (const c of pullCandidates) {
      const caught = handlePullAttempt(g, c.angler, c.strength);
      if (caught) break;
    }
  }
}

// =====================================================================
// PAINTERLY SUNLIT LAKESIDE POND, BOBBER, LEAPING FISH & RODS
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

  // Soft painterly clouds
  const drift = (g.elapsed * 5) % (w * 1.25);
  ctx.fillStyle = 'rgba(255, 251, 244, 0.78)';
  for (let i = 0; i < 3; i++) {
    const cx = ((w * (0.18 + i * 0.34) + drift * (0.18 + i * 0.05)) % (w * 1.2)) - w * 0.1;
    const cy = h * (0.10 + (i % 2) * 0.06);
    const sc = w * (0.055 + (i % 2) * 0.015);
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

  // Distant emerald lakeside hills & shoreline trees
  const hillGrad = ctx.createLinearGradient(0, horizon - h * 0.10, 0, horizon + 8);
  hillGrad.addColorStop(0, '#59a85a');
  hillGrad.addColorStop(1, '#2b6b42');
  ctx.fillStyle = hillGrad;
  ctx.beginPath();
  ctx.moveTo(0, horizon);
  ctx.quadraticCurveTo(w * 0.22, horizon - h * 0.11, w * 0.48, horizon - h * 0.04);
  ctx.quadraticCurveTo(w * 0.76, horizon - h * 0.13, w, horizon - h * 0.03);
  ctx.lineTo(w, horizon + 8);
  ctx.lineTo(0, horizon + 8);
  ctx.closePath();
  ctx.fill();

  // Shoreline tree tufts
  ctx.fillStyle = '#337a40';
  for (const [tx, tr] of [[0.08, 0.042], [0.16, 0.036], [0.29, 0.030], [0.71, 0.034], [0.84, 0.046], [0.94, 0.038]]) {
    ctx.beginPath();
    ctx.arc(w * tx, horizon - h * 0.025, w * tr, 0, tau);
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

  // Shimmering sunlight reflection path on water
  const sunGlow = ctx.createRadialGradient(w * 0.50, horizon + h * 0.06, 8, w * 0.50, horizon + h * 0.12, w * 0.36);
  sunGlow.addColorStop(0, 'rgba(255, 250, 205, 0.45)');
  sunGlow.addColorStop(0.55, 'rgba(170, 242, 255, 0.14)');
  sunGlow.addColorStop(1, 'rgba(120, 220, 255, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, horizon, w, h * 0.42);

  // Gentle horizontal animated water glints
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

  // Decorative floating lily pads on left & right pond edges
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

  // Golden underwater shimmer aura when a rare Golden Koi is circling!
  if ((g.phase === 'float' || g.phase === 'bite') && g.nextFish?.rare) {
    const gx = g.bobberX * w, gy = g.bobberY * h;
    const gr = Math.min(w, h) * (0.14 + 0.03 * Math.sin(g.elapsed * 6));
    const aura = ctx.createRadialGradient(gx, gy, 4, gx, gy, gr);
    aura.addColorStop(0, 'rgba(255, 232, 92, 0.38)');
    aura.addColorStop(1, 'rgba(255, 220, 60, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, tau);
    ctx.fill();
  }

  // Circling dark underwater fish shadow approaching the bobber during 'float'!
  if (g.phase === 'float') {
    const sx = (g.bobberX + Math.cos(g.shadowAngle) * g.shadowDist) * w;
    const sy = (g.bobberY + Math.sin(g.shadowAngle) * g.shadowDist * 0.45) * h;
    const heading = Math.atan2(Math.cos(g.shadowAngle) * 0.45, -Math.sin(g.shadowAngle));
    const len = Math.min(w, h) * 0.055 * (g.nextFish?.scale || 1);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(heading);
    ctx.fillStyle = g.nextFish?.rare ? 'rgba(218, 160, 32, 0.42)' : 'rgba(6, 36, 56, 0.38)';
    ctx.beginPath();
    ctx.ellipse(0, 0, len * 0.55, len * 0.22, 0, 0, tau);
    ctx.fill();
    // Tail wag
    const wag = Math.sin(g.elapsed * 10) * 4;
    ctx.beginPath();
    ctx.moveTo(-len * 0.46, 0);
    ctx.lineTo(-len * 0.85, -len * 0.20 + wag);
    ctx.lineTo(-len * 0.85, len * 0.20 + wag);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Warm wooden dock edge along bottom foreground
  const dockY = h * 0.88;
  const dockGrad = ctx.createLinearGradient(0, dockY, 0, h);
  dockGrad.addColorStop(0, '#9c6c42');
  dockGrad.addColorStop(0.25, '#7c512d');
  dockGrad.addColorStop(1, '#4a2d18');
  ctx.fillStyle = dockGrad;
  ctx.fillRect(0, dockY, w, h - dockY);
  ctx.strokeStyle = 'rgba(42, 24, 12, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, dockY);
  ctx.lineTo(w, dockY);
  for (let px = w * 0.1; px < w; px += w * 0.1) {
    ctx.moveTo(px, dockY);
    ctx.lineTo(px, h);
  }
  ctx.stroke();
}

function drawBobberAndRipples(ctx, w, h, unit, g) {
  // Expanding water ripples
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

  // Draw the iconic Red-and-White Floating Bobber Ball ("球浮在水面上，下沉时拉起")!
  if (g.phase === 'cast' || g.phase === 'float' || g.phase === 'bite' || g.phase === 'escaped') {
    const bx = g.bobberX * w;
    const bobWave = g.phase === 'float'
      ? Math.sin(g.elapsed * 3.4) * 4 + g.nibbleDip * 12
      : 0;
    const r = clamp(unit * 0.048, 20, 36);
    const waterlineY = g.bobberY * h;
    // When bobber sinks during 'bite', it plunges cleanly beneath the water surface!
    const sinkOffset = g.bobberSink * (r * 1.95);
    const by = waterlineY + bobWave + sinkOffset;

    ctx.save();
    // Clip bobber at the waterline so it genuinely looks submerged when sinking!
    ctx.beginPath();
    ctx.rect(0, 0, w, waterlineY + r * 0.35);
    ctx.clip();

    // Top stick pin
    ctx.strokeStyle = '#fff9df';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, by - r * 1.42);
    ctx.lineTo(bx, by - r * 0.85);
    ctx.stroke();

    // Red upper hemisphere
    ctx.fillStyle = '#e8382c';
    ctx.beginPath();
    ctx.arc(bx, by, r, Math.PI, 0);
    ctx.closePath();
    ctx.fill();

    // White lower hemisphere
    ctx.fillStyle = '#f8fbff';
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI);
    ctx.closePath();
    ctx.fill();

    // Glossy specular shine & dark outline
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(bx - r * 0.32, by - r * 0.36, r * 0.28, r * 0.16, -0.5, 0, tau);
    ctx.fill();
    ctx.strokeStyle = '#3b1c18';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, tau);
    ctx.stroke();
    ctx.restore();

    // Waterline foam ring around bobber
    ctx.save();
    ctx.strokeStyle = g.phase === 'bite' ? 'rgba(255, 255, 255, 0.96)' : 'rgba(220, 250, 255, 0.65)';
    ctx.lineWidth = g.phase === 'bite' ? 4 : 2;
    const foamR = r * (g.phase === 'bite' ? 1.35 + Math.sin(g.elapsed * 22) * 0.2 : 0.95);
    ctx.beginPath();
    ctx.ellipse(bx, waterlineY + r * 0.25, foamR, foamR * 0.34, 0, 0, tau);
    ctx.stroke();

    // Urgent pulsing exclamation badge right over the submerged bobber during 'bite'!
    if (g.phase === 'bite') {
      const pulse = 1 + Math.sin(g.elapsed * 24) * 0.12;
      const ey = waterlineY - r * 1.55;
      ctx.translate(bx, ey);
      ctx.scale(pulse, pulse);
      ellipse(ctx, 0, 0, r * 0.78, r * 0.78, '#ff432e', '#fff4a8');
      ctx.font = `900 ${Math.round(r * 0.95)}px system-ui, "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff9d6';
      ctx.fillText('拉!', 0, 1);
    }
    ctx.restore();
  }
}

function drawFishSprite(ctx, fish, x, y, size, angle) {
  ctx.save();
  ctx.translate(x, y);

  if (fish.octo) {
    // Cute playful pink octopus stays upright with gentle tilt while leaping
    ctx.rotate(Math.sin(angle) * 0.28);
    ctx.fillStyle = fish.body;
    ctx.strokeStyle = fish.fin;
    ctx.lineWidth = 2.4;
    for (let t = -2; t <= 2; t++) {
      ctx.beginPath();
      ctx.moveTo(t * size * 0.16, size * 0.15);
      ctx.quadraticCurveTo(t * size * 0.30, size * 0.45, t * size * 0.22, size * 0.68);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, -size * 0.04, size * 0.44, 0, tau);
    ctx.fill();
    ctx.stroke();
    for (const ex of [-size * 0.14, size * 0.14]) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex, -size * 0.04, size * 0.10, 0, tau);
      ctx.fill();
      ctx.fillStyle = '#1d1c2e';
      ctx.beginPath();
      ctx.arc(ex + size * 0.02, -size * 0.04, size * 0.05, 0, tau);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  ctx.rotate(angle);
  if (Math.cos(angle) < 0) ctx.scale(1, -1);

  // Tail fin
  ctx.fillStyle = fish.fin;
  ctx.beginPath();
  ctx.moveTo(-size * 0.48, 0);
  ctx.lineTo(-size * 0.96, -size * 0.38);
  ctx.lineTo(-size * 0.80, 0);
  ctx.lineTo(-size * 0.96, size * 0.38);
  ctx.closePath();
  ctx.fill();

  // Top dorsal fin
  ctx.beginPath();
  ctx.moveTo(-size * 0.18, -size * 0.32);
  ctx.quadraticCurveTo(0, -size * (fish.shark ? 0.78 : 0.62), size * 0.22, -size * 0.28);
  ctx.closePath();
  ctx.fill();

  // Body
  const rx = size * (fish.round ? 0.56 : 0.64);
  const ry = size * (fish.round ? 0.46 : 0.35);
  ctx.fillStyle = fish.body;
  ctx.strokeStyle = fish.fin;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, tau);
  ctx.fill();
  ctx.stroke();

  // Belly highlight
  ctx.fillStyle = fish.belly;
  ctx.beginPath();
  ctx.ellipse(size * 0.06, ry * 0.35, rx * 0.62, ry * 0.36, 0, 0, tau);
  ctx.fill();

  // Clownfish stripes
  if (fish.stripe) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-size * 0.14, -ry * 0.85, size * 0.14, ry * 1.7);
    ctx.fillRect(size * 0.18, -ry * 0.72, size * 0.12, ry * 1.44);
  }

  // Eye
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(rx * 0.54, -ry * 0.18, size * 0.11, 0, tau);
  ctx.fill();
  ctx.fillStyle = '#171c28';
  ctx.beginPath();
  ctx.arc(rx * 0.58, -ry * 0.18, size * 0.058, 0, tau);
  ctx.fill();

  // Golden crown on Legendary Golden Koi!
  if (fish.crown) {
    ctx.fillStyle = '#fff18c';
    ctx.strokeStyle = '#cc7a00';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-size * 0.12, -ry - 2);
    ctx.lineTo(-size * 0.16, -ry - size * 0.28);
    ctx.lineTo(0, -ry - size * 0.14);
    ctx.lineTo(size * 0.16, -ry - size * 0.28);
    ctx.lineTo(size * 0.12, -ry - 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawRodsLinesAndFish(ctx, w, h, unit, g) {
  const bobberPxX = g.bobberX * w;
  const bobberPxY = g.bobberY * h + g.bobberSink * clamp(unit * 0.048, 20, 36) * 1.2;

  // Draw each player's color-coded fishing rod + taut fishing line!
  for (const a of g.anglers) {
    const col = playerColors[a.id];
    const baseX = a.anchorX * w;
    const baseY = h * 1.02;
    const locked = g.elapsed < a.earlyLockUntil;
    const lift = clamp(a.smoothLift + a.pullFlash * 0.5, 0, 1.35);
    const wobble = locked ? Math.sin(g.elapsed * 32) * 14 : 0;

    // Rod tip rises dynamically as the player lifts their hand!
    const dirToCenter = a.anchorX < 0.45 ? 1 : a.anchorX > 0.55 ? -1 : 0;
    const tipX = baseX + dirToCenter * unit * 0.12 + wobble;
    const tipY = h * (0.83 - lift * 0.16);
    const ctrlX = lerp(baseX, tipX, 0.55);
    const ctrlY = lerp(baseY, tipY, 0.52) - lift * 22;

    // Fishing line connecting rod tip -> bobber (or leaping caught fish!)
    if (!locked) {
      let lineEndX = bobberPxX, lineEndY = bobberPxY;
      if (g.caught && g.caught.winnerId === a.id) {
        const ct = clamp(g.caught.t, 0, 1);
        lineEndX = lerp(g.caught.startX, g.caught.targetX, ct) * w;
        lineEndY = (lerp(g.caught.startY, g.caught.targetY, ct) - Math.sin(ct * Math.PI) * 0.38) * h;
      }
      ctx.save();
      ctx.strokeStyle = g.caught?.winnerId === a.id ? '#fff6a6' : 'rgba(255, 255, 255, 0.62)';
      ctx.lineWidth = g.caught?.winnerId === a.id ? 2.4 : 1.5;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      const sag = g.caught?.winnerId === a.id || g.phase === 'bite' ? 0 : 18;
      ctx.quadraticCurveTo((tipX + lineEndX) * 0.5, (tipY + lineEndY) * 0.5 + sag, lineEndX, lineEndY);
      ctx.stroke();
      ctx.restore();
    }

    // Wooden rod shaft + colored grip ring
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

    // Colored player indicator tip ring
    ellipse(ctx, tipX, tipY, 6, 6, col, '#1c242b');
    ctx.restore();
  }

  // Leaping caught fish flying out of the pond in a glorious arc!
  if (g.caught) {
    const c = g.caught;
    const t = clamp(c.t, 0, 1);
    const fx = lerp(c.startX, c.targetX, t) * w;
    const fy = (lerp(c.startY, c.targetY, t) - Math.sin(t * Math.PI) * 0.38) * h;
    const fishSize = clamp(unit * 0.092, 34, 68) * c.fish.scale;
    const ang = Math.atan2(-Math.cos(t * Math.PI) * 0.85, (c.targetX - c.startX) || 0.25);
    drawFishSprite(ctx, c.fish, fx, fy, fishSize, ang);
  }

  // Sparkling water splash droplets
  for (let i = 0; i < g.droplets.length; i++) {
    const d = g.droplets[i];
    ctx.globalAlpha = clamp(d.life / d.maxLife, 0, 1);
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.arc(d.x * w, d.y * h, d.size, 0, tau);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawHud(ctx, w, h, unit, g) {
  const pad = clamp(unit * 0.022, 10, 18);
  const fz = clamp(unit * 0.026, 12, 16);
  const remain = Math.max(0, Math.ceil(ROUND_SECONDS - g.elapsed));

  // Top-left timer & instructions pill
  const topText = `🎣 剩余 ${remain}s · 浮球下沉时向上拉竿！`;
  ctx.save();
  ctx.font = `800 ${fz}px system-ui, "PingFang SC", sans-serif`;
  const tw = Math.min(w * 0.68, ctx.measureText(topText).width + 26);
  panel(ctx, pad, pad, tw, 34, 17, 'rgba(13, 30, 46, 0.78)', remain <= 10 ? '#ff6f61' : 'rgba(170, 238, 255, 0.55)');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = remain <= 10 ? '#ff968a' : '#f4fbff';
  ctx.fillText(topText, pad + 13, pad + 17, tw - 24);
  ctx.restore();

  // Center dynamic cue banner ("浮球下沉！快拉竿！" / "钓到黄金锦鲤王 +50 分!")
  const cueText = g.banner || (g.phase === 'float' ? '👀 盯紧水面浮球，下沉再往上拉！' : '');
  if (cueText) {
    const bfz = clamp(unit * 0.036, 14, 24);
    ctx.save();
    ctx.font = `900 ${bfz}px system-ui, "PingFang SC", sans-serif`;
    const bw = Math.min(w - 28, ctx.measureText(cueText).width + 34);
    const bx = (w - bw) * 0.5;
    const by = h * 0.14;
    const borderCol = g.phase === 'bite' ? '#ffe45e' : g.phase === 'caught' ? '#9bff8a' : 'rgba(255,255,255,0.35)';
    panel(ctx, bx, by, bw, bfz * 1.65, bfz * 0.82, 'rgba(12, 24, 38, 0.80)', borderCol);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = g.phase === 'bite' ? '#ffe970' : (g.banner ? g.bannerColor : '#eaf7ff');
    ctx.fillText(cueText, w * 0.5, by + bfz * 0.84, bw - 20);
    ctx.restore();
  }

  // Bottom player scorecards along the wooden dock
  const count = g.anglers.length;
  const gap = clamp(unit * 0.018, 8, 14);
  const cardW = Math.min(220, (w - pad * 2 - gap * (count - 1)) / count);
  const cardH = clamp(unit * 0.115, 50, 66);
  const startX = (w - cardW * count - gap * (count - 1)) / 2;
  const cardY = h - cardH - 10;

  for (let i = 0; i < count; i++) {
    const a = g.anglers[i];
    const x = startX + i * (cardW + gap);
    const col = playerColors[i];
    const locked = g.elapsed < a.earlyLockUntil;
    ctx.save();
    ctx.lineWidth = locked ? 2.4 : 1.8;
    panel(ctx, x, cardY, cardW, cardH, 12, 'rgba(14, 26, 40, 0.86)', locked ? '#ff6f61' : col);
    ctx.font = `850 ${clamp(unit * 0.028, 12, 16)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = col;
    ctx.fillText(`P${i + 1}`, x + 12, cardY + cardH * 0.34);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${a.score} 分`, x + cardW - 12, cardY + cardH * 0.34);

    ctx.font = `700 ${clamp(unit * 0.020, 10, 12.5)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'left';
    const showBadge = g.elapsed - a.badgeAt < 1.5 && a.badgeText;
    const sub = showBadge
      ? a.badgeText
      : locked
        ? '太早啦 · 重新放线中'
        : `🐟 ${a.catches} 条${a.bestReactMs ? ` · 最快 ${(a.bestReactMs / 1000).toFixed(2)}s` : ''}`;
    ctx.fillStyle = showBadge ? a.badgeColor : (locked ? '#ff9a8c' : '#cde4f5');
    ctx.fillText(sub, x + 12, cardY + cardH * 0.72, cardW - 24);
    ctx.restore();
  }
}

export const fishingGame = {
  start(options = {}) {
    const count = clamp(Math.floor(Number(options.players) || 1), 1, 4);
    game = {
      elapsed: 0,
      finished: false,
      screenShake: 0,
      phase: 'cast',
      phaseTimer: 0.5,
      floatWait: 2.0,
      nextNibble: 0.8,
      biteAt: 0,
      bobberX: 0.5,
      bobberY: 0.54,
      bobberSink: 0,
      nibbleDip: 0,
      shadowAngle: 0,
      shadowDist: 0.16,
      nextFish: pickNextFish(),
      caught: null,
      banner: '',
      bannerColor: '#fff7d6',
      ripples: [],
      droplets: [],
      anglers: Array.from({length: count}, (_, id) => makeAngler(id, count)),
      onSfx: options.onSfx,
      onFinish: options.onFinish
    };
    scheduleNextCast(game);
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
      if (!cameraVisible) {
        a.smoothLift = Math.max(0, a.smoothLift - step * 2.5);
      }
    }

    // Update camera players' hand tracking & upward pull detection
    if (cameraVisible) {
      updateCameraAnglers(g, players, step);
    }

    // Bobber & fish bite phase machine
    g.phaseTimer -= step;
    if (g.phase === 'cast') {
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
        g.phaseTimer = 0.95;
        g.bobberSink = 0;
        g.banner = '💨 慢了一步，鱼跑掉了！';
        g.bannerColor = '#ffd0b8';
        g.onSfx?.('miss');
      }
    } else if (g.phase === 'caught') {
      if (g.caught) g.caught.t = clamp(g.caught.t + step * 1.15, 0, 1);
      if (g.phaseTimer <= 0) scheduleNextCast(g);
    } else if (g.phase === 'escaped') {
      if (g.phaseTimer <= 0) scheduleNextCast(g);
    }

    // Decay ripples & splash droplets in-place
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

    if (g.elapsed >= ROUND_SECONDS) {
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
    drawRodsLinesAndFish(ctx, w, h, unit, g);
    drawHud(ctx, w, h, unit, g);
    ctx.restore();
  },

  action(id = 0, move = 'pull') {
    const g = game;
    if (!g || g.finished) return;
    if (move === 'pull' || move === 'jump' || move === 'cast') {
      handlePullAttempt(g, g.anglers[id] || g.anglers[0], 1);
    }
  },

  tap(_x, _y, id = 0) {
    const g = game;
    if (!g || g.finished) return;
    handlePullAttempt(g, g.anglers[id] || g.anglers[0], 1);
  },

  // Exposed for deterministic regression testing
  _forceBiteForTest() {
    if (game) triggerBite(game);
  },

  get scores() {
    return game ? game.anglers.map(a => a.score) : [];
  },

  stop() {
    game = null;
  }
};
