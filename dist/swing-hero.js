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

// Sleek low-profile sculpted 3D Back Spider Emblem hugging the athletic upper-back curvature (1 draw call)
function createBackSpiderGeometry() {
  const parts = [];
  // Matches upperTorsoGeo surface (spine local origin y = -0.18; mid-back centered at local y = 0.44)
  const backZ = (x, y) => {
    const dy = y - 0.44;
    return 0.204 - x * x * 0.56 - dy * dy * 0.16;
  };

  const thorax = new THREE.SphereGeometry(0.032, 10, 8);
  thorax.scale(0.84, 1.06, 0.36);
  thorax.translate(0, 0.515, backZ(0, 0.515));
  parts.push(thorax);

  const abdomen = new THREE.SphereGeometry(0.052, 10, 8);
  abdomen.scale(0.68, 1.38, 0.36);
  abdomen.translate(0, 0.405, backZ(0, 0.405));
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
    [[0.018, 0.505], [0.070, 0.575], [0.114, 0.665]],
    [[0.026, 0.482], [0.102, 0.525], [0.164, 0.585]],
    [[0.028, 0.450], [0.110, 0.425], [0.156, 0.345]],
    [[0.020, 0.418], [0.076, 0.345], [0.104, 0.245]]
  ];
  for (const side of [-1, 1]) {
    for (const [a, b, c] of legDefs) {
      const v0 = new THREE.Vector3(side * a[0], a[1], backZ(a[0], a[1]));
      const v1 = new THREE.Vector3(side * b[0], b[1], backZ(b[0], b[1]) + 0.004);
      const v2 = new THREE.Vector3(side * c[0], c[1], backZ(c[0], c[1]) + 0.001);
      addLegSeg(v0, v1, 0.0115, 0.0098);
      addLegSeg(v1, v2, 0.0098, 0.0062);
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

// Shared Athletic Geometry Pool built ONCE and reused across both P1/P2 heroes and all mirrored limbs/fingers.
// Athletic ~1:7.6 human proportions (total standing height ~3.72 units):
//   Head: 0.48 (1/7.75 H) | Neck+Torso+Pelvis: 1.26 (34%) | Legs+Boots: 1.98 (53% of height!)
//   Natural shoulder half-width: 0.395 (no boxy shoulder pads!) | Tapered waist half-width: 0.240
export function createHeroGeometrySet() {
  // 1. Sleek Athletic Pelvis & Sculpted Glutes (origin at pelvis center y = -0.34)
  const pelvisGeo = createSmoothLoftedGeo([
    {y: -0.18, rx: 0.095, rz: 0.090, oz: 0.006},
    {y: -0.10, rx: 0.245, rz: 0.184, oz: 0.022, gluteSplit: 0.036},
    {y:  0.02, rx: 0.282, rz: 0.204, oz: 0.030, gluteSplit: 0.046},
    {y:  0.14, rx: 0.268, rz: 0.186, oz: 0.010, backGroove: 0.020},
    {y:  0.22, rx: 0.238, rz: 0.168, oz: -0.002}
  ], 28, 2);

  // Slim flush sculpted waist belt contour (blends seamlessly over pelvis-spine transition, zero toy torus!)
  const beltGeo = createSmoothLoftedGeo([
    {y:  0.115, rx: 0.276, rz: 0.194, oz: 0.012},
    {y:  0.155, rx: 0.278, rz: 0.196, oz: 0.009},
    {y:  0.195, rx: 0.260, rz: 0.184, oz: 0.004}
  ], 28, 2);

  // 2. Athletic V-Tapered Upper Torso (origin at spine pivot y = -0.18 -> extends to neck collar y = +0.98)
  const upperTorsoGeo = createSmoothLoftedGeo([
    {y: -0.04, rx: 0.236, rz: 0.166, oz: 0.002},
    {y:  0.12, rx: 0.242, rz: 0.172, oz: -0.004, backGroove: 0.026},                                  // tapered waist
    {y:  0.30, rx: 0.295, rz: 0.194, oz: -0.010, backGroove: 0.034, latFlare: 0.014},                 // lower lats
    {y:  0.50, rx: 0.365, rz: 0.214, oz: -0.012, backGroove: 0.038, scapula: 0.022, latFlare: 0.018}, // athletic V-lats
    {y:  0.68, rx: 0.398, rz: 0.218, oz: -0.006, backGroove: 0.036, scapula: 0.034, frontBulge: 0.032}, // scapulae & chest
    {y:  0.80, rx: 0.382, rz: 0.196, oz:  0.002, backGroove: 0.020, scapula: 0.018},                  // natural shoulders (NO boxy shelf!)
    {y:  0.90, rx: 0.228, rz: 0.152, oz:  0.006, backGroove: 0.010},                                  // smooth trapezius slope
    {y:  0.99, rx: 0.106, rz: 0.108, oz:  0.004}                                                      // slender athletic neck base
  ], 32, 3);

  const backSpiderGeo = createBackSpiderGeometry();

  // 3. Slender Athletic Neck & Realistic 1:7.6 Human Head/Mask + Recessed 3D Spider Lenses
  const neckGeo = createSmoothLoftedGeo([
    {y: -0.04, rx: 0.112, rz: 0.112, oz: 0.004},
    {y:  0.09, rx: 0.092, rz: 0.098, oz: 0.000},
    {y:  0.20, rx: 0.096, rz: 0.104, oz: -0.004}
  ], 18, 2);

  const headGeo = createSmoothLoftedGeo([
    {y: -0.03, rx: 0.090, rz: 0.104, oz: -0.012}, // chin / jaw base
    {y:  0.05, rx: 0.132, rz: 0.156, oz: -0.016}, // jawline
    {y:  0.15, rx: 0.160, rz: 0.186, oz: -0.005}, // cheekbones / lower occiput
    {y:  0.27, rx: 0.168, rz: 0.198, oz:  0.008}, // cranium / parietal
    {y:  0.37, rx: 0.138, rz: 0.158, oz:  0.006}, // upper crown
    {y:  0.43, rx: 0.068, rz: 0.078, oz:  0.002}, // crown dome
    {y:  0.455, rx: 0.005, rz: 0.005, oz: 0.000}
  ], 24, 3);

  const eyeShape = new THREE.Shape();
  eyeShape.moveTo(-0.044, -0.010);
  eyeShape.quadraticCurveTo(-0.004, 0.038, 0.048, 0.022);
  eyeShape.quadraticCurveTo(0.024, -0.030, -0.044, -0.010);
  const eyeFrameGeo = new THREE.ExtrudeGeometry(eyeShape, {depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2});
  eyeFrameGeo.center();
  const eyeLensGeo = new THREE.ExtrudeGeometry(eyeShape, {depth: 0.010, bevelEnabled: false});
  eyeLensGeo.center();
  eyeLensGeo.scale(0.76, 0.72, 1.0);

  // 4. Overlapping Rounded/Capsule Arms (smooth deltoid -> slender bicep/tricep -> tapered forearm -> wrist/hand)
  const upperArmGeo = createSmoothLoftedGeo([
    {y: -0.10, rx: 0.054, rz: 0.054},             // rounded top cap inside shoulder sphere
    {y: -0.01, rx: 0.118, rz: 0.118},             // smooth organic deltoid transition
    {y:  0.14, rx: 0.116, rz: 0.116},             // lower deltoid
    {y:  0.36, rx: 0.102, rz: 0.108, oz: 0.009},  // athletic bicep/tricep
    {y:  0.58, rx: 0.084, rz: 0.088},             // above elbow
    {y:  0.68, rx: 0.078, rz: 0.080},             // elbow center
    {y:  0.74, rx: 0.044, rz: 0.044}              // rounded overlap dome inside elbow sphere
  ], 20, 2);

  const forearmGeo = createSmoothLoftedGeo([
    {y: -0.06, rx: 0.044, rz: 0.044},             // rounded overlap dome inside elbow sphere
    {y:  0.02, rx: 0.080, rz: 0.082},             // elbow junction
    {y:  0.18, rx: 0.094, rz: 0.092, oz: 0.006},  // sculpted brachioradialis swell
    {y:  0.42, rx: 0.072, rz: 0.068},             // slender lower forearm
    {y:  0.60, rx: 0.056, rz: 0.050},             // slim wrist
    {y:  0.65, rx: 0.036, rz: 0.032}              // rounded wrist cap
  ], 20, 2);

  // Low-profile brushed alloy web-shooter wrist cuff (sleek tactical fit, not chunky white rings)
  const cuffCoreGeo = new THREE.CylinderGeometry(0.060, 0.064, 0.095, 16);
  const cuffRingGeo = new THREE.CylinderGeometry(0.065, 0.068, 0.024, 16);
  const cuffNozzleGeo = new THREE.BoxGeometry(0.024, 0.056, 0.024);

  const palmGeo = createSmoothLoftedGeo([
    {y: -0.02, rx: 0.048, rz: 0.034},
    {y:  0.04, rx: 0.068, rz: 0.034},
    {y:  0.10, rx: 0.074, rz: 0.028},
    {y:  0.14, rx: 0.066, rz: 0.022},
    {y:  0.155, rx: 0.034, rz: 0.012}
  ], 14, 2);

  // Reusable unit finger phalanges (all 20 segments share 2 tiny geometries)
  const fingerProxGeo = new THREE.CylinderGeometry(0.84, 1.0, 1.0, 7);
  fingerProxGeo.translate(0, 0.5, 0);
  const fingerDistGeo = new THREE.CylinderGeometry(0.48, 0.84, 1.0, 7);
  fingerDistGeo.translate(0, 0.48, 0);

  // 5. Longer Athletic Overlapping Capsule-Loft Legs (total leg length ~1.98 = 53% of total height!)
  const thighGeo = createSmoothLoftedGeo([
    {y:  0.14, rx: 0.066, rz: 0.070},             // rounded cap inside spherical hip joint
    {y:  0.03, rx: 0.146, rz: 0.156, oz: 0.008},  // seamless upper hip/glute blend
    {y: -0.14, rx: 0.154, rz: 0.164, oz: 0.012},  // athletic quad/hamstring peak
    {y: -0.44, rx: 0.134, rz: 0.144, oz: 0.006},  // sculpted mid-thigh taper
    {y: -0.74, rx: 0.104, rz: 0.112},             // lower thigh above knee
    {y: -0.92, rx: 0.092, rz: 0.098},             // knee center
    {y: -1.00, rx: 0.052, rz: 0.056}              // rounded dome inside spherical knee cap
  ], 22, 2);

  const calfGeo = createSmoothLoftedGeo([
    {y:  0.08, rx: 0.052, rz: 0.056},             // rounded dome inside spherical knee cap
    {y: -0.02, rx: 0.092, rz: 0.098},             // smooth knee overlap
    {y: -0.20, rx: 0.114, rz: 0.126, oz: 0.024},  // sculpted gastrocnemius calf peak
    {y: -0.46, rx: 0.096, rz: 0.104, oz: 0.014},  // sleek lower calf taper
    {y: -0.74, rx: 0.068, rz: 0.076, oz: 0.003},  // slender Achilles tendon
    {y: -0.92, rx: 0.064, rz: 0.072, oz: 0.005},  // ankle joint
    {y: -0.98, rx: 0.044, rz: 0.050, oz: 0.006}   // rounded overlap inside ankle
  ], 22, 2);

  // Sleek Contoured Anatomical Boot (no bulky blocky collar; smooth arch, heel & rounded toe)
  const bootGeo = createSmoothLoftedGeo([
    {y: -0.10, rx: 0.062, rz: 0.132, oz: -0.064},
    {y: -0.05, rx: 0.074, rz: 0.154, oz: -0.068},
    {y:  0.01, rx: 0.070, rz: 0.128, oz: -0.048},
    {y:  0.06, rx: 0.058, rz: 0.086, oz: -0.022},
    {y:  0.09, rx: 0.032, rz: 0.046, oz: -0.010}
  ], 16, 2);

  const soleGeo = createSmoothLoftedGeo([
    {y: -0.116, rx: 0.056, rz: 0.126, oz: -0.066},
    {y: -0.098, rx: 0.066, rz: 0.140, oz: -0.066},
    {y: -0.088, rx: 0.056, rz: 0.122, oz: -0.064}
  ], 14, 1);

  const jointCapGeo = new THREE.SphereGeometry(1, 18, 14);
  const ropeGeo = createBraidedWebGeometry();

  return {
    pelvisGeo, beltGeo,
    upperTorsoGeo, backSpiderGeo,
    neckGeo, headGeo, eyeFrameGeo, eyeLensGeo,
    upperArmGeo, forearmGeo, cuffCoreGeo, cuffRingGeo, cuffNozzleGeo,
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

  const redHi   = isP1 ? '#8c0a12' : '#1089c9';
  const redMid  = isP1 ? '#6e070e' : '#0b679c';
  const redDark = isP1 ? '#440409' : '#074266';
  const navyHi  = isP1 ? '#122142' : '#261652';
  const navyMid = isP1 ? '#0a152e' : '#170c36';
  const navyDrk = isP1 ? '#050b1a' : '#0c0520';

  // Matte carbon-mesh midnight-navy base (roughness ~0.84 -> rgb 215)
  const baseGrad = cCtx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0, navyHi);
  baseGrad.addColorStop(0.55, navyMid);
  baseGrad.addColorStop(1, navyDrk);
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, size, size);

  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(215,215,215)';
  rCtx.fillRect(0, 0, size, size);

  // Anatomical spine groove, scapulae, V-lats, and lower-back musculature relief
  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.56, size * 0.038, size * 0.38, 52, 'rgba(2,4,10,0.52)');
  for (const sx of [-1, 1]) {
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.095), size * 0.30, size * 0.095, size * 0.13, 206, 'rgba(220,165,160,0.05)');
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.115), size * 0.54, size * 0.105, size * 0.18, 200, 'rgba(65,105,190,0.13)');
    paintMuscleRelief(cCtx, hCtx, size * (0.50 + sx * 0.055), size * 0.82, size * 0.052, size * 0.14, 182, 'rgba(55,90,165,0.08)');
  }
  drawCarbonMicroWeave(cCtx, hCtx, rCtx, size, 9, 0.05, 11);

  // Sculpted crimson shoulder yoke (smoothly arching across trapezius & deltoids)
  const drawYokePath = ctx => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(size, 0);
    ctx.lineTo(size, size * 0.42);
    ctx.bezierCurveTo(size * 0.80, size * 0.43, size * 0.66, size * 0.30, size * 0.50, size * 0.315);
    ctx.bezierCurveTo(size * 0.34, size * 0.30, size * 0.20, size * 0.43, 0, size * 0.42);
    ctx.closePath();
  };

  cCtx.save();
  hCtx.save();
  rCtx.save();
  drawYokePath(cCtx);
  const yokeGrad = cCtx.createLinearGradient(0, 0, 0, size * 0.44);
  yokeGrad.addColorStop(0, redHi);
  yokeGrad.addColorStop(0.55, redMid);
  yokeGrad.addColorStop(1, redDark);
  cCtx.fillStyle = yokeGrad;
  cCtx.fill();
  cCtx.clip();

  drawYokePath(hCtx);
  hCtx.clip();
  // Balanced satin-fabric roughness on crimson panels (~0.68 -> rgb 174, NOT shiny plastic!)
  drawYokePath(rCtx);
  rCtx.fillStyle = 'rgb(174,174,174)';
  rCtx.fill();

  cCtx.strokeStyle = 'rgba(10, 2, 4, 0.66)';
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

  const normC = heightCanvasToNormalCanvas(hgtC, 2.3);
  return {
    map: finalizeTex(colC, {srgb: true, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, anisotropy}),
    roughnessMap: finalizeTex(rghC, {srgb: false, anisotropy})
  };
}

// 512px/256px Cohesive Crimson Webbed Suit Texture + Normal + Roughness (mask, sleeves, gloves, belt, boots)
function createRedWebTextures(isP1, mode = 'plain', anisotropy = 4) {
  const size = mode === 'calf' ? 512 : 256;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');
  const rCtx = rghC.getContext('2d');

  const g = cCtx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, isP1 ? '#8a0a12' : '#1089c9');
  g.addColorStop(0.55, isP1 ? '#6c070e' : '#0b679c');
  g.addColorStop(1, isP1 ? '#450409' : '#074266');
  cCtx.fillStyle = g;
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(176,176,176)';
  rCtx.fillRect(0, 0, size, size);

  drawCarbonMicroWeave(cCtx, hCtx, rCtx, size, size === 512 ? 10 : 7, 0.048, 10);

  // Subtle tonal shading along limbs so they look sculpted rather than flat color-blocks
  const toneGrad = cCtx.createLinearGradient(0, 0, size, 0);
  toneGrad.addColorStop(0, 'rgba(0,0,0,0.22)');
  toneGrad.addColorStop(0.5, 'rgba(255,210,200,0.05)');
  toneGrad.addColorStop(1, 'rgba(0,0,0,0.22)');
  cCtx.fillStyle = toneGrad;
  cCtx.fillRect(0, 0, size, size);

  cCtx.strokeStyle = isP1 ? 'rgba(10, 2, 4, 0.66)' : 'rgba(6, 20, 38, 0.58)';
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

  // Upper sleeve: integrated midnight-navy inner-bicep tactical gusset + dark seam piping
  if (mode === 'sleeve') {
    const drawPanel = ctx => {
      ctx.beginPath();
      ctx.moveTo(size * 0.08, size * 0.04);
      ctx.quadraticCurveTo(size * 0.24, size * 0.16, size * 0.21, size * 0.88);
      ctx.lineTo(size * 0.02, size * 0.88);
      ctx.closePath();
    };
    drawPanel(cCtx);
    cCtx.fillStyle = isP1 ? '#0b1630' : '#180c38';
    cCtx.fill();
    cCtx.strokeStyle = '#06080f';
    cCtx.lineWidth = 2.8;
    cCtx.stroke();

    drawPanel(hCtx);
    hCtx.strokeStyle = 'rgb(206,206,206)';
    hCtx.lineWidth = 3.0;
    hCtx.stroke();

    drawPanel(rCtx);
    rCtx.fillStyle = 'rgb(216,216,216)';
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
    cCtx.fillStyle = isP1 ? '#0a152e' : '#170c36';
    cCtx.fill();
    cCtx.strokeStyle = '#060912';
    cCtx.lineWidth = 5.5;
    cCtx.stroke();

    drawKneeTop(hCtx);
    hCtx.strokeStyle = 'rgb(212,212,212)';
    hCtx.lineWidth = 6.0;
    hCtx.stroke();

    drawKneeTop(rCtx);
    rCtx.fillStyle = 'rgb(218,218,218)';
    rCtx.fill();

    // Sculpted calf gastrocnemius & Achilles seam shading
    paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.42, size * 0.22, size * 0.22, 194, 'rgba(255,180,170,0.06)');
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

// 512x512 Matte Carbon-Mesh Midnight-Navy Texture + Tactical Seam Normal Map (pelvis & thighs)
function createNavyWeaveTextures(isP1, anisotropy = 4) {
  const size = 512;
  const colC = makeCanvas(size, size);
  const hgtC = makeCanvas(size, size);
  const rghC = makeCanvas(size, size);
  const cCtx = colC.getContext('2d');
  const hCtx = hgtC.getContext('2d');
  const rCtx = rghC.getContext('2d');

  const bg = cCtx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0, isP1 ? '#0e1b38' : '#201146');
  bg.addColorStop(0.55, isP1 ? '#0a142c' : '#170c36');
  bg.addColorStop(1, isP1 ? '#070f22' : '#110829');
  cCtx.fillStyle = bg;
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(218,218,218)';
  rCtx.fillRect(0, 0, size, size);

  paintMuscleRelief(cCtx, hCtx, size * 0.50, size * 0.42, size * 0.21, size * 0.36, 194, 'rgba(65,105,195,0.14)');
  drawCarbonMicroWeave(cCtx, hCtx, rCtx, size, 9, 0.055, 11);

  // Darker matte carbon outer-thigh gusset panels + recessed tactical seams (breaks flat color-block look!)
  for (const px of [0.23, 0.77]) {
    cCtx.fillStyle = 'rgba(4, 7, 16, 0.36)';
    cCtx.fillRect(size * (px - 0.045), 0, size * 0.09, size);
    rCtx.fillStyle = 'rgb(232,232,232)';
    rCtx.fillRect(size * (px - 0.045), 0, size * 0.09, size);

    cCtx.strokeStyle = '#040710';
    cCtx.lineWidth = 4.2;
    cCtx.beginPath(); cCtx.moveTo(size * px, 0); cCtx.lineTo(size * px, size); cCtx.stroke();
    hCtx.strokeStyle = 'rgb(78,78,78)';
    hCtx.lineWidth = 4.8;
    hCtx.beginPath(); hCtx.moveTo(size * px, 0); hCtx.lineTo(size * px, size); hCtx.stroke();
  }

  // Subtle sculpted knee-pad panel outline at lower thigh
  cCtx.strokeStyle = 'rgba(4, 7, 15, 0.65)';
  cCtx.lineWidth = 3.2;
  cCtx.beginPath();
  cCtx.moveTo(size * 0.14, size * 0.86);
  cCtx.quadraticCurveTo(size * 0.50, size * 0.78, size * 0.86, size * 0.86);
  cCtx.stroke();

  const normC = heightCanvasToNormalCanvas(hgtC, 2.3);
  return {
    map: finalizeTex(colC, {srgb: true, repeatX: 1, repeatY: 1, anisotropy}),
    normalMap: finalizeTex(normC, {srgb: false, repeatX: 1, repeatY: 1, anisotropy}),
    roughnessMap: finalizeTex(rghC, {srgb: false, repeatX: 1, repeatY: 1, anisotropy})
  };
}

// Restrained thin grazing rim highlight + strict HDR clamp (< 0.88) on Three.js PBR materials!
// Prevents blown-out rim glow on the back and eliminates bloom bleed around the character silhouette.
function applyHeroPBRRim(mat, rimHex, rimStrength = 0.24) {
  const rimColor = new THREE.Color(rimHex);
  mat.customProgramCacheKey = () => 'hero-pbr-crisp-rim-v2';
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
        float heroRim = pow( 1.0 - heroNdotV, 4.25 );
        float heroTop = clamp( geometryNormal.y * 0.40 + 0.58, 0.08, 1.0 );
        vec3 heroRimTint = mix( uHeroRimColor, diffuseColor.rgb * 1.15 + uHeroRimColor * 0.35, 0.32 );
        outgoingLight += heroRimTint * heroRim * heroTop * uHeroRimStrength;
        outgoingLight = min( outgoingLight, vec3( 0.88 ) );
        #include <opaque_fragment>`
      );
  };
  return mat;
}

// Balanced non-plastic 3-tone PBR material set for one hero palette (P1 Crimson/Navy or P2 Cyan/Indigo)
function createHeroMaterialSet(isP1, anisotropy = 4) {
  const torsoTex = createUpperTorsoTextures(isP1, anisotropy);
  const sleeveTex = createRedWebTextures(isP1, 'sleeve', anisotropy);
  const redTex = createRedWebTextures(isP1, 'plain', anisotropy);
  const calfTex = createRedWebTextures(isP1, 'calf', anisotropy);
  const navyTex = createNavyWeaveTextures(isP1, anisotropy);
  const rimHex = isP1 ? '#f2ba7a' : '#7ad6f5';

  const torsoMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#8894c0',
    map: torsoTex.map,
    normalMap: torsoTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: torsoTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    specularIntensity: 0.06,
    envMapIntensity: 0.07,
    fog: false
  }), rimHex, 0.26);

  const redMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#b48a94',
    map: redTex.map,
    normalMap: redTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: redTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    specularIntensity: 0.08,
    envMapIntensity: 0.08,
    fog: false
  }), rimHex, 0.22);

  const sleeveMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#b48a94',
    map: sleeveTex.map,
    normalMap: sleeveTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: sleeveTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    specularIntensity: 0.08,
    envMapIntensity: 0.08,
    fog: false
  }), rimHex, 0.24);

  const calfMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#a88c9a',
    map: calfTex.map,
    normalMap: calfTex.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: calfTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    specularIntensity: 0.07,
    envMapIntensity: 0.07,
    fog: false
  }), rimHex, 0.22);

  const navyMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: '#5a82d2',
    map: navyTex.map,
    normalMap: navyTex.normalMap,
    normalScale: new THREE.Vector2(1.10, 1.10),
    roughnessMap: navyTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    specularIntensity: 0.05,
    envMapIntensity: 0.06,
    fog: false
  }), rimHex, 0.20);

  // Subtle satin sculpted 3D Back Spider Emblem (controlled gloss, never plastic glare!)
  const emblemMat = applyHeroPBRRim(new THREE.MeshPhysicalMaterial({
    color: isP1 ? '#960a13' : '#24bbe8',
    roughness: 0.44,
    metalness: 0.08,
    specularIntensity: 0.16,
    envMapIntensity: 0.12,
    fog: false
  }), rimHex, 0.22);

  // Matte-brushed tactical alloy wrist web-shooters (clamped below bloom threshold)
  const metalMat = applyHeroPBRRim(new THREE.MeshStandardMaterial({
    color: '#788494',
    roughness: 0.36,
    metalness: 0.78,
    envMapIntensity: 0.36,
    fog: false
  }), '#e8cfa6', 0.18);

  const trimMat = applyHeroPBRRim(new THREE.MeshStandardMaterial({
    color: '#121722',
    roughness: 0.56,
    metalness: 0.22,
    envMapIntensity: 0.14,
    fog: false
  }), rimHex, 0.14);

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

  // Enable castShadow strictly on primary body meshes (pelvis, torso, head, upper arms, thighs) for ~60fps
  const makeMesh = (geo, mat, castShadow = false) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = castShadow;
    return mesh;
  };

  const root = new THREE.Group();

  // 1. Sleek Athletic Pelvis + Flush Sculpted Waist Belt (no chunky rings or clasps)
  const pelvis = new THREE.Group();
  pelvis.position.set(0, -0.34, 0);
  pelvis.add(makeMesh(g.pelvisGeo, m.navyMat, true));
  pelvis.add(makeMesh(g.beltGeo, m.redMat, false));
  root.add(pelvis);

  // 2. Articulated Spine + Chest (pivots smoothly inside the sculpted waist belt!)
  const spine = new THREE.Group();
  spine.position.set(0, 0.16, 0); // World y = -0.18
  spine.add(makeMesh(g.upperTorsoGeo, m.torsoMat, true));
  spine.add(makeMesh(g.backSpiderGeo, m.emblemMat, false));

  const chest = new THREE.Group();
  chest.position.set(0, 0.78, 0); // World y = +0.60 (natural shoulder line)
  spine.add(chest);
  pelvis.add(spine);

  // 3. Slender Athletic Neck & Realistic 1:7.6 Head/Mask with 3D Eye Lenses
  const neck = new THREE.Group();
  neck.position.set(0, 0.21, 0); // World y = +0.81
  neck.add(makeMesh(g.neckGeo, m.redMat, false));

  const head = new THREE.Group();
  head.position.set(0, 0.18, 0); // World y = +0.99
  head.add(makeMesh(g.headGeo, m.redMat, true));

  for (const side of [-1, 1]) {
    const eyeGrp = new THREE.Group();
    eyeGrp.position.set(side * 0.060, 0.195, -0.175);
    eyeGrp.rotation.set(-0.08, side * -0.32, side * 0.25);
    const frame = makeMesh(g.eyeFrameGeo, m.trimMat, false);
    const lens = makeMesh(g.eyeLensGeo, m.lensMat, false);
    lens.position.z = -0.006;
    if (side < 0) {
      frame.scale.x = -1;
      lens.scale.x = -1;
    }
    eyeGrp.add(frame, lens);
    head.add(eyeGrp);
  }
  neck.add(head);
  chest.add(neck);

  // 4. Articulated Overlapping Capsule Arms with Spherical Shoulder & Elbow Joint Caps (narrower natural shoulders!)
  const fingerSpecs = [
    [-0.068, 0.056, 0.058, 0.048, -0.72, 0.24, 0.34, 0.016], // thumb
    [-0.048, 0.126, 0.082, 0.068, -0.26, 0.18, 0.30, 0.014], // index
    [-0.014, 0.136, 0.092, 0.074, -0.05, 0.26, 0.40, 0.015], // middle
    [ 0.020, 0.130, 0.084, 0.066,  0.15, 0.28, 0.40, 0.014], // ring
    [ 0.052, 0.116, 0.068, 0.054,  0.38, 0.22, 0.32, 0.012]  // pinky
  ];

  const makeArm = side => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.348, 0.015, -0.006); // Narrower, natural human shoulder socket!

    // Smooth anatomical spherical deltoid cap embedded into torso-arm junction (zero boxy pad!)
    const shoulderCap = makeMesh(g.jointCapGeo, m.redMat, false);
    shoulderCap.scale.set(0.122, 0.118, 0.118);
    shoulderCap.position.set(-side * 0.012, -0.005, 0.002);
    pivot.add(shoulderCap);

    const upperArm = makeMesh(g.upperArmGeo, m.sleeveMat, true);
    if (side < 0) upperArm.scale.x = -1;
    pivot.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, 0.675, 0);
    const elbowCap = makeMesh(g.jointCapGeo, m.redMat, false);
    elbowCap.scale.set(0.082, 0.082, 0.084);
    elbow.add(elbowCap);
    elbow.add(makeMesh(g.forearmGeo, m.redMat, false));

    // Low-profile brushed tactical alloy web-shooter wrist cuff
    const cuffCore = makeMesh(g.cuffCoreGeo, m.trimMat, false);
    cuffCore.position.set(0, 0.545, 0);
    const cuffR1 = makeMesh(g.cuffRingGeo, m.metalMat, false);
    cuffR1.position.set(0, 0.515, 0);
    const cuffR2 = makeMesh(g.cuffRingGeo, m.metalMat, false);
    cuffR2.scale.set(0.94, 0.88, 0.94);
    cuffR2.position.set(0, 0.562, 0);
    const nozzle = makeMesh(g.cuffNozzleGeo, m.metalMat, false);
    nozzle.position.set(0, 0.565, -0.058);
    elbow.add(cuffCore, cuffR1, cuffR2, nozzle);

    // Sculpted palm + 5 articulated 2-segment curved fingers
    const hand = new THREE.Group();
    hand.position.set(0, 0.635, 0);
    hand.scale.setScalar(1.12);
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

  // 5. Longer Athletic Overlapping Capsule Legs with Spherical Hip & Knee Joint Caps
  const makeLeg = side => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.132, -0.02, 0.008); // Relative to pelvis -> World y = -0.36

    const hipCap = makeMesh(g.jointCapGeo, m.navyMat, false);
    hipCap.scale.set(0.148, 0.148, 0.156);
    hipCap.position.set(0, 0.01, 0.008);
    hip.add(hipCap);
    hip.add(makeMesh(g.thighGeo, m.navyMat, true));

    const knee = new THREE.Group();
    knee.position.set(0, -0.92, 0.0);
    const kneeCap = makeMesh(g.jointCapGeo, m.navyMat, false);
    kneeCap.scale.set(0.095, 0.096, 0.102);
    knee.add(kneeCap);
    // Cohesive calf texture transitions seamlessly from navy upper knee into webbed crimson shin/boot!
    knee.add(makeMesh(g.calfGeo, m.calfMat, false));

    const ankle = new THREE.Group();
    ankle.position.set(0, -0.92, 0.0);
    const ankleCap = makeMesh(g.jointCapGeo, m.redMat, false);
    ankleCap.scale.set(0.064, 0.064, 0.072);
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

  root.scale.setScalar(1.68);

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

// Dynamic Airborne/Gliding & Swinging Pose Blending:
// Slight natural forward torso lean, bent athletic elbows (no stiff T-pose/straight sticks),
// flight-aligned wrists/hands, and dynamically staggered mid-air legs with staggered follow-through.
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

  // 2. Pelvis Counter-Tilt + Agile Spine Forward Curve/Twist + Chest Breathing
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

  const chestPitch = breath * 0.9 + wS * -0.08 + wJ * -0.06 - (leftRecoil + rightRecoil) * 0.10;
  const chestYaw = webBias * 0.12 * wS;
  dampRot(hm.chest.rotation, chestPitch, chestYaw, 0, 12.0, dt);

  // 3. Neck & Head Look-Ahead Stabilization
  const neckPitch = clamp(-rootPitch * 0.58 - 0.08, -0.36, 0.16);
  const headYaw = clamp(-webBias * 0.22 * wS + a.latVel * 0.24 + Math.sin(elapsed * 1.8 + hr.id) * 0.04 * wI, -0.36, 0.36);
  const headRoll = -rootRoll * 0.28;
  dampRot(hm.neck.rotation, neckPitch, headYaw * 0.45, headRoll * 0.4, 10.5, dt);
  dampRot(hm.head.rotation, neckPitch * 0.45 - 0.05, headYaw * 0.55, headRoll * 0.6, 11.5, dt);

  // 4. Natural Bent-Elbow Athletic Arms & Flight-Aligned Wrists (ZERO stiff T-pose / locked straight sticks!)
  const updateArm = (arm, side, wWeb, recoil, otherWeb) => {
    const singleCounter = otherWeb * (1 - wWeb);
    // Gliding/airborne free-arm angles: swept naturally back & bent at the elbow
    const freePitch =
      wI * 0.38 +
      wM * (0.58 + windFlutter) +
      wJ * (0.28 - 0.06 * side) +
      wD * (0.70 + diveMag * 0.14 + windFlutter) +
      singleCounter * 0.46;
    const freeYaw = side * (wI * 0.14 + wM * 0.16 + wJ * -0.14 + singleCounter * -0.18);
    const freeRoll = side * (
      wI * -2.62 +
      wM * -2.24 +
      wJ * -1.72 +
      wD * (-2.38 + windFlutter * 1.1) +
      singleCounter * -1.92
    );

    // Active swinging arm: reaches forward-upward along the diagonal web with natural bent-elbow tension
    const webPitch = -0.34 - recoil * 0.45 - vyNorm * 0.08;
    const webYaw = -side * (0.16 - recoil * 0.12);
    const webRoll = -side * (0.68 - recoil * 0.14);

    const pX = freePitch + (webPitch - freePitch) * wWeb;
    const pY = freeYaw + (webYaw - freeYaw) * wWeb;
    const pZ = freeRoll + (webRoll - freeRoll) * wWeb;

    // Distinct athletic elbow bend in BOTH gliding & swinging poses aligned along web pull vector
    const freeElbX = wI * 0.78 + wM * 0.62 + wJ * 0.68 + wD * (0.56 + windFlutter) + singleCounter * 0.72;
    const freeElbZ = side * (wI * 0.24 + wM * 0.28 + wJ * 0.22 + wD * 0.28 + singleCounter * 0.22);
    const webElbX = 0.34 + recoil * 0.34;
    const webElbZ = -side * 0.08;

    // Flight/swing aligned wrist & splayed hand angle
    const handX = (0.26 + windFlutter * 1.2) * (1 - wWeb) + (-0.28 - recoil * 0.30) * wWeb;
    const handY = -side * (0.22 * wWeb + 0.10 * (1 - wWeb));
    const handZ = side * (-0.12 * wWeb - a.latVel * 0.14 * (1 - wWeb));

    dampRot(arm.pivot.rotation, pX, pY, pZ, wWeb > 0.5 ? 16.0 : 11.0, dt);
    dampRot(arm.elbow.rotation, freeElbX + (webElbX - freeElbX) * wWeb, -side * 0.08 * wWeb, freeElbZ + (webElbZ - freeElbZ) * wWeb, 9.5, dt);
    dampRot(arm.hand.rotation, handX, handY, handZ, 8.5, dt);
  };

  updateArm(hm.leftArm, -1, a.wLeftWeb, leftRecoil, a.wRightWeb);
  updateArm(hm.rightArm, 1, a.wRightWeb, rightRecoil, a.wLeftWeb);

  // 5. Dynamically Staggered Athletic Legs + Pointed Boots (never hanging straight down symmetrically!)
  const legLag = clamp(-a.vySmooth * 0.013 - a.vyImpulse * 0.40, -0.26, 0.26);
  const latLag = clamp(-a.latVel * 0.14, -0.24, 0.24);
  const leftTuckBoost = clamp(0.16 - webBias * 0.18, -0.08, 0.26);
  const rightTuckBoost = clamp(-0.12 + webBias * 0.18, -0.24, 0.18);

  // Left Leg (higher tucked lead knee for agile Spider-Man silhouette)
  const lHipX =
    wI * 0.32 +
    wM * (0.28 + swingSway) +
    wJ * 0.66 +
    wD * (0.04 - diveMag * 0.08) +
    wS * (0.50 + leftTuckBoost + swingSway) +
    legLag * 0.42;
  const lHipY = wS * 0.16 + wJ * 0.12 + wM * 0.08;
  const lHipZ = wI * -0.10 + wM * -0.16 + wJ * -0.22 + wD * -0.14 + wS * -0.26 + latLag * 0.42;

  const lKneeX =
    wI * -0.64 +
    wM * (-1.12 - windFlutter) +
    wJ * -1.42 +
    wD * (-0.98 - diveMag * 0.16 + windFlutter) +
    wS * (-1.48 - leftTuckBoost * 0.42) +
    legLag * 0.50;
  const lKneeZ = wS * 0.22 + wJ * 0.14 + latLag * 0.22;
  const lAnkleX = wI * 0.22 + (wM + wJ + wD + wS) * (-0.34 + legLag * 0.35 + windFlutter);

  // Right Leg (staggered lower & swept back dynamically for clear depth separation!)
  const rHipX =
    wI * 0.18 +
    wM * (-0.14 - swingSway) +
    wJ * -0.14 +
    wD * (-0.28 - diveMag * 0.10) +
    wS * (0.02 + rightTuckBoost - swingSway) +
    legLag * 0.48;
  const rHipY = wS * -0.10 + wJ * -0.08;
  const rHipZ = wI * 0.10 + wM * 0.10 + wJ * 0.14 + wD * 0.12 + wS * 0.12 + latLag * 0.42;

  const rKneeX =
    wI * -0.46 +
    wM * (-0.88 + windFlutter) +
    wJ * -0.58 +
    wD * (-0.82 - diveMag * 0.16 - windFlutter) +
    wS * (-1.08 - rightTuckBoost * 0.38) +
    legLag * 0.60;
  const rKneeZ = wS * -0.14 + wJ * -0.08 + latLag * 0.22;
  const rAnkleX = wI * 0.18 + (wM + wJ + wD + wS) * (-0.40 + legLag * 0.38 - windFlutter);

  dampRot(hm.leftLeg.hip.rotation, lHipX, lHipY, lHipZ, 11.0, dt);
  dampRot(hm.leftLeg.knee.rotation, lKneeX, 0, lKneeZ, 9.0, dt);
  dampRot(hm.leftLeg.ankle.rotation, lAnkleX, 0, latLag * 0.18, 7.5, dt);

  dampRot(hm.rightLeg.hip.rotation, rHipX, rHipY, rHipZ, 11.0, dt);
  dampRot(hm.rightLeg.knee.rotation, rKneeX, 0, rKneeZ, 9.0, dt);
  dampRot(hm.rightLeg.ankle.rotation, rAnkleX, 0, latLag * 0.18, 7.5, dt);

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
