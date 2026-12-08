// Tests for Ticket #24 acceptance criteria (spec: .factory/spec.md; owner
// decision: drop-in soldier model, no gun required). Structural checks of
// the vendored asset + registry wiring, then the real app in headless
// Chromium over CDP (same harness pattern as fly.test.mjs): soldiers load,
// every one is seated on terrainHeight(x, z), zero console/page errors.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.factory', 'out');
const CHROMIUM = process.env.CHROMIUM || '/usr/bin/chromium';
const glb = readFileSync(path.join(ROOT, 'vendor', 'models', 'Soldier.glb'));
const loaderJs = readFileSync(path.join(ROOT, 'vendor', 'GLTFLoader.js'), 'utf8');
const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sceneJs = readFileSync(path.join(ROOT, 'js', 'scene.js'), 'utf8');
const peopleJs = readFileSync(path.join(ROOT, 'js', 'people.js'), 'utf8');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('AC: drop-in soldier asset is vendored, not built in-house', () => {
  test('Soldier.glb is a valid glTF binary carrying the Idle clip', () => {
    assert.ok(glb.length > 2 * 1024 * 1024, `Soldier.glb looks truncated (${glb.length} bytes)`);
    assert.equal(glb.subarray(0, 4).toString('latin1'), 'glTF');
    const jsonLen = glb.readUInt32LE(12);
    const json = glb.subarray(20, 20 + jsonLen).toString('utf8');
    // The app resolves the pose by clip name and never reads mesh names, so
    // a third-party asset's internal naming is not part of its contract.
    assert.match(json, /"Idle"/, 'idle animation must be present for the baked pose');
  });

  test('GLTFLoader.js is the classic (non-ESM) three loader and attaches to global THREE', () => {
    assert.ok(loaderJs.length > 100000, `GLTFLoader.js looks truncated (${loaderJs.length} bytes)`);
    assert.match(loaderJs, /THREE\.GLTFLoader = GLTFLoader/);
    assert.doesNotMatch(loaderJs, /^\s*import\s/m, 'must stay a classic script for the <script> tag');
  });

  test('index.html loads the loader right after three.min.js, originals intact', () => {
    assert.match(
      html,
      /<script src="vendor\/three\.min\.js"><\/script>\s*<script src="vendor\/GLTFLoader\.js"><\/script>/
    );
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/, 'no inline scripts');
    assert.doesNotMatch(html, /https?:\/\/cdn|unpkg|jsdelivr/, 'must not depend on a remote CDN');
  });
});

describe('AC: people plug into the ELEMENTS registry', () => {
  test('scene.js adds exactly one new bare factory entry after the primitives', () => {
    const m = sceneJs.match(/export const ELEMENTS = \[([^\]]*)\]/);
    assert.ok(m, 'ELEMENTS registry must exist');
    const entries = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    assert.deepEqual(entries, ['addScatteredPrimitives', 'addPeople']);
  });

  test('people.js seats via terrainHeight, scatters >= 8 deterministic spots', () => {
    assert.match(peopleJs, /import \{ terrainHeight \} from '\.\/scene\.js'/);
    assert.match(peopleJs, /terrainHeight\(x, z\)/, 'y must come from terrainHeight, not hardcoded');
    const spots = peopleJs.match(/const SPOTS = \[([\s\S]*?)\n\];/);
    assert.ok(spots, 'SPOTS list must exist');
    const count = (spots[1].match(/\[-?[\d.]+, -?[\d.]+\]/g) || []).length;
    assert.ok(count >= 8, `expected >= 8 soldier spots, found ${count}`);
    assert.match(peopleJs, /THREE\.GLTFLoader/, 'must use the vendored drop-in loader');
    assert.match(peopleJs, /window\.__people/, 'must expose a read-only test handle');
    assert.doesNotMatch(peopleJs, /Math\.random/, 'scatter must be deterministic');
  });
});

describe('AC: soldiers render seated on the terrain (headless Chromium)', () => {
  let server;
  let port;
  let chromium;
  let profile;
  let cdp;
  const errors = [];

  before(async () => {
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

    profile = mkdtempSync(path.join(tmpdir(), 'people-chromium-'));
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
      // Headless Chromium auto-requests /favicon.ico; the app ships none.
      if (/favicon\.ico$/.test(entry.url || '')) return;
      errors.push(`log.error: ${entry.text} ${entry.url || ''}`);
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.navigate', { url: appUrl });
    await waitUntil(`!!window.__people`);
    // Read only the status fields: JSON.stringify(__people) would run
    // Object3D.toJSON() over every clone and ship the whole scene graph.
    const handle = JSON.parse(await evaluate(
      'JSON.stringify({ ready: window.__people.ready, count: window.__people.count, error: window.__people.error || null })'
    ));
    assert.equal(handle.ready, true, `soldier GLB failed to load: ${handle.error}`);
    await sleep(500); // let the first frames render
  });

  after(async () => {
    cdp?.close();
    chromium?.kill('SIGKILL');
    server?.kill();
    // Chromium's children outlive the parent briefly and keep writing to the
    // profile dir; give them a moment, then clean up best-effort
    // (same pattern as camera.test.mjs).
    await sleep(1000);
    if (profile) {
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch {
        // ignore: best-effort cleanup
      }
    }
  });

  // Assert on *rendered* geometry, never on g.position: the Object3D transform
  // is invisible, so a position-only check stays green while every clone skins
  // against the master's shared Skeleton and draws one figure at the origin
  // (r160 SkinnedMesh.copy shares source.skeleton by reference). The bbox below
  // is built from getVertexPosition() + matrixWorld, i.e. what the GPU draws.
  const SOLDIER_BBOXES = `(async () => {
    const { terrainHeight, BOUND } = await import('/js/scene.js');
    const p = window.__people;
    return p.groups.map((g) => {
      g.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(g, true);
      const [x, y, z] = g.position.toArray();
      let skinned = 0;
      g.traverse((o) => { if (o.isSkinnedMesh) skinned++; });
      const c = box.getCenter(new THREE.Vector3());
      return {
        x, y, z,
        expected: terrainHeight(x, z),
        skinned,
        empty: box.isEmpty(),
        footY: box.min.y,
        height: box.max.y - box.min.y,
        cx: c.x, cz: c.z,
        inBounds: Math.abs(x) <= BOUND && Math.abs(z) <= BOUND,
        attached: !!(g.parent && g.parent.isScene),
      };
    });
  })()`;

  test('>= 8 distinct rendered figures, each seated on terrainHeight(x, z)', async () => {
    // returnByValue + awaitPromise: the IIFE resolves to a plain array.
    const groups = await evaluate(SOLDIER_BBOXES);
    assert.ok(groups.length >= 8, `expected >= 8 soldiers, got ${groups.length}`);
    for (const g of groups) {
      const at = `(${g.x}, ${g.z})`;
      assert.ok(g.attached, `soldier at ${at} is not in the scene`);
      assert.ok(g.inBounds, `soldier at ${at} outside bounds`);
      assert.ok(!g.empty, `soldier at ${at} renders no geometry`);
      assert.ok(g.skinned >= 2, `soldier at ${at} missing skinned meshes (got ${g.skinned})`);
      // A standing figure is ~1.73 tall; a collapsed/stacked clone is not.
      assert.ok(g.height > 1.5, `soldier at ${at} renders ${g.height.toFixed(2)} tall — not a standing figure`);
      assert.ok(
        Math.abs(g.footY - g.expected) < 0.01,
        `soldier at ${at} floats/buried: rendered feet y=${g.footY.toFixed(3)}, terrainHeight=${g.expected.toFixed(3)}`
      );
      // Rendered centre must sit on the spot, not at the world origin.
      assert.ok(
        Math.hypot(g.cx - g.x, g.cz - g.z) < 1,
        `soldier at ${at} renders away from its spot: centre=(${g.cx.toFixed(2)}, ${g.cz.toFixed(2)})`
      );
    }
    // No two soldiers may occupy the same place (the shared-skeleton bug made
    // all 8 bboxes identical).
    let closest = Infinity;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        closest = Math.min(closest, Math.hypot(groups[i].cx - groups[j].cx, groups[i].cz - groups[j].cz));
      }
    }
    assert.ok(closest > 5, `two soldiers render on top of each other (${closest.toFixed(2)} apart)`);
  });

  test('every clone owns its Skeleton objects (no sharing with the master)', async () => {
    // Root-cause probe for the blocker: Object3D.clone() shares the master's
    // Skeleton, so N clones must yield N * distinct Skeleton objects. The
    // master's own skeleton is never referenced by a clone once rebound.
    const report = await evaluate(`(() => {
      const p = window.__people;
      const seen = new Map();
      let skinnedMeshes = 0;
      for (const g of p.groups) {
        g.traverse((o) => {
          if (!o.isSkinnedMesh) return;
          skinnedMeshes++;
          seen.set(o.skeleton.uuid, (seen.get(o.skeleton.uuid) || 0) + 1);
        });
      }
      const shared = [...seen.values()].filter((n) => n > 1);
      return { skinnedMeshes, distinctSkeletons: seen.size, shared };
    })()`);
    assert.ok(report.skinnedMeshes >= 16, `expected >= 16 skinned meshes, got ${report.skinnedMeshes}`);
    assert.equal(
      report.distinctSkeletons,
      report.skinnedMeshes,
      `${report.shared.length} Skeleton object(s) are shared between clones`
    );
  });

  test('fly-through: a soldier enters the camera frustum; evidence saved', async () => {
    const idle = await screenshot('people-01-idle.png');
    assert.ok(idle.length > 10000, `idle screenshot suspiciously small (${idle.length} bytes)`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87 });
    await sleep(2000); // fly ~28 units toward the soldier on the x=0 corridor
    // Geometric visibility: project each soldier's *rendered* bbox centre
    // through the live camera (the x=0 corridor is flat, so nothing occludes
    // the path ahead). Using the geometry centre rather than g.position means
    // a clone stacked at the origin cannot pass as "in view".
    const view = await evaluate(`(async () => {
      const pts = await (${SOLDIER_BBOXES});
      const cam = window.__heli.camera;
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
      let inView = 0;
      for (const g of pts) {
        const v = new THREE.Vector3(g.cx, g.footY + g.height / 2, g.cz);
        const ahead = v.clone().sub(cam.position).dot(fwd) > 0;
        const ndc = v.project(cam);
        if (ahead && Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1 && ndc.z >= -1 && ndc.z <= 1) inView++;
      }
      return { inView, count: pts.length };
    })()`);
    assert.ok(view.inView >= 1, `no soldier rendered inside the camera frustum while flying (of ${view.count})`);
    const flight = await screenshot('people-02-flight.png');
    assert.notDeepStrictEqual(flight, idle, 'flight frame must differ from idle');
    await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87 });
  });

  test('zero console/page errors with the GLB pipeline active', () => {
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
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails));
    return result.value;
  }

  async function waitUntil(expression, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if ((await evaluate(expression)) === true) return;
      if (Date.now() > deadline) throw new Error(`timeout waiting for ${expression}`);
      await sleep(150);
    }
  }

  async function screenshot(name) {
    mkdirSync(OUT, { recursive: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(data, 'base64');
    assert.ok(buf.length > 0, `${name} is empty`);
    writeFileSync(path.join(OUT, name), buf);
    return buf;
  }
});