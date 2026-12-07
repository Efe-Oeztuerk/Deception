// Baut das Dorf Düsterwald aus den gemeinsamen Map-Daten.
// Bewusst einfache Low-Poly-Formen (Graybox); echte 3D-Modelle ersetzen sie später.

import * as THREE from 'three';
import { instanceModel, modelHeight, placeModel, type Assets } from './assets';
import {
  BUILDINGS, CIRCLES, PIER, PLAZA, ROADS, WATER, WORLD_HALF, type Building, type Rect,
} from '../../shared/map';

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
    case 'house': {
      const id = b.houseId ?? 0;
      const variant = id % 2 === 0 ? 'A' : 'B';
      const color = ['red', 'blue', 'green', 'yellow'][Math.floor(id / 2) % 4];
      return { name: `building_home_${variant}_${color}`, rot: face(b.x), fill: 1.15 };
    }
    case 'townhall': return { name: 'building_tavern_blue', rot: 0, fill: 1.1 };
    case 'stall': return { name: b.id === 'stall-1' ? 'building_market_red' : 'building_market_blue', rot: Math.PI, fill: 1.4 };
    case 'smithy': return { name: 'building_blacksmith_red', rot: -Math.PI / 2, fill: 1.15 };
    case 'mill': return { name: 'building_windmill_red', rot: -Math.PI / 2, fill: 1.2 };
    case 'sawmill': return { name: 'building_lumbermill_red', rot: Math.PI, fill: 1.1 };
    case 'lumberhut': return { name: 'building_lumbermill_green', rot: Math.PI, fill: 1.2 };
    case 'church': return { name: 'building_church_red', rot: Math.PI / 2, fill: 1.1 };
    case 'tower': return { name: b.id === 'churchtower' ? 'building_tower_A_red' : 'building_tower_B_red', rot: 0, fill: 1.3 };
    case 'lighthouse': return { name: 'building_tower_A_blue', rot: 0, fill: 1.3 };
    case 'barn': return { name: 'building_barracks_yellow', rot: -Math.PI / 2, fill: 1.1 };
    case 'hut': return { name: 'tent', rot: Math.PI, fill: 1.2 };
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
  if (assets) group.add(buildDecorations(assets));

  // Brunnen, Heu, Bäume
  for (const c of CIRCLES) {
    const wellModel = assets?.get('building_well_blue');
    if (c.kind === 'well' && wellModel) group.add(placeModel(wellModel.scene, c.x, c.z, c.r * 2.1, c.r * 2.1, 0, 1, 3.4));
    else if (c.kind === 'well') group.add(buildWell(c.x, c.z, c.r));
    if (c.kind === 'hay') {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(c.r, c.r, c.h, 10), mat(0xd9b45a));
      m.position.set(c.x, c.h / 2, c.z);
      m.castShadow = true;
      group.add(m);
    }
  }
  const trees = CIRCLES.filter((c) => c.kind === 'tree').map((c) => ({ x: c.x, z: c.z, h: c.h }));
  if (assets?.get('tree_single_A') && assets.get('tree_single_B')) {
    group.add(buildModelTrees(assets, trees));
    group.add(buildModelBorder(assets));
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
  const kinds = ['tree_single_A', 'tree_single_B'];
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
  const ring: { x: number; z: number; s: number; r: number }[][] = [[], [], []];
  for (let i = 0; i < 260; i++) {
    const side = i % 4;
    const along = (rnd() - 0.5) * (WORLD_HALF * 2 + 30);
    const depth = WORLD_HALF + 2 + rnd() * 14;
    let x = 0, z = 0;
    if (side === 0) { x = along; z = -depth; }
    if (side === 1) { x = along; z = depth; }
    if (side === 2) { x = -depth; z = along; }
    if (side === 3) { x = depth; z = along; }
    if (z > 55 && x < -5) continue;
    ring[i % 3].push({ x, z, s: 7 + rnd() * 5, r: rnd() * 6.28 });
  }
  const kinds = ['trees_A_large', 'trees_B_large', 'trees_A_medium'];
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

/** Kleinkram: Fässer, Kisten, Zäune, Holz, Steine – nur Optik, kein Hindernis. */
function buildDecorations(assets: Assets): THREE.Group {
  const g = new THREE.Group();
  const put = (name: string, x: number, z: number, size: number, rot = 0) => {
    const m = assets.get(name);
    if (m) g.add(placeModel(m.scene, x, z, size, size, rot, 1));
  };
  // Markt
  put('barrel', 11.5, 7.6, 0.9); put('barrel', 12.3, 8.3, 0.9); put('crate_A_big', -11.6, 7.8, 1.1, 0.3); put('sack', -6.8, 8.2, 0.8);
  put('flag_red', -14, -6.2, 1.2);
  // Werkstatt
  put('resource_lumber', -40.5, -59, 2.2, 0.2); put('resource_lumber', -32, -54, 2, 1.2); put('wheelbarrow', -50.5, -61, 1.6, 0.8);
  put('barrel', -53, -55.5, 0.9); put('bucket_water', -52.8, -60.6, 0.6);
  // Hafen
  put('crate_A_big', -24, 49.5, 1.2); put('crate_B_small', -23, 50.6, 0.8, 0.5); put('barrel', -36.2, 50, 0.9); put('pallet', -26, 49, 1.4);
  put('barrel', -42.2, 58.7, 0.8); put('sack', -55, 49.5, 0.8);
  // Bauernhof
  for (let i = 0; i < 6; i++) put('fence_wood_straight', 51 + i * 2.1, 12.5, 2.2, 0);
  put('wheelbarrow', 50.2, -2.5, 1.6, -0.6); put('sack', 51, 10.6, 0.8);
  // Waldrand
  put('resource_lumber', 62, 60.5, 2.2, 0.6); put('target', 54, 63, 1.4, 0.4);
  // Ruinen
  put('building_destroyed', 46, -63, 6, 0.4);
  for (const [x, z, s] of [[62.5, -62, 1.6], [47.5, -48, 1.2], [57, -45.5, 1], [42, -56, 1.3]] as const) put('rock_single_A', x, z, s, x);
  // Steine verstreut am Wegrand
  const rocks = ['rock_single_C', 'rock_single_E'];
  const spots: [number, number][] = [[-36, -40], [36, -40], [-36, 40], [36, 40], [-50, 22], [52, -24], [-22, -50], [22, 50], [64, 26], [-64, -24]];
  spots.forEach(([x, z], i) => put(rocks[i % 2], x, z, 0.9 + (i % 3) * 0.3, i));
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
  // Bett
  g.add(box(1.1, 0.45, 2.1, 0x6b4226, x - w / 2 + 0.7, 0.225, z - d / 2 + 1.2));
  g.add(box(1.0, 0.12, 1.9, 0xd9d2c2, x - w / 2 + 0.7, 0.5, z - d / 2 + 1.25));
  g.add(box(1.0, 0.14, 0.9, 0x8c3b2a, x - w / 2 + 0.7, 0.58, z - d / 2 + 1.7));
  g.add(box(0.7, 0.16, 0.4, 0xf2ecdf, x - w / 2 + 0.7, 0.62, z - d / 2 + 0.45));
  // Tisch mit Kerze
  g.add(box(1.2, 0.08, 0.8, 0x7a5232, x + 1.3, 0.78, z - 1.2));
  for (const [ox, oz] of [[-0.5, -0.3], [0.5, -0.3], [-0.5, 0.3], [0.5, 0.3]]) g.add(box(0.08, 0.76, 0.08, 0x5a3e28, x + 1.3 + ox, 0.38, z - 1.2 + oz));
  g.add(box(0.45, 0.45, 0.45, 0x6b4a2e, x + 1.3, 0.225, z - 0.4));
  const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.18, 8), mat(0xf5efe0));
  candle.position.set(x + 1.3, 0.91, z - 1.2);
  const flame = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffc860 }));
  flame.position.set(x + 1.3, 1.03, z - 1.2);
  g.add(candle, flame);
  const light = new THREE.PointLight(0xffb060, 6, 9, 1.6);
  light.position.set(x + 1.3, 1.3, z - 1.2);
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
  // Kleinkram aus dem Modellpaket
  const put = (name: string, px: number, pz: number, s: number) => {
    const m = assets?.get(name);
    if (m) g.add(placeModel(m.scene, px, pz, s, s, 0, 1));
  };
  put('barrel', x + w / 2 - 0.5, z + d / 2 - 0.6, 0.7);
  put('crate_B_small', x - w / 2 + 0.5, z + d / 2 - 0.6, 0.6);
  put('bucket_water', x + w / 2 - 0.5, z - d / 2 + 0.5, 0.4);
  put('sack', x - 0.8, z - d / 2 + 0.4, 0.5);
  g.traverse((o) => { o.castShadow = false; });
  scene.add(g);
  return { light, door };
}
