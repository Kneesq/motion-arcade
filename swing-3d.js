// GTA-Style Cinematic Three.js WebGL PBR Renderer for Sky Swing (高空穿梭).
// Pure rendering layer: reads state from dist/swing.js without modifying any gameplay,
// physics, input, scoring, or camera hand-tracking logic.
// Pipeline:
//   1. ACESFilmicToneMapping (exposure 1.05–1.12) + SRGBColorSpace
//   2. 3-point lighting: low-angle sunset DirectionalLight (PCFSoftShadowMap) + HemisphereLight + Rim light
//   3. Exponential atmospheric haze (FogExp2) + procedural sky dome + PMREMGenerator IBL
//   4. Full PBR (MeshStandardMaterial / MeshPhysicalMaterial) + procedural CanvasTextures (asphalt puddles, sidewalks, 4 building facades, clearcoat vehicles)
//   5. Lightweight EffectComposer: RenderPass -> half-res selective UnrealBloomPass (threshold > 1.0) -> OutputPass
import * as THREE from './vendor/three/three.module.js';
import {EffectComposer} from './vendor/three/postprocessing/EffectComposer.js';
import {RenderPass} from './vendor/three/postprocessing/RenderPass.js';
import {UnrealBloomPass} from './vendor/three/postprocessing/UnrealBloomPass.js';
import {OutputPass} from './vendor/three/postprocessing/OutputPass.js';
import {RoomEnvironment} from './vendor/three/environments/RoomEnvironment.js';
import {
  createAsphaltTextures,
  createSidewalkTextures,
  createBuildingTextureSet,
  createNatureTextures,
  createHeroSuitTextures
} from './swing-textures.js?v=3';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const CANYON_HALF_W = 22.5;
const HERO_Z = -13.2;

// Per-scene cinematic lighting, tone mapping exposure, fog, and sky palette presets
export const SCENE_LIGHTING_PRESETS = {
  city: {
    // Deep moody Manhattan/GTA Golden Hour: sunlit upper towers, rich cool-shadowed canyon floor
    exposure: 1.06,
    skyTop: '#3e537a',
    skyMid: '#8d809c',
    skyHorizon: '#eba96c',
    sunColor: '#ffbc70',
    sunIntensity: 3.45,
    sunPos: [-42, 34, 18],
    hemiSky: '#82aedb',
    hemiGround: '#241c18',
    hemiIntensity: 0.68,
    rimColor: '#ffcf94',
    rimIntensity: 0.72,
    fogColor: '#c9936e',
    fogDensity: 0.0038,
    bloomStrength: 0.34,
    bloomRadius: 0.44,
    bloomThreshold: 1.15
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

// Volumetric 3-plane crossed foliage cluster geometry (12 triangles -> jagged organic leaves from any angle!)
function createCrossedLeafGeometry() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const angles = [0, Math.PI / 3, (Math.PI * 2) / 3];
  for (let p = 0; p < angles.length; p++) {
    const a = angles[p];
    const ca = Math.cos(a), sa = Math.sin(a);
    const tilt = p === 1 ? 0.18 : p === 2 ? -0.18 : 0;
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
      normals.push(0, 0.72, 0.68);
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

// Procedural golden-hour sunset sky dome with subtle sunlit wispy clouds (clamped below bloom threshold)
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
      uSunDir: {value: new THREE.Vector3(-0.08, 0.16, -0.98).normalize()}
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
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.36, h));
        col = mix(col, uTop, smoothstep(0.28, 0.85, h));
        // Subtle procedural wispy sunlit evening clouds
        vec2 cuv = d.xz / (h + 0.24);
        float w1 = sin(cuv.x * 1.9 + cuv.y * 1.1) * cos(cuv.y * 1.7 - cuv.x * 0.8);
        float w2 = sin(cuv.x * 4.2 - cuv.y * 2.6) * 0.5;
        float cloud = smoothstep(0.18, 0.82, (w1 + w2) * 0.5 + 0.35) * smoothstep(0.05, 0.28, h) * (1.0 - smoothstep(0.55, 0.92, h));
        col = mix(col, mix(uHorizon, vec3(0.96, 0.86, 0.76), 0.45), cloud * 0.24);
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        col += vec3(0.95, 0.62, 0.32) * pow(sunAmt, 9.0) * 0.34;
        col += vec3(1.00, 0.84, 0.56) * pow(sunAmt, 120.0) * 0.38;
        col = min(col, vec3(0.96, 0.88, 0.79));
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  return new THREE.Mesh(geo, mat);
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

// Build an anatomical, matte-textile Spider-suit Superhero (zero glossy plastic toy seams!)
function createHeroMesh(heroIdx, anisotropy = 4) {
  const isP1 = heroIdx === 0;
  const suitTex = createHeroSuitTextures(isP1, anisotropy);
  const secondaryCol = isP1 ? '#14203d' : '#321e57';
  const emblemCol = isP1 ? '#0c0e14' : '#e8f6ff';

  const suitPrimary = new THREE.MeshStandardMaterial({
    map: suitTex.map,
    bumpMap: suitTex.bumpMap,
    bumpScale: 0.04,
    roughness: 0.68,
    metalness: 0.04
  });
  const suitSecondary = new THREE.MeshStandardMaterial({
    color: secondaryCol,
    bumpMap: suitTex.bumpMap,
    bumpScale: 0.025,
    roughness: 0.72,
    metalness: 0.05
  });
  const emblemMat = new THREE.MeshStandardMaterial({
    color: emblemCol,
    roughness: 0.48,
    metalness: 0.15
  });
  const cuffMat = new THREE.MeshStandardMaterial({
    color: '#c4cdd6',
    roughness: 0.35,
    metalness: 0.68
  });

  const root = new THREE.Group();

  // Smooth continuous sculpted upper torso via LatheGeometry (athletic V-taper, zero blocky cylinder edge!)
  const chestPts = [
    new THREE.Vector2(0.01, 0.96),
    new THREE.Vector2(0.24, 0.92),
    new THREE.Vector2(0.46, 0.80),
    new THREE.Vector2(0.54, 0.62),
    new THREE.Vector2(0.46, 0.34),
    new THREE.Vector2(0.36, 0.04),
    new THREE.Vector2(0.32, -0.04)
  ];
  const chest = new THREE.Mesh(new THREE.LatheGeometry(chestPts, 16), suitPrimary);
  chest.scale.set(1.06, 1.0, 0.64);
  chest.castShadow = true;
  root.add(chest);

  // Smooth sculpted navy lower torso & athletic hips
  const hipPts = [
    new THREE.Vector2(0.33, 0.02),
    new THREE.Vector2(0.31, -0.22),
    new THREE.Vector2(0.38, -0.46),
    new THREE.Vector2(0.36, -0.66),
    new THREE.Vector2(0.18, -0.78),
    new THREE.Vector2(0.01, -0.80)
  ];
  const hips = new THREE.Mesh(new THREE.LatheGeometry(hipPts, 14), suitSecondary);
  hips.scale.set(1.04, 1.0, 0.66);
  root.add(hips);

  // Waist crimson belt chevron
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.36, 0.11, 14), suitPrimary);
  belt.scale.set(1.04, 1.0, 0.67);
  belt.position.y = -0.34;
  root.add(belt);

  // Subtle flat back spider emblem hugging the upper back curve
  const emblemBody = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), emblemMat);
  emblemBody.scale.set(0.68, 1.32, 0.18);
  emblemBody.position.set(0, 0.48, 0.31);
  root.add(emblemBody);
  for (const sx of [-1, 1]) {
    for (const [dy, rot] of [[0.10, 0.62], [0.03, 0.24], [-0.04, -0.26], [-0.11, -0.65]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.022, 0.022), emblemMat);
      leg.position.set(sx * 0.13, 0.48 + dy, 0.30);
      leg.rotation.z = sx * rot;
      root.add(leg);
    }
  }

  // Sculpted neck + streamlined oval superhero head
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, 0.24, 12), suitPrimary);
  neck.position.set(0, 0.98, 0.02);
  root.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 14), suitPrimary);
  head.position.set(0, 1.24, 0.03);
  head.scale.set(0.86, 1.14, 0.94);
  head.castShadow = true;
  root.add(head);

  // Seamless tapered athletic arms (embedded into shoulder contour — no popping spheres!)
  const makeArm = side => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.46, 0.72, 0);
    const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.155, 0.72, 12), suitPrimary);
    upperArm.position.set(0, 0.34, 0);
    upperArm.castShadow = true;
    pivot.add(upperArm);
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.118, 0.70, 12), suitPrimary);
    forearm.position.set(0, 0.98, 0);
    pivot.add(forearm);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.09, 10), cuffMat);
    cuff.position.set(0, 1.26, 0);
    pivot.add(cuff);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.105, 10, 8), suitPrimary);
    hand.scale.set(0.85, 1.15, 0.75);
    hand.position.set(0, 1.38, 0);
    pivot.add(hand);
    root.add(pivot);
    return {pivot, hand};
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // Sculpted athletic legs (tapered navy thigh + tucked crimson calf/boot matching reference swing pose!)
  const makeLeg = side => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.21, -0.64, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.175, 0.76, 12), suitSecondary);
    thigh.position.set(side * 0.06, -0.34, -0.14);
    thigh.rotation.x = 0.44;
    thigh.rotation.z = side * 0.12;
    pivot.add(thigh);
    const calf = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.125, 0.72, 12), suitPrimary);
    calf.position.set(side * 0.11, -0.78, 0.22);
    calf.rotation.x = -0.92;
    pivot.add(calf);
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), suitPrimary);
    foot.scale.set(0.85, 0.7, 1.55);
    foot.position.set(side * 0.12, -1.04, 0.54);
    pivot.add(foot);
    root.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // Crisp, slim glowing 3D web strands
  const ropeGeo = new THREE.CylinderGeometry(0.052, 0.032, 1, 6, 1, true);
  const ropeMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#e6f4ff',
    emissiveIntensity: 1.50,
    roughness: 0.28,
    metalness: 0.06
  });
  const leftRopeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  const rightRopeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  leftRopeMesh.visible = false;
  rightRopeMesh.visible = false;

  root.scale.setScalar(1.48);

  return {
    root,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    leftRopeMesh,
    rightRopeMesh
  };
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

    // 1. IBL Environment via PMREMGenerator + RoomEnvironment blended with sunset ambiance
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 1.08;
    roomEnv.dispose();
    pmrem.dispose();

    // 2. Three-Point + Hemisphere Lighting Rig (castShadow strictly on primary sunLight)
    this.hemiLight = new THREE.HemisphereLight('#73acf2', '#453126', 0.92);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#ffba6b', 2.65);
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

    this.rimLight = new THREE.DirectionalLight('#99c7ff', 0.68);
    this.rimLight.position.set(38, 26, 30);
    this.scene.add(this.rimLight);

    // 3. Procedural Sunset Sky Dome
    this.skyDome = createSkyDome(SCENE_LIGHTING_PRESETS.city);
    this.scene.add(this.skyDome);

    // 4. Procedural PBR Textures & Shared Materials/Geometries
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy?.() || 4);
    this.asphaltTex = createAsphaltTextures(maxAniso);
    this.sidewalkTex = createSidewalkTextures(maxAniso);
    this.natureTex = createNatureTextures(maxAniso);
    this.buildingTexSets = [0, 1, 2, 3].map(v => createBuildingTextureSet(v, maxAniso));

    this.shared = {
      boxGeo: new THREE.BoxGeometry(1, 1, 1),
      cylGeo: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
      sphereGeo: new THREE.SphereGeometry(1, 14, 12),
      coneGeo: new THREE.ConeGeometry(0.7, 1, 6),
      wheelGeo: new THREE.CylinderGeometry(0.42, 0.42, 0.34, 10),
      poleGeo: new THREE.CylinderGeometry(0.12, 0.16, 11, 8),
      trunkGeo: new THREE.CylinderGeometry(0.42, 0.68, 1, 10),
      pineConeGeo: new THREE.ConeGeometry(1, 1, 9),
      leafCardGeo: createCrossedLeafGeometry(),
      ringGeo: new THREE.TorusGeometry(3.8, 0.48, 16, 40),

      // Asphalt PBR road with damp puddles!
      asphaltMat: new THREE.MeshStandardMaterial({
        map: this.asphaltTex.map,
        roughnessMap: this.asphaltTex.roughnessMap,
        bumpMap: this.asphaltTex.bumpMap,
        bumpScale: 0.14,
        roughness: 1.0, // Driven per-pixel by roughnessMap (0.88 dry -> 0.06 wet puddles!)
        metalness: 0.14,
        envMapIntensity: 1.55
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
        color: '#fff2cc',
        emissive: '#ffca6b',
        emissiveIntensity: 3.2,
        roughness: 0.15
      }),
      ringMat: new THREE.MeshStandardMaterial({
        color: '#ffd652',
        emissive: '#ffae24',
        emissiveIntensity: 1.55,
        metalness: 0.96,
        roughness: 0.12,
        envMapIntensity: 1.75
      }),
      barkMat: new THREE.MeshStandardMaterial({
        map: this.natureTex.barkMap,
        bumpMap: this.natureTex.barkBump,
        bumpScale: 0.42,
        roughness: 0.94,
        metalness: 0.02
      }),
      pineMat: new THREE.MeshStandardMaterial({
        map: this.natureTex.pineMap,
        bumpMap: this.natureTex.pineBump,
        bumpScale: 0.35,
        roughness: 0.88,
        metalness: 0.02
      }),
      streetLeafMat: new THREE.MeshStandardMaterial({
        map: this.natureTex.leafMap,
        alphaTest: 0.35,
        side: THREE.DoubleSide,
        roughness: 0.86,
        metalness: 0.02
      }),
      medianMat: new THREE.MeshStandardMaterial({
        color: '#34422c',
        roughness: 0.92,
        metalness: 0.02
      }),
      rockMat: new THREE.MeshStandardMaterial({
        map: this.natureTex.rockMap,
        bumpMap: this.natureTex.rockBump,
        bumpScale: 0.35,
        roughness: 0.88,
        metalness: 0.04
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
        emissiveIntensity: 3.4,
        roughness: 0.2
      })
    };

    // 4 PBR Skyscraper Facade Materials — pure dark-gray reflective architectural glass (zero glowing room lights)
    this.buildingMats = this.buildingTexSets.map(set => new THREE.MeshStandardMaterial({
      map: set.map,
      roughnessMap: set.roughnessMap,
      bumpMap: set.bumpMap,
      bumpScale: set.glass ? 0.10 : 0.22,
      roughness: 1.0, // Driven per-pixel by roughnessMap (gray glass ~0.055, stone ~0.85)
      metalness: set.glass ? 0.58 : 0.16,
      envMapIntensity: set.glass ? 1.95 : 1.15
    }));

    // 5. Ground Road, Sidewalks, Landscaped Median, Stream/River & Cloud Deck (tightened to camera.far)
    this.asphaltTex.map.repeat.y = 6;
    this.asphaltTex.roughnessMap.repeat.y = 6;
    this.asphaltTex.bumpMap.repeat.y = 6;
    this.sidewalkTex.map.repeat.y = 10;
    this.sidewalkTex.roughnessMap.repeat.y = 10;
    this.sidewalkTex.bumpMap.repeat.y = 10;

    this.roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(CANYON_HALF_W * 1.62, 270), this.shared.asphaltMat);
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

    // 6. Reusable Object Pools + InstancedMesh Batches (cuts ~200+ draw calls!)
    this.propPool = [];
    for (let i = 0; i < 24; i++) {
      const mainMesh = new THREE.Mesh(this.shared.boxGeo, this.buildingMats[i % 4]);
      mainMesh.castShadow = true;
      mainMesh.receiveShadow = true;
      mainMesh.visible = false;
      this.scene.add(mainMesh);
      this.propPool.push({mainMesh});
    }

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

    // Batched city rooftops, stepped setback crowns, rooftop antennas, HVAC, beacons, clouds, spires,
    // realistic cylindrical redwood trunks + multi-tier conifer pine canopies, and jagged leafy street trees!
    this.roofInst = makeInst(this.shared.boxGeo, this.shared.roofMat, 24, true);
    this.setbackInst = makeInst(this.shared.boxGeo, this.buildingMats[0], 24, true);
    this.hvacInst = makeInst(this.shared.boxGeo, this.shared.metalDarkMat, 24);
    this.antennaInst = makeInst(this.shared.cylGeo, this.shared.metalDarkMat, 24);
    this.beaconInst = makeInst(this.shared.sphereGeo, this.shared.beaconMat, 24);
    this.crownInst = makeInst(this.shared.sphereGeo, this.shared.cloudMat, 48);
    this.spireInst = makeInst(this.shared.coneGeo, this.shared.spireMat, 24);
    this.forestTrunkInst = makeInst(this.shared.trunkGeo, this.shared.barkMat, 24, true, true);
    this.forestPineInst = makeInst(this.shared.pineConeGeo, this.shared.pineMat, 96, true);
    this.streetTreeTrunkInst = makeInst(this.shared.trunkGeo, this.shared.barkMat, 36);
    this.streetTreeCrownInst = makeInst(this.shared.leafCardGeo, this.shared.streetLeafMat, 96);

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

    // Hero meshes (P1 & P2) with matte woven Spider-suit fabric + glowing 3D web strands
    this.heroes = [createHeroMesh(0, maxAniso), createHeroMesh(1, maxAniso)];
    for (const h of this.heroes) {
      h.root.visible = false;
      this.scene.add(h.root, h.leftRopeMesh, h.rightRopeMesh);
    }

    // 7. Lean Post-Processing Pipeline: RenderPass -> Half-Res Selective Bloom -> ACES OutputPass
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

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);

    this.activeEnv = '';
    this.width = 0;
    this.height = 0;
    this.tmpA = new THREE.Vector3();
    this.tmpB = new THREE.Vector3();
    this.tmpDir = new THREE.Vector3();
    this.tmpUp = new THREE.Vector3(0, 1, 0);
  }

  applyEnvPreset(env) {
    if (this.activeEnv === env) return;
    this.activeEnv = env;
    const p = SCENE_LIGHTING_PRESETS[env] || SCENE_LIGHTING_PRESETS.city;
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
    this.skyDome.material.uniforms.uSunDir.value.set(env === 'city' ? -0.08 : p.sunPos[0] * 0.008, env === 'city' ? 0.16 : 0.24, -0.98).normalize();

    // Swap ground materials per scene
    if (env === 'city') {
      this.roadMesh.material = this.shared.asphaltMat;
      this.sidewalkL.visible = true;
      this.sidewalkR.visible = true;
      this.sidewalkL.material = this.shared.sidewalkMat;
      this.sidewalkR.material = this.shared.sidewalkMat;
      this.medianMesh.visible = true;
      this.streamMesh.visible = false;
      this.skylineInst.visible = true;
    } else if (env === 'forest') {
      this.roadMesh.material = this.shared.forestFloorMat;
      this.sidewalkL.visible = false;
      this.sidewalkR.visible = false;
      this.medianMesh.visible = false;
      this.streamMesh.visible = true;
      this.skylineInst.visible = false;
    } else if (env === 'canyon') {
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
    this.camera.fov = w < h ? 68 : 56;
    this.camera.updateProjectionMatrix();
  }

  render(ctx, w, h, g) {
    this.resize(w, h);
    this.applyEnvPreset(g.env);

    const preset = SCENE_LIGHTING_PRESETS[g.env] || SCENE_LIGHTING_PRESETS.city;
    const camX = g.camX * CANYON_HALF_W * 0.85;
    const camY = Math.max(8, g.camAlt + 2.4);
    this.camera.position.set(camX, camY, 2.5);
    const lookY = clamp(camY - 1.4 + g.camVy * 0.10, 5, 92);
    this.camera.lookAt(camX * 0.65, lookY, -78);

    // Keep sky dome & directional shadow frustum anchored to camera
    this.skyDome.position.set(camX, camY * 0.3, -10);
    this.sunLight.position.set(camX + preset.sunPos[0], camY + preset.sunPos[1], -55 + preset.sunPos[2]);
    this.sunLight.target.position.set(camX, 0, -55);
    this.sunLight.target.updateMatrixWorld();

    // Lock road, sidewalk, and forest floor UV coordinates 1:1 with worldZ (270m mesh length:
    // PlaneGeometry rotated -PI/2 & BoxGeometry +Y both map far -Z -> v=1, near +Z -> v=0,
    // so positive offset.y keeps crosswalks, puddles, and slabs solidly glued to buildings & trees!)
    const roadScroll = (g.worldZ / 45) % 1;        // 270m / repeatY(6) = 45m per tile
    this.asphaltTex.map.offset.y = roadScroll;
    this.asphaltTex.roughnessMap.offset.y = roadScroll;
    this.asphaltTex.bumpMap.offset.y = roadScroll;
    const sidewalkScroll = (g.worldZ / 27) % 1;    // 270m / repeatY(10) = 27m per tile
    this.sidewalkTex.map.offset.y = sidewalkScroll;
    this.sidewalkTex.roughnessMap.offset.y = sidewalkScroll;
    this.sidewalkTex.bumpMap.offset.y = sidewalkScroll;
    this.natureTex.forestFloorMap.offset.y = (g.worldZ / 16.875) % 1;
    this.natureTex.waterBump.offset.y = (g.worldZ / 16.875 + g.elapsed * 0.06) % 1;

    const pushInst = (inst, idx, x, y, z, sx, sy, sz, ry = 0) => {
      this.tmpObj.position.set(x, y, z);
      this.tmpObj.rotation.set(0, ry, 0);
      this.tmpObj.scale.set(sx, sy, sz);
      this.tmpObj.updateMatrix();
      inst.setMatrixAt(idx, this.tmpObj.matrix);
    };

    // 1. Sync Canyon Buildings / Cylindrical Redwoods + Layered Pines / Cliffs / Cloud Pillars
    let roofN = 0, setbackN = 0, hvacN = 0, antennaN = 0, beaconN = 0;
    let forestTrunkN = 0, forestPineN = 0, crownN = 0, spireN = 0;
    for (let i = 0; i < this.propPool.length; i++) {
      const slot = this.propPool[i];
      const prop = g.props[i];
      if (!prop) {
        slot.mainMesh.visible = false;
        continue;
      }
      const relZ = (prop.z + prop.depth * 0.5) - g.worldZ;
      if (relZ < -26 || relZ > 225) {
        slot.mainMesh.visible = false;
        continue;
      }
      const s = prop.side;
      const wallW = 24;
      const innerEdge = CANYON_HALF_W * (1.02 + prop.setback * 0.04);
      const px = s * (innerEdge + wallW * 0.5);
      const pz = -relZ;

      if (g.env === 'city') {
        const bIdx = Math.floor(prop.seed) % this.buildingMats.length;
        slot.mainMesh.material = this.buildingMats[bIdx];
        slot.mainMesh.scale.set(wallW, prop.height, prop.depth);
        slot.mainMesh.position.set(px, prop.height * 0.5, pz);
        slot.mainMesh.visible = true;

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
      } else if (g.env === 'forest') {
        // Real cylindrical tapered redwood trunks + 4 stacked textured pine tiers (ZERO square boxes or smooth balls!)
        slot.mainMesh.visible = false;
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
      } else if (g.env === 'canyon') {
        slot.mainMesh.material = this.shared.rockMat;
        slot.mainMesh.scale.set(wallW, prop.height, prop.depth);
        slot.mainMesh.position.set(px, prop.height * 0.5, pz);
        slot.mainMesh.visible = true;
      } else {
        slot.mainMesh.visible = false;
        pushInst(this.crownInst, crownN++, s * (innerEdge + 4), prop.height * 0.62, pz, 18, 10, 18);
        pushInst(this.crownInst, crownN++, s * (innerEdge + 2), prop.height * 0.80, pz, 15, 9, 15);
        if (prop.hasSpire) {
          pushInst(this.spireInst, spireN++, s * (innerEdge + 2), prop.height * 0.96, pz, 5, 22, 5);
        }
      }
    }
    const commitInst = (inst, count) => {
      inst.count = count;
      inst.visible = count > 0;
      if (count > 0) inst.instanceMatrix.needsUpdate = true;
    };
    commitInst(this.roofInst, roofN);
    commitInst(this.setbackInst, setbackN);
    commitInst(this.hvacInst, hvacN);
    commitInst(this.antennaInst, antennaN);
    commitInst(this.beaconInst, beaconN);
    commitInst(this.forestTrunkInst, forestTrunkN);
    commitInst(this.forestPineInst, forestPineN);
    commitInst(this.crownInst, crownN);
    commitInst(this.spireInst, spireN);

    // 2. Sync Roadside Streetlamps & Realistic Organic-Leaf Boulevard Street Trees in City Mode
    let lampN = 0, treeTrunkN = 0, treeCrownN = 0;
    if (g.env === 'city') {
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

      // Organic leafy boulevard trees along both sidewalks + center landscaped median (no cars/people!)
      const treeSpacing = 22;
      const treeBase = Math.floor(g.worldZ / treeSpacing) * treeSpacing;
      for (let row = 0; row < 10; row++) {
        const tz = treeBase + (row + 1) * treeSpacing - g.worldZ;
        if (tz < -6 || tz > 225) continue;
        const pz = -tz;
        const worldIdx = Math.round((treeBase + (row + 1) * treeSpacing) / treeSpacing);
        for (const side of [-1, 1]) {
          if (treeTrunkN >= 36 || treeCrownN >= 93) break;
          const tx = side * (CANYON_HALF_W * 0.78);
          const sc = 0.92 + ((worldIdx * 37 + (side > 0 ? 11 : 0)) % 7) * 0.06;
          pushInst(this.streetTreeTrunkInst, treeTrunkN++, tx, 3.2 * sc, pz, 0.72, 6.4 * sc, 0.72, worldIdx);
          pushInst(this.streetTreeCrownInst, treeCrownN++, tx, 8.2 * sc, pz, 4.4 * sc, 4.2 * sc, 4.4 * sc, worldIdx * 0.7);
          pushInst(this.streetTreeCrownInst, treeCrownN++, tx - side * 1.1, 10.2 * sc, pz + 0.6, 3.4 * sc, 3.2 * sc, 3.4 * sc, worldIdx * 1.4);
          pushInst(this.streetTreeCrownInst, treeCrownN++, tx + side * 0.6, 6.8 * sc, pz - 0.8, 3.2 * sc, 3.0 * sc, 3.2 * sc, worldIdx * 2.1);
        }
        // Compact center median trees every second block
        if (worldIdx % 2 === 0 && treeTrunkN < 36 && treeCrownN < 94) {
          pushInst(this.streetTreeTrunkInst, treeTrunkN++, 0, 2.5, pz, 0.55, 5.0, 0.55, worldIdx);
          pushInst(this.streetTreeCrownInst, treeCrownN++, 0, 6.4, pz, 3.0, 2.9, 3.0, worldIdx * 0.9);
          pushInst(this.streetTreeCrownInst, treeCrownN++, 0.2, 8.0, pz - 0.3, 2.3, 2.2, 2.3, worldIdx * 1.7);
        }
      }
    }
    commitInst(this.lampPoleInst, lampN);
    commitInst(this.lampArmInst, lampN);
    commitInst(this.lampGlobeInst, lampN);
    commitInst(this.streetTreeTrunkInst, treeTrunkN);
    commitInst(this.streetTreeCrownInst, treeCrownN);

    // 3. Sync Non-City Movers (City mode stays clean: trees & street only, zero cars/people!)
    for (let i = 0; i < this.vehiclePool.length; i++) {
      const v = this.vehiclePool[i];
      const m = g.movers[i];
      if (g.env === 'city' || !m) {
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
      v.bodyMat.color.set(g.env === 'canyon' ? (m.isTaxi ? '#ff9f1c' : '#e64739') : g.env === 'forest' ? '#5e6b62' : '#ffffff');
      v.bodyMat.metalness = 0.15;
      v.bodyMat.clearcoat = g.env === 'canyon' ? 0.6 : 0.1;
      v.lower.scale.set(2.4, g.env === 'clouds' ? 0.35 : 1.1, g.env === 'canyon' ? 4.4 : 2.4);
      v.lower.position.set(0, g.env === 'clouds' ? 12 + Math.sin(g.elapsed * 3 + m.phase) * 2 : 0.55, 0);
      v.cabin.visible = false;
      v.taxiSign.visible = false;
      for (const wh of v.wheels) wh.visible = false;
      v.frontLightL.visible = v.frontLightR.visible = v.rearLightL.visible = v.rearLightR.visible = false;
      v.group.position.set(vx, 0, vz);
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
    this.launchPlatform.visible = ledgeRelZ > -18;
    if (this.launchPlatform.visible) {
      this.launchPlatform.scale.set(CANYON_HALF_W * 1.5, 66, 12);
      this.launchPlatform.position.set(0, 33, -ledgeRelZ);
    }

    const remRelZ = (g.targetDistance - g.distance) / 3.2;
    this.finishGroup.visible = remRelZ > -15 && remRelZ < 240;
    if (this.finishGroup.visible) {
      this.finishGroup.position.set(0, 0, -remRelZ);
    }

    // 6. Sync 1P / 2P Articulated PBR Heroes & Glowing 3D Web Ropes
    const twoP = g.heroes.length > 1;
    for (let i = 0; i < this.heroes.length; i++) {
      const hm = this.heroes[i];
      const hr = g.heroes[i];
      if (!hr || hr.crashed) {
        hm.root.visible = false;
        hm.leftRopeMesh.visible = false;
        hm.rightRopeMesh.visible = false;
        continue;
      }
      hm.root.visible = true;
      const hx = hr.laneX * (twoP ? 10.5 : 8.5);
      const hy = clamp(hr.alt, 1.5, 96);
      const hz = HERO_Z;
      hm.root.position.set(hx, hy, hz);

      const swinging = hr.leftRope.active || hr.rightRope.active;
      const bank = clamp((hr.laneX - hr.baseX) * 0.45 + (hr.rightRope.active ? 0.22 : 0) - (hr.leftRope.active ? 0.22 : 0), -0.45, 0.45);
      hm.root.rotation.set(swinging ? -0.30 : 0.42, 0, -bank);

      // Animate arms high in a dramatic V when web-swinging, swept back smoothly when diving (no rigid T-pose!)
      hm.leftArm.pivot.rotation.z = hr.leftRope.active ? 0.58 : 2.15;
      hm.leftArm.pivot.rotation.x = hr.leftRope.active ? -0.28 : 0.55;
      hm.rightArm.pivot.rotation.z = hr.rightRope.active ? -0.58 : -2.15;
      hm.rightArm.pivot.rotation.x = hr.rightRope.active ? -0.28 : 0.55;

      const legBend = swinging ? -0.48 : -0.25;
      hm.leftLeg.rotation.x = legBend;
      hm.rightLeg.rotation.x = legBend;

      hm.root.updateMatrixWorld(true);

      // Stretch glowing 3D cylindrical web ropes from exact world hand positions to 3D wall anchor points!
      const syncRope = (ropeData, handObj, ropeMesh) => {
        if (!ropeData.active) {
          ropeMesh.visible = false;
          return;
        }
        handObj.getWorldPosition(this.tmpA);
        const relZ = Math.max(8, ropeData.anchorZ - g.worldZ);
        this.tmpB.set(ropeData.sideX * CANYON_HALF_W * 1.02, clamp(ropeData.anchorAlt, 32, 128), -relZ);
        const shootT = clamp(ropeData.shootT, 0.08, 1);
        this.tmpB.lerpVectors(this.tmpA, this.tmpB, shootT);
        this.tmpDir.subVectors(this.tmpB, this.tmpA);
        const dist = this.tmpDir.length();
        if (dist < 0.2) {
          ropeMesh.visible = false;
          return;
        }
        ropeMesh.visible = true;
        ropeMesh.position.copy(this.tmpA).addScaledVector(this.tmpDir, 0.5);
        ropeMesh.scale.set(1, dist, 1);
        ropeMesh.quaternion.setFromUnitVectors(this.tmpUp, this.tmpDir.normalize());
      };

      syncRope(hr.leftRope, hm.leftArm.hand, hm.leftRopeMesh);
      syncRope(hr.rightRope, hm.rightArm.hand, hm.rightRopeMesh);
    }

    // Render full HDR + half-res selective Bloom + ACESFilmic OutputPass!
    this.composer.render();

    // Composite seamlessly onto the existing 2D gameplay canvas (HUD draws cleanly on top!)
    ctx.drawImage(this.canvas, 0, 0, w, h);
    return true;
  }

  dispose() {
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
          collectTex(m.roughnessMap);
          collectTex(m.bumpMap);
          collectTex(m.emissiveMap);
        }
      }
    });
    for (const set of [this.asphaltTex, this.sidewalkTex, this.natureTex, ...(this.buildingTexSets || [])]) {
      if (set) Object.values(set).forEach(collectTex);
    }
    collectTex(this.finishBannerTex);
    geos.forEach(g => g.dispose());
    mats.forEach(m => m.dispose());
    texs.forEach(t => t.dispose());
    this.bloomPass?.dispose?.();
    this.outputPass?.dispose?.();
    this.composer?.dispose();
    this.renderTarget?.dispose();
    this.envRT?.dispose();
    this.renderer?.dispose();
  }
}

let instance = null;
let failed = false;

export function renderSwing3D(ctx, w, h, g) {
  if (failed || typeof document === 'undefined' || !w || !h) return false;
  if (!instance) {
    try {
      instance = new Swing3DRenderer();
    } catch {
      failed = true;
      return false;
    }
  }
  try {
    return instance.render(ctx, w, h, g);
  } catch {
    return false;
  }
}

export function disposeSwing3D() {
  if (instance) {
    try { instance.dispose(); } catch {}
    instance = null;
  }
}
