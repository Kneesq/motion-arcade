import {MotionTracker} from './tracker.js?v=15';

// Whole-UI Hand Gesture Cursor Controller ("手势操控模式"):
// - Uses bundled MediaPipe HandLandmarker via MotionTracker (trackerMode: 'hand')
// - Moves a responsive virtual hand cursor across the entire UI (lobby, topbar, setup dialogs, finish screens)
// - Open hand moves cursor with adaptive smoothing; clenching a fist freezes aim and charges a crisp
//   circular confirmation ring (~260ms) to click the hovered element without accidental slip or double-clicks!

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

const OPEN_HAND_SVG = `<svg class="gc-hand-open" viewBox="0 0 64 64" aria-hidden="true">
  <path class="gc-hand-fill" d="M24 31V13a3.2 3.2 0 0 1 6.4 0v14.5V9.5a3.2 3.2 0 0 1 6.4 0v18V12a3.2 3.2 0 0 1 6.4 0v17.5V17.5a3 3 0 0 1 6 0v18.8c0 11.4-7.2 19.7-18.6 19.7-8.4 0-14.2-4.8-17.8-12.5l-5.2-10.2a3.3 3.3 0 0 1 5.7-3.3l4.7 6.8V31Z"/>
</svg>`;

const FIST_HAND_SVG = `<svg class="gc-hand-fist" viewBox="0 0 64 64" aria-hidden="true">
  <path class="gc-hand-fill" d="M18 26a4 4 0 0 1 4-4h3v-1a4 4 0 0 1 8 0v1h1v-1a4 4 0 0 1 8 0v2h1.5a3.8 3.8 0 0 1 3.8 3.8v11.7c0 10.2-7.1 17.5-17.8 17.5-9.8 0-16.8-6.4-16.8-16.2V31a5 5 0 0 1 5.3-5Z"/>
  <path class="gc-hand-crease" d="M25 22v11M33 21v12M41 22v11M20 34h16c3.2 0 5.5 1.8 5.5 4.8"/>
</svg>`;

const HAND_EDGES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17]
];

// Map normalized camera palm coordinates into comfortable full-viewport [0..1] screen coordinates
// with adaptive smoothing (steady when aiming, snappy when sweeping across the 10-game wall).
export function mapHandToScreen(hand, prevPos = null, opts = {}) {
  const marginX = opts.marginX ?? 0.14;
  const marginTop = opts.marginTop ?? 0.14;
  const marginBottom = opts.marginBottom ?? 0.16;
  const dt = clamp(opts.dt ?? 0.033, 0.008, 0.12);

  // Blend palmCenter (very stable) with middle-knuckle (lm[9]) so clenching fingers barely shifts anchor
  const palm = hand?.palmCenter || {x: 0.5, y: 0.5};
  const midMcp = hand?.landmarks?.[9] || palm;
  const rawX = palm.x * 0.65 + midMcp.x * 0.35;
  const rawY = palm.y * 0.65 + midMcp.y * 0.35;

  const targetX = clamp((rawX - marginX) / Math.max(0.1, 1 - marginX * 2), 0.01, 0.99);
  const targetY = clamp((rawY - marginTop) / Math.max(0.1, 1 - marginTop - marginBottom), 0.01, 0.99);

  if (!prevPos || !Number.isFinite(prevPos.x) || !Number.isFinite(prevPos.y)) {
    return {x: targetX, y: targetY};
  }

  const dx = targetX - prevPos.x;
  const dy = targetY - prevPos.y;
  const dist = Math.hypot(dx, dy);

  // Micro-jitter deadzone when hovering steadily on a card or button
  if (dist < 0.0045) {
    return {x: prevPos.x, y: prevPos.y};
  }

  // Adaptive cutoff: gentle smoothing at slow speeds, rapid response on fast sweeps
  const speed = dist / dt;
  const cutoff = clamp(4.5 + speed * 22, 4.5, 28);
  const alpha = 1 - Math.exp(-cutoff * dt);
  return {
    x: prevPos.x + dx * alpha,
    y: prevPos.y + dy * alpha
  };
}

// Determine whether the tracked hand is making a closed fist ("握拳确认") and continuous squeeze 0..1.
export function detectFistState(hand) {
  if (!hand) return {isFist: false, squeeze: 0};
  const f = hand.fingers;
  if (!f) {
    const isFist = hand.gesture === 'fist_up' || hand.gesture === 'fist_low';
    return {isFist, squeeze: isFist ? 1 : 0};
  }
  const avgCurl = (
    (f.index?.curl ?? 0) +
    (f.middle?.curl ?? 0) +
    (f.ring?.curl ?? 0) +
    (f.pinky?.curl ?? 0)
  ) / 4;
  const allFourCurled = Boolean(
    f.index?.curled && f.middle?.curled && f.ring?.curled && f.pinky?.curled
  );
  const nonThumbExtended =
    (f.index?.extended ? 1 : 0) +
    (f.middle?.extended ? 1 : 0) +
    (f.ring?.extended ? 1 : 0) +
    (f.pinky?.extended ? 1 : 0);

  const isFist =
    hand.gesture === 'fist_up' ||
    hand.gesture === 'fist_low' ||
    (nonThumbExtended === 0 && (allFourCurled || avgCurl >= 0.72));

  return {
    isFist,
    squeeze: clamp(avgCurl, 0, 1)
  };
}

// Pure fist-hold click state machine:
// - Freezes aim anchor as soon as fist begins so clenching never drifts off target
// - Charges smoothly over holdMs (260ms) before firing exactly ONE confirm click
// - Requires opening the hand (release) + cooldownMs before another click can fire
export function createFistClickDetector({holdMs = 260, cooldownMs = 580} = {}) {
  let holdingMs = 0;
  let cooldownUntil = 0;
  let requireRelease = false;
  let frozenPos = null;

  return {
    reset() {
      holdingMs = 0;
      cooldownUntil = 0;
      requireRelease = false;
      frozenPos = null;
    },

    update({isFist, pos, dtMs, nowMs}) {
      const dt = clamp(dtMs || 16, 0, 120);
      if (!isFist) {
        holdingMs = 0;
        requireRelease = false;
        frozenPos = null;
        return {
          confirmed: false,
          holding: false,
          progress: 0,
          activePos: pos
        };
      }

      if (requireRelease || nowMs < cooldownUntil) {
        return {
          confirmed: false,
          holding: false,
          progress: 0,
          activePos: frozenPos || pos
        };
      }

      if (!frozenPos && pos) {
        frozenPos = {x: pos.x, y: pos.y};
      }
      holdingMs += dt;
      const progress = clamp(holdingMs / Math.max(80, holdMs), 0, 1);

      if (holdingMs >= holdMs) {
        holdingMs = 0;
        requireRelease = true;
        cooldownUntil = nowMs + cooldownMs;
        const clickPos = frozenPos || pos;
        return {
          confirmed: true,
          holding: false,
          progress: 1,
          activePos: clickPos
        };
      }

      return {
        confirmed: false,
        holding: true,
        progress,
        activePos: frozenPos || pos
      };
    }
  };
}

function findInteractiveTarget(clientX, clientY, dialogEl, pipEl) {
  if (typeof document === 'undefined' || !document.elementsFromPoint) return null;
  const stack = document.elementsFromPoint(clientX, clientY);
  const dialogOpen = Boolean(dialogEl && dialogEl.open);

  for (const el of stack) {
    if (!el || el.closest?.('#gesture-cursor')) continue;
    // Allow clicking the PiP close button even when a dialog is open
    const inPip = Boolean(pipEl && pipEl.contains(el));
    if (dialogOpen && !inPip && !dialogEl.contains(el)) {
      continue;
    }
    const target = el.closest?.(
      'button:not(:disabled), a[href], [role="button"], input:not(:disabled), select:not(:disabled), label'
    );
    if (target) {
      if (dialogOpen && !inPip && !dialogEl.contains(target)) continue;
      return target;
    }
  }
  return null;
}

export function resolveGestureCameraConfig(camPrefs = {}) {
  const camera = camPrefs?.gestureCamera || 'environment-wide';
  const mirror = camera === 'user'
    ? true
    : (camPrefs?.rearMirror ? camPrefs.rearMirror === 'mirror' : true);
  return {camera, mirror};
}

export function createGestureController({
  toggleButton,
  dialogEl,
  getCameraPrefs = () => ({camera: 'user', rearMirror: 'mirror'}),
  onConfirmSfx = () => {},
  onHoverChange = () => {},
  onStateChange = () => {}
} = {}) {
  let enabled = false;
  let suspended = false;
  let starting = false;
  let rafId = 0;
  let lastFrameMs = 0;
  let smoothPos = null;
  let hoveredEl = null;
  let lastHandSeenMs = 0;
  let simulatedHand = null;
  let statusText = '正在开启手势操控…';

  const detector = createFistClickDetector({holdMs: 260, cooldownMs: 580});

  // Build floating cursor DOM (lives in document.body or inside open modal <dialog> so it stays in Top Layer!)
  const cursorEl = document.createElement('div');
  cursorEl.id = 'gesture-cursor';
  cursorEl.className = 'gesture-cursor';
  cursorEl.hidden = true;
  cursorEl.setAttribute('aria-hidden', 'true');
  const ringRadius = 24;
  const ringCircumference = 2 * Math.PI * ringRadius;
  cursorEl.innerHTML = `
    <svg class="gc-ring-svg" viewBox="0 0 60 60" aria-hidden="true">
      <circle class="gc-ring-bg" cx="30" cy="30" r="${ringRadius}"/>
      <circle class="gc-ring-fill" cx="30" cy="30" r="${ringRadius}"
        stroke-dasharray="${ringCircumference.toFixed(2)}"
        stroke-dashoffset="${ringCircumference.toFixed(2)}"/>
    </svg>
    <div class="gc-icon">${OPEN_HAND_SVG}${FIST_HAND_SVG}</div>
    <div class="gc-ripple"></div>
    <div class="gc-hint">握拳确定</div>
  `;
  const ringFillEl = cursorEl.querySelector('.gc-ring-fill');
  const rippleEl = cursorEl.querySelector('.gc-ripple');

  // Build compact horizontal camera PiP dock (sits cleanly in top-right bar slot, never covering any of the 10 game cards!)
  const pipEl = document.createElement('aside');
  pipEl.id = 'gesture-pip';
  pipEl.className = 'gesture-pip';
  pipEl.hidden = true;
  pipEl.setAttribute('aria-label', '手势操控预览');
  pipEl.innerHTML = `
    <div class="gc-pip-stage">
      <video class="gc-pip-video" muted autoplay playsinline disablepictureinpicture disableremoteplayback x-webkit-airplay="deny"></video>
      <canvas class="gc-pip-canvas" width="96" height="60"></canvas>
      <i class="gc-dot" aria-hidden="true"></i>
    </div>
    <div class="gc-pip-status">正在开启相机…</div>
    <button type="button" class="gc-pip-close" aria-label="关闭手势操控">✕</button>
  `;
  const pipVideo = pipEl.querySelector('.gc-pip-video');
  const pipCanvas = pipEl.querySelector('.gc-pip-canvas');
  const pipCtx = pipCanvas.getContext('2d');
  const pipStatusEl = pipEl.querySelector('.gc-pip-status');
  const pipCloseBtn = pipEl.querySelector('.gc-pip-close');

  const handTracker = new MotionTracker(pipVideo);

  document.body.append(pipEl, cursorEl);

  function setStatus(msg) {
    statusText = msg;
    pipStatusEl.textContent = msg;
  }

  function updateToggleUi() {
    if (toggleButton) {
      toggleButton.setAttribute('aria-pressed', String(enabled));
      toggleButton.classList.toggle('active', enabled);
      const label = toggleButton.querySelector('span');
      if (label) {
        label.textContent = enabled ? (suspended ? '手势待命' : '手势操控中') : '手势操控';
      }
    }
    document.body.classList.toggle('gesture-mode', enabled && !suspended);
    onStateChange({enabled, suspended, status: statusText});
  }

  function clearHover() {
    if (hoveredEl) {
      hoveredEl.classList.remove('gesture-hover', 'gesture-pressing');
      hoveredEl = null;
      onHoverChange(null);
    }
  }

  function syncTopLayer() {
    if (!enabled || suspended) {
      if (cursorEl.parentElement !== document.body) document.body.append(cursorEl);
      if (pipEl.parentElement !== document.body) document.body.append(pipEl);
      return;
    }
    const targetHost = dialogEl && dialogEl.open ? dialogEl : document.body;
    if (pipEl.parentElement !== targetHost) targetHost.append(pipEl);
    if (cursorEl.parentElement !== targetHost) targetHost.append(cursorEl);
  }

  function drawPipSkeleton(hand, isFist) {
    const w = pipCanvas.width;
    const h = pipCanvas.height;
    pipCtx.clearRect(0, 0, w, h);
    if (!hand?.landmarks || hand.landmarks.length < 21) return;
    const lm = hand.landmarks;
    pipCtx.save();
    pipCtx.lineWidth = 2;
    pipCtx.lineCap = 'round';
    pipCtx.strokeStyle = isFist ? '#ffce21' : '#53d3ff';
    pipCtx.beginPath();
    for (const [a, b] of HAND_EDGES) {
      pipCtx.moveTo(lm[a].x * w, lm[a].y * h);
      pipCtx.lineTo(lm[b].x * w, lm[b].y * h);
    }
    pipCtx.stroke();

    pipCtx.fillStyle = isFist ? '#fff0a6' : '#ffffff';
    for (let i = 0; i < lm.length; i++) {
      pipCtx.beginPath();
      pipCtx.arc(lm[i].x * w, lm[i].y * h, i === 8 || i === 0 ? 3 : 2, 0, Math.PI * 2);
      pipCtx.fill();
    }
    pipCtx.restore();
  }

  function triggerRipple() {
    rippleEl.classList.remove('burst');
    // Force reflow so rapid consecutive clicks animate cleanly
    void rippleEl.offsetWidth;
    rippleEl.classList.add('burst');
  }

  function autoScrollDialog(clientY, dtSec) {
    if (!dialogEl || !dialogEl.open) return;
    const rect = dialogEl.getBoundingClientRect();
    const edge = 46;
    if (clientY >= rect.top && clientY <= rect.top + edge && dialogEl.scrollTop > 0) {
      dialogEl.scrollTop -= 340 * dtSec;
    } else if (clientY <= rect.bottom && clientY >= rect.bottom - edge && dialogEl.scrollTop + dialogEl.clientHeight < dialogEl.scrollHeight) {
      dialogEl.scrollTop += 340 * dtSec;
    }
  }

  function loop(now) {
    if (!enabled || suspended) {
      rafId = 0;
      return;
    }
    const dtMs = lastFrameMs ? clamp(now - lastFrameMs, 8, 100) : 16;
    lastFrameMs = now;
    syncTopLayer();

    const hands = simulatedHand ? [simulatedHand] : handTracker.getHands();
    const hand = hands[0] || null;

    if (hand) {
      lastHandSeenMs = now;
      const {isFist} = detectFistState(hand);
      const nextPos = mapHandToScreen(hand, smoothPos, {dt: dtMs / 1000});
      if (!isFist || !smoothPos) {
        smoothPos = nextPos;
      }

      const clickState = detector.update({isFist, pos: smoothPos, dtMs, nowMs: now});
      const activePos = clickState.activePos || smoothPos;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const clientX = clamp(activePos.x * vw, 4, vw - 4);
      const clientY = clamp(activePos.y * vh, 4, vh - 4);

      cursorEl.hidden = false;
      document.body.classList.add('gesture-hand-visible');
      cursorEl.style.transform = `translate3d(${clientX.toFixed(1)}px, ${clientY.toFixed(1)}px, 0)`;
      cursorEl.classList.toggle('is-fist', isFist);
      cursorEl.classList.toggle('is-charging', clickState.holding);

      const offset = ringCircumference * (1 - clickState.progress);
      ringFillEl.style.strokeDashoffset = offset.toFixed(2);

      drawPipSkeleton(hand, isFist);

      const target = findInteractiveTarget(clientX, clientY, dialogEl, pipEl);
      cursorEl.classList.toggle('has-target', Boolean(target));

      if (target !== hoveredEl) {
        if (hoveredEl) hoveredEl.classList.remove('gesture-hover', 'gesture-pressing');
        hoveredEl = target;
        if (hoveredEl) hoveredEl.classList.add('gesture-hover');
        onHoverChange(hoveredEl);
      }
      if (hoveredEl) {
        hoveredEl.classList.toggle('gesture-pressing', clickState.holding);
      }

      if (!isFist) {
        autoScrollDialog(clientY, dtMs / 1000);
      }

      if (clickState.confirmed) {
        triggerRipple();
        if (hoveredEl) {
          const elToClick = hoveredEl;
          onConfirmSfx();
          elToClick.click();
        }
      }

      if (pipStatusEl.textContent !== (isFist ? '✊ 握拳确认中…' : '🖐 移动光标 · ✊ 握拳确定')) {
        setStatus(isFist ? '✊ 握拳确认中…' : '🖐 移动光标 · ✊ 握拳确定');
      }
    } else {
      detector.reset();
      drawPipSkeleton(null, false);
      ringFillEl.style.strokeDashoffset = ringCircumference.toFixed(2);
      cursorEl.classList.remove('is-fist', 'is-charging', 'has-target');
      if (now - lastHandSeenMs > 900) {
        cursorEl.hidden = true;
        document.body.classList.remove('gesture-hand-visible');
        clearHover();
      }
    }

    rafId = requestAnimationFrame(loop);
  }

  async function startCameraAndLoop() {
    if (!enabled || suspended || starting) return;
    starting = true;
    pipEl.hidden = false;
    syncTopLayer();
    setStatus('正在开启相机与手势模型…');
    updateToggleUi();

    try {
      const {camera: cam, mirror} = resolveGestureCameraConfig(getCameraPrefs());
      const startOpts = (camera, useMirror) => ({
        camera,
        mirror: useMirror,
        players: 1,
        trackerMode: 'hand',
        onStatus: msg => {
          if (enabled && !suspended) setStatus(msg);
        },
        onError: err => {
          if (enabled && !suspended) {
            setStatus(err?.message || '手势相机已中断');
          }
        }
      });
      try {
        await handTracker.start(startOpts(cam, mirror));
      } catch (rearErr) {
        const msg = String(rearErr?.message || '');
        const denied = rearErr?.name === 'NotAllowedError' || msg.includes('权限');
        if (!enabled || suspended || cam === 'user' || denied) throw rearErr;
        // Fallback to front camera only on devices without a rear lens (e.g. desktop webcams)
        await handTracker.start(startOpts('user', true));
      }
      if (!enabled || suspended) {
        handTracker.stop();
        return;
      }
      setStatus('🖐 伸出手掌移动 · ✊ 握拳确定');
      lastFrameMs = 0;
      if (!rafId) rafId = requestAnimationFrame(loop);
    } catch (err) {
      if (!enabled || suspended) return;
      setStatus(err?.message || '无法开启相机，请检查相机权限。');
      // Keep PiP visible so user can read the error or click close; still start loop if simulated hand is injected
      if (!rafId) rafId = requestAnimationFrame(loop);
    } finally {
      starting = false;
      updateToggleUi();
    }
  }

  function stopHardware() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    handTracker.stop();
    detector.reset();
    smoothPos = null;
    clearHover();
    cursorEl.hidden = true;
    document.body.classList.remove('gesture-hand-visible');
    pipEl.hidden = true;
    pipCtx.clearRect(0, 0, pipCanvas.width, pipCanvas.height);
  }

  async function enable() {
    if (enabled) return;
    enabled = true;
    suspended = false;
    updateToggleUi();
    await startCameraAndLoop();
  }

  function disable() {
    if (!enabled) return;
    enabled = false;
    suspended = false;
    simulatedHand = null;
    stopHardware();
    syncTopLayer();
    updateToggleUi();
  }

  function toggle() {
    if (enabled) disable();
    else enable();
  }

  function suspendForGame() {
    if (!enabled || suspended) return;
    suspended = true;
    stopHardware();
    syncTopLayer();
    updateToggleUi();
  }

  function resumeAfterGame() {
    if (!enabled || !suspended) return;
    suspended = false;
    updateToggleUi();
    startCameraAndLoop();
  }

  pipCloseBtn.onclick = () => disable();

  // Lightweight QA / demo simulation hook
  const api = {
    enable,
    disable,
    toggle,
    suspendForGame,
    resumeAfterGame,
    syncTopLayer,
    isEnabled: () => enabled,
    isActive: () => enabled && !suspended,
    getState: () => ({
      enabled,
      suspended,
      status: statusText,
      cursorVisible: !cursorEl.hidden,
      hoveredTag: hoveredEl?.tagName || null,
      hoveredLabel: hoveredEl?.getAttribute?.('aria-label') || hoveredEl?.textContent?.trim()?.slice(0, 32) || null,
      pos: smoothPos ? {...smoothPos} : null
    }),
    injectHand(hand) {
      simulatedHand = hand;
      if (!enabled) {
        enabled = true;
        suspended = false;
        pipEl.hidden = false;
        setStatus('🖐 移动光标 · ✊ 握拳确定');
        updateToggleUi();
      }
      if (!rafId && !suspended) {
        lastFrameMs = 0;
        rafId = requestAnimationFrame(loop);
      }
    },
    clearSimulatedHand() {
      simulatedHand = null;
    }
  };

  if (typeof window !== 'undefined') {
    window.__gestureCursor = api;
  }

  return api;
}
