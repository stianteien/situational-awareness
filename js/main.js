import { createScene, ELEMENTS, BOUND } from './scene.js';
import { createHelicopter } from './helicopter.js';
import { createInput } from './input.js';

const canvas = document.getElementById('scene');
const { renderer, scene, camera } = createScene(canvas);
ELEMENTS.forEach((add) => add(scene));

const { heli, body, rotor } = createHelicopter(scene);
const target = heli.position.clone();
const keys = createInput(canvas);

const MIN_ALT = 1.5, MAX_ALT = 30;
const SPEED = 14, ALT_SPEED = 8;
const TILT = 0.35;
const YAW_SPEED = 1.8;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
const camDesired = new THREE.Vector3();
const lookTarget = new THREE.Vector3();

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  const turn = (keys.KeyA ? 1 : 0) - (keys.KeyD ? 1 : 0);
  heli.rotation.y += turn * YAW_SPEED * dt;
  const yaw = heli.rotation.y;
  const thrust = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  const strafe = (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0);
  // Heading-relative: forward = (sin yaw, 0, cos yaw), right = (-cos yaw, 0, sin yaw).
  const move = new THREE.Vector3(
    Math.sin(yaw) * thrust - Math.cos(yaw) * strafe, 0,
    Math.cos(yaw) * thrust + Math.sin(yaw) * strafe
  );
  if (move.lengthSq() > 0) move.normalize().multiplyScalar(SPEED * dt);
  target.add(move);
  target.x = Math.max(-BOUND, Math.min(BOUND, target.x));
  target.z = Math.max(-BOUND, Math.min(BOUND, target.z));
  if (keys.ArrowUp) target.y += ALT_SPEED * dt;
  if (keys.ArrowDown) target.y -= ALT_SPEED * dt;
  target.y = Math.max(MIN_ALT, Math.min(MAX_ALT, target.y));

  const smooth = reducedMotion ? 1 : 1 - Math.pow(0.0001, dt);

  // Bank/pitch toward travel; idle targets are 0, so the body returns level.
  // Signs: +x rotation dips the nose (+z travel); +x travel is screen-left,
  // which banks the body left via negative z rotation.
  const dir = move.clone().normalize();
  const tiltX = reducedMotion ? 0 : dir.z * TILT;
  const tiltZ = reducedMotion ? 0 : -dir.x * TILT;
  body.rotation.x += (tiltX - body.rotation.x) * smooth;
  body.rotation.z += (tiltZ - body.rotation.z) * smooth;

  heli.position.lerp(target, smooth);
  const bob = reducedMotion ? 0 : Math.sin(t * 2) * 0.15;
  body.position.y = bob;
  rotor.rotation.y += dt * (reducedMotion ? 4 : 18);

  // Chase camera: 12 behind the heading, +5 above (yaw=0 reproduces (x, y+5, z-12)).
  camDesired.set(
    heli.position.x - Math.sin(yaw) * 12,
    heli.position.y + 5,
    heli.position.z - Math.cos(yaw) * 12
  );
  camera.position.lerp(camDesired, smooth * 0.6);
  camera.position.y = Math.max(0.5, camera.position.y);
  lookTarget.copy(heli.position);
  lookTarget.y = Math.max(0.5, lookTarget.y);
  camera.lookAt(lookTarget);

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Read-only handle for the headless battle-test (test/fly.test.mjs).
window.__heli = { heli, body };