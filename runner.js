import {polygon, ellipse, panel} from './canvas-shapes.js';
import {scenes, createScenery, horizonScene, drawRoadside, updateAmbientAnimals, drawAmbientAnimals, drawAnimalSprite} from './runner-world.js?v=4';
import {renderRunner3D, preloadRunnerVisionWorld, disposeRunner3D, isVisionPcgEnv} from './runner-3d.js?v=1';

// Camera gestures and touch input use the same player IDs and scoring windows.
const ink = '#343044';
const paper = '#fffdf3';
const playerColors = ['#d5f75a', '#ffac91', '#91d8ff', '#dcafff'];
const tau = 2 * Math.PI;
const clamp = (number, min, max) => Math.min(max, Math.max(min, number));
const font = (size, weight = 700) => `${weight} ${size}px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;

function label(ctx, value, x, y, size, color = ink, align = 'left', weight = 700) {
  ctx.font = font(size, weight);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

const actionLabels = {left:'向左移', right:'向右移', jump:'跳起来', duck:'蹲下来'};
const envIndex = {
  sky: 0, forest: 1, ocean: 2, minion: 3, meadow: 4,
  vpcg_valley: 5, vpcg_dark: 6, vpcg_frost: 7, vpcg_lava: 8
};
const gateOrders = [
  ['jump','duck','jump','duck','duck','jump','jump','duck','duck','jump','duck','jump'],
  ['duck','jump','duck','jump','jump','duck','duck','jump','jump','duck','jump','duck']
];
const rounds = 12;
const RUNNER_Z = 0.42;
let game;

function newPlayer(id) {
  return {id, score:0, gates:0, coins:0, stars:0, note:null, lean:0, head:0,
    liveJump:0, liveDuck:0, triad:null,
    moves:{left:-Infinity, right:-Infinity, jump:-Infinity, duck:-Infinity}};
}

function laneSegments(count) {
  const n = Math.max(1, count);
  if (n === 1) return [{left: -0.96, right: 0.96, center: 0}];
  const total = 1.92;
  const gap = n === 2 ? 0.14 : n === 3 ? 0.10 : 0.08;
  const segW = (total - gap * (n - 1)) / n;
  return Array.from({length: n}, (_, i) => {
    const left = -0.96 + i * (segW + gap);
    const right = left + segW;
    return {left, right, center: (left + right) / 2};
  });
}

function spawnDebris(c, seg, worldY, kind, visual) {
  const theme = scenes[c.scene];
  const palette = visual === 'rock'
    ? ['#7a7284', '#a39bb0', '#585064']
    : visual === 'animal'
      ? ['#ffe05c', '#fff4cc', theme.accent]
      : [theme.wood, theme.accent, '#f6dfad'];
  const span = seg.right - seg.left;
  if (visual === 'fence') {
    // Two larger broken middle fence-rail chunks flying left & right as the runner crashes through.
    for (const side of [-1, 1]) {
      for (let row = 0; row < 2; row++) {
        c.debris.push({
          z: RUNNER_Z - 0.02 + (Math.random() - 0.5) * 0.08,
          offset: seg.center + side * span * 0.09,
          y: (row === 0 ? 0.46 : 0.22) + (Math.random() - 0.5) * 0.05,
          vx: side * (1.15 + Math.random() * 0.65),
          vy: 1.05 + Math.random() * 0.65,
          vz: -1.15 - Math.random() * 0.55,
          size: 0.038 + Math.random() * 0.012,
          rot: side * (0.2 + Math.random() * 0.3),
          vrot: side * (6.5 + Math.random() * 5),
          color: row === 0 ? theme.accent : theme.wood,
          life: 0.9,
          maxLife: 0.9,
          chunk: true,
          side
        });
      }
    }
  }
  for (let i = 0; i < 14; i++) {
    const spread = (Math.random() - 0.5) * span * (visual === 'fence' ? 0.58 : 0.95);
    c.debris.push({
      z: RUNNER_Z + (Math.random() - 0.5) * 0.14,
      offset: seg.center + spread,
      y: worldY + (Math.random() - 0.5) * 0.26,
      vx: (Math.random() - 0.5) * 1.8 + Math.sign(spread || 1) * (visual === 'fence' ? 0.6 : 0),
      vy: 0.9 + Math.random() * 1.45,
      vz: -0.9 + Math.random() * 1.1,
      size: 0.020 + Math.random() * 0.024,
      rot: Math.random() * tau,
      vrot: (Math.random() - 0.5) * 15,
      color: palette[i % palette.length],
      life: 0.85,
      maxLife: 0.85,
      rock: visual === 'rock'
    });
  }
}

function makeCourse(ids, variant, scene) {
  const course = {
    ids, variant, scene, index:0, cleared:0, stage:0, scenery:createScenery(), done:false,
    distance:variant * 1.6, speed:4.6, stopEvent:null, stopEventDone:false, debris:[]
  };
  nextEvents(course, 0);
  return course;
}

function nextEvents(c, start) {
  const slot = c.index % 4;
  const timing = [0,.24,-.17,.08][(slot + 2*c.variant) % 4];
  c.stage = Math.floor(c.index / 4);
  c.start = start;
  c.gateAt = start + 4.55 - .18*c.stage + timing;
  c.pickAt = start + 2.02 + .12*c.variant + .45*timing;
  c.kind = gateOrders[c.variant][c.index];
  const star = (c.index + c.variant) % 2 === 1;
  c.pick = {star, move:star ? 'jump' : null, lane:0};
  c.pickResult = null;
  c.gateResult = null;
}

function active(player, move, age) {
  return age - player.moves[move] < (move === 'jump' ? .85 : .72);
}

function lane(player, age) {
  const left = active(player,'left',age), right = active(player,'right',age);
  if (left && right) return Math.sign(player.moves.right - player.moves.left);
  return Number(right) - Number(left);
}

function matches(player, move, age) {
  if (!move) return true;
  if (move === 'left') return lane(player,age) === -1;
  if (move === 'right') return lane(player,age) === 1;
  return active(player,move,age);
}

function scoreEvent(s, c, pickup) {
  const move = pickup ? c.pick.move : c.kind;
  const points = pickup ? (c.pick.star ? 10 : 5) : 15;
  const amountKey = pickup ? (c.pick.star ? 'stars' : 'coins') : 'gates';
  const winners = [];
  const broken = [];
  const segs = laneSegments(c.ids.length);
  c.ids.forEach((id, idx) => {
    const player = s.players[id];
    if (matches(player,move,s.age)) {
      player.score += points;
      player[amountKey]++;
      player.note = {at:s.age, label:'+' + points, yes:true};
      winners.push(id);
      if (pickup) s.onSfx?.(c.pick.star ? 'star' : 'coin', id);
    } else {
      player.note = {at:s.age, label: pickup ? '错过' : (c.kind === 'jump' ? '冲破栅栏' : '撞碎'), yes:false};
      if (!pickup) {
        broken.push(id);
        spawnDebris(c, segs[idx], c.kind === 'duck' ? 1.05 : 0.34, c.kind, c.kind === 'jump' ? 'fence' : 'gate');
      }
    }
  });
  const event = {at:s.age, winners, broken};
  if (pickup) {
    c.pickResult = event;
  } else {
    c.gateResult = event;
    if (winners.length) c.cleared++;
  }
  if (!pickup) {
    if (broken.length) s.onSfx?.('miss');
    if (winners.length) s.onSfx?.('clear');
  }
}

const stopWaves = [
  {kind:'duck', visual:'rock', label:'飞石来袭'},
  {kind:'jump', visual:'animal', label:'动物冲来'},
  {kind:'duck', visual:'animal', label:'飞兽俯冲'},
  {kind:'jump', visual:'rock', label:'滚石来袭'}
];

function startStopWave(c, age, wave) {
  const spec = stopWaves[(wave + c.variant) % stopWaves.length];
  const animals = scenes[c.scene].animals;
  c.stopEvent = {
    wave, total: stopWaves.length, start: age, at: age + (wave === 0 ? 3.1 : 2.55),
    kind: spec.kind, visual: spec.visual, label: spec.label,
    animal: animals[(wave + c.variant) % animals.length], result: null
  };
}

function scoreStopEvent(s, c) {
  const ev = c.stopEvent;
  const winners = [];
  const broken = [];
  const segs = laneSegments(c.ids.length);
  c.ids.forEach((id, idx) => {
    const player = s.players[id];
    if (matches(player, ev.kind, s.age)) {
      player.score += 15;
      player.gates++;
      player.note = {at:s.age, label:'+15', yes:true};
      winners.push(id);
    } else {
      player.note = {at:s.age, label:'击碎', yes:false};
      broken.push(id);
      spawnDebris(c, segs[idx], ev.kind === 'duck' ? 1.04 : 0.28, ev.kind, ev.visual);
    }
  });
  ev.result = {at:s.age, winners, broken};
  if (broken.length) s.onSfx?.('miss');
  if (winners.length) s.onSfx?.('clear');
}

function progressCourse(s,c) {
  if (c.done) return;
  if (c.stopEvent) {
    const ev = c.stopEvent;
    if (!ev.result && s.age >= ev.at + .04) scoreStopEvent(s, c);
    if (ev.result && s.age >= ev.at + .92) {
      if (ev.wave + 1 < ev.total) startStopWave(c, s.age, ev.wave + 1);
      else {
        c.stopEvent = null;
        c.stopEventDone = true;
        c.index++;
        nextEvents(c, s.age);
      }
    }
    return;
  }
  if (!c.pickResult && s.age >= c.pickAt + .04) scoreEvent(s,c,true);
  if (!c.gateResult && s.age >= c.gateAt + .03) scoreEvent(s,c,false);
  const lastInScene = c.index % 4 === 3;
  if (!c.gateResult || s.age < c.gateAt + (lastInScene ? 1.3 : .85)) return;
  if (c.index === rounds-1 || (!s.versus && lastInScene && c.cleared < 2)) {
    c.done = true;
    return;
  }
  if (c.index === 5 && !c.stopEventDone) {
    startStopWave(c, s.age, 0);
    return;
  }
  c.index++;
  if (lastInScene) c.cleared = 0;
  nextEvents(c,s.age);
}

function finish(s) {
  s.finished = true;
  const scores = s.players.map(p=>p.score);
  const stats = s.players.map(({score,gates,coins,stars})=>({score,gates,coins,stars}));
  const track = s.courses[0];
  const tie = s.versus && scores[0] === scores[1];
  s.onSfx?.('finish');
  s.onFinish?.(scores, {
    mode:s.versus ? 'versus' : 'coop', completed:s.versus || track.cleared >= 2,
    stageName:scenes[track.scene].name, starLabel:track.scene===3?'香蕉':'星星', cleared:track.cleared, stats,
    winner:s.versus && !tie ? Number(scores[1]>scores[0]) : null, tie
  });
}

function stroke(ctx, coordinates, width, color) {
  ctx.lineWidth=width;
  ctx.lineCap='round';
  ctx.lineJoin='round';
  ctx.strokeStyle=color;
  ctx.beginPath();
  ctx.moveTo(...coordinates[0]);
  for (const point of coordinates.slice(1)) ctx.lineTo(...point);
  ctx.stroke();
}

function smile(ctx,x,y,size, sleepy=false) {
  if (size < 4) return;
  for (const sign of [-1,1]) {
    const ex=x+sign*size*.29;
    if (sleepy) stroke(ctx,[[ex-size*.07,y],[ex,y+size*.035],[ex+size*.07,y]],size*.045,'#624b5b');
    else ellipse(ctx,ex,y,size*.054,size*.09,'#624b5b');
    ellipse(ctx,x+sign*size*.44,y+size*.13,size*.09,size*.044,'#ed9f9e');
  }
  ctx.beginPath();
  ctx.moveTo(x-size*.095,y+size*.14);
  ctx.quadraticCurveTo(x,y+size*.25,x+size*.095,y+size*.14);
  ctx.lineWidth=Math.max(.8,size*.044);ctx.strokeStyle='#775361';ctx.stroke();
}

function starShape(ctx,x,y,r,fill,outline,angle=0) {
  const vertices=[];
  for (let i=0;i<10;i++) {
    const a=-Math.PI/2+i*Math.PI/5+angle;
    const size=r*(i%2===0 ? 1 : .53);
    vertices.push([x+Math.cos(a)*size,y+Math.sin(a)*size]);
  }
  ctx.lineJoin='round';
  polygon(ctx,vertices,fill,outline);
}

function bananaShape(ctx, x, y, r, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(r / 32, r / 32);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-22, 12);
  ctx.quadraticCurveTo(-8, -22, 22, -26);
  ctx.quadraticCurveTo(28, -27, 26, -18);
  ctx.quadraticCurveTo(10, 4, 14, 18);
  ctx.quadraticCurveTo(14, 28, -2, 24);
  ctx.quadraticCurveTo(-24, 20, -22, 12);
  ctx.closePath();
  ctx.fillStyle = '#ffe047';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#9e741e';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-10, 8);
  ctx.quadraticCurveTo(-2, -10, 16, -18);
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = '#fff8bd';
  ctx.stroke();
  // Banana stem
  ctx.beginPath();
  ctx.moveTo(21, -25);
  ctx.lineTo(27, -31);
  ctx.lineTo(31, -25);
  ctx.lineTo(25, -20);
  ctx.closePath();
  ctx.fillStyle = '#6b4d2a';
  ctx.fill();
  ctx.restore();
}

function projection(w,h,c,age,player) {
  const head=player?.head ?? 0;
  const jumpAmt=Math.max(0,-head);
  const duckAmt=Math.max(0,head);
  const runRatio=clamp((c.speed ?? 4.6) / 4.6, 0, 1.2);
  // Locked camera: the track never bobs, sways or pans while running.
  // Jumps, ducks and leans are shown by the runner on the track instead.
  const horizon=h*.43;
  const halfRoad=w*.72;
  const camY=1.0;
  const project=(z,offset=0,worldY=0)=>{
    const scale=1/(1+Math.max(-.42,z)*1.04);
    return {
      x:w*.5+scale*halfRoad*offset,
      y:horizon+scale*(h-horizon)*1.09*(camY-worldY),
      scale
    };
  };
  return {horizon,project,vanishingX:w*.5,camY,jumpAmt,duckAmt,runRatio};
}

function band(ctx,project,a,b,left,right,color) {
  const p=project(a,left),q=project(a,right),r=project(b,right),t=project(b,left);
  polygon(ctx,[[p.x,p.y],[q.x,q.y],[r.x,r.y],[t.x,t.y]],color);
}

function road(ctx,w,h,c,age,view) {
  const theme=scenes[c.scene],project=view.project;
  const surface=theme.road;
  const baseLeft=project(29,-1),baseRight=project(29,1);
  polygon(ctx,[[view.vanishingX,view.horizon],[baseRight.x,baseRight.y],[baseLeft.x,baseLeft.y]],surface[0]);
  const distance=c.distance;
  const phase=distance%1;
  for(let i=30;i>=-1;i--) {
    const a=Math.max(-.42,i-phase), b=i+1-phase;
    if(b<=a) continue;
    const index=Math.floor(distance)+i;
    const shade=Math.abs(index%2);
    band(ctx,project,a,b,-1,1,surface[shade]);
    for(const sign of [-1,1]) {
      band(ctx,project,a,b,sign*.97,sign*1.04,theme.edge[shade]);
      if(c.scene===0) band(ctx,project,a,b,sign*1.04,sign*1.07,theme.edge[1-shade]);
    }
    if (c.ids.length > 1 && shade === 0) {
      const segs = laneSegments(c.ids.length);
      for (let d = 0; d < segs.length - 1; d++) {
        const mid = (segs[d].right + segs[d + 1].left) * 0.5;
        band(ctx, project, a, b, mid - 0.015, mid + 0.015, theme.line);
      }
    }
  }
  drawRoadside(ctx,w,h,c,age,view,distance);
  drawAmbientAnimals(ctx,w,h,c,age,view);
}

function toyRail(ctx,x,y,w,h,theme) {
  ctx.lineWidth=Math.max(1,h*.055);
  panel(ctx,x,y + h * .10,w,h,h*.38,theme.wood);
  const railGrad = ctx.createLinearGradient(x, y, x, y + h * .9);
  railGrad.addColorStop(0, '#fff2c2');
  railGrad.addColorStop(0.24, theme.accent);
  railGrad.addColorStop(1, theme.wood);
  panel(ctx,x,y,w,h*.88,h*.36,railGrad);
  for(let i=1;i<8;i++) {
    ellipse(ctx,x+i*w/8,y+h*.40,h*.19,h*.18,i%2?'#fff0b9':'#fff4e8');
  }
  panel(ctx,x+w*.045,y+h*.10,w*.24,h*.14,h*.07,'rgba(255,250,232,0.78)');
}

function jaggedBrokenRail(ctx, x, y, w, h, side, theme) {
  // side === -1: left half (jagged fracture on right end); side === 1: right half (jagged on left end)
  const jag = Math.min(w * 0.28, h * 0.85);
  const pts = side < 0
    ? [
        [x, y], [x + w, y],
        [x + w - jag * 0.65, y + h * 0.30], [x + w + jag * 0.25, y + h * 0.56],
        [x + w - jag * 0.5, y + h * 0.82], [x + w - jag * 0.12, y + h],
        [x, y + h]
      ]
    : [
        [x, y], [x + w, y], [x + w, y + h],
        [x + jag * 0.12, y + h], [x + jag * 0.5, y + h * 0.82],
        [x - jag * 0.25, y + h * 0.56], [x + jag * 0.65, y + h * 0.30]
      ];
  ctx.lineWidth = Math.max(1, h * 0.08);
  polygon(ctx, pts, theme.accent, theme.wood);
  // Exposed pale wood splinters along the jagged break edge
  const edgePts = side < 0 ? pts.slice(1, 6) : [pts[0], pts[6], pts[5], pts[4], pts[3]];
  stroke(ctx, edgePts, Math.max(1.5, h * 0.18), '#f6dfad');
}

function drawFencePicket(ctx, x, topY, picketW, h, theme) {
  const tip = Math.min(picketW * 0.55, h * 0.18);
  const pg = ctx.createLinearGradient(x, topY, x + picketW, topY);
  pg.addColorStop(0, '#c9935f');
  pg.addColorStop(0.45, theme.wood);
  pg.addColorStop(1, '#4a2c16');
  polygon(ctx, [
    [x, topY + tip],
    [x + picketW * 0.5, topY],
    [x + picketW, topY + tip],
    [x + picketW, topY + h],
    [x, topY + h]
  ], pg, ink);
  panel(ctx, x + picketW * 0.20, topY + tip + h * 0.04, picketW * 0.22, Math.max(2, h * 0.76), picketW * 0.1, 'rgba(255, 224, 184, 0.72)');
}

function drawGateSegment(ctx, w, h, c, view, z, seg, broken, breakAge, playerId, showTag) {
  const unit = Math.min(w, h), theme = scenes[c.scene];
  const topY = c.kind === 'jump' ? .54 : 1.38;
  const l = view.project(z, seg.left, 0), r = view.project(z, seg.right, 0);
  const lt = view.project(z, seg.left, topY);
  const scale = l.scale, width = r.x - l.x;
  const height = Math.max(4, l.y - lt.y);
  const thickness = Math.max(3, unit * scale * (c.kind === 'duck' ? .13 : .085));

  if (broken) {
    const t = clamp(breakAge / 0.30, 0, 1);
    const kick = 1 - (1 - t) * (1 - t);
    if (c.kind === 'jump') {
      // Fence crashed through: splits cleanly in half (碎裂一半) with jagged edges kicking outward!
      const halfW = width * 0.35;
      const midPt = view.project(z, seg.center, .26);
      const midRelY = midPt.y - l.y;
      const topRelY = lt.y - l.y;
      const picketW = Math.max(3, thickness * 0.44);
      for (const side of [-1, 1]) {
        const pivotX = side < 0 ? l.x + thickness * 0.28 : r.x - thickness * 0.28;
        ctx.save();
        ctx.translate(pivotX + side * width * 0.08 * kick, l.y);
        ctx.rotate(side * (0.12 + kick * 0.44));
        const rx = side < 0 ? -thickness * 0.28 : -halfW + thickness * 0.28;
        // Remaining outer post + 1 intact picket on this broken half
        drawFencePicket(ctx, side < 0 ? rx + thickness * 0.06 : rx + halfW - picketW - thickness * 0.06, topRelY - thickness * 0.12, picketW, height + thickness * 0.12, theme);
        const innerPicketX = side < 0 ? rx + halfW * 0.56 : rx + halfW * 0.44 - picketW;
        drawFencePicket(ctx, innerPicketX, topRelY + height * 0.06, picketW * 0.88, height * 0.94, theme);
        // Jagged broken top and bottom rails (half shattered away in the middle!)
        jaggedBrokenRail(ctx, rx, topRelY, halfW, thickness, side, theme);
        jaggedBrokenRail(ctx, rx, midRelY, halfW, thickness * 0.74, side, theme);
        ctx.restore();
      }
      // Crisp comic impact starburst right at the broken center
      if (breakAge < 0.20) {
        const burst = 1 - breakAge / 0.20;
        const cx = (l.x + r.x) * 0.5, cy = (lt.y + l.y) * 0.5;
        ctx.save();
        ctx.globalAlpha = burst;
        for (let i = 0; i < 8; i++) {
          const ang = (tau * i) / 8 + 0.2;
          const r0 = height * (0.14 + (1 - burst) * 0.25);
          const r1 = height * (0.48 + (1 - burst) * 0.42);
          stroke(ctx, [
            [cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0],
            [cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1]
          ], Math.max(2, thickness * 0.22 * burst), i % 2 ? '#fff4b8' : '#ffd06b');
        }
        ctx.restore();
      }
      return;
    }
    // Overhead duck barrier shattered: jagged outer stumps + broken side stubs
    const stubW = width * 0.26;
    const stumpH = height * 0.34;
    for (const side of [-1, 1]) {
      const pivotX = side < 0 ? l.x + thickness * 0.2 : r.x - thickness * 0.2;
      ctx.save();
      ctx.translate(pivotX + side * width * 0.05 * kick, l.y);
      ctx.rotate(side * (0.08 + kick * 0.24));
      panel(ctx, -thickness * 0.2, -stumpH, thickness * 0.40, stumpH, thickness * 0.12, theme.wood);
      const rx = side < 0 ? -thickness * 0.2 : -stubW + thickness * 0.2;
      jaggedBrokenRail(ctx, rx, lt.y - l.y, stubW, thickness * 0.9, side, theme);
      ctx.restore();
    }
    return;
  }

  ellipse(ctx, (l.x + r.x) / 2, l.y, width * .52, Math.max(.6, unit * .022 * scale), 'rgba(83,65,77,.2)');
  if (c.kind === 'jump') {
    // Intact wooden picket fence (栅栏): vertical pickets + outer posts + two horizontal rails
    const picketCount = width > 90 ? 7 : 5;
    const picketW = Math.max(3, Math.min(thickness * 0.46, (width / picketCount) * 0.38));
    for (let i = 0; i < picketCount; i++) {
      const px = l.x + ((r.x - l.x - picketW) * i) / (picketCount - 1);
      drawFencePicket(ctx, px, lt.y - thickness * 0.14, picketW, height + thickness * 0.14, theme);
    }
    toyRail(ctx, l.x, lt.y, width, thickness, theme);
    const mid = view.project(z, seg.center, .26);
    toyRail(ctx, l.x, mid.y, width, thickness * .74, theme);
    const badgeW = Math.min(width * .72, Math.max(36, height * .95));
    const badgeH = Math.max(9, thickness * .84);
    panel(ctx, (l.x + r.x - badgeW) * .5, lt.y - badgeH * .48, badgeW, badgeH, badgeH * .35, '#e9f9b8', theme.wood);
    const tag = showTag ? `P${playerId + 1} ↑跳` : '↑ 跳起';
    label(ctx, tag, (l.x + r.x) * .5, lt.y - badgeH * .48 + badgeH * .5, Math.max(8, badgeH * .58), ink, 'center', 850);
    return;
  }

  for (const x of [l.x + thickness * .14, r.x - thickness * .54]) {
    panel(ctx, x, lt.y, thickness * .40, height, thickness * .16, theme.wood);
    panel(ctx, x + thickness * .09, lt.y + height * .06, thickness * .08, height * .84, thickness * .04, '#f3c9a1');
  }
  toyRail(ctx, l.x, lt.y, width, thickness, theme);
  if (c.kind === 'duck') {
    const mid = view.project(z, seg.center, .84);
    const barH = Math.max(thickness, mid.y - lt.y);
    toyRail(ctx, l.x, mid.y - thickness * .6, width, thickness * .92, theme);
    const badgeW = Math.min(width * .72, Math.max(36, barH * 1.35));
    const badgeH = Math.max(10, thickness * .92);
    panel(ctx, (l.x + r.x - badgeW) * .5, lt.y + barH * .2, badgeW, badgeH, badgeH * .35, '#fff4cf', theme.wood);
    const tag = showTag ? `P${playerId + 1} ↓蹲` : '↓ 蹲下';
    label(ctx, tag, (l.x + r.x) * .5, lt.y + barH * .2 + badgeH * .5, Math.max(8, badgeH * .58), ink, 'center', 850);
  }
}

function gate(ctx,w,h,c,view,age) {
  const z = RUNNER_Z + (c.gateAt - age) * 2.25;
  if (z < -.36) return;
  const segs = laneSegments(c.ids.length);
  const brokenIds = c.gateResult?.broken || [];
  const breakAge = c.gateResult ? Math.max(0, age - c.gateResult.at) : 0;
  segs.forEach((seg, idx) => {
    const playerId = c.ids[idx];
    drawGateSegment(ctx, w, h, c, view, z, seg, brokenIds.includes(playerId), breakAge, playerId, c.ids.length > 1);
  });
}

function pickup(ctx,w,h,c,view,age) {
  if(c.pickResult) return;
  const z = RUNNER_Z + (c.pickAt - age) * 1.82;
  if (z < -.32) return;
  const worldY=c.pick.star ? 1.05 : .38;
  const segs = laneSegments(c.ids.length);
  const sizeScale = c.ids.length === 1 ? 1 : c.ids.length === 2 ? 0.82 : 0.66;
  const isMinion = c.scene === 3;
  segs.forEach((seg, idx) => {
    const ground=view.project(z, seg.center, 0);
    const point=view.project(z, seg.center, worldY);
    const radius=Math.min(w,h)*.13*sizeScale*point.scale;
    const y=point.y;
    const tilt=Math.sin(age*4.5 + idx)*.11;
    ellipse(ctx,ground.x,ground.y,radius*.80,radius*.17,'rgba(114,80,63,.18)');
    ctx.lineWidth=Math.max(1.1,radius*.085);
    if(c.pick.star) {
      if (isMinion) {
        bananaShape(ctx, point.x, y, radius * 1.25, tilt);
      } else {
        const starGrad = ctx.createRadialGradient(point.x - radius * .3, y - radius * .35, radius * .08, point.x, y, radius * 1.15);
        starGrad.addColorStop(0, '#fffce0');
        starGrad.addColorStop(0.45, '#ffe066');
        starGrad.addColorStop(1, '#d98a18');
        starShape(ctx,point.x,y+radius*.13,radius*1.12,'#bd7624','#8c5216',tilt);
        starShape(ctx,point.x,y,radius*1.12,starGrad,'#ad6c20',tilt);
        smile(ctx,point.x,y,radius*.87);
      }
    } else {
      const half=radius*(.70+.14*Math.cos(age*5+idx));
      const coinGrad = ctx.createRadialGradient(point.x - half * .32, y - radius * .35, radius * .08, point.x, y, radius * 1.05);
      coinGrad.addColorStop(0, '#fffbe0');
      coinGrad.addColorStop(0.42, '#ffde59');
      coinGrad.addColorStop(0.82, '#e89d23');
      coinGrad.addColorStop(1, '#b86d11');
      ellipse(ctx,point.x+radius*.16,y,half,radius,'#c47c1e','#8f5514');
      ellipse(ctx,point.x,y,half,radius,coinGrad,'#9e6119');
      ctx.lineWidth=Math.max(.7,radius*.055);
      ellipse(ctx,point.x,y,half*.73,radius*.76,'rgba(255,215,90,0.45)','#c9831e');
      starShape(ctx,point.x,y,radius*.45,'#fff8c7');
    }
    for (const sign of [-1,1]) {
      const factor=.17+.04*Math.sin(age*8+sign+idx);
      starShape(ctx,point.x+sign*radius*1.35,y+sign*radius*.52,radius*factor,'#fff8c3');
    }
  });
}

function eventWon(event, player) {
  if (!event) return false;
  return player ? event.winners.includes(player.id) : event.winners.length > 0;
}

function pickupBurst(ctx,w,h,c,age,player,view) {
  if (!eventWon(c.pickResult, player)) return;
  const t=(age-c.pickResult.at)/.68;
  if(t<0 || t>1) return;
  const unit=Math.min(w,h);
  const segs = laneSegments(c.ids.length);
  const starName = c.scene === 3 ? '香蕉' : '星星';
  const ids = player ? [player.id] : c.pickResult.winners;
  ctx.save();
  ctx.globalAlpha=1-t;
  for (const id of ids) {
    const idx = c.ids.indexOf(id);
    const seg = segs[idx >= 0 ? idx : 0];
    const pt = view ? view.project(0.42, seg.center, c.pick.star ? 0.95 : 0.45) : {x: w * 0.5, y: h * 0.57};
    const x = pt.x, y = pt.y;
    for(let i=0;i<9;i++) {
      const angle=tau*i/9, radius=unit*(.025+t*.13);
      starShape(ctx,x+Math.cos(angle)*radius,y+Math.sin(angle)*radius,
        unit*(.016-.007*t),i%2 ? '#fff4aa' : '#ffd062',null,angle+t);
    }
    label(ctx,c.pick.star?starName+' +10':'金币 +5',x,y-unit*t*.06,clamp(unit*.048,14,24),ink,'center',850);
  }
  ctx.restore();
}

function displayCue(c,age,versus,player) {
  if (c.done) return {message:'到达终点',instruction:'等待另一条赛道',progress:1,color:'#dcf4ae'};
  if (c.stopEvent) {
    const ev = c.stopEvent;
    if (ev.result) {
      const success = eventWon(ev.result, player);
      return {
        message: success ? '成功躲避 +15' : '被击中了',
        instruction: `停下躲避 · ${ev.wave + 1}/${ev.total}`,
        progress: 1,
        color: success ? '#ddf5a5' : '#ffd1bf'
      };
    }
    const now = ev.at - age < .68;
    const timing = now ? '现在' : '准备';
    const actionText = actionLabels[ev.kind];
    return {
      message: `${timing} · ${actionText}`,
      shortText: `${ev.label} · ${timing}${actionText}`,
      instruction: `跑道暂停 · ${ev.label} (${ev.wave + 1}/${ev.total})`,
      progress: clamp((age - ev.start) / (ev.at - ev.start), 0, 1),
      color: now ? '#e2f8a3' : '#ffe6b8'
    };
  }
  if (c.gateResult) {
    const success=eventWon(c.gateResult, player);
    const check=c.index%4===3 && !versus;
    const clear=check ? c.cleared>=2 : success;
    const message=check ? (clear?'顺利过关':'本关未通过') : success?'成功避开':'碰到障碍';
    return {message,instruction:check?'本关结果':'障碍判定',progress:1,color:clear?'#ddf5a5':'#ffd1bf'};
  }
  const starName = c.scene === 3 ? '香蕉' : '星星';
  if(c.pickResult && age-c.pickResult.at<.57) {
    const found=eventWon(c.pickResult, player);
    const name=c.pick.star?starName:'金币';
    return {message:found?name+(c.pick.star?' +10':' +5'):'错过'+name,
      instruction:'道具判定', progress:1, color:found?'#ffed9d':paper};
  }
  const isPickup=!c.pickResult;
  const arrival=isPickup?c.pickAt:c.gateAt;
  const start=isPickup?c.start:c.pickAt+.69;
  const now=arrival-age<.64;
  let instruction;
  if (isPickup) instruction=c.pick.star?'前方'+starName+' · 跳起来':'前方金币 · 跑过收集';
  else instruction='前方障碍';
  const move=isPickup?c.pick.move:c.kind;
  const timing=now?'现在':'准备';
  const actionText=move ? actionLabels[move] : '保持奔跑';
  const target=isPickup ? c.pick.star?starName:'金币' : '障碍';
  return {
    message:move ? timing+' · '+actionText : actionText,
    shortText:target+' · '+(move ? timing+actionText : actionText),
    instruction, progress:clamp((age-start)/(arrival-start),0,1),
    color:now && move?'#e2f8a3':isPickup?'#fff0ba':paper
  };
}

function drawScores(ctx,w,h,s,ids,cameraVisible,isMinion=false) {
  const unit=Math.min(w,h);
  const fontSize=clamp(unit*.044,12,22);
  const gap=clamp(unit*.015,4,8);
  const single=ids.length===1;
  const singleWidth=cameraVisible ? 10.3 : 15;
  const width=Math.min((w-gap*(ids.length+1))/ids.length,fontSize*(single?singleWidth:9.6));
  const height=fontSize*(single?2.05:2.88);
  const start=(w-width*ids.length-gap*(ids.length-1))*.5;
  const y=h-height-gap;
  for(let i=0;i<ids.length;i++) {
    const id=ids[i],p=s.players[id],x=start+i*(width+gap);
    const recent=p.note && s.age-p.note.at<.72;
    const bg=recent ? p.note.yes?'#e0f4a9':'#ffe4d6' : paper;
    ctx.lineWidth=1.25;
    panel(ctx,x,y,width,height,Math.min(height*.38,13),bg,ink);
    const cy=y+fontSize*(single?1.02:.92),r=fontSize*.61;
    const cx=x+fontSize*1.00;
    ellipse(ctx,cx,cy,r,r,playerColors[id],ink);
    label(ctx,id+1,cx,cy,fontSize*.94,ink,'center',800);
    const score=recent?p.note.label:p.score+'分';
    label(ctx,score,single?x+width-fontSize*.6:x+width*.60,cy,fontSize,ink,single?'right':'center',800);
    const left=single?cx+r+fontSize*.63:x+width*.50-fontSize*1.87;
    const row=single?cy:y+fontSize*2.11;
    const scale=single?fontSize:fontSize*.93;
    ellipse(ctx,left+scale*.35,row,scale*.32,scale*.40,'#ffd560','#a97638');
    label(ctx,p.coins,left+scale*.92,row,scale*.94,ink,'left');
    if (isMinion) bananaShape(ctx, left + scale * 2.76, row, scale * .54, -.15);
    else starShape(ctx,left+scale*2.76,row,scale*.47,'#ffe38c','#a97638');
    label(ctx,p.stars,left+scale*3.35,row,scale*.94,ink,'left');
  }
}

function hud(ctx,w,h,c,s,player,cameraVisible) {
  const unit=Math.min(w,h), margin=clamp(unit*.026,5,16);
  const size=clamp(unit*.045,12,22);
  const split=Boolean(s.versus && player);
  const title=(split?'P'+(player.id+1)+' · ':'')+scenes[c.scene].name;
  const stageLabel=w<180 ? '' : c.ids.length>1?'团队 ':'本关 ';
  const status=s.versus ? (c.index+1)+' / 12' : (c.index+1)+'/12 · '+stageLabel+c.cleared+'/4';
  ctx.font=font(size,800);
  const headerW=Math.min(w-margin*2,ctx.measureText(title+'   '+status).width+size*1.55);
  const headerH=size*1.85;
  ctx.lineWidth=1.4;
  panel(ctx,margin,margin,headerW,headerH,headerH*.44,split?playerColors[player.id]:paper,ink);
  label(ctx,title,margin+size*.7,margin+headerH*.5,size,ink,'left',800);
  label(ctx,status,margin+headerW-size*.65,margin+headerH*.5,size*.90,ink,'right',750);
  const cue=displayCue(c,s.age,s.versus,player);
  const cueSize=clamp(unit*(cameraVisible ? .045 : .055),14,cameraVisible ? 22 : 29);
  // Short phone viewports need one cue line to keep faces and obstacles visible.
  const compact=cameraVisible && h<270;
  const prompt=cue.shortText || cue.message;
  ctx.font=font(cueSize*.9,800);
  const cueW=compact ? Math.min(w-margin*2,ctx.measureText(prompt).width+cueSize*1.2) : cueSize*8.0;
  const cueH=cueSize*(compact ? 1.85 : cameraVisible ? 2.8 : 3.02);
  const sameRow=cameraVisible && w>=headerW+cueW+margin*3;
  const x=cameraVisible ? (sameRow ? w-cueW-margin : margin) : (w-cueW)*.5;
  const y=sameRow ? margin : margin+headerH+margin*.6;
  panel(ctx,x,y,cueW,cueH,cueSize*.8,cue.color,ink);
  if(compact) label(ctx,prompt,x+cueW*.5,y+cueSize*.77,cueSize*.9,ink,'center',800);
  else {
    label(ctx,cue.instruction,x+cueW*.5,y+cueSize*.65,Math.max(11,cueSize*.68),ink,'center');
    label(ctx,cue.message,x+cueW*.5,y+cueSize*1.69,cueSize,ink,'center',850);
  }
  const bx=x+cueSize*.72,by=y+cueH-cueSize*(compact ? .36 : .49),bw=cueW-cueSize*1.44,bh=cueSize*.17;
  panel(ctx,bx,by,bw,bh,bh*.5,'#cfd4c0');
  panel(ctx,bx,by,Math.max(bh,bw*cue.progress),bh,bh*.5,ink);
  drawScores(ctx,w,h,s,player?[player.id]:c.ids,cameraVisible,c.scene===3);
}

function speedLines(ctx, w, h, age, view) {
  const boost = view.jumpAmt * 0.55 + view.duckAmt * 0.45;
  const alpha = 0.08 + boost * 0.16;
  ctx.save();
  ctx.strokeStyle = `rgba(255, 253, 243, ${alpha.toFixed(3)})`;
  ctx.lineCap = 'round';
  const cx = view.vanishingX, cy = view.horizon;
  for (let i = 0; i < 10; i++) {
    const angle = (i < 5 ? -0.36 + i * 0.18 : Math.PI - 0.36 + (i - 5) * 0.18) + Math.sin(i * 3.1) * 0.05;
    const cycle = (age * (2.6 + boost * 1.8) + i * 0.37) % 1;
    const r0 = Math.max(w, h) * (0.28 + cycle * 0.36);
    const r1 = r0 + Math.max(w, h) * (0.06 + boost * 0.08);
    ctx.lineWidth = Math.max(1.2, Math.min(w, h) * 0.004 * (0.6 + cycle));
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRunner(ctx, w, h, c, age, view, player, slotOffset = 0, showTag = false) {
  const head = player?.head ?? 0;
  const jumpAmt = Math.max(0, -head);
  const duckAmt = Math.max(0, head);
  const stride = age * 9.2 + c.variant * 1.4 + (player?.id ?? 0) * 0.9;
  const runScale = view.runRatio ?? 1;
  const bounce = Math.abs(Math.sin(stride * 0.5)) * 0.022 * (1 - jumpAmt * 0.85) * (1 - duckAmt * 0.6) * runScale;
  const worldY = jumpAmt * 0.80 - duckAmt * 0.14 + bounce;
  // Avatar stays strictly locked horizontally on its track lane (only vertical jump/duck moves it!)
  const ground = view.project(RUNNER_Z, slotOffset, 0);
  const foot = view.project(RUNNER_Z, slotOffset, worldY);
  const unit = Math.min(w, h) * foot.scale;
  const s = unit * 0.17;
  const swing = Math.sin(stride) * (1 - jumpAmt * 0.65) * (1 - duckAmt * 0.5) * runScale;
  const crouch = 1 - duckAmt * 0.54;
  const wide = 1 + duckAmt * 0.16;

  // Ground shadow visibly shrinks as the player leaps into the air
  const shadowScale = clamp(1 - jumpAmt * 0.52 + duckAmt * 0.14, 0.34, 1.2);
  ellipse(ctx, ground.x, ground.y, s * 0.68 * shadowScale, Math.max(1.5, s * 0.14 * shadowScale), 'rgba(34, 28, 48, 0.22)');
  if (jumpAmt > 0.2) {
    ctx.save();
    ctx.globalAlpha = clamp((jumpAmt - 0.2) * 0.55, 0, 0.45);
    ctx.lineWidth = Math.max(1.5, s * 0.06);
    ellipse(ctx, ground.x, ground.y, s * (0.45 + jumpAmt * 0.32), Math.max(1.5, s * 0.10), 'transparent', '#fffdf3');
    ctx.restore();
  }

  ctx.save();
  ctx.translate(foot.x, foot.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (c.scene === 3) {
    // Minion theme: cute half-body rear-view Minion runner
    const bw = s * 0.56 * wide;
    const bh = s * 1.24 * crouch;
    const topY = -bh - s * 0.06;
    const edge = '#2c2f3a';
    // Waving yellow arms with black gloves
    for (const side of [-1, 1]) {
      const armPhase = -side * swing;
      const sx = side * bw * 0.92;
      const sy = topY + bh * 0.52;
      const hx = sx + side * s * (0.28 + jumpAmt * 0.08);
      const hy = sy + (jumpAmt > 0.15
        ? -s * 0.62 * jumpAmt
        : duckAmt > 0.15
          ? s * 0.28 * duckAmt
          : s * 0.18 + armPhase * s * 0.22);
      stroke(ctx, [[sx, sy], [hx, hy]], Math.max(2.5, s * 0.22), edge);
      stroke(ctx, [[sx, sy], [hx, hy]], Math.max(1.5, s * 0.14), '#ffd83b');
      ellipse(ctx, hx, hy, s * 0.11, s * 0.10, '#262933', edge);
    }
    // Hair tufts sprouting on top
    ctx.strokeStyle = '#24252e';
    ctx.lineWidth = Math.max(1.4, s * 0.065);
    ctx.beginPath();
    ctx.moveTo(-s * 0.05, topY + s * 0.04); ctx.quadraticCurveTo(-s * 0.14, topY - s * 0.18, -s * 0.22, topY - s * 0.14);
    ctx.moveTo(0, topY + s * 0.02); ctx.lineTo(s * 0.03, topY - s * 0.22);
    ctx.moveTo(s * 0.05, topY + s * 0.04); ctx.quadraticCurveTo(s * 0.14, topY - s * 0.18, s * 0.23, topY - s * 0.13);
    ctx.stroke();

    // Yellow capsule body (back view)
    ctx.lineWidth = Math.max(1.5, s * 0.055);
    panel(ctx, -bw, topY, bw * 2, bh, bw, '#ffd83b', edge);

    // Clipped goggle strap & denim overalls back
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-bw, topY, bw * 2, bh, bw);
    ctx.clip();
    // Black goggle strap across back of head
    ctx.fillStyle = '#262933';
    ctx.fillRect(-bw * 1.05, topY + bh * 0.24, bw * 2.1, bh * 0.14);
    // Blue denim overalls back
    ctx.fillStyle = '#3b74bc';
    ctx.fillRect(-bw * 1.05, topY + bh * 0.62, bw * 2.1, bh * 0.45);
    ctx.strokeStyle = '#3b74bc';
    ctx.lineWidth = Math.max(2.5, s * 0.18);
    ctx.beginPath();
    ctx.moveTo(-bw * 0.95, topY + bh * 0.48); ctx.lineTo(-bw * 0.35, topY + bh * 0.66);
    ctx.moveTo(bw * 0.95, topY + bh * 0.48); ctx.lineTo(bw * 0.35, topY + bh * 0.66);
    ctx.stroke();
    ctx.restore();
    ctx.lineWidth = Math.max(1.5, s * 0.055);
    panel(ctx, -bw, topY, bw * 2, bh, bw, 'transparent', edge);

    if (showTag && player) {
      label(ctx, 'P' + (player.id + 1), 0, topY + bh * 0.80, Math.max(9, s * 0.34), '#fffdf3', 'center', 850);
    }
    ctx.restore();
    return;
  }

  if (c.scene === 4) {
    // Small Magic theme: rear-view purple-robed wizard runner wielding a crooked glowing wooden staff!
    const bw = s * 0.56 * wide;
    const bh = s * 1.18 * crouch;
    const topY = -bh - s * 0.04;
    const edge = '#241545';
    const capeSway = Math.sin(age * 10 + (player?.id || 0)) * s * 0.07;

    // Flowing purple wizard cloak
    ctx.fillStyle = '#472d78';
    ctx.strokeStyle = edge;
    ctx.lineWidth = Math.max(1.8, s * 0.055);
    ctx.beginPath();
    ctx.moveTo(-bw * 0.72, topY + bh * 0.30);
    ctx.lineTo(bw * 0.72, topY + bh * 0.30);
    ctx.lineTo(bw * 1.05 + capeSway, -s * 0.02);
    ctx.lineTo(-bw * 1.05 + capeSway, -s * 0.02);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Dark waist sash wrap (Small Magic wizard detail)
    ctx.fillStyle = '#251a36';
    ctx.fillRect(-bw * 0.76, topY + bh * 0.62, bw * 1.52, bh * 0.16);

    // Left balancing arm
    const lArmY = topY + bh * 0.45 + (jumpAmt > 0.15 ? -s * 0.48 * jumpAmt : swing * s * 0.16);
    stroke(ctx, [[-bw * 0.66, topY + bh * 0.38], [-bw * 1.18, lArmY]], Math.max(2.6, s * 0.18), '#5a3a94');

    // Right arm holding crooked wooden staff with glowing amber-orange crystal!
    const rHandX = bw * 1.12;
    const rHandY = topY + bh * 0.42 + (jumpAmt > 0.15 ? -s * 0.52 * jumpAmt : -swing * s * 0.14);
    stroke(ctx, [[bw * 0.66, topY + bh * 0.38], [rHandX, rHandY]], Math.max(2.6, s * 0.18), '#5a3a94');
    const staffTopX = rHandX + s * 0.24;
    const staffTopY = rHandY - s * 0.92;
    ctx.strokeStyle = '#6e4220';
    ctx.lineWidth = Math.max(2.4, s * 0.12);
    ctx.beginPath();
    ctx.moveTo(rHandX - s * 0.08, rHandY + s * 0.42);
    ctx.lineTo(rHandX + s * 0.12, rHandY - s * 0.54);
    ctx.quadraticCurveTo(staffTopX + s * 0.16, staffTopY - s * 0.05, staffTopX - s * 0.04, staffTopY + s * 0.10);
    ctx.stroke();
    // Glowing amber staff crystal aura
    const aura = ctx.createRadialGradient(staffTopX, staffTopY + s * 0.04, 1, staffTopX, staffTopY + s * 0.04, s * 0.42);
    aura.addColorStop(0, '#fff8c4');
    aura.addColorStop(0.45, 'rgba(255,168,46,0.75)');
    aura.addColorStop(1, 'rgba(255,110,24,0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(staffTopX, staffTopY + s * 0.04, s * 0.42, 0, tau);
    ctx.fill();
    ellipse(ctx, staffTopX, staffTopY + s * 0.04, s * 0.11, s * 0.11, '#fff9db', '#ff8c24');

    // Wizard head & pointed violet wizard hat
    ellipse(ctx, 0, topY + bh * 0.16, s * 0.28, s * 0.26, '#e8bc9c', '#6e4633');
    ctx.fillStyle = '#583796';
    ctx.strokeStyle = edge;
    ctx.lineWidth = Math.max(1.6, s * 0.05);
    ctx.beginPath();
    ctx.moveTo(-s * 0.50, topY + bh * 0.08);
    ctx.lineTo(s * 0.50, topY + bh * 0.08);
    ctx.lineTo(-s * 0.10 + capeSway * 0.5, topY - s * 0.52);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (showTag && player) {
      label(ctx, 'P' + (player.id + 1), 0, topY + bh * 0.72, Math.max(9, s * 0.34), '#fff5cc', 'center', 850);
    }
    ctx.restore();
    return;
  }

  // Default themes: sleek dark-gray half-body semi-transparent silhouette
  const silhouette = '#2b2d38';
  ctx.globalAlpha = 0.42;
  const waistY = -s * 0.10;
  const shoulderY = waistY - s * 0.88 * crouch;
  const torsoW = s * 0.78 * wide;
  const torsoH = s * 0.92 * crouch;
  panel(ctx, -torsoW * 0.5, shoulderY, torsoW, torsoH, s * 0.28, silhouette);

  // Swinging / jumping / ducking arms
  for (const side of [-1, 1]) {
    const armPhase = -side * swing;
    const shoulderX = side * (torsoW * 0.50);
    const armY = shoulderY + s * 0.14 * crouch;
    const handX = shoulderX + side * s * (0.18 + jumpAmt * 0.14 + duckAmt * 0.12) + armPhase * s * 0.06;
    const handY = armY + (jumpAmt > 0.15
      ? -s * 0.68 * jumpAmt
      : duckAmt > 0.15
        ? s * 0.34 * duckAmt
        : s * 0.46 * crouch + armPhase * s * 0.20);
    stroke(ctx, [[shoulderX, armY], [handX, handY]], Math.max(2, s * 0.20), silhouette);
  }

  // Head lowers & tucks when ducking
  const headR = s * 0.34;
  const headY = shoulderY - headR * (0.92 - duckAmt * 0.32);
  ellipse(ctx, 0, headY, headR, headR * 0.98, silhouette);
  if (showTag && player) {
    ctx.globalAlpha = 0.82;
    label(ctx, 'P' + (player.id + 1), 0, shoulderY + torsoH * 0.48, Math.max(9, s * 0.34), '#fffdf3', 'center', 800);
  }
  ctx.restore();
}

function drawDebris(ctx, w, h, c, view) {
  if (!c.debris?.length) return;
  const unit = Math.min(w, h);
  for (const d of c.debris) {
    const pt = view.project(d.z, d.offset, d.y);
    const sz = Math.max(3, unit * d.size * pt.scale);
    ctx.save();
    ctx.globalAlpha = clamp(d.life / d.maxLife, 0, 1);
    ctx.translate(pt.x, pt.y);
    ctx.rotate(d.rot);
    if (d.rock) {
      polygon(ctx, [[-sz, -sz * .5], [sz * .4, -sz], [sz, sz * .3], [-sz * .3, sz * .8]], d.color, '#3f3848');
    } else if (d.chunk) {
      // Shattered half-plank of the fence with a jagged splintered end
      const pw = sz * 1.9, ph = sz * 0.56;
      const pts = [
        [-pw, -ph], [pw * 0.72, -ph], [pw, -ph * 0.32],
        [pw * 0.62, ph * 0.12], [pw * 0.95, ph * 0.68], [pw * 0.58, ph],
        [-pw, ph]
      ];
      ctx.lineWidth = Math.max(1.2, sz * 0.08);
      polygon(ctx, pts, d.color, ink);
      stroke(ctx, pts.slice(1, 6), Math.max(1.5, sz * 0.14), '#f6dfad');
    } else {
      panel(ctx, -sz * 1.1, -sz * .42, sz * 2.2, sz * .84, sz * .18, d.color, ink);
    }
    ctx.restore();
  }
}

function drawStopHazard(ctx, w, h, c, view, age) {
  const ev = c.stopEvent;
  if (!ev) return;
  const z = RUNNER_Z + (ev.at - age) * 3.1;
  if (z < -0.35) return;
  const unit = Math.min(w, h);
  const high = ev.kind === 'duck';
  const worldY = high ? 1.04 : 0.28;
  const segs = laneSegments(c.ids.length);
  const brokenIds = ev.result?.broken || [];
  const sizeScale = c.ids.length === 1 ? 1 : c.ids.length === 2 ? 0.78 : 0.62;

  segs.forEach((seg, idx) => {
    const playerId = c.ids[idx];
    if (brokenIds.includes(playerId)) return; // Shattered on failure!
    const ground = view.project(z, seg.center, 0);
    const pt = view.project(z, seg.center, worldY);
    const scale = pt.scale;
    const r = unit * 0.19 * sizeScale * scale;
    ellipse(ctx, ground.x, ground.y, r * 0.92, Math.max(1.5, r * 0.22), 'rgba(46, 36, 56, 0.24)');

    if (ev.visual === 'rock') {
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(age * (high ? 4.8 : -6.2) + idx);
      const pts = [];
      for (let i = 0; i < 9; i++) {
        const a = (tau * i) / 9;
        const rad = r * (0.86 + 0.18 * Math.sin(i * 2.7 + idx));
        pts.push([Math.cos(a) * rad, Math.sin(a) * rad]);
      }
      ctx.lineWidth = Math.max(1.5, r * 0.08);
      polygon(ctx, pts, '#7a7284', '#3f3848');
      polygon(ctx, pts.slice(0, 5).map(([px, py]) => [px * 0.62 - r * 0.12, py * 0.62 - r * 0.12]), '#a39bb0');
      ctx.restore();
    } else {
      const size = unit * 0.56 * sizeScale * scale;
      const bob = high ? Math.sin(age * 9 + idx) * size * 0.04 : Math.abs(Math.sin(age * 11 + idx)) * size * 0.08;
      drawAnimalSprite(ctx, ev.animal, pt.x, pt.y + size * 0.36 - bob, size, false);
    }

    const badgeW = Math.max(38, r * 2.1);
    const badgeH = Math.max(12, r * 0.62);
    const badgeY = pt.y - r * 1.18 - badgeH * 0.5;
    ctx.lineWidth = Math.max(1, r * 0.05);
    panel(ctx, pt.x - badgeW * 0.5, badgeY, badgeW, badgeH, badgeH * 0.4, high ? '#fff4cf' : '#e9f9b8', ink);
    const tag = c.ids.length > 1 ? `P${playerId + 1} ${high ? '↓蹲' : '↑跳'}` : (high ? '↓ 蹲下' : '↑ 跳起');
    label(ctx, tag, pt.x, badgeY + badgeH * 0.5, Math.max(8, badgeH * 0.58), ink, 'center', 850);
  });
}

function drawTriadBadge(ctx, w, h, runners) {
  const activePlayer = runners.find(p => p.triad);
  if (!activePlayer || w < 240 || h < 220) return;
  const unit = Math.min(w, h);
  const margin = clamp(unit * .026, 5, 16);
  const bw = clamp(unit * 0.17, 74, 112);
  const bh = bw * 0.86;
  const x = w - bw - margin;
  const y = margin;
  const t = activePlayer.triad;
  const stateColor = t.state === 'jump' ? '#e2f8a3' : t.state === 'duck' ? '#fff0ba' : 'rgba(255,253,243,0.92)';
  ctx.save();
  ctx.lineWidth = 1.4;
  panel(ctx, x, y, bw, bh, 12, stateColor, ink);
  // Draw normalized head (A) and left/right shoulders (B, C) triangle
  const cx = x + bw * 0.5;
  const baseY = y + bh * 0.50;
  const shift = clamp((t.duckLevel - t.jumpLevel) * bh * 0.12, -bh * 0.14, bh * 0.14);
  const ax = cx, ay = baseY - bh * 0.22 + shift;
  const bx = cx - bw * 0.26, by = baseY + bh * 0.07 + shift;
  const cx2 = cx + bw * 0.26, cy2 = baseY + bh * 0.07 + shift;
  stroke(ctx, [[ax, ay], [bx, by], [cx2, cy2], [ax, ay]], 2, ink);
  const pts = [
    {x: ax, y: ay, tag: 'A', fill: '#ffac91'},
    {x: bx, y: by, tag: 'B', fill: '#91d8ff'},
    {x: cx2, y: cy2, tag: 'C', fill: '#d5f75a'}
  ];
  const pr = clamp(bw * 0.095, 6.5, 10);
  for (const pt of pts) {
    ctx.lineWidth = 1.4;
    ellipse(ctx, pt.x, pt.y, pr, pr, pt.fill, ink);
    label(ctx, pt.tag, pt.x, pt.y + 0.5, pr * 1.15, ink, 'center', 850);
  }
  const statusText = t.state === 'jump' ? '↑ 跳起' : t.state === 'duck' ? '↓ 蹲下' : 'A-B-C 追踪';
  label(ctx, statusText, cx, y + bh - Math.max(9, bh * 0.14), clamp(bw * 0.13, 9, 12.5), ink, 'center', 800);
  ctx.restore();
}

function road3DOverlay(ctx, c, view) {
  const theme = scenes[c.scene], project = view.project;
  const distance = c.distance;
  const phase = distance % 1;
  ctx.save();
  for (let i = 16; i >= -1; i--) {
    const a = Math.max(-0.42, i - phase), b = i + 1 - phase;
    if (b <= a) continue;
    const index = Math.floor(distance) + i;
    const shade = Math.abs(index % 2);
    const fade = clamp(1 - i / 17, 0.10, 0.72);
    ctx.globalAlpha = fade;
    band(ctx, project, a, b, -0.96, 0.96, theme.road[shade]);
    for (const sign of [-1, 1]) {
      band(ctx, project, a, b, sign * 0.94, sign * 1.02, theme.edge[shade]);
    }
    if (c.ids.length > 1 && shade === 0) {
      const segs = laneSegments(c.ids.length);
      for (let d = 0; d < segs.length - 1; d++) {
        const mid = (segs[d].right + segs[d + 1].left) * 0.5;
        band(ctx, project, a, b, mid - 0.015, mid + 0.015, theme.line);
      }
    }
  }
  ctx.restore();
}

function drawView(ctx,x,y,w,h,c,s,player,cameraVisible) {
  const view=projection(w,h,c,s.age,player);
  const gateZ = RUNNER_Z + (c.gateAt - s.age) * 2.25;
  const pickZ = RUNNER_Z + (c.pickAt - s.age) * 1.82;
  const hazardZ = c.stopEvent ? RUNNER_Z + (c.stopEvent.at - s.age) * 3.1 : Infinity;
  const runners = player ? [player] : c.ids.map(id => s.players[id]);
  const segs = laneSegments(runners.length);
  const brokenFence = c.kind === 'jump' && (c.gateResult?.broken?.length ?? 0) > 0;
  const jumpingOverFence = c.kind === 'jump' && !brokenFence && runners.some(p => p.head < -0.35);
  const gateBehindRunner = gateZ >= RUNNER_Z || jumpingOverFence;
  const vpcgEnv = scenes[c.scene]?.visionPcg || '';
  const leadHead = player ? player.head : (runners.reduce((acc, p) => acc + p.head, 0) / Math.max(1, runners.length));
  ctx.save();ctx.translate(x,y);
  ctx.beginPath();ctx.rect(0,0,w,h);ctx.clip();
  let rendered3D = false;
  let vpcgStatus = null;
  if (vpcgEnv) {
    vpcgStatus = renderRunner3D(ctx, w, h, vpcgEnv, c.distance, s.age, leadHead, c.variant);
    rendered3D = Boolean(vpcgStatus?.ready);
  }
  if (rendered3D) {
    road3DOverlay(ctx, c, view);
  } else {
    horizonScene(ctx,w,h,c,s.age,view.horizon);
    road(ctx,w,h,c,s.age,view);
  }
  if (c.stopEvent) {
    if (hazardZ >= RUNNER_Z) drawStopHazard(ctx,w,h,c,view,s.age);
  } else {
    if (gateBehindRunner) gate(ctx,w,h,c,view,s.age);
    if (pickZ >= RUNNER_Z) pickup(ctx,w,h,c,view,s.age);
  }
  runners.forEach((p, idx) => {
    drawRunner(ctx, w, h, c, s.age, view, p, segs[idx].center, runners.length > 1);
  });
  if (c.stopEvent) {
    if (hazardZ < RUNNER_Z) drawStopHazard(ctx,w,h,c,view,s.age);
  } else {
    if (!gateBehindRunner) gate(ctx,w,h,c,view,s.age);
    if (pickZ < RUNNER_Z) pickup(ctx,w,h,c,view,s.age);
  }
  drawDebris(ctx, w, h, c, view);
  if (view.runRatio > 0.15) speedLines(ctx,w,h,s.age,view);
  pickupBurst(ctx,w,h,c,s.age,player,view);
  hud(ctx,w,h,c,s,player,false);
  if (vpcgEnv && !rendered3D) {
    const pct = Math.round((vpcgStatus?.progress || 0) * 100);
    const loadMsg = vpcgStatus?.error
      ? `3D 场景载入提示：${vpcgStatus.error}`
      : (pct > 0 && pct < 100 ? `正在载入 Vision PCG 3D 场景 (${pct}%)…` : '正在组装 Vision PCG 3D 场景…');
    const bw = Math.min(w - 24, 300);
    panel(ctx, (w - bw) * 0.5, h * 0.16, bw, 30, 15, 'rgba(12, 18, 32, 0.84)', '#53c7ff');
    label(ctx, loadMsg, w * 0.5, h * 0.16 + 15, 13, '#e2f2ff', 'center', 750);
  }
  if (cameraVisible) drawTriadBadge(ctx, w, h, runners);
  ctx.restore();
}

export const runnerGame = {
  start(options={}) {
    const count=clamp(Math.floor(options.players)||1,1,4);
    const versus=options.runnerMode==='versus' && count===2;
    const envKey = options.runnerEnv || 'meadow';
    const scene=envIndex[envKey] ?? 0;
    if (isVisionPcgEnv(envKey)) preloadRunnerVisionWorld(envKey);
    const players=Array.from({length:count},(_,id)=>newPlayer(id));
    game={
      players,versus,age:0,finished:false,onFinish:options.onFinish,onSfx:options.onSfx,
      courses:versus ? [makeCourse([0],0,scene),makeCourse([1],1,scene)] : [makeCourse(players.map(p=>p.id),0,scene)]
    };
  },
  update({dt,players=[]}) {
    const s=game;
    if(!s || s.finished) return;
    const elapsed=Number.isFinite(dt)?Math.max(0,dt):0;
    s.age+=elapsed;
    for (const player of s.players) {
      player.liveJump = 0;
      player.liveDuck = 0;
      player.triad = null;
    }
    for(const tracked of players) {
      const player=s.players[tracked.id];
      if(!player || !Number.isInteger(tracked.id) || !tracked.gestures) continue;
      // Focus strictly on vertical jump & duck detection; ignore horizontal camera drift/lean
      if(tracked.gestures.jump) player.moves.jump=s.age;
      if(tracked.gestures.duck) player.moves.duck=s.age;
      if (tracked.triad) {
        player.triad = tracked.triad;
        const j = clamp(tracked.triad.jumpLevel || 0, 0, 1.15);
        const d = clamp(tracked.triad.duckLevel || 0, 0, 1.15);
        player.liveJump = j >= 0.18 ? j : 0;
        player.liveDuck = d >= 0.18 ? d : 0;
      }
    }
    const liftBlend = 1 - Math.exp(-elapsed * 22);
    const landBlend = 1 - Math.exp(-elapsed * 13);
    for (const player of s.players) {
      const jumpTarget = Math.max(active(player,'jump',s.age) ? 1 : 0, player.liveJump);
      const duckTarget = Math.max(active(player,'duck',s.age) ? 1 : 0, player.liveDuck);
      const head = clamp(duckTarget - jumpTarget, -1.12, 1.05);
      player.lean = 0; // Runner avatar stays fixed horizontally on the track!
      const headBlend = Math.abs(head) > Math.abs(player.head) ? liftBlend : landBlend;
      player.head += (head-player.head)*headBlend;
    }
    for(const course of s.courses) {
      const targetSpeed = course.stopEvent ? 0 : (4.6 + course.stage * .2);
      course.speed += (targetSpeed - course.speed) * Math.min(1, elapsed * 5);
      course.distance += course.speed * elapsed;
      for (let i = course.debris.length - 1; i >= 0; i--) {
        const d = course.debris[i];
        d.offset += d.vx * elapsed;
        d.y += d.vy * elapsed;
        d.vy -= 4.2 * elapsed;
        d.z += d.vz * elapsed;
        d.rot += d.vrot * elapsed;
        d.life -= elapsed;
        if (d.life <= 0) course.debris.splice(i, 1);
      }
      progressCourse(s,course);
      updateAmbientAnimals(course, elapsed, Math.max(1.2, course.speed));
    }
    if(s.courses.every(c=>c.done)) finish(s);
  },
  draw(ctx,{w,h,cameraVisible}) {
    const s=game;
    if(!s || w<=0 || h<=0) return;
    if(!s.versus) {
      const player=s.players.length===1?s.players[0]:null;
      drawView(ctx,0,0,w,h,s.courses[0],s,player,cameraVisible);
      return;
    }
    const horizontal=w/h>=1.18;
    const gap=clamp(Math.min(w,h)*.013,3,8);
    const width=horizontal?(w-gap)/2:w;
    const height=horizontal?h:(h-gap)/2;
    ctx.fillStyle=ink;
    if(horizontal) ctx.fillRect(width,0,gap,h);
    else ctx.fillRect(0,height,w,gap);
    drawView(ctx,0,0,width,height,s.courses[0],s,s.players[0],cameraVisible);
    drawView(ctx,horizontal?width+gap:0,horizontal?0:height+gap,width,height,s.versus?s.courses[1]:s.courses[0],s,s.players[1],cameraVisible);
  },
  action(id,move) {
    const s=game;
    if(!s || s.finished || !Number.isInteger(id) || !s.players[id]) return;
    if(move==='jump' || move==='duck') s.players[id].moves[move]=s.age;
  },
  get scores() {return game?.players.map(p=>p.score) || [];},
  get _stateForTest() {
    if (!game) return null;
    return {
      players: game.players.map(p => ({id: p.id, lean: p.lean, head: p.head, score: p.score}))
    };
  },
  stop() {
    game=null;
    disposeRunner3D();
  }
};
