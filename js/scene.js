export const GROUND_SIZE = 200;
export const BOUND = GROUND_SIZE / 2 - 5;

const PRIMITIVE_COLORS = [0xd9534f, 0x5bc0de, 0xf0ad4e, 0x9b59b6, 0x3498db, 0x2ecc71, 0xe67e22, 0x1abc9c];
const SCATTERED = [
  { geo: new THREE.BoxGeometry(4, 4, 4), pos: [-30, 2, -25] },
  { geo: new THREE.ConeGeometry(3, 6, 24), pos: [25, 3, -40] },
  { geo: new THREE.TorusGeometry(2.5, 0.8, 16, 32), pos: [45, 3, 15] },
  { geo: new THREE.SphereGeometry(3, 24, 18), pos: [-45, 3, 30] },
  { geo: new THREE.CylinderGeometry(2, 2, 8, 20), pos: [10, 4, 45] },
  { geo: new THREE.TorusKnotGeometry(2, 0.6, 80, 12), pos: [-15, 4, 55] },
  { geo: new THREE.IcosahedronGeometry(3, 0), pos: [55, 3, -10] },
  { geo: new THREE.DodecahedronGeometry(3, 0), pos: [-55, 3, -45] },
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
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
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

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE),
    new THREE.MeshLambertMaterial({ color: 0x4a8f3c })
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  const grid = new THREE.GridHelper(GROUND_SIZE, 40, 0x2f6b26, 0x2f6b26);
  grid.position.y = 0.01;
  scene.add(grid);

  return { renderer, scene, camera };
}