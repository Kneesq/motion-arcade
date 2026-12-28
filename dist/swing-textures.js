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

// Seamless toroidal Sobel filter: converts a grayscale heightfield canvas into a crisp tangent-space NormalMap
function heightCanvasToNormalCanvas(heightCanvas, strength = 2.4) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const outC = makeCanvas(w, h);
  const oCtx = outC.getContext('2d');
  const outImg = oCtx.createImageData(w, h);
  const dst = outImg.data;
  const lum = (x, y) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = lum(x - 1, y - 1), t = lum(x, y - 1), tr = lum(x + 1, y - 1);
      const l = lum(x - 1, y), r = lum(x + 1, y);
      const bl = lum(x - 1, y + 1), b = lum(x, y + 1), br = lum(x + 1, y + 1);
      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);
      let nx = -dx * strength;
      let ny = dy * strength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen; ny *= invLen; nz *= invLen;
      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  oCtx.putImageData(outImg, 0, 0);
  return outC;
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

  // Base weathered dark charcoal asphalt + high matte roughness (~0.88) + mid height
  cCtx.fillStyle = '#23262d';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(224,224,224)';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, size, size);

  // Multi-scale procedural noise roughness & subtle tonal patching (breaks flat plastic asphalt without giant glare spots!)
  for (let i = 0; i < 48; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const rad = 26 + rand() * 58;
    const darker = rand() > 0.45;
    const cg = cCtx.createRadialGradient(px, py, 2, px, py, rad);
    cg.addColorStop(0, darker ? 'rgba(14,16,20,0.22)' : 'rgba(56,60,68,0.14)');
    cg.addColorStop(1, 'rgba(20,22,26,0)');
    cCtx.fillStyle = cg;
    cCtx.beginPath(); cCtx.arc(px, py, rad, 0, Math.PI * 2); cCtx.fill();

    // Subtle organic roughness patches (0.58 - 0.92 range -> catches raking sunset light naturally!)
    const rv = Math.round(148 + rand() * 84);
    const rg = rCtx.createRadialGradient(px, py, 2, px, py, rad);
    rg.addColorStop(0, `rgba(${rv},${rv},${rv},0.55)`);
    rg.addColorStop(1, `rgba(${rv},${rv},${rv},0)`);
    rCtx.fillStyle = rg;
    rCtx.beginPath(); rCtx.arc(px, py, rad, 0, Math.PI * 2); rCtx.fill();
  }

  // Subtle longitudinal tire-wear micro-sheen tracks across 4 traffic lanes (roughness ~0.62)
  for (const lx of [0.16, 0.36, 0.64, 0.84]) {
    const cx = lx * size;
    const g = cCtx.createLinearGradient(cx - 26, 0, cx + 26, 0);
    g.addColorStop(0, 'rgba(14,16,20,0)');
    g.addColorStop(0.5, 'rgba(12,14,18,0.26)');
    g.addColorStop(1, 'rgba(14,16,20,0)');
    cCtx.fillStyle = g;
    cCtx.fillRect(cx - 26, 0, 52, size);

    const rg = rCtx.createLinearGradient(cx - 22, 0, cx + 22, 0);
    rg.addColorStop(0, 'rgba(166,166,166,0)');
    rg.addColorStop(0.5, 'rgba(156,156,156,0.48)');
    rg.addColorStop(1, 'rgba(166,166,166,0)');
    rCtx.fillStyle = rg;
    rCtx.fillRect(cx - 22, 0, 44, size);
  }

  // Fine asphalt stone aggregate grain (color + per-grain roughness variation + micro height relief)
  for (let i = 0; i < 7200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 2.2;
    const v = 22 + Math.floor(rand() * 34);
    cCtx.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
    cCtx.fillRect(x, y, w, w);
    const bv = 86 + Math.floor(rand() * 88);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, w, w);
    if ((i & 3) === 0) {
      const rv = 152 + Math.floor(rand() * 86);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(x, y, w + 0.5, w + 0.5);
    }
  }

  // Subtle asphalt tar cracks (recessed height + slightly smoother tar sheen)
  cCtx.strokeStyle = 'rgba(12,13,16,0.58)';
  bCtx.strokeStyle = 'rgb(42,42,42)';
  rCtx.strokeStyle = 'rgba(138,138,138,0.65)';
  cCtx.lineWidth = 1.4;
  bCtx.lineWidth = 1.8;
  rCtx.lineWidth = 1.8;
  for (let k = 0; k < 7; k++) {
    let x = rand() * size, y = rand() * size;
    cCtx.beginPath(); bCtx.beginPath(); rCtx.beginPath();
    cCtx.moveTo(x, y); bCtx.moveTo(x, y); rCtx.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      x += (rand() - 0.5) * 44;
      y += 14 + rand() * 24;
      cCtx.lineTo(x, y); bCtx.lineTo(x, y); rCtx.lineTo(x, y);
    }
    cCtx.stroke(); bCtx.stroke(); rCtx.stroke();
  }

  // Painted double-yellow center divider & crisp white dashed lane dividers (matte weathered road paint)
  cCtx.fillStyle = '#cf9e32';
  cCtx.fillRect(size * 0.486, 0, size * 0.010, size);
  cCtx.fillRect(size * 0.504, 0, size * 0.010, size);
  rCtx.fillStyle = 'rgb(206,206,206)';
  rCtx.fillRect(size * 0.486, 0, size * 0.028, size);
  cCtx.fillStyle = 'rgba(218, 224, 232, 0.78)';
  for (const lx of [0.25, 0.75]) {
    for (let dy = 24; dy < size; dy += 128) {
      cCtx.fillRect(size * lx - 4, dy, 8, 62);
    }
  }
  // Subtle gutter edge white lines
  cCtx.fillStyle = 'rgba(208, 214, 222, 0.42)';
  cCtx.fillRect(size * 0.025, 0, 5, size);
  cCtx.fillRect(size * 0.965, 0, 5, size);

  // Subtle pedestrian crosswalk stripe band at top of tile (repeats cleanly every block!)
  cCtx.fillStyle = 'rgba(218, 222, 226, 0.48)';
  for (let cx = 36; cx < size - 36; cx += 48) {
    cCtx.fillRect(cx, 8, 26, 42);
  }

  const normC = heightCanvasToNormalCanvas(bmpC, 2.1);
  return {
    map: configureTex(colC, {srgb: true, repeatX: 1, repeatY: 10, anisotropy}),
    roughnessMap: configureTex(rghC, {srgb: false, repeatX: 1, repeatY: 10, anisotropy}),
    normalMap: configureTex(normC, {srgb: false, repeatX: 1, repeatY: 10, anisotropy}),
    displacementMap: configureTex(bmpC, {srgb: false, repeatX: 1, repeatY: 10, anisotropy})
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
  const metC = makeCanvas(size, size);
  const bmpC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const rCtx = rghC.getContext('2d');
  const mCtx = metC.getContext('2d');
  const bCtx = bmpC.getContext('2d');
  const rand = mulberry32(4100 + variant * 197);

  // 4 Manhattan/GTA sunset architectural facades with multi-layer reflective glass (zero lit interiors):
  // 0: Charcoal Steel & Reflective Twilight-Blue/Gray Glass Curtain Wall
  // 1: Warm Limestone / Sandstone Midtown Tower with Recessed Reflective Glass
  // 2: Weathered Dark Brownstone / Brick with Deep Reflective Architectural Glass
  // 3: Modern Dark Slate-Aluminum & Mirror-Tint High-Rise Curtain Wall
  const styles = [
    {wall: '#1e232b', trim: '#3b434e', brick: false, glass: true, wallRough: 96, wallMetal: 112, cols: 8, rows: 12},
    {wall: '#705e4c', trim: '#8e7c6a', brick: false, glass: false, wallRough: 214, wallMetal: 14, cols: 7, rows: 11},
    {wall: '#4e3d32', trim: '#6b584a', brick: true, glass: false, wallRough: 228, wallMetal: 10, cols: 6, rows: 10},
    {wall: '#2e3642', trim: '#525c6b', brick: false, glass: true, wallRough: 104, wallMetal: 126, cols: 8, rows: 13}
  ];
  const st = styles[variant % styles.length];

  cCtx.fillStyle = st.wall;
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = `rgb(${st.wallRough},${st.wallRough},${st.wallRough})`;
  rCtx.fillRect(0, 0, size, size);
  mCtx.fillStyle = `rgb(${st.wallMetal},${st.wallMetal},${st.wallMetal})`;
  mCtx.fillRect(0, 0, size, size);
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
      bCtx.fillStyle = 'rgb(246,246,246)';
      bCtx.fillRect(c * cellW, 0, st.glass ? 4 : 6, size);
      rCtx.fillStyle = st.glass ? 'rgb(104,104,104)' : 'rgb(220,220,220)';
      rCtx.fillRect(c * cellW, 0, st.glass ? 4 : 6, size);
      mCtx.fillStyle = st.glass ? 'rgb(142,142,142)' : 'rgb(18,18,18)';
      mCtx.fillRect(c * cellW, 0, st.glass ? 4 : 6, size);
    }
  }

  for (let r = 0; r < st.rows; r++) {
    const fy = r * cellH;
    cCtx.fillStyle = st.trim;
    cCtx.fillRect(0, fy, size, st.glass ? 5 : 8);
    bCtx.fillStyle = 'rgb(248,248,248)';
    bCtx.fillRect(0, fy, size, st.glass ? 5 : 8);
    rCtx.fillStyle = st.glass ? 'rgb(98,98,98)' : 'rgb(224,224,224)';
    rCtx.fillRect(0, fy, size, st.glass ? 5 : 8);
    mCtx.fillStyle = st.glass ? 'rgb(148,148,148)' : 'rgb(16,16,16)';
    mCtx.fillRect(0, fy, size, st.glass ? 5 : 8);

    for (let c = 0; c < st.cols; c++) {
      const fx = c * cellW;
      const padX = st.glass ? cellW * 0.065 : cellW * 0.15;
      const padTop = st.glass ? cellH * 0.11 : cellH * 0.20;
      const padBot = st.glass ? cellH * 0.065 : cellH * 0.13;
      const wx = fx + padX;
      const wy = fy + padTop;
      const ww = cellW - padX * 2;
      const wh = cellH - padTop - padBot;

      // Outer chamfered window sill & frame bevel for crisp recessed normal-map relief
      bCtx.fillStyle = 'rgb(212,212,212)';
      bCtx.fillRect(wx - 2.5, wy - 2.5, ww + 5, wh + 5);
      rCtx.fillStyle = st.glass ? 'rgb(108,108,108)' : 'rgb(212,212,212)';
      rCtx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
      mCtx.fillStyle = st.glass ? 'rgb(132,132,132)' : 'rgb(34,34,34)';
      mCtx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);

      // Multi-layer architectural tinted glass with subtle sky-reflection gradient & interior depth
      const shade = Math.floor((rand() - 0.5) * 20);
      const topG = (st.glass ? 78 : 60) + shade;
      const midG = (st.glass ? 52 : 38) + Math.floor(shade * 0.75);
      const botG = (st.glass ? 28 : 22) + Math.floor(shade * 0.55);
      const dg = cCtx.createLinearGradient(wx, wy, wx + ww * 0.45, wy + wh);
      dg.addColorStop(0.00, `rgb(${topG + 4},${topG + 9},${topG + 18})`);
      dg.addColorStop(0.46, `rgb(${midG + 8},${midG + 6},${midG + 10})`);
      dg.addColorStop(0.74, `rgb(${Math.round(botG * 1.25)},${Math.round(botG * 1.05)},${botG + 4})`);
      dg.addColorStop(1.00, `rgb(${botG},${botG + 2},${botG + 6})`);
      cCtx.fillStyle = dg;
      cCtx.fillRect(wx, wy, ww, wh);

      // Subtle interior recessed spandrel / ceiling slab parallax & diagonal glass sheen layer
      cCtx.fillStyle = 'rgba(12, 16, 24, 0.28)';
      cCtx.fillRect(wx, wy, ww, wh * 0.16);
      if (rand() < 0.48) {
        const reflG = cCtx.createLinearGradient(wx, wy, wx + ww, wy + wh * 0.65);
        reflG.addColorStop(0, rand() > 0.45 ? 'rgba(255, 178, 118, 0.12)' : 'rgba(150, 186, 232, 0.11)');
        reflG.addColorStop(1, 'rgba(255, 255, 255, 0)');
        cCtx.fillStyle = reflG;
        cCtx.fillRect(wx, wy, ww, wh * (0.34 + rand() * 0.34));
      }
      if (rand() < 0.30) {
        // Subtle interior venetian blind / structural beam depth behind glass
        cCtx.fillStyle = 'rgba(14, 18, 26, 0.22)';
        cCtx.fillRect(wx + ww * 0.08, wy + wh * 0.56, ww * 0.84, wh * 0.09);
      }

      // Per-pane ultra-smooth roughness (0.04 - 0.11) + high metallic Fresnel reflectivity for crisp sunset reflections!
      const paneRough = Math.round((st.glass ? 10 : 14) + rand() * 14);
      rCtx.fillStyle = `rgb(${paneRough},${paneRough},${paneRough})`;
      rCtx.fillRect(wx, wy, ww, wh);

      const paneMetal = Math.round((st.glass ? 196 : 162) + rand() * 38);
      mCtx.fillStyle = `rgb(${paneMetal},${paneMetal},${paneMetal})`;
      mCtx.fillRect(wx, wy, ww, wh);

      // Subtle per-pane height gradient -> produces realistic slight glass panel normal tilt variation (curtain-wall shimmer!)
      const tiltDir = rand() > 0.5 ? 1 : -1;
      const paneH0 = 26 + Math.floor(rand() * 12);
      const paneH1 = Math.max(12, Math.min(54, paneH0 + tiltDir * (6 + Math.floor(rand() * 10))));
      const bg = bCtx.createLinearGradient(wx, wy, wx + ww, wy + wh);
      bg.addColorStop(0, `rgb(${paneH0},${paneH0},${paneH0})`);
      bg.addColorStop(1, `rgb(${paneH1},${paneH1},${paneH1})`);
      bCtx.fillStyle = bg;
      bCtx.fillRect(wx, wy, ww, wh);

      // Crisp raised dark anodized steel center mullion bar (depth + metallic contrast)
      const mX = wx + ww * 0.48;
      const mW = Math.max(1.8, ww * 0.05);
      cCtx.fillStyle = st.glass ? '#171c24' : '#262320';
      cCtx.fillRect(mX, wy, mW, wh);
      bCtx.fillStyle = 'rgb(192,192,192)';
      bCtx.fillRect(mX, wy, mW, wh);
      rCtx.fillStyle = 'rgb(106,106,106)';
      rCtx.fillRect(mX, wy, mW, wh);
      mCtx.fillStyle = 'rgb(122,122,122)';
      mCtx.fillRect(mX, wy, mW, wh);
    }
  }

  const normC = heightCanvasToNormalCanvas(bmpC, st.glass ? 2.9 : 2.7);
  return {
    map: configureTex(colC, {srgb: true, repeatX: 2, repeatY: 4, anisotropy}),
    roughnessMap: configureTex(rghC, {srgb: false, repeatX: 2, repeatY: 4, anisotropy}),
    metalnessMap: configureTex(metC, {srgb: false, repeatX: 2, repeatY: 4, anisotropy}),
    normalMap: configureTex(normC, {srgb: false, repeatX: 2, repeatY: 4, anisotropy}),
    displacementMap: configureTex(bmpC, {srgb: false, repeatX: 2, repeatY: 4, anisotropy}),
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

  // 4. Mossy dappled forest floor texture + organic mound displacement heightfield
  const floorC = makeCanvas(size, size);
  const floorD = makeCanvas(size, size);
  const fc = floorC.getContext('2d');
  const fd = floorD.getContext('2d');
  fc.fillStyle = '#26381f';
  fc.fillRect(0, 0, size, size);
  fd.fillStyle = 'rgb(120,120,120)';
  fd.fillRect(0, 0, size, size);
  for (let i = 0; i < 48; i++) {
    const x = rand() * size, y = rand() * size, r = 18 + rand() * 34;
    const v = Math.round(70 + rand() * 145);
    const g = fd.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, `rgba(${v},${v},${v},0.55)`);
    g.addColorStop(1, `rgba(${v},${v},${v},0)`);
    fd.fillStyle = g;
    fd.beginPath(); fd.arc(x, y, r, 0, Math.PI * 2); fd.fill();
  }
  for (let i = 0; i < 1200; i++) {
    const x = rand() * size, y = rand() * size;
    const r = 2 + rand() * 7;
    const d = Math.floor((rand() - 0.5) * 28);
    fc.fillStyle = rand() < 0.25
      ? `rgb(${74 + d},${54 + d},${34 + d})`
      : `rgb(${36 + d},${58 + Math.floor(d * 1.1)},${26 + Math.floor(d * 0.6)})`;
    fc.beginPath(); fc.arc(x, y, r, 0, Math.PI * 2); fc.fill();
  }

  // 5. Stratified red sandstone cliff texture + deep crag displacement & normal maps (designed for Triplanar!)
  const rockC = makeCanvas(size, size);
  const rockB = makeCanvas(size, size);
  const rc = rockC.getContext('2d');
  const rb = rockB.getContext('2d');
  for (let y = 0; y < size; y += 6) {
    const wave = Math.sin(y * 0.09) * 22 + Math.cos(y * 0.21) * 10;
    const r = Math.min(242, Math.max(110, Math.round(186 + wave + (rand() - 0.5) * 26)));
    const g = Math.min(180, Math.max(52, Math.round(94 + wave * 0.52 + (rand() - 0.5) * 18)));
    const b = Math.min(130, Math.max(32, Math.round(56 + (rand() - 0.5) * 14)));
    rc.fillStyle = `rgb(${r},${g},${b})`;
    rc.fillRect(0, y, size, 6);
    const bv = Math.max(24, Math.min(242, Math.round(128 + wave * 2.1 + (rand() - 0.5) * 72)));
    rb.fillStyle = `rgb(${bv},${bv},${bv})`;
    rb.fillRect(0, y, size, 6);
  }
  // Sculptural rock crags & vertical cliff fissures so triplanar displacement pops on all faces
  for (let i = 0; i < 65; i++) {
    const rx = rand() * size, ry = rand() * size;
    const rw = 10 + rand() * 32, rh = 6 + rand() * 18;
    const out = rand() > 0.45;
    const bv = out ? Math.round(180 + rand() * 68) : Math.round(28 + rand() * 58);
    const rg = rb.createRadialGradient(rx, ry, 1, rx, ry, Math.max(rw, rh));
    rg.addColorStop(0, `rgba(${bv},${bv},${bv},0.72)`);
    rg.addColorStop(1, `rgba(${bv},${bv},${bv},0)`);
    rb.fillStyle = rg;
    rb.beginPath(); rb.ellipse(rx, ry, rw, rh, 0, 0, Math.PI * 2); rb.fill();
    rc.fillStyle = out ? 'rgba(255,210,168,0.12)' : 'rgba(32,12,8,0.22)';
    rc.beginPath(); rc.ellipse(rx, ry, rw * 0.85, rh * 0.85, 0, 0, Math.PI * 2); rc.fill();
  }
  const rockNormC = heightCanvasToNormalCanvas(rockB, 3.2);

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

  // 7. Alpha-tested curved grass & undergrowth fern tuft texture for GPU-instanced foliage
  const grassC = makeCanvas(size, size);
  const gc = grassC.getContext('2d');
  gc.clearRect(0, 0, size, size);
  for (let i = 0; i < 44; i++) {
    const baseX = size * (0.14 + rand() * 0.72);
    const baseY = size * 0.99;
    const tipX = baseX + (rand() - 0.5) * size * 0.48;
    const tipY = size * (0.08 + rand() * 0.42);
    const ctrlX = (baseX + tipX) * 0.5 + (rand() - 0.5) * 28;
    const ctrlY = (baseY + tipY) * 0.5 - 12;
    const w0 = 5 + rand() * 6;
    const shade = Math.floor((rand() - 0.5) * 30);
    const bg = gc.createLinearGradient(baseX, baseY, tipX, tipY);
    bg.addColorStop(0, `rgb(${24 + Math.max(-10, shade)},${48 + shade},${20})`);
    bg.addColorStop(0.55, `rgb(${48 + shade},${98 + Math.floor(shade * 1.1)},${34})`);
    bg.addColorStop(1, `rgb(${92 + shade},${142 + shade},${48})`);
    gc.fillStyle = bg;
    gc.beginPath();
    gc.moveTo(baseX - w0, baseY);
    gc.quadraticCurveTo(ctrlX - w0 * 0.45, ctrlY, tipX, tipY);
    gc.quadraticCurveTo(ctrlX + w0 * 0.45, ctrlY, baseX + w0, baseY);
    gc.closePath();
    gc.fill();
  }
  const grassTuftTex = new THREE.CanvasTexture(grassC);
  grassTuftTex.colorSpace = THREE.SRGBColorSpace;
  grassTuftTex.anisotropy = anisotropy;
  grassTuftTex.needsUpdate = true;

  return {
    barkMap: configureTex(barkC, {srgb: true, repeatX: 2, repeatY: 6, anisotropy}),
    barkBump: configureTex(barkB, {srgb: false, repeatX: 2, repeatY: 6, anisotropy}),
    leafMap: leafTex,
    grassTuftMap: grassTuftTex,
    pineMap: configureTex(pineC, {srgb: true, repeatX: 3, repeatY: 2, anisotropy}),
    pineBump: configureTex(pineB, {srgb: false, repeatX: 3, repeatY: 2, anisotropy}),
    forestFloorMap: configureTex(floorC, {srgb: true, repeatX: 4, repeatY: 16, anisotropy}),
    forestDisplacementMap: configureTex(floorD, {srgb: false, repeatX: 4, repeatY: 16, anisotropy}),
    rockMap: configureTex(rockC, {srgb: true, repeatX: 2, repeatY: 3, anisotropy}),
    rockNormalMap: configureTex(rockNormC, {srgb: false, repeatX: 2, repeatY: 3, anisotropy}),
    rockDisplacementMap: configureTex(rockB, {srgb: false, repeatX: 2, repeatY: 3, anisotropy}),
    rockBump: configureTex(rockB, {srgb: false, repeatX: 2, repeatY: 3, anisotropy}),
    waterBump: configureTex(watB, {srgb: false, repeatX: 2, repeatY: 16, anisotropy})
  };
}
