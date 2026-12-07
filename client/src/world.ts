// Baut das Dorf Düsterwald aus den gemeinsamen Map-Daten.
// Mit geladenen Modellen: Quaternius-Dorf & -Natur, KayKit-Kirche, -Friedhof und -Möbel (alle CC0).
// Ohne Modelle: einfache Low-Poly-Formen als Rückfall.

import * as THREE from 'three';
import { instanceModel, modelHeight, placeModel, type Assets } from './assets';
import {
  BUILDINGS, CIRCLES, PIER, PLAZA, ROADS, WATER, WORLD_HALF, type Building, type Rect,
} from '../../shared/map';
import { SABOTAGES, TASKS } from '../../shared/tasks';

/** Dachfarben für die Häuser – so sieht nicht jedes Haus gleich aus */
const ROOF_TINTS = [0xffffff, 0xd27a5a, 0x9a8a7a, 0x7a9ab8];

/** Materialien eines platzierten Modells kopieren und einfärben (nur Materialien mit passendem Namen). */
function tintMaterials(obj: THREE.Object3D, pattern: RegExp, color: number) {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const list = Array.isArray(m.material) ? m.material : [m.material];
    const out = list.map((mt) => {
      if (!pattern.test(mt.name)) return mt;
      const c = (mt as THREE.MeshStandardMaterial).clone();
      c.color.multiply(new THREE.Color(color));
      return c;
    });
    m.material = Array.isArray(m.material) ? out : out[0];
  });
}

const mats = new Map<number, THREE.MeshLambertMaterial>();
function mat(color: number): THREE.MeshLambertMaterial {
  let m = mats.get(color);
  if (!m) { m = new THREE.MeshLambertMaterial({ color }); mats.set(color, m); }
  return m;
}

function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function flatRect(r: Rect, color: number, y: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(r.w, r.d), mat(color));
  m.rotation.x = -Math.PI / 2;
  m.position.set(r.x, y, r.z);
  m.receiveShadow = true;
  return m;
}

/** Satteldach: Prisma, First entlang der längeren Seite. */
function gableRoof(b: Building): THREE.Mesh {
  const alongX = b.w >= b.d;
  const span = (alongX ? b.d : b.w) + 0.6;
  const length = (alongX ? b.w : b.d) + 0.6;
  const rise = Math.min(3, span * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-span / 2, 0);
  shape.lineTo(span / 2, 0);
  shape.lineTo(0, rise);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
  geo.translate(0, 0, -length / 2);
  const m = new THREE.Mesh(geo, mat(b.roofColor ?? 0x6b3a2a));
  m.position.set(b.x, b.h, b.z);
  if (alongX) m.rotation.y = Math.PI / 2;
  m.castShadow = true;
  return m;
}

export interface World {
  group: THREE.Group;
  windowMat: THREE.MeshLambertMaterial;
  lampMat: THREE.MeshBasicMaterial;
}

/** Welches Modell steht für welchen Gebäudetyp? */
function modelFor(b: Building): { name: string; rot: number; fill?: number; maxH?: number } | null {
  const face = (x: number) => (x < 0 ? Math.PI / 2 : -Math.PI / 2); // Front (+Z) zur Straße drehen
  switch (b.kind) {
    case 'house': return { name: (b.houseId ?? 0) % 2 === 0 ? 'v_house_1' : 'v_house_2', rot: face(b.x), fill: 1.05 };
    case 'townhall': return { name: 'v_inn', rot: 0, fill: 1.05 };
    case 'belltower': return { name: 'v_bell_tower', rot: 0, fill: 1.5, maxH: 9 };
    case 'stall': return { name: b.id === 'stall-1' ? 'v_marketstand_1' : 'v_marketstand_2', rot: Math.PI, fill: 1.15 };
    case 'smithy': return { name: 'v_blacksmith', rot: -Math.PI / 2, fill: 1.05 };
    case 'mill': return { name: 'v_mill', rot: -Math.PI / 2, fill: 1.15 };
    case 'sawmill': return { name: 'v_sawmill', rot: Math.PI, fill: 1.05 };
    case 'lumberhut': return { name: 'building_lumbermill_green', rot: Math.PI, fill: 1.2 };
    case 'church': return { name: 'building_church_red', rot: Math.PI / 2, fill: 1.1 };
    case 'tower': return { name: b.id === 'churchtower' ? 'building_tower_A_red' : 'building_tower_B_red', rot: 0, fill: 1.3 };
    case 'lighthouse': return { name: 'building_tower_A_blue', rot: 0, fill: 1.3 };
    case 'barn': return { name: 'v_stable', rot: -Math.PI / 2, fill: 1.05 };
    case 'warehouse': return { name: 'v_stable', rot: Math.PI, fill: 1.0 };
    case 'hut': return { name: 'v_house_1', rot: Math.PI, fill: 1.0 };
    case 'grave': {
      const n = Number(b.id.replace(/\D/g, '')) || 0;
      return { name: ['h_gravestone', 'h_grave_a', 'h_gravemarker_a', 'h_grave_b'][n % 4], rot: Math.PI, fill: 1.8, maxH: 1.3 };
    }
    default: return null;
  }
}

export function buildWorld(scene: THREE.Scene, assets: Assets | null = null): World {
  const group = new THREE.Group();
  scene.add(group);

  // Boden
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_HALF * 2 + 60, WORLD_HALF * 2 + 60), mat(0x6c8a45));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  group.add(flatRect(PLAZA, 0xb8a888, 0.02));
  for (const r of ROADS) group.add(flatRect(r, 0xa08865, 0.015));

  // Wasser + Steg
  const waterMat = new THREE.MeshLambertMaterial({ color: 0x3e6f8e, transparent: true, opacity: 0.92 });
  for (const w of WATER) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w.w, w.d), waterMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(w.x, 0.03, w.z);
    group.add(m);
  }
  // Wasser bis zum Kartenrand verlängern (rein optisch)
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(80, 40), waterMat);
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(-45, 0.025, 89);
  group.add(sea);
  group.add(box(PIER.w, 0.25, PIER.d, 0x7a5a3a, PIER.x, 0.12, PIER.z));

  const windowMat = new THREE.MeshLambertMaterial({ color: 0x3a3a3a, emissive: 0x000000 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });

  for (const b of BUILDINGS) {
    const m = assets ? modelFor(b) : null;
    const gltf = m ? assets!.get(m.name) : undefined;
    if (m && gltf) {
      const obj = placeModel(gltf.scene, b.x, b.z, b.w, b.d, m.rot, m.fill ?? 1, m.maxH);
      if (b.kind === 'house') tintMaterials(obj, /Roof/i, ROOF_TINTS[Math.floor((b.houseId ?? 0) / 2) % ROOF_TINTS.length]);
      group.add(obj);
      if (b.kind === 'house') group.add(housePlate(b));
      if (b.kind === 'lighthouse') {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.7, 12, 8), lampMat);
        const top = new THREE.Box3().setFromObject(obj).max.y;
        lamp.position.set(b.x, top + 0.6, b.z);
        group.add(lamp);
      }
    } else group.add(buildBuilding(b, windowMat, lampMat));
  }
  if (assets) { group.add(buildDecorations(assets)); group.add(buildLanterns(assets, lampMat)); }

  // Brunnen, Heu, Bäume
  for (const c of CIRCLES) {
    const wellModel = assets?.get('v_well');
    const hayModel = assets?.get('v_hay');
    if (c.kind === 'well' && wellModel) group.add(placeModel(wellModel.scene, c.x, c.z, c.r * 2.1, c.r * 2.1, 0, 1, 3.4));
    else if (c.kind === 'well') group.add(buildWell(c.x, c.z, c.r));
    if (c.kind === 'hay' && hayModel) group.add(placeModel(hayModel.scene, c.x, c.z, c.r * 2.2, c.r * 2.2, c.x, 1, c.h + 0.4));
    else if (c.kind === 'hay') {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(c.r, c.r, c.h, 10), mat(0xd9b45a));
      m.position.set(c.x, c.h / 2, c.z);
      m.castShadow = true;
      group.add(m);
    }
  }
  const trees = CIRCLES.filter((c) => c.kind === 'tree').map((c) => ({ x: c.x, z: c.z, h: c.h }));
  if (assets?.get('n_commontree_1') && assets.get('n_pinetree_1')) {
    group.add(buildModelTrees(assets, trees));
    group.add(buildModelBorder(assets));
    group.add(buildGroundCover(assets));
  } else {
    group.add(buildTrees(trees));
    group.add(buildBorderForest());
  }

  return { group, windowMat, lampMat };
}

function buildBuilding(b: Building, windowMat: THREE.Material, lampMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const body = box(b.w, b.h, b.d, b.color, b.x, b.h / 2, b.z);
  g.add(body);

  if (b.roof === 'gable') g.add(gableRoof(b));
  if (b.roof === 'flat') g.add(box(b.w + 0.4, 0.3, b.d + 0.4, b.roofColor ?? 0x5a4636, b.x, b.h + 0.15, b.z));
  if (b.roof === 'spire') {
    const r = Math.max(b.w, b.d) * 0.75;
    const spire = new THREE.Mesh(new THREE.ConeGeometry(r, r * 2.4, 4), mat(b.roofColor ?? 0x4f5866));
    spire.position.set(b.x, b.h + r * 1.2, b.z);
    spire.rotation.y = Math.PI / 4;
    spire.castShadow = true;
    g.add(spire);
  }

  // Tür + Fenster für Wohnhäuser
  if (b.kind === 'house' && b.doorYaw !== undefined) {
    const sx = b.x < 0 ? 1 : -1; // Tür zeigt Richtung Straße (x = 0)
    const faceX = b.x + (sx * b.w) / 2;
    g.add(box(0.12, 2.1, 1.1, 0x4a3020, faceX + sx * 0.04, 1.05, b.z));
    for (const dz of [-1.5, 1.5]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.8, 0.8), windowMat);
      win.position.set(faceX + sx * 0.04, 2.1, b.z + dz);
      g.add(win);
    }
    // Hausnummer-Schild
    g.add(numberPlate((b.houseId ?? 0) + 1, faceX + sx * 0.08, 2.75, b.z, sx));
  }

  if (b.kind === 'belltower') {
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.7, 1, 12, 1, true), mat(0xb08d3c));
    bell.position.set(b.x, b.h + 1.1, b.z);
    g.add(bell);
    g.add(box(b.w + 0.4, 0.25, b.d + 0.4, 0x5a4636, b.x, b.h + 2, b.z));
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      g.add(box(0.2, 1.9, 0.2, 0x5a4636, b.x + ox * b.w * 0.45, b.h + 1, b.z + oz * b.d * 0.45));
    }
  }
  if (b.kind === 'mill') {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 0.6, 16), mat(0x5c4030));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(b.x - b.w / 2 - 0.4, 3, b.z);
    wheel.castShadow = true;
    wheel.name = 'millwheel';
    g.add(wheel);
  }
  if (b.kind === 'smithy') g.add(box(1, 3, 1, 0x3a3330, b.x + 2, b.h + 1.5, b.z - 1.5));
  if (b.kind === 'lighthouse') {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 1.6), lampMat);
    lamp.position.set(b.x, b.h + 0.6, b.z);
    g.add(lamp);
  }
  if (b.kind === 'tower' && b.roof === 'flat') {
    // Zinnen auf dem Wachturm
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      g.add(box(0.7, 0.8, 0.7, b.color, b.x + ox * (b.w / 2 - 0.35), b.h + 0.6, b.z + oz * (b.d / 2 - 0.35)));
    }
  }
  if (b.kind === 'church') {
    // Fenster an den Längsseiten
    for (const side of [-1, 1]) {
      for (const dz of [-4, 0, 4]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2, 1), windowMat);
        win.position.set(b.x + side * (b.w / 2 + 0.03), 4, b.z + dz);
        g.add(win);
      }
    }
  }
  if (b.kind === 'stall') {
    // Markise statt geschlossener Bude
    body.scale.y = 0.4;
    body.position.y = 0.5;
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      g.add(box(0.12, b.h, 0.12, 0x5a4636, b.x + ox * (b.w / 2 - 0.1), b.h / 2, b.z + oz * (b.d / 2 - 0.1)));
    }
  }
  return g;
}

function numberPlate(n: number, x: number, y: number, z: number, sx: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2b2118'; ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = '#c9a25a'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, 60, 60);
  ctx.fillStyle = '#f0d9a8'; ctx.font = 'bold 38px Georgia, serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(n), 32, 35);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), new THREE.MeshBasicMaterial({ map: tex }));
  m.position.set(x, y, z);
  m.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
  return m;
}

function buildWell(x: number, z: number, r: number): THREE.Group {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 16, 1, true), mat(0x9c958a));
  ring.position.set(x, 0.5, z);
  ring.castShadow = true;
  const water = new THREE.Mesh(new THREE.CircleGeometry(r * 0.9, 16), mat(0x2e5168));
  water.rotation.x = -Math.PI / 2;
  water.position.set(x, 0.6, z);
  g.add(ring, water);
  for (const s of [-1, 1]) g.add(box(0.2, 2.6, 0.2, 0x5a4636, x + s * r * 0.9, 1.3, z));
  const roof = new THREE.Mesh(new THREE.ConeGeometry(r * 1.4, 1.2, 4), mat(0x7a3b2a));
  roof.position.set(x, 3.1, z);
  roof.rotation.y = Math.PI / 4;
  roof.castShadow = true;
  g.add(roof);
  return g;
}

function buildTrees(list: { x: number; z: number; h: number }[]): THREE.Group {
  const g = new THREE.Group();
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 1, 6);
  const crownGeo = new THREE.ConeGeometry(1.8, 1, 7);
  const trunks = new THREE.InstancedMesh(trunkGeo, mat(0x5b4030), list.length);
  const crowns = new THREE.InstancedMesh(crownGeo, mat(0x2f5a2c), list.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  list.forEach((t, i) => {
    const trunkH = t.h * 0.35;
    dummy.position.set(t.x, trunkH / 2, t.z);
    dummy.scale.set(1, trunkH, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    const crownH = t.h * 0.8;
    dummy.position.set(t.x, trunkH + crownH / 2 - 0.3, t.z);
    dummy.scale.set(1 + (t.h % 1) * 0.3, crownH, 1 + (t.h % 1) * 0.3);
    dummy.rotation.y = t.h * 7;
    dummy.updateMatrix();
    crowns.setMatrixAt(i, dummy.matrix);
    crowns.setColorAt(i, color.setHSL(0.3 + (t.h % 1) * 0.04, 0.38, 0.22 + (t.h % 1) * 0.06));
  });
  trunks.castShadow = crowns.castShadow = true;
  crowns.receiveShadow = true;
  g.add(trunks, crowns);
  return g;
}

/** Dichter Waldring außerhalb der begehbaren Fläche als natürliche Grenze. */
function buildBorderForest(): THREE.Group {
  const pts: { x: number; z: number; h: number }[] = [];
  let seed = 42;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 420; i++) {
    const side = i % 4;
    const along = (rnd() - 0.5) * (WORLD_HALF * 2 + 30);
    const depth = WORLD_HALF + 1 + rnd() * 16;
    let x = 0, z = 0;
    if (side === 0) { x = along; z = -depth; }
    if (side === 1) { x = along; z = depth; }
    if (side === 2) { x = -depth; z = along; }
    if (side === 3) { x = depth; z = along; }
    if (z > 55 && x < -5) continue; // dort ist das Meer
    pts.push({ x, z, h: 6 + rnd() * 5 });
  }
  return buildTrees(pts);
}

/** Hausnummer auf einem Pfosten neben der Tür (passt zu jedem Hausmodell). */
function housePlate(b: Building): THREE.Group {
  const g = new THREE.Group();
  const sx = b.x < 0 ? 1 : -1;
  const px = b.x + sx * (b.w / 2 + 0.35), pz = b.z + 1.6;
  g.add(box(0.12, 1.6, 0.12, 0x5a4636, px, 0.8, pz));
  const plate = numberPlate((b.houseId ?? 0) + 1, px + sx * 0.08, 1.55, pz, sx);
  plate.scale.setScalar(1.3);
  g.add(plate);
  return g;
}

function buildModelTrees(assets: Assets, list: { x: number; z: number; h: number }[]): THREE.Group {
  const g = new THREE.Group();
  const kinds = ['n_commontree_1', 'n_pinetree_1', 'n_commontree_2', 'n_birchtree_1', 'n_pinetree_3', 'n_commontree_3'].filter((k) => assets.get(k));
  kinds.forEach((k, ki) => {
    const src = assets.get(k)!.scene;
    const base = 1 / modelHeight(src);
    const items = list.filter((_, i) => i % kinds.length === ki).map((t) => ({ x: t.x, z: t.z, s: t.h, r: t.h * 13 }));
    g.add(instanceModel(src, items, base));
  });
  return g;
}

/** Waldgürtel und Berge rund um das Dorf. */
function buildModelBorder(assets: Assets): THREE.Group {
  const g = new THREE.Group();
  let seed = 42;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const ring: { x: number; z: number; s: number; r: number }[][] = [[], [], [], []];
  for (let i = 0; i < 340; i++) {
    const side = i % 4;
    const along = (rnd() - 0.5) * (WORLD_HALF * 2 + 30);
    const depth = WORLD_HALF + 2 + rnd() * 14;
    let x = 0, z = 0;
    if (side === 0) { x = along; z = -depth; }
    if (side === 1) { x = along; z = depth; }
    if (side === 2) { x = -depth; z = along; }
    if (side === 3) { x = depth; z = along; }
    if (z > 55 && x < -5) continue;
    ring[i % 4].push({ x, z, s: 7 + rnd() * 5, r: rnd() * 6.28 });
  }
  const kinds = ['n_pinetree_1', 'n_pinetree_3', 'n_commontree_2', 'n_commontree_1'];
  kinds.forEach((k, i) => {
    const m = assets.get(k);
    if (m) g.add(instanceModel(m.scene, ring[i], 1 / modelHeight(m.scene)));
  });
  // Berge in der Ferne
  const mountains = ['mountain_A_grass_trees', 'mountain_B_grass_trees', 'mountain_C_grass_trees'];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + rnd() * 0.2;
    const r = 125 + rnd() * 20;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (z > 60 && x < 10 && x > -100) continue; // Meer
    const m = assets.get(mountains[i % 3]);
    if (!m) continue;
    const o = placeModel(m.scene, x, z, 46, 46, rnd() * 6.28, 1, 26);
    o.traverse((c) => { (c as THREE.Mesh).castShadow = false; });
    g.add(o);
  }
  return g;
}

/** Kleinkram: Fässer, Kisten, Zäune, Laternen, Friedhof – nur Optik, kein Hindernis. */
function buildDecorations(assets: Assets): THREE.Group {
  const g = new THREE.Group();
  const put = (name: string, x: number, z: number, size: number, rot = 0, maxH = Infinity) => {
    const m = assets.get(name);
    if (!m) return null;
    const o = placeModel(m.scene, x, z, size, size, rot, 1, maxH);
    g.add(o);
    return o;
  };
  // Markt
  put('v_barrel', 11.5, 7.6, 0.9); put('v_barrel', 12.3, 8.3, 0.9); put('v_crate', -11.6, 7.8, 1.1, 0.3); put('v_bags', -6.8, 8.2, 0.9);
  put('v_cart', 13.5, -4, 2.6, 0.6); put('v_bench_1', -4, 4.6, 1.6, 0); put('v_bench_1', 4, -4.6, 1.6, Math.PI);
  put('flag_red', -14, -6.2, 1.2);
  // Werkstatt
  put('resource_lumber', -40.5, -59, 2.2, 0.2); put('resource_lumber', -32, -54, 2, 1.2); put('wheelbarrow', -50.5, -61, 1.6, 0.8);
  put('v_barrel', -53, -55.5, 0.9); put('bucket_water', -52.8, -60.6, 0.6); put('v_cauldron', -52, -50.5, 1);
  // Hafen
  put('v_crate', -24, 49.5, 1.2); put('crate_B_small', -23, 50.6, 0.8, 0.5); put('v_barrel', -36.2, 50, 0.9); put('pallet', -26, 49, 1.4);
  put('v_barrel', -42.2, 58.7, 0.8); put('v_bags', -55, 49.5, 0.9);
  // Bauernhof
  for (let i = 0; i < 6; i++) put('v_fence', 51 + i * 2.1, 12.5, 2.2, 0);
  put('v_cart', 50.2, -2.5, 2.4, -0.6); put('sack', 51, 10.6, 0.8); put('v_cart', 49, 16.5, 2.6, 1.2);
  // Waldrand
  put('resource_lumber', 62, 60.5, 2.2, 0.6); put('target', 54, 63, 1.4, 0.4); put('v_bonfire_lit', 51.5, 55, 1.4);
  put('n_woodlog_moss', 47, 61, 2.2, 0.7); put('n_treestump_moss', 49.5, 64, 1, 0);
  // Ruinen
  put('building_destroyed', 46, -63, 6, 0.4);
  for (const [x, z, s] of [[62.5, -62, 1.8], [47.5, -48, 1.4], [57, -45.5, 1.2], [42, -56, 1.5]] as const) put('n_rock_moss_1', x, z, s, x);
  put('h_tree_dead_large', 44, -44, 3.2, 0.3);
  // Friedhof: Zaun, Gruft, Schrein, Kürbis
  for (let i = 0; i < 4; i++) put('h_fence', -64 + i * 3.4 + 1.7, 27.2, 3.4, 0, 1.4);
  put('h_fence_pillar', -64, 27.2, 0.5, 0, 1.5); put('h_fence_pillar', -50.4, 27.2, 0.5, 0, 1.5);
  put('h_crypt', -51.5, 22.5, 3.6, -Math.PI / 2, 4);
  put('h_shrine_candles', -63.5, 15, 1.1, 0, 1.4);
  put('h_pumpkin_orange_jackolantern', -51, 16, 0.6, 0.4);
  put('h_bench_decorated', -55.5, 13.8, 1.8, Math.PI, 1);
  // Steine am Wegrand
  const rocks = ['n_rock_moss_3', 'n_rock_2'];
  const spots: [number, number][] = [[-36, -40], [36, -40], [-36, 40], [36, 40], [-50, 22], [52, -24], [-22, -50], [22, 50], [64, 26], [-64, -24]];
  spots.forEach(([x, z], i) => put(rocks[i % 2], x, z, 1 + (i % 3) * 0.35, i));
  // Seerosen im Hafenbecken
  for (const w of WATER.slice(0, 1)) for (let i = 0; i < 6; i++) put('n_lilypad', w.x - w.w / 3 + (i % 3) * (w.w / 3), w.z + (i < 3 ? -1 : 1) * w.d / 4, 0.9, i);
  return g;
}

/** Laternen an den Hauptstraßen – leuchten nachts (Lampenmaterial wird vom Spiel gesteuert). */
function buildLanterns(assets: Assets, lampMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const m = assets.get('h_lantern_standing');
  if (!m) return g;
  const spots: [number, number][] = [
    [3.2, -15], [-3.2, -24], [3.2, -32], [-3.2, -40], [3.2, 15], [-3.2, 24], [3.2, 32], [-3.2, 40],
    [-15, 3.2], [-26, -3.2], [-38, 3.2], [15, -3.2], [26, 3.2], [38, -3.2], [-6, 6], [6, -6],
  ];
  const glowGeo = new THREE.SphereGeometry(0.13, 8, 6);
  for (const [x, z] of spots) {
    const o = placeModel(m.scene, x, z, 0.6, 0.6, 0, 1, 2.2);
    g.add(o);
    const top = new THREE.Box3().setFromObject(o).max.y;
    const glow = new THREE.Mesh(glowGeo, lampMat);
    glow.position.set(x, top - 0.35, z);
    g.add(glow);
  }
  return g;
}

/** Gras, Blumen und Büsche – nur dort, wo sie nicht im Weg stehen. */
function buildGroundCover(assets: Assets): THREE.Group {
  const g = new THREE.Group();
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const blocked: Rect[] = [
    ...ROADS, ...WATER, PLAZA, PIER,
    ...BUILDINGS.map((b) => ({ x: b.x, z: b.z, w: b.w + 2, d: b.d + 2 })),
    ...[...TASKS.flatMap((t) => t.steps), ...SABOTAGES.flatMap((s) => s.repair)].map((p) => ({ x: p.x, z: p.z, w: 3, d: 3 })),
  ];
  const free = (x: number, z: number, r: number) =>
    !blocked.some((b) => Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r)
    && !CIRCLES.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + r + 0.6) ** 2);
  const scatter = (name: string, count: number, size: number, r: number) => {
    const src = assets.get(name)?.scene;
    if (!src) return;
    const items: { x: number; z: number; s: number; r: number }[] = [];
    for (let tries = 0; items.length < count && tries < count * 30; tries++) {
      const x = (rnd() - 0.5) * (WORLD_HALF * 2 - 6), z = (rnd() - 0.5) * (WORLD_HALF * 2 - 6);
      if (free(x, z, r)) items.push({ x, z, s: size * (0.75 + rnd() * 0.5), r: rnd() * 6.28 });
    }
    const inst = instanceModel(src, items, 1 / modelHeight(src));
    inst.traverse((o) => { o.castShadow = false; });
    g.add(inst);
  };
  scatter('n_grass', 260, 0.45, 0.2);
  scatter('n_flowers', 70, 0.5, 0.3);
  scatter('n_plant_2', 50, 0.5, 0.3);
  scatter('n_bush_1', 40, 1.1, 1);
  scatter('n_bushberries_1', 22, 1.1, 1);
  return g;
}

// ---------- Hausinneres ----------
export const INTERIOR = { x: 400, z: 400, w: 6, d: 5, h: 3 };

/** Ein gemütliches Zimmer abseits der Karte – hier verbringt man die Nacht. */
export function buildInterior(scene: THREE.Scene, assets: Assets | null): { light: THREE.PointLight; door: THREE.Mesh } {
  const g = new THREE.Group();
  const { x, z, w, d, h } = INTERIOR;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(0x7a5536));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(x, 0.01, z);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(0x5a3e28));
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(x, h, z);
  g.add(floor, ceil);
  const wallMat = new THREE.MeshLambertMaterial({ color: 0xe6d6b8, side: THREE.BackSide });
  const room = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
  room.position.set(x, h / 2, z);
  g.add(room);
  // Balken
  for (const bx of [-2, 0, 2]) g.add(box(0.18, 0.18, d, 0x4a3020, x + bx, h - 0.1, z));
  const put = (name: string, px: number, pz: number, s: number, rot = 0, maxH = Infinity) => {
    const m = assets?.get(name);
    if (!m) return false;
    g.add(placeModel(m.scene, px, pz, s, s, rot, 1, maxH));
    return true;
  };
  // Bett, Tisch, Stuhl – echte Möbel (KayKit Furniture), sonst einfache Kästen
  if (!put('f_bed_single_a', x - w / 2 + 0.75, z - d / 2 + 1.15, 2.1, 0, 1)) {
    g.add(box(1.1, 0.45, 2.1, 0x6b4226, x - w / 2 + 0.7, 0.225, z - d / 2 + 1.2));
    g.add(box(1.0, 0.12, 1.9, 0xd9d2c2, x - w / 2 + 0.7, 0.5, z - d / 2 + 1.25));
    g.add(box(1.0, 0.14, 0.9, 0x8c3b2a, x - w / 2 + 0.7, 0.58, z - d / 2 + 1.7));
  }
  const hasTable = put('f_table_small', x + 1.3, z - 1.2, 1.2, 0, 0.8);
  if (!hasTable) {
    g.add(box(1.2, 0.08, 0.8, 0x7a5232, x + 1.3, 0.78, z - 1.2));
    for (const [ox, oz] of [[-0.5, -0.3], [0.5, -0.3], [-0.5, 0.3], [0.5, 0.3]]) g.add(box(0.08, 0.76, 0.08, 0x5a3e28, x + 1.3 + ox, 0.38, z - 1.2 + oz));
  }
  if (!put('f_chair_a_wood', x + 1.3, z - 0.45, 0.6, Math.PI, 1.1)) g.add(box(0.45, 0.45, 0.45, 0x6b4a2e, x + 1.3, 0.225, z - 0.4));
  put('f_rug_oval_a', x + 0.2, z + 0.4, 2.2, 0, 0.05);
  put('f_shelf_b_large_decorated', x - 0.6, z - d / 2 + 0.3, 1.6, 0, 2);
  put('f_cabinet_small_decorated', x - w / 2 + 0.35, z + 1.0, 0.9, Math.PI / 2, 1);
  put('f_pictureframe_medium', x - w / 2 + 0.05, z + 0.3, 0.6, Math.PI / 2, 0.7);
  put('f_book_set', x + 1.05, z - 1.35, 0.3, 0.4, 0.3);
  const tableTop = hasTable ? 0.8 : 0.82;
  const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.18, 8), mat(0xf5efe0));
  candle.position.set(x + 1.5, tableTop + 0.09, z - 1.2);
  const flame = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffc860 }));
  flame.position.set(x + 1.5, tableTop + 0.21, z - 1.2);
  g.add(candle, flame);
  const light = new THREE.PointLight(0xffb060, 6, 9, 1.6);
  light.position.set(x + 1.5, 1.3, z - 1.2);
  g.add(light);
  // Fenster (zeigt Himmelsfarbe)
  const win = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.8), new THREE.MeshBasicMaterial({ color: 0x9cc7e8 }));
  win.name = 'interior-window';
  win.position.set(x + w / 2 - 0.02, 1.7, z + 0.6);
  win.rotation.y = -Math.PI / 2;
  g.add(win);
  g.add(box(0.06, 0.06, 1.0, 0x4a3020, x + w / 2 - 0.03, 1.7, z + 0.6));
  g.add(box(0.06, 0.8, 0.06, 0x4a3020, x + w / 2 - 0.03, 1.7, z + 0.6));
  // Tür
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.1, 0.12), mat(0x4a3020));
  door.position.set(x, 1.05, z + d / 2 - 0.07);
  g.add(door);
  g.add(box(0.1, 0.1, 0.1, 0xb08d3c, x + 0.4, 1.05, z + d / 2 - 0.16));
  // Kleinkram
  put('v_barrel', x + w / 2 - 0.5, z + d / 2 - 0.6, 0.7);
  put('crate_B_small', x - w / 2 + 0.5, z + d / 2 - 0.6, 0.6);
  put('bucket_water', x + w / 2 - 0.5, z - d / 2 + 0.5, 0.4);
  g.traverse((o) => { o.castShadow = false; });
  scene.add(g);
  return { light, door };
}
