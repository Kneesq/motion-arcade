import {panel} from './canvas-shapes.js';
import {renderSwing3D, disposeSwing3D, preloadSwingVisionWorld} from './swing-3d.js?v=15';
import {VISION_PCG_BIOMES, isVisionPcgEnv} from './visionpcg-host.js?v=2';

// High-Altitude Urban/Nature Web-Swinging (高空穿梭 · SKY SWING):
// - 8 selectable 3D environments: 高楼大厦, 森林, 峡谷河上, 云上 + 4 Vision PCG 3D worlds
// - 3 selectable target distances: 5000m, 7000m, 9000m with a visible 3D Finish Station (终点站)
// - 1P solo or 2P shared-screen mode: 2 distinct heroes in the same 3D scene, each independently
//   controlled by their own player's hands (hand MUST be strictly higher than shoulder to shoot!)
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const tau = Math.PI * 2;

const START_ALT = 68;         // Opening leap altitude (meters)
const MAX_ALT = 96;           // Upper canyon ceiling (meters)
const GRAVITY = 21.5;         // Downward gravity acceleration (m/s^2)
const MAX_FALL_VY = -34;      // Terminal plunge speed (m/s)
const ROPE_HOLD_MAX = 1.45;   // Auto-re-shoots fresh anchor ahead while hand stays raised above shoulder
const DEMO_PULSE_SEC = 0.85;  // Each demo tap/key holds the rope smoothly for 0.85s
const DIST_SCALE = 3.2;       // Superhero airspeed multiplier so 5000/7000/9000m runs pace ~45-85s!
const RESPAWN_DELAY_SEC = 2.6;// In 2P mode, a fallen player revives after 2.6s as long as teammate stays airborne!
const RESPAWN_GRACE_SEC = 1.8;// Gentle low-gravity air cushion right after respawning

export const SWING_SCENES = {
  city: {
    id: 'city',
    name: '高楼大厦',
    startBanner: '🏙 从摩天高楼跃下！双手举过肩膀射绳冲向终点站！',
    ropeCore: '#ffffff',
    ropeGlow: 'rgba(190, 232, 255, 0.48)'
  },
  forest: {
    id: 'forest',
    name: '森林',
    startBanner: '🌲 从巨树树冠跃下！双手举过肩膀射藤冲向终点站！',
    ropeCore: '#f2ffcf',
    ropeGlow: 'rgba(128, 226, 108, 0.50)'
  },
  canyon: {
    id: 'canyon',
    name: '峡谷河上',
    startBanner: '🏜 从赤岩悬崖跃下！举手射绳飞越激流冲向终点站！',
    ropeCore: '#fff9e0',
    ropeGlow: 'rgba(255, 198, 112, 0.50)'
  },
  clouds: {
    id: 'clouds',
    name: '云上',
    startBanner: '☁ 从云端浮岛跃下！举手射绳穿梭云海冲向终点站！',
    ropeCore: '#ffffff',
    ropeGlow: 'rgba(255, 232, 138, 0.52)'
  },
  vpcg_valley: {
    id: 'vpcg_valley',
    name: VISION_PCG_BIOMES.vpcg_valley.name,
    startBanner: VISION_PCG_BIOMES.vpcg_valley.startBanner,
    ropeCore: VISION_PCG_BIOMES.vpcg_valley.ropeCore,
    ropeGlow: VISION_PCG_BIOMES.vpcg_valley.ropeGlow
  },
  vpcg_dark: {
    id: 'vpcg_dark',
    name: VISION_PCG_BIOMES.vpcg_dark.name,
    startBanner: VISION_PCG_BIOMES.vpcg_dark.startBanner,
    ropeCore: VISION_PCG_BIOMES.vpcg_dark.ropeCore,
    ropeGlow: VISION_PCG_BIOMES.vpcg_dark.ropeGlow
  },
  vpcg_frost: {
    id: 'vpcg_frost',
    name: VISION_PCG_BIOMES.vpcg_frost.name,
    startBanner: VISION_PCG_BIOMES.vpcg_frost.startBanner,
    ropeCore: VISION_PCG_BIOMES.vpcg_frost.ropeCore,
    ropeGlow: VISION_PCG_BIOMES.vpcg_frost.ropeGlow
  },
  vpcg_lava: {
    id: 'vpcg_lava',
    name: VISION_PCG_BIOMES.vpcg_lava.name,
    startBanner: VISION_PCG_BIOMES.vpcg_lava.startBanner,
    ropeCore: VISION_PCG_BIOMES.vpcg_lava.ropeCore,
    ropeGlow: VISION_PCG_BIOMES.vpcg_lava.ropeGlow
  }
};

export const SWING_DISTANCES = [5000, 7000, 9000];

const HERO_THEMES = [
  {
    // P1: Iconic Spider Red & Navy Blue
    primary: '#d91e28',
    head: '#e0212b',
    headStroke: '#751018',
    secondary: '#1d325e',
    emblem: '#161b26',
    badge: '#d5f75a',
    badgeText: '#142014',
    label: 'P1'
  },
  {
    // P2: Sleek Sky-Cyan & Royal Purple
    primary: '#1eb7f0',
    head: '#29c6ff',
    headStroke: '#0d4e73',
    secondary: '#4b2a7d',
    emblem: '#ffffff',
    badge: '#ff9d78',
    badgeText: '#24140e',
    label: 'P2'
  }
];

const BUILDING_PALETTES = [
  {wall: '#9b4a3c', shade: '#6f3127', trim: '#d7b9a0', winLit: '#d8ebf8', winDark: '#334252', glass: false},
  {wall: '#d8cec1', shade: '#a79c8e', trim: '#efe7dc', winLit: '#c9e0f2', winDark: '#3c4957', glass: false},
  {wall: '#6e8ba2', shade: '#486075', trim: '#b8d1e4', winLit: '#e6f5ff', winDark: '#2e465b', glass: true},
  {wall: '#6d6b70', shade: '#49474c', trim: '#a6a2a8', winLit: '#d3e6f7', winDark: '#2c333d', glass: false},
  {wall: '#b87654', shade: '#875137', trim: '#e6ccb5', winLit: '#e0f0fa', winDark: '#3d4550', glass: false}
];

const FOREST_PALETTES = [
  {wall: '#6b472d', shade: '#472c1a', trim: '#3b8c3b', canopy: '#2d7a36', canopyHi: '#6bc44d'},
  {wall: '#785134', shade: '#52341e', trim: '#4b9e42', canopy: '#266e31', canopyHi: '#7cd459'},
  {wall: '#5c3c26', shade: '#3c2516', trim: '#347d34', canopy: '#35883e', canopyHi: '#8ade64'}
];

const CANYON_PALETTES = [
  {wall: '#c7643b', shade: '#8f3f21', trim: '#e8a26b', strata: '#a64d29'},
  {wall: '#d67b4b', shade: '#9c4e29', trim: '#f0b884', strata: '#b55c32'},
  {wall: '#b35334', shade: '#7d331d', trim: '#df915d', strata: '#913c21'}
];

const CLOUD_PALETTES = [
  {wall: '#f5f9ff', shade: '#d4e2f4', trim: '#ffe694', island: '#5db352', spire: '#f7d674'},
  {wall: '#fffaf2', shade: '#dbe5f2', trim: '#ffd670', island: '#69c25b', spire: '#fff0b8'}
];

const CAR_COLORS = ['#222733', '#38465e', '#d6a428', '#8c2e2e', '#d7dce5', '#2a5a78', '#465446'];

let game = null;

// Pure detector: hand must be strictly HIGHER than shoulder (smaller y) to shoot a web rope!
export function detectSwingHands(player) {
  if (!player) return {left: false, right: false, hasPlayer: false};
  const center = player.center || {x: 0.5, y: 0.55};
  const bodyH = Math.max(0.12, player.height || 0.28);
  const lSh = player.leftShoulder?.score >= 0.35 ? player.leftShoulder : null;
  const rSh = player.rightShoulder?.score >= 0.35 ? player.rightShoulder : null;
  const fallbackShY = center.y - bodyH * 0.44;
  const aboveMargin = Math.max(0.015, bodyH * 0.05);

  const checkSide = (hand, wrist, shoulder) => {
    const pt = hand?.score >= 0.38 ? hand : (wrist?.score >= 0.38 ? wrist : null);
    if (!pt) return false;
    const shY = shoulder ? shoulder.y : fallbackShY;
    return pt.y < shY - aboveMargin;
  };

  return {
    left: checkSide(player.leftHand, player.leftWrist, lSh),
    right: checkSide(player.rightHand, player.rightWrist, rSh),
    hasPlayer: true
  };
}

function makeHero(id, count) {
  const baseX = count === 1 ? 0 : (id === 0 ? -0.28 : 0.28);
  return {
    id,
    theme: HERO_THEMES[id % HERO_THEMES.length],
    baseX,
    laneX: baseX,
    alt: START_ALT,
    peakAlt: START_ALT,
    vy: 7.5,
    score: 0,
    distScore: 0,
    swings: 0,
    ringsCollected: 0,
    combo: 0,
    maxCombo: 0,
    lastSwingSide: '',
    lastSwingAt: -9,
    leftRope: {active: false, age: 0, shootT: 0, anchorZ: 0, anchorAlt: 70, sideX: -1},
    rightRope: {active: false, age: 0, shootT: 0, anchorZ: 0, anchorAlt: 70, sideX: 1},
    leftGrace: 0,
    rightGrace: 0,
    demoLeftHold: 0,
    demoRightHold: 0,
    crashed: false,
    crashedAtDist: 0,
    respawnTimer: 0,
    respawnGrace: 0,
    falls: 0
  };
}

function makeProp(env, side, z) {
  const palList = env === 'forest' ? FOREST_PALETTES
    : env === 'canyon' ? CANYON_PALETTES
    : env === 'clouds' ? CLOUD_PALETTES
    : BUILDING_PALETTES;
  const pal = palList[Math.floor(Math.random() * palList.length)];
  const depth = env === 'forest' ? (18 + Math.random() * 14) : (24 + Math.random() * 20);
  const height = env === 'clouds' ? (70 + Math.random() * 55) : (84 + Math.random() * 68);
  const setback = (Math.random() - 0.35) * 1.4;
  return {
    side,
    z,
    depth,
    height,
    setback,
    pal,
    rows: Math.max(6, Math.round(height / 7.5)),
    cols: Math.max(3, Math.round(depth / 5.5)),
    hasAwning: Math.random() < 0.7,
    awningColor: side < 0 ? '#2b4d7e' : '#3a4f70',
    hasTree: Math.random() < 0.45,
    hasSpire: Math.random() < 0.42,
    seed: Math.random() * 100
  };
}

function makeMover(env, z) {
  const lane = (Math.floor(Math.random() * 4) - 1.5) * 0.42;
  const goingAway = lane > 0;
  return {
    z,
    lane,
    speed: env === 'city'
      ? (goingAway ? (11 + Math.random() * 8) : -(9 + Math.random() * 7))
      : env === 'canyon'
        ? (8 + Math.random() * 7)
        : (6 + Math.random() * 6),
    color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)],
    isBus: Math.random() < 0.14,
    isTaxi: Math.random() < 0.22,
    size: 0.8 + Math.random() * 0.5,
    phase: Math.random() * tau
  };
}

function makeRing(z) {
  const laneOptions = [-0.42, 0, 0.42];
  return {
    z,
    lane: laneOptions[Math.floor(Math.random() * laneOptions.length)],
    alt: 30 + Math.random() * 38,
    collectedBy: -1,
    pulse: Math.random() * tau
  };
}

function spawnSpark(g, x, y, color = '#ffffff', count = 12) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * tau;
    const sp = 0.08 + Math.random() * 0.24;
    const life = 0.25 + Math.random() * 0.30;
    g.particles.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      size: 2.2 + Math.random() * 3.5,
      color,
      life, maxLife: life
    });
  }
  if (g.particles.length > 140) g.particles.splice(0, g.particles.length - 140);
}

function shootWeb(g, hero, side) {
  if (!hero || hero.crashed) return;
  const rope = side === 'left' ? hero.leftRope : hero.rightRope;
  rope.active = true;
  rope.age = 0;
  rope.shootT = 0;
  rope.anchorZ = g.worldZ + 46 + Math.random() * 18;
  rope.anchorAlt = clamp(hero.alt + 24 + Math.random() * 14, 48, 118);
  rope.sideX = side === 'left' ? -1 : 1;

  const pullBoost = hero.vy < 0 ? Math.min(26, -hero.vy * 0.72 + 12) : 9.5;
  hero.vy = clamp(hero.vy + pullBoost, 6.5, 29);
  g.vz = clamp(g.vz + 4.5, 28, 52);
  hero.swings += 1;

  if (hero.lastSwingSide && hero.lastSwingSide !== side && g.elapsed - hero.lastSwingAt < 3.0) {
    hero.combo = Math.min(20, hero.combo + 1);
  } else if (g.elapsed - hero.lastSwingAt > 3.2) {
    hero.combo = 1;
  }
  hero.maxCombo = Math.max(hero.maxCombo, hero.combo);
  hero.lastSwingSide = side;
  hero.lastSwingAt = g.elapsed;

  const bonus = 10 + Math.min(20, (hero.combo - 1) * 3);
  hero.score += bonus;
  const prefix = g.heroes.length > 1 ? `${hero.theme.label} ` : '';
  g.banner = side === 'left'
    ? (hero.combo >= 3 ? `🕸 ${prefix}左手射绳拉升！连荡 ×${hero.combo}` : `🕸 ${prefix}左手射绳拉升！`)
    : (hero.combo >= 3 ? `🕸 ${prefix}右手射绳拉升！连荡 ×${hero.combo}` : `🕸 ${prefix}右手射绳拉升！`);
  g.bannerColor = hero.combo >= 3 ? '#ffe86b' : '#e6f7ff';
  g.bannerTimer = 0.95;

  spawnSpark(g, side === 'left' ? 0.16 : 0.84, 0.16, g.scene.ropeCore, 9);
  g.onSfx?.('web', hero.id);
}

// 3D canyon perspective projection
function project(w, h, g, worldX, worldAlt, relZ) {
  const z = Math.max(1.2, relZ);
  const focal = Math.min(w, h) * 0.74;
  const camAlt = Math.max(6, g.camAlt + 4.5);
  const camX = g.camX;
  const horizonY = h * clamp(0.29 + (g.camAlt / MAX_ALT) * 0.07 - g.camVy * 0.0014, 0.22, 0.40);
  const scale = focal / z;
  const canyonHalfMeters = 22.5;
  const sx = w * 0.5 + (worldX - camX) * canyonHalfMeters * scale;
  const sy = horizonY + (camAlt - worldAlt) * scale;
  return {x: sx, y: sy, scale};
}

// =====================================================================
// RENDERING: 4 THEMED 3D CANYON WORLDS + FINISH STATION + HEROES
// =====================================================================
function drawSkyBackdrop(ctx, w, h, g) {
  const horizonY = h * clamp(0.29 + (g.camAlt / MAX_ALT) * 0.07 - g.camVy * 0.0014, 0.22, 0.40);
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY + h * 0.16);
  if (g.env === 'forest') {
    sky.addColorStop(0, '#3e8e7e');
    sky.addColorStop(0.50, '#9bd9b5');
    sky.addColorStop(0.88, '#e3f7d8');
    sky.addColorStop(1, '#fff8cc');
  } else if (g.env === 'canyon') {
    sky.addColorStop(0, '#3179c9');
    sky.addColorStop(0.52, '#86c2eb');
    sky.addColorStop(0.86, '#f7d8b5');
    sky.addColorStop(1, '#ffebb8');
  } else if (g.env === 'clouds') {
    sky.addColorStop(0, '#2a6fd1');
    sky.addColorStop(0.48, '#7ec2f7');
    sky.addColorStop(0.84, '#ffe6c9');
    sky.addColorStop(1, '#fff6df');
  } else {
    sky.addColorStop(0, '#5a99d6');
    sky.addColorStop(0.50, '#b5daf6');
    sky.addColorStop(0.88, '#eef5fa');
    sky.addColorStop(1, '#fff4da');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Radiant sunbeam glow + soft volumetric sunlight shafts pouring down into the canyon
  const sunX = w * (g.env === 'clouds' ? 0.50 : 0.36);
  const sunY = h * (g.env === 'clouds' ? 0.14 : 0.06);
  const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, Math.max(w, h) * 0.62);
  glow.addColorStop(0, 'rgba(255, 254, 242, 0.98)');
  glow.addColorStop(0.28, g.env === 'clouds' ? 'rgba(255, 234, 178, 0.58)' : 'rgba(255, 246, 215, 0.46)');
  glow.addColorStop(1, 'rgba(255, 246, 215, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h * 0.68);

  // Diagonal volumetric god-rays
  ctx.save();
  ctx.fillStyle = g.env === 'forest' ? 'rgba(246, 255, 214, 0.10)' : 'rgba(255, 250, 224, 0.09)';
  for (let i = 0; i < 3; i++) {
    const rayX = sunX + (i - 1) * w * 0.14;
    ctx.beginPath();
    ctx.moveTo(rayX - w * 0.03, 0);
    ctx.lineTo(rayX + w * 0.04, 0);
    ctx.lineTo(rayX + w * 0.22, horizonY + h * 0.18);
    ctx.lineTo(rayX + w * 0.06, horizonY + h * 0.18);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Distant 3D dual-face horizon silhouettes tailored per environment
  const midLeft = w * 0.20;
  const midW = w * 0.60;
  const baseY = horizonY + 14;

  if (g.env === 'city') {
    const towers = [
      [0.02, 0.13, 0.24, '#8d9fb5', '#6e8199', true],
      [0.14, 0.16, 0.34, '#a0b2c8', '#7c91aa', true],
      [0.30, 0.14, 0.29, '#7d92ab', '#5e738c', false],
      [0.44, 0.16, 0.36, '#96a9c0', '#70849c', true],
      [0.60, 0.14, 0.27, '#8296ad', '#62768f', false],
      [0.74, 0.15, 0.31, '#99abc0', '#75889e', true],
      [0.88, 0.12, 0.22, '#869bb3', '#667a91', false]
    ];
    for (const [fx, fw, fh, litCol, sideCol, hasSpire] of towers) {
      const bx = midLeft + fx * midW, bw = fw * midW, bh = fh * h;
      // Lit front face + shaded 3D right side bevel
      ctx.fillStyle = litCol;
      ctx.fillRect(bx, baseY - bh, bw * 0.76, bh + 30);
      ctx.fillStyle = sideCol;
      ctx.fillRect(bx + bw * 0.76, baseY - bh + 3, bw * 0.24, bh + 27);
      // Roof highlight ledge
      ctx.fillStyle = 'rgba(255, 252, 240, 0.55)';
      ctx.fillRect(bx, baseY - bh, bw * 0.76, 2.5);
      // Subtle floor-band reflections
      ctx.fillStyle = 'rgba(235, 246, 255, 0.36)';
      for (let ry = baseY - bh + 7; ry < baseY; ry += 8) ctx.fillRect(bx + 3, ry, bw * 0.68, 2.6);
      // Rooftop antenna spire & blinking aviation beacon
      if (hasSpire) {
        const sx = bx + bw * 0.38;
        ctx.strokeStyle = '#6c7e94';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(sx, baseY - bh); ctx.lineTo(sx, baseY - bh - 18); ctx.stroke();
        if (Math.sin(g.elapsed * 4.5 + fx * 12) > 0.2) {
          ctx.fillStyle = '#ff5c5c';
          ctx.beginPath(); ctx.arc(sx, baseY - bh - 18, 2.2, 0, tau); ctx.fill();
        }
      }
    }
  } else if (g.env === 'forest') {
    // Two-layer misty alpine forest ridges
    ctx.fillStyle = '#79b898';
    ctx.beginPath();
    ctx.moveTo(midLeft, baseY + 24);
    ctx.quadraticCurveTo(w * 0.35, baseY - h * 0.22, w * 0.50, baseY - h * 0.13);
    ctx.quadraticCurveTo(w * 0.68, baseY - h * 0.24, midLeft + midW, baseY + 24);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#44875a';
    ctx.beginPath();
    ctx.moveTo(midLeft, baseY + 24);
    ctx.quadraticCurveTo(w * 0.38, baseY - h * 0.15, w * 0.52, baseY - h * 0.08);
    ctx.quadraticCurveTo(w * 0.66, baseY - h * 0.17, midLeft + midW, baseY + 24);
    ctx.closePath();
    ctx.fill();
  } else if (g.env === 'canyon') {
    // Double-layered 3D sunlit red-rock mesas with lit & shaded faces
    ctx.fillStyle = '#d99870';
    ctx.beginPath();
    ctx.moveTo(midLeft, baseY + 24);
    ctx.lineTo(w * 0.30, baseY - h * 0.19);
    ctx.lineTo(w * 0.44, baseY - h * 0.19);
    ctx.lineTo(w * 0.51, baseY - h * 0.09);
    ctx.lineTo(w * 0.61, baseY - h * 0.21);
    ctx.lineTo(w * 0.73, baseY - h * 0.21);
    ctx.lineTo(midLeft + midW, baseY + 24);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ba6b44';
    ctx.beginPath();
    ctx.moveTo(midLeft, baseY + 24);
    ctx.lineTo(w * 0.34, baseY - h * 0.13);
    ctx.lineTo(w * 0.46, baseY - h * 0.13);
    ctx.lineTo(w * 0.52, baseY - h * 0.05);
    ctx.lineTo(w * 0.59, baseY - h * 0.15);
    ctx.lineTo(w * 0.70, baseY - h * 0.15);
    ctx.lineTo(midLeft + midW, baseY + 24);
    ctx.closePath();
    ctx.fill();
  } else {
    // Distant floating golden sky-citadel spires amidst volumetric sunlit cloud banks
    for (const [cx, cy, rx, ry] of [[0.38, -0.02, 0.11, 0.038], [0.50, -0.06, 0.14, 0.046], [0.62, -0.02, 0.11, 0.038]]) {
      const cg = ctx.createRadialGradient(w * cx, baseY + h * (cy - 0.02), 4, w * cx, baseY + h * cy, w * rx);
      cg.addColorStop(0, 'rgba(255, 254, 248, 0.96)');
      cg.addColorStop(0.65, 'rgba(235, 244, 255, 0.85)');
      cg.addColorStop(1, 'rgba(196, 218, 246, 0.55)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(w * cx, baseY + h * cy, w * rx, h * ry, 0, 0, tau);
      ctx.fill();
    }
  }

  // Soft atmospheric horizon mist blending distant silhouettes into the 3D canyon depth
  const mist = ctx.createLinearGradient(0, horizonY - h * 0.08, 0, horizonY + h * 0.06);
  mist.addColorStop(0, 'rgba(255, 250, 238, 0)');
  mist.addColorStop(0.65, g.env === 'forest' ? 'rgba(220, 246, 216, 0.42)' : 'rgba(255, 246, 228, 0.40)');
  mist.addColorStop(1, 'rgba(255, 246, 228, 0)');
  ctx.fillStyle = mist;
  ctx.fillRect(0, horizonY - h * 0.08, w, h * 0.14);
}

function drawGroundFloor(ctx, w, h, g) {
  const nearZ = 3.5;
  const farZ = 20000;
  const fl = project(w, h, g, -1.02, 0, farZ);
  const fr = project(w, h, g, 1.02, 0, farZ);
  const nl = project(w, h, g, -1.02, 0, nearZ);
  const nr = project(w, h, g, 1.02, 0, nearZ);

  const floorGrad = ctx.createLinearGradient(0, fl.y, 0, h);
  if (g.env === 'forest') {
    floorGrad.addColorStop(0, '#4f9c4e');
    floorGrad.addColorStop(0.5, '#2f7336');
    floorGrad.addColorStop(1, '#1d4d25');
  } else if (g.env === 'canyon') {
    floorGrad.addColorStop(0, '#50c7d9');
    floorGrad.addColorStop(0.45, '#1c9ab8');
    floorGrad.addColorStop(1, '#0e6180');
  } else if (g.env === 'clouds') {
    floorGrad.addColorStop(0, '#fff7e8');
    floorGrad.addColorStop(0.45, '#e8f1fc');
    floorGrad.addColorStop(1, '#c4d8f2');
  } else {
    floorGrad.addColorStop(0, '#5a606c');
    floorGrad.addColorStop(0.45, '#414652');
    floorGrad.addColorStop(1, '#2d313a');
  }

  ctx.fillStyle = floorGrad;
  ctx.beginPath();
  ctx.moveTo(fl.x, fl.y);
  ctx.lineTo(fr.x, fr.y);
  ctx.lineTo(nr.x, nr.y);
  ctx.lineTo(nl.x, nl.y);
  ctx.closePath();
  ctx.fill();

  if (g.env === 'city') {
    // Concrete sidewalks
    for (const [x1, x2, col] of [[-1.02, -0.78, '#a7a29c'], [0.78, 1.02, '#8b8783']]) {
      const a1 = project(w, h, g, x1, 0, farZ), a2 = project(w, h, g, x2, 0, farZ);
      const b2 = project(w, h, g, x2, 0, nearZ), b1 = project(w, h, g, x1, 0, nearZ);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(a1.x, a1.y); ctx.lineTo(a2.x, a2.y); ctx.lineTo(b2.x, b2.y); ctx.lineTo(b1.x, b1.y);
      ctx.closePath(); ctx.fill();
    }
    // Road lane dashes + BUS STOP
    const dashStep = 14;
    const dashBase = Math.floor(g.worldZ / dashStep) * dashStep;
    for (let dz = dashBase + dashStep; dz < g.worldZ + 185; dz += dashStep) {
      const rz1 = dz - g.worldZ, rz2 = rz1 + 5.5;
      if (rz1 < 4.5) continue;
      for (const lx of [-0.38, 0, 0.38]) {
        const p1 = project(w, h, g, lx, 0, rz1), p2 = project(w, h, g, lx, 0, rz2);
        ctx.strokeStyle = lx === 0 ? 'rgba(244, 215, 110, 0.72)' : 'rgba(235, 240, 246, 0.55)';
        ctx.lineWidth = clamp(p1.scale * 0.24, 1, 5);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      }
      if (Math.round(dz / dashStep) % 5 === 0 && rz1 > 6 && rz1 < 48) {
        const bp = project(w, h, g, 0.42, 0, rz1);
        const fz = clamp(bp.scale * 1.15, 8, 26);
        ctx.save();
        ctx.fillStyle = 'rgba(236, 198, 72, 0.65)';
        ctx.font = `900 ${Math.round(fz)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('BUS STOP', bp.x, bp.y);
        ctx.restore();
      }
    }
  } else if (g.env === 'forest') {
    // Sparkling woodland stream running through the mossy valley floor
    const sL1 = project(w, h, g, -0.34, 0, farZ), sR1 = project(w, h, g, 0.34, 0, farZ);
    const sL2 = project(w, h, g, -0.34, 0, nearZ), sR2 = project(w, h, g, 0.34, 0, nearZ);
    ctx.fillStyle = 'rgba(72, 188, 206, 0.78)';
    ctx.beginPath();
    ctx.moveTo(sL1.x, sL1.y); ctx.lineTo(sR1.x, sR1.y); ctx.lineTo(sR2.x, sR2.y); ctx.lineTo(sL2.x, sL2.y);
    ctx.closePath(); ctx.fill();
    // Sunlit ripples & forest fern patches
    const step = 16;
    const base = Math.floor(g.worldZ / step) * step;
    for (let dz = base + step; dz < g.worldZ + 175; dz += step) {
      const rz = dz - g.worldZ;
      if (rz < 5) continue;
      const p1 = project(w, h, g, Math.sin(dz * 0.2) * 0.16, 0, rz);
      const p2 = project(w, h, g, Math.sin(dz * 0.2) * 0.16, 0, rz + 5);
      ctx.strokeStyle = 'rgba(225, 255, 248, 0.55)';
      ctx.lineWidth = clamp(p1.scale * 0.3, 1, 5);
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    }
  } else if (g.env === 'canyon') {
    // Sandy canyon riverbanks
    for (const [x1, x2, col] of [[-1.02, -0.78, '#c97e4c'], [0.78, 1.02, '#ad6438']]) {
      const a1 = project(w, h, g, x1, 0, farZ), a2 = project(w, h, g, x2, 0, farZ);
      const b2 = project(w, h, g, x2, 0, nearZ), b1 = project(w, h, g, x1, 0, nearZ);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(a1.x, a1.y); ctx.lineTo(a2.x, a2.y); ctx.lineTo(b2.x, b2.y); ctx.lineTo(b1.x, b1.y);
      ctx.closePath(); ctx.fill();
    }
    // White-water canyon rapids foam streaks
    const step = 14;
    const base = Math.floor(g.worldZ / step) * step;
    for (let dz = base + step; dz < g.worldZ + 185; dz += step) {
      const rz = dz - g.worldZ;
      if (rz < 4.5) continue;
      for (const lx of [-0.42, -0.08, 0.24, 0.52]) {
        const sway = Math.sin(dz * 0.3 + lx * 5) * 0.08;
        const p1 = project(w, h, g, lx + sway, 0, rz);
        const p2 = project(w, h, g, lx + sway, 0, rz + 6.5);
        ctx.strokeStyle = 'rgba(235, 253, 255, 0.62)';
        ctx.lineWidth = clamp(p1.scale * 0.32, 1.2, 6);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      }
    }
  } else if (g.env === 'clouds') {
    // Rolling sea of fluffy cumulus puffs rushing underneath
    const step = 18;
    const base = Math.floor(g.worldZ / step) * step;
    for (let dz = base + 170; dz >= base + step; dz -= step) {
      const rz = dz - g.worldZ;
      if (rz < 5) continue;
      for (const lx of [-0.62, -0.18, 0.22, 0.64]) {
        const jitter = Math.sin(dz * 0.4 + lx * 9) * 0.14;
        const p = project(w, h, g, lx + jitter, 0, rz);
        const rx = clamp(p.scale * 6.8, 8, 160);
        const ry = rx * 0.44;
        ctx.fillStyle = (Math.round(dz / step) % 2 === 0) ? 'rgba(255, 255, 255, 0.85)' : 'rgba(236, 245, 255, 0.78)';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, rx, ry, 0, 0, tau);
        ctx.fill();
      }
    }
  }

  // Draw moving floor objects (City cars / Canyon rafts / Forest rocks / Cloud gliders)
  const visibleMovers = g.movers
    .map(m => ({m, rz: m.z - g.worldZ}))
    .filter(item => item.rz > 4.5 && item.rz < 190)
    .sort((a, b) => b.rz - a.rz);

  for (const {m, rz} of visibleMovers) {
    const p = project(w, h, g, m.lane, 0, rz);
    if (g.env === 'city') {
      const carW = clamp(p.scale * (m.isBus ? 3.4 : 2.55), 4, 88);
      const carH = clamp(p.scale * (m.isBus ? 2.7 : 1.65), 3, 54);
      const x = p.x - carW * 0.5, y = p.y - carH;
      ctx.fillStyle = 'rgba(12, 16, 22, 0.48)';
      ctx.fillRect(x - 2, p.y - carH * 0.16, carW + 4, carH * 0.26);
      ctx.fillStyle = m.isTaxi ? '#e6b822' : m.color;
      ctx.beginPath(); ctx.roundRect(x, y, carW, carH, clamp(carW * 0.14, 1, 6)); ctx.fill();
      ctx.fillStyle = 'rgba(195, 225, 248, 0.58)';
      ctx.fillRect(x + carW * 0.14, y + carH * 0.15, carW * 0.72, carH * 0.34);
      if (carW > 9) {
        ctx.fillStyle = m.lane > 0 ? '#ff5447' : '#fff4c2';
        ctx.fillRect(x + carW * 0.1, y + carH * 0.68, carW * 0.18, Math.max(2, carH * 0.14));
        ctx.fillRect(x + carW * 0.72, y + carH * 0.68, carW * 0.18, Math.max(2, carH * 0.14));
      }
    } else if (g.env === 'canyon') {
      // Colorful white-water canyon raft / kayak
      const rw = clamp(p.scale * 2.4, 4, 58);
      const rh = rw * 0.48;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.beginPath(); ctx.ellipse(p.x, p.y + rh * 0.3, rw * 0.72, rh * 0.5, 0, 0, tau); ctx.fill();
      ctx.fillStyle = m.isTaxi ? '#ff9f1c' : '#e84a3c';
      ctx.beginPath(); ctx.ellipse(p.x, p.y, rw * 0.55, rh * 0.45, 0, 0, tau); ctx.fill();
    } else if (g.env === 'forest') {
      // Mossy woodland boulders & fern tufts
      const br = clamp(p.scale * 2.2 * m.size, 3, 52);
      ctx.fillStyle = '#5c665f';
      ctx.beginPath(); ctx.ellipse(p.x, p.y - br * 0.2, br, br * 0.55, 0, 0, tau); ctx.fill();
      ctx.fillStyle = '#68b84c';
      ctx.beginPath(); ctx.ellipse(p.x - br * 0.2, p.y - br * 0.55, br * 0.65, br * 0.28, 0, 0, tau); ctx.fill();
    } else {
      // Soaring sunlit sky-birds / paper gliders above the clouds
      const wing = clamp(p.scale * 2.8, 4, 46);
      const flap = Math.sin(g.elapsed * 8 + m.phase) * wing * 0.3;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = clamp(wing * 0.14, 1.5, 4);
      ctx.beginPath();
      ctx.moveTo(p.x - wing, p.y - flap);
      ctx.quadraticCurveTo(p.x - wing * 0.3, p.y - wing * 0.35, p.x, p.y);
      ctx.quadraticCurveTo(p.x + wing * 0.3, p.y - wing * 0.35, p.x + wing, p.y - flap);
      ctx.stroke();
    }
  }
}

function drawCanyonWalls(ctx, w, h, g) {
  const sorted = g.props
    .map(b => ({b, zNear: b.z - g.worldZ, zFar: b.z + b.depth - g.worldZ}))
    .filter(item => item.zFar > 2.2 && item.zNear < 215)
    .sort((a, b) => b.zNear - a.zNear);

  for (const {b, zNear, zFar} of sorted) {
    const z0 = Math.max(1.9, zNear);
    const z1 = Math.max(z0 + 1, zFar);
    const s = b.side;
    const innerX = s * (1.02 + b.setback * 0.04);
    const outerX = s * 2.55;

    const pNearBot = project(w, h, g, innerX, 0, z0);
    const pNearTop = project(w, h, g, innerX, b.height, z0);
    const pFarBot = project(w, h, g, innerX, 0, z1);
    const pFarTop = project(w, h, g, innerX, b.height, z1);
    const pOutBot = project(w, h, g, outerX, 0, z0);
    const pOutTop = project(w, h, g, outerX, b.height, z0);
    const pOutFarTop = project(w, h, g, outerX, b.height, z1);

    if (g.env === 'city') {
      // 3D Rooftop slab when building top is visible beneath the hero's altitude!
      if (b.height < g.camAlt + 12) {
        ctx.fillStyle = b.pal.trim;
        ctx.beginPath();
        ctx.moveTo(pOutTop.x, pOutTop.y);
        ctx.lineTo(pNearTop.x, pNearTop.y);
        ctx.lineTo(pFarTop.x, pFarTop.y);
        ctx.lineTo(pOutFarTop.x, pOutFarTop.y);
        ctx.closePath();
        ctx.fill();
      }

      // Front gap wall (facing toward camera) with vertical gradient lighting
      const frontGrad = ctx.createLinearGradient(0, pNearTop.y, 0, pNearBot.y);
      frontGrad.addColorStop(0, s < 0 ? b.pal.wall : b.pal.shade);
      frontGrad.addColorStop(1, '#2a303b');
      ctx.fillStyle = frontGrad;
      ctx.beginPath();
      ctx.moveTo(pOutTop.x, pOutTop.y); ctx.lineTo(pNearTop.x, pNearTop.y);
      ctx.lineTo(pNearBot.x, pNearBot.y); ctx.lineTo(pOutBot.x, pOutBot.y);
      ctx.closePath(); ctx.fill();

      // Canyon-facing 3D facade with sunlit upper crown & shaded street-level base
      const fg = ctx.createLinearGradient(pNearTop.x, pNearTop.y, pFarBot.x, pFarBot.y);
      fg.addColorStop(0, b.pal.wall);
      fg.addColorStop(0.62, b.pal.shade);
      fg.addColorStop(1, '#262d38');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(pNearTop.x, pNearTop.y); ctx.lineTo(pFarTop.x, pFarTop.y);
      ctx.lineTo(pFarBot.x, pFarBot.y); ctx.lineTo(pNearBot.x, pNearBot.y);
      ctx.closePath(); ctx.fill();

      // Crisp 3D roof cornice & vertical corner specular bevel highlight
      ctx.strokeStyle = b.pal.trim;
      ctx.lineWidth = clamp(pNearTop.scale * 0.28, 1.2, 4.5);
      ctx.beginPath(); ctx.moveTo(pNearTop.x, pNearTop.y); ctx.lineTo(pFarTop.x, pFarTop.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 252, 240, 0.42)';
      ctx.lineWidth = clamp(pNearTop.scale * 0.14, 1, 2.5);
      ctx.beginPath(); ctx.moveTo(pNearTop.x, pNearTop.y); ctx.lineTo(pNearBot.x, pNearBot.y); ctx.stroke();

      if (z0 < 125) {
        const visRows = Math.min(b.rows, z0 < 45 ? 11 : 7);
        const visCols = Math.min(b.cols, z0 < 45 ? 6 : 4);
        for (let r = 0; r < visRows; r++) {
          const v0 = 0.14 + (r / visRows) * 0.80, v1 = v0 + (0.56 / visRows);
          for (let c = 0; c < visCols; c++) {
            const u0 = 0.08 + (c / visCols) * 0.84, u1 = u0 + (b.pal.glass ? 0.78 : 0.52) / visCols;
            const xA = lerp(pNearTop.x, pFarTop.x, u0), xB = lerp(pNearTop.x, pFarTop.x, u1);
            const topA = lerp(pNearTop.y, pFarTop.y, u0), botA = lerp(pNearBot.y, pFarBot.y, u0);
            const topB = lerp(pNearTop.y, pFarTop.y, u1), botB = lerp(pNearBot.y, pFarBot.y, u1);
            const warmLit = ((r * 7 + c * 13 + Math.round(b.height)) % 11) === 0;
            ctx.fillStyle = warmLit
              ? 'rgba(255, 232, 165, 0.80)'
              : b.pal.glass
                ? (s < 0 ? 'rgba(225, 245, 255, 0.74)' : 'rgba(176, 212, 238, 0.58)')
                : b.pal.winDark;
            ctx.beginPath();
            ctx.moveTo(xA, lerp(botA, topA, v1)); ctx.lineTo(xB, lerp(botB, topB, v1));
            ctx.lineTo(xB, lerp(botB, topB, v0)); ctx.lineTo(xA, lerp(botA, topA, v0));
            ctx.closePath(); ctx.fill();
          }
        }
        // Reflective diagonal sky-glare band across glass curtain-wall skyscrapers
        if (b.pal.glass) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
          ctx.beginPath();
          ctx.moveTo(lerp(pNearTop.x, pFarTop.x, 0.15), lerp(pNearTop.y, pFarTop.y, 0.15));
          ctx.lineTo(lerp(pNearTop.x, pFarTop.x, 0.42), lerp(pNearTop.y, pFarTop.y, 0.42));
          ctx.lineTo(lerp(pNearBot.x, pFarBot.x, 0.22), lerp(pNearBot.y, pFarBot.y, 0.22));
          ctx.lineTo(lerp(pNearBot.x, pFarBot.x, 0.04), lerp(pNearBot.y, pFarBot.y, 0.04));
          ctx.closePath();
          ctx.fill();
        }
        if (b.hasAwning && z0 < 85) {
          const a1 = project(w, h, g, innerX, 9.2, z0), a2 = project(w, h, g, innerX, 9.2, z1);
          const b2 = project(w, h, g, innerX, 6.5, z1), b1 = project(w, h, g, innerX, 6.5, z0);
          ctx.fillStyle = b.awningColor;
          ctx.beginPath(); ctx.moveTo(a1.x, a1.y); ctx.lineTo(a2.x, a2.y); ctx.lineTo(b2.x, b2.y); ctx.lineTo(b1.x, b1.y); ctx.closePath(); ctx.fill();
        }
        if (b.hasTree && zNear > 6 && zNear < 110) {
          const tp = project(w, h, g, s * 0.84, 0, zNear + b.depth * 0.35);
          const tr = clamp(tp.scale * 2.3, 3, 42);
          ctx.fillStyle = '#4e3927';
          ctx.fillRect(tp.x - tr * 0.14, tp.y - tr * 1.4, tr * 0.28, tr * 1.4);
          const tg = ctx.createRadialGradient(tp.x - tr * 0.3, tp.y - tr * 1.95, tr * 0.12, tp.x, tp.y - tr * 1.65, tr * 1.1);
          tg.addColorStop(0, '#9cd957');
          tg.addColorStop(0.55, '#548e32');
          tg.addColorStop(1, '#264d1a');
          ctx.fillStyle = tg;
          ctx.beginPath(); ctx.arc(tp.x, tp.y - tr * 1.65, tr, 0, tau); ctx.fill();
        }
      }
      // Subtle atmospheric depth haze on distant skyscrapers
      if (z0 > 95) {
        const haze = clamp((z0 - 95) / 140, 0, 0.42);
        ctx.fillStyle = `rgba(218, 234, 248, ${haze.toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(pNearTop.x, pNearTop.y); ctx.lineTo(pFarTop.x, pFarTop.y);
        ctx.lineTo(pFarBot.x, pFarBot.y); ctx.lineTo(pNearBot.x, pNearBot.y);
        ctx.closePath(); ctx.fill();
      }
    } else if (g.env === 'forest') {
      // Colossal cylindrical 3D-shaded redwood trunks + volumetric foliage canopies!
      const trunkMidZ = (z0 + z1) * 0.5;
      const tb = project(w, h, g, innerX * 1.06, 0, trunkMidZ);
      const tt = project(w, h, g, innerX * 1.06, b.height, trunkMidZ);
      const tw = clamp(tb.scale * 4.4, 8, 120);
      const bg = ctx.createLinearGradient(tb.x - tw * 0.5, 0, tb.x + tw * 0.5, 0);
      bg.addColorStop(0, s < 0 ? '#362112' : '#966942');
      bg.addColorStop(0.45, b.pal.wall);
      bg.addColorStop(1, s < 0 ? '#966942' : '#362112');
      ctx.fillStyle = bg;
      ctx.fillRect(tb.x - tw * 0.5, tt.y, tw, tb.y - tt.y + 8);
      if (tw > 16) {
        ctx.strokeStyle = 'rgba(42, 24, 12, 0.36)';
        ctx.lineWidth = Math.max(1.5, tw * 0.06);
        for (const ox of [-0.24, 0.04, 0.28]) {
          ctx.beginPath(); ctx.moveTo(tb.x + tw * ox, tt.y); ctx.lineTo(tb.x + tw * ox, tb.y); ctx.stroke();
        }
      }
      // 3D volumetric sphere-cluster canopies with sunlit crown highlight & cool shadow base
      const canR = clamp(tt.scale * 13.5, 16, 260);
      for (const [ox, oy, radM] of [[0.22, 0.55, 0.86], [-0.35, 0.25, 1.0]]) {
        const cx = tt.x + s * canR * ox, cy = tt.y + canR * oy, rr = canR * radM;
        const cg = ctx.createRadialGradient(cx - s * rr * 0.28, cy - rr * 0.32, rr * 0.1, cx, cy, rr * 1.05);
        cg.addColorStop(0, b.pal.canopyHi);
        cg.addColorStop(0.55, b.pal.canopy);
        cg.addColorStop(1, '#143d1d');
        ctx.fillStyle = cg;
        ctx.beginPath(); ctx.arc(cx, cy, rr, 0, tau); ctx.fill();
      }
    } else if (g.env === 'canyon') {
      // Towering 3D red-rock terraced sandstone cliff walls + sunlit mesa plateau top!
      if (b.height < g.camAlt + 12) {
        ctx.fillStyle = '#efb37e';
        ctx.beginPath();
        ctx.moveTo(pOutTop.x, pOutTop.y); ctx.lineTo(pNearTop.x, pNearTop.y);
        ctx.lineTo(pFarTop.x, pFarTop.y); ctx.lineTo(pOutFarTop.x, pOutFarTop.y);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = b.pal.shade;
      ctx.beginPath();
      ctx.moveTo(pOutTop.x, pOutTop.y); ctx.lineTo(pNearTop.x, pNearTop.y);
      ctx.lineTo(pNearBot.x, pNearBot.y); ctx.lineTo(pOutBot.x, pOutBot.y);
      ctx.closePath(); ctx.fill();

      const cg = ctx.createLinearGradient(pNearTop.x, pNearTop.y, pFarBot.x, pFarBot.y);
      cg.addColorStop(0, b.pal.trim);
      cg.addColorStop(0.35, b.pal.wall);
      cg.addColorStop(1, '#5e2212');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.moveTo(pNearTop.x, pNearTop.y); ctx.lineTo(pFarTop.x, pFarTop.y);
      ctx.lineTo(pFarBot.x, pFarBot.y); ctx.lineTo(pNearBot.x, pNearBot.y);
      ctx.closePath(); ctx.fill();

      // Sunlit upper cliff rim highlight
      ctx.strokeStyle = 'rgba(255, 228, 178, 0.72)';
      ctx.lineWidth = clamp(pNearTop.scale * 0.28, 1.5, 5);
      ctx.beginPath(); ctx.moveTo(pNearTop.x, pNearTop.y); ctx.lineTo(pFarTop.x, pFarTop.y); ctx.stroke();

      if (z0 < 130) {
        ctx.fillStyle = b.pal.strata;
        for (const frac of [0.22, 0.46, 0.70, 0.86]) {
          const yN1 = lerp(pNearBot.y, pNearTop.y, frac), yN2 = lerp(pNearBot.y, pNearTop.y, frac + 0.06);
          const yF1 = lerp(pFarBot.y, pFarTop.y, frac), yF2 = lerp(pFarBot.y, pFarTop.y, frac + 0.06);
          ctx.beginPath();
          ctx.moveTo(pNearTop.x, yN2); ctx.lineTo(pFarTop.x, yF2);
          ctx.lineTo(pFarTop.x, yF1); ctx.lineTo(pNearTop.x, yN1);
          ctx.closePath(); ctx.fill();
        }
      }
    } else {
      // Cloud Kingdom: 3D radial-shaded volumetric cumulus pillars + faceted floating sky islands!
      const midZ = (z0 + z1) * 0.5;
      const pTop = project(w, h, g, innerX * 1.08, b.height * 0.88, midZ);
      const pMid = project(w, h, g, innerX * 1.12, b.height * 0.45, midZ);
      const r = clamp(pTop.scale * 11.5, 14, 220);

      for (const [py, mult] of [[pMid.y + r * 0.4, 0.92], [pMid.y, 1.0], [pTop.y + r * 0.2, 0.88]]) {
        const rr = r * mult;
        const cg = ctx.createRadialGradient(pTop.x - rr * 0.2, py - rr * 0.35, rr * 0.08, pTop.x, py, rr);
        cg.addColorStop(0, '#ffffff');
        cg.addColorStop(0.58, b.pal.wall);
        cg.addColorStop(1, '#b8cfe8');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.ellipse(pTop.x, py, rr, rr * 0.56, 0, 0, tau);
        ctx.fill();
      }
      if (b.hasSpire && z0 < 140) {
        const islW = r * 0.95;
        // 3D two-face sculpted floating island rock underside
        ctx.fillStyle = '#9c8062';
        ctx.beginPath();
        ctx.moveTo(pTop.x - islW * 0.65, pTop.y);
        ctx.lineTo(pTop.x, pTop.y);
        ctx.lineTo(pTop.x, pTop.y + islW * 0.66);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#66513c';
        ctx.beginPath();
        ctx.moveTo(pTop.x, pTop.y);
        ctx.lineTo(pTop.x + islW * 0.65, pTop.y);
        ctx.lineTo(pTop.x, pTop.y + islW * 0.66);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = b.pal.island;
        ctx.beginPath();
        ctx.ellipse(pTop.x, pTop.y, islW * 0.72, islW * 0.18, 0, 0, tau);
        ctx.fill();
        // 3D dual-face golden sky spire
        ctx.fillStyle = '#fff3b0';
        ctx.beginPath();
        ctx.moveTo(pTop.x - islW * 0.14, pTop.y - 2);
        ctx.lineTo(pTop.x, pTop.y - islW * 0.84);
        ctx.lineTo(pTop.x, pTop.y - 2);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#d49d2a';
        ctx.beginPath();
        ctx.moveTo(pTop.x, pTop.y - 2);
        ctx.lineTo(pTop.x, pTop.y - islW * 0.84);
        ctx.lineTo(pTop.x + islW * 0.14, pTop.y - 2);
        ctx.closePath(); ctx.fill();
      }
    }
  }
}

function drawLaunchPlatform(ctx, w, h, g) {
  const ledgeRelZ = 14 - g.worldZ;
  if (ledgeRelZ < -12) return;
  const rz = Math.max(1.8, ledgeRelZ);
  const pl = project(w, h, g, -0.78, START_ALT - 2, rz);
  const pr = project(w, h, g, 0.78, START_ALT - 2, rz);
  const pbL = project(w, h, g, -0.78, 0, rz);
  const pbR = project(w, h, g, 0.78, 0, rz);
  ctx.fillStyle = g.env === 'forest' ? '#5c3c24' : g.env === 'canyon' ? '#a64d29' : g.env === 'clouds' ? '#f4f8ff' : '#4e5563';
  ctx.beginPath();
  ctx.moveTo(pl.x, pl.y); ctx.lineTo(pr.x, pr.y); ctx.lineTo(pbR.x, pbR.y); ctx.lineTo(pbL.x, pbL.y);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = g.env === 'clouds' ? '#ffe078' : '#d4dce6';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(pl.x, pl.y); ctx.lineTo(pr.x, pr.y); ctx.stroke();
}

function drawFinishStation(ctx, w, h, g) {
  const remDist = g.targetDistance - g.distance;
  const relZ = remDist / DIST_SCALE;
  if (relZ > 220 || relZ < -20) return;
  const rz = Math.max(2.2, relZ);

  const lBot = project(w, h, g, -0.98, 0, rz);
  const rBot = project(w, h, g, 0.98, 0, rz);
  const lTop = project(w, h, g, -0.98, 92, rz);
  const rTop = project(w, h, g, 0.98, 92, rz);
  const deckL = project(w, h, g, -0.92, 26, rz);
  const deckR = project(w, h, g, 0.92, 26, rz);
  const archW = Math.max(8, rTop.x - lTop.x);
  const pillarW = clamp(lBot.scale * 2.6, 4, 48);

  ctx.save();
  // Glowing victory energy curtain across the finish portal!
  const curtain = ctx.createLinearGradient(0, lTop.y, 0, lBot.y);
  curtain.addColorStop(0, 'rgba(255, 232, 102, 0.42)');
  curtain.addColorStop(0.5, 'rgba(94, 230, 255, 0.28)');
  curtain.addColorStop(1, 'rgba(255, 255, 255, 0.14)');
  ctx.fillStyle = curtain;
  ctx.beginPath();
  ctx.moveTo(lTop.x, lTop.y); ctx.lineTo(rTop.x, rTop.y);
  ctx.lineTo(rBot.x, rBot.y); ctx.lineTo(lBot.x, lBot.y);
  ctx.closePath(); ctx.fill();

  // Left & Right golden-steel station towers
  for (const [bx, ty, by] of [[lBot.x, lTop.y, lBot.y], [rBot.x, rTop.y, rBot.y]]) {
    ctx.fillStyle = '#1f2b3d';
    ctx.fillRect(bx - pillarW * 0.5, ty, pillarW, by - ty);
    ctx.fillStyle = '#ffd54a';
    ctx.fillRect(bx - pillarW * 0.18, ty, pillarW * 0.36, by - ty);
  }

  // Elevated landing deck platform
  const deckH = clamp(deckL.scale * 2.8, 5, 36);
  ctx.fillStyle = '#1d2d44';
  ctx.fillRect(deckL.x, deckL.y, deckR.x - deckL.x, deckH);
  ctx.fillStyle = '#5ee8ff';
  ctx.fillRect(deckL.x, deckL.y, deckR.x - deckL.x, Math.max(2, deckH * 0.25));

  // Grand checkered overhead banner + "🏁 终点站 FINISH" sign!
  const banH = clamp(lTop.scale * 11, 16, 78);
  const banY = lTop.y + banH * 0.2;
  ctx.fillStyle = '#141e2e';
  ctx.fillRect(lTop.x, banY, archW, banH);

  // Checkered racing top & bottom stripes
  const sq = Math.max(6, Math.round(banH * 0.24));
  const cols = Math.max(4, Math.floor(archW / sq));
  for (let c = 0; c < cols; c++) {
    ctx.fillStyle = c % 2 === 0 ? '#ffffff' : '#141e2e';
    ctx.fillRect(lTop.x + c * (archW / cols), banY, archW / cols + 0.5, sq);
    ctx.fillStyle = c % 2 === 1 ? '#ffffff' : '#141e2e';
    ctx.fillRect(lTop.x + c * (archW / cols), banY + banH - sq, archW / cols + 0.5, sq);
  }

  // Crisp glowing title on the Finish Station arch
  const fz = clamp(banH * 0.44, 11, 34);
  ctx.font = `900 ${Math.round(fz)}px system-ui, "PingFang SC", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffe966';
  ctx.fillText('🏁 终点站 FINISH', (lTop.x + rTop.x) * 0.5, banY + banH * 0.52, archW - 14);
  ctx.restore();
}

function drawAerialRings(ctx, w, h, g) {
  const rings = g.rings
    .map(r => ({r, rz: r.z - g.worldZ}))
    .filter(item => item.r.collectedBy === -1 && item.rz > 3 && item.rz < 170)
    .sort((a, b) => b.rz - a.rz);

  for (const {r, rz} of rings) {
    const p = project(w, h, g, r.lane, r.alt, rz);
    const rad = clamp(p.scale * 3.8, 5, 72);
    const pulse = 1 + 0.08 * Math.sin(g.elapsed * 7 + r.pulse);
    const pr = rad * pulse;
    ctx.save();
    ctx.translate(p.x, p.y);
    // Soft glowing energy halo around the 3D torus
    const halo = ctx.createRadialGradient(0, 0, pr * 0.65, 0, 0, pr * 1.42);
    halo.addColorStop(0, 'rgba(255, 224, 92, 0)');
    halo.addColorStop(0.55, 'rgba(255, 224, 92, 0.34)');
    halo.addColorStop(1, 'rgba(255, 224, 92, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(0, 0, pr * 1.42, 0, tau); ctx.fill();
    // 3D Torus metallic rim gradient (outer dark gold shadow + bright specular gold highlight)
    const rimGrad = ctx.createLinearGradient(-pr, -pr, pr, pr);
    rimGrad.addColorStop(0, '#fff7ba');
    rimGrad.addColorStop(0.35, '#ffd440');
    rimGrad.addColorStop(0.75, '#d98c18');
    rimGrad.addColorStop(1, '#fff0a6');
    ctx.strokeStyle = '#7a4b09';
    ctx.lineWidth = clamp(rad * 0.22, 2.5, 9.5);
    ctx.beginPath(); ctx.arc(0, 0, pr, 0, tau); ctx.stroke();
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = clamp(rad * 0.16, 2, 7);
    ctx.beginPath(); ctx.arc(0, 0, pr, 0, tau); ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.lineWidth = clamp(rad * 0.055, 1, 2.4);
    ctx.beginPath(); ctx.arc(0, 0, pr * 0.88, Math.PI * 1.08, Math.PI * 1.72); ctx.stroke();
    ctx.restore();
  }
}

function drawHeroesAndRopes(ctx, w, h, unit, g) {
  const twoP = g.heroes.length > 1;
  const sc = clamp(unit * (twoP ? 0.072 : 0.086), 28, 60);

  // Subtle 3D peripheral speed-lines when swinging fast!
  if (g.vz > 32) {
    const intensity = clamp((g.vz - 32) / 22, 0, 1);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.18 * intensity).toFixed(2)})`;
    ctx.lineWidth = 2;
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const a = (side < 0 ? Math.PI : 0) + (((i * 0.37) % 1) - 0.5) * 0.95;
      const r0 = Math.max(w, h) * (0.38 + ((g.elapsed * 2.8 + i * 0.23) % 0.24));
      const r1 = r0 + Math.max(w, h) * 0.14;
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + Math.cos(a) * r0, h * 0.45 + Math.sin(a) * r0);
      ctx.lineTo(w * 0.5 + Math.cos(a) * r1, h * 0.45 + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();
  }

  for (const hero of g.heroes) {
    if (hero.crashed) continue;

    // Position hero in shared 3D canyon: horizontal by laneX, vertical by altitude relative to camera!
    const heroX = w * clamp(0.50 + hero.laneX * (twoP ? 0.36 : 0.25), 0.14, 0.86);
    const altDiff = hero.alt - g.camAlt;
    const altRatio = clamp(hero.alt / MAX_ALT, 0, 1);
    const baseY = h * clamp(0.64 - altRatio * 0.26, 0.28, 0.78);
    const heroY = clamp(baseY - altDiff * (h * 0.0045) - clamp(hero.vy, -25, 25) * (h * 0.0024), h * 0.22, h * 0.82);
    const bankTilt = clamp((hero.laneX - hero.baseX) * 0.42 + (hero.rightRope.active ? 0.18 : 0) - (hero.leftRope.active ? 0.18 : 0), -0.45, 0.45);

    const lHandX = heroX + (hero.leftRope.active ? -sc * 0.62 : -sc * 0.44);
    const lHandY = heroY + (hero.leftRope.active ? -sc * 0.78 : -sc * 0.18);
    const rHandX = heroX + (hero.rightRope.active ? sc * 0.62 : sc * 0.44);
    const rHandY = heroY + (hero.rightRope.active ? -sc * 0.78 : -sc * 0.18);

    // Draw Left & Right web ropes
    const drawRope = (rope, startX, startY, fallbackTargetX) => {
      if (!rope.active) return;
      const relZ = Math.max(4, rope.anchorZ - g.worldZ);
      const anchor = project(w, h, g, rope.sideX * 1.02, rope.anchorAlt, relZ);
      const tx = clamp(anchor.x, rope.sideX < 0 ? -40 : w * 0.56, rope.sideX < 0 ? w * 0.44 : w + 40);
      const ty = clamp(anchor.y, -30, h * 0.28);
      const t = clamp(rope.shootT, 0, 1);
      const endX = lerp(startX, tx || fallbackTargetX, t);
      const endY = lerp(startY, ty, t);

      ctx.save();
      ctx.strokeStyle = g.scene.ropeGlow;
      ctx.lineWidth = 6.2;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(startX, startY); ctx.lineTo(endX, endY); ctx.stroke();
      ctx.strokeStyle = g.scene.ropeCore;
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(startX, startY); ctx.lineTo(endX, endY); ctx.stroke();
      if (t > 0.85 && endY > 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
        ctx.beginPath(); ctx.arc(endX, endY, 5.2, 0, tau); ctx.fill();
      }
      ctx.restore();
    };

    drawRope(hero.leftRope, lHandX, lHandY, w * 0.08);
    drawRope(hero.rightRope, rHandX, rHandY, w * 0.92);

    // Draw Rear-View 3D-Shaded Web-Swinging Hero
    ctx.save();
    ctx.translate(heroX, heroY);
    ctx.rotate(bankTilt);

    const th = hero.theme;
    const swinging = hero.leftRope.active || hero.rightRope.active;
    const tuck = swinging ? 1 : 0.4;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const side of [-1, 1]) {
      const hipX = side * sc * 0.16, hipY = sc * 0.26;
      const kneeX = side * sc * (0.42 + (swinging ? 0.08 : -0.05));
      const kneeY = sc * (swinging ? 0.14 : 0.56);
      const footX = side * sc * (swinging ? 0.22 : 0.34);
      const footY = sc * (swinging ? 0.44 : 0.86);

      ctx.strokeStyle = th.secondary;
      ctx.lineWidth = sc * 0.23;
      ctx.beginPath(); ctx.moveTo(hipX, hipY); ctx.lineTo(kneeX, kneeY); ctx.lineTo(footX, footY); ctx.stroke();

      ctx.strokeStyle = th.primary;
      ctx.lineWidth = sc * 0.20;
      ctx.beginPath(); ctx.moveTo(lerp(kneeX, footX, 0.38), lerp(kneeY, footY, 0.38)); ctx.lineTo(footX, footY); ctx.stroke();
      // Subtle specular boot highlight
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = sc * 0.06;
      ctx.beginPath(); ctx.moveTo(lerp(kneeX, footX, 0.45), lerp(kneeY, footY, 0.45)); ctx.lineTo(lerp(kneeX, footX, 0.88), lerp(kneeY, footY, 0.88)); ctx.stroke();
    }

    // 3D Sculpted Torso with shoulder highlight & deep waist shading
    ctx.fillStyle = th.secondary;
    ctx.beginPath(); ctx.ellipse(0, sc * 0.16, sc * 0.28, sc * 0.28, 0, 0, tau); ctx.fill();

    const torsoGrad = ctx.createLinearGradient(-sc * 0.32, -sc * 0.34, sc * 0.32, sc * 0.24);
    torsoGrad.addColorStop(0, '#ffffff55');
    torsoGrad.addColorStop(0.18, th.primary);
    torsoGrad.addColorStop(0.75, th.primary);
    torsoGrad.addColorStop(1, th.headStroke);
    ctx.fillStyle = th.primary;
    ctx.beginPath();
    ctx.moveTo(-sc * 0.34, -sc * 0.24);
    ctx.quadraticCurveTo(0, -sc * 0.36, sc * 0.34, -sc * 0.24);
    ctx.lineTo(sc * 0.22, sc * 0.18);
    ctx.quadraticCurveTo(0, sc * 0.26, -sc * 0.22, sc * 0.18);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = torsoGrad;
    ctx.fill();
    // Upper shoulder sunlight rim-light
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineWidth = Math.max(1.5, sc * 0.045);
    ctx.beginPath();
    ctx.moveTo(-sc * 0.30, -sc * 0.23);
    ctx.quadraticCurveTo(0, -sc * 0.34, sc * 0.30, -sc * 0.23);
    ctx.stroke();

    // Back spider emblem
    ctx.fillStyle = th.emblem;
    ctx.beginPath(); ctx.ellipse(0, -sc * 0.02, sc * 0.07, sc * 0.10, 0, 0, tau); ctx.fill();
    ctx.strokeStyle = th.emblem;
    ctx.lineWidth = Math.max(1.3, sc * 0.032);
    for (const sy of [-0.07, 0.02]) {
      for (const sx of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(sx * sc * 0.05, sc * sy); ctx.lineTo(sx * sc * 0.16, sc * (sy - 0.06)); ctx.stroke();
      }
    }

    // Arms with 3D specular highlight stroke
    const drawArm = (side, active) => {
      const shX = side * sc * 0.30, shY = -sc * 0.20;
      const elbX = side * sc * (active ? 0.56 : 0.54);
      const elbY = active ? -sc * 0.52 : -sc * 0.06;
      const handX = side * sc * (active ? 0.62 : 0.44);
      const handY = active ? -sc * 0.80 : -sc * 0.22 * tuck;
      ctx.strokeStyle = th.headStroke;
      ctx.lineWidth = sc * 0.22;
      ctx.beginPath(); ctx.moveTo(shX, shY); ctx.lineTo(elbX, elbY); ctx.lineTo(handX, handY); ctx.stroke();
      ctx.strokeStyle = th.primary;
      ctx.lineWidth = sc * 0.18;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = sc * 0.05;
      ctx.stroke();
      ctx.fillStyle = active ? '#ffffff' : th.headStroke;
      ctx.beginPath(); ctx.arc(handX, handY, active ? sc * 0.115 : sc * 0.085, 0, tau); ctx.fill();
    };
    drawArm(-1, hero.leftRope.active);
    drawArm(1, hero.rightRope.active);

    // Volumetric 3D radial-shaded masked head
    const headGrad = ctx.createRadialGradient(-sc * 0.07, -sc * 0.46, sc * 0.02, 0, -sc * 0.38, sc * 0.25);
    headGrad.addColorStop(0, '#ff8888');
    headGrad.addColorStop(0.28, th.head);
    headGrad.addColorStop(1, th.headStroke);
    ctx.fillStyle = hero.id === 0 ? headGrad : th.head;
    if (hero.id !== 0) {
      const h2 = ctx.createRadialGradient(-sc * 0.07, -sc * 0.46, sc * 0.02, 0, -sc * 0.38, sc * 0.25);
      h2.addColorStop(0, '#a8f2ff');
      h2.addColorStop(0.30, th.head);
      h2.addColorStop(1, th.headStroke);
      ctx.fillStyle = h2;
    }
    ctx.strokeStyle = th.headStroke;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, -sc * 0.38, sc * 0.22, 0, tau); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.beginPath(); ctx.ellipse(-sc * 0.06, -sc * 0.47, sc * 0.085, sc * 0.045, -0.35, 0, tau); ctx.fill();

    // Floating P1 / P2 identification pill above head in 2P mode!
    if (twoP) {
      ctx.rotate(-bankTilt);
      const pw = sc * 0.72, ph = sc * 0.40;
      ctx.fillStyle = th.badge;
      ctx.strokeStyle = '#121a26';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-pw * 0.5, -sc * 1.12, pw, ph, ph * 0.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = th.badgeText;
      ctx.font = `900 ${Math.round(sc * 0.28)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(th.label, 0, -sc * 1.12 + ph * 0.52);
    }

    ctx.restore();
  }
}

// Two-layer peripheral radial kinetic wind speed lines (responds smoothly to swing speed, dives & golden ring boosts; zero snow)
function drawSpeedLines(ctx, w, h, g) {
  if (g.allCrashed) return;
  const anyPulling = g.heroes.some(hr => !hr.crashed && (hr.leftRope.active || hr.rightRope.active));
  const ringBoost = clamp((g.ringBoostTimer || 0) / 0.50, 0, 1);
  const cruiseSpeed = clamp((g.vz - 27.5) / 20, 0, 1);
  const pullBoost = anyPulling ? clamp((g.vz - 26) / 18, 0.22, 1) * 0.62 : 0;
  const diveSpeed = clamp((-g.camVy - 9) / 18, 0, 0.52);
  const intensity = clamp(Math.max(cruiseSpeed * 0.55 + pullBoost, diveSpeed) + ringBoost * 0.85, 0, 1);
  if (intensity <= 0.08) return;

  ctx.save();
  const cx = w * (0.5 - clamp(g.camX || 0, -0.5, 0.5) * 0.08);
  const cy = h * clamp(0.42 - (g.camVy || 0) * 0.0022, 0.34, 0.50);
  const diag = Math.hypot(w, h) * 0.5;
  const isRingBurst = ringBoost > 0.15;

  // Layer 1: Primary tapered radial speed streaks anchored cleanly around outer viewport periphery (inner 52% unobstructed)
  const primaryCount = 24;
  ctx.fillStyle = isRingBurst
    ? `rgba(255, 222, 142, ${(0.08 + intensity * 0.30).toFixed(3)})`
    : `rgba(255, 236, 210, ${(0.06 + intensity * 0.24).toFixed(3)})`;
  for (let i = 0; i < primaryCount; i++) {
    const a = (i / primaryCount) * tau + Math.sin(g.elapsed * 2.1 + i * 1.9) * 0.045;
    const phase = (g.elapsed * (3.8 + intensity * 3.0) + i * 0.23) % 1;
    const r1 = diag * (0.52 + phase * 0.32);
    const len = diag * (0.14 + intensity * 0.20 + (i % 3) * 0.025);
    const r2 = r1 + len;
    const ca = Math.cos(a), sa = Math.sin(a);
    const px = -sa, py = ca;
    const halfW = (1.0 + intensity * 1.45) * (0.65 + (i % 3) * 0.22);

    ctx.beginPath();
    ctx.moveTo(cx + ca * r1, cy + sa * r1);
    ctx.lineTo(cx + ca * r2 + px * halfW, cy + sa * r2 + py * halfW);
    ctx.lineTo(cx + ca * r2 - px * halfW, cy + sa * r2 - py * halfW);
    ctx.closePath();
    ctx.fill();
  }

  // Layer 2: Crisp thin warm-gold secondary airflow filaments for added kinetic depth
  const fineCount = 12;
  ctx.strokeStyle = isRingBurst
    ? `rgba(255, 240, 185, ${(0.12 + intensity * 0.34).toFixed(3)})`
    : `rgba(255, 218, 172, ${(0.08 + intensity * 0.22).toFixed(3)})`;
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  for (let i = 0; i < fineCount; i++) {
    const a = ((i + 0.5) / fineCount) * tau + Math.cos(g.elapsed * 1.8 + i * 2.3) * 0.05;
    const phase = (g.elapsed * (5.2 + intensity * 3.4) + i * 0.37) % 1;
    const r1 = diag * (0.56 + phase * 0.28);
    const r2 = r1 + diag * (0.12 + intensity * 0.16);
    const ca = Math.cos(a), sa = Math.sin(a);
    ctx.moveTo(cx + ca * r1, cy + sa * r1);
    ctx.lineTo(cx + ca * r2, cy + sa * r2);
  }
  ctx.stroke();
  ctx.restore();
}

function drawParticles(ctx, w, h, g) {
  for (let i = 0; i < g.particles.length; i++) {
    const p = g.particles[i];
    ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x * w, p.y * h, p.size, 0, tau); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawHud(ctx, w, h, unit, g) {
  const pad = clamp(unit * 0.022, 10, 18);
  const fz = clamp(unit * 0.024, 11, 15);
  const twoP = g.heroes.length > 1;
  const anyLowDanger = !g.allCrashed && !g.reachedFinish && g.heroes.some(hr => !hr.crashed && hr.alt < 18);

  if (anyLowDanger) {
    const pulse = 0.28 + 0.24 * Math.sin(g.elapsed * 16);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 58, 48, ${pulse.toFixed(2)})`;
    ctx.lineWidth = clamp(unit * 0.024, 8, 18);
    ctx.strokeRect(0, 0, w, h);
    ctx.restore();
  }

  ctx.save();
  // 1. Top-left Progress Pill: Scene + Distance / Target + Progress Bar!
  const distM = Math.min(g.targetDistance, Math.round(g.distance));
  const progFrac = clamp(g.distance / g.targetDistance, 0, 1);
  const progW = clamp(w * 0.42, 210, 340);
  const progH = 44;
  panel(ctx, pad, pad, progW, progH, 16, 'rgba(13, 22, 36, 0.82)', anyLowDanger ? '#ff5548' : 'rgba(190, 232, 255, 0.55)');
  ctx.font = `800 ${fz}px system-ui, "PingFang SC", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f4fbff';
  const topLabel = twoP
    ? `${g.scene.name} · ${distM} / ${g.targetDistance}m 🏁`
    : `${g.scene.name} · ${g.heroes[0].score} 分 · ${distM} / ${g.targetDistance}m 🏁`;
  ctx.fillText(topLabel, pad + 12, pad + 15, progW - 24);

  // Distance progress bar inside pill
  const barInnerX = pad + 12, barInnerY = pad + 29, barInnerW = progW - 24, barInnerH = 7;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.beginPath(); ctx.roundRect(barInnerX, barInnerY, barInnerW, barInnerH, 4); ctx.fill();
  ctx.fillStyle = progFrac > 0.85 ? '#ffe159' : '#35a7ff';
  ctx.beginPath(); ctx.roundRect(barInnerX, barInnerY, Math.max(6, barInnerW * progFrac), barInnerH, 4); ctx.fill();

  // 2. Left-side vertical altitude bar(s)
  const barX = pad + 4;
  const barY = pad + progH + 12;
  const barW = twoP ? 12 : 14;
  const barH = clamp(h * 0.30, 96, 185);
  g.heroes.forEach((hr, idx) => {
    const bx = barX + idx * (barW + 8);
    const reviving = hr.crashed && hr.respawnTimer > 0 && !g.allCrashed;
    panel(ctx, bx, barY, barW, barH, 6, 'rgba(12, 20, 32, 0.72)', reviving ? '#ffe066' : hr.crashed ? '#ff5c4d' : (twoP ? hr.theme.badge : 'rgba(255,255,255,0.35)'));
    const fillFrac = reviving
      ? clamp(1 - hr.respawnTimer / RESPAWN_DELAY_SEC, 0, 1)
      : clamp(hr.alt / MAX_ALT, 0, 1);
    const fh = Math.max(4, (barH - 6) * fillFrac);
    ctx.fillStyle = reviving ? '#ffe066' : hr.crashed ? '#7a3535' : hr.alt < 18 ? '#ff4d42' : hr.alt < 36 ? '#ffbe42' : (twoP ? hr.theme.badge : '#58e8a2');
    ctx.beginPath();
    ctx.roundRect(bx + 3, barY + barH - 3 - fh, barW - 6, fh, 3);
    ctx.fill();
  });

  // 3. Center dynamic banner
  const msg = g.reachedFinish
    ? '🏁 抵达终点站！高空穿梭通关成功！'
    : g.allCrashed
      ? '💥 跌落地面！GAME OVER'
      : anyLowDanger
        ? '⚠ 高度危险！快把左手或右手举高过肩膀！'
        : (g.bannerTimer > 0 ? g.banner : '');
  if (msg) {
    const bfz = clamp(unit * 0.030, 13, 20);
    ctx.font = `900 ${bfz}px system-ui, "PingFang SC", sans-serif`;
    const bw = Math.min(w * 0.86, ctx.measureText(msg).width + 34);
    const bx = (w - bw) * 0.5;
    const by = pad + progH + 8;
    panel(ctx, bx, by, bw, 36, 18, 'rgba(12, 20, 34, 0.85)', g.reachedFinish ? '#ffe159' : (g.allCrashed || anyLowDanger) ? '#ff5c4d' : 'rgba(255,255,255,0.45)');
    ctx.textAlign = 'center';
    ctx.fillStyle = g.reachedFinish ? '#ffe966' : (g.allCrashed || anyLowDanger) ? '#ffe066' : g.bannerColor;
    ctx.fillText(msg, w * 0.5, by + 18, bw - 20);
  }

  // 4. Bottom live hand status indicators
  if (!twoP) {
    const hr = g.heroes[0];
    const badgeW = clamp(w * 0.25, 128, 190);
    const badgeH = 38;
    const badgeY = h - pad - badgeH;
    const drawPill = (x, label, active) => {
      panel(ctx, x, badgeY, badgeW, badgeH, 19, active ? 'rgba(0, 112, 209, 0.90)' : 'rgba(12, 20, 34, 0.72)', active ? '#ffffff' : 'rgba(255, 255, 255, 0.30)');
      ctx.font = `800 ${clamp(unit * 0.024, 12, 15)}px system-ui, "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = active ? '#ffffff' : '#c6d6e8';
      ctx.fillText(label, x + badgeW * 0.5, badgeY + badgeH * 0.5, badgeW - 14);
    };
    drawPill(pad, hr.leftRope.active ? '🕸 左手拉升中！' : '✋ 左手举过肩射绳', hr.leftRope.active);
    drawPill(w - pad - badgeW, hr.rightRope.active ? '🕸 右手拉升中！' : '✋ 右手举过肩射绳', hr.rightRope.active);
  } else {
    // 2P compact cards along bottom-left (P1) & bottom-right (P2)
    const cardW = clamp(w * 0.34, 165, 240);
    const cardH = 48;
    const cardY = h - pad - cardH;
    g.heroes.forEach((hr, idx) => {
      const cx = idx === 0 ? pad : (w - pad - cardW);
      const active = hr.leftRope.active || hr.rightRope.active;
      const reviving = hr.crashed && hr.respawnTimer > 0 && !g.allCrashed;
      const justRevived = !hr.crashed && hr.respawnGrace > 0;
      panel(
        ctx, cx, cardY, cardW, cardH, 14,
        reviving ? 'rgba(46, 34, 14, 0.88)' : hr.crashed ? 'rgba(42, 18, 22, 0.84)' : 'rgba(12, 20, 34, 0.82)',
        reviving ? '#ffe066' : hr.crashed ? '#ff5c4d' : justRevived ? '#58f2b8' : (active ? hr.theme.badge : 'rgba(255,255,255,0.30)')
      );
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${clamp(unit * 0.024, 12, 15)}px system-ui, "PingFang SC", sans-serif`;
      ctx.fillStyle = hr.theme.badge;
      ctx.fillText(`${hr.theme.label}  ${hr.score} 分`, cx + 12, cardY + 16);
      ctx.textAlign = 'right';
      ctx.fillStyle = reviving ? '#ffe066' : hr.crashed ? '#ff8b80' : justRevived ? '#7ef9c8' : '#d8eeff';
      const rightLabel = reviving
        ? `💫 ${Math.max(1, Math.ceil(hr.respawnTimer))}s 复活`
        : hr.crashed
          ? '已坠落'
          : justRevived
            ? `✨ ${Math.round(hr.alt)}m`
            : `${Math.round(hr.alt)}m`;
      ctx.fillText(rightLabel, cx + cardW - 12, cardY + 16);

      ctx.textAlign = 'left';
      ctx.font = `700 ${clamp(unit * 0.020, 11, 13)}px system-ui, "PingFang SC", sans-serif`;
      const handStatus = reviving
        ? '即将空降复活，准备举手射绳！'
        : hr.crashed
          ? '等待队友冲刺终点…'
          : (hr.leftRope.active && hr.rightRope.active)
            ? '⚡ 双手拉升中！'
            : hr.leftRope.active
              ? '🕸 左手拉升中！'
              : hr.rightRope.active
                ? '🕸 右手拉升中！'
                : justRevived
                  ? '✨ 已复活！快举手射绳！'
                  : '✋ 举左手/右手过肩射绳';
      ctx.fillStyle = reviving ? '#fff0a6' : (active || justRevived) ? '#ffffff' : '#b7cadc';
      ctx.fillText(handStatus, cx + 12, cardY + 35, cardW - 24);
    });
  }

  ctx.restore();
}

// =====================================================================
// GAME MODULE EXPORT
// =====================================================================
export const swingGame = {
  id: 'swing',
  name: '高空穿梭',

  start(options = {}) {
    const env = SWING_SCENES[options.swingEnv] ? options.swingEnv : 'city';
    if (isVisionPcgEnv(env)) preloadSwingVisionWorld(env);
    const scene = SWING_SCENES[env];
    const parsedDist = Number(options.swingDistance);
    const targetDistance = SWING_DISTANCES.includes(parsedDist) ? parsedDist : 5000;
    const count = options.swingMode
      ? (options.swingMode === 'coop' ? 2 : 1)
      : (Number(options.players) === 2 ? 2 : 1);

    const props = [];
    for (let z = 14; z < 235; z += 26) {
      props.push(makeProp(env, -1, z + Math.random() * 5));
      props.push(makeProp(env, 1, z + Math.random() * 5));
    }
    const movers = [];
    for (let z = 18; z < 200; z += 18) {
      movers.push(makeMover(env, z + Math.random() * 8));
    }
    const rings = [];
    for (let z = 75; z < 250; z += 55) {
      rings.push(makeRing(z));
    }

    const heroes = Array.from({length: count}, (_, id) => makeHero(id, count));

    game = {
      env,
      scene,
      targetDistance,
      elapsed: 0,
      worldZ: 0,
      distance: 0,
      vz: 30,
      camAlt: START_ALT,
      camX: 0,
      camVy: 0,
      heroes,
      props,
      movers,
      rings,
      particles: [],
      banner: scene.startBanner,
      bannerColor: '#fff5c2',
      bannerTimer: 2.8,
      screenShake: 0,
      ringBoostTimer: 0,
      allCrashed: false,
      reachedFinish: false,
      endTimer: 0,
      finished: false,
      onSfx: options.onSfx,
      onFinish: options.onFinish
    };
  },

  update({dt = 0, players = [], cameraVisible = false} = {}) {
    const g = game;
    if (!g || g.finished) return;
    const step = clamp(dt, 0, 0.05);
    g.elapsed += step;
    g.screenShake = Math.max(0, g.screenShake - step * 2.2);
    g.bannerTimer = Math.max(0, g.bannerTimer - step);
    g.ringBoostTimer = Math.max(0, g.ringBoostTimer - step);

    // Finish or Game Over dramatic outro timer
    if (g.allCrashed || g.reachedFinish) {
      g.endTimer -= step;
      if (g.reachedFinish) {
        g.worldZ += 16 * step;
      }
      updateParticles(g, step);
      if (g.endTimer <= 0) {
        g.finished = true;
        const scores = g.heroes.map(hr => hr.score);
        let winner = null;
        if (g.heroes.length > 1) {
          const top = Math.max(...scores);
          const winners = scores.map((s, idx) => s === top ? idx : -1).filter(i => i >= 0);
          if (winners.length === 1) winner = winners[0];
        }
        const cb = g.onFinish;
        cb?.(scores, {
          swing: true,
          multiplayer: g.heroes.length > 1,
          winner,
          completed: g.reachedFinish,
          reachedFinish: g.reachedFinish,
          sceneName: g.scene.name,
          targetDistance: g.targetDistance,
          distance: Math.min(g.targetDistance, Math.round(g.distance)),
          swings: g.heroes.reduce((s, hr) => s + hr.swings, 0),
          rings: g.heroes.reduce((s, hr) => s + hr.ringsCollected, 0),
          maxCombo: Math.max(...g.heroes.map(hr => hr.maxCombo)),
          peakAlt: Math.round(Math.max(...g.heroes.map(hr => hr.peakAlt))),
          heroStats: g.heroes.map(hr => ({
            swings: hr.swings,
            rings: hr.ringsCollected,
            maxCombo: hr.maxCombo,
            peakAlt: Math.round(hr.peakAlt),
            survived: !hr.crashed
          }))
        });
      }
      return;
    }

    const diffScale = 1 + Math.min(0.28, g.distance / g.targetDistance * 0.28);
    let desiredVz = 24 * diffScale;

    // Update each hero independently!
    for (const hero of g.heroes) {
      if (hero.crashed) continue;
      if (hero.respawnGrace > 0) hero.respawnGrace = Math.max(0, hero.respawnGrace - step);

      let wantLeft = false;
      let wantRight = false;
      if (cameraVisible && players.length > 0) {
        const tracked = players.find(p => p.id === hero.id) || players[hero.id];
        if (tracked) {
          const detected = detectSwingHands(tracked);
          if (detected.left) hero.leftGrace = 0.12;
          if (detected.right) hero.rightGrace = 0.12;
        }
      }
      if (hero.leftGrace > 0) { hero.leftGrace = Math.max(0, hero.leftGrace - step); wantLeft = true; }
      if (hero.rightGrace > 0) { hero.rightGrace = Math.max(0, hero.rightGrace - step); wantRight = true; }
      if (hero.demoLeftHold > 0) { hero.demoLeftHold = Math.max(0, hero.demoLeftHold - step); wantLeft = true; }
      if (hero.demoRightHold > 0) { hero.demoRightHold = Math.max(0, hero.demoRightHold - step); wantRight = true; }

      const updateRope = (rope, side, want) => {
        if (want) {
          if (!rope.active) {
            shootWeb(g, hero, side);
          } else {
            rope.age += step;
            rope.shootT = clamp(rope.shootT + step * 9.5, 0, 1);
            if (rope.age >= ROPE_HOLD_MAX || rope.anchorZ - g.worldZ < 8) {
              shootWeb(g, hero, side);
            }
          }
        } else {
          rope.active = false;
          rope.age = 0;
          rope.shootT = 0;
        }
      };
      updateRope(hero.leftRope, 'left', wantLeft);
      updateRope(hero.rightRope, 'right', wantRight);

      const both = hero.leftRope.active && hero.rightRope.active;
      const anyRope = hero.leftRope.active || hero.rightRope.active;

      if (anyRope) {
        const targetAlt = both ? 82 : 70;
        const pullAccel = both ? 46 : 36;
        const desiredVy = clamp((targetAlt - hero.alt) * 0.72 + (both ? 14 : 9), 5, both ? 26 : 20);
        hero.vy += clamp(desiredVy - hero.vy, -14, pullAccel * step);
        desiredVz = Math.max(desiredVz, (both ? 47 : 38) * diffScale);
      } else {
        const grav = hero.respawnGrace > 0 ? GRAVITY * 0.55 : GRAVITY;
        hero.vy = Math.max(MAX_FALL_VY, hero.vy - grav * diffScale * step);
      }

      const swingShift = both ? 0 : hero.leftRope.active ? -0.32 : hero.rightRope.active ? 0.32 : 0;
      const targetLane = clamp(hero.baseX + swingShift, -0.66, 0.66);
      hero.laneX = lerp(hero.laneX, targetLane, step * 3.2);

      hero.alt += hero.vy * step;
      if (hero.alt > MAX_ALT) {
        hero.alt = MAX_ALT;
        hero.vy = Math.min(hero.vy, 0);
      }
      if (hero.alt > hero.peakAlt) hero.peakAlt = hero.alt;

      // Ground impact check per hero
      if (hero.alt <= 0) {
        hero.alt = 0;
        hero.vy = 0;
        hero.leftRope.active = false;
        hero.rightRope.active = false;
        hero.crashed = true;
        hero.crashedAtDist = Math.round(g.distance);
        hero.falls += 1;
        hero.respawnTimer = g.heroes.length > 1 ? RESPAWN_DELAY_SEC : 0;
        hero.respawnGrace = 0;
        g.screenShake = 0.85;
        g.banner = g.heroes.length > 1
          ? `💥 ${hero.theme.label} 跌落地面！3 秒后复活归队！`
          : '💥 跌落地面！GAME OVER';
        g.bannerColor = '#ff7d70';
        g.bannerTimer = 2.0;
        spawnSpark(g, 0.5 + hero.laneX * 0.25, 0.82, '#d8cfc4', 24);
        g.onSfx?.('boom', hero.id);
      }
    }

    // Check if ALL heroes crashed simultaneously -> Game Over!
    let living = g.heroes.filter(hr => !hr.crashed);
    if (living.length === 0) {
      g.vz = 0;
      g.allCrashed = true;
      g.endTimer = 0.85;
      updateParticles(g, step);
      return;
    }

    // 2P Auto-Respawn: while a teammate stays aloft, any fallen hero revives mid-air after RESPAWN_DELAY_SEC!
    if (g.heroes.length > 1) {
      let revivedAny = false;
      for (const hero of g.heroes) {
        if (!hero.crashed || hero.respawnTimer <= 0) continue;
        hero.respawnTimer = Math.max(0, hero.respawnTimer - step);
        if (hero.respawnTimer <= 0) {
          const mate = living[0];
          hero.crashed = false;
          hero.alt = clamp(mate ? Math.max(START_ALT, mate.alt + 6) : START_ALT, 58, 86);
          hero.vy = 11.5;
          hero.laneX = hero.baseX;
          hero.combo = 0;
          hero.leftRope.active = false;
          hero.rightRope.active = false;
          hero.leftGrace = 0;
          hero.rightGrace = 0;
          hero.respawnGrace = RESPAWN_GRACE_SEC;
          hero.distScore = Math.floor(g.distance / 25);
          revivedAny = true;
          g.banner = `✨ ${hero.theme.label} 复活归队！继续高空穿梭！`;
          g.bannerColor = '#7ef9c8';
          g.bannerTimer = 1.8;
          spawnSpark(g, 0.5 + hero.laneX * 0.25, 0.40, hero.theme.badge, 24);
          g.onSfx?.('star', hero.id);
        }
      }
      if (revivedAny) {
        living = g.heroes.filter(hr => !hr.crashed);
      }
    }

    // Advance shared canyon travel & smooth camera tracking
    g.vz = lerp(g.vz, desiredVz, step * 2.4);
    g.worldZ += g.vz * step;
    g.distance += g.vz * DIST_SCALE * step;

    const avgAlt = living.reduce((s, hr) => s + hr.alt, 0) / living.length;
    const avgX = living.reduce((s, hr) => s + hr.laneX, 0) / living.length;
    const avgVy = living.reduce((s, hr) => s + hr.vy, 0) / living.length;
    g.camAlt = lerp(g.camAlt, avgAlt, step * 5.0);
    g.camX = lerp(g.camX, avgX * 0.34, step * 4.0);
    g.camVy = lerp(g.camVy, avgVy, step * 4.0);

    // Distance points for surviving heroes (+1 per 25m)
    const nextDistPts = Math.floor(g.distance / 25);
    for (const hero of living) {
      if (nextDistPts > hero.distScore) {
        hero.score += nextDistPts - hero.distScore;
        hero.distScore = nextDistPts;
      }
    }

    // Recycle canyon walls, floor movers, and collectible aerial rings
    let maxLeftZ = 0, maxRightZ = 0;
    for (const b of g.props) {
      if (b.side < 0 && b.z + b.depth > maxLeftZ) maxLeftZ = b.z + b.depth;
      if (b.side > 0 && b.z + b.depth > maxRightZ) maxRightZ = b.z + b.depth;
    }
    for (let i = 0; i < g.props.length; i++) {
      const b = g.props[i];
      if (b.z + b.depth < g.worldZ - 10) {
        const nextZ = (b.side < 0 ? maxLeftZ : maxRightZ) + 2 + Math.random() * 4;
        const nb = makeProp(g.env, b.side, nextZ);
        g.props[i] = nb;
        if (b.side < 0) maxLeftZ = nb.z + nb.depth;
        else maxRightZ = nb.z + nb.depth;
      }
    }

    for (let i = 0; i < g.movers.length; i++) {
      const m = g.movers[i];
      m.z += m.speed * step;
      if (m.z < g.worldZ - 12 || m.z > g.worldZ + 240) {
        g.movers[i] = makeMover(g.env, g.worldZ + 175 + Math.random() * 45);
      }
    }

    const remWorldZ = (g.targetDistance - g.distance) / DIST_SCALE;
    let maxRingZ = g.worldZ + 90;
    for (const r of g.rings) if (r.z > maxRingZ) maxRingZ = r.z;
    for (let i = 0; i < g.rings.length; i++) {
      const r = g.rings[i];
      const rz = r.z - g.worldZ;
      if (r.collectedBy === -1 && rz <= 8 && rz >= -4) {
        for (const hero of living) {
          if (Math.abs(r.lane - hero.laneX) < 0.36 && Math.abs(r.alt - hero.alt) < 13) {
            r.collectedBy = hero.id;
            hero.ringsCollected += 1;
            hero.score += 25;
            const prefix = g.heroes.length > 1 ? `${hero.theme.label} ` : '';
            g.banner = `✨ ${prefix}穿过空中光环！+25 分`;
            g.bannerColor = '#ffe966';
            g.bannerTimer = 1.0;
            g.ringBoostTimer = 0.50;
            spawnSpark(g, 0.5 + hero.laneX * 0.25, 0.44, '#ffe966', 16);
            g.onSfx?.('star', hero.id);
            break;
          }
        }
      }
      if (r.z < g.worldZ - 10 && remWorldZ > 110) {
        maxRingZ += 52 + Math.random() * 24;
        g.rings[i] = makeRing(maxRingZ);
      }
    }

    updateParticles(g, step);

    // 🏁 Finish Station Arrival Check!
    if (g.distance >= g.targetDistance) {
      g.distance = g.targetDistance;
      g.reachedFinish = true;
      g.endTimer = 0.95;
      for (const hero of living) {
        hero.score += 100; // Finish Station arrival bonus!
        hero.leftRope.active = false;
        hero.rightRope.active = false;
      }
      g.banner = '🏁 抵达终点站！高空穿梭通关成功！';
      g.bannerColor = '#ffe966';
      g.bannerTimer = 3;
      spawnSpark(g, 0.5, 0.38, '#ffe966', 32);
      spawnSpark(g, 0.35, 0.42, '#7ce8ff', 18);
      spawnSpark(g, 0.65, 0.42, '#ff94c2', 18);
      g.onSfx?.('star');
    }
  },

  draw(ctx, {w, h}) {
    const g = game;
    if (!g || !w || !h) return;
    const unit = Math.min(w, h);
    ctx.save();
    if (g.screenShake > 0.01) {
      const mag = g.screenShake * unit * 0.022;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }
    if (!renderSwing3D(ctx, w, h, g)) {
      const fb = isVisionPcgEnv(g.env) ? {...g, env: g.env === 'vpcg_lava' ? 'canyon' : 'forest'} : g;
      drawSkyBackdrop(ctx, w, h, fb);
      drawGroundFloor(ctx, w, h, fb);
      drawCanyonWalls(ctx, w, h, fb);
      drawLaunchPlatform(ctx, w, h, fb);
      drawFinishStation(ctx, w, h, fb);
      drawAerialRings(ctx, w, h, fb);
      drawHeroesAndRopes(ctx, w, h, unit, fb);
    }
    drawSpeedLines(ctx, w, h, g);
    drawParticles(ctx, w, h, g);
    drawHud(ctx, w, h, unit, g);
    ctx.restore();
  },

  action(id = 0, move = 'left') {
    const g = game;
    if (!g || g.finished || g.allCrashed || g.reachedFinish) return;
    const hero = g.heroes[id] || g.heroes[0];
    if (!hero || hero.crashed) return;
    if (move === 'left' || move === 'webleft') {
      hero.demoLeftHold = DEMO_PULSE_SEC;
      if (!hero.leftRope.active) shootWeb(g, hero, 'left');
    } else if (move === 'right' || move === 'webright') {
      hero.demoRightHold = DEMO_PULSE_SEC;
      if (!hero.rightRope.active) shootWeb(g, hero, 'right');
    } else if (move === 'both' || move === 'webboth' || move === 'jump') {
      hero.demoLeftHold = DEMO_PULSE_SEC;
      hero.demoRightHold = DEMO_PULSE_SEC;
      if (!hero.leftRope.active) shootWeb(g, hero, 'left');
      if (!hero.rightRope.active) shootWeb(g, hero, 'right');
    }
  },

  tap(x = 0.5, _y = 0.5, id = 0) {
    const g = game;
    if (!g || g.finished || g.allCrashed || g.reachedFinish) return;
    if (g.heroes.length === 2) {
      const heroId = x < 0.5 ? 0 : 1;
      const localX = heroId === 0 ? x * 2 : (x - 0.5) * 2;
      this.action(heroId, localX < 0.5 ? 'left' : 'right');
      return;
    }
    if (x < 0.45) this.action(id, 'left');
    else if (x > 0.55) this.action(id, 'right');
    else this.action(id, 'both');
  },

  get scores() {
    return game ? game.heroes.map(hr => hr.score) : [];
  },

  // Exposed for deterministic regression testing
  _setDistanceForTest(dist) {
    if (game) game.distance = dist;
  },

  get _stateForTest() {
    if (!game) return null;
    const h0 = game.heroes[0];
    return {
      env: game.env,
      targetDistance: game.targetDistance,
      distance: game.distance,
      alt: h0?.alt ?? 0,
      vy: h0?.vy ?? 0,
      leftActive: h0?.leftRope.active ?? false,
      rightActive: h0?.rightRope.active ?? false,
      reachedFinish: game.reachedFinish,
      allCrashed: game.allCrashed,
      finished: game.finished,
      score: h0?.score ?? 0,
      heroes: game.heroes.map(hr => ({
        id: hr.id,
        alt: hr.alt,
        leftActive: hr.leftRope.active,
        rightActive: hr.rightRope.active,
        crashed: hr.crashed,
        respawnTimer: hr.respawnTimer,
        respawnGrace: hr.respawnGrace,
        score: hr.score
      }))
    };
  },

  stop() {
    game = null;
    disposeSwing3D();
  }
};

function updateParticles(g, step) {
  let wIdx = 0;
  for (let i = 0; i < g.particles.length; i++) {
    const p = g.particles[i];
    p.life -= step;
    if (p.life <= 0) continue;
    p.x += p.vx * step;
    p.y += p.vy * step;
    g.particles[wIdx++] = p;
  }
  g.particles.length = wIdx;
}
