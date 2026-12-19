// High-Detail Sculpted Anatomical PBR 3D Superhero Builder for Sky Swing (高空穿梭).
// 100% procedural (zero external 3D models or downloaded assets), tuned for 60fps on GitHub Pages:
//   - Catmull-Rom spline-subdivided anatomical lofts (36 radial segs torso, 24 head, 20 limbs)
//   - 1024x1024 Torso + 512x512 Mask/Arm/Leg/Boot procedural PBR maps with true mathematical
//     Sobel Tangent-Space Normal Maps (real 3D scapulae, spine groove, lats, glutes, seam bevels,
//     raised 8-legged back spider emblem, fine recessed webbing, and subtle micro-hex fabric weave)
//   - Custom GGX PBR + Golden Sunset Backlit Rim ShaderMaterial (crisp warm sunset rim halo around
//     head, deltoids, arms, waist & legs with rich velvety crimson & deep midnight-navy depth)
//   - Sculpted deltoid/bicep/forearm arms, detailed gunmetal-silver web-shooter gauntlets,
//     and contoured palms with 5 articulated 2-joint curved fingers
//   - Seamless pelvis-to-thigh silhouette, muscular calves, contoured curved superhero boots,
//     and double-strand braided organic spider-silk webs
import * as THREE from './vendor/three/three.module.js';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finalizeTex(canvas, {srgb = false, repeatX = 1, repeatY = 1, wrapT = THREE.ClampToEdgeWrapping, anisotropy = 4} = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Convert a grayscale height canvas into a true smooth Tangent-Space Normal Map via 3x3 Sobel filter
function heightCanvasToNormalCanvas(heightCanvas, strength = 2.6) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const outC = makeCanvas(w, h);
  const outCtx = outC.getContext('2d');
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x, y) => {
    const wx = ((x % w) + w) % w;
    const wy = clamp(y, 0, h - 1);
    return src[(wy * w + wx) * 4] / 255.0;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t  = sample(x,     y - 1);
      const tr = sample(x + 1, y - 1);
      const l  = sample(x - 1, y);
      const r  = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b  = sample(x,     y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);
      let nx = -dX * strength;
      let ny =  dY * strength; // Flip Y for OpenGL tangent-space V-up
      let nz =  1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen; ny *= invLen; nz *= invLen;

      const idx = (y * w + x) * 4;
      dst[idx]     = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  return outC;
}

// Catmull-Rom scalar interpolation for buttery-smooth C1 organic anatomical lofts
function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

function subdivideSections(sections, subdiv = 3) {
  if (subdiv <= 1 || sections.length < 3) return sections;
  const keys = ['y', 'rx', 'rz', 'ox', 'oz', 'backGroove', 'scapula', 'frontBulge', 'gluteSplit', 'sidePinch', 'latFlare'];
  const out = [];
  const n = sections.length;
  const getVal = (i, k) => sections[clamp(i, 0, n - 1)][k] || 0;

  for (let i = 0; i < n - 1; i++) {
    const steps = i === n - 2 ? subdiv : subdiv - 1;
    for (let s = 0; s <= steps; s++) {
      const t = s / subdiv;
      if (i > 0 && s === 0) continue;
      const obj = {};
      for (const k of keys) {
        const v0 = getVal(i - 1, k);
        const v1 = getVal(i, k);
        const v2 = getVal(i + 1, k);
        const v3 = getVal(i + 2, k);
        const v = catmullRom(v0, v1, v2, v3, t);
        obj[k] = (k === 'rx' || k === 'rz') ? Math.max(0.004, v) : v;
      }
      out.push(obj);
    }
  }
  return out;
}

// High-resolution smooth anatomical lofted mesh builder.
// Angle theta=0 -> +Z (BACK facing camera!), theta=PI -> -Z (FRONT), theta=±PI/2 -> ±X (sides).
// UV u=0.5 sits cleanly along the center of the hero's BACK, v=1 at TOP, v=0 at BOTTOM!
function createSmoothLoftedGeo(controlSections, radialSegs = 28, subdiv = 3) {
  const sections = subdivideSections(controlSections, subdiv);
  const rows = sections.length;
  const cols = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let r = 0; r < rows; r++) {
    const s = sections[r];
    const v = r / (rows - 1);
    const ox = s.ox || 0;
    const oz = s.oz || 0;
    const groove = s.backGroove || 0;
    const scapula = s.scapula || 0;
    const chestPop = s.frontBulge || 0;
    const gluteSplit = s.gluteSplit || 0;
    const sidePinch = s.sidePinch || 0;
    const latFlare = s.latFlare || 0;

    for (let c = 0; c < cols; c++) {
      const u = c / radialSegs;
      const theta = (u - 0.5) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const backMask = Math.max(0, cosT);
      const frontMask = Math.max(0, -cosT);
      const absSin = Math.abs(sinT);

      // Sculpted organic anatomy: spine valley, shoulder blades, glute fullness + cleft, chest, lats
      const spineDip = groove * Math.exp(-Math.pow(sinT * 5.0, 2)) * backMask;
      const scapulaSwell = scapula * Math.exp(-Math.pow((absSin - 0.48) * 3.8, 2)) * backMask;
      const gluteCheeks = gluteSplit * (
        1.15 * Math.exp(-Math.pow((absSin - 0.44) * 3.4, 2)) -
        0.95 * Math.exp(-Math.pow(sinT * 7.2, 2))
      ) * backMask;
      const latSwell = latFlare * Math.exp(-Math.pow((absSin - 0.88) * 4.5, 2));

      const rxMod = s.rx * (1.0 - sidePinch * Math.pow(absSin, 4)) + latSwell;
      const zMod = -spineDip + scapulaSwell + gluteCheeks + chestPop * Math.pow(frontMask, 2);

      const x = ox + sinT * rxMod;
      const z = oz + cosT * s.rz + (cosT >= 0 ? zMod : -zMod * 0.45);
      positions.push(x, s.y, z);
      uvs.push(u, v);
    }
  }

  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < radialSegs; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Subtle sleek micro-hex tech-suit pattern (replaces grainy checkerboard noise!)
function drawMicroHexWeave(ctx, hCtx, size, spacing = 10, alphaCol = 0.045, hDelta = 10) {
  const rowH = spacing * 0.866;
  ctx.save();
  hCtx.save();
  ctx.strokeStyle = `rgba(0, 0, 0, ${alphaCol})`;
  ctx.lineWidth = 0.85;
  hCtx.strokeStyle = `rgb(${128 - hDelta},${128 - hDelta},${128 - hDelta})`;
  hCtx.lineWidth = 1.0;

  const r = spacing * 0.56;
  const drawHex = (target, cx, cy) => {
    target.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) target.moveTo(px, py);
      else target.lineTo(px, py);
    }
    target.closePath();
    target.stroke();
  };

  for (let row = -1; row * rowH < size + spacing; row++) {
    const y = row * rowH;
    const xOff = (row & 1) ? spacing * 0.5 : 0;
    for (let col = -1; col * spacing < size + spacing; col++) {
      const x = col * spacing + xOff;
      drawHex(ctx, x, y);
      drawHex(hCtx, x, y);
    }
  }
  ctx.restore();
  hCtx.restore();
}

// Draw sleek, modern angular 8-legged back Spider emblem (clean PS5/movie proportions!)
function drawSpiderEmblem(ctx, cx, cy, scale, color, strokeColor, lineScale = 1.0) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(1.5, scale * 0.032 * lineScale);
  ctx.lineJoin = 'miter';
  ctx.lineCap = 'round';

  // Sleek upper thorax + diamond-tapered abdomen
  ctx.beginPath();
  ctx.ellipse(0, -scale * 0.25, scale * 0.115, scale * 0.145, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, -scale * 0.12);
  ctx.quadraticCurveTo(scale * 0.21, scale * 0.06, 0, scale * 0.42);
  ctx.quadraticCurveTo(-scale * 0.21, scale * 0.06, 0, -scale * 0.12);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 4 pairs of sharp sleek tapered spider legs sweeping cleanly across the midnight-navy back
  ctx.strokeStyle = color;
  const legPaths = [
    [[0.07, -0.24], [0.24, -0.46], [0.40, -0.78]],
    [[0.10, -0.15], [0.36, -0.28], [0.58, -0.48]],
    [[0.11, -0.02], [0.40,  0.06], [0.58,  0.34]],
    [[0.08,  0.09], [0.28,  0.34], [0.38,  0.72]]
  ];
  for (const side of [-1, 1]) {
    for (const pts of legPaths) {
      ctx.lineWidth = scale * 0.056 * lineScale;
      ctx.beginPath();
      ctx.moveTo(side * pts[0][0] * scale, pts[0][1] * scale);
      ctx.lineTo(side * pts[1][0] * scale, pts[1][1] * scale);
      ctx.stroke();
      ctx.lineWidth = scale * 0.042 * lineScale;
      ctx.beginPath();
      ctx.moveTo(side * pts[1][0] * scale, pts[1][1] * scale);
      ctx.lineTo(side * pts[2][0] * scale, pts[2][1] * scale);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Helper to paint soft Gaussian anatomical muscle relief onto both Height (for Normal Map) and Albedo AO
function paintMuscleRelief(cCtx, hCtx, cx, cy, rx, ry, heightVal, aoColor) {
  hCtx.save();
  hCtx.translate(cx, cy);
  hCtx.scale(rx, ry);
  const hg = hCtx.createRadialGradient(0, 0, 0.05, 0, 0, 1.0);
  hg.addColorStop(0, `rgba(${heightVal},${heightVal},${heightVal},0.85)`);
  hg.addColorStop(0.65, `rgba(${heightVal},${heightVal},${heightVal},0.35)`);
  hg.addColorStop(1, `rgba(${heightVal},${heightVal},${heightVal},0)`);
  hCtx.fillStyle = hg;
  hCtx.beginPath();
  hCtx.arc(0, 0, 1.0, 0, Math.PI * 2);
  hCtx.fill();
  hCtx.restore();

  if (aoColor) {
    cCtx.save();
    cCtx.translate(cx, cy);
    cCtx.scale(rx, ry);
    const cg = cCtx.createRadialGradient(0, 0, 0.05, 0, 0, 1.0);
    cg.addColorStop(0, aoColor);
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    cCtx.fillStyle = cg;
    cCtx.beginPath();
    cCtx.arc(0, 0, 1.0, 0, Math.PI * 2);
    cCtx.fill();
    cCtx.restore();
  }
}

// 1024x1024 High-Detail Anatomical Spider-Suit Torso PBR Maps (Albedo + Tangent-Space Normal + Roughness)
function createTorsoSuitTextures(isP1, anisotropy = 4) {
  const size = 1024;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');
  const rCtx = rghC.getContext('2d');

  const redHi   = isP1 ? '#b8131d' : '#18a8eb';
  const redMid  = isP1 ? '#8c0a12' : '#0f7db5';
  const redDark = isP1 ? '#58050a' : '#094e75';
  const navyHi  = isP1 ? '#183063' : '#35206b';
  const navyMid = isP1 ? '#0e1d40' : '#21124a';
  const navyDrk = isP1 ? '#060d21' : '#100729';
  const emblemC = isP1 ? '#b80f19' : '#4ce0ff';

  // 1. Base midnight-navy athletic fabric
  const baseGrad = cCtx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0, navyHi);
  baseGrad.addColorStop(0.55, navyMid);
  baseGrad.addColorStop(1, navyDrk);
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, size, size);

  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(172,172,172)';
  rCtx.fillRect(0, 0, size, size);

  // Subtle sculpted anatomical musculature heightfield (real 3D normal map lighting on back!)
  // Spine groove (recessed down back center x = 512)
  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.44, size * 0.036, size * 0.30, 52, 'rgba(2,5,14,0.48)');
  // Upper trapezius & scapulae (left & right shoulder blade fullness)
  for (const sx of [-1, 1]) {
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.095), size * 0.25, size * 0.095, size * 0.11, 204, 'rgba(255,180,170,0.06)');
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.115), size * 0.42, size * 0.105, size * 0.14, 198, 'rgba(95,145,235,0.13)');
    // Erector spinae lower back ridges
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.055), size * 0.62, size * 0.048, size * 0.11, 185, 'rgba(80,120,210,0.08)');
    // Athletic glutes (below belt)
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.095), size * 0.86, size * 0.095, size * 0.11, 212, 'rgba(80,125,215,0.12)');
  }
  // Glute center cleft
  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.88, size * 0.028, size * 0.12, 48, 'rgba(2,4,12,0.58)');

  // Sleek micro-hex woven pattern
  drawMicroHexWeave(cCtx, hCtx, size, 12, 0.04, 11);

  // 2. Crimson Red Upper Shoulder Yoke (draping organically across traps, shoulders & upper back!)
  const drawYokePath = ctx => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(size, 0);
    ctx.lineTo(size, size * 0.33);
    ctx.bezierCurveTo(size * 0.80, size * 0.34, size * 0.66, size * 0.245, size * 0.50, size * 0.255);
    ctx.bezierCurveTo(size * 0.34, size * 0.245, size * 0.20, size * 0.34, 0, size * 0.33);
    ctx.closePath();
  };

  cCtx.save();
  hCtx.save();
  rCtx.save();
  drawYokePath(cCtx);
  const yokeGrad = cCtx.createLinearGradient(0, 0, 0, size * 0.35);
  yokeGrad.addColorStop(0, redHi);
  yokeGrad.addColorStop(0.55, redMid);
  yokeGrad.addColorStop(1, redDark);
  cCtx.fillStyle = yokeGrad;
  cCtx.fill();
  cCtx.clip();

  drawYokePath(hCtx);
  hCtx.clip();
  drawYokePath(rCtx);
  rCtx.fillStyle = 'rgb(154,154,154)';
  rCtx.fill();

  // Crisp fine black Spider webbing + recessed normal grooves strictly inside the red shoulder yoke
  cCtx.strokeStyle = 'rgba(10, 2, 4, 0.72)';
  hCtx.strokeStyle = 'rgb(64,64,64)';
  cCtx.lineWidth = 2.6;
  hCtx.lineWidth = 3.2;
  for (let x = 0; x <= size; x += 42) {
    cCtx.beginPath(); cCtx.moveTo(x, 0); cCtx.lineTo(x, size * 0.36); cCtx.stroke();
    hCtx.beginPath(); hCtx.moveTo(x, 0); hCtx.lineTo(x, size * 0.36); hCtx.stroke();
  }
  for (let y = 26; y < size * 0.36; y += 38) {
    cCtx.beginPath();
    hCtx.beginPath();
    for (let x = 0; x <= size; x += 42) {
      if (x === 0) { cCtx.moveTo(x, y); hCtx.moveTo(x, y); }
      else {
        cCtx.quadraticCurveTo(x - 21, y + 9, x, y);
        hCtx.quadraticCurveTo(x - 21, y + 9, x, y);
      }
    }
    cCtx.stroke();
    hCtx.stroke();
  }
  cCtx.restore();
  hCtx.restore();
  rCtx.restore();

  // Raised beveled dark piping outlining the red yoke
  drawYokePath(cCtx);
  cCtx.strokeStyle = '#070a12';
  cCtx.lineWidth = 7.5;
  cCtx.stroke();
  drawYokePath(hCtx);
  hCtx.strokeStyle = 'rgb(218,218,218)';
  hCtx.lineWidth = 8.0;
  hCtx.stroke();

  // 3. Slim Tailored Crimson Waist Belt Chevron (clean athletic seam separating navy back from navy glutes!)
  const beltTop = size * 0.682;
  const beltH = size * 0.056;
  const drawBeltPath = ctx => {
    ctx.beginPath();
    ctx.moveTo(0, beltTop);
    ctx.quadraticCurveTo(size * 0.25, beltTop + 8, size * 0.50, beltTop + 20);
    ctx.quadraticCurveTo(size * 0.75, beltTop + 8, size, beltTop);
    ctx.lineTo(size, beltTop + beltH);
    ctx.quadraticCurveTo(size * 0.75, beltTop + beltH + 8, size * 0.50, beltTop + beltH + 20);
    ctx.quadraticCurveTo(size * 0.25, beltTop + beltH + 8, 0, beltTop + beltH);
    ctx.closePath();
  };
  cCtx.save();
  hCtx.save();
  drawBeltPath(cCtx);
  const beltGrad = cCtx.createLinearGradient(0, beltTop, 0, beltTop + beltH + 22);
  beltGrad.addColorStop(0, redHi);
  beltGrad.addColorStop(1, redDark);
  cCtx.fillStyle = beltGrad;
  cCtx.fill();
  cCtx.clip();

  drawBeltPath(hCtx);
  hCtx.clip();
  cCtx.strokeStyle = 'rgba(10, 2, 4, 0.65)';
  hCtx.strokeStyle = 'rgb(70,70,70)';
  cCtx.lineWidth = 2.4;
  hCtx.lineWidth = 3.0;
  for (let x = 0; x <= size; x += 38) {
    cCtx.beginPath(); cCtx.moveTo(x, beltTop - 6); cCtx.lineTo(x, beltTop + beltH + 26); cCtx.stroke();
    hCtx.beginPath(); hCtx.moveTo(x, beltTop - 6); hCtx.lineTo(x, beltTop + beltH + 26); hCtx.stroke();
  }
  cCtx.restore();
  hCtx.restore();

  drawBeltPath(cCtx);
  cCtx.strokeStyle = '#070a12';
  cCtx.lineWidth = 6.2;
  cCtx.stroke();
  drawBeltPath(hCtx);
  hCtx.strokeStyle = 'rgb(212,212,212)';
  hCtx.lineWidth = 6.5;
  hCtx.stroke();

  // Sleek tapered dark side-rib seam piping
  for (const sx of [-1, 1]) {
    const sx0 = size * (0.50 + sx * 0.245);
    const sx1 = size * (0.50 + sx * 0.215);
    cCtx.strokeStyle = '#050812';
    cCtx.lineWidth = 6.5;
    cCtx.beginPath(); cCtx.moveTo(sx0, size * 0.28); cCtx.lineTo(sx1, size * 0.70); cCtx.stroke();
    hCtx.strokeStyle = 'rgb(88,88,88)';
    hCtx.lineWidth = 7.0;
    hCtx.beginPath(); hCtx.moveTo(sx0, size * 0.28); hCtx.lineTo(sx1, size * 0.70); hCtx.stroke();
  }

  // 4. Crisp Raised Crimson 8-Legged Back Spider Emblem centered cleanly on the midnight-navy back
  drawSpiderEmblem(cCtx, size * 0.50, size * 0.475, size * 0.142, emblemC, '#260306', 1.0);
  drawSpiderEmblem(hCtx, size * 0.50, size * 0.475, size * 0.142, 'rgb(240,240,240)', 'rgb(190,190,190)', 1.15);
  drawSpiderEmblem(rCtx, size * 0.50, size * 0.475, size * 0.142, 'rgb(104,104,104)', 'rgb(128,128,128)', 1.0);

  const normC = heightCanvasToNormalCanvas(hgtC, 2.8);
  return {
    map: finalizeTex(colC, {srgb: true, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, anisotropy}),
    roughnessMap: finalizeTex(rghC, {srgb: false, anisotropy})
  };
}

// 512x512 Sleek Radial-Webbed Spider-Mask Texture & Normal Map for Head + Neck
function createMaskTextures(isP1, anisotropy = 4) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');

  const g = cCtx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, isP1 ? '#b2121b' : '#18a8eb');
  g.addColorStop(0.55, isP1 ? '#8c0a12' : '#0f7db5');
  g.addColorStop(1, isP1 ? '#5e060b' : '#094e75');
  cCtx.fillStyle = g;
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);

  drawMicroHexWeave(cCtx, hCtx, size, 12, 0.035, 9);

  // Subtle anatomical cranium/nape shading
  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.78, size * 0.14, size * 0.14, 168, 'rgba(0,0,0,0.22)');

  // Authentic Spider-mask longitudinal & curved concentric webbing lines
  cCtx.strokeStyle = isP1 ? 'rgba(10, 2, 4, 0.68)' : 'rgba(6, 20, 38, 0.62)';
  hCtx.strokeStyle = 'rgb(64,64,64)';
  cCtx.lineWidth = 2.1;
  hCtx.lineWidth = 2.6;
  const cols = 14;
  const stepX = size / cols;
  for (let i = 0; i <= cols; i++) {
    const x = i * stepX;
    cCtx.beginPath(); cCtx.moveTo(x, 0); cCtx.lineTo(x, size); cCtx.stroke();
    hCtx.beginPath(); hCtx.moveTo(x, 0); hCtx.lineTo(x, size); hCtx.stroke();
  }
  for (let y = 34; y < size - 16; y += 44) {
    cCtx.beginPath();
    hCtx.beginPath();
    for (let i = 0; i <= cols; i++) {
      const x = i * stepX;
      if (i === 0) { cCtx.moveTo(x, y); hCtx.moveTo(x, y); }
      else {
        cCtx.quadraticCurveTo(x - stepX * 0.5, y + 8, x, y);
        hCtx.quadraticCurveTo(x - stepX * 0.5, y + 8, x, y);
      }
    }
    cCtx.stroke();
    hCtx.stroke();
  }

  const normC = heightCanvasToNormalCanvas(hgtC, 2.4);
  return {
    map: finalizeTex(colC, {srgb: true, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, anisotropy})
  };
}

// 512x512 Sleek Red Webbed Sleeve/Boot PBR Texture + True Normal Map (with optional navy inner-bicep panel!)
function createSleeveBootTextures(isP1, includeInnerNavyPanel, anisotropy = 4) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');

  const g = cCtx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, isP1 ? '#b0111a' : '#18a8eb');
  g.addColorStop(0.6, isP1 ? '#880a11' : '#0f7db5');
  g.addColorStop(1, isP1 ? '#5e060b' : '#094e75');
  cCtx.fillStyle = g;
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);

  drawMicroHexWeave(cCtx, hCtx, size, 12, 0.038, 10);

  // Crisp fine Spider-Man webbing with recessed normal lines
  cCtx.strokeStyle = isP1 ? 'rgba(10, 2, 4, 0.68)' : 'rgba(6, 20, 38, 0.60)';
  hCtx.strokeStyle = 'rgb(64,64,64)';
  cCtx.lineWidth = 2.0;
  hCtx.lineWidth = 2.5;
  const step = 42;
  for (let x = 0; x <= size; x += step) {
    cCtx.beginPath(); cCtx.moveTo(x, 0); cCtx.lineTo(x, size); cCtx.stroke();
    hCtx.beginPath(); hCtx.moveTo(x, 0); hCtx.lineTo(x, size); hCtx.stroke();
  }
  for (let y = 0; y <= size; y += step) {
    cCtx.beginPath();
    hCtx.beginPath();
    for (let x = 0; x <= size; x += step) {
      if (x === 0) { cCtx.moveTo(x, y); hCtx.moveTo(x, y); }
      else {
        cCtx.quadraticCurveTo(x - step * 0.5, y + 7, x, y);
        hCtx.quadraticCurveTo(x - step * 0.5, y + 7, x, y);
      }
    }
    cCtx.stroke();
    hCtx.stroke();
  }

  // Painted midnight-navy inner-bicep panel cleanly embedded into the upper sleeve (zero stuck-on cylinder!)
  if (includeInnerNavyPanel) {
    const drawPanel = ctx => {
      ctx.beginPath();
      ctx.moveTo(size * 0.08, size * 0.04);
      ctx.quadraticCurveTo(size * 0.24, size * 0.14, size * 0.22, size * 0.88);
      ctx.lineTo(size * 0.02, size * 0.88);
      ctx.closePath();
    };
    drawPanel(cCtx);
    cCtx.fillStyle = isP1 ? '#0d1d40' : '#21124a';
    cCtx.fill();
    cCtx.strokeStyle = '#06080f';
    cCtx.lineWidth = 5;
    cCtx.stroke();

    drawPanel(hCtx);
    hCtx.strokeStyle = 'rgb(212,212,212)';
    hCtx.lineWidth = 5;
    hCtx.stroke();
  }

  const normC = heightCanvasToNormalCanvas(hgtC, 2.5);
  return {
    map: finalizeTex(colC, {srgb: true, repeatX: 1, repeatY: 1, wrapT: THREE.RepeatWrapping, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, repeatX: 1, repeatY: 1, wrapT: THREE.RepeatWrapping, anisotropy})
  };
}

// 512x512 Midnight-Navy Athletic Thigh Texture + Muscle Normal Map
function createNavyLegTextures(isP1, anisotropy = 4) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');

  cCtx.fillStyle = isP1 ? '#0e1e42' : '#21124a';
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);

  // Subtle hamstring / quadriceps muscle shading & relief
  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.42, size * 0.19, size * 0.36, 194, 'rgba(70,120,220,0.14)');
  drawMicroHexWeave(cCtx, hCtx, size, 12, 0.04, 10);

  // Sleek outer-thigh dark athletic seam piping
  for (const px of [0.24, 0.76]) {
    cCtx.strokeStyle = '#050812';
    cCtx.lineWidth = 6;
    cCtx.beginPath(); cCtx.moveTo(size * px, 0); cCtx.lineTo(size * px, size); cCtx.stroke();
    hCtx.strokeStyle = 'rgb(80,80,80)';
    hCtx.lineWidth = 6.5;
    hCtx.beginPath(); hCtx.moveTo(size * px, 0); hCtx.lineTo(size * px, size); hCtx.stroke();
  }

  const normC = heightCanvasToNormalCanvas(hgtC, 2.4);
  return {
    map: finalizeTex(colC, {srgb: true, repeatX: 1, repeatY: 1, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, repeatX: 1, repeatY: 1, anisotropy})
  };
}

// Custom Cinematic Sunset-Backlit GGX PBR Hero ShaderMaterial!
// Gives razor-clean golden sunset rim-lighting, smooth tangent-space normal-mapped muscle sculpting,
// rich velvety crimson & deep midnight-navy depth, and metallic cuff glints — completely immune to
// foggy washout or behind-camera flat glare!
const HERO_VERT = /* glsl */`
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const HERO_FRAG = /* glsl */`
  uniform sampler2D uMap;
  uniform sampler2D uNormalMap;
  uniform sampler2D uRoughMap;
  uniform float uHasMap;
  uniform float uHasNormal;
  uniform float uHasRough;
  uniform vec3 uColor;
  uniform float uRoughness;
  uniform float uMetalness;
  uniform float uNormalScale;
  uniform float uRimStrength;
  uniform vec3 uRimColor;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  // Screen-space cotangent frame for seamless artifact-free tangent-space normal mapping on any loft
  mat3 cotangentFrame(vec3 N, vec3 p, vec2 uv) {
    vec3 dp1 = dFdx(p);
    vec3 dp2 = dFdy(p);
    vec2 duv1 = dFdx(uv);
    vec2 duv2 = dFdy(uv);
    vec3 dp2perp = cross(dp2, N);
    vec3 dp1perp = cross(N, dp1);
    vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
    vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
    float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-6);
    return mat3(T * invmax, B * invmax, N);
  }

  float D_GGX(float NdotH, float a) {
    float a2 = a * a;
    float d = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
    return a2 / (3.14159265 * d * d + 1e-5);
  }

  void main() {
    vec3 albedo = uColor;
    if (uHasMap > 0.5) {
      albedo *= texture2D(uMap, vUv).rgb;
    }

    float rough = uRoughness;
    if (uHasRough > 0.5) {
      rough *= texture2D(uRoughMap, vUv).g;
    }
    rough = clamp(rough, 0.12, 0.96);

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = normalize(vWorldNormal);
    if (uHasNormal > 0.5) {
      vec3 mapN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
      mapN.xy *= uNormalScale;
      mat3 TBN = cotangentFrame(N, -V, vUv);
      N = normalize(TBN * mapN);
    }

    // 1. Primary Sunset Back-Key Light (shining from down the Manhattan canyon ahead of the hero: -Z!)
    vec3 sunDir = normalize(vec3(-0.14, 0.36, -0.92));
    // 2. Sculpting Side-Top Fill (gently carves shoulder blades, spine valley, spider emblem & calves!)
    vec3 keyDir = normalize(vec3(0.56, 0.62, 0.55));
    // 3. Soft Cool Left Rim-Fill
    vec3 fillDir = normalize(vec3(-0.72, 0.35, 0.60));

    float NdotV = max(dot(N, V), 0.001);
    float NdotSun = max(dot(N, sunDir), 0.0);
    float NdotKey = max(dot(N, keyDir), 0.0);
    float NdotFill = max(dot(N, fillDir), 0.0);

    // Wrapped soft diffuse for realistic fabric/muscle curvature (zero harsh cartoon bands!)
    float keyWrap = clamp((dot(N, keyDir) + 0.32) / 1.32, 0.0, 1.0);
    float fillWrap = clamp((dot(N, fillDir) + 0.28) / 1.28, 0.0, 1.0);

    vec3 diffColor = albedo * (1.0 - uMetalness);
    vec3 F0 = mix(vec3(0.032), albedo, uMetalness);

    // Rich directional diffuse modeling + cool sky top bounce + warm street bottom bounce
    vec3 hemi = mix(vec3(0.24, 0.16, 0.13), vec3(0.26, 0.36, 0.56), N.y * 0.5 + 0.5);
    vec3 lighting = hemi * 0.68;
    lighting += vec3(1.00, 0.88, 0.76) * keyWrap * 0.92;
    lighting += vec3(0.58, 0.72, 0.95) * fillWrap * 0.36;
    lighting += vec3(1.00, 0.72, 0.42) * NdotSun * 1.10;

    vec3 color = diffColor * lighting;

    // Subtle physically-based GGX specular sheen along muscle curves & brushed metal cuffs
    float a = rough * rough;
    vec3 Hkey = normalize(keyDir + V);
    float NdotHKey = max(dot(N, Hkey), 0.0);
    vec3 Fkey = F0 + (1.0 - F0) * pow(1.0 - max(dot(Hkey, V), 0.0), 5.0);
    float specKey = D_GGX(NdotHKey, a) * 0.24;
    color += Fkey * specKey * vec3(1.00, 0.90, 0.78) * (0.35 + 0.65 * NdotKey) * (0.28 + 1.65 * uMetalness);

    vec3 Hsun = normalize(sunDir + V);
    float NdotHSun = max(dot(N, Hsun), 0.0);
    float specSun = D_GGX(NdotHSun, a) * 0.28;
    color += F0 * specSun * vec3(1.00, 0.76, 0.48) * (0.4 + 0.6 * uMetalness);

    // Iconic IMG_6785.jpeg Golden Sunset Backlit Fresnel Rim Halo!
    // Crisp thin rim edge (pow 3.65) wrapping silhouette edges without washing boots orange or lighting undersides
    float fresnel = pow(1.0 - NdotV, 3.65);
    float topBias = clamp(N.y * 0.45 + 0.65, 0.12, 1.05);
    float sideSunBias = clamp(0.60 + 0.40 * (1.0 - abs(N.z)), 0.30, 1.0);
    vec3 rimTint = mix(uRimColor, albedo * 1.45 + uRimColor * 0.45, 0.28);
    color += rimTint * fresnel * topBias * sideSunBias * uRimStrength;

    // Prevent hero specular/rim from over-blooming past UnrealBloomPass threshold (1.15)
    color = min(color, vec3(1.04));
    gl_FragColor = vec4(color, 1.0);
  }
`;

function createHeroShaderMaterial({
  map = null,
  normalMap = null,
  roughnessMap = null,
  color = '#ffffff',
  roughness = 0.72,
  metalness = 0.04,
  normalScale = 1.0,
  rimStrength = 0.68,
  rimColor = '#ffbe70'
} = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: HERO_VERT,
    fragmentShader: HERO_FRAG,
    uniforms: {
      uMap: {value: map},
      uNormalMap: {value: normalMap},
      uRoughMap: {value: roughnessMap},
      uHasMap: {value: map ? 1.0 : 0.0},
      uHasNormal: {value: normalMap ? 1.0 : 0.0},
      uHasRough: {value: roughnessMap ? 1.0 : 0.0},
      uColor: {value: new THREE.Color(color)},
      uRoughness: {value: roughness},
      uMetalness: {value: metalness},
      uNormalScale: {value: normalScale},
      uRimStrength: {value: rimStrength},
      uRimColor: {value: new THREE.Color(rimColor)}
    },
    fog: false
  });
}

// Double-strand braided organic 3D spider-silk cord (primary undulating strand + twisted helical filament!)
function createBraidedWebGeometry() {
  const buildStrand = (rTop, rBot, phase, ampX, ampZ, twistFreq, radialSegs = 6, heightSegs = 26) => {
    const geo = new THREE.CylinderGeometry(rTop, rBot, 1, radialSegs, heightSegs, true);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i); // [-0.5 .. +0.5]
      const env = Math.sin((y + 0.5) * Math.PI);
      const wx = (Math.sin(y * twistFreq + phase) * ampX + Math.sin(y * 78.0 + phase) * 0.010) * env;
      const wz = (Math.cos(y * twistFreq * 0.85 + phase) * ampZ + Math.cos(y * 64.0) * 0.008) * env;
      const braid = 1.0 + 0.24 * Math.sin(y * 68.0 + phase) * env;
      pos.setX(i, pos.getX(i) * braid + wx);
      pos.setZ(i, pos.getZ(i) * braid + wz);
    }
    geo.computeVertexNormals();
    return geo;
  };

  const g1 = buildStrand(0.082, 0.036, 0.0, 0.026, 0.022, 32.0, 7, 26);
  const g2 = buildStrand(0.034, 0.018, 2.1, 0.068, 0.058, 52.0, 5, 26);

  // Merge both strands into a single BufferGeometry (1 draw call per web!)
  const p1 = g1.attributes.position.array;
  const p2 = g2.attributes.position.array;
  const n1 = g1.attributes.normal.array;
  const n2 = g2.attributes.normal.array;
  const i1 = g1.index.array;
  const i2 = g2.index.array;

  const pos = new Float32Array(p1.length + p2.length);
  pos.set(p1, 0);
  pos.set(p2, p1.length);

  const norm = new Float32Array(n1.length + n2.length);
  norm.set(n1, 0);
  norm.set(n2, n1.length);

  const vertOff = p1.length / 3;
  const idx = new Uint16Array(i1.length + i2.length);
  idx.set(i1, 0);
  for (let k = 0; k < i2.length; k++) idx[i1.length + k] = i2[k] + vertOff;

  g1.dispose();
  g2.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  return merged;
}

export function createHeroMesh(heroIdx, anisotropy = 4) {
  const isP1 = heroIdx === 0;
  const torsoTex = createTorsoSuitTextures(isP1, anisotropy);
  const maskTex = createMaskTextures(isP1, anisotropy);
  const sleeveTex = createSleeveBootTextures(isP1, true, anisotropy);
  const bootTex = createSleeveBootTextures(isP1, false, anisotropy);
  const navyTex = createNavyLegTextures(isP1, anisotropy);

  const depthMat = new THREE.MeshDepthMaterial({depthPacking: THREE.RGBADepthPacking});
  const rimCol = isP1 ? '#ffbd6e' : '#8ae4ff';

  const torsoMat = createHeroShaderMaterial({
    map: torsoTex.map,
    normalMap: torsoTex.normalMap,
    roughnessMap: torsoTex.roughnessMap,
    roughness: 0.78,
    metalness: 0.04,
    normalScale: 1.15,
    rimStrength: 0.72,
    rimColor: rimCol
  });
  const maskMat = createHeroShaderMaterial({
    map: maskTex.map,
    normalMap: maskTex.normalMap,
    roughness: 0.64,
    metalness: 0.04,
    normalScale: 0.95,
    rimStrength: 0.80,
    rimColor: rimCol
  });
  const sleeveMat = createHeroShaderMaterial({
    map: sleeveTex.map,
    normalMap: sleeveTex.normalMap,
    roughness: 0.66,
    metalness: 0.04,
    normalScale: 1.0,
    rimStrength: 0.76,
    rimColor: rimCol
  });
  const bootMat = createHeroShaderMaterial({
    map: bootTex.map,
    normalMap: bootTex.normalMap,
    color: '#e6d8da',
    roughness: 0.62,
    metalness: 0.05,
    normalScale: 1.0,
    rimStrength: 0.58,
    rimColor: rimCol
  });
  const navyMat = createHeroShaderMaterial({
    map: navyTex.map,
    normalMap: navyTex.normalMap,
    roughness: 0.72,
    metalness: 0.06,
    normalScale: 1.0,
    rimStrength: 0.62,
    rimColor: rimCol
  });
  const cuffMat = createHeroShaderMaterial({
    color: '#b8c4d2',
    roughness: 0.22,
    metalness: 0.90,
    rimStrength: 0.95,
    rimColor: '#ffe0b0'
  });
  const cuffDarkMat = createHeroShaderMaterial({
    color: '#161b26',
    roughness: 0.45,
    metalness: 0.62,
    rimStrength: 0.45,
    rimColor: '#ffd49e'
  });
  const soleMat = createHeroShaderMaterial({
    color: '#1b0709',
    roughness: 0.88,
    metalness: 0.05,
    rimStrength: 0.28,
    rimColor: '#ffa864'
  });

  const makeMesh = (geo, mat, castShadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    if (castShadow) {
      m.castShadow = true;
      m.customDepthMaterial = depthMat;
    }
    return m;
  };

  const root = new THREE.Group();

  // 1. Silky-Smooth Catmull-Rom Sculpted Human Torso (36 radial segs x ~28 vertical slices!)
  const torsoGeo = createSmoothLoftedGeo([
    {y: -0.70, rx: 0.12, rz: 0.11, oz: 0.01},                                                   // closed smooth pelvis base
    {y: -0.62, rx: 0.29, rz: 0.22, oz: 0.025, gluteSplit: 0.044},                               // lower sculpted glutes
    {y: -0.50, rx: 0.345, rz: 0.248, oz: 0.036, gluteSplit: 0.058},                             // rounded athletic glutes
    {y: -0.36, rx: 0.335, rz: 0.225, oz: 0.012, backGroove: 0.028},                             // upper hips / belt line
    {y: -0.18, rx: 0.285, rz: 0.195, oz: -0.004, backGroove: 0.034},                            // sleek narrow Spider-Man waist
    {y:  0.04, rx: 0.345, rz: 0.222, oz: -0.012, backGroove: 0.042, latFlare: 0.018},           // lower ribcage / lats
    {y:  0.26, rx: 0.450, rz: 0.255, oz: -0.016, backGroove: 0.048, scapula: 0.026, latFlare: 0.026}, // sculpted V-taper lats
    {y:  0.48, rx: 0.512, rz: 0.264, oz: -0.008, backGroove: 0.046, scapula: 0.044, frontBulge: 0.035}, // scapulae / upper back
    {y:  0.65, rx: 0.510, rz: 0.240, oz: 0.002, backGroove: 0.026, scapula: 0.024},             // broad athletic shoulders
    {y:  0.79, rx: 0.300, rz: 0.185, oz: 0.008, backGroove: 0.014},                             // smooth trapezius slope
    {y:  0.90, rx: 0.135, rz: 0.132, oz: 0.006}                                                 // slender athletic neck collar
  ], 36, 3);
  root.add(makeMesh(torsoGeo, torsoMat));

  // 2. Proportionate Sculpted Neck & Sleek Anatomical Spider-Mask Head (24 radial segs!)
  const neckGeo = createSmoothLoftedGeo([
    {y: 0.85, rx: 0.145, rz: 0.140, oz: 0.006},
    {y: 0.98, rx: 0.114, rz: 0.118, oz: 0.002},
    {y: 1.09, rx: 0.118, rz: 0.124, oz: -0.004}
  ], 20, 2);
  root.add(makeMesh(neckGeo, maskMat, false));

  const headGeo = createSmoothLoftedGeo([
    {y: 1.04, rx: 0.112, rz: 0.126, oz: -0.014}, // chin / jaw base
    {y: 1.13, rx: 0.162, rz: 0.186, oz: -0.018}, // sleek jawline
    {y: 1.24, rx: 0.194, rz: 0.218, oz: -0.006}, // cheekbones & lower occiput
    {y: 1.36, rx: 0.200, rz: 0.228, oz:  0.010}, // parietal / back of cranium
    {y: 1.46, rx: 0.162, rz: 0.182, oz:  0.008}, // upper crown
    {y: 1.52, rx: 0.080, rz: 0.090, oz:  0.002}, // top dome
    {y: 1.545, rx: 0.006, rz: 0.006, oz: 0.000}
  ], 24, 3);
  root.add(makeMesh(headGeo, maskMat));

  // Shared smooth anatomical joint cap geometry (zero exposed open-tube seams at shoulders, elbows, hips, knees!)
  const jointCapGeo = new THREE.SphereGeometry(1, 18, 14);

  // 3. Seamless Sculpted Arms: Deltoid Cap -> Bicep/Tricep -> Tapered Forearm -> Web-Shooter -> Curved 5-Finger Hand!
  const upperArmGeo = createSmoothLoftedGeo([
    {y: -0.10, rx: 0.115, rz: 0.115},           // deeply embedded shoulder socket
    {y:  0.02, rx: 0.160, rz: 0.154},           // full rounded deltoid cap
    {y:  0.16, rx: 0.154, rz: 0.150},           // lower deltoid taper
    {y:  0.38, rx: 0.132, rz: 0.138, oz: 0.012},// sculpted bicep + tricep horseshoe
    {y:  0.58, rx: 0.106, rz: 0.110},           // above elbow
    {y:  0.69, rx: 0.098, rz: 0.100}            // smooth elbow joint
  ], 20, 2);

  const forearmGeo = createSmoothLoftedGeo([
    {y: -0.02, rx: 0.098, rz: 0.100},           // elbow overlap
    {y:  0.16, rx: 0.116, rz: 0.112, oz: 0.008},// brachioradialis forearm swell
    {y:  0.38, rx: 0.090, rz: 0.086},           // sleek lower forearm taper
    {y:  0.56, rx: 0.070, rz: 0.064},           // wrist base
    {y:  0.66, rx: 0.066, rz: 0.056}            // slim articulated wrist
  ], 20, 2);

  // Sculpted organic palm loft (replaces boxy BoxGeometry!)
  const palmGeo = createSmoothLoftedGeo([
    {y: -0.01, rx: 0.062, rz: 0.044},
    {y:  0.04, rx: 0.082, rz: 0.042},
    {y:  0.10, rx: 0.092, rz: 0.036},
    {y:  0.14, rx: 0.084, rz: 0.028},
    {y:  0.155, rx: 0.045, rz: 0.016}
  ], 16, 2);

  const makeArm = side => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.43, 0.635, -0.008);

    // Seamless rounded deltoid shoulder cap blending trapezius, scapulae & upper arm
    const deltCap = makeMesh(jointCapGeo, bootMat, false);
    deltCap.scale.set(0.168, 0.156, 0.154);
    deltCap.position.set(-side * 0.015, 0.015, 0.002);
    pivot.add(deltCap);

    const upperArm = makeMesh(upperArmGeo, sleeveMat);
    if (side < 0) upperArm.scale.x = -1; // Mirror inner-navy bicep panel cleanly onto inside of left arm!
    pivot.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, 0.665, 0);
    const elbowCap = makeMesh(jointCapGeo, bootMat, false);
    elbowCap.scale.set(0.098, 0.098, 0.100);
    elbow.add(elbowCap);
    const forearm = makeMesh(forearmGeo, bootMat);
    elbow.add(forearm);

    // Detailed Brushed Titanium-Silver Web-Shooter Gauntlet (recessed black core + twin bevel rings + wrist nozzle)
    const cuffCore = makeMesh(new THREE.CylinderGeometry(0.072, 0.078, 0.12, 18), cuffDarkMat, false);
    cuffCore.position.set(0, 0.575, 0);
    const cuffRing1 = makeMesh(new THREE.CylinderGeometry(0.081, 0.085, 0.034, 18), cuffMat, false);
    cuffRing1.position.set(0, 0.535, 0);
    const cuffRing2 = makeMesh(new THREE.CylinderGeometry(0.077, 0.080, 0.030, 18), cuffMat, false);
    cuffRing2.position.set(0, 0.585, 0);
    const cuffRing3 = makeMesh(new THREE.CylinderGeometry(0.073, 0.075, 0.022, 18), cuffMat, false);
    cuffRing3.position.set(0, 0.628, 0);
    elbow.add(cuffCore, cuffRing1, cuffRing2, cuffRing3);

    // Sculpted Organic Palm + 5 Articulated 2-Segment Curved Tapered Fingers!
    const hand = new THREE.Group();
    hand.position.set(0, 0.66, 0);
    hand.scale.setScalar(1.16);
    hand.add(makeMesh(palmGeo, bootMat, false));

    // [baseX, baseY, len1, len2, zSplay, curl1, curl2, rad]
    const fingerSpecs = [
      [-0.082 * side, 0.060, 0.068, 0.056, -0.78 * side, 0.24, 0.34, 0.020], // thumb
      [-0.058 * side, 0.132, 0.095, 0.078, -0.32 * side, 0.16, 0.28, 0.017], // index
      [-0.018 * side, 0.142, 0.105, 0.084, -0.06 * side, 0.24, 0.38, 0.018], // middle
      [ 0.024 * side, 0.136, 0.096, 0.076,  0.18 * side, 0.26, 0.38, 0.017], // ring
      [ 0.062 * side, 0.122, 0.078, 0.062,  0.46 * side, 0.18, 0.28, 0.015]  // pinky
    ];
    for (const [fx, fy, l1, l2, rz, c1, c2, rad] of fingerSpecs) {
      const fBase = new THREE.Group();
      fBase.position.set(fx, fy, 0.0);
      fBase.rotation.set(c1, 0, rz);
      const seg1 = makeMesh(new THREE.CylinderGeometry(rad * 0.86, rad, l1, 8), bootMat, false);
      seg1.position.y = l1 * 0.5;
      fBase.add(seg1);

      const fTip = new THREE.Group();
      fTip.position.y = l1;
      fTip.rotation.x = c2;
      const seg2 = makeMesh(new THREE.CylinderGeometry(rad * 0.52, rad * 0.84, l2, 8), bootMat, false);
      seg2.position.y = l2 * 0.48;
      fTip.add(seg2);
      fBase.add(fTip);
      hand.add(fBase);
    }

    elbow.add(hand);
    pivot.add(elbow);
    root.add(pivot);
    return {pivot, elbow, hand};
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // 4. Sculpted Muscular Legs (Seamless Pelvis -> Athletic Thighs -> Rounded Knee Cap -> Contoured Calves & Sleek Boots!)
  const thighGeo = createSmoothLoftedGeo([
    {y:  0.14, rx: 0.080, rz: 0.085},            // closed upper hip dome
    {y:  0.04, rx: 0.188, rz: 0.198, oz: 0.010}, // deeply nested inside sculpted glutes (ZERO crotch gap!)
    {y: -0.10, rx: 0.196, rz: 0.206, oz: 0.014}, // upper hamstring & quad fullness
    {y: -0.32, rx: 0.176, rz: 0.188, oz: 0.008}, // athletic mid-thigh
    {y: -0.56, rx: 0.138, rz: 0.146},            // sleek taper toward knee
    {y: -0.76, rx: 0.114, rz: 0.122},            // above kneecap
    {y: -0.84, rx: 0.068, rz: 0.072}             // closed rounded knee dome (ZERO open-tube rim ring!)
  ], 22, 2);

  const calfGeo = createSmoothLoftedGeo([
    {y:  0.06, rx: 0.056, rz: 0.060},            // closed upper knee dome (ZERO open-tube rim ring!)
    {y: -0.02, rx: 0.108, rz: 0.116},            // smooth knee-collar transition
    {y: -0.16, rx: 0.134, rz: 0.148, oz: 0.028}, // sculpted gastrocnemius calf peak
    {y: -0.36, rx: 0.118, rz: 0.126, oz: 0.018}, // lower calf muscle taper
    {y: -0.58, rx: 0.086, rz: 0.094, oz: 0.004}, // slender Achilles & boot shaft
    {y: -0.74, rx: 0.078, rz: 0.088, oz: 0.006}, // slim ankle
    {y: -0.80, rx: 0.084, rz: 0.096, oz: 0.010}  // heel collar
  ], 22, 2);

  // Sleek Sculpted Curved Superhero Boot (zero boxy cubes — smooth heel, arch, instep & rounded toe!)
  const bootGeo = createSmoothLoftedGeo([
    {y: -0.88, rx: 0.074, rz: 0.148, oz: -0.072}, // bottom edge of curved boot
    {y: -0.83, rx: 0.088, rz: 0.172, oz: -0.076}, // contoured instep & rounded toe box
    {y: -0.77, rx: 0.082, rz: 0.142, oz: -0.056}, // bridge of foot
    {y: -0.72, rx: 0.068, rz: 0.098, oz: -0.028}, // ankle join
    {y: -0.69, rx: 0.036, rz: 0.052, oz: -0.012}
  ], 18, 2);

  const soleGeo = createSmoothLoftedGeo([
    {y: -0.900, rx: 0.068, rz: 0.142, oz: -0.074},
    {y: -0.880, rx: 0.078, rz: 0.156, oz: -0.074},
    {y: -0.868, rx: 0.066, rz: 0.136, oz: -0.072}
  ], 16, 1);

  const makeLeg = side => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.152, -0.54, 0.012);

    // Smooth rounded hip-socket bridge merging pelvis glutes seamlessly into thighs
    const hipCap = makeMesh(jointCapGeo, navyMat, false);
    hipCap.scale.set(0.194, 0.190, 0.204);
    hipCap.position.set(0, 0.01, 0.012);
    hip.add(hipCap);

    hip.add(makeMesh(thighGeo, navyMat));

    // Real anatomical knee joint with sculpted spherical knee cap (zero white seam ring!)
    const knee = new THREE.Group();
    knee.position.set(0, -0.79, 0.0);
    const kneeCap = makeMesh(jointCapGeo, navyMat, false);
    kneeCap.scale.set(0.114, 0.114, 0.122);
    knee.add(kneeCap);
    knee.add(makeMesh(calfGeo, bootMat));
    knee.add(makeMesh(bootGeo, bootMat, false));
    knee.add(makeMesh(soleGeo, soleMat, false));

    hip.add(knee);
    root.add(hip);
    return {hip, knee};
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // 5. Braided Double-Strand Organic White Spider-Silk Webs
  const ropeGeo = createBraidedWebGeometry();
  const ropeMat = new THREE.MeshStandardMaterial({
    color: '#f5f7fc',
    emissive: '#dce8f8',
    emissiveIntensity: 0.56,
    roughness: 0.40,
    metalness: 0.04,
    fog: false
  });
  const leftRopeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  const rightRopeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  leftRopeMesh.visible = false;
  rightRopeMesh.visible = false;

  root.scale.setScalar(1.74);

  return {
    root,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    leftRopeMesh,
    rightRopeMesh,
    textures: [
      torsoTex.map, torsoTex.normalMap, torsoTex.roughnessMap,
      maskTex.map, maskTex.normalMap,
      sleeveTex.map, sleeveTex.normalMap,
      bootTex.map, bootTex.normalMap,
      navyTex.map, navyTex.normalMap
    ]
  };
}

// Drive fluid, dynamic Spider-Man mid-air acrobatics (matching IMG_6785.jpeg!)
export function updateHeroPose(hm, hr, g, twoP, canyonHalfW, heroZ, tmpA, tmpB, tmpDir, tmpUp) {
  if (!hr || hr.crashed) {
    hm.root.visible = false;
    hm.leftRopeMesh.visible = false;
    hm.rightRopeMesh.visible = false;
    return;
  }
  hm.root.visible = true;
  const hx = hr.laneX * (twoP ? 10.5 : 8.5);
  const hy = clamp(hr.alt, 1.5, 96);
  hm.root.position.set(hx, hy, heroZ);

  const swinging = hr.leftRope.active || hr.rightRope.active;
  const bothWeb = hr.leftRope.active && hr.rightRope.active;
  const bank = clamp((hr.laneX - hr.baseX) * 0.45 + (hr.rightRope.active ? 0.22 : 0) - (hr.leftRope.active ? 0.22 : 0), -0.45, 0.45);
  const breath = Math.sin(g.elapsed * 4.5 + hr.id) * 0.028;

  // Dynamic torso pitch & banking
  hm.root.rotation.set(swinging ? -0.15 + breath : 0.44, 0, -bank * 0.82);

  // Arms: wide athletic Y-stretch with subtle natural elbow flex & web-gripping wrists
  if (hr.leftRope.active) {
    hm.leftArm.pivot.rotation.set(-0.22, 0.12, 0.70);
    hm.leftArm.elbow.rotation.set(-0.14, 0.04, 0.08);
    hm.leftArm.hand.rotation.set(0.10, 0.15, -0.06);
  } else {
    hm.leftArm.pivot.rotation.set(0.55, 0, 2.22);
    hm.leftArm.elbow.rotation.set(0.38, 0, -0.26);
    hm.leftArm.hand.rotation.set(0.15, 0, 0);
  }
  if (hr.rightRope.active) {
    hm.rightArm.pivot.rotation.set(-0.22, -0.12, -0.70);
    hm.rightArm.elbow.rotation.set(-0.14, -0.04, -0.08);
    hm.rightArm.hand.rotation.set(0.10, -0.15, 0.06);
  } else {
    hm.rightArm.pivot.rotation.set(0.55, 0, -2.22);
    hm.rightArm.elbow.rotation.set(0.38, 0, 0.26);
    hm.rightArm.hand.rotation.set(0.15, 0, 0);
  }

  // Iconic dynamic asymmetric mid-air Spider-Man knee tuck matching IMG_6785.jpeg:
  // Left thigh swings outward-forward & left crimson boot tucks cleanly across behind;
  // Right thigh drops gracefully slightly lower with natural athletic knee bend & trailing crimson boot!
  if (bothWeb || swinging) {
    const swingWave = Math.sin(g.elapsed * 3.8 + hr.id) * 0.045;
    hm.leftLeg.hip.rotation.set(0.46 + swingWave, 0.16, -0.32);
    hm.leftLeg.knee.rotation.set(-1.58, 0, 0.26);
    hm.rightLeg.hip.rotation.set(0.14 - swingWave, -0.10, 0.14);
    hm.rightLeg.knee.rotation.set(-1.24, 0, -0.16);
  } else {
    hm.leftLeg.hip.rotation.set(-0.18, 0, -0.14);
    hm.leftLeg.knee.rotation.set(-0.84, 0, 0.04);
    hm.rightLeg.hip.rotation.set(-0.28, 0, 0.14);
    hm.rightLeg.knee.rotation.set(-1.02, 0, -0.04);
  }

  hm.root.updateMatrixWorld(true);

  const syncRope = (ropeData, handObj, ropeMesh) => {
    if (!ropeData.active) {
      ropeMesh.visible = false;
      return;
    }
    handObj.getWorldPosition(tmpA);
    const relZ = Math.max(8, ropeData.anchorZ - g.worldZ);
    tmpB.set(ropeData.sideX * canyonHalfW * 1.02, clamp(ropeData.anchorAlt, 32, 128), -relZ);
    const shootT = clamp(ropeData.shootT, 0.08, 1);
    tmpB.lerpVectors(tmpA, tmpB, shootT);
    tmpDir.subVectors(tmpB, tmpA);
    const dist = tmpDir.length();
    if (dist < 0.2) {
      ropeMesh.visible = false;
      return;
    }
    ropeMesh.visible = true;
    ropeMesh.position.copy(tmpA).addScaledVector(tmpDir, 0.5);
    ropeMesh.scale.set(1, dist, 1);
    ropeMesh.quaternion.setFromUnitVectors(tmpUp, tmpDir.normalize());
  };

  syncRope(hr.leftRope, hm.leftArm.hand, hm.leftRopeMesh);
  syncRope(hr.rightRope, hm.rightArm.hand, hm.rightRopeMesh);
}
