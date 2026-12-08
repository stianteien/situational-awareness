import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('Ticket #26: docker compose serves the static app', () => {
  test('AC1: compose.yaml defines exactly one service with build and 8000:80 mapping', () => {
    const compose = readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
    assert.match(compose, /^services:/m);
    assert.equal((compose.match(/^  \S+:/gm) || []).length, 1);
    assert.match(compose, /^  web:/m);
    assert.match(compose, /^    build: \.$/m);
    assert.match(compose, /^      - "8000:80"$/m);
  });

  test('AC2: Dockerfile uses nginx and copies all app assets', () => {
    const dockerfile = readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    assert.match(dockerfile, /^FROM nginx/m);
    assert.match(dockerfile, /^COPY index\.html js\/ vendor\/ \/usr\/share\/nginx\/html\//m);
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