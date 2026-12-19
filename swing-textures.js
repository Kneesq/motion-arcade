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
  const emiC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const rCtx = rghC.getContext('2d');
  const bCtx = bmpC.getContext('2d');
  const eCtx = emiC.getContext('2d');
  const rand = mulberry32(4100 + variant * 197);

  // 4 realistic GTA architectural facades:
  // 0: Reflective Modern Glass Curtain Wall
  // 1: Classic Red-Brown Downtown Brick
  // 2: Warm Art-Deco Limestone / Concrete
  // 3: Sleek Dark Graphite Corporate Tower
  const styles = [
    {wall: '#3c4c5c', trim: '#708496', brick: false, glass: true, wallRough: 96, cols: 6, rows: 10},
    {wall: '#753f32', trim: '#b8a088', brick: true, glass: false, wallRough: 222, cols: 5, rows: 9},
    {wall: '#a89b8a', trim: '#cfc4b4', brick: false, glass: false, wallRough: 208, cols: 5, rows: 10},
    {wall: '#2c333d', trim: '#596473', brick: false, glass: true, wallRough: 112, cols: 6, rows: 11}
  ];
  const st = styles[variant % styles.length];

  cCtx.fillStyle = st.wall;
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = `rgb(${st.wallRough},${st.wallRough},${st.wallRough})`;
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(165,165,165)';
  bCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // Surface texture: brick courses or concrete/metal panel grain
  if (st.brick) {
    for (let by = 0; by < size; by += 12) {
      const off = (Math.floor(by / 12) % 2) * 14;
      for (let bx = -14; bx < size; bx += 28) {
        const d = Math.floor((rand() - 0.5) * 24);
        cCtx.fillStyle = `rgb(${118 + d},${62 + Math.floor(d * 0.6)},${48 + Math.floor(d * 0.5)})`;
        cCtx.fillRect(bx + off + 1, by + 1, 26, 10);
      }
      bCtx.fillStyle = 'rgb(98,98,98)';
      bCtx.fillRect(0, by, size, 1.5);
    }
  } else {
    for (let i = 0; i < 2400; i++) {
      const x = rand() * size, y = rand() * size;
      const a = 0.04 + rand() * 0.08;
      cCtx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      cCtx.fillRect(x, y, 3, 3);
      const bv = 135 + Math.floor(rand() * 45);
      bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bCtx.fillRect(x, y, 2, 2);
    }
  }

  // Horizontal architectural floor spandrel ledges
  const cellW = size / st.cols;
  const cellH = size / st.rows;
  for (let r = 0; r < st.rows; r++) {
    const fy = r * cellH;
    cCtx.fillStyle = st.trim;
    cCtx.fillRect(0, fy, size, st.glass ? 6 : 8);
    bCtx.fillStyle = 'rgb(235,235,235)';
    bCtx.fillRect(0, fy, size, st.glass ? 5 : 7);
    rCtx.fillStyle = st.glass ? 'rgb(85,85,85)' : 'rgb(190,190,190)';
    rCtx.fillRect(0, fy, size, 6);

    for (let c = 0; c < st.cols; c++) {
      const fx = c * cellW;
      const padX = st.glass ? cellW * 0.08 : cellW * 0.17;
      const padTop = st.glass ? cellH * 0.14 : cellH * 0.22;
      const padBot = st.glass ? cellH * 0.08 : cellH * 0.16;
      const wx = fx + padX;
      const wy = fy + padTop;
      const ww = cellW - padX * 2;
      const wh = cellH - padTop - padBot;

      // Recessed dark architectural glass pane with subtle sky gradient tint
      const litRoll = rand();
      const isLit = litRoll < (st.glass ? 0.36 : 0.30);
      const isWarm = rand() < 0.80;

      if (isLit) {
        const wg = cCtx.createLinearGradient(wx, wy, wx, wy + wh);
        if (isWarm) {
          wg.addColorStop(0, '#ffd48a');
          wg.addColorStop(0.55, '#c98b44');
          wg.addColorStop(1, '#5c3c22');
        } else {
          wg.addColorStop(0, '#b5e3ff');
          wg.addColorStop(0.6, '#6598ba');
          wg.addColorStop(1, '#2b475e');
        }
        cCtx.fillStyle = wg;
        cCtx.fillRect(wx, wy, ww, wh);

        // Emissive map illuminates warm office interiors & triggers selective subtle bloom on brightest panes
        const eg = eCtx.createLinearGradient(wx, wy, wx, wy + wh);
        eg.addColorStop(0, isWarm ? '#ffd07d' : '#9ed9ff');
        eg.addColorStop(0.6, isWarm ? '#a86928' : '#3a6f96');
        eg.addColorStop(1, '#120c06');
        eCtx.fillStyle = eg;
        eCtx.fillRect(wx, wy, ww, wh);

        // Interior window blinds / room silhouettes for realistic depth!
        if (rand() < 0.55) {
          cCtx.fillStyle = 'rgba(18, 16, 20, 0.32)';
          eCtx.fillStyle = 'rgba(0, 0, 0, 0.52)';
          const bh = wh * (0.25 + rand() * 0.35);
          cCtx.fillRect(wx, wy, ww, bh);
          eCtx.fillRect(wx, wy, ww, bh);
        }
      } else {
        const dg = cCtx.createLinearGradient(wx, wy, wx, wy + wh);
        dg.addColorStop(0, st.glass ? '#354d66' : '#222d3b');
        dg.addColorStop(1, '#121922');
        cCtx.fillStyle = dg;
        cCtx.fillRect(wx, wy, ww, wh);
      }

      // Window glass is glossy (very low roughness = 22/255 -> 0.086) & recessed in bumpMap!
      rCtx.fillStyle = 'rgb(22,22,22)';
      rCtx.fillRect(wx, wy, ww, wh);
      bCtx.fillStyle = 'rgb(52,52,52)';
      bCtx.fillRect(wx, wy, ww, wh);

      // Center vertical window mullion bar
      cCtx.fillStyle = st.glass ? '#242e38' : '#383432';
      cCtx.fillRect(wx + ww * 0.48, wy, Math.max(2, ww * 0.05), wh);
      eCtx.fillStyle = '#000000';
      eCtx.fillRect(wx + ww * 0.48, wy, Math.max(2, ww * 0.05), wh);
    }
  }

  return {
    map: configureTex(colC, {srgb: true, repeatX: 2, repeatY: 4, anisotropy}),
    roughnessMap: configureTex(rghC, {srgb: false, repeatX: 2, repeatY: 4, anisotropy}),
    bumpMap: configureTex(bmpC, {srgb: false, repeatX: 2, repeatY: 4, anisotropy}),
    emissiveMap: configureTex(emiC, {srgb: true, repeatX: 2, repeatY: 4, anisotropy}),
    glass: st.glass
  };
}

export function createNatureTextures(anisotropy = 8) {
  const size = 256;
  const rand = mulberry32(8831);

  // 1. Bark texture for Forest giant redwoods
  const barkC = makeCanvas(size, size);
  const barkB = makeCanvas(size, size);
  const bc = barkC.getContext('2d');
  const bb = barkB.getContext('2d');
  bc.fillStyle = '#5c3c24';
  bc.fillRect(0, 0, size, size);
  bb.fillStyle = 'rgb(128,128,128)';
  bb.fillRect(0, 0, size, size);
  for (let x = 0; x < size; x += 6) {
    const d = Math.floor((rand() - 0.5) * 32);
    bc.fillStyle = `rgb(${88 + d},${56 + Math.floor(d * 0.7)},${34 + Math.floor(d * 0.5)})`;
    bc.fillRect(x, 0, 5, size);
    const bv = 75 + Math.floor(rand() * 110);
    bb.fillStyle = `rgb(${bv},${bv},${bv})`;
    bb.fillRect(x, 0, 5, size);
  }

  // 2. Stratified red sandstone cliff texture for Canyon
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

  // 3. Rippled water bump/roughness for Canyon river & Forest stream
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
    rockMap: configureTex(rockC, {srgb: true, repeatX: 2, repeatY: 3, anisotropy}),
    rockBump: configureTex(rockB, {srgb: false, repeatX: 2, repeatY: 3, anisotropy}),
    waterBump: configureTex(watB, {srgb: false, repeatX: 2, repeatY: 16, anisotropy})
  };
}
