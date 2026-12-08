// Ticket #28: terrain hills now reach ~6 units (cap 12); start well above them.
const START = new THREE.Vector3(0, 20, 0);

export function createHelicopter(scene) {
  const heli = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(1, 20, 16),
    new THREE.MeshLambertMaterial({ color: 0xc0392b })
  );
  body.scale.set(1, 0.8, 1.4);
  heli.add(body);
  const tail = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 0.2, 2.2),
    new THREE.MeshLambertMaterial({ color: 0x922b21 })
  );
  tail.position.set(0, 0.1, 1.6);
  heli.add(tail);
  const rotor = new THREE.Group();
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(4.4, 0.06, 0.3),
    new THREE.MeshLambertMaterial({ color: 0x333333 })
  );
  rotor.add(blade);
  rotor.position.y = 1.1;
  heli.add(rotor);
  scene.add(heli);
  heli.position.copy(START);
  return { heli, body, tail, rotor };
}