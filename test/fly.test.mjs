// Tests for Ticket #19 acceptance criteria (spec: .factory/spec.md).
// Drives the real app in headless Chromium over CDP: real key events, three
// screenshots as evidence in .factory/out/, and zero console errors for the
// whole flight. prefers-reduced-motion is checked by emulating the media
// feature before load and asserting no tilt is ever applied.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.factory', 'out');
const mainJs = readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
const CHROMIUM = process.env.CHROMIUM || '/usr/bin/chromium';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('AC: tilt is input-driven, capped, and reduced-motion aware', () => {
  test('body bank/pitch lerps toward the travel direction, capped at TILT rad', () => {
    assert.match(mainJs, /const TILT = 0\.35/, 'tilt must stay ~0.35 rad max');
    assert.match(mainJs, /const dir = move\.clone\(\)\.normalize\(\)/, 'tilt targets derive from the movement vector');
    assert.match(mainJs, /body\.rotation\.x \+= \(tiltX - body\.rotation\.x\) \* smooth/);
    assert.match(mainJs, /body\.rotation\.z \+= \(tiltZ - body\.rotation\.z\) \* smooth/);
  });

  test('tilt targets are zero when idle and skipped under prefers-reduced-motion', () => {
    assert.match(mainJs, /const tiltX = reducedMotion \? 0 : dir\.z \* TILT/);
    assert.match(mainJs, /const tiltZ = reducedMotion \? 0 : -dir\.x \* TILT/);
  });
});

describe('AC: battle-test in headless Chromium', () => {
  let server;
  let port;
  let chromium;
  let profile;
  let cdp;
  const errors = [];

  before(async () => {
    // Static server: same pattern as simulator.test.mjs (port 0 -> parse).
    server = spawn('python3', ['-u', '-m', 'http.server', '0'], {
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
      server.stdout.on('data', onData);
      server.stderr.on('data', onData);
      server.on('error', reject);
    });
    const appUrl = `http://127.0.0.1:${port}/`;

    // Headless Chromium with software GL; DevTools port parsed from stderr.
    profile = mkdtempSync(path.join(tmpdir(), 'fly-chromium-'));
    chromium = spawn(CHROMIUM, [
      '--headless=new',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader',
      '--hide-scrollbars',
      '--mute-audio',
      '--window-size=1280,800',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      appUrl,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    const wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('chromium DevTools endpoint never appeared')), 30000);
      let buf = '';
      chromium.stderr.on('data', (chunk) => {
        buf += String(chunk);
        const m = buf.match(/DevTools listening on (ws:\S+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      chromium.on('error', reject);
    });
    const devtoolsBase = wsUrl.split('/devtools/')[0].replace(/^ws/, 'http');
    const targets = await (await fetch(`${devtoolsBase}/json`)).json();
    const page = targets.find((t) => t.type === 'page');
    assert.ok(page, 'no page target found in headless chromium');

    cdp = await connect(page.webSocketDebuggerUrl);
    cdp.on('Runtime.exceptionThrown', (params) => {
      const d = params.exceptionDetails;
      errors.push(`exception: ${d.exception?.description || d.text}`);
    });
    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        errors.push(`console.error: ${params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')}`);
      }
    });
    cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry;
      if (entry.level !== 'error') return;
      // Headless Chromium auto-requests /favicon.ico; the app ships none, so
      // that 404 is not a simulator error. Anything else fails the run.
      if (/favicon\.ico$/.test(entry.url || '')) return;
      errors.push(`log.error: ${entry.text} ${entry.url || ''}`);
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.navigate', { url: appUrl });
    await waitUntil(`!!window.__heli && !!window.__heli.body`);
    await sleep(500); // let the first frames render
  });

  after(() => {
    cdp?.close();
    chromium?.kill('SIGKILL');
    server?.kill();
    // Chromium may still be deleting profile files after SIGKILL: retry.
    if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  test('idle: scene renders, evidence screenshot saved', async () => {
    const buf = await screenshot('01-idle.png');
    assert.ok(buf.length > 10000, `idle screenshot suspiciously small (${buf.length} bytes)`);
  });

  // Ticket #20: first-person cockpit view — airframe hidden, camera mounted on the heli.
  test('first-person view: airframe hidden, cockpit camera rides the heli', async () => {
    const fp = await JSON.parse(await evaluate(
      'JSON.stringify({ bodyVisible: window.__heli.body.visible, rotorVisible: window.__heli.rotor.visible, cam: window.__heli.camera.position.toArray(), heli: window.__heli.heli.position.toArray() })'
    ));
    assert.strictEqual(fp.bodyVisible, false, 'body mesh must not occlude the cockpit view');
    assert.strictEqual(fp.rotorVisible, false, 'rotor mesh must not occlude the cockpit view');
    const [cx, cy, cz] = fp.cam;
    const [hx, hy, hz] = fp.heli;
    assert.ok(
      Math.abs(cx - hx) < 0.01 && Math.abs(cy - (hy + 0.5)) < 0.01 && Math.abs(cz - (hz - 0.3)) < 0.01,
      `camera must sit at the cockpit mount (offset 0, +0.5, -0.3): cam=${fp.cam}, heli=${fp.heli}`
    );
  });

  test('holding W + ArrowUp tilts the body toward travel and climbs', async () => {
    const start = await pageState();
    await keyDown('KeyW', 'w', 87);
    await keyDown('ArrowUp', 'ArrowUp', 38);
    await sleep(1200);
    const state = await pageState();
    assert.ok(state.rotX > 0.05, `W must dip the nose (rotation.x=${state.rotX})`);
    assert.ok(state.y > 8, `ArrowUp must climb (y=${state.y})`);
    // First-person controls must not be inverted: the camera's forward
    // direction must align with the direction the heli actually moved.
    const disp = state.pos.map((v, i) => v - start.pos[i]);
    const dot = state.fwd[0] * disp[0] + state.fwd[1] * disp[1] + state.fwd[2] * disp[2];
    assert.ok(dot > 0, `W must fly toward the camera's view (dot=${dot}, fwd=${state.fwd}, pos=${state.pos})`);
    const mid = await screenshot('02-mid-flight.png');
    assert.notDeepStrictEqual(mid, await readScreenshot('01-idle.png'), 'mid-flight frame must differ from idle');
  });

  test('release moves: body returns level, climb reaches MAX_ALT', async () => {
    await keyUp('KeyW', 'w', 87);
    await sleep(3000); // still holding ArrowUp
    const state = await pageState();
    assert.ok(state.y >= 25, `must climb near MAX_ALT=30 (y=${state.y})`);
    assert.ok(Math.abs(state.rotX) < 0.02, `body must return level when idle (rotation.x=${state.rotX})`);
    await screenshot('03-high.png');
    await keyUp('ArrowUp', 'ArrowUp', 38);
  });

  test('holding A rolls the body toward travel (screen-left)', async () => {
    await keyDown('KeyA', 'a', 65);
    await sleep(1200);
    const state = await pageState();
    assert.ok(state.rotZ < -0.05, `A must bank left (rotation.z=${state.rotZ})`);
    await keyUp('KeyA', 'a', 65);
  });

  test('prefers-reduced-motion: body stays level while moving', async () => {
    // matchMedia is read once at module load: emulate first, then reload.
    await cdp.send('Emulation.setEmulatedMedia', {
      media: 'screen',
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await waitUntil(`!!window.__heli && !!window.__heli.body`);
    await sleep(300);
    await keyDown('KeyW', 'w', 87);
    await sleep(800);
    const state = await pageState();
    assert.strictEqual(state.rotX, 0, 'reduced motion must not apply pitch');
    assert.strictEqual(state.rotZ, 0, 'reduced motion must not apply roll');
    await keyUp('KeyW', 'w', 87);
  });

  test('zero console/page errors across the whole flight', () => {
    assert.deepEqual(errors, [], `unexpected console/page errors:\n${errors.join('\n')}`);
  });

  async function connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP websocket error')), { once: true });
    });
    let nextId = 0;
    const pending = new Map();
    const listeners = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (listeners.has(msg.method)) {
        for (const cb of listeners.get(msg.method)) cb(msg.params);
      }
    });
    return {
      send: (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      }),
      on: (method, cb) => {
        if (!listeners.has(method)) listeners.set(method, []);
        listeners.get(method).push(cb);
      },
      close: () => ws.close(),
    };
  }

  async function send(method, params) {
    return cdp.send(method, params);
  }

  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails));
    return result.value;
  }

  async function waitUntil(expression, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if ((await evaluate(expression)) === true) return;
      if (Date.now() > deadline) throw new Error(`timeout waiting for ${expression}`);
      await sleep(150);
    }
  }

  async function pageState() {
    return JSON.parse(await evaluate(
      `JSON.stringify({
        rotX: window.__heli.body.rotation.x,
        rotZ: window.__heli.body.rotation.z,
        y: window.__heli.heli.position.y,
        pos: window.__heli.heli.position.toArray(),
        fwd: new THREE.Vector3(0, 0, -1).applyQuaternion(window.__heli.camera.quaternion).toArray()
      })`
    ));
  }

  async function screenshot(name) {
    mkdirSync(OUT, { recursive: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(data, 'base64');
    assert.ok(buf.length > 0, `${name} is empty`);
    writeFileSync(path.join(OUT, name), buf);
    return buf;
  }

  async function readScreenshot(name) {
    return readFileSync(path.join(OUT, name));
  }

  const keyDown = (code, key, keyCode) =>
    send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  const keyUp = (code, key, keyCode) =>
    send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
});