import {panel} from './canvas-shapes.js';

// High-Altitude Urban Web-Swinging (高空穿梭 · SKY SWING):
// - Starts leaping off a sunlit skyscraper rooftop into a 3D Manhattan street canyon
// - Extend LEFT hand -> hero's left hand shoots a web rope to the left skyscraper & pulls upward
// - Extend RIGHT hand -> hero's right hand shoots a web rope to the right skyscraper & pulls upward
// - Extend BOTH hands -> twin-web slingshot boost!
// - Drop both hands -> plunge under gravity toward the street & cars below -> hit 0m = GAME OVER!
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const tau = Math.PI * 2;

const START_ALT = 68;         // Rooftop jump height (meters)
const MAX_ALT = 96;           // Upper skyscraper canopy ceiling (meters)
const GRAVITY = 21.5;         // Downward gravity acceleration (m/s^2)
const MAX_FALL_VY = -34;      // Terminal plunge speed (m/s)
const ROPE_HOLD_MAX = 1.45;   // Auto-re-shoots fresh anchor ahead while hand stays extended
const DEMO_PULSE_SEC = 0.85;  // Each demo tap/key holds the rope smoothly for 0.85s

const BUILDING_PALETTES = [
  // Warm brownstone red brick (inspired by NYC canyon!)
  {wall: '#9b4a3c', shade: '#6f3127', trim: '#d7b9a0', winLit: '#d8ebf8', winDark: '#334252', glass: false},
  // Sunlit cream limestone tower
  {wall: '#d8cec1', shade: '#a79c8e', trim: '#efe7dc', winLit: '#c9e0f2', winDark: '#3c4957', glass: false},
  // Modern reflective glass curtain-wall skyscraper
  {wall: '#6e8ba2', shade: '#486075', trim: '#b8d1e4', winLit: '#e6f5ff', winDark: '#2e465b', glass: true},
  // Slate charcoal concrete tower
  {wall: '#6d6b70', shade: '#49474c', trim: '#a6a2a8', winLit: '#d3e6f7', winDark: '#2c333d', glass: false},
  // Terracotta sunlit loft building
  {wall: '#b87654', shade: '#875137', trim: '#e6ccb5', winLit: '#e0f0fa', winDark: '#3d4550', glass: false}
];

const CAR_COLORS = ['#222733', '#38465e', '#d6a428', '#8c2e2e', '#d7dce5', '#2a5a78', '#465446'];

let game = null;

// Pure detector: determines whether player's anatomical Left / Right hand is extended
// (raised near/above shoulder OR stretched clearly outward away from torso).
export function detectSwingHands(player) {
  if (!player) return {left: false, right: false, hasPlayer: false};
  const center = player.center || {x: 0.5, y: 0.55};
  const bodyH = Math.max(0.12, player.height || 0.28);
  const bodyW = Math.max(0.09, player.width || 0.16);
  const lSh = player.leftShoulder?.score >= 0.35 ? player.leftShoulder : null;
  const rSh = player.rightShoulder?.score >= 0.35 ? player.rightShoulder : null;
  const fallbackShY = center.y - bodyH * 0.44;
  const halfW = Math.max(0.055, bodyW * 0.52);

  const checkSide = (hand, wrist, shoulder) => {
    const pt = hand?.score >= 0.38 ? hand : (wrist?.score >= 0.38 ? wrist : null);
    if (!pt) return false;
    const shY = shoulder ? shoulder.y : fallbackShY;
    // 1. Hand raised up toward/above shoulder height (shooting web upward!)
    const raised = pt.y <= shY + Math.max(0.04, bodyH * 0.14);
    // 2. Hand stretched clearly out sideways away from torso centerline
    const sideReach = Math.abs(pt.x - center.x) >= halfW * 1.62 && pt.y <= shY + bodyH * 0.48;
    return raised || sideReach;
  };

  return {
    left: checkSide(player.leftHand, player.leftWrist, lSh),
    right: checkSide(player.rightHand, player.rightWrist, rSh),
    hasPlayer: true
  };
}

function makeBuilding(side, z) {
  const pal = BUILDING_PALETTES[Math.floor(Math.random() * BUILDING_PALETTES.length)];
  const depth = 24 + Math.random() * 20;
  const height = 82 + Math.random() * 68;
  const setback = (Math.random() - 0.35) * 1.4;
  const rows = Math.max(6, Math.round(height / 7.5));
  const cols = Math.max(3, Math.round(depth / 5.5));
  return {
    side, // -1 left, +1 right
    z,
    depth,
    height,
    setback,
    pal,
    rows,
    cols,
    hasAwning: Math.random() < 0.7,
    awningColor: side < 0 ? '#2b4d7e' : '#3a4f70',
    hasTree: Math.random() < 0.45,
    seed: Math.random() * 100
  };
}

function makeCar(z) {
  const lane = (Math.floor(Math.random() * 4) - 1.5) * 0.42; // 4 avenue lanes
  const goingAway = lane > 0;
  return {
    z,
    lane,
    speed: goingAway ? (11 + Math.random() * 8) : -(9 + Math.random() * 7),
    color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)],
    isBus: Math.random() < 0.14,
    isTaxi: Math.random() < 0.22
  };
}

function makeRing(z) {
  const laneOptions = [-0.42, 0, 0.42];
  return {
    z,
    lane: laneOptions[Math.floor(Math.random() * laneOptions.length)],
    alt: 30 + Math.random() * 38,
    collected: false,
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
  if (g.particles.length > 120) g.particles.splice(0, g.particles.length - 120);
}

function shootWeb(g, side) {
  const rope = side === 'left' ? g.leftRope : g.rightRope;
  rope.active = true;
  rope.age = 0;
  rope.shootT = 0; // Animates web shooting out fast 0 -> 1
  rope.anchorZ = g.distance + 46 + Math.random() * 18;
  rope.anchorAlt = clamp(g.alt + 24 + Math.random() * 14, 48, 118);
  rope.sideX = side === 'left' ? -1 : 1;

  // Immediate upward yank impulse when a fresh rope latches!
  const pullBoost = g.vy < 0 ? Math.min(26, -g.vy * 0.72 + 12) : 9.5;
  g.vy = clamp(g.vy + pullBoost, 6.5, 29);
  g.vz = clamp(g.vz + 5.5, 26, 54);
  g.swings += 1;

  // Alternating Left <-> Right hands builds Spider-Man swing combo!
  if (g.lastSwingSide && g.lastSwingSide !== side && g.elapsed - g.lastSwingAt < 3.0) {
    g.combo = Math.min(20, g.combo + 1);
  } else if (g.elapsed - g.lastSwingAt > 3.2) {
    g.combo = 1;
  }
  g.maxCombo = Math.max(g.maxCombo, g.combo);
  g.lastSwingSide = side;
  g.lastSwingAt = g.elapsed;

  const bonus = 10 + Math.min(20, (g.combo - 1) * 3);
  g.score += bonus;
  g.swingFlash = 0.45;
  g.banner = side === 'left'
    ? (g.combo >= 3 ? `🕸 左手射绳拉升！丝滑连荡 ×${g.combo}` : '🕸 左手发射蛛丝拉升！')
    : (g.combo >= 3 ? `🕸 右手射绳拉升！丝滑连荡 ×${g.combo}` : '🕸 右手发射蛛丝拉升！');
  g.bannerColor = g.combo >= 3 ? '#ffe86b' : '#e6f7ff';
  g.bannerTimer = 1.1;

  // Visual spark near upper skyscraper edge
  spawnSpark(g, side === 'left' ? 0.16 : 0.84, 0.16, '#ffffff', 10);
  g.onSfx?.('web');
}

// 3D canyon perspective projection:
// worldX: -1 = left building wall, +1 = right building wall (wide NYC avenue!)
// worldAlt: meters above street ground (0 = street asphalt)
// relZ: meters ahead of camera (> 1.5)
function project(w, h, g, worldX, worldAlt, relZ) {
  const z = Math.max(1.2, relZ);
  const focal = Math.min(w, h) * 0.74;
  // Camera follows slightly behind & above hero, pitching slightly down when high up
  const camAlt = Math.max(6, g.alt + 4.5);
  const camX = g.laneX * 0.36;
  const horizonY = h * clamp(0.29 + (g.alt / MAX_ALT) * 0.07 - g.vy * 0.0016, 0.22, 0.40);
  const scale = focal / z;
  const canyonHalfMeters = 22.5;
  const sx = w * 0.5 + (worldX - camX) * canyonHalfMeters * scale;
  const sy = horizonY + (camAlt - worldAlt) * scale;
  return {x: sx, y: sy, scale};
}

// =====================================================================
// RENDERING: SUNLIT NYC SKYSCRAPER CANYON, CARS, HERO & WEB ROPES
// =====================================================================
function drawSkyAndSunbeams(ctx, w, h, g) {
  const horizonY = h * clamp(0.29 + (g.alt / MAX_ALT) * 0.07 - g.vy * 0.0016, 0.22, 0.40);
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY + h * 0.14);
  sky.addColorStop(0, '#5a99d6');
  sky.addColorStop(0.50, '#b5daf6');
  sky.addColorStop(0.88, '#eef5fa');
  sky.addColorStop(1, '#fff4da');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Radiant sunlit urban glow pouring between upper skyscrapers (just like IMG_6700.png!)
  const sunX = w * 0.36;
  const sunY = h * 0.06;
  const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, Math.max(w, h) * 0.58);
  glow.addColorStop(0, 'rgba(255, 253, 240, 0.96)');
  glow.addColorStop(0.35, 'rgba(255, 246, 215, 0.44)');
  glow.addColorStop(1, 'rgba(255, 246, 215, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h * 0.65);

  // Distant Midtown skyline silhouettes anchored flush onto the avenue vanishing horizon
  const midLeft = w * 0.28;
  const midW = w * 0.44;
  const baseY = horizonY + 12;
  const towers = [
    [0.02, 0.16, 0.24, '#8d9fb5'],
    [0.16, 0.19, 0.32, '#a0b1c5'],
    [0.34, 0.18, 0.28, '#7d92ab'],
    [0.50, 0.17, 0.25, '#94a7bc'],
    [0.65, 0.18, 0.30, '#8296ad'],
    [0.82, 0.16, 0.22, '#99abc0']
  ];
  for (const [fx, fw, fh, col] of towers) {
    const bx = midLeft + fx * midW;
    const bw = fw * midW;
    const bh = fh * h;
    ctx.fillStyle = col;
    ctx.fillRect(bx, baseY - bh, bw, bh + 30);
    // Crisp sunlit window rows on far towers
    ctx.fillStyle = 'rgba(235, 246, 255, 0.40)';
    for (let ry = baseY - bh + 6; ry < baseY; ry += 8) {
      ctx.fillRect(bx + 3, ry, bw - 6, 3);
    }
  }
}

function drawStreetAndCars(ctx, w, h, g) {
  const nearZ = 3.5;
  const farZ = 480;
  const fl = project(w, h, g, -1.02, 0, farZ);
  const fr = project(w, h, g, 1.02, 0, farZ);
  const nl = project(w, h, g, -1.02, 0, nearZ);
  const nr = project(w, h, g, 1.02, 0, nearZ);

  // Sidewalks on both sides
  const roadGrad = ctx.createLinearGradient(0, fl.y, 0, h);
  roadGrad.addColorStop(0, '#5a606c');
  roadGrad.addColorStop(0.45, '#414652');
  roadGrad.addColorStop(1, '#2d313a');
  ctx.fillStyle = roadGrad;
  ctx.beginPath();
  ctx.moveTo(fl.x, fl.y);
  ctx.lineTo(fr.x, fr.y);
  ctx.lineTo(nr.x, nr.y);
  ctx.lineTo(nl.x, nl.y);
  ctx.closePath();
  ctx.fill();

  // Warm sunlit concrete sidewalks left & right
  const swL1 = project(w, h, g, -0.78, 0, farZ);
  const swL2 = project(w, h, g, -0.78, 0, nearZ);
  ctx.fillStyle = '#a7a29c';
  ctx.beginPath();
  ctx.moveTo(fl.x, fl.y);
  ctx.lineTo(swL1.x, swL1.y);
  ctx.lineTo(swL2.x, swL2.y);
  ctx.lineTo(nl.x, nl.y);
  ctx.closePath();
  ctx.fill();

  const swR1 = project(w, h, g, 0.78, 0, farZ);
  const swR2 = project(w, h, g, 0.78, 0, nearZ);
  ctx.fillStyle = '#8b8783';
  ctx.beginPath();
  ctx.moveTo(swR1.x, swR1.y);
  ctx.lineTo(fr.x, fr.y);
  ctx.lineTo(nr.x, nr.y);
  ctx.lineTo(swR2.x, swR2.y);
  ctx.closePath();
  ctx.fill();

  // Sunlight patches falling across the avenue between buildings
  const patchStep = 55;
  const patchStart = Math.floor(g.distance / patchStep) * patchStep;
  ctx.fillStyle = 'rgba(255, 244, 212, 0.16)';
  for (let pz = patchStart + patchStep; pz < g.distance + 190; pz += patchStep) {
    const rz1 = pz - g.distance;
    const rz2 = rz1 + 16;
    if (rz1 < 4) continue;
    const a1 = project(w, h, g, -0.78, 0, rz2);
    const a2 = project(w, h, g, 0.78, 0, rz2);
    const b2 = project(w, h, g, 0.78, 0, rz1);
    const b1 = project(w, h, g, -0.78, 0, rz1);
    ctx.beginPath();
    ctx.moveTo(a1.x, a1.y);
    ctx.lineTo(a2.x, a2.y);
    ctx.lineTo(b2.x, b2.y);
    ctx.lineTo(b1.x, b1.y);
    ctx.closePath();
    ctx.fill();
  }

  // White dashed lane dividers + center line
  const dashStep = 14;
  const dashBase = Math.floor(g.distance / dashStep) * dashStep;
  for (let dz = dashBase + dashStep; dz < g.distance + 185; dz += dashStep) {
    const rz1 = dz - g.distance;
    const rz2 = rz1 + 5.5;
    if (rz1 < 4.5) continue;
    for (const laneX of [-0.38, 0, 0.38]) {
      const p1 = project(w, h, g, laneX, 0, rz1);
      const p2 = project(w, h, g, laneX, 0, rz2);
      ctx.strokeStyle = laneX === 0 ? 'rgba(244, 215, 110, 0.72)' : 'rgba(235, 240, 246, 0.55)';
      ctx.lineWidth = clamp(p1.scale * 0.24, 1, 5);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }
    // Iconic yellow "BUS STOP" curb marking like IMG_6700.png every 4 dashes!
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

  // Moving city cars (sorted far -> near)
  const visibleCars = g.cars
    .map(c => ({c, rz: c.z - g.distance}))
    .filter(item => item.rz > 4.5 && item.rz < 190)
    .sort((a, b) => b.rz - a.rz);

  for (const {c, rz} of visibleCars) {
    const p = project(w, h, g, c.lane, 0, rz);
    const carW = clamp(p.scale * (c.isBus ? 3.4 : 2.55), 4, 88);
    const carH = clamp(p.scale * (c.isBus ? 2.7 : 1.65), 3, 54);
    const x = p.x - carW * 0.5;
    const y = p.y - carH;

    // Ground shadow
    ctx.fillStyle = 'rgba(12, 16, 22, 0.48)';
    ctx.fillRect(x - 2, p.y - carH * 0.16, carW + 4, carH * 0.26);

    // Car body
    ctx.fillStyle = c.isTaxi ? '#e6b822' : c.color;
    ctx.beginPath();
    ctx.roundRect(x, y, carW, carH, clamp(carW * 0.14, 1, 6));
    ctx.fill();

    // Windshield highlight
    ctx.fillStyle = 'rgba(195, 225, 248, 0.58)';
    ctx.fillRect(x + carW * 0.14, y + carH * 0.15, carW * 0.72, carH * 0.34);

    // Tail lights / headlights
    if (carW > 9) {
      ctx.fillStyle = c.lane > 0 ? '#ff5447' : '#fff4c2';
      ctx.fillRect(x + carW * 0.1, y + carH * 0.68, carW * 0.18, Math.max(2, carH * 0.14));
      ctx.fillRect(x + carW * 0.72, y + carH * 0.68, carW * 0.18, Math.max(2, carH * 0.14));
    }
  }
}

function drawSkyscraperCanyon(ctx, w, h, g) {
  // Sort buildings back-to-front (largest z first) for true painter's occlusion!
  const sorted = g.buildings
    .map(b => ({b, zNear: b.z - g.distance, zFar: b.z + b.depth - g.distance}))
    .filter(item => item.zFar > 2.2 && item.zNear < 215)
    .sort((a, b) => b.zNear - a.zNear);

  for (const {b, zNear, zFar} of sorted) {
    const z0 = Math.max(1.9, zNear);
    const z1 = Math.max(z0 + 1, zFar);
    const s = b.side; // -1 left, +1 right
    const innerX = s * (1.02 + b.setback * 0.04);
    const outerX = s * 2.55;

    const pNearBot = project(w, h, g, innerX, 0, z0);
    const pNearTop = project(w, h, g, innerX, b.height, z0);
    const pFarBot = project(w, h, g, innerX, 0, z1);
    const pFarTop = project(w, h, g, innerX, b.height, z1);
    const pOutBot = project(w, h, g, outerX, 0, z0);
    const pOutTop = project(w, h, g, outerX, b.height, z0);

    // 1. Front face (facing camera along the street gap)
    ctx.fillStyle = s < 0 ? b.pal.wall : b.pal.shade;
    ctx.beginPath();
    ctx.moveTo(pOutTop.x, pOutTop.y);
    ctx.lineTo(pNearTop.x, pNearTop.y);
    ctx.lineTo(pNearBot.x, pNearBot.y);
    ctx.lineTo(pOutBot.x, pOutBot.y);
    ctx.closePath();
    ctx.fill();

    // 2. Main canyon-facing facade (the big dramatic walls on left & right of IMG_6700.png!)
    const wallColor = s < 0 ? b.pal.wall : b.pal.wall;
    const facadeGrad = ctx.createLinearGradient(pNearTop.x, pNearTop.y, pFarBot.x, pFarBot.y);
    facadeGrad.addColorStop(0, wallColor);
    facadeGrad.addColorStop(1, b.pal.shade);
    ctx.fillStyle = facadeGrad;
    ctx.beginPath();
    ctx.moveTo(pNearTop.x, pNearTop.y);
    ctx.lineTo(pFarTop.x, pFarTop.y);
    ctx.lineTo(pFarBot.x, pFarBot.y);
    ctx.lineTo(pNearBot.x, pNearBot.y);
    ctx.closePath();
    ctx.fill();

    // Rooftop cornice trim
    ctx.strokeStyle = b.pal.trim;
    ctx.lineWidth = clamp(pNearTop.scale * 0.25, 1, 4);
    ctx.beginPath();
    ctx.moveTo(pNearTop.x, pNearTop.y);
    ctx.lineTo(pFarTop.x, pFarTop.y);
    ctx.stroke();

    // 3. Architectural window grid in perspective (skip tiny far buildings for crisp 60fps!)
    if (z0 < 125) {
      const visRows = Math.min(b.rows, z0 < 45 ? 11 : 7);
      const visCols = Math.min(b.cols, z0 < 45 ? 6 : 4);
      const winColor = b.pal.glass
        ? (s < 0 ? 'rgba(232, 247, 255, 0.72)' : 'rgba(182, 215, 238, 0.56)')
        : b.pal.winDark;
      ctx.fillStyle = winColor;

      for (let r = 0; r < visRows; r++) {
        const v0 = 0.14 + (r / visRows) * 0.80;
        const v1 = v0 + (0.56 / visRows);
        for (let c = 0; c < visCols; c++) {
          const u0 = 0.08 + (c / visCols) * 0.84;
          const u1 = u0 + (b.pal.glass ? 0.78 : 0.52) / visCols;
          const xA = lerp(pNearTop.x, pFarTop.x, u0);
          const xB = lerp(pNearTop.x, pFarTop.x, u1);
          const topA = lerp(pNearTop.y, pFarTop.y, u0);
          const botA = lerp(pNearBot.y, pFarBot.y, u0);
          const topB = lerp(pNearTop.y, pFarTop.y, u1);
          const botB = lerp(pNearBot.y, pFarBot.y, u1);
          ctx.beginPath();
          ctx.moveTo(xA, lerp(botA, topA, v1));
          ctx.lineTo(xB, lerp(botB, topB, v1));
          ctx.lineTo(xB, lerp(botB, topB, v0));
          ctx.lineTo(xA, lerp(botA, topA, v0));
          ctx.closePath();
          ctx.fill();
        }
      }

      // Ground-floor shopfront cornice / blue awning (just like right foreground in IMG_6700.png!)
      if (b.hasAwning && z0 < 85) {
        const awBotNear = project(w, h, g, innerX, 6.5, z0);
        const awTopNear = project(w, h, g, innerX, 9.2, z0);
        const awBotFar = project(w, h, g, innerX, 6.5, z1);
        const awTopFar = project(w, h, g, innerX, 9.2, z1);
        ctx.fillStyle = b.awningColor;
        ctx.beginPath();
        ctx.moveTo(awTopNear.x, awTopNear.y);
        ctx.lineTo(awTopFar.x, awTopFar.y);
        ctx.lineTo(awBotFar.x, awBotFar.y);
        ctx.lineTo(awBotNear.x, awBotNear.y);
        ctx.closePath();
        ctx.fill();
      }

      // Green boulevard tree beside curb
      if (b.hasTree && zNear > 6 && zNear < 110) {
        const tp = project(w, h, g, s * 0.84, 0, zNear + b.depth * 0.35);
        const tr = clamp(tp.scale * 2.3, 3, 42);
        ctx.fillStyle = '#4e3927';
        ctx.fillRect(tp.x - tr * 0.14, tp.y - tr * 1.4, tr * 0.28, tr * 1.4);
        ctx.fillStyle = '#5c9338';
        ctx.beginPath();
        ctx.arc(tp.x, tp.y - tr * 1.65, tr, 0, tau);
        ctx.fill();
        ctx.fillStyle = '#89bc4d';
        ctx.beginPath();
        ctx.arc(tp.x - tr * 0.25, tp.y - tr * 1.9, tr * 0.56, 0, tau);
        ctx.fill();
      }
    }
  }
}

function drawLaunchRooftop(ctx, w, h, g) {
  // Show the towering skyscraper rooftop ledge as the hero leaps off at the start!
  const ledgeRelZ = 14 - g.distance;
  if (ledgeRelZ < -12) return;
  const rz = Math.max(1.8, ledgeRelZ);
  const pl = project(w, h, g, -0.75, START_ALT - 2, rz);
  const pr = project(w, h, g, 0.75, START_ALT - 2, rz);
  const pbL = project(w, h, g, -0.75, 0, rz);
  const pbR = project(w, h, g, 0.75, 0, rz);
  ctx.fillStyle = '#4e5563';
  ctx.beginPath();
  ctx.moveTo(pl.x, pl.y);
  ctx.lineTo(pr.x, pr.y);
  ctx.lineTo(pbR.x, pbR.y);
  ctx.lineTo(pbL.x, pbL.y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#d4dce6';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(pl.x, pl.y);
  ctx.lineTo(pr.x, pr.y);
  ctx.stroke();
}

function drawAerialRings(ctx, w, h, g) {
  const rings = g.rings
    .map(r => ({r, rz: r.z - g.distance}))
    .filter(item => !item.r.collected && item.rz > 3 && item.rz < 170)
    .sort((a, b) => b.rz - a.rz);

  for (const {r, rz} of rings) {
    const p = project(w, h, g, r.lane, r.alt, rz);
    const rad = clamp(p.scale * 3.8, 5, 72);
    const pulse = 1 + 0.08 * Math.sin(g.elapsed * 7 + r.pulse);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.strokeStyle = 'rgba(255, 224, 92, 0.92)';
    ctx.lineWidth = clamp(rad * 0.16, 2, 7);
    ctx.beginPath();
    ctx.arc(0, 0, rad * pulse, 0, tau);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = clamp(rad * 0.06, 1, 2.5);
    ctx.beginPath();
    ctx.arc(0, 0, rad * pulse * 0.84, 0, tau);
    ctx.stroke();
    ctx.restore();
  }
}

function drawWebRopesAndHero(ctx, w, h, unit, g) {
  // Hero sits slightly above center vertically like IMG_6700.png, shifting gently with altitude & swing!
  const heroX = w * (0.50 + g.laneX * 0.24);
  const altRatio = clamp(g.alt / MAX_ALT, 0, 1);
  // Higher altitude -> hero perched gracefully in upper-mid canyon; plunging low -> drops toward street!
  const heroY = h * clamp(0.64 - altRatio * 0.26 - clamp(g.vy, -25, 25) * 0.0028, 0.28, 0.78);
  const sc = clamp(unit * 0.086, 32, 62);
  const bankTilt = clamp(g.laneX * 0.34 + (g.rightRope.active ? 0.18 : 0) - (g.leftRope.active ? 0.18 : 0), -0.45, 0.45);

  // Compute Hero's left & right hand world-screen attachment points
  const lHandX = heroX + (g.leftRope.active ? -sc * 0.62 : -sc * 0.44);
  const lHandY = heroY + (g.leftRope.active ? -sc * 0.78 : -sc * 0.18);
  const rHandX = heroX + (g.rightRope.active ? sc * 0.62 : sc * 0.44);
  const rHandY = heroY + (g.rightRope.active ? -sc * 0.78 : -sc * 0.18);

  // Draw taut glowing web ropes shooting from Left / Right hands to Left / Right skyscrapers!
  const drawRope = (rope, startX, startY, fallbackTargetX) => {
    if (!rope.active) return;
    const relZ = Math.max(4, rope.anchorZ - g.distance);
    const anchor = project(w, h, g, rope.sideX * 1.02, rope.anchorAlt, relZ);
    const tx = clamp(anchor.x, rope.sideX < 0 ? -40 : w * 0.56, rope.sideX < 0 ? w * 0.44 : w + 40);
    const ty = clamp(anchor.y, -30, h * 0.28);
    const t = clamp(rope.shootT, 0, 1);
    const endX = lerp(startX, tx || fallbackTargetX, t);
    const endY = lerp(startY, ty, t);

    ctx.save();
    // Outer soft luminous sheath (fast layered stroke for 60fps mobile)
    ctx.strokeStyle = 'rgba(190, 232, 255, 0.45)';
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Crisp bright spider-silk core
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Web anchor splatter burst on the building wall
    if (t > 0.85 && endY > 0) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.beginPath();
      ctx.arc(endX, endY, 5.5, 0, tau);
      ctx.fill();
    }
    ctx.restore();
  };

  drawRope(g.leftRope, lHandX, lHandY, w * 0.08);
  drawRope(g.rightRope, rHandX, rHandY, w * 0.92);

  // Draw Rear-View Red-and-Blue Spider-Swinging Hero (styled after IMG_6700.png!)
  ctx.save();
  ctx.translate(heroX, heroY);
  ctx.rotate(bankTilt);

  const swinging = g.leftRope.active || g.rightRope.active;
  const tuck = swinging ? 1 : 0.4;

  // Dynamic dark navy-blue legs (bent aerodynamically in mid-swing like IMG_6700.png)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const side of [-1, 1]) {
    const hipX = side * sc * 0.16;
    const hipY = sc * 0.26;
    const kneeX = side * sc * (0.42 + (swinging ? 0.08 : -0.05));
    const kneeY = sc * (swinging ? 0.14 : 0.56);
    const footX = side * sc * (swinging ? 0.22 : 0.34);
    const footY = sc * (swinging ? 0.44 : 0.86);

    // Dark blue suit leg
    ctx.strokeStyle = '#1d325e';
    ctx.lineWidth = sc * 0.22;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(kneeX, kneeY);
    ctx.lineTo(footX, footY);
    ctx.stroke();

    // Red boot lower shin
    ctx.strokeStyle = '#d42029';
    ctx.lineWidth = sc * 0.20;
    ctx.beginPath();
    ctx.moveTo(lerp(kneeX, footX, 0.38), lerp(kneeY, footY, 0.38));
    ctx.lineTo(footX, footY);
    ctx.stroke();
  }

  // Torso (red upper back + navy blue lower waist)
  ctx.fillStyle = '#1b315e';
  ctx.beginPath();
  ctx.ellipse(0, sc * 0.16, sc * 0.28, sc * 0.28, 0, 0, tau);
  ctx.fill();

  ctx.fillStyle = '#d91e28';
  ctx.beginPath();
  ctx.moveTo(-sc * 0.34, -sc * 0.24);
  ctx.quadraticCurveTo(0, -sc * 0.36, sc * 0.34, -sc * 0.24);
  ctx.lineTo(sc * 0.22, sc * 0.18);
  ctx.quadraticCurveTo(0, sc * 0.26, -sc * 0.22, sc * 0.18);
  ctx.closePath();
  ctx.fill();

  // Crisp spider back emblem
  ctx.fillStyle = '#161b26';
  ctx.beginPath();
  ctx.ellipse(0, -sc * 0.02, sc * 0.07, sc * 0.10, 0, 0, tau);
  ctx.fill();
  ctx.strokeStyle = '#161b26';
  ctx.lineWidth = Math.max(1.4, sc * 0.032);
  for (const sy of [-0.07, 0.02]) {
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sx * sc * 0.05, sc * sy);
      ctx.lineTo(sx * sc * 0.16, sc * (sy - 0.06));
      ctx.stroke();
    }
  }

  // Left & Right Arms (raise high when shooting rope!)
  const drawArm = (side, active) => {
    const shX = side * sc * 0.30;
    const shY = -sc * 0.20;
    const elbX = side * sc * (active ? 0.56 : 0.54);
    const elbY = active ? -sc * 0.52 : -sc * 0.06;
    const handX = side * sc * (active ? 0.62 : 0.44);
    const handY = active ? -sc * 0.80 : -sc * 0.22 * tuck;

    // Blue under-arm stripe + red outer sleeve
    ctx.strokeStyle = '#d91e28';
    ctx.lineWidth = sc * 0.19;
    ctx.beginPath();
    ctx.moveTo(shX, shY);
    ctx.lineTo(elbX, elbY);
    ctx.lineTo(handX, handY);
    ctx.stroke();

    // Glowing wrist web-shooter ring when firing!
    ctx.fillStyle = active ? '#ffffff' : '#a8141c';
    ctx.beginPath();
    ctx.arc(handX, handY, active ? sc * 0.11 : sc * 0.085, 0, tau);
    ctx.fill();
  };

  drawArm(-1, g.leftRope.active);
  drawArm(1, g.rightRope.active);

  // Red masked head
  ctx.fillStyle = '#e0212b';
  ctx.strokeStyle = '#751018';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, -sc * 0.38, sc * 0.22, 0, tau);
  ctx.fill();
  ctx.stroke();

  // Subtle highlight on top of mask
  ctx.fillStyle = 'rgba(255, 220, 220, 0.28)';
  ctx.beginPath();
  ctx.ellipse(-sc * 0.05, -sc * 0.46, sc * 0.09, sc * 0.05, -0.3, 0, tau);
  ctx.fill();

  ctx.restore();

  // Radial wind speed lines when soaring fast or plummeting!
  const speedIntensity = clamp((g.vz - 28) / 26 + Math.max(0, -g.vy - 12) / 22, 0, 1);
  if (speedIntensity > 0.12) {
    ctx.save();
    ctx.strokeStyle = `rgba(255, 255, 255, ${(speedIntensity * 0.28).toFixed(2)})`;
    ctx.lineWidth = 2;
    const cx = w * 0.5, cy = h * 0.36;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * tau + Math.sin(g.elapsed * 2 + i) * 0.08;
      const r1 = Math.max(w, h) * (0.28 + ((g.elapsed * 3.5 + i * 0.19) % 0.28));
      const r2 = r1 + Math.max(w, h) * (0.12 + speedIntensity * 0.14);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawParticles(ctx, w, h, g) {
  for (let i = 0; i < g.particles.length; i++) {
    const p = g.particles[i];
    ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, p.size, 0, tau);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawHud(ctx, w, h, unit, g) {
  const pad = clamp(unit * 0.022, 10, 18);
  const fz = clamp(unit * 0.026, 12, 16);
  const lowDanger = g.alt < 18 && !g.crashed;

  // Low-altitude red vignette warning border!
  if (lowDanger) {
    const pulse = 0.28 + 0.24 * Math.sin(g.elapsed * 16);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 58, 48, ${pulse.toFixed(2)})`;
    ctx.lineWidth = clamp(unit * 0.024, 8, 18);
    ctx.strokeRect(0, 0, w, h);
    ctx.restore();
  }

  // Top-left compact score + distance + altitude pill
  const altM = Math.max(0, Math.round(g.alt));
  const distM = Math.round(g.distance);
  const topText = `🕸 ${g.score} 分 · 距离 ${distM}m · 高度 ${altM}m`;
  ctx.save();
  ctx.font = `800 ${fz}px system-ui, "PingFang SC", sans-serif`;
  const tw = Math.min(w * 0.72, ctx.measureText(topText).width + 26);
  panel(ctx, pad, pad, tw, 36, 18, 'rgba(13, 22, 36, 0.80)', lowDanger ? '#ff5548' : 'rgba(190, 232, 255, 0.55)');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = lowDanger ? '#ff9c92' : '#f4fbff';
  ctx.fillText(topText, pad + 13, pad + 18, tw - 24);

  // Left-side compact vertical altitude bar so players immediately feel height vs ground!
  const barX = pad + 4;
  const barY = pad + 50;
  const barW = 14;
  const barH = clamp(h * 0.34, 110, 210);
  panel(ctx, barX, barY, barW, barH, 7, 'rgba(12, 20, 32, 0.72)', 'rgba(255, 255, 255, 0.35)');
  const fillFrac = clamp(g.alt / MAX_ALT, 0, 1);
  const fh = Math.max(4, (barH - 6) * fillFrac);
  ctx.fillStyle = g.alt < 18 ? '#ff4d42' : g.alt < 36 ? '#ffbe42' : '#58e8a2';
  ctx.beginPath();
  ctx.roundRect(barX + 3, barY + barH - 3 - fh, barW - 6, fh, 4);
  ctx.fill();

  // Center dynamic banner (rooftop jump / web shot / low-altitude urgent alert / game over)
  const msg = g.crashed
    ? '💥 跌落地面！GAME OVER'
    : lowDanger
      ? '⚠ 高度危险！快伸出左手或右手拉绳！'
      : (g.bannerTimer > 0 ? g.banner : '');
  if (msg) {
    const bfz = clamp(unit * 0.032, 14, 21);
    ctx.font = `900 ${bfz}px system-ui, "PingFang SC", sans-serif`;
    const bw = Math.min(w * 0.86, ctx.measureText(msg).width + 34);
    const bx = (w - bw) * 0.5;
    const by = pad + 46;
    panel(ctx, bx, by, bw, 38, 19, 'rgba(12, 20, 34, 0.84)', (g.crashed || lowDanger) ? '#ff5c4d' : 'rgba(255, 255, 255, 0.45)');
    ctx.textAlign = 'center';
    ctx.fillStyle = (g.crashed || lowDanger) ? '#ffe066' : g.bannerColor;
    ctx.fillText(msg, w * 0.5, by + 19, bw - 20);
  }

  // Bottom left & right live hand status indicators (instant visual confirmation of Left / Right hand!)
  const badgeW = clamp(w * 0.24, 114, 176);
  const badgeH = 38;
  const badgeY = h - pad - badgeH;
  const drawHandPill = (x, label, active) => {
    panel(
      ctx, x, badgeY, badgeW, badgeH, 19,
      active ? 'rgba(0, 112, 209, 0.90)' : 'rgba(12, 20, 34, 0.72)',
      active ? '#ffffff' : 'rgba(255, 255, 255, 0.30)'
    );
    ctx.font = `800 ${clamp(unit * 0.025, 12, 15)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = active ? '#ffffff' : '#c6d6e8';
    ctx.fillText(label, x + badgeW * 0.5, badgeY + badgeH * 0.5, badgeW - 14);
  };
  drawHandPill(pad, g.leftRope.active ? '🕸 左手拉升中！' : '✋ 伸左手射绳', g.leftRope.active);
  drawHandPill(w - pad - badgeW, g.rightRope.active ? '🕸 右手拉升中！' : '✋ 伸右手射绳', g.rightRope.active);

  ctx.restore();
}

// =====================================================================
// GAME MODULE EXPORT
// =====================================================================
export const swingGame = {
  id: 'swing',
  name: '高空穿梭',

  start(options = {}) {
    const buildings = [];
    for (let z = 14; z < 235; z += 26) {
      buildings.push(makeBuilding(-1, z + Math.random() * 5));
      buildings.push(makeBuilding(1, z + Math.random() * 5));
    }
    const cars = [];
    for (let z = 18; z < 200; z += 18) {
      cars.push(makeCar(z + Math.random() * 8));
    }
    const rings = [];
    for (let z = 75; z < 250; z += 55) {
      rings.push(makeRing(z));
    }

    game = {
      elapsed: 0,
      alt: START_ALT,
      peakAlt: START_ALT,
      vy: 7.5,          // Dramatic upward spring off the rooftop edge!
      vz: 28,           // Forward flight speed down the avenue (m/s)
      distance: 0,
      laneX: 0,         // Horizontal position in canyon [-0.65 .. +0.65]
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
      buildings,
      cars,
      rings,
      particles: [],
      banner: '🏙 从高楼跃下！伸出左手或右手射绳拉升！',
      bannerColor: '#fff5c2',
      bannerTimer: 2.6,
      screenShake: 0,
      swingFlash: 0,
      crashed: false,
      crashTimer: 0,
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
    g.swingFlash = Math.max(0, g.swingFlash - step * 2.5);
    g.bannerTimer = Math.max(0, g.bannerTimer - step);

    // Crash sequence -> trigger Game Over finish overlay after brief dramatic ground impact
    if (g.crashed) {
      g.crashTimer -= step;
      updateParticles(g, step);
      if (g.crashTimer <= 0) {
        g.finished = true;
        const cb = g.onFinish;
        cb?.([g.score], {
          swing: true,
          completed: false,
          distance: Math.round(g.distance),
          swings: g.swings,
          rings: g.ringsCollected,
          maxCombo: g.maxCombo,
          peakAlt: Math.round(g.peakAlt)
        });
      }
      return;
    }

    // 1. Read Left & Right hand inputs (Camera pose detection + Demo touch/key hold)
    let wantLeft = false;
    let wantRight = false;
    if (cameraVisible && players.length > 0) {
      const detected = detectSwingHands(players[0]);
      if (detected.left) g.leftGrace = 0.12;
      if (detected.right) g.rightGrace = 0.12;
    }
    if (g.leftGrace > 0) { g.leftGrace = Math.max(0, g.leftGrace - step); wantLeft = true; }
    if (g.rightGrace > 0) { g.rightGrace = Math.max(0, g.rightGrace - step); wantRight = true; }
    if (g.demoLeftHold > 0) { g.demoLeftHold = Math.max(0, g.demoLeftHold - step); wantLeft = true; }
    if (g.demoRightHold > 0) { g.demoRightHold = Math.max(0, g.demoRightHold - step); wantRight = true; }

    // 2. Manage Left & Right web ropes
    const updateRope = (rope, side, want) => {
      if (want) {
        if (!rope.active) {
          shootWeb(g, side);
        } else {
          rope.age += step;
          rope.shootT = clamp(rope.shootT + step * 9.5, 0, 1);
          // Once hero swings past the anchored skyscraper, immediately shoot a fresh rope ahead!
          if (rope.age >= ROPE_HOLD_MAX || rope.anchorZ - g.distance < 8) {
            shootWeb(g, side);
          }
        }
      } else {
        rope.active = false;
        rope.age = 0;
        rope.shootT = 0;
      }
    };
    updateRope(g.leftRope, 'left', wantLeft);
    updateRope(g.rightRope, 'right', wantRight);

    // 3. Vertical & Forward Swing Physics
    const both = g.leftRope.active && g.rightRope.active;
    const anyRope = g.leftRope.active || g.rightRope.active;
    const diffScale = 1 + Math.min(0.35, g.distance / 1800);

    if (anyRope) {
      // Rope actively pulls the hero UPWARD against gravity!
      const targetAlt = both ? 82 : 70;
      const pullAccel = both ? 46 : 36;
      const altErr = targetAlt - g.alt;
      const desiredVy = clamp(altErr * 0.72 + (both ? 14 : 9), 5, both ? 26 : 20);
      g.vy += clamp(desiredVy - g.vy, -14, pullAccel * step);
      g.vz = lerp(g.vz, (both ? 48 : 39) * diffScale, step * 2.4);
    } else {
      // No hand extended -> pure freefall gravity plunge toward the street!
      g.vy = Math.max(MAX_FALL_VY, g.vy - GRAVITY * diffScale * step);
      g.vz = lerp(g.vz, 25 * diffScale, step * 1.1);
    }

    // Horizontal canyon steering (Left rope banks left, Right rope banks right, Both centers)
    const targetLane = both ? 0 : g.leftRope.active ? -0.40 : g.rightRope.active ? 0.40 : g.laneX * 0.96;
    g.laneX = lerp(g.laneX, targetLane, step * 3.2);

    // Advance altitude & canyon distance
    g.alt += g.vy * step;
    if (g.alt > MAX_ALT) {
      g.alt = MAX_ALT;
      g.vy = Math.min(g.vy, 0);
    }
    if (g.alt > g.peakAlt) g.peakAlt = g.alt;
    g.distance += g.vz * step;

    // Award 1 point per 10 meters flown
    const nextDistPts = Math.floor(g.distance / 10);
    if (nextDistPts > g.distScore) {
      g.score += nextDistPts - g.distScore;
      g.distScore = nextDistPts;
    }

    // 4. Recycle skyscrapers, street cars & collectible aerial rings seamlessly
    let maxLeftZ = 0, maxRightZ = 0;
    for (const b of g.buildings) {
      if (b.side < 0 && b.z + b.depth > maxLeftZ) maxLeftZ = b.z + b.depth;
      if (b.side > 0 && b.z + b.depth > maxRightZ) maxRightZ = b.z + b.depth;
    }
    for (let i = 0; i < g.buildings.length; i++) {
      const b = g.buildings[i];
      if (b.z + b.depth < g.distance - 10) {
        const nextZ = (b.side < 0 ? maxLeftZ : maxRightZ) + 2 + Math.random() * 4;
        const nb = makeBuilding(b.side, nextZ);
        g.buildings[i] = nb;
        if (b.side < 0) maxLeftZ = nb.z + nb.depth;
        else maxRightZ = nb.z + nb.depth;
      }
    }

    for (let i = 0; i < g.cars.length; i++) {
      const c = g.cars[i];
      c.z += c.speed * step;
      if (c.z < g.distance - 12 || c.z > g.distance + 240) {
        g.cars[i] = makeCar(g.distance + 175 + Math.random() * 45);
      }
    }

    let maxRingZ = g.distance + 90;
    for (const r of g.rings) if (r.z > maxRingZ) maxRingZ = r.z;
    for (let i = 0; i < g.rings.length; i++) {
      const r = g.rings[i];
      const rz = r.z - g.distance;
      if (!r.collected && rz <= 8 && rz >= -4) {
        const dx = Math.abs(r.lane - g.laneX);
        const dy = Math.abs(r.alt - g.alt);
        if (dx < 0.34 && dy < 12) {
          r.collected = true;
          g.ringsCollected += 1;
          g.score += 25;
          g.banner = `✨ 穿过空中光环！+25 分`;
          g.bannerColor = '#ffe966';
          g.bannerTimer = 1.0;
          spawnSpark(g, 0.5 + g.laneX * 0.24, 0.44, '#ffe966', 16);
          g.onSfx?.('star');
        }
      }
      if (r.z < g.distance - 10) {
        maxRingZ += 52 + Math.random() * 24;
        g.rings[i] = makeRing(maxRingZ);
      }
    }

    updateParticles(g, step);

    // 5. Ground impact check -> GAME OVER if hero falls to 0m!
    if (g.alt <= 0) {
      g.alt = 0;
      g.vy = 0;
      g.vz = 0;
      g.leftRope.active = false;
      g.rightRope.active = false;
      g.crashed = true;
      g.crashTimer = 0.85;
      g.screenShake = 0.9;
      g.banner = '💥 跌落地面！GAME OVER';
      g.bannerColor = '#ff7d70';
      g.bannerTimer = 2;
      spawnSpark(g, 0.5 + g.laneX * 0.24, 0.82, '#d8cfc4', 26);
      g.onSfx?.('boom');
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
    drawSkyAndSunbeams(ctx, w, h, g);
    drawStreetAndCars(ctx, w, h, g);
    drawSkyscraperCanyon(ctx, w, h, g);
    drawLaunchRooftop(ctx, w, h, g);
    drawAerialRings(ctx, w, h, g);
    drawWebRopesAndHero(ctx, w, h, unit, g);
    drawParticles(ctx, w, h, g);
    drawHud(ctx, w, h, unit, g);
    ctx.restore();
  },

  action(_id = 0, move = 'left') {
    const g = game;
    if (!g || g.finished || g.crashed) return;
    if (move === 'left' || move === 'webleft') {
      g.demoLeftHold = DEMO_PULSE_SEC;
      if (!g.leftRope.active) shootWeb(g, 'left');
    } else if (move === 'right' || move === 'webright') {
      g.demoRightHold = DEMO_PULSE_SEC;
      if (!g.rightRope.active) shootWeb(g, 'right');
    } else if (move === 'both' || move === 'webboth' || move === 'jump') {
      g.demoLeftHold = DEMO_PULSE_SEC;
      g.demoRightHold = DEMO_PULSE_SEC;
      if (!g.leftRope.active) shootWeb(g, 'left');
      if (!g.rightRope.active) shootWeb(g, 'right');
    }
  },

  tap(x = 0.5) {
    const g = game;
    if (!g || g.finished || g.crashed) return;
    if (x < 0.45) this.action(0, 'left');
    else if (x > 0.55) this.action(0, 'right');
    else this.action(0, 'both');
  },

  get scores() {
    return game ? [game.score] : [];
  },

  // Exposed for deterministic regression testing
  get _stateForTest() {
    if (!game) return null;
    return {
      alt: game.alt,
      vy: game.vy,
      distance: game.distance,
      leftActive: game.leftRope.active,
      rightActive: game.rightRope.active,
      crashed: game.crashed,
      finished: game.finished,
      score: game.score
    };
  },

  stop() {
    game = null;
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
