import {panel, ellipse} from './canvas-shapes.js';

// Small Magic (奇幻魔法): Real-time 5-finger MediaPipe HandLandmarker spellcasting
// in a sunlit painterly 3D-style meadow (Sandbox + Hyperion Solar Colossus Boss).
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const tau = Math.PI * 2;

const SANDBOX_SECONDS = 90;
const BOSS_SECONDS = 120;
const PLAYER_MAX_HP = 100;

export const SMALL_MAGIC_SPELLS = [
  {id: 'point',        key: '1', name: '单指射线', en: 'POINT',        cn: '单指',   color: '#ffd26b', glow: '#fff5cf', dmg: 52, cooldown: 0.42},
  {id: 'fist_up',      key: '2', name: '雷电风暴', en: 'FIST UP',      cn: '握拳高', color: '#4cd8ff', glow: '#d8f9ff', dmg: 76, cooldown: 0.85},
  {id: 'fist_low',     key: '3', name: '烈焰光柱', en: 'FIST LOW',     cn: '握拳低', color: '#ff8a24', glow: '#ffe19c', dmg: 66, cooldown: 0.90},
  {id: 'open_hand_up', key: '4', name: '烈日爆炎', en: 'OPEN HAND UP', cn: '张掌高', color: '#ffb82e', glow: '#fff2b0', dmg: 72, cooldown: 0.88},
  {id: 'flick',        key: '5', name: '弹指火球', en: 'FLICK',        cn: '弹指',   color: '#ff5226', glow: '#ffd08c', dmg: 64, cooldown: 0.52},
  {id: 'two_fingers',  key: '6', name: '紫渊奇点', en: 'TWO FINGERS',  cn: '双指',   color: '#a85cff', glow: '#e8c4ff', dmg: 70, cooldown: 1.05}
];

const GESTURE_TO_SPELL_IDX = {
  point: 0,
  fist_up: 1,
  fist_low: 2,
  open_hand_up: 3,
  flick: 4,
  two_fingers: 5
};

const HAND_BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index
  [5, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [9, 13], [13, 14], [14, 15], [15, 16],// Ring
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20] // Pinky + palm triangle
];

// Synthetic 5-finger curl poses [thumb, index, middle, ring, pinky] for demo preview
const DEMO_POSES = {
  point:        [0.75, 0.04, 0.92, 0.95, 0.96],
  fist_up:      [0.90, 0.95, 0.96, 0.96, 0.96],
  fist_low:     [0.90, 0.95, 0.96, 0.96, 0.96],
  open_hand_up: [0.05, 0.04, 0.04, 0.05, 0.06],
  flick:        [0.42, 0.14, 0.20, 0.65, 0.72],
  two_fingers:  [0.82, 0.04, 0.05, 0.94, 0.95]
};

const bossProfiles = {
  easy:   {label: '容易', maxHp: 380, attackInterval: 4.1, meteorDmg: 13, beamDmg: 15, meteorSpeed: 0.24},
  normal: {label: '中等', maxHp: 520, attackInterval: 3.1, meteorDmg: 18, beamDmg: 20, meteorSpeed: 0.31},
  hard:   {label: '困难', maxHp: 680, attackInterval: 2.3, meteorDmg: 23, beamDmg: 26, meteorSpeed: 0.39}
};

let game = null;

function ridgeYAt(x) {
  return 0.56 - Math.sin(x * Math.PI) * 0.042 + Math.sin(x * Math.PI * 2.4 + 0.4) * 0.016;
}

function makePiece(opts) {
  return {
    id: opts.id,
    x: opts.x, y: opts.y,
    w: opts.w, h: opts.h,
    vx: 0, vy: 0,
    angle: opts.angle || 0, vAngle: 0,
    homeX: opts.x, homeY: opts.y,
    homeW: opts.w, homeH: opts.h,
    homeAngle: opts.angle || 0,
    kind: opts.kind || 'leaf', // trunk | leaf | bush | stone | roof | wizard
    color: opts.color || '#4ca236',
    highlight: opts.highlight || '#b9db3e',
    shadow: opts.shadow || '#1e4d26',
    state: 'intact', // intact | loose | burning | frozen
    burnTimer: 0,
    freezeTimer: 0
  };
}

function buildMeadowWorld(isBoss) {
  const pieces = [];
  let nextId = 1;
  const push = o => pieces.push(makePiece({id: nextId++, ...o}));

  // 1. Midground & Foreground Painterly Sunlit Trees (matching IMG_6679.png composition)
  const trees = [
    // Left large sunlit tree peeking beside the brick cottage
    {x: 0.40, y: 0.54, scale: 1.18, golden: false, trunkH: 0.14},
    // Distant-mid sunlit meadow trees
    {x: 0.47, y: 0.56, scale: 0.62, golden: false, trunkH: 0.07},
    {x: 0.52, y: 0.54, scale: 0.48, golden: false, trunkH: 0.05},
    {x: 0.68, y: 0.53, scale: 0.72, golden: false, trunkH: 0.08},
    {x: 0.74, y: 0.54, scale: 0.58, golden: false, trunkH: 0.07},
    // Iconic big golden-chartreuse sunlit tree on the right foreground!
    {x: 0.85, y: 0.63, scale: 1.48, golden: true, trunkH: 0.22}
  ];

  for (const t of trees) {
    const th = t.trunkH;
    push({
      x: t.x, y: t.y - th * 0.45,
      w: 0.022 * t.scale, h: th,
      kind: 'trunk', color: '#5c3c28', highlight: '#8a5d3b', shadow: '#2d1c13'
    });
    const cy = t.y - th - 0.028 * t.scale;
    const clusters = t.golden
      ? [
          {dx: -0.048, dy: 0.014, rx: 0.072, ry: 0.068, c: '#3d8b30', hi: '#a9d636', sh: '#1d4a25'},
          {dx: 0.044,  dy: 0.018, rx: 0.070, ry: 0.066, c: '#4b9b33', hi: '#c9e23c', sh: '#204e27'},
          {dx: -0.010, dy: -0.036, rx: 0.086, ry: 0.076, c: '#75bc34', hi: '#e3ec54', sh: '#29602a'},
          {dx: 0.032,  dy: -0.048, rx: 0.064, ry: 0.058, c: '#9cd238', hi: '#f1f26a', sh: '#356d2a'}
        ]
      : [
          {dx: -0.028, dy: 0.008, rx: 0.046, ry: 0.042, c: '#2f7a31', hi: '#70b83a', sh: '#194524'},
          {dx: 0.026,  dy: 0.008, rx: 0.044, ry: 0.040, c: '#3d8f34', hi: '#8fcb3c', sh: '#1d4c26'},
          {dx: 0,      dy: -0.026, rx: 0.054, ry: 0.048, c: '#4ba338', hi: '#b5dc44', sh: '#23592a'}
        ];
    for (const cl of clusters) {
      push({
        x: t.x + cl.dx * t.scale,
        y: cy + cl.dy * t.scale,
        w: cl.rx * 2 * t.scale,
        h: cl.ry * 2 * t.scale,
        kind: 'leaf', color: cl.c, highlight: cl.hi, shadow: cl.sh
      });
    }
  }

  // 2. Ancient mossy stone boundary markers along the distant hilltop
  for (const sx of [0.55, 0.59, 0.63]) {
    const sy = ridgeYAt(sx);
    push({
      x: sx, y: sy - 0.02, w: 0.014, h: 0.038,
      kind: 'stone', color: '#8f9cab', highlight: '#c3d0de', shadow: '#4c5766'
    });
  }

  // 3. Fellow Purple Wizard NPC standing on the dirt footpath (Sandbox mode, just like IMG_6679.png!)
  if (!isBoss) {
    push({
      x: 0.555, y: 0.625, w: 0.042, h: 0.115,
      kind: 'wizard', color: '#6452a8', highlight: '#9988e0', shadow: '#352968'
    });
  }

  // 4. Deterministic Foreground Painted Grass Blades (dense lush sunlit tufts!)
  const grassBlades = [];
  let seed = 4219;
  const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let i = 0; i < 230; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    // Concentrate thickly on left & right foreground beside the winding center dirt path
    const distFromPath = 0.045 + Math.pow(rng(), 0.72) * 0.48;
    const gx = clamp(0.50 + side * distFromPath + (rng() - 0.5) * 0.06, 0.01, 0.99);
    const gy = 0.61 + Math.pow(rng(), 0.65) * 0.41;
    const depth = clamp((gy - 0.58) / 0.42, 0, 1);
    const hBlade = 0.026 + depth * (0.055 + rng() * 0.055);
    const palette = rng() > 0.35
      ? (rng() > 0.45 ? '#88d426' : '#5cb626')
      : (rng() > 0.5 ? '#b4e432' : '#2d7d26');
    grassBlades.push({
      x: gx, y: gy,
      h: hBlade,
      lean: (rng() - 0.5) * 0.032 + side * 0.008,
      w: 2.0 + depth * 3.6,
      color: palette,
      phase: rng() * tau,
      depth
    });
  }
  grassBlades.sort((a, b) => a.y - b.y);

  // 5. Vibrant Crimson Poppies & Meadow Wildflowers (matching IMG_6679.png's bright red poppies!)
  const flowers = [];
  for (let i = 0; i < 62; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const fx = clamp(0.50 + side * (0.07 + rng() * 0.44), 0.03, 0.97);
    const fy = 0.60 + Math.pow(rng(), 0.72) * 0.38;
    const depth = clamp((fy - 0.58) / 0.40, 0, 1);
    const isPoppy = rng() < 0.72;
    flowers.push({
      x: fx, y: fy,
      r: (isPoppy ? 3.2 : 2.2) + depth * (isPoppy ? 5.0 : 2.6),
      color: isPoppy ? (rng() > 0.3 ? '#ef3122' : '#ff4b2b') : (rng() > 0.5 ? '#fff8d6' : '#6598ff'),
      isPoppy,
      phase: rng() * tau,
      state: 'bloom'
    });
  }
  flowers.sort((a, b) => a.y - b.y);

  // 6. Sunlit Atmospheric Dust Motes
  const motes = Array.from({length: 22}, () => ({
    x: rng(), y: 0.16 + rng() * 0.56,
    r: 1.4 + rng() * 2.0,
    phase: rng() * tau,
    speed: 0.007 + rng() * 0.012
  }));

  return {pieces, grassBlades, flowers, motes, nextId};
}

function makeBoss(difficulty) {
  const prof = bossProfiles[difficulty] || bossProfiles.normal;
  return {
    name: '烈日巨人 · 海伯利安',
    x: 0.54, y: 0.44, targetX: 0.54,
    hp: prof.maxHp, maxHp: prof.maxHp, trailHp: prof.maxHp,
    hitFlash: 0, freezeUntil: -9, frenzy: false, defeated: false,
    nextAttack: 2.4, windup: null, beam: null, meteors: []
  };
}

function spawnParticles(g, x, y, color, count, speed = 0.25, gravity = 0.35, sizeRange = [2.5, 6], lifeRange = [0.4, 1.0]) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * tau;
    const v = speed * (0.25 + Math.random() * 0.95);
    const life = lifeRange[0] + Math.random() * (lifeRange[1] - lifeRange[0]);
    g.particles.push({
      x, y,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.2,
      gravity,
      size: sizeRange[0] + Math.random() * (sizeRange[1] - sizeRange[0]),
      color, life, maxLife: life
    });
  }
  if (g.particles.length > 260) g.particles.splice(0, g.particles.length - 260);
}

function addPopup(g, text, x, y, color = '#fff29c') {
  g.popups.push({text, x: clamp(x, 0.14, 0.86), y: clamp(y, 0.16, 0.78), color, at: g.elapsed});
  if (g.popups.length > 10) g.popups.shift();
}

function damageBoss(g, amount, x, y, label = '') {
  const b = g.boss;
  if (!b || b.defeated) return 0;
  const frozenMult = g.elapsed < b.freezeUntil ? 1.25 : 1.0;
  const dmg = Math.round(amount * frozenMult);
  b.hp = Math.max(0, b.hp - dmg);
  b.hitFlash = 1;
  g.scores[0] = (g.scores[0] || 0) + dmg * 2;
  addPopup(g, `${label ? label + ' ' : ''}-${dmg}`, x, y - 0.06, '#ffe975');
  spawnParticles(g, x, y, '#ffca4b', 22, 0.34, 0.25, [3, 6.5], [0.4, 0.9]);
  if (!b.frenzy && b.hp <= b.maxHp * 0.5 && b.hp > 0) {
    b.frenzy = true;
    g.screenShake = Math.max(g.screenShake, 0.7);
    addPopup(g, '☀ 烈日狂暴阶段!', 0.54, 0.30, '#ff8e3c');
    g.onSfx?.('boom', 0);
  }
  if (b.hp <= 0) {
    b.defeated = true;
    g.screenShake = 1.0;
    g.flash = 0.9;
    g.endTimer = 2.1;
    g.victory = true;
    g.scores[0] += 500;
    addPopup(g, '✨ 烈日巨人已讨伐!', 0.54, 0.36, '#fff49c');
    spawnParticles(g, b.x, b.y, '#ffda59', 65, 0.52, 0.18, [4, 9], [0.8, 1.8]);
    g.onSfx?.('boom', 0);
  }
  return dmg;
}

function castSpell(g, spellId, x, y, extra = {}) {
  const pid = extra.playerId || 0;
  const tx = clamp(x, 0.06, 0.94);
  const ty = clamp(y, 0.14, 0.88);
  g.castsTotal++;
  g.lastCastAt = g.elapsed;
  g.handGlow = 1;

  if (spellId === 'growth') {
    g.rewindUntil = g.elapsed + 1.8;
    g.growthWaves.push({x: 0.5, y: 0.6, life: 1.35, maxLife: 1.35});
    g.groundMarks.length = 0;
    g.singularities.length = 0;
    g.tornadoes.length = 0;
    g.fireballs.length = 0;
    g.beams.length = 0;
    let restored = 0;
    for (const p of g.pieces) {
      if (p.state !== 'intact') restored++;
      p.burnTimer = 0;
      p.freezeTimer = 0;
      p.vx = 0; p.vy = 0; p.vAngle = 0;
    }
    for (const fl of g.flowers) fl.state = 'bloom';
    if (g.boss && !g.boss.defeated && g.playerHp < PLAYER_MAX_HP) {
      g.playerHp = Math.min(PLAYER_MAX_HP, g.playerHp + 18);
      addPopup(g, '🌸 草原重置 · +18 HP', 0.54, 0.68, '#95ffaa');
    } else {
      g.scores[pid] = (g.scores[pid] || 0) + Math.max(20, restored * 5);
      addPopup(g, '🌸 草原已重置复苏!', 0.54, 0.42, '#9bffa8');
    }
    spawnParticles(g, 0.54, 0.60, '#90ffa0', 38, 0.34, -0.10, [3, 6.5], [0.6, 1.25]);
    g.onSfx?.('growth', pid);
    return;
  }

  const spellIdx = SMALL_MAGIC_SPELLS.findIndex(s => s.id === spellId);
  const spell = SMALL_MAGIC_SPELLS[spellIdx >= 0 ? spellIdx : 0];
  g.activeSpell = spellIdx >= 0 ? spellIdx : 0;
  g.handGlowColor = spell.color;

  // 1. POINT: Golden-violet Arcane Beam from the wizard's pointing index finger!
  if (spell.id === 'point') {
    const startX = g.handVisual.x - 0.015;
    const startY = g.handVisual.y - 0.14;
    g.beams.push({x1: startX, y1: startY, x2: tx, y2: ty, life: 0.36, maxLife: 0.36});
    g.slashes.push({x1: tx - 0.10, y1: ty - 0.08, x2: tx + 0.10, y2: ty + 0.08, life: 0.38, maxLife: 0.38});
    g.screenShake = Math.max(g.screenShake, 0.25);
    g.flash = Math.max(g.flash, 0.16);
    let hits = 0;
    for (const p of g.pieces) {
      const d = Math.hypot(p.x - tx, p.y - ty);
      if (d < 0.14) {
        p.state = 'loose';
        const push = (0.15 - d) * 3.8;
        p.vx += (p.x - tx >= 0 ? 1 : -1) * (0.28 + push);
        p.vy -= 0.42 + Math.random() * 0.25;
        p.vAngle += (Math.random() - 0.5) * 9;
        hits++;
      }
    }
    if (g.boss && !g.boss.defeated) {
      let slicedMeteor = false;
      for (let i = g.boss.meteors.length - 1; i >= 0; i--) {
        const m = g.boss.meteors[i];
        if (Math.hypot(m.x - tx, m.y - ty) < 0.15) {
          g.boss.meteors.splice(i, 1);
          slicedMeteor = true;
          g.scores[pid] = (g.scores[pid] || 0) + 45;
          addPopup(g, '✦ 射线击碎陨石 +45', m.x, m.y, '#ffe98a');
        }
      }
      if (Math.hypot(tx - g.boss.x, ty - g.boss.y) < 0.24 || !slicedMeteor) {
        damageBoss(g, spell.dmg, g.boss.x, g.boss.y, '✦ 单指射线');
      }
    } else {
      const pts = Math.max(18, hits * 14);
      g.scores[pid] = (g.scores[pid] || 0) + pts;
      if (hits > 0) addPopup(g, `✦ 单指射线 ×${hits}`, tx, ty - 0.05, '#ffe896');
    }
    spawnParticles(g, tx, ty, '#ffe694', 20, 0.30, 0.15, [2.5, 5.5], [0.3, 0.7]);
    g.onSfx?.('cleave', pid);
    return;
  }

  // 2. FIST UP: Zeus Lightning Storm crashing from the sky!
  if (spell.id === 'fist_up') {
    g.bolts.push({x: tx, y: ty, life: 0.46, maxLife: 0.46});
    g.explosions.push({x: tx, y: ty, life: 0.48, maxLife: 0.48, color: '#5be4ff'});
    g.groundMarks.push({x: tx, y: clamp(ty, 0.58, 0.94), r: 0.08, type: 'scorch', life: 16});
    g.screenShake = Math.max(g.screenShake, 0.62);
    g.flash = Math.max(g.flash, 0.45);
    let hits = 0;
    for (const p of g.pieces) {
      const d = Math.hypot(p.x - tx, p.y - ty);
      if (d < 0.24) {
        p.state = 'loose';
        const f = (0.24 - d) * 4.4;
        p.vx += (p.x - tx >= 0 ? 1 : -1) * (0.35 + f);
        p.vy -= 0.55 + Math.random() * 0.35;
        p.vAngle += (Math.random() - 0.5) * 12;
        hits++;
      }
    }
    if (g.boss && !g.boss.defeated) {
      damageBoss(g, spell.dmg, g.boss.x, g.boss.y, '⚡ 雷电风暴');
    } else {
      g.scores[pid] = (g.scores[pid] || 0) + Math.max(24, hits * 14);
      addPopup(g, '⚡ 雷电风暴!', tx, ty - 0.08, '#9df4ff');
    }
    spawnParticles(g, tx, ty, '#80eeff', 32, 0.42, 0.20, [2.5, 6], [0.35, 0.9]);
    g.onSfx?.('zap', pid);
    return;
  }

  // 3. FIST LOW: Blazing Fire Vortex Pillar erupting from the meadow!
  if (spell.id === 'fist_low') {
    g.tornadoes.push({
      x: tx, y: clamp(ty, 0.56, 0.88),
      vx: (tx < 0.5 ? 1 : -1) * 0.09,
      life: 4.0, maxLife: 4.0,
      owner: pid, tickAt: 0
    });
    if (g.tornadoes.length > 2) g.tornadoes.shift();
    g.screenShake = Math.max(g.screenShake, 0.45);
    addPopup(g, '🔥 烈焰光柱!', tx, ty - 0.12, '#ffce70');
    spawnParticles(g, tx, ty, '#ff8e2b', 28, 0.34, -0.18, [3, 6.5], [0.5, 1.0]);
    g.onSfx?.('tornado', pid);
    return;
  }

  // 4. OPEN HAND UP: Radiant Solar Explosion!
  if (spell.id === 'open_hand_up') {
    g.explosions.push({x: tx, y: ty, life: 0.72, maxLife: 0.72, color: '#ffbb33', big: true});
    g.groundMarks.push({x: tx, y: clamp(ty, 0.58, 0.94), r: 0.13, type: 'scorch', life: 18});
    g.screenShake = Math.max(g.screenShake, 0.76);
    g.flash = Math.max(g.flash, 0.52);
    let hits = 0;
    for (const p of g.pieces) {
      const dx = p.x - tx, dy = p.y - ty;
      const d = Math.hypot(dx, dy);
      if (d < 0.30) {
        p.state = 'burning';
        p.burnTimer = 4.5 + Math.random() * 2.5;
        const f = (0.30 - d) * 4.4;
        p.vx += (dx / (d || 0.05)) * f + (Math.random() - 0.5) * 0.18;
        p.vy += (dy / (d || 0.05)) * f - 0.48;
        p.vAngle += (Math.random() - 0.5) * 12;
        hits++;
      }
    }
    for (const fl of g.flowers) {
      if (Math.hypot(fl.x - tx, fl.y - ty) < 0.24) fl.state = 'scorched';
    }
    if (g.boss && !g.boss.defeated) {
      damageBoss(g, spell.dmg, g.boss.x, g.boss.y, '☀ 烈日爆炎');
    } else {
      g.scores[pid] = (g.scores[pid] || 0) + Math.max(25, hits * 12);
      addPopup(g, '☀ 烈日爆炎!', tx, ty - 0.08, '#ffea80');
    }
    spawnParticles(g, tx, ty, '#ffca44', 44, 0.48, 0.28, [3.5, 8], [0.45, 1.1]);
    g.onSfx?.('boom', pid);
    return;
  }

  // 5. FLICK: Twin Blazing Fireballs!
  if (spell.id === 'flick') {
    for (const off of [-0.045, 0.045]) {
      g.fireballs.push({
        x: g.handVisual.x + off * 0.6,
        y: g.handVisual.y - 0.12,
        targetX: clamp(tx + off, 0.08, 0.92),
        targetY: clamp(ty + off * 0.3, 0.16, 0.85),
        speed: 1.65,
        owner: pid
      });
    }
    g.onSfx?.('fire', pid);
    return;
  }

  // 6. TWO FINGERS: Purple Singularity Vortex!
  if (spell.id === 'two_fingers') {
    g.singularities.push({x: tx, y: clamp(ty, 0.22, 0.64), life: 4.2, maxLife: 4.2, owner: pid, tickAt: 0});
    if (g.singularities.length > 2) g.singularities.shift();
    g.screenShake = Math.max(g.screenShake, 0.36);
    addPopup(g, '🌀 紫渊奇点!', tx, ty - 0.08, '#e3bcff');
    spawnParticles(g, tx, ty, '#be7cff', 30, 0.28, 0, [3, 6], [0.5, 1.2]);
    g.onSfx?.('singularity', pid);
  }
}

function detonateFireball(g, fb) {
  const tx = fb.targetX, ty = fb.targetY;
  g.explosions.push({x: tx, y: ty, life: 0.58, maxLife: 0.58, color: '#ff6d1f', big: false});
  g.groundMarks.push({x: tx, y: clamp(ty, 0.58, 0.94), r: 0.09, type: 'scorch', life: 16});
  g.screenShake = Math.max(g.screenShake, 0.42);
  g.flash = Math.max(g.flash, 0.24);
  let blasted = 0;
  for (const p of g.pieces) {
    const dx = p.x - tx, dy = p.y - ty;
    const d = Math.hypot(dx, dy);
    if (d < 0.22) {
      p.state = 'burning';
      p.burnTimer = 4 + Math.random() * 2;
      const force = (0.22 - d) * 4.2;
      p.vx += (dx / (d || 0.04)) * force;
      p.vy += (dy / (d || 0.04)) * force - 0.42;
      p.vAngle += (Math.random() - 0.5) * 11;
      blasted++;
    }
  }
  if (g.boss && !g.boss.defeated && Math.hypot(tx - g.boss.x, ty - g.boss.y) < 0.28) {
    damageBoss(g, 34, tx, ty, '🔥 弹指火球');
  } else if (blasted > 0) {
    g.scores[fb.owner] = (g.scores[fb.owner] || 0) + blasted * 10;
    addPopup(g, `🔥 火球爆裂 +${blasted * 10}`, tx, ty - 0.05, '#ffb454');
  }
  spawnParticles(g, tx, ty, '#ff8e2b', 28, 0.42, 0.32, [3, 7], [0.4, 0.95]);
  g.onSfx?.('boom', fb.owner);
}

// Top-left 6 ornate golden medallion geometry (matches IMG_6679.png!)
function getMedallionLayout(w, h) {
  const unit = Math.min(w, h);
  const r = clamp(unit * 0.050, 20, 34);
  const gap = clamp(r * 0.42, 8, 16);
  const startX = clamp(w * 0.058, r + 14, 72);
  const cy = clamp(h * 0.088, r + 12, 58);
  return {r, gap, startX, cy};
}

function getResetButtonRect(w, h) {
  const unit = Math.min(w, h);
  const bw = clamp(unit * 0.175, 92, 130);
  const bh = clamp(unit * 0.055, 28, 36);
  const bx = w - bw - clamp(w * 0.022, 12, 24);
  const by = clamp(h * 0.032, 10, 20);
  return {x: bx, y: by, w: bw, h: bh};
}

function getPipRect(w, h) {
  const pad = clamp(Math.min(w, h) * 0.026, 10, 22);
  const isPortrait = h > w * 1.05;
  const pw = isPortrait ? clamp(w * 0.44, 150, 230) : clamp(w * 0.33, 180, 370);
  const ph = Math.min(h * 0.50, pw * 0.72);
  return {x: pad, y: h - ph - pad, w: pw, h: ph};
}

function hitTestMedallion(nx, ny, w, h) {
  const {r, gap, startX, cy} = getMedallionLayout(w, h);
  const px = nx * w, py = ny * h;
  for (let i = 0; i < SMALL_MAGIC_SPELLS.length; i++) {
    const cx = startX + i * (r * 2 + gap);
    if (Math.hypot(px - cx, py - cy) <= r * 1.25) return i;
  }
  return -1;
}

function hitTestReset(nx, ny, w, h) {
  const rc = getResetButtonRect(w, h);
  const px = nx * w, py = ny * h;
  return px >= rc.x - 6 && px <= rc.x + rc.w + 6 && py >= rc.y - 6 && py <= rc.y + rc.h + 6;
}

// Process live 21-landmark 5-finger MediaPipe HandLandmarker frames!
function updateFiveFingerInput(g, hands, dt) {
  const primary = hands[0] || null;
  g.liveHands = hands;
  const smooth = 1 - Math.exp(-dt * 20);

  if (!primary) {
    g.detectedGesture = 'none';
    g.detectedFingers = 0;
    g.gestureHold = 0;
    g.gestureProgress = 0;
    g.lastHeldGesture = '';
    g.firedGesture = '';
    g.prevTipDist = null;
    g.handVisual.hasLive = false;
    // Gently relax foreground hand when no real hand is in frame
    const idlePose = DEMO_POSES.open_hand_up;
    for (let i = 0; i < 5; i++) g.handVisual.curls[i] += (idlePose[i] - g.handVisual.curls[i]) * (1 - Math.exp(-dt * 5));
    return;
  }

  // Smoothly mirror all 21 real hand landmarks + palmFacing (front palm vs back of hand!)
  g.handVisual.hasLive = true;
  g.handVisual.palmFacing = primary.palmFacing !== false;
  if (!g.handVisual.landmarks || g.handVisual.landmarks.length !== 21) {
    g.handVisual.landmarks = primary.landmarks.map(p => ({x: p.x, y: p.y, z: p.z || 0}));
  } else {
    const lmSmooth = 1 - Math.exp(-dt * 24);
    for (let i = 0; i < 21; i++) {
      const dst = g.handVisual.landmarks[i];
      const src = primary.landmarks[i];
      dst.x += (src.x - dst.x) * lmSmooth;
      dst.y += (src.y - dst.y) * lmSmooth;
      dst.z += ((src.z || 0) - dst.z) * lmSmooth;
    }
  }
  const f = primary.fingers;
  const targetCurls = [f.thumb.curl, f.index.curl, f.middle.curl, f.ring.curl, f.pinky.curl];
  for (let i = 0; i < 5; i++) {
    g.handVisual.curls[i] += (targetCurls[i] - g.handVisual.curls[i]) * smooth;
  }
  g.detectedFingers = primary.extendedCount;

  // Map index fingertip / palm position to meadow aim target
  const rawAimX = clamp(0.18 + (primary.indexTip.x - 0.12) * 1.05, 0.12, 0.92);
  const rawAimY = clamp(0.18 + (primary.indexTip.y - 0.10) * 0.92, 0.16, 0.80);
  g.aim.x += (rawAimX - g.aim.x) * smooth;
  g.aim.y += (rawAimY - g.aim.y) * smooth;
  g.handVisual.x += (lerp(0.40, 0.64, primary.palmCenter.x) - g.handVisual.x) * smooth;
  g.handVisual.y += (lerp(0.84, 0.98, primary.palmCenter.y) - g.handVisual.y) * smooth;
  g.playerX = clamp(0.20 + primary.palmCenter.x * 0.64, 0.16, 0.84);

  // True FLICK detection: ONLY triggers on a genuine curled (<=2) -> snapped-open (>=4) finger snap!
  // Moving, rotating, or flipping an open palm will NEVER false-trigger FLICK.
  const safeDt = Math.max(0.016, dt);
  const tipDist = Math.hypot(primary.indexTip.x - primary.wrist.x, primary.indexTip.y - primary.wrist.y);
  let radialSnapSpeed = 0;
  if (g.prevTipDist != null) {
    radialSnapSpeed = (tipDist - g.prevTipDist) / safeDt;
  }
  g.prevTipDist = tipDist;

  if (primary.extendedCount <= 2) {
    g.curledUntil = g.elapsed + 0.24;
  }
  const fingerFlick = g.elapsed <= g.curledUntil && primary.extendedCount >= 4 && radialSnapSpeed > 0.35;

  let gesture = primary.gesture || 'idle';
  if (fingerFlick) {
    gesture = 'flick';
    g.curledUntil = -9;
  }

  g.detectedGesture = gesture;
  const spellIdx = GESTURE_TO_SPELL_IDX[gesture];

  // Neutral / resting hand (idle): NEVER fire spells, and re-arm discrete triggers cleanly!
  if (spellIdx === undefined) {
    g.gestureHold = 0;
    g.gestureProgress = 0;
    g.lastHeldGesture = '';
    g.firedGesture = '';
    return;
  }

  g.activeSpell = spellIdx;
  const spell = SMALL_MAGIC_SPELLS[spellIdx];
  const tx = g.boss && !g.boss.defeated && gesture !== 'point' ? lerp(g.aim.x, g.boss.x, 0.55) : g.aim.x;
  const ty = g.boss && !g.boss.defeated && gesture !== 'point' ? lerp(g.aim.y, g.boss.y, 0.55) : g.aim.y;

  if (gesture === 'flick') {
    g.gestureHold = 0;
    g.gestureProgress = 1;
    if (g.elapsed - g.lastGestureCastAt >= 0.65) {
      g.lastGestureCastAt = g.elapsed;
      g.firedGesture = 'flick';
      castSpell(g, 'flick', tx, ty, {playerId: 0});
    }
    return;
  }

  // Stability lock: require holding the exact same gesture steadily for holdNeeded seconds
  // so 1-2 frame transitions (e.g. closing open hand -> fist) NEVER misfire wrong spells!
  if (g.lastHeldGesture === gesture) {
    g.gestureHold += dt;
  } else {
    g.lastHeldGesture = gesture;
    g.gestureHold = dt;
    if (g.firedGesture && g.firedGesture !== gesture) g.firedGesture = '';
  }

  const holdNeeded = gesture === 'point' ? 0.16 : 0.22;
  g.gestureProgress = clamp(g.gestureHold / holdNeeded, 0, 1);

  if (g.gestureHold >= holdNeeded) {
    if (gesture === 'point') {
      // POINT fires deliberately while pointing at your target (every 0.48s), stops the instant you un-point!
      if (g.elapsed - g.lastGestureCastAt >= 0.48) {
        g.lastGestureCastAt = g.elapsed;
        g.firedGesture = 'point';
        castSpell(g, 'point', tx, ty, {playerId: 0});
      }
    } else if (g.firedGesture !== gesture && g.elapsed - g.lastGestureCastAt >= spell.cooldown) {
      // Discrete spells (FIST UP, FIST LOW, OPEN HAND UP, TWO FINGERS) edge-trigger ONCE per gesture!
      g.lastGestureCastAt = g.elapsed;
      g.firedGesture = gesture;
      castSpell(g, spell.id, tx, ty, {playerId: 0});
    }
  }
}

function updateBoss(g, dt) {
  const b = g.boss;
  if (!b || b.defeated) return;
  const prof = bossProfiles[g.difficulty] || bossProfiles.normal;
  b.hitFlash = Math.max(0, b.hitFlash - dt * 3.5);
  b.trailHp += (b.hp - b.trailHp) * Math.min(1, dt * 3.2);
  const frozen = g.elapsed < b.freezeUntil;
  const pace = frozen ? 0.28 : (b.frenzy ? 1.32 : 1.0);

  b.x += (b.targetX - b.x) * Math.min(1, dt * 1.4 * pace);
  if (Math.abs(b.x - b.targetX) < 0.025) b.targetX = 0.36 + Math.random() * 0.34;
  b.y = 0.41 + Math.sin(g.elapsed * 1.8) * 0.024;

  if (b.beam) {
    b.beam.life -= dt;
    if (!b.beam.hitPlayer && b.beam.life < b.beam.maxLife * 0.72) {
      const inDanger = (b.beam.lane === 0 && g.playerX < 0.5) || (b.beam.lane === 1 && g.playerX >= 0.5);
      if (inDanger) {
        b.beam.hitPlayer = true;
        g.playerHp = Math.max(0, g.playerHp - prof.beamDmg);
        g.playerHitFlash = 1;
        g.screenShake = Math.max(g.screenShake, 0.65);
        addPopup(g, `☀ 烈日射线 -${prof.beamDmg}`, g.playerX, 0.70, '#ff6e52');
        g.onSfx?.('wrong', 0);
      }
    }
    if (b.beam.life <= 0) b.beam = null;
  }

  for (let i = b.meteors.length - 1; i >= 0; i--) {
    const m = b.meteors[i];
    m.t += dt * prof.meteorSpeed * pace;
    m.x = lerp(m.startX, m.targetX, m.t);
    m.y = lerp(m.startY, 0.88, m.t * m.t);
    if (m.t >= 1) {
      b.meteors.splice(i, 1);
      g.explosions.push({x: m.targetX, y: 0.86, life: 0.52, maxLife: 0.52, color: '#ff7024'});
      if (Math.abs(g.playerX - m.targetX) < 0.20) {
        g.playerHp = Math.max(0, g.playerHp - prof.meteorDmg);
        g.playerHitFlash = 1;
        g.screenShake = Math.max(g.screenShake, 0.52);
        addPopup(g, `☄ 陨石命中 -${prof.meteorDmg}`, m.targetX, 0.72, '#ff6e52');
        g.onSfx?.('wrong', 0);
      } else {
        g.onSfx?.('boom', 0);
      }
    }
  }

  if (g.playerHp <= 0 && g.endTimer <= 0) {
    g.victory = false;
    g.endTimer = 1.6;
    addPopup(g, '☀ 能量耗尽!', 0.54, 0.45, '#ff7b61');
    return;
  }

  if (b.windup) {
    b.windup.t -= dt * pace;
    if (b.windup.t <= 0) {
      if (b.windup.type === 'meteor') {
        const count = b.frenzy ? 2 : 1;
        for (let k = 0; k < count; k++) {
          b.meteors.push({
            startX: b.x + (k - (count - 1) * 0.5) * 0.10,
            startY: b.y - 0.08,
            x: b.x, y: b.y - 0.08,
            targetX: clamp(g.playerX + (k === 0 ? 0 : (Math.random() > 0.5 ? 0.22 : -0.22)), 0.22, 0.82),
            t: 0
          });
        }
        g.onSfx?.('fire', 0);
      } else {
        b.beam = {lane: b.windup.lane, life: 0.85, maxLife: 0.85, hitPlayer: false};
        g.screenShake = Math.max(g.screenShake, 0.58);
        g.onSfx?.('boom', 0);
      }
      b.windup = null;
      b.nextAttack = g.elapsed + prof.attackInterval * (b.frenzy ? 0.78 : 1.0);
    }
  } else if (g.elapsed >= b.nextAttack) {
    const useBeam = Math.random() < 0.36;
    b.windup = {type: useBeam ? 'beam' : 'meteor', lane: g.playerX < 0.5 ? 0 : 1, t: useBeam ? 1.35 : 0.85};
    if (useBeam) addPopup(g, b.windup.lane === 0 ? '⚠ 左侧烈日射线 · 移手向右躲!' : '⚠ 右侧烈日射线 · 移手向左躲!', 0.54, 0.26, '#ffd866');
  }
}

function updatePhysics(g, dt) {
  const rewinding = g.elapsed < g.rewindUntil;

  for (let i = g.singularities.length - 1; i >= 0; i--) {
    const s = g.singularities[i];
    s.life -= dt;
    for (const p of g.pieces) {
      const dx = s.x - p.x, dy = s.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.42) {
        p.state = 'loose';
        const nx = dx / (d || 0.02), ny = dy / (d || 0.02);
        const pull = (0.42 - d) * 3.8 * dt;
        p.vx += (nx * 1.15 - ny * 1.25) * pull;
        p.vy += (ny * 1.15 + nx * 1.25) * pull;
        p.vAngle += 4.5 * dt;
      }
    }
    if (g.boss && !g.boss.defeated && g.elapsed >= s.tickAt) {
      s.tickAt = g.elapsed + 0.7;
      if (Math.hypot(s.x - g.boss.x, s.y - g.boss.y) < 0.35) damageBoss(g, 18, g.boss.x, g.boss.y, '🌀 奇点');
    }
    if (s.life <= 0) {
      g.explosions.push({x: s.x, y: s.y, life: 0.52, maxLife: 0.52, color: '#ba6bff'});
      for (const p of g.pieces) {
        const dx = p.x - s.x, dy = p.y - s.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.28) {
          p.vx += (dx / (d || 0.03)) * 0.65;
          p.vy += (dy / (d || 0.03)) * 0.65 - 0.30;
        }
      }
      g.singularities.splice(i, 1);
    }
  }

  for (let i = g.tornadoes.length - 1; i >= 0; i--) {
    const tn = g.tornadoes[i];
    tn.life -= dt;
    tn.x += tn.vx * dt;
    if (tn.x < 0.14 || tn.x > 0.88) tn.vx = -tn.vx;
    for (const p of g.pieces) {
      const dx = tn.x - p.x;
      if (Math.abs(dx) < 0.15 && Math.abs(p.y - tn.y) < 0.36) {
        p.state = 'burning';
        p.burnTimer = Math.max(p.burnTimer, 3.0);
        p.vx += dx * 4.5 * dt + Math.sin(g.elapsed * 14 + p.id) * 0.8 * dt;
        p.vy -= 1.35 * dt;
        p.vAngle += 9 * dt;
      }
    }
    if (Math.random() < 0.45) spawnParticles(g, tn.x + (Math.random() - 0.5) * 0.08, tn.y - Math.random() * 0.30, '#ff9d2e', 1, 0.16, -0.25, [3, 6], [0.25, 0.6]);
    if (g.boss && !g.boss.defeated && g.elapsed >= tn.tickAt && Math.abs(tn.x - g.boss.x) < 0.24) {
      tn.tickAt = g.elapsed + 0.65;
      damageBoss(g, 16, g.boss.x, g.boss.y, '🔥 光柱');
    }
    if (tn.life <= 0) g.tornadoes.splice(i, 1);
  }

  for (let i = g.fireballs.length - 1; i >= 0; i--) {
    const fb = g.fireballs[i];
    const dx = fb.targetX - fb.x, dy = fb.targetY - fb.y;
    const dist = Math.hypot(dx, dy);
    const stepMove = fb.speed * dt;
    if (dist <= stepMove + 0.025) {
      detonateFireball(g, fb);
      g.fireballs.splice(i, 1);
    } else {
      fb.x += (dx / dist) * stepMove;
      fb.y += (dy / dist) * stepMove;
      if (Math.random() < 0.55) spawnParticles(g, fb.x, fb.y, '#ff9d2e', 1, 0.08, 0.05, [2.5, 5], [0.2, 0.45]);
    }
  }

  for (const p of g.pieces) {
    if (rewinding) {
      const k = 1 - Math.exp(-dt * 7.2);
      p.x += (p.homeX - p.x) * k;
      p.y += (p.homeY - p.y) * k;
      p.angle += (p.homeAngle - p.angle) * k;
      p.vx = 0; p.vy = 0; p.vAngle = 0;
      if (Math.hypot(p.x - p.homeX, p.y - p.homeY) < 0.004) {
        p.x = p.homeX; p.y = p.homeY; p.angle = p.homeAngle; p.state = 'intact';
      }
      continue;
    }
    if (p.burnTimer > 0) {
      p.burnTimer -= dt;
      if (Math.random() < 0.14) spawnParticles(g, p.x, p.y, '#ff7c24', 1, 0.08, -0.22, [2.5, 5], [0.3, 0.6]);
      if (p.burnTimer <= 0 && p.state === 'burning') p.state = 'loose';
    }
    if (p.state !== 'intact') {
      p.vy += 1.12 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.angle += p.vAngle * dt;
      const floor = clamp(ridgeYAt(clamp(p.x, 0, 1)) + 0.24, 0.72, 0.94);
      if (p.y > floor) {
        p.y = floor;
        p.vy = -p.vy * 0.26;
        p.vx *= 0.74;
        p.vAngle *= 0.72;
        if (Math.abs(p.vy) < 0.05) p.vy = 0;
      }
      if (p.x < 0.02) { p.x = 0.02; p.vx = Math.abs(p.vx) * 0.5; }
      if (p.x > 0.98) { p.x = 0.98; p.vx = -Math.abs(p.vx) * 0.5; }
    }
  }

  // Decay visual effects in-place
  for (const list of [g.beams, g.slashes, g.bolts, g.explosions, g.growthWaves, g.groundMarks]) {
    let w = 0;
    for (let i = 0; i < list.length; i++) {
      list[i].life -= dt;
      if (list[i].life > 0) list[w++] = list[i];
    }
    list.length = w;
  }
  let pw = 0;
  for (let i = 0; i < g.particles.length; i++) {
    const pt = g.particles[i];
    pt.life -= dt;
    if (pt.life <= 0) continue;
    pt.vy += pt.gravity * dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    g.particles[pw++] = pt;
  }
  g.particles.length = pw;
  g.popups = g.popups.filter(p => g.elapsed - p.at < 1.2);
}

// =====================================================================
// PAINTERLY 3D-STYLE MEADOW ARTWORK (faithfully styled after IMG_6679.png)
// =====================================================================
function drawSkyAndLandscape(ctx, w, h, g) {
  const frenzy = g.boss?.frenzy && !g.boss.defeated;
  const hasVoid = g.singularities.length > 0;

  // 1. Vibrant Cerulean Sky Gradient
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
  if (frenzy) {
    sky.addColorStop(0, '#461a2e');
    sky.addColorStop(0.5, '#a64222');
    sky.addColorStop(1, '#f4bc74');
  } else if (hasVoid) {
    sky.addColorStop(0, '#1e1952');
    sky.addColorStop(0.55, '#4b3b8c');
    sky.addColorStop(1, '#a9b7e2');
  } else {
    sky.addColorStop(0, '#3a72d4');
    sky.addColorStop(0.45, '#689ee6');
    sky.addColorStop(1, '#cfe4fa');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // 2. Soft Multi-Puff Painterly Cumulus Cloud Bands (matches IMG_6679.png dreamy sky!)
  ctx.save();
  const cloudDrift = (g.elapsed * 3.5) % (w * 0.40);
  const drawCumulus = (cx, cy, sc, col) => {
    ctx.fillStyle = col;
    const puffs = [
      [-0.95, 0.20, 0.50, 0.24], [-0.55, 0.04, 0.62, 0.34], [-0.12, -0.10, 0.66, 0.38],
      [0.34, -0.18, 0.64, 0.36], [0.78, -0.26, 0.56, 0.30], [1.15, -0.34, 0.42, 0.22],
      [-0.30, 0.16, 0.54, 0.26], [0.22, 0.06, 0.58, 0.28], [0.65, -0.06, 0.48, 0.24]
    ];
    ctx.beginPath();
    for (const [ox, oy, rx, ry] of puffs) {
      ctx.moveTo(cx + (ox + rx) * sc, cy + oy * sc);
      ctx.ellipse(cx + ox * sc, cy + oy * sc, rx * sc, ry * sc, -0.18, 0, tau);
    }
    ctx.fill();
  };
  const cShadow = frenzy ? 'rgba(220,145,112,0.34)' : 'rgba(216,196,214,0.42)';
  const cLit = frenzy ? 'rgba(255,218,180,0.62)' : 'rgba(255,246,240,0.78)';
  drawCumulus(w * 0.62 + cloudDrift * 0.12, h * 0.16, w * 0.145, cShadow);
  drawCumulus(w * 0.61 + cloudDrift * 0.12, h * 0.14, w * 0.145, cLit);
  drawCumulus(w * 0.84 + cloudDrift * 0.08, h * 0.24, w * 0.130, cShadow);
  drawCumulus(w * 0.83 + cloudDrift * 0.08, h * 0.225, w * 0.125, cLit);
  ctx.restore();

  // 3. Soft Atmospheric Blue-Violet Distant Alpine Mountain Peak!
  const peakX = w * 0.56, peakY = h * 0.22;
  const mtGrad = ctx.createLinearGradient(peakX, peakY, peakX, h * 0.60);
  mtGrad.addColorStop(0, frenzy ? 'rgba(138,76,82,0.72)' : 'rgba(124,158,214,0.78)');
  mtGrad.addColorStop(1, frenzy ? 'rgba(182,126,112,0.35)' : 'rgba(174,204,236,0.48)');
  ctx.fillStyle = mtGrad;
  ctx.beginPath();
  ctx.moveTo(w * 0.30, h * 0.62);
  ctx.lineTo(w * 0.46, h * 0.36);
  ctx.lineTo(peakX, peakY);
  ctx.lineTo(w * 0.72, h * 0.41);
  ctx.lineTo(w * 0.88, h * 0.62);
  ctx.closePath();
  ctx.fill();
  // Sunlit right mountain slope highlight
  ctx.fillStyle = frenzy ? 'rgba(255,204,160,0.22)' : 'rgba(220,236,255,0.28)';
  ctx.beginPath();
  ctx.moveTo(peakX, peakY);
  ctx.lineTo(w * 0.72, h * 0.41);
  ctx.lineTo(w * 0.60, h * 0.58);
  ctx.closePath();
  ctx.fill();

  // 4. Hazy Distant Atmospheric Treeline & Soft Conifers along the Horizon
  const farHill = ctx.createLinearGradient(0, h * 0.47, 0, h * 0.66);
  farHill.addColorStop(0, frenzy ? '#6c7c3d' : '#6ea88b');
  farHill.addColorStop(1, frenzy ? '#3d5427' : '#4a8e58');
  ctx.fillStyle = farHill;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.58);
  ctx.quadraticCurveTo(w * 0.28, h * 0.49, w * 0.55, h * 0.53);
  ctx.quadraticCurveTo(w * 0.78, h * 0.56, w, h * 0.49);
  ctx.lineTo(w, h * 0.70);
  ctx.lineTo(0, h * 0.70);
  ctx.closePath();
  ctx.fill();

  // Layered soft hazy distant conifer & woodland silhouettes
  ctx.fillStyle = frenzy ? 'rgba(66,78,42,0.52)' : 'rgba(78,130,104,0.56)';
  for (const [px, phf] of [[0.58, 0.068], [0.60, 0.052], [0.62, 0.078], [0.71, 0.060], [0.76, 0.072], [0.79, 0.056], [0.92, 0.082], [0.96, 0.068]]) {
    const py = h * 0.54;
    const ph = h * phf;
    const pw2 = w * 0.015;
    for (let tier = 0; tier < 3; tier++) {
      const ty = py - ph * (0.28 + tier * 0.28);
      const tw = pw2 * (1.15 - tier * 0.28);
      ctx.beginPath();
      ctx.moveTo(w * px, ty - ph * 0.34);
      ctx.quadraticCurveTo(w * px - tw * 0.55, ty, w * px - tw, ty + ph * 0.14);
      ctx.lineTo(w * px + tw, ty + ph * 0.14);
      ctx.quadraticCurveTo(w * px + tw * 0.55, ty, w * px, ty - ph * 0.34);
      ctx.fill();
    }
  }

  // 5. Lush Sunlit Rolling Green Meadow (Rich golden-lime sunlit grass → deep emerald foreground)
  const meadowGrad = ctx.createLinearGradient(0, h * 0.53, 0, h);
  meadowGrad.addColorStop(0, frenzy ? '#8a9c36' : '#7ad238');
  meadowGrad.addColorStop(0.35, frenzy ? '#637a26' : '#52b82a');
  meadowGrad.addColorStop(0.75, frenzy ? '#3e541c' : '#2f8a24');
  meadowGrad.addColorStop(1, '#1a551c');
  ctx.fillStyle = meadowGrad;
  ctx.beginPath();
  ctx.moveTo(0, ridgeYAt(0) * h);
  for (let i = 1; i <= 36; i++) {
    const x = i / 36;
    ctx.lineTo(x * w, ridgeYAt(x) * h);
  }
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Warm sunlit golden meadow patches across the right slope (matching IMG_6679.png light!)
  const sunPatch = ctx.createRadialGradient(w * 0.76, h * 0.66, w * 0.02, w * 0.76, h * 0.66, w * 0.34);
  sunPatch.addColorStop(0, 'rgba(182, 236, 54, 0.42)');
  sunPatch.addColorStop(0.6, 'rgba(130, 212, 42, 0.16)');
  sunPatch.addColorStop(1, 'rgba(130, 212, 42, 0)');
  ctx.fillStyle = sunPatch;
  ctx.fillRect(0, h * 0.50, w, h * 0.50);

  // 6. Winding Sunlit Warm Dirt Footpath receding from bottom-center over the hill!
  const pathGrad = ctx.createLinearGradient(0, h * 0.56, 0, h);
  pathGrad.addColorStop(0, '#c89a6c');
  pathGrad.addColorStop(0.45, '#9d795a');
  pathGrad.addColorStop(1, '#685143');
  ctx.fillStyle = pathGrad;
  ctx.beginPath();
  ctx.moveTo(w * 0.515, ridgeYAt(0.52) * h);
  ctx.bezierCurveTo(w * 0.53, h * 0.67, w * 0.57, h * 0.76, w * 0.61, h);
  ctx.lineTo(w * 0.39, h);
  ctx.bezierCurveTo(w * 0.43, h * 0.78, w * 0.46, h * 0.67, w * 0.495, ridgeYAt(0.50) * h);
  ctx.closePath();
  ctx.fill();

  // Subtle branching sunlit dirt track heading right across the meadow
  ctx.fillStyle = 'rgba(196, 152, 106, 0.55)';
  ctx.beginPath();
  ctx.moveTo(w * 0.56, h * 0.72);
  ctx.quadraticCurveTo(w * 0.74, h * 0.73, w * 0.98, h * 0.78);
  ctx.lineTo(w * 0.98, h * 0.81);
  ctx.quadraticCurveTo(w * 0.73, h * 0.77, w * 0.55, h * 0.77);
  ctx.closePath();
  ctx.fill();

  // 7. Left Foreground Sunlit Timber-Framed Cottage & Red-Brick Chimney (signature IMG_6679.png framing!)
  const cotW = w * 0.255;
  ctx.save();
  // Warm plaster cottage wall
  const wallGrad = ctx.createLinearGradient(0, 0, cotW, 0);
  wallGrad.addColorStop(0, '#c7b8c4');
  wallGrad.addColorStop(0.75, '#ddd4dc');
  wallGrad.addColorStop(1, '#9f94a6');
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, cotW * 0.78, h * 0.58);
  // Dark timber framing beams
  ctx.fillStyle = '#4e3c3c';
  ctx.fillRect(0, h * 0.14, cotW * 0.78, h * 0.022);
  ctx.fillRect(0, h * 0.40, cotW * 0.78, h * 0.020);
  ctx.fillRect(cotW * 0.36, 0, cotW * 0.045, h * 0.58);
  // Mullioned cottage window
  ctx.fillStyle = '#332d3d';
  ctx.fillRect(cotW * 0.08, h * 0.18, cotW * 0.24, h * 0.20);
  ctx.fillStyle = '#5c6684';
  ctx.fillRect(cotW * 0.10, h * 0.195, cotW * 0.09, h * 0.08);
  ctx.fillRect(cotW * 0.21, h * 0.195, cotW * 0.09, h * 0.08);
  ctx.fillRect(cotW * 0.10, h * 0.29, cotW * 0.09, h * 0.075);
  ctx.fillRect(cotW * 0.21, h * 0.29, cotW * 0.09, h * 0.075);
  // Textured weathered red-brick chimney rising up along the right edge of the cottage!
  const chX = cotW * 0.68, chW = cotW * 0.32;
  const brickGrad = ctx.createLinearGradient(chX, 0, chX + chW, 0);
  brickGrad.addColorStop(0, '#8d4337');
  brickGrad.addColorStop(0.55, '#b25846');
  brickGrad.addColorStop(1, '#683028');
  ctx.fillStyle = brickGrad;
  ctx.fillRect(chX, 0, chW, h * 0.58);
  // Subtle brick mortar lines
  ctx.strokeStyle = 'rgba(225, 198, 178, 0.28)';
  ctx.lineWidth = 1;
  const rowH = Math.max(8, h * 0.024);
  for (let row = 0, y = 4; y < h * 0.58; y += rowH, row++) {
    ctx.beginPath();
    ctx.moveTo(chX, y);
    ctx.lineTo(chX + chW, y);
    ctx.stroke();
    const off = (row % 2) * (chW * 0.34);
    for (let bx = chX + off + chW * 0.28; bx < chX + chW - 2; bx += chW * 0.52) {
      ctx.beginPath();
      ctx.moveTo(bx, y);
      ctx.lineTo(bx, Math.min(h * 0.58, y + rowH));
      ctx.stroke();
    }
  }
  ctx.restore();

  // 8. Scorch craters on meadow
  for (const m of g.groundMarks) {
    const alpha = clamp(m.life / 4, 0, 0.72);
    const rx = m.r * w, ry = m.r * h * 0.42;
    const grad = ctx.createRadialGradient(m.x * w, m.y * h, 2, m.x * w, m.y * h, rx);
    grad.addColorStop(0, `rgba(22, 16, 12, ${alpha.toFixed(2)})`);
    grad.addColorStop(0.65, `rgba(54, 34, 20, ${(alpha * 0.52).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(30,20,10,0)');
    ctx.save();
    ctx.translate(m.x * w, m.y * h);
    ctx.scale(1, ry / Math.max(1, rx));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, tau);
    ctx.fill();
    ctx.restore();
  }

  // 9. Sunlit Dust Motes
  ctx.fillStyle = '#fff1a8';
  for (const mt of g.motes) {
    const mx = ((mt.x + g.elapsed * mt.speed) % 1) * w;
    const my = (mt.y + Math.sin(g.elapsed * 1.4 + mt.phase) * 0.02) * h;
    ctx.globalAlpha = 0.38 + 0.38 * Math.sin(g.elapsed * 2.4 + mt.phase);
    ctx.beginPath();
    ctx.arc(mx, my, mt.r, 0, tau);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawFellowWizard(ctx, pw, ph, elapsed, burning) {
  // Iconic purple wizard standing on the dirt path holding a cyan-tipped crooked staff (IMG_6679.png!)
  const bob = Math.sin(elapsed * 2.4) * 1.8;
  // Soft ground shadow
  ctx.fillStyle = 'rgba(20, 32, 18, 0.35)';
  ctx.beginPath();
  ctx.ellipse(0, ph * 0.46, pw * 0.58, ph * 0.09, 0, 0, tau);
  ctx.fill();

  // Diagonal crooked wooden staff held in right hand with glowing cyan orb!
  ctx.save();
  ctx.strokeStyle = '#5a3a22';
  ctx.lineWidth = Math.max(2.5, pw * 0.11);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-pw * 0.85, -ph * 0.12 + bob);
  ctx.lineTo(pw * 0.48, -ph * 0.58 + bob);
  ctx.stroke();
  const orbX = pw * 0.52, orbY = -ph * 0.60 + bob;
  const og = ctx.createRadialGradient(orbX, orbY, 1, orbX, orbY, pw * 0.38);
  og.addColorStop(0, '#ffffff');
  og.addColorStop(0.45, '#5ef2ff');
  og.addColorStop(1, 'rgba(60, 220, 255, 0)');
  ctx.fillStyle = og;
  ctx.beginPath();
  ctx.arc(orbX, orbY, pw * 0.38, 0, tau);
  ctx.fill();
  ctx.restore();

  // Legs
  ctx.strokeStyle = burning ? '#ff6a24' : '#3d3072';
  ctx.lineWidth = Math.max(3, pw * 0.18);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-pw * 0.12, ph * 0.10 + bob);
  ctx.lineTo(-pw * 0.18, ph * 0.44);
  ctx.moveTo(pw * 0.12, ph * 0.10 + bob);
  ctx.lineTo(pw * 0.20, ph * 0.44);
  ctx.stroke();

  // Purple wizard robe/tunic torso
  ctx.fillStyle = burning ? '#c4461d' : '#58489c';
  ctx.beginPath();
  ctx.moveTo(-pw * 0.26, -ph * 0.18 + bob);
  ctx.lineTo(pw * 0.26, -ph * 0.18 + bob);
  ctx.lineTo(pw * 0.34, ph * 0.20 + bob);
  ctx.lineTo(-pw * 0.34, ph * 0.20 + bob);
  ctx.closePath();
  ctx.fill();

  // Raised arm gripping staff
  ctx.strokeStyle = '#7360bd';
  ctx.lineWidth = Math.max(3, pw * 0.16);
  ctx.beginPath();
  ctx.moveTo(-pw * 0.20, -ph * 0.12 + bob);
  ctx.lineTo(-pw * 0.42, -ph * 0.28 + bob);
  ctx.moveTo(pw * 0.18, -ph * 0.12 + bob);
  ctx.lineTo(pw * 0.26, -ph * 0.36 + bob);
  ctx.stroke();

  // Wizard head + pointed ears / hood
  ctx.fillStyle = '#7a68c4';
  ctx.beginPath();
  ctx.arc(0, -ph * 0.30 + bob, pw * 0.22, 0, tau);
  ctx.fill();
  ctx.fillStyle = '#473882';
  ctx.beginPath();
  ctx.moveTo(-pw * 0.28, -ph * 0.34 + bob);
  ctx.lineTo(0, -ph * 0.56 + bob);
  ctx.lineTo(pw * 0.28, -ph * 0.34 + bob);
  ctx.closePath();
  ctx.fill();
}

function drawPiecesAndMeadowForeground(ctx, w, h, g) {
  // 1. Destructible painterly trees, stones, and fellow purple wizard
  for (const p of g.pieces) {
    ctx.save();
    const px = p.x * w, py = p.y * h;
    const pw = p.w * w, ph = p.h * h;
    ctx.translate(px, py);
    ctx.rotate(p.angle);

    if (p.kind === 'wizard') {
      drawFellowWizard(ctx, pw, ph, g.elapsed, p.burnTimer > 0);
      ctx.restore();
      continue;
    }

    if (p.kind === 'trunk') {
      const tg = ctx.createLinearGradient(-pw * 0.5, 0, pw * 0.5, 0);
      tg.addColorStop(0, p.shadow);
      tg.addColorStop(0.55, p.burnTimer > 0 ? '#3d2219' : p.color);
      tg.addColorStop(1, p.highlight);
      ctx.fillStyle = tg;
      ctx.beginPath();
      ctx.moveTo(-pw * 0.62, ph * 0.5);
      ctx.quadraticCurveTo(-pw * 0.30, 0, -pw * 0.38, -ph * 0.5);
      ctx.lineTo(pw * 0.38, -ph * 0.5);
      ctx.quadraticCurveTo(pw * 0.34, 0, pw * 0.66, ph * 0.5);
      ctx.closePath();
      ctx.fill();
    } else if (p.kind === 'leaf') {
      const sway = p.state === 'intact' ? Math.sin(g.elapsed * 2.0 + p.id) * 2.4 : 0;
      const rx = pw * 0.5, ry = ph * 0.5;
      // Organic ruffled painterly leaf cluster (shadow under-puffs -> mid puffs -> sunlit crown dapple!)
      const leafPuffs = [
        [-0.52,  0.18, 0.42, 0.36, 0], [ 0.50,  0.20, 0.40, 0.35, 0], [ 0.02,  0.28, 0.48, 0.36, 0],
        [-0.64, -0.06, 0.36, 0.34, 1], [ 0.62, -0.04, 0.36, 0.34, 1], [-0.26,  0.04, 0.48, 0.44, 1],
        [ 0.28,  0.02, 0.46, 0.42, 1], [ 0.00, -0.18, 0.50, 0.44, 1],
        [-0.36, -0.34, 0.38, 0.32, 2], [ 0.14, -0.40, 0.40, 0.32, 2], [ 0.46, -0.26, 0.32, 0.28, 2]
      ];
      const tiers = p.burnTimer > 0
        ? ['#2d1812', '#6e381e', '#ff8e2b']
        : [p.shadow, p.color, p.highlight];
      for (let tier = 0; tier < 3; tier++) {
        ctx.fillStyle = tiers[tier];
        ctx.beginPath();
        for (const [ox, oy, prx, pry, t] of leafPuffs) {
          if (t !== tier) continue;
          const cx2 = sway + ox * rx, cy2 = oy * ry;
          const erx = prx * rx, ery = pry * ry;
          ctx.moveTo(cx2 + erx, cy2);
          ctx.ellipse(cx2, cy2, erx, ery, 0, 0, tau);
        }
        ctx.fill();
      }
      // Fine sunlit leaf-tip speckles on top crown
      if (p.burnTimer <= 0) {
        ctx.fillStyle = p.highlight;
        ctx.globalAlpha = 0.68;
        ctx.beginPath();
        for (const [ox, oy, sr] of [[-0.45, -0.38, 0.16], [-0.15, -0.48, 0.18], [0.22, -0.44, 0.17], [0.48, -0.30, 0.14], [-0.08, -0.20, 0.16]]) {
          const cx2 = sway + ox * rx, cy2 = oy * ry, r2 = sr * rx;
          ctx.moveTo(cx2 + r2, cy2);
          ctx.arc(cx2, cy2, r2, 0, tau);
        }
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    } else {
      ctx.fillStyle = p.burnTimer > 0 ? '#4d3328' : p.color;
      ctx.strokeStyle = p.shadow;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(-pw * 0.5, -ph * 0.5, pw, ph, 3);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 2. Dense Foreground Painted Grass Blades (swaying in the sunlit breeze!)
  const breeze = g.elapsed * 2.3;
  for (let i = 0; i < g.grassBlades.length; i++) {
    const gb = g.grassBlades[i];
    const gx = gb.x * w;
    const gy = gb.y * h;
    const bh = gb.h * h;
    const sway = (Math.sin(breeze + gb.phase) * 0.010 + gb.lean) * w;
    ctx.fillStyle = gb.color;
    ctx.beginPath();
    ctx.moveTo(gx - gb.w * 0.5, gy);
    ctx.quadraticCurveTo(gx + sway * 0.4, gy - bh * 0.55, gx + sway, gy - bh);
    ctx.quadraticCurveTo(gx + sway * 0.4 + gb.w * 0.35, gy - bh * 0.52, gx + gb.w * 0.5, gy);
    ctx.closePath();
    ctx.fill();
  }

  // 3. Vibrant Scarlet-Red Poppies & Wildflowers nestled in the grass!
  for (let i = 0; i < g.flowers.length; i++) {
    const fl = g.flowers[i];
    const sway = Math.sin(breeze + fl.phase) * 2.5;
    const fx = fl.x * w + sway;
    const fy = fl.y * h;
    ctx.fillStyle = fl.state === 'scorched' ? '#3b2b20' : fl.color;
    if (fl.isPoppy && fl.state === 'bloom') {
      // 4-petal painted poppy blossom + dark center!
      const pr = fl.r * 0.62;
      ctx.beginPath();
      ctx.arc(fx - pr * 0.55, fy - pr * 0.25, pr, 0, tau);
      ctx.arc(fx + pr * 0.55, fy - pr * 0.25, pr, 0, tau);
      ctx.arc(fx, fy + pr * 0.45, pr * 0.9, 0, tau);
      ctx.fill();
      ctx.fillStyle = '#2d1210';
      ctx.beginPath();
      ctx.arc(fx, fy, fl.r * 0.32, 0, tau);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(fx, fy, fl.r, 0, tau);
      ctx.fill();
    }
  }
}

function drawBossHyperion(ctx, w, h, unit, g) {
  const b = g.boss;
  if (!b || b.defeated) return;
  const bx = b.x * w, by = b.y * h;
  const s = clamp(unit * 0.16, 56, 118);

  if (b.windup?.type === 'beam') {
    const lx = b.windup.lane === 0 ? 0 : w * 0.5;
    const pulse = 0.20 + 0.16 * Math.sin(g.elapsed * 24);
    ctx.save();
    ctx.fillStyle = `rgba(255, 110, 24, ${pulse.toFixed(3)})`;
    ctx.fillRect(lx, h * 0.14, w * 0.5, h * 0.86);
    ctx.font = `900 ${clamp(unit * 0.038, 14, 22)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff19c';
    ctx.fillText(b.windup.lane === 0 ? '⚠ 移手向右闪避！>>>' : '<<< ⚠ 移手向左闪避！', lx + w * 0.25, h * 0.64);
    ctx.restore();
  }

  if (b.beam) {
    const lx = b.beam.lane === 0 ? 0 : w * 0.5;
    const a = clamp(b.beam.life / b.beam.maxLife, 0, 1);
    ctx.save();
    ctx.fillStyle = `rgba(255, 224, 120, ${(a * 0.72).toFixed(3)})`;
    ctx.fillRect(lx, 0, w * 0.5, h);
    ctx.fillStyle = `rgba(255, 255, 255, ${(a * 0.55).toFixed(3)})`;
    ctx.fillRect(lx + w * 0.12, 0, w * 0.26, h);
    ctx.restore();
  }

  ctx.save();
  const halo = ctx.createRadialGradient(bx, by - s * 0.85, s * 0.15, bx, by - s * 0.85, s * 1.85);
  halo.addColorStop(0, 'rgba(255,244,175,0.92)');
  halo.addColorStop(0.45, 'rgba(255,115,24,0.48)');
  halo.addColorStop(1, 'rgba(255,80,0,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(bx, by - s * 0.85, s * 1.85, 0, tau);
  ctx.fill();

  const bodyColor = b.hitFlash > 0.2 ? '#fff4d4' : '#262028';
  const magmaColor = b.frenzy ? '#ff4d1a' : '#ff9d2e';
  ctx.fillStyle = bodyColor;
  ctx.strokeStyle = magmaColor;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(bx - s * 0.66, by - s * 0.28);
  ctx.lineTo(bx + s * 0.66, by - s * 0.28);
  ctx.lineTo(bx + s * 0.44, by + s * 0.90);
  ctx.lineTo(bx - s * 0.44, by + s * 0.90);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(bx - s * 0.25, by - s * 0.12);
  ctx.lineTo(bx, by + s * 0.14);
  ctx.lineTo(bx + s * 0.28, by - s * 0.08);
  ctx.moveTo(bx, by + s * 0.14);
  ctx.lineTo(bx - s * 0.06, by + s * 0.56);
  ctx.stroke();

  const lift = b.windup ? -s * 0.52 : Math.sin(g.elapsed * 3) * s * 0.08;
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.roundRect(bx + dir * s * 0.84 - s * 0.17, by - s * 0.15 + lift, s * 0.34, s * 0.80, 8);
    ctx.fill();
    ctx.stroke();
  }

  const sunY = by - s * 0.82;
  const sunR = s * 0.39 * (1 + Math.sin(g.elapsed * 10) * 0.05);
  for (let i = 0; i < 12; i++) {
    const a = g.elapsed * (b.frenzy ? 1.8 : 0.8) + (tau * i) / 12;
    ctx.beginPath();
    ctx.moveTo(bx + Math.cos(a) * sunR * 1.12, sunY + Math.sin(a) * sunR * 1.12);
    ctx.lineTo(bx + Math.cos(a) * sunR * 1.50, sunY + Math.sin(a) * sunR * 1.50);
    ctx.stroke();
  }
  ellipse(ctx, bx, sunY, sunR, sunR, '#fff6b8', magmaColor);
  ctx.restore();

  for (const m of b.meteors) {
    const mx = m.x * w, my = m.y * h;
    const mr = clamp(unit * (0.024 + m.t * 0.030), 11, 32);
    const grad = ctx.createRadialGradient(mx, my, 2, mx, my, mr * 2);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.4, '#ffae24');
    grad.addColorStop(1, 'rgba(255,60,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(mx, my, mr * 2, 0, tau);
    ctx.fill();
    ellipse(ctx, mx, my, mr * 0.65, mr * 0.65, '#fff4b3', '#ff5912');
  }
}

function drawSpellEffects(ctx, w, h, unit, g) {
  // Arcane Point Beams
  for (const bm of g.beams) {
    const t = bm.life / bm.maxLife;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.globalAlpha = t * 0.55;
    ctx.strokeStyle = '#ffbf47';
    ctx.lineWidth = Math.max(8, unit * 0.036 * t);
    ctx.beginPath();
    ctx.moveTo(bm.x1 * w, bm.y1 * h);
    ctx.lineTo(bm.x2 * w, bm.y2 * h);
    ctx.stroke();
    ctx.globalAlpha = t;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(3, unit * 0.012 * t);
    ctx.beginPath();
    ctx.moveTo(bm.x1 * w, bm.y1 * h);
    ctx.lineTo(bm.x2 * w, bm.y2 * h);
    ctx.stroke();
    ctx.restore();
  }

  // Singularities (Two Fingers)
  for (const s of g.singularities) {
    const sx = s.x * w, sy = s.y * h;
    const scale = Math.min(1, s.life * 2.5, (s.maxLife - s.life) * 3.5);
    const r = clamp(unit * 0.072, 26, 54) * scale;
    ctx.save();
    const glow = ctx.createRadialGradient(sx, sy, r * 0.3, sx, sy, r * 2.5);
    glow.addColorStop(0, '#10031f');
    glow.addColorStop(0.42, 'rgba(140, 62, 255, 0.78)');
    glow.addColorStop(1, 'rgba(140, 62, 255, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sx, sy, r * 2.5, 0, tau);
    ctx.fill();
    ctx.translate(sx, sy);
    ctx.rotate(g.elapsed * 3.2);
    ctx.strokeStyle = '#e8c4ff';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.85, r * 0.52, 0, 0, tau);
    ctx.stroke();
    ellipse(ctx, 0, 0, r * 0.70, r * 0.70, '#090212', '#d79eff');
    ctx.restore();
  }

  // Fire Vortex Pillars (Fist Low)
  for (const tn of g.tornadoes) {
    const tx = tn.x * w, ty = tn.y * h;
    const height = h * 0.44;
    ctx.save();
    for (let i = 0; i < 14; i++) {
      const f = i / 13;
      const rw = unit * (0.024 + f * 0.11);
      const ry = ty - f * height;
      const rx = tx + Math.sin(g.elapsed * 14 + i * 0.9) * rw * 0.24;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(255, 112, 24, 0.76)' : 'rgba(255, 224, 118, 0.82)';
      ctx.lineWidth = Math.max(2.5, (1 - f * 0.4) * 7);
      ctx.beginPath();
      ctx.ellipse(rx, ry, rw, rw * 0.28, 0, 0, tau);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Flick Fireballs
  for (const fb of g.fireballs) {
    const fx = fb.x * w, fy = fb.y * h;
    const r = clamp(unit * 0.032, 12, 24);
    const grad = ctx.createRadialGradient(fx, fy, 2, fx, fy, r * 2.2);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.35, '#ffbe3d');
    grad.addColorStop(0.75, '#ff4d00bb');
    grad.addColorStop(1, 'rgba(255,60,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(fx, fy, r * 2.2, 0, tau);
    ctx.fill();
  }

  // Fist-Up Lightning Bolts
  for (const b of g.bolts) {
    const t = b.life / b.maxLife;
    const bx = b.x * w, by = b.y * h;
    ctx.save();
    ctx.lineCap = 'round';
    const segs = 10;
    const pts = [[bx + Math.sin(b.x * 40) * w * 0.04, 0]];
    for (let i = 1; i < segs; i++) {
      const f = i / segs;
      pts.push([lerp(pts[0][0], bx, f) + Math.sin(i * 6 + g.elapsed * 32) * 18, by * f]);
    }
    pts.push([bx, by]);
    const strokeBolt = (col, lw, a) => {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.globalAlpha = a * t;
      ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    };
    strokeBolt('#38d4ff', 22, 0.42);
    strokeBolt('#a6f7ff', 10, 0.86);
    strokeBolt('#ffffff', 4, 1);
    ctx.restore();
  }

  // Slash impact lines
  for (const sl of g.slashes) {
    const t = sl.life / sl.maxLife;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.globalAlpha = t;
    ctx.strokeStyle = '#ffd268';
    ctx.lineWidth = Math.max(3, unit * 0.022 * t);
    ctx.beginPath();
    ctx.moveTo(sl.x1 * w, sl.y1 * h);
    ctx.lineTo(sl.x2 * w, sl.y2 * h);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1.5, unit * 0.008 * t);
    ctx.stroke();
    ctx.restore();
  }

  // Growth / Reset Waves
  for (const gw of g.growthWaves) {
    const t = 1 - gw.life / gw.maxLife;
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.85;
    ctx.strokeStyle = '#8eff9c';
    ctx.lineWidth = Math.max(3, (1 - t) * 14);
    ctx.beginPath();
    ctx.arc(gw.x * w, gw.y * h, unit * (0.06 + t * 0.65), 0, tau);
    ctx.stroke();
    ctx.restore();
  }

  // Explosions
  for (const ex of g.explosions) {
    const t = 1 - ex.life / ex.maxLife;
    const rad = unit * (0.05 + t * (ex.big ? 0.34 : 0.22));
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, (1 - t) * 11);
    ctx.beginPath();
    ctx.arc(ex.x * w, ex.y * h, rad, 0, tau);
    ctx.stroke();
    ctx.strokeStyle = ex.color;
    ctx.lineWidth = Math.max(2, (1 - t) * 18);
    ctx.globalAlpha = (1 - t) * 0.52;
    ctx.beginPath();
    ctx.arc(ex.x * w, ex.y * h, rad * 1.15, 0, tau);
    ctx.stroke();
    ctx.restore();
  }

  // Particles (single globalAlpha cleanup, no per-particle save/restore!)
  for (let i = 0; i < g.particles.length; i++) {
    const pt = g.particles[i];
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x * w, pt.y * h, pt.size, 0, tau);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// =====================================================================
// FIRST-PERSON 3D-SHADED PURPLE WIZARD HAND (1:1 live 21-landmark mirror + palm flip!)
// =====================================================================
function drawPurpleWizardHand(ctx, w, h, unit, g, cameraEl) {
  const s = clamp(unit * 0.23, 88, 165);
  const cx = g.handVisual.x * w;
  const cy = g.handVisual.y * h + Math.sin(g.elapsed * 2.2) * 2.5;

  // Use real 21 MediaPipe hand landmarks in camera mode, or synthetic 21 landmarks in demo mode!
  const active = SMALL_MAGIC_SPELLS[g.activeSpell] || SMALL_MAGIC_SPELLS[0];
  const srcLm = (g.handVisual.hasLive && g.handVisual.landmarks?.length === 21)
    ? g.handVisual.landmarks
    : buildDemoSkeleton(active.id, g.aim, g.elapsed);
  const palmFacing = g.handVisual.hasLive ? Boolean(g.handVisual.palmFacing) : true;

  // Use true camera sensor aspect ratio (not wide viewport w/h!) so the hand is never stretched wide
  const aspect = (g.handVisual.hasLive && cameraEl?.videoWidth && cameraEl?.videoHeight)
    ? (cameraEl.videoWidth / cameraEl.videoHeight)
    : (4 / 3);
  const rawW = srcLm[0], rawM = srcLm[9];
  const rawPalmLen = Math.max(0.04, Math.hypot((rawM.x - rawW.x) * aspect, rawM.y - rawW.y));
  const scalePx = (s * 0.62) / rawPalmLen;

  // Map all 21 landmarks into canvas pixel coordinates anchored cleanly at the wrist (cx, cy)!
  const pts = new Array(21);
  for (let i = 0; i < 21; i++) {
    pts[i] = {
      x: cx + (srcLm[i].x - rawW.x) * aspect * scalePx,
      y: cy + (srcLm[i].y - rawW.y) * scalePx
    };
  }

  // Real palm center & wrist-to-knuckle direction vector (rotates forearm 1:1 with your wrist!)
  const palmCx = (pts[0].x + pts[5].x + pts[9].x + pts[13].x + pts[17].x) / 5;
  const palmCy = (pts[0].y + pts[5].y + pts[9].y + pts[13].y + pts[17].y) / 5;
  const palmDx = pts[9].x - pts[0].x;
  const palmDy = pts[9].y - pts[0].y;
  const palmLen = Math.max(12, Math.hypot(palmDx, palmDy));
  const ux = palmDx / palmLen, uy = palmDy / palmLen; // Wrist -> Middle MCP unit vector
  const px = -uy, py = ux;                             // Perpendicular across wrist

  ctx.save();

  // Elemental glow behind the hand when casting!
  if (g.handGlow > 0.05) {
    const aura = ctx.createRadialGradient(palmCx, palmCy, s * 0.08, palmCx, palmCy, s * 1.15);
    aura.addColorStop(0, g.handGlowColor + 'aa');
    aura.addColorStop(1, g.handGlowColor + '00');
    ctx.fillStyle = aura;
    ctx.globalAlpha = g.handGlow * 0.75;
    ctx.beginPath();
    ctx.arc(palmCx, palmCy, s * 1.15, 0, tau);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Cream linen-wrapped forearm extending naturally opposite the real wrist->middle axis!
  const armLen = s * 0.78;
  const wHalf = s * 0.20;
  const bHalf = s * 0.25;
  const wx = pts[0].x - ux * (s * 0.04);
  const wy = pts[0].y - uy * (s * 0.04);
  const ex = wx - ux * armLen;
  const ey = wy - uy * armLen;
  const armGrad = ctx.createLinearGradient(wx - px * wHalf, wy - py * wHalf, wx + px * wHalf, wy + py * wHalf);
  armGrad.addColorStop(0, '#968162');
  armGrad.addColorStop(0.45, '#e8d7b7');
  armGrad.addColorStop(1, '#b89f79');
  ctx.fillStyle = armGrad;
  ctx.beginPath();
  ctx.moveTo(wx - px * wHalf, wy - py * wHalf);
  ctx.lineTo(wx + px * wHalf, wy + py * wHalf);
  ctx.lineTo(ex + px * bHalf, ey + py * bHalf);
  ctx.lineTo(ex - px * bHalf, ey - py * bHalf);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(112, 92, 66, 0.55)';
  ctx.lineWidth = Math.max(2, s * 0.022);
  for (let b = 0; b < 4; b++) {
    const f = 0.12 + b * 0.20;
    const rx = lerp(wx, ex, f), ry = lerp(wy, ey, f);
    const hw = lerp(wHalf, bHalf, f);
    ctx.beginPath();
    ctx.moveTo(rx - px * hw, ry - py * hw);
    ctx.quadraticCurveTo(rx - ux * s * 0.04, ry - uy * s * 0.04, rx + px * hw, ry + py * hw);
    ctx.stroke();
  }

  // 5 finger bone chains with realistic tapered phalanx widths
  const fingerChains = [
    {ids: [0, 1, 2, 3, 4], w: [0.19, 0.175, 0.155, 0.135]},   // Thumb
    {ids: [5, 6, 7, 8],    w: [0.145, 0.132, 0.115]},         // Index
    {ids: [9, 10, 11, 12], w: [0.150, 0.136, 0.118]},         // Middle
    {ids: [13, 14, 15, 16],w: [0.140, 0.126, 0.110]},         // Ring
    {ids: [17, 18, 19, 20],w: [0.122, 0.110, 0.095]}          // Pinky
  ];

  // Organic rounded palm polygon following real wrist -> thumb base -> knuckles -> pinky base!
  const tracePalm = () => {
    const p0 = pts[0], p1 = pts[1], p2 = pts[2], p5 = pts[5], p9 = pts[9], p13 = pts[13], p17 = pts[17];
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
    ctx.lineTo(p5.x, p5.y);
    ctx.lineTo(p9.x, p9.y);
    ctx.lineTo(p13.x, p13.y);
    ctx.lineTo(p17.x, p17.y);
    ctx.quadraticCurveTo(lerp(p17.x, p0.x, 0.55), lerp(p17.y, p0.y, 0.55), p0.x, p0.y);
    ctx.closePath();
  };

  const strokeAllFingers = (style, extraW) => {
    ctx.strokeStyle = style;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const chain of fingerChains) {
      for (let k = 0; k < chain.ids.length - 1; k++) {
        const a = pts[chain.ids[k]], b = pts[chain.ids[k + 1]];
        ctx.lineWidth = s * chain.w[k] + extraW;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  };

  // Pass 1: Unified soft rim-shadow silhouette behind palm + all 5 articulated fingers
  const rimCol = palmFacing ? '#3c2f70' : '#2e235c';
  ctx.fillStyle = rimCol;
  ctx.strokeStyle = rimCol;
  ctx.lineWidth = s * 0.14;
  ctx.lineJoin = 'round';
  tracePalm();
  ctx.fill();
  ctx.stroke();
  strokeAllFingers(rimCol, 4.5);

  // Pass 2: Seamless 3D purple flesh (distinct tone for Palm Front vs Back of Hand!)
  const handGrad = ctx.createRadialGradient(
    palmCx - ux * s * 0.08, palmCy - uy * s * 0.08, s * 0.08,
    palmCx, palmCy, s * 0.95
  );
  if (palmFacing) {
    // Warm sunlit lavender-purple inner palm!
    handGrad.addColorStop(0, '#9a8be2');
    handGrad.addColorStop(0.55, '#6e5eb5');
    handGrad.addColorStop(1, '#4c3e87');
  } else {
    // Richer dorsal violet-indigo back of hand!
    handGrad.addColorStop(0, '#7c6dc8');
    handGrad.addColorStop(0.55, '#58489c');
    handGrad.addColorStop(1, '#392c6e');
  }

  ctx.fillStyle = handGrad;
  ctx.strokeStyle = handGrad;
  ctx.lineWidth = s * 0.11;
  tracePalm();
  ctx.fill();
  ctx.stroke();
  strokeAllFingers(handGrad, 0);

  // Pass 3: Front-Palm vs Back-of-Hand Anatomical Details so flipping your palm is INSTANTLY obvious!
  if (palmFacing) {
    // Inner palm creases / lifelines + soft thumb-pad highlight!
    ctx.strokeStyle = 'rgba(48, 34, 92, 0.36)';
    ctx.lineWidth = Math.max(1.6, s * 0.016);
    ctx.lineCap = 'round';
    // Heart / head crease across upper palm
    ctx.beginPath();
    ctx.moveTo(lerp(pts[17].x, pts[0].x, 0.22), lerp(pts[17].y, pts[0].y, 0.22));
    ctx.quadraticCurveTo(palmCx, palmCy - uy * s * 0.04, lerp(pts[5].x, pts[2].x, 0.42), lerp(pts[5].y, pts[2].y, 0.42));
    ctx.stroke();
    // Life crease curving around thumb base
    ctx.beginPath();
    ctx.moveTo(lerp(pts[5].x, pts[2].x, 0.35), lerp(pts[5].y, pts[2].y, 0.35));
    ctx.quadraticCurveTo(lerp(palmCx, pts[2].x, 0.42), lerp(palmCy, pts[0].y, 0.38), lerp(pts[0].x, pts[1].x, 0.35), lerp(pts[0].y, pts[1].y, 0.35));
    ctx.stroke();
    // Soft lavender-pink fleshy thumb pad
    ctx.fillStyle = 'rgba(202, 186, 255, 0.24)';
    ctx.beginPath();
    ctx.arc(lerp(pts[1].x, pts[2].x, 0.45), lerp(pts[1].y, pts[2].y, 0.45), s * 0.13, 0, tau);
    ctx.fill();
    // Soft fingertip pad highlights
    ctx.fillStyle = 'rgba(216, 204, 255, 0.26)';
    for (const tipIdx of [4, 8, 12, 16, 20]) {
      ctx.beginPath();
      ctx.arc(pts[tipIdx].x, pts[tipIdx].y, s * 0.036, 0, tau);
      ctx.fill();
    }
  } else {
    // BACK OF HAND: visible dorsal tendons, 4 sculpted knuckle domes, and lavender-pearl fingernails!
    ctx.strokeStyle = 'rgba(182, 170, 240, 0.26)';
    ctx.lineWidth = Math.max(1.8, s * 0.018);
    ctx.lineCap = 'round';
    for (const kIdx of [5, 9, 13, 17]) {
      ctx.beginPath();
      ctx.moveTo(lerp(pts[0].x, pts[kIdx].x, 0.26), lerp(pts[0].y, pts[kIdx].y, 0.26));
      ctx.lineTo(lerp(pts[0].x, pts[kIdx].x, 0.88), lerp(pts[0].y, pts[kIdx].y, 0.88));
      ctx.stroke();
      // Rounded dorsal knuckle dome highlight
      ctx.fillStyle = 'rgba(192, 180, 248, 0.34)';
      ctx.beginPath();
      ctx.arc(pts[kIdx].x, pts[kIdx].y, s * 0.052, 0, tau);
      ctx.fill();
    }
    // Crisp lavender-pearl fingernails at each fingertip (visible when back of hand faces camera!)
    const nailPairs = [[3, 4, 0.046], [7, 8, 0.038], [11, 12, 0.040], [15, 16, 0.036], [19, 20, 0.030]];
    for (const [dipIdx, tipIdx, nr] of nailPairs) {
      const a = pts[dipIdx], b = pts[tipIdx];
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      ctx.save();
      ctx.translate(lerp(a.x, b.x, 0.82), lerp(a.y, b.y, 0.82));
      ctx.rotate(ang);
      ctx.fillStyle = 'rgba(222, 214, 255, 0.68)';
      ctx.strokeStyle = 'rgba(64, 48, 120, 0.45)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(0, 0, s * nr * 1.15, s * nr * 0.72, 0, 0, tau);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();

  // Crisp White Aiming Crosshair Dot right on the meadow path (matches IMG_6679.png!)
  const rx = g.aim.x * w, ry = g.aim.y * h;
  ctx.save();
  ctx.fillStyle = 'rgba(25, 20, 35, 0.45)';
  ctx.beginPath();
  ctx.arc(rx, ry, 5.2, 0, tau);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(rx, ry, 3.6, 0, tau);
  ctx.fill();
  if (g.dragStart && g.dragCurr) {
    ctx.strokeStyle = '#ffe994';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(g.dragStart.x * w, g.dragStart.y * h);
    ctx.lineTo(g.dragCurr.x * w, g.dragCurr.y * h);
    ctx.stroke();
  }
  ctx.restore();
}

// =====================================================================
// ORNATE GOLDEN SPELL MEDALLIONS (exact IMG_6679.png top-left art!)
// =====================================================================
function drawSpellMedallionIcon(ctx, id, cx, cy, r, elapsed) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.86, 0, tau);
  ctx.clip();

  if (id === 'point') {
    const bg = ctx.createRadialGradient(cx, cy, 1, cx, cy, r);
    bg.addColorStop(0, '#4a3572');
    bg.addColorStop(1, '#191432');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    // Diagonal golden-white laser ray
    ctx.strokeStyle = '#ffbe48';
    ctx.lineWidth = r * 0.22;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.58, cy + r * 0.48);
    ctx.lineTo(cx + r * 0.56, cy - r * 0.48);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = r * 0.09;
    ctx.stroke();
  } else if (id === 'fist_up') {
    const bg = ctx.createRadialGradient(cx, cy, 1, cx, cy, r);
    bg.addColorStop(0, '#1e4a8c');
    bg.addColorStop(1, '#0c162c');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    // Forked cyan-white lightning bolt
    ctx.strokeStyle = '#5ee8ff';
    ctx.lineWidth = r * 0.16;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.12, cy - r * 0.72);
    ctx.lineTo(cx - r * 0.20, cy - r * 0.04);
    ctx.lineTo(cx + r * 0.14, cy + r * 0.04);
    ctx.lineTo(cx - r * 0.14, cy + r * 0.72);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = r * 0.07;
    ctx.stroke();
  } else if (id === 'fist_low') {
    const bg = ctx.createRadialGradient(cx, cy, 1, cx, cy, r);
    bg.addColorStop(0, '#8f2c12');
    bg.addColorStop(1, '#2a0c08');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    // Blazing fire vortex pillar + rings
    ctx.fillStyle = '#ffdf78';
    ctx.fillRect(cx - r * 0.10, cy - r * 0.65, r * 0.20, r * 1.30);
    ctx.strokeStyle = '#ff9828';
    ctx.lineWidth = Math.max(1.5, r * 0.08);
    for (const dy of [-0.36, 0, 0.36]) {
      ctx.beginPath();
      ctx.ellipse(cx, cy + dy * r, r * 0.48, r * 0.14, 0, 0, tau);
      ctx.stroke();
    }
  } else if (id === 'open_hand_up') {
    const bg = ctx.createRadialGradient(cx, cy, 1, cx, cy, r);
    bg.addColorStop(0, '#a34e14');
    bg.addColorStop(1, '#341508');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    // Radiant golden 12-ray sun emblem!
    ctx.strokeStyle = '#ffcf48';
    ctx.lineWidth = Math.max(1.5, r * 0.09);
    for (let k = 0; k < 12; k++) {
      const a = (tau * k) / 12 + elapsed * 0.3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r * 0.34, cy + Math.sin(a) * r * 0.34);
      ctx.lineTo(cx + Math.cos(a) * r * 0.74, cy + Math.sin(a) * r * 0.74);
      ctx.stroke();
    }
    ctx.fillStyle = '#fff098';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.30, 0, tau);
    ctx.fill();
  } else if (id === 'flick') {
    const bg = ctx.createRadialGradient(cx, cy, 1, cx, cy, r);
    bg.addColorStop(0, '#6e1612');
    bg.addColorStop(1, '#1f0808');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    // Twin blazing crimson-gold fireballs!
    for (const [ox, oy, sr] of [[-0.24, 0.14, 0.26], [0.22, -0.22, 0.20]]) {
      const fg = ctx.createRadialGradient(cx + ox * r, cy + oy * r, 1, cx + ox * r, cy + oy * r, sr * r * 1.9);
      fg.addColorStop(0, '#fff7ba');
      fg.addColorStop(0.45, '#ff7722');
      fg.addColorStop(1, 'rgba(255,40,0,0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(cx + ox * r, cy + oy * r, sr * r * 1.9, 0, tau);
      ctx.fill();
    }
  } else {
    // TWO FINGERS: Mystic twin violet-gold crescent eyes / singularity swirl!
    const bg = ctx.createRadialGradient(cx, cy, 1, cx, cy, r);
    bg.addColorStop(0, '#4f226e');
    bg.addColorStop(1, '#1a0b2e');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.strokeStyle = '#ffbe70';
    ctx.lineWidth = Math.max(1.5, r * 0.09);
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + dir * r * 0.30, cy, r * 0.26, r * 0.16, dir * 0.35, 0, tau);
      ctx.stroke();
      ctx.fillStyle = '#e5b8ff';
      ctx.beginPath();
      ctx.arc(cx + dir * r * 0.30, cy, r * 0.08, 0, tau);
      ctx.fill();
    }
  }
  ctx.restore();
}

// =====================================================================
// BOTTOM-LEFT ROUNDED CAMERA PiP + GLOWING 21-LANDMARK 5-FINGER SKELETON
// =====================================================================
function buildDemoSkeleton(poseKey, aim, elapsed) {
  const curls = DEMO_POSES[poseKey] || DEMO_POSES.open_hand_up;
  const cx = clamp(0.42 + (aim.x - 0.5) * 0.25, 0.28, 0.72);
  const wy = poseKey === 'fist_low' ? 0.90 : 0.84;
  const sc = 0.26;
  const lm = new Array(21);
  lm[0] = {x: cx, y: wy};

  const makeChain = (baseIdx, bx, by, ang, len, curl) => {
    const s1 = len * 0.42 * lerp(1, 0.42, curl);
    const s2 = len * 0.31 * lerp(1, 0.34, curl);
    const s3 = len * 0.27 * lerp(1, 0.32, curl);
    const a1 = ang;
    const a2 = lerp(ang, Math.PI * 0.52, curl * 0.85);
    const a3 = lerp(ang, Math.PI * 0.58, curl);
    lm[baseIdx]     = {x: bx, y: by};
    lm[baseIdx + 1] = {x: bx + Math.cos(a1) * s1, y: by + Math.sin(a1) * s1};
    lm[baseIdx + 2] = {x: lm[baseIdx + 1].x + Math.cos(a2) * s2, y: lm[baseIdx + 1].y + Math.sin(a2) * s2};
    lm[baseIdx + 3] = {x: lm[baseIdx + 2].x + Math.cos(a3) * s3, y: lm[baseIdx + 2].y + Math.sin(a3) * s3};
  };

  const wave = Math.sin(elapsed * 2.2) * 0.03;
  // Thumb (1..4)
  makeChain(1, cx - sc * 0.34, wy - sc * 0.28, -Math.PI * 0.74 + curls[0] * 0.35 + wave, sc * 1.05, curls[0]);
  // Index (5..8)
  makeChain(5, cx - sc * 0.32, wy - sc * 0.92, -Math.PI * 0.56 + wave, sc * 1.32, curls[1]);
  // Middle (9..12)
  makeChain(9, cx - sc * 0.06, wy - sc * 0.98, -Math.PI * 0.50 + wave, sc * 1.44, curls[2]);
  // Ring (13..16)
  makeChain(13, cx + sc * 0.18, wy - sc * 0.92, -Math.PI * 0.44 + wave, sc * 1.34, curls[3]);
  // Pinky (17..20)
  makeChain(17, cx + sc * 0.38, wy - sc * 0.80, -Math.PI * 0.36 + wave, sc * 1.10, curls[4]);
  return lm;
}

function drawHandCameraPip(ctx, w, h, unit, g, cameraEl, cameraVisible) {
  const pip = getPipRect(w, h);
  const fz = clamp(unit * 0.025, 11, 16);

  // Italic serif caption right above the PiP window (exact IMG_6679.png text!)
  const caption = 'Point, two fingers, fist, open hand or flick';
  ctx.save();
  ctx.font = `italic 600 ${fz}px Georgia, "Times New Roman", "PingFang SC", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = 'rgba(0,0,0,0.72)';
  ctx.fillText(caption, pip.x + pip.w * 0.5 + 1.2, pip.y - 6.8, pip.w + 18);
  ctx.fillStyle = '#fff8e6';
  ctx.fillText(caption, pip.x + pip.w * 0.5, pip.y - 8, pip.w + 18);
  ctx.restore();

  // Rounded camera PiP card
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(pip.x, pip.y, pip.w, pip.h, 12);
  ctx.clip();

  const hasLiveVideo = cameraVisible && cameraEl && cameraEl.readyState >= 2 && cameraEl.videoWidth > 0;
  if (hasLiveVideo) {
    const vw = cameraEl.videoWidth, vh = cameraEl.videoHeight;
    const mirrored = (cameraEl.style.transform || '').includes('-1');
    // Cover-fit video cleanly into the PiP rectangle
    const scale = Math.max(pip.w / vw, pip.h / vh);
    const dw = vw * scale, dh = vh * scale;
    const dx = pip.x + (pip.w - dw) * 0.5;
    const dy = pip.y + (pip.h - dh) * 0.5;
    ctx.save();
    if (mirrored) {
      ctx.translate(pip.x + pip.w, pip.y);
      ctx.scale(-1, 1);
      ctx.drawImage(cameraEl, dx - pip.x, dy - pip.y, dw, dh);
    } else {
      ctx.drawImage(cameraEl, dx, dy, dw, dh);
    }
    ctx.restore();

    // Draw cream-gold glowing 21-landmark 5-finger skeleton for EVERY detected hand!
    for (const hand of g.liveHands) {
      const pts = hand.landmarks.map(pt => ({
        x: dx + pt.x * dw,
        y: dy + pt.y * dh
      }));
      drawGlowingHandSkeleton(ctx, pts);
    }

    // Live status bar inside PiP: shows palm/back orientation + recognized gesture + hold-charge bar!
    ctx.fillStyle = 'rgba(16, 13, 24, 0.64)';
    ctx.fillRect(pip.x, pip.y + pip.h - 28, pip.w, 28);
    if (g.liveHands.length && g.gestureProgress > 0.02) {
      ctx.fillStyle = 'rgba(255, 224, 110, 0.85)';
      ctx.fillRect(pip.x, pip.y + pip.h - 3, pip.w * clamp(g.gestureProgress, 0, 1), 3);
    }
    ctx.font = `700 ${Math.max(10.5, fz * 0.82)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (!g.liveHands.length) {
      ctx.fillStyle = '#fff2c4';
      ctx.fillText('请伸出 5 支手指到镜头前', pip.x + pip.w * 0.5, pip.y + pip.h - 14);
    } else {
      const sideTag = g.handVisual.palmFacing ? '掌心' : '手背';
      const idx = GESTURE_TO_SPELL_IDX[g.detectedGesture];
      const sp = idx !== undefined ? SMALL_MAGIC_SPELLS[idx] : null;
      const msg = sp
        ? `${sideTag} · ${sp.cn} (${sp.name})`
        : `${sideTag} · ${g.detectedFingers}指 · 待机（高举张掌/单指/双指/握拳/弹指）`;
      ctx.fillStyle = sp ? '#ffe985' : '#ece4d4';
      ctx.fillText(msg, pip.x + pip.w * 0.5, pip.y + pip.h - 14, pip.w - 14);
    }
  } else {
    // Demo mode interactive 5-finger preview inside the rounded PiP!
    const bg = ctx.createLinearGradient(pip.x, pip.y, pip.x, pip.y + pip.h);
    bg.addColorStop(0, '#3a342e');
    bg.addColorStop(1, '#1d1a1a');
    ctx.fillStyle = bg;
    ctx.fillRect(pip.x, pip.y, pip.w, pip.h);
    const active = SMALL_MAGIC_SPELLS[g.activeSpell] || SMALL_MAGIC_SPELLS[0];
    const demoLm = buildDemoSkeleton(active.id, g.aim, g.elapsed);
    const pts = demoLm.map(pt => ({x: pip.x + pt.x * pip.w, y: pip.y + pt.y * pip.h}));
    drawGlowingHandSkeleton(ctx, pts);
    ctx.fillStyle = 'rgba(18, 14, 24, 0.58)';
    ctx.fillRect(pip.x, pip.y + pip.h - 24, pip.w, 24);
    ctx.font = `700 ${Math.max(10, fz * 0.8)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffe99c';
    ctx.fillText(`试玩五指示意 · ${active.cn} (${active.name})`, pip.x + pip.w * 0.5, pip.y + pip.h - 12);
  }
  ctx.restore();

  // Crisp cream-white PiP border (exact IMG_6679.png frame!)
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 250, 238, 0.92)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.roundRect(pip.x, pip.y, pip.w, pip.h, 12);
  ctx.stroke();
  ctx.restore();
}

function drawGlowingHandSkeleton(ctx, pts) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Dark crisp outline so cream-gold bones stay ultra-readable in bright rooms
  ctx.strokeStyle = 'rgba(54, 38, 16, 0.88)';
  ctx.lineWidth = 5.0;
  ctx.beginPath();
  for (const [a, b] of HAND_BONES) {
    ctx.moveTo(pts[a].x, pts[a].y);
    ctx.lineTo(pts[b].x, pts[b].y);
  }
  ctx.stroke();

  // Warm cream-gold glowing bone lines (exact IMG_6679.png skeleton style!)
  ctx.strokeStyle = '#ffefc4';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  for (const [a, b] of HAND_BONES) {
    ctx.moveTo(pts[a].x, pts[a].y);
    ctx.lineTo(pts[b].x, pts[b].y);
  }
  ctx.stroke();

  // Bright white dot on the Index Fingertip (landmark 8, signature IMG_6679.png marker!)
  const idxTip = pts[8];
  ctx.fillStyle = 'rgba(54, 38, 16, 0.72)';
  ctx.beginPath();
  ctx.arc(idxTip.x, idxTip.y, 6.2, 0, tau);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(idxTip.x, idxTip.y, 4.5, 0, tau);
  ctx.fill();
  ctx.restore();
}

function drawHud(ctx, w, h, unit, g) {
  const {r, gap, startX, cy} = getMedallionLayout(w, h);
  const labelFz = clamp(unit * 0.017, 8.5, 11.5);

  // 1. Top-Left 6 Ornate Golden-Framed Circular Spell Medallions!
  for (let i = 0; i < SMALL_MAGIC_SPELLS.length; i++) {
    const sp = SMALL_MAGIC_SPELLS[i];
    const cx = startX + i * (r * 2 + gap);
    const active = i === g.activeSpell;
    ctx.save();
    if (active) {
      const glow = ctx.createRadialGradient(cx, cy, r * 0.5, cx, cy, r * 1.48);
      glow.addColorStop(0, sp.color + 'aa');
      glow.addColorStop(1, sp.color + '00');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.48, 0, tau);
      ctx.fill();
    }

    // Ornate dark bronze outer rim + metallic gold ring
    ctx.fillStyle = '#362312';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.08, 0, tau);
    ctx.fill();
    ctx.strokeStyle = active ? '#ffe878' : '#b89448';
    ctx.lineWidth = active ? 3.2 : 2.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, tau);
    ctx.stroke();
    // Subtle botanical leaf accent at top of medallion frame (IMG_6679.png detail!)
    ctx.fillStyle = active ? '#a4dc56' : '#6c8f3c';
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.24, cy - r * 1.02, r * 0.16, r * 0.09, -0.4, 0, tau);
    ctx.ellipse(cx + r * 0.24, cy - r * 1.02, r * 0.16, r * 0.09, 0.4, 0, tau);
    ctx.fill();

    // Painted elemental orb interior
    drawSpellMedallionIcon(ctx, sp.id, cx, cy, r, g.elapsed);

    // Crisp serif English title + Chinese gesture cue underneath
    ctx.font = `700 ${labelFz}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const labelY = cy + r + 5;
    const words = sp.en.split(' ');
    const line1 = words.length > 2 ? words[0] : sp.en;
    const line2 = words.length > 2 ? words.slice(1).join(' ') : sp.cn;
    ctx.fillStyle = 'rgba(0,0,0,0.82)';
    ctx.fillText(line1, cx + 1, labelY + 1);
    ctx.fillStyle = active ? '#fff0a4' : '#f4ead2';
    ctx.fillText(line1, cx, labelY);
    ctx.font = `700 ${Math.max(8, labelFz * 0.9)}px system-ui, "PingFang SC", sans-serif`;
    ctx.fillStyle = 'rgba(0,0,0,0.82)';
    ctx.fillText(line2, cx + 1, labelY + labelFz + 3);
    ctx.fillStyle = active ? '#ffe88c' : '#dfd2b8';
    ctx.fillText(line2, cx, labelY + labelFz + 2);
    ctx.restore();
  }

  // 2. Top-Right [R] RESET Button + Score/Timer (matches IMG_6679.png!)
  const rc = getResetButtonRect(w, h);
  const remain = Math.max(0, Math.ceil((g.mode === 'boss' ? BOSS_SECONDS : SANDBOX_SECONDS) - g.elapsed));
  const totalScore = g.scores.reduce((a, b) => a + b, 0);
  ctx.save();
  panel(ctx, rc.x, rc.y, rc.w, rc.h, 8, 'rgba(20, 22, 32, 0.68)', 'rgba(255, 240, 200, 0.55)');
  ctx.font = `700 ${clamp(unit * 0.020, 10, 13)}px Georgia, "PingFang SC", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff5d8';
  ctx.fillText('[R] 重置 RESET', rc.x + rc.w * 0.5, rc.y + rc.h * 0.5);

  // Compact score / timer readout neatly below Reset
  const statText = g.mode === 'boss' ? `HP ${Math.ceil(g.playerHp)} · ${remain}s` : `✨ ${totalScore} 分 · ${remain}s`;
  ctx.font = `800 ${clamp(unit * 0.020, 10, 13)}px system-ui, "PingFang SC", sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillText(statText, rc.x + rc.w + 1, rc.y + rc.h + 15);
  ctx.fillStyle = g.playerHp <= 30 ? '#ff8080' : '#fff7e0';
  ctx.fillText(statText, rc.x + rc.w, rc.y + rc.h + 14);
  ctx.restore();

  // 3. Boss HP Bar (Boss mode only)
  if (g.boss && !g.boss.defeated) {
    const b = g.boss;
    const bw = clamp(w * 0.42, 190, 380);
    const bh = 13;
    const bx = (w - bw) * 0.5 + w * 0.05;
    const by = cy + r + 42;
    ctx.save();
    ctx.font = `800 ${clamp(unit * 0.024, 11, 14)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    const bossTitle = `☀ ${b.name}  (${Math.ceil(b.hp)} / ${b.maxHp})`;
    ctx.fillStyle = 'rgba(0,0,0,0.82)';
    ctx.fillText(bossTitle, bx + bw * 0.5 + 1.2, by - 2.8);
    ctx.fillStyle = '#fff5cc';
    ctx.fillText(bossTitle, bx + bw * 0.5, by - 4);
    panel(ctx, bx, by + 5, bw, bh, 6, 'rgba(24, 12, 16, 0.85)', '#ffaa38');
    const hpFrac = clamp(b.hp / b.maxHp, 0, 1);
    const trailFrac = clamp(b.trailHp / b.maxHp, hpFrac, 1);
    if (trailFrac > hpFrac) panel(ctx, bx + 2, by + 7, Math.max(4, (bw - 4) * trailFrac), bh - 4, 4, '#c81b3a');
    if (hpFrac > 0) panel(ctx, bx + 2, by + 7, Math.max(4, (bw - 4) * hpFrac), bh - 4, 4, b.frenzy ? '#ff4e1a' : '#ffaa24');
    ctx.restore();
  }

  // 4. Floating Spell & Damage Popups
  for (const pop of g.popups) {
    const age = g.elapsed - pop.at;
    const t = clamp(age / 1.2, 0, 1);
    const px = pop.x * w;
    const py = pop.y * h - unit * 0.075 * t;
    ctx.save();
    ctx.globalAlpha = 1 - t * t;
    ctx.font = `900 ${clamp(unit * 0.040, 15, 25)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(18, 12, 28, 0.85)';
    ctx.strokeText(pop.text, px, py);
    ctx.fillStyle = pop.color;
    ctx.fillText(pop.text, px, py);
    ctx.restore();
  }
}

export const smallMagicGame = {
  start(options = {}) {
    const mode = options.smallMagicMode === 'boss' ? 'boss' : 'sandbox';
    const difficulty = bossProfiles[options.smallMagicDifficulty] ? options.smallMagicDifficulty : 'normal';
    const world = buildMeadowWorld(mode === 'boss');
    game = {
      mode, difficulty,
      elapsed: 0, finished: false, endTimer: 0, victory: true,
      flash: 0, screenShake: 0, playerHitFlash: 0,
      handGlow: 0, handGlowColor: SMALL_MAGIC_SPELLS[0].color,
      activeSpell: 3, // Start on Open Hand Up matching IMG_6679.png's iconic 5-finger open pose!
      lastCastAt: -9, lastGestureCastAt: -9,
      lastHeldGesture: '', gestureHold: 0, gestureProgress: 0,
      firedGesture: '', curledUntil: -9,
      detectedGesture: 'none', detectedFingers: 0,
      prevTipDist: null,
      castsTotal: 0, rewindUntil: -9,
      playerX: 0.52, playerHp: PLAYER_MAX_HP,
      scores: [0],
      liveHands: [],
      aim: {x: 0.52, y: 0.56},
      handVisual: {x: 0.50, y: 0.94, curls: [...DEMO_POSES.open_hand_up], landmarks: null, palmFacing: true, hasLive: false},
      dragStart: null, dragCurr: null,
      lastSize: {w: 1280, h: 720},
      pieces: world.pieces,
      grassBlades: world.grassBlades,
      flowers: world.flowers,
      motes: world.motes,
      nextId: world.nextId,
      boss: mode === 'boss' ? makeBoss(difficulty) : null,
      beams: [], slashes: [], fireballs: [], singularities: [], tornadoes: [],
      bolts: [], explosions: [], growthWaves: [], groundMarks: [], particles: [], popups: [],
      onSfx: options.onSfx,
      onFinish: options.onFinish
    };
  },

  update({dt, hands = [], cameraVisible = false}) {
    const g = game;
    if (!g || g.finished) return;
    const step = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    g.elapsed += step;
    g.flash = Math.max(0, g.flash - step * 2.4);
    g.screenShake = Math.max(0, g.screenShake - step * 2.6);
    g.handGlow = Math.max(0, g.handGlow - step * 2.8);
    g.playerHitFlash = Math.max(0, g.playerHitFlash - step * 3.0);

    if (cameraVisible) {
      updateFiveFingerInput(g, hands, step);
    } else {
      // Smoothly pose the foreground purple wizard hand to match the selected demo spell!
      const active = SMALL_MAGIC_SPELLS[g.activeSpell] || SMALL_MAGIC_SPELLS[0];
      const targetCurls = DEMO_POSES[active.id] || DEMO_POSES.open_hand_up;
      const k = 1 - Math.exp(-step * 11);
      for (let i = 0; i < 5; i++) g.handVisual.curls[i] += (targetCurls[i] - g.handVisual.curls[i]) * k;
      const targetY = active.id === 'fist_low' ? 0.98 : 0.92;
      g.handVisual.x += (lerp(0.45, 0.58, g.aim.x) - g.handVisual.x) * k;
      g.handVisual.y += (targetY - g.handVisual.y) * k;
    }

    updatePhysics(g, step);
    if (g.boss) updateBoss(g, step);

    if (g.endTimer > 0) {
      g.endTimer -= step;
      if (g.endTimer <= 0) {
        g.finished = true;
        g.onSfx?.('finish');
        g.onFinish?.(g.scores, {
          smallMagic: true,
          mode: g.mode,
          difficultyLabel: bossProfiles[g.difficulty].label,
          clearTime: Number(g.elapsed.toFixed(1)),
          casts: g.castsTotal,
          completed: g.victory
        });
      }
      return;
    }

    const limit = g.mode === 'boss' ? BOSS_SECONDS : SANDBOX_SECONDS;
    if (g.elapsed >= limit) {
      g.finished = true;
      g.onSfx?.('finish');
      g.onFinish?.(g.scores, {
        smallMagic: true,
        mode: g.mode,
        difficultyLabel: bossProfiles[g.difficulty].label,
        clearTime: limit,
        casts: g.castsTotal,
        completed: g.mode === 'sandbox'
      });
    }
  },

  draw(ctx, {w, h, cameraEl = null, cameraVisible = false}) {
    const g = game;
    if (!g || !w || !h) return;
    g.lastSize = {w, h};
    const unit = Math.min(w, h);
    ctx.save();

    if (g.screenShake > 0.01) {
      const mag = g.screenShake * unit * 0.022;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    drawSkyAndLandscape(ctx, w, h, g);
    drawPiecesAndMeadowForeground(ctx, w, h, g);
    if (g.boss) drawBossHyperion(ctx, w, h, unit, g);
    drawSpellEffects(ctx, w, h, unit, g);
    drawPurpleWizardHand(ctx, w, h, unit, g, cameraEl);

    if (g.flash > 0.02) {
      ctx.fillStyle = `rgba(255, 252, 232, ${(g.flash * 0.40).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
    if (g.playerHitFlash > 0.02) {
      ctx.fillStyle = `rgba(255, 55, 35, ${(g.playerHitFlash * 0.28).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    drawHandCameraPip(ctx, w, h, unit, g, cameraEl, cameraVisible);
    drawHud(ctx, w, h, unit, g);
    ctx.restore();
  },

  pointer(x, y, id = 0, down = false, up = false) {
    const g = game;
    if (!g || g.finished) return;
    const nx = clamp(x, 0.03, 0.97);
    const ny = clamp(y, 0.05, 0.95);
    g.aim = {x: nx, y: ny};

    if (down) {
      if (hitTestReset(nx, ny, g.lastSize.w, g.lastSize.h)) {
        castSpell(g, 'growth', 0.54, 0.60, {playerId: id});
        return;
      }
      const med = hitTestMedallion(nx, ny, g.lastSize.w, g.lastSize.h);
      if (med >= 0) {
        g.activeSpell = med;
        g.onSfx?.('clear', id);
        return;
      }
      g.dragStart = {x: nx, y: ny};
      g.dragCurr = {x: nx, y: ny};
      return;
    }

    if (up) {
      const st = g.dragStart;
      g.dragStart = null;
      g.dragCurr = null;
      if (!st) return;
      const active = SMALL_MAGIC_SPELLS[g.activeSpell] || SMALL_MAGIC_SPELLS[0];
      castSpell(g, active.id, nx, ny, {playerId: id});
      return;
    }

    if (g.dragStart) g.dragCurr = {x: nx, y: ny};
  },

  action(id = 0, move = 'cast') {
    const g = game;
    if (!g || g.finished) return;
    if (move === 'left') { g.playerX = clamp(g.playerX - 0.16, 0.16, 0.84); return; }
    if (move === 'right') { g.playerX = clamp(g.playerX + 0.16, 0.16, 0.84); return; }
    if (move === 'next') {
      g.activeSpell = (g.activeSpell + 1) % SMALL_MAGIC_SPELLS.length;
      g.onSfx?.('clear', id);
      return;
    }
    if (move === 'growth') {
      castSpell(g, 'growth', 0.54, 0.60, {playerId: id});
      return;
    }
    if (move.startsWith('spell:')) {
      const idx = Number(move.slice(6));
      if (idx >= 0 && idx < SMALL_MAGIC_SPELLS.length) {
        g.activeSpell = idx;
        g.onSfx?.('clear', id);
      }
      return;
    }
    const active = SMALL_MAGIC_SPELLS[g.activeSpell] || SMALL_MAGIC_SPELLS[0];
    const tx = g.boss && !g.boss.defeated ? g.boss.x : g.aim.x;
    const ty = g.boss && !g.boss.defeated ? g.boss.y : g.aim.y;
    castSpell(g, active.id, tx, ty, {playerId: id});
  },

  get scores() {
    return game ? [...game.scores] : [];
  },

  stop() {
    game = null;
  }
};
