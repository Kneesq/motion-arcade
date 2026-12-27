const asset = name => new URL('./vendor/mediapipe/' + name, import.meta.url).href;
const visible = 0.45;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const blank = () => ({x: 0, y: 0, score: 0});
const cancelled = () => new DOMException('已结束相机追踪。', 'AbortError');

const MEDIAPIPE_CACHE = 'motion-arcade-mediapipe-v1';
const memoryBytes = new Map();       // url -> Uint8Array (in-memory across rounds)
const inflightBytes = new Map();     // url -> {promise, listeners: Set}
const warmDetectors = {pose: null, hand: null}; // live warm MediaPipe instances
let visionModulePromise = null;
let rawFilesetPromise = null;
let wasmBlobUrl = '';
let preferredDelegate = 'GPU';

function loadVisionModule() {
  if (!visionModulePromise) {
    visionModulePromise = import('./vendor/mediapipe/vision_bundle.mjs').catch(err => {
      visionModulePromise = null;
      throw err;
    });
  }
  return visionModulePromise;
}

async function readFromDiskCache(url) {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(MEDIAPIPE_CACHE);
    const hit = await cache.match(url);
    if (!hit || !hit.ok) return null;
    const buf = await hit.arrayBuffer();
    return buf.byteLength > 0 ? new Uint8Array(buf) : null;
  } catch {
    return null;
  }
}

async function writeToDiskCache(url, bytes, contentType) {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(MEDIAPIPE_CACHE);
    await cache.put(url, new Response(bytes, {
      status: 200,
      headers: {'Content-Type': contentType}
    }));
  } catch {}
}

function fetchCachedBytes(url, contentType = 'application/octet-stream', onProgress = null) {
  const mem = memoryBytes.get(url);
  if (mem) {
    onProgress?.(1);
    return Promise.resolve(mem);
  }
  const existing = inflightBytes.get(url);
  if (existing) {
    if (onProgress) existing.listeners.add(onProgress);
    return existing.promise;
  }
  const listeners = new Set();
  if (onProgress) listeners.add(onProgress);
  const emit = ratio => {
    const clamped = clamp(ratio, 0, 1);
    for (const fn of listeners) {
      try { fn(clamped); } catch {}
    }
  };
  const promise = (async () => {
    const disk = await readFromDiskCache(url);
    if (disk) {
      memoryBytes.set(url, disk);
      emit(1);
      return disk;
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`模型下载失败 (${res.status})`);
    const total = Number(res.headers.get('content-length')) || 0;
    let bytes;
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
          emit(received / total);
        }
      }
      bytes = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      bytes = new Uint8Array(await res.arrayBuffer());
    }
    memoryBytes.set(url, bytes);
    writeToDiskCache(url, bytes, contentType);
    emit(1);
    return bytes;
  })().finally(() => {
    inflightBytes.delete(url);
  });
  inflightBytes.set(url, {promise, listeners});
  return promise;
}

async function getVisionFiles(onProgress = null) {
  const mod = await loadVisionModule();
  if (!rawFilesetPromise) {
    rawFilesetPromise = mod.FilesetResolver.forVisionTasks(asset('wasm')).catch(err => {
      rawFilesetPromise = null;
      throw err;
    });
  }
  const rawFiles = await rawFilesetPromise;
  const wasmUrl = String(rawFiles.wasmBinaryPath);
  const wasmBytes = await fetchCachedBytes(wasmUrl, 'application/wasm', onProgress);
  // When our Service Worker controls the page, let the browser use native streaming compilation
  // straight from Cache Storage. Otherwise reuse a single Blob URL so Emscripten never re-fetches!
  const swActive = Boolean(typeof navigator !== 'undefined' && navigator.serviceWorker?.controller);
  if (swActive) return {mod, files: rawFiles};
  if (!wasmBlobUrl && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    wasmBlobUrl = URL.createObjectURL(new Blob([wasmBytes], {type: 'application/wasm'}));
  }
  return {
    mod,
    files: wasmBlobUrl ? {...rawFiles, wasmBinaryPath: wasmBlobUrl} : rawFiles
  };
}

function evictDetector(kind) {
  const entry = warmDetectors[kind];
  warmDetectors[kind] = null;
  if (entry?.detector) {
    try { entry.detector.close(); } catch {}
  }
}

function nextTimestamp(entry, now) {
  const base = Number.isFinite(now) ? Math.round(now) : Math.round(performance.now());
  const ts = Math.max(base, (entry.lastTs || 0) + 1);
  entry.lastTs = ts;
  return ts;
}

// The Wasm loader temporarily uses a global module factory. Serialize overlapping
// initializations, reuse live warm detectors across rounds, and download WASM + .task in parallel.
let loading = Promise.resolve();
function acquireDetector(kind, rawCount, onStatus = () => {}, active = () => true) {
  const isHand = kind === 'hand';
  const count = isHand ? clamp(Math.trunc(+rawCount) || 1, 1, 2) : clamp(Math.trunc(+rawCount) || 1, 1, 4);
  const runningMode = isHand ? 'VIDEO' : (count === 1 ? 'VIDEO' : 'IMAGE');
  const label = isHand ? '五指手势模型' : '动作模型';

  // Fast path: already warm in memory with exact config -> instant 0ms reuse!
  const warmNow = warmDetectors[kind];
  if (warmNow && warmNow.count === count && warmNow.runningMode === runningMode) {
    return Promise.resolve(warmNow);
  }

  const next = loading.then(async () => {
    if (!active()) throw cancelled();

    // Re-check warm pool after acquiring queue lock (e.g. background preload just finished!)
    const existing = warmDetectors[kind];
    if (existing) {
      if (existing.count === count && existing.runningMode === runningMode) return existing;
      try {
        await existing.detector.setOptions(isHand ? {numHands: count} : {numPoses: count, runningMode});
        existing.count = count;
        existing.runningMode = runningMode;
        return existing;
      } catch {
        evictDetector(kind);
      }
    }

    // Download 9.2 MB WASM binary + 5.6/7.5 MB .task model IN PARALLEL (or hit Cache Storage in ~30ms)!
    const modelUrl = asset(isHand ? 'hand_landmarker.task' : 'pose_landmarker_lite.task');
    let wasmProg = 0, modelProg = 0, lastPct = -1;
    const reportProgress = () => {
      if (!active()) return;
      const pct = Math.min(99, Math.round((wasmProg * 0.60 + modelProg * 0.40) * 100));
      if (pct > lastPct) {
        lastPct = pct;
        onStatus(pct > 0 && pct < 99 ? `正在载入${label}（${pct}%）…` : `正在初始化${label}…`);
      }
    };

    const [{mod, files}, modelBytes] = await Promise.all([
      getVisionFiles(p => { wasmProg = p; reportProgress(); }),
      fetchCachedBytes(modelUrl, 'application/octet-stream', p => { modelProg = p; reportProgress(); })
    ]);
    if (!active()) throw cancelled();
    onStatus(`正在初始化${label}…`);

    const createWithDelegate = async delegate => {
      const baseOptions = {modelAssetBuffer: modelBytes.slice(), delegate};
      if (isHand) {
        return mod.HandLandmarker.createFromOptions(files, {
          baseOptions,
          numHands: count,
          runningMode: 'VIDEO',
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45
        });
      }
      return mod.PoseLandmarker.createFromOptions(files, {
        baseOptions,
        numPoses: count,
        runningMode,
        outputSegmentationMasks: false
      });
    };

    let detector;
    let delegateUsed = preferredDelegate;
    try {
      detector = await createWithDelegate(delegateUsed);
    } catch {
      if (!active()) throw cancelled();
      // If GPU hit memory pressure while the other detector is sitting idle, free it & retry GPU once
      const otherKind = isHand ? 'pose' : 'hand';
      if (delegateUsed === 'GPU' && warmDetectors[otherKind]) {
        evictDetector(otherKind);
        try {
          detector = await createWithDelegate('GPU');
        } catch {
          if (!active()) throw cancelled();
          delegateUsed = 'CPU';
          preferredDelegate = 'CPU';
          detector = await createWithDelegate('CPU');
        }
      } else if (delegateUsed === 'GPU') {
        delegateUsed = 'CPU';
        preferredDelegate = 'CPU';
        detector = await createWithDelegate('CPU');
      } else {
        throw new Error(`${label}初始化失败`);
      }
    }

    const entry = {detector, kind, count, runningMode, delegate: delegateUsed, lastTs: 0};
    warmDetectors[kind] = entry;
    return entry;
  });
  loading = next.catch(() => {});
  return next;
}

export function preloadTracker(trackerMode = 'pose', players = 1) {
  const kind = trackerMode === 'hand' ? 'hand' : 'pose';
  return acquireDetector(kind, players, () => {}, () => true).catch(() => null);
}

export function getTrackerCacheState() {
  return {
    cacheName: MEDIAPIPE_CACHE,
    warmPose: Boolean(warmDetectors.pose),
    warmHand: Boolean(warmDetectors.hand),
    cachedBuffers: memoryBytes.size
  };
}

function dist2(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Pure 21-landmark 5-finger extension, curl, palm-facing (front/back), and Small Magic gesture classifier.
export function classifyHandLandmarks(rawLandmarks, mirror = true, handedness = 'Right') {
  if (!Array.isArray(rawLandmarks) || rawLandmarks.length < 21) return null;
  const lm = rawLandmarks.map(p => ({
    x: clamp(mirror ? 1 - p.x : p.x, 0, 1),
    y: clamp(p.y, 0, 1),
    z: Number.isFinite(p.z) ? p.z : 0
  }));
  const wrist = lm[0];
  const palmCenter = {
    x: (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5,
    y: (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5
  };
  const palmScale = Math.max(0.035, dist2(wrist, lm[9]));

  // Detect palm-front vs back-of-hand via 2D palm winding cross product (flips sign when user flips hand!)
  const vxI = lm[5].x - wrist.x, vyI = lm[5].y - wrist.y;
  const vxP = lm[17].x - wrist.x, vyP = lm[17].y - wrist.y;
  const palmCross = vxI * vyP - vyI * vxP;
  // On raw unmirrored video MediaPipe labels real Right hand as 'Left' (selfie convention).
  const rawIsRightHand = handedness === 'Left';
  const palmFacing = mirror
    ? (rawIsRightHand ? palmCross > 0 : palmCross < 0)
    : (rawIsRightHand ? palmCross < 0 : palmCross > 0);

  // Rotation- & flip-invariant 2D joint cosine between (a->b) and (b->c)
  const jointCos = (a, b, c) => {
    const ux = b.x - a.x, uy = b.y - a.y;
    const vx = c.x - b.x, vy = c.y - b.y;
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 1e-4 || lv < 1e-4) return 0;
    return (ux * vx + uy * vy) / (lu * lv);
  };

  // Combine joint-angle straightness + wrist-distance ratio so tilted/flipped hands stay rock-solid
  const fingerState = (mcpIdx, pipIdx, dipIdx, tipIdx) => {
    const dTip = dist2(wrist, lm[tipIdx]);
    const dPip = dist2(wrist, lm[pipIdx]);
    const dMcp = dist2(wrist, lm[mcpIdx]);
    const cos1 = jointCos(lm[mcpIdx], lm[pipIdx], lm[dipIdx]);
    const cos2 = jointCos(lm[pipIdx], lm[dipIdx], lm[tipIdx]);
    const straight = cos1 > 0.62 && cos2 > 0.55;
    const extended = dTip > dPip * 1.06 && dTip > dMcp * 1.18 && (straight || dTip > dPip * 1.24);
    const curled = dTip < dPip * 1.04 || cos1 < 0.35;
    const ratio = (dTip - dMcp) / Math.max(0.015, dPip - dMcp + palmScale * 0.25);
    const curl = clamp(1 - (ratio - 0.55) / 0.85, 0, 1);
    return {extended, curled, curl, tip: lm[tipIdx], mcp: lm[mcpIdx], pip: lm[pipIdx], dip: lm[dipIdx]};
  };

  // Thumb extends sideways away from pinky MCP (17) and index MCP (5)
  const thumbTip = lm[4], thumbIp = lm[3], thumbMcp = lm[2];
  const thumbSpread = dist2(thumbTip, lm[17]) / palmScale;
  const thumbOut = dist2(thumbTip, lm[5]) / palmScale;
  const thumbCos = jointCos(lm[1], thumbMcp, thumbTip);
  const thumbExtended = thumbSpread > 1.16 && thumbOut > 0.45 && dist2(thumbTip, wrist) > dist2(thumbIp, wrist) * 0.98 && thumbCos > 0.45;
  const thumbCurl = clamp(1 - (thumbSpread - 0.88) / 0.65, 0, 1);

  const fingers = {
    thumb: {extended: thumbExtended, curled: !thumbExtended, curl: thumbCurl, tip: thumbTip, mcp: thumbMcp, pip: thumbIp},
    index: fingerState(5, 6, 7, 8),
    middle: fingerState(9, 10, 11, 12),
    ring: fingerState(13, 14, 15, 16),
    pinky: fingerState(17, 18, 19, 20)
  };

  const extendedCount =
    (fingers.thumb.extended ? 1 : 0) +
    (fingers.index.extended ? 1 : 0) +
    (fingers.middle.extended ? 1 : 0) +
    (fingers.ring.extended ? 1 : 0) +
    (fingers.pinky.extended ? 1 : 0);

  const nonThumbExtended =
    (fingers.index.extended ? 1 : 0) +
    (fingers.middle.extended ? 1 : 0) +
    (fingers.ring.extended ? 1 : 0) +
    (fingers.pinky.extended ? 1 : 0);

  // Require clear separation between gestures; relaxed open hand at normal height stays 'idle' (no random spam!)
  let gesture = 'idle';
  const allFourCurled = fingers.index.curled && fingers.middle.curled && fingers.ring.curled && fingers.pinky.curled;
  if (nonThumbExtended === 0 && allFourCurled) {
    gesture = palmCenter.y < 0.48 ? 'fist_up' : 'fist_low';
  } else if (fingers.index.extended && fingers.middle.curled && fingers.ring.curled && fingers.pinky.curled) {
    gesture = 'point';
  } else if (fingers.index.extended && fingers.middle.extended && fingers.ring.curled && fingers.pinky.curled) {
    gesture = 'two_fingers';
  } else if (nonThumbExtended === 4 && extendedCount >= 4) {
    gesture = palmCenter.y < 0.43 ? 'open_hand_up' : 'idle';
  }

  return {
    landmarks: lm,
    handedness,
    palmFacing,
    palmCross,
    wrist,
    palmCenter,
    palmScale,
    indexTip: lm[8],
    fingers,
    extendedCount,
    gesture
  };
}

function measure(landmarks, mirror, points, region = {x: 0, y: 0, w: 1, h: 1}) {
  function point(index) {
    const p = landmarks[index];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
        p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return blank();
    const x = region.x + p.x * region.w;
    return {x: mirror ? 1 - x : x, y: region.y + p.y * region.h, score: Math.min(p.visibility ?? 1, p.presence ?? 1)};
  }
  const nose = point(0);
  const leftShoulder = point(11), rightShoulder = point(12);
  const leftHip = point(23), rightHip = point(24);
  const shoulders = [leftShoulder, rightShoulder].filter(p => p.score >= visible);
  const hips = [leftHip, rightHip].filter(p => p.score >= visible);
  const hasTriad = nose.score >= visible && shoulders.length === 2;
  if ((!shoulders.length || !hips.length) && !hasTriad) return null;
  const mean = (pts, key) => pts.reduce((s, p) => s + p[key], 0) / pts.length;
  const width = shoulders.length === 2 ? Math.hypot(leftShoulder.x - rightShoulder.x, leftShoulder.y - rightShoulder.y) : 0;
  let center, height;
  if (hips.length) {
    center = {
      x: (mean(shoulders, 'x') + mean(hips, 'x')) / 2,
      y: (mean(shoulders, 'y') + mean(hips, 'y')) / 2
    };
    height = Math.max(0.045, mean(hips, 'y') - mean(shoulders, 'y'));
  } else {
    height = Math.max(0.045, width * 1.15);
    center = {
      x: mean(shoulders, 'x'),
      y: Math.min(0.98, mean(shoulders, 'y') + height * 0.5)
    };
  }
  const handTip = (wristIdx, indexIdx, pinkyIdx) => {
    const wrist = point(wristIdx);
    const index = point(indexIdx);
    const pinky = point(pinkyIdx);
    // Pose landmark 19/20 sits around the index knuckle/mid-finger; extrapolate along wrist->index to reach the fingertip.
    if (index.score >= visible && wrist.score >= visible) {
      return {
        x: clamp(index.x + (index.x - wrist.x) * 0.72, 0, 1),
        y: clamp(index.y + (index.y - wrist.y) * 0.72, 0, 1),
        score: index.score
      };
    }
    if (index.score >= visible) return index;
    if (pinky.score >= visible && wrist.score >= visible) {
      return {
        x: clamp(pinky.x + (pinky.x - wrist.x) * 0.72, 0, 1),
        y: clamp(pinky.y + (pinky.y - wrist.y) * 0.72, 0, 1),
        score: pinky.score
      };
    }
    return pinky.score >= visible ? pinky : wrist;
  };
  const fullFeet = points === 4;
  const leftAnkle = fullFeet ? point(27) : blank();
  const rightAnkle = fullFeet ? point(28) : blank();
  return {
    leftHand: handTip(15, 19, 17), rightHand: handTip(16, 20, 18),
    leftWrist: point(15), rightWrist: point(16),
    leftElbow: point(13), rightElbow: point(14),
    leftKnee: fullFeet ? point(25) : blank(), rightKnee: fullFeet ? point(26) : blank(),
    leftAnkle, rightAnkle,
    leftHeel: fullFeet ? point(29) : blank(), rightHeel: fullFeet ? point(30) : blank(),
    leftToe: fullFeet ? point(31) : blank(), rightToe: fullFeet ? point(32) : blank(),
    leftFoot: leftAnkle, rightFoot: rightAnkle,
    nose, leftShoulder, rightShoulder, leftHip, rightHip, center, height, width
  };
}

// A wide shot can shrink four people below the detector's input resolution.
// Try successively closer views until everyone is found, then reuse that layout.
// IMAGE mode keeps inference independent when adjacent crops enter the detector.
function groupScanner(detector, video, count, mirror, points, getDigitalZoom = () => 1) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', {alpha: false});
  const layouts = count === 2 ? [[1, 1], [2, 1], [1, 2]] : [[1, 1], [2, 1], [count, 1], [2, 2]];
  let layout = 0, nextTry = 0;
  return now => {
    const [columns, rows] = layouts[layout];
    const dz = Math.max(1, Number(getDigitalZoom()) || 1);
    const viewW = 1 / dz, viewH = 1 / dz;
    const viewX = (1 - viewW) * 0.5, viewY = (1 - viewH) * 0.5;
    const poses = [];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        // Padding allows arms and legs to extend beyond the player's tile.
        const x = Math.max(0, (column - 0.24) / columns), y = Math.max(0, (row - 0.20) / rows);
        const w = Math.min(1, (column + 1.24) / columns) - x;
        const h = Math.min(1, (row + 1.20) / rows) - y;
        let image = video;
        if (columns * rows > 1 || dz > 1.005) {
          const vx = viewX + x * viewW, vy = viewY + y * viewH;
          const sw = w * viewW * video.videoWidth, sh = h * viewH * video.videoHeight;
          const ratio = Math.min(1, 480 / Math.max(sw, sh));
          const cw = Math.max(1, Math.round(sw * ratio)), ch = Math.max(1, Math.round(sh * ratio));
          if (canvas.width !== cw) canvas.width = cw;
          if (canvas.height !== ch) canvas.height = ch;
          context.drawImage(video, vx * video.videoWidth, vy * video.videoHeight, sw, sh, 0, 0, cw, ch);
          image = canvas;
        }
        for (const landmarks of detector.detect(image).landmarks) {
          const p = measure(landmarks, mirror, points, {x, y, w, h});
          if (!p) continue;
          const sourceX = mirror ? 1 - p.center.x : p.center.x;
          if (Math.floor(sourceX * columns) === column && Math.floor(p.center.y * rows) === row) poses.push(p);
        }
      }
    }
    if (poses.length >= count) nextTry = now + 800;
    else if (now >= nextTry) {
      layout = (layout + 1) % layouts.length;
      nextTry = now + 200;
    }
    return poses.slice(0, count);
  };
}

// At most four people. Maximize the number of plausible matches, then minimize
// total distance to predicted positions, independently of detector output order.
function matchTracks(poses, tracks, now) {
  let best = {count: -1, cost: Infinity, ids: []};
  function search(i, ids, used, count, cost) {
    if (i === poses.length) {
      if (count > best.count || (count === best.count && cost < best.cost)) {
        best = {count, cost, ids: [...ids]};
      }
      return;
    }
    ids[i] = -1;
    search(i + 1, ids, used, count, cost);
    const p = poses[i];
    for (const t of tracks.values()) {
      if (used.has(t.id)) continue;
      const age = now - t.last;
      const horizon = Math.min(age, 200);
      const dx = p.center.x - t.x - t.vx * horizon;
      const dy = p.center.y - t.y - t.vy * horizon;
      const distance = Math.hypot(dx, dy);
      if (distance > Math.max(0.13, t.baseHeight * 1.1) + Math.min(0.12, age / 2500)) continue;
      ids[i] = t.id;
      used.add(t.id);
      search(i + 1, ids, used, count + 1, cost + distance + 0.14 * Math.abs(t.baseHeight - p.height));
      used.delete(t.id);
    }
  }
  search(0, [], new Set(), 0, 0);
  return best.ids;
}

function footLevel(p) {
  if (p.leftFoot.score < visible || p.rightFoot.score < visible) return null;
  return Math.max(p.leftFoot.y, p.rightFoot.y);
}

function newTrack(id, p, now) {
  return {
    id, x: p.center.x, y: p.center.y, vx: 0, vy: 0, last: now, since: now,
    baseX: p.center.x, baseY: p.center.y, baseHeight: p.height, baseWidth: p.width,
    baseFoot: footLevel(p), jumpUntil: 0, duckUntil: 0, abc: null
  };
}

// Head (A = nose) and both shoulders (B = leftShoulder, C = rightShoulder). Image y grows downward.
function headShoulders(p) {
  const a = p.nose, b = p.leftShoulder, c = p.rightShoulder;
  if (!a || a.score < visible || b.score < visible || c.score < visible) return null;
  const width = Math.hypot(b.x - c.x, b.y - c.y);
  const mid = (b.y + c.y) / 2;
  if (width < 0.015 || a.y >= mid + 0.01) return null;
  return {a: a.y, b: b.y, c: c.y, neck: Math.max(0.01, mid - a.y), width};
}

// A jump lifts A, B and C together; a squat lowers all three together, or tucks
// the head A down toward shoulders B and C. Dramatic depth changes (walking
// toward/away from the camera) alter shoulder span BC and are filtered out.
function triadGestures(t, hs, now, dt, calibrating) {
  if (!hs) return null;
  if (!t.abc) {
    t.abc = {
      a: hs.a, b: hs.b, c: hs.c, neck: hs.neck, width: hs.width,
      sa: hs.a, sb: hs.b, sc: hs.c, sneck: hs.neck, swidth: hs.width,
      prevY: (hs.a + hs.b + hs.c) / 3,
      frames: 0
    };
  }
  const base = t.abc;
  const smooth = calibrating ? 0.65 : 0.78;
  const prevTriadY = (base.sa + base.sb + base.sc) / 3;
  base.sa += (hs.a - base.sa) * smooth;
  base.sb += (hs.b - base.sb) * smooth;
  base.sc += (hs.c - base.sc) * smooth;
  base.sneck += (hs.neck - base.sneck) * smooth;
  base.swidth += (hs.width - base.swidth) * smooth;
  const currTriadY = (base.sa + base.sb + base.sc) / 3;
  const triadVy = (currTriadY - prevTriadY) / Math.max(16, dt); // normalized Y units per ms (negative = rising)
  base.prevY = currTriadY;

  const scale = Math.max(0.055, base.width > 0.03 ? base.width * 1.12 : t.baseHeight);
  const jumpThreshold = Math.max(0.015, scale * 0.135);
  const duckThreshold = Math.max(0.020, scale * 0.185);
  const dA = base.sa - base.a, dB = base.sb - base.b, dC = base.sc - base.c;
  const rises = [-dA, -dB, -dC].sort((x, y) => x - y);
  const drops = [dA, dB, dC].sort((x, y) => x - y);
  const riseMin = rises[0], riseMed = rises[1], riseAvg = -(dA + dB + dC) / 3;
  const dropMin = drops[0], dropMed = drops[1], dropAvg = (dA + dB + dC) / 3;

  const widthRatio = base.swidth / Math.max(0.015, base.width);
  const sameDepthJump = widthRatio > 0.72 && widthRatio < 1.34;
  const sameDepthDuck = widthRatio > 0.64 && widthRatio < 1.52;
  const steadySpeed = Math.abs(triadVy) < 0.00028;
  const nearStanding = Math.max(Math.abs(dA), Math.abs(dB), Math.abs(dC)) < jumpThreshold * 0.48;

  // Adapt standing baseline only while steadily standing upright (prevents pre-jump knee-bend from pulling baseline down)
  if (calibrating || (nearStanding && steadySpeed)) {
    const rate = calibrating ? 0.28 : Math.min(dt / 6500, 0.05);
    base.a += dA * rate; base.b += dB * rate; base.c += dC * rate;
    base.neck += (base.sneck - base.neck) * rate;
    base.width += (base.swidth - base.width) * rate;
    base.frames++;
  }
  if (calibrating || base.frames < 4) {
    return {jump: false, duck: false, jumpLevel: 0, duckLevel: 0};
  }

  const tucked = base.sneck < base.neck * 0.68 && dA > duckThreshold * 0.68 && Math.min(dB, dC) > duckThreshold * 0.22;
  // Require at least 2 of (A,B,C) clearly lifting/dropping AND all 3 moving in the same direction (robust against 1-shoulder lag)
  const fastHop = triadVy < -0.00038 && riseAvg > jumpThreshold * 0.72 && riseMed > jumpThreshold * 0.65 && riseMin > jumpThreshold * 0.24;
  const jump = sameDepthJump && (
    (riseMin > jumpThreshold * 0.40 && riseMed > jumpThreshold * 0.76 && riseAvg > jumpThreshold * 0.88) ||
    fastHop
  );
  const duck = sameDepthDuck && (
    (dropMin > duckThreshold * 0.36 && dropMed > duckThreshold * 0.74 && dropAvg > duckThreshold * 0.86) ||
    tucked
  );

  // Deadzone (0.34x threshold) keeps standing posture rock-steady while still rising smoothly to 1.25 on real jump/duck
  const jumpLevel = sameDepthJump && riseMed > jumpThreshold * 0.34 && riseMin > jumpThreshold * 0.14
    ? clamp((riseAvg - jumpThreshold * 0.24) / (jumpThreshold * 0.76), 0, 1.25)
    : 0;
  const duckLevel = sameDepthDuck && ((dropMed > duckThreshold * 0.32 && dropMin > duckThreshold * 0.12) || tucked)
    ? clamp(Math.max((dropAvg - duckThreshold * 0.22) / (duckThreshold * 0.78), tucked ? 1 : 0), 0, 1.25)
    : 0;
  return {jump, duck, jumpLevel, duckLevel};
}

function updateTrack(t, p, now) {
  const dt = Math.max(1, now - t.last);
  t.vx = clamp(0.55 * t.vx + 0.45 * (p.center.x - t.x) / dt, -0.001, 0.001);
  t.vy = clamp(0.55 * t.vy + 0.45 * (p.center.y - t.y) / dt, -0.001, 0.001);
  t.x = p.center.x;
  t.y = p.center.y;
  t.last = now;
  const floor = footLevel(p);
  const calibrating = now - t.since < 550;
  const sideways = t.x - t.baseX, down = t.y - t.baseY;
  const sideThreshold = Math.max(0.032, t.baseWidth * 0.48);
  const upThreshold = Math.max(0.020, t.baseHeight * 0.18);
  const downThreshold = Math.max(0.030, t.baseHeight * 0.25);
  // Follow small changes in standing posture, preserving deliberate, held poses.
  if (calibrating || (Math.abs(sideways) < sideThreshold * 0.65 && Math.abs(down) < upThreshold * 0.55)) {
    const rate = calibrating ? 0.22 : Math.min(dt / 6500, 0.07);
    t.baseX += sideways * rate;
    t.baseY += down * rate;
    t.baseHeight += (p.height - t.baseHeight) * rate;
    if (p.width > 0) t.baseWidth += (p.width - t.baseWidth) * rate;
    if (floor !== null) t.baseFoot = t.baseFoot === null ? floor : t.baseFoot + (floor - t.baseFoot) * rate;
  }
  const triad = triadGestures(t, headShoulders(p), now, dt, calibrating);
  if (!calibrating) {
    if (triad) {
      if (triad.jump) t.jumpUntil = now + 340;
      if (triad.duck) t.duckUntil = now + 280;
    } else {
      const feetRose = floor === null || t.baseFoot === null || t.baseFoot - floor > upThreshold * 0.45;
      if (down < -upThreshold && feetRose) t.jumpUntil = now + 340;
      if (down > downThreshold) t.duckUntil = now + 280;
    }
  }
  const {height, width, ...player} = p;
  const jumpActive = now < t.jumpUntil;
  const duckActive = now < t.duckUntil;
  return {
    ...player, id: t.id, calibrated: !calibrating,
    triad: triad ? {
      a: p.nose, b: p.leftShoulder, c: p.rightShoulder,
      jumpLevel: triad.jumpLevel, duckLevel: triad.duckLevel,
      state: jumpActive ? 'jump' : duckActive ? 'duck' : 'idle'
    } : null,
    gestures: {
      left: !calibrating && sideways < -sideThreshold,
      right: !calibrating && sideways > sideThreshold,
      jump: jumpActive, duck: duckActive
    }
  };
}

function findRearLenses(devices = []) {
  const inputs = devices.filter(d => d && d.kind === 'videoinput' && d.deviceId && d.label);
  const rear = inputs.filter(d => !/front|user|前置|自拍|face\s*time|truedepth/i.test(d.label));
  // Virtual multi-lens camera (iPhone Triple / Dual Wide): single stream spans 0.5x -> 1x -> 3x+ seamlessly!
  const multi = rear.find(d => /triple[\s-]*camera|dual[\s-]*wide|三摄|三攝|三镜头|三鏡頭|双广角|雙廣角|multi/i.test(d.label)) || null;
  // Dedicated 0.5x Ultra-Wide lens (never match plain "Wide-Angle" / "广角" which is Apple's 1x lens!)
  const ultra = rear.find(d => /ultra[\s-]*wide|超广角|超廣角|0\.5\s*x|0\.5倍/i.test(d.label)) || null;
  // Standard 1x rear wide lens (avoid ultra-wide and telephoto)
  const wide = rear.find(d => d !== multi && d !== ultra && !/telephoto|长焦|長焦|macro|微距|depth|lidar/i.test(d.label)) || null;
  return {multi, ultra, wide, rear};
}

function findUltraWideDevice(devices = []) {
  const {ultra, multi} = findRearLenses(devices);
  if (ultra) return {device: ultra, kind: 'ultra'};
  if (multi) return {device: multi, kind: 'multi'};
  return null;
}

export function computeZoomProfile({caps = null, settings = null, lensKind = 'standard', hasSeparateUltra = false} = {}) {
  const z = caps?.zoom;
  const hasHwZoom = Boolean(z && Number.isFinite(z.min) && Number.isFinite(z.max) && z.max > z.min + 0.01);
  if (hasHwZoom) {
    let oneXHw;
    if (lensKind === 'multi') {
      // On iOS Triple/Dual Wide, min=1.0 is true 0.5x while initial zoom=2.0 is 1.0x;
      // on other platforms min=0.5 is 0.5x and initial zoom=1.0 is 1.0x.
      oneXHw = z.min <= 0.65
        ? 1.0
        : (Number.isFinite(settings?.zoom) && settings.zoom >= z.min * 1.45 ? settings.zoom : z.min * 2.0);
    } else if (lensKind === 'ultra') {
      oneXHw = z.min * 2.0;
    } else {
      oneXHw = z.min <= 0.65 ? 1.0 : z.min;
    }
    const hwMinLogical = Math.max(0.5, Math.round((z.min / oneXHw) * 20) / 20);
    const hwMaxLogical = Math.max(hwMinLogical, z.max / oneXHw);
    const minLogical = hasSeparateUltra ? Math.min(0.5, hwMinLogical) : hwMinLogical;
    const maxLogical = Math.max(3.0, Math.min(5.0, hwMaxLogical));
    return {
      minLogical,
      maxLogical,
      hwMin: z.min,
      hwMax: z.max,
      hwMinLogical,
      hwMaxLogical,
      oneXHw,
      hasHwZoom: true,
      hasUltraWide: minLogical <= 0.65
    };
  }
  const minLogical = lensKind === 'ultra' ? 0.5 : (hasSeparateUltra ? 0.5 : 1.0);
  return {
    minLogical,
    maxLogical: 3.0,
    hwMin: 1,
    hwMax: 1,
    hwMinLogical: lensKind === 'ultra' ? 0.5 : 1.0,
    hwMaxLogical: lensKind === 'ultra' ? 0.5 : 1.0,
    oneXHw: 1,
    hasHwZoom: false,
    hasUltraWide: minLogical <= 0.65
  };
}

export function composeZoomAndRoi(roi = null, digitalZoom = 1, mirror = false) {
  const hasRoi = Boolean(roi && roi.w > 0.08 && roi.h > 0.08 && (roi.w < 0.96 || roi.h < 0.96));
  const rx = hasRoi ? clamp(roi.x, 0, 0.92) : 0;
  const ry = hasRoi ? clamp(roi.y, 0, 0.92) : 0;
  const rw = hasRoi ? clamp(roi.w, 0.08, 1 - rx) : 1;
  const rh = hasRoi ? clamp(roi.h, 0.08, 1 - ry) : 1;
  const unmirroredRoi = {
    x: clamp(mirror ? 1 - (rx + rw) : rx, 0, 1 - rw),
    y: ry,
    w: rw,
    h: rh
  };
  const dz = Math.max(1, Number(digitalZoom) || 1);
  const viewW = 1 / dz;
  const viewH = 1 / dz;
  const viewX = (1 - viewW) * 0.5;
  const viewY = (1 - viewH) * 0.5;
  const videoCrop = {
    x: clamp(viewX + unmirroredRoi.x * viewW, 0, 0.99),
    y: clamp(viewY + unmirroredRoi.y * viewH, 0, 0.99),
    w: clamp(unmirroredRoi.w * viewW, 0.01, 1),
    h: clamp(unmirroredRoi.h * viewH, 0.01, 1)
  };
  return {
    needsCrop: hasRoi || dz > 1.005,
    unmirroredRoi,
    videoCrop
  };
}

async function applyTrackZoomValue(track, targetHw) {
  if (!track) return false;
  const caps = track.getCapabilities?.();
  if (!caps?.zoom || !Number.isFinite(caps.zoom.min)) return false;
  const val = clamp(targetHw, caps.zoom.min, caps.zoom.max);
  let ok = false;
  try {
    await track.applyConstraints({advanced: [{zoom: val}]});
    ok = true;
  } catch {}
  const curr = track.getSettings?.().zoom;
  if (!ok || (Number.isFinite(curr) && Math.abs(curr - val) > 0.08)) {
    try {
      await track.applyConstraints({zoom: val});
      ok = true;
    } catch {}
  }
  return ok;
}

export {measure, newTrack, updateTrack, findUltraWideDevice, findRearLenses};

const cameraErrors = {
  NotAllowedError: '相机权限未开启。请在浏览器的网站设置中允许相机，然后重试。',
  NotFoundError: '找不到相机。请连接相机，或改选另一个镜头。',
  OverconstrainedError: '这个镜头不支持所需的拍摄模式，请改选另一个镜头。',
  NotReadableError: '相机正在被其他程序使用。请关闭该程序，然后重试。'
};

export class MotionTracker {
  constructor(video) {
    this.video = video;
    this.tracks = new Map();
    this.players = [];
    this.hands = [];
    this.handUpdated = -Infinity;
    this.session = 0;
    this.mirror = true;
    this.digitalZoom = 1;
    this.logicalZoom = 1;
    this.zoomProfile = computeZoomProfile();
    this.lensKind = 'standard';
    this.rearLenses = {multi: null, ultra: null, wide: null, rear: []};
    this.targetFacing = 'user';
    this.baseVideo = null;
    this._hwZoomBusy = false;
    this._pendingHwZoom = null;
    this._swappingLens = false;
    this._onZoomChange = null;
  }

  getPlayers() {
    return performance.now() - this.updated < 1000 ? this.players : [];
  }

  getHands() {
    return performance.now() - this.handUpdated < 850 ? this.hands : [];
  }

  preload(trackerMode = 'pose', players = 1) {
    return preloadTracker(trackerMode, players);
  }

  getZoomInfo() {
    const p = this.zoomProfile || computeZoomProfile();
    const mode = p.hasHwZoom
      ? (this.digitalZoom > 1.005 ? 'hybrid' : 'optical')
      : 'digital';
    return {
      min: p.minLogical,
      max: p.maxLogical,
      current: Math.round(this.logicalZoom * 20) / 20,
      hasUltraWide: Boolean(p.hasUltraWide),
      mode
    };
  }

  _applyVideoTransform() {
    const dz = Math.max(1, Number(this.digitalZoom) || 1);
    this.video.style.transformOrigin = '50% 50%';
    if (this.mirror && dz > 1.005) {
      this.video.style.transform = `scaleX(-1) scale(${dz.toFixed(3)})`;
    } else if (this.mirror) {
      this.video.style.transform = 'scaleX(-1)';
    } else if (dz > 1.005) {
      this.video.style.transform = `scale(${dz.toFixed(3)})`;
    } else {
      this.video.style.transform = 'none';
    }
  }

  _queueHwZoom(hwVal) {
    this._pendingHwZoom = hwVal;
    if (this._hwZoomBusy) return;
    this._hwZoomBusy = true;
    const session = this.session;
    (async () => {
      while (this._pendingHwZoom != null && this.session === session) {
        const nextVal = this._pendingHwZoom;
        this._pendingHwZoom = null;
        const track = this.stream?.getVideoTracks?.()[0];
        if (!track) break;
        await applyTrackZoomValue(track, nextVal);
      }
      this._hwZoomBusy = false;
    })();
  }

  async _swapRearLens(targetKind, targetLogicalZoom) {
    if (this._swappingLens || this.targetFacing !== 'environment') return false;
    const targetDev = targetKind === 'ultra' ? this.rearLenses.ultra : (this.rearLenses.wide || this.rearLenses.multi);
    if (!targetDev?.deviceId) return false;
    const currentId = this.stream?.getVideoTracks?.()[0]?.getSettings?.().deviceId;
    if (currentId === targetDev.deviceId) return false;
    const session = this.session;
    this._swappingLens = true;
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {...(this.baseVideo || {width: {ideal: 1280}, height: {ideal: 960}}), deviceId: {exact: targetDev.deviceId}}
      });
      if (this.session !== session) {
        nextStream.getTracks().forEach(t => t.stop());
        return false;
      }
      const oldStream = this.stream;
      this.stream = nextStream;
      this.lensKind = targetKind;
      this.video.srcObject = nextStream;
      await this.video.play();
      if (oldStream) {
        oldStream.getTracks().forEach(t => { t.onended = null; t.stop(); });
      }
      const nextTrack = nextStream.getVideoTracks()[0];
      const hasSeparateUltra = Boolean(this.rearLenses.ultra && !this.rearLenses.multi);
      this.zoomProfile = computeZoomProfile({
        caps: nextTrack?.getCapabilities?.(),
        settings: nextTrack?.getSettings?.(),
        lensKind: this.lensKind,
        hasSeparateUltra
      });
      if (this._failHandler && nextTrack) {
        nextTrack.onended = () => this._failHandler('相机连接已中断，请重新开启相机。');
      }
      this._swappingLens = false;
      this.setZoom(targetLogicalZoom);
      return true;
    } catch {
      this._swappingLens = false;
      return false;
    }
  }

  setZoom(targetLogical) {
    const p = this.zoomProfile || computeZoomProfile();
    const clamped = clamp(Number(targetLogical) || 1, p.minLogical, p.maxLogical);
    this.logicalZoom = clamped;

    // On devices with separate physical Ultra-Wide & Wide rear lenses (no unified virtual multi-cam),
    // automatically hot-swap when crossing between 0.5x ultra-wide and >=1x main wide!
    if (this.targetFacing === 'environment' && !this.rearLenses.multi && this.rearLenses.ultra && this.stream) {
      if (clamped < 0.90 && this.lensKind !== 'ultra') {
        this._swapRearLens('ultra', clamped);
      } else if (clamped >= 0.96 && this.lensKind === 'ultra' && this.rearLenses.wide) {
        this._swapRearLens('wide', clamped);
      }
    }

    if (p.hasHwZoom) {
      if (clamped <= p.hwMaxLogical + 0.01) {
        this.digitalZoom = 1;
        this._applyVideoTransform();
        this._queueHwZoom(clamped * p.oneXHw);
      } else {
        // Beyond hardware max: max out optical zoom and extend smoothly with pixel-aligned digital zoom
        this.digitalZoom = clamp(clamped / Math.max(0.5, p.hwMaxLogical), 1, 3.0);
        this._applyVideoTransform();
        this._queueHwZoom(p.hwMax);
      }
    } else {
      const base = this.lensKind === 'ultra' ? 0.5 : 1.0;
      this.digitalZoom = clamp(clamped / base, 1, 3.0);
      this._applyVideoTransform();
    }

    const info = this.getZoomInfo();
    this._onZoomChange?.(info);
    return info;
  }

  async start({camera = 'user', initialZoom = null, mirror: mirrorOption, players = 1, points = 2, trackerMode = 'pose', getRoi = null, onZoomChange = null, onStatus = () => {}, onError = () => {}} = {}) {
    this.stop();
    const session = this.session;
    const active = () => this.session === session;
    const count = clamp(Math.trunc(+players) || 1, 1, 4);
    const pointCount = +points === 4 ? 4 : 2;
    const handOnly = trackerMode === 'hand';
    const kind = handOnly ? 'hand' : 'pose';
    const legacyUltraWide = camera === 'environment-wide';
    const targetFacing = camera === 'user' ? 'user' : 'environment';
    const requestedZoom = legacyUltraWide ? 0.5 : (Number.isFinite(Number(initialZoom)) ? Number(initialZoom) : null);
    const video = this.video;
    this.targetFacing = targetFacing;
    this._onZoomChange = typeof onZoomChange === 'function' ? onZoomChange : null;
    let stage = 'camera';
    if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('相机需要安全连接。请用 Safari 或 Chrome 打开游戏的 HTTPS 网址。');
    }

    // Start warming/acquiring the MediaPipe model IN PARALLEL with camera permission & hardware spin-up!
    let lastModelStatus = handOnly ? '正在载入五指手势模型…' : '正在载入动作模型…';
    const modelPromise = acquireDetector(
      kind,
      handOnly ? Math.min(2, count) : count,
      msg => {
        lastModelStatus = msg;
        if (stage === 'model' && active()) onStatus(msg);
      },
      active
    );
    // Prevent unhandled rejection if camera fails or user exits before we await modelPromise
    modelPromise.catch(() => {});

    try {
      onStatus('等待相机权限…');
      // Request full uncropped 4:3 sensor readout on rear camera (1280x960) so 0.5x <-> 3x
      // pinch-to-zoom never crops vertical FOV or triggers 16:9 video-stabilization zoom-in!
      const baseVideo = targetFacing === 'environment'
        ? {width: {ideal: 1280}, height: {ideal: 960}, frameRate: {ideal: 24, max: 30}}
        : {
            width: {ideal: count > 1 ? 1280 : 640},
            height: {ideal: count > 1 ? 720 : 480},
            frameRate: {ideal: 24, max: 30}
          };
      this.baseVideo = baseVideo;
      const openFacing = async () => {
        try {
          return await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {...baseVideo, facingMode: {exact: targetFacing}}
          });
        } catch (exactError) {
          if (exactError.name === 'NotAllowedError' || exactError.name === 'NotReadableError') throw exactError;
          return await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {...baseVideo, facingMode: {ideal: targetFacing}}
          });
        }
      };

      let stream = null;
      let lensKind = 'standard';
      let rearLenses = {multi: null, ultra: null, wide: null, rear: []};

      // Pre-check rear cameras if labels are already visible (subsequent sessions)
      if (targetFacing === 'environment' && navigator.mediaDevices.enumerateDevices) {
        try {
          rearLenses = findRearLenses(await navigator.mediaDevices.enumerateDevices());
          const pick = rearLenses.multi
            ? {dev: rearLenses.multi, kind: 'multi'}
            : (requestedZoom != null && requestedZoom < 0.9 && rearLenses.ultra)
              ? {dev: rearLenses.ultra, kind: 'ultra'}
              : null;
          if (pick) {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {...baseVideo, deviceId: {exact: pick.dev.deviceId}}
            });
            lensKind = pick.kind;
          }
        } catch {}
      }
      if (!stream) stream = await openFacing();
      if (!active()) {
        stream.getTracks().forEach(t => t.stop());
        throw cancelled();
      }
      // After permission is granted, enumerate rear lenses so we can prefer the unified virtual
      // multi-lens camera (continuous 0.5x <-> 3x zoom!) or remember separate ultra-wide lens.
      if (targetFacing === 'environment' && navigator.mediaDevices.enumerateDevices) {
        try {
          rearLenses = findRearLenses(await navigator.mediaDevices.enumerateDevices());
          const currentId = stream.getVideoTracks()[0]?.getSettings?.().deviceId;
          const desired = rearLenses.multi
            ? {dev: rearLenses.multi, kind: 'multi'}
            : (requestedZoom != null && requestedZoom < 0.9 && rearLenses.ultra)
              ? {dev: rearLenses.ultra, kind: 'ultra'}
              : null;
          if (desired && desired.dev.deviceId !== currentId) {
            stream.getTracks().forEach(t => t.stop());
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: {...baseVideo, deviceId: {exact: desired.dev.deviceId}}
              });
              lensKind = desired.kind;
            } catch {
              stream = await openFacing();
            }
          } else if (desired && desired.dev.deviceId === currentId) {
            lensKind = desired.kind;
          } else if (rearLenses.ultra && rearLenses.ultra.deviceId === currentId) {
            lensKind = 'ultra';
          }
        } catch {}
      }
      if (!active()) {
        stream.getTracks().forEach(t => t.stop());
        throw cancelled();
      }
      this.stream = stream;
      this.rearLenses = rearLenses;
      this.lensKind = lensKind;
      const cameraTrack = stream.getVideoTracks()[0];
      const facing = cameraTrack.getSettings?.().facingMode;
      if (facing && facing !== targetFacing && ['user', 'environment'].includes(facing)) {
        throw new Error('设备未提供所选镜头。请改选另一个镜头后重试。');
      }
      const mirror = typeof mirrorOption === 'boolean' ? mirrorOption : true;
      this.mirror = mirror;
      this.digitalZoom = 1;
      video.muted = true;
      video.autoplay = true;
      video.playsInline = true;
      video.disableRemotePlayback = true;
      video.setAttribute('x-webkit-airplay', 'deny');
      this._applyVideoTransform();
      video.srcObject = stream;
      const fail = message => {
        if (!active()) return;
        this.stop();
        onStatus(message);
        onError(new Error(message));
      };
      this._failHandler = fail;
      cameraTrack.onended = () => fail('相机连接已中断，请重新开启相机。');
      await video.play();
      if (!active()) throw cancelled();

      // Calibrate optical zoom range right after video.play() so iOS Safari reports accurate capabilities!
      const hasSeparateUltra = Boolean(targetFacing === 'environment' && !rearLenses.multi && rearLenses.ultra);
      this.zoomProfile = computeZoomProfile({
        caps: cameraTrack.getCapabilities?.(),
        settings: cameraTrack.getSettings?.(),
        lensKind: this.lensKind,
        hasSeparateUltra
      });
      const initialLogical = requestedZoom != null
        ? clamp(requestedZoom, this.zoomProfile.minLogical, this.zoomProfile.maxLogical)
        : clamp(1.0, this.zoomProfile.minLogical, this.zoomProfile.maxLogical);
      this.setZoom(initialLogical);
      if (this.zoomProfile.hasHwZoom) {
        // Re-commit initial zoom once after 200ms in case iOS Safari resets multi-cam zoom on first frame
        setTimeout(() => {
          if (active() && this.stream === stream) {
            this.setZoom(this.logicalZoom);
          }
        }, 200);
      }

      stage = 'model';
      if (!warmDetectors[kind]) onStatus(lastModelStatus);
      const detectorEntry = await modelPromise;
      if (!active()) throw cancelled();
      const detector = detectorEntry.detector;
      this.detector = detector;
      const scanGroup = (!handOnly && count > 1)
        ? groupScanner(detector, video, count, mirror, pointCount, () => this.digitalZoom)
        : null;
      let roiCanvas = null, roiCtx = null;
      const cropVideoToCanvas = (videoCrop, maxDim = 512) => {
        const sw = Math.max(32, Math.round(videoCrop.w * video.videoWidth));
        const sh = Math.max(32, Math.round(videoCrop.h * video.videoHeight));
        const scale = Math.min(1, maxDim / Math.max(sw, sh));
        const cw = Math.max(32, Math.round(sw * scale));
        const ch = Math.max(32, Math.round(sh * scale));
        if (!roiCanvas) {
          roiCanvas = document.createElement('canvas');
          roiCtx = roiCanvas.getContext('2d', {alpha: false});
        }
        if (roiCanvas.width !== cw) roiCanvas.width = cw;
        if (roiCanvas.height !== ch) roiCanvas.height = ch;
        roiCtx.drawImage(
          video,
          Math.round(videoCrop.x * video.videoWidth),
          Math.round(videoCrop.y * video.videoHeight),
          sw, sh, 0, 0, cw, ch
        );
        return roiCanvas;
      };
      const detectPoseWithRoi = now => {
        const roi = typeof getRoi === 'function' ? getRoi() : null;
        const {needsCrop, unmirroredRoi, videoCrop} = composeZoomAndRoi(roi, this.digitalZoom, mirror);
        if (needsCrop) {
          const inputCanvas = cropVideoToCanvas(videoCrop, 512);
          return detector.detectForVideo(inputCanvas, nextTimestamp(detectorEntry, now)).landmarks
            .map(p => measure(p, mirror, pointCount, unmirroredRoi))
            .filter(Boolean);
        }
        return detector.detectForVideo(video, nextTimestamp(detectorEntry, now)).landmarks
          .map(p => measure(p, mirror, pointCount))
          .filter(Boolean);
      };
      let previousVideoTime = -1, previousRun = -Infinity, previousCount = -1;
      const minIntervalMs = handOnly ? 33 : 50;
      const frame = now => {
        if (!active()) return;
        if (video.readyState >= 2 && video.videoWidth && video.currentTime !== previousVideoTime && now - previousRun >= minIntervalMs) {
          previousVideoTime = video.currentTime;
          previousRun = now;
          try {
            if (handOnly) {
              const {needsCrop, videoCrop} = composeZoomAndRoi(null, this.digitalZoom, mirror);
              const handInput = needsCrop ? cropVideoToCanvas(videoCrop, 512) : video;
              const res = detector.detectForVideo(handInput, nextTimestamp(detectorEntry, now));
              const rawHands = res?.landmarks || [];
              const handed = res?.handednesses || [];
              const measured = [];
              for (let i = 0; i < rawHands.length; i++) {
                const label = handed[i]?.[0]?.categoryName || 'Right';
                const h = classifyHandLandmarks(rawHands[i], mirror, label);
                if (h) measured.push(h);
              }
              measured.sort((a, b) => a.palmCenter.x - b.palmCenter.x);
              this.hands = measured;
              this.handUpdated = performance.now();
              if (measured.length !== previousCount) {
                previousCount = measured.length;
                onStatus(previousCount ? `已识别 ${previousCount} 只手` : '请将手掌伸到镜头前！');
              }
            } else {
              const poses = scanGroup ? scanGroup(now) : detectPoseWithRoi(now);
              this.update(poses, count, now);
              if (this.players.length !== previousCount) {
                previousCount = this.players.length;
                onStatus(previousCount ? '已识别 ' + previousCount + ' / ' + count + ' 位玩家' : '请面向镜头，让身体进入画面。');
              }
            }
          } catch {
            // Discard broken GPU/WASM instance so the next round cleanly rebuilds it
            evictDetector(kind);
            fail(handOnly ? '五指手势识别已中断。请退出本局后重新开启相机。' : '动作识别已中断。请退出本局后重新开启相机。');
            return;
          }
        }
        if (active()) this.frameId = requestAnimationFrame(frame);
      };
      onStatus(handOnly ? '请把手掌伸到镜头前，五指施法！' : '请站直片刻，让镜头记住你的起始位置。');
      this.frameId = requestAnimationFrame(frame);
    } catch (error) {
      if (!active()) throw cancelled();
      this.stop();
      if (stage === 'model') throw new Error(handOnly ? '五指手势模型无法载入。请确认网络或刷新后重试。' : '动作模型无法载入。请确认游戏文件已完整下载，并更新浏览器后重试。');
      throw new Error(cameraErrors[error.name] || error.message || '无法打开相机。');
    }
  }

  update(poses, limit, now) {
    for (const [id, t] of this.tracks) {
      if (now - t.last > 1250) this.tracks.delete(id);
    }
    const prominence = p => {
      const sizeScore = Math.max(p.width || 0, (p.height || 0) * 0.72);
      const centerBonus = 1 - Math.min(0.45, Math.abs((p.center?.x ?? 0.5) - 0.5) * 0.9);
      const visScore = ((p.nose?.score || 0) + (p.leftShoulder?.score || 0) + (p.rightShoulder?.score || 0)) / 3;
      return sizeScore * (0.65 + centerBonus * 0.35) * (0.5 + visScore * 0.5);
    };
    let activePoses = poses;
    if (poses.length > limit && this.tracks.size === 0) {
      activePoses = [...poses].sort((a, b) => prominence(b) - prominence(a)).slice(0, limit);
    }
    activePoses.sort((a, b) => a.center.x - b.center.x);
    const ids = matchTracks(activePoses, this.tracks, now);
    this.players = [];
    // First update already-matched tracks so existing players keep lock
    const unmatched = [];
    activePoses.forEach((pose, index) => {
      const id = ids[index];
      if (id !== -1 && this.tracks.has(id)) {
        this.players.push(updateTrack(this.tracks.get(id), pose, now));
      } else {
        unmatched.push(pose);
      }
    });
    // Assign remaining free slots strictly to the most prominent centered candidate(s)
    unmatched.sort((a, b) => prominence(b) - prominence(a));
    for (const pose of unmatched) {
      let id = 0;
      while (this.tracks.has(id) && id < limit) id++;
      if (id >= limit) break;
      this.tracks.set(id, newTrack(id, pose, now));
      this.players.push(updateTrack(this.tracks.get(id), pose, now));
    }
    this.players.sort((a, b) => a.id - b.id);
    this.updated = performance.now();
  }

  stop() {
    this.session++;
    this._pendingHwZoom = null;
    this._hwZoomBusy = false;
    this._swappingLens = false;
    this._failHandler = null;
    this._onZoomChange = null;
    if (this.frameId != null) cancelAnimationFrame(this.frameId);
    this.frameId = null;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.stream = null;
    }
    this.video.pause();
    this.video.srcObject = null;
    this.video.style.transform = 'none';
    this.digitalZoom = 1;
    this.logicalZoom = 1;
    // Keep the initialized detector warm in warmDetectors so the next round or game starts instantly!
    this.detector = null;
    this.tracks.clear();
    this.players = [];
    this.hands = [];
    this.updated = -Infinity;
    this.handUpdated = -Infinity;
  }
}
