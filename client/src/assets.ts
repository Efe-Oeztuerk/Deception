// Lädt die 3D-Modelle (KayKit, CC0) und stellt Hilfsfunktionen zum Platzieren bereit.
// Fällt das Laden aus, nutzt das Spiel die einfachen Platzhalter-Formen.

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const CHARACTER_MODELS = ['char_knight', 'char_barbarian', 'char_mage', 'char_rogue', 'char_rogue_hooded'] as const;

const BUILDINGS = [
  'building_home_A_red', 'building_home_A_blue', 'building_home_A_green', 'building_home_A_yellow',
  'building_home_B_red', 'building_home_B_blue', 'building_home_B_green', 'building_home_B_yellow',
  'building_tavern_blue', 'building_market_red', 'building_market_blue', 'building_blacksmith_red',
  'building_windmill_red', 'building_lumbermill_red', 'building_lumbermill_green', 'building_church_red',
  'building_tower_A_red', 'building_tower_B_red', 'building_tower_A_blue', 'building_well_blue',
  'building_destroyed', 'building_barracks_yellow', 'tent',
  'barrel', 'crate_A_big', 'crate_B_small', 'sack', 'wheelbarrow', 'bucket_water', 'resource_lumber', 'pallet',
  'fence_wood_straight', 'wall_straight', 'rock_single_A', 'rock_single_C', 'rock_single_E',
  'tree_single_A', 'tree_single_B', 'trees_A_large', 'trees_B_large', 'trees_A_medium',
  'mountain_A_grass_trees', 'mountain_B_grass_trees', 'mountain_C_grass_trees', 'hills_A_trees', 'hills_B_trees',
  'flag_red', 'weaponrack', 'target',
];

export interface Assets {
  get(name: string): GLTF | undefined;
}

let loaded: Map<string, GLTF> | null = null;

export async function loadAssets(onProgress: (f: number) => void): Promise<Assets | null> {
  if (loaded) return { get: (n) => loaded!.get(n) };
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const names = [...CHARACTER_MODELS, ...BUILDINGS];
  const map = new Map<string, GLTF>();
  let done = 0;
  try {
    await Promise.all(names.map(async (n) => {
      try {
        const g = await loader.loadAsync(`/models/${n}.glb`);
        g.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; }
        });
        map.set(n, g);
      } catch (e) {
        console.warn('Modell fehlt:', n, e);
      }
      onProgress(++done / names.length);
    }));
  } catch {
    return null;
  }
  if (map.size < names.length * 0.6) return null;
  loaded = map;
  return { get: (n) => map.get(n) };
}

/**
 * Setzt ein Modell in eine Grundfläche: gleichmäßig skaliert, sodass es in w×d passt,
 * Boden auf y = 0, gedreht um rotY.
 */
export function placeModel(src: THREE.Object3D, x: number, z: number, w: number, d: number, rotY = 0, fill = 1, maxH = Infinity): THREE.Object3D {
  const inner = src.clone(true);
  const wrap = new THREE.Group();
  wrap.add(inner);
  inner.rotation.y = rotY;
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  let s = Math.min(w / Math.max(size.x, 1e-3), d / Math.max(size.z, 1e-3)) * fill;
  if (size.y * s > maxH) s = maxH / size.y;
  inner.scale.setScalar(s);
  inner.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(inner);
  const c = b2.getCenter(new THREE.Vector3());
  inner.position.set(-c.x, -b2.min.y, -c.z);
  wrap.position.set(x, 0, z);
  return wrap;
}

/** Viele Kopien eines statischen Modells als InstancedMesh (Bäume, Steine). */
export function instanceModel(src: THREE.Object3D, items: { x: number; z: number; s: number; r: number }[], baseScale: number): THREE.Group {
  const g = new THREE.Group();
  src.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  src.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  for (const mesh of meshes) {
    const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, items.length);
    items.forEach((it, i) => {
      pos.set(it.x, 0, it.z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), it.r);
      sc.setScalar(baseScale * it.s);
      m4.compose(pos, q, sc).multiply(mesh.matrixWorld);
      inst.setMatrixAt(i, m4);
    });
    inst.castShadow = true;
    inst.receiveShadow = true;
    g.add(inst);
  }
  return g;
}

/** Höhe eines Modells (für Skalierung von Bäumen). */
export function modelHeight(src: THREE.Object3D): number {
  return new THREE.Box3().setFromObject(src).getSize(new THREE.Vector3()).y;
}
