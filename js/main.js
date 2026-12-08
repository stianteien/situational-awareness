import { createScene, ELEMENTS, BOUND, terrainHeight } from './scene.js';
import { createHelicopter } from './helicopter.js';
import { createInput } from './input.js';
import { createCamera } from './camera.js';

const canvas = document.getElementById('scene');
const { renderer, scene, camera } = createScene(canvas);
ELEMENTS.forEach((add) => add(scene));

const { heli, body, tail, rotor } = createHelicopter(scene);
// First-person cockpit view: hide the airframe so it can't occlude the camera.
// The tilt/bob code paths below still run on the hidden meshes.
body.visible = false;
tail.visible = false;
rotor.visible = false;
const target = heli.position.clone();
const keys = createInput(canvas);
createCamera(canvas, () => heli.position);

const MIN_ALT = 1.5, MAX_ALT = 50;
const SPEED = 14, ALT_SPEED = 8;
const TILT = 0.15;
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
  // Never fly into the hills: keep a MIN_ALT clearance above the terrain.
  target.y = Math.max(target.y, terrainHeight(target.x, target.z) + MIN_ALT);

  const smooth = reducedMotion ? 1 : 1 - Math.pow(0.0001, dt);

  // Bank/pitch toward travel; idle targets are 0, so the body returns level.
  // The cockpit faces travel (+z, see the yaw fix below): W dips the nose via
  // positive x rotation; +x travel (ArrowLeft) banks via negative z rotation.
  // The body is a child of heli (already yawed), so tilt in the heading frame.
  const dir = move.clone().normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, -yaw);
  const tiltX = reducedMotion ? 0 : dir.z * TILT;
  const tiltZ = reducedMotion ? 0 : -dir.x * TILT;
  body.rotation.x += (tiltX - body.rotation.x) * smooth;
  body.rotation.z += (tiltZ - body.rotation.z) * smooth;

  heli.position.lerp(target, smooth);
  const bob = reducedMotion ? 0 : Math.sin(t * 2) * 0.05;
  body.position.y = bob;
  rotor.rotation.y += dt * (reducedMotion ? 4 : 18);

  // Cockpit mount: the camera rides the body, so pitch/bank carry into the view.
  camera.position.set(heli.position.x, heli.position.y + 0.5, heli.position.z - 0.3);
  camera.quaternion.copy(heli.quaternion).multiply(body.quaternion);
  // Travel is +z/+x but a camera looks down -z: yaw 180° so the cockpit
  // faces the direction of motion (W = forward, A = screen-left).
  camera.rotateY(Math.PI);

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Read-only handle for the headless battle-test (test/fly.test.mjs).
window.__heli = { heli, body, rotor, camera };