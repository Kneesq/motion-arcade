// Realistic Everyday Human SkinnedMesh Character Rig for Sky Swing (高空穿梭).
// 100% procedural (zero external .glb/.gltf models), preserving exact rig hierarchy, bone names & scale units:
//   - Natural 1:7.5 adult everyday human proportions (headHeight 0.456 / totalHeight 3.42 = 1/7.50,
//     relaxed natural shoulders shoulderX=0.285, balanced torso/thigh/shin ratios, natural forearm-to-upper-arm
//     0.833 ratio, and real-life scaled hands & low-top everyday sneakers).
//   - Single unified continuous THREE.SkinnedMesh bound in a neutral A/T-pose (BIND_ARM_ROLL = 1.22 rad)
//     to the 17-bone THREE.Skeleton with smooth Hermite weight blending across spine, shoulders, elbows,
//     wrists, hips, knees, and ankles — ZERO detached joint spheres, ZERO boxy robot segments, ZERO shoulder gaps.
//   - Tailored everyday casual clothing (crewneck short-sleeve shirt, straight-tapered trousers, crew socks,
//     low-top sneakers, sculpted hair & natural skin).
//   - Explicitly FLAT DAYTIME shading: bright overcast diffuse-only unlit MeshBasicMaterial with gentle
//     uniform overcast sky-bounce ambient (0.89..1.00), ZERO sun specular highlights, ZERO clearcoat,
//     ZERO rim lighting, ZERO castShadow/receiveShadow, and ZERO contact shadow darkening.
import * as THREE from './vendor/three/three.module.js';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

// Neutral high-A/T bind pose arm roll (rad from +Y) centered inside the [0.64 .. 2.42] animation arc
// so raising arms overhead (~33° delta) or lowering them never collapses or gaps the shoulder skin!
export const BIND_ARM_ROLL = 1.22;

// Exact 17-bone index table matching the preserved THREE.Skeleton hierarchy
export const HERO_BONE_INDEX = {
  pelvis: 0,
  spine: 1,
  chest: 2,
  neck: 3,
  head: 4,
  leftShoulder: 5,
  leftElbow: 6,
  leftHand: 7,
  rightShoulder: 8,
  rightElbow: 9,
  rightHand: 10,
  leftHip: 11,
  leftKnee: 12,
  leftAnkle: 13,
  rightHip: 14,
  rightKnee: 15,
  rightAnkle: 16
};

// Realistic Everyday Adult Human Proportions (preserving rootScale = 1.76 and totalHeight = 3.42 local units)
//   Head height: 0.456 (exact 1/7.50 of 3.42) | Relaxed shoulders: shoulderX = 0.285
//   Legs: thigh 0.84 + shin 0.78 + footHeight 0.115 = 1.735 (50.7% of total height)
//   Arms: upperArm 0.60 + forearm 0.50 (0.833 ratio) + hand 0.235 = 1.335
export const HERO_RIG_PROPORTIONS = {
  rootScale: 1.76,
  pelvisY: -0.34,
  spineY: 0.17,
  chestY: 0.71,
  neckY: 0.14,
  headY: 0.155,
  headHeight: 0.456,
  shoulderX: 0.285,
  upperArmLen: 0.60,
  forearmLen: 0.50,
  handLen: 0.235,
  hipX: 0.135,
  hipY: -0.04,
  thighLen: 0.84,
  calfLen: 0.78,
  bootHeight: 0.115,
  footLength: 0.41,
  totalHeight: 3.42
};

// UV band V-ranges on the 512x512 flat-daytime albedo atlas (flipY = false: Canvas y = v * 512)
// Each garment/skin transition splits UV cleanly on coincident vertices so ZERO band bleed occurs.
const UV_BANDS = {
  shirt:    {v0: 0.015, v1: 0.225},
  collar:   {v0: 0.235, v1: 0.265},
  trousers: {v0: 0.280, v1: 0.485},
  skin:     {v0: 0.500, v1: 0.690},
  face:     {v0: 0.500, v1: 0.690},
  hair:     {v0: 0.710, v1: 0.835},
  sock:     {v0: 0.850, v1: 0.878},
  shoe:     {v0: 0.892, v1: 0.942},
  sole:     {v0: 0.955, v1: 0.990}
};

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Normalize up to 4 bone weights strictly to sum = 1.0 (zero NaN, deterministic ordering)
function packSkinWeights(pairs) {
  const filtered = pairs.filter(p => p && p[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (filtered.length === 0) return {idx: [0, 0, 0, 0], w: [1, 0, 0, 0]};
  let sum = 0;
  for (const p of filtered) sum += p[1];
  const idx = [0, 0, 0, 0];
  const w = [0, 0, 0, 0];
  for (let i = 0; i < filtered.length; i++) {
    idx[i] = filtered[i][0];
    w[i] = filtered[i][1] / sum;
  }
  return {idx, w};
}

// Catmull-Rom interpolation for smooth organic cross-sections (never crosses band boundaries)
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

// Subdivide a monotonic list of loft sections while keeping exact crisp boundaries where `band` changes
function subdivideBandSections(controlSections, subdiv = 2) {
  if (subdiv <= 1 || controlSections.length < 2) {
    return controlSections.map((s, i) => ({...s, _seg: i}));
  }
  const keys = ['s', 'rx', 'rz', 'ox', 'oz', 'backGroove', 'frontBulge', 'noseBridge', 'browRidge'];
  const out = [];
  const n = controlSections.length;

  // Group contiguous indices sharing the same band so Catmull-Rom stays crisp at garment hems
  let start = 0;
  while (start < n) {
    let end = start;
    const band = controlSections[start].band;
    while (end + 1 < n && controlSections[end + 1].band === band) end++;
    const count = end - start + 1;
    const getVal = (idx, k) => controlSections[clamp(idx, start, end)][k] || 0;

    if (count === 1) {
      out.push({...controlSections[start]});
    } else {
      for (let i = start; i < end; i++) {
        const steps = i === end - 1 ? subdiv : subdiv - 1;
        for (let st = 0; st <= steps; st++) {
          if (i > start && st === 0) continue;
          const t = st / subdiv;
          const obj = {band, _t: t};
          for (const k of keys) {
            const v = catmullRom(getVal(i - 1, k), getVal(i, k), getVal(i + 1, k), getVal(i + 2, k), t);
            obj[k] = (k === 'rx' || k === 'rz') ? Math.max(0.004, v) : v;
          }
          // Linearly interpolate uShift / uvT if present
          const a = controlSections[i];
          const b = controlSections[i + 1];
          obj.bandV = (a.bandV ?? 0) + ((b.bandV ?? 1) - (a.bandV ?? 0)) * t;
          out.push(obj);
        }
      }
    }
    start = end + 1;
  }
  return out;
}

// Build a continuous, outward-facing, skinned loft BufferGeometry with crisp per-band UV splits.
// Convention: `s` MUST strictly increase so triangle winding (a, b, d, b, e, d) ALWAYS faces outward!
// `transformPoint(lx, ls, lz)` maps local loft coords into root bind-pose space.
// `weightFn(wx, wy, wz, ls, theta)` returns normalized {idx: [4], w: [4]} skin weights.
function createSkinnedLoft(controlSections, {
  radialSegs = 24,
  subdiv = 2,
  transformPoint = (x, s, z) => [x, s, z],
  weightFn
}) {
  const rawSections = subdivideBandSections(controlSections, subdiv);
  const cols = radialSegs + 1;

  // Build ring groups separated ONLY in UV when `band` changes; positions stay 100% coincident (watertight!)
  const ringRows = [];
  for (let i = 0; i < rawSections.length; i++) {
    const sec = rawSections[i];
    if (i > 0 && sec.band !== rawSections[i - 1].band) {
      // Duplicate the boundary ring in the previous band to close the previous band cleanly on the seam
      ringRows.push({...sec, band: rawSections[i - 1].band, bandV: 1.0, _seamEnd: true});
      ringRows.push({...sec, bandV: 0.0, _seamStart: true});
    } else {
      ringRows.push(sec);
    }
  }

  const positions = [];
  const uvs = [];
  const skinIndices = [];
  const skinWeights = [];
  const indices = [];

  for (let r = 0; r < ringRows.length; r++) {
    const sec = ringRows[r];
    const uvBand = UV_BANDS[sec.band] || UV_BANDS.skin;
    const vCoord = uvBand.v0 + (uvBand.v1 - uvBand.v0) * clamp(sec.bandV ?? 0.5, 0, 1);
    const ox = sec.ox || 0;
    const oz = sec.oz || 0;
    const groove = sec.backGroove || 0;
    const frontBulge = sec.frontBulge || 0;
    const noseBridge = sec.noseBridge || 0;
    const browRidge = sec.browRidge || 0;

    for (let c = 0; c < cols; c++) {
      const u = c / radialSegs;
      // theta = 0 -> +Z (BACK), theta = ±PI -> -Z (FRONT)
      const theta = (u - 0.5) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      const backMask = Math.max(0, cosT);
      const frontMask = Math.max(0, -cosT);

      const spineDip = groove * Math.exp(-Math.pow(sinT * 5.0, 2)) * backMask;
      const nosePop = noseBridge * Math.exp(-Math.pow(sinT * 9.0, 2)) * Math.pow(frontMask, 3);
      const browPop = browRidge * Math.exp(-Math.pow(sinT * 2.6, 2)) * Math.pow(frontMask, 2);

      const lx = ox + sinT * sec.rx;
      const zMod = -spineDip + frontBulge * Math.pow(frontMask, 2) + nosePop + browPop;
      const lz = oz + cosT * sec.rz + (cosT >= 0 ? zMod : -zMod);

      const [wx, wy, wz] = transformPoint(lx, sec.s, lz);
      positions.push(wx, wy, wz);
      uvs.push(u, vCoord);

      const sw = weightFn(wx, wy, wz, sec.s, theta);
      skinIndices.push(sw.idx[0], sw.idx[1], sw.idx[2], sw.idx[3]);
      skinWeights.push(sw.w[0], sw.w[1], sw.w[2], sw.w[3]);
    }
  }

  for (let r = 0; r < ringRows.length - 1; r++) {
    // Skip zero-area bridge quad between seamEnd and seamStart rings (their vertices are coincident!)
    if (ringRows[r]._seamEnd && ringRows[r + 1]._seamStart) continue;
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
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Build a skinned primitive sub-geometry (for sculpted hair volume, subtle ears, and slender real-life fingers)
function attachSkinAttributes(geo, band, boneIdx, secondaryIdx = 0, secondaryW = 0) {
  const count = geo.attributes.position.count;
  const uvBand = UV_BANDS[band] || UV_BANDS.skin;
  const uv = geo.attributes.uv;
  if (uv) {
    for (let i = 0; i < count; i++) {
      const vNorm = clamp(uv.getY(i), 0, 1);
      uv.setY(i, uvBand.v0 + (uvBand.v1 - uvBand.v0) * vNorm);
    }
    uv.needsUpdate = true;
  } else {
    const newUv = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      newUv[i * 2] = 0.5;
      newUv[i * 2 + 1] = (uvBand.v0 + uvBand.v1) * 0.5;
    }
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(newUv, 2));
  }

  const w1 = clamp(secondaryW, 0, 0.99);
  const w0 = 1 - w1;
  const sIdx = new Uint16Array(count * 4);
  const sWgt = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    sIdx[i * 4] = boneIdx;
    sIdx[i * 4 + 1] = secondaryIdx;
    sWgt[i * 4] = w0;
    sWgt[i * 4 + 1] = w1;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sWgt, 4));
  if (!geo.attributes.normal) geo.computeVertexNormals();
  return geo;
}

// Merge multiple skinned BufferGeometries into ONE draw-call SkinnedMesh geometry (disposes sources!)
function mergeSkinnedGeometries(geos) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const sIdx = new Uint16Array(totalVerts * 4);
  const sWgt = new Float32Array(totalVerts * 4);
  const idx = totalVerts > 65535 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const p = g.attributes.position.array;
    const n = g.attributes.normal ? g.attributes.normal.array : null;
    const t = g.attributes.uv ? g.attributes.uv.array : null;
    const si = g.attributes.skinIndex.array;
    const sw = g.attributes.skinWeight.array;
    const vCount = g.attributes.position.count;

    pos.set(p, vOff * 3);
    if (n) norm.set(n, vOff * 3);
    if (t) uv.set(t, vOff * 2);
    sIdx.set(si, vOff * 4);
    sWgt.set(sw, vOff * 4);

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
  merged.setAttribute('skinIndex', new THREE.BufferAttribute(sIdx, 4));
  merged.setAttribute('skinWeight', new THREE.BufferAttribute(sWgt, 4));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  return merged;
}

// Merge simple non-skinned geometries (for braided tether/rope cord)
function mergeSimpleGeometries(geos) {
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

// Lightweight double-strand tether cord geometry (1 draw call per active swing rope)
function createBraidedWebGeometry() {
  const buildStrand = (rTop, rBot, phase, ampX, ampZ, twistFreq, radialSegs = 6, heightSegs = 20) => {
    const geo = new THREE.CylinderGeometry(rTop, rBot, 1, radialSegs, heightSegs, true);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const env = Math.sin((y + 0.5) * Math.PI);
      const wx = (Math.sin(y * twistFreq + phase) * ampX + Math.sin(y * 70.0 + phase) * 0.007) * env;
      const wz = (Math.cos(y * twistFreq * 0.85 + phase) * ampZ + Math.cos(y * 58.0) * 0.006) * env;
      const braid = 1.0 + 0.20 * Math.sin(y * 62.0 + phase) * env;
      pos.setX(i, pos.getX(i) * braid + wx);
      pos.setZ(i, pos.getZ(i) * braid + wz);
    }
    geo.computeVertexNormals();
    return geo;
  };
  return mergeSimpleGeometries([
    buildStrand(0.060, 0.028, 0.0, 0.020, 0.016, 32.0, 7, 20),
    buildStrand(0.024, 0.013, 2.1, 0.046, 0.040, 50.0, 5, 20)
  ]);
}

// Build ONE continuous, smoothly vertex-weighted everyday adult human BufferGeometry in neutral A/T bind pose!
// Preserves exact HERO_RIG_PROPORTIONS and bone hierarchy with ZERO detached joint spheres or boxy segments.
export function createHeroGeometrySet() {
  const P = HERO_RIG_PROPORTIONS;
  const B = HERO_BONE_INDEX;

  // Bind-pose vertical landmarks in root local space
  const yPelvis = P.pelvisY;                  // -0.34
  const ySpine  = yPelvis + P.spineY;         // -0.17
  const yChest  = ySpine + P.chestY;          // +0.54 (shoulder acromion line)
  const yNeck   = yChest + P.neckY;           // +0.68
  const yHead   = yNeck + P.headY;            // +0.835
  const yHip    = yPelvis + P.hipY;           // -0.38
  const yKnee   = yHip - P.thighLen;          // -1.22
  const yAnkle  = yKnee - P.calfLen;          // -2.00
  const ySole   = yAnkle - P.bootHeight;      // -2.115

  const parts = [];

  // =========================================================================
  // 1. CONTINUOUS PELVIS -> TORSO -> COLLAR -> NECK -> HEAD MANIFOLD
  //    (Tailored everyday trousers -> crewneck shirt -> smooth neck/head skin)
  // =========================================================================
  const torsoHeadGeo = createSkinnedLoft([
    // Lower pelvis / tailored trousers
    {s: yPelvis - 0.14, rx: 0.088, rz: 0.088, oz:  0.004, band: 'trousers', bandV: 0.00},
    {s: yPelvis - 0.07, rx: 0.222, rz: 0.146, oz:  0.012, band: 'trousers', bandV: 0.22},
    {s: yPelvis + 0.01, rx: 0.252, rz: 0.160, oz:  0.014, band: 'trousers', bandV: 0.50},
    {s: yPelvis + 0.10, rx: 0.244, rz: 0.154, oz:  0.008, band: 'trousers', bandV: 0.80},
    {s: ySpine  - 0.01, rx: 0.232, rz: 0.146, oz:  0.004, band: 'trousers', bandV: 1.00},

    // Tailored everyday crewneck shirt (relaxed natural shoulders, balanced adult waist & chest)
    {s: ySpine  + 0.00, rx: 0.242, rz: 0.153, oz:  0.002, band: 'shirt', bandV: 1.00},
    {s: ySpine  + 0.11, rx: 0.235, rz: 0.148, oz: -0.001, backGroove: 0.008, band: 'shirt', bandV: 0.84},
    {s: ySpine  + 0.29, rx: 0.252, rz: 0.158, oz: -0.004, backGroove: 0.010, band: 'shirt', bandV: 0.60},
    {s: ySpine  + 0.49, rx: 0.274, rz: 0.166, oz: -0.005, backGroove: 0.010, frontBulge: 0.012, band: 'shirt', bandV: 0.34},
    {s: yChest  - 0.05, rx: 0.284, rz: 0.164, oz: -0.002, backGroove: 0.008, frontBulge: 0.014, band: 'shirt', bandV: 0.18},
    {s: yChest  + 0.02, rx: 0.264, rz: 0.148, oz:  0.001, band: 'shirt', bandV: 0.08},
    {s: yChest  + 0.08, rx: 0.172, rz: 0.120, oz:  0.003, band: 'shirt', bandV: 0.00},

    // Ribbed everyday crewneck collar ring
    {s: yNeck   - 0.032, rx: 0.114, rz: 0.106, oz: 0.003, band: 'collar', bandV: 1.00},
    {s: yNeck   - 0.008, rx: 0.102, rz: 0.098, oz: 0.002, band: 'collar', bandV: 0.00},

    // Smooth continuous natural neck & realistic 1:7.5 adult head (headHeight = 0.456)
    {s: yNeck   + 0.002, rx: 0.092, rz: 0.094, oz:  0.002, band: 'skin', bandV: 0.96},
    {s: yNeck   + 0.075, rx: 0.084, rz: 0.088, oz:  0.000, band: 'skin', bandV: 0.88},
    {s: yHead   - 0.014, rx: 0.088, rz: 0.096, oz: -0.005, band: 'skin', bandV: 0.80}, // chin / jaw base
    {s: yHead   + 0.042, rx: 0.122, rz: 0.140, oz: -0.011, band: 'face', bandV: 0.68}, // jawline
    {s: yHead   + 0.125, rx: 0.145, rz: 0.166, oz: -0.006, noseBridge: 0.016, band: 'face', bandV: 0.50}, // cheeks & nose
    {s: yHead   + 0.215, rx: 0.150, rz: 0.176, oz:  0.002, browRidge: 0.010,  band: 'face', bandV: 0.30}, // eyes & brow
    {s: yHead   + 0.295, rx: 0.140, rz: 0.164, oz:  0.006, band: 'face', bandV: 0.14}, // forehead
    {s: yHead   + 0.362, rx: 0.114, rz: 0.132, oz:  0.005, band: 'hair', bandV: 0.45}, // upper cranium
    {s: yHead   + 0.415, rx: 0.068, rz: 0.078, oz:  0.003, band: 'hair', bandV: 0.20}, // rounded crown dome
    {s: yHead   + 0.442, rx: 0.006, rz: 0.006, oz:  0.002, band: 'hair', bandV: 0.05}
  ], {
    radialSegs: 28,
    subdiv: 2,
    weightFn(wx, wy, _wz) {
      // Smooth continuous vertical weight transitions along pelvis -> spine -> chest -> neck -> head
      // plus gentle lateral shoulder & hip sharing so raising arms or tucking legs NEVER creates gaps!
      if (wy >= yHead - 0.02) {
        const wHead = smoothstep(yHead - 0.02, yHead + 0.07, wy);
        return packSkinWeights([[B.head, wHead], [B.neck, 1 - wHead]]);
      }
      if (wy >= yNeck - 0.05) {
        const wNeck = smoothstep(yNeck - 0.05, yNeck + 0.06, wy);
        return packSkinWeights([[B.neck, wNeck], [B.chest, 1 - wNeck]]);
      }
      if (wy >= ySpine + 0.28) {
        const wChest = smoothstep(ySpine + 0.28, yChest - 0.06, wy);
        const wSpine = 1 - wChest;
        // Blend outer upper-shoulder shirt fabric (~22%) with left/right shoulder bone so shirt lifts naturally with arms!
        const shVertMask = smoothstep(yChest - 0.16, yChest - 0.02, wy) * (1 - smoothstep(yChest + 0.03, yChest + 0.11, wy));
        const shLatMask = smoothstep(0.17, 0.275, Math.abs(wx));
        const shShare = 0.22 * shVertMask * shLatMask;
        const shBone = wx < 0 ? B.leftShoulder : B.rightShoulder;
        return packSkinWeights([
          [B.chest, wChest * (1 - shShare)],
          [B.spine, wSpine * (1 - shShare)],
          [shBone, shShare]
        ]);
      }
      if (wy >= yPelvis + 0.04) {
        const wSpine = smoothstep(yPelvis + 0.04, ySpine + 0.16, wy);
        return packSkinWeights([[B.spine, wSpine], [B.pelvis, 1 - wSpine]]);
      }
      // Lower pelvis trousers share smooth lateral weight with left/right hip bones
      const hipMask = (1 - smoothstep(yPelvis - 0.02, yPelvis + 0.05, wy)) * smoothstep(0.05, 0.18, Math.abs(wx));
      const hipShare = 0.32 * hipMask;
      const hipBone = wx < 0 ? B.leftHip : B.rightHip;
      return packSkinWeights([[B.pelvis, 1 - hipShare], [hipBone, hipShare]]);
    }
  });
  parts.push(torsoHeadGeo);

  // =========================================================================
  // 2. SCULPTED EVERYDAY SHORT HAIR CAP & SUBTLE NATURAL EARS (100% head bone)
  // =========================================================================
  const hairCap = createSkinnedLoft([
    {s: yHead + 0.105, rx: 0.130, rz: 0.146, oz: 0.036, band: 'hair', bandV: 1.00}, // tapered nape hairline
    {s: yHead + 0.180, rx: 0.152, rz: 0.174, oz: 0.018, band: 'hair', bandV: 0.78}, // lower back & sides
    {s: yHead + 0.265, rx: 0.155, rz: 0.180, oz: 0.010, band: 'hair', bandV: 0.55}, // temples & occiput
    {s: yHead + 0.340, rx: 0.140, rz: 0.162, oz: 0.007, band: 'hair', bandV: 0.34}, // smooth rounded parietal curve
    {s: yHead + 0.402, rx: 0.102, rz: 0.118, oz: 0.004, band: 'hair', bandV: 0.16}, // organic crown taper
    {s: yHead + 0.440, rx: 0.054, rz: 0.064, oz: 0.003, band: 'hair', bandV: 0.06}, // rounded top dome
    {s: yHead + 0.456, rx: 0.008, rz: 0.008, oz: 0.002, band: 'hair', bandV: 0.01}  // smooth crown apex
  ], {
    radialSegs: 24,
    subdiv: 2,
    transformPoint(lx, ls, lz) {
      // Gently recess front lower hairline above forehead so face stays clean and open
      if (lz < -0.04 && ls < yHead + 0.31) {
        const pull = smoothstep(-0.04, -0.16, lz) * smoothstep(yHead + 0.31, yHead + 0.11, ls);
        return [lx * (1 - 0.18 * pull), ls + 0.075 * pull, lz + 0.045 * pull];
      }
      return [lx, ls, lz];
    },
    weightFn: () => packSkinWeights([[B.head, 1.0]])
  });
  parts.push(hairCap);

  for (const side of [-1, 1]) {
    const ear = new THREE.SphereGeometry(0.032, 10, 8);
    ear.scale(0.46, 1.18, 0.76);
    ear.translate(side * 0.148, yHead + 0.175, 0.006);
    parts.push(attachSkinAttributes(ear, 'skin', B.head));
  }

  // =========================================================================
  // 3. CONTINUOUS ARMS (SHOULDER -> SLEEVE -> SKIN -> ELBOW -> FOREARM -> WRIST -> PALM -> FINGERS)
  //    Built in neutral A/T bind pose (rz = -side * BIND_ARM_ROLL) so ZERO shoulder gaps occur!
  // =========================================================================
  // Real-life scaled slender adult fingers (handLen = 0.235: palm ends at 1.215, middle tip at 1.330)
  const fingerSpecs = [
    [-0.048, 0.044, 0.042, 0.034, -0.66, -0.20, -0.24, 0.0110], // thumb
    [-0.034, 0.106, 0.058, 0.046, -0.16, -0.16, -0.24, 0.0095], // index
    [-0.010, 0.114, 0.064, 0.051, -0.02, -0.20, -0.28, 0.0100], // middle
    [ 0.014, 0.109, 0.058, 0.046,  0.10, -0.22, -0.28, 0.0094], // ring
    [ 0.036, 0.098, 0.047, 0.037,  0.24, -0.18, -0.24, 0.0082]  // pinky
  ];

  for (const side of [-1, 1]) {
    const shBone = side < 0 ? B.leftShoulder : B.rightShoulder;
    const elbBone = side < 0 ? B.leftElbow : B.rightElbow;
    const hndBone = side < 0 ? B.leftHand : B.rightHand;

    // Bind-pose transform of this shoulder bone in root local space
    const rz = -side * BIND_ARM_ROLL;
    const cosZ = Math.cos(rz);
    const sinZ = Math.sin(rz);
    const sx = side * P.shoulderX;
    const sy = yChest;
    const sz = -0.004;

    const armToRoot = (lx, ls, lz) => [
      sx + lx * cosZ - ls * sinZ,
      sy + lx * sinZ + ls * cosZ,
      sz + lz
    ];

    const armGeo = createSkinnedLoft([
      // Seamless shoulder root embedded inside torso shirt (100% chest -> smooth deltoid blend!)
      {s: -0.115, rx: 0.078, rz: 0.112, ox: -side * 0.010, band: 'shirt', bandV: 0.18},
      {s: -0.055, rx: 0.102, rz: 0.122, ox: -side * 0.006, band: 'shirt', bandV: 0.28},
      {s:  0.000, rx: 0.098, rz: 0.112, band: 'shirt', bandV: 0.42},  // relaxed natural deltoid
      {s:  0.075, rx: 0.088, rz: 0.096, band: 'shirt', bandV: 0.62},  // tailored short sleeve
      {s:  0.155, rx: 0.083, rz: 0.088, band: 'shirt', bandV: 0.84},
      {s:  0.220, rx: 0.081, rz: 0.085, band: 'shirt', bandV: 1.00},  // crisp cotton sleeve hem

      // Smooth continuous skin across lower upper arm -> elbow -> forearm -> wrist -> palm!
      {s:  0.226, rx: 0.070, rz: 0.073, band: 'skin', bandV: 0.10},
      {s:  0.340, rx: 0.068, rz: 0.071, band: 'skin', bandV: 0.24},   // natural bicep/tricep
      {s:  0.470, rx: 0.063, rz: 0.065, band: 'skin', bandV: 0.36},   // above elbow
      {s:  0.540, rx: 0.060, rz: 0.062, band: 'skin', bandV: 0.43},   // dense elbow ring
      {s:  0.600, rx: 0.059, rz: 0.061, band: 'skin', bandV: 0.50},   // exact elbow center (upperArmLen=0.60)
      {s:  0.660, rx: 0.061, rz: 0.062, band: 'skin', bandV: 0.57},   // dense elbow ring
      {s:  0.740, rx: 0.062, rz: 0.061, oz: 0.003, band: 'skin', bandV: 0.65}, // upper forearm swell
      {s:  0.900, rx: 0.050, rz: 0.046, band: 'skin', bandV: 0.78},   // natural tapered forearm
      {s:  1.035, rx: 0.041, rz: 0.036, band: 'skin', bandV: 0.87},   // wrist transition
      {s:  1.100, rx: 0.040, rz: 0.032, band: 'skin', bandV: 0.91},   // exact wrist center (upperArm+forearm=1.10)
      {s:  1.145, rx: 0.049, rz: 0.027, band: 'skin', bandV: 0.94},   // heel of palm
      {s:  1.188, rx: 0.053, rz: 0.023, band: 'skin', bandV: 0.97},   // slender realistic palm
      {s:  1.215, rx: 0.049, rz: 0.019, band: 'skin', bandV: 0.99},   // knuckle line
      {s:  1.228, rx: 0.024, rz: 0.010, band: 'skin', bandV: 1.00}    // closed smooth palm tip
    ], {
      radialSegs: 20,
      subdiv: 2,
      transformPoint: armToRoot,
      weightFn(_wx, _wy, _wz, ls) {
        if (ls <= 0.16) {
          // Smooth shoulder blend from 100% chest (inside torso) -> 100% shoulder (mid-sleeve)
          const wSh = smoothstep(-0.085, 0.155, ls);
          return packSkinWeights([[shBone, wSh], [B.chest, 1 - wSh]]);
        }
        if (ls <= 0.46) {
          return packSkinWeights([[shBone, 1.0]]);
        }
        if (ls <= 0.74) {
          // Generous smooth elbow skinning zone (zero detached sphere, zero crease pinch!)
          const wElb = smoothstep(0.46, 0.74, ls);
          return packSkinWeights([[elbBone, wElb], [shBone, 1 - wElb]]);
        }
        if (ls <= 1.03) {
          return packSkinWeights([[elbBone, 1.0]]);
        }
        if (ls <= 1.15) {
          const wHnd = smoothstep(1.03, 1.15, ls);
          return packSkinWeights([[hndBone, wHnd], [elbBone, 1 - wHnd]]);
        }
        return packSkinWeights([[hndBone, 1.0]]);
      }
    });
    parts.push(armGeo);

    // 5 real-life proportioned, gently curled tapered fingers merged directly into the SkinnedMesh (100% hand bone!)
    const armBindMat = new THREE.Matrix4().compose(
      new THREE.Vector3(sx, sy, sz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rz)),
      new THREE.Vector3(1, 1, 1)
    );
    const handLocalY = P.upperArmLen + P.forearmLen; // 1.10

    for (const [fx, fy, l1, l2, fRz, c1, c2, rad] of fingerSpecs) {
      const baseMat = new THREE.Matrix4().compose(
        new THREE.Vector3(fx * side, handLocalY + fy, 0),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(c1, 0, fRz * side)),
        new THREE.Vector3(1, 1, 1)
      );
      const seg1 = new THREE.CylinderGeometry(rad * 0.84, rad, l1, 8, 1);
      seg1.translate(0, l1 * 0.5, 0);
      seg1.applyMatrix4(baseMat).applyMatrix4(armBindMat);
      parts.push(attachSkinAttributes(seg1, 'skin', hndBone));

      const tipMat = new THREE.Matrix4().compose(
        new THREE.Vector3(0, l1, 0),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(c2, 0, 0)),
        new THREE.Vector3(1, 1, 1)
      );
      const seg2 = new THREE.CylinderGeometry(rad * 0.48, rad * 0.84, l2, 8, 1);
      seg2.translate(0, l2 * 0.48, 0);
      seg2.applyMatrix4(tipMat).applyMatrix4(baseMat).applyMatrix4(armBindMat);
      parts.push(attachSkinAttributes(seg2, 'skin', hndBone));
    }
  }

  // =========================================================================
  // 4. CONTINUOUS LEGS (SNEAKER SOLE -> SNEAKER -> SOCK/ANKLE -> TROUSER SHIN -> KNEE -> THIGH -> HIP)
  //    Strictly increasing `s` (bottom-to-top) -> guaranteed outward normals & zero detached joint spheres!
  // =========================================================================
  for (const side of [-1, 1]) {
    const hipBone = side < 0 ? B.leftHip : B.rightHip;
    const kneeBone = side < 0 ? B.leftKnee : B.rightKnee;
    const ankleBone = side < 0 ? B.leftAnkle : B.rightAnkle;
    const hx = side * P.hipX;
    const hz = 0.004;

    const legGeo = createSkinnedLoft([
      // Flat everyday rubber outsole & clean off-white midsole (real-life foot length ~0.41)
      {s: ySole,          rx: 0.056, rz: 0.172, oz: -0.072, band: 'sole', bandV: 1.00},
      {s: ySole + 0.022,  rx: 0.076, rz: 0.204, oz: -0.078, band: 'sole', bandV: 0.25},
      {s: ySole + 0.036,  rx: 0.076, rz: 0.205, oz: -0.078, band: 'sole', bandV: 0.00},

      // Clean low-top everyday sneaker upper (natural toe-box, smooth instep & heel counter)
      {s: ySole + 0.042,  rx: 0.075, rz: 0.202, oz: -0.076, band: 'shoe', bandV: 1.00},
      {s: ySole + 0.076,  rx: 0.072, rz: 0.184, oz: -0.066, band: 'shoe', bandV: 0.65},
      {s: yAnkle + 0.005, rx: 0.065, rz: 0.146, oz: -0.042, band: 'shoe', bandV: 0.30},
      {s: yAnkle + 0.040, rx: 0.056, rz: 0.092, oz: -0.016, band: 'shoe', bandV: 0.00},

      // Clean crew sock / ankle reveal (smooth knee -> ankle skinning transition!)
      {s: yAnkle + 0.048, rx: 0.050, rz: 0.060, oz: -0.002, band: 'sock', bandV: 1.00},
      {s: yAnkle + 0.092, rx: 0.052, rz: 0.062, oz:  0.000, band: 'sock', bandV: 0.00},

      // Tailored straight-tapered everyday trousers from ankle cuff -> shin -> smooth knee -> thigh -> hip!
      {s: yAnkle + 0.098, rx: 0.066, rz: 0.074, oz:  0.000, band: 'trousers', bandV: 1.00}, // crisp trouser cuff
      {s: yAnkle + 0.260, rx: 0.076, rz: 0.084, oz:  0.004, band: 'trousers', bandV: 0.86}, // lower shin
      {s: yKnee  - 0.260, rx: 0.092, rz: 0.100, oz:  0.010, band: 'trousers', bandV: 0.66}, // natural calf drape
      {s: yKnee  - 0.110, rx: 0.088, rz: 0.095, oz:  0.004, band: 'trousers', bandV: 0.56}, // below knee
      {s: yKnee  - 0.055, rx: 0.087, rz: 0.094, oz:  0.002, band: 'trousers', bandV: 0.52}, // dense knee ring
      {s: yKnee,          rx: 0.088, rz: 0.095, oz:  0.000, band: 'trousers', bandV: 0.48}, // exact knee center
      {s: yKnee  + 0.055, rx: 0.092, rz: 0.099, oz:  0.001, band: 'trousers', bandV: 0.44}, // dense knee ring
      {s: yKnee  + 0.130, rx: 0.100, rz: 0.108, oz:  0.002, band: 'trousers', bandV: 0.39}, // above knee
      {s: yHip   - 0.440, rx: 0.119, rz: 0.130, oz:  0.004, band: 'trousers', bandV: 0.24}, // mid thigh
      {s: yHip   - 0.180, rx: 0.130, rz: 0.142, oz:  0.008, band: 'trousers', bandV: 0.12}, // upper thigh
      {s: yHip   - 0.030, rx: 0.126, rz: 0.138, oz:  0.010, band: 'trousers', bandV: 0.05}, // hip blend
      {s: yHip   + 0.095, rx: 0.098, rz: 0.112, oz:  0.008, band: 'trousers', bandV: 0.00}  // seamless pelvis root
    ], {
      radialSegs: 20,
      subdiv: 2,
      transformPoint: (lx, ls, lz) => [hx + lx, ls, hz + lz],
      weightFn(_wx, wy) {
        if (wy >= yHip - 0.16) {
          // Smooth pelvis -> hip trouser blend across hip joint
          const wPelvis = smoothstep(yHip - 0.16, yHip + 0.08, wy);
          return packSkinWeights([[B.pelvis, wPelvis], [hipBone, 1 - wPelvis]]);
        }
        if (wy >= yKnee + 0.14) {
          return packSkinWeights([[hipBone, 1.0]]);
        }
        if (wy >= yKnee - 0.14) {
          // Smooth knee joint weight ramp (zero detached sphere, clean bend up to 95°!)
          const wHip = smoothstep(yKnee - 0.14, yKnee + 0.14, wy);
          return packSkinWeights([[hipBone, wHip], [kneeBone, 1 - wHip]]);
        }
        if (wy >= yAnkle + 0.075) {
          return packSkinWeights([[kneeBone, 1.0]]);
        }
        if (wy >= yAnkle - 0.035) {
          const wKnee = smoothstep(yAnkle - 0.035, yAnkle + 0.075, wy);
          return packSkinWeights([[kneeBone, wKnee], [ankleBone, 1 - wKnee]]);
        }
        return packSkinWeights([[ankleBone, 1.0]]);
      }
    });
    parts.push(legGeo);
  }

  const bodyGeo = mergeSkinnedGeometries(parts);
  const ropeGeo = createBraidedWebGeometry();

  return {bodyGeo, ropeGeo};
}

// Clean Flat-Daytime Diffuse Albedo Atlas (512x512, flipY = false, ZERO baked harsh shadows or AO!)
// Subtle woven cotton & denim micro-grain so everyday clothing reads crisp and natural under overcast daylight.
function createEverydayAlbedoTexture(isP1, anisotropy = 4) {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');

  // Clean everyday adult wardrobe palettes (bright, balanced, well-lit reference tones)
  const pal = isP1 ? {
    shirt: '#5c85ab',
    shirtAlt: '#557da2',
    collar: '#4c7296',
    shirtSeam: 'rgba(42, 66, 90, 0.28)',
    trousers: '#4b5563',
    trousersAlt: '#454f5d',
    trouserSeam: 'rgba(32, 38, 46, 0.30)',
    skin: '#e6b898',
    skinWarm: '#dfa986',
    hair: '#3d2c23',
    hairStrand: '#4c382d',
    sock: '#e9e8e3',
    shoe: '#eceae4',
    shoeTrim: '#d6d4cc',
    soleMid: '#f2f1ec',
    soleOut: '#9c9b95'
  } : {
    shirt: '#c76e55',
    shirtAlt: '#bd654d',
    collar: '#ae5a43',
    shirtSeam: 'rgba(98, 44, 30, 0.28)',
    trousers: '#3e4d63',
    trousersAlt: '#38465b',
    trouserSeam: 'rgba(26, 34, 48, 0.30)',
    skin: '#dfae8b',
    skinWarm: '#d6a07b',
    hair: '#2d221c',
    hairStrand: '#3c2e26',
    sock: '#eae8e2',
    shoe: '#ece9e2',
    shoeTrim: '#d5d1c8',
    soleMid: '#f2f1ec',
    soleOut: '#979690'
  };

  const fillBand = (v0, v1, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, Math.floor(v0 * size), size, Math.ceil((v1 - v0) * size) + 2);
  };

  // Fill entire canvas with clean base skin fallback first
  ctx.fillStyle = pal.skin;
  ctx.fillRect(0, 0, size, size);

  // 1. Everyday Cotton Crewneck Shirt Band (v: 0.00 .. 0.23)
  fillBand(0.00, 0.232, pal.shirt);
  ctx.strokeStyle = pal.shirtAlt;
  ctx.lineWidth = 1;
  for (let y = 2; y < size * 0.23; y += 4) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
  }
  // Subtle tailored vertical side seams & clean hem stitch
  ctx.strokeStyle = pal.shirtSeam;
  ctx.lineWidth = 2;
  for (const ux of [0.25, 0.75]) {
    ctx.beginPath(); ctx.moveTo(ux * size, 0); ctx.lineTo(ux * size, size * 0.23); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(0, size * 0.218); ctx.lineTo(size, size * 0.218); ctx.stroke();

  // 2. Ribbed Crewneck Collar Band (v: 0.232 .. 0.274)
  fillBand(0.232, 0.274, pal.collar);
  ctx.strokeStyle = pal.shirtSeam;
  ctx.lineWidth = 1.5;
  for (let x = 0; x < size; x += 6) {
    ctx.beginPath(); ctx.moveTo(x, size * 0.232); ctx.lineTo(x, size * 0.274); ctx.stroke();
  }

  // 3. Tailored Everyday Chino / Denim Trousers Band (v: 0.274 .. 0.495)
  fillBand(0.274, 0.495, pal.trousers);
  ctx.strokeStyle = pal.trousersAlt;
  ctx.lineWidth = 1.1;
  for (let d = -size * 0.3; d < size * 1.3; d += 7) {
    ctx.beginPath();
    ctx.moveTo(d, size * 0.274);
    ctx.lineTo(d + size * 0.22, size * 0.495);
    ctx.stroke();
  }
  // Subtle outer/inner trouser seams & cuff stitch
  ctx.strokeStyle = pal.trouserSeam;
  ctx.lineWidth = 2;
  for (const ux of [0.25, 0.75]) {
    ctx.beginPath(); ctx.moveTo(ux * size, size * 0.274); ctx.lineTo(ux * size, size * 0.495); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(0, size * 0.478); ctx.lineTo(size, size * 0.478); ctx.stroke();

  // 4. Smooth Everyday Natural Skin & Clean Minimal Face Features (v: 0.495 .. 0.702)
  // Remember u=0.5 is BACK (+Z), u=0 / u=1 is FRONT (-Z)!
  fillBand(0.495, 0.702, pal.skin);
  // Subtle facial features centered near front seam u = 0.0 / 1.0 (visible when viewed from front/side)
  const faceEyeY = size * (0.500 + 0.190 * 0.30); // matches yHead + 0.215 ring (bandV = 0.30)
  const faceBrowY = faceEyeY - 6;
  const faceMouthY = size * (0.500 + 0.190 * 0.59);
  for (const eyeU of [0.055, 0.945]) {
    const ex = eyeU * size;
    ctx.fillStyle = '#3a2b24';
    ctx.beginPath(); ctx.ellipse(ex, faceEyeY, 5.2, 3.0, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = pal.hair;
    ctx.fillRect(ex - 7.5, faceBrowY - 1.5, 15, 2.6);
  }
  ctx.strokeStyle = pal.skinWarm;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, faceMouthY); ctx.lineTo(14, faceMouthY); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(size - 14, faceMouthY); ctx.lineTo(size, faceMouthY); ctx.stroke();

  // 5. Natural Everyday Hair Band (v: 0.702 .. 0.844)
  fillBand(0.702, 0.844, pal.hair);
  ctx.strokeStyle = pal.hairStrand;
  ctx.lineWidth = 1.6;
  for (let x = 2; x < size; x += 6) {
    ctx.beginPath();
    ctx.moveTo(x, size * 0.702);
    ctx.quadraticCurveTo(x + 2, size * 0.773, x - 1, size * 0.844);
    ctx.stroke();
  }

  // 6. Clean Crew Sock Band (v: 0.844 .. 0.886)
  fillBand(0.844, 0.886, pal.sock);

  // 7. Everyday Low-Top Sneaker Upper Band (v: 0.886 .. 0.949)
  fillBand(0.886, 0.949, pal.shoe);
  ctx.strokeStyle = pal.shoeTrim;
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(0, size * 0.916); ctx.lineTo(size, size * 0.916); ctx.stroke();
  // Clean tonal laces over front instep (u near 0 and 1)
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 3; i++) {
    const ly = size * (0.896 + i * 0.012);
    ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(16, ly); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(size - 16, ly); ctx.lineTo(size, ly); ctx.stroke();
  }

  // 8. Flat Everyday Sneaker Midsole & Outsole Band (v: 0.949 .. 1.00)
  fillBand(0.949, 0.976, pal.soleMid);
  fillBand(0.976, 1.000, pal.soleOut);

  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// EXPLICITLY FLAT DAYTIME SHADING:
// Bright overcast diffuse-only unlit MeshBasicMaterial with gentle uniform sky-bounce radiance (0.89..1.00).
// Strictly disables sun specular highlights, glossy clearcoat, rim lighting, cast shadows & contact darkening.
function applyFlatDaytimeOvercastShading(mat) {
  mat.customProgramCacheKey = () => 'hero-flat-daytime-overcast-v1';
  mat.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFlatWorldNormal;`
      )
      .replace(
        '#include <defaultnormal_vertex>',
        `#include <defaultnormal_vertex>
        vFlatWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFlatWorldNormal;`
      )
      .replace(
        '#include <opaque_fragment>',
        `float overcastSky = 0.5 + 0.5 * normalize( vFlatWorldNormal ).y;
        float flatDaylight = mix( 0.89, 1.00, overcastSky );
        outgoingLight = diffuseColor.rgb * flatDaylight;
        #include <opaque_fragment>`
      );
  };
  return mat;
}

function createHeroMaterialSet(isP1, anisotropy = 4) {
  const albedoMap = createEverydayAlbedoTexture(isP1, anisotropy);

  // Pure unlit diffuse-only flat-daytime material (no specular, no clearcoat, no rim, no shadow darkening!)
  const bodyMat = applyFlatDaytimeOvercastShading(new THREE.MeshBasicMaterial({
    color: '#ffffff',
    map: albedoMap,
    fog: false
  }));

  // Clean flat-daytime matte tether rope (zero bloom glare, zero specular, zero shadow)
  const ropeMat = new THREE.MeshBasicMaterial({
    color: '#e6ebf0',
    fog: false
  });

  return {
    bodyMat,
    ropeMat,
    textures: albedoMap ? [albedoMap] : []
  };
}

export function createHeroMesh(heroIdx, anisotropy = 4, sharedGeos = null) {
  const isP1 = heroIdx === 0;
  const g = sharedGeos || createHeroGeometrySet();
  const m = createHeroMaterialSet(isP1, anisotropy);
  const P = HERO_RIG_PROPORTIONS;

  // Preserved 17-bone THREE.Bone + THREE.Skeleton hierarchy (every Bone strictly scale (1,1,1)!)
  const bones = [];
  const makeBone = (name, x = 0, y = 0, z = 0) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    bones.push(b);
    return b;
  };

  const root = new THREE.Group();

  // 1. Central Spine Chain: pelvis [0] -> spine [1] -> chest [2] -> neck [3] -> head [4]
  const pelvis = makeBone('pelvis', 0, P.pelvisY, 0);
  const spine  = makeBone('spine', 0, P.spineY, 0);
  const chest  = makeBone('chest', 0, P.chestY, 0);
  const neck   = makeBone('neck', 0, P.neckY, 0);
  const head   = makeBone('head', 0, P.headY, 0);

  neck.add(head);
  chest.add(neck);
  spine.add(chest);
  pelvis.add(spine);
  root.add(pelvis);

  // 2. Left & Right Arms: shoulder [5/8] -> elbow [6/9] (+ wristAnchor) -> hand [7/10]
  const makeArm = side => {
    const prefix = side < 0 ? 'left' : 'right';
    const pivot = makeBone(`${prefix}Shoulder`, side * P.shoulderX, 0.0, -0.004);
    const elbow = makeBone(`${prefix}Elbow`, 0, P.upperArmLen, 0);

    // Exact wrist tether attachment point tracked live by the elbow Bone
    const wristAnchor = new THREE.Object3D();
    wristAnchor.position.set(0, P.forearmLen - 0.005, -0.018);
    elbow.add(wristAnchor);

    const hand = makeBone(`${prefix}Hand`, 0, P.forearmLen, 0);
    elbow.add(hand);
    pivot.add(elbow);
    chest.add(pivot);
    return {pivot, elbow, hand, wristAnchor};
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // 3. Left & Right Legs: hip [11/14] -> knee [12/15] -> ankle [13/16]
  const makeLeg = side => {
    const prefix = side < 0 ? 'left' : 'right';
    const hip   = makeBone(`${prefix}Hip`, side * P.hipX, P.hipY, 0.004);
    const knee  = makeBone(`${prefix}Knee`, 0, -P.thighLen, 0.0);
    const ankle = makeBone(`${prefix}Ankle`, 0, -P.calfLen, 0.0);

    knee.add(ankle);
    hip.add(knee);
    pelvis.add(hip);
    return {hip, knee, ankle};
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // 4. Bind ONE continuous SkinnedMesh in neutral A/T bind pose (BIND_ARM_ROLL = 1.22 rad)
  //    Strictly castShadow = false & receiveShadow = false (no cast shadows, no contact shadow darkening!)
  const bodyMesh = new THREE.SkinnedMesh(g.bodyGeo, m.bodyMat);
  bodyMesh.castShadow = false;
  bodyMesh.receiveShadow = false;
  bodyMesh.frustumCulled = false;
  root.add(bodyMesh);

  leftArm.pivot.rotation.set(0, 0, BIND_ARM_ROLL);
  rightArm.pivot.rotation.set(0, 0, -BIND_ARM_ROLL);
  root.updateMatrixWorld(true);

  const skeleton = new THREE.Skeleton(bones);
  bodyMesh.bind(skeleton);

  // Reset bind pose arm rotations to neutral zero & apply canonical uniform rootScale
  leftArm.pivot.rotation.set(0, 0, 0);
  rightArm.pivot.rotation.set(0, 0, 0);
  root.scale.setScalar(P.rootScale);
  root.updateMatrixWorld(true);

  // 5. Swing Rope Meshes (unlit flat-daytime, zero shadows)
  const leftRopeMesh = new THREE.Mesh(g.ropeGeo, m.ropeMat);
  const rightRopeMesh = new THREE.Mesh(g.ropeGeo, m.ropeMat);
  leftRopeMesh.castShadow = false;
  leftRopeMesh.receiveShadow = false;
  rightRopeMesh.castShadow = false;
  rightRopeMesh.receiveShadow = false;
  leftRopeMesh.visible = false;
  rightRopeMesh.visible = false;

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
    bodyMesh,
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

// Dynamic Airborne/Gliding & Swinging Pose Blending (all existing animations & controls 100% preserved!):
// Natural forward torso lean, anatomically forward-flexed elbows (-X), flight-aligned wrists/hands,
// and dynamically staggered mid-air legs driven smoothly via the unified SkinnedMesh.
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

  // 2. Pelvis Counter-Tilt + Natural Spine Forward Curve/Twist + Chest Alignment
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

  hm.chest.rotation.set(0, 0, 0);

  // 3. Neck & Head Look-Ahead Stabilization
  const neckPitch = clamp(-rootPitch * 0.58 - 0.08, -0.36, 0.16);
  const headYaw = clamp(-webBias * 0.22 * wS + a.latVel * 0.24 + Math.sin(elapsed * 1.8 + hr.id) * 0.04 * wI, -0.36, 0.36);
  const headRoll = -rootRoll * 0.28;
  dampRot(hm.neck.rotation, neckPitch, headYaw * 0.45, headRoll * 0.4, 10.5, dt);
  dampRot(hm.head.rotation, neckPitch * 0.45 - 0.05, headYaw * 0.55, headRoll * 0.6, 11.5, dt);

  // 4. Natural Overhead Swinging & Airborne Arms with Forward (-Z) Elbow Flexion
  const updateArm = (arm, side, wWeb, recoil, otherWeb) => {
    const singleCounter = otherWeb * (1 - wWeb);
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

    const webPitch = -0.24 - recoil * 0.38 - vyNorm * 0.06;
    const webYaw = -side * (0.14 - recoil * 0.10);
    const webRoll = -side * (0.64 - recoil * 0.12);

    const pX = freePitch + (webPitch - freePitch) * wWeb;
    const pY = freeYaw + (webYaw - freeYaw) * wWeb;
    const pZ = freeRoll + (webRoll - freeRoll) * wWeb;

    // Anatomically correct elbow flexion: negative X bends forearm forward (-Z), never backward
    const freeElbX = -(wI * 0.64 + wM * 0.46 + wJ * 0.44 + wD * (0.48 + windFlutter) + singleCounter * 0.62);
    const freeElbZ = side * (wI * 0.16 + wM * 0.14 + wJ * 0.12 + wD * 0.18 + singleCounter * 0.16);
    const webElbX = -(0.22 + recoil * 0.28);
    const webElbZ = -side * 0.06;

    const handX = (-0.14 + windFlutter * 1.0) * (1 - wWeb) + (-0.20 - recoil * 0.24) * wWeb;
    const handY = -side * (0.18 * wWeb + 0.08 * (1 - wWeb));
    const handZ = side * (-0.14 * wWeb - a.latVel * 0.14 * (1 - wWeb));

    dampRot(arm.pivot.rotation, pX, pY, pZ, wWeb > 0.5 ? 16.0 : 11.0, dt);
    dampRot(arm.elbow.rotation, freeElbX + (webElbX - freeElbX) * wWeb, -side * 0.06 * wWeb, freeElbZ + (webElbZ - freeElbZ) * wWeb, 9.5, dt);
    dampRot(arm.hand.rotation, handX, handY, handZ, 8.5, dt);
  };

  updateArm(hm.leftArm, -1, a.wLeftWeb, leftRecoil, a.wRightWeb);
  updateArm(hm.rightArm, 1, a.wRightWeb, rightRecoil, a.wLeftWeb);

  // 5. Naturally Tucked & Staggered Mid-Air Legs
  const legLag = clamp(-a.vySmooth * 0.013 - a.vyImpulse * 0.40, -0.26, 0.26);
  const latLag = clamp(-a.latVel * 0.14, -0.24, 0.24);
  const leftTuckBoost = clamp(0.16 - webBias * 0.16, -0.06, 0.26);
  const rightTuckBoost = clamp(-0.10 + webBias * 0.16, -0.22, 0.18);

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
