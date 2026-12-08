// Tests for Ticket #18 acceptance criteria (spec: .factory/spec.md).
// No browser/GPU available in CI image: AC1 is verified end-to-end over HTTP
// against a real `python3 -m http.server`; AC2/AC3/AC4 are verified as
// deterministic structural checks of the ES modules under js/ that replaced
// the former inline index.html script.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const mainJs = readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
const sceneJs = readFileSync(path.join(ROOT, 'js/scene.js'), 'utf8');
const heliJs = readFileSync(path.join(ROOT, 'js/helicopter.js'), 'utf8');
const inputJs = readFileSync(path.join(ROOT, 'js/input.js'), 'utf8');
const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const MODULES = ['main.js', 'scene.js', 'helicopter.js', 'input.js'];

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

  test('GET / -> 200 with focusable canvas, vendored three, and module entry', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /<canvas id="scene"[^>]*tabindex="0"/);
    assert.match(body, /<script src="vendor\/three\.min\.js"><\/script>/);
    assert.match(body, /<script type="module" src="js\/main\.js"><\/script>/);
    assert.doesNotMatch(body, /<script(?![^>]*\bsrc=)/, 'no inline scripts; logic must live in js/*.js');
    assert.doesNotMatch(body, /new THREE\./, 'no inline game logic in index.html');
    assert.doesNotMatch(body, /https?:\/\/cdn|unpkg|jsdelivr/, 'must not depend on a remote CDN');
  });

  test('every js module is served with 200', async () => {
    for (const file of MODULES) {
      const res = await fetch(`http://127.0.0.1:${port}/js/${file}`);
      assert.equal(res.status, 200, `/js/${file} must be served`);
    }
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
    // Ticket #20 dropped the pan row; #29 re-added Arrow Left/Right as strafe.
    assert.doesNotMatch(readme, /Pan camera/i);
    assert.match(readme, /Arrow Left \/ Arrow Right/);
    assert.match(readme, /first-person/i);
  });
});

describe('AC2: heading-relative movement, turn, strafe + altitude controls', () => {
  test('keydown/keyup track W A S D, arrows (Up/Down altitude, Left/Right strafe), with preventDefault', () => {
    assert.match(
      inputJs,
      /Set\(\[[^\]]*'KeyW'[^\]]*'KeyA'[^\]]*'KeyS'[^\]]*'KeyD'[^\]]*'ArrowUp'[^\]]*'ArrowDown'[^\]]*'ArrowLeft'[^\]]*'ArrowRight'/,
      'HANDLED set must cover WASD + ArrowUp/Down + ArrowLeft/Right'
    );
    assert.match(inputJs, /addEventListener\('keydown'[\s\S]*?keys\[e\.code\] = true; e\.preventDefault\(\)/);
    assert.match(inputJs, /addEventListener\('keyup'[\s\S]*?delete keys\[e\.code\]/);
  });

  test('W/S thrust along heading, A/D yaw; camera pinned to the cockpit mount (tickets #20/#29)', () => {
    // Ticket #20 replaced the orbit chase camera with a fixed cockpit mount:
    // the camera rides the heli at offset (0, +0.5, -0.3) and copies the
    // body quaternion so pitch/bank carry into the view.
    assert.match(
      mainJs,
      /camera\.position\.set\(heli\.position\.x, heli\.position\.y \+ 0\.5, heli\.position\.z - 0\.3\)/,
      'camera must ride the heli at the cockpit offset'
    );
    assert.match(mainJs, /camera\.quaternion\.copy\(body\.quaternion\)/, 'camera inherits body pitch/bank');
    assert.match(mainJs, /\(keys\.KeyW \? 1 : 0\) - \(keys\.KeyS \? 1 : 0\)/, 'W->forward, S->backward along heading');
    assert.match(mainJs, /\(keys\.KeyA \? 1 : 0\) - \(keys\.KeyD \? 1 : 0\)/, 'A->yaw+, D->yaw-');
  });

  test('ArrowLeft/Right strafe perpendicular to heading; only A/D change yaw', () => {
    assert.match(mainJs, /\(keys\.ArrowRight \? 1 : 0\) - \(keys\.ArrowLeft \? 1 : 0\)/, 'ArrowRight->+strafe, ArrowLeft->-strafe');
    const yawWrites = mainJs.match(/heli\.rotation\.y\s*[+\-]=/g) || [];
    assert.strictEqual(yawWrites.length, 1, `yaw must be written exactly once per frame, got ${yawWrites.length}`);
    assert.match(mainJs, /heli\.rotation\.y \+= turn \* YAW_SPEED \* dt/, 'yaw comes from the A/D turn input');
  });

  test('orbit/pan camera math is gone (ticket #20 removed it)', () => {
    assert.doesNotMatch(mainJs, /panAngle|PAN_SPEED|camDesired|lookTarget/);
    assert.doesNotMatch(mainJs, /camera\.lookAt/, 'no more lookAt chase camera');
  });

  test('ArrowUp/Down change altitude, clamped above the ground', () => {
    assert.match(mainJs, /if \(keys\.ArrowUp\) target\.y \+= /);
    assert.match(mainJs, /if \(keys\.ArrowDown\) target\.y -= /);
    const m = mainJs.match(/MIN_ALT = ([\d.]+), MAX_ALT = (\d+)/);
    assert.ok(m, 'MIN_ALT/MAX_ALT constants must exist');
    const [minAlt, maxAlt] = [Number(m[1]), Number(m[2])];
    assert.ok(minAlt >= 1, `MIN_ALT ${minAlt} must keep the object above the ground plane`);
    assert.ok(maxAlt > minAlt);
    assert.match(mainJs, /target\.y = Math\.max\(MIN_ALT, Math\.min\(MAX_ALT, target\.y\)\)/);
  });

  test('BOUND clamps keep the helicopter inside the field (#29: unchanged)', () => {
    assert.match(mainJs, /target\.x = Math\.max\(-BOUND, Math\.min\(BOUND, target\.x\)\)/);
    assert.match(mainJs, /target\.z = Math\.max\(-BOUND, Math\.min\(BOUND, target\.z\)\)/);
  });

  test('motion while keys held is smooth: dt clamp + lerp + rAF loop, no hard sleeps', () => {
    assert.match(mainJs, /Math\.min\(clock\.getDelta\(\), 0\.05\)/, 'dt clamp prevents post-tab-switch jumps');
    assert.match(mainJs, /heli\.position\.lerp\(target, smooth\)/);
    assert.match(mainJs, /requestAnimationFrame\(frame\)/);
    assert.doesNotMatch(mainJs, /setTimeout\([^)]*(move|target|heli)/, 'movement must not be timer-driven');
  });

  test('canvas captures keys: tabindex, focus on load, refocus on click', () => {
    assert.match(html, /<canvas id="scene" tabindex="0"/);
    assert.match(inputJs, /canvas\.focus\(\)/);
    assert.match(inputJs, /pointerdown[\s\S]{0,80}canvas\.focus\(\)/);
  });
});

describe('AC3: full-world traversal and camera never below ground', () => {
  const groundSize = Number(sceneJs.match(/GROUND_SIZE = (\d+)/)[1]);
  const boundMargin = Number(sceneJs.match(/BOUND = GROUND_SIZE \/ 2 - (\d+)/)[1]);
  const bound = groundSize / 2 - boundMargin;

  test('world is traversable: target clamped to bounds derived from ground size', () => {
    assert.ok(bound > 0);
    assert.match(mainJs, /target\.x = Math\.max\(-BOUND, Math\.min\(BOUND, target\.x\)\)/);
    assert.match(mainJs, /target\.z = Math\.max\(-BOUND, Math\.min\(BOUND, target\.z\)\)/);
  });

  test('5-10 scattered primitives, all inside the bounds and seated on the terrain', () => {
    // Ticket #28: pos is now [x, z] and y is derived from terrainHeight plus
    // the geometry's own bounding box, so the hardcoded-y check is replaced
    // by a seating-code check.
    const items = [
      ...sceneJs.matchAll(
        /\{ geo: new THREE\.\w+Geometry\([^)]*\), pos: \[(-?[\d.]+), (-?[\d.]+)\] \}/g
      ),
    ];
    assert.ok(items.length >= 5 && items.length <= 10, `expected 5-10 objects, found ${items.length}`);
    for (const [, xs, zs] of items) {
      const [x, z] = [Number(xs), Number(zs)];
      assert.ok(Math.abs(x) <= bound && Math.abs(z) <= bound, `object at (${x}, ${z}) outside bounds ±${bound}`);
    }
    assert.match(
      sceneJs,
      /item\.geo\.computeBoundingBox\(\)/,
      'seating height must come from the geometry bounding box, not hand-tuned constants'
    );
    assert.match(
      sceneJs,
      /mesh\.position\.set\(x, terrainHeight\(x, z\) \+ h, z\)/,
      'primitives must be seated on the terrain via terrainHeight'
    );
  });

  test('helicopter starts above ground; camera rides the heli above the ground plane', () => {
    const startY = Number(heliJs.match(/const START = new THREE\.Vector3\(0, ([\d.]+), 0\)/)[1]);
    assert.ok(startY > 0, 'heli must start airborne');
    // Ticket #20: the camera is pinned to the heli (offset +0.5 y) instead of
    // floating free, and the heli target stays clamped to MIN_ALT > 0, so the
    // old Math.max(0.5, ...) camera clamp is no longer needed.
    assert.match(mainJs, /camera\.position\.set\(heli\.position\.x, heli\.position\.y \+ 0\.5,/);
    assert.match(mainJs, /target\.y = Math\.max\(MIN_ALT, Math\.min\(MAX_ALT, target\.y\)\)/);
    const minAlt = Number(mainJs.match(/MIN_ALT = ([\d.]+)/)[1]);
    assert.ok(minAlt + 0.5 > 0, `camera height (MIN_ALT ${minAlt} + 0.5) stays above the ground plane`);
  });
});

describe('AC4: new elements plug into the registry without editing existing code', () => {
  test('scene.js exports an ELEMENTS registry of bare factory references', () => {
    const m = sceneJs.match(/export const ELEMENTS = \[([^\]]*)\]/);
    assert.ok(m, 'ELEMENTS registry must exist');
    const entries = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    assert.ok(entries.length >= 1, 'ELEMENTS must contain at least one factory');
    for (const entry of entries) {
      assert.match(entry, /^[A-Za-z_$][\w$]*$/, `ELEMENTS entries must be bare factory references, got "${entry}"`);
    }
  });

  test('element factories are self-contained (scene) => void functions driven by the registry', () => {
    assert.match(sceneJs, /export function addScatteredPrimitives\(scene\) \{/);
    assert.match(mainJs, /ELEMENTS\.forEach\(\(add\) => add\(scene\)\)/);
    assert.doesNotMatch(sceneJs, /createScene[\s\S]*addScatteredPrimitives\(/, 'createScene must not hard-wire elements');
  });
});

describe('Ticket #22: hilly green terrain (ground only)', () => {
  test('ground is a segmented plane displaced by a deterministic, RNG-free height function', () => {
    assert.match(sceneJs, /new THREE\.PlaneGeometry\(GROUND_SIZE, GROUND_SIZE, 128, 128\)/);
    assert.match(sceneJs, /export function terrainHeight\(x, z\) \{/);
    assert.match(sceneJs, /positions\.setZ\(i, terrainHeight\(/);
    assert.match(sceneJs, /computeVertexNormals\(\)/);
    assert.doesNotMatch(sceneJs, /Math\.random/, 'terrain must be deterministic');
  });

  test('terrain keeps the green look, deep amplitude, and no grid helper', () => {
    assert.match(sceneJs, /MeshLambertMaterial\(\{ color: 0x4a8f3c \}\)/);
    assert.doesNotMatch(sceneJs, /GridHelper/, 'grid would float/clip through hills');
    const amp = Number(sceneJs.match(/TERRAIN_MAX_HEIGHT = ([\d.]+)/)[1]);
    // Ticket #28 deliberately raised the cap from 4 to 12: hills must be
    // deep enough to hide behind (peak-to-peak >= 6). This is a deliberate
    // strengthening of the #22 check, not a weakening — the old `amp <= 4`
    // bounded a ~2.7-unit field that no longer exists.
    assert.ok(amp >= 6, `amplitude ${amp} must be >= 6 so hideable hills exist`);
  });

  test('helicopter start clears the tallest possible hill', () => {
    const startY = Number(heliJs.match(/const START = new THREE\.Vector3\(0, ([\d.]+), 0\)/)[1]);
    const amp = Number(sceneJs.match(/TERRAIN_MAX_HEIGHT = ([\d.]+)/)[1]);
    assert.ok(startY > amp, `heli start y=${startY} must be above max hill height ${amp}`);
  });
});

describe('Ticket #28: flat plains and hilly, hideable regions coexist', () => {
  test('heightfield has a flat region (relief < 1 per 20x20) and hilly regions (peak-to-peak >= 6)', () => {
    // Extract the pure-math height function from scene.js (no THREE needed)
    // and sample it over the whole field.
    const amp = Number(sceneJs.match(/TERRAIN_MAX_HEIGHT = ([\d.]+)/)[1]);
    const fnBody = sceneJs.match(/export function terrainHeight\(x, z\) \{([\s\S]*?)\n\}/)[1];
    assert.ok(fnBody, 'terrainHeight source must be extractable from scene.js');
    const terrainHeight = new Function('TERRAIN_MAX_HEIGHT', `return function (x, z) {${fnBody}};`)(amp);

    let flat = false, hilly = false;
    for (let x = -100; x + 20 <= 100; x += 5) {
      for (let z = -100; z + 20 <= 100; z += 5) {
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i <= 20; i += 2) {
          for (let j = 0; j <= 20; j += 2) {
            const v = terrainHeight(x + i, z + j);
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
        }
        if (hi - lo < 1) flat = true;
        if (hi - lo >= 6) hilly = true;
      }
    }
    assert.ok(flat, 'expected a flat region: relief < 1 across some 20x20 area');
    assert.ok(hilly, 'expected hilly regions: peak-to-peak >= 6 in some 20x20 area');
  });
});