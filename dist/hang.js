// Black Doorframe Dead-Hang Stopwatch (黑门悬垂计时)
// Tracks a person inside the calibrated black pull-up doorframe:
// - Starts / resumes stopwatch when BOTH hands grip the top bar AND feet are off the ground.
// - Pauses stopwatch & records a 0-based lap when the person drops down or releases the bar.
// - Resumes total stopwatch & starts the next lap from 00:00.00 when another hang begins.
// - Persists at least 5 (up to 10) full session records with every lap & cumulative total.

const FRAME_STORAGE_KEY = 'motion-arcade-hang-frame-v1';
const HISTORY_STORAGE_KEY = 'motion-arcade-hang-history-v1';
const MAX_HISTORY = 10;
const START_DEBOUNCE_MS = 240;
const STOP_DEBOUNCE_MS = 350;
const MIN_LAP_MS = 200;

const DEFAULT_FRAMES = {
  portrait: {left: 0.21, right: 0.75, top: 0.14, bottom: 0.89},
  landscape: {left: 0.31, right: 0.69, top: 0.12, bottom: 0.90}
};

const SENSITIVITY_PRESETS = {
  relaxed: {label: '宽松', barBand: 0.14, liftMargin: 0.022, xPad: 0.085},
  normal: {label: '标准', barBand: 0.11, liftMargin: 0.036, xPad: 0.06},
  strict: {label: '严格', barBand: 0.085, liftMargin: 0.052, xPad: 0.04}
};

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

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

function normalizeFrame(raw, orientation) {
  const fb = DEFAULT_FRAMES[orientation] || DEFAULT_FRAMES.portrait;
  let left = Number.isFinite(raw?.left) ? clamp(raw.left, 0.04, 0.76) : fb.left;
  let right = Number.isFinite(raw?.right) ? clamp(raw.right, 0.24, 0.96) : fb.right;
  let top = Number.isFinite(raw?.top) ? clamp(raw.top, 0.04, 0.65) : fb.top;
  let bottom = Number.isFinite(raw?.bottom) ? clamp(raw.bottom, 0.35, 0.96) : fb.bottom;
  if (right - left < 0.18) {
    const mid = (left + right) * 0.5;
    left = clamp(mid - 0.12, 0.04, 0.72);
    right = clamp(left + 0.24, 0.28, 0.96);
  }
  if (bottom - top < 0.30) {
    const mid = (top + bottom) * 0.5;
    top = clamp(mid - 0.20, 0.04, 0.60);
    bottom = clamp(top + 0.40, 0.44, 0.96);
  }
  return {left, right, top, bottom};
}

function loadSavedFrames() {
  try {
    const raw = JSON.parse(localStorage.getItem(FRAME_STORAGE_KEY) || 'null');
    return {
      portrait: normalizeFrame(raw?.portrait, 'portrait'),
      landscape: normalizeFrame(raw?.landscape, 'landscape')
    };
  } catch {
    return {
      portrait: {...DEFAULT_FRAMES.portrait},
      landscape: {...DEFAULT_FRAMES.landscape}
    };
  }
}

function saveFrames(frames) {
  try {
    localStorage.setItem(FRAME_STORAGE_KEY, JSON.stringify(frames));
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

// Pure detector: verifies a person is inside the black doorframe, both hands grip the top bar,
// and the lowest detected foot landmark is lifted clearly above the floor line.
export function evaluateHangPose(player, frame, sensitivity = 'normal') {
  const preset = SENSITIVITY_PRESETS[sensitivity] || SENSITIVITY_PRESETS.normal;
  const fw = Math.max(0.15, frame.right - frame.left);
  const fh = Math.max(0.25, frame.bottom - frame.top);
  const barBandPx = preset.barBand * fh;
  const liftLineY = frame.bottom - preset.liftMargin * fh;
  const minX = frame.left - preset.xPad * fw;
  const maxX = frame.right + preset.xPad * fw;

  const empty = {
    hasPerson: false,
    inFrame: false,
    handsOnBar: false,
    feetOffGround: false,
    valid: false,
    leftGrip: null,
    rightGrip: null,
    leftOnBar: false,
    rightOnBar: false,
    lowestFootY: null,
    footPts: [],
    liftLineY,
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

  const inFrame = torsoX >= minX && torsoX <= maxX && torsoY >= frame.top - 0.08 * fh && torsoY <= frame.bottom + 0.08 * fh;

  const leftGrip = pickGripPoint(player.leftHand, player.leftWrist);
  const rightGrip = pickGripPoint(player.rightHand, player.rightWrist);
  const shoulders = [player.leftShoulder, player.rightShoulder].filter(pt => goodPt(pt, 0.32));
  const shoulderY = shoulders.length ? shoulders.reduce((s, p) => s + p.y, 0) / shoulders.length : null;

  const checkHand = grip => {
    if (!grip) return false;
    const xOk = grip.x >= minX && grip.x <= maxX;
    const yNearBar = Math.abs(grip.y - frame.top) <= barBandPx;
    const aboveShoulder = shoulderY == null || grip.y < shoulderY - 0.03 * fh;
    return xOk && yNearBar && aboveShoulder;
  };
  const leftOnBar = checkHand(leftGrip);
  const rightOnBar = checkHand(rightGrip);
  const handsOnBar = inFrame && leftOnBar && rightOnBar;

  const footCandidates = [
    player.leftAnkle, player.rightAnkle,
    player.leftHeel, player.rightHeel,
    player.leftToe, player.rightToe,
    player.leftFoot, player.rightFoot
  ].filter(pt => goodPt(pt, 0.30));

  let lowestFootY = null;
  let feetOffGround = false;
  if (footCandidates.length > 0) {
    lowestFootY = Math.max(...footCandidates.map(pt => pt.y));
    feetOffGround = lowestFootY < liftLineY;
  } else {
    // Fallback when legs are bent tightly behind knees (e.g., tucked hang)
    const knees = [player.leftKnee, player.rightKnee].filter(pt => goodPt(pt, 0.35));
    if (knees.length === 2) {
      const lowestKneeY = Math.max(knees[0].y, knees[1].y);
      if (lowestKneeY < frame.bottom - 0.25 * fh) {
        lowestFootY = lowestKneeY + 0.12 * fh;
        feetOffGround = lowestFootY < liftLineY;
      }
    }
  }

  return {
    hasPerson: true,
    inFrame,
    handsOnBar,
    feetOffGround,
    valid: inFrame && handsOnBar && feetOffGround,
    leftGrip,
    rightGrip,
    leftOnBar,
    rightOnBar,
    lowestFootY,
    footPts: footCandidates,
    liftLineY,
    barBandY: barBandPx
  };
}

let game = null;

function buildDemoPose(frame, hangProgress, elapsed) {
  const cx = (frame.left + frame.right) * 0.5;
  const fw = frame.right - frame.left;
  const fh = frame.bottom - frame.top;
  const sway = Math.sin(elapsed * 2.1) * fw * 0.015 * hangProgress;
  const lift = hangProgress * fh * 0.085; // clearly rises above floor when hanging
  const footY = frame.bottom - 0.006 * fh - lift;
  const kneeY = footY - fh * (0.21 + 0.01 * hangProgress);
  const hipY = kneeY - fh * 0.21;
  const shoulderY = hipY - fh * 0.23;
  const noseY = shoulderY - fh * 0.07;

  const handRaiseY = shoulderY + fh * 0.20 + (frame.top - (shoulderY + fh * 0.20)) * hangProgress;
  const handSpan = fw * (0.23 + 0.03 * hangProgress);
  const shoulderSpan = fw * 0.16;
  const hipSpan = fw * 0.11;
  const footSpan = fw * 0.09;

  const pt = (x, y) => ({x: clamp(x, 0.02, 0.98), y: clamp(y, 0.02, 0.98), score: 0.96});
  const leftHand = pt(cx - handSpan + sway * 0.3, handRaiseY);
  const rightHand = pt(cx + handSpan + sway * 0.3, handRaiseY);
  const leftWrist = pt(leftHand.x, handRaiseY + fh * 0.018);
  const rightWrist = pt(rightHand.x, handRaiseY + fh * 0.018);
  const leftAnkle = pt(cx - footSpan + sway, footY - fh * 0.016);
  const rightAnkle = pt(cx + footSpan + sway, footY - fh * 0.016);
  const leftHeel = pt(cx - footSpan + sway, footY);
  const rightHeel = pt(cx + footSpan + sway, footY);
  const leftToe = pt(cx - footSpan * 1.15 + sway, footY);
  const rightToe = pt(cx + footSpan * 1.15 + sway, footY);

  return {
    id: 0,
    calibrated: true,
    center: pt(cx + sway * 0.6, (shoulderY + hipY) * 0.5),
    nose: pt(cx + sway * 0.4, noseY),
    leftShoulder: pt(cx - shoulderSpan + sway * 0.5, shoulderY),
    rightShoulder: pt(cx + shoulderSpan + sway * 0.5, shoulderY),
    leftElbow: pt((cx - shoulderSpan + leftHand.x) * 0.5, (shoulderY + handRaiseY) * 0.5),
    rightElbow: pt((cx + shoulderSpan + rightHand.x) * 0.5, (shoulderY + handRaiseY) * 0.5),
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

function syncOrientation(g, w, h) {
  if (!w || !h) return;
  const next = h > w ? 'portrait' : 'landscape';
  if (next !== g.orientation) g.orientation = next;
}

function getRoi() {
  if (!game) return null;
  const f = activeFrame(game);
  const padX = 0.08;
  const padY = 0.09;
  const x = clamp(f.left - padX, 0, 0.88);
  const y = clamp(f.top - padY, 0, 0.88);
  const x2 = clamp(f.right + padX, x + 0.12, 1);
  const y2 = clamp(f.bottom + padY, y + 0.12, 1);
  return {x, y, w: x2 - x, h: y2 - y};
}

function start(options = {}) {
  const frames = loadSavedFrames();
  const initialOrientation = (typeof window !== 'undefined' && window.innerHeight > window.innerWidth) ? 'portrait' : 'landscape';
  game = {
    mode: options.mode || 'camera',
    sensitivity: SENSITIVITY_PRESETS[options.hangSensitivity] ? options.hangSensitivity : 'normal',
    frames,
    orientation: initialOrientation,
    editFrame: false,
    dragHandle: null,
    elapsed: 0,
    paused: false,
    state: 'ready', // 'ready' | 'hanging' | 'paused'
    laps: [],       // [{lap: 1, ms: 18420}, ...]
    completedTotalMs: 0,
    currentLapMs: 0,
    startHoldMs: 0,
    stopHoldMs: 0,
    lastTenSecMark: 0,
    lastEval: evaluateHangPose(null, frames[initialOrientation], options.hangSensitivity || 'normal'),
    lastPlayer: null,
    flashAt: -9,
    flashText: '',
    flashColor: '#34f5a5',
    // Demo mode state
    demoHanging: false,
    demoProgress: 0,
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
  const rawMs = deductStopHold ? Math.max(0, g.currentLapMs - g.stopHoldMs) : g.currentLapMs;
  const roundedMs = Math.round(rawMs / 10) * 10;
  g.currentLapMs = 0;
  g.stopHoldMs = 0;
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
  let candidate = null;
  if (frame.cameraVisible) {
    const players = frame.players || [];
    if (players.length > 0) {
      // Pick the player closest to the center of the black doorframe
      const doorCx = (door.left + door.right) * 0.5;
      candidate = [...players].sort((a, b) =>
        Math.abs((a.center?.x ?? 0.5) - doorCx) - Math.abs((b.center?.x ?? 0.5) - doorCx)
      )[0];
    }
  } else {
    // Demo mode smooth jump-up / drop-down interpolation
    const target = g.demoHanging ? 1 : 0;
    const rate = dt * 6.5;
    if (g.demoProgress < target) g.demoProgress = Math.min(target, g.demoProgress + rate);
    else if (g.demoProgress > target) g.demoProgress = Math.max(target, g.demoProgress - rate);
    candidate = buildDemoPose(door, g.demoProgress, g.elapsed);
  }

  g.lastPlayer = candidate;
  const ev = evaluateHangPose(candidate, door, g.sensitivity);
  g.lastEval = ev;

  // Pause sensor transitions while actively dragging the doorframe handles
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
    } else {
      g.stopHoldMs += dtMs;
      if (g.stopHoldMs >= STOP_DEBOUNCE_MS) {
        commitActiveLap(g, true);
        g.state = g.laps.length > 0 ? 'paused' : 'ready';
        g.onUiChange?.();
      }
    }
  } else {
    if (ev.valid) {
      g.startHoldMs += dtMs;
      if (g.startHoldMs >= START_DEBOUNCE_MS) {
        g.state = 'hanging';
        g.currentLapMs = g.startHoldMs;
        g.startHoldMs = 0;
        g.stopHoldMs = 0;
        g.lastTenSecMark = 0;
        g.flashAt = g.elapsed;
        g.flashText = `第 ${g.laps.length + 1} 圈开始计时！`;
        g.flashColor = '#34f5a5';
        g.onSfx?.('clear', 0);
        g.onUiChange?.();
      }
    } else {
      g.startHoldMs = Math.max(0, g.startHoldMs - dtMs * 1.5);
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
  if (!game.editFrame) saveFrames(game.frames);
  game.onUiChange?.();
  return game.editFrame;
}

function resetFrame() {
  if (!game) return;
  game.frames[game.orientation] = {...DEFAULT_FRAMES[game.orientation]};
  saveFrames(game.frames);
  game.flashAt = game.elapsed;
  game.flashText = '门框位置已恢复默认';
  game.flashColor = '#74d7ff';
  game.onUiChange?.();
}

function action(_playerId, name) {
  if (!game) return;
  if (name === 'toggleHang') {
    game.demoHanging = !game.demoHanging;
    game.onUiChange?.();
  } else if (name === 'hangOn') {
    game.demoHanging = true;
    game.onUiChange?.();
  } else if (name === 'hangOff') {
    game.demoHanging = false;
    game.onUiChange?.();
  } else if (name === 'editFrame') {
    toggleEditFrame();
  } else if (name === 'resetFrame') {
    resetFrame();
  } else if (name === 'finish') {
    finishSession();
  }
}

function pickDragHandle(nx, ny, f) {
  const tol = 0.068;
  const nearL = Math.abs(nx - f.left) <= tol;
  const nearR = Math.abs(nx - f.right) <= tol;
  const nearT = Math.abs(ny - f.top) <= tol;
  const nearB = Math.abs(ny - f.bottom) <= tol;
  const inX = nx >= f.left - tol && nx <= f.right + tol;
  const inY = ny >= f.top - tol && ny <= f.bottom + tol;

  if (nearL && nearT) return 'tl';
  if (nearR && nearT) return 'tr';
  if (nearL && nearB) return 'bl';
  if (nearR && nearB) return 'br';
  if (nearT && inX) return 'top';
  if (nearB && inX) return 'bottom';
  if (nearL && inY) return 'left';
  if (nearR && inY) return 'right';
  if (nx > f.left + tol && nx < f.right - tol && ny > f.top + tol && ny < f.bottom - tol) return 'move';
  return null;
}

function pointer(nx, ny, _playerId = 0, down = false, up = false) {
  const g = game;
  if (!g) return;
  const f = activeFrame(g);

  if (up) {
    if (g.dragHandle) {
      g.dragHandle = null;
      saveFrames(g.frames);
    }
    return;
  }

  if (g.editFrame) {
    if (down) {
      const handle = pickDragHandle(nx, ny, f);
      if (handle) {
        g.dragHandle = {
          type: handle,
          startX: nx,
          startY: ny,
          orig: {...f}
        };
      }
      return;
    }
    if (!g.dragHandle) return;
    const h = g.dragHandle;
    const o = h.orig;
    const minW = 0.20, minH = 0.34;
    if (h.type === 'move') {
      const dx = clamp(nx - h.startX, 0.04 - o.left, 0.96 - o.right);
      const dy = clamp(ny - h.startY, 0.04 - o.top, 0.96 - o.bottom);
      f.left = o.left + dx;
      f.right = o.right + dx;
      f.top = o.top + dy;
      f.bottom = o.bottom + dy;
    } else {
      if (h.type === 'left' || h.type === 'tl' || h.type === 'bl') f.left = clamp(nx, 0.04, f.right - minW);
      if (h.type === 'right' || h.type === 'tr' || h.type === 'br') f.right = clamp(nx, f.left + minW, 0.96);
      if (h.type === 'top' || h.type === 'tl' || h.type === 'tr') f.top = clamp(ny, 0.04, f.bottom - minH);
      if (h.type === 'bottom' || h.type === 'bl' || h.type === 'br') f.bottom = clamp(ny, f.top + minH, 0.96);
    }
    return;
  }

  // In Demo mode (not editing frame), tapping inside the black doorframe toggles hanging
  if (down && g.mode === 'demo') {
    if (nx >= f.left - 0.06 && nx <= f.right + 0.06 && ny >= f.top - 0.06 && ny <= f.bottom + 0.06) {
      g.demoHanging = !g.demoHanging;
      g.onUiChange?.();
    }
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

function drawDemoGym(ctx, w, h, f, player) {
  const left = f.left * w, right = f.right * w;
  const top = f.top * h, bottom = f.bottom * h;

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
  ctx.lineTo(w * 0.68, bottom);
  ctx.lineTo(w * 0.59, bottom);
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

  // Wood gym floor
  const floorGrad = ctx.createLinearGradient(0, bottom, 0, h);
  floorGrad.addColorStop(0, '#8d6542');
  floorGrad.addColorStop(1, '#4c321d');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, bottom, w, h - bottom);

  // Black steel pull-up doorframe matching the user's reference photos
  const postW = clamp((right - left) * 0.085, 12, 26);
  const barH = clamp((bottom - top) * 0.024, 7, 14);
  ctx.fillStyle = '#15181e';
  ctx.strokeStyle = '#3a4150';
  ctx.lineWidth = 1.5;
  ctx.fillRect(left - postW * 0.5, top - barH * 0.6, postW, bottom - top + barH);
  ctx.strokeRect(left - postW * 0.5, top - barH * 0.6, postW, bottom - top + barH);
  ctx.fillRect(right - postW * 0.5, top - barH * 0.6, postW, bottom - top + barH);
  ctx.strokeRect(right - postW * 0.5, top - barH * 0.6, postW, bottom - top + barH);
  ctx.fillStyle = '#20252e';
  ctx.fillRect(left - postW * 0.5, top - barH * 0.5, right - left + postW, barH);
  ctx.strokeRect(left - postW * 0.5, top - barH * 0.5, right - left + postW, barH);

  // Wooden gymnastic rings hanging near each post
  const ringR = clamp((right - left) * 0.065, 10, 22);
  for (const rx of [left + postW * 0.9 + ringR, right - postW * 0.9 - ringR]) {
    ctx.strokeStyle = '#14171d';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(rx, top + barH * 0.4);
    ctx.lineTo(rx, top + barH + ringR * 0.9);
    ctx.stroke();
    ctx.strokeStyle = '#d3a871';
    ctx.lineWidth = Math.max(3, ringR * 0.30);
    ctx.beginPath();
    ctx.arc(rx, top + barH + ringR * 1.65, ringR, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Stylized climber character inside the black doorframe
  if (!player) return;
  const px = pt => pt.x * w;
  const py = pt => pt.y * h;
  const limbW = clamp((right - left) * 0.045, 7, 14);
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
  const headR = clamp((right - left) * 0.062, 11, 22);
  ctx.fillStyle = '#1a1e28';
  ctx.beginPath();
  ctx.arc(px(player.nose), py(player.nose), headR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawDoorframeOverlay(ctx, w, h, g) {
  const f = activeFrame(g);
  const ev = g.lastEval;
  const left = f.left * w, right = f.right * w;
  const top = f.top * h, bottom = f.bottom * h;
  const fw = right - left, fh = bottom - top;
  const hanging = g.state === 'hanging';
  const accent = g.editFrame ? '#53b1ff' : hanging ? '#34f5a5' : (ev.handsOnBar || ev.feetOffGround ? '#ffd166' : 'rgba(255,255,255,0.72)');

  // Subtle dark scrim outside the black doorframe to emphasize detection zone
  ctx.fillStyle = g.editFrame ? 'rgba(4, 10, 22, 0.56)' : 'rgba(4, 8, 16, 0.34)';
  ctx.fillRect(0, 0, w, top);
  ctx.fillRect(0, bottom, w, h - bottom);
  ctx.fillRect(0, top, left, fh);
  ctx.fillRect(right, top, w - right, fh);

  // Top bar grip tolerance band
  const bandH = ev.barBandY * h;
  ctx.fillStyle = ev.handsOnBar ? 'rgba(52, 245, 165, 0.22)' : 'rgba(255, 209, 102, 0.14)';
  ctx.fillRect(left, Math.max(0, top - bandH * 0.55), fw, bandH * 1.1);

  // Floor lift threshold dashed line (feet must clear above this line)
  const liftY = ev.liftLineY * h;
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = ev.feetOffGround ? 'rgba(52, 245, 165, 0.90)' : 'rgba(255, 209, 102, 0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left + 4, liftY);
  ctx.lineTo(right - 4, liftY);
  ctx.stroke();
  ctx.restore();

  // Main black-door boundary rails
  ctx.strokeStyle = accent;
  ctx.lineWidth = hanging ? 3.5 : 2.2;
  ctx.strokeRect(left, top, fw, fh);

  // Highlighted top bar line & bottom ground line
  ctx.strokeStyle = ev.handsOnBar ? '#34f5a5' : '#ffd166';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(right, top);
  ctx.stroke();

  ctx.strokeStyle = ev.feetOffGround ? '#34f5a5' : '#6be0ff';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.stroke();

  // Crisp corner L-brackets
  const corner = clamp(Math.min(fw, fh) * 0.10, 14, 28);
  ctx.strokeStyle = hanging ? '#34f5a5' : '#ffffff';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(left, top + corner); ctx.lineTo(left, top); ctx.lineTo(left + corner, top);
  ctx.moveTo(right - corner, top); ctx.lineTo(right, top); ctx.lineTo(right, top + corner);
  ctx.moveTo(left, bottom - corner); ctx.lineTo(left, bottom); ctx.lineTo(left + corner, bottom);
  ctx.moveTo(right - corner, bottom); ctx.lineTo(right, bottom); ctx.lineTo(right, bottom - corner);
  ctx.stroke();

  // Live tracked grip & foot clearance overlays
  if (ev.leftGrip) {
    const gx = ev.leftGrip.x * w, gy = ev.leftGrip.y * h;
    ctx.fillStyle = ev.leftOnBar ? 'rgba(52, 245, 165, 0.34)' : 'rgba(255, 110, 110, 0.28)';
    ctx.beginPath(); ctx.arc(gx, gy, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = ev.leftOnBar ? '#34f5a5' : '#ff6b6b';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(gx, gy, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  if (ev.rightGrip) {
    const gx = ev.rightGrip.x * w, gy = ev.rightGrip.y * h;
    ctx.fillStyle = ev.rightOnBar ? 'rgba(52, 245, 165, 0.34)' : 'rgba(255, 110, 110, 0.28)';
    ctx.beginPath(); ctx.arc(gx, gy, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = ev.rightOnBar ? '#34f5a5' : '#ff6b6b';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(gx, gy, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  if (ev.lowestFootY != null) {
    const fy = ev.lowestFootY * h;
    const midX = (left + right) * 0.5;
    ctx.strokeStyle = ev.feetOffGround ? '#34f5a5' : '#ff7b7b';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(left + fw * 0.24, fy);
    ctx.lineTo(right - fw * 0.24, fy);
    ctx.stroke();
    if (ev.feetOffGround && bottom - fy > 8) {
      // Upward clearance arrow between ground line and feet
      ctx.beginPath();
      ctx.moveTo(midX, bottom - 3);
      ctx.lineTo(midX, fy + 4);
      ctx.moveTo(midX - 6, fy + 10);
      ctx.lineTo(midX, fy + 3);
      ctx.lineTo(midX + 6, fy + 10);
      ctx.stroke();
    }
  }

  // Edit mode drag handles & clear instructions
  if (g.editFrame) {
    const handles = [
      {x: (left + right) * 0.5, y: top, col: '#ffd166', tag: '▲ 上横杠（双手抓握线）', dy: -20},
      {x: (left + right) * 0.5, y: bottom, col: '#34f5a5', tag: '▼ 地面线（脚离地基线）', dy: 20},
      {x: left, y: (top + bottom) * 0.5, col: '#53b1ff', tag: '左柱', dy: 0},
      {x: right, y: (top + bottom) * 0.5, col: '#53b1ff', tag: '右柱', dy: 0}
    ];
    for (const hd of handles) {
      ctx.fillStyle = hd.col;
      ctx.strokeStyle = '#08101c';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(hd.x, hd.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (hd.dy !== 0) {
        const tw = clamp(w * 0.44, 150, 210);
        fillPanel(ctx, hd.x - tw * 0.5, hd.y + hd.dy - 12, tw, 24, 12, 'rgba(8, 14, 26, 0.90)', hd.col, 1.4);
        drawText(ctx, hd.tag, hd.x, hd.y + hd.dy, 12, '#ffffff', 'center', 750, false, tw - 12);
      }
    }
    const hintW = Math.min(w - 24, 340);
    fillPanel(ctx, (w - hintW) * 0.5, (top + bottom) * 0.5 - 20, hintW, 40, 12, 'rgba(8, 16, 30, 0.92)', '#53b1ff', 1.8);
    drawText(ctx, '拖动四边贴合黑色门框 · 完成后点「锁定门框」', w * 0.5, (top + bottom) * 0.5, 13, '#e6f4ff', 'center', 750, false, hintW - 18);
  }
}

function drawStopwatchHud(ctx, w, h, g) {
  const portrait = h > w;
  const pad = clamp(Math.min(w, h) * 0.022, 8, 16);
  const liveTotalMs = g.completedTotalMs + (g.state === 'hanging' ? g.currentLapMs : 0);
  const liveLapMs = g.state === 'hanging' ? g.currentLapMs : 0;
  const ev = g.lastEval;

  // 1) Main Stopwatch Card (top-left in landscape, compact top bar in portrait)
  const cardW = portrait ? Math.min(w - pad * 2, 360) : clamp(w * 0.275, 224, 296);
  const cardH = portrait ? 104 : 148;
  const cardX = portrait ? (w - cardW) * 0.5 : pad;
  const cardY = pad;
  const borderCol = g.state === 'hanging' ? '#34f5a5' : g.state === 'paused' ? '#ffd166' : 'rgba(130, 185, 255, 0.55)';
  fillPanel(ctx, cardX, cardY, cardW, cardH, 16, 'rgba(8, 13, 24, 0.86)', borderCol, 2);

  // Status dot & label
  const statusDotCol = g.state === 'hanging' ? '#34f5a5' : g.state === 'paused' ? '#ffd166' : '#8aa2c0';
  const statusText = g.editFrame
    ? '门框校准中（已暂停侦测）'
    : g.state === 'hanging'
      ? `计时中 · 第 ${g.laps.length + 1} 圈`
      : g.state === 'paused'
        ? `已暂停 · 共 ${g.laps.length} 圈（上杠继续）`
        : '待机 · 抓上杠并脚离地开始';
  ctx.fillStyle = statusDotCol;
  ctx.beginPath();
  ctx.arc(cardX + 16, cardY + 18, 4.5, 0, Math.PI * 2);
  ctx.fill();
  drawText(ctx, statusText, cardX + 27, cardY + 18, portrait ? 11.5 : 12.5, statusDotCol, 'left', 750, false, cardW - 38);

  // Big cumulative stopwatch digits
  const timeColor = g.state === 'hanging' ? '#7dffca' : '#ffffff';
  const timeSize = portrait ? clamp(cardW * 0.115, 28, 36) : clamp(cardW * 0.165, 34, 44);
  drawText(ctx, formatHangClock(liveTotalMs), cardX + cardW * 0.5, cardY + (portrait ? 50 : 62), timeSize, timeColor, 'center', 800, true);

  // Current lap (0-based!) & 3 live condition pills
  if (portrait) {
    drawText(ctx, `本圈 ${formatHangClock(liveLapMs)}`, cardX + 14, cardY + 84, 12.5, '#aee0ff', 'left', 750, true);
    const pills = [
      {ok: ev.inFrame, txt: '框内'},
      {ok: ev.handsOnBar, txt: '抓杠'},
      {ok: ev.feetOffGround, txt: '离地'}
    ];
    let px = cardX + cardW - 12;
    for (let i = pills.length - 1; i >= 0; i--) {
      const p = pills[i];
      const pw = 46;
      px -= pw;
      fillPanel(ctx, px, cardY + 73, pw, 22, 11, p.ok ? 'rgba(52, 245, 165, 0.22)' : 'rgba(255,255,255,0.08)', p.ok ? '#34f5a5' : 'rgba(255,255,255,0.22)', 1);
      drawText(ctx, (p.ok ? '✓' : '·') + p.txt, px + pw * 0.5, cardY + 84, 10.5, p.ok ? '#8dffce' : '#9eb0c8', 'center', 700);
      px -= 5;
    }
  } else {
    fillPanel(ctx, cardX + 12, cardY + 90, cardW - 24, 24, 8, 'rgba(255,255,255,0.07)', 'rgba(255,255,255,0.12)', 1);
    drawText(ctx, `第 ${g.laps.length + (g.state === 'hanging' ? 1 : 0) || 1} 圈（从0计）`, cardX + 22, cardY + 102, 11.5, '#b6cee6', 'left', 700);
    drawText(ctx, formatHangClock(liveLapMs), cardX + cardW - 22, cardY + 102, 13.5, g.state === 'hanging' ? '#7dffca' : '#d5e4f5', 'right', 800, true);

    const pills = [
      {ok: ev.inFrame, txt: '门框内'},
      {ok: ev.handsOnBar, txt: '双手抓杠'},
      {ok: ev.feetOffGround, txt: '双脚离地'}
    ];
    const gap = 6;
    const pw = (cardW - 24 - gap * 2) / 3;
    pills.forEach((p, idx) => {
      const bx = cardX + 12 + idx * (pw + gap);
      fillPanel(ctx, bx, cardY + 120, pw, 20, 10, p.ok ? 'rgba(52, 245, 165, 0.22)' : 'rgba(255,255,255,0.07)', p.ok ? '#34f5a5' : 'rgba(255,255,255,0.20)', 1);
      drawText(ctx, (p.ok ? '✓ ' : '') + p.txt, bx + pw * 0.5, cardY + 130, 10.5, p.ok ? '#8dffce' : '#9eb0c8', 'center', 700);
    });
  }

  // 2) Live Lap List Panel (top-right in landscape, bottom-right compact chip in portrait)
  const maxShow = portrait ? 4 : 7;
  const rows = g.laps.slice(-maxShow);
  const lapPanelW = portrait ? Math.min(182, w * 0.46) : clamp(w * 0.25, 204, 272);
  const rowH = 22;
  const headerH = 28;
  const footerH = 26;
  const bodyRows = Math.max(1, rows.length + (g.state === 'hanging' ? 1 : 0));
  const lapPanelH = headerH + bodyRows * rowH + footerH + 8;
  const lapPanelX = w - lapPanelW - pad;
  const lapPanelY = portrait ? Math.max(cardY + cardH + 8, h - lapPanelH - pad) : pad;

  fillPanel(ctx, lapPanelX, lapPanelY, lapPanelW, lapPanelH, 14, 'rgba(8, 13, 24, 0.82)', 'rgba(255, 255, 255, 0.18)', 1.4);
  drawText(ctx, `分圈记录（每圈从0计）`, lapPanelX + 12, lapPanelY + 15, 11.5, '#b9d4f2', 'left', 750, false, lapPanelW - 24);

  let ry = lapPanelY + headerH + rowH * 0.5;
  if (rows.length === 0 && g.state !== 'hanging') {
    drawText(ctx, '暂无分圈 · 上杠自动记录', lapPanelX + lapPanelW * 0.5, ry, 11.5, 'rgba(255,255,255,0.52)', 'center', 600, false, lapPanelW - 18);
  } else {
    for (const item of rows) {
      drawText(ctx, `第 ${item.lap} 圈`, lapPanelX + 12, ry, 12, '#e2eefc', 'left', 700);
      drawText(ctx, formatHangClock(item.ms), lapPanelX + lapPanelW - 12, ry, 12.5, '#ffd166', 'right', 800, true);
      ry += rowH;
    }
    if (g.state === 'hanging') {
      drawText(ctx, `第 ${g.laps.length + 1} 圈 ●`, lapPanelX + 12, ry, 12, '#7dffca', 'left', 750);
      drawText(ctx, formatHangClock(liveLapMs), lapPanelX + lapPanelW - 12, ry, 12.5, '#7dffca', 'right', 800, true);
    }
  }
  const footY = lapPanelY + lapPanelH - footerH * 0.5 - 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(lapPanelX + 10, lapPanelY + lapPanelH - footerH - 2);
  ctx.lineTo(lapPanelX + lapPanelW - 10, lapPanelY + lapPanelH - footerH - 2);
  ctx.stroke();
  drawText(ctx, `总成绩（${g.laps.length} 圈）`, lapPanelX + 12, footY, 11.5, '#ffffff', 'left', 800);
  drawText(ctx, formatHangClock(liveTotalMs), lapPanelX + lapPanelW - 12, footY, 13, '#34f5a5', 'right', 800, true);

  // 3) Transient toast banner on lap start / lap complete
  const flashAge = g.elapsed - g.flashAt;
  if (flashAge >= 0 && flashAge < 1.8 && g.flashText) {
    const alpha = flashAge < 0.16 ? flashAge / 0.16 : clamp(1 - (flashAge - 1.1) / 0.7, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    const bw = Math.min(w - 32, 290);
    const bx = (w - bw) * 0.5;
    const by = portrait ? cardY + cardH + 14 : h - 54;
    fillPanel(ctx, bx, by, bw, 34, 17, 'rgba(8, 15, 28, 0.92)', g.flashColor, 1.8);
    drawText(ctx, g.flashText, w * 0.5, by + 17, 13.5, g.flashColor, 'center', 800, false, bw - 20);
    ctx.restore();
  }
}

function draw(ctx, {w, h, cameraVisible = false}) {
  const g = game;
  if (!g || !w || !h) return;
  syncOrientation(g, w, h);
  ctx.save();
  if (!cameraVisible) {
    drawDemoGym(ctx, w, h, activeFrame(g), g.lastPlayer);
  }
  drawDoorframeOverlay(ctx, w, h, g);
  drawStopwatchHud(ctx, w, h, g);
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
  finishSession,
  toggleEditFrame,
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
      laps: game.laps.map(l => ({...l})),
      completedTotalMs: game.completedTotalMs,
      currentLapMs: game.currentLapMs,
      totalMs: game.completedTotalMs + (game.state === 'hanging' ? game.currentLapMs : 0),
      frame: {...activeFrame(game)},
      lastEval: {...game.lastEval}
    };
  }
};
