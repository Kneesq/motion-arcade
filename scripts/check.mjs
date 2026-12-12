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
  ['smallMagicGame', 'small-magic.js']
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
check('runner-world exposes all 5 themed scenes including 奇幻草原', () => {
  assert.ok(Array.isArray(runnerWorld.scenes) && runnerWorld.scenes.length === 5);
  const names = runnerWorld.scenes.map(s => s.name);
  for (const name of ['云端天空', '萤光森林', '珊瑚海底', '小黄人乐园', '奇幻草原']) {
    assert.ok(names.includes(name), `Missing runner scene: ${name}`);
  }
});

console.log(`\nAll ${passed} checks passed.`);
