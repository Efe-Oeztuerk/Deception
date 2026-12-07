// Lädt die 3D-Modelle (KayKit, CC0) und stellt Hilfsfunktionen zum Platzieren bereit.
// Fällt das Laden aus, nutzt das Spiel die einfachen Platzhalter-Formen.

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

// Figuren: KayKit Adventurers 2.0 + Paladin (CC0), Werwolf aus KayKit Mystery Monthly (CC0)
export const CHARACTER_MODELS = ['chr_knight', 'chr_barbarian', 'chr_mage', 'chr_rogue', 'chr_hooded', 'chr_druid', 'chr_engineer', 'chr_ranger', 'chr_paladin'] as const;
export const WOLF_MODEL = 'chr_werewolf';
/** Gemeinsame Animationen für alle Figuren (KayKit Character Animations, Rig_Medium) */
const ANIM_FILES = ['anim_general', 'anim_movementbasic', 'anim_movementadvanced', 'anim_simulation', 'anim_tools', 'anim_combatmelee'];

const BUILDINGS = [
  // Dorf (Quaternius Medieval Village, CC0)
  'v_house_1', 'v_house_2', 'v_inn', 'v_bell_tower', 'v_blacksmith', 'v_mill', 'v_sawmill', 'v_stable',
  'v_marketstand_1', 'v_marketstand_2', 'v_well', 'v_cart', 'v_bench_1', 'v_bonfire_lit', 'v_gazebo', 'v_hay',
  'v_bags', 'v_crate', 'v_barrel', 'v_cauldron', 'v_fence',
  // Natur (Quaternius Ultimate Nature, CC0)
  'n_commontree_1', 'n_commontree_2', 'n_commontree_3', 'n_pinetree_1', 'n_pinetree_3', 'n_birchtree_1', 'n_willow_1',
  'n_commontree_dead_1', 'n_bush_1', 'n_bushberries_1', 'n_rock_moss_1', 'n_rock_moss_3', 'n_rock_2', 'n_flowers',
  'n_grass', 'n_plant_2', 'n_treestump_moss', 'n_woodlog_moss', 'n_lilypad',
  // Friedhof & Laternen (KayKit Halloween Bits, CC0)
  'h_gravestone', 'h_grave_a', 'h_grave_b', 'h_gravemarker_a', 'h_crypt', 'h_fence', 'h_fence_pillar', 'h_fence_gate',
  'h_lantern_standing', 'h_post_lantern', 'h_shrine_candles', 'h_tree_dead_large', 'h_pumpkin_orange_jackolantern', 'h_bench_decorated',
  // Möbel (KayKit Furniture Bits, CC0)
  'f_bed_single_a', 'f_table_small', 'f_chair_a_wood', 'f_shelf_b_large_decorated', 'f_cabinet_small_decorated',
  'f_rug_oval_a', 'f_pictureframe_medium', 'f_lamp_table', 'f_book_set',
  // KayKit Medieval Hexagon (CC0): Kirche, Türme, Berge, Kleinkram
  'building_church_red', 'building_tower_A_red', 'building_tower_B_red', 'building_tower_A_blue',
  'building_lumbermill_green', 'building_destroyed', 'tent',
  'wheelbarrow', 'bucket_water', 'resource_lumber', 'pallet', 'sack', 'crate_B_small', 'fence_wood_straight',
  'mountain_A_grass_trees', 'mountain_B_grass_trees', 'mountain_C_grass_trees',
  'flag_red', 'weaponrack', 'target',
];

export interface Assets {
  get(name: string): GLTF | undefined;
  clips: THREE.AnimationClip[];
}

let loaded: Map<string, GLTF> | null = null;
let loadedClips: THREE.AnimationClip[] = [];

export async function loadAssets(onProgress: (f: number) => void): Promise<Assets | null> {
  if (loaded) return { get: (n) => loaded!.get(n), clips: loadedClips };
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const names = [...CHARACTER_MODELS, WOLF_MODEL, ...ANIM_FILES, ...BUILDINGS];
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
  loadedClips = ANIM_FILES.flatMap((f) => map.get(f)?.animations ?? []);
  return { get: (n) => map.get(n), clips: loadedClips };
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
