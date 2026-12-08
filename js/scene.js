import { addPeople } from './people.js';

export const GROUND_SIZE = 200;
export const BOUND = GROUND_SIZE / 2 - 5;

// Deterministic multi-octave heightfield, scaled by a regional mask so the
// world has flat plains (mask ~0) and hilly regions (mask ~1) with relief
// big enough to hide behind. Peak ~15, capped at 30. The mask is a product of
// two sign-changing sines, so hills occupy the x/z diagonal quadrants and
// the other quadrants stay flat — it varies in both axes, not just amplitude.
const TERRAIN_MAX_HEIGHT = 30;

export function terrainHeight(x, z) {
  const mask = Math.max(0, Math.sin(x * 0.02) * Math.sin(z * 0.02));
  return TERRAIN_MAX_HEIGHT * mask * (
    0.5 * Math.sin(x * 0.045) * Math.cos(z * 0.05) +
    0.3 * Math.sin(x * 0.09 + 1.7) * Math.sin(z * 0.08 + 0.6) +
    0.2 * Math.cos(x * 0.03 - z * 0.035)
  );
}

const PRIMITIVE_COLORS = [0xd9534f, 0x5bc0de, 0xf0ad4e, 0x9b59b6, 0x3498db, 0x2ecc71, 0xe67e22, 0x1abc9c];
// pos is [x, z]; each primitive is seated so its lowest point touches the
// terrain, using the geometry's own bounding box (no hand-tuned heights).
const SCATTERED = [
  { geo: new THREE.BoxGeometry(4, 4, 4), pos: [-30, -25] },
  { geo: new THREE.ConeGeometry(3, 6, 24), pos: [25, -40] },
  { geo: new THREE.TorusGeometry(2.5, 0.8, 16, 32), pos: [45, 15] },
  { geo: new THREE.SphereGeometry(3, 24, 18), pos: [-45, 30] },
  { geo: new THREE.CylinderGeometry(2, 2, 8, 20), pos: [10, 45] },
  { geo: new THREE.TorusKnotGeometry(2, 0.6, 80, 12), pos: [-15, 55] },
  { geo: new THREE.IcosahedronGeometry(3, 0), pos: [55, -10] },
  { geo: new THREE.DodecahedronGeometry(3, 0), pos: [-55, -45] },
];

export function addScatteredPrimitives(scene) {
  SCATTERED.forEach((item, i) => {
    const [x, z] = item.pos;
    item.geo.computeBoundingBox();
    const h = -item.geo.boundingBox.min.y;
    const mesh = new THREE.Mesh(item.geo, new THREE.MeshLambertMaterial({ color: PRIMITIVE_COLORS[i] }));
    mesh.position.set(x, terrainHeight(x, z) + h, z);
    scene.add(mesh);
  });
}

// Registry of element factories: (scene) => void. A new scene element is one
// new module exporting such a factory plus one entry here — data-only.
export const ELEMENTS = [addScatteredPrimitives, addPeople];

export function createScene(canvas) {
  // preserveDrawingBuffer: the canvas must stay readable via toDataURL
  // after render (Ticket #31 capture).
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.Fog(0x87ceeb, 150, 400);

  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  camera.position.set(0, 10, -12);

  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 1.1);
  sun.position.set(40, 60, 25);
  scene.add(sun);

  // Local (x, y, z) maps to world (x, z, -y) after the -90° X rotation, so
  // each vertex gets its world height as a local z displacement.
  const groundGeometry = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE, 128, 128);
  const positions = groundGeometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    positions.setZ(i, terrainHeight(positions.getX(i), -positions.getY(i)));
  }
  groundGeometry.computeVertexNormals();

  const ground = new THREE.Mesh(
    groundGeometry,
    new THREE.MeshLambertMaterial({ color: 0x4a8f3c })
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  return { renderer, scene, camera };
}