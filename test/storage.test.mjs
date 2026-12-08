// Ticket #30 AC2: the rustfs upload path driven for real.
//
// test/api.test.mjs covers the stub backend, which does no I/O at all — none of
// api/server.py's storage code (bucket create, SigV4 headers, object PUT, the
// 502 path) runs there. Here the api is spawned against a mock S3 endpoint so
// that code runs; postgres is unreachable in this env (no pg8000, no server),
// so the two pg calls are no-oped by a `-c` harness and everything else is
// production code. Real rustfs + postgres remain a manual `docker compose up`
// check (README).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const HARNESS = `
import sys
sys.dont_write_bytecode = True   # keep api/__pycache__ out of the working tree
import importlib.util
spec = importlib.util.spec_from_file_location('api_server', 'api/server.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)
server._ensure_table = lambda: None      # no postgres in this environment
server._record_upload = lambda *a, **k: None
server.main()
`;

// Minimal S3: PUT /uploads creates the bucket, PUT /uploads/<key> stores an object.
function startMockS3({ bucketStatus = 409, objectStatus = 200 } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.writeHead(req.url === '/uploads' ? bucketStatus : objectStatus);
      res.end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, requests, port: server.address().port }));
  });
}

async function spawnApiAgainst(mockPort) {
  const proc = spawn('python3', ['-u', '-c', HARNESS, '--port', '0'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      RUSTFS_ENDPOINT: `http://127.0.0.1:${mockPort}`,
      RUSTFS_ACCESS_KEY: 'rustfsadmin',
      RUSTFS_SECRET_KEY: 'rustfsadmin',
      RUSTFS_BUCKET: 'uploads',
      PG_HOST: 'postgres',
      PG_PORT: '5432',
      PG_USER: 'heli',
      PG_PASSWORD: 'heli',
      PG_DB: 'heli',
    },
  });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('api server did not start')), 15000);
    const onData = (chunk) => {
      const match = String(chunk).match(/port (\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', reject);
  });
  return { proc, port };
}

describe('Ticket #30: POST /analyze writes the bytes to the rustfs bucket', () => {
  let mock;
  let api;

  // bucketStatus 409: the bucket already exists, so startup must carry on.
  before(async () => {
    mock = await startMockS3({ bucketStatus: 409 });
    api = await spawnApiAgainst(mock.port);
  });

  after(() => {
    api && api.proc.kill();
    mock && mock.server.close();
  });

  test('AC2: bucket create + object PUT with the exact bytes, key and Content-Type', async () => {
    const res = await fetch(`http://127.0.0.1:${api.port}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: PNG,
    });
    assert.equal(res.status, 200);
    const { object_key: key } = await res.json();
    assert.match(key, /^[0-9a-f]{32}\.png$/);

    const puts = mock.requests.filter((r) => r.method === 'PUT');
    const bucketPut = puts.find((r) => r.url === '/uploads');
    assert.ok(bucketPut, 'api never created the bucket');
    const objectPut = puts.find((r) => r.url === `/uploads/${key}`);
    assert.ok(objectPut, `no object PUT for ${key}; saw ${puts.map((r) => r.url).join(', ')}`);

    assert.deepEqual(objectPut.body, PNG, 'stored bytes differ from the request body');
    assert.equal(objectPut.headers['content-type'], 'image/png');
    // SigV4: signed payload hash must match the bytes actually sent, and the
    // credential scope must name this bucket's region/service.
    assert.equal(
      objectPut.headers['x-amz-content-sha256'],
      createHash('sha256').update(PNG).digest('hex')
    );
    for (const req of [bucketPut, objectPut]) {
      assert.match(
        req.headers.authorization,
        /^AWS4-HMAC-SHA256 Credential=rustfsadmin\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/
      );
    }
  });
});

describe('Ticket #30: a failing storage backend fails the request, not the api', () => {
  let mock;
  let api;

  before(async () => {
    mock = await startMockS3({ bucketStatus: 200, objectStatus: 500 });
    api = await spawnApiAgainst(mock.port);
  });

  after(() => {
    api && api.proc.kill();
    mock && mock.server.close();
  });

  test('AC2: rustfs error -> 502 JSON error and the api keeps serving', async () => {
    const res = await fetch(`http://127.0.0.1:${api.port}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: PNG,
    });
    assert.equal(res.status, 502, 'a failed upload must not be reported as accepted');
    assert.match((await res.json()).error, /storage backend failed/);

    const health = await fetch(`http://127.0.0.1:${api.port}/health`);
    assert.equal(health.status, 200);
  });
});