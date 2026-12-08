// Tests for Ticket #31 acceptance criteria (spec: .factory/spec.md).
// Drives the real app in headless Chromium over CDP: real Space key events,
// a real api/server.py, and assertions on the bottom-right captures corner
// (thumbnails newest first, per-image state, drone position recorded).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROMIUM = process.env.CHROMIUM || '/usr/bin/chromium';
// A port nothing listens on: fetches to it must fail -> data-state="failed".
const DEAD_ORIGIN = 'http://127.0.0.1:1';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('AC: pilot takes images (Ticket #31)', () => {
  let staticServer;
  let apiProc;
  let staticPort;
  let apiPort;
  let chromium;
  let profile;
  let cdp;
  const errors = [];

  before(async () => {
    staticServer = spawn('python3', ['-u', '-m', 'http.server', '0'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    staticPort = await parsePort(staticServer, 'http.server did not start');

    apiProc = spawn('python3', ['-u', 'api/server.py', '--port', '0'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    apiPort = await parsePort(apiProc, 'api server did not start');

    const appUrl = `http://127.0.0.1:${staticPort}/`;
    profile = mkdtempSync(path.join(tmpdir(), 'camera-chromium-'));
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
      if (/favicon\.ico$/.test(entry.url || '')) return;
      errors.push(`log.error: ${entry.text} ${entry.url || ''}`);
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.navigate', { url: appUrl });
    await waitUntil(`!!window.__heli && !!window.__heli.body`);
    // Point the app at the live API and record every fetch URL.
    await evaluate(
      `window.__API_ORIGIN = 'http://127.0.0.1:${apiPort}';
       window.__calls = [];
       const realFetch = window.fetch;
       window.fetch = (u, o) => { window.__calls.push(String(u)); return realFetch(u, o); };`
    );
    await sleep(300); // let the first frames render
  });

  after(async () => {
    cdp?.close();
    chromium?.kill('SIGKILL');
    staticServer?.kill();
    apiProc?.kill();
    // Chromium's renderer/gpu children outlive the parent briefly and keep
    // writing to the profile dir; give them a moment, then clean up
    // best-effort. A throwaway /tmp dir must never fail an otherwise-green
    // suite.
    await sleep(1000);
    if (profile) {
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch {
        // ignore: best-effort cleanup
      }
    }
  });

  test('AC1/owner: Space captures, POSTs to /analyze with the drone position, thumbnail says sent', async () => {
    const startPos = await heliPos();
    assert.equal(startPos, '0.00,20.00,0.00', 'heli must start at (0, 20, 0)');
    await pressSpace();
    await waitUntil(`document.querySelector('#captures li')?.dataset.state === 'sent'`);

    const calls = await evaluate('JSON.stringify(window.__calls)');
    const url = JSON.parse(calls).find((u) => u.includes('/analyze'));
    assert.ok(url, 'no fetch to /analyze was made');
    assert.match(
      url,
      new RegExp(`^http://127\\.0\\.0\\.1:${apiPort}/analyze\\?pos=0\\.00,20\\.00,0\\.00$`),
      `POST must carry the drone position as ?pos=x,y,z (got ${url})`
    );
    const pos = await evaluate(`document.querySelector('#captures li').dataset.pos`);
    assert.equal(pos, startPos, 'thumbnail data-pos must record the drone position');
  });

  test('AC2: second capture after flying is prepended (newest first), state reflects the API', async () => {
    await keyDown('KeyW', 'w', 87);
    await sleep(600);
    await keyUp('KeyW', 'w', 87);
    await sleep(2000); // let the position lerp settle
    const flewTo = await heliPos();
    assert.notEqual(flewTo, '0.00,20.00,0.00', 'W must actually move the heli');
    await pressSpace();
    await waitUntil(
      `document.querySelectorAll('#captures li').length === 2 &&
       document.querySelector('#captures li').dataset.state === 'sent'`
    );

    const items = JSON.parse(await evaluate(
      `JSON.stringify([...document.querySelectorAll('#captures li')].map((li) => ({
        pos: li.dataset.pos, state: li.dataset.state,
      })))`
    ));
    assert.equal(items[0].pos, flewTo, 'newest capture must be first, with the new position');
    assert.equal(items[1].pos, '0.00,20.00,0.00');
    assert.equal(items[0].state, 'sent');
    assert.equal(items[1].state, 'sent');
  });

  test('AC2: unreachable API marks the capture failed', async () => {
    await evaluate(`window.__API_ORIGIN = ${JSON.stringify(DEAD_ORIGIN)}`);
    await pressSpace();
    await waitUntil(`document.querySelector('#captures li')?.dataset.state === 'failed'`);
    const count = await evaluate('document.querySelectorAll("#captures li").length');
    assert.equal(count, 3);
  });

  test('AC4: no console/page errors across the whole session', () => {
    // The deliberate failure test produces an expected network error for the
    // dead port; everything else must be clean.
    const unexpected = errors.filter((e) => !/127\.0\.0\.1:1(?!\d)/.test(e));
    assert.deepEqual(unexpected, [], `unexpected console/page errors:\n${unexpected.join('\n')}`);
  });

  async function heliPos() {
    return evaluate(
      `(() => { const p = window.__heli.heli.position;
         return [p.x, p.y, p.z].map((v) => v.toFixed(2)).join(','); })()`
    );
  }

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

  async function evaluate(expression) {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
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

  const pressSpace = async () => {
    await keyDown('Space', ' ', 32);
    await keyUp('Space', ' ', 32);
  };
  const keyDown = (code, key, keyCode) =>
    cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  const keyUp = (code, key, keyCode) =>
    cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
});

function parsePort(proc, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), 10000);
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
}