// Baut das Dorf Düsterwald aus den gemeinsamen Map-Daten.
// Bewusst einfache Low-Poly-Formen (Graybox); echte 3D-Modelle ersetzen sie später.

import * as THREE from 'three';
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

export function buildWorld(scene: THREE.Scene): World {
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

  for (const b of BUILDINGS) group.add(buildBuilding(b, windowMat, lampMat));

  // Brunnen, Heu, Bäume
  for (const c of CIRCLES) {
    if (c.kind === 'well') group.add(buildWell(c.x, c.z, c.r));
    if (c.kind === 'hay') {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(c.r, c.r, c.h, 10), mat(0xd9b45a));
      m.position.set(c.x, c.h / 2, c.z);
      m.castShadow = true;
      group.add(m);
    }
  }
  group.add(buildTrees(CIRCLES.filter((c) => c.kind === 'tree').map((c) => ({ x: c.x, z: c.z, h: c.h }))));
  group.add(buildBorderForest());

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
