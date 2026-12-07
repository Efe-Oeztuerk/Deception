// Bereitet die CC0-Modelle (KayKit, Quaternius) für das Spiel auf: Animationen trennen, komprimieren (meshopt).
// Braucht die Quell-Pakete lokal und @gltf-transform + meshoptimizer; nur für Entwickler, nicht für den Build.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, resample, meshopt, quantize, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { statSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const OUT = '/home/claude/deception/client/public/models';
mkdirSync(OUT, { recursive: true });
const K = '/tmp/dl/kc/assets/kaykit';
const Q = '/tmp/dl/quaternius-showcase/public/glb';
const H = '/tmp/dl/KayKit-Halloween-Bits-1.0/addons/kaykit_halloween_bits/Assets/gltf';
const F = '/tmp/dl/KayKit-Furniture-Bits-1.0/addons/kaykit_furniture_bits/Assets/gltf';
let total = 0;
const log = (n, f) => { const s = statSync(f).size; total += s; console.log(n.padEnd(28), (s / 1024).toFixed(0), 'KB'); };
function dropOrphans(doc) { for (const acc of doc.getRoot().listAccessors()) if (acc.listParents().every((p) => p.propertyType === 'Root')) acc.dispose(); }
async function write(doc, name, opt = {}) {
  dropOrphans(doc);
  const steps = [prune(), dedup()];
  if (opt.weld) steps.push(weld());
  steps.push(quantize(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  if (opt.resample) steps.unshift(resample({ tolerance: 1e-3 }));
  await doc.transform(...steps);
  const f = join(OUT, `${name}.glb`);
  await io.write(f, doc);
  log(name, f);
}
function stripAnims(doc, keep = []) {
  for (const a of doc.getRoot().listAnimations()) if (!keep.includes(a.getName())) {
    for (const s of a.listSamplers()) s.dispose();
    for (const c of a.listChannels()) c.dispose();
    a.dispose();
  }
}

// --- Figuren (ohne Animationen, die kommen aus einer gemeinsamen Datei) ---
const CHARS = {
  knight: `${K}/adventurers-2.0/Characters/gltf/Knight.glb`,
  barbarian: `${K}/adventurers-2.0/Characters/gltf/Barbarian.glb`,
  mage: `${K}/adventurers-2.0/Characters/gltf/Mage.glb`,
  rogue: `${K}/adventurers-2.0/Characters/gltf/Rogue.glb`,
  hooded: `${K}/adventurers-2.0/Characters/gltf/Rogue_Hooded.glb`,
  druid: `${K}/adventurers-2.0/Characters/gltf/Druid.glb`,
  engineer: `${K}/adventurers-2.0/Characters/gltf/Engineer.glb`,
  ranger: `${K}/adventurers-2.0/Characters/gltf/Ranger.glb`,
  paladin: `${K}/mystery-monthly-series-4/10 - April 2024 - Paladin/characters/gltf/Paladin.glb`,
  werewolf: `${K}/mystery-monthly-series-4/4 - October 2023 - Werewolf/characters/gltf/Werewolf_Wolf.glb`,
};
for (const [n, p] of Object.entries(CHARS)) {
  const doc = await io.read(p);
  stripAnims(doc);
  await write(doc, `chr_${n}`);
}

// --- Animationen: nur Skelett + Clips ---
const ANIMS = {
  General: ['Idle_A', 'Death_A', 'Death_A_Pose', 'Interact', 'Use_Item', 'Hit_A'],
  MovementBasic: ['Walking_A', 'Running_A'],
  MovementAdvanced: ['Sneaking'],
  Simulation: ['Sit_Floor_Idle', 'Lie_Idle', 'Waving', 'Cheering'],
  Tools: ['Working_A'],
  CombatMelee: ['Melee_Unarmed_Attack_Punch_A'],
};
for (const [file, keep] of Object.entries(ANIMS)) {
  const doc = await io.read(`${K}/character-animations-1.1/Animations/gltf/Rig_Medium/Rig_Medium_${file}.glb`);
  stripAnims(doc, keep);
  for (const n of doc.getRoot().listNodes()) if (n.getMesh()) { n.setMesh(null); n.setSkin(null); }
  for (const m of doc.getRoot().listMeshes()) m.dispose();
  for (const s of doc.getRoot().listSkins()) s.dispose();
  for (const m of doc.getRoot().listMaterials()) m.dispose();
  await write(doc, `anim_${file.toLowerCase()}`, { resample: true });
}

// --- Dorf (Quaternius Medieval Village) ---
for (const n of ['House_1', 'House_2', 'House_3', 'House_4', 'Inn', 'Bell_Tower', 'Blacksmith', 'Mill', 'Sawmill', 'Stable', 'MarketStand_1', 'MarketStand_2', 'Well', 'Cart', 'Bench_1', 'Bonfire_Lit', 'Gazebo', 'Hay', 'Bags', 'Crate', 'Barrel', 'Cauldron', 'Fence']) {
  const doc = await io.read(`${Q}/medieval_village_pack/${n}.glb`);
  stripAnims(doc);
  await write(doc, `v_${n.toLowerCase()}`, { weld: true });
}
// --- Natur (Quaternius Ultimate Nature) ---
for (const n of ['CommonTree_1', 'CommonTree_2', 'CommonTree_3', 'PineTree_1', 'PineTree_3', 'BirchTree_1', 'Willow_1', 'CommonTree_Dead_1', 'Bush_1', 'BushBerries_1', 'Rock_Moss_1', 'Rock_Moss_3', 'Rock_2', 'Flowers', 'Grass', 'Plant_2', 'TreeStump_Moss', 'WoodLog_Moss', 'Lilypad']) {
  const doc = await io.read(`${Q}/nature_pack/${n}.glb`);
  await write(doc, `n_${n.toLowerCase()}`, { weld: true });
}
// --- Friedhof & Laternen (KayKit Halloween) ---
for (const n of ['gravestone', 'grave_A', 'grave_B', 'gravemarker_A', 'crypt', 'fence', 'fence_pillar', 'fence_gate', 'lantern_standing', 'post_lantern', 'shrine_candles', 'tree_dead_large', 'pumpkin_orange_jackolantern', 'bench_decorated']) {
  const doc = await io.read(`${H}/${n}.gltf`);
  await write(doc, `h_${n.toLowerCase()}`);
}
// --- Möbel fürs Haus (KayKit Furniture) ---
for (const n of ['bed_single_A', 'table_small', 'chair_A_wood', 'shelf_B_large_decorated', 'cabinet_small_decorated', 'rug_oval_A', 'pictureframe_medium', 'lamp_table', 'book_set']) {
  const doc = await io.read(`${F}/${n}.gltf`);
  await write(doc, `f_${n.toLowerCase()}`);
}
console.log('Gesamt', (total / 1024 / 1024).toFixed(2), 'MB');
