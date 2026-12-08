import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('Ticket #30: compose serves web, api, postgres, and rustfs', () => {
  test('AC1: compose.yaml defines 5 services: web, api, postgres, rustfs, depth', () => {
    const compose = readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
    assert.match(compose, /^services:/m);
    // Count only the services block (top-level `volumes:` children also use
    // two-space indentation).
    const servicesBlock = compose.split(/^volumes:/m)[0];
    assert.equal((servicesBlock.match(/^  \S+:/gm) || []).length, 5);
    assert.match(compose, /^  depth:/m);
    assert.match(compose, /^    build: \.\/depth$/m);
    assert.match(compose, /^      - "8002:8002"$/m);
    assert.match(compose, /^  web:/m);
    assert.match(compose, /^    build: \.$/m);
    assert.match(compose, /^      - "8000:80"$/m);
    assert.match(compose, /^  api:/m);
    assert.match(compose, /^    image: python:alpine$/m);
    // The stdlib image has no pg8000: install it before starting the server.
    assert.match(compose, /^    command: sh -c .*pg8000.*server\.py --port 8001"$/m);
    assert.match(compose, /^      - "8001:8001"$/m);
    assert.match(compose, /^  postgres:/m);
    assert.match(compose, /^    image: postgres:16-alpine$/m);
    assert.match(compose, /^      - pgdata:\/var\/lib\/postgresql\/data$/m);
    assert.match(compose, /^  rustfs:/m);
    assert.match(compose, /^    image: rustfs\/rustfs:latest$/m);
    assert.match(compose, /^      - rustfsdata:\/data$/m);
  });

  test('AC2: api is wired to postgres + rustfs via env and depends_on', () => {
    const compose = readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
    assert.match(compose, /^      PG_HOST: postgres$/m);
    assert.match(compose, /^      PG_USER: heli$/m);
    assert.match(compose, /^      PG_DB: heli$/m);
    assert.match(compose, /^      RUSTFS_ENDPOINT: http:\/\/rustfs:9000$/m);
    assert.match(compose, /^      RUSTFS_BUCKET: uploads$/m);
    assert.match(compose, /^    depends_on:/m);
    assert.match(compose, /postgres:\n        condition: service_healthy/);
    assert.match(compose, /rustfs:\n        condition: service_started/);
    // A slow rustfs start must not leave the api dead: it restarts until the store answers.
    assert.match(compose, /  api:\n    image: python:alpine\n    restart: unless-stopped\n/);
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

  test('AC4: README documents the compose command and the storage services', () => {
    const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert.match(readme, /docker compose up --build/);
    assert.match(readme, /python3 -m http\.server/);
    assert.match(readme, /postgres/i);
    assert.match(readme, /rustfs/i);
  });
});