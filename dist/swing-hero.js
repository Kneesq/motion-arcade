// Sculpted Anatomical PBR 3D Superhero Builder for Sky Swing (高空穿梭).
// 100% procedural (zero external 3D models or image downloads):
//   - Lofted multi-ring anatomical torso (trapezius, scapulae, spine groove, V-lats, waist, glutes)
//   - 512x512 Spider-suit PBR CanvasTextures (deep crimson webbed shoulder yoke, midnight-navy mid-back
//     with crimson 8-legged back spider emblem, tailored waist belt, woven athletic micro-textile bump)
//   - Fog-immune MeshPhysicalMaterial with fabric rim sheen so the hero stays deep & crisp against golden haze
//   - Seamless deltoid/biceps/forearm arms with gunmetal-silver web-shooter cuffs & splayed 5-finger hands
//   - Knee-jointed muscular thighs & contoured crimson boots with dark soles in asymmetric mid-air tuck
//   - Braided organic white spider-silk web strands
import * as THREE from './vendor/three/three.module.js';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finalizeTex(canvas, {srgb = false, repeatX = 1, repeatY = 1, anisotropy = 4} = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Smooth anatomical lofted mesh builder.
// Angle theta=0 -> +Z (BACK facing camera!), theta=PI -> -Z (FRONT), theta=±PI/2 -> ±X (sides).
// That way UV u=0.5 sits cleanly along the center of the hero's BACK!
function createLoftedGeo(sections, radialSegs = 22) {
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
    const chestPop = s.frontBulge || 0;
    const flatBack = s.backFlat || 0;

    for (let c = 0; c < cols; c++) {
      const u = c / radialSegs;
      const theta = (u - 0.5) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const backMask = Math.max(0, cosT);
      const frontMask = Math.max(0, -cosT);
      const spineDip = groove * Math.exp(-Math.pow(sinT * 4.4, 2)) * backMask;
      const scapulaSwell = (s.scapula || 0) * Math.exp(-Math.pow((Math.abs(sinT) - 0.52) * 3.6, 2)) * backMask;
      const zMod = -spineDip + scapulaSwell - flatBack * Math.pow(backMask, 3) + chestPop * Math.pow(frontMask, 2);

      const x = ox + sinT * s.rx;
      const z = oz + cosT * s.rz + (cosT >= 0 ? zMod : -zMod * 0.5);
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

// Draw crisp classic 8-legged angular back Spider emblem onto canvas at (cx, cy)
function drawSpiderEmblem(ctx, cx, cy, scale, color, strokeColor) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(1.8, scale * 0.048);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Upper cephalothorax + sleek diamond-oval abdomen
  ctx.beginPath();
  ctx.ellipse(0, -scale * 0.24, scale * 0.135, scale * 0.165, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, -scale * 0.10);
  ctx.quadraticCurveTo(scale * 0.24, scale * 0.08, 0, scale * 0.44);
  ctx.quadraticCurveTo(-scale * 0.24, scale * 0.08, 0, -scale * 0.10);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 4 pairs of sharp angular spider legs sweeping dynamically across the mid back
  ctx.strokeStyle = color;
  ctx.lineWidth = scale * 0.074;
  const legPaths = [
    [[0.08, -0.22], [0.27, -0.45], [0.44, -0.76]],
    [[0.12, -0.14], [0.39, -0.27], [0.62, -0.48]],
    [[0.13, -0.02], [0.43,  0.07], [0.62,  0.34]],
    [[0.10,  0.08], [0.31,  0.32], [0.43,  0.70]]
  ];
  for (const side of [-1, 1]) {
    for (const pts of legPaths) {
      ctx.beginPath();
      ctx.moveTo(side * pts[0][0] * scale, pts[0][1] * scale);
      ctx.lineTo(side * pts[1][0] * scale, pts[1][1] * scale);
      ctx.lineTo(side * pts[2][0] * scale, pts[2][1] * scale);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// 512x512 Anatomical Spider-Suit Torso PBR Textures (rich velvety crimson + deep midnight navy!)
// Canvas Y=0 is TOP of torso (v=1 -> neck/traps), Y=512 is BOTTOM (v=0 -> pelvis/glutes).
// Canvas X=256 (u=0.5) is BACK CENTER facing the camera!
function createTorsoSuitTextures(isP1, anisotropy = 4) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const bmpC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const bCtx = bmpC.getContext('2d');
  const rCtx = rghC.getContext('2d');

  const redBase = isP1 ? '#8a050d' : '#0a88cc';
  const redDeep = isP1 ? '#4e0308' : '#065280';
  const navyBase = isP1 ? '#061130' : '#1b0c42';
  const navyDeep = isP1 ? '#03081a' : '#0d0524';
  const emblemCol = isP1 ? '#a80712' : '#3ad2ff';

  // 1. Deep midnight-navy athletic base + matte woven roughness
  cCtx.fillStyle = navyBase;
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(176,176,176)';
  rCtx.fillRect(0, 0, size, size);

  // Subtle woven athletic micro-textile grain
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const alt = ((x + y) >> 2) & 1;
      cCtx.fillStyle = alt ? 'rgba(130,170,240,0.03)' : 'rgba(0,0,0,0.08)';
      cCtx.fillRect(x, y, 2, 2);
      bCtx.fillStyle = alt ? 'rgb(148,148,148)' : 'rgb(110,110,110)';
      bCtx.fillRect(x, y, 2, 2);
    }
  }

  // 2. Crimson Red Upper Shoulder Yoke (draping smoothly over traps & shoulders, framing the navy mid-back!)
  const drawYokePath = ctx => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(size, 0);
    ctx.lineTo(size, size * 0.34);
    ctx.bezierCurveTo(size * 0.80, size * 0.35, size * 0.67, size * 0.25, size * 0.50, size * 0.26);
    ctx.bezierCurveTo(size * 0.33, size * 0.25, size * 0.20, size * 0.35, 0, size * 0.34);
    ctx.closePath();
  };

  cCtx.save();
  drawYokePath(cCtx);
  const yokeGrad = cCtx.createLinearGradient(0, 0, 0, size * 0.36);
  yokeGrad.addColorStop(0, redBase);
  yokeGrad.addColorStop(1, redDeep);
  cCtx.fillStyle = yokeGrad;
  cCtx.fill();
  cCtx.clip();

  // Crisp fine black Spider webbing lines across the red shoulder yoke
  cCtx.strokeStyle = 'rgba(10, 3, 5, 0.68)';
  cCtx.lineWidth = 2.1;
  for (let x = 0; x <= size; x += 26) {
    cCtx.beginPath(); cCtx.moveTo(x, 0); cCtx.lineTo(x, size * 0.36); cCtx.stroke();
  }
  for (let y = 16; y < size * 0.36; y += 24) {
    cCtx.beginPath();
    for (let x = 0; x <= size; x += 26) {
      if (x === 0) cCtx.moveTo(x, y);
      else cCtx.quadraticCurveTo(x - 13, y + 6, x, y);
    }
    cCtx.stroke();
  }
  cCtx.restore();

  // Raised dark seam piping outlining the red yoke
  drawYokePath(cCtx);
  cCtx.strokeStyle = '#06080f';
  cCtx.lineWidth = 4.6;
  cCtx.stroke();
  drawYokePath(bCtx);
  bCtx.strokeStyle = 'rgb(232,232,232)';
  bCtx.lineWidth = 5;
  bCtx.stroke();

  // 3. Tailored Crimson Red Waist Belt Chevron (sleek band separating dark navy back from navy glutes!)
  const beltTop = size * 0.675;
  const beltH = size * 0.062;
  const drawBeltPath = ctx => {
    ctx.beginPath();
    ctx.moveTo(0, beltTop);
    ctx.quadraticCurveTo(size * 0.25, beltTop + 5, size * 0.50, beltTop + 12);
    ctx.quadraticCurveTo(size * 0.75, beltTop + 5, size, beltTop);
    ctx.lineTo(size, beltTop + beltH);
    ctx.quadraticCurveTo(size * 0.75, beltTop + beltH + 5, size * 0.50, beltTop + beltH + 12);
    ctx.quadraticCurveTo(size * 0.25, beltTop + beltH + 5, 0, beltTop + beltH);
    ctx.closePath();
  };
  cCtx.save();
  drawBeltPath(cCtx);
  const beltGrad = cCtx.createLinearGradient(0, beltTop, 0, beltTop + beltH + 12);
  beltGrad.addColorStop(0, redBase);
  beltGrad.addColorStop(1, redDeep);
  cCtx.fillStyle = beltGrad;
  cCtx.fill();
  cCtx.clip();
  cCtx.strokeStyle = 'rgba(10, 3, 5, 0.62)';
  cCtx.lineWidth = 1.8;
  for (let x = 0; x <= size; x += 22) {
    cCtx.beginPath(); cCtx.moveTo(x, beltTop - 4); cCtx.lineTo(x, beltTop + beltH + 18); cCtx.stroke();
  }
  cCtx.restore();
  drawBeltPath(cCtx);
  cCtx.strokeStyle = '#06080f';
  cCtx.lineWidth = 3.8;
  cCtx.stroke();

  // 4. Deep Anatomical Back Musculature AO Shading (spine groove, scapulae, V-lats, glutes)
  const spineGrad = cCtx.createLinearGradient(size * 0.44, 0, size * 0.56, 0);
  spineGrad.addColorStop(0, 'rgba(0,0,0,0)');
  spineGrad.addColorStop(0.5, 'rgba(2,4,10,0.58)');
  spineGrad.addColorStop(1, 'rgba(0,0,0,0)');
  cCtx.fillStyle = spineGrad;
  cCtx.fillRect(size * 0.44, size * 0.14, size * 0.12, size * 0.80);

  // Subtle glute contour shadow under belt
  const gluteGrad = cCtx.createLinearGradient(0, size * 0.74, 0, size);
  gluteGrad.addColorStop(0, 'rgba(30,50,95,0.10)');
  gluteGrad.addColorStop(0.65, 'rgba(0,0,0,0.18)');
  gluteGrad.addColorStop(1, 'rgba(0,0,0,0.52)');
  cCtx.fillStyle = gluteGrad;
  cCtx.fillRect(0, size * 0.74, size, size * 0.26);

  for (const sx of [-1, 1]) {
    const latX = size * (0.50 + sx * 0.12);
    const latGrad = cCtx.createRadialGradient(latX, size * 0.41, 4, latX, size * 0.41, size * 0.12);
    latGrad.addColorStop(0, 'rgba(70, 108, 178, 0.18)');
    latGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    cCtx.fillStyle = latGrad;
    cCtx.fillRect(latX - size * 0.14, size * 0.26, size * 0.28, size * 0.28);

    // Sleek dark athletic side seam sculpting the V-taper
    const sideX = size * (0.50 + sx * 0.25);
    cCtx.strokeStyle = navyDeep;
    cCtx.lineWidth = 7;
    cCtx.beginPath();
    cCtx.moveTo(sideX, size * 0.28);
    cCtx.lineTo(sideX - sx * 12, size * 0.70);
    cCtx.stroke();
  }

  // 5. Iconic Deep Crimson Back Spider Emblem centered cleanly on the midnight-navy mid-back
  drawSpiderEmblem(cCtx, size * 0.50, size * 0.48, size * 0.148, emblemCol, '#260407');
  drawSpiderEmblem(bCtx, size * 0.50, size * 0.48, size * 0.148, 'rgb(225,225,225)', 'rgb(165,165,165)');
  drawSpiderEmblem(rCtx, size * 0.50, size * 0.48, size * 0.148, 'rgb(115,115,115)', 'rgb(138,138,138)');

  return {
    map: finalizeTex(colC, {srgb: true, anisotropy}),
    bumpMap: finalizeTex(bmpC, {srgb: false, anisotropy}),
    roughnessMap: finalizeTex(rghC, {srgb: false, anisotropy})
  };
}

// 256x256 Deep Crimson Webbed Fabric Texture for Head, Arms & Boots
function createRedWebTextures(isP1, anisotropy = 4) {
  const size = 256;
  const colC = makeCanvas(size, size);
  const bmpC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const bCtx = bmpC.getContext('2d');

  cCtx.fillStyle = isP1 ? '#82050c' : '#0a88cc';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const alt = ((x + y) >> 2) & 1;
      cCtx.fillStyle = alt ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.10)';
      cCtx.fillRect(x, y, 2, 2);
      bCtx.fillStyle = alt ? 'rgb(152,152,152)' : 'rgb(106,106,106)';
      bCtx.fillRect(x, y, 2, 2);
    }
  }

  cCtx.strokeStyle = isP1 ? 'rgba(8, 2, 4, 0.74)' : 'rgba(6, 20, 38, 0.60)';
  bCtx.strokeStyle = 'rgb(64,64,64)';
  cCtx.lineWidth = 2.0;
  bCtx.lineWidth = 2.1;
  const step = 32;
  for (let x = 0; x <= size; x += step) {
    cCtx.beginPath(); cCtx.moveTo(x, 0); cCtx.lineTo(x, size); cCtx.stroke();
    bCtx.beginPath(); bCtx.moveTo(x, 0); bCtx.lineTo(x, size); bCtx.stroke();
  }
  for (let y = 0; y <= size; y += step) {
    cCtx.beginPath();
    bCtx.beginPath();
    for (let x = 0; x <= size; x += step) {
      if (x === 0) { cCtx.moveTo(x, y); bCtx.moveTo(x, y); }
      else {
        cCtx.quadraticCurveTo(x - step * 0.5, y + 6, x, y);
        bCtx.quadraticCurveTo(x - step * 0.5, y + 6, x, y);
      }
    }
    cCtx.stroke();
    bCtx.stroke();
  }

  return {
    map: finalizeTex(colC, {srgb: true, repeatX: 2, repeatY: 2, anisotropy}),
    bumpMap: finalizeTex(bmpC, {srgb: false, repeatX: 2, repeatY: 2, anisotropy})
  };
}

// 256x256 Deep Midnight-Navy Athletic Leg Texture with muscular hamstring shading & side piping
function createNavySuitTextures(isP1, anisotropy = 4) {
  const size = 256;
  const colC = makeCanvas(size, size);
  const bmpC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const bCtx = bmpC.getContext('2d');

  cCtx.fillStyle = isP1 ? '#061130' : '#1b0c42';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const alt = ((x + y) >> 2) & 1;
      cCtx.fillStyle = alt ? 'rgba(90,140,235,0.04)' : 'rgba(0,0,0,0.10)';
      cCtx.fillRect(x, y, 2, 2);
      bCtx.fillStyle = alt ? 'rgb(146,146,146)' : 'rgb(112,112,112)';
      bCtx.fillRect(x, y, 2, 2);
    }
  }
  // Subtle muscular quad/hamstring AO + dark outer-thigh piping
  const shadeGrad = cCtx.createLinearGradient(0, 0, size, 0);
  shadeGrad.addColorStop(0, 'rgba(0,0,0,0.38)');
  shadeGrad.addColorStop(0.5, 'rgba(40,85,185,0.16)');
  shadeGrad.addColorStop(1, 'rgba(0,0,0,0.38)');
  cCtx.fillStyle = shadeGrad;
  cCtx.fillRect(0, 0, size, size);

  cCtx.strokeStyle = 'rgba(3, 6, 16, 0.84)';
  cCtx.lineWidth = 4.5;
  cCtx.beginPath();
  cCtx.moveTo(size * 0.25, 0); cCtx.lineTo(size * 0.25, size);
  cCtx.moveTo(size * 0.75, 0); cCtx.lineTo(size * 0.75, size);
  cCtx.stroke();

  return {
    map: finalizeTex(colC, {srgb: true, repeatX: 1, repeatY: 2, anisotropy}),
    bumpMap: finalizeTex(bmpC, {srgb: false, repeatX: 1, repeatY: 2, anisotropy})
  };
}

// Organic braided/rippled 3D spider-silk cord (matches thick textured white webs in IMG_6785.jpeg!)
function createWebStrandGeometry() {
  const geo = new THREE.CylinderGeometry(0.088, 0.042, 1, 7, 22, true);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i); // [-0.5 .. +0.5]
    const env = Math.sin((y + 0.5) * Math.PI);
    const waveX = (Math.sin(y * 34.0) * 0.032 + Math.sin(y * 74.0) * 0.012) * env;
    const waveZ = (Math.cos(y * 28.0) * 0.026 + Math.cos(y * 62.0) * 0.010) * env;
    // Slight organic pinch/braid thickness variation along the silk strand
    const pinch = 1.0 + 0.22 * Math.sin(y * 56.0) * env;
    pos.setX(i, pos.getX(i) * pinch + waveX);
    pos.setZ(i, pos.getZ(i) * pinch + waveZ);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createHeroMesh(heroIdx, anisotropy = 4) {
  const isP1 = heroIdx === 0;
  const torsoTex = createTorsoSuitTextures(isP1, anisotropy);
  const redTex = createRedWebTextures(isP1, anisotropy);
  const navyTex = createNavySuitTextures(isP1, anisotropy);

  // Low specularIntensity (0.06) + low envMapIntensity (0.06) + fog:false eliminates warm dielectric glare
  // from behind-camera sun/rim lights so the Spider-suit reads as rich, deep velvety crimson & midnight blue!
  const torsoMat = new THREE.MeshPhysicalMaterial({
    color: '#9aa8c4',
    map: torsoTex.map,
    bumpMap: torsoTex.bumpMap,
    roughnessMap: torsoTex.roughnessMap,
    bumpScale: 0.048,
    roughness: 0.90,
    metalness: 0.0,
    specularIntensity: 0.06,
    envMapIntensity: 0.06,
    fog: false
  });
  const redMat = new THREE.MeshPhysicalMaterial({
    color: '#b0b8c8',
    map: redTex.map,
    bumpMap: redTex.bumpMap,
    bumpScale: 0.042,
    roughness: 0.82,
    metalness: 0.0,
    specularIntensity: 0.08,
    envMapIntensity: 0.07,
    fog: false
  });
  const navyMat = new THREE.MeshPhysicalMaterial({
    color: '#889ec8',
    map: navyTex.map,
    bumpMap: navyTex.bumpMap,
    bumpScale: 0.038,
    roughness: 0.86,
    metalness: 0.0,
    specularIntensity: 0.06,
    envMapIntensity: 0.06,
    fog: false
  });
  const cuffMat = new THREE.MeshStandardMaterial({
    color: '#b5c0ce',
    roughness: 0.24,
    metalness: 0.88,
    envMapIntensity: 0.85,
    fog: false
  });
  const cuffTrimMat = new THREE.MeshStandardMaterial({
    color: '#12151c',
    roughness: 0.55,
    metalness: 0.45,
    envMapIntensity: 0.25,
    fog: false
  });
  const soleMat = new THREE.MeshStandardMaterial({
    color: '#1a0608',
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.12,
    fog: false
  });

  const root = new THREE.Group();

  // 1. Continuous Anatomical Sculpted Human Torso (pelvis/glutes -> narrow waist -> V-lats -> scapulae -> traps)
  const torsoGeo = createLoftedGeo([
    {y: -0.70, rx: 0.20, rz: 0.16, oz: 0.02},                                  // seamless pelvis base (no crotch gap!)
    {y: -0.58, rx: 0.35, rz: 0.25, oz: 0.045, backGroove: 0.055},              // sculpted athletic glutes
    {y: -0.40, rx: 0.355, rz: 0.235, oz: 0.015, backGroove: 0.035},            // hips / waist belt
    {y: -0.20, rx: 0.305, rz: 0.205, oz: 0.00, backGroove: 0.03},              // narrow athletic waist
    {y:  0.02, rx: 0.365, rz: 0.23, oz: -0.01, backGroove: 0.04},              // lower ribcage / lats
    {y:  0.26, rx: 0.455, rz: 0.265, oz: -0.02, backGroove: 0.05, scapula: 0.025}, // broad V-lats
    {y:  0.49, rx: 0.52, rz: 0.275, oz: -0.01, backGroove: 0.05, scapula: 0.05, frontBulge: 0.04}, // upper back / scapulae
    {y:  0.66, rx: 0.535, rz: 0.25, oz: 0.00, backGroove: 0.032, scapula: 0.032},  // broad athletic shoulders
    {y:  0.80, rx: 0.33, rz: 0.195, oz: 0.01, backGroove: 0.018},              // trapezius slope
    {y:  0.92, rx: 0.155, rz: 0.145, oz: 0.01}                                 // neck base
  ], 24);
  const torso = new THREE.Mesh(torsoGeo, torsoMat);
  torso.castShadow = true;
  root.add(torso);

  // 2. Realistic Proportionate Athletic Neck & Sleek Sculpted Human Head
  const neckGeo = createLoftedGeo([
    {y: 0.87, rx: 0.155, rz: 0.145, oz: 0.01},
    {y: 1.00, rx: 0.122, rz: 0.122, oz: 0.00},
    {y: 1.09, rx: 0.128, rz: 0.132, oz: 0.00}
  ], 14);
  const neck = new THREE.Mesh(neckGeo, redMat);
  root.add(neck);

  const headGeo = createLoftedGeo([
    {y: 1.05, rx: 0.125, rz: 0.138, oz: -0.01},
    {y: 1.14, rx: 0.175, rz: 0.198, oz: -0.02},
    {y: 1.25, rx: 0.205, rz: 0.228, oz: -0.01},
    {y: 1.37, rx: 0.210, rz: 0.236, oz: 0.01},
    {y: 1.47, rx: 0.165, rz: 0.186, oz: 0.01},
    {y: 1.53, rx: 0.068, rz: 0.078, oz: 0.00},
    {y: 1.55, rx: 0.01, rz: 0.01, oz: 0.00}
  ], 18);
  const head = new THREE.Mesh(headGeo, redMat);
  head.castShadow = true;
  root.add(head);

  // 3. Sculpted Articulated Arms: seamless deltoid -> biceps -> elbow -> forearm -> gunmetal cuff -> splayed 5-finger hand!
  const upperArmGeo = createLoftedGeo([
    {y: -0.08, rx: 0.150, rz: 0.150}, // deep shoulder cap embedded seamlessly into torso
    {y:  0.10, rx: 0.172, rz: 0.162}, // sculpted deltoid cap
    {y:  0.34, rx: 0.142, rz: 0.146}, // athletic biceps/triceps
    {y:  0.58, rx: 0.112, rz: 0.116}, // lower biceps
    {y:  0.68, rx: 0.104, rz: 0.108}  // elbow joint
  ], 16);

  const forearmGeo = createLoftedGeo([
    {y: 0.00, rx: 0.104, rz: 0.108},  // elbow
    {y: 0.19, rx: 0.122, rz: 0.118},  // forearm muscle swell
    {y: 0.45, rx: 0.086, rz: 0.082},  // tapered lower forearm
    {y: 0.65, rx: 0.072, rz: 0.064}   // slim wrist
  ], 16);

  const makeArm = side => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.43, 0.67, -0.01);

    const upperArm = new THREE.Mesh(upperArmGeo, redMat);
    upperArm.castShadow = true;
    pivot.add(upperArm);

    // Classic Spider-suit midnight-navy inner-bicep stripe
    const underStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.074, 0.44, 8), navyMat);
    underStripe.position.set(-side * 0.082, 0.34, 0.01);
    pivot.add(underStripe);

    const elbow = new THREE.Group();
    elbow.position.set(0, 0.66, 0);
    const forearm = new THREE.Mesh(forearmGeo, redMat);
    elbow.add(forearm);

    // Gunmetal-silver dual web-shooter wrist cuff with dark recess channel (matches IMG_6785.jpeg!)
    const cuffBase = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.082, 0.11, 12), cuffTrimMat);
    cuffBase.position.set(0, 0.59, 0);
    const cuffA = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.088, 0.044, 12), cuffMat);
    cuffA.position.set(0, 0.555, 0);
    const cuffB = new THREE.Mesh(new THREE.CylinderGeometry(0.079, 0.082, 0.036, 12), cuffMat);
    cuffB.position.set(0, 0.625, 0);
    elbow.add(cuffBase, cuffA, cuffB);

    // Sculpted 5-fingered splayed superhero hand (prominent heroic silhouette against the sky!)
    const hand = new THREE.Group();
    hand.position.set(0, 0.69, 0);
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.145, 0.068), redMat);
    palm.position.set(0, 0.055, 0);
    hand.add(palm);

    const fingerSpecs = [
      // [xOffset, yLen, zAngle, xAngle] — wide heroic 5-finger fan!
      [-0.105 * side, 0.135, -0.68 * side, 0.20], // thumb
      [-0.060 * side, 0.185, -0.28 * side, 0.10], // index
      [-0.016 * side, 0.200, -0.05 * side, 0.15], // middle
      [ 0.032 * side, 0.185,  0.18 * side, 0.16], // ring
      [ 0.078 * side, 0.155,  0.44 * side, 0.12]  // pinky
    ];
    for (const [fx, flen, rz, rx] of fingerSpecs) {
      const f = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.023, flen, 6), redMat);
      f.position.set(fx, 0.115 + flen * 0.44, 0.008);
      f.rotation.set(rx, 0, rz);
      hand.add(f);
    }
    elbow.add(hand);
    pivot.add(elbow);
    root.add(pivot);
    return {pivot, elbow, hand};
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // 4. Sculpted Knee-Jointed Muscular Legs (seamless athletic navy thighs + tall crimson calves & contoured boots!)
  const thighGeo = createLoftedGeo([
    {y:  0.08, rx: 0.200, rz: 0.210}, // embedded deeply into pelvis/glutes (zero hip seam!)
    {y: -0.16, rx: 0.195, rz: 0.205}, // muscular upper quad & hamstring
    {y: -0.44, rx: 0.160, rz: 0.170}, // tapered mid thigh
    {y: -0.70, rx: 0.126, rz: 0.134}, // above knee
    {y: -0.80, rx: 0.118, rz: 0.126}  // knee cap
  ], 16);

  const calfGeo = createLoftedGeo([
    {y:  0.04, rx: 0.118, rz: 0.126}, // seamless knee overlap
    {y: -0.18, rx: 0.142, rz: 0.152, oz: 0.025}, // athletic gastrocnemius calf swell!
    {y: -0.46, rx: 0.104, rz: 0.112}, // lower crimson boot shaft
    {y: -0.68, rx: 0.086, rz: 0.094}, // slim ankle
    {y: -0.78, rx: 0.094, rz: 0.102}  // sculpted heel collar
  ], 16);

  // Sculpted contoured superhero boot (rounded toe box + raised heel + dark treaded sole)
  const bootGeo = createLoftedGeo([
    {y: -0.84, rx: 0.084, rz: 0.145, oz: -0.065},
    {y: -0.79, rx: 0.092, rz: 0.162, oz: -0.065},
    {y: -0.74, rx: 0.076, rz: 0.125, oz: -0.045},
    {y: -0.70, rx: 0.040, rz: 0.065, oz: -0.025}
  ], 14);

  const makeLeg = side => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.165, -0.56, 0.01);

    const thigh = new THREE.Mesh(thighGeo, navyMat);
    thigh.castShadow = true;
    hip.add(thigh);

    // Real anatomical knee joint so crimson boots tuck sharply behind like IMG_6785.jpeg!
    const knee = new THREE.Group();
    knee.position.set(0, -0.78, 0.0);
    const calf = new THREE.Mesh(calfGeo, redMat);
    calf.castShadow = true;
    knee.add(calf);

    const boot = new THREE.Mesh(bootGeo, redMat);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.148, 0.022, 0.295), soleMat);
    sole.position.set(0, -0.85, -0.065);
    knee.add(boot, sole);

    hip.add(knee);
    root.add(hip);
    return {hip, knee};
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // 5. Braided Organic White Spider-Silk Web Strands (textured natural silk white, NOT thin glowing laser)
  const ropeGeo = createWebStrandGeometry();
  const ropeMat = new THREE.MeshStandardMaterial({
    color: '#f2f5fa',
    emissive: '#d6e4f5',
    emissiveIntensity: 0.62,
    roughness: 0.42,
    metalness: 0.04,
    fog: false
  });
  const leftRopeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  const rightRopeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  leftRopeMesh.visible = false;
  rightRopeMesh.visible = false;

  root.scale.setScalar(1.72);

  return {
    root,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    leftRopeMesh,
    rightRopeMesh,
    textures: [torsoTex.map, torsoTex.bumpMap, torsoTex.roughnessMap, redTex.map, redTex.bumpMap, navyTex.map, navyTex.bumpMap]
  };
}

// Drive realistic, asymmetric Spider-Man mid-air acrobatics (matching IMG_6785.jpeg!)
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
  const breath = Math.sin(g.elapsed * 4.5 + hr.id) * 0.03;

  // Dynamic torso pitch & banking
  hm.root.rotation.set(swinging ? -0.14 + breath : 0.44, 0, -bank * 0.85);

  // Arms: iconic wide Y-grip (~45° spread) along spider-silk strands; swept-back dive when freefalling!
  if (hr.leftRope.active) {
    hm.leftArm.pivot.rotation.set(-0.20, 0.08, 0.74);
    hm.leftArm.elbow.rotation.set(-0.06, 0, 0.06);
  } else {
    hm.leftArm.pivot.rotation.set(0.55, 0, 2.22);
    hm.leftArm.elbow.rotation.set(0.35, 0, -0.25);
  }
  if (hr.rightRope.active) {
    hm.rightArm.pivot.rotation.set(-0.20, -0.08, -0.74);
    hm.rightArm.elbow.rotation.set(-0.06, 0, -0.06);
  } else {
    hm.rightArm.pivot.rotation.set(0.55, 0, -2.22);
    hm.rightArm.elbow.rotation.set(0.35, 0, 0.25);
  }

  // Asymmetric heroic mid-air knee tuck matching IMG_6785.jpeg:
  // Left leg tucked higher & angled outward with sculpted crimson calf/boot clearly visible;
  // Right leg trails slightly lower with a natural ~64° knee bend showing full crimson calf & boot!
  if (bothWeb || swinging) {
    const swingWave = Math.sin(g.elapsed * 3.8 + hr.id) * 0.05;
    hm.leftLeg.hip.rotation.set(0.32 + swingWave, 0.12, -0.24);
    hm.leftLeg.knee.rotation.set(-1.38, 0, 0.16);
    hm.rightLeg.hip.rotation.set(0.06 - swingWave, -0.06, 0.08);
    hm.rightLeg.knee.rotation.set(-1.12, 0, -0.08);
  } else {
    hm.leftLeg.hip.rotation.set(-0.18, 0, -0.12);
    hm.leftLeg.knee.rotation.set(-0.82, 0, 0);
    hm.rightLeg.hip.rotation.set(-0.28, 0, 0.12);
    hm.rightLeg.knee.rotation.set(-0.98, 0, 0);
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
