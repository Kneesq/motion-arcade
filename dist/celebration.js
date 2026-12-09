// Celebratory fireworks, tumbling confetti, and curling ribbons rendered on the finish screen.
const palette = ['#ffd84d', '#ff6fa8', '#6ce5ff', '#a8ff60', '#c78dff', '#ff9b54', '#ffffff'];
const tau = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);

let raf = 0;
let activeCanvas = null;
let state = null;

function spawnRocket(s, x) {
  const col = palette[Math.floor(Math.random() * (palette.length - 1))];
  const col2 = palette[Math.floor(Math.random() * (palette.length - 1))];
  s.rockets.push({
    x: x ?? rand(0.12, 0.88),
    y: 1.04,
    vx: rand(-0.08, 0.08),
    vy: rand(-1.05, -0.78),
    targetY: rand(0.14, 0.44),
    color: col,
    color2: col2,
    trail: []
  });
}

function burstFirework(s, x, y, color, color2) {
  const ringCount = 34 + Math.floor(Math.random() * 14);
  const style = Math.floor(Math.random() * 3);
  for (let i = 0; i < ringCount; i++) {
    const angle = (tau * i) / ringCount + rand(-0.07, 0.07);
    const speed = style === 1
      ? (i % 2 === 0 ? rand(0.24, 0.34) : rand(0.11, 0.19))
      : rand(0.12, 0.34);
    const life = rand(0.85, 1.45);
    s.sparks.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      color: i % 3 === 0 ? '#ffffff' : (i % 2 === 0 ? color : color2),
      size: rand(2.2, 4.4),
      life, maxLife: life,
      star: style === 2 && i % 3 === 0,
      phase: rand(0, tau)
    });
  }
  s.flashes.push({x, y, color, life: 0.28, maxLife: 0.28});
}

function spawnConfetti(s, burstY = -0.05) {
  const ribbon = Math.random() < 0.32;
  s.confetti.push({
    x: rand(0.02, 0.98),
    y: burstY + rand(-0.18, 0.04),
    vx: rand(-0.09, 0.09),
    vy: rand(0.12, 0.28),
    w: ribbon ? rand(5, 8) : rand(7, 13),
    h: ribbon ? rand(18, 30) : rand(5, 9),
    rot: rand(0, tau),
    vrot: rand(-6, 6),
    flip: rand(0, tau),
    vflip: rand(4, 10),
    sway: rand(1.8, 3.6),
    phase: rand(0, tau),
    color: palette[Math.floor(Math.random() * (palette.length - 1))],
    ribbon
  });
}

function drawMiniStar(ctx, x, y, r, rot, color) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : r * 0.35;
    const a = rot + (Math.PI * i) / 4;
    const px = x + Math.cos(a) * rad;
    const py = y + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

export function stopCelebration() {
  if (raf) {
    cancelAnimationFrame(raf);
    raf = 0;
  }
  if (activeCanvas) {
    const ctx = activeCanvas.getContext('2d');
    ctx?.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
    activeCanvas.hidden = true;
    activeCanvas = null;
  }
  state = null;
}

export function startCelebration(canvas, {victory = true} = {}) {
  stopCelebration();
  if (!canvas) return;
  activeCanvas = canvas;
  canvas.hidden = false;
  const ctx = canvas.getContext('2d');
  state = {
    elapsed: 0,
    last: 0,
    nextRocket: 0.15,
    rockets: [],
    sparks: [],
    flashes: [],
    confetti: [],
    victory
  };
  // Immediate celebratory firework salvo & shower of confetti ribbons!
  burstFirework(state, 0.24, 0.28, '#ffd84d', '#ff6fa8');
  burstFirework(state, 0.76, 0.26, '#6ce5ff', '#c78dff');
  if (victory) burstFirework(state, 0.50, 0.20, '#a8ff60', '#ffd84d');
  const confettiCount = victory ? 85 : 50;
  for (let i = 0; i < confettiCount; i++) {
    spawnConfetti(state, rand(-0.25, 0.35));
  }

  const loop = now => {
    if (!state || activeCanvas !== canvas) return;
    const dt = state.last ? Math.min(0.05, (now - state.last) / 1000) : 0.016;
    state.last = now;
    state.elapsed += dt;

    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w && h) {
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Periodic firework rockets
      if (state.elapsed >= state.nextRocket && state.elapsed < 18) {
        spawnRocket(state);
        if (state.victory && Math.random() < 0.38) spawnRocket(state);
        state.nextRocket = state.elapsed + rand(0.55, 1.05);
      }

      // Update & draw rockets
      for (let i = state.rockets.length - 1; i >= 0; i--) {
        const r = state.rockets[i];
        r.trail.push({x: r.x, y: r.y});
        if (r.trail.length > 9) r.trail.shift();
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        r.vy += 0.42 * dt;
        ctx.save();
        ctx.lineCap = 'round';
        for (let k = 1; k < r.trail.length; k++) {
          const a = r.trail[k - 1], b = r.trail[k];
          ctx.strokeStyle = r.color;
          ctx.globalAlpha = (k / r.trail.length) * 0.85;
          ctx.lineWidth = 3 * (k / r.trail.length);
          ctx.beginPath();
          ctx.moveTo(a.x * w, a.y * h);
          ctx.lineTo(b.x * w, b.y * h);
          ctx.stroke();
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(r.x * w, r.y * h, 3, 0, tau);
        ctx.fill();
        ctx.restore();
        if (r.y <= r.targetY || r.vy >= -0.08) {
          burstFirework(state, r.x, r.y, r.color, r.color2);
          state.rockets.splice(i, 1);
        }
      }

      // Firework flash blooms
      for (let i = state.flashes.length - 1; i >= 0; i--) {
        const fl = state.flashes[i];
        fl.life -= dt;
        if (fl.life <= 0) { state.flashes.splice(i, 1); continue; }
        const t = fl.life / fl.maxLife;
        const rad = Math.min(w, h) * (0.14 * (1.2 - t * 0.6));
        ctx.save();
        const grad = ctx.createRadialGradient(fl.x * w, fl.y * h, 2, fl.x * w, fl.y * h, rad);
        grad.addColorStop(0, '#ffffffaa');
        grad.addColorStop(0.45, fl.color + '55');
        grad.addColorStop(1, fl.color + '00');
        ctx.globalAlpha = t * 0.7;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(fl.x * w, fl.y * h, rad, 0, tau);
        ctx.fill();
        ctx.restore();
      }

      // Update & draw firework sparks
      for (let i = state.sparks.length - 1; i >= 0; i--) {
        const sp = state.sparks[i];
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.vx *= Math.exp(-dt * 1.9);
        sp.vy = sp.vy * Math.exp(-dt * 1.4) + 0.28 * dt;
        sp.life -= dt;
        if (sp.life <= 0) { state.sparks.splice(i, 1); continue; }
        const f = sp.life / sp.maxLife;
        const twinkle = 0.65 + 0.35 * Math.sin(state.elapsed * 18 + sp.phase);
        ctx.save();
        ctx.globalAlpha = f * twinkle;
        if (sp.star) {
          drawMiniStar(ctx, sp.x * w, sp.y * h, sp.size * (0.7 + f * 0.7), state.elapsed * 5 + sp.phase, sp.color);
        } else {
          ctx.fillStyle = sp.color;
          ctx.beginPath();
          ctx.arc(sp.x * w, sp.y * h, sp.size * (0.45 + 0.55 * f), 0, tau);
          ctx.fill();
        }
        ctx.restore();
      }

      // Update & draw tumbling confetti and ribbons
      for (const c of state.confetti) {
        c.x += (c.vx + Math.sin(state.elapsed * c.sway + c.phase) * 0.045) * dt;
        c.y += c.vy * dt;
        c.rot += c.vrot * dt;
        c.flip += c.vflip * dt;
        if (c.y > 1.08) {
          c.y = -0.06;
          c.x = rand(0.02, 0.98);
        }
        ctx.save();
        ctx.translate(c.x * w, c.y * h);
        ctx.rotate(c.rot);
        const scaleX = Math.cos(c.flip);
        ctx.scale(scaleX, 1);
        ctx.fillStyle = c.color;
        ctx.globalAlpha = 0.92;
        if (c.ribbon) {
          ctx.beginPath();
          ctx.moveTo(-c.w * 0.5, -c.h * 0.5);
          ctx.quadraticCurveTo(c.w * 0.8, 0, -c.w * 0.5, c.h * 0.5);
          ctx.lineTo(c.w * 0.5, c.h * 0.5);
          ctx.quadraticCurveTo(c.w * 1.4, 0, c.w * 0.5, -c.h * 0.5);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillRect(-c.w * 0.5, -c.h * 0.5, c.w, c.h);
        }
        ctx.restore();
      }
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}
