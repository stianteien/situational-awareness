// Ticket #24: drop-in soldier figures. The three.js "Vanguard" GLB
// (examples/models/gltf/Soldier.glb, MIT) ships helmet/visor + body armor;
// per the owner decision no gun is required. Loaded once with the vendored
// classic GLTFLoader, posed once (Idle frozen), then cloned onto fixed spots.
import { terrainHeight } from './scene.js';

// Fixed scatter spots [x, z] inside BOUND; each soldier's y comes from
// terrainHeight at runtime, never hardcoded (hills reach 12). One spot sits
// on the x=0 corridor ahead of the heli start — that line is flat
// (terrainHeight(0, z) === 0), so the soldier is never occluded by hills.
const SPOTS = [
  [-60, -60], [60, -55], [-55, 50], [50, 60],
  [0, 55], [70, 0], [-70, 10], [15, 75],
];

// Object3D.clone() hands every SkinnedMesh the master's Skeleton *object*,
// and Skeleton.update() reads bones[i].matrixWorld — so all clones would skin
// against the master's bones, frozen at the bake because the master never
// joins the scene graph. Skeleton.clone() does not help (it reuses the same
// bone objects), so re-point each clone's SkinnedMeshes at the clone's own
// bones. The glTF bind-pose inverses are pose-independent and stay shared.
function rebindSkeletons(clone, master) {
  const masterBones = [];
  const cloneBones = [];
  master.traverse((o) => { if (o.isBone) masterBones.push(o); });
  clone.traverse((o) => { if (o.isBone) cloneBones.push(o); });
  const byUuid = new Map();
  masterBones.forEach((bone, i) => byUuid.set(bone.uuid, cloneBones[i]));

  clone.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const src = o.skeleton;
    o.skeleton = new THREE.Skeleton(
      src.bones.map((bone) => byUuid.get(bone.uuid)),
      src.boneInverses
    );
  });
}

export function addPeople(scene) {
  const loader = new THREE.GLTFLoader();
  loader.load('vendor/models/Soldier.glb', (gltf) => {
    // Bake one standing pose: play Idle briefly, then freeze the action.
    // The bake writes the pose into each bone's local transform, which the
    // clones inherit; the mixer is never updated again.
    const clip = THREE.AnimationClip.findByName(gltf.animations, 'Idle');
    const mixer = new THREE.AnimationMixer(gltf.scene);
    const action = mixer.clipAction(clip);
    action.play();
    mixer.update(0.6);
    action.paused = true;

    const groups = SPOTS.map(([x, z], i) => {
      const soldier = gltf.scene.clone(true);
      rebindSkeletons(soldier, gltf.scene);
      soldier.position.set(x, terrainHeight(x, z), z);
      soldier.rotation.y = i * 0.9;
      scene.add(soldier);
      return soldier;
    });
    // Read-only handle for the headless test (test/people.test.mjs).
    window.__people = { ready: true, count: groups.length, groups };
  }, undefined, (err) => {
    window.__people = { ready: false, error: String((err && err.message) || err) };
  });
}