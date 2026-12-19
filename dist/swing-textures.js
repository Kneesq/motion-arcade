// Procedural PBR CanvasTexture generator for Sky Swing Three.js renderer (dist/swing-3d.js).
// Generates seamless tiled Albedo (map), RoughnessMap, BumpMap, and EmissiveMap textures
// so asphalt, wet puddles, sidewalks, skyscrapers, bark, cliffs, and water have rich realism
// without any external texture downloads.
import * as THREE from './vendor/three/three.module.js';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Fast deterministic PRNG so textures look richly organic and consistent
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function configureTex(canvas, {srgb = false, repeatX = 1, repeatY = 1, anisotropy = 8} = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createAsphaltTextures(anisotropy = 8) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const bmpC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const rCtx = rghC.getContext('2d');
  const bCtx = bmpC.getContext('2d');
  const rand = mulberry32(1017);

  // Base weathered dark asphalt + dry high roughness (~0.88) + mid bump
  cCtx.fillStyle = '#24272d';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(224,224,224)';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, size, size);

  // Subtle longitudinal tire-wear polish tracks across 4 traffic lanes
  for (const lx of [0.16, 0.36, 0.64, 0.84]) {
    const cx = lx * size;
    const g = cCtx.createLinearGradient(cx - 28, 0, cx + 28, 0);
    g.addColorStop(0, 'rgba(14,16,20,0)');
    g.addColorStop(0.5, 'rgba(12,14,18,0.28)');
    g.addColorStop(1, 'rgba(14,16,20,0)');
    cCtx.fillStyle = g;
    cCtx.fillRect(cx - 28, 0, 56, size);

    const rg = rCtx.createLinearGradient(cx - 24, 0, cx + 24, 0);
    rg.addColorStop(0, 'rgba(170,170,170,0)');
    rg.addColorStop(0.5, 'rgba(155,155,155,0.55)');
    rg.addColorStop(1, 'rgba(170,170,170,0)');
    rCtx.fillStyle = rg;
    rCtx.fillRect(cx - 24, 0, 48, size);
  }

  // Fine asphalt stone aggregate grain (color + roughness + bump)
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 2.2;
    const v = 24 + Math.floor(rand() * 34);
    cCtx.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
    cCtx.fillRect(x, y, w, w);
    const bv = 92 + Math.floor(rand() * 76);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, w, w);
  }

  // Subtle asphalt tar cracks
  cCtx.strokeStyle = 'rgba(12,13,16,0.55)';
  bCtx.strokeStyle = 'rgb(45,45,45)';
  cCtx.lineWidth = 1.4;
  bCtx.lineWidth = 1.6;
  for (let k = 0; k < 6; k++) {
    let x = rand() * size, y = rand() * size;
    cCtx.beginPath(); bCtx.beginPath();
    cCtx.moveTo(x, y); bCtx.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      x += (rand() - 0.5) * 44;
      y += 14 + rand() * 24;
      cCtx.lineTo(x, y); bCtx.lineTo(x, y);
    }
    cCtx.stroke(); bCtx.stroke();
  }

  // Painted double-yellow center divider & crisp white dashed lane dividers
  cCtx.fillStyle = '#d4a634';
  cCtx.fillRect(size * 0.486, 0, size * 0.010, size);
  cCtx.fillRect(size * 0.504, 0, size * 0.010, size);
  cCtx.fillStyle = 'rgba(226, 232, 238, 0.80)';
  for (const lx of [0.25, 0.75]) {
    for (let dy = 24; dy < size; dy += 128) {
      cCtx.fillRect(size * lx - 4, dy, 8, 62);
    }
  }
  // Subtle gutter edge white lines
  cCtx.fillStyle = 'rgba(215, 222, 230, 0.45)';
  cCtx.fillRect(size * 0.025, 0, 5, size);
  cCtx.fillRect(size * 0.965, 0, 5, size);

  // Subtle pedestrian crosswalk stripe band at top of tile (repeats cleanly every block!)
  cCtx.fillStyle = 'rgba(224, 228, 232, 0.52)';
  for (let cx = 36; cx < size - 36; cx += 48) {
    cCtx.fillRect(cx, 8, 26, 42);
  }

  // Organic damp rain puddles (low roughness 0.06-0.14 + slightly darker wet asphalt + flat smooth bump!)
  const puddles = [
    {x: 0.34, y: 0.30, rx: 64, ry: 95, rot: 0.25},
    {x: 0.68, y: 0.58, rx: 72, ry: 108, rot: -0.18},
    {x: 0.20, y: 0.78, rx: 52, ry: 74, rot: 0.40},
    {x: 0.54, y: 0.16, rx: 48, ry: 68, rot: -0.32}
  ];
  for (const pd of puddles) {
    const px = pd.x * size, py = pd.y * size;
    // Wet darkening on albedo
    cCtx.save();
    cCtx.translate(px, py);
    cCtx.rotate(pd.rot);
    const cg = cCtx.createRadialGradient(0, 0, 8, 0, 0, Math.max(pd.rx, pd.ry));
    cg.addColorStop(0, 'rgba(8, 10, 14, 0.44)');
    cg.addColorStop(0.68, 'rgba(10, 12, 16, 0.26)');
    cg.addColorStop(1, 'rgba(10, 12, 16, 0)');
    cCtx.fillStyle = cg;
    cCtx.scale(pd.rx / Math.max(pd.rx, pd.ry), pd.ry / Math.max(pd.rx, pd.ry));
    cCtx.beginPath(); cCtx.arc(0, 0, Math.max(pd.rx, pd.ry), 0, Math.PI * 2); cCtx.fill();
    cCtx.restore();

    // Mirror-smooth puddle core in roughnessMap (rgb 16 -> roughness ~0.06!)
    rCtx.save();
    rCtx.translate(px, py);
    rCtx.rotate(pd.rot);
    const maxR = Math.max(pd.rx, pd.ry);
    const rg = rCtx.createRadialGradient(0, 0, 6, 0, 0, maxR);
    rg.addColorStop(0, 'rgba(16, 16, 16, 0.98)');
    rg.addColorStop(0.58, 'rgba(32, 32, 32, 0.92)');
    rg.addColorStop(0.84, 'rgba(120, 120, 120, 0.65)');
    rg.addColorStop(1, 'rgba(220, 220, 220, 0)');
    rCtx.fillStyle = rg;
    rCtx.scale(pd.rx / maxR, pd.ry / maxR);
    rCtx.beginPath(); rCtx.arc(0, 0, maxR, 0, Math.PI * 2); rCtx.fill();
    rCtx.restore();

    // Smooth water surface inside bumpMap
    bCtx.save();
    bCtx.translate(px, py);
    bCtx.rotate(pd.rot);
    const bg = bCtx.createRadialGradient(0, 0, 6, 0, 0, maxR);
    bg.addColorStop(0, 'rgba(128, 128, 128, 0.96)');
    bg.addColorStop(0.7, 'rgba(128, 128, 128, 0.72)');
    bg.addColorStop(1, 'rgba(128, 128, 128, 0)');
    bCtx.fillStyle = bg;
    bCtx.scale(pd.rx / maxR, pd.ry / maxR);
    bCtx.beginPath(); bCtx.arc(0, 0, maxR, 0, Math.PI * 2); bCtx.fill();
    bCtx.restore();
  }

  return {
    map: configureTex(colC, {srgb: true, repeatX: 1, repeatY: 10, anisotropy}),
    roughnessMap: configureTex(rghC, {srgb: false, repeatX: 1, repeatY: 10, anisotropy}),
    bumpMap: configureTex(bmpC, {srgb: false, repeatX: 1, repeatY: 10, anisotropy})
  };
}

export function createSidewalkTextures(anisotropy = 8) {
  const size = 256;
  const colC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const bmpC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const rCtx = rghC.getContext('2d');
  const bCtx = bmpC.getContext('2d');
  const rand = mulberry32(2041);

  cCtx.fillStyle = '#8b8782';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(214,214,214)';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(142,142,142)';
  bCtx.fillRect(0, 0, size, size);

  // Subtle concrete slab tonal variation + speckle
  const tile = 64;
  for (let gy = 0; gy < size; gy += tile) {
    for (let gx = 0; gx < size; gx += tile) {
      const d = Math.floor((rand() - 0.5) * 16);
      cCtx.fillStyle = `rgb(${138 + d},${134 + d},${129 + d})`;
      cCtx.fillRect(gx + 2, gy + 2, tile - 4, tile - 4);
      const rv = 195 + Math.floor(rand() * 35);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(gx + 2, gy + 2, tile - 4, tile - 4);
    }
  }
  for (let i = 0; i < 1800; i++) {
    const x = rand() * size, y = rand() * size;
    const v = 100 + Math.floor(rand() * 65);
    cCtx.fillStyle = `rgba(${v},${v},${v},0.22)`;
    cCtx.fillRect(x, y, 2, 2);
    const bv = 110 + Math.floor(rand() * 56);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, 2, 2);
  }
  // Slab expansion joints
  cCtx.strokeStyle = 'rgba(42,40,38,0.65)';
  bCtx.strokeStyle = 'rgb(40,40,40)';
  cCtx.lineWidth = 2.5;
  bCtx.lineWidth = 3;
  for (let g = 0; g <= size; g += tile) {
    cCtx.beginPath(); cCtx.moveTo(g, 0); cCtx.lineTo(g, size); cCtx.stroke();
    cCtx.beginPath(); cCtx.moveTo(0, g); cCtx.lineTo(size, g); cCtx.stroke();
    bCtx.beginPath(); bCtx.moveTo(g, 0); bCtx.lineTo(g, size); bCtx.stroke();
    bCtx.beginPath(); bCtx.moveTo(0, g); bCtx.lineTo(size, g); bCtx.stroke();
  }

  return {
    map: configureTex(colC, {srgb: true, repeatX: 1, repeatY: 16, anisotropy}),
    roughnessMap: configureTex(rghC, {srgb: false, repeatX: 1, repeatY: 16, anisotropy}),
    bumpMap: configureTex(bmpC, {srgb: false, repeatX: 1, repeatY: 16, anisotropy})
  };
}

export function createBuildingTextureSet(variant, anisotropy = 8) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const bmpC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const rCtx = rghC.getContext('2d');
  const bCtx = bmpC.getContext('2d');
  const rand = mulberry32(4100 + variant * 197);

  // 4 moody Manhattan/GTA architectural facades with pure dark-gray reflective glass (zero lit interiors):
  // 0: Charcoal Steel & Deep Gray Glass Curtain Wall
  // 1: Warm Limestone / Sandstone Midtown Tower with Dark Gray Glass
  // 2: Weathered Dark Brownstone / Brick with Deep Gray Glass
  // 3: Modern Dark Slate-Aluminum Glass High-Rise
  const styles = [
    {wall: '#20242a', trim: '#383e46', brick: false, glass: true, wallRough: 90, cols: 8, rows: 12},
    {wall: '#6e5e4e', trim: '#8a7a6a', brick: false, glass: false, wallRough: 210, cols: 7, rows: 11},
    {wall: '#4d3e34', trim: '#69584c', brick: true, glass: false, wallRough: 226, cols: 6, rows: 10},
    {wall: '#323842', trim: '#4e5662', brick: false, glass: true, wallRough: 98, cols: 8, rows: 13}
  ];
  const st = styles[variant % styles.length];

  cCtx.fillStyle = st.wall;
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = `rgb(${st.wallRough},${st.wallRough},${st.wallRough})`;
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(172,172,172)';
  bCtx.fillRect(0, 0, size, size);

  // Architectural wall weathering / stone & brick courses
  if (st.brick) {
    for (let by = 0; by < size; by += 10) {
      const off = (Math.floor(by / 10) % 2) * 12;
      for (let bx = -12; bx < size; bx += 24) {
        const d = Math.floor((rand() - 0.5) * 16);
        cCtx.fillStyle = `rgb(${78 + d},${63 + Math.floor(d * 0.8)},${53 + Math.floor(d * 0.7)})`;
        cCtx.fillRect(bx + off + 1, by + 1, 22, 8);
      }
      bCtx.fillStyle = 'rgb(96,96,96)';
      bCtx.fillRect(0, by, size, 1.5);
    }
  } else {
    for (let i = 0; i < 2400; i++) {
      const x = rand() * size, y = rand() * size;
      const a = 0.03 + rand() * 0.06;
      cCtx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      cCtx.fillRect(x, y, 3, 3);
      const bv = 140 + Math.floor(rand() * 38);
      bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bCtx.fillRect(x, y, 2, 2);
    }
  }

  // Structural vertical pilasters & horizontal floor cornices for deep architectural relief
  const cellW = size / st.cols;
  const cellH = size / st.rows;
  for (let c = 0; c < st.cols; c++) {
    if (c % 2 === 0) {
      cCtx.fillStyle = st.trim;
      cCtx.fillRect(c * cellW, 0, st.glass ? 4 : 6, size);
      bCtx.fillStyle = 'rgb(240,240,240)';
      bCtx.fillRect(c * cellW, 0, st.glass ? 4 : 6, size);
    }
  }

  for (let r = 0; r < st.rows; r++) {
    const fy = r * cellH;
    cCtx.fillStyle = st.trim;
    cCtx.fillRect(0, fy, size, st.glass ? 5 : 8);
    bCtx.fillStyle = 'rgb(238,238,238)';
    bCtx.fillRect(0, fy, size, st.glass ? 4 : 7);
    rCtx.fillStyle = st.glass ? 'rgb(84,84,84)' : 'rgb(196,196,196)';
    rCtx.fillRect(0, fy, size, 5);

    for (let c = 0; c < st.cols; c++) {
      const fx = c * cellW;
      const padX = st.glass ? cellW * 0.07 : cellW * 0.16;
      const padTop = st.glass ? cellH * 0.12 : cellH * 0.21;
      const padBot = st.glass ? cellH * 0.07 : cellH * 0.14;
      const wx = fx + padX;
      const wy = fy + padTop;
      const ww = cellW - padX * 2;
      const wh = cellH - padTop - padBot;

      // Deep realistic dark-gray architectural glass (zero yellow/orange lights)
      const shade = Math.floor((rand() - 0.5) * 18);
      const topG = (st.glass ? 72 : 58) + shade;
      const botG = (st.glass ? 34 : 28) + Math.floor(shade * 0.6);
      const dg = cCtx.createLinearGradient(wx, wy, wx + ww * 0.4, wy + wh);
      dg.addColorStop(0, `rgb(${topG},${topG + 4},${topG + 9})`);
      dg.addColorStop(0.55, `rgb(${Math.floor((topG + botG) * 0.5)},${Math.floor((topG + botG) * 0.5) + 3},${Math.floor((topG + botG) * 0.5) + 6})`);
      dg.addColorStop(1, `rgb(${botG},${botG + 2},${botG + 5})`);
      cCtx.fillStyle = dg;
      cCtx.fillRect(wx, wy, ww, wh);

      // Subtle diagonal sky reflection highlight & neutral dark interior depth
      if (rand() < 0.42) {
        cCtx.fillStyle = 'rgba(175, 185, 198, 0.09)';
        cCtx.fillRect(wx, wy, ww, wh * (0.26 + rand() * 0.28));
      }

      // Mirror-gloss dark gray glass roughness (14/255 ≈ 0.055) & recessed frame bump
      rCtx.fillStyle = 'rgb(14,14,14)';
      rCtx.fillRect(wx, wy, ww, wh);
      bCtx.fillStyle = 'rgb(44,44,44)';
      bCtx.fillRect(wx, wy, ww, wh);

      // Crisp thin dark steel mullion bar
      cCtx.fillStyle = st.glass ? '#181c22' : '#262320';
      cCtx.fillRect(wx + ww * 0.48, wy, Math.max(1.5, ww * 0.045), wh);
    }
  }

  return {
    map: configureTex(colC, {srgb: true, repeatX: 2, repeatY: 4, anisotropy}),
    roughnessMap: configureTex(rghC, {srgb: false, repeatX: 2, repeatY: 4, anisotropy}),
    bumpMap: configureTex(bmpC, {srgb: false, repeatX: 2, repeatY: 4, anisotropy}),
    glass: st.glass
  };
}

// Woven matte athletic Spider-suit PBR fabric texture (eliminates glossy plastic mannequin look!)
export function createHeroSuitTextures(isP1 = true, anisotropy = 4) {
  const size = 256;
  const colC = makeCanvas(size, size);
  const bmpC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const bCtx = bmpC.getContext('2d');

  // Deep crimson (P1) or heroic cyan (P2) athletic textile base
  cCtx.fillStyle = isP1 ? '#a81820' : '#189ad6';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, size, size);

  // Micro-weave fabric grain
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const alt = ((x + y) >> 2) & 1;
      cCtx.fillStyle = alt ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.07)';
      cCtx.fillRect(x, y, 2, 2);
      bCtx.fillStyle = alt ? 'rgb(154,154,154)' : 'rgb(106,106,106)';
      bCtx.fillRect(x, y, 2, 2);
    }
  }

  // Fine dark athletic webbing seam lines across suit
  cCtx.strokeStyle = isP1 ? 'rgba(22, 12, 16, 0.58)' : 'rgba(12, 34, 58, 0.52)';
  bCtx.strokeStyle = 'rgb(65,65,65)';
  cCtx.lineWidth = 2.0;
  bCtx.lineWidth = 2.2;
  const step = 32;
  for (let x = 0; x <= size; x += step) {
    cCtx.beginPath(); cCtx.moveTo(x, 0); cCtx.lineTo(x, size); cCtx.stroke();
    bCtx.beginPath(); bCtx.moveTo(x, 0); bCtx.lineTo(x, size); bCtx.stroke();
  }
  for (let y = 0; y <= size; y += step) {
    cCtx.beginPath();
    bCtx.beginPath();
    for (let x = 0; x <= size; x += step) {
      const mx = x + step * 0.5;
      if (x === 0) {
        cCtx.moveTo(x, y);
        bCtx.moveTo(x, y);
      }
      if (x < size) {
        cCtx.quadraticCurveTo(mx, y + 6, x + step, y);
        bCtx.quadraticCurveTo(mx, y + 6, x + step, y);
      }
    }
    cCtx.stroke();
    bCtx.stroke();
  }

  return {
    map: configureTex(colC, {srgb: true, repeatX: 2, repeatY: 2, anisotropy}),
    bumpMap: configureTex(bmpC, {srgb: false, repeatX: 2, repeatY: 2, anisotropy})
  };
}

export function createNatureTextures(anisotropy = 8) {
  const size = 256;
  const rand = mulberry32(8831);

  // 1. Deeply furrowed dark redwood bark texture (organic fissures + moss streaks)
  const barkC = makeCanvas(size, size);
  const barkB = makeCanvas(size, size);
  const bc = barkC.getContext('2d');
  const bb = barkB.getContext('2d');
  bc.fillStyle = '#3b2517';
  bc.fillRect(0, 0, size, size);
  bb.fillStyle = 'rgb(96,96,96)';
  bb.fillRect(0, 0, size, size);
  for (let i = 0; i < 160; i++) {
    const x = rand() * size;
    const w = 3 + rand() * 8;
    const shade = Math.floor((rand() - 0.5) * 28);
    bc.fillStyle = `rgb(${68 + shade},${44 + Math.floor(shade * 0.7)},${28 + Math.floor(shade * 0.5)})`;
    bc.fillRect(x, 0, w, size);
    const bv = 135 + Math.floor(rand() * 90);
    bb.fillStyle = `rgb(${bv},${bv},${bv})`;
    bb.fillRect(x, 0, w * 0.75, size);
  }
  // Dark organic vertical bark crevices & subtle moss flecks
  for (let i = 0; i < 42; i++) {
    let x = rand() * size, y = 0;
    bc.strokeStyle = 'rgba(18,10,6,0.72)';
    bb.strokeStyle = 'rgb(30,30,30)';
    bc.lineWidth = 1.5 + rand() * 2.5;
    bb.lineWidth = 2.5;
    bc.beginPath(); bb.beginPath();
    bc.moveTo(x, y); bb.moveTo(x, y);
    for (let s = 0; s < 10; s++) {
      x += (rand() - 0.5) * 10;
      y += size / 10;
      bc.lineTo(x, y); bb.lineTo(x, y);
    }
    bc.stroke(); bb.stroke();
  }
  for (let i = 0; i < 120; i++) {
    bc.fillStyle = `rgba(52, 74, 38, ${0.15 + rand() * 0.22})`;
    bc.beginPath();
    bc.ellipse(rand() * size, rand() * size, 3 + rand() * 7, 6 + rand() * 14, 0, 0, Math.PI * 2);
    bc.fill();
  }

  // 2. Organic alpha-tested jagged foliage cluster texture (for realistic street trees & forest boughs!)
  const leafC = makeCanvas(size, size);
  const lc = leafC.getContext('2d');
  lc.clearRect(0, 0, size, size);
  // Subtle dark interior branches
  lc.strokeStyle = '#2d2014';
  lc.lineWidth = 5;
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI * 2 + rand() * 0.5;
    lc.beginPath();
    lc.moveTo(size * 0.5, size * 0.52);
    lc.lineTo(size * 0.5 + Math.cos(a) * size * 0.34, size * 0.5 + Math.sin(a) * size * 0.32);
    lc.stroke();
  }
  // Hundreds of individually angled dark-to-sunlit organic leaves forming natural jagged canopy edges
  for (let i = 0; i < 340; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.pow(rand(), 0.62) * size * 0.43;
    const lx = size * 0.5 + Math.cos(ang) * rad;
    const ly = size * 0.5 + Math.sin(ang) * rad * 0.92;
    const leafLen = 9 + rand() * 13;
    const leafW = 4.5 + rand() * 5.5;
    const shade = (1 - (ly / size)) * 28 + (rand() - 0.5) * 30;
    const r = Math.max(18, Math.min(115, Math.round(44 + shade * 0.8)));
    const g = Math.max(32, Math.min(148, Math.round(74 + shade * 1.15)));
    const b = Math.max(14, Math.min(82, Math.round(30 + shade * 0.45)));
    lc.save();
    lc.translate(lx, ly);
    lc.rotate(ang + (rand() - 0.5) * 1.4);
    lc.fillStyle = `rgb(${r},${g},${b})`;
    lc.beginPath();
    lc.ellipse(0, 0, leafLen, leafW, 0, 0, Math.PI * 2);
    lc.fill();
    lc.restore();
  }
  const leafTex = new THREE.CanvasTexture(leafC);
  leafTex.colorSpace = THREE.SRGBColorSpace;
  leafTex.anisotropy = anisotropy;
  leafTex.needsUpdate = true;

  // 3. Textured pine-needle conifer cone wrap texture (for tall realistic redwoods/pines!)
  const pineC = makeCanvas(size, size);
  const pineB = makeCanvas(size, size);
  const pc = pineC.getContext('2d');
  const pb = pineB.getContext('2d');
  pc.fillStyle = '#1f361d';
  pc.fillRect(0, 0, size, size);
  pb.fillStyle = 'rgb(90,90,90)';
  pb.fillRect(0, 0, size, size);
  for (let i = 0; i < 650; i++) {
    const x = rand() * size, y = rand() * size;
    const len = 8 + rand() * 14;
    const ang = Math.PI * 0.5 + (rand() - 0.5) * 1.1;
    const shade = Math.floor((rand() - 0.5) * 36);
    pc.strokeStyle = `rgb(${38 + shade},${68 + Math.floor(shade * 1.2)},${30 + Math.floor(shade * 0.5)})`;
    pc.lineWidth = 2.4;
    pc.beginPath();
    pc.moveTo(x, y);
    pc.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    pc.stroke();
    const bv = 130 + Math.floor(rand() * 100);
    pb.strokeStyle = `rgb(${bv},${bv},${bv})`;
    pb.lineWidth = 2.2;
    pb.beginPath();
    pb.moveTo(x, y);
    pb.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    pb.stroke();
  }

  // 4. Mossy dappled forest floor texture
  const floorC = makeCanvas(size, size);
  const fc = floorC.getContext('2d');
  fc.fillStyle = '#26381f';
  fc.fillRect(0, 0, size, size);
  for (let i = 0; i < 1200; i++) {
    const x = rand() * size, y = rand() * size;
    const r = 2 + rand() * 7;
    const d = Math.floor((rand() - 0.5) * 28);
    fc.fillStyle = rand() < 0.25
      ? `rgb(${74 + d},${54 + d},${34 + d})`
      : `rgb(${36 + d},${58 + Math.floor(d * 1.1)},${26 + Math.floor(d * 0.6)})`;
    fc.beginPath(); fc.arc(x, y, r, 0, Math.PI * 2); fc.fill();
  }

  // 5. Stratified red sandstone cliff texture for Canyon
  const rockC = makeCanvas(size, size);
  const rockB = makeCanvas(size, size);
  const rc = rockC.getContext('2d');
  const rb = rockB.getContext('2d');
  for (let y = 0; y < size; y += 8) {
    const wave = Math.sin(y * 0.08) * 18;
    const r = Math.min(240, Math.max(120, Math.round(188 + wave + (rand() - 0.5) * 26)));
    const g = Math.min(180, Math.max(55, Math.round(96 + wave * 0.5 + (rand() - 0.5) * 18)));
    const b = Math.min(130, Math.max(35, Math.round(58 + (rand() - 0.5) * 14)));
    rc.fillStyle = `rgb(${r},${g},${b})`;
    rc.fillRect(0, y, size, 8);
    const bv = 85 + Math.floor(rand() * 95);
    rb.fillStyle = `rgb(${bv},${bv},${bv})`;
    rb.fillRect(0, y, size, 8);
  }

  // 6. Rippled water bump/roughness for Canyon river & Forest stream
  const watB = makeCanvas(size, size);
  const wb = watB.getContext('2d');
  wb.fillStyle = 'rgb(128,128,128)';
  wb.fillRect(0, 0, size, size);
  for (let i = 0; i < 420; i++) {
    const x = rand() * size, y = rand() * size;
    const rw = 10 + rand() * 34, rh = 3 + rand() * 6;
    const v = rand() > 0.5 ? 185 : 75;
    wb.fillStyle = `rgba(${v},${v},${v},0.45)`;
    wb.beginPath(); wb.ellipse(x, y, rw, rh, 0, 0, Math.PI * 2); wb.fill();
  }

  return {
    barkMap: configureTex(barkC, {srgb: true, repeatX: 2, repeatY: 6, anisotropy}),
    barkBump: configureTex(barkB, {srgb: false, repeatX: 2, repeatY: 6, anisotropy}),
    leafMap: leafTex,
    pineMap: configureTex(pineC, {srgb: true, repeatX: 3, repeatY: 2, anisotropy}),
    pineBump: configureTex(pineB, {srgb: false, repeatX: 3, repeatY: 2, anisotropy}),
    forestFloorMap: configureTex(floorC, {srgb: true, repeatX: 4, repeatY: 16, anisotropy}),
    rockMap: configureTex(rockC, {srgb: true, repeatX: 2, repeatY: 3, anisotropy}),
    rockBump: configureTex(rockB, {srgb: false, repeatX: 2, repeatY: 3, anisotropy}),
    waterBump: configureTex(watB, {srgb: false, repeatX: 2, repeatY: 16, anisotropy})
  };
}
