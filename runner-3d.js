import * as THREE from './vendor/three/three.module.js';
import {
  VISION_PCG_BIOMES,
  isVisionPcgEnv,
  loadVisionWorld,
  sampleScenicTrack
} from './visionpcg-host.js?v=2';

// First-person Three.js r187 WebGL renderer for Adventure Parkour (冒险跑酷) powered by Vision PCG 3D worlds!
// Glides steadily along the real 3D Vision PCG valley terrain (no running sway/bob), while preserving 100%
// of runner.js's existing A-B-C jump/duck physics, shattering fences, pickups, avatar, and split-screen!

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

let host = null;
let webglBlocked = false;
let lastInitError = '';

class RunnerVision3D {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 900);

    this.sun = new THREE.DirectionalLight(0xffe8bb, 3.38);
    this.sun.position.set(-1.12, 1.0, 0.29);
    this.hemi = new THREE.HemisphereLight(0xc1dfff, 0xffd4ac, 1.12);
    this.scene.add(this.sun, this.hemi);

    this.width = 0;
    this.height = 0;
    this.activeEnvId = '';
    this.requestedEnvId = '';
    this.worldHandle = null;
    this.loadingProgress = 0;
    this.loadError = '';
    this.loadSeq = 0;
    this.smoothGroundY = null;
    this.lastRiverReflectAt = -10;
  }

  ensureWorld(envId) {
    if (!isVisionPcgEnv(envId)) return;
    if (this.requestedEnvId === envId && (this.worldHandle || !this.loadError)) return;
    this.requestedEnvId = envId;
    this.loadError = '';
    this.loadingProgress = 0;
    const seq = ++this.loadSeq;

    loadVisionWorld(envId, {
      onProgress: p => {
        if (seq === this.loadSeq) this.loadingProgress = p;
      }
    }).then(handle => {
      if (seq !== this.loadSeq || !host) {
        handle.dispose();
        return;
      }
      this.clearWorld();
      this.worldHandle = handle;
      this.activeEnvId = envId;
      this.smoothGroundY = null;
      this.lastRiverReflectAt = -10;

      const m = handle.meta;
      this.sun.color.setHex(m.sunColor);
      this.sun.intensity = m.sunIntensity;
      this.sun.position.set(m.sunPos[0], m.sunPos[1], m.sunPos[2]);
      this.hemi.color.setHex(m.hemiSky);
      this.hemi.groundColor.setHex(m.hemiGround);
      this.hemi.intensity = m.hemiIntensity;
      this.renderer.toneMappingExposure = m.exposure;
      this.scene.fog = new THREE.Fog(m.fogColor, m.fogNear, m.fogFar);
      this.camera.far = Math.max(600, handle.size * 6.5);
      this.camera.updateProjectionMatrix();

      this.scene.add(handle.world, handle.sky);
    }).catch(err => {
      if (seq === this.loadSeq) {
        this.loadError = err?.message || '3D 场景载入失败';
      }
    });
  }

  clearWorld() {
    if (this.worldHandle) {
      this.worldHandle.world?.removeFromParent?.();
      this.worldHandle.sky?.removeFromParent?.();
      this.worldHandle.dispose();
      this.worldHandle = null;
      this.activeEnvId = '';
    }
  }

  resize(w, h) {
    const rw = Math.max(2, Math.round(w));
    const rh = Math.max(2, Math.round(h));
    if (rw === this.width && rh === this.height) return;
    this.width = rw;
    this.height = rh;
    this.renderer.setSize(rw, rh, false);
    this.camera.aspect = rw / rh;
    this.camera.updateProjectionMatrix();
  }

  render(ctx, w, h, envId, distance, elapsed, headOffset = 0, courseVariant = 0) {
    this.ensureWorld(envId);
    if (!this.worldHandle || this.activeEnvId !== envId) {
      return {
        ready: false,
        progress: this.loadingProgress,
        error: this.loadError
      };
    }

    this.resize(w, h);
    const wh = this.worldHandle;
    const travel = distance * 2.1 + courseVariant * 64;
    const cur = sampleScenicTrack(wh.size, travel, 0, wh.sampleHeight);
    const ahead = sampleScenicTrack(wh.size, travel + 14, 0, wh.sampleHeight);

    const targetGroundY = Math.max(cur.groundY, ahead.groundY * 0.45 + cur.groundY * 0.55);
    if (this.smoothGroundY === null) this.smoothGroundY = targetGroundY;
    else this.smoothGroundY += (targetGroundY - this.smoothGroundY) * 0.14;

    // Steady first-person parkour camera (zero sway/bob, gentle vertical response to player jump/duck!)
    const jumpLift = clamp(-headOffset * 0.72, -0.55, 1.15);
    const eyeY = this.smoothGroundY + 3.2 + jumpLift;
    const lookY = ahead.groundY + 2.45 + jumpLift * 0.35;

    this.camera.position.set(cur.x, eyeY, cur.z);
    this.camera.lookAt(ahead.x, lookY, ahead.z);

    // Update Vision PCG grass bands, clouds, particles, and Medium distance LOD for crisp 60fps
    wh.update(this.camera, elapsed, true, 1);

    // Refresh river reflection gently once on startup & periodically
    if (elapsed - this.lastRiverReflectAt > 4.0) {
      this.lastRiverReflectAt = elapsed;
      wh.reflectRiver(this.scene, this.camera, this.renderer);
    }

    this.renderer.render(this.scene, this.camera);
    ctx.drawImage(this.canvas, 0, 0, w, h);
    return {ready: true, progress: 1, error: ''};
  }

  dispose() {
    this.loadSeq++;
    this.clearWorld();
    this.renderer?.dispose?.();
  }
}

export function renderRunner3D(ctx, w, h, envId, distance, elapsed, headOffset = 0, courseVariant = 0) {
  if (!isVisionPcgEnv(envId) || webglBlocked || typeof document === 'undefined') {
    return {ready: false, progress: 0, error: webglBlocked ? (lastInitError || 'WebGL 不可用') : ''};
  }
  try {
    if (!host) host = new RunnerVision3D();
    return host.render(ctx, w, h, envId, distance, elapsed, headOffset, courseVariant);
  } catch (err) {
    console.warn('[Runner3D]', err);
    lastInitError = String(err?.message || 'WebGL 初始化失败');
    webglBlocked = true;
    disposeRunner3D();
    return {ready: false, progress: 0, error: lastInitError};
  }
}

export function preloadRunnerVisionWorld(envId) {
  if (!isVisionPcgEnv(envId) || webglBlocked || typeof document === 'undefined') return;
  try {
    if (!host) host = new RunnerVision3D();
    host.ensureWorld(envId);
  } catch (err) {
    console.warn('[Runner3D preload]', err);
    lastInitError = String(err?.message || 'WebGL 初始化失败');
  }
}

export function disposeRunner3D() {
  if (host) {
    host.dispose();
    host = null;
  }
}

export {VISION_PCG_BIOMES, isVisionPcgEnv};
