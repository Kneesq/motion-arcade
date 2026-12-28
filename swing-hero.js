// Athletic Stylized-Realistic Procedural PBR 3D Superhero Rig for Sky Swing (高空穿梭).
// 100% procedural (zero external .glb/.gltf models or large image assets), tuned for ~60fps on GitHub Pages:
//   - Realistic ~1:7.5 athletic human proportions: slender head, narrower natural shoulders with smooth
//     deltoid transition (no boxy pads), tapered athletic waist, and longer legs (~54% of height).
//   - Overlapping rounded/capsule limb segments with embedded spherical joint caps at shoulders,
//     elbows, hips, and knees so limbs articulate cleanly without Lego-peg gaps or detachment.
//   - Cohesive 512px/256px procedural micro-weave / carbon-mesh normal + roughness CanvasTextures,
//     subtle tactical panel seams, balanced matte-vs-satin PBR roughness (zero toy-plastic shine),
//     restrained thin edge rim light, and strict HDR clamp below bloom threshold so the silhouette
//     stays razor-crisp against the street and golden rings.
//   - Dynamic airborne/gliding & swinging pose blending: natural forward torso lean, bent athletic
//     elbows, flight-aligned wrists/hands, and staggered trailing legs with smooth follow-through.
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
function heightCanvasToNormalCanvas(heightCanvas, strength = 2.2) {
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
// Angle theta=0 -> +Z (BACK facing camera), theta=PI -> -Z (FRONT), UV u=0.5 -> BACK center.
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

      const spineDip = groove * Math.exp(-Math.pow(sinT * 5.2, 2)) * backMask;
      const scapulaSwell = scapula * Math.exp(-Math.pow((absSin - 0.46) * 4.0, 2)) * backMask;
      const gluteCheeks = gluteSplit * (
        1.10 * Math.exp(-Math.pow((absSin - 0.42) * 3.6, 2)) -
        0.90 * Math.exp(-Math.pow(sinT * 7.2, 2))
      ) * backMask;
      const latSwell = latFlare * Math.exp(-Math.pow((absSin - 0.86) * 4.6, 2));

      const x = ox + sinT * (s.rx + latSwell);
      const zMod = -spineDip + scapulaSwell + gluteCheeks + chestPop * Math.pow(frontMask, 2);
      const z = oz + cosT * s.rz + (cosT >= 0 ? zMod : -zMod * 0.42);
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

// Merge an array of indexed BufferGeometries into one draw-call geometry (disposes sources!)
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

// Winding-safe X-mirror for BufferGeometry so left/right asymmetric meshes NEVER use negative scale.x = -1
function mirrorGeometryX(src) {
  const geo = src.clone();
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setX(i, -pos.getX(i));
  pos.needsUpdate = true;
  if (geo.index) {
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = tmp;
    }
    geo.index.needsUpdate = true;
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      for (const attrName of Object.keys(geo.attributes)) {
        const attr = geo.attributes[attrName];
        const sz = attr.itemSize;
        for (let k = 0; k < sz; k++) {
          const a = attr.array[(i + 1) * sz + k];
          attr.array[(i + 1) * sz + k] = attr.array[(i + 2) * sz + k];
          attr.array[(i + 2) * sz + k] = a;
        }
        attr.needsUpdate = true;
      }
    }
  }
  geo.computeVertexNormals();
  return geo;
}

// Canonical 1:7.5 Athletic Superhero Skeleton & Segment Proportions (local rig units before uniform rootScale)
//   Head height: 0.460 | Standing height: 3.420 (7.43 heads) | Leg ratio: 50.8% | Arm reach: 1.385
export const HERO_RIG_PROPORTIONS = {
  rootScale: 1.76,
  pelvisY: -0.34,
  spineY: 0.16,
  chestY: 0.74,
  neckY: 0.13,
  headY: 0.13,
  headHeight: 0.46,
  shoulderX: 0.335,
  upperArmLen: 0.58,
  forearmLen: 0.52,
  handLen: 0.285,
  hipX: 0.148,
  hipY: -0.03,
  thighLen: 0.82,
  calfLen: 0.80,
  bootHeight: 0.116,
  totalHeight: 3.42
};

// Sleek low-profile sculpted 3D Back Spider Emblem hugging the athletic upper-back curvature (1 draw call)
function createBackSpiderGeometry() {
  const parts = [];
  // Matches refined upperTorsoGeo surface (spine local origin y = -0.18; mid-back centered at local y = 0.42)
  const backZ = (x, y) => {
    const dy = y - 0.42;
    return 0.198 - x * x * 0.58 - dy * dy * 0.18;
  };

  const thorax = new THREE.SphereGeometry(0.030, 10, 8);
  thorax.scale(0.84, 1.06, 0.36);
  thorax.translate(0, 0.495, backZ(0, 0.495));
  parts.push(thorax);

  const abdomen = new THREE.SphereGeometry(0.050, 10, 8);
  abdomen.scale(0.68, 1.36, 0.36);
  abdomen.translate(0, 0.390, backZ(0, 0.390));
  parts.push(abdomen);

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

  const legDefs = [
    [[0.017, 0.485], [0.066, 0.550], [0.108, 0.630]],
    [[0.025, 0.464], [0.098, 0.504], [0.156, 0.558]],
    [[0.026, 0.432], [0.105, 0.408], [0.148, 0.332]],
    [[0.019, 0.402], [0.072, 0.332], [0.098, 0.238]]
  ];
  for (const side of [-1, 1]) {
    for (const [a, b, c] of legDefs) {
      const v0 = new THREE.Vector3(side * a[0], a[1], backZ(a[0], a[1]));
      const v1 = new THREE.Vector3(side * b[0], b[1], backZ(b[0], b[1]) + 0.004);
      const v2 = new THREE.Vector3(side * c[0], c[1], backZ(c[0], c[1]) + 0.001);
      addLegSeg(v0, v1, 0.0110, 0.0094);
      addLegSeg(v1, v2, 0.0094, 0.0058);
    }
  }
  return mergeGeometries(parts);
}

// Double-strand braided organic 3D spider-silk cord (1 draw call per web)
function createBraidedWebGeometry() {
  const buildStrand = (rTop, rBot, phase, ampX, ampZ, twistFreq, radialSegs = 6, heightSegs = 22) => {
    const geo = new THREE.CylinderGeometry(rTop, rBot, 1, radialSegs, heightSegs, true);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const env = Math.sin((y + 0.5) * Math.PI);
      const wx = (Math.sin(y * twistFreq + phase) * ampX + Math.sin(y * 74.0 + phase) * 0.008) * env;
      const wz = (Math.cos(y * twistFreq * 0.85 + phase) * ampZ + Math.cos(y * 62.0) * 0.007) * env;
      const braid = 1.0 + 0.22 * Math.sin(y * 66.0 + phase) * env;
      pos.setX(i, pos.getX(i) * braid + wx);
      pos.setZ(i, pos.getZ(i) * braid + wz);
    }
    geo.computeVertexNormals();
    return geo;
  };
  return mergeGeometries([
    buildStrand(0.068, 0.032, 0.0, 0.022, 0.018, 32.0, 7, 22),
    buildStrand(0.026, 0.014, 2.1, 0.052, 0.046, 52.0, 5, 22)
  ]);
}

// Shared Athletic Geometry Pool built ONCE and reused across both P1/P2 heroes and all limbs/fingers.
// Calibrated strictly to HERO_RIG_PROPORTIONS (~1:7.5 athletic human proportions, zero negative-scale mirroring!).
export function createHeroGeometrySet() {
  // 1. Sleek Athletic Pelvis & Sculpted Glutes (origin at pelvis bone y = -0.34)
  const pelvisGeo = createSmoothLoftedGeo([
    {y: -0.17, rx: 0.095, rz: 0.088, oz: 0.005},
    {y: -0.09, rx: 0.248, rz: 0.178, oz: 0.020, gluteSplit: 0.034},
    {y:  0.02, rx: 0.282, rz: 0.196, oz: 0.026, gluteSplit: 0.044},
    {y:  0.14, rx: 0.264, rz: 0.180, oz: 0.008, backGroove: 0.020},
    {y:  0.21, rx: 0.236, rz: 0.164, oz: -0.002}
  ], 28, 2);

  // Slim flush sculpted waist belt contour (blends seamlessly over pelvis-spine transition)
  const beltGeo = createSmoothLoftedGeo([
    {y:  0.115, rx: 0.272, rz: 0.188, oz: 0.010},
    {y:  0.155, rx: 0.274, rz: 0.190, oz: 0.007},
    {y:  0.195, rx: 0.256, rz: 0.178, oz: 0.003}
  ], 28, 2);

  // 2. Athletic V-Tapered Upper Torso (origin at spine bone y = -0.18 -> compact collar at y = +0.88, shoulder line y = +0.74)
  const upperTorsoGeo = createSmoothLoftedGeo([
    {y: -0.04, rx: 0.234, rz: 0.162, oz: 0.002},
    {y:  0.12, rx: 0.240, rz: 0.168, oz: -0.004, backGroove: 0.024},                                  // tapered waist
    {y:  0.29, rx: 0.292, rz: 0.188, oz: -0.009, backGroove: 0.032, latFlare: 0.013},                 // lower lats
    {y:  0.48, rx: 0.362, rz: 0.208, oz: -0.011, backGroove: 0.036, scapula: 0.022, latFlare: 0.016}, // athletic V-lats
    {y:  0.64, rx: 0.388, rz: 0.210, oz: -0.006, backGroove: 0.032, scapula: 0.030, frontBulge: 0.030}, // scapulae & chest
    {y:  0.74, rx: 0.368, rz: 0.188, oz:  0.001, backGroove: 0.016, scapula: 0.014},                  // clavicle / shoulder line
    {y:  0.82, rx: 0.215, rz: 0.144, oz:  0.004, backGroove: 0.008},                                  // compact trapezius slope
    {y:  0.89, rx: 0.104, rz: 0.106, oz:  0.003}                                                      // slender athletic neck base
  ], 32, 3);

  const backSpiderGeo = createBackSpiderGeometry();

  // 3. Compact Athletic Neck & Realistic 1:7.5 Human Head/Mask + Winding-Safe Mirrored 3D Spider Lenses
  const neckGeo = createSmoothLoftedGeo([
    {y: -0.04, rx: 0.108, rz: 0.108, oz: 0.003},
    {y:  0.06, rx: 0.088, rz: 0.094, oz: 0.000},
    {y:  0.15, rx: 0.092, rz: 0.098, oz: -0.003}
  ], 18, 2);

  const headGeo = createSmoothLoftedGeo([
    {y: -0.025, rx: 0.086, rz: 0.098, oz: -0.011}, // chin / jaw base
    {y:  0.050, rx: 0.128, rz: 0.150, oz: -0.015}, // jawline
    {y:  0.145, rx: 0.154, rz: 0.178, oz: -0.004}, // cheekbones / lower occiput
    {y:  0.260, rx: 0.162, rz: 0.190, oz:  0.007}, // cranium / parietal
    {y:  0.355, rx: 0.132, rz: 0.152, oz:  0.005}, // upper crown
    {y:  0.412, rx: 0.064, rz: 0.074, oz:  0.002}, // crown dome
    {y:  0.435, rx: 0.005, rz: 0.005, oz:  0.000}
  ], 24, 3);

  const eyeShape = new THREE.Shape();
  eyeShape.moveTo(-0.042, -0.009);
  eyeShape.quadraticCurveTo(-0.004, 0.036, 0.046, 0.021);
  eyeShape.quadraticCurveTo(0.023, -0.028, -0.042, -0.009);
  const eyeFrameGeo = new THREE.ExtrudeGeometry(eyeShape, {depth: 0.011, bevelEnabled: true, bevelThickness: 0.0035, bevelSize: 0.0035, bevelSegments: 2});
  eyeFrameGeo.center();
  const eyeLensGeo = new THREE.ExtrudeGeometry(eyeShape, {depth: 0.009, bevelEnabled: false});
  eyeLensGeo.center();
  eyeLensGeo.scale(0.76, 0.72, 1.0);
  const eyeFrameLeftGeo = mirrorGeometryX(eyeFrameGeo);
  const eyeLensLeftGeo = mirrorGeometryX(eyeLensGeo);

  // 4. Anatomically Proportioned Overlapping Capsule Arms (upperArmLen = 0.58, forearmLen = 0.52)
  const upperArmGeo = createSmoothLoftedGeo([
    {y: -0.11, rx: 0.056, rz: 0.056},             // deep rounded core inside deltoid shoulder sphere
    {y: -0.03, rx: 0.122, rz: 0.122},             // flush deltoid root matching shoulder sphere
    {y:  0.07, rx: 0.120, rz: 0.118},             // smooth deltoid taper
    {y:  0.19, rx: 0.104, rz: 0.106},             // upper bicep/tricep
    {y:  0.34, rx: 0.094, rz: 0.098, oz: 0.007},  // athletic mid bicep/tricep
    {y:  0.49, rx: 0.078, rz: 0.082},             // above elbow
    {y:  0.58, rx: 0.073, rz: 0.075},             // elbow center (matches HERO_RIG_PROPORTIONS.upperArmLen)
    {y:  0.64, rx: 0.042, rz: 0.042}              // rounded overlap dome inside elbow sphere
  ], 22, 2);
  const upperArmLeftGeo = mirrorGeometryX(upperArmGeo);

  const forearmGeo = createSmoothLoftedGeo([
    {y: -0.055, rx: 0.042, rz: 0.042},            // rounded overlap dome inside elbow sphere
    {y:  0.015, rx: 0.075, rz: 0.077},            // elbow junction
    {y:  0.150, rx: 0.087, rz: 0.085, oz: 0.005}, // sculpted brachioradialis swell
    {y:  0.350, rx: 0.066, rz: 0.062},            // slender lower forearm
    {y:  0.505, rx: 0.052, rz: 0.046},            // slim wrist
    {y:  0.555, rx: 0.034, rz: 0.030}             // rounded wrist cap
  ], 20, 2);

  // Low-profile brushed alloy web-shooter wrist cuff
  const cuffCoreGeo = new THREE.CylinderGeometry(0.056, 0.060, 0.086, 16);
  const cuffRingGeo = new THREE.CylinderGeometry(0.061, 0.064, 0.022, 16);
  const cuffNozzleGeo = new THREE.BoxGeometry(0.022, 0.050, 0.022);

  // Unit-scale anatomical palm (baked directly to size so hand Bone stays strictly scale(1,1,1)!)
  const palmGeo = createSmoothLoftedGeo([
    {y: -0.020, rx: 0.046, rz: 0.031},
    {y:  0.038, rx: 0.065, rz: 0.031},
    {y:  0.095, rx: 0.070, rz: 0.026},
    {y:  0.132, rx: 0.062, rz: 0.020},
    {y:  0.146, rx: 0.032, rz: 0.011}
  ], 14, 2);

  // Reusable unit finger phalanges (all 20 segments share 2 tiny geometries)
  const fingerProxGeo = new THREE.CylinderGeometry(0.84, 1.0, 1.0, 7);
  fingerProxGeo.translate(0, 0.5, 0);
  const fingerDistGeo = new THREE.CylinderGeometry(0.48, 0.84, 1.0, 7);
  fingerDistGeo.translate(0, 0.48, 0);

  // 5. Balanced Athletic Overlapping Capsule-Loft Legs (thighLen = 0.82, calfLen = 0.80 -> 50.8% of total height!)
  const thighGeo = createSmoothLoftedGeo([
    {y:  0.12, rx: 0.062, rz: 0.066},             // rounded cap inside spherical hip joint
    {y:  0.02, rx: 0.136, rz: 0.146, oz: 0.007},  // seamless upper hip/glute blend
    {y: -0.13, rx: 0.142, rz: 0.152, oz: 0.010},  // athletic quad/hamstring peak (clean inner-thigh separation)
    {y: -0.40, rx: 0.124, rz: 0.134, oz: 0.005},  // sculpted mid-thigh taper
    {y: -0.66, rx: 0.098, rz: 0.106},             // lower thigh above knee
    {y: -0.82, rx: 0.086, rz: 0.092},             // knee center (matches HERO_RIG_PROPORTIONS.thighLen)
    {y: -0.89, rx: 0.048, rz: 0.052}              // rounded dome inside spherical knee cap
  ], 22, 2);

  const calfGeo = createSmoothLoftedGeo([
    {y:  0.07, rx: 0.048, rz: 0.052},             // rounded dome inside spherical knee cap
    {y: -0.02, rx: 0.086, rz: 0.092},             // smooth knee overlap
    {y: -0.18, rx: 0.106, rz: 0.118, oz: 0.022},  // sculpted gastrocnemius calf peak
    {y: -0.40, rx: 0.090, rz: 0.098, oz: 0.012},  // sleek lower calf taper
    {y: -0.65, rx: 0.064, rz: 0.072, oz: 0.003},  // slender Achilles tendon
    {y: -0.80, rx: 0.060, rz: 0.068, oz: 0.004},  // ankle joint (matches HERO_RIG_PROPORTIONS.calfLen)
    {y: -0.86, rx: 0.042, rz: 0.048, oz: 0.005}   // rounded overlap inside ankle
  ], 22, 2);

  // Sleek Contoured Anatomical Boot (smooth arch, heel & rounded toe)
  const bootGeo = createSmoothLoftedGeo([
    {y: -0.100, rx: 0.058, rz: 0.126, oz: -0.060},
    {y: -0.050, rx: 0.070, rz: 0.146, oz: -0.064},
    {y:  0.010, rx: 0.066, rz: 0.122, oz: -0.046},
    {y:  0.058, rx: 0.054, rz: 0.082, oz: -0.020},
    {y:  0.086, rx: 0.030, rz: 0.044, oz: -0.009}
  ], 16, 2);

  const soleGeo = createSmoothLoftedGeo([
    {y: -0.116, rx: 0.052, rz: 0.120, oz: -0.062},
    {y: -0.098, rx: 0.062, rz: 0.134, oz: -0.062},
    {y: -0.088, rx: 0.052, rz: 0.116, oz: -0.060}
  ], 14, 1);

  const jointCapGeo = new THREE.SphereGeometry(1, 18, 14);
  const ropeGeo = createBraidedWebGeometry();

  return {
    pelvisGeo, beltGeo,
    upperTorsoGeo, backSpiderGeo,
    neckGeo, headGeo, eyeFrameGeo, eyeLensGeo, eyeFrameLeftGeo, eyeLensLeftGeo,
    upperArmGeo, upperArmLeftGeo, forearmGeo, cuffCoreGeo, cuffRingGeo, cuffNozzleGeo,
    palmGeo, fingerProxGeo, fingerDistGeo,
    thighGeo, calfGeo, bootGeo, soleGeo,
    jointCapGeo, ropeGeo
  };
}

// Fine procedural micro-weave / carbon-mesh fabric pattern (smooth woven grain, zero toy plastic)
function drawCarbonMicroWeave(cCtx, hCtx, rCtx, size, spacing = 8, alphaCol = 0.055, hDelta = 12) {
  const rowH = spacing * 0.866;
  cCtx.save();
  hCtx.save();
  cCtx.strokeStyle = `rgba(0, 0, 0, ${alphaCol})`;
  cCtx.lineWidth = 0.85;
  hCtx.strokeStyle = `rgb(${128 - hDelta},${128 - hDelta},${128 - hDelta})`;
  hCtx.lineWidth = 0.9;

  // Subtle diagonal carbon twill weave + micro-hex cell structure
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
      drawHex(cCtx, x, y);
      drawHex(hCtx, x, y);
    }
  }
  if (rCtx) {
    rCtx.save();
    rCtx.strokeStyle = 'rgba(255,255,255,0.08)';
    rCtx.lineWidth = 0.8;
    for (let d = -size; d < size * 2; d += spacing * 1.5) {
      rCtx.beginPath(); rCtx.moveTo(d, 0); rCtx.lineTo(d + size, size); rCtx.stroke();
    }
    rCtx.restore();
  }
  cCtx.restore();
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

// 512x512 Cohesive Upper Torso PBR Maps (capped at 512px): carbon-mesh navy + satin crimson yoke + panel seams
function createUpperTorsoTextures(isP1, anisotropy = 4) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');
  const rCtx = rghC.getContext('2d');

  const redHi   = isP1 ? '#8c0812' : '#0f86c8';
  const redMid  = isP1 ? '#72060e' : '#0a659a';
  const redDark = isP1 ? '#4a0409' : '#074064';
  const navyHi  = isP1 ? '#0c1c46' : '#241450';
  const navyMid = isP1 ? '#071232' : '#160b34';
  const navyDrk = isP1 ? '#040a1e' : '#0c0520';

  // Matte carbon-mesh midnight-navy base (roughness ~0.91 -> rgb 232)
  const baseGrad = cCtx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0, navyHi);
  baseGrad.addColorStop(0.55, navyMid);
  baseGrad.addColorStop(1, navyDrk);
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, size, size);

  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(232,232,232)';
  rCtx.fillRect(0, 0, size, size);

  // Anatomical spine groove, scapulae, V-lats, and lower-back musculature relief
  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.56, size * 0.038, size * 0.38, 52, 'rgba(2,4,10,0.50)');
  for (const sx of [-1, 1]) {
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.095), size * 0.30, size * 0.095, size * 0.13, 206, 'rgba(220,165,160,0.04)');
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.115), size * 0.54, size * 0.105, size * 0.18, 200, 'rgba(55,95,185,0.12)');
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.055), size * 0.82, size * 0.052, size * 0.14, 182, 'rgba(45,80,160,0.08)');
  }
  drawCarbonMicroWeave(cCtx, hCtx, rCtx, size, 9, 0.048, 10);

  // Sculpted crimson shoulder yoke (matched 1:1 with neck, deltoid sphere & upper arm red suit!)
  const drawYokePath = ctx => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(size, 0);
    ctx.lineTo(size, size * 0.43);
    ctx.bezierCurveTo(size * 0.80, size * 0.44, size * 0.66, size * 0.305, size * 0.50, size * 0.320);
    ctx.bezierCurveTo(size * 0.34, size * 0.305, size * 0.20, size * 0.44, 0, size * 0.43);
    ctx.closePath();
  };

  cCtx.save();
  hCtx.save();
  rCtx.save();
  drawYokePath(cCtx);
  const yokeGrad = cCtx.createLinearGradient(0, 0, 0, size * 0.44);
  yokeGrad.addColorStop(0, redHi);
  yokeGrad.addColorStop(0.58, redMid);
  yokeGrad.addColorStop(1, redDark);
  cCtx.fillStyle = yokeGrad;
  cCtx.fill();
  cCtx.clip();

  drawYokePath(hCtx);
  hCtx.clip();
  // Exact same matte woven cloth roughness (rgb 208 ≈ 0.82) as redMat/sleeveMat so yoke -> deltoid -> upper arm has ZERO sheen step!
  drawYokePath(rCtx);
  rCtx.fillStyle = 'rgb(208,208,208)';
  rCtx.fill();

  cCtx.strokeStyle = 'rgba(10, 2, 4, 0.62)';
  hCtx.strokeStyle = 'rgb(70,70,70)';
  cCtx.lineWidth = 1.65;
  hCtx.lineWidth = 2.0;
  for (let x = 0; x <= size; x += 26) {
    cCtx.beginPath(); cCtx.moveTo(x, 0); cCtx.lineTo(x, size * 0.45); cCtx.stroke();
    hCtx.beginPath(); hCtx.moveTo(x, 0); hCtx.lineTo(x, size * 0.45); hCtx.stroke();
  }
  for (let y = 18; y < size * 0.45; y += 26) {
    cCtx.beginPath();
    hCtx.beginPath();
    for (let x = 0; x <= size; x += 26) {
      if (x === 0) { cCtx.moveTo(x, y); hCtx.moveTo(x, y); }
      else {
        cCtx.quadraticCurveTo(x - 13, y + 5.5, x, y);
        hCtx.quadraticCurveTo(x - 13, y + 5.5, x, y);
      }
    }
    cCtx.stroke();
    hCtx.stroke();
  }
  cCtx.restore();
  hCtx.restore();
  rCtx.restore();

  // Subtle recessed tactical panel seam piping (yoke border + tapered side-rib seams + scapular darts)
  drawYokePath(cCtx);
  cCtx.strokeStyle = '#070a12';
  cCtx.lineWidth = 3.8;
  cCtx.stroke();
  drawYokePath(hCtx);
  hCtx.strokeStyle = 'rgb(212,212,212)';
  hCtx.lineWidth = 4.2;
  hCtx.stroke();

  for (const sx of [-1, 1]) {
    const sx0 = size * (0.50 + sx * 0.245);
    const sx1 = size * (0.50 + sx * 0.212);
    cCtx.strokeStyle = 'rgba(5, 8, 16, 0.85)';
    cCtx.lineWidth = 3.2;
    cCtx.beginPath(); cCtx.moveTo(sx0, size * 0.34); cCtx.lineTo(sx1, size * 0.96); cCtx.stroke();
    hCtx.strokeStyle = 'rgb(86,86,86)';
    hCtx.lineWidth = 3.6;
    hCtx.beginPath(); hCtx.moveTo(sx0, size * 0.34); hCtx.lineTo(sx1, size * 0.96); hCtx.stroke();

    // Subtle curved lat panel dart
    cCtx.strokeStyle = 'rgba(4, 7, 15, 0.55)';
    cCtx.lineWidth = 2.0;
    cCtx.beginPath();
    cCtx.moveTo(size * (0.50 + sx * 0.16), size * 0.35);
    cCtx.quadraticCurveTo(size * (0.50 + sx * 0.18), size * 0.62, size * (0.50 + sx * 0.11), size * 0.92);
    cCtx.stroke();
  }

  // Soft AO bed behind the 3D sculpted back spider emblem
  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.58, size * 0.14, size * 0.17, 118, 'rgba(2,4,10,0.36)');

  const normC = heightCanvasToNormalCanvas(hgtC, 2.2);
  return {
    map: finalizeTex(colC, {srgb: true, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, anisotropy}),
    roughnessMap: finalizeTex(rghC, {srgb: false, anisotropy})
  };
}

// 512px/256px Cohesive Crimson Webbed Suit Texture + Normal + Roughness (matched 1:1 with torso shoulder yoke!)
function createRedWebTextures(isP1, mode = 'plain', anisotropy = 4) {
  const size = mode === 'calf' ? 512 : 256;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');
  const rCtx = rghC.getContext('2d');

  // Exact same crimson palette as createUpperTorsoTextures shoulder yoke -> ZERO color step across shoulders/neck!
  const g = cCtx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, isP1 ? '#8c0812' : '#0f86c8');
  g.addColorStop(0.58, isP1 ? '#72060e' : '#0a659a');
  g.addColorStop(1, isP1 ? '#4a0409' : '#074064');
  cCtx.fillStyle = g;
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(208,208,208)';
  rCtx.fillRect(0, 0, size, size);

  drawCarbonMicroWeave(cCtx, hCtx, rCtx, size, size === 512 ? 10 : 7, 0.048, 10);

  // Subtle tonal shading along limbs so they read sculpted while matching shoulder yoke cleanly
  const toneGrad = cCtx.createLinearGradient(0, 0, size, 0);
  toneGrad.addColorStop(0, 'rgba(0,0,0,0.16)');
  toneGrad.addColorStop(0.5, 'rgba(255,210,200,0.04)');
  toneGrad.addColorStop(1, 'rgba(0,0,0,0.16)');
  cCtx.fillStyle = toneGrad;
  cCtx.fillRect(0, 0, size, size);

  cCtx.strokeStyle = isP1 ? 'rgba(10, 2, 4, 0.62)' : 'rgba(6, 20, 38, 0.58)';
  hCtx.strokeStyle = 'rgb(68,68,68)';
  const scale = size / 256;
  cCtx.lineWidth = 1.25 * scale;
  hCtx.lineWidth = 1.55 * scale;
  const step = 24 * scale;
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
        cCtx.quadraticCurveTo(x - step * 0.5, y + 4.2 * scale, x, y);
        hCtx.quadraticCurveTo(x - step * 0.5, y + 4.2 * scale, x, y);
      }
    }
    cCtx.stroke();
    hCtx.stroke();
  }

  // Upper sleeve: integrated midnight-navy inner-bicep tactical gusset starting cleanly BELOW the deltoid cap
  if (mode === 'sleeve') {
    const drawPanel = ctx => {
      ctx.beginPath();
      ctx.moveTo(size * 0.08, size * 0.24);
      ctx.quadraticCurveTo(size * 0.23, size * 0.34, size * 0.20, size * 0.88);
      ctx.lineTo(size * 0.02, size * 0.88);
      ctx.closePath();
    };
    drawPanel(cCtx);
    cCtx.fillStyle = isP1 ? '#071232' : '#160b34';
    cCtx.fill();
    cCtx.strokeStyle = '#06080f';
    cCtx.lineWidth = 2.6;
    cCtx.stroke();

    drawPanel(hCtx);
    hCtx.strokeStyle = 'rgb(206,206,206)';
    hCtx.lineWidth = 2.8;
    hCtx.stroke();

    drawPanel(rCtx);
    rCtx.fillStyle = 'rgb(232,232,232)';
    rCtx.fill();
  }

  // Cohesive calf/boot transition: upper-knee navy blend & angled dark tactical V-seam into crimson shin/boot!
  if (mode === 'calf') {
    const drawKneeTop = ctx => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(size, 0);
      ctx.lineTo(size, size * 0.22);
      ctx.quadraticCurveTo(size * 0.75, size * 0.14, size * 0.50, size * 0.28);
      ctx.quadraticCurveTo(size * 0.25, size * 0.14, 0, size * 0.22);
      ctx.closePath();
    };
    drawKneeTop(cCtx);
    cCtx.fillStyle = isP1 ? '#071232' : '#160b34';
    cCtx.fill();
    cCtx.strokeStyle = '#060912';
    cCtx.lineWidth = 5.5;
    cCtx.stroke();

    drawKneeTop(hCtx);
    hCtx.strokeStyle = 'rgb(212,212,212)';
    hCtx.lineWidth = 6.0;
    hCtx.stroke();

    drawKneeTop(rCtx);
    rCtx.fillStyle = 'rgb(216,216,216)';
    rCtx.fill();

    // Sculpted calf gastrocnemius & Achilles seam shading
    paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.42, size * 0.22, size * 0.22, 194, 'rgba(255,180,170,0.05)');
    cCtx.strokeStyle = 'rgba(8, 4, 8, 0.55)';
    cCtx.lineWidth = 3.2;
    cCtx.beginPath();
    cCtx.moveTo(size * 0.50, size * 0.56);
    cCtx.lineTo(size * 0.50, size * 0.96);
    cCtx.stroke();
  }

  const normC = heightCanvasToNormalCanvas(hgtC, 2.2);
  return {
    map: finalizeTex(colC, {srgb: true, repeatX: 1, repeatY: 1, wrapT: mode === 'calf' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, repeatX: 1, repeatY: 1, wrapT: mode === 'calf' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping, anisotropy}),
    roughnessMap: finalizeTex(rghC, {srgb: false, repeatX: 1, repeatY: 1, wrapT: mode === 'calf' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping, anisotropy})
  };
}

// 512x512 Matte Carbon-Mesh Midnight-Navy Texture + Tactical Seam Normal Map (matched 1:1 with torso navy!)
function createNavyWeaveTextures(isP1, anisotropy = 4) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');
  const rCtx = rghC.getContext('2d');

  const bg = cCtx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0, isP1 ? '#0c1c46' : '#241450');
  bg.addColorStop(0.55, isP1 ? '#071232' : '#160b34');
  bg.addColorStop(1, isP1 ? '#040a1e' : '#0c0520');
  cCtx.fillStyle = bg;
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(232,232,232)';
  rCtx.fillRect(0, 0, size, size);

  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.42, size * 0.21, size * 0.36, 194, 'rgba(55,95,185,0.13)');
  drawCarbonMicroWeave(cCtx, hCtx, rCtx, size, 9, 0.052, 11);

  // Darker matte carbon outer-thigh gusset panels + recessed tactical seams
  for (const px of [0.23, 0.77]) {
    cCtx.fillStyle = 'rgba(4, 7, 16, 0.34)';
    cCtx.fillRect(size * (px - 0.045), 0, size * 0.09, size);
    rCtx.fillStyle = 'rgb(242,242,242)';
    rCtx.fillRect(size * (px - 0.045), 0, size * 0.09, size);

    cCtx.strokeStyle = '#040710';
    cCtx.lineWidth = 4.2;
    cCtx.beginPath(); cCtx.moveTo(size * px, 0); cCtx.lineTo(size * px, size); cCtx.stroke();
    hCtx.strokeStyle = 'rgb(78,78,78)';
    hCtx.lineWidth = 4.8;
    hCtx.beginPath(); hCtx.moveTo(size * px, 0); hCtx.lineTo(size * px, size); hCtx.stroke();
  }

  cCtx.strokeStyle = 'rgba(4, 7, 15, 0.65)';
  cCtx.lineWidth = 3.2;
  cCtx.beginPath();
  cCtx.moveTo(size * 0.14, size * 0.86);
  cCtx.quadraticCurveTo(size * 0.50, size * 0.78, size * 0.86, size * 0.86);
  cCtx.stroke();

  const normC = heightCanvasToNormalCanvas(hgtC, 2.2);
  return {
    map: finalizeTex(colC, {srgb: true, repeatX: 1, repeatY: 1, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, repeatX: 1, repeatY: 1, anisotropy}),
    roughnessMap: finalizeTex(rghC, {srgb: false, repeatX: 1, repeatY: 1, anisotropy})
  };
}

// Crisp warm-sunset edge rim contour + strict bloom-safe HDR clamp (<= 0.92) on Three.js PBR materials!
// Pops the hero silhouette cleanly off the dusk city canyon without triggering any white bloom halo.
function applyHeroPBRRim(mat, rimHex, rimStrength = 0.34) {
  const rimColor = new THREE.Color(rimHex);
  mat.customProgramCacheKey = () => 'hero-pbr-sunset-rim-v4';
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
        `vec3 heroN = normalize( geometryNormal );
        vec3 heroV = normalize( geometryViewDir );
        float heroNdotV = clamp( dot( heroN, heroV ), 0.0, 1.0 );
        float heroRim = pow( 1.0 - heroNdotV, 3.60 );
        float heroSunSide = clamp( heroN.y * 0.32 - heroN.x * 0.24 + 0.62, 0.14, 1.0 );
        vec3 heroRimTint = mix( uHeroRimColor, diffuseColor.rgb * 1.15 + uHeroRimColor * 0.35, 0.26 );
        outgoingLight += heroRimTint * heroRim * heroSunSide * uHeroRimStrength;
        outgoingLight = min( outgoingLight, vec3( 0.92 ) );
        #include <opaque_fragment>`
      );
  };
  return mat;
}

// Cohesive 3-tone PBR material set: IDENTICAL tint (#ffffff), matte woven cloth roughness, specular & rim across
// torso shoulder yoke, neck, deltoid spheres, and upper arms so ZERO color step appears at shoulders!
function createHeroMaterialSet(isP1, anisotropy = 4) {
  const torsoTex = createUpperTorsoTextures(isP1, anisotropy);
  const sleeveTex = createRedWebTextures(isP1, 'sleeve', anisotropy);
  const redTex = createRedWebTextures(isP1, 'plain', anisotropy);
  const calfTex = createRedWebTextures(isP1, 'calf', anisotropy);
  const navyTex = createNavyWeaveTextures(isP1, anisotropy);
  const rimHex = isP1 ? '#ffaa52' : '#7ee0ff';

  const makeSuitMat = (tex, rimStr = 0.34) => applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(1.12, 1.12),
    roughnessMap: tex.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    specularIntensity: 0.05,
    envMapIntensity: 0.10,
    fog: false
  }), rimHex, rimStr);

  const torsoMat = makeSuitMat(torsoTex, 0.34);
  const redMat = makeSuitMat(redTex, 0.34);
  const sleeveMat = makeSuitMat(sleeveTex, 0.34);
  const calfMat = makeSuitMat(calfTex, 0.32);
  const navyMat = makeSuitMat(navyTex, 0.30);

  // Subtle satin sculpted 3D Back Spider Emblem (contrasts crisply against matte woven cloth!)
  const emblemMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: isP1 ? '#960a13' : '#24bbe8',
    roughness: 0.40,
    metalness: 0.10,
    specularIntensity: 0.22,
    envMapIntensity: 0.18,
    fog: false
  }), rimHex, 0.32);

  // Matte-brushed tactical alloy wrist web-shooters (metallic contrast vs matte cloth, clamped below bloom)
  const metalMat = applyHeroPBRRim(new THREE.MeshStandardMaterial({
    color: '#7c8898',
    roughness: 0.32,
    metalness: 0.82,
    envMapIntensity: 0.48,
    fog: false
  }), '#ffbc6b', 0.28);

  const trimMat = applyHeroPBRRim(new THREE.MeshStandardMaterial({
    color: '#121722',
    roughness: 0.56,
    metalness: 0.22,
    envMapIntensity: 0.16,
    fog: false
  }), rimHex, 0.22);

  const lensMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#d8e2f2',
    roughness: 0.24,
    metalness: 0.05,
    clearcoat: 0.45,
    clearcoatRoughness: 0.18,
    envMapIntensity: 0.30,
    fog: false
  }), rimHex, 0.16);

  const soleMat = applyHeroPBRRim(new THREE.MeshStandardMaterial({
    color: '#18080a',
    roughness: 0.90,
    metalness: 0.04,
    envMapIntensity: 0.06,
    fog: false
  }), rimHex, 0.10);

  // Toned-down silk web material: bright organic white silk WITHOUT bloom halo bleed!
  const ropeMat = new THREE.MeshStandardMaterial({
    color: '#dce2ec',
    emissive: '#b8c8dc',
    emissiveIntensity: 0.18,
    roughness: 0.54,
    metalness: 0.02,
    envMapIntensity: 0.18,
    fog: false
  });

  return {
    torsoMat, redMat, sleeveMat, calfMat, navyMat, emblemMat, metalMat, trimMat, lensMat, soleMat, ropeMat,
    textures: [
      torsoTex.map, torsoTex.normalMap, torsoTex.roughnessMap,
      sleeveTex.map, sleeveTex.normalMap, sleeveTex.roughnessMap,
      redTex.map, redTex.normalMap, redTex.roughnessMap,
      calfTex.map, calfTex.normalMap, calfTex.roughnessMap,
      navyTex.map, navyTex.normalMap, navyTex.roughnessMap
    ]
  };
}

export function createHeroMesh(heroIdx, anisotropy = 4, sharedGeos = null) {
  const isP1 = heroIdx === 0;
  const g = sharedGeos || createHeroGeometrySet();
  const m = createHeroMaterialSet(isP1, anisotropy);
  const P = HERO_RIG_PROPORTIONS;

  // Enable castShadow strictly on primary body meshes (pelvis, torso, head, upper arms, thighs) for ~60fps
  const makeMesh = (geo, mat, castShadow = false) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = castShadow;
    return mesh;
  };

  // True THREE.Bone + THREE.Skeleton hierarchy: every articulated Bone keeps unit scale (1,1,1) so rotations never shear/stretch child limbs!
  const bones = [];
  const makeBone = (name, x = 0, y = 0, z = 0) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    bones.push(b);
    return b;
  };

  const root = new THREE.Group();

  // 1. Sleek Athletic Pelvis Bone + Flush Sculpted Waist Belt
  const pelvis = makeBone('pelvis', 0, P.pelvisY, 0);
  pelvis.add(makeMesh(g.pelvisGeo, m.navyMat, true));
  pelvis.add(makeMesh(g.beltGeo, m.redMat, false));
  root.add(pelvis);

  // 2. Articulated Spine + Chest Bones (locked strictly to upperTorsoGeo shoulder line)
  const spine = makeBone('spine', 0, P.spineY, 0);
  spine.add(makeMesh(g.upperTorsoGeo, m.torsoMat, true));
  spine.add(makeMesh(g.backSpiderGeo, m.emblemMat, false));

  const chest = makeBone('chest', 0, P.chestY, 0);
  spine.add(chest);
  pelvis.add(spine);

  // 3. Compact Athletic Neck & Realistic 1:7.5 Head/Mask Bones + Winding-Safe 3D Eye Lenses (no negative scale!)
  const neck = makeBone('neck', 0, P.neckY, 0);
  neck.add(makeMesh(g.neckGeo, m.redMat, false));

  const head = makeBone('head', 0, P.headY, 0);
  head.add(makeMesh(g.headGeo, m.redMat, true));

  for (const side of [-1, 1]) {
    const eyeGrp = new THREE.Group();
    eyeGrp.position.set(side * 0.058, 0.186, -0.168);
    eyeGrp.rotation.set(-0.08, side * -0.32, side * 0.25);
    const frame = makeMesh(side < 0 ? g.eyeFrameLeftGeo : g.eyeFrameGeo, m.trimMat, false);
    const lens = makeMesh(side < 0 ? g.eyeLensLeftGeo : g.eyeLensGeo, m.lensMat, false);
    lens.position.z = -0.006;
    eyeGrp.add(frame, lens);
    head.add(eyeGrp);
  }
  neck.add(head);
  chest.add(neck);

  // 4. Anatomically Proportioned Arm Bones with Winding-Safe Mirrored Left Sleeve & Inward-Curling Fingers (-Z toward palm!)
  const fingerSpecs = [
    [-0.064, 0.052, 0.054, 0.044, -0.72, -0.22, -0.30, 0.015], // thumb
    [-0.045, 0.120, 0.076, 0.062, -0.24, -0.18, -0.28, 0.013], // index
    [-0.013, 0.130, 0.086, 0.068, -0.04, -0.24, -0.36, 0.014], // middle
    [ 0.019, 0.124, 0.078, 0.062,  0.14, -0.26, -0.36, 0.013], // ring
    [ 0.049, 0.110, 0.064, 0.050,  0.34, -0.20, -0.28, 0.011]  // pinky
  ];

  const makeArm = side => {
    const prefix = side < 0 ? 'left' : 'right';
    const pivot = makeBone(`${prefix}Shoulder`, side * P.shoulderX, 0.0, -0.004);

    // Sculpted overlapping deltoid shoulder sphere matched snugly to upperTorsoGeo & upperArmGeo
    const shoulderSphere = makeMesh(g.jointCapGeo, m.redMat, false);
    shoulderSphere.scale.set(0.128, 0.124, 0.128);
    shoulderSphere.position.set(0, 0, 0);
    pivot.add(shoulderSphere);

    // Compact clavicle/trapezius bridge tucked smoothly along upper shoulder slope
    const trapBridge = makeMesh(g.jointCapGeo, m.redMat, false);
    trapBridge.scale.set(0.114, 0.100, 0.112);
    trapBridge.position.set(side * 0.255, 0.018, -0.004);
    chest.add(trapBridge);

    // Winding-safe mirrored left sleeve geometry (strictly positive scale (1,1,1) -> clean PBR normals!)
    const upperArm = makeMesh(side < 0 ? g.upperArmLeftGeo : g.upperArmGeo, m.sleeveMat, true);
    pivot.add(upperArm);

    const elbow = makeBone(`${prefix}Elbow`, 0, P.upperArmLen, 0);
    const elbowCap = makeMesh(g.jointCapGeo, m.redMat, false);
    elbowCap.scale.set(0.078, 0.078, 0.080);
    elbow.add(elbowCap);
    elbow.add(makeMesh(g.forearmGeo, m.redMat, false));

    // Low-profile brushed tactical alloy web-shooter wrist cuff
    const cuffCore = makeMesh(g.cuffCoreGeo, m.trimMat, false);
    cuffCore.position.set(0, 0.445, 0);
    const cuffR1 = makeMesh(g.cuffRingGeo, m.metalMat, false);
    cuffR1.position.set(0, 0.418, 0);
    const cuffR2 = makeMesh(g.cuffRingGeo, m.metalMat, false);
    cuffR2.scale.set(0.94, 0.88, 0.94);
    cuffR2.position.set(0, 0.460, 0);
    const nozzle = makeMesh(g.cuffNozzleGeo, m.metalMat, false);
    nozzle.position.set(0, 0.464, -0.052);
    elbow.add(cuffCore, cuffR1, cuffR2, nozzle);

    // Exact wrist/palm web attachment point so white silk webs stay crisp & glued to wrists/palms!
    const wristAnchor = new THREE.Object3D();
    wristAnchor.position.set(0, 0.515, -0.025);
    elbow.add(wristAnchor);

    // Sculpted palm + 5 articulated 2-segment inward-curling fingers (unit Bone scale = 1.0!)
    const hand = makeBone(`${prefix}Hand`, 0, P.forearmLen, 0);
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
    return {pivot, elbow, hand, wristAnchor};
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // 5. Balanced Athletic Leg Bones with Clean Inner-Thigh Separation & Concentric Hip/Knee/Ankle Caps
  const makeLeg = side => {
    const prefix = side < 0 ? 'left' : 'right';
    const hip = makeBone(`${prefix}Hip`, side * P.hipX, P.hipY, 0.006);

    const hipCap = makeMesh(g.jointCapGeo, m.navyMat, false);
    hipCap.scale.set(0.138, 0.138, 0.146);
    hipCap.position.set(0, 0.01, 0.006);
    hip.add(hipCap);
    hip.add(makeMesh(g.thighGeo, m.navyMat, true));

    const knee = makeBone(`${prefix}Knee`, 0, -P.thighLen, 0.0);
    const kneeCap = makeMesh(g.jointCapGeo, m.navyMat, false);
    kneeCap.scale.set(0.088, 0.089, 0.094);
    knee.add(kneeCap);
    // Cohesive calf texture transitions seamlessly from navy upper knee into webbed crimson shin/boot!
    knee.add(makeMesh(g.calfGeo, m.calfMat, false));

    const ankle = makeBone(`${prefix}Ankle`, 0, -P.calfLen, 0.0);
    const ankleCap = makeMesh(g.jointCapGeo, m.redMat, false);
    ankleCap.scale.set(0.060, 0.060, 0.068);
    ankle.add(ankleCap);
    ankle.add(makeMesh(g.bootGeo, m.redMat, false));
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

  root.scale.setScalar(P.rootScale);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);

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
    skeleton,
    bones,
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

// Dynamic Airborne/Gliding & Swinging Pose Blending:
// Slight natural forward torso lean, anatomically forward-flexed athletic elbows (no backward hyperextension!),
// flight-aligned wrists/hands, and dynamically staggered mid-air legs with smooth follow-through.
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

  a.latVel = dampScalar(a.latVel, rawLatVel, 9.5, dt);
  a.vySmooth = dampScalar(a.vySmooth, vy, 8.5, dt);
  a.vyImpulse = dampScalar(a.vyImpulse, clamp(rawVyAccel * 0.011, -0.28, 0.28), 7.0, dt);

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
  const breath = Math.sin(phase) * 0.024;
  const windFlutter = Math.sin(elapsed * 13.0 + hr.id * 2.1) * 0.020 * clamp((vz - 22) / 28, 0.15, 1.0);
  const swingSway = Math.sin(elapsed * 3.5 + hr.id) * 0.042;

  const leftRecoil = leftOn ? Math.exp(-(hr.leftRope.age || 0) * 11.0) * 0.20 : 0;
  const rightRecoil = rightOn ? Math.exp(-(hr.rightRope.age || 0) * 11.0) * 0.20 : 0;

  const webBias = a.wRightWeb - a.wLeftWeb;
  const vyNorm = clamp(a.vySmooth / 24, -1.0, 1.0);
  const diveMag = clamp((-a.vySmooth - 4) / 26, 0, 1);
  const bank = clamp((hr.laneX - hr.baseX) * 0.42 + webBias * 0.24 + a.latVel * 0.20, -0.50, 0.50);

  // 1. Dynamic Forward Torso Lean, Pitch & Banking Roll
  const rootPitch =
    wI * (0.18 + breath * 0.5) +
    wM * (0.30 - vyNorm * 0.12) +
    wJ * (-0.12 - Math.max(0, vyNorm) * 0.12) +
    wD * (0.44 + diveMag * 0.20) +
    wS * (0.12 - clamp(vyNorm * 0.16, -0.14, 0.18) + breath) +
    a.vyImpulse * 0.24;
  const rootYaw = webBias * 0.18 * wS - a.latVel * 0.15 * (wM + wD + wJ);
  const rootRoll = -bank * (0.35 * wI + 0.72 * wM + 0.64 * wJ + 0.68 * wD + 0.88 * wS) + windFlutter * 0.35 * wD;
  dampRot(hm.root.rotation, rootPitch, rootYaw, rootRoll, 11.5, dt);

  // 2. Pelvis Counter-Tilt + Agile Spine Forward Curve/Twist + Chest Lock
  const pelvisPitch = wI * 0.08 + wJ * -0.06 + wD * 0.12 + wS * (0.04 + a.vyImpulse * 0.20);
  const pelvisRoll = bank * 0.14 + webBias * 0.08 * wS;
  dampRot(hm.pelvis.rotation, pelvisPitch, -webBias * 0.06 * wS, pelvisRoll, 10.5, dt);

  const spinePitch =
    wI * 0.14 +
    wM * 0.12 +
    wJ * -0.10 +
    wD * -0.14 +
    wS * (0.08 - (leftRecoil + rightRecoil) * 0.16 + breath * 0.8);
  const spineYaw = webBias * 0.24 * wS + a.latVel * 0.14 * (wM + wJ + wD);
  const spineRoll = -webBias * 0.10 * wS - a.latVel * 0.08;
  dampRot(hm.spine.rotation, spinePitch, spineYaw, spineRoll, 11.0, dt);

  // Keep chest strictly locked to upperTorsoGeo so shoulder deltoids NEVER drift or detach!
  hm.chest.rotation.set(0, 0, 0);

  // 3. Neck & Head Look-Ahead Stabilization
  const neckPitch = clamp(-rootPitch * 0.58 - 0.08, -0.36, 0.16);
  const headYaw = clamp(-webBias * 0.22 * wS + a.latVel * 0.24 + Math.sin(elapsed * 1.8 + hr.id) * 0.04 * wI, -0.36, 0.36);
  const headRoll = -rootRoll * 0.28;
  dampRot(hm.neck.rotation, neckPitch, headYaw * 0.45, headRoll * 0.4, 10.5, dt);
  dampRot(hm.head.rotation, neckPitch * 0.45 - 0.05, headYaw * 0.55, headRoll * 0.6, 11.5, dt);

  // 4. Raised Energetic V-Shaped Overhead Arms with Anatomically Correct Forward (-Z) Elbow Flexion!
  const updateArm = (arm, side, wWeb, recoil, otherWeb) => {
    const singleCounter = otherWeb * (1 - wWeb);
    // Airborne/flying/gliding free arms stay energetic and swept gracefully upward-outward (not stiff T-pose)
    const freePitch =
      wI * 0.28 +
      wM * (-0.18 + windFlutter) +
      wJ * (-0.30 - 0.05 * side) +
      wD * (0.44 + diveMag * 0.12 + windFlutter) +
      singleCounter * 0.32;
    const freeYaw = side * (wI * 0.12 + wM * -0.10 + wJ * -0.16 + singleCounter * -0.18);
    const freeRoll = side * (
      wI * -2.42 +
      wM * -1.16 +
      wJ * -0.94 +
      wD * (-2.08 + windFlutter * 1.0) +
      singleCounter * -1.76
    );

    // Active web-swinging arm: raised energetic V-shape overhead (~38° off vertical), slight forward bent-elbow tension!
    const webPitch = -0.24 - recoil * 0.38 - vyNorm * 0.06;
    const webYaw = -side * (0.14 - recoil * 0.10);
    const webRoll = -side * (0.64 - recoil * 0.12);

    const pX = freePitch + (webPitch - freePitch) * wWeb;
    const pY = freeYaw + (webYaw - freeYaw) * wWeb;
    const pZ = freeRoll + (webRoll - freeRoll) * wWeb;

    // Anatomically correct elbow flexion: negative X rotates +Y forearm toward -Z (forward/inward toward palm, never backward!)
    const freeElbX = -(wI * 0.64 + wM * 0.46 + wJ * 0.44 + wD * (0.48 + windFlutter) + singleCounter * 0.62);
    const freeElbZ = side * (wI * 0.16 + wM * 0.14 + wJ * 0.12 + wD * 0.18 + singleCounter * 0.16);
    const webElbX = -(0.22 + recoil * 0.28);
    const webElbZ = -side * 0.06;

    // Hands angled cleanly along wrist/web travel line
    const handX = (-0.14 + windFlutter * 1.0) * (1 - wWeb) + (-0.20 - recoil * 0.24) * wWeb;
    const handY = -side * (0.18 * wWeb + 0.08 * (1 - wWeb));
    const handZ = side * (-0.14 * wWeb - a.latVel * 0.14 * (1 - wWeb));

    dampRot(arm.pivot.rotation, pX, pY, pZ, wWeb > 0.5 ? 16.0 : 11.0, dt);
    dampRot(arm.elbow.rotation, freeElbX + (webElbX - freeElbX) * wWeb, -side * 0.06 * wWeb, freeElbZ + (webElbZ - freeElbZ) * wWeb, 9.5, dt);
    dampRot(arm.hand.rotation, handX, handY, handZ, 8.5, dt);
  };

  updateArm(hm.leftArm, -1, a.wLeftWeb, leftRecoil, a.wRightWeb);
  updateArm(hm.rightArm, 1, a.wRightWeb, rightRecoil, a.wLeftWeb);

  // 5. Tucked & Staggered Bent Legs (matching IMG_6785.jpeg: bent knees tucked backward, staggered depth/height!)
  const legLag = clamp(-a.vySmooth * 0.013 - a.vyImpulse * 0.40, -0.26, 0.26);
  const latLag = clamp(-a.latVel * 0.14, -0.24, 0.24);
  const leftTuckBoost = clamp(0.16 - webBias * 0.16, -0.06, 0.26);
  const rightTuckBoost = clamp(-0.10 + webBias * 0.16, -0.22, 0.18);

  // Left Leg (tucked higher & angled slightly outward-back)
  const lHipX =
    wI * 0.30 +
    wM * (0.34 + swingSway) +
    wJ * 0.64 +
    wD * (0.08 - diveMag * 0.08) +
    wS * (0.48 + leftTuckBoost + swingSway) +
    legLag * 0.42;
  const lHipY = wS * 0.16 + wJ * 0.12 + wM * 0.10;
  const lHipZ = wI * -0.10 + wM * -0.18 + wJ * -0.22 + wD * -0.14 + wS * -0.26 + latLag * 0.40;

  const lKneeX =
    wI * -0.68 +
    wM * (-1.34 - windFlutter) +
    wJ * -1.48 +
    wD * (-1.12 - diveMag * 0.16 + windFlutter) +
    wS * (-1.62 - leftTuckBoost * 0.38) +
    legLag * 0.48;
  const lKneeZ = wS * 0.22 + wJ * 0.14 + latLag * 0.20;
  const lAnkleX = wI * 0.22 + (wM + wJ + wD + wS) * (-0.36 + legLag * 0.34 + windFlutter);

  // Right Leg (staggered slightly lower & swept further back with crisp bent knee)
  const rHipX =
    wI * 0.16 +
    wM * (-0.08 - swingSway) +
    wJ * -0.10 +
    wD * (-0.24 - diveMag * 0.10) +
    wS * (0.06 + rightTuckBoost - swingSway) +
    legLag * 0.46;
  const rHipY = wS * -0.10 + wJ * -0.08;
  const rHipZ = wI * 0.10 + wM * 0.10 + wJ * 0.14 + wD * 0.12 + wS * 0.12 + latLag * 0.40;

  const rKneeX =
    wI * -0.50 +
    wM * (-1.04 + windFlutter) +
    wJ * -0.74 +
    wD * (-0.96 - diveMag * 0.16 - windFlutter) +
    wS * (-1.28 - rightTuckBoost * 0.36) +
    legLag * 0.56;
  const rKneeZ = wS * -0.14 + wJ * -0.08 + latLag * 0.20;
  const rAnkleX = wI * 0.18 + (wM + wJ + wD + wS) * (-0.42 + legLag * 0.36 - windFlutter);

  dampRot(hm.leftLeg.hip.rotation, lHipX, lHipY, lHipZ, 11.0, dt);
  dampRot(hm.leftLeg.knee.rotation, lKneeX, 0, lKneeZ, 9.0, dt);
  dampRot(hm.leftLeg.ankle.rotation, lAnkleX, 0, latLag * 0.18, 7.5, dt);

  dampRot(hm.rightLeg.hip.rotation, rHipX, rHipY, rHipZ, 11.0, dt);
  dampRot(hm.rightLeg.knee.rotation, rKneeX, 0, rKneeZ, 9.0, dt);
  dampRot(hm.rightLeg.ankle.rotation, rAnkleX, 0, latLag * 0.18, 7.5, dt);

  hm.root.updateMatrixWorld(true);

  const syncRope = (ropeData, anchorObj, ropeMesh) => {
    if (!ropeData.active) {
      ropeMesh.visible = false;
      return;
    }
    anchorObj.getWorldPosition(tmpA);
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

  syncRope(hr.leftRope, hm.leftArm.wristAnchor, hm.leftRopeMesh);
  syncRope(hr.rightRope, hm.rightArm.wristAnchor, hm.rightRopeMesh);
}
