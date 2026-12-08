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
const PAN_SPEED = 1.6;
let panAngle = 0;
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

  const move = new THREE.Vector3(
    (keys.KeyA ? 1 : 0) - (keys.KeyD ? 1 : 0), 0,
    (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0)
  );
  if (move.lengthSq() > 0) move.normalize().multiplyScalar(SPEED * dt);
  target.add(move);
  target.x = Math.max(-BOUND, Math.min(BOUND, target.x));
  target.z = Math.max(-BOUND, Math.min(BOUND, target.z));
  if (keys.ArrowUp) target.y += ALT_SPEED * dt;
  if (keys.ArrowDown) target.y -= ALT_SPEED * dt;
  target.y = Math.max(MIN_ALT, Math.min(MAX_ALT, target.y));

  const smooth = reducedMotion ? 1 : 1 - Math.pow(0.0001, dt);
  heli.position.lerp(target, smooth);
  const bob = reducedMotion ? 0 : Math.sin(t * 2) * 0.15;
  body.position.y = bob;
  rotor.rotation.y += dt * (reducedMotion ? 4 : 18);

  if (keys.ArrowLeft) panAngle += PAN_SPEED * dt;
  if (keys.ArrowRight) panAngle -= PAN_SPEED * dt;
  camDesired.set(
    heli.position.x + Math.sin(panAngle) * 12,
    heli.position.y + 5,
    heli.position.z - Math.cos(panAngle) * 12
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