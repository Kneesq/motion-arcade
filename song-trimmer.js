import {
  formatSongTime, getSongTrim, setSongTrim, clearSongTrim, normalizeTrim, onTrimChange
} from './song-library.js?v=8';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function fmtPrecise(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return mins + ':' + String(rem).padStart(2, '0');
}

export function mountSongTrimmer(container, {preview, onNotify, onSaved} = {}) {
  const root = document.createElement('div');
  root.className = 'de-trim';
  root.hidden = true;
  root.innerHTML =
    '<div class="de-trim-head">' +
      '<span class="de-trim-title">播放区间（拖动滑块选开始与结束）</span>' +
      '<span class="de-trim-summary"></span>' +
    '</div>' +
    '<div class="de-trim-track" aria-label="歌曲播放区间进度条">' +
      '<div class="de-trim-rail"></div>' +
      '<div class="de-trim-fill"></div>' +
      '<div class="de-trim-playhead" hidden></div>' +
      '<button type="button" class="de-trim-handle de-trim-start" role="slider" aria-label="开始时间" aria-valuemin="0">' +
        '<span class="de-trim-tip"></span>' +
      '</button>' +
      '<button type="button" class="de-trim-handle de-trim-end" role="slider" aria-label="结束时间" aria-valuemin="0">' +
        '<span class="de-trim-tip"></span>' +
      '</button>' +
    '</div>' +
    '<div class="de-trim-scale"><span class="de-trim-min">0:00</span><span class="de-trim-max">0:00</span></div>' +
    '<div class="de-trim-inputs">' +
      '<label>开始（秒）<input class="de-trim-start-in" type="number" min="0" step="0.5" inputmode="decimal"></label>' +
      '<label>结束（秒）<input class="de-trim-end-in" type="number" min="0" step="0.5" inputmode="decimal"></label>' +
    '</div>' +
    '<div class="de-trim-actions">' +
      '<button type="button" class="de-trim-play">▶ 试听区间</button>' +
      '<button type="button" class="de-trim-save">保存区间</button>' +
      '<button type="button" class="de-trim-reset">恢复全曲</button>' +
    '</div>';
  container.replaceChildren(root);

  const $ = sel => root.querySelector(sel);
  const summary = $('.de-trim-summary');
  const track = $('.de-trim-track');
  const fill = $('.de-trim-fill');
  const playhead = $('.de-trim-playhead');
  const startHandle = $('.de-trim-start');
  const endHandle = $('.de-trim-end');
  const startTip = startHandle.querySelector('.de-trim-tip');
  const endTip = endHandle.querySelector('.de-trim-tip');
  const maxLabel = $('.de-trim-max');
  const startInput = $('.de-trim-start-in');
  const endInput = $('.de-trim-end-in');
  const playBtn = $('.de-trim-play');
  const saveBtn = $('.de-trim-save');
  const resetBtn = $('.de-trim-reset');

  let currentSong = null;
  let fullDuration = 0;
  let trim = {start: 0, end: 0, fullDuration: 0, trimmed: false};
  let dragging = null;
  let clipPlaying = false;
  let rafId = 0;

  const listeners = [];
  function listen(el, type, fn, opts) {
    el.addEventListener(type, fn, opts);
    listeners.push(() => el.removeEventListener(type, fn, opts));
  }

  function updatePlayButton() {
    const active = preview && !preview.paused;
    playBtn.textContent = active ? '⏸ 暂停试听' : '▶ 试听区间';
  }

  function updatePlayhead() {
    if (!preview || !fullDuration || preview.paused && preview.currentTime <= 0.01) {
      playhead.hidden = true;
      return;
    }
    const pct = clamp((preview.currentTime / fullDuration) * 100, 0, 100);
    playhead.style.left = pct.toFixed(2) + '%';
    playhead.hidden = false;
  }

  function stopPlayheadLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function tickPlayhead() {
    stopPlayheadLoop();
    if (!preview || preview.paused) {
      updatePlayhead();
      updatePlayButton();
      return;
    }
    if ((clipPlaying || trim.trimmed) && preview.currentTime >= trim.end - 0.04) {
      preview.pause();
      clipPlaying = false;
      try { preview.currentTime = trim.start; } catch {}
      updatePlayhead();
      updatePlayButton();
      return;
    }
    updatePlayhead();
    rafId = requestAnimationFrame(tickPlayhead);
  }

  function render() {
    if (!currentSong || fullDuration <= 0) {
      root.hidden = true;
      stopPlayheadLoop();
      return;
    }
    root.hidden = false;
    const startPct = clamp((trim.start / fullDuration) * 100, 0, 100);
    const endPct = clamp((trim.end / fullDuration) * 100, 0, 100);
    fill.style.left = startPct.toFixed(2) + '%';
    fill.style.width = Math.max(0, endPct - startPct).toFixed(2) + '%';
    startHandle.style.left = startPct.toFixed(2) + '%';
    endHandle.style.left = endPct.toFixed(2) + '%';

    const clipLen = Math.max(0, trim.end - trim.start);
    summary.textContent = `${fmtPrecise(trim.start)} — ${fmtPrecise(trim.end)} · 共 ${formatSongTime(clipLen)}`;
    startTip.textContent = fmtPrecise(trim.start);
    endTip.textContent = fmtPrecise(trim.end);
    maxLabel.textContent = fmtPrecise(fullDuration);

    startHandle.setAttribute('aria-valuemax', String(Math.round(fullDuration * 10) / 10));
    startHandle.setAttribute('aria-valuenow', String(trim.start));
    startHandle.setAttribute('aria-valuetext', fmtPrecise(trim.start));
    endHandle.setAttribute('aria-valuemax', String(Math.round(fullDuration * 10) / 10));
    endHandle.setAttribute('aria-valuenow', String(trim.end));
    endHandle.setAttribute('aria-valuetext', fmtPrecise(trim.end));

    startInput.max = String(Math.round(fullDuration * 10) / 10);
    endInput.max = String(Math.round(fullDuration * 10) / 10);
    if (document.activeElement !== startInput) startInput.value = String(trim.start);
    if (document.activeElement !== endInput) endInput.value = String(trim.end);

    resetBtn.disabled = !trim.trimmed;
    updatePlayhead();
    updatePlayButton();
  }

  function persistTrim(announce = false) {
    if (!currentSong || fullDuration <= 0) return;
    const res = setSongTrim(currentSong.id, trim.start, trim.end, fullDuration);
    if (res) trim = {start: res.start, end: res.end, fullDuration: res.fullDuration, trimmed: res.trimmed};
    render();
    onSaved?.(trim);
    if (announce) {
      onNotify?.(
        trim.trimmed
          ? `✓ 已保存「${currentSong.name}」播放区间 ${fmtPrecise(trim.start)} — ${fmtPrecise(trim.end)}，下次打开自动沿用！`
          : `✓ 已保存「${currentSong.name}」为完整播放（0:00 — ${fmtPrecise(fullDuration)}）。`
      );
    }
  }

  function applyDragValue(which, rawSec) {
    if (!fullDuration) return;
    const minGap = Math.min(fullDuration, fullDuration >= 2 ? 1 : 0.5);
    const sec = Math.round(clamp(rawSec, 0, fullDuration) * 10) / 10;
    if (which === 'start') {
      const nextStart = Math.min(sec, trim.end - minGap);
      trim = normalizeTrim(nextStart, trim.end, fullDuration);
    } else {
      const nextEnd = Math.max(sec, trim.start + minGap);
      trim = normalizeTrim(trim.start, nextEnd, fullDuration);
    }
    render();
  }

  function secFromClientX(clientX) {
    const rect = track.getBoundingClientRect();
    if (!rect.width) return 0;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return ratio * fullDuration;
  }

  function seekPreviewTo(sec) {
    if (!preview || !preview.src || preview.readyState < 1) return;
    try { preview.currentTime = clamp(sec, 0, fullDuration); } catch {}
    updatePlayhead();
  }

  function startDrag(which, event) {
    if (!currentSong || fullDuration <= 0) return;
    event.preventDefault();
    dragging = which;
    const handle = which === 'start' ? startHandle : endHandle;
    handle.classList.add('is-dragging');
    try { track.setPointerCapture(event.pointerId); } catch {}
    applyDragValue(which, secFromClientX(event.clientX));
  }

  listen(startHandle, 'pointerdown', e => { e.stopPropagation(); startDrag('start', e); });
  listen(endHandle, 'pointerdown', e => { e.stopPropagation(); startDrag('end', e); });

  listen(track, 'pointerdown', e => {
    if (!currentSong || fullDuration <= 0) return;
    const sec = secFromClientX(e.clientX);
    const distStart = Math.abs(sec - trim.start);
    const distEnd = Math.abs(sec - trim.end);
    startDrag(distStart <= distEnd ? 'start' : 'end', e);
  });

  listen(track, 'pointermove', e => {
    if (!dragging) return;
    e.preventDefault();
    applyDragValue(dragging, secFromClientX(e.clientX));
  });

  function finishDrag(e) {
    if (!dragging) return;
    const which = dragging;
    dragging = null;
    startHandle.classList.remove('is-dragging');
    endHandle.classList.remove('is-dragging');
    try { track.releasePointerCapture(e.pointerId); } catch {}
    if (which === 'start') {
      seekPreviewTo(trim.start);
    } else if (preview && preview.readyState >= 1) {
      if (!preview.paused) seekPreviewTo(Math.max(trim.start, trim.end - 2));
      else if (preview.currentTime > trim.end) seekPreviewTo(trim.start);
    }
    persistTrim(false);
  }
  listen(track, 'pointerup', finishDrag);
  listen(track, 'pointercancel', finishDrag);

  function handleKey(which, e) {
    if (!currentSong || fullDuration <= 0) return;
    const step = e.shiftKey ? 5 : 1;
    let delta = 0;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -step;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = step;
    else return;
    e.preventDefault();
    const base = which === 'start' ? trim.start : trim.end;
    applyDragValue(which, base + delta);
    if (which === 'start') seekPreviewTo(trim.start);
    persistTrim(false);
  }
  listen(startHandle, 'keydown', e => handleKey('start', e));
  listen(endHandle, 'keydown', e => handleKey('end', e));

  listen(startInput, 'change', () => {
    if (!currentSong || fullDuration <= 0) return;
    const val = Number(startInput.value);
    if (!Number.isFinite(val)) { startInput.value = String(trim.start); return; }
    applyDragValue('start', val);
    seekPreviewTo(trim.start);
    persistTrim(false);
  });

  listen(endInput, 'change', () => {
    if (!currentSong || fullDuration <= 0) return;
    const val = Number(endInput.value);
    if (!Number.isFinite(val)) { endInput.value = String(trim.end); return; }
    applyDragValue('end', val);
    if (preview && preview.readyState >= 1 && preview.currentTime > trim.end) seekPreviewTo(trim.start);
    persistTrim(false);
  });

  listen(playBtn, 'click', async () => {
    if (!preview || !currentSong) return;
    if (!preview.paused) {
      clipPlaying = false;
      preview.pause();
      updatePlayButton();
      return;
    }
    if (!preview.src) return;
    if (preview.readyState < 1) {
      preview.preload = 'auto';
      preview.load();
      await new Promise(resolve => {
        let timer = 0;
        const done = () => {
          if (timer) { clearTimeout(timer); timer = 0; }
          preview.removeEventListener('loadedmetadata', done);
          preview.removeEventListener('canplay', done);
          preview.removeEventListener('error', done);
          resolve();
        };
        preview.addEventListener('loadedmetadata', done, {once: true});
        preview.addEventListener('canplay', done, {once: true});
        preview.addEventListener('error', done, {once: true});
        timer = setTimeout(done, 4000);
      });
    }
    if (!currentSong) return;
    try { preview.currentTime = trim.start; } catch {}
    clipPlaying = true;
    try {
      await preview.play();
      tickPlayhead();
    } catch {
      clipPlaying = false;
      onNotify?.('请再点一次「试听区间」以允许播放音频。');
    }
    updatePlayButton();
  });

  listen(saveBtn, 'click', () => {
    persistTrim(true);
  });

  listen(resetBtn, 'click', () => {
    if (!currentSong || fullDuration <= 0) return;
    clearSongTrim(currentSong.id);
    trim = normalizeTrim(0, fullDuration, fullDuration);
    seekPreviewTo(0);
    render();
    onSaved?.(trim);
    onNotify?.(`已恢复「${currentSong.name}」完整播放区间。`);
  });

  if (preview) {
    listen(preview, 'play', () => {
      if (trim.trimmed && (preview.currentTime < trim.start - 0.1 || preview.currentTime >= trim.end - 0.05)) {
        try { preview.currentTime = trim.start; } catch {}
      }
      tickPlayhead();
    });
    listen(preview, 'pause', () => {
      clipPlaying = false;
      stopPlayheadLoop();
      updatePlayhead();
      updatePlayButton();
    });
    listen(preview, 'ended', () => {
      clipPlaying = false;
      stopPlayheadLoop();
      updatePlayhead();
      updatePlayButton();
    });
    listen(preview, 'timeupdate', () => {
      if ((clipPlaying || trim.trimmed) && !preview.paused && preview.currentTime >= trim.end - 0.04) {
        preview.pause();
        clipPlaying = false;
        try { preview.currentTime = trim.start; } catch {}
      }
      updatePlayhead();
    });
    listen(preview, 'loadedmetadata', () => {
      if (!currentSong) return;
      if (Number.isFinite(preview.duration) && preview.duration > 0.15) {
        fullDuration = preview.duration;
        trim = getSongTrim(currentSong, fullDuration);
        render();
      }
    });
  }

  const unsubTrim = onTrimChange(changedId => {
    if (!currentSong || (changedId && changedId !== currentSong.id)) return;
    if (dragging) return;
    trim = getSongTrim(currentSong, fullDuration);
    render();
  });
  listeners.push(unsubTrim);

  function setSong(record) {
    const prevId = currentSong?.id || '';
    currentSong = record || null;
    if (!currentSong) {
      fullDuration = 0;
      trim = {start: 0, end: 0, fullDuration: 0, trimmed: false};
      clipPlaying = false;
      stopPlayheadLoop();
      render();
      return;
    }
    const metaDur = preview && prevId === currentSong.id && Number.isFinite(preview.duration) && preview.duration > 0.15
      ? preview.duration : 0;
    fullDuration = metaDur || Number(currentSong.duration) || 0;
    trim = getSongTrim(currentSong, fullDuration);
    render();
  }

  function unmount() {
    stopPlayheadLoop();
    listeners.forEach(off => off());
    container.replaceChildren();
  }

  return {setSong, unmount, getTrim: () => ({...trim})};
}
