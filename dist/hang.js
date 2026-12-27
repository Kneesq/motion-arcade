// Black Doorframe Dead-Hang Stopwatch (黑门悬垂计时)
// Tracks a person inside the calibrated black pull-up doorframe:
// - Starts / resumes stopwatch when BOTH hands grip the top bar AND feet are off the ground.
// - Pauses stopwatch & records a 0-based lap when the person drops down or releases the bar.
// - Resumes total stopwatch & starts the next lap from 00:00.00 when another hang begins.
// - Persists at least 5 (up to 10) full session records with every lap & cumulative total.

const FRAME_STORAGE_KEY = 'motion-arcade-hang-frame-v1';
const HISTORY_STORAGE_KEY = 'motion-arcade-hang-history-v1';
const MAX_HISTORY = 10;
const START_DEBOUNCE_MS = 50;
const STOP_DEBOUNCE_MS = 450;
const DEFAULT_BOX_STOP_MS = 1500;
const MIN_LAP_MS = 200;

const DEFAULT_FRAMES = {
  portrait: {
    tl: {x: 0.21, y: 0.14},
    tr: {x: 0.75, y: 0.14},
    bl: {x: 0.21, y: 0.89},
    br: {x: 0.75, y: 0.89}
  },
  landscape: {
    tl: {x: 0.31, y: 0.12},
    tr: {x: 0.69, y: 0.12},
    bl: {x: 0.31, y: 0.90},
    br: {x: 0.69, y: 0.90}
  }
};

const DEFAULT_BOXES = {
  portrait: {enabled: false, x1: 0.44, y1: 0.71, x2: 0.68, y2: 0.71},
  landscape: {enabled: false, x1: 0.46, y1: 0.71, x2: 0.64, y2: 0.71}
};

const SENSITIVITY_PRESETS = {
  relaxed: {label: '宽松', barBand: 0.14, liftMargin: 0.022, xPad: 0.085},
  normal: {label: '标准', barBand: 0.11, liftMargin: 0.036, xPad: 0.06},
  strict: {label: '严格', barBand: 0.085, liftMargin: 0.052, xPad: 0.04}
};

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function cloneQuad(q) {
  return {
    tl: {x: q.tl.x, y: q.tl.y},
    tr: {x: q.tr.x, y: q.tr.y},
    bl: {x: q.bl.x, y: q.bl.y},
    br: {x: q.br.x, y: q.br.y}
  };
}

function cloneBox(b) {
  return {enabled: Boolean(b.enabled), x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2};
}

export function normalizeBox(raw, orientation = 'portrait') {
  const fb = DEFAULT_BOXES[orientation] || DEFAULT_BOXES.portrait;
  const minW = 0.08;
  if (raw && Number.isFinite(raw.x1) && Number.isFinite(raw.y1) && Number.isFinite(raw.x2) && Number.isFinite(raw.y2)) {
    const x1 = clamp(raw.x1, 0.02, 0.90);
    const x2 = clamp(raw.x2, x1 + minW, 0.98);
    const y1 = clamp(raw.y1, 0.20, 0.96);
    const y2 = clamp(raw.y2, 0.20, 0.96);
    return {enabled: Boolean(raw.enabled), x1, y1, x2, y2};
  }
  // Backward compatibility: migrate previous rectangle {x, y, w, h} to its top surface line
  if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.w)) {
    const x1 = clamp(raw.x, 0.02, 0.90);
    const x2 = clamp(raw.x + raw.w, x1 + minW, 0.98);
    const y = clamp(raw.y, 0.20, 0.96);
    return {enabled: Boolean(raw.enabled), x1, y1: y, x2, y2: y};
  }
  return cloneBox(fb);
}

function clampQuad(q) {
  const minW = 0.12, minH = 0.18;
  const tl = {x: clamp(q.tl.x, 0.02, 0.86), y: clamp(q.tl.y, 0.02, 0.78)};
  const tr = {x: clamp(q.tr.x, tl.x + minW, 0.98), y: clamp(q.tr.y, 0.02, 0.78)};
  const bl = {x: clamp(q.bl.x, 0.02, 0.86), y: clamp(q.bl.y, tl.y + minH, 0.98)};
  const br = {x: clamp(q.br.x, bl.x + minW, 0.98), y: clamp(q.br.y, tr.y + minH, 0.98)};
  return {tl, tr, bl, br};
}

export function normalizeFrame(raw, orientation = 'portrait') {
  const fb = DEFAULT_FRAMES[orientation] || DEFAULT_FRAMES.portrait;
  if (raw && raw.tl && raw.tr && raw.bl && raw.br &&
      Number.isFinite(raw.tl.x) && Number.isFinite(raw.tl.y) &&
      Number.isFinite(raw.tr.x) && Number.isFinite(raw.tr.y) &&
      Number.isFinite(raw.bl.x) && Number.isFinite(raw.bl.y) &&
      Number.isFinite(raw.br.x) && Number.isFinite(raw.br.y)) {
    return clampQuad(raw);
  }
  if (raw && Number.isFinite(raw.left) && Number.isFinite(raw.right) &&
      Number.isFinite(raw.top) && Number.isFinite(raw.bottom)) {
    return clampQuad({
      tl: {x: raw.left, y: raw.top},
      tr: {x: raw.right, y: raw.top},
      bl: {x: raw.left, y: raw.bottom},
      br: {x: raw.right, y: raw.bottom}
    });
  }
  return cloneQuad(fb);
}

function quadMetrics(rawFrame) {
  const q = normalizeFrame(rawFrame);
  const barYAt = x => {
    const dx = q.tr.x - q.tl.x;
    const u = Math.abs(dx) < 1e-4 ? 0.5 : clamp((x - q.tl.x) / dx, -0.20, 1.20);
    return q.tl.y + (q.tr.y - q.tl.y) * u;
  };
  const floorYAt = x => {
    const dx = q.br.x - q.bl.x;
    const u = Math.abs(dx) < 1e-4 ? 0.5 : clamp((x - q.bl.x) / dx, -0.20, 1.20);
    return q.bl.y + (q.br.y - q.bl.y) * u;
  };
  const leftXAt = y => {
    const dy = q.bl.y - q.tl.y;
    const v = Math.abs(dy) < 1e-4 ? 0.5 : clamp((y - q.tl.y) / dy, -0.25, 1.20);
    return q.tl.x + (q.bl.x - q.tl.x) * v;
  };
  const rightXAt = y => {
    const dy = q.br.y - q.tr.y;
    const v = Math.abs(dy) < 1e-4 ? 0.5 : clamp((y - q.tr.y) / dy, -0.25, 1.20);
    return q.tr.x + (q.br.x - q.tr.x) * v;
  };
  const heightAt = x => Math.max(0.18, floorYAt(x) - barYAt(x));
  const widthAt = y => Math.max(0.12, rightXAt(y) - leftXAt(y));
  const avgHeight = Math.max(0.20, ((q.bl.y - q.tl.y) + (q.br.y - q.tr.y)) * 0.5);
  const avgWidth = Math.max(0.12, ((q.tr.x - q.tl.x) + (q.br.x - q.bl.x)) * 0.5);
  const centerX = (q.tl.x + q.tr.x + q.bl.x + q.br.x) * 0.25;
  const centerY = (q.tl.y + q.tr.y + q.bl.y + q.br.y) * 0.25;
  return {q, barYAt, floorYAt, leftXAt, rightXAt, heightAt, widthAt, avgHeight, avgWidth, centerX, centerY};
}

export function formatHangClock(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const totalCs = Math.floor(safe / 10);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  const p2 = n => String(n).padStart(2, '0');
  if (hrs > 0) return `${hrs}:${p2(min)}:${p2(sec)}.${p2(cs)}`;
  return `${p2(min)}:${p2(sec)}.${p2(cs)}`;
}

function formatDateTime(ts = Date.now()) {
  const d = new Date(ts);
  const p2 = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

function loadSavedCalibration() {
  try {
    const raw = JSON.parse(localStorage.getItem(FRAME_STORAGE_KEY) || 'null');
    return {
      frames: {
        portrait: normalizeFrame(raw?.portrait, 'portrait'),
        landscape: normalizeFrame(raw?.landscape, 'landscape')
      },
      boxes: {
        portrait: normalizeBox(raw?.boxes?.portrait, 'portrait'),
        landscape: normalizeBox(raw?.boxes?.landscape, 'landscape')
      }
    };
  } catch {
    return {
      frames: {
        portrait: cloneQuad(DEFAULT_FRAMES.portrait),
        landscape: cloneQuad(DEFAULT_FRAMES.landscape)
      },
      boxes: {
        portrait: cloneBox(DEFAULT_BOXES.portrait),
        landscape: cloneBox(DEFAULT_BOXES.landscape)
      }
    };
  }
}

function saveCalibration(frames, boxes) {
  try {
    localStorage.setItem(FRAME_STORAGE_KEY, JSON.stringify({
      portrait: frames.portrait,
      landscape: frames.landscape,
      boxes
    }));
  } catch {}
}

export function getHangHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(r => r && Array.isArray(r.laps))
      .map(r => {
        const laps = r.laps
          .filter(l => l && Number.isFinite(l.ms) && l.ms >= 0)
          .map((l, idx) => ({lap: idx + 1, ms: Math.round(l.ms / 10) * 10}));
        const totalMs = laps.reduce((sum, l) => sum + l.ms, 0);
        return {
          id: String(r.id || Date.now()),
          ts: Number(r.ts) || Date.now(),
          endedAt: typeof r.endedAt === 'string' && r.endedAt ? r.endedAt : formatDateTime(Number(r.ts) || Date.now()),
          totalMs,
          laps
        };
      })
      .slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

function persistHistory(list) {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)));
  } catch {}
}

export function saveHangSession({laps = [], ts = Date.now()} = {}) {
  const cleanLaps = laps
    .filter(l => l && Number.isFinite(l.ms) && l.ms > 0)
    .map((l, idx) => ({lap: idx + 1, ms: Math.round(l.ms / 10) * 10}));
  if (!cleanLaps.length) return null;
  const totalMs = cleanLaps.reduce((sum, l) => sum + l.ms, 0);
  const record = {
    id: `${ts}-${Math.floor(Math.random() * 10000)}`,
    ts,
    endedAt: formatDateTime(ts),
    totalMs,
    laps: cleanLaps
  };
  const next = [record, ...getHangHistory()].slice(0, MAX_HISTORY);
  persistHistory(next);
  return record;
}

export function deleteHangHistory(id) {
  const target = String(id);
  const next = getHangHistory().filter(r => r.id !== target);
  persistHistory(next);
  return next;
}

export function clearHangHistory() {
  persistHistory([]);
  return [];
}

function goodPt(pt, minScore = 0.32) {
  return Boolean(pt && (pt.score ?? 0) >= minScore && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

function pickGripPoint(hand, wrist) {
  const hasH = goodPt(hand, 0.34);
  const hasW = goodPt(wrist, 0.34);
  if (hasH && hasW) {
    // When gripping a pull-up bar, the wrist sits right below the bar and the fingertip curls over it.
    return {x: hand.x * 0.55 + wrist.x * 0.45, y: hand.y * 0.55 + wrist.y * 0.45, score: Math.max(hand.score, wrist.score)};
  }
  if (hasW) return wrist;
  if (hasH) return hand;
  return null;
}

// Pure detector: verifies a person is inside the 4-corner black doorframe quadrilateral,
// both hands grip along the (possibly slanted) top bar tl->tr, and every foot clears the
// (possibly slanted) floor line bl->br directly beneath it (and is not standing on the optional boxZone).
// When isHanging is true, supports full pull-ups (拉上) and single-hand hangs without breaking the current lap.
export function evaluateHangPose(player, frame, sensitivity = 'normal', isHanging = false, boxZone = null) {
  const preset = SENSITIVITY_PRESETS[sensitivity] || SENSITIVITY_PRESETS.normal;
  const m = quadMetrics(frame);
  const barBandPx = preset.barBand * m.avgHeight;
  const liftMarginFactor = isHanging ? preset.liftMargin * 0.68 : preset.liftMargin;

  const empty = {
    hasPerson: false,
    inFrame: false,
    handsOnBar: false,
    feetAboveFloor: false,
    feetOffGround: false,
    onBox: false,
    valid: false,
    leftGrip: null,
    rightGrip: null,
    leftOnBar: false,
    rightOnBar: false,
    lowestFootPt: null,
    lowestFootY: null,
    lowestFootFloorY: null,
    footPts: [],
    liftMargin: preset.liftMargin,
    barBandY: barBandPx
  };
  if (!player) return empty;

  const torsoPts = [player.leftShoulder, player.rightShoulder, player.leftHip, player.rightHip].filter(pt => goodPt(pt, 0.32));
  const torsoX = torsoPts.length
    ? torsoPts.reduce((s, p) => s + p.x, 0) / torsoPts.length
    : (player.center && Number.isFinite(player.center.x) ? player.center.x : null);
  const torsoY = torsoPts.length
    ? torsoPts.reduce((s, p) => s + p.y, 0) / torsoPts.length
    : (player.center && Number.isFinite(player.center.y) ? player.center.y : null);
  if (torsoX == null || torsoY == null) return empty;

  const torsoW = m.widthAt(torsoY);
  const torsoH = m.heightAt(torsoX);
  const torsoBarY = m.barYAt(torsoX);
  const torsoFloorY = m.floorYAt(torsoX);
  // Allow torso/shoulders to rise high above the slanted top bar during pull-ups (拉上)
  const inFrame =
    torsoX >= m.leftXAt(torsoY) - preset.xPad * torsoW &&
    torsoX <= m.rightXAt(torsoY) + preset.xPad * torsoW &&
    torsoY >= torsoBarY - 0.18 * torsoH &&
    torsoY <= torsoFloorY + 0.08 * torsoH;

  const leftGrip = pickGripPoint(player.leftHand, player.leftWrist);
  const rightGrip = pickGripPoint(player.rightHand, player.rightWrist);
  const shoulders = [player.leftShoulder, player.rightShoulder].filter(pt => goodPt(pt, 0.32));
  const shoulderY = shoulders.length ? shoulders.reduce((s, p) => s + p.y, 0) / shoulders.length : null;
  const hips = [player.leftHip, player.rightHip].filter(pt => goodPt(pt, 0.32));
  const hipY = hips.length ? hips.reduce((s, p) => s + p.y, 0) / hips.length : null;

  // Foot height evaluation relative to the exact slanted floor line bl->br beneath each foot
  const footCandidates = [
    player.leftAnkle, player.rightAnkle,
    player.leftHeel, player.rightHeel,
    player.leftToe, player.rightToe,
    player.leftFoot, player.rightFoot
  ].filter(pt => goodPt(pt, 0.30));

  let lowestFootPt = null;
  let lowestFootY = null;
  let lowestFootFloorY = null;
  let minClearanceNorm = -Infinity;
  let feetAboveFloor = false;

  if (footCandidates.length > 0) {
    let worstClearance = Infinity;
    for (const pt of footCandidates) {
      const fy = m.floorYAt(pt.x);
      const localH = m.heightAt(pt.x);
      const clearNorm = (fy - pt.y) / localH;
      if (clearNorm < worstClearance) {
        worstClearance = clearNorm;
        lowestFootPt = pt;
        lowestFootY = pt.y;
        lowestFootFloorY = fy;
      }
    }
    minClearanceNorm = worstClearance;
    feetAboveFloor = minClearanceNorm > liftMarginFactor;
  } else {
    // Fallback when legs are bent tightly behind knees (e.g., tucked hang / high pull-up)
    const knees = [player.leftKnee, player.rightKnee].filter(pt => goodPt(pt, 0.35));
    if (knees.length === 2) {
      const k = knees[0].y >= knees[1].y ? knees[0] : knees[1];
      const fy = m.floorYAt(k.x);
      const localH = m.heightAt(k.x);
      if (fy - k.y > 0.25 * localH) {
        lowestFootPt = {x: k.x, y: k.y + 0.12 * localH, score: k.score};
        lowestFootY = lowestFootPt.y;
        lowestFootFloorY = fy;
        minClearanceNorm = (fy - lowestFootY) / localH;
        feetAboveFloor = minClearanceNorm > liftMarginFactor;
      }
    }
  }

  // Optional box surface line (📦 箱子表面): blocks false stopwatch start ONLY when a foot sole rests
  // right on the marked box top surface. As soon as BOTH feet rise ABOVE or drop BELOW the surface
  // (or move horizontally off the box), onBox becomes false and timing starts!
  const pickFootSole = (heel, toe, ankle, foot) => {
    const lowPts = [heel, toe].filter(pt => goodPt(pt, 0.30));
    if (lowPts.length) return lowPts.reduce((a, b) => (b.y > a.y ? b : a));
    const fbPts = [ankle, foot].filter(pt => goodPt(pt, 0.30));
    if (fbPts.length) return fbPts.reduce((a, b) => (b.y > a.y ? b : a));
    return null;
  };
  let onBox = false;
  if (boxZone && boxZone.enabled) {
    const b = normalizeBox(boxZone);
    const soles = [
      pickFootSole(player.leftHeel, player.leftToe, player.leftAnkle, player.leftFoot),
      pickFootSole(player.rightHeel, player.rightToe, player.rightAnkle, player.rightFoot)
    ].filter(Boolean);
    const ptsToCheck = soles.length > 0 ? soles : (lowestFootPt ? [lowestFootPt] : []);
    for (const pt of ptsToCheck) {
      if (pt.x < b.x1 - 0.015 || pt.x > b.x2 + 0.015) continue;
      const u = clamp((pt.x - b.x1) / Math.max(1e-4, b.x2 - b.x1), 0, 1);
      const surfY = b.y1 + (b.y2 - b.y1) * u;
      const localH = m.heightAt(pt.x);
      const bandAbove = 0.032 * localH;
      const bandBelow = 0.024 * localH;
      if (pt.y >= surfY - bandAbove && pt.y <= surfY + bandBelow) {
        onBox = true;
        break;
      }
    }
  }
  const feetOffGround = feetAboveFloor && !onBox;

  // Hand grip check against the slanted top bar tl->tr
  const checkHand = grip => {
    if (!grip) return false;
    const localW = m.widthAt(grip.y);
    const localH = m.heightAt(grip.x);
    const localBarY = m.barYAt(grip.x);
    const band = (isHanging ? preset.barBand * 1.55 : preset.barBand) * localH;
    const xOk = grip.x >= m.leftXAt(grip.y) - preset.xPad * localW && grip.x <= m.rightXAt(grip.y) + preset.xPad * localW;
    const yNearBar = Math.abs(grip.y - localBarY) <= band;
    const aboveHips = hipY == null || grip.y < hipY - 0.10 * localH;
    return xOk && yNearBar && aboveHips;
  };
  let leftOnBar = checkHand(leftGrip);
  let rightOnBar = checkHand(rightGrip);

  // Pull-up occlusion grace: while already hanging, if the climber pulls their chin/chest right up to the bar
  // with feet high above the real floor (even if feet briefly pass the box surface!), a briefly occluded wrist
  // behind the chin/bar must NOT break the lap!
  const highAirborne = feetAboveFloor && minClearanceNorm > preset.liftMargin * 1.35;
  const shouldersNearBar = shoulderY != null && shoulderY <= torsoBarY + 0.30 * torsoH;
  const handDroppedLow = grip => Boolean(grip && grip.y > m.barYAt(grip.x) + preset.barBand * 1.78 * m.heightAt(grip.x));
  const pullUpSustained = isHanging && inFrame && highAirborne && shouldersNearBar &&
    !handDroppedLow(leftGrip) && !handDroppedLow(rightGrip);

  if (pullUpSustained) {
    if (!leftOnBar && !handDroppedLow(leftGrip)) leftOnBar = true;
    if (!rightOnBar && !handDroppedLow(rightGrip)) rightOnBar = true;
  }

  // Starting a lap requires BOTH hands gripping the top bar + feet off ground (and off box);
  // once running (isHanging), single-hand hang (单手悬垂) continues the stopwatch as long as
  // at least one hand stays on the bar and feet stay off the ground!
  const handsOnBar = inFrame && (isHanging ? (leftOnBar || rightOnBar) : (leftOnBar && rightOnBar));

  return {
    hasPerson: true,
    inFrame,
    handsOnBar,
    feetAboveFloor,
    feetOffGround,
    onBox,
    valid: inFrame && handsOnBar && feetOffGround,
    leftGrip,
    rightGrip,
    leftOnBar,
    rightOnBar,
    lowestFootPt,
    lowestFootY,
    lowestFootFloorY,
    footPts: footCandidates,
    liftMargin: preset.liftMargin,
    barBandY: barBandPx
  };
}

let game = null;

function buildDemoPose(frame, hangProgress, pullUpProgress, elapsed) {
  const m = quadMetrics(frame);
  const cx = m.centerX;
  const fw = m.avgWidth;
  const fh = m.heightAt(cx);
  const floorYCenter = m.floorYAt(cx);
  const sway = Math.sin(elapsed * 2.1) * fw * 0.015 * hangProgress;
  const pullLift = hangProgress * pullUpProgress * fh * 0.17; // pulls chin/shoulders up to bar!
  const lift = hangProgress * fh * 0.085 + pullLift;
  const footY = floorYCenter - 0.006 * fh - lift;
  const kneeY = footY - fh * (0.21 + 0.01 * hangProgress);
  const hipY = kneeY - fh * 0.21;
  const shoulderY = hipY - fh * 0.23;
  const noseY = shoulderY - fh * 0.07;

  const handSpan = fw * (0.23 + 0.03 * hangProgress);
  const shoulderSpan = fw * 0.16;
  const hipSpan = fw * 0.11;
  const footSpan = fw * 0.09;

  const lx = cx - handSpan + sway * 0.3;
  const rx = cx + handSpan + sway * 0.3;
  const leftHandY = shoulderY + fh * 0.20 + (m.barYAt(lx) - (shoulderY + fh * 0.20)) * hangProgress;
  const rightHandY = shoulderY + fh * 0.20 + (m.barYAt(rx) - (shoulderY + fh * 0.20)) * hangProgress;

  const pt = (x, y) => ({x: clamp(x, 0.02, 0.98), y: clamp(y, 0.02, 0.98), score: 0.96});
  const leftHand = pt(lx, leftHandY);
  const rightHand = pt(rx, rightHandY);
  const leftWrist = pt(leftHand.x, leftHandY + fh * 0.018);
  const rightWrist = pt(rightHand.x, rightHandY + fh * 0.018);
  const elbowFlare = fw * 0.09 * pullUpProgress * hangProgress;
  const leftElbow = pt((cx - shoulderSpan + leftHand.x) * 0.5 - elbowFlare, Math.max(shoulderY + fh * 0.04, (shoulderY + leftHandY) * 0.5 + fh * 0.06 * pullUpProgress));
  const rightElbow = pt((cx + shoulderSpan + rightHand.x) * 0.5 + elbowFlare, Math.max(shoulderY + fh * 0.04, (shoulderY + rightHandY) * 0.5 + fh * 0.06 * pullUpProgress));
  const lFootX = cx - footSpan + sway;
  const rFootX = cx + footSpan + sway;
  const lFootY = m.floorYAt(lFootX) - 0.006 * fh - lift;
  const rFootY = m.floorYAt(rFootX) - 0.006 * fh - lift;
  const leftAnkle = pt(lFootX, lFootY - fh * 0.016);
  const rightAnkle = pt(rFootX, rFootY - fh * 0.016);
  const leftHeel = pt(lFootX, lFootY);
  const rightHeel = pt(rFootX, rFootY);
  const leftToe = pt(cx - footSpan * 1.15 + sway, lFootY);
  const rightToe = pt(cx + footSpan * 1.15 + sway, rFootY);

  return {
    id: 0,
    calibrated: true,
    center: pt(cx + sway * 0.6, (shoulderY + hipY) * 0.5),
    nose: pt(cx + sway * 0.4, noseY),
    leftShoulder: pt(cx - shoulderSpan + sway * 0.5, shoulderY),
    rightShoulder: pt(cx + shoulderSpan + sway * 0.5, shoulderY),
    leftElbow, rightElbow,
    leftWrist, rightWrist, leftHand, rightHand,
    leftHip: pt(cx - hipSpan + sway * 0.7, hipY),
    rightHip: pt(cx + hipSpan + sway * 0.7, hipY),
    leftKnee: pt(cx - footSpan * 1.05 + sway * 0.85, kneeY),
    rightKnee: pt(cx + footSpan * 1.05 + sway * 0.85, kneeY),
    leftAnkle, rightAnkle, leftHeel, rightHeel, leftToe, rightToe,
    leftFoot: leftAnkle, rightFoot: rightAnkle
  };
}

function activeFrame(g) {
  return g.frames[g.orientation];
}

function activeBox(g) {
  return g.boxes[g.orientation];
}

function syncOrientation(g, w, h) {
  if (!w || !h) return;
  const next = h > w ? 'portrait' : 'landscape';
  if (next !== g.orientation) g.orientation = next;
}

function getRoi() {
  if (!game) return null;
  const q = activeFrame(game);
  const minX = Math.min(q.tl.x, q.bl.x);
  const maxX = Math.max(q.tr.x, q.br.x);
  const minY = Math.min(q.tl.y, q.tr.y);
  const maxY = Math.max(q.bl.y, q.br.y);
  const padX = 0.08;
  const padTop = 0.14;    // Extra room above top bar for climber's head during pull-ups (拉上)
  const padBottom = 0.09;
  const x = clamp(minX - padX, 0, 0.88);
  const y = clamp(minY - padTop, 0, 0.86);
  const x2 = clamp(maxX + padX, x + 0.12, 1);
  const y2 = clamp(maxY + padBottom, y + 0.14, 1);
  return {x, y, w: x2 - x, h: y2 - y};
}

function start(options = {}) {
  const {frames, boxes} = loadSavedCalibration();
  const initialOrientation = (typeof window !== 'undefined' && window.innerHeight > window.innerWidth) ? 'portrait' : 'landscape';
  const reqBoxStopSec = Number(options.hangBoxStopSec);
  const boxStopMs = (Number.isFinite(reqBoxStopSec) && reqBoxStopSec >= 0.5 && reqBoxStopSec <= 5)
    ? Math.round(reqBoxStopSec * 1000)
    : DEFAULT_BOX_STOP_MS;
  game = {
    mode: options.mode || 'camera',
    sensitivity: SENSITIVITY_PRESETS[options.hangSensitivity] ? options.hangSensitivity : 'normal',
    boxStopMs,
    frames,
    boxes,
    orientation: initialOrientation,
    editFrame: false,
    dragHandle: null,
    elapsed: 0,
    paused: false,
    state: 'ready', // 'ready' | 'hanging' | 'paused'
    laps: [],       // Completed laps ONLY (committed when player releases & lands!)
    completedTotalMs: 0,
    currentLapMs: 0,
    startHoldMs: 0,
    stopHoldMs: 0,
    boxStayMs: 0,
    recentOnBoxUntil: -9,
    lastTenSecMark: 0,
    lastEval: evaluateHangPose(null, frames[initialOrientation], options.hangSensitivity || 'normal', false, boxes[initialOrientation]),
    lastPlayer: null,
    flashAt: -9,
    flashText: '',
    flashColor: '#34f5a5',
    // Demo mode state
    demoHanging: false,
    demoPullUp: false,
    demoProgress: 0,
    demoPullProgress: 0,
    onSfx: options.onSfx,
    onFinish: options.onFinish,
    onUiChange: options.onUiChange
  };
}

function stop() {
  game = null;
}

function pause() {
  if (game) game.paused = true;
}

function resume() {
  if (game) game.paused = false;
}

function commitActiveLap(g, deductStopHold = true) {
  const dwellMs = Math.max(g.stopHoldMs, g.boxStayMs);
  const rawMs = deductStopHold ? Math.max(0, g.currentLapMs - dwellMs) : g.currentLapMs;
  const roundedMs = Math.round(rawMs / 10) * 10;
  g.currentLapMs = 0;
  g.stopHoldMs = 0;
  g.boxStayMs = 0;
  g.startHoldMs = 0;
  g.lastTenSecMark = 0;
  if (roundedMs >= MIN_LAP_MS) {
    const lapEntry = {lap: g.laps.length + 1, ms: roundedMs};
    g.laps.push(lapEntry);
    g.completedTotalMs += roundedMs;
    g.flashAt = g.elapsed;
    g.flashText = `第 ${lapEntry.lap} 圈完成 · ${formatHangClock(roundedMs)}`;
    g.flashColor = '#ffd166';
    g.onSfx?.('star', 0);
    return lapEntry;
  }
  return null;
}

function update(frame) {
  const g = game;
  if (!g || g.paused) return;
  const dt = clamp(frame.dt || 0, 0, 0.2);
  const dtMs = dt * 1000;
  g.elapsed += dt;
  syncOrientation(g, frame.w, frame.h);

  const door = activeFrame(g);
  const box = activeBox(g);
  let candidate = null;
  if (frame.cameraVisible) {
    const players = frame.players || [];
    if (players.length > 0) {
      // Pick the player closest to the center of the black doorframe
      const doorCx = (door.tl.x + door.tr.x + door.bl.x + door.br.x) * 0.25;
      candidate = [...players].sort((a, b) =>
        Math.abs((a.center?.x ?? 0.5) - doorCx) - Math.abs((b.center?.x ?? 0.5) - doorCx)
      )[0];
    }
  } else {
    // Demo mode smooth jump-up / pull-up / drop-down interpolation
    const target = g.demoHanging ? 1 : 0;
    const rate = dt * 6.5;
    if (g.demoProgress < target) g.demoProgress = Math.min(target, g.demoProgress + rate);
    else if (g.demoProgress > target) g.demoProgress = Math.max(target, g.demoProgress - rate);
    const pullTarget = (g.demoHanging && g.demoPullUp) ? 1 : 0;
    const pullRate = dt * 4.5;
    if (g.demoPullProgress < pullTarget) g.demoPullProgress = Math.min(pullTarget, g.demoPullProgress + pullRate);
    else if (g.demoPullProgress > pullTarget) g.demoPullProgress = Math.max(pullTarget, g.demoPullProgress - pullRate);
    candidate = buildDemoPose(door, g.demoProgress, g.demoPullProgress, g.elapsed);
  }

  g.lastPlayer = candidate;
  const ev = evaluateHangPose(candidate, door, g.sensitivity, g.state === 'hanging', box);
  g.lastEval = ev;

  // Pause sensor transitions while actively dragging the doorframe or box handles
  if (g.editFrame) return;

  if (g.state === 'hanging') {
    g.currentLapMs += dtMs;
    const tenSec = Math.floor(g.currentLapMs / 10000);
    if (tenSec > g.lastTenSecMark) {
      g.lastTenSecMark = tenSec;
      g.onSfx?.('tick', 0);
    }
    if (ev.valid) {
      g.stopHoldMs = 0;
      g.boxStayMs = 0;
    } else if (ev.inFrame && ev.handsOnBar && ev.onBox) {
      // Hands still gripping the bar while feet swing across or rest on the box surface:
      // ignore brief swings (< boxStopMs); only stop timing after staying on the box > boxStopMs!
      g.stopHoldMs = 0;
      g.boxStayMs += dtMs;
      if (g.boxStayMs > g.boxStopMs) {
        commitActiveLap(g, true);
        g.state = g.laps.length > 0 ? 'paused' : 'ready';
        g.recentOnBoxUntil = g.elapsed + 0.85;
        g.onUiChange?.();
      }
    } else {
      // Both hands released the bar, or feet landed on the real floor, or player left the doorframe -> fast stop!
      g.boxStayMs = 0;
      g.stopHoldMs += dtMs;
      if (g.stopHoldMs >= STOP_DEBOUNCE_MS) {
        commitActiveLap(g, true);
        g.state = g.laps.length > 0 ? 'paused' : 'ready';
        if (ev.onBox) g.recentOnBoxUntil = g.elapsed + 0.85;
        g.onUiChange?.();
      }
    }
  } else {
    if (ev.valid) {
      g.startHoldMs += dtMs;
      // Method 2 (stepped/jumped off box surface) -> 0ms instant start; Method 1 (jumped from floor) -> 50ms debounce
      const fromBox = g.elapsed <= g.recentOnBoxUntil;
      const neededStartMs = fromBox ? 0 : START_DEBOUNCE_MS;
      if (g.startHoldMs >= neededStartMs) {
        g.state = 'hanging';
        g.currentLapMs = g.startHoldMs;
        g.startHoldMs = 0;
        g.stopHoldMs = 0;
        g.boxStayMs = 0;
        g.recentOnBoxUntil = -9;
        g.lastTenSecMark = 0;
        g.flashAt = g.elapsed;
        g.flashText = g.laps.length === 0 ? '开始计时！松手落地前持续累计' : `第 ${g.laps.length + 1} 圈开始计时！`;
        g.flashColor = '#34f5a5';
        g.onSfx?.('clear', 0);
        g.onUiChange?.();
      }
    } else {
      g.startHoldMs = Math.max(0, g.startHoldMs - dtMs * 1.5);
      // Remember recent box stance (works for BOTH reaching bar from box AND jumping off box to grab bar!)
      if (ev.onBox && ev.inFrame) g.recentOnBoxUntil = g.elapsed + 0.85;
    }
  }
}

function finishSession() {
  const g = game;
  if (!g) return null;
  if (g.state === 'hanging') {
    commitActiveLap(g, true);
  }
  g.state = g.laps.length > 0 ? 'paused' : 'ready';
  const totalMs = g.laps.reduce((sum, l) => sum + l.ms, 0);
  const savedRecord = g.laps.length > 0 ? saveHangSession({laps: g.laps}) : null;
  const details = {
    hang: true,
    completed: g.laps.length > 0,
    totalMs,
    laps: g.laps.map(l => ({...l})),
    savedRecord,
    history: getHangHistory()
  };
  g.onFinish?.([Math.round(totalMs / 10)], details);
  return details;
}

function toggleEditFrame() {
  if (!game) return false;
  game.editFrame = !game.editFrame;
  game.dragHandle = null;
  if (!game.editFrame) saveCalibration(game.frames, game.boxes);
  game.onUiChange?.();
  return game.editFrame;
}

function toggleBoxZone() {
  if (!game) return false;
  const box = activeBox(game);
  box.enabled = !box.enabled;
  saveCalibration(game.frames, game.boxes);
  game.flashAt = game.elapsed;
  game.flashText = box.enabled ? '已开启箱面线' : '已关闭箱面线';
  game.flashColor = '#ff9f43';
  game.onUiChange?.();
  return box.enabled;
}

function resetFrame() {
  if (!game) return;
  game.frames[game.orientation] = cloneQuad(DEFAULT_FRAMES[game.orientation]);
  const keepEnabled = game.boxes[game.orientation].enabled;
  game.boxes[game.orientation] = {...cloneBox(DEFAULT_BOXES[game.orientation]), enabled: keepEnabled};
  saveCalibration(game.frames, game.boxes);
  game.flashAt = game.elapsed;
  game.flashText = '门框 4 角已恢复默认';
  game.flashColor = '#74d7ff';
  game.onUiChange?.();
}

function action(_playerId, name) {
  if (!game) return;
  if (name === 'toggleHang') {
    game.demoHanging = !game.demoHanging;
    if (!game.demoHanging) game.demoPullUp = false;
    game.onUiChange?.();
  } else if (name === 'togglePullUp') {
    if (!game.demoHanging) game.demoHanging = true;
    game.demoPullUp = !game.demoPullUp;
    game.onUiChange?.();
  } else if (name === 'hangOn') {
    game.demoHanging = true;
    game.onUiChange?.();
  } else if (name === 'hangOff') {
    game.demoHanging = false;
    game.demoPullUp = false;
    game.onUiChange?.();
  } else if (name === 'editFrame') {
    toggleEditFrame();
  } else if (name === 'toggleBox') {
    toggleBoxZone();
  } else if (name === 'resetFrame') {
    resetFrame();
  } else if (name === 'finish') {
    finishSession();
  }
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function pointInQuad(px, py, q) {
  const poly = [q.tl, q.tr, q.br, q.bl];
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function pickDragHandle(nx, ny, q, box) {
  // 1) Highest priority: closest endpoint among doorframe 4 corners and (if enabled) box surface 2 endpoints
  const candidates = [
    {key: 'tl', x: q.tl.x, y: q.tl.y, maxDist: 0.088},
    {key: 'tr', x: q.tr.x, y: q.tr.y, maxDist: 0.088},
    {key: 'bl', x: q.bl.x, y: q.bl.y, maxDist: 0.088},
    {key: 'br', x: q.br.x, y: q.br.y, maxDist: 0.088}
  ];
  if (box && box.enabled) {
    candidates.push(
      {key: 'box_l', x: box.x1, y: box.y1, maxDist: 0.080},
      {key: 'box_r', x: box.x2, y: box.y2, maxDist: 0.080}
    );
  }
  let bestCorner = null;
  let bestCornerDist = Infinity;
  for (const c of candidates) {
    const d = Math.hypot(nx - c.x, ny - c.y);
    if (d <= c.maxDist && d < bestCornerDist) {
      bestCornerDist = d;
      bestCorner = c.key;
    }
  }
  if (bestCorner) return bestCorner;

  // 2) Box surface line segment drags the whole surface line cleanly before doorframe edges/interior
  if (box && box.enabled && distToSegment(nx, ny, box.x1, box.y1, box.x2, box.y2) <= 0.052) {
    return 'box_move';
  }

  // 3) Doorframe edge mid-sections (shifts both endpoints of that edge together)
  const edges = [
    ['top', q.tl, q.tr],
    ['bottom', q.bl, q.br],
    ['left', q.tl, q.bl],
    ['right', q.tr, q.br]
  ];
  let bestEdge = null;
  let bestEdgeDist = 0.045;
  for (const [name, a, b] of edges) {
    const d = distToSegment(nx, ny, a.x, a.y, b.x, b.y);
    if (d <= bestEdgeDist) {
      bestEdgeDist = d;
      bestEdge = name;
    }
  }
  if (bestEdge) return bestEdge;

  // 4) Interior drags the entire quadrilateral together
  if (pointInQuad(nx, ny, q)) return 'move';
  return null;
}

function pointer(nx, ny, _playerId = 0, down = false, up = false) {
  const g = game;
  if (!g) return;
  const q = activeFrame(g);
  const box = activeBox(g);

  if (up) {
    if (g.dragHandle) {
      g.dragHandle = null;
      saveCalibration(g.frames, g.boxes);
    }
    return;
  }

  if (g.editFrame) {
    if (down) {
      const handle = pickDragHandle(nx, ny, q, box);
      if (handle) {
        g.dragHandle = {
          type: handle,
          startX: nx,
          startY: ny,
          orig: cloneQuad(q),
          origBox: cloneBox(box)
        };
      }
      return;
    }
    if (!g.dragHandle) return;
    const h = g.dragHandle;
    const o = h.orig;
    const ob = h.origBox;
    const minW = 0.12, minH = 0.18;
    const bMinW = 0.08;
    const dx = nx - h.startX;
    const dy = ny - h.startY;

    // Box surface line handles (left endpoint, right endpoint, or whole surface move)
    if (h.type === 'box_l') {
      box.x1 = clamp(nx, 0.02, box.x2 - bMinW);
      box.y1 = clamp(ny, 0.20, 0.96);
      return;
    } else if (h.type === 'box_r') {
      box.x2 = clamp(nx, box.x1 + bMinW, 0.98);
      box.y2 = clamp(ny, 0.20, 0.96);
      return;
    } else if (h.type === 'box_move') {
      const mdx = clamp(dx, 0.02 - ob.x1, 0.98 - ob.x2);
      const mdy = clamp(dy, Math.max(0.20 - ob.y1, 0.20 - ob.y2), Math.min(0.96 - ob.y1, 0.96 - ob.y2));
      box.x1 = ob.x1 + mdx;
      box.y1 = ob.y1 + mdy;
      box.x2 = ob.x2 + mdx;
      box.y2 = ob.y2 + mdy;
      return;
    }

    // Doorframe single corner: completely free X & Y movement (no parallelism lock!)
    if (h.type === 'tl') {
      q.tl.x = clamp(nx, 0.02, q.tr.x - minW);
      q.tl.y = clamp(ny, 0.02, q.bl.y - minH);
    } else if (h.type === 'tr') {
      q.tr.x = clamp(nx, q.tl.x + minW, 0.98);
      q.tr.y = clamp(ny, 0.02, q.br.y - minH);
    } else if (h.type === 'bl') {
      q.bl.x = clamp(nx, 0.02, q.br.x - minW);
      q.bl.y = clamp(ny, q.tl.y + minH, 0.98);
    } else if (h.type === 'br') {
      q.br.x = clamp(nx, q.bl.x + minW, 0.98);
      q.br.y = clamp(ny, q.tr.y + minH, 0.98);
    } else if (h.type === 'top') {
      const dyClamped = clamp(dy, Math.max(0.02 - o.tl.y, 0.02 - o.tr.y), Math.min(o.bl.y - minH - o.tl.y, o.br.y - minH - o.tr.y));
      q.tl.y = o.tl.y + dyClamped;
      q.tr.y = o.tr.y + dyClamped;
    } else if (h.type === 'bottom') {
      const dyClamped = clamp(dy, Math.max(o.tl.y + minH - o.bl.y, o.tr.y + minH - o.br.y), Math.min(0.98 - o.bl.y, 0.98 - o.br.y));
      q.bl.y = o.bl.y + dyClamped;
      q.br.y = o.br.y + dyClamped;
    } else if (h.type === 'left') {
      const dxClamped = clamp(dx, Math.max(0.02 - o.tl.x, 0.02 - o.bl.x), Math.min(o.tr.x - minW - o.tl.x, o.br.x - minW - o.bl.x));
      q.tl.x = o.tl.x + dxClamped;
      q.bl.x = o.bl.x + dxClamped;
    } else if (h.type === 'right') {
      const dxClamped = clamp(dx, Math.max(o.tl.x + minW - o.tr.x, o.bl.x + minW - o.br.x), Math.min(0.98 - o.tr.x, 0.98 - o.br.x));
      q.tr.x = o.tr.x + dxClamped;
      q.br.x = o.br.x + dxClamped;
    } else if (h.type === 'move') {
      const minX = Math.min(o.tl.x, o.bl.x), maxX = Math.max(o.tr.x, o.br.x);
      const minY = Math.min(o.tl.y, o.tr.y), maxY = Math.max(o.bl.y, o.br.y);
      const mdx = clamp(dx, 0.02 - minX, 0.98 - maxX);
      const mdy = clamp(dy, 0.02 - minY, 0.98 - maxY);
      for (const k of ['tl', 'tr', 'bl', 'br']) {
        q[k].x = o[k].x + mdx;
        q[k].y = o[k].y + mdy;
      }
    }
    return;
  }

  // In Demo mode (not editing frame), tapping inside the black doorframe toggles hanging
  if (down && g.mode === 'demo' && pointInQuad(nx, ny, q)) {
    g.demoHanging = !g.demoHanging;
    if (!g.demoHanging) g.demoPullUp = false;
    g.onUiChange?.();
  }
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function fillPanel(ctx, x, y, w, h, r, fill, stroke, lineWidth = 1.5) {
  roundRectPath(ctx, x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function drawText(ctx, text, x, y, size, color, align = 'center', weight = 700, mono = false, maxW = null) {
  ctx.font = `${weight} ${size}px ${mono ? 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' : 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  if (maxW) ctx.fillText(text, x, y, maxW);
  else ctx.fillText(text, x, y);
}

function drawSlantedBeam(ctx, x1, y1, x2, y2, thickness, fill, stroke) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (thickness * 0.5);
  const ny = (dx / len) * (thickness * 0.5);
  ctx.beginPath();
  ctx.moveTo(x1 + nx, y1 + ny);
  ctx.lineTo(x2 + nx, y2 + ny);
  ctx.lineTo(x2 - nx, y2 - ny);
  ctx.lineTo(x1 - nx, y1 - ny);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

function drawDemoGym(ctx, w, h, q, player) {
  const tl = {x: q.tl.x * w, y: q.tl.y * h};
  const tr = {x: q.tr.x * w, y: q.tr.y * h};
  const bl = {x: q.bl.x * w, y: q.bl.y * h};
  const br = {x: q.br.x * w, y: q.br.y * h};
  const avgW = ((tr.x - tl.x) + (br.x - bl.x)) * 0.5;
  const avgH = ((bl.y - tl.y) + (br.y - tr.y)) * 0.5;
  const floorAvgY = (bl.y + br.y) * 0.5;

  // Gym backdrop inspired by climbing gym photos
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#1c2330');
  bg.addColorStop(0.55, '#252d3c');
  bg.addColorStop(1, '#121722');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle orange climbing wall stripe on right side
  ctx.fillStyle = 'rgba(232, 114, 42, 0.34)';
  ctx.beginPath();
  ctx.moveTo(w * 0.52, 0);
  ctx.lineTo(w * 0.61, 0);
  ctx.lineTo(w * 0.68, floorAvgY);
  ctx.lineTo(w * 0.59, floorAvgY);
  ctx.closePath();
  ctx.fill();

  // Climbing holds on background wall
  const holds = [
    [0.64, 0.19, 10, '#f3dc3d'], [0.76, 0.25, 9, '#39a0ff'], [0.83, 0.42, 11, '#39a0ff'],
    [0.68, 0.48, 8, '#f3dc3d'], [0.88, 0.22, 8, '#ff5978'], [0.78, 0.60, 9, '#f3dc3d']
  ];
  for (const [hx, hy, hr, hc] of holds) {
    ctx.fillStyle = hc;
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    ctx.arc(hx * w, hy * h, hr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Wood gym floor following the slanted bottom line bl->br
  const slopeB = (br.y - bl.y) / Math.max(1, br.x - bl.x);
  const floorLeftY = bl.y - slopeB * bl.x;
  const floorRightY = br.y + slopeB * (w - br.x);
  const floorGrad = ctx.createLinearGradient(0, Math.min(floorLeftY, floorRightY), 0, h);
  floorGrad.addColorStop(0, '#8d6542');
  floorGrad.addColorStop(1, '#4c321d');
  ctx.fillStyle = floorGrad;
  ctx.beginPath();
  ctx.moveTo(0, floorLeftY);
  ctx.lineTo(w, floorRightY);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Black steel pull-up doorframe following all 4 independent corners
  const postW = clamp(avgW * 0.085, 12, 26);
  const barH = clamp(avgH * 0.024, 7, 14);
  drawSlantedBeam(ctx, tl.x, tl.y, bl.x, bl.y, postW, '#15181e', '#3a4150');
  drawSlantedBeam(ctx, tr.x, tr.y, br.x, br.y, postW, '#15181e', '#3a4150');
  drawSlantedBeam(ctx, tl.x, tl.y, tr.x, tr.y, barH, '#20252e', '#3a4150');

  // Wooden gymnastic rings hanging near each post along the slanted top bar
  const ringR = clamp(avgW * 0.065, 10, 22);
  for (const u of [0.16, 0.84]) {
    const rx = tl.x + (tr.x - tl.x) * u;
    const ry = tl.y + (tr.y - tl.y) * u;
    ctx.strokeStyle = '#14171d';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(rx, ry + barH * 0.4);
    ctx.lineTo(rx, ry + barH + ringR * 0.9);
    ctx.stroke();
    ctx.strokeStyle = '#d3a871';
    ctx.lineWidth = Math.max(3, ringR * 0.30);
    ctx.beginPath();
    ctx.arc(rx, ry + barH + ringR * 1.65, ringR, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Stylized climber character inside the black doorframe
  if (!player) return;
  const px = pt => pt.x * w;
  const py = pt => pt.y * h;
  const limbW = clamp(avgW * 0.045, 7, 14);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Legs (khaki pants)
  ctx.strokeStyle = '#dfd2b5';
  ctx.lineWidth = limbW * 1.15;
  ctx.beginPath();
  ctx.moveTo(px(player.leftHip), py(player.leftHip));
  ctx.lineTo(px(player.leftKnee), py(player.leftKnee));
  ctx.lineTo(px(player.leftAnkle), py(player.leftAnkle));
  ctx.moveTo(px(player.rightHip), py(player.rightHip));
  ctx.lineTo(px(player.rightKnee), py(player.rightKnee));
  ctx.lineTo(px(player.rightAnkle), py(player.rightAnkle));
  ctx.stroke();

  // Shoes
  ctx.fillStyle = '#2b3240';
  for (const foot of [player.leftHeel, player.rightHeel]) {
    ctx.beginPath();
    ctx.ellipse(px(foot), py(foot), limbW * 0.85, limbW * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Arms
  ctx.strokeStyle = '#ebb489';
  ctx.lineWidth = limbW * 0.9;
  ctx.beginPath();
  ctx.moveTo(px(player.leftShoulder), py(player.leftShoulder));
  ctx.lineTo(px(player.leftElbow), py(player.leftElbow));
  ctx.lineTo(px(player.leftHand), py(player.leftHand));
  ctx.moveTo(px(player.rightShoulder), py(player.rightShoulder));
  ctx.lineTo(px(player.rightElbow), py(player.rightElbow));
  ctx.lineTo(px(player.rightHand), py(player.rightHand));
  ctx.stroke();

  // Black T-shirt torso
  ctx.fillStyle = '#12151c';
  ctx.strokeStyle = '#384355';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(px(player.leftShoulder), py(player.leftShoulder));
  ctx.lineTo(px(player.rightShoulder), py(player.rightShoulder));
  ctx.lineTo(px(player.rightHip), py(player.rightHip));
  ctx.lineTo(px(player.leftHip), py(player.leftHip));
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Head
  const headR = clamp(avgW * 0.062, 11, 22);
  ctx.fillStyle = '#1a1e28';
  ctx.beginPath();
  ctx.arc(px(player.nose), py(player.nose), headR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawCornerBracket(ctx, corner, nextA, nextB, len) {
  const step = (from, to) => {
    const dx = to.x - from.x, dy = to.y - from.y;
    const d = Math.hypot(dx, dy) || 1;
    const s = Math.min(len, d * 0.35) / d;
    return {x: from.x + dx * s, y: from.y + dy * s};
  };
  const pA = step(corner, nextA);
  const pB = step(corner, nextB);
  ctx.moveTo(pA.x, pA.y);
  ctx.lineTo(corner.x, corner.y);
  ctx.lineTo(pB.x, pB.y);
}

function drawDoorframeOverlay(ctx, w, h, g) {
  const q = activeFrame(g);
  const ev = g.lastEval;
  const tl = {x: q.tl.x * w, y: q.tl.y * h};
  const tr = {x: q.tr.x * w, y: q.tr.y * h};
  const bl = {x: q.bl.x * w, y: q.bl.y * h};
  const br = {x: q.br.x * w, y: q.br.y * h};
  const avgW = ((tr.x - tl.x) + (br.x - bl.x)) * 0.5;
  const avgH = ((bl.y - tl.y) + (br.y - tr.y)) * 0.5;
  const hanging = g.state === 'hanging';
  const accent = g.editFrame ? '#53b1ff' : hanging ? '#34f5a5' : (ev.handsOnBar || ev.feetOffGround ? '#ffd166' : 'rgba(255,255,255,0.72)');

  // Even-odd scrim strictly outside the 4-corner quadrilateral
  ctx.save();
  ctx.fillStyle = g.editFrame ? 'rgba(4, 10, 22, 0.54)' : 'rgba(4, 8, 16, 0.32)';
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.moveTo(tl.x, tl.y);
  ctx.lineTo(tr.x, tr.y);
  ctx.lineTo(br.x, br.y);
  ctx.lineTo(bl.x, bl.y);
  ctx.closePath();
  ctx.fill('evenodd');
  ctx.restore();

  // Slanted top bar grip tolerance parallelogram following tl->tr
  const bandH = ev.barBandY * h * 0.55;
  ctx.fillStyle = ev.handsOnBar ? 'rgba(52, 245, 165, 0.22)' : 'rgba(255, 209, 102, 0.14)';
  ctx.beginPath();
  ctx.moveTo(tl.x, Math.max(0, tl.y - bandH));
  ctx.lineTo(tr.x, Math.max(0, tr.y - bandH));
  ctx.lineTo(tr.x, Math.min(h, tr.y + bandH));
  ctx.lineTo(tl.x, Math.min(h, tl.y + bandH));
  ctx.closePath();
  ctx.fill();

  // Slanted floor lift-threshold dashed line parallel to bl->br
  const liftFrac = ev.liftMargin || 0.036;
  const liftL = {x: bl.x + (tl.x - bl.x) * liftFrac, y: bl.y + (tl.y - bl.y) * liftFrac};
  const liftR = {x: br.x + (tr.x - br.x) * liftFrac, y: br.y + (tr.y - br.y) * liftFrac};
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = ev.feetOffGround ? 'rgba(52, 245, 165, 0.90)' : 'rgba(255, 209, 102, 0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(liftL.x, liftL.y);
  ctx.lineTo(liftR.x, liftR.y);
  ctx.stroke();
  ctx.restore();

  // Main 4-corner quadrilateral boundary rails
  ctx.strokeStyle = accent;
  ctx.lineWidth = hanging ? 3.5 : 2.2;
  ctx.beginPath();
  ctx.moveTo(tl.x, tl.y);
  ctx.lineTo(tr.x, tr.y);
  ctx.lineTo(br.x, br.y);
  ctx.lineTo(bl.x, bl.y);
  ctx.closePath();
  ctx.stroke();

  // Highlighted top bar line (tl->tr) & bottom floor line (bl->br)
  ctx.strokeStyle = ev.handsOnBar ? '#34f5a5' : '#ffd166';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(tl.x, tl.y);
  ctx.lineTo(tr.x, tr.y);
  ctx.stroke();

  ctx.strokeStyle = ev.feetOffGround ? '#34f5a5' : '#6be0ff';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(bl.x, bl.y);
  ctx.lineTo(br.x, br.y);
  ctx.stroke();

  // Crisp perspective-aligned corner L-brackets
  const cornerLen = clamp(Math.min(avgW, avgH) * 0.11, 14, 28);
  ctx.strokeStyle = hanging ? '#34f5a5' : '#ffffff';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  drawCornerBracket(ctx, tl, tr, bl, cornerLen);
  drawCornerBracket(ctx, tr, tl, br, cornerLen);
  drawCornerBracket(ctx, bl, br, tl, cornerLen);
  drawCornerBracket(ctx, br, bl, tr, cornerLen);
  ctx.stroke();

  // Optional Box Surface Line (📦 箱子表面): thin surface band along p1->p2; feet above or below start timing!
  const box = activeBox(g);
  if (box && box.enabled) {
    const p1 = {x: box.x1 * w, y: box.y1 * h};
    const p2 = {x: box.x2 * w, y: box.y2 * h};
    const bandUp = 0.032 * avgH;
    const bandDn = 0.024 * avgH;
    const hit = Boolean(ev.onBox);
    ctx.save();
    // Thin translucent exclusion band hugging the box top surface
    ctx.fillStyle = hit ? 'rgba(255, 107, 53, 0.34)' : 'rgba(255, 159, 67, 0.22)';
    ctx.beginPath();
    ctx.moveTo(p1.x, Math.max(0, p1.y - bandUp));
    ctx.lineTo(p2.x, Math.max(0, p2.y - bandUp));
    ctx.lineTo(p2.x, Math.min(h, p2.y + bandDn));
    ctx.lineTo(p1.x, Math.min(h, p1.y + bandDn));
    ctx.closePath();
    ctx.fill();
    // Subtle dashed upper & lower clearance edges (feet higher or lower than these start timing)
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = hit ? 'rgba(255, 125, 75, 0.90)' : 'rgba(255, 193, 104, 0.65)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(p1.x, Math.max(0, p1.y - bandUp));
    ctx.lineTo(p2.x, Math.max(0, p2.y - bandUp));
    ctx.moveTo(p1.x, Math.min(h, p1.y + bandDn));
    ctx.lineTo(p2.x, Math.min(h, p2.y + bandDn));
    ctx.stroke();
    ctx.setLineDash([]);
    // Crisp solid main box surface line
    ctx.strokeStyle = hit ? '#ff5938' : '#ff9f43';
    ctx.lineWidth = hit ? 4.5 : 3.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
    // Compact label pill right above/below center of the surface line
    const dwelling = g.state === 'hanging' && g.boxStayMs > 0;
    const stopSecStr = (g.boxStopMs / 1000).toFixed(1);
    const tag = dwelling
      ? `⚠ 箱面 ${(g.boxStayMs / 1000).toFixed(1)}s/${stopSecStr}s`
      : (hit ? '⚠ 踩箱表面' : '📦 箱子表面');
    const tagW = dwelling ? 116 : 76;
    const tagX = clamp((p1.x + p2.x) * 0.5, tagW * 0.5 + 4, w - tagW * 0.5 - 4);
    const tagY = clamp((p1.y + p2.y) * 0.5 - bandUp - 13, 14, h - 14);
    fillPanel(ctx, tagX - tagW * 0.5, tagY - 10, tagW, 20, 10, 'rgba(24, 14, 6, 0.90)', hit ? '#ff6b35' : '#ff9f43', 1.2);
    drawText(ctx, tag, tagX, tagY, 10.5, hit ? '#ffd2be' : '#ffe1b5', 'center', 750);
    if (g.editFrame) {
      const activeType = g.dragHandle?.type;
      const bEnds = [
        {key: 'box_l', pt: p1, tag: '箱左'},
        {key: 'box_r', pt: p2, tag: '箱右'}
      ];
      for (const end of bEnds) {
        const isDrag = activeType === end.key;
        ctx.fillStyle = isDrag ? 'rgba(255, 255, 255, 0.35)' : 'rgba(255, 159, 67, 0.32)';
        ctx.beginPath();
        ctx.arc(end.pt.x, end.pt.y, isDrag ? 18 : 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isDrag ? '#ffffff' : '#ff9f43';
        ctx.strokeStyle = '#1b0e04';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(end.pt.x, end.pt.y, isDrag ? 11 : 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        const lw = 38;
        const lx = clamp(end.pt.x, lw * 0.5 + 4, w - lw * 0.5 - 4);
        const ly = clamp(end.pt.y + 20, 14, h - 14);
        fillPanel(ctx, lx - lw * 0.5, ly - 9, lw, 18, 9, 'rgba(24, 14, 6, 0.90)', '#ff9f43', 1.2);
        drawText(ctx, end.tag, lx, ly, 10, '#ffe1b5', 'center', 750);
      }
    }
    ctx.restore();
  }

  // Live tracked grip & foot clearance overlays
  if (ev.leftGrip) {
    const gx = ev.leftGrip.x * w, gy = ev.leftGrip.y * h;
    ctx.fillStyle = ev.leftOnBar ? 'rgba(52, 245, 165, 0.34)' : 'rgba(255, 110, 110, 0.24)';
    ctx.beginPath(); ctx.arc(gx, gy, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = ev.leftOnBar ? '#34f5a5' : '#ff6b6b';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(gx, gy, 6.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  if (ev.rightGrip) {
    const gx = ev.rightGrip.x * w, gy = ev.rightGrip.y * h;
    ctx.fillStyle = ev.rightOnBar ? 'rgba(52, 245, 165, 0.34)' : 'rgba(255, 110, 110, 0.24)';
    ctx.beginPath(); ctx.arc(gx, gy, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = ev.rightOnBar ? '#34f5a5' : '#ff6b6b';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(gx, gy, 6.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  if (ev.lowestFootPt && ev.lowestFootFloorY != null) {
    const fx = ev.lowestFootPt.x * w;
    const fy = ev.lowestFootPt.y * h;
    const floorAtFoot = ev.lowestFootFloorY * h;
    const tickW = clamp(avgW * 0.22, 22, 60);
    ctx.strokeStyle = ev.onBox ? '#ff9f43' : ev.feetOffGround ? '#34f5a5' : '#ff7b7b';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(fx - tickW, fy);
    ctx.lineTo(fx + tickW, fy);
    ctx.stroke();
    if (ev.feetOffGround && floorAtFoot - fy > 8) {
      ctx.beginPath();
      ctx.moveTo(fx, floorAtFoot - 3);
      ctx.lineTo(fx, fy + 4);
      ctx.moveTo(fx - 6, fy + 10);
      ctx.lineTo(fx, fy + 3);
      ctx.lineTo(fx + 6, fy + 10);
      ctx.stroke();
    }
  }

  // Edit mode: 4 independent draggable corner knobs (freely movable in X & Y, non-parallel!)
  if (g.editFrame) {
    const activeType = g.dragHandle?.type;
    const corners = [
      {key: 'tl', pt: tl, col: '#ffd166', tag: '左上', dx: 0, dy: -22},
      {key: 'tr', pt: tr, col: '#ffd166', tag: '右上', dx: 0, dy: -22},
      {key: 'bl', pt: bl, col: '#34f5a5', tag: '左下', dx: 0, dy: 22},
      {key: 'br', pt: br, col: '#34f5a5', tag: '右下', dx: 0, dy: 22}
    ];
    for (const c of corners) {
      const isDragging = activeType === c.key;
      // Outer glowing touch halo
      ctx.fillStyle = isDragging ? 'rgba(255, 255, 255, 0.36)' : (c.col + '40');
      ctx.beginPath();
      ctx.arc(c.pt.x, c.pt.y, isDragging ? 22 : 17, 0, Math.PI * 2);
      ctx.fill();
      // Main draggable knob
      ctx.fillStyle = isDragging ? '#ffffff' : c.col;
      ctx.strokeStyle = '#08101c';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(c.pt.x, c.pt.y, isDragging ? 13 : 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Precision center dot
      ctx.fillStyle = '#08101c';
      ctx.beginPath();
      ctx.arc(c.pt.x, c.pt.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
      // Compact corner label outside the corner
      const tw = 44;
      const lx = clamp(c.pt.x + c.dx, tw * 0.5 + 4, w - tw * 0.5 - 4);
      const ly = clamp(c.pt.y + c.dy, 14, h - 14);
      fillPanel(ctx, lx - tw * 0.5, ly - 10, tw, 20, 10, 'rgba(8, 14, 26, 0.90)', c.col, 1.3);
      drawText(ctx, c.tag, lx, ly, 11, '#ffffff', 'center', 750);
    }
  }
}

function getHudSnapshot() {
  const g = game;
  if (!g) return null;
  const liveLapMs = g.state === 'hanging' ? g.currentLapMs : 0;
  const liveTotalMs = g.completedTotalMs + liveLapMs;
  const flashAge = g.elapsed - g.flashAt;
  const flashText = (flashAge >= 0 && flashAge < 2.2) ? g.flashText : '';
  return {
    state: g.state,
    editFrame: g.editFrame,
    boxEnabled: Boolean(activeBox(g)?.enabled),
    demoHanging: g.demoHanging,
    demoPullUp: g.demoPullUp,
    totalMs: liveTotalMs,
    currentLapMs: liveLapMs,
    laps: g.laps,
    inFrame: Boolean(g.lastEval?.inFrame),
    handsOnBar: Boolean(g.lastEval?.handsOnBar),
    feetOffGround: Boolean(g.lastEval?.feetOffGround),
    onBox: Boolean(g.lastEval?.onBox),
    boxStayMs: g.boxStayMs,
    boxStopMs: g.boxStopMs,
    flashText
  };
}

function draw(ctx, {w, h, cameraVisible = false}) {
  const g = game;
  if (!g || !w || !h) return;
  syncOrientation(g, w, h);
  ctx.save();
  if (!cameraVisible) {
    drawDemoGym(ctx, w, h, activeFrame(g), g.lastPlayer);
  }
  // Keep camera & black doorframe 100% clear: stopwatch & lap HUD live outside the video in #hang-hud!
  drawDoorframeOverlay(ctx, w, h, g);
  ctx.restore();
}

export const hangGame = {
  start,
  update,
  draw,
  stop,
  pause,
  resume,
  action,
  pointer,
  getRoi,
  getHudSnapshot,
  finishSession,
  toggleEditFrame,
  toggleBoxZone,
  resetFrame,
  getHistory: getHangHistory,
  deleteHistoryEntry: deleteHangHistory,
  clearHistory: clearHangHistory,
  formatClock: formatHangClock,
  get scores() {
    if (!game) return [0];
    const totalMs = game.completedTotalMs + (game.state === 'hanging' ? game.currentLapMs : 0);
    return [Math.round(totalMs / 10)];
  },
  get _stateForTest() {
    if (!game) return null;
    return {
      state: game.state,
      editFrame: game.editFrame,
      demoHanging: game.demoHanging,
      demoPullUp: game.demoPullUp,
      laps: game.laps.map(l => ({...l})),
      completedTotalMs: game.completedTotalMs,
      currentLapMs: game.currentLapMs,
      boxStayMs: game.boxStayMs,
      boxStopMs: game.boxStopMs,
      totalMs: game.completedTotalMs + (game.state === 'hanging' ? game.currentLapMs : 0),
      frame: cloneQuad(activeFrame(game)),
      boxZone: cloneBox(activeBox(game)),
      lastEval: {...game.lastEval}
    };
  }
};
