import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('Ticket #27: docker compose serves the web app and the API', () => {
  test('AC1: compose.yaml defines web (8000:80), api (8001:8001) and depth (8002:8002) services', () => {
    const compose = readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
    assert.match(compose, /^services:/m);
    assert.match(compose, /^  depth:/m);
    assert.match(compose, /^    build: \.\/depth$/m);
    assert.match(compose, /^      - "8002:8002"$/m);
    assert.match(compose, /^  web:/m);
    assert.match(compose, /^    build: \.$/m);
    assert.match(compose, /^      - "8000:80"$/m);
    assert.match(compose, /^  api:/m);
    assert.match(compose, /^    image: python:alpine$/m);
    assert.match(compose, /^    command: python3 \/api\/server\.py --port 8001$/m);
    assert.match(compose, /^      - "8001:8001"$/m);
  });

  test('AC2: Dockerfile uses nginx and copies all app assets', () => {
    const dockerfile = readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    assert.match(dockerfile, /^FROM nginx/m);
    // Directory sources copy their contents, so each dir needs its own destination.
    assert.match(dockerfile, /^COPY index\.html \/usr\/share\/nginx\/html\/$/m);
    assert.match(dockerfile, /^COPY js\/ \/usr\/share\/nginx\/html\/js\/$/m);
    assert.match(dockerfile, /^COPY vendor\/ \/usr\/share\/nginx\/html\/vendor\/$/m);
    assert.match(dockerfile, /text\/javascript js/);
    for (const p of ['index.html', 'js/main.js', 'vendor/three.min.js']) {
      assert.doesNotThrow(() => readFileSync(path.join(ROOT, p)), `${p} missing`);
    }
  });

  test('AC4: README documents both the compose command and the python3 fallback', () => {
    const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert.match(readme, /docker compose up --build/);
    assert.match(readme, /python3 -m http\.server/);
  });
});