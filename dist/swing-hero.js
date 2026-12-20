// Stylized-Realistic Procedural PBR 3D Superhero Rig for Sky Swing (高空穿梭).
// 100% procedural (zero external .glb/.gltf models or image downloads), tuned for 60fps on GitHub Pages:
//   Step 1: Multi-part articulated rig (pelvis -> spine -> chest -> neck -> head,
//           shoulders -> elbows -> wrists/hands with 5 articulated 2-joint fingers,
//           hips -> knees -> ankles/boots) + sculpted 3D suit/armor volume (3D raised back spider
//           emblem, shoulder/chest yoke accents, 3D waist belt + titanium clasp, mask eye lenses,
//           titanium-silver web-shooter gauntlets, V-cut boot collars, curved boots).
//           All geometries are built ONCE via createHeroGeometrySet() and reused across P1/P2 & limbs.
//   Step 2: Genuine Three.js PBR materials (MeshPhysicalMaterial / MeshStandardMaterial) with
//           256–512px procedural micro-hex weave & Sobel tangent-space normal/roughness maps,
//           3-tone palette with satin-vs-matte roughness contrast, and crisp golden sunset rim light.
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

// Convert grayscale heightfield canvas into a smooth Tangent-Space Normal Map via 3x3 Sobel filter
function heightCanvasToNormalCanvas(heightCanvas, strength = 2.4) {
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
      let ny =  dY * strength;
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

// Catmull-Rom spline interpolation for smooth organic anatomical lofts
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

function subdivideSections(sections, subdiv = 2) {
  if (subdiv <= 1 || sections.length < 3) return sections;
  const keys = ['y', 'rx', 'rz', 'ox', 'oz', 'backGroove', 'scapula', 'frontBulge', 'gluteSplit', 'latFlare'];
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
        const v = catmullRom(getVal(i - 1, k), getVal(i, k), getVal(i + 1, k), getVal(i + 2, k), t);
        obj[k] = (k === 'rx' || k === 'rz') ? Math.max(0.004, v) : v;
      }
      out.push(obj);
    }
  }
  return out;
}

// Smooth anatomical lofted mesh builder.
// Angle theta=0 -> +Z (BACK facing camera), theta=PI -> -Z (FRONT), UV u=0.5 -> BACK center!
function createSmoothLoftedGeo(controlSections, radialSegs = 24, subdiv = 2) {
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
    const latFlare = s.latFlare || 0;

    for (let c = 0; c < cols; c++) {
      const u = c / radialSegs;
      const theta = (u - 0.5) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      const backMask = Math.max(0, cosT);
      const frontMask = Math.max(0, -cosT);
      const absSin = Math.abs(sinT);

      const spineDip = groove * Math.exp(-Math.pow(sinT * 5.0, 2)) * backMask;
      const scapulaSwell = scapula * Math.exp(-Math.pow((absSin - 0.48) * 3.8, 2)) * backMask;
      const gluteCheeks = gluteSplit * (
        1.15 * Math.exp(-Math.pow((absSin - 0.44) * 3.4, 2)) -
        0.95 * Math.exp(-Math.pow(sinT * 7.0, 2))
      ) * backMask;
      const latSwell = latFlare * Math.exp(-Math.pow((absSin - 0.88) * 4.5, 2));

      const x = ox + sinT * (s.rx + latSwell);
      const zMod = -spineDip + scapulaSwell + gluteCheeks + chestPop * Math.pow(frontMask, 2);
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

// Merge an array of indexed BufferGeometries into a single draw-call geometry (disposes sources!)
function mergeGeometries(geos) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const idx = new Uint16Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const p = g.attributes.position.array;
    const n = g.attributes.normal ? g.attributes.normal.array : null;
    const t = g.attributes.uv ? g.attributes.uv.array : null;
    const vCount = g.attributes.position.count;
    pos.set(p, vOff * 3);
    if (n) norm.set(n, vOff * 3);
    if (t) uv.set(t, vOff * 2);
    if (g.index) {
      const gi = g.index.array;
      for (let k = 0; k < gi.length; k++) idx[iOff + k] = gi[k] + vOff;
      iOff += gi.length;
    } else {
      for (let k = 0; k < vCount; k++) idx[iOff + k] = vOff + k;
      iOff += vCount;
    }
    vOff += vCount;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  return merged;
}

// Build a real 3D sculpted raised Back Spider Emblem hugging the upper-back curvature (1 draw call!)
function createBackSpiderGeometry() {
  const parts = [];
  // Surface z-offset hugging the back of upperTorsoGeo (origin at spine y = -0.34, center at local y = 0.56)
  const backZ = (x, y) => {
    const dy = y - 0.56;
    return 0.246 - x * x * 0.42 - dy * dy * 0.14;
  };

  // Sculpted upper cephalothorax + tapered diamond abdomen
  const thorax = new THREE.SphereGeometry(0.044, 12, 10);
  thorax.scale(0.85, 1.05, 0.45);
  thorax.translate(0, 0.655, backZ(0, 0.655));
  parts.push(thorax);

  const abdomen = new THREE.SphereGeometry(0.068, 12, 10);
  abdomen.scale(0.72, 1.38, 0.45);
  abdomen.translate(0, 0.515, backZ(0, 0.515));
  parts.push(abdomen);

  // Helper to add a contoured 3D cylindrical leg segment between two 3D back-surface points
  const up = new THREE.Vector3(0, 1, 0);
  const addLegSeg = (p0, p1, r0, r1) => {
    const dir = new THREE.Vector3().subVectors(p1, p0);
    const len = dir.length();
    const cyl = new THREE.CylinderGeometry(r1, r0, len, 6, 1);
    const quat = new THREE.Quaternion().setFromUnitVectors(up, dir.clone().normalize());
    const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
    const mat4 = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
    cyl.applyMatrix4(mat4);
    parts.push(cyl);
  };

  // 4 pairs of sharp sculpted 3D angular spider legs wrapping around the mid/upper back
  const legDefs = [
    [[0.025, 0.645], [0.092, 0.725], [0.150, 0.835]],
    [[0.036, 0.615], [0.132, 0.665], [0.215, 0.742]],
    [[0.038, 0.575], [0.142, 0.545], [0.205, 0.448]],
    [[0.028, 0.535], [0.100, 0.450], [0.136, 0.325]]
  ];
  for (const side of [-1, 1]) {
    for (const [a, b, c] of legDefs) {
      const v0 = new THREE.Vector3(side * a[0], a[1], backZ(a[0], a[1]));
      const v1 = new THREE.Vector3(side * b[0], b[1], backZ(b[0], b[1]) + 0.006);
      const v2 = new THREE.Vector3(side * c[0], c[1], backZ(c[0], c[1]) + 0.002);
      addLegSeg(v0, v1, 0.0155, 0.0135);
      addLegSeg(v1, v2, 0.0135, 0.0085);
    }
  }
  return mergeGeometries(parts);
}

// Double-strand braided organic 3D spider-silk cord (1 draw call per web!)
function createBraidedWebGeometry() {
  const buildStrand = (rTop, rBot, phase, ampX, ampZ, twistFreq, radialSegs = 6, heightSegs = 24) => {
    const geo = new THREE.CylinderGeometry(rTop, rBot, 1, radialSegs, heightSegs, true);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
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
  return mergeGeometries([
    buildStrand(0.080, 0.036, 0.0, 0.025, 0.022, 32.0, 7, 24),
    buildStrand(0.032, 0.017, 2.1, 0.064, 0.056, 52.0, 5, 24)
  ]);
}

// Shared Geometry Pool built ONCE and reused across both P1/P2 heroes and all mirrored limbs/fingers!
export function createHeroGeometrySet() {
  // 1. Pelvis / sculpted athletic glutes (local origin at pelvis center y = -0.50)
  const pelvisGeo = createSmoothLoftedGeo([
    {y: -0.22, rx: 0.12, rz: 0.11, oz: 0.008},
    {y: -0.14, rx: 0.285, rz: 0.215, oz: 0.024, gluteSplit: 0.044},
    {y: -0.02, rx: 0.348, rz: 0.246, oz: 0.036, gluteSplit: 0.058},
    {y:  0.12, rx: 0.338, rz: 0.224, oz: 0.012, backGroove: 0.024},
    {y:  0.22, rx: 0.295, rz: 0.198, oz: -0.002}
  ], 28, 2);

  // 2. Sculpted 3D Raised Waist Belt Chevron hugging the pelvis-to-spine joint (zero waist seam!)
  const beltGeo = createSmoothLoftedGeo([
    {y:  0.10, rx: 0.342, rz: 0.232, oz: 0.014},
    {y:  0.14, rx: 0.354, rz: 0.240, oz: 0.012},
    {y:  0.19, rx: 0.346, rz: 0.232, oz: 0.006},
    {y:  0.22, rx: 0.312, rz: 0.210, oz: 0.002}
  ], 28, 2);
  const beltTrimGeo = new THREE.TorusGeometry(0.28, 0.014, 8, 28);
  beltTrimGeo.rotateX(Math.PI * 0.5);
  beltTrimGeo.scale(1.22, 1.0, 0.85);
  const beltClaspGeo = new THREE.BoxGeometry(0.11, 0.072, 0.042);

  // 3. Upper Torso (local origin at spine pivot y = -0.34 -> extends from y = -0.04 up to neck y = 1.24)
  const upperTorsoGeo = createSmoothLoftedGeo([
    {y: -0.04, rx: 0.285, rz: 0.192, oz: 0.002},
    {y:  0.14, rx: 0.288, rz: 0.196, oz: -0.004, backGroove: 0.032},                                  // narrow waist
    {y:  0.36, rx: 0.352, rz: 0.224, oz: -0.012, backGroove: 0.042, latFlare: 0.020},                 // lower lats
    {y:  0.58, rx: 0.455, rz: 0.256, oz: -0.016, backGroove: 0.048, scapula: 0.028, latFlare: 0.028}, // broad V-lats
    {y:  0.80, rx: 0.516, rz: 0.266, oz: -0.008, backGroove: 0.046, scapula: 0.046, frontBulge: 0.042}, // scapulae & pecs
    {y:  0.97, rx: 0.514, rz: 0.242, oz: 0.002, backGroove: 0.026, scapula: 0.026},                   // athletic shoulders
    {y:  1.11, rx: 0.305, rz: 0.188, oz: 0.008, backGroove: 0.014},                                   // sculpted trapezius
    {y:  1.23, rx: 0.138, rz: 0.134, oz: 0.006}                                                       // neck collar
  ], 32, 3);

  // Sculpted 3D Raised Shoulder/Trap Armor Accent Pads (framing upper shoulder silhouette!)
  const shoulderPadGeo = createSmoothLoftedGeo([
    {y: -0.06, rx: 0.142, rz: 0.146},
    {y:  0.02, rx: 0.178, rz: 0.168, oz: 0.008},
    {y:  0.10, rx: 0.166, rz: 0.158},
    {y:  0.16, rx: 0.118, rz: 0.116}
  ], 18, 2);

  // Sculpted 3D Back Spider Emblem Relief
  const backSpiderGeo = createBackSpiderGeometry();

  // 4. Sculpted Neck & Anatomical Spider-Mask Head + Expressive 3D Eye Lenses
  const neckGeo = createSmoothLoftedGeo([
    {y: -0.04, rx: 0.146, rz: 0.140, oz: 0.006},
    {y:  0.10, rx: 0.114, rz: 0.118, oz: 0.002},
    {y:  0.22, rx: 0.118, rz: 0.124, oz: -0.004}
  ], 18, 2);

  const headGeo = createSmoothLoftedGeo([
    {y: -0.04, rx: 0.112, rz: 0.126, oz: -0.014},
    {y:  0.05, rx: 0.164, rz: 0.188, oz: -0.018},
    {y:  0.16, rx: 0.196, rz: 0.220, oz: -0.006},
    {y:  0.28, rx: 0.202, rz: 0.230, oz:  0.010},
    {y:  0.38, rx: 0.164, rz: 0.184, oz:  0.008},
    {y:  0.44, rx: 0.080, rz: 0.090, oz:  0.002},
    {y:  0.465, rx: 0.006, rz: 0.006, oz: 0.000}
  ], 24, 3);

  // Sleek angled almond Spider-eye lens shell (reused left & right!)
  const eyeShape = new THREE.Shape();
  eyeShape.moveTo(-0.052, -0.012);
  eyeShape.quadraticCurveTo(-0.005, 0.046, 0.056, 0.026);
  eyeShape.quadraticCurveTo(0.028, -0.036, -0.052, -0.012);
  const eyeFrameGeo = new THREE.ExtrudeGeometry(eyeShape, {depth: 0.016, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2});
  eyeFrameGeo.center();
  const eyeLensGeo = new THREE.ExtrudeGeometry(eyeShape, {depth: 0.012, bevelEnabled: false});
  eyeLensGeo.center();
  eyeLensGeo.scale(0.76, 0.72, 1.0);

  // 5. Seamless Articulated Arms, Titanium Web-Shooter Gauntlet, Contoured Palm & Reusable Fingers
  const upperArmGeo = createSmoothLoftedGeo([
    {y: -0.08, rx: 0.116, rz: 0.116},
    {y:  0.04, rx: 0.164, rz: 0.156},
    {y:  0.18, rx: 0.154, rz: 0.150},
    {y:  0.38, rx: 0.132, rz: 0.138, oz: 0.012},
    {y:  0.58, rx: 0.106, rz: 0.110},
    {y:  0.69, rx: 0.098, rz: 0.100}
  ], 18, 2);

  const forearmGeo = createSmoothLoftedGeo([
    {y: -0.02, rx: 0.098, rz: 0.100},
    {y:  0.16, rx: 0.118, rz: 0.114, oz: 0.008},
    {y:  0.38, rx: 0.090, rz: 0.086},
    {y:  0.56, rx: 0.070, rz: 0.064},
    {y:  0.66, rx: 0.066, rz: 0.056}
  ], 18, 2);

  const cuffCoreGeo = new THREE.CylinderGeometry(0.073, 0.079, 0.12, 16);
  const cuffRingGeo = new THREE.CylinderGeometry(0.083, 0.086, 0.032, 16);
  const cuffNozzleGeo = new THREE.BoxGeometry(0.032, 0.072, 0.032);

  const palmGeo = createSmoothLoftedGeo([
    {y: -0.01, rx: 0.064, rz: 0.044},
    {y:  0.04, rx: 0.084, rz: 0.042},
    {y:  0.10, rx: 0.094, rz: 0.036},
    {y:  0.14, rx: 0.084, rz: 0.028},
    {y:  0.155, rx: 0.046, rz: 0.016}
  ], 14, 2);

  // Reusable unit finger phalanges (scaled per finger so all 20 segments share 2 tiny geometries!)
  const fingerProxGeo = new THREE.CylinderGeometry(0.84, 1.0, 1.0, 7);
  fingerProxGeo.translate(0, 0.5, 0);
  const fingerDistGeo = new THREE.CylinderGeometry(0.50, 0.84, 1.0, 7);
  fingerDistGeo.translate(0, 0.48, 0);

  // 6. Sculpted Muscular Legs, Boot Collar Accents, Curved Superhero Boots & Soles
  const thighGeo = createSmoothLoftedGeo([
    {y:  0.14, rx: 0.080, rz: 0.085},
    {y:  0.04, rx: 0.190, rz: 0.200, oz: 0.010},
    {y: -0.10, rx: 0.198, rz: 0.208, oz: 0.014},
    {y: -0.32, rx: 0.176, rz: 0.188, oz: 0.008},
    {y: -0.56, rx: 0.138, rz: 0.146},
    {y: -0.76, rx: 0.114, rz: 0.122},
    {y: -0.84, rx: 0.068, rz: 0.072}
  ], 20, 2);

  const calfGeo = createSmoothLoftedGeo([
    {y:  0.06, rx: 0.056, rz: 0.060},
    {y: -0.02, rx: 0.110, rz: 0.118},
    {y: -0.16, rx: 0.136, rz: 0.150, oz: 0.028},
    {y: -0.36, rx: 0.118, rz: 0.126, oz: 0.018},
    {y: -0.58, rx: 0.086, rz: 0.094, oz: 0.004},
    {y: -0.74, rx: 0.078, rz: 0.088, oz: 0.006},
    {y: -0.80, rx: 0.084, rz: 0.096, oz: 0.010}
  ], 20, 2);

  // Raised 3D V-cut boot cuff armor collar wrapping the top of each crimson calf!
  const bootCollarGeo = new THREE.TorusGeometry(0.118, 0.016, 8, 20);
  bootCollarGeo.rotateX(Math.PI * 0.5);
  bootCollarGeo.scale(0.98, 1.0, 1.06);

  // Sculpted curved boot (local origin at ankle y = -0.78)
  const bootGeo = createSmoothLoftedGeo([
    {y: -0.10, rx: 0.076, rz: 0.150, oz: -0.072},
    {y: -0.05, rx: 0.090, rz: 0.174, oz: -0.076},
    {y:  0.01, rx: 0.084, rz: 0.144, oz: -0.056},
    {y:  0.06, rx: 0.068, rz: 0.100, oz: -0.028},
    {y:  0.09, rx: 0.036, rz: 0.052, oz: -0.012}
  ], 16, 2);

  const heelGuardGeo = new THREE.CylinderGeometry(0.082, 0.086, 0.085, 14, 1, false, -Math.PI * 0.55, Math.PI * 1.1);
  const soleGeo = createSmoothLoftedGeo([
    {y: -0.120, rx: 0.070, rz: 0.144, oz: -0.074},
    {y: -0.100, rx: 0.080, rz: 0.158, oz: -0.074},
    {y: -0.088, rx: 0.068, rz: 0.138, oz: -0.072}
  ], 14, 1);

  const jointCapGeo = new THREE.SphereGeometry(1, 16, 12);
  const ropeGeo = createBraidedWebGeometry();

  return {
    pelvisGeo, beltGeo, beltTrimGeo, beltClaspGeo,
    upperTorsoGeo, shoulderPadGeo, backSpiderGeo,
    neckGeo, headGeo, eyeFrameGeo, eyeLensGeo,
    upperArmGeo, forearmGeo, cuffCoreGeo, cuffRingGeo, cuffNozzleGeo,
    palmGeo, fingerProxGeo, fingerDistGeo,
    thighGeo, calfGeo, bootCollarGeo, bootGeo, heelGuardGeo, soleGeo,
    jointCapGeo, ropeGeo
  };
}

// Subtle micro-hex tech-suit weave (clean athletic texture at 256–512px!)
function drawMicroHexWeave(ctx, hCtx, size, spacing = 10, alphaCol = 0.045, hDelta = 11) {
  const rowH = spacing * 0.866;
  ctx.save();
  hCtx.save();
  ctx.strokeStyle = `rgba(0, 0, 0, ${alphaCol})`;
  ctx.lineWidth = 0.85;
  hCtx.strokeStyle = `rgb(${128 - hDelta},${128 - hDelta},${128 - hDelta})`;
  hCtx.lineWidth = 0.95;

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

// 512x512 Upper Torso PBR Maps (capped at 512px!): crimson webbed shoulder yoke + deep midnight-navy back
function createUpperTorsoTextures(isP1, anisotropy = 4) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');
  const rCtx = rghC.getContext('2d');

  const redHi   = isP1 ? '#9c0912' : '#1298db';
  const redMid  = isP1 ? '#78060d' : '#0b6fa6';
  const redDark = isP1 ? '#4c0308' : '#07466b';
  const navyHi  = isP1 ? '#11224a' : '#2a1859';
  const navyMid = isP1 ? '#091532' : '#190d3b';
  const navyDrk = isP1 ? '#040a1c' : '#0d0622';

  // Base midnight-navy athletic fabric + higher matte roughness (0.82 -> rgb 210)
  const baseGrad = cCtx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0, navyHi);
  baseGrad.addColorStop(0.55, navyMid);
  baseGrad.addColorStop(1, navyDrk);
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, size, size);

  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(212,212,212)';
  rCtx.fillRect(0, 0, size, size);

  // Subtle anatomical musculature relief on the back (spine valley, scapulae, V-lats)
  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.56, size * 0.040, size * 0.36, 52, 'rgba(2,4,12,0.52)');
  for (const sx of [-1, 1]) {
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.10), size * 0.30, size * 0.10, size * 0.13, 206, 'rgba(255,175,165,0.06)');
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.12), size * 0.54, size * 0.11, size * 0.18, 200, 'rgba(70,115,205,0.14)');
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.06), size * 0.80, size * 0.055, size * 0.14, 184, 'rgba(60,95,180,0.08)');
  }
  drawMicroHexWeave(cCtx, hCtx, size, 10, 0.045, 11);

  // Crimson Red Upper Shoulder Yoke (draping smoothly across traps, shoulders & upper chest/back!)
  const drawYokePath = ctx => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(size, 0);
    ctx.lineTo(size, size * 0.43);
    ctx.bezierCurveTo(size * 0.80, size * 0.44, size * 0.66, size * 0.31, size * 0.50, size * 0.325);
    ctx.bezierCurveTo(size * 0.34, size * 0.31, size * 0.20, size * 0.44, 0, size * 0.43);
    ctx.closePath();
  };

  cCtx.save();
  hCtx.save();
  rCtx.save();
  drawYokePath(cCtx);
  const yokeGrad = cCtx.createLinearGradient(0, 0, 0, size * 0.45);
  yokeGrad.addColorStop(0, redHi);
  yokeGrad.addColorStop(0.55, redMid);
  yokeGrad.addColorStop(1, redDark);
  cCtx.fillStyle = yokeGrad;
  cCtx.fill();
  cCtx.clip();

  drawYokePath(hCtx);
  hCtx.clip();
  // Satin roughness contrast on crimson shoulder yoke vs matte navy back (0.64 -> rgb 164)
  drawYokePath(rCtx);
  rCtx.fillStyle = 'rgb(164,164,164)';
  rCtx.fill();

  cCtx.strokeStyle = 'rgba(10, 2, 4, 0.72)';
  hCtx.strokeStyle = 'rgb(64,64,64)';
  cCtx.lineWidth = 1.8;
  hCtx.lineWidth = 2.2;
  for (let x = 0; x <= size; x += 26) {
    cCtx.beginPath(); cCtx.moveTo(x, 0); cCtx.lineTo(x, size * 0.46); cCtx.stroke();
    hCtx.beginPath(); hCtx.moveTo(x, 0); hCtx.lineTo(x, size * 0.46); hCtx.stroke();
  }
  for (let y = 18; y < size * 0.46; y += 26) {
    cCtx.beginPath();
    hCtx.beginPath();
    for (let x = 0; x <= size; x += 26) {
      if (x === 0) { cCtx.moveTo(x, y); hCtx.moveTo(x, y); }
      else {
        cCtx.quadraticCurveTo(x - 13, y + 6, x, y);
        hCtx.quadraticCurveTo(x - 13, y + 6, x, y);
      }
    }
    cCtx.stroke();
    hCtx.stroke();
  }
  cCtx.restore();
  hCtx.restore();
  rCtx.restore();

  // Raised beveled dark seam piping outlining the red yoke & side ribs
  drawYokePath(cCtx);
  cCtx.strokeStyle = '#070a12';
  cCtx.lineWidth = 4.6;
  cCtx.stroke();
  drawYokePath(hCtx);
  hCtx.strokeStyle = 'rgb(220,220,220)';
  hCtx.lineWidth = 5.0;
  hCtx.stroke();

  for (const sx of [-1, 1]) {
    const sx0 = size * (0.50 + sx * 0.245);
    const sx1 = size * (0.50 + sx * 0.215);
    cCtx.strokeStyle = '#050812';
    cCtx.lineWidth = 4.2;
    cCtx.beginPath(); cCtx.moveTo(sx0, size * 0.36); cCtx.lineTo(sx1, size * 0.96); cCtx.stroke();
    hCtx.strokeStyle = 'rgb(88,88,88)';
    hCtx.lineWidth = 4.6;
    hCtx.beginPath(); hCtx.moveTo(sx0, size * 0.36); hCtx.lineTo(sx1, size * 0.96); hCtx.stroke();
  }

  // Soft AO bed behind the real 3D raised back Spider emblem so the 3D relief grounds naturally
  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.58, size * 0.14, size * 0.17, 118, 'rgba(2,4,10,0.38)');

  const normC = heightCanvasToNormalCanvas(hgtC, 2.5);
  return {
    map: finalizeTex(colC, {srgb: true, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, anisotropy}),
    roughnessMap: finalizeTex(rghC, {srgb: false, anisotropy})
  };
}

// 256x256 Red Webbed Suit Texture + Normal Map (reused across mask, sleeves, gloves, belt & boots!)
function createRedWebTextures(isP1, includeInnerNavyPanel, anisotropy = 4) {
  const size = 256;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');

  const g = cCtx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, isP1 ? '#9c0912' : '#1298db');
  g.addColorStop(0.58, isP1 ? '#76060d' : '#0b6fa6');
  g.addColorStop(1, isP1 ? '#4e0308' : '#07466b');
  cCtx.fillStyle = g;
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);

  drawMicroHexWeave(cCtx, hCtx, size, 8, 0.04, 10);

  cCtx.strokeStyle = isP1 ? 'rgba(10, 2, 4, 0.72)' : 'rgba(6, 20, 38, 0.62)';
  hCtx.strokeStyle = 'rgb(64,64,64)';
  cCtx.lineWidth = 1.35;
  hCtx.lineWidth = 1.65;
  const step = 24;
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
        cCtx.quadraticCurveTo(x - step * 0.5, y + 4.5, x, y);
        hCtx.quadraticCurveTo(x - step * 0.5, y + 4.5, x, y);
      }
    }
    cCtx.stroke();
    hCtx.stroke();
  }

  if (includeInnerNavyPanel) {
    const drawPanel = ctx => {
      ctx.beginPath();
      ctx.moveTo(size * 0.08, size * 0.04);
      ctx.quadraticCurveTo(size * 0.24, size * 0.14, size * 0.22, size * 0.88);
      ctx.lineTo(size * 0.02, size * 0.88);
      ctx.closePath();
    };
    drawPanel(cCtx);
    cCtx.fillStyle = isP1 ? '#0a1634' : '#1b0e40';
    cCtx.fill();
    cCtx.strokeStyle = '#06080f';
    cCtx.lineWidth = 3.2;
    cCtx.stroke();

    drawPanel(hCtx);
    hCtx.strokeStyle = 'rgb(212,212,212)';
    hCtx.lineWidth = 3.5;
    hCtx.stroke();
  }

  const normC = heightCanvasToNormalCanvas(hgtC, 2.3);
  return {
    map: finalizeTex(colC, {srgb: true, repeatX: 1, repeatY: 1, wrapT: THREE.RepeatWrapping, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, repeatX: 1, repeatY: 1, wrapT: THREE.RepeatWrapping, anisotropy})
  };
}

// 256x256 Matte Midnight-Navy Athletic Weave + Muscle Relief Normal Map (reused across pelvis & thighs!)
function createNavyWeaveTextures(isP1, anisotropy = 4) {
  const size = 256;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');

  cCtx.fillStyle = isP1 ? '#091532' : '#1a0e3d';
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);

  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.44, size * 0.20, size * 0.36, 194, 'rgba(65,110,210,0.16)');
  drawMicroHexWeave(cCtx, hCtx, size, 8, 0.045, 10);

  for (const px of [0.24, 0.76]) {
    cCtx.strokeStyle = '#040710';
    cCtx.lineWidth = 3.5;
    cCtx.beginPath(); cCtx.moveTo(size * px, 0); cCtx.lineTo(size * px, size); cCtx.stroke();
    hCtx.strokeStyle = 'rgb(80,80,80)';
    hCtx.lineWidth = 3.8;
    hCtx.beginPath(); hCtx.moveTo(size * px, 0); hCtx.lineTo(size * px, size); hCtx.stroke();
  }

  const normC = heightCanvasToNormalCanvas(hgtC, 2.3);
  return {
    map: finalizeTex(colC, {srgb: true, repeatX: 1, repeatY: 1, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, repeatX: 1, repeatY: 1, anisotropy})
  };
}

// Inject a crisp golden sunset Fresnel rim highlight into genuine Three.js MeshStandardMaterial / MeshPhysicalMaterial!
// Shares a single compiled GPU shader variant via customProgramCacheKey.
function applyHeroPBRRim(mat, rimHex, rimStrength = 0.72) {
  const rimColor = new THREE.Color(rimHex);
  mat.customProgramCacheKey = () => 'hero-pbr-sunset-rim-v1';
  mat.onBeforeCompile = shader => {
    shader.uniforms.uHeroRimColor = {value: rimColor};
    shader.uniforms.uHeroRimStrength = {value: rimStrength};
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uHeroRimColor;
        uniform float uHeroRimStrength;`
      )
      .replace(
        '#include <opaque_fragment>',
        `float heroNdotV = clamp( dot( normalize( geometryNormal ), normalize( geometryViewDir ) ), 0.0, 1.0 );
        float heroRim = pow( 1.0 - heroNdotV, 3.45 );
        float heroTop = clamp( geometryNormal.y * 0.45 + 0.65, 0.14, 1.05 );
        vec3 heroRimTint = mix( uHeroRimColor, diffuseColor.rgb * 1.4 + uHeroRimColor * 0.45, 0.25 );
        outgoingLight += heroRimTint * heroRim * heroTop * uHeroRimStrength;
        outgoingLight = min( outgoingLight, vec3( 1.06 ) );
        #include <opaque_fragment>`
      );
  };
  return mat;
}

// Build a complete 3-tone PBR material & texture set for one hero palette (P1 Crimson/Navy or P2 Cyan/Indigo)
function createHeroMaterialSet(isP1, anisotropy = 4) {
  const torsoTex = createUpperTorsoTextures(isP1, anisotropy);
  const sleeveTex = createRedWebTextures(isP1, true, anisotropy);
  const redTex = createRedWebTextures(isP1, false, anisotropy);
  const navyTex = createNavyWeaveTextures(isP1, anisotropy);
  const rimHex = isP1 ? '#ffbd6e' : '#8ae4ff';

  // Primary + Secondary PBR materials use low specularIntensity & envMapIntensity + fog:false
  // so the suit retains deep velvety crimson & midnight-navy depth under bright city lighting
  // while keeping genuine Three.js PBR roughness contrast and golden sunset rim highlights.
  const torsoMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#7c8db2',
    map: torsoTex.map,
    normalMap: torsoTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: torsoTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    specularIntensity: 0.05,
    envMapIntensity: 0.07,
    fog: false
  }), rimHex, 0.72);

  const redMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#969fb2',
    map: redTex.map,
    normalMap: redTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.70,
    metalness: 0.02,
    specularIntensity: 0.07,
    envMapIntensity: 0.08,
    fog: false
  }), rimHex, 0.60);

  const sleeveMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#969fb2',
    map: sleeveTex.map,
    normalMap: sleeveTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.70,
    metalness: 0.02,
    specularIntensity: 0.07,
    envMapIntensity: 0.08,
    fog: false
  }), rimHex, 0.64);

  const navyMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#6e86bc',
    map: navyTex.map,
    normalMap: navyTex.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 0.86,
    metalness: 0.03,
    specularIntensity: 0.04,
    envMapIntensity: 0.06,
    fog: false
  }), rimHex, 0.58);

  // Accent 1: Semi-gloss sculpted 3D Back Spider Emblem (pops cleanly off matte navy back!)
  const emblemMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: isP1 ? '#9e0912' : '#28c4f5',
    roughness: 0.36,
    metalness: 0.08,
    specularIntensity: 0.24,
    clearcoat: 0.24,
    clearcoatRoughness: 0.30,
    envMapIntensity: 0.16,
    fog: false
  }), rimHex, 0.50);

  // Accent 2: Brushed Titanium-Silver Web-Shooters & Gunmetal Belt Clasp (clamped below bloom threshold)
  const metalMat = applyHeroPBRRim(new THREE.MeshStandardMaterial({
    color: '#9aa6b5',
    roughness: 0.28,
    metalness: 0.86,
    envMapIntensity: 0.55,
    fog: false
  }), '#ffe0b0', 0.45);

  const claspMat = new THREE.MeshStandardMaterial({
    color: '#343e4f',
    roughness: 0.38,
    metalness: 0.72,
    envMapIntensity: 0.32,
    fog: false
  });

  // Accent 3: Semi-gloss dark seam trim, gauntlet chassis, boot collars & mask lens frames
  const trimMat = new THREE.MeshStandardMaterial({
    color: '#111620',
    roughness: 0.46,
    metalness: 0.24,
    envMapIntensity: 0.18,
    fog: false
  });

  // Mask satin-white eye lenses
  const lensMat = new THREE.MeshPhysicalMaterial({
    color: '#e6eefc',
    roughness: 0.20,
    metalness: 0.04,
    clearcoat: 0.65,
    clearcoatRoughness: 0.14,
    envMapIntensity: 0.42,
    fog: false
  });

  const soleMat = new THREE.MeshStandardMaterial({
    color: '#190709',
    roughness: 0.90,
    metalness: 0.04,
    envMapIntensity: 0.08,
    fog: false
  });

  const ropeMat = new THREE.MeshStandardMaterial({
    color: '#f5f7fc',
    emissive: '#dce8f8',
    emissiveIntensity: 0.56,
    roughness: 0.40,
    metalness: 0.04,
    fog: false
  });

  return {
    torsoMat, redMat, sleeveMat, navyMat, emblemMat, metalMat, claspMat, trimMat, lensMat, soleMat, ropeMat,
    textures: [
      torsoTex.map, torsoTex.normalMap, torsoTex.roughnessMap,
      sleeveTex.map, sleeveTex.normalMap,
      redTex.map, redTex.normalMap,
      navyTex.map, navyTex.normalMap
    ]
  };
}

export function createHeroMesh(heroIdx, anisotropy = 4, sharedGeos = null) {
  const isP1 = heroIdx === 0;
  const g = sharedGeos || createHeroGeometrySet();
  const m = createHeroMaterialSet(isP1, anisotropy);

  // Enable castShadow strictly on primary character meshes (torso, head, upper arms, thighs) for 60fps!
  const makeMesh = (geo, mat, castShadow = false) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = castShadow;
    return mesh;
  };

  const root = new THREE.Group();

  // 1. Articulated Pelvis + Sculpted 3D Waist Belt & Gunmetal Clasp
  const pelvis = new THREE.Group();
  pelvis.position.set(0, -0.50, 0);
  pelvis.add(makeMesh(g.pelvisGeo, m.navyMat, true));

  const belt = makeMesh(g.beltGeo, m.redMat, false);
  const beltTrimTop = makeMesh(g.beltTrimGeo, m.trimMat, false);
  beltTrimTop.position.set(0, 0.21, 0.004);
  const beltTrimBot = makeMesh(g.beltTrimGeo, m.trimMat, false);
  beltTrimBot.position.set(0, 0.11, 0.014);
  const beltClasp = makeMesh(g.beltClaspGeo, m.claspMat, false);
  beltClasp.position.set(0, 0.16, 0.236);
  pelvis.add(belt, beltTrimTop, beltTrimBot, beltClasp);
  root.add(pelvis);

  // 2. Articulated Spine + Chest (pivots inside the 3D waist belt for seamless twist/pitch in Step 3!)
  const spine = new THREE.Group();
  spine.position.set(0, 0.16, 0); // World y = -0.34
  spine.add(makeMesh(g.upperTorsoGeo, m.torsoMat, true));

  // Raised 3D sculpted Back Spider Emblem hugging the upper back!
  spine.add(makeMesh(g.backSpiderGeo, m.emblemMat, false));

  // Articulated Chest sub-group (carries shoulder accents, neck/head, and arms)
  const chest = new THREE.Group();
  chest.position.set(0, 0.96, 0); // World y = +0.62
  spine.add(chest);
  pelvis.add(spine);

  // 3. Articulated Neck & Sculpted Mask Head with 3D Spider-Lens Eyes
  const neck = new THREE.Group();
  neck.position.set(0, 0.24, 0); // World y = +0.86
  neck.add(makeMesh(g.neckGeo, m.redMat, false));

  const head = new THREE.Group();
  head.position.set(0, 0.20, 0); // World y = +1.06
  head.add(makeMesh(g.headGeo, m.redMat, true));

  for (const side of [-1, 1]) {
    const eyeGrp = new THREE.Group();
    eyeGrp.position.set(side * 0.072, 0.225, -0.205);
    eyeGrp.rotation.set(-0.08, side * -0.32, side * 0.26);
    const frame = makeMesh(g.eyeFrameGeo, m.trimMat, false);
    const lens = makeMesh(g.eyeLensGeo, m.lensMat, false);
    lens.position.z = -0.008;
    if (side < 0) {
      frame.scale.x = -1;
      lens.scale.x = -1;
    }
    eyeGrp.add(frame, lens);
    head.add(eyeGrp);
  }
  neck.add(head);
  chest.add(neck);

  // 4. Sculpted Articulated Arms: Shoulder Pauldron Cap -> Upper Arm -> Elbow -> Forearm -> Gauntlet -> 5-Finger Hand
  const fingerSpecs = [
    [-0.082, 0.060, 0.068, 0.056, -0.78, 0.24, 0.34, 0.020], // thumb
    [-0.058, 0.132, 0.095, 0.078, -0.32, 0.16, 0.28, 0.017], // index
    [-0.018, 0.142, 0.105, 0.084, -0.06, 0.24, 0.38, 0.018], // middle
    [ 0.024, 0.136, 0.096, 0.076,  0.18, 0.26, 0.38, 0.017], // ring
    [ 0.062, 0.122, 0.078, 0.062,  0.46, 0.18, 0.28, 0.015]  // pinky
  ];

  const makeArm = side => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.432, 0.015, -0.008); // Relative to chest -> World y = 0.635

    // Sculpted 3D deltoid pauldron cap & shoulder armor contour
    const deltCap = makeMesh(g.shoulderPadGeo, m.redMat, false);
    deltCap.position.set(-side * 0.012, -0.01, 0.002);
    pivot.add(deltCap);

    const upperArm = makeMesh(g.upperArmGeo, m.sleeveMat, true);
    if (side < 0) upperArm.scale.x = -1;
    pivot.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, 0.665, 0);
    const elbowCap = makeMesh(g.jointCapGeo, m.redMat, false);
    elbowCap.scale.set(0.098, 0.098, 0.100);
    elbow.add(elbowCap);
    elbow.add(makeMesh(g.forearmGeo, m.redMat, false));

    // Detailed 3D Brushed Titanium-Silver Web-Shooter Gauntlet + Emitter Nozzle
    const cuffCore = makeMesh(g.cuffCoreGeo, m.trimMat, false);
    cuffCore.position.set(0, 0.575, 0);
    const cuffR1 = makeMesh(g.cuffRingGeo, m.metalMat, false);
    cuffR1.position.set(0, 0.535, 0);
    const cuffR2 = makeMesh(g.cuffRingGeo, m.metalMat, false);
    cuffR2.scale.set(0.94, 0.90, 0.94);
    cuffR2.position.set(0, 0.585, 0);
    const cuffR3 = makeMesh(g.cuffRingGeo, m.metalMat, false);
    cuffR3.scale.set(0.89, 0.72, 0.89);
    cuffR3.position.set(0, 0.628, 0);
    const nozzle = makeMesh(g.cuffNozzleGeo, m.metalMat, false);
    nozzle.position.set(0, 0.60, -0.068);
    elbow.add(cuffCore, cuffR1, cuffR2, cuffR3, nozzle);

    // Sculpted Contoured Palm + 5 Articulated 2-Segment Curved Tapered Fingers (reusing 2 shared geos!)
    const hand = new THREE.Group();
    hand.position.set(0, 0.66, 0);
    hand.scale.setScalar(1.16);
    hand.add(makeMesh(g.palmGeo, m.redMat, false));

    for (const [fx, fy, l1, l2, rz, c1, c2, rad] of fingerSpecs) {
      const fBase = new THREE.Group();
      fBase.position.set(fx * side, fy, 0.0);
      fBase.rotation.set(c1, 0, rz * side);
      const seg1 = makeMesh(g.fingerProxGeo, m.redMat, false);
      seg1.scale.set(rad, l1, rad);
      fBase.add(seg1);

      const fTip = new THREE.Group();
      fTip.position.y = l1;
      fTip.rotation.x = c2;
      const seg2 = makeMesh(g.fingerDistGeo, m.redMat, false);
      seg2.scale.set(rad, l2, rad);
      fTip.add(seg2);
      fBase.add(fTip);
      hand.add(fBase);
    }

    elbow.add(hand);
    pivot.add(elbow);
    chest.add(pivot);
    return {pivot, elbow, hand};
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // 5. Sculpted Articulated Legs: Hip Cap -> Thigh -> Knee Cap -> Calf + 3D Boot Collar -> Ankle/Curved Boot
  const makeLeg = side => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.152, -0.04, 0.012); // Relative to pelvis -> World y = -0.54

    const hipCap = makeMesh(g.jointCapGeo, m.navyMat, false);
    hipCap.scale.set(0.194, 0.190, 0.204);
    hipCap.position.set(0, 0.01, 0.012);
    hip.add(hipCap);
    hip.add(makeMesh(g.thighGeo, m.navyMat, true));

    const knee = new THREE.Group();
    knee.position.set(0, -0.79, 0.0);
    const kneeCap = makeMesh(g.jointCapGeo, m.navyMat, false);
    kneeCap.scale.set(0.114, 0.114, 0.122);
    knee.add(kneeCap);
    knee.add(makeMesh(g.calfGeo, m.redMat, false));

    // Raised 3D dark-trimmed V-cut boot cuff collar
    const collar = makeMesh(g.bootCollarGeo, m.trimMat, false);
    collar.position.set(0, -0.055, 0.008);
    collar.rotation.x = 0.20;
    knee.add(collar);

    const ankle = new THREE.Group();
    ankle.position.set(0, -0.78, 0.0);
    ankle.add(makeMesh(g.bootGeo, m.redMat, false));
    const heelGuard = makeMesh(g.heelGuardGeo, m.trimMat, false);
    heelGuard.position.set(0, -0.045, 0.028);
    ankle.add(heelGuard);
    ankle.add(makeMesh(g.soleGeo, m.soleMat, false));

    knee.add(ankle);
    hip.add(knee);
    pelvis.add(hip);
    return {hip, knee, ankle};
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // 6. Braided Double-Strand Organic White Spider-Silk Webs
  const leftRopeMesh = new THREE.Mesh(g.ropeGeo, m.ropeMat);
  const rightRopeMesh = new THREE.Mesh(g.ropeGeo, m.ropeMat);
  leftRopeMesh.visible = false;
  rightRopeMesh.visible = false;

  root.scale.setScalar(1.74);

  const anim = {
    initialized: false,
    lastElapsed: -1,
    prevLaneX: 0,
    prevVy: 0,
    latVel: 0,
    vySmooth: 0,
    vyImpulse: 0,
    wIdle: 0,
    wMove: 0,
    wJump: 0,
    wDive: 0,
    wSwing: 1,
    wLeftWeb: 0,
    wRightWeb: 0
  };

  return {
    root,
    pelvis,
    spine,
    chest,
    neck,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    leftRopeMesh,
    rightRopeMesh,
    anim,
    textures: m.textures
  };
}

function dampScalar(cur, target, rate, dt) {
  return cur + (target - cur) * (1 - Math.exp(-rate * dt));
}

function dampRot(rot, tx, ty, tz, rate, dt) {
  const k = 1 - Math.exp(-rate * dt);
  rot.x += (tx - rot.x) * k;
  rot.y += (ty - rot.y) * k;
  rot.z += (tz - rot.z) * k;
}

// Step 3: Procedural pose & animation blending across idle, movement/cruise, jump/rise, airborne dive,
// and single/double-arm grapple swinging — with dynamic body pitch/roll, spine twist, head look-ahead,
// web-shoot recoil impulse, and staggered exponential limb follow-through (zero per-frame allocations).
export function updateHeroPose(hm, hr, g, twoP, canyonHalfW, heroZ, tmpA, tmpB, tmpDir, tmpUp) {
  if (!hr || hr.crashed) {
    hm.root.visible = false;
    hm.leftRopeMesh.visible = false;
    hm.rightRopeMesh.visible = false;
    if (hm.anim) hm.anim.initialized = false;
    return;
  }
  hm.root.visible = true;
  const hx = hr.laneX * (twoP ? 10.5 : 8.5);
  const hy = clamp(hr.alt, 1.5, 96);
  hm.root.position.set(hx, hy, heroZ);

  const a = hm.anim;
  const elapsed = g.elapsed || 0;
  const leftOn = Boolean(hr.leftRope?.active);
  const rightOn = Boolean(hr.rightRope?.active);
  const swinging = leftOn || rightOn;
  const vy = hr.vy || 0;
  const vz = g.vz || 30;

  // Reset damping state cleanly on first frame or new round
  if (!a.initialized || elapsed < a.lastElapsed - 0.05) {
    a.initialized = true;
    a.lastElapsed = elapsed;
    a.prevLaneX = hr.laneX;
    a.prevVy = vy;
    a.latVel = 0;
    a.vySmooth = vy;
    a.vyImpulse = 0;
    a.wIdle = (!swinging && elapsed < 0.65) ? 1 : 0;
    a.wMove = 0;
    a.wJump = (!swinging && !a.wIdle && vy > 3) ? 1 : 0;
    a.wDive = (!swinging && !a.wIdle && vy <= 3) ? 1 : 0;
    a.wSwing = swinging ? 1 : 0;
    a.wLeftWeb = leftOn ? 1 : 0;
    a.wRightWeb = rightOn ? 1 : 0;
  }

  const rawDt = elapsed - a.lastElapsed;
  const dt = rawDt > 0 ? clamp(rawDt, 0.004, 0.05) : 0.016;
  const rawLatVel = rawDt > 0.001 ? clamp((hr.laneX - a.prevLaneX) / rawDt, -2.6, 2.6) : 0;
  const rawVyAccel = rawDt > 0.001 ? clamp((vy - a.prevVy) / rawDt, -45, 45) : 0;
  a.lastElapsed = elapsed;
  a.prevLaneX = hr.laneX;
  a.prevVy = vy;

  // Smoothed kinematic signals for secondary follow-through
  a.latVel = dampScalar(a.latVel, rawLatVel, 9.5, dt);
  a.vySmooth = dampScalar(a.vySmooth, vy, 8.5, dt);
  a.vyImpulse = dampScalar(a.vyImpulse, clamp(rawVyAccel * 0.012, -0.32, 0.32), 7.0, dt);

  // Compute smooth 5-state blend weights: idle | movement/cruise | rising jump | airborne dive | grapple swing
  const tIdle = (!swinging && ((elapsed < 0.55 && hr.alt >= 58) || vz < 8)) ? 1 : 0;
  const tSwing = swinging ? 1 : 0;
  const tJump = (!swinging && !tIdle && vy > 3.5) ? 1 : 0;
  const tDive = (!swinging && !tIdle && vy < -4.5) ? 1 : 0;
  const tMove = (!swinging && !tIdle && !tJump && !tDive) ? 1 : 0;

  a.wIdle = dampScalar(a.wIdle, tIdle, 9.0, dt);
  a.wMove = dampScalar(a.wMove, tMove, 9.0, dt);
  a.wJump = dampScalar(a.wJump, tJump, 10.0, dt);
  a.wDive = dampScalar(a.wDive, tDive, 8.5, dt);
  a.wSwing = dampScalar(a.wSwing, tSwing, 12.0, dt);
  a.wLeftWeb = dampScalar(a.wLeftWeb, leftOn ? 1 : 0, leftOn ? 16.0 : 8.5, dt);
  a.wRightWeb = dampScalar(a.wRightWeb, rightOn ? 1 : 0, rightOn ? 16.0 : 8.5, dt);

  const wSum = Math.max(0.001, a.wIdle + a.wMove + a.wJump + a.wDive + a.wSwing);
  const wI = a.wIdle / wSum;
  const wM = a.wMove / wSum;
  const wJ = a.wJump / wSum;
  const wD = a.wDive / wSum;
  const wS = a.wSwing / wSum;

  const phase = elapsed * 4.2 + hr.id * 1.7;
  const breath = Math.sin(phase) * 0.026;
  const windFlutter = Math.sin(elapsed * 13.5 + hr.id * 2.1) * 0.024 * clamp((vz - 22) / 28, 0.15, 1.0);
  const swingSway = Math.sin(elapsed * 3.6 + hr.id) * 0.045;

  // Web-shoot recoil impulse right after launching a fresh web strand
  const leftRecoil = leftOn ? Math.exp(-(hr.leftRope.age || 0) * 11.0) * 0.22 : 0;
  const rightRecoil = rightOn ? Math.exp(-(hr.rightRope.age || 0) * 11.0) * 0.22 : 0;

  // Single-arm swing asymmetry (-1 = left web only, +1 = right web only, 0 = both or neither)
  const webBias = a.wRightWeb - a.wLeftWeb;
  const vyNorm = clamp(a.vySmooth / 24, -1.0, 1.0);
  const diveMag = clamp((-a.vySmooth - 4) / 26, 0, 1);
  const bank = clamp((hr.laneX - hr.baseX) * 0.42 + webBias * 0.24 + a.latVel * 0.20, -0.52, 0.52);

  // 1. Root Body Pitch / Yaw / Roll (blended seamlessly across all motion states!)
  const rootPitch =
    wI * (0.14 + breath * 0.5) +
    wM * (0.24 - vyNorm * 0.12) +
    wJ * (-0.22 - Math.max(0, vyNorm) * 0.14) +
    wD * (0.40 + diveMag * 0.20) +
    wS * (-0.15 - clamp(vyNorm * 0.16, -0.14, 0.18) + breath) +
    a.vyImpulse * 0.28;
  const rootYaw = webBias * 0.16 * wS - a.latVel * 0.14 * (wM + wD + wJ);
  const rootRoll = -bank * (0.35 * wI + 0.72 * wM + 0.65 * wJ + 0.68 * wD + 0.90 * wS) + windFlutter * 0.4 * wD;
  dampRot(hm.root.rotation, rootPitch, rootYaw, rootRoll, 11.5, dt);

  // 2. Pelvis Counter-Tilt + Spine Arch/Twist + Chest Breathing
  const pelvisPitch = wI * 0.08 + wJ * -0.08 + wD * 0.10 + wS * (-0.06 + a.vyImpulse * 0.24);
  const pelvisRoll = bank * 0.14 + webBias * 0.08 * wS;
  dampRot(hm.pelvis.rotation, pelvisPitch, -webBias * 0.06 * wS, pelvisRoll, 10.5, dt);

  const spinePitch =
    wI * 0.12 +
    wM * 0.06 +
    wJ * -0.14 +
    wD * -0.16 +
    wS * (-0.10 - (leftRecoil + rightRecoil) * 0.18 + breath * 0.8);
  const spineYaw = webBias * 0.22 * wS + a.latVel * 0.12 * (wM + wJ + wD);
  const spineRoll = -webBias * 0.10 * wS - a.latVel * 0.08;
  dampRot(hm.spine.rotation, spinePitch, spineYaw, spineRoll, 11.0, dt);

  const chestPitch = breath * 0.9 + wS * -0.05 + wJ * -0.06 - (leftRecoil + rightRecoil) * 0.12;
  const chestYaw = webBias * 0.12 * wS;
  dampRot(hm.chest.rotation, chestPitch, chestYaw, 0, 12.0, dt);

  // 3. Neck & Head Stabilization (keeps hero looking dynamically down the skyline during dive, climb & turns!)
  const neckPitch = clamp(-rootPitch * 0.55 - 0.06, -0.34, 0.18);
  const headYaw = clamp(-webBias * 0.22 * wS + a.latVel * 0.22 + Math.sin(elapsed * 1.8 + hr.id) * 0.04 * wI, -0.36, 0.36);
  const headRoll = -rootRoll * 0.28;
  dampRot(hm.neck.rotation, neckPitch, headYaw * 0.45, headRoll * 0.4, 10.5, dt);
  dampRot(hm.head.rotation, neckPitch * 0.45 - 0.04, headYaw * 0.55, headRoll * 0.6, 11.5, dt);

  // 4. Articulated Arms (blending webbed Y-grip + web-shoot recoil vs idle / jump flare / glide / single-arm counterbalance!)
  const updateArm = (arm, side, wWeb, recoil, otherWeb) => {
    // Non-web pose blended across idle, cruise, rising jump, airborne dive, and single-arm counterbalance
    const singleCounter = otherWeb * (1 - wWeb);
    const freePitch =
      wI * 0.34 +
      wM * (0.48 + windFlutter) +
      wJ * (0.18 - 0.06 * side) +
      wD * (0.62 + diveMag * 0.14 + windFlutter) +
      singleCounter * 0.36;
    const freeYaw = side * (wI * 0.12 + wJ * -0.18 + singleCounter * -0.20);
    const freeRoll = side * (
      wI * -2.65 +
      wM * -2.18 +
      wJ * -1.48 +
      wD * (-2.28 + windFlutter * 1.2) +
      singleCounter * -1.78
    );

    // Active web-gripping arm pose (wide heroic Y-stretch + slight pull recoil)
    const webPitch = -0.22 - recoil * 0.55 - vyNorm * 0.06;
    const webYaw = -side * (0.12 - recoil * 0.15);
    const webRoll = -side * (0.70 - recoil * 0.18);

    const pX = freePitch + (webPitch - freePitch) * wWeb;
    const pY = freeYaw + (webYaw - freeYaw) * wWeb;
    const pZ = freeRoll + (webRoll - freeRoll) * wWeb;

    // Elbow & wrist follow-through (slightly softer damping rate for organic trailing whip!)
    const freeElbX = wI * 0.68 + wM * 0.36 + wJ * 0.46 + wD * (0.34 + windFlutter) + singleCounter * 0.54;
    const freeElbZ = side * (wI * 0.24 + wM * 0.24 + wJ * 0.20 + wD * 0.26 + singleCounter * 0.18);
    const webElbX = -0.14 + recoil * 0.42;
    const webElbZ = -side * 0.08;

    const handX = (0.14 + windFlutter * 1.4) * (1 - wWeb) + (0.10 - recoil * 0.35) * wWeb;
    const handY = -side * (0.15 * wWeb);
    const handZ = side * (0.06 * wWeb - a.latVel * 0.12 * (1 - wWeb));

    dampRot(arm.pivot.rotation, pX, pY, pZ, wWeb > 0.5 ? 16.5 : 11.0, dt);
    dampRot(arm.elbow.rotation, freeElbX + (webElbX - freeElbX) * wWeb, -side * 0.04 * wWeb, freeElbZ + (webElbZ - freeElbZ) * wWeb, 9.5, dt);
    dampRot(arm.hand.rotation, handX, handY, handZ, 8.5, dt);
  };

  updateArm(hm.leftArm, -1, a.wLeftWeb, leftRecoil, a.wRightWeb);
  updateArm(hm.rightArm, 1, a.wRightWeb, rightRecoil, a.wLeftWeb);

  // 5. Articulated Legs + Ankles (asymmetric mid-air tuck, rising Spider-vault, dive trail, and pendulum lag!)
  const legLag = clamp(-a.vySmooth * 0.014 - a.vyImpulse * 0.45, -0.28, 0.28);
  const latLag = clamp(-a.latVel * 0.14, -0.24, 0.24);
  // Shift which knee tucks higher slightly when swinging on right vs left arm, keeping classic IMG_6785 left-high default
  const leftTuckBoost = clamp(0.14 - webBias * 0.18, -0.10, 0.26);
  const rightTuckBoost = clamp(-0.10 + webBias * 0.18, -0.22, 0.20);

  // Left Leg
  const lHipX =
    wI * 0.26 +
    wM * (0.14 + swingSway) +
    wJ * 0.62 +
    wD * (-0.18 - diveMag * 0.10) +
    wS * (0.44 + leftTuckBoost + swingSway) +
    legLag * 0.45;
  const lHipY = wS * 0.16 + wJ * 0.12;
  const lHipZ = wI * -0.10 + wM * -0.14 + wJ * -0.22 + wD * -0.14 + wS * -0.32 + latLag * 0.45;

  const lKneeX =
    wI * -0.54 +
    wM * (-0.96 - windFlutter) +
    wJ * -1.36 +
    wD * (-0.84 - diveMag * 0.18 + windFlutter) +
    wS * (-1.56 - leftTuckBoost * 0.45) +
    legLag * 0.55;
  const lKneeZ = wS * 0.26 + wJ * 0.14 + latLag * 0.25;
  const lAnkleX = wI * 0.24 + (wM + wJ + wD + wS) * (-0.28 + legLag * 0.35 + windFlutter);

  // Right Leg
  const rHipX =
    wI * 0.20 +
    wM * (-0.06 - swingSway) +
    wJ * -0.10 +
    wD * (-0.28 - diveMag * 0.10) +
    wS * (0.16 + rightTuckBoost - swingSway) +
    legLag * 0.50;
  const rHipY = wS * -0.10 + wJ * -0.08;
  const rHipZ = wI * 0.10 + wM * 0.12 + wJ * 0.16 + wD * 0.14 + wS * 0.14 + latLag * 0.45;

  const rKneeX =
    wI * -0.46 +
    wM * (-1.08 + windFlutter) +
    wJ * -0.56 +
    wD * (-1.02 - diveMag * 0.18 - windFlutter) +
    wS * (-1.24 - rightTuckBoost * 0.45) +
    legLag * 0.65;
  const rKneeZ = wS * -0.16 + wJ * -0.08 + latLag * 0.25;
  const rAnkleX = wI * 0.20 + (wM + wJ + wD + wS) * (-0.34 + legLag * 0.40 - windFlutter);

  // Staggered rates: hips crisp (11), knees slightly trailing (9), ankles soft whip follow-through (7.5)
  dampRot(hm.leftLeg.hip.rotation, lHipX, lHipY, lHipZ, 11.0, dt);
  dampRot(hm.leftLeg.knee.rotation, lKneeX, 0, lKneeZ, 9.0, dt);
  dampRot(hm.leftLeg.ankle.rotation, lAnkleX, 0, latLag * 0.2, 7.5, dt);

  dampRot(hm.rightLeg.hip.rotation, rHipX, rHipY, rHipZ, 11.0, dt);
  dampRot(hm.rightLeg.knee.rotation, rKneeX, 0, rKneeZ, 9.0, dt);
  dampRot(hm.rightLeg.ankle.rotation, rAnkleX, 0, latLag * 0.2, 7.5, dt);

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
