// GTA-Style Cinematic Three.js WebGL PBR Renderer for Sky Swing (高空穿梭).
// Pure rendering layer: reads state from dist/swing.js without modifying any gameplay,
// physics, input, scoring, or camera hand-tracking logic.
// Pipeline:
//   1. ACESFilmicToneMapping (exposure 0.90 in sunset city) + SRGBColorSpace
//   2. 3-point lighting: low-angle warm sunset DirectionalLight (PCFSoftShadowMap 1024x1024) + HemisphereLight + Rim light
//   3. Warm sunset FogExp2 + procedural dusk sky dome + procedural Sunset Equirectangular PMREM IBL
//   4. Full PBR (MeshStandardMaterial / MeshPhysicalMaterial) + procedural Normal/Roughness CanvasTextures
//   5. Lightweight EffectComposer: RenderPass -> half-res selective UnrealBloomPass -> OutputPass -> CinematicGradeAndMotionPass
import * as THREE from './vendor/three/three.module.js';
import {EffectComposer} from './vendor/three/postprocessing/EffectComposer.js';
import {RenderPass} from './vendor/three/postprocessing/RenderPass.js';
import {UnrealBloomPass} from './vendor/three/postprocessing/UnrealBloomPass.js';
import {OutputPass} from './vendor/three/postprocessing/OutputPass.js';
import {ShaderPass} from './vendor/three/postprocessing/ShaderPass.js';
import {
  createAsphaltTextures,
  createSidewalkTextures,
  createBuildingTextureSet,
  createNatureTextures
} from './swing-textures.js?v=6';
import {createHeroGeometrySet, createHeroMesh, updateHeroPose} from './swing-hero.js?v=14';
import {
  VISION_PCG_BIOMES,
  isVisionPcgEnv,
  loadVisionWorld,
  sampleScenicTrack
} from './visionpcg-host.js?v=2';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const CANYON_HALF_W = 22.5;
const HERO_Z = -13.2;

// Per-scene cinematic lighting, tone mapping exposure, fog, and sky palette presets
export const SCENE_LIGHTING_PRESETS = {
  city: {
    // High-Altitude Golden-Hour Dusk City: deep twilight indigo zenith -> plum dusk mid -> glowing amber-coral horizon
    exposure: 1.02,
    skyTop: '#1d2d66',
    skyMid: '#7d4d88',
    skyHorizon: '#ff7d34',
    sunColor: '#ff8a34',
    sunIntensity: 4.35,
    sunPos: [-62, 20, -10],
    hemiSky: '#5e86db',
    hemiGround: '#593728',
    hemiIntensity: 0.84,
    rimColor: '#ffa84c',
    rimIntensity: 1.42,
    fogColor: '#c96f44',
    fogDensity: 0.0027,
    bloomStrength: 0.24,
    bloomRadius: 0.36,
    bloomThreshold: 1.38
  },
  forest: {
    // Sunlit Pacific Northwest Redwood Forest: deep pine shadows + warm golden mist beams
    exposure: 1.06,
    skyTop: '#244e5e',
    skyMid: '#76a89b',
    skyHorizon: '#f2d394',
    sunColor: '#ffd98c',
    sunIntensity: 3.15,
    sunPos: [-44, 40, 28],
    hemiSky: '#8bc8b5',
    hemiGround: '#1b2916',
    hemiIntensity: 0.78,
    rimColor: '#cfe8a8',
    rimIntensity: 0.58,
    fogColor: '#9ab596',
    fogDensity: 0.0044,
    bloomStrength: 0.28,
    bloomRadius: 0.40,
    bloomThreshold: 1.12
  },
  canyon: {
    exposure: 1.08,
    skyTop: '#2458a8',
    skyMid: '#7daee0',
    skyHorizon: '#f7b97c',
    sunColor: '#ffbe7d',
    sunIntensity: 3.10,
    sunPos: [-56, 32, 34],
    hemiSky: '#8cc5ff',
    hemiGround: '#542c1a',
    hemiIntensity: 0.80,
    rimColor: '#ffcf9e',
    rimIntensity: 0.60,
    fogColor: '#d99e78',
    fogDensity: 0.0045,
    bloomStrength: 0.30,
    bloomRadius: 0.40,
    bloomThreshold: 1.12
  },
  clouds: {
    exposure: 1.06,
    skyTop: '#2259bd',
    skyMid: '#7ab9f5',
    skyHorizon: '#ffe4ba',
    sunColor: '#fff0c2',
    sunIntensity: 2.65,
    sunPos: [0, 44, -60],
    hemiSky: '#b5dcff',
    hemiGround: '#7a8ca8',
    hemiIntensity: 1.05,
    rimColor: '#fff2cc',
    rimIntensity: 0.65,
    fogColor: '#dfdfe8',
    fogDensity: 0.0042,
    bloomStrength: 0.30,
    bloomRadius: 0.45,
    bloomThreshold: 1.12
  }
};

// Volumetric 4-plane crossed foliage cluster geometry with upward-biased hemispherical normals (smooth sunset wrap!)
function createCrossedLeafGeometry() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const angles = [0, Math.PI * 0.25, Math.PI * 0.5, Math.PI * 0.75];
  for (let p = 0; p < angles.length; p++) {
    const a = angles[p];
    const ca = Math.cos(a), sa = Math.sin(a);
    const tilt = p === 1 ? 0.20 : p === 2 ? -0.18 : p === 3 ? 0.14 : 0;
    const base = p * 4;
    const corners = [
      [-1, -1, 0, 0, 0],
      [1, -1, 0, 1, 0],
      [1, 1, 0, 1, 1],
      [-1, 1, 0, 0, 1]
    ];
    for (const [cx, cy, _cz, u, v] of corners) {
      const rx = cx * ca - cy * tilt * sa;
      const rz = cx * sa + cy * tilt * ca;
      positions.push(rx, cy, rz);
      const len = Math.hypot(rx * 0.45, 0.78 + cy * 0.18, rz * 0.45) || 1;
      normals.push((rx * 0.45) / len, (0.78 + cy * 0.18) / len, (rz * 0.45) / len);
      uvs.push(u, v);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// Root-anchored 3-plane crossed curved grass / fern undergrowth tuft geometry for GPU-instanced foliage
function createGrassTuftGeometry() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const angles = [0, Math.PI / 3, (Math.PI * 2) / 3];
  for (let p = 0; p < angles.length; p++) {
    const a = angles[p];
    const ca = Math.cos(a), sa = Math.sin(a);
    const base = p * 6;
    // 2 vertical segments per blade card so tips curve gracefully outward while roots stay planted at y=0
    const rows = [
      [0.0, 1.0, 0.0],
      [0.52, 0.92, 0.10],
      [1.0, 0.78, 0.26]
    ];
    for (let r = 0; r < rows.length; r++) {
      const [y, hw, bend] = rows[r];
      for (const s of [-1, 1]) {
        const lx = s * hw;
        const lz = bend * (p % 2 === 0 ? 1 : -1);
        const rx = lx * ca - lz * sa;
        const rz = lx * sa + lz * ca;
        positions.push(rx, y, rz);
        normals.push(rx * 0.25, 0.92, rz * 0.25);
        uvs.push(s < 0 ? 0 : 1, y);
      }
    }
    indices.push(
      base, base + 1, base + 2, base + 1, base + 3, base + 2,
      base + 2, base + 3, base + 4, base + 3, base + 5, base + 4
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// World-Space Triplanar Mapping + Watertight Vertex Displacement injector for InstancedMesh / static PBR materials.
// Eliminates UV stretching on skyscrapers & canyon cliffs of arbitrary height/depth and adds physical 3D relief!
function applyTriplanarDisplacement(mat, {
  scale = 0.04,
  dispScale = 0.45,
  dispBias = -0.22,
  sharpness = 7.0,
  worldZUniform,
  cacheKey = 'triplanar-disp-v1'
} = {}) {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = shader => {
    shader.uniforms.uTriScale = {value: scale};
    shader.uniforms.uTriDispScale = {value: dispScale};
    shader.uniforms.uTriDispBias = {value: dispBias};
    shader.uniforms.uTriSharpness = {value: sharpness};
    shader.uniforms.uTriWorldZ = worldZUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTriScale;
        uniform float uTriDispScale;
        uniform float uTriDispBias;
        uniform float uTriWorldZ;
        varying vec3 vTriPos;
        varying vec3 vTriNormal;
        float triSampleHeight(sampler2D tex, vec3 p, vec3 w, float s) {
          return texture2D(tex, p.zy * s).x * w.x
               + texture2D(tex, p.xz * s).x * w.y
               + texture2D(tex, p.xy * s).x * w.z;
        }`
      )
      .replace(
        '#include <displacementmap_vertex>',
        `vec4 triWp = vec4(transformed, 1.0);
        vec3 triWn = objectNormal;
        vec3 triInstScale = vec3(1.0);
        #ifdef USE_INSTANCING
          triWp = instanceMatrix * triWp;
          triInstScale = vec3(
            max(length(instanceMatrix[0].xyz), 0.001),
            max(length(instanceMatrix[1].xyz), 0.001),
            max(length(instanceMatrix[2].xyz), 0.001)
          );
          triWn = mat3(instanceMatrix) * triWn;
        #endif
        triWp = modelMatrix * triWp;
        triWn = normalize(mat3(modelMatrix) * triWn);
        vec3 triCoord = vec3(triWp.x, triWp.y, triWp.z - uTriWorldZ);
        #ifdef USE_DISPLACEMENTMAP
          vec3 triVW = pow(abs(triWn), vec3(6.0));
          triVW /= max(triVW.x + triVW.y + triVW.z, 1e-4);
          float triH = triSampleHeight(displacementMap, triCoord, triVW, uTriScale);
          // Taper displacement smoothly to 0 along box edges so adjacent faces stay 100% watertight
          vec3 edgeTang = abs(position) * (vec3(1.0) - abs(normalize(objectNormal)));
          float edgeMask = 1.0 - smoothstep(0.41, 0.50, max(edgeTang.x, max(edgeTang.y, edgeTang.z)));
          float worldOff = (triH * uTriDispScale + uTriDispBias) * edgeMask;
          vec3 localOff = normalize(objectNormal) * worldOff / triInstScale;
          transformed += localOff;
          triCoord += triWn * worldOff;
        #endif
        vTriPos = triCoord;
        vTriNormal = triWn;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTriScale;
        uniform float uTriSharpness;
        varying vec3 vTriPos;
        varying vec3 vTriNormal;
        vec3 getTriWeights(vec3 wn) {
          vec3 w = pow(abs(normalize(wn)), vec3(uTriSharpness));
          return w / max(w.x + w.y + w.z, 1e-4);
        }
        vec4 sampleTriColor(sampler2D tex, vec3 p, vec3 w, float s) {
          return texture2D(tex, p.zy * s) * w.x
               + texture2D(tex, p.xz * s) * w.y
               + texture2D(tex, p.xy * s) * w.z;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `vec3 triW = getTriWeights(vTriNormal);
        #ifdef USE_MAP
          diffuseColor *= sampleTriColor(map, vTriPos, triW, uTriScale);
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          roughnessFactor *= sampleTriColor(roughnessMap, vTriPos, triW, uTriScale).g;
        #endif`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `float metalnessFactor = metalness;
        #ifdef USE_METALNESSMAP
          metalnessFactor *= sampleTriColor(metalnessMap, vTriPos, triW, uTriScale).b;
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#if defined( USE_NORMALMAP_TANGENTSPACE )
          vec3 wnNorm = normalize(vTriNormal);
          vec3 tX = texture2D(normalMap, vTriPos.zy * uTriScale).xyz * 2.0 - 1.0;
          vec3 tY = texture2D(normalMap, vTriPos.xz * uTriScale).xyz * 2.0 - 1.0;
          vec3 tZ = texture2D(normalMap, vTriPos.xy * uTriScale).xyz * 2.0 - 1.0;
          tX.xy *= normalScale;
          tY.xy *= normalScale;
          tZ.xy *= normalScale;
          vec3 nX = vec3(tX.z * (wnNorm.x >= 0.0 ? 1.0 : -1.0), tX.y, tX.x);
          vec3 nY = vec3(tY.x, tY.z * (wnNorm.y >= 0.0 ? 1.0 : -1.0), tY.y);
          vec3 nZ = vec3(tZ.x, tZ.y, tZ.z * (wnNorm.z >= 0.0 ? 1.0 : -1.0));
          vec3 triWorldN = normalize(nX * triW.x + nY * triW.y + nZ * triW.z);
          normal = normalize((viewMatrix * vec4(triWorldN, 0.0)).xyz);
        #elif defined( USE_BUMPMAP )
          normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
        #endif`
      );
  };
  return mat;
}

// GPU Instanced Foliage Wind Sway + Sunset Backlit Translucency injector (zero extra draw calls!)
function applyInstancedFoliageWind(mat, {
  timeUniform,
  windUniform,
  swayAmp = 0.24,
  sssHex = '#b8943a',
  cacheKey = 'instanced-foliage-wind-v1'
} = {}) {
  const sssColor = new THREE.Color(sssHex);
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = shader => {
    shader.uniforms.uFoliageTime = timeUniform;
    shader.uniforms.uFoliageWind = windUniform;
    shader.uniforms.uSwayAmp = {value: swayAmp};
    shader.uniforms.uSssTint = {value: sssColor};

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFoliageTime;
        uniform float uFoliageWind;
        uniform float uSwayAmp;
        varying float vFoliageTip;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 fInstPos = vec3(0.0);
        #ifdef USE_INSTANCING
          fInstPos = instanceMatrix[3].xyz;
        #endif
        float fTip = clamp(uv.y, 0.0, 1.0);
        vFoliageTip = fTip;
        float fPhase = uFoliageTime * 2.4 + fInstPos.x * 0.29 + fInstPos.z * 0.17;
        float fGust = (sin(fPhase) * 0.65 + sin(fPhase * 2.3 + 1.1) * 0.35) * uFoliageWind * uSwayAmp * fTip * fTip;
        transformed.x += fGust;
        transformed.z += fGust * 0.55;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSssTint;
        varying float vFoliageTip;`
      )
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight += uSssTint * diffuseColor.rgb * (0.14 * vFoliageTip);
        #include <opaque_fragment>`
      );
  };
  return mat;
}

// Procedural golden-hour sunset sky dome with purple-blue zenith -> warm amber horizon, scattering haze & backlit clouds
function createSkyDome(preset) {
  const geo = new THREE.SphereGeometry(250, 20, 14);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: {value: new THREE.Color(preset.skyTop)},
      uMid: {value: new THREE.Color(preset.skyMid)},
      uHorizon: {value: new THREE.Color(preset.skyHorizon)},
      uSunDir: {value: new THREE.Vector3(-0.24, 0.13, -0.96).normalize()}
    },
    vertexShader: /* glsl */`
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uTop;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.30, h));
        col = mix(col, uTop, smoothstep(0.22, 0.80, h));
        // Warm Rayleigh/Mie golden atmospheric scattering band hugging the low horizon
        float hazeBand = exp(-h * 7.5);
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        col += uHorizon * hazeBand * (0.16 + 0.22 * pow(sunAmt, 2.0));
        // Layered procedural backlit evening clouds
        vec2 cuv = d.xz / (h + 0.22);
        float w1 = sin(cuv.x * 1.9 + cuv.y * 1.1) * cos(cuv.y * 1.7 - cuv.x * 0.8);
        float w2 = sin(cuv.x * 4.2 - cuv.y * 2.6) * 0.5;
        float cloud = smoothstep(0.18, 0.82, (w1 + w2) * 0.5 + 0.34) * smoothstep(0.03, 0.22, h) * (1.0 - smoothstep(0.50, 0.88, h));
        vec3 cloudLit = mix(uMid * 0.78, mix(uHorizon, vec3(1.0, 0.76, 0.44), 0.55), 0.32 + 0.62 * pow(sunAmt, 2.0));
        col = mix(col, cloudLit, cloud * 0.32);
        // Warm sunset solar aureole & core glow without clipping to flat white
        col += vec3(1.00, 0.48, 0.16) * pow(sunAmt, 4.5) * 0.54;
        col += vec3(1.00, 0.82, 0.50) * pow(sunAmt, 76.0) * 0.46;
        col = min(col, vec3(1.02, 0.88, 0.70));
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  return new THREE.Mesh(geo, mat);
}

// Procedural Equirectangular Sunset Environment Map for PMREM IBL (replaces flat white RoomEnvironment!).
// Gives skyscraper curtain-wall glass layered twilight zenith, backlit dusk clouds, amber horizon & urban silhouette reflections.
function createSunsetEnvTexture() {
  const w = 512, h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  // Vertical dusk sky -> rich plum transition -> glowing amber-coral sunset horizon -> shadowed urban canyon floor
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.00, '#19285c');
  grad.addColorStop(0.20, '#36468a');
  grad.addColorStop(0.36, '#845290');
  grad.addColorStop(0.45, '#e86f34');
  grad.addColorStop(0.495, '#ffad52');
  grad.addColorStop(0.525, '#c45834');
  grad.addColorStop(0.62, '#3a2a30');
  grad.addColorStop(1.00, '#18141a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle backlit sunset cloud bands so skyscraper glass reflections read with layered depth
  for (let i = 0; i < 6; i++) {
    const cy = h * (0.28 + i * 0.032);
    const cg = ctx.createLinearGradient(0, cy - 6, 0, cy + 8);
    cg.addColorStop(0, 'rgba(255, 198, 128, 0)');
    cg.addColorStop(0.5, i % 2 === 0 ? 'rgba(255, 184, 110, 0.24)' : 'rgba(130, 152, 218, 0.18)');
    cg.addColorStop(1, 'rgba(255, 184, 110, 0)');
    ctx.fillStyle = cg;
    ctx.fillRect(0, cy - 6, w, 14);
  }

  // Primary warm sunset directional specular sun-lobe for grazing glass curtain-wall highlights
  const sx = w * 0.34, sy = h * 0.465;
  const sunG = ctx.createRadialGradient(sx, sy, 3, sx, sy, w * 0.28);
  sunG.addColorStop(0.00, 'rgba(255, 242, 194, 1.0)');
  sunG.addColorStop(0.14, 'rgba(255, 206, 122, 0.92)');
  sunG.addColorStop(0.38, 'rgba(255, 146, 62, 0.68)');
  sunG.addColorStop(0.72, 'rgba(228, 96, 44, 0.26)');
  sunG.addColorStop(1.00, 'rgba(228, 96, 44, 0)');
  ctx.fillStyle = sunG;
  ctx.fillRect(0, 0, w, h);

  // Secondary golden-orange bounce reflection lobe on opposite canyon side for double-sided glass sparkle
  const sx2 = w * 0.68, sy2 = h * 0.485;
  const bounceG = ctx.createRadialGradient(sx2, sy2, 4, sx2, sy2, w * 0.22);
  bounceG.addColorStop(0.0, 'rgba(255, 166, 88, 0.52)');
  bounceG.addColorStop(0.5, 'rgba(218, 108, 62, 0.22)');
  bounceG.addColorStop(1.0, 'rgba(218, 108, 62, 0)');
  ctx.fillStyle = bounceG;
  ctx.fillRect(0, 0, w, h);

  // Cool twilight sky fill reflection band so shaded windows catch crisp steel-blue depth
  const bx = w * 0.84, by = h * 0.34;
  const coolG = ctx.createRadialGradient(bx, by, 6, bx, by, w * 0.30);
  coolG.addColorStop(0.0, 'rgba(126, 174, 250, 0.64)');
  coolG.addColorStop(1.0, 'rgba(126, 174, 250, 0)');
  ctx.fillStyle = coolG;
  ctx.fillRect(0, 0, w, h);

  // Subtle dark opposite-tower skyline silhouettes right along the horizon for crisp urban reflection breaks
  ctx.fillStyle = 'rgba(26, 22, 34, 0.52)';
  for (let i = 0; i < 24; i++) {
    const bw = 12 + ((i * 19) % 16);
    const bh = 8 + ((i * 29) % 24);
    const bx0 = (i * 23) % w;
    ctx.fillRect(bx0, h * 0.51 - bh * 0.5, bw, bh);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Single lightweight post-process pass:
// 1. Smooth peripheral radial motion blur (6-tap zoom streak driven by forward speed, swing pull-up & ring boost)
// 2. Unified golden-hour dusk cinematic color grading (cool twilight indigo shadows + warm amber highlights + subtle vignette)
function createCinematicGradePass() {
  return new ShaderPass({
    uniforms: {
      tDiffuse: {value: null},
      uMotionBlur: {value: 0.0},
      uGradeStrength: {value: 1.0}
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse;
      uniform float uMotionBlur;
      uniform float uGradeStrength;
      varying vec2 vUv;

      void main() {
        vec2 center = vec2(0.5, 0.42);
        vec2 delta = vUv - center;
        float dist = length(delta);

        // 1. Peripheral radial motion blur (center hero remains 100% razor sharp!)
        vec3 col;
        if (uMotionBlur > 0.0004) {
          float edgeMask = smoothstep(0.18, 0.76, dist);
          vec2 stepUv = delta * (uMotionBlur * edgeMask * 0.36);
          col  = texture2D(tDiffuse, vUv).rgb * 0.30;
          col += texture2D(tDiffuse, vUv - stepUv * 0.6).rgb * 0.22;
          col += texture2D(tDiffuse, vUv - stepUv * 1.2).rgb * 0.18;
          col += texture2D(tDiffuse, vUv - stepUv * 1.9).rgb * 0.14;
          col += texture2D(tDiffuse, vUv - stepUv * 2.7).rgb * 0.10;
          col += texture2D(tDiffuse, vUv - stepUv * 3.6).rgb * 0.06;
        } else {
          col = texture2D(tDiffuse, vUv).rgb;
        }

        // 2. Golden-hour dusk split-tone Color Grading (cool twilight shadow depth + warm sunset-amber highlights)
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float shadowW = pow(clamp(1.0 - luma, 0.0, 1.0), 1.80);
        float highW = pow(clamp(luma, 0.0, 1.0), 1.55);
        vec3 graded = col
          + vec3(-0.018, 0.002, 0.030) * shadowW
          + vec3(0.038, 0.012, -0.024) * highW;
        // Subtle S-curve contrast & balanced sunset saturation
        graded = (graded - 0.5) * 1.07 + 0.5;
        float gLuma = dot(graded, vec3(0.2126, 0.7152, 0.0722));
        graded = mix(vec3(gLuma), graded, 1.10);
        // Soft cinematic edge vignette
        float vig = 1.0 - smoothstep(0.46, 1.08, dist) * 0.17;
        graded = clamp(graded * vig, 0.0, 1.0);

        col = mix(col, graded, uGradeStrength);
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}

// Create crisp Finish Station banner texture
function createFinishBannerTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#121b2b';
  ctx.fillRect(0, 0, 512, 128);
  const sq = 24;
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#121b2b';
    ctx.fillRect(i * sq, 0, sq, sq);
    ctx.fillStyle = i % 2 === 1 ? '#ffffff' : '#121b2b';
    ctx.fillRect(i * sq, 128 - sq, sq, sq);
  }
  ctx.font = '900 44px system-ui, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffe966';
  ctx.fillText('🏁 终点站 FINISH', 256, 65);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Build a clearcoated metallic PBR 3D car / taxi / bus mesh with HDR headlights & taillights!
function createVehicleMesh(shared) {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: '#2c3d55',
    metalness: 0.72,
    roughness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.35
  });

  const lower = new THREE.Mesh(shared.boxGeo, bodyMat);
  lower.receiveShadow = true;
  group.add(lower);

  const cabin = new THREE.Mesh(shared.boxGeo, shared.carGlassMat);
  group.add(cabin);

  // Four rubber wheels
  const wheels = [];
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Mesh(shared.wheelGeo, shared.tireMat);
    w.rotation.z = Math.PI * 0.5;
    group.add(w);
    wheels.push(w);
  }

  // HDR Emissive Headlights (front) & Red Taillights (rear) -> trigger selective UnrealBloomPass!
  const frontLightL = new THREE.Mesh(shared.boxGeo, shared.headlightMat);
  const frontLightR = new THREE.Mesh(shared.boxGeo, shared.headlightMat);
  const rearLightL = new THREE.Mesh(shared.boxGeo, shared.taillightMat);
  const rearLightR = new THREE.Mesh(shared.boxGeo, shared.taillightMat);
  group.add(frontLightL, frontLightR, rearLightL, rearLightR);

  // Taxi roof sign (toggled per mover.isTaxi)
  const taxiSign = new THREE.Mesh(shared.boxGeo, shared.taxiSignMat);
  group.add(taxiSign);

  return {
    group,
    bodyMat,
    lower,
    cabin,
    wheels,
    frontLightL,
    frontLightR,
    rearLightL,
    rearLightR,
    taxiSign
  };
}

class Swing3DRenderer {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false, // Crisp & fast on mobile/desktop GPU with EffectComposer
      powerPreference: 'high-performance',
      alpha: false
    });
    const isMobile = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 760;
    this.maxDpr = isMobile ? 1.25 : 1.5;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = SCENE_LIGHTING_PRESETS.city.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 290);
    this.scene.fog = new THREE.FogExp2(SCENE_LIGHTING_PRESETS.city.fogColor, SCENE_LIGHTING_PRESETS.city.fogDensity);

    // 1. Sunset IBL Environment via PMREMGenerator + Procedural Equirectangular Sunset Sky Map
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const sunsetEqTex = createSunsetEnvTexture();
    this.envRT = pmrem.fromEquirectangular(sunsetEqTex);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 1.28;
    sunsetEqTex.dispose();
    pmrem.dispose();

    // 2. Three-Point + Hemisphere Lighting Rig (castShadow strictly on primary sunLight)
    this.hemiLight = new THREE.HemisphereLight(
      SCENE_LIGHTING_PRESETS.city.hemiSky,
      SCENE_LIGHTING_PRESETS.city.hemiGround,
      SCENE_LIGHTING_PRESETS.city.hemiIntensity
    );
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(
      SCENE_LIGHTING_PRESETS.city.sunColor,
      SCENE_LIGHTING_PRESETS.city.sunIntensity
    );
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 220;
    const d = 95;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight(
      SCENE_LIGHTING_PRESETS.city.rimColor,
      SCENE_LIGHTING_PRESETS.city.rimIntensity
    );
    this.rimLight.position.set(-24, 26, -125);
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    // 3. Procedural Sunset Sky Dome
    this.skyDome = createSkyDome(SCENE_LIGHTING_PRESETS.city);
    this.scene.add(this.skyDome);

    // 4. Procedural PBR Textures & Shared Uniforms/Materials/Geometries
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy?.() || 4);
    this.asphaltTex = createAsphaltTextures(maxAniso);
    this.sidewalkTex = createSidewalkTextures(maxAniso);
    this.natureTex = createNatureTextures(maxAniso);
    this.buildingTexSets = [0, 1, 2, 3].map(v => createBuildingTextureSet(v, maxAniso));
    this.worldZUniform = {value: 0};
    this.foliageTimeUniform = {value: 0};
    this.foliageWindUniform = {value: 1.0};
    this.tmpColor = new THREE.Color();

    this.shared = {
      boxGeo: new THREE.BoxGeometry(1, 1, 1),
      buildingBoxGeo: new THREE.BoxGeometry(1, 1, 1, 6, 12, 6),
      canyonCliffGeo: new THREE.BoxGeometry(1, 1, 1, 8, 14, 10),
      cylGeo: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
      sphereGeo: new THREE.SphereGeometry(1, 14, 12),
      coneGeo: new THREE.ConeGeometry(0.7, 1, 6),
      wheelGeo: new THREE.CylinderGeometry(0.42, 0.42, 0.34, 10),
      poleGeo: new THREE.CylinderGeometry(0.12, 0.16, 11, 8),
      trunkGeo: new THREE.CylinderGeometry(0.42, 0.68, 1, 10),
      pineConeGeo: new THREE.ConeGeometry(1, 1, 9),
      leafCardGeo: createCrossedLeafGeometry(),
      grassTuftGeo: createGrassTuftGeometry(),
      ringGeo: new THREE.TorusGeometry(3.8, 0.48, 16, 40),
      speedRibbonGeo: new THREE.PlaneGeometry(0.14, 1.0),

      // Asphalt PBR road with procedural noise roughness, tangent-space normalMap & micro-relief displacementMap
      asphaltMat: new THREE.MeshStandardMaterial({
        map: this.asphaltTex.map,
        roughnessMap: this.asphaltTex.roughnessMap,
        normalMap: this.asphaltTex.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        displacementMap: this.asphaltTex.displacementMap,
        displacementScale: 0.14,
        displacementBias: -0.07,
        roughness: 1.0, // Driven per-pixel by roughnessMap (0.58-0.92 organic asphalt noise)
        metalness: 0.08,
        envMapIntensity: 0.85
      }),
      sidewalkMat: new THREE.MeshStandardMaterial({
        map: this.sidewalkTex.map,
        roughnessMap: this.sidewalkTex.roughnessMap,
        bumpMap: this.sidewalkTex.bumpMap,
        bumpScale: 0.10,
        roughness: 1.0,
        metalness: 0.05
      }),
      forestFloorMat: new THREE.MeshStandardMaterial({
        map: this.natureTex.forestFloorMap,
        displacementMap: this.natureTex.forestDisplacementMap,
        displacementScale: 0.55,
        displacementBias: -0.25,
        roughness: 0.94,
        metalness: 0.02
      }),
      waterMat: new THREE.MeshPhysicalMaterial({
        color: '#1b89a8',
        bumpMap: this.natureTex.waterBump,
        bumpScale: 0.18,
        roughness: 0.10,
        metalness: 0.12,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.75
      }),
      cloudFloorMat: new THREE.MeshStandardMaterial({
        color: '#eef4fc',
        roughness: 0.92,
        metalness: 0.0
      }),
      roofMat: new THREE.MeshStandardMaterial({
        color: '#3f444c',
        roughness: 0.85,
        metalness: 0.14
      }),
      metalDarkMat: new THREE.MeshStandardMaterial({
        color: '#252c36',
        roughness: 0.34,
        metalness: 0.82
      }),
      carGlassMat: new THREE.MeshPhysicalMaterial({
        color: '#101a28',
        metalness: 0.20,
        roughness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.8
      }),
      tireMat: new THREE.MeshStandardMaterial({
        color: '#16181c',
        roughness: 0.92,
        metalness: 0.04
      }),
      // HDR Emissive materials (> 1.0 triggers selective UnrealBloomPass!)
      headlightMat: new THREE.MeshStandardMaterial({
        color: '#fff8e0',
        emissive: '#fff0c4',
        emissiveIntensity: 3.6,
        roughness: 0.15
      }),
      taillightMat: new THREE.MeshStandardMaterial({
        color: '#ff382e',
        emissive: '#ff1f14',
        emissiveIntensity: 4.2,
        roughness: 0.15
      }),
      taxiSignMat: new THREE.MeshStandardMaterial({
        color: '#ffe066',
        emissive: '#ffcb38',
        emissiveIntensity: 2.5,
        roughness: 0.2
      }),
      lampGlowMat: new THREE.MeshStandardMaterial({
        color: '#ffe4ad',
        emissive: '#ffaa44',
        emissiveIntensity: 2.1,
        roughness: 0.22
      }),
      ringMat: new THREE.MeshStandardMaterial({
        color: '#ffba2c',
        emissive: '#f07610',
        emissiveIntensity: 1.12,
        metalness: 0.88,
        roughness: 0.20,
        envMapIntensity: 1.25
      }),
      barkMat: new THREE.MeshStandardMaterial({
        map: this.natureTex.barkMap,
        bumpMap: this.natureTex.barkBump,
        bumpScale: 0.42,
        roughness: 0.94,
        metalness: 0.02
      }),
      pineMat: applyInstancedFoliageWind(new THREE.MeshStandardMaterial({
        map: this.natureTex.pineMap,
        bumpMap: this.natureTex.pineBump,
        bumpScale: 0.35,
        roughness: 0.88,
        metalness: 0.02
      }), {
        timeUniform: this.foliageTimeUniform,
        windUniform: this.foliageWindUniform,
        swayAmp: 0.18,
        sssHex: '#98a846',
        cacheKey: 'instanced-pine-wind-v1'
      }),
      streetLeafMat: applyInstancedFoliageWind(new THREE.MeshStandardMaterial({
        map: this.natureTex.leafMap,
        alphaTest: 0.34,
        side: THREE.DoubleSide,
        roughness: 0.84,
        metalness: 0.02
      }), {
        timeUniform: this.foliageTimeUniform,
        windUniform: this.foliageWindUniform,
        swayAmp: 0.26,
        sssHex: '#d49a3a',
        cacheKey: 'instanced-leaf-wind-v1'
      }),
      shrubMat: applyInstancedFoliageWind(new THREE.MeshStandardMaterial({
        map: this.natureTex.grassTuftMap,
        alphaTest: 0.30,
        side: THREE.DoubleSide,
        roughness: 0.82,
        metalness: 0.02
      }), {
        timeUniform: this.foliageTimeUniform,
        windUniform: this.foliageWindUniform,
        swayAmp: 0.38,
        sssHex: '#c8a642',
        cacheKey: 'instanced-shrub-wind-v1'
      }),
      medianMat: new THREE.MeshStandardMaterial({
        color: '#34422c',
        roughness: 0.92,
        metalness: 0.02
      }),
      // Stratified Canyon Cliff PBR material with World-Space Triplanar Mapping + Deep Crag Vertex Displacement
      rockMat: applyTriplanarDisplacement(new THREE.MeshStandardMaterial({
        map: this.natureTex.rockMap,
        normalMap: this.natureTex.rockNormalMap,
        normalScale: new THREE.Vector2(1.45, 1.45),
        displacementMap: this.natureTex.rockDisplacementMap,
        roughness: 0.88,
        metalness: 0.04
      }), {
        scale: 1 / 22,
        dispScale: 2.6,
        dispBias: -1.15,
        sharpness: 4.5,
        worldZUniform: this.worldZUniform,
        cacheKey: 'triplanar-canyon-rock-v1'
      }),
      cloudMat: new THREE.MeshStandardMaterial({
        color: '#f8fbff',
        roughness: 0.88,
        metalness: 0.02
      }),
      spireMat: new THREE.MeshStandardMaterial({
        color: '#ffd966',
        emissive: '#ffb830',
        emissiveIntensity: 0.55,
        metalness: 0.88,
        roughness: 0.20
      }),
      beaconMat: new THREE.MeshStandardMaterial({
        color: '#ff3b30',
        emissive: '#ff241a',
        emissiveIntensity: 3.0,
        roughness: 0.2
      }),
      // Tapered additive 3D airflow speed-line ribbon shader (zero shadows, strictly wind streaks)
      speedLineMat: new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        fog: false,
        uniforms: {
          uColor: {value: new THREE.Color('#ffd9a6')},
          uOpacity: {value: 0.0}
        },
        vertexShader: /* glsl */`
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */`
          uniform vec3 uColor;
          uniform float uOpacity;
          varying vec2 vUv;
          void main() {
            float along = sin(vUv.y * 3.14159265);
            float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
            float a = pow(along, 1.45) * pow(across, 1.8) * uOpacity;
            if (a < 0.004) discard;
            gl_FragColor = vec4(uColor, a);
          }
        `
      })
    };
    this.shared.speedRibbonGeo.rotateX(Math.PI * 0.5);

    // 4 PBR Skyscraper Facade Materials — MeshPhysicalMaterial with World-Space Triplanar + Architectural Relief Displacement
    this.buildingMats = this.buildingTexSets.map((set, idx) => applyTriplanarDisplacement(new THREE.MeshPhysicalMaterial({
      map: set.map,
      roughnessMap: set.roughnessMap,
      metalnessMap: set.metalnessMap,
      normalMap: set.normalMap,
      displacementMap: set.displacementMap,
      normalScale: new THREE.Vector2(set.glass ? 1.35 : 1.40, set.glass ? 1.35 : 1.40),
      roughness: 1.0, // Per-pixel driven by roughnessMap (glass ~0.04-0.11, mullions ~0.40, stone/brick ~0.85)
      metalness: 1.0, // Per-pixel driven by metalnessMap (glass ~0.77-0.92, stone/brick ~0.04-0.06)
      clearcoat: set.glass ? 0.88 : 0.45,
      clearcoatRoughness: set.glass ? 0.06 : 0.10,
      reflectivity: 0.95,
      envMapIntensity: set.glass ? 1.85 : 1.35
    }), {
      scale: 1 / 28,
      dispScale: set.glass ? 0.36 : 0.48,
      dispBias: set.glass ? -0.18 : -0.24,
      sharpness: 8.0,
      worldZUniform: this.worldZUniform,
      cacheKey: `triplanar-building-${idx}`
    }));

    // 5. Ground Road, Sidewalks, Landscaped Median, Stream/River & Cloud Deck (subdivided for vertex displacement!)
    this.asphaltTex.map.repeat.y = 6;
    this.asphaltTex.roughnessMap.repeat.y = 6;
    this.asphaltTex.normalMap.repeat.y = 6;
    this.asphaltTex.displacementMap.repeat.y = 6;
    this.sidewalkTex.map.repeat.y = 10;
    this.sidewalkTex.roughnessMap.repeat.y = 10;
    this.sidewalkTex.bumpMap.repeat.y = 10;

    this.roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(CANYON_HALF_W * 1.62, 270, 20, 48), this.shared.asphaltMat);
    this.roadMesh.rotation.x = -Math.PI * 0.5;
    this.roadMesh.position.set(0, 0, -120);
    this.roadMesh.receiveShadow = true;
    this.scene.add(this.roadMesh);

    this.sidewalkL = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.45, 270), this.shared.sidewalkMat);
    this.sidewalkL.position.set(-CANYON_HALF_W * 0.96, 0.22, -120);
    this.sidewalkL.receiveShadow = true;
    this.sidewalkR = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.45, 270), this.shared.sidewalkMat);
    this.sidewalkR.position.set(CANYON_HALF_W * 0.96, 0.22, -120);
    this.sidewalkR.receiveShadow = true;
    this.scene.add(this.sidewalkL, this.sidewalkR);

    this.medianMesh = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.36, 270), this.shared.medianMat);
    this.medianMesh.position.set(0, 0.18, -120);
    this.medianMesh.receiveShadow = true;
    this.scene.add(this.medianMesh);

    this.streamMesh = new THREE.Mesh(new THREE.PlaneGeometry(16, 270), this.shared.waterMat);
    this.streamMesh.rotation.x = -Math.PI * 0.5;
    this.streamMesh.position.set(0, 0.08, -120);
    this.streamMesh.receiveShadow = true;
    this.streamMesh.visible = false;
    this.scene.add(this.streamMesh);

    // 6. InstancedMesh Batches (triplanar displaced skyscrapers & canyon cliffs + GPU-instanced foliage!)
    const makeInst = (geo, mat, maxCount, receiveShadow = false, castShadow = false) => {
      const inst = new THREE.InstancedMesh(geo, mat, maxCount);
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.frustumCulled = false;
      inst.receiveShadow = receiveShadow;
      inst.castShadow = castShadow;
      inst.count = 0;
      this.scene.add(inst);
      return inst;
    };

    this.buildingInsts = this.buildingMats.map(mat => makeInst(this.shared.buildingBoxGeo, mat, 24, true, true));
    this.canyonWallInst = makeInst(this.shared.canyonCliffGeo, this.shared.rockMat, 24, true, true);

    // Batched city rooftops, stepped setback crowns, rooftop antennas, HVAC, beacons, clouds, spires,
    // cylindrical redwood trunks + wind-swaying pine tiers + GPU-instanced volumetric canopy & undergrowth foliage!
    this.roofInst = makeInst(this.shared.boxGeo, this.shared.roofMat, 24, true);
    this.setbackInst = makeInst(this.shared.buildingBoxGeo, this.buildingMats[0], 24, true);
    this.hvacInst = makeInst(this.shared.boxGeo, this.shared.metalDarkMat, 24);
    this.antennaInst = makeInst(this.shared.cylGeo, this.shared.metalDarkMat, 24);
    this.beaconInst = makeInst(this.shared.sphereGeo, this.shared.beaconMat, 24);
    this.crownInst = makeInst(this.shared.sphereGeo, this.shared.cloudMat, 48);
    this.spireInst = makeInst(this.shared.coneGeo, this.shared.spireMat, 24);
    this.forestTrunkInst = makeInst(this.shared.trunkGeo, this.shared.barkMat, 24, true, true);
    this.forestPineInst = makeInst(this.shared.pineConeGeo, this.shared.pineMat, 96, true);
    this.forestFoliageInst = makeInst(this.shared.leafCardGeo, this.shared.streetLeafMat, 160);
    this.streetTreeTrunkInst = makeInst(this.shared.trunkGeo, this.shared.barkMat, 40);
    this.streetTreeCrownInst = makeInst(this.shared.leafCardGeo, this.shared.streetLeafMat, 180);
    this.shrubInst = makeInst(this.shared.grassTuftGeo, this.shared.shrubMat, 220);

    // Batched distant skyline backdrop silhouettes (6 towers -> 1 draw call at Z = -235)
    this.tmpObj = new THREE.Object3D();
    this.skylineInst = new THREE.InstancedMesh(this.shared.boxGeo, this.buildingMats[0], 6);
    this.skylineInst.frustumCulled = false;
    const skySpecs = [[-62, 126, 22], [-40, 152, 22], [-23, 84, 18], [23, 90, 18], [42, 158, 22], [64, 120, 20]];
    skySpecs.forEach(([sx, sh, sw], idx) => {
      this.tmpObj.position.set(sx, sh * 0.5, -235);
      this.tmpObj.rotation.set(0, 0, 0);
      this.tmpObj.scale.set(sw, sh, 18);
      this.tmpObj.updateMatrix();
      this.skylineInst.setMatrixAt(idx, this.tmpObj.matrix);
    });
    this.skylineInst.instanceMatrix.needsUpdate = true;
    this.scene.add(this.skylineInst);

    // Batched roadside streetlamps (16 lamps × 3 parts -> 3 draw calls total!)
    this.lampPoleInst = makeInst(this.shared.poleGeo, this.shared.metalDarkMat, 16);
    this.lampArmInst = makeInst(this.shared.boxGeo, this.shared.metalDarkMat, 16);
    this.lampGlobeInst = makeInst(this.shared.boxGeo, this.shared.lampGlowMat, 16);

    // Vehicle / mover pool (non-city movers: canyon rafts / forest boulders / cloud gliders)
    this.vehiclePool = [];
    for (let i = 0; i < 16; i++) {
      const v = createVehicleMesh(this.shared);
      v.group.visible = false;
      this.scene.add(v.group);
      this.vehiclePool.push(v);
    }

    // Batched aerial golden torus rings (8 rings -> 1 draw call!)
    this.ringInst = makeInst(this.shared.ringGeo, this.shared.ringMat, 8);
    // Batched 3D peripheral kinetic wind speed-line ribbons (24 ribbons -> 1 draw call, zero snow/particles)
    this.speedLineInst = makeInst(this.shared.speedRibbonGeo, this.shared.speedLineMat, 24);
    this.speedLineInst.renderOrder = 4;

    // Launch platform + 3D Finish Station Portal (reuse single finishBannerTex)
    this.launchPlatform = new THREE.Mesh(this.shared.boxGeo, this.shared.roofMat);
    this.launchPlatform.receiveShadow = true;
    this.scene.add(this.launchPlatform);

    this.finishGroup = new THREE.Group();
    const fTowerL = new THREE.Mesh(this.shared.boxGeo, this.shared.metalDarkMat);
    fTowerL.scale.set(3.2, 92, 3.6);
    fTowerL.position.set(-CANYON_HALF_W * 0.92, 46, 0);
    const fTowerR = new THREE.Mesh(this.shared.boxGeo, this.shared.metalDarkMat);
    fTowerR.scale.set(3.2, 92, 3.6);
    fTowerR.position.set(CANYON_HALF_W * 0.92, 46, 0);
    const fStripL = new THREE.Mesh(this.shared.boxGeo, this.shared.ringMat);
    fStripL.scale.set(0.9, 92, 4.0);
    fStripL.position.set(-CANYON_HALF_W * 0.92, 46, 0);
    const fStripR = new THREE.Mesh(this.shared.boxGeo, this.shared.ringMat);
    fStripR.scale.set(0.9, 92, 4.0);
    fStripR.position.set(CANYON_HALF_W * 0.92, 46, 0);
    this.finishBannerTex = createFinishBannerTexture();
    const fBannerMat = new THREE.MeshStandardMaterial({
      map: this.finishBannerTex,
      emissive: '#ffffff',
      emissiveMap: this.finishBannerTex,
      emissiveIntensity: 0.65,
      roughness: 0.35
    });
    const fBanner = new THREE.Mesh(this.shared.boxGeo, fBannerMat);
    fBanner.scale.set(CANYON_HALF_W * 1.9, 10.5, 2.2);
    fBanner.position.set(0, 84, 0);
    const fCurtainMat = new THREE.MeshStandardMaterial({
      color: '#5ee8ff',
      emissive: '#ffe066',
      emissiveIntensity: 0.9,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide
    });
    const fCurtain = new THREE.Mesh(new THREE.PlaneGeometry(CANYON_HALF_W * 1.8, 78), fCurtainMat);
    fCurtain.position.set(0, 39, 0);
    this.finishGroup.add(fTowerL, fTowerR, fStripL, fStripR, fBanner, fCurtain);
    this.finishGroup.visible = false;
    this.scene.add(this.finishGroup);

    // Hero meshes (P1 & P2) reusing one shared sculpted geometry pool + 3-tone PBR weave materials
    this.heroGeos = createHeroGeometrySet();
    this.heroes = [createHeroMesh(0, maxAniso, this.heroGeos), createHeroMesh(1, maxAniso, this.heroGeos)];
    for (const h of this.heroes) {
      h.root.visible = false;
      this.scene.add(h.root, h.leftRopeMesh, h.rightRopeMesh);
    }

    // 7. Lean Post-Processing Pipeline: RenderPass -> Half-Res Selective Bloom -> ACES OutputPass -> Color Grade + Radial Motion Blur
    const targetType = this.renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.renderTarget = new THREE.WebGLRenderTarget(640, 360, {type: targetType});
    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(320, 180),
      SCENE_LIGHTING_PRESETS.city.bloomStrength,
      SCENE_LIGHTING_PRESETS.city.bloomRadius,
      SCENE_LIGHTING_PRESETS.city.bloomThreshold
    );
    this.outputPass = new OutputPass();
    this.gradePass = createCinematicGradePass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.gradePass);

    this.activeEnv = '';
    this.width = 0;
    this.height = 0;
    this.baseFov = 58;
    this.currentFov = 58;
    this.smoothMotionBlur = 0;
    this.tmpA = new THREE.Vector3();
    this.tmpB = new THREE.Vector3();
    this.tmpDir = new THREE.Vector3();
    this.tmpUp = new THREE.Vector3(0, 1, 0);

    // Vision PCG 3D world pivot & local-space camera proxy (used when env is vpcg_*)
    this.visionPivot = new THREE.Group();
    this.visionPivot.visible = false;
    this.scene.add(this.visionPivot);
    this.visionCam = new THREE.PerspectiveCamera(58, 16 / 9, 0.3, 950);
    this.visionHandle = null;
    this.visionRequestedEnv = '';
    this.visionActiveEnv = '';
    this.visionProgress = 0;
    this.visionError = '';
    this.visionSeq = 0;
    this.visionSmoothGroundY = null;
    this.lastRiverReflectAt = -10;
  }

  ensureVisionWorld(envId) {
    if (!isVisionPcgEnv(envId)) return;
    if (this.visionRequestedEnv === envId && (this.visionHandle || !this.visionError)) return;
    this.visionRequestedEnv = envId;
    this.visionError = '';
    this.visionProgress = 0;
    const seq = ++this.visionSeq;

    loadVisionWorld(envId, {
      onProgress: p => {
        if (seq === this.visionSeq) this.visionProgress = p;
      }
    }).then(handle => {
      if (seq !== this.visionSeq || !instance) {
        handle.dispose();
        return;
      }
      this.clearVisionWorld();
      this.visionHandle = handle;
      this.visionActiveEnv = envId;
      this.visionSmoothGroundY = null;
      this.lastRiverReflectAt = -10;
      this.visionPivot.add(handle.world);
      this.scene.add(handle.sky);
      this.activeEnv = ''; // re-apply exact Vision PCG lighting preset on next render
    }).catch(err => {
      if (seq === this.visionSeq) {
        this.visionError = err?.message || '3D 场景载入失败';
      }
    });
  }

  clearVisionWorld() {
    if (this.visionHandle) {
      this.visionHandle.world?.removeFromParent?.();
      this.visionHandle.sky?.removeFromParent?.();
      this.visionHandle.dispose();
      this.visionHandle = null;
      this.visionActiveEnv = '';
    }
    this.visionPivot.visible = false;
  }

  applyEnvPreset(env) {
    const isVpcg = isVisionPcgEnv(env);
    if (isVpcg) this.ensureVisionWorld(env);
    const vpcgReady = isVpcg && this.visionHandle && this.visionActiveEnv === env;
    const envKey = isVpcg ? (vpcgReady ? env : env + ':loading') : env;
    if (this.activeEnv === envKey) return;
    this.activeEnv = envKey;

    if (vpcgReady) {
      const m = this.visionHandle.meta;
      this.renderer.toneMappingExposure = m.exposure;
      this.scene.fog.color.setHex(m.fogColor);
      this.scene.fog.density = 0.0026;
      this.sunLight.color.setHex(m.sunColor);
      this.sunLight.intensity = m.sunIntensity;
      this.hemiLight.color.setHex(m.hemiSky);
      this.hemiLight.groundColor.setHex(m.hemiGround);
      this.hemiLight.intensity = m.hemiIntensity;
      this.rimLight.color.setHex(m.sunColor);
      this.rimLight.intensity = 0.45;
      this.bloomPass.strength = 0.24;
      this.bloomPass.radius = 0.36;
      this.bloomPass.threshold = 1.25;

      this.skyDome.visible = false;
      this.roadMesh.visible = false;
      this.sidewalkL.visible = false;
      this.sidewalkR.visible = false;
      this.medianMesh.visible = false;
      this.streamMesh.visible = false;
      this.skylineInst.visible = false;
      this.visionPivot.visible = true;
      if (this.visionHandle?.sky) this.visionHandle.sky.visible = true;
      this.camera.far = 920;
      this.camera.updateProjectionMatrix();
      return;
    }

    this.visionPivot.visible = false;
    if (this.visionHandle?.sky) this.visionHandle.sky.visible = false;
    this.camera.far = 420;
    this.camera.updateProjectionMatrix();
    this.skyDome.visible = true;
    this.roadMesh.visible = true;
    const fallbackEnv = isVpcg ? 'forest' : env;
    const p = SCENE_LIGHTING_PRESETS[fallbackEnv] || SCENE_LIGHTING_PRESETS.city;
    this.renderer.toneMappingExposure = p.exposure;
    this.scene.fog.color.set(p.fogColor);
    this.scene.fog.density = p.fogDensity;
    this.sunLight.color.set(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.hemiLight.color.set(p.hemiSky);
    this.hemiLight.groundColor.set(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    this.rimLight.color.set(p.rimColor);
    this.rimLight.intensity = p.rimIntensity;
    this.bloomPass.strength = p.bloomStrength;
    this.bloomPass.radius = p.bloomRadius;
    this.bloomPass.threshold = p.bloomThreshold;

    this.skyDome.material.uniforms.uTop.value.set(p.skyTop);
    this.skyDome.material.uniforms.uMid.value.set(p.skyMid);
    this.skyDome.material.uniforms.uHorizon.value.set(p.skyHorizon);
    this.skyDome.material.uniforms.uSunDir.value.set(fallbackEnv === 'city' ? -0.24 : p.sunPos[0] * 0.008, fallbackEnv === 'city' ? 0.13 : 0.24, -0.96).normalize();

    // Swap ground materials per scene
    if (fallbackEnv === 'city') {
      this.roadMesh.material = this.shared.asphaltMat;
      this.sidewalkL.visible = true;
      this.sidewalkR.visible = true;
      this.sidewalkL.material = this.shared.sidewalkMat;
      this.sidewalkR.material = this.shared.sidewalkMat;
      this.medianMesh.visible = true;
      this.streamMesh.visible = false;
      this.skylineInst.visible = true;
    } else if (fallbackEnv === 'forest') {
      this.roadMesh.material = this.shared.forestFloorMat;
      this.sidewalkL.visible = false;
      this.sidewalkR.visible = false;
      this.medianMesh.visible = false;
      this.streamMesh.visible = true;
      this.skylineInst.visible = false;
    } else if (fallbackEnv === 'canyon') {
      this.roadMesh.material = this.shared.waterMat;
      this.sidewalkL.visible = true;
      this.sidewalkR.visible = true;
      this.sidewalkL.material = this.shared.rockMat;
      this.sidewalkR.material = this.shared.rockMat;
      this.medianMesh.visible = false;
      this.streamMesh.visible = false;
      this.skylineInst.visible = false;
    } else {
      this.roadMesh.material = this.shared.cloudFloorMat;
      this.sidewalkL.visible = false;
      this.sidewalkR.visible = false;
      this.medianMesh.visible = false;
      this.streamMesh.visible = false;
      this.skylineInst.visible = false;
    }
  }

  resize(w, h) {
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(Math.max(1, Math.floor(w * dpr * 0.5)), Math.max(1, Math.floor(h * dpr * 0.5)));
    this.camera.aspect = w / Math.max(1, h);
    this.baseFov = w < h ? 68 : 58;
    this.currentFov = this.baseFov;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
  }

  render(ctx, w, h, g) {
    this.resize(w, h);
    this.applyEnvPreset(g.env);

    const isVpcg = isVisionPcgEnv(g.env);
    const vpcgReady = Boolean(isVpcg && this.visionHandle && this.visionActiveEnv === g.env);
    const fallbackEnv = isVpcg ? 'forest' : g.env;
    const preset = SCENE_LIGHTING_PRESETS[fallbackEnv] || SCENE_LIGHTING_PRESETS.city;

    // Subtle dynamic FOV stretch & peripheral radial motion blur on swing pull-up / fast flight / ring pass / dive
    const anyPulling = g.heroes.some(hr => !hr.crashed && (hr.leftRope.active || hr.rightRope.active));
    const speedFrac = clamp((g.vz - 28) / 22, 0, 1);
    const ringBoost = clamp((g.ringBoostTimer || 0) / 0.50, 0, 1);
    const diveFrac = clamp((-g.camVy - 9) / 20, 0, 0.55);
    const targetFov = this.baseFov + clamp(speedFrac * 5.6 + ringBoost * 5.4 + diveFrac * 2.4, 0, 9.5);
    this.currentFov += (targetFov - this.currentFov) * 0.14;
    if (Math.abs(this.camera.fov - this.currentFov) > 0.04) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
    const burstFactor = clamp(
      speedFrac * (anyPulling ? 0.68 : 0.28) + diveFrac * 0.42 + ringBoost * 0.95,
      0,
      1
    );
    const targetBlur = burstFactor * 0.017;
    this.smoothMotionBlur += (targetBlur - this.smoothMotionBlur) * 0.18;
    if (this.gradePass) {
      this.gradePass.uniforms.uMotionBlur.value = this.smoothMotionBlur > 0.0004 ? this.smoothMotionBlur : 0.0;
      this.gradePass.uniforms.uGradeStrength.value = vpcgReady ? 0.35 : (fallbackEnv === 'city' ? 1.0 : 0.65);
    }

    const camX = g.camX * CANYON_HALF_W * 0.85;
    const camY = Math.max(8, g.camAlt + 2.4);
    this.camera.position.set(camX, camY, 2.5);
    const lookY = clamp(camY - 1.4 + g.camVy * 0.10, 5, 92);
    this.camera.lookAt(camX * 0.65, lookY, -78);

    const pushInst = (inst, idx, x, y, z, sx, sy, sz, ry = 0) => {
      this.tmpObj.position.set(x, y, z);
      this.tmpObj.rotation.set(0, ry, 0);
      this.tmpObj.scale.set(sx, sy, sz);
      this.tmpObj.updateMatrix();
      inst.setMatrixAt(idx, this.tmpObj.matrix);
    };
    const commitInst = (inst, count) => {
      inst.count = count;
      inst.visible = count > 0;
      if (count > 0) inst.instanceMatrix.needsUpdate = true;
    };

    if (vpcgReady) {
      // Transform the official Vision PCG 128x128m 3D world smoothly along its scenic loop beneath the swinging heroes
      const wh = this.visionHandle;
      const scale = 1.35;
      const pt = sampleScenicTrack(wh.size, g.worldZ * 0.45, 0, wh.sampleHeight);
      if (this.visionSmoothGroundY === null) this.visionSmoothGroundY = pt.groundY;
      else this.visionSmoothGroundY += (pt.groundY - this.visionSmoothGroundY) * 0.14;

      const yaw = Math.atan2(pt.dirX, -pt.dirZ);
      const c = Math.cos(yaw), s = Math.sin(yaw);
      const rx = (pt.x * c + pt.z * s) * scale;
      const rz = (-pt.x * s + pt.z * c) * scale;
      this.visionPivot.scale.setScalar(scale);
      this.visionPivot.rotation.set(0, yaw, 0);
      this.visionPivot.position.set(-rx, -this.visionSmoothGroundY * scale, HERO_Z - rz);
      this.visionPivot.updateMatrixWorld(true);

      // Sync local-space camera proxy so Vision PCG grass bands, water shaders & distance LOD track the hero accurately
      const localCamAlt = this.visionSmoothGroundY + (camY / scale);
      this.visionCam.aspect = this.camera.aspect;
      this.visionCam.fov = this.camera.fov;
      this.visionCam.position.set(
        pt.x + pt.rightX * (camX / scale) - pt.dirX * ((2.5 - HERO_Z) / scale),
        localCamAlt,
        pt.z + pt.rightZ * (camX / scale) - pt.dirZ * ((2.5 - HERO_Z) / scale)
      );
      this.visionCam.lookAt(
        pt.x + pt.dirX * 32,
        Math.max(this.visionSmoothGroundY + 2, localCamAlt - 3),
        pt.z + pt.dirZ * 32
      );
      this.visionCam.updateMatrixWorld(true);
      wh.update(this.visionCam, g.elapsed, true, 1);

      const sp = wh.meta.sunPos;
      const sx = (sp[0] * c + sp[2] * s) * 140;
      const sz = (-sp[0] * s + sp[2] * c) * 140;
      this.sunLight.position.set(camX + sx, camY + sp[1] * 140, -55 + sz);
      this.sunLight.target.position.set(camX, 0, -55);
      this.sunLight.target.updateMatrixWorld();
      this.rimLight.position.set(camX - 20, camY + 18, -110);
      this.rimLight.target.position.set(camX, camY - 2, HERO_Z);
      this.rimLight.target.updateMatrixWorld();

      if (g.elapsed - this.lastRiverReflectAt > 1.2) {
        this.lastRiverReflectAt = g.elapsed;
        wh.reflectRiver(this.scene, this.camera, this.renderer);
      }

      // Hide procedural canyon props, instanced foliage & vehicles when Vision PCG world is active
      for (let b = 0; b < this.buildingInsts.length; b++) commitInst(this.buildingInsts[b], 0);
      commitInst(this.canyonWallInst, 0);
      commitInst(this.roofInst, 0);
      commitInst(this.setbackInst, 0);
      commitInst(this.hvacInst, 0);
      commitInst(this.antennaInst, 0);
      commitInst(this.beaconInst, 0);
      commitInst(this.forestTrunkInst, 0);
      commitInst(this.forestPineInst, 0);
      commitInst(this.forestFoliageInst, 0);
      commitInst(this.crownInst, 0);
      commitInst(this.spireInst, 0);
      commitInst(this.lampPoleInst, 0);
      commitInst(this.lampArmInst, 0);
      commitInst(this.lampGlobeInst, 0);
      commitInst(this.streetTreeTrunkInst, 0);
      commitInst(this.streetTreeCrownInst, 0);
      commitInst(this.shrubInst, 0);
      for (let i = 0; i < this.vehiclePool.length; i++) this.vehiclePool[i].group.visible = false;
    } else {
      // Update world-space Triplanar scroll anchor & GPU foliage wind uniforms
      this.worldZUniform.value = g.worldZ;
      this.foliageTimeUniform.value = g.elapsed;
      this.foliageWindUniform.value = 0.75 + speedFrac * 1.15 + ringBoost * 0.65;

      // Keep sky dome, directional shadow frustum & dusk horizon rim light anchored to camera
      this.skyDome.position.set(camX, camY * 0.3, -10);
      this.sunLight.position.set(camX + preset.sunPos[0], camY + preset.sunPos[1], -55 + preset.sunPos[2]);
      this.sunLight.target.position.set(camX, 0, -55);
      this.sunLight.target.updateMatrixWorld();
      this.rimLight.position.set(camX - 26, camY + 14, -125);
      this.rimLight.target.position.set(camX, camY - 2, HERO_Z);
      this.rimLight.target.updateMatrixWorld();

      // Lock road, sidewalk, and forest floor UV & displacement coordinates 1:1 with worldZ
      const roadScroll = (g.worldZ / 45) % 1;        // 270m / repeatY(6) = 45m per tile
      this.asphaltTex.map.offset.y = roadScroll;
      this.asphaltTex.roughnessMap.offset.y = roadScroll;
      this.asphaltTex.normalMap.offset.y = roadScroll;
      this.asphaltTex.displacementMap.offset.y = roadScroll;
      const sidewalkScroll = (g.worldZ / 27) % 1;    // 270m / repeatY(10) = 27m per tile
      this.sidewalkTex.map.offset.y = sidewalkScroll;
      this.sidewalkTex.roughnessMap.offset.y = sidewalkScroll;
      this.sidewalkTex.bumpMap.offset.y = sidewalkScroll;
      const forestScroll = (g.worldZ / 16.875) % 1;
      this.natureTex.forestFloorMap.offset.y = forestScroll;
      this.natureTex.forestDisplacementMap.offset.y = forestScroll;
      this.natureTex.waterBump.offset.y = (forestScroll + g.elapsed * 0.06) % 1;

      const setInstTint = (inst, idx, h, s, l) => {
        this.tmpColor.setHSL(h, s, l);
        inst.setColorAt(idx, this.tmpColor);
      };

      // 1. Sync Batched Skyscrapers / Cylindrical Redwoods + Layered Pines / Canyon Cliffs / Cloud Pillars
      const bCounts = [0, 0, 0, 0];
      let canyonWallN = 0;
      let roofN = 0, setbackN = 0, hvacN = 0, antennaN = 0, beaconN = 0;
      let forestTrunkN = 0, forestPineN = 0, forestFoliageN = 0, crownN = 0, spireN = 0;
      const propLimit = Math.min(24, g.props.length);
      for (let i = 0; i < propLimit; i++) {
        const prop = g.props[i];
        if (!prop) continue;
        const relZ = (prop.z + prop.depth * 0.5) - g.worldZ;
        if (relZ < -26 || relZ > 225) continue;
        const s = prop.side;
        const wallW = 24;
        const innerEdge = CANYON_HALF_W * (1.02 + prop.setback * 0.04);
        const px = s * (innerEdge + wallW * 0.5);
        const pz = -relZ;

        if (fallbackEnv === 'city') {
          const bIdx = Math.floor(prop.seed) % this.buildingInsts.length;
          if (bCounts[bIdx] < 24) {
            pushInst(this.buildingInsts[bIdx], bCounts[bIdx]++, px, prop.height * 0.5, pz, wallW, prop.height, prop.depth);
          }

          pushInst(this.roofInst, roofN++, px, prop.height + 0.6, pz, wallW + 0.6, 1.2, prop.depth + 0.6);
          pushInst(this.hvacInst, hvacN++, px - s * 4.5, prop.height + 2.4, pz, 5.5, 3.2, 6.2);

          // Stepped Manhattan setback upper crown + slender rooftop radio spire on taller towers!
          if (prop.height > 108 && setbackN < 24) {
            const sh = 16 + (Math.floor(prop.seed) % 14);
            pushInst(this.setbackInst, setbackN++, px + s * 2.0, prop.height + sh * 0.5, pz, wallW * 0.62, sh, prop.depth * 0.64);
            if (prop.height > 125 && antennaN < 24) {
              pushInst(this.antennaInst, antennaN++, px + s * 2.0, prop.height + sh + 11, pz, 0.55, 22, 0.55);
            }
          }
          if (prop.height > 125 && Math.sin(g.elapsed * 4.5 + prop.seed) > 0.1) {
            pushInst(this.beaconInst, beaconN++, px - s * 5.0, prop.height + 4.8, pz, 0.55, 0.55, 0.55);
          }
        } else if (fallbackEnv === 'forest') {
          // Real cylindrical tapered redwood trunks + 4 stacked textured pine tiers + volumetric instanced foliage clusters!
          const tx = s * (innerEdge + 4.2);
          const th = prop.height * 0.92;
          if (forestTrunkN < 24) {
            pushInst(this.forestTrunkInst, forestTrunkN++, tx, th * 0.5, pz, 5.6, th, 5.6, prop.seed);
          }
          const tiers = [
            {y: 0.44, r: 14.5, h: 24},
            {y: 0.62, r: 12.2, h: 22},
            {y: 0.78, r: 9.8, h: 20},
            {y: 0.93, r: 6.8, h: 18}
          ];
          for (let t = 0; t < tiers.length && forestPineN < 96; t++) {
            const tier = tiers[t];
            const jx = (t % 2 === 0 ? -1.4 : 1.1) * s;
            pushInst(this.forestPineInst, forestPineN++, tx + jx, th * tier.y, pz, tier.r, tier.h, tier.r, prop.seed + t * 0.9);
          }
          // Volumetric instanced sunlit canopy boughs around lower/mid redwood heights
          for (let b = 0; b < 5 && forestFoliageN < 160; b++) {
            const ang = prop.seed * 1.7 + b * 1.25;
            const rad = 5.2 + (b % 3) * 3.1;
            const fy = th * (0.28 + b * 0.13);
            const fsc = 5.4 + ((b * 13 + Math.floor(prop.seed)) % 4) * 1.1;
            const idx = forestFoliageN++;
            pushInst(this.forestFoliageInst, idx, tx - s * 3.0 + Math.cos(ang) * rad, fy, pz + Math.sin(ang) * rad, fsc, fsc * 0.82, fsc, ang);
            setInstTint(this.forestFoliageInst, idx, 0.27 + (b % 3) * 0.025, 0.44, 0.46 + (b % 2) * 0.08);
          }
        } else if (fallbackEnv === 'canyon') {
          if (canyonWallN < 24) {
            pushInst(this.canyonWallInst, canyonWallN++, px, prop.height * 0.5, pz, wallW, prop.height, prop.depth);
          }
        } else {
          pushInst(this.crownInst, crownN++, s * (innerEdge + 4), prop.height * 0.62, pz, 18, 10, 18);
          pushInst(this.crownInst, crownN++, s * (innerEdge + 2), prop.height * 0.80, pz, 15, 9, 15);
          if (prop.hasSpire) {
            pushInst(this.spireInst, spireN++, s * (innerEdge + 2), prop.height * 0.96, pz, 5, 22, 5);
          }
        }
      }
      for (let b = 0; b < this.buildingInsts.length; b++) commitInst(this.buildingInsts[b], bCounts[b]);
      commitInst(this.canyonWallInst, canyonWallN);
      commitInst(this.roofInst, roofN);
      commitInst(this.setbackInst, setbackN);
      commitInst(this.hvacInst, hvacN);
      commitInst(this.antennaInst, antennaN);
      commitInst(this.beaconInst, beaconN);
      commitInst(this.forestTrunkInst, forestTrunkN);
      commitInst(this.forestPineInst, forestPineN);
      commitInst(this.forestFoliageInst, forestFoliageN);
      if (forestFoliageN > 0 && this.forestFoliageInst.instanceColor) this.forestFoliageInst.instanceColor.needsUpdate = true;
      commitInst(this.crownInst, crownN);
      commitInst(this.spireInst, spireN);

      // 2. Sync Roadside Streetlamps & GPU-Instanced Foliage (Trees + Wind-Swaying Shrubs/Grass across City/Forest/Canyon)
      let lampN = 0, treeTrunkN = 0, treeCrownN = 0, shrubN = 0;
      if (fallbackEnv === 'city') {
        const lampSpacing = 34;
        const lampBase = Math.floor(g.worldZ / lampSpacing) * lampSpacing;
        for (let i = 0; i < 16; i++) {
          const pairIdx = Math.floor(i / 2);
          const side = i % 2 === 0 ? -1 : 1;
          const lz = lampBase + (pairIdx + 1) * lampSpacing - g.worldZ;
          if (lz < -8 || lz > 225) continue;
          const lx = side * (CANYON_HALF_W * 0.85);
          const inward = -side;
          pushInst(this.lampPoleInst, lampN, lx, 5.9, -lz, 1, 1, 1);
          pushInst(this.lampArmInst, lampN, lx + inward * 1.1, 11.3, -lz, 2.4, 0.16, 0.16);
          pushInst(this.lampGlobeInst, lampN, lx + inward * 2.15, 11.15, -lz, 0.95, 0.24, 0.42);
          lampN++;
        }

        // Lush GPU-instanced boulevard trees + sunset-tinted multi-lobe canopies + sidewalk/median planter shrubs!
        const treeSpacing = 20;
        const treeBase = Math.floor(g.worldZ / treeSpacing) * treeSpacing;
        for (let row = 0; row < 11; row++) {
          const tz = treeBase + (row + 1) * treeSpacing - g.worldZ;
          if (tz < -6 || tz > 225) continue;
          const pz = -tz;
          const worldIdx = Math.round((treeBase + (row + 1) * treeSpacing) / treeSpacing);
          for (const side of [-1, 1]) {
            if (treeTrunkN >= 40 || treeCrownN >= 175) break;
            const tx = side * (CANYON_HALF_W * 0.78);
            const sc = 0.92 + ((worldIdx * 37 + (side > 0 ? 11 : 0)) % 7) * 0.06;
            const hue = 0.22 + ((worldIdx * 19 + (side > 0 ? 5 : 0)) % 6) * 0.018;
            pushInst(this.streetTreeTrunkInst, treeTrunkN++, tx, 3.2 * sc, pz, 0.72, 6.4 * sc, 0.72, worldIdx);
            const lobes = [
              [0, 8.2 * sc, 0, 4.5 * sc, 4.3 * sc, 0.7],
              [-side * 1.1, 10.3 * sc, 0.6, 3.5 * sc, 3.3 * sc, 1.4],
              [side * 0.7, 7.0 * sc, -0.8, 3.3 * sc, 3.1 * sc, 2.1],
              [-side * 0.5, 7.5 * sc, 1.1, 2.9 * sc, 2.7 * sc, 2.9]
            ];
            for (let l = 0; l < lobes.length && treeCrownN < 180; l++) {
              const [ox, oy, oz, sx, sy, rotM] = lobes[l];
              const ci = treeCrownN++;
              pushInst(this.streetTreeCrownInst, ci, tx + ox, oy, pz + oz, sx, sy, sx, worldIdx * rotM);
              setInstTint(this.streetTreeCrownInst, ci, hue, 0.42, 0.44 + l * 0.035);
            }
            // Instanced sidewalk tree-pit shrubs & ornamental grasses
            for (let gIdx = 0; gIdx < 3 && shrubN < 220; gIdx++) {
              const si = shrubN++;
              const sx = tx + (gIdx - 1) * 1.35 * side;
              const sz = pz + (gIdx === 1 ? 2.4 : -2.2) + ((worldIdx * 13 + gIdx) % 3) * 0.5;
              const gsc = 1.15 + ((worldIdx + gIdx) % 3) * 0.28;
              pushInst(this.shrubInst, si, sx, 0.42, sz, gsc, gsc * 1.25, gsc, worldIdx * 0.8 + gIdx);
              setInstTint(this.shrubInst, si, 0.24 + (gIdx % 2) * 0.03, 0.46, 0.46 + (gIdx % 3) * 0.05);
            }
          }
          // Center landscaped median trees & continuous instanced grass/hedges
          if (worldIdx % 2 === 0 && treeTrunkN < 40 && treeCrownN < 177) {
            pushInst(this.streetTreeTrunkInst, treeTrunkN++, 0, 2.5, pz, 0.55, 5.0, 0.55, worldIdx);
            const c1 = treeCrownN++;
            pushInst(this.streetTreeCrownInst, c1, 0, 6.4, pz, 3.1, 3.0, 3.1, worldIdx * 0.9);
            setInstTint(this.streetTreeCrownInst, c1, 0.24, 0.44, 0.48);
            const c2 = treeCrownN++;
            pushInst(this.streetTreeCrownInst, c2, 0.2, 8.1, pz - 0.3, 2.4, 2.3, 2.4, worldIdx * 1.7);
            setInstTint(this.streetTreeCrownInst, c2, 0.20, 0.46, 0.52);
          }
          for (let m = 0; m < 4 && shrubN < 220; m++) {
            const si = shrubN++;
            const mz = pz - 7.5 + m * 5.0;
            const mx = ((worldIdx + m) % 2 === 0 ? -0.32 : 0.32);
            const msc = 0.95 + ((worldIdx + m) % 3) * 0.22;
            pushInst(this.shrubInst, si, mx, 0.34, mz, msc, msc * 1.15, msc, m * 1.1 + worldIdx);
            setInstTint(this.shrubInst, si, 0.26, 0.48, 0.44 + (m % 2) * 0.06);
          }
        }
      } else if (fallbackEnv === 'forest' || fallbackEnv === 'canyon') {
        // Dense instanced fern/grass undergrowth along Forest stream banks or Canyon river ledges
        const grassSpacing = 11;
        const grassBase = Math.floor(g.worldZ / grassSpacing) * grassSpacing;
        for (let row = 0; row < 20 && shrubN < 216; row++) {
          const gz = grassBase + (row + 1) * grassSpacing - g.worldZ;
          if (gz < -4 || gz > 215) continue;
          const pz = -gz;
          const wIdx = Math.round((grassBase + (row + 1) * grassSpacing) / grassSpacing);
          for (const side of [-1, 1]) {
            for (let k = 0; k < 2 && shrubN < 220; k++) {
              const si = shrubN++;
              const bankX = fallbackEnv === 'forest'
                ? side * (9.5 + k * 5.5 + ((wIdx * 17 + k * 7) % 5) * 0.9)
                : side * (CANYON_HALF_W * 0.86 + (k === 0 ? -0.8 : 1.1));
              const gsc = fallbackEnv === 'forest'
                ? (1.9 + ((wIdx + k) % 4) * 0.45)
                : (1.4 + ((wIdx + k) % 3) * 0.35);
              pushInst(this.shrubInst, si, bankX, 0.25, pz + (k - 0.5) * 3.8, gsc, gsc * 1.3, gsc, wIdx * 0.9 + k * 1.7);
              const hue = fallbackEnv === 'forest' ? 0.28 + (k % 2) * 0.03 : 0.16 + (k % 2) * 0.04;
              setInstTint(this.shrubInst, si, hue, 0.46, 0.46 + ((wIdx + k) % 3) * 0.05);
            }
          }
        }
      }
      commitInst(this.lampPoleInst, lampN);
      commitInst(this.lampArmInst, lampN);
      commitInst(this.lampGlobeInst, lampN);
      commitInst(this.streetTreeTrunkInst, treeTrunkN);
      commitInst(this.streetTreeCrownInst, treeCrownN);
      if (treeCrownN > 0 && this.streetTreeCrownInst.instanceColor) this.streetTreeCrownInst.instanceColor.needsUpdate = true;
      commitInst(this.shrubInst, shrubN);
      if (shrubN > 0 && this.shrubInst.instanceColor) this.shrubInst.instanceColor.needsUpdate = true;

      // 3. Sync Non-City Movers (City mode stays clean: trees & street only, zero cars/people!)
      for (let i = 0; i < this.vehiclePool.length; i++) {
        const v = this.vehiclePool[i];
        const m = g.movers[i];
        if (fallbackEnv === 'city' || !m) {
          v.group.visible = false;
          continue;
        }
        const rz = m.z - g.worldZ;
        if (rz < 2 || rz > 205) {
          v.group.visible = false;
          continue;
        }
        v.group.visible = true;
        const vx = m.lane * CANYON_HALF_W * 0.78;
        const vz = -rz;
        v.bodyMat.color.set(fallbackEnv === 'canyon' ? (m.isTaxi ? '#ff9f1c' : '#e64739') : fallbackEnv === 'forest' ? '#5e6b62' : '#ffffff');
        v.bodyMat.metalness = 0.15;
        v.bodyMat.clearcoat = fallbackEnv === 'canyon' ? 0.6 : 0.1;
        v.lower.scale.set(2.4, fallbackEnv === 'clouds' ? 0.35 : 1.1, fallbackEnv === 'canyon' ? 4.4 : 2.4);
        v.lower.position.set(0, fallbackEnv === 'clouds' ? 12 + Math.sin(g.elapsed * 3 + m.phase) * 2 : 0.55, 0);
        v.cabin.visible = false;
        v.taxiSign.visible = false;
        for (const wh of v.wheels) wh.visible = false;
        v.frontLightL.visible = v.frontLightR.visible = v.rearLightL.visible = v.rearLightR.visible = false;
        v.group.position.set(vx, 0, vz);
      }
    }

    // 4. Sync Golden PBR Aerial Torus Rings (batched into 1 InstancedMesh!)
    let ringN = 0;
    for (let i = 0; i < Math.min(8, g.rings.length); i++) {
      const r = g.rings[i];
      if (!r || r.collectedBy !== -1) continue;
      const rz = r.z - g.worldZ;
      if (rz < 2 || rz > 200) continue;
      const pulse = 1 + 0.06 * Math.sin(g.elapsed * 6 + r.pulse);
      const ry = Math.sin(g.elapsed * 2 + r.pulse) * 0.25;
      pushInst(this.ringInst, ringN++, r.lane * CANYON_HALF_W * 0.60, r.alt, -rz, pulse, pulse, pulse, ry);
    }
    commitInst(this.ringInst, ringN);

    // 5. Launch Platform & 3D Finish Station Portal
    const ledgeRelZ = 14 - g.worldZ;
    this.launchPlatform.visible = !vpcgReady && ledgeRelZ > -18;
    if (this.launchPlatform.visible) {
      this.launchPlatform.scale.set(CANYON_HALF_W * 1.5, 66, 12);
      this.launchPlatform.position.set(0, 33, -ledgeRelZ);
    }

    const remRelZ = (g.targetDistance - g.distance) / 3.2;
    this.finishGroup.visible = remRelZ > -15 && remRelZ < 240;
    if (this.finishGroup.visible) {
      this.finishGroup.position.set(0, 0, -remRelZ);
    }

    // 6. Sync 1P / 2P Sculpted Anatomical PBR Heroes & Organic Spider-Silk Web Strands
    const twoP = g.heroes.length > 1;
    for (let i = 0; i < this.heroes.length; i++) {
      updateHeroPose(this.heroes[i], g.heroes[i], g, twoP, CANYON_HALF_W, HERO_Z, this.tmpA, this.tmpB, this.tmpDir, this.tmpUp);
    }

    // 7. Sync 3D Peripheral Kinetic Speed-Line Ribbons (airflow streaks along canyon flanks, zero snow!)
    const streakIntensity = clamp(speedFrac * (anyPulling ? 0.92 : 0.44) + diveFrac * 0.55 + ringBoost * 0.85, 0, 1);
    if (streakIntensity > 0.08 && !g.allCrashed) {
      this.shared.speedLineMat.uniforms.uOpacity.value = 0.08 + streakIntensity * 0.24;
      this.shared.speedLineMat.uniforms.uColor.value.set(ringBoost > 0.15 ? '#ffe399' : '#ffd8b0');
      const ribbonCount = 24;
      const travel = g.worldZ * 1.45 + g.elapsed * 18;
      for (let i = 0; i < ribbonCount; i++) {
        const side = (i & 1) === 0 ? -1 : 1;
        const seed = i * 1.6180339;
        const phase = (travel * 0.015 + seed * 3.17) % 1;
        const z = -96 + phase * 94;
        const radX = 7.6 + ((i * 37) % 13) * 0.92;
        const yOff = -8.5 + ((i * 53) % 17) * 1.25;
        const len = 5.5 + streakIntensity * 11.5 + (i % 3) * 2.2;
        const roll = side * (0.28 + ((i * 17) % 7) * 0.14);
        this.tmpObj.position.set(camX + side * radX, Math.max(2.5, camY + yOff), z);
        this.tmpObj.rotation.set(0, 0, roll);
        this.tmpObj.scale.set(0.75 + (i % 3) * 0.35, 1.0, len);
        this.tmpObj.updateMatrix();
        this.speedLineInst.setMatrixAt(i, this.tmpObj.matrix);
      }
      commitInst(this.speedLineInst, ribbonCount);
    } else {
      this.shared.speedLineMat.uniforms.uOpacity.value = 0.0;
      commitInst(this.speedLineInst, 0);
    }

    // Render full HDR + half-res selective Bloom + ACESFilmic OutputPass!
    this.composer.render();

    // Composite seamlessly onto the existing 2D gameplay canvas (HUD draws cleanly on top!)
    ctx.drawImage(this.canvas, 0, 0, w, h);

    // Show crisp progress pill while Vision PCG 3D world is streaming/decompressing
    if (isVpcg && !vpcgReady) {
      const pct = Math.round(this.visionProgress * 100);
      const msg = this.visionError
        ? `Vision PCG 3D 载入失败：${this.visionError}`
        : `正在载入 Vision PCG 3D 场景 (${pct}%)…`;
      ctx.save();
      ctx.font = '700 13px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText(msg).width;
      const pw = Math.min(w - 32, tw + 28);
      const px = (w - pw) * 0.5;
      const py = 58;
      ctx.fillStyle = 'rgba(10, 14, 22, 0.78)';
      ctx.beginPath();
      ctx.roundRect(px, py, pw, 28, 14);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = this.visionError ? '#ffb4a2' : '#d5f75a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(msg, w * 0.5, py + 14.5, pw - 16);
      ctx.restore();
    }
    return true;
  }

  dispose() {
    this.visionSeq++;
    this.clearVisionWorld();
    const geos = new Set();
    const mats = new Set();
    const texs = new Set();
    const collectTex = t => { if (t?.dispose) texs.add(t); };
    this.scene?.traverse(obj => {
      if (obj.geometry) geos.add(obj.geometry);
      if (obj.material) {
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of list) {
          mats.add(m);
          collectTex(m.map);
          collectTex(m.normalMap);
          collectTex(m.roughnessMap);
          collectTex(m.metalnessMap);
          collectTex(m.displacementMap);
          collectTex(m.bumpMap);
          collectTex(m.emissiveMap);
        }
      }
    });
    for (const set of [this.asphaltTex, this.sidewalkTex, this.natureTex, ...(this.buildingTexSets || [])]) {
      if (set) Object.values(set).forEach(collectTex);
    }
    for (const h of this.heroes || []) {
      if (h?.textures) h.textures.forEach(collectTex);
    }
    collectTex(this.finishBannerTex);
    geos.forEach(g => g.dispose());
    mats.forEach(m => m.dispose());
    texs.forEach(t => t.dispose());
    this.bloomPass?.dispose?.();
    this.outputPass?.dispose?.();
    this.gradePass?.dispose?.();
    this.composer?.dispose();
    this.renderTarget?.dispose();
    this.envRT?.dispose();
    this.renderer?.dispose();
  }
}

let instance = null;
let failed = false;

export function preloadSwingVisionWorld(envId) {
  if (!isVisionPcgEnv(envId) || typeof document === 'undefined' || failed) return;
  if (!instance) {
    try {
      instance = new Swing3DRenderer();
    } catch (err) {
      console.warn('[Swing3D preload]', err);
      failed = true;
      return;
    }
  }
  instance.ensureVisionWorld(envId);
}

export function renderSwing3D(ctx, w, h, g) {
  if (failed || typeof document === 'undefined' || !w || !h) return false;
  if (!instance) {
    try {
      instance = new Swing3DRenderer();
    } catch (err) {
      console.warn('[Swing3D init]', err);
      failed = true;
      return false;
    }
  }
  try {
    return instance.render(ctx, w, h, g);
  } catch (err) {
    console.warn('[Swing3D render]', err);
    return false;
  }
}

export function disposeSwing3D() {
  if (instance) {
    try { instance.dispose(); } catch {}
    instance = null;
  }
}
