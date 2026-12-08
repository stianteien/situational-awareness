// Tests for Ticket #25 acceptance criteria (spec: .factory/spec.md), extended
// by Ticket #30 (persistent storage: rustfs bytes + postgres metadata row).
// The API server is spawned for real with an ephemeral port (--port 0) and
// exercised over HTTP; the analysis itself is stubbed (echo of type + size).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Smallest valid 1x1 PNG, sent as raw body bytes.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

describe('Ticket #25: image analysis API skeleton', () => {
  let proc;
  let port;

  before(async () => {
    proc = spawn('python3', ['-u', 'api/server.py', '--port', '0'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('api server did not start')), 10000);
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

  test('AC1: GET /health -> 200 with valid JSON', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  test('AC2: POST /analyze with image/png bytes -> 200 echoing content type + size', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: PNG,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      status: 'accepted',
      content_type: 'image/png',
      size_bytes: PNG.length,
    });
  });

  test('AC3: empty body on /analyze -> 4xx with JSON error', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.alloc(0),
    });
    assert.ok(res.status >= 400 && res.status < 500, `expected 4xx, got ${res.status}`);
    assert.equal(typeof (await res.json()).error, 'string');
  });

  test('AC3: non-image Content-Type on /analyze -> 4xx with JSON error', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'not an image',
    });
    assert.ok(res.status >= 400 && res.status < 500, `expected 4xx, got ${res.status}`);
    assert.equal(typeof (await res.json()).error, 'string');
  });

  test('wrong method: GET /analyze -> 4xx with JSON error', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/analyze`);
    assert.ok(res.status >= 400 && res.status < 500, `expected 4xx, got ${res.status}`);
    assert.equal(typeof (await res.json()).error, 'string');
  });

  // Ticket #31: captures POST to /analyze?pos=x,y,z from the app origin :8000.
  test('Ticket #31: POST /analyze?pos=x,y,z -> 200 (query string ignored)', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/analyze?pos=1.23,6.00,-4.56`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: PNG,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      status: 'accepted',
      content_type: 'image/png',
      size_bytes: PNG.length,
    });
  });

  test('Ticket #31: OPTIONS preflight on /analyze -> 204 with CORS headers', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/analyze`, { method: 'OPTIONS' });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match(res.headers.get('access-control-allow-methods') || '', /POST/);
    assert.match(res.headers.get('access-control-allow-headers') || '', /Content-Type/i);
  });

  test('Ticket #31: CORS header on GET /health and POST /analyze responses', async () => {
    for (const [method, url, init] of [
      ['GET', '/health', undefined],
      ['POST', '/analyze', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: PNG }],
    ]) {
      const res = await fetch(`http://127.0.0.1:${port}${url}`, init);
      assert.equal(
        res.headers.get('access-control-allow-origin'),
        '*',
        `${method} ${url} must carry Access-Control-Allow-Origin: *`
      );
    }
  });
});

// Ticket #30: the real rustfs + postgres backends need `docker compose up`
// (README). In CI without a docker daemon, STORAGE_BACKEND=stub drives the
// same object_key code path with no I/O.
describe('Ticket #30: POST /analyze persists uploads (stub storage backend)', () => {
  let proc;
  let port;

  before(async () => {
    proc = spawn('python3', ['-u', 'api/server.py', '--port', '0'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, STORAGE_BACKEND: 'stub' },
    });
    port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('api server did not start')), 10000);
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

  test('AC2: POST /analyze -> 200 with object_key (uuid + content-type extension)', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: PNG,
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'accepted');
    assert.equal(body.content_type, 'image/png');
    assert.equal(body.size_bytes, PNG.length);
    assert.match(body.object_key, /^[0-9a-f]{32}\.png$/);
  });

  test('AC2: every upload gets a distinct object key', async () => {
    const post = async () => {
      const res = await fetch(`http://127.0.0.1:${port}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: Buffer.from('fake-jpeg-bytes'),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.match(body.object_key, /^[0-9a-f]{32}\.jpg$/);
      return body.object_key;
    };
    assert.notEqual(await post(), await post());
  });

  test('AC3: empty body / non-image Content-Type still 4xx with storage on', async () => {
    const empty = await fetch(`http://127.0.0.1:${port}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.alloc(0),
    });
    assert.ok(empty.status >= 400 && empty.status < 500, `expected 4xx, got ${empty.status}`);
    assert.equal(typeof (await empty.json()).error, 'string');

    const wrongType = await fetch(`http://127.0.0.1:${port}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'not an image',
    });
    assert.ok(wrongType.status >= 400 && wrongType.status < 500, `expected 4xx, got ${wrongType.status}`);
    assert.equal(typeof (await wrongType.json()).error, 'string');
  });
});