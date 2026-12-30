// Gift Exchange Wheel (圣诞交换礼物轮盘)
// Pure client-side Christmas party gift exchange wheel with derangement-preserving
// chain & cycle state machine, deadlock swap protection, Canvas wheel animation,
// and WebAudio tick / win SFX (zero camera permissions required).
import {getSharedAudioContext, enablePlaybackAudioSession} from './sound.js?v=17';

const TAU = Math.PI * 2;
const MAX_GIFT_COUNT = 80;
const RANGE_LIMIT = 100;

function normalizeAngle(rad) {
  const m = rad % TAU;
  return m < 0 ? m + TAU : m;
}

export const GIFT_WHEEL_MODES = {
  IMMEDIATE: 'immediate',
  HOLD_UNTIL_LAST: 'hold_until_last'
};

function normalizeMode(raw) {
  return raw === GIFT_WHEEL_MODES.HOLD_UNTIL_LAST
    ? GIFT_WHEEL_MODES.HOLD_UNTIL_LAST
    : GIFT_WHEEL_MODES.IMMEDIATE;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cloneSnapshot(st) {
  return {
    mode: normalizeMode(st.mode),
    allNumbers: [...st.allNumbers],
    remainingPlayers: [...st.remainingPlayers],
    unclaimedGifts: [...st.unclaimedGifts],
    wheelPool: [...st.wheelPool],
    chainStart: st.chainStart,
    currentDrawer: st.currentDrawer,
    starterReturnedToWheel: st.starterReturnedToWheel,
    currentChain: [...st.currentChain],
    cycles: st.cycles.map(c => [...c]),
    pairs: st.pairs.map(p => ({...p})),
    phase: st.phase,
    lastEvent: st.lastEvent ? {...st.lastEvent} : null
  };
}

/**
 * Parse custom gift numbers from comma / space / newline / range (e.g. "1-10", "2, 6, 9, 10") input.
 * Automatically deduplicates while preserving first-seen order and enforces >= 2 unique numbers.
 */
export function parseGiftNumbers(raw) {
  const text = String(raw ?? '').trim();
  if (!text) {
    return {ok: false, error: '请输入至少 2 个礼物编号（支持逗号、空格、换行或 1-10 区间）', numbers: [], duplicatesRemoved: 0, invalidTokens: []};
  }
  const tokens = text
    .replace(/[，、；;]/g, ',')
    .split(/[\s,]+/)
    .map(t => t.trim())
    .filter(Boolean);

  const seen = new Set();
  const numbers = [];
  const invalidTokens = [];
  let duplicatesRemoved = 0;

  const pushNum = n => {
    if (seen.has(n)) {
      duplicatesRemoved++;
      return;
    }
    seen.add(n);
    numbers.push(n);
  };

  for (const tok of tokens) {
    const rangeMatch = tok.match(/^(-?\d+)\s*(?:-|~|～|\.\.|—|–)\s*(-?\d+)$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < 0) {
        invalidTokens.push(tok);
        continue;
      }
      const span = Math.abs(b - a) + 1;
      if (span > RANGE_LIMIT) {
        return {ok: false, error: `单次区间跨度不能超过 ${RANGE_LIMIT} 个编号（输入：${tok}）`, numbers: [], duplicatesRemoved, invalidTokens};
      }
      const step = a <= b ? 1 : -1;
      for (let v = a; step > 0 ? v <= b : v >= b; v += step) {
        pushNum(v);
      }
      continue;
    }
    if (/^\d+$/.test(tok)) {
      const n = Number(tok);
      if (Number.isSafeInteger(n)) {
        pushNum(n);
        continue;
      }
    }
    invalidTokens.push(tok);
  }

  if (invalidTokens.length > 0) {
    return {
      ok: false,
      error: `包含无效编号：${invalidTokens.slice(0, 4).join('、')}（仅支持非负整数或区间如 1-10）`,
      numbers,
      duplicatesRemoved,
      invalidTokens
    };
  }
  if (numbers.length < 2) {
    return {
      ok: false,
      error: '至少需要 2 个不同的礼物编号才能开始交换！',
      numbers,
      duplicatesRemoved,
      invalidTokens
    };
  }
  if (numbers.length > MAX_GIFT_COUNT) {
    return {
      ok: false,
      error: `单场最多支持 ${MAX_GIFT_COUNT} 个礼物编号（当前解析到 ${numbers.length} 个）`,
      numbers: numbers.slice(0, MAX_GIFT_COUNT),
      duplicatesRemoved,
      invalidTokens
    };
  }
  return {ok: true, error: '', numbers, duplicatesRemoved, invalidTokens: []};
}

/**
 * Trace directed pairs into closed cycle arrays (e.g. [[2, 6, 2], [9, 10, 9]]).
 */
export function buildCyclesFromPairs(pairs) {
  const nextMap = new Map();
  for (const p of pairs) nextMap.set(p.from, p.to);
  const visited = new Set();
  const cycles = [];
  for (const p of pairs) {
    if (visited.has(p.from)) continue;
    const chain = [];
    let cur = p.from;
    const localSeen = new Set();
    while (cur !== undefined && !localSeen.has(cur) && !visited.has(cur)) {
      localSeen.add(cur);
      visited.add(cur);
      chain.push(cur);
      cur = nextMap.get(cur);
    }
    if (cur !== undefined && chain.length > 0 && cur === chain[0]) {
      chain.push(cur);
      cycles.push(chain);
    }
  }
  return cycles;
}

/**
 * Verify derangement invariants: zero self-draws and (when finished) exact 1-to-1 bijection.
 */
export function verifyNoSelfDraws(state) {
  if (!state || !Array.isArray(state.pairs)) return false;
  for (const p of state.pairs) {
    if (p.from === p.to) return false;
  }
  if (state.phase === 'finished') {
    if (state.pairs.length !== state.allNumbers.length) return false;
    const fromSet = new Set(state.pairs.map(p => p.from));
    const toSet = new Set(state.pairs.map(p => p.to));
    if (fromSet.size !== state.allNumbers.length || toSet.size !== state.allNumbers.length) return false;
    for (const n of state.allNumbers) {
      if (!fromSet.has(n) || !toSet.has(n)) return false;
    }
  }
  return true;
}

/**
 * Create initial Gift Exchange Wheel state from validated gift numbers (>= 2 unique).
 * @param {number[]} numbers
 * @param {{mode?: string}|string} [options] - 'immediate' (classic) or 'hold_until_last' (starter returns only when 1 other gift remains)
 */
export function createGiftWheelState(numbers, options = {}) {
  const unique = [];
  const seen = new Set();
  for (const raw of numbers || []) {
    const n = Number(raw);
    if (Number.isSafeInteger(n) && !seen.has(n)) {
      seen.add(n);
      unique.push(n);
    }
  }
  if (unique.length < 2) {
    throw new Error('Gift Wheel requires at least 2 unique numbers');
  }
  const rawMode = typeof options === 'string' ? options : options?.mode;
  return {
    mode: normalizeMode(rawMode),
    allNumbers: [...unique],
    remainingPlayers: [...unique],
    unclaimedGifts: [...unique],
    wheelPool: [...unique],
    chainStart: null,
    currentDrawer: null,
    starterReturnedToWheel: false,
    currentChain: [],
    cycles: [],
    pairs: [],
    phase: 'pick_starter', // 'pick_starter' | 'ready_spin' | 'deadlock' | 'finished'
    lastEvent: null,
    history: []
  };
}

/**
 * Step 2 / Step 4: Select the starting player for a new chain.
 * Temporarily removes the starter from wheelPool so they cannot draw their own gift.
 */
export function selectStarter(state, starterNumber) {
  if (!state || state.phase !== 'pick_starter') {
    throw new Error('Cannot select starter in current phase: ' + state?.phase);
  }
  if (state.remainingPlayers.length < 2) {
    throw new Error('Need at least 2 remaining players to start a new chain');
  }
  if (!state.remainingPlayers.includes(starterNumber)) {
    throw new Error(`Starter ${starterNumber} is not in remaining players`);
  }
  const prev = cloneSnapshot(state);
  const next = cloneSnapshot(state);
  next.chainStart = starterNumber;
  next.currentDrawer = starterNumber;
  next.starterReturnedToWheel = false;
  next.currentChain = [starterNumber];
  // Key rule: temporarily hold starter off the wheel to prevent self-draw
  next.wheelPool = next.unclaimedGifts.filter(n => n !== starterNumber);
  next.phase = 'ready_spin';
  next.lastEvent = {type: 'starter_selected', starter: starterNumber};
  next.history = [...state.history, prev];
  return next;
}

/**
 * Step 3: Commit a wheel spin result (`currentDrawer -> targetNumber`).
 * - Removes `targetNumber` from unclaimed gifts (and wheel).
 * - If `targetNumber !== chainStart`:
 *   - In `immediate` mode: puts `chainStart` back onto the wheel immediately (`wheelPool = unclaimedGifts`).
 *   - In `hold_until_last` mode: keeps `chainStart` held off until only 1 other unclaimed gift remains,
 *     then adds `chainStart` back so the last 2 gifts spin together!
 * - If `targetNumber === chainStart`, closes the cycle and checks remaining players
 *   (0 -> finished, 1 -> deadlock protection, >=2 -> pick_starter).
 */
export function drawFromWheel(state, targetNumber) {
  if (!state || state.phase !== 'ready_spin') {
    throw new Error('Cannot draw in current phase: ' + state?.phase);
  }
  const drawer = state.currentDrawer;
  if (drawer === null || !state.wheelPool.includes(targetNumber)) {
    throw new Error(`Target ${targetNumber} is not available on the wheel`);
  }
  if (targetNumber === drawer) {
    throw new Error(`Self-draw prevented: ${drawer} cannot draw ${targetNumber}`);
  }
  const prev = cloneSnapshot(state);
  const next = cloneSnapshot(state);

  next.pairs.push({from: drawer, to: targetNumber});
  next.remainingPlayers = next.remainingPlayers.filter(n => n !== drawer);
  next.unclaimedGifts = next.unclaimedGifts.filter(n => n !== targetNumber);
  next.currentChain.push(targetNumber);

  if (targetNumber === next.chainStart) {
    const closedChain = [...next.currentChain];
    next.cycles.push(closedChain);
    next.currentChain = [];
    next.chainStart = null;
    next.starterReturnedToWheel = false;

    if (next.remainingPlayers.length === 0) {
      next.currentDrawer = null;
      next.wheelPool = [];
      next.phase = 'finished';
      next.lastEvent = {type: 'finished', from: drawer, to: targetNumber, closedChain};
    } else if (next.remainingPlayers.length === 1) {
      next.currentDrawer = next.remainingPlayers[0];
      next.wheelPool = [];
      next.phase = 'deadlock';
      next.lastEvent = {type: 'deadlock', from: drawer, to: targetNumber, closedChain, lone: next.remainingPlayers[0]};
    } else {
      next.currentDrawer = null;
      next.wheelPool = [...next.unclaimedGifts];
      next.phase = 'pick_starter';
      next.lastEvent = {type: 'cycle_closed', from: drawer, to: targetNumber, closedChain};
    }
  } else {
    next.currentDrawer = targetNumber;
    const otherUnclaimed = next.unclaimedGifts.filter(n => n !== next.chainStart);
    const shouldReturnStarter = next.mode !== GIFT_WHEEL_MODES.HOLD_UNTIL_LAST || otherUnclaimed.length <= 1;

    if (shouldReturnStarter) {
      const justReturnedStarter = !next.starterReturnedToWheel;
      // chainStart joins back into wheelPool (with the last remaining number in hold_until_last mode)
      next.wheelPool = [...next.unclaimedGifts];
      next.starterReturnedToWheel = true;
      next.phase = 'ready_spin';
      next.lastEvent = {
        type: 'drawn',
        from: drawer,
        to: targetNumber,
        returnedStarter: justReturnedStarter ? next.chainStart : null,
        finalTwoTogether: Boolean(
          justReturnedStarter &&
          next.mode === GIFT_WHEEL_MODES.HOLD_UNTIL_LAST &&
          next.wheelPool.length === 2
        )
      };
    } else {
      // hold_until_last: keep chainStart held off until only 1 other gift remains
      next.wheelPool = otherUnclaimed;
      next.starterReturnedToWheel = false;
      next.phase = 'ready_spin';
      next.lastEvent = {
        type: 'drawn',
        from: drawer,
        to: targetNumber,
        returnedStarter: null,
        heldStarter: next.chainStart,
        remainingOthers: otherUnclaimed.length
      };
    }
  }

  next.history = [...state.history, prev];
  return next;
}

/**
 * Step 4 Deadlock Protection:
 * When only 1 player `L` remains undrawn after prior cycles closed, splice `L` into an
 * existing completed pair `A -> B`, replacing it with `A -> L` and `L -> B`.
 * Mathematically guarantees zero self-draws and a valid complete permutation.
 */
export function resolveDeadlock(state, pairIndex = null) {
  if (!state || state.phase !== 'deadlock' || state.remainingPlayers.length !== 1 || state.pairs.length < 1) {
    throw new Error('Deadlock resolution is only valid when exactly 1 player remains undrawn');
  }
  const prev = cloneSnapshot(state);
  const next = cloneSnapshot(state);
  const lone = next.remainingPlayers[0];
  const idx = (Number.isInteger(pairIndex) && pairIndex >= 0 && pairIndex < next.pairs.length)
    ? pairIndex
    : Math.floor(Math.random() * next.pairs.length);

  const chosen = next.pairs[idx];
  const splicedA = {from: chosen.from, to: lone, swapped: true, originalTo: chosen.to};
  const splicedB = {from: lone, to: chosen.to, swapped: true};
  next.pairs.splice(idx, 1, splicedA, splicedB);

  next.remainingPlayers = [];
  next.unclaimedGifts = [];
  next.wheelPool = [];
  next.currentDrawer = null;
  next.chainStart = null;
  next.currentChain = [];
  next.starterReturnedToWheel = false;
  next.cycles = buildCyclesFromPairs(next.pairs);
  next.phase = 'finished';
  next.lastEvent = {
    type: 'deadlock_resolved',
    lone,
    oldFrom: chosen.from,
    oldTo: chosen.to
  };
  next.history = [...state.history, prev];
  return next;
}

/**
 * Undo one step back using the saved snapshot stack.
 */
export function undoGiftWheelStep(state) {
  if (!state || !Array.isArray(state.history) || state.history.length === 0) return state;
  const prev = state.history[state.history.length - 1];
  return {
    ...cloneSnapshot(prev),
    history: state.history.slice(0, -1)
  };
}

/**
 * Format completed (or in-progress) pairings and cycles into shareable plain text.
 */
export function formatGiftWheelResults(state) {
  if (!state) return '';
  const modeLabel = state.mode === GIFT_WHEEL_MODES.HOLD_UNTIL_LAST
    ? '首号压轴模式（最后剩 1 号时双号一起抽）'
    : '经典即时回填模式';
  const lines = [
    '🎄 圣诞交换礼物轮盘结果',
    `抽签模式：${modeLabel}`,
    `参与编号（共 ${state.allNumbers.length} 人）：${state.allNumbers.join(', ')}`,
    '',
    '【配对明细】'
  ];
  for (const p of state.pairs) {
    const tag = p.swapped ? '（随机交换插入）' : '';
    lines.push(`${p.from} 号 → ${p.to} 号${tag}`);
  }
  if (state.cycles.length > 0) {
    lines.push('', '【完整闭环链条】');
    state.cycles.forEach((chain, i) => {
      lines.push(`链条 #${i + 1}：${chain.join(' → ')}`);
    });
  }
  if (state.phase === 'finished') {
    lines.push('', verifyNoSelfDraws(state) ? '✅ 已校验：全员配对完成，0 人自抽！' : '⚠️ 请检查配对结果');
  }
  return lines.join('\n');
}

// Lightweight WebAudio sound effects for wheel tick, win fanfare, cycle chime, and swap
function createWheelSfx() {
  let enabled = true;
  const getCtx = () => {
    if (!enabled) return null;
    try {
      enablePlaybackAudioSession();
      const ctx = getSharedAudioContext();
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    } catch {
      return null;
    }
  };
  const tone = (freq, startOffset, duration, type = 'triangle', peak = 0.14) => {
    const ctx = getCtx();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  };
  return {
    get enabled() { return enabled; },
    setEnabled(v) { enabled = !!v; },
    tick(speedRatio = 0.5) {
      const freq = 660 + Math.min(1, Math.max(0, speedRatio)) * 340;
      tone(freq, 0, 0.042, 'triangle', 0.11);
    },
    win() {
      tone(523.25, 0.00, 0.14, 'triangle', 0.16);
      tone(659.25, 0.09, 0.16, 'triangle', 0.16);
      tone(783.99, 0.18, 0.24, 'triangle', 0.18);
      tone(1046.5, 0.28, 0.36, 'sine', 0.16);
    },
    cycleClosed() {
      tone(587.33, 0.00, 0.14, 'sine', 0.15);
      tone(783.99, 0.10, 0.16, 'sine', 0.16);
      tone(987.77, 0.20, 0.20, 'sine', 0.16);
      tone(1174.66, 0.32, 0.42, 'triangle', 0.18);
    },
    swap() {
      tone(440, 0.00, 0.12, 'sine', 0.14);
      tone(554.37, 0.10, 0.14, 'sine', 0.15);
      tone(659.25, 0.20, 0.16, 'sine', 0.16);
      tone(880, 0.32, 0.38, 'triangle', 0.17);
    }
  };
}

// Segment palette: alternating warm Christmas crimson, pine green, burgundy, emerald, deep gold
const SLICE_PALETTE = [
  ['#c72638', '#8e1322'],
  ['#1f6c47', '#11422a'],
  ['#a71b2d', '#730f1c'],
  ['#2b7d53', '#164d32'],
  ['#b97c1a', '#7c4c0b'],
  ['#19593b', '#0d3623']
];

function drawGiftWheelCanvas(canvas, {items, angle, pointerKick = 0, bulbPhase = 0, highlightValue = null, canSpin = false}) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const cssSize = Math.max(240, Math.round(rect.width || 420));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pxSize = Math.round(cssSize * dpr);
  if (canvas.width !== pxSize || canvas.height !== pxSize) {
    canvas.width = pxSize;
    canvas.height = pxSize;
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssSize, cssSize);

  const cx = cssSize / 2;
  const cy = cssSize / 2 + 6;
  const outerR = cssSize * 0.445;
  const wheelR = outerR - 15;

  // Soft golden ambient halo via radial gradient
  const halo = ctx.createRadialGradient(cx, cy, wheelR * 0.72, cx, cy, outerR + 18);
  halo.addColorStop(0, 'rgba(244, 199, 98, 0.24)');
  halo.addColorStop(0.65, 'rgba(182, 28, 45, 0.14)');
  halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR + 18, 0, TAU);
  ctx.fill();

  // Metallic gold outer bezel
  const bezelGrad = ctx.createLinearGradient(cx - outerR, cy - outerR, cx + outerR, cy + outerR);
  bezelGrad.addColorStop(0, '#fff0b2');
  bezelGrad.addColorStop(0.35, '#e6ae3e');
  bezelGrad.addColorStop(0.7, '#9f6310');
  bezelGrad.addColorStop(1, '#f4c762');
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, TAU);
  ctx.fillStyle = bezelGrad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, wheelR + 4, 0, TAU);
  ctx.fillStyle = '#141714';
  ctx.fill();

  // Twinkling bezel fairy bulbs
  const bulbCount = 24;
  for (let i = 0; i < bulbCount; i++) {
    const a = (i / bulbCount) * TAU;
    const bx = cx + Math.cos(a) * (outerR - 7.5);
    const by = cy + Math.sin(a) * (outerR - 7.5);
    const lit = ((i + bulbPhase) % 2) === 0;
    ctx.beginPath();
    ctx.arc(bx, by, lit ? 4.1 : 3.0, 0, TAU);
    ctx.fillStyle = lit ? '#fff8d4' : '#7a5216';
    ctx.fill();
  }

  // Draw slices
  const list = items && items.length > 0 ? items : [];
  if (list.length === 0) {
    const emptyGrad = ctx.createRadialGradient(cx, cy, 10, cx, cy, wheelR);
    emptyGrad.addColorStop(0, '#1e5038');
    emptyGrad.addColorStop(1, '#0d261a');
    ctx.beginPath();
    ctx.arc(cx, cy, wheelR, 0, TAU);
    ctx.fillStyle = emptyGrad;
    ctx.fill();

    ctx.fillStyle = '#ffe5a3';
    ctx.font = `800 ${Math.round(cssSize * 0.052)}px "PingFang SC", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🎄 轮盘待命', cx, cy - 12);
    ctx.fillStyle = 'rgba(255, 240, 205, 0.72)';
    ctx.font = `600 ${Math.round(cssSize * 0.034)}px "PingFang SC", system-ui, sans-serif`;
    ctx.fillText('请先选择起始玩家或查看结果', cx, cy + 20);
  } else {
    const n = list.length;
    const slice = TAU / n;
    for (let i = 0; i < n; i++) {
      const a0 = angle + i * slice;
      const a1 = a0 + slice;
      const mid = (a0 + a1) * 0.5;
      const val = list[i];
      const pair = SLICE_PALETTE[i % SLICE_PALETTE.length];
      const isHighlight = highlightValue !== null && val === highlightValue;

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, wheelR, a0, a1);
      ctx.closePath();

      const sg = ctx.createRadialGradient(cx, cy, wheelR * 0.14, cx, cy, wheelR);
      if (isHighlight) {
        sg.addColorStop(0, '#fff2b6');
        sg.addColorStop(0.55, '#e8a82e');
        sg.addColorStop(1, '#a95f08');
      } else {
        sg.addColorStop(0, pair[0]);
        sg.addColorStop(1, pair[1]);
      }
      ctx.fillStyle = sg;
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 224, 150, 0.72)';
      ctx.lineWidth = n > 24 ? 1 : 2;
      ctx.stroke();

      // Label number radially oriented
      const labelR = n === 1 ? wheelR * 0.45 : wheelR * (n > 18 ? 0.78 : 0.67);
      const fontSize = Math.max(12, Math.min(34, Math.round(wheelR * (n <= 6 ? 0.20 : n <= 12 ? 0.15 : n <= 20 ? 0.11 : 0.085))));
      ctx.save();
      ctx.translate(cx + Math.cos(mid) * labelR, cy + Math.sin(mid) * labelR);
      ctx.rotate(mid + Math.PI / 2);
      ctx.font = `900 ${fontSize}px "SF Pro Display", "PingFang SC", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = isHighlight ? 'rgba(70, 26, 6, 0.7)' : 'rgba(20, 8, 10, 0.68)';
      ctx.strokeText(String(val), 0, 0);
      ctx.fillStyle = isHighlight ? '#2c0b0e' : '#fff7e0';
      ctx.fillText(String(val), 0, 0);
      ctx.restore();

      // Outer spoke pin
      const px = cx + Math.cos(a0) * (wheelR - 5);
      const py = cy + Math.sin(a0) * (wheelR - 5);
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, TAU);
      ctx.fillStyle = '#fff0bc';
      ctx.fill();
    }
  }

  // Center festive medallion button
  const hubR = Math.max(30, wheelR * 0.21);
  const hubOuter = ctx.createLinearGradient(cx - hubR, cy - hubR, cx + hubR, cy + hubR);
  hubOuter.addColorStop(0, '#fff2bc');
  hubOuter.addColorStop(0.5, '#e8ad38');
  hubOuter.addColorStop(1, '#9d600f');
  ctx.beginPath();
  ctx.arc(cx, cy, hubR, 0, TAU);
  ctx.fillStyle = hubOuter;
  ctx.fill();

  const hubInner = ctx.createRadialGradient(cx - hubR * 0.2, cy - hubR * 0.2, 2, cx, cy, hubR - 5);
  hubInner.addColorStop(0, canSpin ? '#de2c3f' : '#255c42');
  hubInner.addColorStop(1, canSpin ? '#7c101d' : '#103222');
  ctx.beginPath();
  ctx.arc(cx, cy, hubR - 5, 0, TAU);
  ctx.fillStyle = hubInner;
  ctx.fill();

  ctx.fillStyle = '#fff3ca';
  ctx.font = `900 ${Math.round(hubR * 0.48)}px "PingFang SC", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(canSpin ? '抽!' : '🎁', cx, cy + 1);

  // Top golden pointer (ticks slightly when spokes pass)
  ctx.save();
  ctx.translate(cx, cy - outerR + 3);
  ctx.rotate(pointerKick);
  ctx.beginPath();
  ctx.moveTo(0, 30);
  ctx.lineTo(-16, -12);
  ctx.lineTo(16, -12);
  ctx.closePath();
  const ptrGrad = ctx.createLinearGradient(-16, -12, 16, 30);
  ptrGrad.addColorStop(0, '#fff5c8');
  ptrGrad.addColorStop(0.5, '#f2ba49');
  ptrGrad.addColorStop(1, '#a96711');
  ctx.fillStyle = ptrGrad;
  ctx.fill();
  ctx.lineWidth = 2.8;
  ctx.strokeStyle = '#5e0e18';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, -4, 5.5, 0, TAU);
  ctx.fillStyle = '#a8182a';
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#fff0b8';
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

export const giftWheelGame = {
  id: 'giftwheel',
  title: '圣诞交换礼物轮盘',
  standalone: true,
  start() {},
  update() {},
  draw() {},
  stop() {}
};

/**
 * Mount the full interactive Christmas Gift Exchange Wheel UI inside `container`.
 */
export function mountGiftWheel(container, {onExit} = {}) {
  const sfx = createWheelSfx();
  let view = 'setup'; // 'setup' | 'play'
  let rawInput = '2, 6, 9, 10';
  let selectedMode = GIFT_WHEEL_MODES.IMMEDIATE;
  let state = null;
  let spinning = false;
  let wheelAngle = -Math.PI / 2;
  let pointerKick = 0;
  let bulbPhase = 0;
  let highlightValue = null;
  let toastText = '';
  let spinRaf = 0;
  let bulbTimer = 0;
  let copyFeedback = '';
  let copyTimer = 0;
  let unmounted = false;

  const stopSpin = () => {
    if (spinRaf) {
      cancelAnimationFrame(spinRaf);
      spinRaf = 0;
    }
    spinning = false;
    pointerKick = 0;
  };

  const getCanvas = () => container.querySelector('#gw-canvas');

  const repaintCanvas = () => {
    const cv = getCanvas();
    if (!cv || !state) return;
    drawGiftWheelCanvas(cv, {
      items: state.wheelPool,
      angle: wheelAngle,
      pointerKick,
      bulbPhase,
      highlightValue,
      canSpin: state.phase === 'ready_spin' && !spinning
    });
  };

  const startSpinAnimation = () => {
    if (spinning || !state || state.phase !== 'ready_spin' || state.wheelPool.length === 0) return;
    const pool = [...state.wheelPool];
    const winIdx = Math.floor(Math.random() * pool.length);
    const winVal = pool[winIdx];
    const slice = TAU / pool.length;

    spinning = true;
    highlightValue = null;
    toastText = `🎡 正在为 ${state.currentDrawer} 号转动命运轮盘…`;
    render();

    const startAngle = wheelAngle;
    const jitter = pool.length > 1 ? (Math.random() - 0.5) * slice * 0.44 : 0;
    const desiredMod = normalizeAngle(-Math.PI / 2 - (winIdx + 0.5) * slice + jitter);
    const currMod = normalizeAngle(startAngle);
    const deltaMod = normalizeAngle(desiredMod - currMod);
    const extraTurns = 5 + Math.floor(Math.random() * 3); // 5-7 full spins
    const totalDelta = extraTurns * TAU + deltaMod;
    const durationMs = pool.length === 1 ? 1850 : (3600 + Math.random() * 700);
    const startTs = performance.now();

    let lastSpokeIndex = Math.floor(normalizeAngle(-Math.PI / 2 - startAngle) / slice);

    const step = now => {
      if (unmounted) return;
      const t = Math.min(1, (now - startTs) / durationMs);
      // Quintic ease-out for crisp realistic wheel deceleration
      const eased = 1 - Math.pow(1 - t, 4.4);
      const prevAngle = wheelAngle;
      wheelAngle = startAngle + totalDelta * eased;

      const spokeIndex = Math.floor(normalizeAngle(-Math.PI / 2 - wheelAngle) / slice);
      if (spokeIndex !== lastSpokeIndex) {
        lastSpokeIndex = spokeIndex;
        const speedRatio = Math.min(1, Math.abs(wheelAngle - prevAngle) / 0.25);
        pointerKick = -0.34 * (0.45 + 0.55 * speedRatio);
        sfx.tick(speedRatio);
      } else {
        pointerKick *= 0.8;
      }

      repaintCanvas();

      if (t < 1) {
        spinRaf = requestAnimationFrame(step);
      } else {
        spinRaf = 0;
        spinning = false;
        pointerKick = 0;
        wheelAngle = normalizeAngle(wheelAngle);
        highlightValue = winVal;

        const prevDrawer = state.currentDrawer;
        state = drawFromWheel(state, winVal);

        if (state.lastEvent?.type === 'finished') {
          sfx.cycleClosed();
          toastText = `🎉 ${prevDrawer} 号抽中 ${winVal} 号！闭环 [${state.lastEvent.closedChain.join(' → ')}] 完成，全员配对结束！`;
        } else if (state.lastEvent?.type === 'deadlock') {
          sfx.cycleClosed();
          toastText = `🔁 ${prevDrawer} 号抽中 ${winVal} 号形成闭环！但只剩 ${state.lastEvent.lone} 号 1 人，请执行随机交换插入化解防自抽。`;
        } else if (state.lastEvent?.type === 'cycle_closed') {
          sfx.cycleClosed();
          toastText = `🎊 ${prevDrawer} 号抽中 ${winVal} 号，形成完整闭环 [${state.lastEvent.closedChain.join(' → ')}]！请挑选下一条链的起始玩家。`;
        } else if (state.lastEvent?.finalTwoTogether) {
          sfx.win();
          toastText = `🔥 ${prevDrawer} 号抽中 ${winVal} 号！仅剩最后 1 个号码，首号 ${state.lastEvent.returnedStarter} 号礼物正式加入轮盘，现在【${state.wheelPool.join(' 号 + ')} 号】两个一起抽！请 ${winVal} 号来抽！`;
        } else if (state.lastEvent?.returnedStarter != null) {
          sfx.win();
          toastText = `🎁 ${prevDrawer} 号抽中 ${winVal} 号！（${winVal} 号移出轮盘，起点 ${state.lastEvent.returnedStarter} 号已加回轮盘）现在请 ${winVal} 号来抽！`;
        } else if (state.lastEvent?.heldStarter != null) {
          sfx.win();
          toastText = `🎁 ${prevDrawer} 号抽中 ${winVal} 号！（首号 ${state.lastEvent.heldStarter} 号礼物继续保留，剩最后 1 个号码时加入一起抽）现在请 ${winVal} 号来抽！`;
        } else {
          sfx.win();
          toastText = `🎁 ${prevDrawer} 号抽中 ${winVal} 号！现在请 ${winVal} 号来抽！`;
        }

        render();
      }
    };

    spinRaf = requestAnimationFrame(step);
  };

  const renderSetup = () => {
    const parsed = parseGiftNumbers(rawInput);
    const isHoldLast = selectedMode === GIFT_WHEEL_MODES.HOLD_UNTIL_LAST;
    const previewHtml = parsed.ok
      ? `<div class="gw-chips">${parsed.numbers.map(n => `<span class="gw-chip">#${n}</span>`).join('')}</div>
         <p style="margin:8px 0 0;font-size:13px;color:rgba(255,235,195,.78)">共解析 <strong>${parsed.numbers.length}</strong> 个有效礼物编号${parsed.duplicatesRemoved > 0 ? `（已自动去重 ${parsed.duplicatesRemoved} 项）` : ''}。</p>`
      : `<div class="gw-error-text">⚠️ ${escapeHtml(parsed.error)}</div>`;

    return `
      <div class="gw-card gw-setup-card">
        <div class="gw-card-title">
          <h2>🎄 步骤 1：输入参与交换的礼物编号与玩法模式</h2>
          <span class="gw-badge">纯前端 · 无需相机</span>
        </div>
        <p class="gw-setup-lead">
          输入所有参与交换礼物的编号（支持逗号、空格、换行分隔，或区间如 <code>1-10</code>）。系统会自动去重、防止任何人抽到自己的礼物，并在只剩最后 1 人时提供随机交换插入保护。
        </p>
        <div class="gw-input-row">
          <textarea id="gw-input" class="gw-textarea" placeholder="例如：2, 6, 9, 10 或 1-10">${escapeHtml(rawInput)}</textarea>
          <div class="gw-presets">
            <span class="gw-presets-label">快速填入：</span>
            <button type="button" class="gw-preset-btn" data-preset="2, 6, 9, 10">示例 2, 6, 9, 10</button>
            <button type="button" class="gw-preset-btn" data-preset="1-8">1-8（8人）</button>
            <button type="button" class="gw-preset-btn" data-preset="1-10">1-10（10人）</button>
            <button type="button" class="gw-preset-btn" data-preset="1-12">1-12（12人）</button>
          </div>
        </div>
        <div class="gw-preview-box" id="gw-preview">${previewHtml}</div>

        <div class="gw-mode-section">
          <div class="gw-mode-label">🎯 选择首号回填模式：</div>
          <div class="gw-mode-grid" role="group" aria-label="轮盘抽签模式">
            <button type="button" class="gw-mode-card" data-mode="${GIFT_WHEEL_MODES.IMMEDIATE}" aria-pressed="${!isHoldLast}">
              <strong>🔁 经典即时回填模式</strong>
              <span>第一位抽完后，他的礼物立刻放回轮盘；中途抽回首号即形成闭环，剩余玩家开新链。</span>
            </button>
            <button type="button" class="gw-mode-card" data-mode="${GIFT_WHEEL_MODES.HOLD_UNTIL_LAST}" aria-pressed="${isHoldLast}">
              <strong>🎁 首号压轴模式（最后双号一起抽）</strong>
              <span>第一位抽的人，他的礼物会一直保留在盘外，直到轮盘只剩最后 1 个号码时才加入，两个一起抽！</span>
            </button>
          </div>
        </div>

        <div class="gw-setup-actions">
          <button type="button" class="gw-btn gw-btn-gold gw-spin-btn" id="gw-start-btn" ${parsed.ok ? '' : 'disabled'}>🎁 进入交换礼物轮盘 →</button>
        </div>
        <div class="gw-rule-notes">
          ${isHoldLast
            ? `<strong>首号压轴模式规则（以 2, 6, 9, 10 为例）：</strong><br>
               1. 选定第一位玩家（如 2 号）时，2 号礼物保留在盘外，轮盘仅剩 [6, 9, 10]。<br>
               2. 2 号抽中 6 号后，6 号移出轮盘，2 号依然保留在盘外（轮盘剩 [9, 10]）。<br>
               3. 6 号抽中 9 号后，轮盘只剩最后 1 个号码 [10] —— 此时 <strong>2 号礼物正式加入，[2, 10] 两个一起抽！</strong>若最终仅剩 1 人未抽，一键「随机交换插入」保证 0 自抽。`
            : `<strong>经典即时回填模式规则（以 2, 6, 9, 10 为例）：</strong><br>
               1. 选定起始玩家（如 2 号）时，2 号暂离轮盘，避免首轮自抽。<br>
               2. 2 号抽中 6 号后：记录 2 → 6，6 号移出轮盘并成为下一位抽签者，同时把起点 2 号加回轮盘。<br>
               3. 抽中起点 2 号即形成闭环 [2 → 6 → 2]，剩余玩家开启新链条；若只剩最后 1 人，一键「随机交换插入」确保全员 0 自抽！`
          }
        </div>
      </div>
    `;
  };

  const renderPlay = () => {
    const st = state;
    const isHoldLast = st.mode === GIFT_WHEEL_MODES.HOLD_UNTIL_LAST;
    const modeBadgeText = isHoldLast ? '🎁 首号压轴 · 剩 1 号双抽' : '🔁 经典即时回填';
    let bannerClass = 'gw-banner';
    let kicker = 'CHRISTMAS GIFT EXCHANGE';
    let bigText = '';
    let subText = '';

    if (st.phase === 'pick_starter') {
      bannerClass = 'gw-banner pine';
      kicker = st.cycles.length === 0 ? '步骤 2 · 选择起始玩家' : '步骤 4 · 开启新链条';
      bigText = st.cycles.length === 0 ? '请选择第一位开始抽签的玩家！' : '上一条链已闭环！请选择下一位起始玩家';
      subText = isHoldLast
        ? `第一位玩家的礼物将一直保留在盘外，直到只剩最后 1 个号码时再加入一起抽（剩余 ${st.remainingPlayers.length} 人）。`
        : `选定后该玩家将暂时移出轮盘防自抽（剩余 ${st.remainingPlayers.length} 位玩家待抽）。`;
    } else if (st.phase === 'ready_spin') {
      bannerClass = 'gw-banner';
      kicker = `当前链条起点：${st.chainStart} 号 · ${modeBadgeText}`;
      bigText = `🎁 现在请 ${st.currentDrawer} 号来抽！`;
      if (st.starterReturnedToWheel) {
        subText = isHoldLast && st.wheelPool.length === 2
          ? `🔥 仅剩最后 1 个号码，首号 ${st.chainStart} 号已压轴加入轮盘，现在【${st.wheelPool.join(' 号 + ')} 号】两个一起抽！`
          : `起点 ${st.chainStart} 号已加回轮盘，抽中 ${st.chainStart} 号将完成本轮闭环！`;
      } else if (isHoldLast) {
        const otherCount = st.unclaimedGifts.filter(n => n !== st.chainStart).length;
        subText = `首号 ${st.chainStart} 号礼物保留在盘外（当前还剩 ${otherCount} 个其他号码，剩最后 1 个时将加入一起抽！）。`;
      } else {
        subText = `${st.chainStart} 号已暂离轮盘（防自抽），抽完第一签后将自动回填轮盘。`;
      }
    } else if (st.phase === 'deadlock') {
      bannerClass = 'gw-banner gold';
      kicker = '⚠️ 防死锁保护触发';
      bigText = `只剩最后 1 位玩家：${st.currentDrawer} 号`;
      subText = '其余玩家均已闭环，轮盘上没有他人礼物可抽。请点击下方「随机交换插入」将最后一人安全并入配对！';
    } else {
      bannerClass = 'gw-banner pine';
      kicker = `🎉 交换礼物全部完成 · ${modeBadgeText}`;
      bigText = `全员 ${st.allNumbers.length} 人配对完成！0 人自抽`;
      subText = `共形成 ${st.cycles.length} 条完整闭环链条，可复制或导出完整结果。`;
    }

    const wheelChipsHtml = st.wheelPool.length > 0
      ? st.wheelPool.map(n => {
          const isReturned = st.starterReturnedToWheel && n === st.chainStart;
          const tag = isReturned ? (isHoldLast ? ' · 首号压轴加入' : ' · 起点已回填') : '';
          return `<span class="gw-chip${isReturned ? ' returned' : ''}">${n} 号${tag}</span>`;
        }).join('')
      : '<span class="gw-empty">当前轮盘暂无可抽编号</span>';

    const heldNoteHtml = (st.phase === 'ready_spin' && !st.starterReturnedToWheel && st.chainStart !== null)
      ? `<span class="gw-chip held">${st.chainStart} 号 · ${isHoldLast ? '保留压轴（剩 1 号时加入）' : '暂离轮盘（防自抽）'}</span>`
      : '';

    const starterPickerHtml = st.phase === 'pick_starter'
      ? `
        <div class="gw-card">
          <div class="gw-card-title">
            <h3>👇 点击选择起始玩家（先开始的编号）</h3>
            <button type="button" class="gw-btn gw-btn-gold" id="gw-random-starter">🎲 随机挑选</button>
          </div>
          <div class="gw-starter-grid">
            ${st.remainingPlayers.map(n => `<button type="button" class="gw-starter-btn" data-starter="${n}">${n} 号</button>`).join('')}
          </div>
        </div>
      `
      : '';

    const deadlockHtml = st.phase === 'deadlock'
      ? `
        <div class="gw-deadlock-box">
          <p>
            <strong>防死锁提示：</strong>目前只剩下 <strong>${st.currentDrawer} 号</strong> 尚未抽签，且轮盘上仅剩他自己的礼物。
            执行「随机交换插入」后，系统会随机挑选一组既有配对（例如 <code>A → B</code>），改写为
            <code>A → ${st.currentDrawer}</code> 与 <code>${st.currentDrawer} → B</code>，确保人人都有别人送的礼物！
          </p>
          <div>
            <button type="button" class="gw-btn gw-btn-gold gw-spin-btn" id="gw-resolve-deadlock">🔀 随机交换插入（化解防自抽）</button>
          </div>
        </div>
      `
      : '';

    const summaryHtml = st.phase === 'finished'
      ? `
        <div class="gw-card">
          <div class="gw-card-title">
            <h3>🏆 最终交换结果总览</h3>
            <span class="gw-badge gw-badge-pine">${verifyNoSelfDraws(st) ? '✓ 0 自抽校验通过' : '请核对'}</span>
          </div>
          <div class="gw-pair-list">
            ${st.pairs.map(p => `<div class="gw-pair-pill${p.swapped ? ' swapped' : ''}">${p.from} 号 → ${p.to} 号${p.swapped ? ' 🔀' : ''}</div>`).join('')}
          </div>
          <div class="gw-summary-actions">
            <button type="button" class="gw-btn gw-btn-gold" id="gw-copy-result">${copyFeedback || '📋 复制结果文字'}</button>
            <button type="button" class="gw-btn gw-btn-pine" id="gw-export-result">⬇️ 导出 TXT</button>
            <button type="button" class="gw-btn gw-btn-crimson" id="gw-play-again">🔄 同名单再玩一次</button>
            <button type="button" class="gw-btn" id="gw-edit-numbers">✏️ 修改编号 / 换模式</button>
          </div>
        </div>
      `
      : '';

    const chainsHtml = [
      ...st.cycles.map((c, idx) => `<div class="gw-chain-item closed">✅ 闭环 #${idx + 1}：${c.join(' → ')}</div>`),
      ...(st.currentChain.length > 0 ? [`<div class="gw-chain-item">⏳ 进行中链条：${st.currentChain.join(' → ')} → ?</div>`] : [])
    ].join('') || '<div class="gw-empty">尚未产生抽签链条</div>';

    const pairsHtml = st.pairs.length > 0
      ? `<div class="gw-pair-list">${st.pairs.map(p => `<div class="gw-pair-pill${p.swapped ? ' swapped' : ''}">${p.from} → ${p.to}${p.swapped ? ' 🔀' : ''}</div>`).join('')}</div>`
      : '<div class="gw-empty">转动轮盘后将实时记录每组配对</div>';

    return `
      <div class="${bannerClass}">
        <div class="gw-banner-main">
          <span class="gw-banner-kicker">${kicker}</span>
          <div class="gw-banner-big">${bigText}</div>
          <div class="gw-banner-sub">${subText}</div>
        </div>
        <span class="gw-badge">已完成 ${st.pairs.length} / ${st.allNumbers.length}</span>
      </div>

      ${starterPickerHtml}
      ${deadlockHtml}
      ${summaryHtml}

      <div class="gw-play-grid">
        <div class="gw-card gw-wheel-card">
          <div class="gw-canvas-wrap">
            <canvas id="gw-canvas" aria-label="圣诞交换礼物轮盘"></canvas>
          </div>
          ${toastText ? `<div class="gw-toast" aria-live="polite">${escapeHtml(toastText)}</div>` : ''}
          <div class="gw-wheel-actions">
            <button type="button" class="gw-btn gw-btn-crimson gw-spin-btn" id="gw-spin-btn" ${(st.phase === 'ready_spin' && !spinning) ? '' : 'disabled'}>
              ${spinning ? '🎡 轮盘旋转中…' : (st.phase === 'ready_spin' ? `🎰 请 ${st.currentDrawer} 号转动轮盘` : '🎡 等待选择 / 已结束')}
            </button>
          </div>
        </div>

        <div class="gw-side-col">
          <div class="gw-card">
            <div class="gw-card-title">
              <h3>🎡 轮盘剩余可抽编号</h3>
              <span class="gw-badge">${st.wheelPool.length} 个</span>
            </div>
            <div class="gw-chips">
              ${wheelChipsHtml}
              ${heldNoteHtml}
            </div>
          </div>

          <div class="gw-card">
            <div class="gw-card-title">
              <h3>🔗 抽签闭环链条</h3>
              <span class="gw-badge gw-badge-pine">${st.cycles.length} 条闭环</span>
            </div>
            <div class="gw-chain-list">${chainsHtml}</div>
          </div>

          <div class="gw-card">
            <div class="gw-card-title">
              <h3>📝 已完成配对纪录</h3>
              <span class="gw-badge gw-badge-crimson">${st.pairs.length} 组</span>
            </div>
            ${pairsHtml}
          </div>
        </div>
      </div>
    `;
  };

  const bindEvents = () => {
    const exitBtn = container.querySelector('#gw-exit');
    if (exitBtn) exitBtn.onclick = () => { stopSpin(); onExit?.(); };

    const soundBtn = container.querySelector('#gw-sound');
    if (soundBtn) soundBtn.onclick = () => {
      sfx.setEnabled(!sfx.enabled);
      if (sfx.enabled) sfx.tick(0.6);
      render();
    };

    const undoBtn = container.querySelector('#gw-undo');
    if (undoBtn) undoBtn.onclick = () => {
      if (spinning || !state || state.history.length === 0) return;
      state = undoGiftWheelStep(state);
      highlightValue = null;
      toastText = '↩️ 已撤销上一步操作';
      render();
    };

    const restartBtn = container.querySelector('#gw-restart');
    if (restartBtn) restartBtn.onclick = () => {
      stopSpin();
      highlightValue = null;
      toastText = '';
      state = null;
      view = 'setup';
      render();
    };

    if (view === 'setup') {
      const textarea = container.querySelector('#gw-input');
      const preview = container.querySelector('#gw-preview');
      const startBtn = container.querySelector('#gw-start-btn');
      const refreshPreview = () => {
        const parsed = parseGiftNumbers(rawInput);
        if (preview) {
          preview.innerHTML = parsed.ok
            ? `<div class="gw-chips">${parsed.numbers.map(n => `<span class="gw-chip">#${n}</span>`).join('')}</div>
               <p style="margin:8px 0 0;font-size:13px;color:rgba(255,235,195,.78)">共解析 <strong>${parsed.numbers.length}</strong> 个有效礼物编号${parsed.duplicatesRemoved > 0 ? `（已自动去重 ${parsed.duplicatesRemoved} 项）` : ''}。</p>`
            : `<div class="gw-error-text">⚠️ ${escapeHtml(parsed.error)}</div>`;
        }
        if (startBtn) startBtn.disabled = !parsed.ok;
      };
      if (textarea) {
        textarea.addEventListener('input', () => {
          rawInput = textarea.value;
          refreshPreview();
        });
      }
      container.querySelectorAll('[data-preset]').forEach(btn => {
        btn.onclick = () => {
          rawInput = btn.dataset.preset || '';
          if (textarea) textarea.value = rawInput;
          refreshPreview();
        };
      });
      container.querySelectorAll('[data-mode]').forEach(btn => {
        btn.onclick = () => {
          selectedMode = normalizeMode(btn.dataset.mode);
          sfx.tick(0.75);
          render();
        };
      });
      if (startBtn) {
        startBtn.onclick = () => {
          const parsed = parseGiftNumbers(rawInput);
          if (!parsed.ok) return;
          state = createGiftWheelState(parsed.numbers, {mode: selectedMode});
          view = 'play';
          highlightValue = null;
          const modeHint = selectedMode === GIFT_WHEEL_MODES.HOLD_UNTIL_LAST
            ? '【首号压轴模式】第一位玩家的礼物将保留到只剩最后 1 个号码时加入一起抽！'
            : '【经典即时回填模式】';
          toastText = `🎄 共 ${parsed.numbers.length} 份礼物已就绪！${modeHint} 请先挑选第一位玩家。`;
          wheelAngle = -Math.PI / 2;
          render();
        };
      }
      return;
    }

    // Play view handlers
    container.querySelectorAll('[data-starter]').forEach(btn => {
      btn.onclick = () => {
        if (spinning || !state || state.phase !== 'pick_starter') return;
        const starter = Number(btn.dataset.starter);
        state = selectStarter(state, starter);
        highlightValue = null;
        toastText = state.mode === GIFT_WHEEL_MODES.HOLD_UNTIL_LAST
          ? `🎯 已选定 ${starter} 号作为起始玩家（${starter} 号礼物保留压轴，剩最后 1 个号码时加入），请转动轮盘！`
          : `🎯 已选定 ${starter} 号作为本链起始玩家（${starter} 号暂离轮盘），请转动轮盘！`;
        sfx.tick(0.8);
        render();
      };
    });

    const randStarterBtn = container.querySelector('#gw-random-starter');
    if (randStarterBtn) {
      randStarterBtn.onclick = () => {
        if (spinning || !state || state.phase !== 'pick_starter') return;
        const idx = Math.floor(Math.random() * state.remainingPlayers.length);
        const starter = state.remainingPlayers[idx];
        state = selectStarter(state, starter);
        highlightValue = null;
        toastText = state.mode === GIFT_WHEEL_MODES.HOLD_UNTIL_LAST
          ? `🎲 随机选定 ${starter} 号作为起始玩家（${starter} 号礼物保留压轴，剩最后 1 个号码时加入），请转动轮盘！`
          : `🎲 随机选定 ${starter} 号作为本链起始玩家（${starter} 号暂离轮盘），请转动轮盘！`;
        sfx.tick(0.9);
        render();
      };
    }

    const spinBtn = container.querySelector('#gw-spin-btn');
    if (spinBtn) spinBtn.onclick = () => startSpinAnimation();

    const cv = getCanvas();
    if (cv) cv.onclick = () => startSpinAnimation();

    const deadlockBtn = container.querySelector('#gw-resolve-deadlock');
    if (deadlockBtn) {
      deadlockBtn.onclick = () => {
        if (spinning || !state || state.phase !== 'deadlock') return;
        state = resolveDeadlock(state);
        const ev = state.lastEvent;
        sfx.swap();
        toastText = `🔀 随机交换插入成功！原 ${ev.oldFrom} → ${ev.oldTo} 调整为 ${ev.oldFrom} → ${ev.lone} 与 ${ev.lone} → ${ev.oldTo}，全员 0 自抽！`;
        render();
      };
    }

    const copyBtn = container.querySelector('#gw-copy-result');
    if (copyBtn) {
      copyBtn.onclick = async () => {
        const text = formatGiftWheelResults(state);
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
          } else {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
          }
          copyFeedback = '✅ 已复制结果！';
        } catch {
          copyFeedback = '⚠️ 请手动复制';
        }
        clearTimeout(copyTimer);
        render();
        copyTimer = setTimeout(() => {
          copyFeedback = '';
          if (!unmounted) render();
        }, 2200);
      };
    }

    const exportBtn = container.querySelector('#gw-export-result');
    if (exportBtn) {
      exportBtn.onclick = () => {
        const text = formatGiftWheelResults(state);
        const blob = new Blob([text], {type: 'text/plain;charset=utf-8'});
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `gift-exchange-result-${new Date().toISOString().slice(0, 10)}.txt`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
    }

    const playAgainBtn = container.querySelector('#gw-play-again');
    if (playAgainBtn) {
      playAgainBtn.onclick = () => {
        if (!state) return;
        stopSpin();
        state = createGiftWheelState(state.allNumbers, {mode: state.mode});
        highlightValue = null;
        toastText = `🔄 已用同一组 ${state.allNumbers.length} 个编号重置！请选择第一位玩家。`;
        wheelAngle = -Math.PI / 2;
        render();
      };
    }

    const editBtn = container.querySelector('#gw-edit-numbers');
    if (editBtn) {
      editBtn.onclick = () => {
        stopSpin();
        view = 'setup';
        render();
      };
    }
  };

  const render = () => {
    if (unmounted) return;
    const canUndo = view === 'play' && state && state.history.length > 0 && !spinning;
    container.innerHTML = `
      <header class="gw-topbar">
        <div class="gw-topbar-left">
          <button type="button" class="gw-btn" id="gw-exit">← 大厅</button>
          <div class="gw-title-wrap">
            <strong>🎄 圣诞交换礼物轮盘</strong>
            <span>GIFT WHEEL</span>
          </div>
        </div>
        <div class="gw-topbar-right">
          <button type="button" class="gw-btn" id="gw-sound" aria-pressed="${sfx.enabled}">${sfx.enabled ? '🔊 音效开' : '🔇 静音'}</button>
          <button type="button" class="gw-btn" id="gw-undo" ${canUndo ? '' : 'disabled'}>↩️ 撤销上一步</button>
          <button type="button" class="gw-btn" id="gw-restart">🔄 重新开始</button>
        </div>
      </header>
      <main class="gw-body">
        <div class="gw-shell">
          ${view === 'setup' ? renderSetup() : renderPlay()}
        </div>
      </main>
    `;
    bindEvents();
    if (view === 'play') repaintCanvas();
  };

  const onResize = () => {
    if (view === 'play' && !unmounted) repaintCanvas();
  };
  window.addEventListener('resize', onResize);
  bulbTimer = setInterval(() => {
    bulbPhase = (bulbPhase + 1) % 2;
    if (view === 'play' && !spinning && !unmounted) repaintCanvas();
  }, 650);

  render();

  return {
    unmount() {
      unmounted = true;
      stopSpin();
      clearInterval(bulbTimer);
      clearTimeout(copyTimer);
      window.removeEventListener('resize', onResize);
      container.innerHTML = '';
    }
  };
}
