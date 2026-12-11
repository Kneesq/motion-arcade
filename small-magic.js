import {panel, ellipse} from './canvas-shapes.js';

// Small Magic (奇幻魔法): Painterly 2.5D destructible meadow & Hyperion Boss fight
// inspired by blendi's Small Magic on patch.gg — adapted for full-body camera gesture
// casting (Cleave, Explosion, Singularity, Fire Tornado, Zeus's Spear, Frost, Growth/Rewind)
// plus effortless touch/mouse/keyboard demo play.

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const tau = Math.PI * 2;

const SANDBOX_SECONDS = 90;
const BOSS_SECONDS = 120;
const PLAYER_MAX_HP = 100;

export const SMALL_MAGIC_SPELLS = [
  {id: 'cleave',      key: '1', icon: '⚔', name: '裂空斩',   en: 'CLEAVE',      color: '#7ef3ff', glow: '#d4fcff', gesture: '单手快劈',   dmg: 58},
  {id: 'explosion',   key: '2', icon: '🔥', name: '爆裂火球', en: 'EXPLOSION',   color: '#ff6d24', glow: '#ffd27a', gesture: '双手外推',   dmg: 68},
  {id: 'singularity', key: '3', icon: '🌀', name: '紫渊奇点', en: 'SINGULARITY', color: '#a855ff', glow: '#e0b8ff', gesture: '高举合掌',   dmg: 74},
  {id: 'tornado',     key: '4', icon: '🌪', name: '烈焰龙卷', en: 'TORNADO',     color: '#ff9a2e', glow: '#ffe18f', gesture: '双臂狂挥',   dmg: 62},
  {id: 'zeus',        key: '5', icon: '⚡', name: '宙斯雷矛', en: 'ZEUS SPEAR',  color: '#46dcff', glow: '#e2fbff', gesture: '高举下掷',   dmg: 82},
  {id: 'frost',       key: '6', icon: '❄', name: '极寒冰封', en: 'FROST',       color: '#7cd8ff', glow: '#eefaff', gesture: '双臂平展',   dmg: 44},
  {id: 'growth',      key: '7', icon: '🌸', name: '万物复苏', en: 'GROWTH',      color: '#5ee87a', glow: '#d8ffd9', gesture: '下蹲托举',   dmg: 0}
];

const bossProfiles = {
  easy:   {label: '容易', maxHp: 380, attackInterval: 4.1, meteorDmg: 13, beamDmg: 15, meteorSpeed: 0.25},
  normal: {label: '中等', maxHp: 520, attackInterval: 3.1, meteorDmg: 18, beamDmg: 20, meteorSpeed: 0.32},
  hard:   {label: '困难', maxHp: 680, attackInterval: 2.3, meteorDmg: 23, beamDmg: 26, meteorSpeed: 0.40}
};

let game = null;

function groundYAt(x) {
  // Rolling painterly meadow horizon/ground curve in normalized [0..1] screen coords
  return 0.74 - Math.sin(x * Math.PI) * 0.055 + Math.sin(x * Math.PI * 2.6 + 0.5) * 0.022;
}

function makePiece(opts) {
  return {
    id: opts.id,
    x: opts.x,
    y: opts.y,
    w: opts.w,
    h: opts.h,
    vx: 0,
    vy: 0,
    angle: opts.angle || 0,
    vAngle: 0,
    homeX: opts.x,
    homeY: opts.y,
    homeW: opts.w,
    homeH: opts.h,
    homeAngle: opts.angle || 0,
    kind: opts.kind || 'stone', // stone | roof | wood | rune | leaf | sail
    color: opts.color || '#8d97a4',
    stroke: opts.stroke || '#4a525c',
    state: 'intact', // intact | loose | burning | frozen
    burnTimer: 0,
    freezeTimer: 0,
    sliced: false,
    isSliceFragment: Boolean(opts.isSliceFragment),
    spinRate: opts.spinRate || 0,
    anchorX: opts.anchorX ?? opts.x,
    anchorY: opts.anchorY ?? opts.y
  };
}

function buildMeadowWorld(isBoss) {
  const pieces = [];
  let nextId = 1;
  const push = o => pieces.push(makePiece({id: nextId++, ...o}));

  // 1. Left Hill Stone Keep (Destructible Castle built from masonry stones & terracotta roofs)
  const keepX = 0.16;
  const keepGround = groundYAt(keepX);
  const bw = 0.026, bh = 0.026;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      // Leave arched doorway open at center bottom
      if (row < 2 && col === 2) continue;
      const shade = (row + col) % 2 === 0 ? '#939da8' : '#7f8994';
      push({
        x: keepX + (col - 2) * bw,
        y: keepGround - bh * (row + 0.5),
        w: bw * 0.96, h: bh * 0.94,
        kind: 'stone', color: shade, stroke: '#4d5661'
      });
    }
  }
  // Twin left/right castle turrets + red roofs
  for (const side of [-2, 2]) {
    for (let r = 4; r < 6; r++) {
      push({
        x: keepX + side * bw,
        y: keepGround - bh * (r + 0.5),
        w: bw * 1.05, h: bh * 0.96,
        kind: 'stone', color: '#a3adb8', stroke: '#525b66'
      });
    }
    push({
      x: keepX + side * bw,
      y: keepGround - bh * 6.55,
      w: bw * 1.45, h: bh * 1.25,
      kind: 'roof', color: '#cf4c38', stroke: '#7d2618'
    });
  }
  // Battlement merlons
  for (const col of [-1, 0, 1]) {
    push({
      x: keepX + col * bw,
      y: keepGround - bh * 4.45,
      w: bw * 0.72, h: bh * 0.65,
      kind: 'stone', color: '#a9b3be', stroke: '#525b66'
    });
  }

  // 2. Central Ancient Stone Circle (only in sandbox, or flanking in boss mode so Hyperion stands proudly)
  const circleOffsets = isBoss ? [-0.19, 0.19] : [-0.075, -0.04, 0, 0.04, 0.075];
  for (let i = 0; i < circleOffsets.length; i++) {
    const cx = 0.5 + circleOffsets[i];
    const gy = groundYAt(cx) - (isBoss ? 0.01 : 0.035);
    const h = 0.068 + (i % 2) * 0.012;
    push({
      x: cx, y: gy - h * 0.5, w: 0.018, h,
      kind: 'rune', color: '#949fae', stroke: '#526070'
    });
  }
  if (!isBoss) {
    // Stone trilithon lintel bridging the center monoliths
    const gy = groundYAt(0.5) - 0.035;
    push({
      x: 0.5, y: gy - 0.082, w: 0.095, h: 0.017,
      kind: 'rune', color: '#adb8c7', stroke: '#526070'
    });
  }

  // 3. Cozy Meadow Cottage (left-midground)
  const cotX = isBoss ? 0.31 : 0.34;
  const cotG = groundYAt(cotX) + 0.015;
  for (let r = 0; r < 2; r++) {
    for (let c = -1; c <= 1; c++) {
      push({
        x: cotX + c * 0.025,
        y: cotG - 0.024 * (r + 0.5),
        w: 0.024, h: 0.023,
        kind: 'wood', color: r === 0 ? '#d8c3a5' : '#e6d5bc', stroke: '#7a5a3a'
      });
    }
  }
  push({
    x: cotX, y: cotG - 0.066, w: 0.088, h: 0.036,
    kind: 'roof', color: '#c45235', stroke: '#732917'
  });

  // 4. Right Hill Windmill (Stone tower + conical roof + 4 rotating wooden sails)
  const millX = 0.81;
  const millG = groundYAt(millX);
  for (let r = 0; r < 5; r++) {
    const rowW = 0.052 - r * 0.004;
    for (let c = 0; c < 2; c++) {
      const bw2 = rowW * 0.5;
      push({
        x: millX + (c === 0 ? -bw2 * 0.5 : bw2 * 0.5),
        y: millG - 0.026 * (r + 0.5),
        w: bw2 * 0.96, h: 0.025,
        kind: 'stone', color: (r + c) % 2 === 0 ? '#cfc5b2' : '#bfb49f', stroke: '#6d6251'
      });
    }
  }
  push({
    x: millX, y: millG - 0.148, w: 0.050, h: 0.036,
    kind: 'roof', color: '#c24e38', stroke: '#702617'
  });
  const hubY = millG - 0.122;
  for (let s = 0; s < 4; s++) {
    push({
      x: millX, y: hubY, anchorX: millX, anchorY: hubY,
      w: 0.011, h: 0.072,
      angle: (Math.PI * 0.5) * s + 0.4,
      spinRate: 0.85,
      kind: 'sail', color: '#8f5d32', stroke: '#4d2e14'
    });
  }

  // 5. Lush Painterly Meadow Trees (trunks + layered round foliage canopies)
  const treeSpecs = isBoss
    ? [{x: 0.06, s: 1.05}, {x: 0.25, s: 0.92}, {x: 0.72, s: 0.95}, {x: 0.93, s: 1.05}]
    : [{x: 0.06, s: 1.05}, {x: 0.26, s: 0.95}, {x: 0.41, s: 0.82}, {x: 0.61, s: 0.88}, {x: 0.71, s: 0.96}, {x: 0.92, s: 1.05}];
  for (const tr of treeSpecs) {
    const gy = groundYAt(tr.x) + 0.008;
    const th = 0.076 * tr.s;
    push({
      x: tr.x, y: gy - th * 0.5, w: 0.014 * tr.s, h: th,
      kind: 'wood', color: '#61412a', stroke: '#3a2415'
    });
    const cy = gy - th - 0.018 * tr.s;
    const leafOffsets = [
      {dx: 0, dy: -0.018, r: 0.044, c: '#489e35'},
      {dx: -0.022, dy: 0.004, r: 0.034, c: '#5cb83b'},
      {dx: 0.022, dy: 0.002, r: 0.036, c: '#78cc43'}
    ];
    for (const lf of leafOffsets) {
      push({
        x: tr.x + lf.dx * tr.s,
        y: cy + lf.dy * tr.s,
        w: lf.r * 1.45 * tr.s,
        h: lf.r * 1.35 * tr.s,
        kind: 'leaf', color: lf.c, stroke: '#2c6b24'
      });
    }
  }

  // 6. Foreground Wildflowers (Cobalt Blue, White Daisies, Magenta, Crimson Poppies)
  const flowers = [];
  const palette = ['#2d68ff', '#3d7eff', '#2b5ee6', '#ffffff', '#e85bc8', '#ff4c4c'];
  for (let i = 0; i < 88; i++) {
    const fx = 0.02 + Math.random() * 0.96;
    const gy = groundYAt(fx);
    const fy = gy + 0.018 + Math.random() * Math.max(0.06, 0.95 - gy);
    flowers.push({
      x: fx, y: clamp(fy, 0.68, 0.96),
      r: 2.8 + Math.random() * 3.8,
      color: palette[Math.floor(Math.random() * palette.length)],
      phase: Math.random() * tau,
      state: 'bloom' // bloom | scorched | frozen
    });
  }

  // 7. Ambient Golden Magic Motes
  const motes = Array.from({length: 26}, () => ({
    x: Math.random(),
    y: 0.14 + Math.random() * 0.56,
    r: 1.6 + Math.random() * 2.4,
    phase: Math.random() * tau,
    speed: 0.008 + Math.random() * 0.014
  }));

  return {pieces, flowers, motes, nextId};
}

function makeBoss(difficulty) {
  const prof = bossProfiles[difficulty] || bossProfiles.normal;
  return {
    name: '烈日巨人 · 海伯利安',
    x: 0.50,
    y: 0.44,
    targetX: 0.50,
    hp: prof.maxHp,
    maxHp: prof.maxHp,
    trailHp: prof.maxHp,
    hitFlash: 0,
    freezeUntil: 0,
    frenzy: false,
    attackTimer: 2.2,
    windup: null, // {type: 'meteor'|'beam', startedAt, fireAt, lane}
    meteors: [],
    beam: null,   // {lane, life, maxLife, hitDone}
    defeated: false
  };
}

function spawnParticles(g, x, y, color, count, speed = 0.25, gravity = 0.35, sizeRange = [3, 7], lifeRange = [0.35, 0.85]) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * tau;
    const sp = speed * (0.35 + Math.random() * 0.85);
    const life = lifeRange[0] + Math.random() * (lifeRange[1] - lifeRange[0]);
    g.particles.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - (gravity < 0 ? 0.05 : 0.08),
      gravity,
      color: i % 4 === 0 ? '#ffffff' : color,
      size: sizeRange[0] + Math.random() * (sizeRange[1] - sizeRange[0]),
      life, maxLife: life
    });
  }
  if (g.particles.length > 360) g.particles.splice(0, g.particles.length - 360);
}

function addPopup(g, text, x, y, color = '#fff29c') {
  g.popups.push({text, x: clamp(x, 0.14, 0.86), y: clamp(y, 0.18, 0.78), color, at: g.elapsed});
  if (g.popups.length > 14) g.popups.shift();
}

function damageBoss(g, amount, x, y, label = '') {
  const b = g.boss;
  if (!b || b.defeated) return;
  const mult = g.elapsed < b.freezeUntil ? 1.2 : 1.0;
  const dmg = Math.round(amount * mult);
  b.hp = Math.max(0, b.hp - dmg);
  b.hitFlash = 1;
  g.scores[0] = (g.scores[0] || 0) + dmg * 2;
  addPopup(g, `${label ? label + ' ' : ''}-${dmg}`, x, y, '#ffe975');
  spawnParticles(g, x, y, '#ffae38', 18, 0.28, 0.35);
  if (b.hp <= b.maxHp * 0.5 && !b.frenzy) {
    b.frenzy = true;
    g.screenShake = 0.45;
    g.flash = 0.55;
    addPopup(g, '☀ 烈日狂暴！', b.x, b.y - 0.14, '#ff7a33');
    g.onSfx?.('boom');
  }
  if (b.hp <= 0) {
    b.defeated = true;
    b.meteors.length = 0;
    b.beam = null;
    b.windup = null;
    g.screenShake = 0.75;
    g.flash = 0.9;
    spawnParticles(g, b.x, b.y, '#ffaa2b', 64, 0.48, 0.22, [4, 10], [0.7, 1.4]);
    spawnParticles(g, b.x, b.y - 0.12, '#fff5a6', 44, 0.36, -0.05, [3, 8], [0.6, 1.2]);
    g.onSfx?.('boom');
    g.endTimer = 1.6;
    g.victory = true;
  }
}

function segmentIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
  const minX = rx - rw * 0.55, maxX = rx + rw * 0.55;
  const minY = ry - rh * 0.55, maxY = ry + rh * 0.55;
  // Sample 9 points along slash line for ultra-fast reliable 2D intersection
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    if (px >= minX && px <= maxX && py >= minY && py <= maxY) return true;
  }
  return false;
}

// Execute any of the 7 Small Magic spells at (x, y) — with optional slash vector for Cleave!
function castSpell(g, spellId, x, y, extra = {}) {
  const spell = SMALL_MAGIC_SPELLS.find(s => s.id === spellId) || SMALL_MAGIC_SPELLS[0];
  const tx = clamp(x, 0.06, 0.94);
  const ty = clamp(y, 0.14, 0.88);
  const pid = extra.playerId || 0;
  g.activeSpell = SMALL_MAGIC_SPELLS.indexOf(spell);
  g.lastCastSpell = spell;
  g.lastCastAt = g.elapsed;
  g.staffFlare = 1;
  g.staffColor = spell.color;
  g.castsTotal++;

  if (spell.id === 'cleave') {
    const x1 = clamp(extra.x1 ?? (tx - 0.22), 0.03, 0.97);
    const y1 = clamp(extra.y1 ?? (ty + 0.12), 0.10, 0.92);
    const x2 = clamp(extra.x2 ?? (tx + 0.22), 0.03, 0.97);
    const y2 = clamp(extra.y2 ?? (ty - 0.12), 0.10, 0.92);
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 0.25;
    const nx = -dy / len, ny = dx / len;
    g.slashes.push({x1, y1, x2, y2, life: 0.62, maxLife: 0.62});
    g.hitStop = 0.095;
    g.flash = 0.42;
    g.screenShake = 0.28;
    g.onSfx?.('cleave', pid);

    let slicedCount = 0;
    const newFrags = [];
    for (const p of g.pieces) {
      if (!segmentIntersectsRect(x1, y1, x2, y2, p.x, p.y, p.w + 0.03, p.h + 0.03)) continue;
      slicedCount++;
      p.state = 'loose';
      // Physically split intact/unsliced piece cleanly in half along the cut normal!
      if (!p.sliced && g.pieces.length + newFrags.length < 320) {
        p.sliced = true;
        const halfW = p.w * 0.52;
        const halfH = p.h * 0.56;
        p.w = halfW;
        p.h = halfH;
        p.vx += nx * 0.16 + (dx / len) * 0.08;
        p.vy += ny * 0.16 - 0.14;
        p.vAngle += 2.6;
        newFrags.push(makePiece({
          id: g.nextId++,
          x: p.x - nx * 0.012,
          y: p.y - ny * 0.012,
          w: halfW, h: halfH,
          angle: p.angle,
          kind: p.kind, color: p.color, stroke: p.stroke,
          isSliceFragment: true
        }));
        const f = newFrags[newFrags.length - 1];
        f.state = 'loose';
        f.sliced = true;
        f.vx = -nx * 0.16 + (dx / len) * 0.04;
        f.vy = -ny * 0.16 - 0.08;
        f.vAngle = -2.8;
      } else {
        p.vx += nx * 0.22;
        p.vy -= 0.18;
        p.vAngle += (Math.random() - 0.5) * 6;
      }
    }
    if (newFrags.length) g.pieces.push(...newFrags);
    spawnParticles(g, (x1 + x2) * 0.5, (y1 + y2) * 0.5, '#a8f8ff', 22, 0.34, 0.08, [2.5, 6]);

    // Slice incoming Boss meteors in half for huge bonus counter!
    if (g.boss && !g.boss.defeated) {
      for (let i = g.boss.meteors.length - 1; i >= 0; i--) {
        const m = g.boss.meteors[i];
        if (segmentIntersectsRect(x1, y1, x2, y2, m.x, m.y, 0.12, 0.12)) {
          g.boss.meteors.splice(i, 1);
          spawnParticles(g, m.x, m.y, '#9cf8ff', 24, 0.36, 0.22);
          addPopup(g, '⚔ 斩碎陨石!', m.x, m.y - 0.04, '#8ff7ff');
          damageBoss(g, 35, g.boss.x, g.boss.y, '反击');
        }
      }
      if (segmentIntersectsRect(x1, y1, x2, y2, g.boss.x, g.boss.y, 0.22, 0.28)) {
        damageBoss(g, spell.dmg, g.boss.x, g.boss.y - 0.04, '⚔ 裂空斩');
      }
    }
    if (slicedCount > 0) {
      g.scores[pid] = (g.scores[pid] || 0) + slicedCount * 14;
      addPopup(g, `⚔ 裂空斩 ×${slicedCount}`, (x1 + x2) * 0.5, (y1 + y2) * 0.5 - 0.05, '#a6f9ff');
    } else {
      addPopup(g, '⚔ 裂空斩!', (x1 + x2) * 0.5, (y1 + y2) * 0.5 - 0.05, '#a6f9ff');
    }
    return;
  }

  if (spell.id === 'explosion') {
    g.fireballs.push({
      x: 0.78, y: 0.84,
      sx: 0.78, sy: 0.84,
      tx, ty,
      t: 0, dur: 0.34,
      pid
    });
    g.onSfx?.('fire', pid);
    return;
  }

  if (spell.id === 'singularity') {
    g.singularities.push({x: tx, y: clamp(ty, 0.22, 0.62), life: 3.6, maxLife: 3.6, pid});
    if (g.singularities.length > 2) g.singularities.shift();
    g.screenShake = 0.22;
    g.onSfx?.('singularity', pid);
    addPopup(g, '🌀 紫渊奇点!', tx, ty - 0.08, '#dab3ff');
    return;
  }

  if (spell.id === 'tornado') {
    const dir = tx < 0.5 ? 1 : -1;
    g.tornadoes.push({x: tx, y: groundYAt(tx), vx: dir * 0.14, life: 4.2, maxLife: 4.2, pid});
    if (g.tornadoes.length > 2) g.tornadoes.shift();
    g.onSfx?.('tornado', pid);
    addPopup(g, '🌪 烈焰龙卷!', tx, ty - 0.08, '#ffc46b');
    return;
  }

  if (spell.id === 'zeus') {
    g.bolts.push({x: tx, y: ty, life: 0.55, maxLife: 0.55});
    g.flash = 0.68;
    g.screenShake = 0.44;
    g.onSfx?.('zap', pid);
    g.onSfx?.('boom', pid);
    g.groundMarks.push({x: tx, y: groundYAt(tx) + 0.02, r: 0.08, type: 'scorch', life: 18});
    spawnParticles(g, tx, ty, '#6ef2ff', 36, 0.42, 0.25, [3, 8]);
    let hitCount = 0;
    for (const p of g.pieces) {
      const dx = p.x - tx, dy = p.y - ty;
      const d = Math.hypot(dx, dy);
      if (d < 0.24) {
        hitCount++;
        const force = (1 - d / 0.24) * 0.58;
        p.state = 'loose';
        p.vx += (dx / (d || 0.01)) * force;
        p.vy -= 0.24 + force * 0.6;
        p.vAngle += (Math.random() - 0.5) * 10;
      }
    }
    if (g.boss && !g.boss.defeated && Math.hypot(g.boss.x - tx, g.boss.y - ty) < 0.25) {
      damageBoss(g, spell.dmg, g.boss.x, g.boss.y - 0.06, '⚡ 宙斯雷矛');
    } else if (hitCount > 0) {
      g.scores[pid] = (g.scores[pid] || 0) + hitCount * 12;
      addPopup(g, `⚡ 雷矛轰击 +${hitCount * 12}`, tx, ty - 0.08, '#9bf5ff');
    } else {
      addPopup(g, '⚡ 宙斯雷矛!', tx, ty - 0.08, '#9bf5ff');
    }
    return;
  }

  if (spell.id === 'frost') {
    g.frostWaves.push({x: tx, y: ty, life: 1.0, maxLife: 1.0});
    g.groundMarks.push({x: tx, y: groundYAt(tx) + 0.02, r: 0.18, type: 'frost', life: 14});
    g.onSfx?.('frost', pid);
    spawnParticles(g, tx, ty, '#c9f3ff', 38, 0.34, 0.08, [3, 7], [0.5, 1.1]);
    let froze = 0;
    for (const p of g.pieces) {
      if (Math.hypot(p.x - tx, p.y - ty) < 0.36) {
        p.burnTimer = 0;
        p.freezeTimer = 7.5;
        if (p.state === 'burning') p.state = 'frozen';
        p.vx *= 0.22;
        p.vy *= 0.22;
        froze++;
      }
    }
    for (const fl of g.flowers) {
      if (Math.hypot(fl.x - tx, fl.y - ty) < 0.36) fl.state = 'frozen';
    }
    if (g.boss && !g.boss.defeated) {
      g.boss.freezeUntil = g.elapsed + 4.5;
      damageBoss(g, spell.dmg, g.boss.x, g.boss.y, '❄ 极寒冰封');
    } else {
      g.scores[pid] = (g.scores[pid] || 0) + Math.max(15, froze * 6);
      addPopup(g, '❄ 极寒冰封!', tx, ty - 0.08, '#ccf5ff');
    }
    return;
  }

  if (spell.id === 'growth') {
    g.rewindUntil = g.elapsed + 1.85;
    g.growthWaves.push({x: tx, y: ty, life: 1.35, maxLife: 1.35});
    g.groundMarks = g.groundMarks.filter(m => m.type === 'frost' && false); // Clear all scorches & frost!
    // Remove slice fragments and restore every original stone/roof/tree smoothly to its home!
    g.pieces = g.pieces.filter(p => !p.isSliceFragment);
    let restored = 0;
    for (const p of g.pieces) {
      if (p.state !== 'intact' || p.sliced) restored++;
      p.w = p.homeW;
      p.h = p.homeH;
      p.sliced = false;
      p.burnTimer = 0;
      p.freezeTimer = 0;
      p.vx = 0; p.vy = 0; p.vAngle = 0;
    }
    for (const fl of g.flowers) fl.state = 'bloom';
    // Bloom extra fresh wildflowers across the meadow!
    const bloomPalette = ['#2d68ff', '#ffffff', '#e85bc8', '#ff4c4c', '#ffe45c'];
    for (let i = 0; i < 14 && g.flowers.length < 130; i++) {
      const fx = 0.04 + Math.random() * 0.92;
      const gy = groundYAt(fx);
      g.flowers.push({
        x: fx, y: clamp(gy + 0.02 + Math.random() * 0.20, 0.68, 0.96),
        r: 3 + Math.random() * 3.8,
        color: bloomPalette[i % bloomPalette.length],
        phase: Math.random() * tau,
        state: 'bloom'
      });
    }
    if (g.boss && !g.boss.defeated && g.playerHp < PLAYER_MAX_HP) {
      g.playerHp = Math.min(PLAYER_MAX_HP, g.playerHp + 18);
      addPopup(g, '🌸 生命复苏 +18 HP', 0.5, 0.72, '#8effa0');
    } else {
      g.scores[pid] = (g.scores[pid] || 0) + Math.max(25, restored * 5);
      addPopup(g, '🌸 时光复苏 · 草原新生!', 0.5, 0.42, '#9bffa8');
    }
    spawnParticles(g, 0.5, 0.62, '#8eff9c', 42, 0.34, -0.10, [3, 7], [0.6, 1.3]);
    g.onSfx?.('growth', pid);
  }
}

function detonateFireball(g, fb) {
  const {tx, ty, pid} = fb;
  g.explosions.push({x: tx, y: ty, color: '#ff6d24', life: 0.72, maxLife: 0.72, big: true});
  g.groundMarks.push({x: tx, y: groundYAt(tx) + 0.02, r: 0.14, type: 'scorch', life: 22});
  g.flash = 0.65;
  g.screenShake = 0.48;
  g.onSfx?.('boom', pid);
  spawnParticles(g, tx, ty, '#ff6d24', 44, 0.46, 0.28, [4, 9], [0.45, 1.0]);
  spawnParticles(g, tx, ty, '#ffe46b', 22, 0.32, -0.06, [3, 7], [0.4, 0.9]);

  let blasted = 0;
  for (const p of g.pieces) {
    const dx = p.x - tx, dy = p.y - ty;
    const d = Math.hypot(dx, dy);
    if (d < 0.26) {
      blasted++;
      const f = (1 - d / 0.26) * 0.62;
      p.state = 'burning';
      p.burnTimer = 5.5 + Math.random() * 3;
      p.freezeTimer = 0;
      p.vx += (dx / (d || 0.01)) * f;
      p.vy -= 0.22 + f * 0.65;
      p.vAngle += (Math.random() - 0.5) * 11;
    }
  }
  for (const fl of g.flowers) {
    if (Math.hypot(fl.x - tx, fl.y - ty) < 0.22) fl.state = 'scorched';
  }
  if (g.boss && !g.boss.defeated && Math.hypot(g.boss.x - tx, g.boss.y - ty) < 0.24) {
    damageBoss(g, SMALL_MAGIC_SPELLS[1].dmg, g.boss.x, g.boss.y, '🔥 爆裂火球');
  } else if (blasted > 0) {
    g.scores[pid] = (g.scores[pid] || 0) + blasted * 12;
    addPopup(g, `🔥 爆裂摧毁 ×${blasted}`, tx, ty - 0.07, '#ffcb6b');
  } else {
    addPopup(g, '🔥 爆裂火球!', tx, ty - 0.07, '#ffcb6b');
  }
}

function getMedallionLayout(w, h) {
  const unit = Math.min(w, h);
  const count = SMALL_MAGIC_SPELLS.length;
  const r = clamp(unit * 0.036, 17, 27);
  const gap = clamp(unit * 0.018, 7, 15);
  const totalW = count * r * 2 + (count - 1) * gap;
  const startX = (w - totalW) * 0.5 + r;
  const cy = clamp(unit * 0.078, 34, 52);
  return {r, gap, startX, cy};
}

function hitTestMedallion(nx, ny, w, h) {
  if (!w || !h) return -1;
  const {r, gap, startX, cy} = getMedallionLayout(w, h);
  const px = nx * w, py = ny * h;
  for (let i = 0; i < SMALL_MAGIC_SPELLS.length; i++) {
    const cx = startX + i * (r * 2 + gap);
    if (Math.hypot(px - cx, py - cy) <= r * 1.32) return i;
  }
  return -1;
}

function updateCameraWizard(g, tracked, id, dt) {
  let wz = g.wizards[id];
  if (!wz) {
    wz = {
      id, aim: {x: 0.5, y: 0.5},
      hist: [], lastCastAt: -9,
      highHold: 0, wideHold: 0, wasDuck: false,
      hoverMedallion: -1, hoverTime: 0,
      gestureLabel: ''
    };
    g.wizards[id] = wz;
  }
  if (!tracked) return;

  const lh = tracked.leftHand?.score >= 0.35 ? tracked.leftHand : null;
  const rh = tracked.rightHand?.score >= 0.35 ? tracked.rightHand : null;
  const ls = tracked.leftShoulder?.score >= 0.35 ? tracked.leftShoulder : null;
  const rs = tracked.rightShoulder?.score >= 0.35 ? tracked.rightShoulder : null;
  const sMidY = ls && rs ? (ls.y + rs.y) * 0.5 : (tracked.center?.y ?? 0.5) - 0.12;
  const torsoW = ls && rs ? Math.max(0.08, Math.abs(rs.x - ls.x)) : 0.16;

  // Player body lean / position for dodging Hyperion Boss attacks
  if (id === 0 && tracked.center) {
    const lean = tracked.gestures?.left ? -0.22 : tracked.gestures?.right ? 0.22 : 0;
    const desired = clamp(tracked.center.x + lean, 0.16, 0.84);
    g.playerX += (desired - g.playerX) * Math.min(1, dt * 8);
  }

  // Aim reticle follows whichever hand is higher
  const dom = (rh && lh) ? (rh.y <= lh.y ? rh : lh) : (rh || lh);
  if (dom) {
    const smooth = 1 - Math.exp(-dt * 16);
    wz.aim.x += (dom.x - wz.aim.x) * smooth;
    wz.aim.y += (dom.y - wz.aim.y) * smooth;
  }

  // Check if player reaches up to touch a spell medallion at the top
  if (dom && dom.y < 0.18 && g.lastSize.w > 0) {
    const idx = hitTestMedallion(dom.x, dom.y, g.lastSize.w, g.lastSize.h);
    if (idx >= 0) {
      if (wz.hoverMedallion === idx) {
        wz.hoverTime += dt;
        if (wz.hoverTime >= 0.28 && g.activeSpell !== idx) {
          g.activeSpell = idx;
          g.onSfx?.('clear', id);
          addPopup(g, `${SMALL_MAGIC_SPELLS[idx].icon} ${SMALL_MAGIC_SPELLS[idx].name}`, dom.x, 0.20, SMALL_MAGIC_SPELLS[idx].color);
          wz.hoverTime = 0;
        }
      } else {
        wz.hoverMedallion = idx;
        wz.hoverTime = 0;
      }
    } else {
      wz.hoverMedallion = -1;
      wz.hoverTime = 0;
    }
  } else {
    wz.hoverMedallion = -1;
    wz.hoverTime = 0;
  }

  // Record recent 0.36s hand trajectory for crisp gesture detection
  wz.hist.push({
    t: g.elapsed,
    lx: lh ? lh.x : null, ly: lh ? lh.y : null,
    rx: rh ? rh.x : null, ry: rh ? rh.y : null
  });
  while (wz.hist.length > 1 && g.elapsed - wz.hist[0].t > 0.36) wz.hist.shift();

  const canCast = g.elapsed - wz.lastCastAt >= 0.72;

  // Gesture 7: Squat-to-Rise -> Growth / Time Rewind (万物复苏)
  const ducking = Boolean(tracked.gestures?.duck);
  if (wz.wasDuck && !ducking && canCast) {
    wz.wasDuck = false;
    wz.lastCastAt = g.elapsed;
    castSpell(g, 'growth', wz.aim.x, wz.aim.y, {playerId: id});
    return;
  }
  wz.wasDuck = ducking;

  if (!canCast) return;

  // Two-hand held gestures (Singularity & Frost)
  if (lh && rh) {
    const handDist = Math.hypot(rh.x - lh.x, rh.y - lh.y);
    const bothHigh = lh.y < sMidY - 0.03 && rh.y < sMidY - 0.03;
    const bothWide = Math.abs(rh.x - lh.x) > torsoW * 2.05 && Math.abs(lh.y - sMidY) < 0.16 && Math.abs(rh.y - sMidY) < 0.16;

    if (bothHigh && handDist < 0.17) {
      wz.highHold += dt;
      if (wz.highHold >= 0.26) {
        wz.highHold = 0;
        wz.lastCastAt = g.elapsed;
        castSpell(g, 'singularity', (lh.x + rh.x) * 0.5, clamp((lh.y + rh.y) * 0.5 + 0.12, 0.24, 0.56), {playerId: id});
        return;
      }
    } else {
      wz.highHold = Math.max(0, wz.highHold - dt * 2);
    }

    if (bothWide) {
      wz.wideHold += dt;
      if (wz.wideHold >= 0.34) {
        wz.wideHold = 0;
        wz.lastCastAt = g.elapsed;
        castSpell(g, 'frost', (lh.x + rh.x) * 0.5, 0.56, {playerId: id});
        return;
      }
    } else {
      wz.wideHold = Math.max(0, wz.wideHold - dt * 2);
    }
  } else {
    wz.highHold = 0;
    wz.wideHold = 0;
  }

  // Dynamic motion gestures from recent 0.36s trajectory
  if (wz.hist.length < 4) return;
  const first = wz.hist[0];
  const last = wz.hist[wz.hist.length - 1];
  const dtWin = Math.max(0.08, last.t - first.t);

  // Measure left & right hand sweeps
  const analyzeHand = key => {
    const xs = key + 'x', ys = key + 'y';
    let pts = [];
    for (const h of wz.hist) if (h[xs] !== null) pts.push({x: h[xs], y: h[ys], t: h.t});
    if (pts.length < 3) return null;
    const a = pts[0], b = pts[pts.length - 1];
    let path = 0;
    for (let i = 1; i < pts.length; i++) path += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    const dx = b.x - a.x, dy = b.y - a.y;
    const span = Math.hypot(dx, dy);
    const speed = path / Math.max(0.08, b.t - a.t);
    return {a, b, dx, dy, span, path, speed};
  };
  const lMove = analyzeHand('l');
  const rMove = analyzeHand('r');

  // Gesture 2: Two hands thrust outward from chest -> Explosion Fireball!
  if (lMove && rMove && first.lx !== null && first.rx !== null && last.lx !== null && last.rx !== null) {
    const startSpread = Math.abs(first.rx - first.lx);
    const endSpread = Math.abs(last.rx - last.lx);
    if (startSpread < 0.24 && endSpread - startSpread > 0.22 && (lMove.speed + rMove.speed) > 1.35) {
      wz.lastCastAt = g.elapsed;
      wz.hist.length = 0;
      const targetX = g.boss && !g.boss.defeated ? g.boss.x : clamp((last.lx + last.rx) * 0.5, 0.16, 0.84);
      const targetY = g.boss && !g.boss.defeated ? g.boss.y : 0.56;
      castSpell(g, 'explosion', targetX, targetY, {playerId: id});
      return;
    }
    // Gesture 4: Both hands waving rapidly -> Fire Tornado!
    if (lMove.speed > 1.25 && rMove.speed > 1.25 && lMove.path > 0.26 && rMove.path > 0.26) {
      wz.lastCastAt = g.elapsed;
      wz.hist.length = 0;
      castSpell(g, 'tornado', clamp((last.lx + last.rx) * 0.5, 0.16, 0.84), 0.58, {playerId: id});
      return;
    }
  }

  // Single-hand dramatic gestures: Zeus's Spear (overhead throw down) or Cleave (fast diagonal/horizontal slash)
  const best = (lMove && rMove) ? (rMove.speed >= lMove.speed ? rMove : lMove) : (rMove || lMove);
  if (best && best.span >= 0.22 && best.speed >= 1.10) {
    // Overhead downward throw -> Zeus's Spear!
    if (best.a.y < sMidY - 0.05 && best.dy > 0.19 && Math.abs(best.dy) > Math.abs(best.dx) * 1.15) {
      wz.lastCastAt = g.elapsed;
      wz.hist.length = 0;
      const aimX = g.boss && !g.boss.defeated ? lerp(best.b.x, g.boss.x, 0.45) : best.b.x;
      const aimY = g.boss && !g.boss.defeated ? g.boss.y : groundYAt(aimX) - 0.06;
      castSpell(g, 'zeus', aimX, aimY, {playerId: id});
      return;
    }
    // Fast diagonal / horizontal slash -> Cleave (or active spell if user touched a non-cleave medallion recently)
    wz.lastCastAt = g.elapsed;
    wz.hist.length = 0;
    const aimX = (best.a.x + best.b.x) * 0.5;
    const aimY = (best.a.y + best.b.y) * 0.5;
    castSpell(g, 'cleave', aimX, aimY, {
      playerId: id,
      x1: best.a.x, y1: best.a.y, x2: best.b.x, y2: best.b.y
    });
  }
}

function updateBoss(g, dt) {
  const b = g.boss;
  if (!b || b.defeated) return;
  const prof = bossProfiles[g.difficulty] || bossProfiles.normal;
  b.hitFlash = Math.max(0, b.hitFlash - dt * 3.5);
  if (b.trailHp > b.hp) b.trailHp = Math.max(b.hp, b.trailHp - dt * 110);

  const frozen = g.elapsed < b.freezeUntil;
  const pace = (b.frenzy ? 1.28 : 1.0) * (frozen ? 0.45 : 1.0);
  // Subtle ominous pacing across the meadow ridge
  b.x = 0.50 + Math.sin(g.elapsed * (b.frenzy ? 0.95 : 0.55)) * 0.14;
  b.y = 0.44 + Math.sin(g.elapsed * 2.2) * 0.014;

  // Update active meteors
  for (let i = b.meteors.length - 1; i >= 0; i--) {
    const m = b.meteors[i];
    m.t += dt * prof.meteorSpeed * pace * 1.45;
    m.x = lerp(m.sx, m.tx, m.t);
    m.y = lerp(m.sy, m.ty, m.t) - Math.sin(m.t * Math.PI) * 0.14;
    if (Math.random() < dt * 28) {
      spawnParticles(g, m.x, m.y, '#ff8e24', 1, 0.08, -0.05, [2, 5], [0.2, 0.4]);
    }
    if (m.t >= 1) {
      b.meteors.splice(i, 1);
      g.explosions.push({x: m.tx, y: m.ty, color: '#ff5e1a', life: 0.5, maxLife: 0.5});
      g.screenShake = 0.34;
      g.onSfx?.('boom');
      // Check if player dodged out of the impact zone!
      if (Math.abs(g.playerX - m.tx) < 0.21) {
        g.playerHp = Math.max(0, g.playerHp - prof.meteorDmg);
        g.playerHitFlash = 1;
        addPopup(g, `☀ 被陨石击中 -${prof.meteorDmg}`, g.playerX, 0.72, '#ff6b6b');
      } else {
        addPopup(g, '✨ 闪避成功!', g.playerX, 0.72, '#8effa4');
        g.scores[0] = (g.scores[0] || 0) + 25;
      }
    }
  }

  // Update active sunbeam sweep
  if (b.beam) {
    b.beam.life -= dt;
    if (!b.beam.hitDone && b.beam.life < b.beam.maxLife * 0.75) {
      b.beam.hitDone = true;
      const inDanger = b.beam.lane === 0 ? g.playerX < 0.52 : g.playerX > 0.48;
      if (inDanger) {
        g.playerHp = Math.max(0, g.playerHp - prof.beamDmg);
        g.playerHitFlash = 1;
        g.screenShake = 0.42;
        addPopup(g, `☀ 炽阳射线 -${prof.beamDmg}`, g.playerX, 0.72, '#ff6b6b');
      } else {
        addPopup(g, '✨ 完美闪避射线!', g.playerX, 0.72, '#8effa4');
        g.scores[0] = (g.scores[0] || 0) + 35;
      }
    }
    if (b.beam.life <= 0) b.beam = null;
  }

  // Windup telegraph -> fire attack
  if (b.windup) {
    if (g.elapsed >= b.windup.fireAt) {
      const w = b.windup;
      b.windup = null;
      if (w.type === 'meteor') {
        const count = b.frenzy ? 2 : 1;
        for (let k = 0; k < count; k++) {
          const targetX = clamp(g.playerX + (k === 1 ? (g.playerX < 0.5 ? 0.22 : -0.22) : 0), 0.18, 0.82);
          b.meteors.push({sx: b.x, sy: b.y - 0.14, tx: targetX, ty: 0.80, x: b.x, y: b.y - 0.14, t: 0});
        }
        g.onSfx?.('fire');
      } else {
        b.beam = {lane: w.lane, life: 0.72, maxLife: 0.72, hitDone: false};
        g.onSfx?.('zap');
        g.onSfx?.('boom');
      }
      b.attackTimer = prof.attackInterval / pace;
    }
  } else {
    b.attackTimer -= dt;
    if (b.attackTimer <= 0) {
      const useBeam = Math.random() < 0.42;
      const lane = g.playerX < 0.5 ? 0 : 1;
      b.windup = {
        type: useBeam ? 'beam' : 'meteor',
        startedAt: g.elapsed,
        fireAt: g.elapsed + (useBeam ? 1.35 : 0.95),
        lane
      };
    }
  }

  if (g.playerHp <= 0 && g.endTimer <= 0) {
    g.endTimer = 1.4;
    g.victory = false;
    g.onSfx?.('miss');
  }
}

function updatePhysics(g, dt) {
  const rewinding = g.elapsed < g.rewindUntil;

  // Fireballs flying toward target
  for (let i = g.fireballs.length - 1; i >= 0; i--) {
    const fb = g.fireballs[i];
    fb.t += dt / fb.dur;
    const f = clamp(fb.t, 0, 1);
    fb.x = lerp(fb.sx, fb.tx, f);
    fb.y = lerp(fb.sy, fb.ty, f) - Math.sin(f * Math.PI) * 0.12;
    spawnParticles(g, fb.x, fb.y, '#ff9c38', 2, 0.10, -0.04, [3, 6], [0.18, 0.35]);
    if (fb.t >= 1) {
      g.fireballs.splice(i, 1);
      detonateFireball(g, fb);
    }
  }

  // Active Black Hole Singularities pulling & orbiting village blocks
  for (let i = g.singularities.length - 1; i >= 0; i--) {
    const s = g.singularities[i];
    s.life -= dt;
    let pulled = 0;
    for (const p of g.pieces) {
      const dx = s.x - p.x, dy = s.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.42) {
        p.state = 'loose';
        const pull = (1 - d / 0.42) * 1.45;
        const nx = dx / (d || 0.01), ny = dy / (d || 0.01);
        // Centripetal pull + swirling tangential orbit!
        p.vx += (nx * pull - ny * pull * 0.85) * dt;
        p.vy += (ny * pull + nx * pull * 0.85) * dt;
        p.vAngle += 6 * dt;
        pulled++;
      }
    }
    if (Math.random() < dt * 36) {
      const a = Math.random() * tau;
      const r = 0.08 + Math.random() * 0.16;
      g.particles.push({
        x: s.x + Math.cos(a) * r, y: s.y + Math.sin(a) * r,
        vx: -Math.cos(a) * 0.25 - Math.sin(a) * 0.16,
        vy: -Math.sin(a) * 0.25 + Math.cos(a) * 0.16,
        gravity: 0, color: Math.random() < 0.4 ? '#f0d4ff' : '#9c4dff',
        size: 2.5 + Math.random() * 3.5, life: 0.38, maxLife: 0.38
      });
    }
    if (s.life <= 0) {
      // Final void implosion flings all orbiting stones skyward!
      g.singularities.splice(i, 1);
      g.explosions.push({x: s.x, y: s.y, color: '#b466ff', life: 0.65, maxLife: 0.65, big: true});
      g.screenShake = 0.42;
      g.flash = 0.45;
      g.onSfx?.('boom', s.pid);
      for (const p of g.pieces) {
        const dx = p.x - s.x, dy = p.y - s.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.30) {
          p.vx += (dx / (d || 0.01)) * 0.55;
          p.vy += (dy / (d || 0.01)) * 0.55 - 0.25;
        }
      }
      if (g.boss && !g.boss.defeated && Math.hypot(g.boss.x - s.x, g.boss.y - s.y) < 0.34) {
        damageBoss(g, SMALL_MAGIC_SPELLS[2].dmg, g.boss.x, g.boss.y, '🌀 奇点坍缩');
      } else if (pulled > 0) {
        g.scores[s.pid] = (g.scores[s.pid] || 0) + pulled * 8;
      }
    }
  }

  // Active Fire Tornadoes sweeping across the meadow
  for (let i = g.tornadoes.length - 1; i >= 0; i--) {
    const tn = g.tornadoes[i];
    tn.life -= dt;
    tn.x = clamp(tn.x + tn.vx * dt, 0.08, 0.92);
    if (tn.x <= 0.09 || tn.x >= 0.91) tn.vx *= -1;
    tn.y = groundYAt(tn.x);
    for (const p of g.pieces) {
      const dx = tn.x - p.x, dy = (tn.y - 0.14) - p.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.19) {
        p.state = 'burning';
        p.burnTimer = 4.5;
        p.vx += (dx * 3.8 + Math.sin(g.elapsed * 16 + p.id) * 0.55) * dt;
        p.vy += (-0.85 + dy * 1.6) * dt;
        p.vAngle += 8 * dt;
      }
    }
    if (Math.random() < dt * 42) {
      const hFrac = Math.random();
      const spread = 0.018 + hFrac * 0.065;
      g.particles.push({
        x: tn.x + (Math.random() - 0.5) * spread * 2,
        y: tn.y - hFrac * 0.34,
        vx: (Math.random() - 0.5) * 0.16,
        vy: -0.22 - Math.random() * 0.16,
        gravity: 0,
        color: Math.random() < 0.55 ? '#ff7b24' : '#ffe073',
        size: 3 + Math.random() * 4.5, life: 0.36, maxLife: 0.36
      });
    }
    if (g.boss && !g.boss.defeated && Math.abs(g.boss.x - tn.x) < 0.16 && Math.random() < dt * 2.5) {
      damageBoss(g, 18, g.boss.x, g.boss.y, '🌪 烈焰龙卷');
    }
    if (tn.life <= 0) g.tornadoes.splice(i, 1);
  }

  // Update every destructible stone, beam, roof, sail, and tree canopy!
  for (const p of g.pieces) {
    if (rewinding) {
      const ease = 1 - Math.exp(-dt * 4.8);
      p.x += (p.homeX - p.x) * ease;
      p.y += (p.homeY - p.y) * ease;
      p.angle += (p.homeAngle - p.angle) * ease;
      if (Math.hypot(p.homeX - p.x, p.homeY - p.y) < 0.005) {
        p.x = p.homeX; p.y = p.homeY; p.angle = p.homeAngle; p.state = 'intact';
      }
      continue;
    }
    if (p.freezeTimer > 0) p.freezeTimer = Math.max(0, p.freezeTimer - dt);
    if (p.burnTimer > 0) {
      p.burnTimer = Math.max(0, p.burnTimer - dt);
      if (Math.random() < dt * 8) {
        spawnParticles(g, p.x, p.y - p.h * 0.3, Math.random() < 0.5 ? '#ff6a1a' : '#ffcf54', 1, 0.05, -0.14, [2, 4.5], [0.25, 0.5]);
      }
      if (p.burnTimer <= 0 && p.state === 'burning') p.state = 'loose';
    }
    if (p.state === 'intact') {
      if (p.kind === 'sail') {
        p.angle += (p.freezeTimer > 0 ? p.spinRate * 0.15 : p.spinRate) * dt;
      }
      continue;
    }
    // Physics-simulated loose / burning / frozen debris
    const grav = p.freezeTimer > 0 ? 0.45 : 0.88;
    p.vy += grav * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.angle += p.vAngle * dt;
    p.vx *= Math.exp(-dt * 0.9);
    p.vAngle *= Math.exp(-dt * 1.4);

    // Bounce off rolling meadow floor
    const floorY = groundYAt(clamp(p.x, 0.02, 0.98)) - p.h * 0.35;
    if (p.y > floorY) {
      p.y = floorY;
      if (Math.abs(p.vy) > 0.06) {
        p.vy = -p.vy * 0.32;
        p.vx *= 0.68;
        p.vAngle *= 0.65;
      } else {
        p.vy = 0;
        p.vx *= 0.82;
        p.vAngle *= 0.7;
      }
    }
    if (p.x < 0.02) { p.x = 0.02; p.vx = Math.abs(p.vx) * 0.5; }
    if (p.x > 0.98) { p.x = 0.98; p.vx = -Math.abs(p.vx) * 0.5; }
  }

  // Visual effect timers
  for (let i = g.slashes.length - 1; i >= 0; i--) {
    g.slashes[i].life -= dt;
    if (g.slashes[i].life <= 0) g.slashes.splice(i, 1);
  }
  for (let i = g.bolts.length - 1; i >= 0; i--) {
    g.bolts[i].life -= dt;
    if (g.bolts[i].life <= 0) g.bolts.splice(i, 1);
  }
  for (let i = g.explosions.length - 1; i >= 0; i--) {
    g.explosions[i].life -= dt;
    if (g.explosions[i].life <= 0) g.explosions.splice(i, 1);
  }
  for (let i = g.frostWaves.length - 1; i >= 0; i--) {
    g.frostWaves[i].life -= dt;
    if (g.frostWaves[i].life <= 0) g.frostWaves.splice(i, 1);
  }
  for (let i = g.growthWaves.length - 1; i >= 0; i--) {
    g.growthWaves[i].life -= dt;
    if (g.growthWaves[i].life <= 0) g.growthWaves.splice(i, 1);
  }
  for (let i = g.groundMarks.length - 1; i >= 0; i--) {
    g.groundMarks[i].life -= dt;
    if (g.groundMarks[i].life <= 0) g.groundMarks.splice(i, 1);
  }
  for (let i = g.particles.length - 1; i >= 0; i--) {
    const pt = g.particles[i];
    pt.vy += pt.gravity * dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.life -= dt;
    if (pt.life <= 0) g.particles.splice(i, 1);
  }
  for (let i = g.popups.length - 1; i >= 0; i--) {
    if (g.elapsed - g.popups[i].at > 1.2) g.popups.splice(i, 1);
  }
}

function drawSkyAndLandscape(ctx, w, h, g) {
  const frenzy = g.boss?.frenzy && !g.boss.defeated;
  const hasVoid = g.singularities.length > 0;
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
  if (frenzy) {
    sky.addColorStop(0, '#3a1428');
    sky.addColorStop(0.5, '#9b3a1d');
    sky.addColorStop(1, '#f4b56a');
  } else if (hasVoid) {
    sky.addColorStop(0, '#181442');
    sky.addColorStop(0.52, '#473680');
    sky.addColorStop(1, '#98a6d4');
  } else {
    sky.addColorStop(0, '#2a5bb8');
    sky.addColorStop(0.52, '#699de0');
    sky.addColorStop(1, '#c8e0f7');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Soft sunlit clouds
  ctx.fillStyle = frenzy ? 'rgba(255,205,155,0.22)' : 'rgba(255,255,255,0.24)';
  for (let i = 0; i < 4; i++) {
    const cx = ((w * (0.15 + i * 0.27) + g.elapsed * (6 + i * 2)) % (w * 1.25)) - w * 0.12;
    const cy = h * (0.14 + (i % 2) * 0.07);
    ctx.beginPath();
    ctx.ellipse(cx, cy, w * 0.11, h * 0.036, 0, 0, tau);
    ctx.ellipse(cx + w * 0.06, cy + h * 0.01, w * 0.07, h * 0.026, 0, 0, tau);
    ctx.fill();
  }

  // Distant Misty Mountain Peak (signature Small Magic landmark!)
  const peakX = w * 0.62, peakY = h * 0.21;
  ctx.fillStyle = frenzy ? 'rgba(130,68,70,0.68)' : 'rgba(155,186,226,0.72)';
  ctx.beginPath();
  ctx.moveTo(w * 0.34, h * 0.68);
  ctx.lineTo(peakX, peakY);
  ctx.lineTo(w * 0.90, h * 0.68);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = frenzy ? 'rgba(255,208,162,0.52)' : 'rgba(238,246,255,0.62)';
  ctx.beginPath();
  ctx.moveTo(peakX, peakY);
  ctx.lineTo(peakX + w * 0.065, peakY + h * 0.13);
  ctx.lineTo(peakX + w * 0.02, peakY + h * 0.11);
  ctx.lineTo(peakX, peakY + h * 0.14);
  ctx.lineTo(peakX - w * 0.03, peakY + h * 0.105);
  ctx.lineTo(peakX - w * 0.06, peakY + h * 0.13);
  ctx.closePath();
  ctx.fill();

  // Far rolling painted hills
  const farGrad = ctx.createLinearGradient(0, h * 0.54, 0, h * 0.85);
  farGrad.addColorStop(0, frenzy ? '#5a6e2e' : '#4fa148');
  farGrad.addColorStop(1, '#265c2e');
  ctx.fillStyle = farGrad;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.66);
  ctx.quadraticCurveTo(w * 0.24, h * 0.55, w * 0.50, h * 0.62);
  ctx.quadraticCurveTo(w * 0.76, h * 0.68, w, h * 0.59);
  ctx.lineTo(w, h); ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Main painted meadow hill matching groundYAt(x)
  const nearGrad = ctx.createLinearGradient(0, h * 0.64, 0, h);
  nearGrad.addColorStop(0, frenzy ? '#7a8a32' : '#73c93f');
  nearGrad.addColorStop(0.55, frenzy ? '#4b5c22' : '#3d9932');
  nearGrad.addColorStop(1, '#1d5724');
  ctx.fillStyle = nearGrad;
  ctx.beginPath();
  ctx.moveTo(0, groundYAt(0) * h);
  for (let i = 1; i <= 32; i++) {
    const x = i / 32;
    ctx.lineTo(x * w, groundYAt(x) * h);
  }
  ctx.lineTo(w, h); ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Winding Warm Tan Dirt Path leading up to the central stone circle
  const pathGrad = ctx.createLinearGradient(0, h * 0.66, 0, h);
  pathGrad.addColorStop(0, '#d7a872');
  pathGrad.addColorStop(1, '#8c6240');
  ctx.fillStyle = pathGrad;
  ctx.beginPath();
  ctx.moveTo(w * 0.485, groundYAt(0.5) * h);
  ctx.bezierCurveTo(w * 0.46, h * 0.78, w * 0.56, h * 0.85, w * 0.64, h);
  ctx.lineTo(w * 0.46, h);
  ctx.bezierCurveTo(w * 0.44, h * 0.86, w * 0.42, h * 0.78, w * 0.515, groundYAt(0.5) * h);
  ctx.closePath();
  ctx.fill();

  // Scorch craters & Frost patches on meadow
  for (const m of g.groundMarks) {
    const alpha = clamp(m.life / 4, 0, 0.78);
    const rx = m.r * w, ry = m.r * h * 0.45;
    const grad = ctx.createRadialGradient(m.x * w, m.y * h, 2, m.x * w, m.y * h, rx);
    if (m.type === 'scorch') {
      grad.addColorStop(0, `rgba(22, 16, 12, ${alpha.toFixed(2)})`);
      grad.addColorStop(0.65, `rgba(54, 34, 20, ${(alpha * 0.55).toFixed(2)})`);
      grad.addColorStop(1, 'rgba(30,20,10,0)');
    } else {
      grad.addColorStop(0, `rgba(210, 246, 255, ${alpha.toFixed(2)})`);
      grad.addColorStop(0.65, `rgba(120, 214, 255, ${(alpha * 0.55).toFixed(2)})`);
      grad.addColorStop(1, 'rgba(120,214,255,0)');
    }
    ctx.save();
    ctx.translate(m.x * w, m.y * h);
    ctx.scale(1, ry / Math.max(1, rx));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, tau);
    ctx.fill();
    ctx.restore();
  }

  // Ambient floating golden fireflies/motes
  ctx.fillStyle = '#ffe98a';
  for (const mt of g.motes) {
    const mx = ((mt.x + g.elapsed * mt.speed) % 1) * w;
    const my = (mt.y + Math.sin(g.elapsed * 1.4 + mt.phase) * 0.02) * h;
    ctx.globalAlpha = 0.45 + 0.45 * Math.sin(g.elapsed * 2.5 + mt.phase);
    ctx.beginPath();
    ctx.arc(mx, my, mt.r, 0, tau);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawPiecesAndFlowers(ctx, w, h, g) {
  // Subtle cyan rune glow at stone circle
  if (!g.boss) {
    const gx = w * 0.5, gy = (groundYAt(0.5) - 0.03) * h;
    const rg = ctx.createRadialGradient(gx, gy, 4, gx, gy, w * 0.095);
    rg.addColorStop(0, 'rgba(130, 236, 255, 0.46)');
    rg.addColorStop(1, 'rgba(70, 180, 255, 0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(gx, gy, w * 0.095, 0, tau);
    ctx.fill();
  }

  // Destructible physics pieces
  for (const p of g.pieces) {
    ctx.save();
    const px = p.x * w, py = p.y * h;
    const pw = p.w * w, ph = p.h * h;
    ctx.translate(px, py);
    ctx.rotate(p.angle);

    let fill = p.color;
    let stroke = p.stroke;
    if (p.freezeTimer > 0) {
      fill = '#b8f0ff';
      stroke = '#56b9e6';
    } else if (p.burnTimer > 0) {
      fill = '#593327';
      stroke = '#ff6b24';
    }

    if (p.kind === 'leaf') {
      const sway = p.state === 'intact' ? Math.sin(g.elapsed * 2.2 + p.id) * 2.5 : 0;
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(sway, 0, pw * 0.5, ph * 0.5, 0, 0, tau);
      ctx.fill();
      ctx.stroke();
    } else if (p.kind === 'roof') {
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-pw * 0.52, ph * 0.48);
      ctx.lineTo(0, -ph * 0.52);
      ctx.lineTo(pw * 0.52, ph * 0.48);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (p.kind === 'sail') {
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.fillRect(-pw * 0.5, -ph, pw, ph);
      ctx.strokeRect(-pw * 0.5, -ph, pw, ph);
      // Cream cloth sail lattice
      ctx.fillStyle = p.freezeTimer > 0 ? '#e3f9ff' : '#f2e8cf';
      ctx.fillRect(pw * 0.25, -ph * 0.92, pw * 1.15, ph * 0.68);
    } else {
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.fillRect(-pw * 0.5, -ph * 0.5, pw, ph);
      ctx.strokeRect(-pw * 0.5, -ph * 0.5, pw, ph);
      if (p.kind === 'rune') {
        ctx.fillStyle = 'rgba(130, 236, 255, 0.72)';
        ctx.fillRect(-pw * 0.14, -ph * 0.28, pw * 0.28, ph * 0.56);
      }
    }
    ctx.restore();
  }

  // Foreground Painted Wildflowers (swaying in the breeze!)
  for (const fl of g.flowers) {
    const sway = Math.sin(g.elapsed * 2.6 + fl.phase) * 2.2;
    const fx = fl.x * w + sway;
    const fy = fl.y * h;
    ctx.fillStyle = fl.state === 'scorched' ? '#3d3126' : fl.state === 'frozen' ? '#c9f4ff' : fl.color;
    ctx.beginPath();
    ctx.arc(fx, fy, fl.r, 0, tau);
    ctx.fill();
    if (fl.state === 'bloom' && fl.color === '#ffffff') {
      ctx.fillStyle = '#ffd94a';
      ctx.beginPath();
      ctx.arc(fx, fy, fl.r * 0.42, 0, tau);
      ctx.fill();
    }
  }
}

function drawBossHyperion(ctx, w, h, unit, g) {
  const b = g.boss;
  if (!b || b.defeated) return;
  const bx = b.x * w, by = b.y * h;
  const s = clamp(unit * 0.165, 58, 122);
  const frozen = g.elapsed < b.freezeUntil;

  // Telegraph Sunbeam warning lane!
  if (b.windup?.type === 'beam') {
    const lx = b.windup.lane === 0 ? 0 : w * 0.5;
    const pulse = 0.22 + 0.18 * Math.sin(g.elapsed * 24);
    ctx.save();
    ctx.fillStyle = `rgba(255, 110, 24, ${pulse.toFixed(3)})`;
    ctx.fillRect(lx, h * 0.14, w * 0.5, h * 0.86);
    ctx.font = `900 ${clamp(unit * 0.04, 15, 24)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff19c';
    ctx.fillText(b.windup.lane === 0 ? '⚠ 快往右闪避！>>>' : '<<< ⚠ 快往左闪避！', lx + w * 0.25, h * 0.68);
    ctx.restore();
  }

  // Active blazing Sunbeam!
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
  // Fiery solar halo behind Hyperion
  const halo = ctx.createRadialGradient(bx, by - s * 0.85, s * 0.15, bx, by - s * 0.85, s * 1.9);
  halo.addColorStop(0, frozen ? 'rgba(170,240,255,0.85)' : 'rgba(255,244,175,0.92)');
  halo.addColorStop(0.45, frozen ? 'rgba(86,195,255,0.4)' : 'rgba(255,115,24,0.48)');
  halo.addColorStop(1, 'rgba(255,80,0,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(bx, by - s * 0.85, s * 1.9, 0, tau);
  ctx.fill();

  // Cracked obsidian rock torso & massive stone shoulders
  const bodyColor = b.hitFlash > 0.2 ? '#fff4d4' : (frozen ? '#4e7994' : '#262028');
  const magmaColor = frozen ? '#9cf2ff' : (b.frenzy ? '#ff4d1a' : '#ff9d2e');
  ctx.fillStyle = bodyColor;
  ctx.strokeStyle = magmaColor;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(bx - s * 0.68, by - s * 0.28);
  ctx.lineTo(bx + s * 0.68, by - s * 0.28);
  ctx.lineTo(bx + s * 0.44, by + s * 0.92);
  ctx.lineTo(bx - s * 0.44, by + s * 0.92);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Glowing magma chest fissures
  ctx.strokeStyle = magmaColor;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(bx - s * 0.25, by - s * 0.12);
  ctx.lineTo(bx, by + s * 0.14);
  ctx.lineTo(bx + s * 0.28, by - s * 0.08);
  ctx.moveTo(bx, by + s * 0.14);
  ctx.lineTo(bx - s * 0.06, by + s * 0.56);
  ctx.stroke();

  // Floating obsidian arms (raise dramatically during windup!)
  const lift = b.windup ? -s * 0.55 : Math.sin(g.elapsed * 3) * s * 0.08;
  for (const dir of [-1, 1]) {
    ctx.fillStyle = bodyColor;
    ctx.strokeStyle = magmaColor;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(bx + dir * s * 0.86 - s * 0.18, by - s * 0.15 + lift, s * 0.36, s * 0.82, 8);
    ctx.fill();
    ctx.stroke();
  }

  // Miniature Blazing Sun Head + Rotating Corona Ring!
  const sunY = by - s * 0.82;
  const sunR = s * 0.40 * (1 + Math.sin(g.elapsed * 10) * 0.05);
  ctx.strokeStyle = magmaColor;
  ctx.lineWidth = 3;
  for (let i = 0; i < 12; i++) {
    const a = g.elapsed * (b.frenzy ? 1.8 : 0.8) + (tau * i) / 12;
    ctx.beginPath();
    ctx.moveTo(bx + Math.cos(a) * sunR * 1.12, sunY + Math.sin(a) * sunR * 1.12);
    ctx.lineTo(bx + Math.cos(a) * sunR * 1.52, sunY + Math.sin(a) * sunR * 1.52);
    ctx.stroke();
  }
  ellipse(ctx, bx, sunY, sunR, sunR, frozen ? '#ccf6ff' : '#fff6b8', magmaColor);
  ctx.restore();

  // Incoming Solar Meteors (can be sliced with Cleave or dodged!)
  for (const m of b.meteors) {
    const mx = m.x * w, my = m.y * h;
    const mr = clamp(unit * (0.024 + m.t * 0.032), 11, 34);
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
  // Active Black Hole Singularities
  for (const s of g.singularities) {
    const sx = s.x * w, sy = s.y * h;
    const scale = Math.min(1, s.life * 2.5, (s.maxLife - s.life) * 3.5);
    const r = clamp(unit * 0.075, 28, 56) * scale;
    ctx.save();
    const glow = ctx.createRadialGradient(sx, sy, r * 0.3, sx, sy, r * 2.6);
    glow.addColorStop(0, '#10031f');
    glow.addColorStop(0.42, 'rgba(130, 52, 255, 0.78)');
    glow.addColorStop(1, 'rgba(130, 52, 255, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sx, sy, r * 2.6, 0, tau);
    ctx.fill();
    // Swirling tilted accretion ring
    ctx.translate(sx, sy);
    ctx.rotate(g.elapsed * 3.2);
    ctx.strokeStyle = '#e0b3ff';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.9, r * 0.56, 0, 0, tau);
    ctx.stroke();
    ctx.rotate(-g.elapsed * 5.2);
    ctx.strokeStyle = '#8b3dff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.5, r * 0.42, 0.7, 0, tau);
    ctx.stroke();
    ellipse(ctx, 0, 0, r * 0.72, r * 0.72, '#070210', '#d39bff');
    ctx.restore();
  }

  // Active Fire Tornadoes
  for (const tn of g.tornadoes) {
    const tx = tn.x * w, ty = tn.y * h;
    const height = h * 0.42;
    ctx.save();
    for (let i = 0; i < 14; i++) {
      const f = i / 13;
      const rw = unit * (0.025 + f * 0.115);
      const ry = ty - f * height;
      const rx = tx + Math.sin(g.elapsed * 14 + i * 0.9) * rw * 0.26;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(255, 118, 28, 0.72)' : 'rgba(255, 220, 110, 0.78)';
      ctx.lineWidth = Math.max(2.5, (1 - f * 0.4) * 7);
      ctx.beginPath();
      ctx.ellipse(rx, ry, rw, rw * 0.28, 0, 0, tau);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Flying Fireballs
  for (const fb of g.fireballs) {
    const fx = fb.x * w, fy = fb.y * h;
    const r = clamp(unit * 0.036, 14, 28);
    const grad = ctx.createRadialGradient(fx, fy, 2, fx, fy, r * 2.2);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.35, '#ffbe3d');
    grad.addColorStop(0.75, '#ff5500bb');
    grad.addColorStop(1, 'rgba(255,60,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(fx, fy, r * 2.2, 0, tau);
    ctx.fill();
  }

  // Zeus Lightning Spears
  for (const b of g.bolts) {
    const t = b.life / b.maxLife;
    const bx = b.x * w, by = b.y * h;
    ctx.save();
    ctx.lineCap = 'round';
    const segs = 10;
    const pts = [[bx + (Math.sin(b.x * 40) * w * 0.04), 0]];
    for (let i = 1; i < segs; i++) {
      const f = i / segs;
      pts.push([lerp(pts[0][0], bx, f) + Math.sin(i * 6 + g.elapsed * 32) * 18, by * f]);
    }
    pts.push([bx, by]);
    const drawLine = (col, lw, a) => {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.globalAlpha = a * t;
      ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    };
    drawLine('#38d4ff', 22, 0.42);
    drawLine('#a6f7ff', 10, 0.85);
    drawLine('#ffffff', 4, 1);
    ctx.restore();
  }

  // Anime Cleave Slash Lines (裂空斩)
  for (const sl of g.slashes) {
    const t = sl.life / sl.maxLife;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.globalAlpha = t;
    ctx.strokeStyle = '#3ad8ff';
    ctx.lineWidth = Math.max(4, unit * 0.032 * t);
    ctx.beginPath();
    ctx.moveTo(sl.x1 * w, sl.y1 * h);
    ctx.lineTo(sl.x2 * w, sl.y2 * h);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, unit * 0.011 * t);
    ctx.beginPath();
    ctx.moveTo(sl.x1 * w, sl.y1 * h);
    ctx.lineTo(sl.x2 * w, sl.y2 * h);
    ctx.stroke();
    ctx.restore();
  }

  // Frost & Growth Expanding Waves
  for (const fw of g.frostWaves) {
    const t = 1 - fw.life / fw.maxLife;
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.85;
    ctx.strokeStyle = '#ccf5ff';
    ctx.lineWidth = Math.max(3, (1 - t) * 14);
    ctx.beginPath();
    ctx.arc(fw.x * w, fw.y * h, unit * (0.05 + t * 0.55), 0, tau);
    ctx.stroke();
    ctx.restore();
  }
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

  // Explosions & Sparks
  for (const ex of g.explosions) {
    const t = 1 - ex.life / ex.maxLife;
    const rad = unit * (0.05 + t * (ex.big ? 0.34 : 0.22));
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, (1 - t) * 12);
    ctx.beginPath();
    ctx.arc(ex.x * w, ex.y * h, rad, 0, tau);
    ctx.stroke();
    ctx.strokeStyle = ex.color;
    ctx.lineWidth = Math.max(2, (1 - t) * 20);
    ctx.globalAlpha = (1 - t) * 0.52;
    ctx.beginPath();
    ctx.arc(ex.x * w, ex.y * h, rad * 1.15, 0, tau);
    ctx.stroke();
    ctx.restore();
  }
  for (const pt of g.particles) {
    ctx.save();
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x * w, pt.y * h, pt.size, 0, tau);
    ctx.fill();
    ctx.restore();
  }
}

function drawCrookedStaffAndReticle(ctx, w, h, unit, g) {
  const activeSpell = SMALL_MAGIC_SPELLS[g.activeSpell] || SMALL_MAGIC_SPELLS[0];
  const primaryAim = g.wizards[0]?.aim || g.demoAim;

  // First-person crooked wooden wizard staff in bottom-right foreground (iconic Small Magic look!)
  const swayX = (primaryAim.x - 0.5) * w * 0.08 + Math.sin(g.elapsed * 2.2) * 5;
  const swayY = (primaryAim.y - 0.5) * h * 0.06 + Math.cos(g.elapsed * 2.6) * 4;
  const baseX = w * 0.84 + swayX * 0.4;
  const baseY = h * 1.04;
  const tipX = w * 0.78 + swayX;
  const tipY = h * 0.66 + swayY;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Crooked wooden shaft
  ctx.strokeStyle = '#472a15';
  ctx.lineWidth = clamp(unit * 0.024, 10, 18);
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.quadraticCurveTo(w * 0.81 + swayX * 0.6, h * 0.84, tipX, tipY);
  ctx.quadraticCurveTo(tipX - 18, tipY - 22, tipX + 8, tipY - 34);
  ctx.stroke();

  ctx.strokeStyle = '#8b5a32';
  ctx.lineWidth = clamp(unit * 0.012, 5, 9);
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.quadraticCurveTo(w * 0.81 + swayX * 0.6, h * 0.84, tipX, tipY);
  ctx.quadraticCurveTo(tipX - 18, tipY - 22, tipX + 8, tipY - 34);
  ctx.stroke();

  // Glowing elemental crystal inside the staff crook
  const crystalX = tipX + 4, crystalY = tipY - 20;
  const flare = 1 + g.staffFlare * 0.75 + Math.sin(g.elapsed * 8) * 0.08;
  const cr = clamp(unit * 0.024, 10, 18) * flare;
  const cGrad = ctx.createRadialGradient(crystalX, crystalY, 2, crystalX, crystalY, cr * 2.6);
  cGrad.addColorStop(0, '#ffffff');
  cGrad.addColorStop(0.35, activeSpell.glow);
  cGrad.addColorStop(0.7, activeSpell.color + 'aa');
  cGrad.addColorStop(1, activeSpell.color + '00');
  ctx.fillStyle = cGrad;
  ctx.beginPath();
  ctx.arc(crystalX, crystalY, cr * 2.6, 0, tau);
  ctx.fill();
  ellipse(ctx, crystalX, crystalY, cr * 0.55, cr * 0.55, '#fff9db', activeSpell.color);
  ctx.restore();

  // Arcane Aim Reticle (and active drag-slash preview in demo mode)
  const rx = primaryAim.x * w, ry = primaryAim.y * h;
  const rr = clamp(unit * 0.028, 12, 22);
  ctx.save();
  ctx.strokeStyle = activeSpell.color;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.82;
  ctx.beginPath();
  ctx.arc(rx, ry, rr, 0, tau);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(rx, ry, 3, 0, tau);
  ctx.fill();
  if (g.dragStart && g.dragCurr) {
    ctx.strokeStyle = '#a8f8ff';
    ctx.lineWidth = 3;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(g.dragStart.x * w, g.dragStart.y * h);
    ctx.lineTo(g.dragCurr.x * w, g.dragCurr.y * h);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHud(ctx, w, h, unit, g) {
  const {r, gap, startX, cy} = getMedallionLayout(w, h);
  const fz = clamp(unit * 0.024, 11, 15);

  // 7 Small Magic Circular Spell Medallions along top center!
  for (let i = 0; i < SMALL_MAGIC_SPELLS.length; i++) {
    const sp = SMALL_MAGIC_SPELLS[i];
    const cx = startX + i * (r * 2 + gap);
    const active = i === g.activeSpell;
    ctx.save();
    if (active) {
      const glow = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 1.55);
      glow.addColorStop(0, sp.color + 'aa');
      glow.addColorStop(1, sp.color + '00');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.55, 0, tau);
      ctx.fill();
    }
    ctx.lineWidth = active ? 3 : 1.8;
    ellipse(ctx, cx, cy, r, r, active ? 'rgba(26, 22, 42, 0.94)' : 'rgba(18, 22, 34, 0.72)', active ? '#ffe975' : 'rgba(255,255,255,0.34)');
    ctx.font = `700 ${Math.round(r * 0.95)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(sp.icon, cx, cy + 1);
    // Tiny key badge
    ctx.font = `800 ${Math.max(9, Math.round(r * 0.44))}px system-ui, sans-serif`;
    ctx.fillStyle = active ? '#ffe975' : 'rgba(255,255,255,0.68)';
    ctx.fillText(sp.key, cx, cy + r + 9);
    ctx.restore();
  }

  // Top-left Score & Timer pill
  const pad = clamp(unit * 0.022, 10, 18);
  const remain = Math.max(0, Math.ceil((g.mode === 'boss' ? BOSS_SECONDS : SANDBOX_SECONDS) - g.elapsed));
  const totalScore = g.scores.reduce((a, b) => a + b, 0);
  const leftText = g.mode === 'boss'
    ? `HP ${Math.ceil(g.playerHp)} · ${remain}s`
    : `✨ ${totalScore} 分 · ${remain}s`;
  ctx.save();
  ctx.font = `800 ${fz}px system-ui, "PingFang SC", sans-serif`;
  const lw = ctx.measureText(leftText).width + 24;
  panel(ctx, pad, pad, lw, 30, 15, 'rgba(16, 18, 30, 0.78)', g.playerHitFlash > 0.2 ? '#ff5e5e' : 'rgba(255,255,255,0.28)');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = g.playerHp <= 30 ? '#ff7b7b' : '#fff8e8';
  ctx.fillText(leftText, pad + 12, pad + 15);
  ctx.restore();

  // Boss HP Bar right below medallions in Boss mode
  if (g.boss && !g.boss.defeated) {
    const b = g.boss;
    const bw = clamp(w * 0.46, 200, 420);
    const bh = 14;
    const bx = (w - bw) * 0.5;
    const by = cy + r + 38;
    ctx.save();
    ctx.font = `800 ${clamp(unit * 0.025, 11, 15)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff5cc';
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur = 4;
    ctx.fillText(`☀ ${b.name}  (${Math.ceil(b.hp)} / ${b.maxHp})`, w * 0.5, by - 4);
    ctx.shadowBlur = 0;
    panel(ctx, bx, by + 6, bw, bh, 7, 'rgba(24, 12, 16, 0.85)', '#ffaa38');
    const hpFrac = clamp(b.hp / b.maxHp, 0, 1);
    const trailFrac = clamp(b.trailHp / b.maxHp, hpFrac, 1);
    if (trailFrac > hpFrac) panel(ctx, bx + 2, by + 8, Math.max(4, (bw - 4) * trailFrac), bh - 4, 5, '#c81b3a');
    if (hpFrac > 0) panel(ctx, bx + 2, by + 8, Math.max(4, (bw - 4) * hpFrac), bh - 4, 5, b.frenzy ? '#ff4e1a' : '#ffaa24');
    ctx.restore();

    // Player dodge stance indicator along bottom in Boss mode
    const px = g.playerX * w, py = h - clamp(unit * 0.13, 46, 72);
    ctx.save();
    ellipse(ctx, px, py, 16, 7, 'rgba(110, 232, 255, 0.45)', '#9ff7ff');
    ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#dffaff';
    ctx.fillText('法师站位', px, py - 14);
    ctx.restore();
  }

  // Compact bottom active-spell & gesture hint pill
  const active = SMALL_MAGIC_SPELLS[g.activeSpell] || SMALL_MAGIC_SPELLS[0];
  const hint = `${active.icon} ${active.name}（${active.gesture}） · 挥手/点击施法 · 下蹲或 R 复苏草原`;
  ctx.save();
  ctx.font = `700 ${clamp(unit * 0.022, 10, 13)}px system-ui, "PingFang SC", sans-serif`;
  const hw = Math.min(w - 24, ctx.measureText(hint).width + 26);
  const hx = (w - hw) * 0.5;
  const hy = h - 34;
  panel(ctx, hx, hy, hw, 26, 13, 'rgba(14, 18, 30, 0.78)', active.color + '88');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f5f8ff';
  ctx.fillText(hint, w * 0.5, hy + 13, hw - 16);
  ctx.restore();

  // Floating Spell & Damage Popups
  for (const pop of g.popups) {
    const age = g.elapsed - pop.at;
    const t = clamp(age / 1.2, 0, 1);
    const px = pop.x * w;
    const py = pop.y * h - unit * 0.08 * t;
    ctx.save();
    ctx.globalAlpha = 1 - t * t;
    ctx.font = `900 ${clamp(unit * 0.044, 16, 28)}px system-ui, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(16, 12, 28, 0.85)';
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
    const count = clamp(Number(options.players) || 1, 1, 4);
    const world = buildMeadowWorld(mode === 'boss');
    game = {
      mode,
      difficulty,
      elapsed: 0,
      finished: false,
      endTimer: 0,
      victory: true,
      hitStop: 0,
      flash: 0,
      screenShake: 0,
      staffFlare: 0,
      staffColor: SMALL_MAGIC_SPELLS[0].color,
      activeSpell: 0,
      lastCastSpell: SMALL_MAGIC_SPELLS[0],
      lastCastAt: -9,
      castsTotal: 0,
      rewindUntil: -9,
      playerX: 0.5,
      playerHp: PLAYER_MAX_HP,
      playerHitFlash: 0,
      scores: Array(count).fill(0),
      wizards: [],
      demoAim: {x: 0.5, y: 0.5},
      dragStart: null,
      dragCurr: null,
      lastSize: {w: 1280, h: 720},
      pieces: world.pieces,
      flowers: world.flowers,
      motes: world.motes,
      nextId: world.nextId,
      boss: mode === 'boss' ? makeBoss(difficulty) : null,
      slashes: [],
      fireballs: [],
      singularities: [],
      tornadoes: [],
      bolts: [],
      explosions: [],
      frostWaves: [],
      growthWaves: [],
      groundMarks: [],
      particles: [],
      popups: [],
      onSfx: options.onSfx,
      onFinish: options.onFinish
    };
  },

  update({dt, players = [], cameraVisible = false}) {
    const g = game;
    if (!g || g.finished) return;
    const rawStep = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    g.flash = Math.max(0, g.flash - rawStep * 2.4);
    g.screenShake = Math.max(0, g.screenShake - rawStep * 2.6);
    g.staffFlare = Math.max(0, g.staffFlare - rawStep * 3.0);
    g.playerHitFlash = Math.max(0, g.playerHitFlash - rawStep * 3.0);

    // Brief anime hit-stop on Cleave slash
    if (g.hitStop > 0) {
      g.hitStop -= rawStep;
      return;
    }

    const step = rawStep;
    g.elapsed += step;

    if (cameraVisible) {
      const count = g.scores.length;
      for (let i = 0; i < count; i++) {
        updateCameraWizard(g, players[i] || null, i, step);
      }
    }

    updatePhysics(g, step);
    if (g.boss) updateBoss(g, step);

    // Round end handling (Boss victory/defeat or Sandbox timer complete)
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

  draw(ctx, {w, h}) {
    const g = game;
    if (!g || !w || !h) return;
    g.lastSize = {w, h};
    const unit = Math.min(w, h);
    ctx.save();

    if (g.screenShake > 0.01) {
      const mag = g.screenShake * unit * 0.025;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    drawSkyAndLandscape(ctx, w, h, g);
    drawPiecesAndFlowers(ctx, w, h, g);
    if (g.boss) drawBossHyperion(ctx, w, h, unit, g);
    drawSpellEffects(ctx, w, h, unit, g);
    drawCrookedStaffAndReticle(ctx, w, h, unit, g);

    if (g.flash > 0.02) {
      ctx.fillStyle = `rgba(255, 252, 232, ${(g.flash * 0.42).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
    if (g.playerHitFlash > 0.02) {
      ctx.fillStyle = `rgba(255, 55, 35, ${(g.playerHitFlash * 0.28).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    drawHud(ctx, w, h, unit, g);
    ctx.restore();
  },

  pointer(x, y, id = 0, down = false, up = false) {
    const g = game;
    if (!g || g.finished) return;
    const nx = clamp(x, 0.03, 0.97);
    const ny = clamp(y, 0.05, 0.95);
    g.demoAim = {x: nx, y: ny};

    if (down) {
      const med = hitTestMedallion(nx, ny, g.lastSize.w, g.lastSize.h);
      if (med >= 0) {
        g.activeSpell = med;
        g.onSfx?.('clear', id);
        if (SMALL_MAGIC_SPELLS[med].id === 'growth') {
          castSpell(g, 'growth', 0.5, 0.56, {playerId: id});
        }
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
      const dist = Math.hypot(nx - st.x, ny - st.y);
      const active = SMALL_MAGIC_SPELLS[g.activeSpell] || SMALL_MAGIC_SPELLS[0];
      if (dist >= 0.11 && (active.id === 'cleave' || dist >= 0.18)) {
        castSpell(g, 'cleave', (st.x + nx) * 0.5, (st.y + ny) * 0.5, {
          playerId: id, x1: st.x, y1: st.y, x2: nx, y2: ny
        });
      } else {
        castSpell(g, active.id, nx, ny, {playerId: id});
      }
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
      castSpell(g, 'growth', 0.5, 0.55, {playerId: id});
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
    const tx = g.boss && !g.boss.defeated ? g.boss.x : g.demoAim.x;
    const ty = g.boss && !g.boss.defeated ? g.boss.y : g.demoAim.y;
    castSpell(g, active.id, tx, ty, {playerId: id});
  },

  get scores() {
    return game ? [...game.scores] : [];
  },

  stop() {
    game = null;
  }
};
