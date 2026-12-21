// Shared Vision PCG (https://visionpcg.com) Three.js r187 3D World Host
// Loads official exported Vision PCG 3D worlds (Forest Valley, Dark Forest, Frost Peaks, Obsidian Caldera)
// from dist/vendor/visionpcg/ using unmodified VisionPCG.js + ForestMaterials.js, with gzip decompression,
// Cache Storage persistence, O(1) terrain elevation sampling, and continuous scenic path traversal.

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export const VISION_PCG_BIOMES = {
  vpcg_valley: {
    id: 'vpcg_valley',
    folder: 'forest-valley',
    name: '3D森林山谷',
    badge: '🌲 Vision PCG · 森林山谷',
    startBanner: '🌲 跃入 Vision PCG 3D 森林山谷！举手过肩射绳穿梭林海！',
    sunColor: 0xffe8bb,
    sunIntensity: 3.38,
    sunPos: [-1.12, 1.0, 0.29],
    hemiSky: 0xc1dfff,
    hemiGround: 0xffd4ac,
    hemiIntensity: 1.12,
    fogColor: 0xc3def5,
    fogNear: 18,
    fogFar: 320,
    exposure: 0.94,
    ropeCore: '#ffffff',
    ropeGlow: 'rgba(180, 245, 200, 0.50)'
  },
  vpcg_dark: {
    id: 'vpcg_dark',
    folder: 'dark-forest',
    name: '3D幽暗森林',
    badge: '🌙 Vision PCG · 幽暗森林',
    startBanner: '🌙 穿梭 Vision PCG 3D 月光幽暗森林！萤火与晶石环绕！',
    sunColor: 0xa6c8ff,
    sunIntensity: 2.35,
    sunPos: [-0.95, 0.88, 0.42],
    hemiSky: 0x4563a8,
    hemiGround: 0x1a2742,
    hemiIntensity: 1.18,
    fogColor: 0x1a2944,
    fogNear: 14,
    fogFar: 260,
    exposure: 1.04,
    ropeCore: '#d4f6ff',
    ropeGlow: 'rgba(122, 224, 255, 0.56)'
  },
  vpcg_frost: {
    id: 'vpcg_frost',
    folder: 'frost-peaks',
    name: '3D极光雪峰',
    badge: '❄️ Vision PCG · 极光雪峰',
    startBanner: '❄️ 飞越 Vision PCG 3D 极光雪峰！冰川松林极速穿梭！',
    sunColor: 0xdff2ff,
    sunIntensity: 2.95,
    sunPos: [-1.05, 0.92, 0.34],
    hemiSky: 0x99dcff,
    hemiGround: 0x7b98ba,
    hemiIntensity: 1.20,
    fogColor: 0xb9ddf5,
    fogNear: 16,
    fogFar: 300,
    exposure: 0.98,
    ropeCore: '#ffffff',
    ropeGlow: 'rgba(170, 232, 255, 0.55)'
  },
  vpcg_lava: {
    id: 'vpcg_lava',
    folder: 'obsidian-caldera',
    name: '3D熔岩火山',
    badge: '🌋 Vision PCG · 熔岩火山',
    startBanner: '🌋 飞跃 Vision PCG 3D 熔岩黑曜火山！炽热峡谷极限穿梭！',
    sunColor: 0xffa66b,
    sunIntensity: 2.85,
    sunPos: [-1.08, 0.86, 0.36],
    hemiSky: 0x8a5146,
    hemiGround: 0x451d14,
    hemiIntensity: 1.14,
    fogColor: 0x361d19,
    fogNear: 14,
    fogFar: 270,
    exposure: 1.02,
    ropeCore: '#fff1cc',
    ropeGlow: 'rgba(255, 178, 92, 0.56)'
  }
};

export const VISION_PCG_IDS = Object.keys(VISION_PCG_BIOMES);

export function isVisionPcgEnv(envId) {
  return Boolean(envId && Object.hasOwn(VISION_PCG_BIOMES, envId));
}

const bundleCache = new Map(); // envId -> {manifest, buffer}
const inflightLoads = new Map(); // envId -> Promise
let visionModPromise = null;

function assetUrl(rel) {
  return new URL('./vendor/visionpcg/' + rel, import.meta.url).href;
}

async function getVisionModule() {
  if (!visionModPromise) {
    visionModPromise = import('./vendor/visionpcg/VisionPCG.js').catch(err => {
      visionModPromise = null;
      throw err;
    });
  }
  return visionModPromise;
}

async function gunzipBytes(gzUint8) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('当前浏览器不支持内置 gzip 解压。');
  }
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([gzUint8]).stream().pipeThrough(ds);
  return await new Response(stream).arrayBuffer();
}

async function fetchBinaryWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`3D 场景载入失败 (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (total > 0 && res.body?.getReader) {
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        onProgress?.(clamp(received / total, 0, 1));
      }
    }
    const out = new Uint8Array(received);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  onProgress?.(1);
  return buf;
}

async function fetchVisionBundle(envId, onProgress) {
  const cached = bundleCache.get(envId);
  if (cached) {
    onProgress?.(1);
    return cached;
  }
  const existing = inflightLoads.get(envId);
  if (existing) return existing;

  const meta = VISION_PCG_BIOMES[envId];
  if (!meta) throw new Error('未知的 Vision PCG 场景: ' + envId);

  const task = (async () => {
    const jsonUrl = assetUrl(`${meta.folder}/world.json`);
    const binGzUrl = assetUrl(`${meta.folder}/geometry.bin.gz`);
    const [jsonText, gzBytes] = await Promise.all([
      fetch(jsonUrl).then(r => {
        if (!r.ok) throw new Error(`场景配置载入失败 (${r.status})`);
        return r.text();
      }),
      fetchBinaryWithProgress(binGzUrl, onProgress)
    ]);
    const buffer = await gunzipBytes(gzBytes);
    const entry = {jsonText, buffer};
    // Keep at most 2 decompressed worlds in RAM so mobile stays lean
    if (bundleCache.size >= 2) {
      const oldestKey = bundleCache.keys().next().value;
      bundleCache.delete(oldestKey);
    }
    bundleCache.set(envId, entry);
    return entry;
  })().finally(() => {
    inflightLoads.delete(envId);
  });

  inflightLoads.set(envId, task);
  return task;
}

// Build a fast O(1) bilinear terrain height sampler directly from the assembled Vision PCG world's Terrain mesh.
export function buildTerrainHeightSampler(world, size = 128) {
  const gridN = 64;
  const grid = new Float32Array(gridN * gridN);
  const counts = new Uint16Array(gridN * gridN);
  let fallbackY = 4;

  if (world?.traverse) {
    let bestMesh = null;
    let bestVerts = 0;
    world.traverse(obj => {
      if (!obj?.isMesh || obj.isInstancedMesh) return;
      if (obj.userData?.scenery || obj.userData?.landmark || obj.userData?.groundDetail) return;
      const pos = obj.geometry?.attributes?.position;
      if (!pos || pos.count < 256) return;
      const matName = String(obj.material?.name || obj.name || '').toLowerCase();
      if (matName.includes('terrain')) {
        bestMesh = obj;
        bestVerts = Infinity;
      } else if (pos.count > bestVerts) {
        bestMesh = obj;
        bestVerts = pos.count;
      }
    });

    if (bestMesh) {
      const pos = bestMesh.geometry.attributes.position;
      const ox = bestMesh.position?.x || 0;
      const oy = bestMesh.position?.y || 0;
      const oz = bestMesh.position?.z || 0;
      let sumY = 0;
      let valid = 0;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i) + ox;
        const vy = pos.getY(i) + oy;
        const vz = pos.getZ(i) + oz;
        if (vx < -1 || vx > size + 1 || vz < -1 || vz > size + 1) continue;
        const gx = clamp(Math.floor((vx / size) * (gridN - 1)), 0, gridN - 1);
        const gz = clamp(Math.floor((vz / size) * (gridN - 1)), 0, gridN - 1);
        const idx = gz * gridN + gx;
        grid[idx] += vy;
        counts[idx] += 1;
        sumY += vy;
        valid += 1;
      }
      if (valid > 0) fallbackY = sumY / valid;
      for (let i = 0; i < grid.length; i++) {
        grid[i] = counts[i] > 0 ? grid[i] / counts[i] : fallbackY;
      }
    } else {
      grid.fill(fallbackY);
    }
  } else {
    grid.fill(fallbackY);
  }

  return function sampleGroundHeight(x, z) {
    const u = clamp(x / size, 0, 1) * (gridN - 1);
    const v = clamp(z / size, 0, 1) * (gridN - 1);
    const x0 = Math.floor(u), z0 = Math.floor(v);
    const x1 = Math.min(gridN - 1, x0 + 1);
    const z1 = Math.min(gridN - 1, z0 + 1);
    const fx = u - x0, fz = v - z0;
    const h00 = grid[z0 * gridN + x0];
    const h10 = grid[z0 * gridN + x1];
    const h01 = grid[z1 * gridN + x0];
    const h11 = grid[z1 * gridN + x1];
    const top = h00 + (h10 - h00) * fx;
    const bot = h01 + (h11 - h01) * fx;
    return top + (bot - top) * fz;
  };
}

// Smooth C-infinity scenic oval path inside the 128x128m Vision PCG world passing over river, woods & glades.
export function sampleScenicTrack(worldSize = 128, distMeters = 0, lateralMeters = 0, heightSampler = null) {
  const half = worldSize * 0.5;
  const rx = worldSize * 0.30; // ~38.4m
  const rz = worldSize * 0.31; // ~39.7m
  // Circumference ~245m -> convert travel distance to smooth radians
  const theta = distMeters / Math.max(24, (rx + rz) * 0.5);

  // Subtle organic double-lobe modulation so the valley view continuously varies without tight turns
  const cx = half + Math.cos(theta) * rx + Math.sin(theta * 2) * (worldSize * 0.045);
  const cz = half + Math.sin(theta) * rz;

  const dxdt = -Math.sin(theta) * rx + Math.cos(theta * 2) * (worldSize * 0.09);
  const dzdt = Math.cos(theta) * rz;
  const len = Math.max(1e-4, Math.hypot(dxdt, dzdt));
  const dirX = dxdt / len;
  const dirZ = dzdt / len;
  // Right-hand perpendicular in XZ plane (Y-up: forward x up = right -> (-dirZ, dirX) or (dirZ, -dirX))
  const rightX = -dirZ;
  const rightZ = dirX;

  const x = cx + rightX * lateralMeters;
  const z = cz + rightZ * lateralMeters;
  const groundY = heightSampler ? heightSampler(x, z) : 4;
  return {x, z, groundY, dirX, dirZ, rightX, rightZ};
}

export async function loadVisionWorld(envId, {onProgress} = {}) {
  const meta = VISION_PCG_BIOMES[envId];
  if (!meta) throw new Error('未知的 Vision PCG 场景: ' + envId);
  const [mod, bundle] = await Promise.all([
    getVisionModule(),
    fetchVisionBundle(envId, onProgress)
  ]);
  const decoded = mod.decode(bundle.jsonText, bundle.buffer);
  const world = mod.assemble(decoded);
  const seed = world.userData?.recipe?.seed ?? decoded?.recipe?.seed ?? 1;
  const size = world.userData?.recipe?.settings?.size ?? decoded?.recipe?.settings?.size ?? 128;
  const sky = mod.VisionPCG.createSky(seed);
  const sampleHeight = buildTerrainHeightSampler(world, size);

  return {
    envId,
    meta,
    world,
    sky,
    size,
    seed,
    sampleHeight,
    update(camera, elapsedSec, lod = true, lodBias = 1) {
      mod.VisionPCG.update(world, camera, elapsedSec, sky, lod, lodBias);
    },
    reflectRiver(scene, camera, renderer) {
      try {
        mod.VisionPCG.reflectRiver(world, scene, camera, renderer);
      } catch {}
    },
    dispose() {
      try { mod.VisionPCG.dispose(world); } catch {}
      try {
        sky?.removeFromParent?.();
        sky?.geometry?.dispose?.();
        sky?.material?.dispose?.();
      } catch {}
    }
  };
}
