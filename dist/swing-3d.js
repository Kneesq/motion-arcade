// GTA-Style Cinematic Three.js WebGL PBR Renderer for Sky Swing (高空穿梭).
// Pure rendering layer: reads state from dist/swing.js without modifying any gameplay,
// physics, input, scoring, or camera hand-tracking logic.
// Pipeline:
//   1. ACESFilmicToneMapping (exposure 1.05–1.12) + SRGBColorSpace
//   2. 3-point lighting: low-angle sunset DirectionalLight (PCFSoftShadowMap) + HemisphereLight + Rim light
//   3. Exponential atmospheric haze (FogExp2) + procedural sky dome + PMREMGenerator IBL
//   4. Full PBR (MeshStandardMaterial / MeshPhysicalMaterial) + procedural CanvasTextures (asphalt puddles, sidewalks, 4 building facades, clearcoat vehicles)
//   5. Lightweight EffectComposer: RenderPass -> selective UnrealBloomPass (threshold > 1.0) -> Vignette & micro Chromatic Aberration -> OutputPass
import * as THREE from './vendor/three/three.module.js';
import {EffectComposer} from './vendor/three/postprocessing/EffectComposer.js';
import {RenderPass} from './vendor/three/postprocessing/RenderPass.js';
import {UnrealBloomPass} from './vendor/three/postprocessing/UnrealBloomPass.js';
import {ShaderPass} from './vendor/three/postprocessing/ShaderPass.js';
import {OutputPass} from './vendor/three/postprocessing/OutputPass.js';
import {RoomEnvironment} from './vendor/three/environments/RoomEnvironment.js';
import {
  createAsphaltTextures,
  createSidewalkTextures,
  createBuildingTextureSet,
  createNatureTextures
} from './swing-textures.js?v=1';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const CANYON_HALF_W = 22.5;
const HERO_Z = -15.0;

// Per-scene cinematic lighting, tone mapping exposure, fog, and sky palette presets
export const SCENE_LIGHTING_PRESETS = {
  city: {
    // GTA V Los Santos Golden Hour: rich contrast, zero sky whiteout, selective HDR bloom only on lights
    exposure: 1.08,
    skyTop: '#152b5c',
    skyMid: '#7d5a76',
    skyHorizon: '#e88743',
    sunColor: '#ffba6b',
    sunIntensity: 2.65,
    sunPos: [-48, 32, 26],
    hemiSky: '#73acf2',
    hemiGround: '#453126',
    hemiIntensity: 0.92,
    rimColor: '#90c2ff',
    rimIntensity: 0.65,
    fogColor: '#c88660',
    fogDensity: 0.0034,
    bloomStrength: 0.32,
    bloomRadius: 0.42,
    bloomThreshold: 1.15
  },
  forest: {
    exposure: 1.08,
    skyTop: '#245d68',
    skyMid: '#78bda2',
    skyHorizon: '#f6df9e',
    sunColor: '#ffe09e',
    sunIntensity: 2.70,
    sunPos: [-45, 38, 35],
    hemiSky: '#98e0c8',
    hemiGround: '#2f4528',
    hemiIntensity: 1.02,
    rimColor: '#c9f5b5',
    rimIntensity: 0.55,
    fogColor: '#b7d4a6',
    fogDensity: 0.0048,
    bloomStrength: 0.28,
    bloomRadius: 0.40,
    bloomThreshold: 1.10
  },
  canyon: {
    exposure: 1.10,
    skyTop: '#2458a8',
    skyMid: '#7daee0',
    skyHorizon: '#f7b97c',
    sunColor: '#ffbe7d',
    sunIntensity: 2.95,
    sunPos: [-56, 32, 34],
    hemiSky: '#8cc5ff',
    hemiGround: '#6e3a24',
    hemiIntensity: 0.95,
    rimColor: '#ffcf9e',
    rimIntensity: 0.60,
    fogColor: '#d99e78',
    fogDensity: 0.0043,
    bloomStrength: 0.30,
    bloomRadius: 0.40,
    bloomThreshold: 1.10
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
    hemiIntensity: 1.15,
    rimColor: '#fff2cc',
    rimIntensity: 0.65,
    fogColor: '#dfdfe8',
    fogDensity: 0.0038,
    bloomStrength: 0.30,
    bloomRadius: 0.45,
    bloomThreshold: 1.12
  }
};

// Lightweight post-processing shader: subtle cinematic radial vignette + micro edge chromatic aberration
const CinematicPostShader = {
  uniforms: {
    tDiffuse: {value: null},
    uVignetteDarkness: {value: 0.26},
    uVignetteOffset: {value: 1.14},
    uChromatic: {value: 0.0012}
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
    uniform float uVignetteDarkness;
    uniform float uVignetteOffset;
    uniform float uChromatic;
    varying vec2 vUv;
    void main() {
      vec2 centered = vUv - 0.5;
      float dist = length(centered);
      vec2 caOff = centered * dist * uChromatic;
      float r = texture2D(tDiffuse, vUv + caOff).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - caOff).b;
      vec3 col = vec3(r, g, b);
      float vig = smoothstep(uVignetteOffset, 0.35, dist);
      col *= mix(1.0 - uVignetteDarkness, 1.0, vig);
      gl_FragColor = vec4(col, 1.0);
    }
  `
};

// Procedural sunset/atmospheric gradient sky sphere shader
function createSkyDome(preset) {
  const geo = new THREE.SphereGeometry(420, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: {value: new THREE.Color(preset.skyTop)},
      uMid: {value: new THREE.Color(preset.skyMid)},
      uHorizon: {value: new THREE.Color(preset.skyHorizon)},
      uSunDir: {value: new THREE.Vector3(-0.12, 0.14, -0.98).normalize()}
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
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.34, h));
        col = mix(col, uTop, smoothstep(0.26, 0.84, h));
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        col += vec3(0.95, 0.56, 0.24) * pow(sunAmt, 10.0) * 0.38;
        col += vec3(1.00, 0.80, 0.48) * pow(sunAmt, 140.0) * 0.45;
        col = min(col, vec3(0.96, 0.88, 0.78));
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

// Build an articulated PBR 3D Superhero group (P1 Red/Navy or P2 Cyan/Purple)
function createHeroMesh(heroIdx) {
  const isP1 = heroIdx === 0;
  const primaryCol = isP1 ? '#cc1c26' : '#1aaee8';
  const secondaryCol = isP1 ? '#1a2c54' : '#422570';
  const emblemCol = isP1 ? '#12151f' : '#e8f6ff';

  const suitPrimary = new THREE.MeshPhysicalMaterial({
    color: primaryCol,
    roughness: 0.42,
    metalness: 0.14,
    clearcoat: 0.35,
    clearcoatRoughness: 0.35
  });
  const suitSecondary = new THREE.MeshPhysicalMaterial({
    color: secondaryCol,
    roughness: 0.52,
    metalness: 0.12,
    clearcoat: 0.22,
    clearcoatRoughness: 0.45
  });
  const maskMat = new THREE.MeshPhysicalMaterial({
    color: primaryCol,
    roughness: 0.32,
    metalness: 0.15,
    clearcoat: 0.55,
    clearcoatRoughness: 0.24
  });
  const emblemMat = new THREE.MeshStandardMaterial({
    color: emblemCol,
    roughness: 0.35,
    metalness: 0.35
  });
  const gloveGlowMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: isP1 ? '#b8e8ff' : '#94f2ff',
    emissiveIntensity: 1.4,
    roughness: 0.25
  });

  const root = new THREE.Group();

  // Torso & pelvis
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.48, 1.45, 14), suitPrimary);
  torso.position.y = 0.25;
  torso.castShadow = true;
  root.add(torso);

  const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.50, 12, 10), suitSecondary);
  pelvis.position.y = -0.45;
  pelvis.castShadow = true;
  root.add(pelvis);

  // Back spider emblem
  const emblem = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), emblemMat);
  emblem.scale.set(0.7, 1.1, 0.35);
  emblem.position.set(0, 0.32, 0.56);
  root.add(emblem);

  // Head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.46, 16, 14), maskMat);
  head.position.set(0, 1.32, 0.02);
  head.scale.set(0.94, 1.06, 0.98);
  head.castShadow = true;
  root.add(head);

  // Articulated arms (pivoted at shoulders)
  const makeArm = side => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.72, 0.78, 0);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 1.25, 6, 10), suitPrimary);
    arm.position.set(0, 0.65, 0);
    arm.castShadow = true;
    pivot.add(arm);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.20, 10, 8), gloveGlowMat);
    hand.position.set(0, 1.38, 0);
    pivot.add(hand);
    root.add(pivot);
    return {pivot, hand};
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // Articulated legs (thigh + shin/boot)
  const makeLeg = side => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.32, -0.48, 0);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.72, 6, 10), suitSecondary);
    thigh.position.set(side * 0.16, -0.42, -0.18);
    thigh.rotation.x = 0.55;
    thigh.rotation.z = side * 0.25;
    thigh.castShadow = true;
    pivot.add(thigh);
    const boot = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.70, 6, 10), suitPrimary);
    boot.position.set(side * 0.22, -0.95, 0.22);
    boot.rotation.x = -0.65;
    boot.castShadow = true;
    pivot.add(boot);
    root.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // Glowing 3D web-rope cylinders
  const ropeGeo = new THREE.CylinderGeometry(0.085, 0.055, 1, 8, 1, true);
  const ropeMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#cceeff',
    emissiveIntensity: 1.9,
    roughness: 0.2,
    metalness: 0.1
  });
  const leftRopeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  const rightRopeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  leftRopeMesh.visible = false;
  rightRopeMesh.visible = false;

  root.scale.setScalar(1.38);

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
  lower.castShadow = true;
  lower.receiveShadow = true;
  group.add(lower);

  const cabin = new THREE.Mesh(shared.boxGeo, shared.carGlassMat);
  cabin.castShadow = true;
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

// Build a roadside metallic streetlamp + warm glowing HDR bulb
function createStreetlamp(shared) {
  const group = new THREE.Group();
  const pole = new THREE.Mesh(shared.poleGeo, shared.metalDarkMat);
  pole.position.y = 5.5;
  pole.castShadow = true;
  group.add(pole);

  const arm = new THREE.Mesh(shared.boxGeo, shared.metalDarkMat);
  arm.scale.set(2.4, 0.16, 0.16);
  arm.position.set(1.1, 10.9, 0);
  group.add(arm);

  const lamp = new THREE.Mesh(shared.boxGeo, shared.lampGlowMat);
  lamp.scale.set(0.95, 0.24, 0.42);
  lamp.position.set(2.15, 10.75, 0);
  group.add(lamp);
  return group;
}

class Swing3DRenderer {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false, // MSAA handled cleanly by EffectComposer/pixelRatio; crisp & fast on mobile GPU
      powerPreference: 'high-performance',
      alpha: false
    });
    const isMobile = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 760;
    this.maxDpr = isMobile ? 1.35 : 1.6;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = SCENE_LIGHTING_PRESETS.city.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 520);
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

    // 2. Three-Point + Hemisphere Lighting Rig
    this.hemiLight = new THREE.HemisphereLight('#7fb5ff', '#4a3930', 0.95);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#ffc98a', 2.85);
    this.sunLight.castShadow = true;
    const shadowSize = isMobile ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 260;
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
      ringGeo: new THREE.TorusGeometry(3.4, 0.42, 14, 32),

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
        color: '#2d5c2b',
        roughness: 0.90,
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
        color: '#525861',
        roughness: 0.82,
        metalness: 0.12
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
        emissiveIntensity: 3.4,
        roughness: 0.15
      }),
      neonMats: [
        new THREE.MeshStandardMaterial({color: '#ff526b', emissive: '#ff2b52', emissiveIntensity: 2.9, roughness: 0.2}),
        new THREE.MeshStandardMaterial({color: '#52ebff', emissive: '#1fd6ff', emissiveIntensity: 2.9, roughness: 0.2}),
        new THREE.MeshStandardMaterial({color: '#ffbe47', emissive: '#ff9d1c', emissiveIntensity: 2.8, roughness: 0.2})
      ],
      ringMat: new THREE.MeshStandardMaterial({
        color: '#ffd447',
        emissive: '#ffa61a',
        emissiveIntensity: 1.45,
        metalness: 0.92,
        roughness: 0.16,
        envMapIntensity: 1.5
      }),
      barkMat: new THREE.MeshStandardMaterial({
        map: this.natureTex.barkMap,
        bumpMap: this.natureTex.barkBump,
        bumpScale: 0.28,
        roughness: 0.92,
        metalness: 0.02
      }),
      canopyMat: new THREE.MeshStandardMaterial({
        color: '#347d38',
        roughness: 0.78,
        metalness: 0.04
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

    // 4 PBR Skyscraper Facade Materials (Glass, Brick, Art-Deco Limestone, Dark Corporate)
    this.buildingMats = this.buildingTexSets.map(set => new THREE.MeshStandardMaterial({
      map: set.map,
      roughnessMap: set.roughnessMap,
      bumpMap: set.bumpMap,
      bumpScale: set.glass ? 0.08 : 0.18,
      emissive: '#ffffff',
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 1.45,
      roughness: 1.0, // Driven by roughnessMap (glass ~0.086, stone ~0.85)
      metalness: set.glass ? 0.58 : 0.14,
      envMapIntensity: set.glass ? 1.65 : 1.05
    }));

    // 5. Ground Road, Sidewalks, Stream/River & Cloud Deck
    this.roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(CANYON_HALF_W * 1.62, 460), this.shared.asphaltMat);
    this.roadMesh.rotation.x = -Math.PI * 0.5;
    this.roadMesh.position.set(0, 0, -200);
    this.roadMesh.receiveShadow = true;
    this.scene.add(this.roadMesh);

    this.sidewalkL = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.45, 460), this.shared.sidewalkMat);
    this.sidewalkL.position.set(-CANYON_HALF_W * 0.96, 0.22, -200);
    this.sidewalkL.receiveShadow = true;
    this.sidewalkR = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.45, 460), this.shared.sidewalkMat);
    this.sidewalkR.position.set(CANYON_HALF_W * 0.96, 0.22, -200);
    this.sidewalkR.receiveShadow = true;
    this.scene.add(this.sidewalkL, this.sidewalkR);

    this.streamMesh = new THREE.Mesh(new THREE.PlaneGeometry(16, 460), this.shared.waterMat);
    this.streamMesh.rotation.x = -Math.PI * 0.5;
    this.streamMesh.position.set(0, 0.08, -200);
    this.streamMesh.receiveShadow = true;
    this.streamMesh.visible = false;
    this.scene.add(this.streamMesh);

    // 6. Reusable Object Pools (Zero per-frame GC!)
    this.propPool = [];
    for (let i = 0; i < 24; i++) {
      const group = new THREE.Group();
      // Main building/cliff/trunk volume
      const mainMesh = new THREE.Mesh(this.shared.boxGeo, this.buildingMats[i % 4]);
      mainMesh.castShadow = true;
      mainMesh.receiveShadow = true;
      group.add(mainMesh);
      // Rooftop cap + rooftop HVAC box + neon sign bar + foliage crown (toggled per env)
      const roof = new THREE.Mesh(this.shared.boxGeo, this.shared.roofMat);
      roof.receiveShadow = true;
      group.add(roof);
      const hvac = new THREE.Mesh(this.shared.boxGeo, this.shared.metalDarkMat);
      group.add(hvac);
      const neon = new THREE.Mesh(this.shared.boxGeo, this.shared.neonMats[i % 3]);
      group.add(neon);
      const crownA = new THREE.Mesh(this.shared.sphereGeo, this.shared.canopyMat);
      const crownB = new THREE.Mesh(this.shared.sphereGeo, this.shared.canopyMat);
      crownA.castShadow = true;
      group.add(crownA, crownB);
      const spire = new THREE.Mesh(this.shared.coneGeo, this.shared.spireMat);
      group.add(spire);
      const beacon = new THREE.Mesh(this.shared.sphereGeo, this.shared.beaconMat);
      group.add(beacon);

      group.visible = false;
      this.scene.add(group);
      this.propPool.push({group, mainMesh, roof, hvac, neon, crownA, crownB, spire, beacon});
    }

    // Distant skyline backdrop silhouettes flanking the sunlit boulevard corridor (6 towers at Z = -285)
    this.skylineGroup = new THREE.Group();
    const skySpecs = [[-66, 132, 22], [-42, 160, 22], [-24, 86, 18], [24, 92, 18], [44, 166, 22], [68, 126, 20]];
    skySpecs.forEach(([sx, sh, sw], idx) => {
      const m = new THREE.Mesh(this.shared.boxGeo, this.buildingMats[idx % 4]);
      m.scale.set(sw, sh, 18);
      m.position.set(sx, sh * 0.5, -285);
      this.skylineGroup.add(m);
    });
    this.scene.add(this.skylineGroup);

    // Streetlamps pool (16 lamps along left & right sidewalks in city mode)
    this.lampPool = [];
    for (let i = 0; i < 16; i++) {
      const lamp = createStreetlamp(this.shared);
      lamp.visible = false;
      this.scene.add(lamp);
      this.lampPool.push(lamp);
    }

    // Vehicle / mover pool (16 clearcoated PBR vehicles / canyon rafts / forest boulders)
    this.vehiclePool = [];
    for (let i = 0; i < 16; i++) {
      const v = createVehicleMesh(this.shared);
      v.group.visible = false;
      this.scene.add(v.group);
      this.vehiclePool.push(v);
    }

    // Aerial golden torus rings pool (8 rings)
    this.ringPool = [];
    for (let i = 0; i < 8; i++) {
      const rm = new THREE.Mesh(this.shared.ringGeo, this.shared.ringMat);
      rm.visible = false;
      this.scene.add(rm);
      this.ringPool.push(rm);
    }

    // Launch platform + 3D Finish Station Portal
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
    const fBannerMat = new THREE.MeshStandardMaterial({
      map: createFinishBannerTexture(),
      emissive: '#ffffff',
      emissiveMap: createFinishBannerTexture(),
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

    // Hero meshes (P1 & P2) + their 3D web ropes
    this.heroes = [createHeroMesh(0), createHeroMesh(1)];
    for (const h of this.heroes) {
      h.root.visible = false;
      this.scene.add(h.root, h.leftRopeMesh, h.rightRopeMesh);
    }

    // 7. Post-Processing Pipeline (EffectComposer with HDR HalfFloatTarget)
    const targetType = this.renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.renderTarget = new THREE.WebGLRenderTarget(640, 360, {type: targetType});
    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(640, 360),
      SCENE_LIGHTING_PRESETS.city.bloomStrength,
      SCENE_LIGHTING_PRESETS.city.bloomRadius,
      SCENE_LIGHTING_PRESETS.city.bloomThreshold
    );
    this.cinematicPass = new ShaderPass(CinematicPostShader);
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.cinematicPass);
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
    this.skyDome.material.uniforms.uSunDir.value.set(env === 'city' ? -0.10 : p.sunPos[0] * 0.008, env === 'city' ? 0.14 : 0.24, -0.98).normalize();

    // Swap ground materials per scene
    if (env === 'city') {
      this.roadMesh.material = this.shared.asphaltMat;
      this.sidewalkL.visible = true;
      this.sidewalkR.visible = true;
      this.sidewalkL.material = this.shared.sidewalkMat;
      this.sidewalkR.material = this.shared.sidewalkMat;
      this.streamMesh.visible = false;
      this.skylineGroup.visible = true;
    } else if (env === 'forest') {
      this.roadMesh.material = this.shared.forestFloorMat;
      this.sidewalkL.visible = false;
      this.sidewalkR.visible = false;
      this.streamMesh.visible = true;
      this.skylineGroup.visible = false;
    } else if (env === 'canyon') {
      this.roadMesh.material = this.shared.waterMat;
      this.sidewalkL.visible = true;
      this.sidewalkR.visible = true;
      this.sidewalkL.material = this.shared.rockMat;
      this.sidewalkR.material = this.shared.rockMat;
      this.streamMesh.visible = false;
      this.skylineGroup.visible = false;
    } else {
      this.roadMesh.material = this.shared.cloudFloorMat;
      this.sidewalkL.visible = false;
      this.sidewalkR.visible = false;
      this.streamMesh.visible = false;
      this.skylineGroup.visible = false;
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
    this.bloomPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    this.camera.aspect = w / Math.max(1, h);
    this.camera.fov = w < h ? 68 : 56;
    this.camera.updateProjectionMatrix();
  }

  render(ctx, w, h, g) {
    this.resize(w, h);
    this.applyEnvPreset(g.env);

    const preset = SCENE_LIGHTING_PRESETS[g.env] || SCENE_LIGHTING_PRESETS.city;
    const camX = g.camX * CANYON_HALF_W * 0.85;
    const camY = Math.max(8, g.camAlt + 4.3);
    this.camera.position.set(camX, camY, 2.5);
    const lookY = clamp(camY - 4.2 + g.camVy * 0.14, 4, 92);
    this.camera.lookAt(camX * 0.65, lookY, -75);

    // Keep sky dome & directional shadow frustum anchored to camera
    this.skyDome.position.set(camX, camY * 0.3, -10);
    this.sunLight.position.set(camX + preset.sunPos[0], camY + preset.sunPos[1], -55 + preset.sunPos[2]);
    this.sunLight.target.position.set(camX, 0, -55);
    this.sunLight.target.updateMatrixWorld();

    // Scroll road, sidewalk, and water UV textures seamlessly with worldZ!
    const roadScroll = (g.worldZ * 0.022) % 1;
    this.asphaltTex.map.offset.y = -roadScroll;
    this.asphaltTex.roughnessMap.offset.y = -roadScroll;
    this.asphaltTex.bumpMap.offset.y = -roadScroll;
    this.sidewalkTex.map.offset.y = -(g.worldZ * 0.036) % 1;
    this.sidewalkTex.roughnessMap.offset.y = -(g.worldZ * 0.036) % 1;
    this.sidewalkTex.bumpMap.offset.y = -(g.worldZ * 0.036) % 1;
    this.natureTex.waterBump.offset.y = -(g.worldZ * 0.032 + g.elapsed * 0.04) % 1;

    // 1. Sync Canyon Buildings / Trees / Cliffs / Cloud Pillars from g.props
    for (let i = 0; i < this.propPool.length; i++) {
      const slot = this.propPool[i];
      const prop = g.props[i];
      if (!prop) {
        slot.group.visible = false;
        continue;
      }
      const relZ = (prop.z + prop.depth * 0.5) - g.worldZ;
      if (relZ < -26 || relZ > 245) {
        slot.group.visible = false;
        continue;
      }
      slot.group.visible = true;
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

        // 3D Rooftop slab + HVAC box + optional blinking aviation beacon
        slot.roof.visible = true;
        slot.roof.scale.set(wallW + 0.6, 1.2, prop.depth + 0.6);
        slot.roof.position.set(px, prop.height + 0.6, pz);

        slot.hvac.visible = true;
        slot.hvac.scale.set(5.5, 3.2, 6.2);
        slot.hvac.position.set(px - s * 4.5, prop.height + 2.4, pz);

        // Ground-floor storefront neon sign (triggers selective Bloom & reflects in asphalt puddles!)
        slot.neon.visible = prop.hasAwning;
        slot.neon.scale.set(0.45, 1.1, prop.depth * 0.42);
        slot.neon.position.set(s * (innerEdge - 0.25), 8.2, pz);

        slot.beacon.visible = prop.height > 125 && Math.sin(g.elapsed * 4.5 + prop.seed) > 0.1;
        slot.beacon.scale.setScalar(0.55);
        slot.beacon.position.set(px - s * 5.0, prop.height + 4.8, pz);

        slot.crownA.visible = false;
        slot.crownB.visible = false;
        slot.spire.visible = false;
      } else if (g.env === 'forest') {
        slot.mainMesh.material = this.shared.barkMat;
        slot.mainMesh.scale.set(6.5, prop.height, 6.5);
        slot.mainMesh.position.set(s * (innerEdge + 3.2), prop.height * 0.5, pz);
        slot.mainMesh.visible = true;
        slot.crownA.visible = true;
        slot.crownA.material = this.shared.canopyMat;
        slot.crownA.scale.set(16, 12, 16);
        slot.crownA.position.set(s * (innerEdge - 2.0), prop.height * 0.86, pz);
        slot.crownB.visible = true;
        slot.crownB.material = this.shared.canopyMat;
        slot.crownB.scale.set(13, 10, 13);
        slot.crownB.position.set(s * (innerEdge + 4.0), prop.height * 0.68, pz - 4);
        slot.roof.visible = slot.hvac.visible = slot.neon.visible = slot.spire.visible = slot.beacon.visible = false;
      } else if (g.env === 'canyon') {
        slot.mainMesh.material = this.shared.rockMat;
        slot.mainMesh.scale.set(wallW, prop.height, prop.depth);
        slot.mainMesh.position.set(px, prop.height * 0.5, pz);
        slot.mainMesh.visible = true;
        slot.roof.visible = slot.hvac.visible = slot.neon.visible = slot.crownA.visible = slot.crownB.visible = slot.spire.visible = slot.beacon.visible = false;
      } else {
        // Cloud Kingdom: puffy cumulus pillars + floating golden spires
        slot.mainMesh.visible = false;
        slot.crownA.visible = true;
        slot.crownA.material = this.shared.cloudMat;
        slot.crownA.scale.set(18, 10, 18);
        slot.crownA.position.set(s * (innerEdge + 4), prop.height * 0.62, pz);
        slot.crownB.visible = true;
        slot.crownB.material = this.shared.cloudMat;
        slot.crownB.scale.set(15, 9, 15);
        slot.crownB.position.set(s * (innerEdge + 2), prop.height * 0.80, pz);
        slot.spire.visible = prop.hasSpire;
        slot.spire.scale.set(5, 22, 5);
        slot.spire.position.set(s * (innerEdge + 2), prop.height * 0.96, pz);
        slot.roof.visible = slot.hvac.visible = slot.neon.visible = slot.beacon.visible = false;
      }
    }

    // 2. Sync Roadside Streetlamps in City Mode
    const lampSpacing = 32;
    const lampBase = Math.floor(g.worldZ / lampSpacing) * lampSpacing;
    for (let i = 0; i < this.lampPool.length; i++) {
      const lamp = this.lampPool[i];
      if (g.env !== 'city') {
        lamp.visible = false;
        continue;
      }
      const pairIdx = Math.floor(i / 2);
      const side = i % 2 === 0 ? -1 : 1;
      const lz = lampBase + (pairIdx + 1) * lampSpacing - g.worldZ;
      if (lz < -8 || lz > 240) {
        lamp.visible = false;
        continue;
      }
      lamp.visible = true;
      lamp.position.set(side * (CANYON_HALF_W * 0.85), 0.4, -lz);
      lamp.rotation.y = side < 0 ? 0 : Math.PI;
    }

    // 3. Sync Clearcoat PBR Vehicles / Canyon Rafts / Forest Boulders from g.movers
    for (let i = 0; i < this.vehiclePool.length; i++) {
      const v = this.vehiclePool[i];
      const m = g.movers[i];
      if (!m) {
        v.group.visible = false;
        continue;
      }
      const rz = m.z - g.worldZ;
      if (rz < 2 || rz > 215) {
        v.group.visible = false;
        continue;
      }
      v.group.visible = true;
      const vx = m.lane * CANYON_HALF_W * 0.78;
      const vz = -rz;

      if (g.env === 'city') {
        const wCar = m.isBus ? 3.5 : 2.65;
        const hCar = m.isBus ? 2.8 : 1.15;
        const lCar = m.isBus ? 10.2 : 5.3;
        v.bodyMat.color.set(m.isTaxi ? '#e6b41e' : m.color);
        v.bodyMat.metalness = m.isBus ? 0.45 : 0.78;
        v.bodyMat.clearcoat = 1.0;

        v.lower.scale.set(wCar, hCar, lCar);
        v.lower.position.set(0, hCar * 0.5 + 0.36, 0);

        v.cabin.visible = !m.isBus;
        v.cabin.scale.set(wCar * 0.84, 0.92, lCar * 0.54);
        v.cabin.position.set(0, hCar + 0.76, -0.15);

        const wy = 0.44;
        const wx = wCar * 0.50;
        const wz = lCar * 0.32;
        v.wheels[0].position.set(-wx, wy, -wz);
        v.wheels[1].position.set(wx, wy, -wz);
        v.wheels[2].position.set(-wx, wy, wz);
        v.wheels[3].position.set(wx, wy, wz);
        for (const wh of v.wheels) wh.visible = true;

        // Traffic going away (lane > 0) shows glowing red taillights toward camera (+Z), headlights forward (-Z)
        const away = m.lane > 0;
        const fz = away ? -lCar * 0.505 : lCar * 0.505;
        const rzLight = away ? lCar * 0.505 : -lCar * 0.505;
        for (const [lm, lx, lzL] of [
          [v.frontLightL, -wCar * 0.34, fz],
          [v.frontLightR, wCar * 0.34, fz],
          [v.rearLightL, -wCar * 0.34, rzLight],
          [v.rearLightR, wCar * 0.34, rzLight]
        ]) {
          lm.visible = true;
          lm.scale.set(0.62, 0.30, 0.16);
          lm.position.set(lx, hCar * 0.5 + 0.48, lzL);
        }

        v.taxiSign.visible = m.isTaxi && !m.isBus;
        v.taxiSign.scale.set(0.85, 0.28, 0.35);
        v.taxiSign.position.set(0, hCar + 1.28, -0.1);
        v.group.position.set(vx, 0, vz);
      } else {
        // Non-city movers (canyon rafts / forest boulders / cloud gliders)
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
    }

    // 4. Sync Golden PBR Aerial Torus Rings
    for (let i = 0; i < this.ringPool.length; i++) {
      const rm = this.ringPool[i];
      const r = g.rings[i];
      if (!r || r.collectedBy !== -1) {
        rm.visible = false;
        continue;
      }
      const rz = r.z - g.worldZ;
      if (rz < 2 || rz > 205) {
        rm.visible = false;
        continue;
      }
      rm.visible = true;
      const pulse = 1 + 0.06 * Math.sin(g.elapsed * 6 + r.pulse);
      rm.scale.setScalar(pulse);
      rm.position.set(r.lane * CANYON_HALF_W * 0.60, r.alt, -rz);
      rm.rotation.y = Math.sin(g.elapsed * 2 + r.pulse) * 0.25;
    }

    // 5. Launch Platform & 3D Finish Station Portal
    const ledgeRelZ = 14 - g.worldZ;
    this.launchPlatform.visible = ledgeRelZ > -18;
    if (this.launchPlatform.visible) {
      this.launchPlatform.scale.set(CANYON_HALF_W * 1.5, 66, 12);
      this.launchPlatform.position.set(0, 33, -ledgeRelZ);
    }

    const remRelZ = (g.targetDistance - g.distance) / 3.2;
    this.finishGroup.visible = remRelZ > -15 && remRelZ < 280;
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
      hm.root.rotation.set(swinging ? -0.35 : 0.28, 0, -bank);

      // Animate arms upward when shooting web ropes, relaxed when diving
      hm.leftArm.pivot.rotation.z = hr.leftRope.active ? 0.48 : 2.35;
      hm.leftArm.pivot.rotation.x = hr.leftRope.active ? -0.35 : 0.2;
      hm.rightArm.pivot.rotation.z = hr.rightRope.active ? -0.48 : -2.35;
      hm.rightArm.pivot.rotation.x = hr.rightRope.active ? -0.35 : 0.2;

      const legBend = swinging ? -0.58 : -0.18;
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

    // Subtle speed-reactive edge chromatic aberration for exhilarating swing feel
    const speedFactor = clamp((g.vz - 28) / 24, 0, 1);
    this.cinematicPass.uniforms.uChromatic.value = lerp(0.0010, 0.0020, speedFactor);

    // Render full HDR + selective Bloom + Vignette/CA + ACESFilmic OutputPass!
    this.composer.render();

    // Composite seamlessly onto the existing 2D gameplay canvas (HUD draws cleanly on top!)
    ctx.drawImage(this.canvas, 0, 0, w, h);
    return true;
  }

  dispose() {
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
