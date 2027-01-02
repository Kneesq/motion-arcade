#!/usr/bin/env node
// Fast zero-dependency regression self-check for Motion Arcade (dist/).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const jsFiles = fs.readdirSync(distDir).filter(f => f.endsWith('.js')).sort();
const htmlCssJs = fs.readdirSync(distDir).filter(f => /\.(js|css|html)$/.test(f)).sort();

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

console.log('Running Motion Arcade self-check…');

// 1. Syntax check every JS module in dist/
check(`syntax check (${jsFiles.length} JS modules)`, () => {
  for (const f of jsFiles) {
    execFileSync(process.execPath, ['--check', path.join(distDir, f)], {stdio: 'pipe'});
  }
});

// 2. Cache-busting ?v= query consistency across all importers (prevents duplicate singletons)
check('ES module & stylesheet ?v= consistency', () => {
  const seen = new Map();
  for (const f of htmlCssJs) {
    const src = fs.readFileSync(path.join(distDir, f), 'utf8');
    for (const m of src.matchAll(/["'](\.?\/?[a-zA-Z0-9._/-]+\.(?:js|css|svg))(\?v=[a-zA-Z0-9._-]+)?["']/g)) {
      const target = m[1].replace(/^\.\//, '');
      const ver = m[2] || '';
      if (!seen.has(target)) seen.set(target, new Map());
      seen.get(target).set(f, ver);
    }
  }
  const mismatches = [];
  for (const [target, byFile] of seen) {
    const versions = new Set(byFile.values());
    if (versions.size > 1) {
      mismatches.push(`${target}: ${[...byFile.entries()].map(([f, v]) => `${f}="${v}"`).join(', ')}`);
    }
  }
  assert.deepEqual(mismatches, [], `Inconsistent ?v= imports:\n  ${mismatches.join('\n  ')}`);
});

// 3. Every local asset referenced in index.html & app.js exists in dist/
check('local asset & module references exist', () => {
  for (const f of ['index.html', 'app.js']) {
    const src = fs.readFileSync(path.join(distDir, f), 'utf8');
    for (const m of src.matchAll(/["'](assets\/[a-zA-Z0-9._/-]+)(?:\?[^"']*)?["']/g)) {
      const full = path.join(distDir, m[1]);
      assert.ok(fs.existsSync(full), `Missing asset ${m[1]} referenced in ${f}`);
    }
  }
});

// 4. Guard against 60fps canvas shadowBlur stalls in game modules
check('no ctx.shadowBlur in 60fps game modules', () => {
  const offenders = [];
  for (const f of jsFiles) {
    const src = fs.readFileSync(path.join(distDir, f), 'utf8');
    if (/\bshadowBlur\b/.test(src)) offenders.push(f);
  }
  assert.deepEqual(offenders, [], `shadowBlur found in: ${offenders.join(', ')}`);
});

// 5. Behavioral checks on pure logic & all 7 game module lifecycles
const songLib = await import(pathToFileURL(path.join(distDir, 'song-library.js')).href);
check('song-library formatSongTime & normalizeTrim', () => {
  assert.equal(songLib.formatSongTime(0), '0:00');
  assert.equal(songLib.formatSongTime(65), '1:05');
  assert.equal(songLib.formatSongTime(125.9), '2:06');
  const t1 = songLib.normalizeTrim(10, 45, 120);
  assert.equal(t1.start, 10);
  assert.equal(t1.end, 45);
  assert.equal(t1.trimmed, true);
  // Clamps inverted or out-of-range trims safely
  const t2 = songLib.normalizeTrim(119, 50, 120);
  assert.ok(t2.end > t2.start && t2.end <= 120);
});

const freestyle = await import(pathToFileURL(path.join(distDir, 'freestyle.js')).href);
check('freestyle extractSongBeats produces strictly increasing beats within duration', () => {
  const beats = freestyle.extractSongBeats(null, 0, 20);
  assert.ok(beats.length > 10);
  for (let i = 1; i < beats.length; i++) {
    assert.ok(beats[i] > beats[i - 1], 'beats must be strictly increasing');
    assert.ok(beats[i] < 20, 'beats must stay before round end');
  }
});

const gameImports = [
  ['balloonGame', 'arcade.js'],
  ['danceGame', 'dance.js'],
  ['runnerGame', 'runner.js'],
  ['freestyleGame', 'freestyle.js'],
  ['duelGame', 'duel.js'],
  ['adventureGame', 'adventure.js'],
  ['smallMagicGame', 'small-magic.js'],
  ['fishingGame', 'fishing.js'],
  ['swingGame', 'swing.js'],
  ['dodgeXGame', 'dodgex.js'],
  ['hangGame', 'hang.js'],
  ['airMusicGame', 'air-music.js']
];
for (const [exportName, file] of gameImports) {
  const mod = await import(pathToFileURL(path.join(distDir, file)).href);
  check(`${exportName} (${file}) exports lifecycle & safe stop()`, () => {
    const g = mod[exportName];
    assert.ok(g, `Missing export ${exportName}`);
    for (const method of ['start', 'update', 'draw', 'stop']) {
      assert.equal(typeof g[method], 'function', `${exportName}.${method} must be a function`);
    }
    g.stop();
  });
}

const runnerWorld = await import(pathToFileURL(path.join(distDir, 'runner-world.js')).href);
check('runner-world exposes all 9 themed scenes including 奇幻草原 & 4 Vision PCG 3D worlds', () => {
  assert.ok(Array.isArray(runnerWorld.scenes) && runnerWorld.scenes.length === 9);
  const names = runnerWorld.scenes.map(s => s.name);
  for (const name of ['云端天空', '萤光森林', '珊瑚海底', '小黄人乐园', '奇幻草原', '3D森林山谷', '3D幽暗森林', '3D极光雪峰', '3D熔岩火山']) {
    assert.ok(names.includes(name), `Missing runner scene: ${name}`);
  }
});

check('MediaPipe hand_landmarker.task model is bundled', () => {
  const modelPath = path.join(distDir, 'vendor/mediapipe/hand_landmarker.task');
  assert.ok(fs.existsSync(modelPath) && fs.statSync(modelPath).size > 1_000_000, 'Missing hand_landmarker.task');
});

const trackerMod = await import(pathToFileURL(path.join(distDir, 'tracker.js')).href);
check('tracker classifyHandLandmarks recognizes 5-finger poses (point, two_fingers, fist_up, fist_low, open_hand_up)', () => {
  const makeHand = (wy, ext) => {
    const lm = Array.from({length: 21}, () => ({x: 0.5, y: wy, z: 0}));
    lm[0] = {x: 0.50, y: wy, z: 0};
    // Thumb (1..4)
    lm[1] = {x: 0.44, y: wy - 0.04, z: 0};
    lm[2] = {x: 0.40, y: wy - 0.08, z: 0};
    lm[3] = {x: ext.thumb ? 0.34 : 0.45, y: wy - (ext.thumb ? 0.12 : 0.08), z: 0};
    lm[4] = {x: ext.thumb ? 0.28 : 0.48, y: wy - (ext.thumb ? 0.16 : 0.07), z: 0};
    const specs = [
      [5, 0.44, ext.index],
      [9, 0.49, ext.middle],
      [13, 0.54, ext.ring],
      [17, 0.59, ext.pinky]
    ];
    for (const [base, fx, up] of specs) {
      lm[base]     = {x: fx, y: wy - 0.14, z: 0};
      lm[base + 1] = {x: fx, y: wy - 0.22, z: 0};
      lm[base + 2] = {x: fx, y: wy - (up ? 0.28 : 0.16), z: 0};
      lm[base + 3] = {x: fx, y: wy - (up ? 0.34 : 0.12), z: 0};
    }
    return lm;
  };
  // Resting open hand at normal height stays 'idle' (prevents accidental explosion spam!)
  assert.equal(trackerMod.classifyHandLandmarks(makeHand(0.65, {thumb: true, index: true, middle: true, ring: true, pinky: true}), false, 'Right').gesture, 'idle');
  // Raised open hand triggers 'open_hand_up'
  const openUp = trackerMod.classifyHandLandmarks(makeHand(0.45, {thumb: true, index: true, middle: true, ring: true, pinky: true}), false, 'Right');
  assert.equal(openUp.gesture, 'open_hand_up');
  assert.equal(openUp.palmFacing, true);
  // Flipping thumb/index <-> pinky across x flips palmFacing cleanly!
  const flippedLm = makeHand(0.45, {thumb: true, index: true, middle: true, ring: true, pinky: true}).map(p => ({x: 1 - p.x, y: p.y, z: p.z}));
  assert.equal(trackerMod.classifyHandLandmarks(flippedLm, false, 'Right').palmFacing, false);
  assert.equal(trackerMod.classifyHandLandmarks(makeHand(0.65, {thumb: false, index: true, middle: false, ring: false, pinky: false}), false).gesture, 'point');
  assert.equal(trackerMod.classifyHandLandmarks(makeHand(0.65, {thumb: false, index: true, middle: true, ring: false, pinky: false}), false).gesture, 'two_fingers');
  assert.equal(trackerMod.classifyHandLandmarks(makeHand(0.45, {thumb: false, index: false, middle: false, ring: false, pinky: false}), false).gesture, 'fist_up');
  assert.equal(trackerMod.classifyHandLandmarks(makeHand(0.75, {thumb: false, index: false, middle: false, ring: false, pinky: false}), false).gesture, 'fist_low');
});

const smallMagicMod = await import(pathToFileURL(path.join(distDir, 'small-magic.js')).href);
check('small-magic 5-finger gestures ignore resting/flipping hand and fire exact deliberate spells', () => {
  const mk = (cx, wy, ext, flip = false) => {
    const lm = Array.from({length: 21}, () => ({x: cx, y: wy, z: 0}));
    const dir = flip ? -1 : 1;
    lm[0] = {x: cx, y: wy, z: 0};
    lm[1] = {x: cx - 0.06 * dir, y: wy - 0.04, z: 0};
    lm[2] = {x: cx - 0.10 * dir, y: wy - 0.08, z: 0};
    lm[3] = {x: cx - (ext.thumb ? 0.16 : 0.05) * dir, y: wy - (ext.thumb ? 0.12 : 0.08), z: 0};
    lm[4] = {x: cx - (ext.thumb ? 0.22 : 0.02) * dir, y: wy - (ext.thumb ? 0.16 : 0.07), z: 0};
    for (const [base, dx, up] of [[5, -0.06, ext.index], [9, -0.01, ext.middle], [13, 0.04, ext.ring], [17, 0.09, ext.pinky]]) {
      const fx = cx + dx * dir;
      lm[base] = {x: fx, y: wy - 0.14, z: 0};
      lm[base + 1] = {x: fx, y: wy - 0.22, z: 0};
      lm[base + 2] = {x: fx, y: wy - (up ? 0.28 : 0.16), z: 0};
      lm[base + 3] = {x: fx, y: wy - (up ? 0.34 : 0.12), z: 0};
    }
    return trackerMod.classifyHandLandmarks(lm, false, 'Right');
  };
  const sfx = [];
  smallMagicMod.smallMagicGame.start({smallMagicMode: 'sandbox', onSfx: n => sfx.push(n)});
  // Resting, waving, and flipping an open palm must NOT fire random spells
  for (let i = 0; i < 60; i++) {
    smallMagicMod.smallMagicGame.update({
      dt: 1 / 30, cameraVisible: true,
      hands: [mk(0.5 + Math.sin(i * 0.2) * 0.12, 0.65, {thumb: true, index: true, middle: true, ring: true, pinky: true}, i > 30)]
    });
  }
  assert.deepEqual(sfx, []);
  // Held FIST UP edge-triggers exactly one lightning strike
  for (let i = 0; i < 60; i++) {
    smallMagicMod.smallMagicGame.update({dt: 1 / 30, cameraVisible: true, hands: [mk(0.5, 0.44, {thumb: false, index: false, middle: false, ring: false, pinky: false})]});
  }
  assert.deepEqual(sfx, ['zap']);
  // Deliberate FLICK (curled -> snap open after cooldown) fires twin fireballs
  for (let i = 0; i < 3; i++) {
    smallMagicMod.smallMagicGame.update({dt: 1 / 30, cameraVisible: true, hands: [mk(0.5, 0.65, {thumb: true, index: true, middle: true, ring: true, pinky: true})]});
  }
  assert.equal(sfx[1], 'fire');
  smallMagicMod.smallMagicGame.stop();
});

const fishingMod = await import(pathToFileURL(path.join(distDir, 'fishing.js')).href);
check('fishingGame runs 3-2-1 countdown, slow seafood trophy showcase to pocket, and Round 2 countdown', () => {
  const sfx = [];
  assert.ok(fishingMod.FISH_CATALOG.length >= 10, 'fishing catalog should include diverse fish & seafood');
  fishingMod.fishingGame.start({players: 2, onSfx: n => sfx.push(n)});
  assert.equal(fishingMod.fishingGame._stateForTest.phase, 'countdown', 'round 1 must start with 3-2-1 countdown');
  assert.equal(fishingMod.fishingGame._stateForTest.roundNum, 1);
  // Pulls during 3-2-1 countdown must not penalize
  const sfxBefore = sfx.length;
  fishingMod.fishingGame.action(0, 'pull');
  assert.equal(sfx.length, sfxBefore, 'pull during countdown should be ignored');
  // Advance past 3-2-1 countdown (2.55s) + cast (0.52s) into float
  for (let i = 0; i < 90; i++) fishingMod.fishingGame.update({dt: 0.04, players: [], cameraVisible: true});
  assert.equal(fishingMod.fishingGame._stateForTest.phase, 'float');
  // P1 pulls too early during float -> wrong SFX & 0 score
  fishingMod.fishingGame.action(0, 'pull');
  assert.equal(sfx[sfx.length - 1], 'wrong');
  assert.deepEqual(fishingMod.fishingGame.scores, [0, 0]);
  // Force bite (bobber sinks!) and verify:
  // 1) Small upward hand jitter (0.72 -> 0.63 = 9%) MUST NOT trigger a catch!
  // 2) Horizontal hand movement gently sways the fishing rod (rodSwayX)!
  // 3) Large deliberate upward yank (0.74 -> 0.50 = 24%) hooks the seafood!
  fishingMod.fishingGame._forceBiteForTest();
  const mkPlayer = (id, cx, hx, hy) => ({id, center: {x: cx, y: 0.5}, rightHand: {x: hx, y: hy, score: 0.9}});
  fishingMod.fishingGame.update({dt: 0.05, cameraVisible: true, players: [mkPlayer(0, 0.25, 0.25, 0.72), mkPlayer(1, 0.75, 0.75, 0.72)]});
  fishingMod.fishingGame.update({dt: 0.05, cameraVisible: true, players: [mkPlayer(0, 0.25, 0.36, 0.72), mkPlayer(1, 0.75, 0.75, 0.63)]});
  assert.deepEqual(fishingMod.fishingGame.scores, [0, 0], 'small upward hand movement must NOT hook fish');
  assert.ok(fishingMod.fishingGame._stateForTest.rodSwayX[0] > 0.02, 'rod must sway gently toward detected hand');
  // Now P2 performs a large deliberate upward yank (0.74 -> 0.50)!
  fishingMod.fishingGame.update({dt: 0.05, cameraVisible: true, players: [mkPlayer(0, 0.25, 0.25, 0.74), mkPlayer(1, 0.75, 0.75, 0.74)]});
  fishingMod.fishingGame.update({dt: 0.05, cameraVisible: true, players: [mkPlayer(0, 0.25, 0.25, 0.74), mkPlayer(1, 0.75, 0.75, 0.50)]});
  const [p1Score, p2Score] = fishingMod.fishingGame.scores;
  assert.equal(p1Score, 0, 'P1 did not pull up so P1 must have 0 score');
  assert.ok(p2Score >= 10, 'P2 large upward yank during sink must catch the seafood');
  assert.ok(sfx.includes('hook'));
  const caughtState = fishingMod.fishingGame._stateForTest;
  assert.equal(caughtState.phase, 'caught');
  const firstFishId = caughtState.caught.fishId;
  // Mid-showcase (~2.0s after catch): trophy must still be showcased on screen, NOT yet in pocket!
  for (let i = 0; i < 40; i++) fishingMod.fishingGame.update({dt: 0.05, players: [], cameraVisible: false});
  const midShowcase = fishingMod.fishingGame._stateForTest;
  assert.equal(midShowcase.phase, 'caught');
  assert.equal(midShowcase.caught.pocketed, false, 'trophy must linger on showcase before entering pocket');
  // Finish slow pocket glide -> lands in P2 pocket, then transitions to Round 2 3-2-1 countdown!
  for (let i = 0; i < 65; i++) fishingMod.fishingGame.update({dt: 0.05, players: [], cameraVisible: false});
  const round2State = fishingMod.fishingGame._stateForTest;
  assert.equal(round2State.pockets[0].length, 0);
  assert.deepEqual(round2State.pockets[1], [firstFishId], 'caught seafood must be stored in P2 pocket');
  assert.ok(sfx.includes('star'), 'landing in pocket should chime star SFX');
  assert.equal(round2State.roundNum, 2, 'must advance to round 2 after trophy enters pocket');
  assert.equal(round2State.phase, 'countdown', 'round 2 must start with 3-2-1 countdown');
  // Advance past Round 2 countdown + cast and ensure next random seafood differs from Round 1!
  for (let i = 0; i < 90; i++) fishingMod.fishingGame.update({dt: 0.04, players: [], cameraVisible: false});
  assert.notEqual(fishingMod.fishingGame._stateForTest.nextFishId, firstFishId, 'consecutive rounds should pick a different seafood');
  fishingMod.fishingGame.stop();
});

const soundMod = await import(pathToFileURL(path.join(distDir, 'sound.js')).href);
check('AirPlay audio routing never sets x-webkit-airplay="deny" on <audio> and exposes resetForOutputRoute', () => {
  const soundSrc = fs.readFileSync(path.join(distDir, 'sound.js'), 'utf8');
  const freestyleSrc = fs.readFileSync(path.join(distDir, 'freestyle.js'), 'utf8');
  assert.ok(!/x-webkit-airplay['"]\s*,\s*['"]deny/.test(soundSrc), 'sound.js must not deny AirPlay on <audio>');
  assert.ok(!/disableRemotePlayback\s*=\s*true/.test(soundSrc), 'sound.js must not disableRemotePlayback on <audio>');
  assert.ok(!/x-webkit-airplay['"]\s*,\s*['"]deny/.test(freestyleSrc), 'freestyle.js must not deny AirPlay on song <audio>');
  assert.ok(!/disableRemotePlayback\s*=\s*true/.test(freestyleSrc), 'freestyle.js must not disableRemotePlayback on song <audio>');
  assert.equal(typeof soundMod.gameAudio.resetForOutputRoute, 'function');
  assert.equal(typeof soundMod.onAudioContextReset, 'function');
});

const swingMod = await import(pathToFileURL(path.join(distDir, 'swing.js')).href);
check('swingGame shoots left/right web ropes when hands extend and triggers Game Over on ground fall', () => {
  const sfx = [];
  let finishedDetails = null;
  swingMod.swingGame.start({
    onSfx: n => sfx.push(n),
    onFinish: (_scores, details) => { finishedDetails = details; }
  });
  const mkPose = (leftY, rightY, leftX = 0.40, rightX = 0.60) => ({
    id: 0,
    center: {x: 0.5, y: 0.55},
    height: 0.30,
    width: 0.16,
    leftShoulder: {x: 0.42, y: 0.40, score: 0.95},
    rightShoulder: {x: 0.58, y: 0.40, score: 0.95},
    leftHand: {x: leftX, y: leftY, score: 0.95},
    rightHand: {x: rightX, y: rightY, score: 0.95}
  });
  // Hands at shoulder height or stretched sideways BELOW shoulder must NOT trigger web ropes!
  assert.deepEqual(swingMod.detectSwingHands(mkPose(0.40, 0.41, 0.12, 0.88)), {left: false, right: false, hasPlayer: true});
  assert.deepEqual(swingMod.detectSwingHands(mkPose(0.32, 0.45)), {left: true, right: false, hasPlayer: true});
  assert.deepEqual(swingMod.detectSwingHands(mkPose(0.55, 0.28)), {left: false, right: true, hasPlayer: true});
  // 1. Freefall for ~1.5s with hands at/below shoulder -> altitude drops below start (68m)
  for (let i = 0; i < 38; i++) {
    swingMod.swingGame.update({dt: 0.04, cameraVisible: true, players: [mkPose(0.45, 0.45, 0.14, 0.86)]});
  }
  const afterFall = swingMod.swingGame._stateForTest;
  assert.ok(afterFall.alt < 58 && !afterFall.leftActive && !afterFall.rightActive, 'hero must fall when hands are below shoulder');
  // 2. Raise LEFT hand ABOVE shoulder -> left rope shoots & pulls altitude upward!
  for (let i = 0; i < 18; i++) {
    swingMod.swingGame.update({dt: 0.04, cameraVisible: true, players: [mkPose(0.24, 0.70, 0.28, 0.60)]});
  }
  const afterLeft = swingMod.swingGame._stateForTest;
  assert.equal(afterLeft.leftActive, true, 'left rope must activate when left hand is above shoulder');
  assert.equal(afterLeft.rightActive, false);
  assert.ok(afterLeft.alt > afterFall.alt, 'left rope must pull hero upward');
  assert.ok(sfx.includes('web'));
  // 3. Raise RIGHT hand ABOVE shoulder -> right rope shoots & keeps hero aloft!
  for (let i = 0; i < 18; i++) {
    swingMod.swingGame.update({dt: 0.04, cameraVisible: true, players: [mkPose(0.70, 0.24, 0.40, 0.72)]});
  }
  const afterRight = swingMod.swingGame._stateForTest;
  assert.equal(afterRight.rightActive, true, 'right rope must activate when right hand is above shoulder');
  assert.ok(afterRight.score > afterLeft.score, 'alternating swing must increase score');
  // 4. Lower both hands below shoulder until ground impact -> GAME OVER!
  for (let i = 0; i < 180 && !finishedDetails; i++) {
    swingMod.swingGame.update({dt: 0.04, cameraVisible: true, players: [mkPose(0.70, 0.70)]});
  }
  assert.ok(finishedDetails && finishedDetails.swing === true && finishedDetails.completed === false, 'falling to ground must trigger swing Game Over');
  assert.ok(sfx.includes('boom'));
  swingMod.swingGame.stop();
});

check('swingGame supports 8 scenes (incl. 4 Vision PCG 3D worlds), 5000/7000/9000m Finish Station completion, and 2P independent hands', () => {
  assert.deepEqual(
    Object.keys(swingMod.SWING_SCENES).sort(),
    ['canyon', 'city', 'clouds', 'forest', 'vpcg_dark', 'vpcg_frost', 'vpcg_lava', 'vpcg_valley']
  );
  assert.deepEqual(swingMod.SWING_DISTANCES, [5000, 7000, 9000]);
  // Regression check: explicit swingMode:'solo' must ALWAYS spawn strictly 1 hero even if stale prefs.players===2!
  swingMod.swingGame.start({swingMode: 'solo', players: 2, swingEnv: 'city', swingDistance: 5000});
  assert.equal(swingMod.swingGame._stateForTest.heroes.length, 1, 'solo mode must spawn strictly 1 hero even when players=2 is passed');
  swingMod.swingGame.stop();
  let finishPayload = null;
  swingMod.swingGame.start({
    swingMode: 'coop',
    players: 1,
    swingEnv: 'canyon',
    swingDistance: 7000,
    onFinish: (scores, details) => { finishPayload = {scores, details}; }
  });
  const mkP = (id, lY, rY) => ({
    id,
    center: {x: id === 0 ? 0.3 : 0.7, y: 0.55},
    height: 0.30,
    width: 0.16,
    leftShoulder: {x: id === 0 ? 0.22 : 0.62, y: 0.40, score: 0.95},
    rightShoulder: {x: id === 0 ? 0.38 : 0.78, y: 0.40, score: 0.95},
    leftHand: {x: id === 0 ? 0.18 : 0.58, y: lY, score: 0.95},
    rightHand: {x: id === 0 ? 0.42 : 0.82, y: rY, score: 0.95}
  });
  // P1 raises LEFT hand above shoulder; P2 raises RIGHT hand above shoulder independently!
  for (let i = 0; i < 10; i++) {
    swingMod.swingGame.update({dt: 0.04, cameraVisible: true, players: [mkP(0, 0.22, 0.70), mkP(1, 0.70, 0.22)]});
  }
  const st = swingMod.swingGame._stateForTest;
  assert.equal(st.env, 'canyon');
  assert.equal(st.targetDistance, 7000);
  assert.equal(st.heroes.length, 2);
  assert.equal(st.heroes[0].leftActive, true, 'P1 left rope must activate');
  assert.equal(st.heroes[0].rightActive, false, 'P1 right rope must stay off');
  assert.equal(st.heroes[1].leftActive, false, 'P2 left rope must stay off');
  assert.equal(st.heroes[1].rightActive, true, 'P2 right rope must activate');
  // Advance to Finish Station (7000m) -> triggers completed=true victory!
  swingMod.swingGame._setDistanceForTest(6995);
  for (let i = 0; i < 40 && !finishPayload; i++) {
    swingMod.swingGame.update({dt: 0.04, cameraVisible: true, players: [mkP(0, 0.22, 0.70), mkP(1, 0.70, 0.22)]});
  }
  assert.ok(finishPayload, 'reaching Finish Station must call onFinish');
  assert.equal(finishPayload.details.completed, true);
  assert.equal(finishPayload.details.reachedFinish, true);
  assert.equal(finishPayload.details.targetDistance, 7000);
  assert.equal(finishPayload.details.multiplayer, true);
  assert.equal(finishPayload.scores.length, 2);
  swingMod.swingGame.stop();
});

check('MediaPipe model loading uses Cache Storage, sw.js vendor-only cache, warm detector reuse, and preloadTracker', () => {
  const swPath = path.join(distDir, 'sw.js');
  assert.ok(fs.existsSync(swPath), 'dist/sw.js must exist');
  const swSrc = fs.readFileSync(swPath, 'utf8');
  assert.ok(swSrc.includes('/vendor/mediapipe/'), 'sw.js must scope caching strictly to /vendor/mediapipe/');
  assert.ok(swSrc.includes('motion-arcade-mediapipe-v1'), 'sw.js and tracker.js must share the same cache bucket');
  const trackerSrc = fs.readFileSync(path.join(distDir, 'tracker.js'), 'utf8');
  assert.ok(trackerSrc.includes('motion-arcade-mediapipe-v1'), 'tracker.js must use shared Cache Storage bucket');
  assert.ok(trackerSrc.includes('warmDetectors'), 'tracker.js must reuse live warm detectors across rounds');
  assert.ok(!/stop\(\)\s*\{[\s\S]*?this\.detector\.close\(\)/.test(trackerSrc), 'tracker.stop() must NOT destroy warm detector');
  assert.equal(typeof trackerMod.preloadTracker, 'function');
  assert.equal(typeof trackerMod.getTrackerCacheState, 'function');
  assert.equal(typeof trackerMod.MotionTracker.prototype.preload, 'function');
  assert.equal(trackerMod.getTrackerCacheState().cacheName, 'motion-arcade-mediapipe-v1');
});

const ytImporter = await import(pathToFileURL(path.join(root, 'scripts', 'import-youtube-song.mjs')).href);
check('scripts/import-youtube-song.mjs syntax, URL validation, 192k default & record builder', () => {
  execFileSync(process.execPath, ['--check', path.join(root, 'scripts', 'import-youtube-song.mjs')], {stdio: 'pipe'});
  assert.equal(ytImporter.DEFAULT_BITRATE, '192k');
  assert.equal(ytImporter.isValidYoutubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(ytImporter.isValidYoutubeUrl('https://youtu.be/dQw4w9WgXcQ'), true);
  assert.equal(ytImporter.isValidYoutubeUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(ytImporter.isValidYoutubeUrl('https://youtube.com/shorts/abcdefghijk'), true);
  assert.equal(ytImporter.isValidYoutubeUrl('https://example.com/song.mp3'), false);
  const parsed = ytImporter.parseCliArgs(['https://youtu.be/dQw4w9WgXcQ', '--name', '测试歌曲', '--start', '10', '--end', '90', '--dry-run']);
  assert.equal(parsed.bitrate, '192k');
  assert.equal(parsed.name, '测试歌曲');
  assert.equal(parsed.start, 10);
  assert.equal(parsed.end, 90);
  assert.equal(parsed.dryRun, true);
  const rec = ytImporter.buildSongRecord({name: '  测试   歌曲\n', duration: 185.42, now: 1700000000000, rand: 'abc12'});
  assert.equal(rec.id, 'song-1700000000000-abc12');
  assert.equal(rec.name, '测试 歌曲');
  assert.equal(rec.storage_path, 'song-1700000000000-abc12.mp3');
  assert.equal(rec.mime_type, 'audio/mpeg');
  assert.equal(rec.duration, 185.42);
});

check('GTA-style Three.js WebGL PBR pipeline & vendor assets are intact', () => {
  for (const rel of [
    'vendor/three/three.module.js',
    'vendor/three/three.core.js',
    'vendor/three/postprocessing/EffectComposer.js',
    'vendor/three/postprocessing/RenderPass.js',
    'vendor/three/postprocessing/UnrealBloomPass.js',
    'vendor/three/postprocessing/ShaderPass.js',
    'vendor/three/postprocessing/OutputPass.js',
    'vendor/three/environments/RoomEnvironment.js',
    'swing-3d.js',
    'swing-textures.js'
  ]) {
    assert.ok(fs.existsSync(path.join(distDir, rel)), `Missing Three.js asset: ${rel}`);
  }
  const swing3dSrc = fs.readFileSync(path.join(distDir, 'swing-3d.js'), 'utf8');
  for (const token of [
    'ACESFilmicToneMapping',
    'PCFSoftShadowMap',
    'HemisphereLight',
    'FogExp2',
    'PMREMGenerator',
    'RoomEnvironment',
    'MeshPhysicalMaterial',
    'MeshStandardMaterial',
    'EffectComposer',
    'UnrealBloomPass',
    'OutputPass',
    'clearcoat'
  ]) {
    assert.ok(swing3dSrc.includes(token), `dist/swing-3d.js missing required PBR/cinematic feature: ${token}`);
  }
  assert.ok(!swing3dSrc.includes('MeshBasicMaterial'), 'dist/swing-3d.js must not use flat MeshBasicMaterial');
  const swSrc = fs.readFileSync(path.join(distDir, 'sw.js'), 'utf8');
  assert.ok(swSrc.includes('/vendor/three/'), 'dist/sw.js must cache /vendor/three/ assets');
});

const dodgeXMod = await import(pathToFileURL(path.join(distDir, 'dodgex.js')).href);
check('dodgeXGame runs 3-2-1 intro, spawns 3 X boxes, counts 5s, snaps photo & eliminates covered players', () => {
  const boxes = dodgeXMod.spawnThreeXBoxes(1280, 720);
  assert.equal(boxes.length, 3, 'must spawn exactly 3 X boxes');
  for (const b of boxes) {
    assert.ok(b.x > 0.05 && b.x < 0.95 && b.y > 0.10 && b.y < 0.95, 'X box must stay within frame bounds');
  }
  const mkPlayer = (id, x, y) => ({
    id,
    center: {x, y},
    height: 0.22,
    width: 0.10,
    nose: {x, y: y - 0.12, score: 0.95},
    leftShoulder: {x: x - 0.05, y: y - 0.06, score: 0.95},
    rightShoulder: {x: x + 0.05, y: y - 0.06, score: 0.95}
  });
  // Direct overlap vs clear verification
  const fixedBoxes = [{x: 0.25, y: 0.50, id: 0}, {x: 0.55, y: 0.50, id: 1}, {x: 0.80, y: 0.50, id: 2}];
  assert.equal(dodgeXMod.evaluateDodgeXHit(mkPlayer(0, 0.25, 0.50), fixedBoxes, 1280, 720).hit, true);
  assert.equal(dodgeXMod.evaluateDodgeXHit(mkPlayer(1, 0.05, 0.90), fixedBoxes, 1280, 720).hit, false);

  // Full 2P lifecycle: 3s intro -> 5s dodge -> photo snap -> P1 caught & eliminated, P2 safe +1 -> review -> finish!
  const sfx = [];
  let finishPayload = null;
  dodgeXMod.dodgeXGame.start({
    players: 2,
    mode: 'camera',
    onSfx: n => sfx.push(n),
    onFinish: (scores, details) => { finishPayload = {scores, details}; }
  });
  assert.equal(dodgeXMod.dodgeXGame._stateForTest.phase, 'intro');
  // Step 3.1s through 3-2-1 intro
  for (let i = 0; i < 64; i++) {
    dodgeXMod.dodgeXGame.update({dt: 0.05, w: 1280, h: 720, cameraVisible: true, players: []});
  }
  const dodgeState = dodgeXMod.dodgeXGame._stateForTest;
  assert.equal(dodgeState.phase, 'dodge');
  assert.equal(dodgeState.boxes.length, 3);
  assert.ok(sfx.includes('tick'), '3-2-1 countdown should play tick SFX');

  // Position P1 directly on boxes[0] (caught!) and find a guaranteed safe spot for P2
  const hitSpot = dodgeState.boxes[0];
  let safePos = {x: 0.04, y: 0.92};
  for (const cand of [
    {x: 0.04, y: 0.92}, {x: 0.96, y: 0.92}, {x: 0.04, y: 0.14}, {x: 0.96, y: 0.14}, {x: 0.50, y: 0.94}
  ]) {
    if (!dodgeXMod.evaluateDodgeXHit(mkPlayer(1, cand.x, cand.y), dodgeState.boxes, 1280, 720).hit) {
      safePos = cand;
      break;
    }
  }
  const p1Hit = mkPlayer(0, hitSpot.x, hitSpot.y);
  const p2Safe = mkPlayer(1, safePos.x, safePos.y);

  // Step 5.1s through 5s dodge countdown -> snaps photo & enters review!
  for (let i = 0; i < 104; i++) {
    dodgeXMod.dodgeXGame.update({dt: 0.05, w: 1280, h: 720, cameraVisible: true, players: [p1Hit, p2Safe]});
  }
  const reviewState = dodgeXMod.dodgeXGame._stateForTest;
  assert.equal(reviewState.phase, 'review');
  assert.ok(sfx.includes('shutter'), 'photo snap must play shutter SFX');
  assert.deepEqual(reviewState.alive, [false, true], 'covered P1 must be eliminated while clear P2 survives');
  assert.deepEqual(reviewState.scores, [0, 1], 'safe P2 must score +1');

  // Step 4.0s through Polaroid photo review -> finishes with P2 winner!
  for (let i = 0; i < 82 && !finishPayload; i++) {
    dodgeXMod.dodgeXGame.update({dt: 0.05, w: 1280, h: 720, cameraVisible: true, players: [p1Hit, p2Safe]});
  }
  assert.ok(finishPayload, 'review completion with 1 survivor must call onFinish');
  assert.equal(finishPayload.details.dodgeX, true);
  assert.equal(finishPayload.details.winner, 1);
  assert.equal(finishPayload.details.completed, true);
  dodgeXMod.dodgeXGame.stop();
});

const gestureMod = await import(pathToFileURL(path.join(distDir, 'gesture-cursor.js')).href);
check('gesture-cursor maps palm smoothly, detects fist, freezes aim & confirms once per clench', () => {
  const htmlSrc = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.ok(htmlSrc.includes('id="gesture-toggle"'), 'index.html must expose top-right #gesture-toggle button');
  assert.ok(htmlSrc.includes('id="game-wall"'), 'index.html must expose fixed single-screen #game-wall container');

  // Gesture Control Mode must start with the rear 0.5x ultra-wide camera by default!
  assert.deepEqual(gestureMod.resolveGestureCameraConfig({camera: 'user', rearMirror: 'mirror'}), {
    camera: 'environment-wide',
    mirror: true
  });
  assert.deepEqual(gestureMod.resolveGestureCameraConfig({camera: 'user', rearMirror: 'normal'}), {
    camera: 'environment-wide',
    mirror: false
  });

  // Mapping palm margins to full screen [0..1]
  const pLeft = gestureMod.mapHandToScreen({palmCenter: {x: 0.14, y: 0.14}}, null);
  const pRight = gestureMod.mapHandToScreen({palmCenter: {x: 0.86, y: 0.84}}, null);
  assert.ok(pLeft.x <= 0.05 && pLeft.y <= 0.05, 'top-left active zone must reach screen top-left');
  assert.ok(pRight.x >= 0.95 && pRight.y >= 0.95, 'bottom-right active zone must reach screen bottom-right');

  // Open palm vs closed fist detection
  const openHand = {
    gesture: 'idle',
    fingers: {
      index: {extended: true, curled: false, curl: 0.05},
      middle: {extended: true, curled: false, curl: 0.05},
      ring: {extended: true, curled: false, curl: 0.08},
      pinky: {extended: true, curled: false, curl: 0.10}
    }
  };
  const fistHand = {
    gesture: 'fist_low',
    fingers: {
      index: {extended: false, curled: true, curl: 0.92},
      middle: {extended: false, curled: true, curl: 0.95},
      ring: {extended: false, curled: true, curl: 0.96},
      pinky: {extended: false, curled: true, curl: 0.94}
    }
  };
  assert.equal(gestureMod.detectFistState(openHand).isFist, false);
  assert.equal(gestureMod.detectFistState(fistHand).isFist, true);

  // Fist hold state machine: freezes position, confirms after holdMs, never double-fires until hand opens!
  const det = gestureMod.createFistClickDetector({holdMs: 260, cooldownMs: 500});
  const anchor = {x: 0.32, y: 0.44};
  let r1 = det.update({isFist: true, pos: anchor, dtMs: 100, nowMs: 100});
  assert.equal(r1.holding, true);
  assert.equal(r1.confirmed, false);
  // Hand drifts slightly while clenching -> activePos stays frozen at anchor!
  det.update({isFist: true, pos: {x: 0.34, y: 0.47}, dtMs: 100, nowMs: 200});
  let r2 = det.update({isFist: true, pos: {x: 0.35, y: 0.49}, dtMs: 100, nowMs: 300});
  assert.equal(r2.confirmed, true, 'holding fist past 260ms must confirm');
  assert.deepEqual(r2.activePos, anchor, 'confirm position must stay anchored at initial fist lock');
  // Keeping fist closed must NOT double-click
  let r3 = det.update({isFist: true, pos: anchor, dtMs: 300, nowMs: 900});
  assert.equal(r3.confirmed, false, 'keeping fist closed must not fire a second click');
  // Opening hand resets cleanly
  let r4 = det.update({isFist: false, pos: anchor, dtMs: 50, nowMs: 950});
  assert.equal(r4.holding, false);
  assert.equal(r4.progress, 0);
});

await freestyle.freestyleGame.start({players: 1, mode: 'demo', soundEnabled: false});
check('freestyle routes praise text & dancing ghost silhouettes into landscape left/right black bars', () => {
  const layout = freestyle.computeFreestyleStageLayout(1280, 720, {videoWidth: 480, videoHeight: 640}, true);
  assert.equal(layout.hasSidebars, true);
  assert.equal(layout.nativeBlackBars, true);
  assert.ok(layout.leftBar.w > 300 && layout.rightBar.w > 300, 'landscape portrait-camera feed must expose wide left/right black bars');
  assert.equal(layout.leftBar.x + layout.leftBar.w, layout.videoRect.x, 'left bar must stay strictly outside camera video');
  assert.equal(layout.rightBar.x, layout.videoRect.x + layout.videoRect.w, 'right bar must stay strictly outside camera video');

  for (let i = 0; i < 12; i++) {
    freestyle.freestyleGame.update({dt: 0.05, cameraVisible: false, players: []});
  }
  freestyle.freestyleGame.action(0);
  const st = freestyle.freestyleGame._stateForTest;
  assert.ok(st.sidePopups.length >= 1, 'dance burst must push praise popup to left/right sidebar queue');
  assert.ok(['left', 'right'].includes(st.sidePopups[0].side), 'popup must target left or right black bar');
  assert.equal(st.dancers[0].hasGhostPose, true, 'dancer must capture live ghost silhouette pose');
  freestyle.freestyleGame.stop();
});

check('swingGame 2P mode auto-revives a fallen player after short delay while teammate stays airborne', () => {
  const sfx = [];
  let finishPayload = null;
  swingMod.swingGame.start({
    swingMode: 'coop',
    swingEnv: 'city',
    swingDistance: 5000,
    onSfx: n => sfx.push(n),
    onFinish: (scores, details) => { finishPayload = {scores, details}; }
  });
  const mkP = (id, lY, rY) => ({
    id,
    center: {x: id === 0 ? 0.3 : 0.7, y: 0.55},
    height: 0.30,
    width: 0.16,
    leftShoulder: {x: id === 0 ? 0.22 : 0.62, y: 0.40, score: 0.95},
    rightShoulder: {x: id === 0 ? 0.38 : 0.78, y: 0.40, score: 0.95},
    leftHand: {x: id === 0 ? 0.18 : 0.58, y: lY, score: 0.95},
    rightHand: {x: id === 0 ? 0.42 : 0.82, y: rY, score: 0.95}
  });
  // P1 lowers hands (falls to ground), P2 keeps raising hand above shoulder (stays aloft!)
  let sawFall = false;
  for (let i = 0; i < 160; i++) {
    swingMod.swingGame.update({dt: 0.04, cameraVisible: true, players: [mkP(0, 0.72, 0.72), mkP(1, 0.22, 0.70)]});
    const st = swingMod.swingGame._stateForTest;
    if (st.heroes[0].crashed) {
      sawFall = true;
      assert.ok(st.heroes[0].respawnTimer > 0, 'fallen P1 must start respawn countdown while P2 is aloft');
      assert.equal(st.allCrashed, false, '2P game must NOT end while P2 stays alive');
      break;
    }
  }
  assert.equal(sawFall, true, 'P1 must fall when hands stay lowered');
  // Continue ~2.8s while P2 stays aloft -> P1 revives automatically mid-air!
  for (let i = 0; i < 72; i++) {
    swingMod.swingGame.update({dt: 0.04, cameraVisible: true, players: [mkP(0, 0.72, 0.72), mkP(1, 0.22, 0.70)]});
  }
  const afterRevive = swingMod.swingGame._stateForTest;
  assert.equal(finishPayload, null, '2P run must keep playing after P1 revives');
  assert.equal(afterRevive.heroes[0].crashed, false, 'P1 must auto-respawn back into the sky');
  assert.ok(afterRevive.heroes[0].alt >= 45, 'revived P1 must return safely mid-air');
  // Revived P1 can immediately raise hand and shoot web rope again!
  for (let i = 0; i < 6; i++) {
    swingMod.swingGame.update({dt: 0.04, cameraVisible: true, players: [mkP(0, 0.20, 0.70), mkP(1, 0.22, 0.70)]});
  }
  assert.equal(swingMod.swingGame._stateForTest.heroes[0].leftActive, true, 'revived P1 must immediately resume web-swinging');
  swingMod.swingGame.stop();
});

const visionHost = await import(pathToFileURL(path.join(distDir, 'visionpcg-host.js')).href);
check('Vision PCG vendored runtime, 4 biome bundles, importmap, SW cache, and scenic track sampler work', () => {
  const vpcgDir = path.join(distDir, 'vendor/visionpcg');
  for (const reqFile of ['VisionPCG.js', 'ForestMaterials.js', 'LICENSE.txt']) {
    const p = path.join(vpcgDir, reqFile);
    assert.ok(fs.existsSync(p) && fs.statSync(p).size > 500, `Missing Vision PCG runtime file: ${reqFile}`);
  }
  assert.deepEqual(visionHost.VISION_PCG_IDS.sort(), ['vpcg_dark', 'vpcg_frost', 'vpcg_lava', 'vpcg_valley']);
  for (const id of visionHost.VISION_PCG_IDS) {
    assert.equal(visionHost.isVisionPcgEnv(id), true);
    const meta = visionHost.VISION_PCG_BIOMES[id];
    const jsonPath = path.join(vpcgDir, meta.folder, 'world.json');
    const gzPath = path.join(vpcgDir, meta.folder, 'geometry.bin.gz');
    assert.ok(fs.existsSync(jsonPath) && fs.statSync(jsonPath).size > 10_000, `Missing ${meta.folder}/world.json`);
    assert.ok(fs.existsSync(gzPath) && fs.statSync(gzPath).size > 1_000_000, `Missing ${meta.folder}/geometry.bin.gz`);
  }
  assert.equal(visionHost.isVisionPcgEnv('city'), false);

  const htmlSrc = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.ok(htmlSrc.includes('type="importmap"') && htmlSrc.includes('./vendor/three/three.module.js'), 'index.html must include Three.js importmap for unmodified VisionPCG.js');
  const swSrc = fs.readFileSync(path.join(distDir, 'sw.js'), 'utf8');
  assert.ok(swSrc.includes('/vendor/visionpcg/'), 'sw.js must cache /vendor/visionpcg/ worlds');

  const pt0 = visionHost.sampleScenicTrack(128, 0, 0, () => 6.5);
  const pt1 = visionHost.sampleScenicTrack(128, 40, 2, () => 6.5);
  assert.ok(pt0.x > 8 && pt0.x < 120 && pt0.z > 8 && pt0.z < 120, 'scenic track must stay safely inside 128m world');
  assert.ok(Math.abs(Math.hypot(pt0.dirX, pt0.dirZ) - 1) < 1e-4, 'scenic track forward vector must be unit length');
  assert.ok(Math.abs(pt0.dirX * pt0.rightX + pt0.dirZ * pt0.rightZ) < 1e-4, 'scenic track right vector must be orthogonal to forward');
  assert.equal(pt1.groundY, 6.5);
});

const {register} = await import('node:module');
const zlib = await import('node:zlib');
const threeUrl = pathToFileURL(path.join(distDir, 'vendor/three/three.module.js')).href;
register('data:text/javascript,' + encodeURIComponent(
  `export async function resolve(spec, ctx, next) { if (spec === 'three') return {url: ${JSON.stringify(threeUrl)}, shortCircuit: true}; return next(spec, ctx); }`
));
const THREE = await import(threeUrl);
const vpcgMod = await import(pathToFileURL(path.join(distDir, 'vendor/visionpcg/VisionPCG.js')).href);
check('VisionPCG.js decodes, assembles, samples terrain, updates & disposes all 4 gzipped 3D worlds', () => {
  const vpcgDir = path.join(distDir, 'vendor/visionpcg');
  for (const id of visionHost.VISION_PCG_IDS) {
    const meta = visionHost.VISION_PCG_BIOMES[id];
    const jsonText = fs.readFileSync(path.join(vpcgDir, meta.folder, 'world.json'), 'utf8');
    const raw = zlib.gunzipSync(fs.readFileSync(path.join(vpcgDir, meta.folder, 'geometry.bin.gz')));
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const decoded = vpcgMod.decode(jsonText, ab);
    const world = vpcgMod.assemble(decoded);
    const seed = world.userData?.recipe?.seed ?? decoded?.recipe?.seed ?? 1;
    const size = world.userData?.recipe?.settings?.size ?? decoded?.recipe?.settings?.size ?? 128;
    const sky = vpcgMod.VisionPCG.createSky(seed);
    const sampleH = visionHost.buildTerrainHeightSampler(world, size);
    const pt = visionHost.sampleScenicTrack(size, 25, 0, sampleH);
    assert.ok(Number.isFinite(pt.groundY), `${id} ground elevation must be finite`);
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 900);
    cam.position.set(pt.x, pt.groundY + 5, pt.z);
    cam.updateMatrixWorld(true);
    vpcgMod.VisionPCG.update(world, cam, 1.0, sky, true, 1);
    vpcgMod.VisionPCG.dispose(world);
    sky.geometry?.dispose?.();
    sky.material?.dispose?.();
  }
});

const runnerMod = await import(pathToFileURL(path.join(distDir, 'runner.js')).href);
check('runner locks avatar horizontally on track (jump/duck only), tracker focuses main player, Dodge X is smaller & Christmas BGM songs exist', () => {
  // 1. Runner ignores horizontal lean/left/right and only moves vertically for jump & duck
  runnerMod.runnerGame.start({players: 1, runnerEnv: 'meadow'});
  runnerMod.runnerGame.action(0, 'left');
  runnerMod.runnerGame.update({
    dt: 0.05,
    players: [{id: 0, gestures: {left: true, right: false, jump: false, duck: false}, triad: {jumpLevel: 0.08, duckLevel: 0.05, state: 'idle'}}]
  });
  let st = runnerMod.runnerGame._stateForTest;
  assert.equal(st.players[0].lean, 0, 'runner avatar must stay fixed horizontally on the track');
  assert.equal(st.players[0].head, 0, 'small standing jitter below deadzone must keep runner steady');
  for (let i = 0; i < 8; i++) {
    runnerMod.runnerGame.update({
      dt: 0.05,
      players: [{id: 0, gestures: {left: true, right: false, jump: true, duck: false}, triad: {jumpLevel: 1, duckLevel: 0, state: 'jump'}}]
    });
  }
  st = runnerMod.runnerGame._stateForTest;
  assert.equal(st.players[0].lean, 0, 'runner must still stay fixed horizontally while jumping');
  assert.ok(st.players[0].head < -0.6, 'jump must lift runner vertically');
  for (let i = 0; i < 20; i++) {
    runnerMod.runnerGame.update({
      dt: 0.05,
      players: [{id: 0, gestures: {left: false, right: true, jump: false, duck: true}, triad: {jumpLevel: 0, duckLevel: 1, state: 'duck'}}]
    });
  }
  st = runnerMod.runnerGame._stateForTest;
  assert.equal(st.players[0].lean, 0, 'runner must stay fixed horizontally while ducking');
  assert.ok(st.players[0].head > 0.6, 'duck must crouch runner vertically');
  runnerMod.runnerGame.stop();

  // 2. MotionTracker focuses on prominent centered foreground player when extra edge pose exists
  const tr = new trackerMod.MotionTracker({});
  const bgTiny = {
    center: {x: 0.08, y: 0.50}, height: 0.08, width: 0.04,
    nose: {x: 0.08, y: 0.44, score: 0.6},
    leftShoulder: {x: 0.06, y: 0.47, score: 0.6}, rightShoulder: {x: 0.10, y: 0.47, score: 0.6},
    leftFoot: {x: 0, y: 0, score: 0}, rightFoot: {x: 0, y: 0, score: 0}
  };
  const mainPlayer = {
    center: {x: 0.50, y: 0.52}, height: 0.30, width: 0.18,
    nose: {x: 0.50, y: 0.30, score: 0.96},
    leftShoulder: {x: 0.41, y: 0.38, score: 0.96}, rightShoulder: {x: 0.59, y: 0.38, score: 0.96},
    leftFoot: {x: 0, y: 0, score: 0}, rightFoot: {x: 0, y: 0, score: 0}
  };
  tr.update([bgTiny, mainPlayer], 1, 1000);
  assert.equal(tr.players.length, 1);
  assert.ok(Math.abs(tr.players[0].center.x - 0.50) < 0.01, 'tracker must focus on prominent main player instead of edge bystander');

  // 3. Dodge the X boxes are compact (< 130px at 1280x720)
  const ext = dodgeXMod.getBoxExtents(1280, 720);
  assert.ok(ext.px >= 62 && ext.px <= 130, `Dodge X box should be compact (got ${ext.px}px)`);

  // 4. Christmas songs are available in nurserySongList for game BGM
  const xmasKeys = soundMod.nurserySongList.filter(s => s.christmas).map(s => s.key);
  for (const k of ['jingle', 'merryxmas', 'deckhalls', 'xmastree', 'joyworld', 'silentnight']) {
    assert.ok(xmasKeys.includes(k), `Missing Christmas BGM song: ${k}`);
  }
});

const festiveMod = await import(pathToFileURL(path.join(distDir, 'festive.js')).href);
check('freestyle hides camera body/arm skeleton lines, draws hand snowflakes & festive.js computes Santa hats & fine snow', () => {
  const freestyleSrc = fs.readFileSync(path.join(distDir, 'freestyle.js'), 'utf8');
  assert.ok(!freestyleSrc.includes('[p.leftShoulder, p.rightShoulder]'), 'freestyle camera view must not draw body/arm skeleton lines');
  assert.ok(freestyleSrc.includes('function drawHandSnowflake(') && freestyleSrc.includes('function drawSnowflake('), 'freestyle must draw hand snowflakes');
  assert.ok(!freestyleSrc.includes('function drawHandStar('), 'freestyle must replace hand stars with snowflakes');

  const p1 = {
    id: 0,
    nose: {x: 0.35, y: 0.32, score: 0.95},
    leftShoulder: {x: 0.27, y: 0.44, score: 0.95},
    rightShoulder: {x: 0.43, y: 0.44, score: 0.95}
  };
  const hat = festiveMod.computePlayerHatTransform(p1, {x: 0, y: 0, w: 1280, h: 720});
  assert.ok(hat, 'Santa hat transform must resolve for tracked player');
  assert.ok(Math.abs(hat.cx - 0.35 * 1280) < 25, 'Santa hat must center over player head');
  assert.ok(hat.crownY < 0.32 * 720, 'Santa hat crown must sit above the player nose/forehead');
  assert.ok(hat.hatW >= 60 && hat.hatW <= 300, 'Santa hat width must scale proportionally');
  assert.equal(typeof festiveMod.drawFestiveSnow, 'function');
  assert.equal(typeof festiveMod.mountLobbySnow, 'function');
});

const hangMod = await import(pathToFileURL(path.join(distDir, 'hang.js')).href);
check('hangGame detects black doorframe grip + feet off ground, tracks 0-based laps + total, and stores 5+ history sessions', () => {
  const prevStorage = globalThis.localStorage;
  const memStore = new Map();
  globalThis.localStorage = {
    getItem: k => (memStore.has(k) ? memStore.get(k) : null),
    setItem: (k, v) => { memStore.set(k, String(v)); },
    removeItem: k => { memStore.delete(k); }
  };
  try {
    const door = {left: 0.21, right: 0.75, top: 0.14, bottom: 0.89};
    const mk = (x, y) => ({x, y, score: 0.95});
    const hangingPose = {
      id: 0, center: mk(0.48, 0.44),
      leftShoulder: mk(0.40, 0.30), rightShoulder: mk(0.56, 0.30),
      leftHip: mk(0.42, 0.54), rightHip: mk(0.54, 0.54),
      leftHand: mk(0.38, 0.13), rightHand: mk(0.58, 0.13),
      leftWrist: mk(0.38, 0.15), rightWrist: mk(0.58, 0.15),
      leftAnkle: mk(0.44, 0.81), rightAnkle: mk(0.52, 0.81),
      leftHeel: mk(0.44, 0.82), rightHeel: mk(0.52, 0.82),
      leftToe: mk(0.44, 0.82), rightToe: mk(0.52, 0.82)
    };
    const evValid = hangMod.evaluateHangPose(hangingPose, door, 'normal');
    assert.equal(evValid.valid, true, 'Climber gripping top bar with feet off ground inside doorframe must be valid');

    // Standing on floor with hands on bar -> feet NOT off ground
    const standingPose = {
      ...hangingPose,
      leftAnkle: mk(0.44, 0.87), rightAnkle: mk(0.52, 0.87),
      leftHeel: mk(0.44, 0.89), rightHeel: mk(0.52, 0.89),
      leftToe: mk(0.44, 0.89), rightToe: mk(0.52, 0.89)
    };
    const evGrounded = hangMod.evaluateHangPose(standingPose, door, 'normal');
    assert.equal(evGrounded.handsOnBar, true);
    assert.equal(evGrounded.feetOffGround, false);
    assert.equal(evGrounded.valid, false, 'Hands on bar with feet on ground must NOT trigger stopwatch');

    // Bystander outside right side of black doorframe -> ignored
    const bystanderPose = {
      ...hangingPose,
      center: mk(0.89, 0.44),
      leftShoulder: mk(0.85, 0.30), rightShoulder: mk(0.93, 0.30),
      leftHip: mk(0.86, 0.54), rightHip: mk(0.92, 0.54),
      leftHand: mk(0.84, 0.13), rightHand: mk(0.94, 0.13),
      leftWrist: mk(0.84, 0.15), rightWrist: mk(0.94, 0.15)
    };
    const evOutside = hangMod.evaluateHangPose(bystanderPose, door, 'normal');
    assert.equal(evOutside.inFrame, false);
    assert.equal(evOutside.valid, false, 'Bystander outside black doorframe must be ignored');

    // Hands dropped -> invalid
    const handsOffPose = {
      ...hangingPose,
      leftHand: mk(0.40, 0.50), rightHand: mk(0.56, 0.50),
      leftWrist: mk(0.40, 0.48), rightWrist: mk(0.56, 0.48)
    };
    assert.equal(hangMod.evaluateHangPose(handsOffPose, door, 'normal').valid, false);

    // Full 2-lap stopwatch test (Lap 1 ~2.0s -> pause -> Lap 2 ~3.0s -> finishSession)
    let finishedDetails = null;
    hangMod.hangGame.start({
      mode: 'camera',
      hangSensitivity: 'normal',
      onFinish: (_scores, details) => { finishedDetails = details; }
    });
    const roi = hangMod.hangGame.getRoi();
    assert.ok(roi && roi.w > 0.2 && roi.h > 0.4, 'getRoi() must return valid doorframe crop');

    // Verify hang.js keeps canvas free of stopwatch HUD overlays (external #hang-hud sits outside camera/doorframe)
    const hangSrc = fs.readFileSync(path.join(distDir, 'hang.js'), 'utf8');
    assert.ok(!hangSrc.includes('function drawStopwatchHud('), 'hang.js must NOT draw stopwatch HUD over the black doorframe');
    assert.equal(typeof hangMod.hangGame.getHudSnapshot, 'function', 'hangGame must export getHudSnapshot for external HUD bar');

    // Pull-up pose (拉上): shoulders rise up right to the top bar, chin rises above bar, feet even higher off ground!
    const pullUpPose = {
      ...hangingPose,
      center: mk(0.48, 0.28),
      nose: mk(0.48, 0.08),
      leftShoulder: mk(0.40, 0.15), rightShoulder: mk(0.56, 0.15),
      leftHip: mk(0.42, 0.39), rightHip: mk(0.54, 0.39),
      leftHand: mk(0.38, 0.14), rightHand: mk(0.58, 0.14),
      leftWrist: mk(0.38, 0.16), rightWrist: mk(0.58, 0.16),
      leftAnkle: mk(0.44, 0.66), rightAnkle: mk(0.52, 0.66),
      leftHeel: mk(0.44, 0.67), rightHeel: mk(0.52, 0.67),
      leftToe: mk(0.44, 0.67), rightToe: mk(0.52, 0.67)
    };
    assert.equal(hangMod.evaluateHangPose(pullUpPose, door, 'normal', true).valid, true, 'Pull-up (拉上) must stay valid without breaking lap');

    // Single-hand hang pose (单手悬垂): left hand still gripping bar, right hand dropped down to chalk/shake, feet STILL off ground!
    const oneHandPose = {
      ...hangingPose,
      rightHand: mk(0.56, 0.52),
      rightWrist: mk(0.56, 0.50)
    };
    assert.equal(hangMod.evaluateHangPose(oneHandPose, door, 'normal', false).valid, false, 'Starting a new lap still requires both hands on bar');
    assert.equal(hangMod.evaluateHangPose(oneHandPose, door, 'normal', true).valid, true, 'Single-hand hang with feet off ground must KEEP stopwatch running');

    // Non-parallel perspective 4-corner quad (tilted camera angle): left side higher, right side lower
    const skewedQuad = {
      tl: {x: 0.18, y: 0.10},
      tr: {x: 0.78, y: 0.22},
      bl: {x: 0.25, y: 0.84},
      br: {x: 0.73, y: 0.94}
    };
    const skewedHangPose = {
      ...hangingPose,
      leftHand: mk(0.36, 0.135), leftWrist: mk(0.36, 0.15),
      rightHand: mk(0.60, 0.185), rightWrist: mk(0.60, 0.20),
      leftAnkle: mk(0.44, 0.79), leftHeel: mk(0.44, 0.80), leftToe: mk(0.44, 0.80),
      rightAnkle: mk(0.54, 0.82), rightHeel: mk(0.54, 0.83), rightToe: mk(0.54, 0.83)
    };
    assert.equal(hangMod.evaluateHangPose(skewedHangPose, skewedQuad, 'normal', false).valid, true, 'Slanted 4-corner perspective quad must validate slanted hands & feet');

    // Box surface line (📦 箱子表面): standing ON the box surface must NOT trigger stopwatch,
    // while feet HIGHER than the surface OR LOWER than the surface (still above floor) BOTH start timing!
    const boxSurface = {enabled: true, x1: 0.44, y1: 0.71, x2: 0.66, y2: 0.71};
    const standingOnBoxPose = {
      ...hangingPose,
      leftAnkle: mk(0.49, 0.68), rightAnkle: mk(0.57, 0.68),
      leftHeel: mk(0.49, 0.71), rightHeel: mk(0.57, 0.71),
      leftToe: mk(0.49, 0.71), rightToe: mk(0.57, 0.71)
    };
    const evOnBox = hangMod.evaluateHangPose(standingOnBoxPose, door, 'normal', false, boxSurface);
    assert.equal(evOnBox.onBox, true, 'Feet resting ON box surface line must flag onBox=true');
    assert.equal(evOnBox.feetOffGround, false, 'Feet resting ON box surface must NOT count as feetOffGround');
    assert.equal(evOnBox.valid, false, 'Standing on box surface must NOT start stopwatch');

    // Case A: feet tucked/lifted HIGHER than the box surface (y=0.62 < 0.71 - band) -> valid!
    const aboveBoxPose = {
      ...hangingPose,
      leftAnkle: mk(0.49, 0.60), rightAnkle: mk(0.57, 0.60),
      leftHeel: mk(0.49, 0.62), rightHeel: mk(0.57, 0.62),
      leftToe: mk(0.49, 0.62), rightToe: mk(0.57, 0.62)
    };
    const evAboveBox = hangMod.evaluateHangPose(aboveBoxPose, door, 'normal', false, boxSurface);
    assert.equal(evAboveBox.onBox, false, 'Feet lifted HIGHER than box surface must clear onBox');
    assert.equal(evAboveBox.valid, true, 'Feet HIGHER than box surface must start stopwatch');

    // Case B: climber steps off box and hangs LOWER than the box surface (y=0.82 > 0.71 + band, above floor 0.89) -> valid!
    const evBelowBox = hangMod.evaluateHangPose(hangingPose, door, 'normal', false, boxSurface);
    assert.equal(evBelowBox.onBox, false, 'Hanging feet LOWER than box surface must clear onBox');
    assert.equal(evBelowBox.valid, true, 'Hanging feet LOWER than box surface (above floor) must start stopwatch');

    // Independent 4-corner free drag test (dragging TL does NOT move TR, BL, or BR!) + box surface toggle & endpoint drag
    hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: []});
    hangMod.hangGame.toggleEditFrame();
    const before = hangMod.hangGame._stateForTest.frame;
    hangMod.hangGame.pointer(before.tl.x, before.tl.y, 0, true, false);
    hangMod.hangGame.pointer(0.14, 0.20, 0, false, false);
    hangMod.hangGame.pointer(0.14, 0.20, 0, false, true);
    const after = hangMod.hangGame._stateForTest.frame;
    assert.ok(Math.abs(after.tl.x - 0.14) < 0.005 && Math.abs(after.tl.y - 0.20) < 0.005, 'TL corner must move freely in X & Y');
    assert.equal(after.tr.x, before.tr.x, 'Moving TL must NOT force TR to move');
    assert.equal(after.tr.y, before.tr.y, 'Moving TL must NOT force top edge to stay parallel');
    assert.equal(after.bl.x, before.bl.x, 'Moving TL must NOT force left post to stay parallel');
    assert.equal(after.br.y, before.br.y, 'Moving TL must NOT move BR');
    assert.equal(hangMod.hangGame.toggleBoxZone(), true, 'toggleBoxZone must enable box surface line');
    const bBefore = hangMod.hangGame._stateForTest.boxZone;
    assert.equal(bBefore.enabled, true);
    hangMod.hangGame.pointer(bBefore.x2, bBefore.y2, 0, true, false);
    hangMod.hangGame.pointer(0.72, 0.67, 0, false, false);
    hangMod.hangGame.pointer(0.72, 0.67, 0, false, true);
    const bAfter = hangMod.hangGame._stateForTest.boxZone;
    assert.ok(Math.abs(bAfter.x2 - 0.72) < 0.005 && Math.abs(bAfter.y2 - 0.67) < 0.005, 'Right endpoint of box surface line must drag freely');
    assert.equal(bAfter.y1, bBefore.y1, 'Moving right box surface endpoint allows slanted surface');
    assert.equal(hangMod.hangGame.toggleBoxZone(), false, 'toggleBoxZone must disable box surface line');
    hangMod.hangGame.resetFrame();
    hangMod.hangGame.toggleEditFrame();

    // Verify all 5 Dead Hang rules (default 1.5s box-dwell stop, Method 2A box-reach, Method 2B box-jump,
    // brief mid-hang swing across box surface, >1.5s box stay stop, and fast 0.45s hands-off stop):
    hangMod.hangGame.start({
      mode: 'camera',
      hangSensitivity: 'normal'
    });
    assert.equal(hangMod.hangGame._stateForTest.boxStopMs, 1500, 'Default box-dwell stop duration must be 1500ms (1.5s)');
    hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: []});
    hangMod.hangGame.toggleBoxZone();

    // Method 2A (standing on box with hands on bar -> stays ready; 1 frame leaving box -> instant start!)
    for (let i = 0; i < 10; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [standingOnBoxPose]});
    }
    assert.equal(hangMod.hangGame._stateForTest.state, 'ready', 'Standing on box surface must keep stopwatch ready');
    hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [hangingPose]});
    assert.equal(hangMod.hangGame._stateForTest.state, 'hanging', 'Method 2A: leaving box surface must start stopwatch immediately');

    // Hang cleanly for 1.0s
    for (let i = 0; i < 20; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [hangingPose]});
    }
    // Brief swing across box surface for 1.2s (24 frames <= 1.5s) while hands stay on bar -> must NOT stop!
    for (let i = 0; i < 24; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [standingOnBoxPose]});
    }
    assert.equal(hangMod.hangGame._stateForTest.state, 'hanging', 'Swinging across box surface <= 1.5s while holding bar must NOT stop stopwatch');
    assert.equal(hangMod.hangGame._stateForTest.laps.length, 0);
    // Feet leave box surface -> boxStayMs resets to 0
    hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [hangingPose]});
    assert.equal(hangMod.hangGame._stateForTest.boxStayMs, 0, 'Leaving box surface before 1.5s must reset boxStayMs');

    // Stay on box surface > 1.5s (31 frames = 1.55s) with hands on bar -> MUST stop & commit Lap 1!
    for (let i = 0; i < 31; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [standingOnBoxPose]});
    }
    assert.equal(hangMod.hangGame._stateForTest.state, 'paused', 'Staying on box surface > 1.5s must pause stopwatch');
    assert.equal(hangMod.hangGame._stateForTest.laps.length, 1, 'Stopping after > 1.5s on box must commit Lap 1');

    // Method 2B (short climber stands on box hands down -> jumps UP off box -> grabs bar with feet above box -> instant start!)
    const boxStandHandsDown = {
      ...standingOnBoxPose,
      leftHand: mk(0.40, 0.50), rightHand: mk(0.56, 0.50),
      leftWrist: mk(0.40, 0.48), rightWrist: mk(0.56, 0.48)
    };
    for (let i = 0; i < 6; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [boxStandHandsDown]});
    }
    hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [aboveBoxPose]});
    assert.equal(hangMod.hangGame._stateForTest.state, 'hanging', 'Method 2B: jumping off box to grab bar (feet above box) must start immediately');
    for (let i = 0; i < 12; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [aboveBoxPose]});
    }
    // Step back onto box AND release BOTH hands -> fast 0.45s stop (10 frames = 0.50s), NOT waiting 1.5s!
    for (let i = 0; i < 10; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [boxStandHandsDown]});
    }
    assert.equal(hangMod.hangGame._stateForTest.state, 'paused', 'Releasing both hands while standing on box must stop briskly (0.45s)');
    assert.equal(hangMod.hangGame._stateForTest.laps.length, 2, 'Hands-off stop on box must commit Lap 2');
    hangMod.hangGame.toggleBoxZone();
    hangMod.hangGame.stop();

    // Restart clean session for full 2-lap stopwatch test (Lap 1 ~3.0s -> pause -> Lap 2 ~2.5s -> finishSession)
    hangMod.hangGame.start({
      mode: 'camera',
      hangSensitivity: 'normal',
      onFinish: (_scores, details) => { finishedDetails = details; }
    });
    hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: []});

    // Lap 1: dead hang 1.0s + pull-up (拉上) 1.0s + single-hand hang (单手) 1.0s = 3.0s continuous SINGLE lap!
    for (let i = 0; i < 20; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [hangingPose]});
    }
    for (let i = 0; i < 20; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [pullUpPose]});
    }
    for (let i = 0; i < 20; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [oneHandPose]});
    }
    let st = hangMod.hangGame._stateForTest;
    assert.equal(st.state, 'hanging', 'Pull-up and single-hand hang (feet off ground) must NOT pause stopwatch');
    assert.equal(st.laps.length, 0, 'Must NOT commit lap until player releases and lands');
    assert.ok(st.currentLapMs >= 2800 && st.currentLapMs <= 3150, `Expected ~3000ms continuous Lap 1 across hang+pullup+oneHand, got ${st.currentLapMs}`);

    // Player 1 lets go & lands on the floor for 1.0s -> stopwatch pauses and commits Lap 1
    for (let i = 0; i < 20; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [handsOffPose]});
    }
    st = hangMod.hangGame._stateForTest;
    assert.equal(st.state, 'paused');
    assert.equal(st.laps.length, 1);
    assert.equal(st.currentLapMs, 0, 'Current lap must reset to 0 after pausing');
    const lap1Ms = st.laps[0].ms;
    assert.equal(st.totalMs, lap1Ms, 'Total stopwatch must stay paused at Lap 1 duration');

    // Next player enters, grips bar, lifts feet off ground for 2.5s -> Lap 2 starts from 0, total resumes from lap1Ms
    for (let i = 0; i < 50; i++) {
      hangMod.hangGame.update({w: 720, h: 1280, dt: 0.05, cameraVisible: true, players: [hangingPose]});
    }
    st = hangMod.hangGame._stateForTest;
    assert.equal(st.state, 'hanging');
    assert.ok(st.currentLapMs >= 2300 && st.currentLapMs <= 2650, `Lap 2 must count independently from 0 (~2500ms), got ${st.currentLapMs}`);
    assert.ok(st.totalMs > lap1Ms + 2200, 'Total stopwatch must resume accumulating from Lap 1');

    // Press Finish while still hanging -> commits Lap 2, exact sum, persists to history
    hangMod.hangGame.finishSession();
    assert.ok(finishedDetails && finishedDetails.hang === true);
    assert.equal(finishedDetails.laps.length, 2);
    const lapSum = finishedDetails.laps.reduce((s, l) => s + l.ms, 0);
    assert.equal(finishedDetails.totalMs, lapSum, 'Total must equal exact sum of all 0-based laps');
    assert.equal(hangMod.formatHangClock(65430), '01:05.43');

    // Save 5 more sessions (6 total) -> history keeps >= 5 sessions with all laps intact
    for (let k = 0; k < 5; k++) {
      hangMod.saveHangSession({
        ts: Date.now() + (k + 1) * 1000,
        laps: [{lap: 1, ms: 10000 + k * 500}, {lap: 2, ms: 15000 + k * 300}]
      });
    }
    const history = hangMod.getHangHistory();
    assert.ok(history.length >= 6, `History must persist at least 5 sessions (got ${history.length})`);
    assert.equal(history[0].laps.length, 2);
    assert.equal(history[0].totalMs, history[0].laps[0].ms + history[0].laps[1].ms);
    hangMod.hangGame.stop();
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

await check('live camera pinch-to-zoom maps iPhone multi-lens 0.5x-3x, aligns digital zoom with ROI, and removes external 0.5x picker', async () => {
  const trackerMod = await import(pathToFileURL(path.join(distDir, 'tracker.js')).href);
  assert.equal(typeof trackerMod.computeZoomProfile, 'function');
  assert.equal(typeof trackerMod.composeZoomAndRoi, 'function');
  assert.equal(typeof trackerMod.findRearLenses, 'function');

  // iPhone Back Triple Camera: min=1.0 (0.5x), initial zoom=2.0 (1.0x), max=10.0 (5.0x)
  const iosTriple = trackerMod.computeZoomProfile({
    caps: {zoom: {min: 1, max: 10}},
    settings: {zoom: 2},
    lensKind: 'multi'
  });
  assert.equal(iosTriple.hasHwZoom, true);
  assert.equal(iosTriple.hasUltraWide, true);
  assert.equal(iosTriple.minLogical, 0.5);
  assert.equal(iosTriple.oneXHw, 2);
  assert.equal(iosTriple.maxLogical, 5);

  // Front / webcam without hardware zoom -> clean 1.0x..3.0x digital zoom
  const frontCam = trackerMod.computeZoomProfile({caps: {}, settings: {}, lensKind: 'standard'});
  assert.equal(frontCam.hasHwZoom, false);
  assert.equal(frontCam.minLogical, 1);
  assert.equal(frontCam.maxLogical, 3);

  // Pixel-aligned digital zoom + mirrored ROI composition
  const comp = trackerMod.composeZoomAndRoi({x: 0.2, y: 0.1, w: 0.6, h: 0.8}, 2.0, true);
  assert.equal(comp.needsCrop, true);
  assert.ok(Math.abs(comp.unmirroredRoi.x - 0.2) < 1e-6);
  assert.ok(Math.abs(comp.videoCrop.x - 0.35) < 1e-6);
  assert.ok(Math.abs(comp.videoCrop.w - 0.30) < 1e-6);
  assert.ok(Math.abs(comp.videoCrop.y - 0.30) < 1e-6);
  assert.ok(Math.abs(comp.videoCrop.h - 0.40) < 1e-6);
  assert.equal(trackerMod.composeZoomAndRoi(null, 1.0, false).needsCrop, false);

  // MotionTracker.setZoom updates digital zoom + CSS transform cleanly
  const stubVideo = {style: {}, pause() {}, srcObject: null};
  const tr = new trackerMod.MotionTracker(stubVideo);
  tr.mirror = true;
  const z2 = tr.setZoom(2.0);
  assert.equal(z2.current, 2);
  assert.equal(tr.digitalZoom, 2);
  assert.ok(stubVideo.style.transform.includes('scaleX(-1)') && stubVideo.style.transform.includes('scale(2.000)'));

  // Setup page keeps only Front/Rear (no external 0.5x button) and stage includes in-screen zoom bar
  const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.ok(!html.includes('data-value="environment-wide"'), 'Setup must remove external 0.5x rear camera button');
  assert.ok(html.includes('id="camera-zoom-bar"') && html.includes('id="camera-zoom-toggle"'), 'Stage must include in-screen zoom bar and toggle');
});

const swingHeroMod = await import(pathToFileURL(path.join(distDir, 'swing-hero.js')).href);
await check('Sky Swing dusk lighting, glass reflections, speed lines, zero-snow exclusion & everyday SkinnedMesh 1:7.5 hero proportions', async () => {
  const swing3dSrc = fs.readFileSync(path.join(distDir, 'swing-3d.js'), 'utf8');
  const swingTexSrc = fs.readFileSync(path.join(distDir, 'swing-textures.js'), 'utf8');
  const swingHeroSrc = fs.readFileSync(path.join(distDir, 'swing-hero.js'), 'utf8');
  const swingSrc = fs.readFileSync(path.join(distDir, 'swing.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(distDir, 'app.js'), 'utf8');

  // 1. Dusk lighting, glass clearcoat+metalnessMap reflections, 3D speed-line ribbons & DPR <= 1.5
  assert.ok(swingTexSrc.includes('metalnessMap:'), 'building texture set must provide per-pane metalnessMap');
  assert.ok(swing3dSrc.includes('metalnessMap: set.metalnessMap') && swing3dSrc.includes('clearcoat: set.glass'), 'buildingMats must use MeshPhysicalMaterial clearcoat + metalnessMap');
  assert.ok(swing3dSrc.includes('speedLineInst') && swing3dSrc.includes('speedLineMat'), 'swing-3d.js must render 3D peripheral speed-line ribbons');
  assert.ok(swing3dSrc.includes('this.maxDpr = isMobile ? 1.25 : 1.5'), 'swing-3d.js must cap pixel ratio <= 1.5');
  assert.ok(swingSrc.includes('function drawSpeedLines('), 'swing.js must render 2D peripheral speed lines');

  // 2. Strict exclusion of snow / snowflakes in Sky Swing code (gameplay + calibration)
  const stripComments = s => s.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
  for (const [name, src] of [['swing-3d.js', swing3dSrc], ['swing-textures.js', swingTexSrc], ['swing-hero.js', swingHeroSrc], ['swing.js', swingSrc]]) {
    assert.ok(!/\bsnow(?:flake|field|fall)?\b/i.test(stripComments(src)), `${name} must not contain any snow/snowflake code`);
  }
  const snowCalls = appSrc.match(/drawFestiveSnow\(/g) || [];
  const guardedSnowCalls = appSrc.match(/if\s*\(\s*game\s*!==\s*swingGame\s*\)\s*drawFestiveSnow\(/g) || [];
  assert.equal(guardedSnowCalls.length, snowCalls.length, 'every drawFestiveSnow() call in app.js must exclude swingGame');

  // 3. Everyday Human THREE.SkinnedMesh, Preserved 17-Bone Hierarchy, 1:7.5 Proportions & Flat Daytime Shading
  const P = swingHeroMod.HERO_RIG_PROPORTIONS;
  assert.ok(P && typeof P === 'object', 'swing-hero.js must export HERO_RIG_PROPORTIONS');
  const headRatio = P.totalHeight / P.headHeight;
  const legRatio = (P.thighLen + P.calfLen + P.bootHeight) / P.totalHeight;
  const armReach = P.upperArmLen + P.forearmLen + P.handLen;
  const forearmRatio = P.forearmLen / P.upperArmLen;
  assert.equal(P.rootScale, 1.76, 'hero rig must preserve rootScale units (1.76)');
  assert.equal(P.totalHeight, 3.42, 'hero rig must preserve totalHeight units (3.42)');
  assert.ok(headRatio >= 7.2 && headRatio <= 7.8, `expected ~1:7.5 head ratio, got ${headRatio.toFixed(2)}`);
  assert.ok(P.shoulderX <= 0.30, `expected relaxed adult shoulders (<=0.30), got ${P.shoulderX}`);
  assert.ok(forearmRatio >= 0.78 && forearmRatio <= 0.88, `expected natural forearm/upper-arm ratio, got ${forearmRatio.toFixed(3)}`);
  assert.ok(P.handLen <= 0.25, `expected real-life hand length (<=0.25), got ${P.handLen}`);
  assert.ok(P.footLength >= 0.36, `expected real-life foot length (>=0.36), got ${P.footLength}`);
  assert.ok(P.thighLen > P.calfLen && legRatio >= 0.48 && legRatio <= 0.54, `expected balanced leg ratio (48-54%), got ${(legRatio * 100).toFixed(1)}%`);
  assert.ok(armReach >= 1.30 && armReach <= 1.48, `expected anatomical arm reach (1.30-1.48), got ${armReach.toFixed(3)}`);
  assert.ok(swingHeroSrc.includes('new THREE.Bone()') && swingHeroSrc.includes('new THREE.Skeleton(bones)'), 'hero rig must use THREE.Bone & THREE.Skeleton');
  assert.ok(swingHeroSrc.includes('new THREE.SkinnedMesh('), 'hero rig must use continuous THREE.SkinnedMesh');
  assert.ok(!swingHeroSrc.includes('.scale.x = -1'), 'hero rig must never use negative scale.x = -1');
  const heroCode = stripComments(swingHeroSrc);
  assert.ok(!heroCode.includes('MeshPhysicalMaterial') && !heroCode.includes('clearcoat') && !heroCode.includes('applyHeroPBRRim') && !heroCode.includes('specularIntensity'), 'hero material must disable specular, clearcoat, and rim lighting');
  assert.ok(swingHeroSrc.includes('const freeElbX = -(') && swingHeroSrc.includes('const webElbX = -('), 'elbows must flex forward (-X) instead of hyperextending backward');

  // Instantiate live SkinnedMesh rig in Node & validate bone hierarchy, zero detached joint spheres, weights, flat-daytime shading & animation!
  const heroGeos = swingHeroMod.createHeroGeometrySet();
  const hm = swingHeroMod.createHeroMesh(0, 1, heroGeos);
  assert.equal(hm.bones.length, 17, 'must preserve exact 17-bone hierarchy');
  assert.deepEqual(
    hm.bones.map(b => b.name),
    ['pelvis', 'spine', 'chest', 'neck', 'head', 'leftShoulder', 'leftElbow', 'leftHand', 'rightShoulder', 'rightElbow', 'rightHand', 'leftHip', 'leftKnee', 'leftAnkle', 'rightHip', 'rightKnee', 'rightAnkle']
  );
  assert.equal(hm.bodyMesh.isSkinnedMesh, true, 'bodyMesh must be a THREE.SkinnedMesh');
  assert.equal(hm.bodyMesh.skeleton, hm.skeleton, 'bodyMesh must be bound to skeleton');
  assert.equal(hm.bodyMesh.material.isMeshBasicMaterial, true, 'hero must use unlit flat-daytime MeshBasicMaterial');
  assert.equal(hm.bodyMesh.castShadow, false, 'hero must disable castShadow');
  assert.equal(hm.bodyMesh.receiveShadow, false, 'hero must disable receiveShadow');
  // Verify ZERO detached joint spheres/rigid sub-meshes attached to individual bones
  const boneChildMeshes = hm.bones.reduce((cnt, b) => cnt + b.children.filter(ch => ch.isMesh).length, 0);
  assert.equal(boneChildMeshes, 0, 'bones must have ZERO detached joint spheres or rigid segment meshes');
  // Verify every vertex skin weight is normalized to 1.0 and smooth multi-bone joint blending is active
  const sIdx = heroGeos.bodyGeo.attributes.skinIndex;
  const sWgt = heroGeos.bodyGeo.attributes.skinWeight;
  let blendedVerts = 0;
  for (let i = 0; i < sWgt.count; i++) {
    const w0 = sWgt.getX(i), w1 = sWgt.getY(i), w2 = sWgt.getZ(i), w3 = sWgt.getW(i);
    const sum = w0 + w1 + w2 + w3;
    assert.ok(Math.abs(sum - 1) < 1e-4, `vertex ${i} skin weights must sum to 1 (got ${sum})`);
    for (const bi of [sIdx.getX(i), sIdx.getY(i), sIdx.getZ(i), sIdx.getW(i)]) {
      assert.ok(bi >= 0 && bi < 17, `bone index ${bi} out of range`);
    }
    if ([w0, w1, w2, w3].filter(w => w > 0.02).length >= 2) blendedVerts++;
  }
  assert.ok(blendedVerts > 500, `expected smooth multi-bone joint blending across >500 vertices (got ${blendedVerts})`);
  // Verify updateHeroPose animates swinging & wristAnchor cleanly with zero NaN
  const THREE = await import(pathToFileURL(path.join(distDir, 'vendor/three/three.module.js')).href);
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpDir = new THREE.Vector3(), tmpUp = new THREE.Vector3(0, 1, 0);
  const mockHr = {
    id: 0, crashed: false, laneX: 0.15, baseX: 0, alt: 46, vy: 8,
    leftRope: {active: true, age: 0.2, anchorZ: 60, anchorAlt: 82, sideX: -1, shootT: 1},
    rightRope: {active: true, age: 0.2, anchorZ: 62, anchorAlt: 84, sideX: 1, shootT: 1}
  };
  for (let step = 1; step <= 10; step++) {
    swingHeroMod.updateHeroPose(hm, mockHr, {elapsed: step * 0.04, vz: 34, worldZ: 10}, false, 22.5, -13.2, tmpA, tmpB, tmpDir, tmpUp);
  }
  assert.equal(hm.root.visible, true);
  assert.equal(hm.leftRopeMesh.visible, true);
  assert.equal(hm.rightRopeMesh.visible, true);
  assert.ok(hm.leftArm.elbow.rotation.x < 0 && hm.rightArm.elbow.rotation.x < 0, 'elbows must flex forward during animation');
});

const qrMod = await import(pathToFileURL(path.join(distDir, 'qr-svg.js')).href);
const mrRealtimeMod = await import(pathToFileURL(path.join(distDir, 'music-remote-realtime.js')).href);
const mrMod = await import(pathToFileURL(path.join(distDir, 'music-remote.js')).href);
check('Music Remote supports URL deep-link, local QR SVG, Supabase Realtime config guard & Player/Remote control commands', () => {
  // 1. Game module lifecycle & lobby registration
  assert.equal(mrMod.musicRemoteGame.id, 'musicremote');
  mrMod.musicRemoteGame.start();
  mrMod.musicRemoteGame.stop();
  const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const appSrc = fs.readFileSync(path.join(distDir, 'app.js'), 'utf8');
  assert.ok(html.includes('id="music-remote-stage"') && html.includes('music-remote.css'), 'index.html must mount #music-remote-stage & music-remote.css');
  assert.ok(appSrc.includes("id:'musicremote'") && appSrc.includes('parseMusicRemoteUrl'), 'app.js must register Music Remote card & URL auto-entry');

  // 2. URL routing & pairing link builder
  assert.deepEqual(mrMod.parseMusicRemoteUrl('?mode=remote&room=4829'), {autoOpen: true, role: 'remote', room: '4829'});
  assert.deepEqual(mrMod.parseMusicRemoteUrl('?mode=player'), {autoOpen: true, role: 'player', room: ''});
  assert.deepEqual(mrMod.parseMusicRemoteUrl(''), {autoOpen: false, role: '', room: ''});
  const pairUrl = mrMod.buildPairingUrl('4829', 'https://kneesq.github.io/motion-arcade/');
  assert.equal(pairUrl, 'https://kneesq.github.io/motion-arcade/?mode=remote&room=4829');

  // 3. Pure local QR SVG encoder (finder pattern corners + valid SVG)
  const mat = qrMod.generateQrMatrix(pairUrl);
  assert.ok(mat.size >= 29 && mat.modules.length === mat.size * mat.size);
  assert.equal(mat.modules[0], 1, 'top-left finder corner must be dark');
  assert.equal(mat.modules[mat.size - 1], 1, 'top-right finder corner must be dark');
  assert.equal(mat.modules[(mat.size - 1) * mat.size], 1, 'bottom-left finder corner must be dark');
  const svg = qrMod.renderQrSvg(pairUrl);
  assert.ok(svg.startsWith('<svg ') && svg.includes('<path d="M') && svg.endsWith('</svg>'));

  // 4. Supabase Realtime config resolution & missing-env graceful guard
  const defaultCfg = mrRealtimeMod.resolveSupabaseConfig();
  assert.equal(defaultCfg.configured, true);
  assert.ok(mrRealtimeMod.buildRealtimeWebSocketUrl(defaultCfg.url, defaultCfg.key).startsWith('wss://'));
  const missingCfg = mrRealtimeMod.resolveSupabaseConfig({VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: ''});
  assert.equal(missingCfg.configured, false);
  assert.ok(missingCfg.error.includes('VITE_SUPABASE_URL'), 'missing Supabase env must return explicit user prompt');

  // 5. Player control command state machine (PLAY, PAUSE, RESTART, TOGGLE_LOOP, SELECT_TRACK, NEXT/PREV, SET_VOLUME, REQUEST_SYNC)
  const st = mrMod.createPlayerState('4829');
  st.tracks = [
    {id: 't0', name: 'Track A', duration: 120},
    {id: 't1', name: 'Track B', duration: 180}
  ];
  assert.equal(mrMod.applyControlCommand(st, {type: 'PLAY'}).effect, 'play');
  assert.equal(st.playing, true);
  assert.equal(st.currentIndex, 0);

  st.currentTime = 42;
  assert.equal(mrMod.applyControlCommand(st, {type: 'RESTART'}).effect, 'restart');
  assert.equal(st.currentTime, 0);
  assert.equal(st.playing, true);

  assert.equal(mrMod.applyControlCommand(st, {type: 'TOGGLE_LOOP'}).effect, 'loop');
  assert.equal(st.loop, true);
  assert.equal(mrMod.applyControlCommand(st, {type: 'SELECT_TRACK', index: 1}).effect, 'select');
  assert.equal(st.currentIndex, 1);
  assert.equal(mrMod.applyControlCommand(st, {type: 'SET_TRIM', start: 20, end: 95}).effect, 'trim');
  assert.equal(st.trimmed, true);
  assert.equal(st.trimStart, 20);
  assert.equal(st.trimEnd, 95);
  assert.equal(st.currentTime, 20, 'setting trim must move playhead inside [trimStart, trimEnd]');
  assert.equal(mrMod.applyControlCommand(st, {type: 'SEEK', time: 150}).effect, 'seek');
  assert.equal(st.currentTime, 95, 'seek must clamp inside active trim range');
  assert.equal(mrMod.applyControlCommand(st, {type: 'RESTART'}).effect, 'restart');
  assert.equal(st.currentTime, 20, 'restart must jump to trimStart when trimmed');
  assert.equal(mrMod.applyControlCommand(st, {type: 'SET_VOLUME', volume: 0.65}).effect, 'volume');
  assert.equal(st.volume, 0.65);
  assert.equal(mrMod.applyControlCommand(st, {type: 'PAUSE'}).effect, 'pause');
  assert.equal(st.playing, false);
  assert.equal(mrMod.applyControlCommand(st, {type: 'REQUEST_SYNC'}).effect, 'sync');

  const sync = mrMod.serializeSyncState(st);
  assert.equal(sync.roomCode, '4829');
  assert.equal(sync.currentTrackName, 'Track B');
  assert.equal(sync.loop, true);
  assert.equal(sync.trimmed, true);
  assert.equal(sync.trimStart, 20);
  assert.equal(sync.trimEnd, 95);
  assert.equal(sync.tracks.length, 2);

  assert.equal(mrMod.applyControlCommand(st, {type: 'SET_TRIM', reset: true}).effect, 'trim');
  assert.equal(st.trimmed, false);
  assert.equal(st.trimStart, 0);
  assert.equal(st.trimEnd, 180);
});

check('Sky Swing 3D enables world-space Triplanar + Vertex Displacement and wind-animated GPU Instanced Foliage', () => {
  const swing3dSrc = fs.readFileSync(path.join(distDir, 'swing-3d.js'), 'utf8');
  const swingTexSrc = fs.readFileSync(path.join(distDir, 'swing-textures.js'), 'utf8');
  // Displacement + Triplanar
  for (const tok of ['displacementMap:', 'rockDisplacementMap:', 'rockNormalMap:', 'forestDisplacementMap:', 'grassTuftMap:']) {
    assert.ok(swingTexSrc.includes(tok), `dist/swing-textures.js missing ${tok}`);
  }
  for (const tok of [
    'function applyTriplanarDisplacement(',
    'triSampleHeight(',
    'sampleTriColor(',
    'buildingBoxGeo',
    'canyonCliffGeo',
    'uTriWorldZ',
    'collectTex(m.displacementMap)'
  ]) {
    assert.ok(swing3dSrc.includes(tok), `dist/swing-3d.js missing Triplanar/Displacement feature: ${tok}`);
  }
  // GPU Instanced Foliage + Wind Sway
  for (const tok of [
    'function createGrassTuftGeometry(',
    'function applyInstancedFoliageWind(',
    'this.shrubInst',
    'this.forestFoliageInst',
    'this.foliageWindUniform',
    'setColorAt('
  ]) {
    assert.ok(swing3dSrc.includes(tok), `dist/swing-3d.js missing Instanced Foliage feature: ${tok}`);
  }
});

const gwMod = await import(pathToFileURL(path.join(distDir, 'gift-wheel.js')).href);
check('Gift Exchange Wheel enforces starter hold/return, cycle closure, deadlock swap protection & zero self-draws', () => {
  // 1. Lobby registration & no-camera standalone stage
  assert.equal(gwMod.giftWheelGame.id, 'giftwheel');
  gwMod.giftWheelGame.start();
  gwMod.giftWheelGame.stop();
  const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const appSrc = fs.readFileSync(path.join(distDir, 'app.js'), 'utf8');
  assert.ok(html.includes('id="gift-wheel-stage"') && html.includes('gift-wheel.css'), 'index.html must mount #gift-wheel-stage & gift-wheel.css');
  assert.ok(appSrc.includes("id:'giftwheel'") && appSrc.includes('openGiftWheel'), 'app.js must register Gift Wheel card & direct open without camera');
  assert.ok(!/gestureControl\.(?:suspend|resume)\s*\(/.test(appSrc), 'app.js must call gestureControl.suspendForGame()/resumeAfterGame(), not suspend()/resume()');

  // 2. Number parser: comma/space/newline/range/dedup & <2 guard
  const pRange = gwMod.parseGiftNumbers('1-5, 3, 5\n8 10');
  assert.equal(pRange.ok, true);
  assert.deepEqual(pRange.numbers, [1, 2, 3, 4, 5, 8, 10]);
  assert.equal(pRange.duplicatesRemoved, 2);
  assert.equal(gwMod.parseGiftNumbers('7, 7').ok, false, 'fewer than 2 unique numbers must fail');
  assert.equal(gwMod.parseGiftNumbers('').ok, false, 'empty input must fail');

  // 3. Exact required scenario #1: [2, 6, 9, 10]
  // Start 2 (2 removed) -> draw 6 (2 added back, 6 removed) -> 6 draws 2 (cycle closed)
  // -> start 9 (9 removed, pool [10]) -> draw 10 (9 added back, pool [9]) -> 10 draws 9 -> finished, 0 self-draws
  let st = gwMod.createGiftWheelState([2, 6, 9, 10]);
  assert.equal(st.phase, 'pick_starter');
  assert.deepEqual(st.wheelPool, [2, 6, 9, 10]);

  st = gwMod.selectStarter(st, 2);
  assert.equal(st.phase, 'ready_spin');
  assert.equal(st.currentDrawer, 2);
  assert.equal(st.chainStart, 2);
  assert.deepEqual(st.wheelPool, [6, 9, 10], 'starter 2 must be temporarily removed from wheel');

  st = gwMod.drawFromWheel(st, 6);
  assert.equal(st.phase, 'ready_spin');
  assert.equal(st.currentDrawer, 6);
  assert.deepEqual(st.wheelPool, [2, 9, 10], '6 must be removed and starter 2 must be added back to wheel');
  assert.equal(st.starterReturnedToWheel, true);
  assert.deepEqual(st.pairs, [{from: 2, to: 6}]);

  st = gwMod.drawFromWheel(st, 2);
  assert.equal(st.phase, 'pick_starter', 'closing [2->6->2] with [9,10] left must start a new chain');
  assert.deepEqual(st.cycles, [[2, 6, 2]]);
  assert.deepEqual(st.remainingPlayers, [9, 10]);
  assert.deepEqual(st.wheelPool, [9, 10]);

  st = gwMod.selectStarter(st, 9);
  assert.equal(st.phase, 'ready_spin');
  assert.equal(st.currentDrawer, 9);
  assert.deepEqual(st.wheelPool, [10], 'starter 9 must be temporarily removed leaving [10]');

  st = gwMod.drawFromWheel(st, 10);
  assert.equal(st.phase, 'ready_spin');
  assert.equal(st.currentDrawer, 10);
  assert.deepEqual(st.wheelPool, [9], '10 removed and starter 9 added back leaving [9]');

  st = gwMod.drawFromWheel(st, 9);
  assert.equal(st.phase, 'finished');
  assert.deepEqual(st.cycles, [[2, 6, 2], [9, 10, 9]]);
  assert.deepEqual(st.pairs, [
    {from: 2, to: 6},
    {from: 6, to: 2},
    {from: 9, to: 10},
    {from: 10, to: 9}
  ]);
  assert.equal(gwMod.verifyNoSelfDraws(st), true, 'all players must receive another player gift with 0 self-draws');

  // Verify Undo reverts cleanly one step at a time
  const undone = gwMod.undoGiftWheelStep(st);
  assert.equal(undone.phase, 'ready_spin');
  assert.equal(undone.currentDrawer, 10);
  assert.deepEqual(undone.wheelPool, [9]);

  // 4. Exact required scenario #2: Deadlock protection when only 1 player remains ([2, 6, 9])
  let dl = gwMod.createGiftWheelState([2, 6, 9]);
  dl = gwMod.selectStarter(dl, 2);
  dl = gwMod.drawFromWheel(dl, 6);
  dl = gwMod.drawFromWheel(dl, 2);
  assert.equal(dl.phase, 'deadlock', 'only 1 player (9) left after [2->6->2] must trigger deadlock protection');
  assert.equal(dl.currentDrawer, 9);
  assert.deepEqual(dl.remainingPlayers, [9]);

  // Resolve deadlock by splicing lone player 9 into pair 0 (2 -> 6) => 2 -> 9 and 9 -> 6
  const resolved = gwMod.resolveDeadlock(dl, 0);
  assert.equal(resolved.phase, 'finished');
  assert.equal(gwMod.verifyNoSelfDraws(resolved), true, 'deadlock resolution must guarantee 0 self-draws & bijection');
  assert.deepEqual(resolved.pairs.map(p => [p.from, p.to]), [[2, 9], [9, 6], [6, 2]]);
  assert.deepEqual(resolved.cycles, [[2, 9, 6, 2]]);

  // Undo deadlock resolution returns cleanly to deadlock state
  const undoneDl = gwMod.undoGiftWheelStep(resolved);
  assert.equal(undoneDl.phase, 'deadlock');
  assert.equal(undoneDl.currentDrawer, 9);

  // Result export formatting contains all pairs & verification line
  const summaryText = gwMod.formatGiftWheelResults(resolved);
  assert.ok(summaryText.includes('2 号 → 9 号') && summaryText.includes('9 号 → 6 号') && summaryText.includes('0 人自抽'));

  // 5. New mode: hold_until_last (starter's gift stays off wheel until only 1 other number remains, then both spin together!)
  let hl = gwMod.createGiftWheelState([2, 6, 9, 10], {mode: gwMod.GIFT_WHEEL_MODES.HOLD_UNTIL_LAST});
  assert.equal(hl.mode, 'hold_until_last');
  hl = gwMod.selectStarter(hl, 2);
  assert.deepEqual(hl.wheelPool, [6, 9, 10], 'starter 2 starts held off wheel');

  // 2 draws 6 -> 2 other numbers [9, 10] remain, so starter 2 MUST STAY HELD OFF!
  hl = gwMod.drawFromWheel(hl, 6);
  assert.equal(hl.currentDrawer, 6);
  assert.equal(hl.starterReturnedToWheel, false, 'starter 2 must remain held off while >= 2 other numbers remain');
  assert.deepEqual(hl.wheelPool, [9, 10]);

  // 6 draws 9 -> only 1 other number [10] remains, so starter 2 NOW JOINS for the final 2 together [2, 10]!
  const beforeFinalTwo = hl;
  hl = gwMod.drawFromWheel(hl, 9);
  assert.equal(hl.currentDrawer, 9);
  assert.equal(hl.starterReturnedToWheel, true, 'starter 2 must join once only 1 other number remains');
  assert.deepEqual(hl.wheelPool, [2, 10], 'last remaining number 10 and starter 2 must spin together');
  assert.equal(hl.lastEvent.finalTwoTogether, true);

  // Undo across the starter-join boundary restores held state cleanly
  const undoneHl = gwMod.undoGiftWheelStep(hl);
  assert.equal(undoneHl.starterReturnedToWheel, false);
  assert.deepEqual(undoneHl.wheelPool, beforeFinalTwo.wheelPool);

  // Path A: 9 draws 10 -> 10 gets 2 -> single full cycle [2 -> 6 -> 9 -> 10 -> 2], 0 self-draws
  let hlA = gwMod.drawFromWheel(hl, 10);
  assert.equal(hlA.currentDrawer, 10);
  assert.deepEqual(hlA.wheelPool, [2]);
  hlA = gwMod.drawFromWheel(hlA, 2);
  assert.equal(hlA.phase, 'finished');
  assert.deepEqual(hlA.cycles, [[2, 6, 9, 10, 2]]);
  assert.equal(gwMod.verifyNoSelfDraws(hlA), true);

  // Path B: 9 draws 2 -> closes [2 -> 6 -> 9 -> 2] leaving lone 10 -> deadlock swap resolves with 0 self-draws
  let hlB = gwMod.drawFromWheel(hl, 2);
  assert.equal(hlB.phase, 'deadlock');
  assert.equal(hlB.currentDrawer, 10);
  hlB = gwMod.resolveDeadlock(hlB, 0);
  assert.equal(hlB.phase, 'finished');
  assert.equal(gwMod.verifyNoSelfDraws(hlB), true);

  // N=2 edge case in hold_until_last mode
  let hl2 = gwMod.createGiftWheelState([2, 6], {mode: gwMod.GIFT_WHEEL_MODES.HOLD_UNTIL_LAST});
  hl2 = gwMod.selectStarter(hl2, 2);
  assert.deepEqual(hl2.wheelPool, [6]);
  hl2 = gwMod.drawFromWheel(hl2, 6);
  assert.deepEqual(hl2.wheelPool, [2]);
  hl2 = gwMod.drawFromWheel(hl2, 2);
  assert.equal(hl2.phase, 'finished');
  assert.equal(gwMod.verifyNoSelfDraws(hl2), true);
});

// 44. Air Music (空气音乐) — strict 3D pinch, 0.5s hold-to-pull, strings, top 1/3 cymbals & bottom 2/3 drums, and palm-clap clear
const airMusicMod = await import(pathToFileURL(path.join(distDir, 'air-music.js')).href);
check('Air Music (空气音乐): strict pinch, 0.5s hold, length->pitch, pluck, drums top 1/3 cymbal & bottom 2/3 drum, palm-clap clear', () => {
  const appSrc = fs.readFileSync(path.join(distDir, 'app.js'), 'utf8');
  const optsSrc = fs.readFileSync(path.join(distDir, 'game-options.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.ok(appSrc.includes("id:'airmusic'") && appSrc.includes('airMusicGame'), 'app.js must register airmusic lobby card and module');
  assert.ok(appSrc.includes("tracker.preload('hand', 2)"), 'app.js must preload 2-hand HandLandmarker for Air Music');
  assert.ok(appSrc.includes('game !== smallMagicGame) ctx.clearRect'), 'app.js must clear canvas over live camera for Air Music');
  assert.ok(optsSrc.includes('airMusicMode') && optsSrc.includes('airMusicScale') && optsSrc.includes('airMusicTimbre'), 'game-options.js must expose Air Music options');
  assert.ok(htmlSrc.includes('14 款'), 'index.html must mention 14 games');
  assert.ok(fs.existsSync(path.join(distDir, 'assets/air-music.svg')), 'air-music.svg card artwork must exist');
  assert.equal(airMusicMod.PINCH_HOLD_SEC, 0.5, '2-hand pinch hold duration must be 0.5s');

  // Helper to build a synthetic 21-landmark hand centered at (cx, cy) with realistic thumb [2-3-4] & index [5-6-7-8] chains
  function makeHand(cx, cy, pinched = false, handedness = 'Left', {loose = false, zGap = 0, rotated = false} = {}) {
    const lm = Array.from({length: 21}, () => ({x: cx, y: cy, z: 0}));
    lm[0] = {x: cx, y: cy + 0.08, z: 0}; // wrist
    lm[2] = {x: cx - 0.028, y: cy + 0.02, z: 0};
    lm[5] = {x: cx - 0.020, y: cy, z: 0};
    lm[9] = {x: cx, y: cy, z: 0};        // middle MCP (palmScale ~ 0.08)
    lm[17] = {x: cx + 0.025, y: cy, z: 0};
    if (rotated) {
      // Simulates rotating palm while thumb & index are STILL pinched: z jumps & tips shift slightly apart (~0.48 scale),
      // while trailing bones [3—4] & [6—7—8] stay right next to each other!
      lm[3] = {x: cx - 0.012, y: cy - 0.018, z: 0.02};
      lm[4] = {x: cx - 0.019, y: cy - 0.032, z: 0.04};
      lm[6] = {x: cx - 0.008, y: cy - 0.014, z: -0.01};
      lm[7] = {x: cx - 0.002, y: cy - 0.025, z: -0.01};
      lm[8] = {x: cx + 0.019, y: cy - 0.032, z: -0.01};
    } else if (pinched) {
      lm[3] = {x: cx - 0.016, y: cy - 0.015, z: 0};
      lm[4] = {x: cx - 0.004, y: cy - 0.03, z: 0};
      lm[6] = {x: cx - 0.012, y: cy - 0.016, z: 0};
      lm[7] = {x: cx - 0.004, y: cy - 0.024, z: 0};
      lm[8] = {x: cx + 0.004, y: cy - 0.03, z: zGap};
    } else if (loose) {
      // Relaxed near-ish fingers (~0.34 palmScale apart) — MUST NOT count as pinched on engage!
      lm[3] = {x: cx - 0.022, y: cy - 0.015, z: 0};
      lm[4] = {x: cx - 0.014, y: cy - 0.03, z: 0};
      lm[6] = {x: cx + 0.008, y: cy - 0.016, z: 0};
      lm[7] = {x: cx + 0.012, y: cy - 0.024, z: 0};
      lm[8] = {x: cx + 0.014, y: cy - 0.03, z: 0};
    } else {
      // Explicitly open thumb & index: BOTH fingertips and trailing bones [3-4] & [6-7-8] wide apart!
      lm[3] = {x: cx - 0.044, y: cy - 0.008, z: 0};
      lm[4] = {x: cx - 0.055, y: cy - 0.02, z: 0};
      lm[6] = {x: cx + 0.018, y: cy - 0.026, z: 0};
      lm[7] = {x: cx + 0.032, y: cy - 0.048, z: 0};
      lm[8] = {x: cx + 0.045, y: cy - 0.07, z: 0};
    }
    lm[12] = {x: cx + 0.01, y: cy - 0.08, z: 0};
    return {
      handedness,
      landmarks: lm,
      palmScale: 0.08,
      palmCenter: {x: cx, y: cy},
      indexTip: lm[8]
    };
  }

  // Helper to gather ALL 4 fingertips (L4, L8, R4, R8) at midpoint for >= 0.5s, pull apart (surviving palm rotation!), THEN open wide to release
  function pinchHoldAndRelease(x1, y1, x2, y2, {testRotation = false} = {}) {
    const mx = (x1 + x2) * 0.5;
    const my = (y1 + y2) * 0.5;
    // 1. All 4 points together at shared midpoint for 0.54s (> 0.5s)
    for (let i = 0; i < 6; i++) {
      airMusicMod.airMusicGame.update({
        dt: 0.09,
        cameraVisible: true,
        hands: [makeHand(mx - 0.02, my, true, 'Left'), makeHand(mx + 0.02, my, true, 'Right')]
      });
    }
    // 2. Pull pinched hands apart to target endpoints
    airMusicMod.airMusicGame.update({
      dt: 0.05,
      cameraVisible: true,
      hands: [makeHand(x1, y1, true, 'Left'), makeHand(x2, y2, true, 'Right')]
    });
    if (testRotation) {
      // Rotate palm while pulling (z jumps & tips slightly offset while trailing bones stay close) -> MUST NOT drop stretch!
      for (let i = 0; i < 4; i++) {
        airMusicMod.airMusicGame.update({
          dt: 0.05,
          cameraVisible: true,
          hands: [makeHand(x1, y1, false, 'Left', {rotated: true}), makeHand(x2, y2, true, 'Right')]
        });
      }
      assert.ok(airMusicMod.airMusicGame._stateForTest.stretch != null, 'rotating palm while thumb & index bones stay close must NOT prematurely anchor string');
      // Momentary 1-hand occlusion flicker (0.12s < 0.28s) during rotation -> MUST NOT drop stretch!
      airMusicMod.airMusicGame.update({dt: 0.06, cameraVisible: true, hands: [makeHand(x2, y2, true, 'Right')]});
      airMusicMod.airMusicGame.update({dt: 0.06, cameraVisible: true, hands: [makeHand(x2, y2, true, 'Right')]});
      assert.ok(airMusicMod.airMusicGame._stateForTest.stretch != null, 'brief rotation occlusion must keep active stretch alive');
      // Recover rotated hand seamlessly back into stretch
      airMusicMod.airMusicGame.update({
        dt: 0.04,
        cameraVisible: true,
        hands: [makeHand(x1, y1, false, 'Left', {rotated: true}), makeHand(x2, y2, true, 'Right')]
      });
      assert.ok(airMusicMod.airMusicGame._stateForTest.stretch != null, 'reappearing rotated pinched hand must stay locked onto stretch');
    }
    // 3. Explicitly open both hands' thumb & index wide for >= RELEASE_CONFIRM_SEC (0.08s) to anchor!
    for (let i = 0; i < 3; i++) {
      airMusicMod.airMusicGame.update({
        dt: 0.04,
        cameraVisible: true,
        hands: [makeHand(x1, y1, false, 'Left'), makeHand(x2, y2, false, 'Right')]
      });
    }
  }

  // 1. Strict 3D pinch engage + rotation-proof bone-aware release detection
  assert.equal(airMusicMod.detectHandPinch(makeHand(0.3, 0.5, true), false).pinched, true, 'touching thumb[4] & index[8] must register as pinched');
  assert.equal(airMusicMod.detectHandPinch(makeHand(0.3, 0.5, false, 'Left', {loose: true}), false).pinched, false, 'non-touching loose fingers must NOT register as pinched');
  assert.equal(airMusicMod.detectHandPinch(makeHand(0.3, 0.5, true, 'Left', {zGap: 0.03}), false).pinched, false, 'z-separated overlapping fingers must NOT register as pinched');
  assert.equal(airMusicMod.detectHandPinch(makeHand(0.3, 0.5, false, 'Left', {rotated: true}), true, true).pinched, true, 'rotated pinched hand with close trailing bones must STAY pinched during stretch');
  assert.equal(airMusicMod.detectHandPinch(makeHand(0.3, 0.5, false), true, true).pinched, false, 'explicitly opened thumb & index (tips + trailing bones wide) must release pinch');

  // 2. Pure pitch & percussion classification helpers
  const shortNote = airMusicMod.lengthToStringNote(0.14, 'pentatonic');
  const longNote = airMusicMod.lengthToStringNote(0.75, 'pentatonic');
  assert.ok(shortNote.freq > longNote.freq, 'shorter string must produce higher pitch than longer string');

  const smallDrum = airMusicMod.classifyPercussionBySize('drum', 0.12);
  const bigDrum = airMusicMod.classifyPercussionBySize('drum', 0.42);
  assert.equal(smallDrum.zone, 'drum');
  assert.equal(bigDrum.zone, 'drum');
  assert.ok(smallDrum.baseFreq > bigDrum.baseFreq, 'smaller drum must have higher pitch than larger drum');

  const splashCymbal = airMusicMod.classifyPercussionBySize('cymbal', 0.14);
  const rideCymbal = airMusicMod.classifyPercussionBySize('cymbal', 0.40);
  assert.equal(splashCymbal.zone, 'cymbal');
  assert.equal(rideCymbal.zone, 'cymbal');
  assert.ok(splashCymbal.baseFreq > rideCymbal.baseFreq, 'smaller cymbal must have higher pitch than larger cymbal');

  // 3. Camera 2-hand Strings lifecycle:
  //    - Hands pinched APART even for > 0.5s -> MUST NOT create any string!
  //    - All 4 points TOGETHER for < 0.5s then released -> MUST NOT create any string!
  //    - All 4 points TOGETHER for >= 0.5s -> pull apart -> release -> anchors string!
  let uiChanges = 0;
  airMusicMod.airMusicGame.start({
    options: {airMusicMode: 'strings', airMusicScale: 'pentatonic', airMusicTimbre: 'harp'},
    onUiChange: () => { uiChanges++; }
  });
  let st = airMusicMod.airMusicGame._stateForTest;
  assert.equal(st.mode, 'strings');
  assert.equal(st.strings.length, 0);

  // Case A: Both hands pinched FAR APART for 0.8s -> MUST NOT arm or create string!
  for (let i = 0; i < 9; i++) {
    airMusicMod.airMusicGame.update({
      dt: 0.09,
      cameraVisible: true,
      hands: [makeHand(0.20, 0.45, true, 'Left'), makeHand(0.80, 0.45, true, 'Right')]
    });
  }
  assert.equal(st.stretch, null, 'pinched hands that are NOT together must NEVER arm stretch');
  assert.equal(st.pinchHoldTime, 0);
  airMusicMod.airMusicGame.update({
    dt: 0.02,
    cameraVisible: true,
    hands: [makeHand(0.20, 0.45, false, 'Left'), makeHand(0.80, 0.45, false, 'Right')]
  });
  assert.equal(st.strings.length, 0, 'releasing pinched hands that were never together must NOT create any string');

  // Case B: All 4 points TOGETHER for only 0.27s (< 0.5s), then pulled apart & released -> MUST NOT create string!
  for (let i = 0; i < 3; i++) {
    airMusicMod.airMusicGame.update({
      dt: 0.09,
      cameraVisible: true,
      hands: [makeHand(0.48, 0.45, true, 'Left'), makeHand(0.52, 0.45, true, 'Right')]
    });
  }
  assert.equal(st.stretch, null, 'stretch must stay null before 0.5s 4-point hold completes');
  assert.ok(st.pinchCharge && st.pinchCharge.progress > 0 && st.pinchCharge.progress < 1, 'pinchCharge progress must be visible during 0.5s 4-point hold');
  // Pull apart early before 0.5s -> cancels immediately!
  airMusicMod.airMusicGame.update({
    dt: 0.05,
    cameraVisible: true,
    hands: [makeHand(0.25, 0.45, true, 'Left'), makeHand(0.75, 0.45, true, 'Right')]
  });
  airMusicMod.airMusicGame.update({
    dt: 0.05,
    cameraVisible: true,
    hands: [makeHand(0.25, 0.45, false, 'Left'), makeHand(0.75, 0.45, false, 'Right')]
  });
  assert.equal(st.strings.length, 0, 'pulling apart before 0.5s 4-point hold must NOT create any string');

  // Case C: Hold all 4 points TOGETHER >= 0.5s & pull SHORT string (surviving palm rotation & brief occlusion!)
  pinchHoldAndRelease(0.60, 0.38, 0.76, 0.38, {testRotation: true});
  assert.equal(st.strings.length, 1, 'holding all 4 points together >= 0.5s then pulling apart must anchor short string');

  // Hold all 4 points TOGETHER >= 0.5s & pull LONG string at bottom (0.15, 0.72) -> (0.85, 0.72)
  pinchHoldAndRelease(0.15, 0.75, 0.85, 0.75);
  assert.equal(st.strings.length, 2);
  assert.ok(st.strings[0].freq > st.strings[1].freq, 'placed short string must have higher pitch than placed long string');

  // Swipe an open hand's index fingertip across string 1 (y ~ 0.72) after post-create cooldown to pluck it
  const prevNotes = st.noteCount;
  airMusicMod.airMusicGame.update({dt: 0.15, cameraVisible: true, hands: [makeHand(0.45, 0.72, false, 'Right')]}); // indexTip y = 0.65 (above)
  airMusicMod.airMusicGame.update({dt: 0.02, cameraVisible: true, hands: [makeHand(0.45, 0.86, false, 'Right')]}); // indexTip y = 0.79 (below -> crosses y=0.72)
  assert.ok(st.noteCount > prevNotes, 'swiping fingertip across string must pluck it');
  assert.ok(st.strings[1].vibAmp > 0, 'plucked string must vibrate');

  // Calm two-palm merge (双掌合并) in Strings mode -> clears ALL strings!
  // Advance past 0.35s post-pinch grace, then hold two open palms merged together
  airMusicMod.airMusicGame.update({dt: 0.25, cameraVisible: true, hands: [makeHand(0.48, 0.50, false, 'Left'), makeHand(0.52, 0.50, false, 'Right')]});
  airMusicMod.airMusicGame.update({dt: 0.09, cameraVisible: true, hands: [makeHand(0.48, 0.50, false, 'Left'), makeHand(0.52, 0.50, false, 'Right')]});
  assert.equal(st.strings.length, 0, 'merging both open palms together must clear ALL strings');
  assert.equal(st.clapClearCount, 1);

  // 4. Mode switch to Drums: Top 1/3 (< 1/3) = Cymbal (碟), Bottom 2/3 (>= 1/3) = Drum (鼓)
  airMusicMod.airMusicGame.action(0, 'mode:drums');
  assert.equal(st.mode, 'drums');
  assert.ok(uiChanges >= 1, 'mode switch must notify onUiChange');

  // Stretch cymbal in Top 1/3 (y ~ 0.18) with 4-point >= 0.5s hold
  pinchHoldAndRelease(0.22, 0.21, 0.40, 0.21);
  assert.equal(st.pads.length, 1);
  assert.equal(st.pads[0].zone, 'cymbal', 'pad anchored in top 1/3 must be a cymbal (碟)');

  // Stretch small drum & large drum in Bottom 2/3 (y ~ 0.65) with 4-point >= 0.5s hold
  pinchHoldAndRelease(0.20, 0.68, 0.34, 0.68);
  pinchHoldAndRelease(0.55, 0.68, 0.92, 0.68);
  assert.equal(st.pads.length, 3);
  assert.equal(st.pads[1].zone, 'drum', 'pad anchored in bottom 2/3 must be a drum (鼓)');
  assert.equal(st.pads[2].zone, 'drum');
  assert.ok(st.pads[1].baseFreq > st.pads[2].baseFreq, 'smaller drum pad must have higher pitch than larger drum pad');

  // Strike the cymbal with an open hand moving into it (after post-create cooldown)
  const prevHits = st.hitCount;
  const cPad = st.pads[0];
  airMusicMod.airMusicGame.update({dt: 0.15, cameraVisible: true, hands: [makeHand(cPad.cx, 0.45, false, 'Right')]});
  airMusicMod.airMusicGame.update({dt: 0.02, cameraVisible: true, hands: [makeHand(cPad.cx, cPad.cy, false, 'Right')]});
  assert.ok(st.hitCount > prevHits, 'hand moving into cymbal pad must trigger percussion hit');
  assert.ok(cPad.hit > 0, 'struck cymbal must flash');

  // Two-palm merge (双掌合并) in Drums mode -> clears ALL drums & cymbals!
  // First separate hands to re-arm after prior clear, then merge palms together
  for (let i = 0; i < 10; i++) {
    airMusicMod.airMusicGame.update({dt: 0.1, cameraVisible: true, hands: [makeHand(0.20, 0.50, false, 'Left'), makeHand(0.80, 0.50, false, 'Right')]});
  }
  airMusicMod.airMusicGame.update({dt: 0.05, cameraVisible: true, hands: [makeHand(0.49, 0.50, false, 'Left'), makeHand(0.51, 0.50, false, 'Right')]});
  assert.equal(st.pads.length, 0, 'merging both open palms together must clear ALL drums & cymbals');
  assert.equal(st.clapClearCount, 2);

  // 5. Preset, Undo, Clear, and Demo pointer interaction
  airMusicMod.airMusicGame.action(0, 'preset');
  assert.ok(st.pads.length >= 6 && st.pads.some(p => p.zone === 'cymbal') && st.pads.some(p => p.zone === 'drum'), 'drums preset must include both top cymbals and bottom drums');
  const beforeUndo = st.pads.length;
  airMusicMod.airMusicGame.action(0, 'undo');
  assert.equal(st.pads.length, beforeUndo - 1, 'undo must remove the last pad');

  // Demo pointer tap on a drum pad triggers hit
  const hitsBeforeTap = st.hitCount;
  const firstPad = st.pads[0];
  airMusicMod.airMusicGame.pointer(firstPad.cx, firstPad.cy, 0, true, false);
  airMusicMod.airMusicGame.pointer(firstPad.cx, firstPad.cy, 0, false, true);
  assert.ok(st.hitCount > hitsBeforeTap, 'demo pointer tap on drum pad must strike it');

  airMusicMod.airMusicGame.action(0, 'clear');
  assert.equal(st.pads.length, 0, 'clear must remove all pads');

  // 6. Verify 7-string, 8-string, and 10-string exact note presets & setup options
  assert.ok(optsSrc.includes('data-choice="strings7"') && optsSrc.includes('data-choice="strings8"') && optsSrc.includes('data-choice="strings10"'), 'game-options.js must expose 7根弦, 8根弦, and 10根弦 choices');
  const expectedSets = {
    strings7: ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4'],
    strings8: ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5'],
    strings10: ['G3', 'A3', 'C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5']
  };
  for (const [key, expectedNotes] of Object.entries(expectedSets)) {
    assert.deepEqual(
      airMusicMod.AIR_MUSIC_STRING_SETS[key].midis.map(airMusicMod.midiToName),
      expectedNotes,
      `${key} must match exact note list`
    );
    airMusicMod.airMusicGame.start({airMusicMode: 'strings', airMusicScale: key, airMusicTimbre: 'harp'});
    airMusicMod.airMusicGame.action(0, 'preset');
    const pst = airMusicMod.airMusicGame._stateForTest;
    assert.equal(pst.strings.length, expectedNotes.length, `${key} preset must create exactly ${expectedNotes.length} strings`);
    // Top-to-bottom is highest note to lowest note -> reversed equals expected low-to-high list
    assert.deepEqual(
      pst.strings.map(s => s.noteName).reverse(),
      expectedNotes,
      `${key} preset strings must contain exact notes in pitch order`
    );
  }

  // 7. Mode 3 (DRAW / 旋律画线): full-height sweeping playhead + single-hand pinch drawing + 10-string vertical pitch!
  assert.ok(optsSrc.includes('data-choice="draw"'), 'game-options.js must expose draw mode');
  const laneNotes = Array.from({length: 10}, (_, r) => airMusicMod.yToTenStringNote(0.08 + ((r + 0.5) / 10) * 0.82).noteName);
  assert.deepEqual(laneNotes, ['C5', 'B4', 'A4', 'G4', 'F4', 'E4', 'D4', 'C4', 'A3', 'G3'], 'top-to-bottom 10 lanes must match exact 10-string arrangement');

  airMusicMod.airMusicGame.start({airMusicMode: 'draw', airMusicTimbre: 'harp'});
  const dst = airMusicMod.airMusicGame._stateForTest;
  assert.equal(dst.mode, 'draw');
  assert.equal(dst.strokes.length, 0);

  // Single hand thumb+index pinch draws immediately (no 0.5s wait, no 2 hands required!)
  // Draw a top stroke near y=0.12 (C5) across x=0.25..0.38
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.25, 0.15, true, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.32, 0.15, true, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.38, 0.15, true, 'Right')]});
  // Explicit open release >= DRAW_RELEASE_GRACE_SEC (0.14s) -> stroke finalized cleanly!
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.08, cameraVisible: true, hands: [makeHand(0.38, 0.15, false, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.08, cameraVisible: true, hands: [makeHand(0.38, 0.15, false, 'Right')]});
  assert.equal(dst.strokes.length, 1, 'single-hand pinch must draw a freehand stroke immediately');
  assert.ok(dst.strokes[0].points.length >= 3);

  // Draw a bottom stroke near y=0.88 (G3) across x=0.55..0.68
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.55, 0.90, true, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.68, 0.90, true, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.08, cameraVisible: true, hands: [makeHand(0.68, 0.90, false, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.08, cameraVisible: true, hands: [makeHand(0.68, 0.90, false, 'Right')]});
  assert.equal(dst.strokes.length, 2);

  // Advance playhead across the whole screen (6s loop) -> must play top stroke (C5) then bottom stroke (G3)!
  const notesTriggered = [];
  let prevCount = dst.noteCount;
  for (let i = 0; i < 65; i++) {
    airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.1, cameraVisible: true, hands: []});
    if (dst.noteCount > prevCount) {
      notesTriggered.push(dst.lastDrawNote);
      prevCount = dst.noteCount;
    }
  }
  assert.ok(notesTriggered.includes('C5'), `playhead sweeping top stroke must trigger C5 (got ${notesTriggered.join(',')})`);
  assert.ok(notesTriggered.includes('G3'), `playhead sweeping bottom stroke must trigger G3 (got ${notesTriggered.join(',')})`);

  // Two-palm merge clears all drawn strokes!
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.1, cameraVisible: true, hands: [makeHand(0.48, 0.50, false, 'Left'), makeHand(0.52, 0.50, false, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.1, cameraVisible: true, hands: [makeHand(0.48, 0.50, false, 'Left'), makeHand(0.52, 0.50, false, 'Right')]});
  assert.equal(dst.strokes.length, 0, 'merging both open palms must clear all drawn strokes');

  // Preset, undo, demo pointer draw, clear in Draw mode
  airMusicMod.airMusicGame.action(0, 'preset');
  assert.ok(dst.strokes.length >= 10, 'draw preset must populate a multi-stroke melody');
  const beforeUndoDraw = dst.strokes.length;
  airMusicMod.airMusicGame.action(0, 'undo');
  assert.equal(dst.strokes.length, beforeUndoDraw - 1);
  airMusicMod.airMusicGame.pointer(0.2, 0.4, 0, true, false);
  airMusicMod.airMusicGame.pointer(0.4, 0.5, 0, false, false);
  airMusicMod.airMusicGame.pointer(0.4, 0.5, 0, false, true);
  assert.equal(dst.strokes.length, beforeUndoDraw, 'demo pointer drag must add a drawn stroke');
  airMusicMod.airMusicGame.action(0, 'clear');
  assert.equal(dst.strokes.length, 0);

  // 8. Smoothness, Aspect-Ratio Rotation Immunity, One-Euro Filter, Dropout Bridge, Speed & Lane-Snap!
  const trackerSrc = fs.readFileSync(path.join(distDir, 'tracker.js'), 'utf8');
  assert.ok(trackerSrc.includes('const minIntervalMs = handOnly ? 16 : 50'), 'tracker.js must run handOnly at 60fps (16ms interval)');
  assert.ok(optsSrc.includes('airMusicDrawSpeed') && optsSrc.includes('airMusicDrawSnap'), 'game-options.js must expose Mode 3 speed & snap preferences');

  // 8a. One-Euro Filter deadzone & fast sweep tracking
  const euro = airMusicMod.createOneEuroFilter2D();
  const p0 = euro.filter(0.500, 0.500, 0.016);
  const pJitter = euro.filter(0.501, 0.5005, 0.016);
  assert.equal(pJitter.x, p0.x, 'One-Euro deadzone must suppress tiny camera micro-jitter');
  assert.equal(pJitter.y, p0.y);
  let pFast = pJitter;
  for (let i = 1; i <= 5; i++) pFast = euro.filter(0.50 + i * 0.06, 0.50, 0.016);
  assert.ok(pFast.x > 0.72, `One-Euro filter must track rapid sweeps responsively (got ${pFast.x})`);

  // 8b. Aspect-corrected pinch stays locked under 16:9 & 9:16 + foreshortened rotated hand
  const rotated169 = airMusicMod.detectHandPinch(makeHand(0.4, 0.5, false, 'Right', {rotated: true}), true, true, {aspect: 16 / 9, lockedRefScale: 0.12});
  const rotated916 = airMusicMod.detectHandPinch(makeHand(0.4, 0.5, false, 'Right', {rotated: true}), true, true, {aspect: 9 / 16, lockedRefScale: 0.12});
  assert.equal(rotated169.pinched, true, '16:9 rotated hand with lockedRefScale must stay pinched');
  assert.equal(rotated916.pinched, true, '9:16 rotated hand with lockedRefScale must stay pinched');

  // 8c. Mode 3 single continuous stroke survives finger rotation + brief <0.14s open flicker + brief <0.30s hand dropout!
  airMusicMod.airMusicGame.start({airMusicMode: 'draw', airMusicDrawSpeed: 'normal', airMusicDrawSnap: false, airMusicTimbre: 'harp'});
  const sst = airMusicMod.airMusicGame._stateForTest;
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.20, 0.35, true, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.30, 0.36, true, 'Right')]});
  // Rotate wrist/fingers mid-stroke
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.40, 0.37, false, 'Right', {rotated: true})]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.48, 0.38, false, 'Right', {rotated: true})]});
  const ptsBeforeFlicker = sst.strokes[0].points.length;
  // Brief 2-frame (<0.14s) open-hand glitch -> must NOT end stroke AND must pause appending (no tail hook!)
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.05, cameraVisible: true, hands: [makeHand(0.50, 0.55, false, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.05, cameraVisible: true, hands: [makeHand(0.51, 0.60, false, 'Right')]});
  assert.equal(sst.strokes.length, 1, 'brief <0.14s open flicker must keep active stroke unbroken');
  assert.equal(sst.strokes[0].points.length, ptsBeforeFlicker, 'release debounce must pause point appending so no tail-hook spikes appear');
  assert.ok(sst.trackedHands[0].drawStroke != null, 'stroke must remain actively attached during <0.14s flicker');
  // Resume pinched
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.56, 0.39, true, 'Right')]});
  // Brief 3-frame (<0.30s) complete hand tracking dropout -> pendingDrawStrokes bridges seamlessly!
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.06, cameraVisible: true, hands: []});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.06, cameraVisible: true, hands: []});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.06, cameraVisible: true, hands: []});
  assert.equal(sst.pendingDrawStrokes.length, 1, 'hand dropout <0.30s must hold stroke in pendingDrawStrokes bridge');
  // Hand reappears nearby -> seamlessly continues THE EXACT SAME stroke!
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.02, cameraVisible: true, hands: [makeHand(0.66, 0.40, true, 'Right')]});
  assert.equal(sst.pendingDrawStrokes.length, 0, 'reappearing hand must reclaim bridged stroke');
  assert.equal(sst.strokes.length, 1, 'bridged hand dropout must NOT fragment stroke into 2 pieces');
  // Explicit release >= 0.14s cleanly finishes the single stroke
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.08, cameraVisible: true, hands: [makeHand(0.66, 0.40, false, 'Right')]});
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.08, cameraVisible: true, hands: [makeHand(0.66, 0.40, false, 'Right')]});
  assert.equal(sst.trackedHands[0].drawStroke, null, 'explicit release >= 0.14s must finalize draw stroke');
  assert.equal(sst.strokes.length, 1);

  // 8d. Mode 3 Speed Cycle (6s -> 4s -> 8s -> 6s) & Gentle Lane-Snap
  assert.equal(sst.drawSpeed, 'normal');
  const x0 = sst.playheadX;
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.1, cameraVisible: false});
  const dxNormal = (sst.playheadX - x0 + 1) % 1;
  airMusicMod.airMusicGame.action(0, 'cycleSpeed');
  assert.equal(sst.drawSpeed, 'fast');
  const x1 = sst.playheadX;
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.1, cameraVisible: false});
  const dxFast = (sst.playheadX - x1 + 1) % 1;
  assert.ok(dxFast > dxNormal * 1.3, 'fast (4s) playhead must move significantly faster than normal (6s)');
  airMusicMod.airMusicGame.action(0, 'cycleSpeed');
  assert.equal(sst.drawSpeed, 'slow');
  const x2 = sst.playheadX;
  airMusicMod.airMusicGame.update({w: 1280, h: 720, dt: 0.1, cameraVisible: false});
  const dxSlow = (sst.playheadX - x2 + 1) % 1;
  assert.ok(dxSlow < dxNormal * 0.85, 'slow (8s) playhead must move slower than normal (6s)');

  // Gentle lane-snap pulls off-center drawing Y toward exact rowCenterY!
  airMusicMod.airMusicGame.action(0, 'clear');
  airMusicMod.airMusicGame.action(0, 'toggleSnap');
  assert.equal(sst.drawSnap, true);
  const row3Center = 0.08 + ((3 + 0.5) / 10) * 0.82; // 0.367
  const offCenterY = row3Center + 0.025;
  airMusicMod.airMusicGame.pointer(0.25, offCenterY, 0, true, false);
  airMusicMod.airMusicGame.pointer(0.45, offCenterY, 0, false, false);
  airMusicMod.airMusicGame.pointer(0.45, offCenterY, 0, false, true);
  assert.equal(sst.strokes.length, 1);
  const snappedY = sst.strokes[0].points[0].y;
  assert.ok(Math.abs(snappedY - row3Center) < Math.abs(offCenterY - row3Center) * 0.5, `lane snap must gently pull Y toward lane center (raw=${offCenterY.toFixed(4)}, snapped=${snappedY.toFixed(4)}, center=${row3Center.toFixed(4)})`);
  airMusicMod.airMusicGame.action(0, 'toggleSnap');
  assert.equal(sst.drawSnap, false);

  airMusicMod.airMusicGame.stop();
});

console.log(`\nAll ${passed} checks passed.`);
