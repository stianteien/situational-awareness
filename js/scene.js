export const GROUND_SIZE = 200;
export const BOUND = GROUND_SIZE / 2 - 5;

// Deterministic multi-octave heightfield; peak ~2.7, kept ≤ 4 so the
// scattered primitives and the helicopter start clear the hills.
const TERRAIN_MAX_HEIGHT = 3.2;

export function terrainHeight(x, z) {
  return TERRAIN_MAX_HEIGHT * (
    0.5 * Math.sin(x * 0.045) * Math.cos(z * 0.05) +
    0.3 * Math.sin(x * 0.09 + 1.7) * Math.sin(z * 0.08 + 0.6) +
    0.2 * Math.cos(x * 0.03 - z * 0.035)
  );
}

const PRIMITIVE_COLORS = [0xd9534f, 0x5bc0de, 0xf0ad4e, 0x9b59b6, 0x3498db, 0x2ecc71, 0xe67e22, 0x1abc9c];
// pos y values seat each primitive on the terrain at its (x, z).
const SCATTERED = [
  { geo: new THREE.BoxGeometry(4, 4, 4), pos: [-30, 3.1, -25] },
  { geo: new THREE.ConeGeometry(3, 6, 24), pos: [25, 2.6, -40] },
  { geo: new THREE.TorusGeometry(2.5, 0.8, 16, 32), pos: [45, 4.5, 15] },
  { geo: new THREE.SphereGeometry(3, 24, 18), pos: [-45, 2.5, 30] },
  { geo: new THREE.CylinderGeometry(2, 2, 8, 20), pos: [10, 3.5, 45] },
  { geo: new THREE.TorusKnotGeometry(2, 0.6, 80, 12), pos: [-15, 2.9, 55] },
  { geo: new THREE.IcosahedronGeometry(3, 0), pos: [55, 3.7, -10] },
  { geo: new THREE.DodecahedronGeometry(3, 0), pos: [-55, 4.4, -45] },
];

export function addScatteredPrimitives(scene) {
  SCATTERED.forEach((item, i) => {
    const mesh = new THREE.Mesh(item.geo, new THREE.MeshLambertMaterial({ color: PRIMITIVE_COLORS[i] }));
    mesh.position.set(...item.pos);
    scene.add(mesh);
  });
}

// Registry of element factories: (scene) => void. A new scene element is one
// new module exporting such a factory plus one entry here — data-only.
export const ELEMENTS = [addScatteredPrimitives];

export function createScene(canvas) {
  // preserveDrawingBuffer: the canvas must stay readable via toDataURL
  // after render (Ticket #31 capture).
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.Fog(0x87ceeb, 60, 190);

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