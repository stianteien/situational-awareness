// Tests for Ticket #15 acceptance criteria (spec: .factory/spec.md).
// No browser/GPU available in CI image: AC1 is verified end-to-end over HTTP
// against a real `python3 -m http.server`; AC2/AC3 are verified as deterministic
// structural checks of the control/camera wiring in index.html.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');

describe('AC1: python3 -m http.server at repo root serves the app', () => {
  let proc;
  let port;

  before(async () => {
    // -u: unbuffered stdout, so the "port N" line arrives when piped
    proc = spawn('python3', ['-u', '-m', 'http.server', '0'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('http.server did not start')), 10000);
      const onData = (chunk) => {
        const m = String(chunk).match(/port (\d+)/);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('error', reject);
    });
  });

  after(() => proc && proc.kill());

  test('GET / -> 200 with focusable canvas and vendored three script', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /<canvas id="scene"[^>]*tabindex="0"/);
    assert.match(body, /<script src="vendor\/three\.min\.js"><\/script>/);
    assert.doesNotMatch(body, /https?:\/\/cdn|unpkg|jsdelivr/, 'must not depend on a remote CDN');
  });

  test('GET /vendor/three.min.js -> 200, full UMD build of Three.js r160', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/vendor/three.min.js`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.ok(body.length > 100000, `three.min.js looks truncated (${body.length} bytes)`);
    assert.match(body, /REVISION/);
    assert.match(body, /"160"/);
    assert.match(body, /WebGLRenderer/);
  });

  test('README documents the run command and controls', () => {
    assert.match(readme, /python3 -m http\.server/);
    assert.match(readme, /W\s*\/\s*S/);
    assert.match(readme, /Arrow Up/);
  });
});

describe('AC2: WASD + altitude controls', () => {
  test('keydown/keyup track W A S D and Arrow Up/Down, with preventDefault', () => {
    assert.match(
      html,
      /Set\(\[[^\]]*'KeyW'[^\]]*'KeyA'[^\]]*'KeyS'[^\]]*'KeyD'[^\]]*'ArrowUp'[^\]]*'ArrowDown'/,
      'HANDLED set must cover WASD + ArrowUp/Down'
    );
    assert.match(html, /addEventListener\('keydown'[\s\S]*?keys\[e\.code\] = true; e\.preventDefault\(\)/);
    assert.match(html, /addEventListener\('keyup'[\s\S]*?delete keys\[e\.code\]/);
  });

  test('movement axes match the chase-camera geometry (regression for aa48fbe fix)', () => {
    // Camera trails at z-12 looking toward +z: screen-forward=+z, screen-right=-x.
    assert.match(html, /camDesired\.set\(heli\.position\.x, heli\.position\.y \+ 5, heli\.position\.z - 12\)/);
    assert.match(html, /\(keys\.KeyW \? 1 : 0\) - \(keys\.KeyS \? 1 : 0\)/, 'W->+z, S->-z');
    assert.match(html, /\(keys\.KeyA \? 1 : 0\) - \(keys\.KeyD \? 1 : 0\)/, 'A->+x (screen-left), D->-x (screen-right)');
  });

  test('ArrowUp/Down change altitude, clamped above the ground', () => {
    assert.match(html, /if \(keys\.ArrowUp\) target\.y \+= /);
    assert.match(html, /if \(keys\.ArrowDown\) target\.y -= /);
    const m = html.match(/MIN_ALT = ([\d.]+), MAX_ALT = (\d+)/);
    assert.ok(m, 'MIN_ALT/MAX_ALT constants must exist');
    const [minAlt, maxAlt] = [Number(m[1]), Number(m[2])];
    assert.ok(minAlt >= 1, `MIN_ALT ${minAlt} must keep the object above the ground plane`);
    assert.ok(maxAlt > minAlt);
    assert.match(html, /target\.y = Math\.max\(MIN_ALT, Math\.min\(MAX_ALT, target\.y\)\)/);
  });

  test('motion while keys held is smooth: dt clamp + lerp + rAF loop, no hard sleeps', () => {
    assert.match(html, /Math\.min\(clock\.getDelta\(\), 0\.05\)/, 'dt clamp prevents post-tab-switch jumps');
    assert.match(html, /heli\.position\.lerp\(target, smooth\)/);
    assert.match(html, /requestAnimationFrame\(frame\)/);
    assert.doesNotMatch(html, /setTimeout\([^)]*(move|target|heli)/, 'movement must not be timer-driven');
  });

  test('canvas captures keys: tabindex, focus on load, refocus on click', () => {
    assert.match(html, /<canvas id="scene" tabindex="0"/);
    assert.match(html, /canvas\.focus\(\)/);
    assert.match(html, /pointerdown[\s\S]{0,80}canvas\.focus\(\)/);
  });
});

describe('AC3: full-world traversal and camera never below ground', () => {
  const groundSize = Number(html.match(/GROUND_SIZE = (\d+)/)[1]);
  const boundMargin = Number(html.match(/BOUND = GROUND_SIZE \/ 2 - (\d+)/)[1]);
  const bound = groundSize / 2 - boundMargin;

  test('world is traversable: target clamped to bounds derived from ground size', () => {
    assert.ok(bound > 0);
    assert.match(html, /target\.x = Math\.max\(-BOUND, Math\.min\(BOUND, target\.x\)\)/);
    assert.match(html, /target\.z = Math\.max\(-BOUND, Math\.min\(BOUND, target\.z\)\)/);
  });

  test('5-10 scattered primitives, all inside the bounds and above the ground', () => {
    const items = [
      ...html.matchAll(
        /\{ geo: new THREE\.\w+Geometry\([^)]*\), pos: \[(-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\] \}/g
      ),
    ];
    assert.ok(items.length >= 5 && items.length <= 10, `expected 5-10 objects, found ${items.length}`);
    for (const [, xs, ys, zs] of items) {
      const [x, y, z] = [Number(xs), Number(ys), Number(zs)];
      assert.ok(Math.abs(x) <= bound && Math.abs(z) <= bound, `object at (${x}, ${z}) outside bounds ±${bound}`);
      assert.ok(y > 0, `object at y=${y} must sit above the ground plane`);
    }
  });

  test('helicopter starts above ground; camera and look target clamped above ground', () => {
    const startY = Number(html.match(/const START = new THREE\.Vector3\(0, ([\d.]+), 0\)/)[1]);
    assert.ok(startY > 0, 'heli must start airborne');
    assert.match(html, /camera\.position\.y = Math\.max\(0\.5, camera\.position\.y\)/);
    assert.match(html, /lookTarget\.y = Math\.max\(0\.5, lookTarget\.y\)/);
  });
});