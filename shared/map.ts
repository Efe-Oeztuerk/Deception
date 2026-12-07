// Map "Düsterwald" als Daten. Client baut daraus die 3D-Welt,
// Server nutzt dieselben Daten für Kollision und Validierung.
// Koordinaten in Metern, Mitte = Marktplatz (0,0). X = Osten, Z = Süden.

import { SABOTAGES, TASKS } from './tasks';

export const MAP_NAME = 'Düsterwald';
export const WORLD_HALF = 70;
export const WALK_LIMIT = 67.5;

export type BuildingKind =
  | 'house' | 'townhall' | 'belltower' | 'stall' | 'smithy' | 'mill' | 'sawmill'
  | 'ruinwall' | 'tower' | 'signal' | 'church' | 'grave' | 'barn' | 'warehouse'
  | 'hut' | 'lighthouse' | 'lumberhut';

export type ZoneId = 'market' | 'north' | 'south' | 'workshop' | 'ruins' | 'church' | 'farm' | 'harbor' | 'forest';

export interface Building {
  id: string;
  kind: BuildingKind;
  zone: ZoneId;
  x: number; z: number; // Mittelpunkt
  w: number; d: number; h: number; // Ausdehnung X, Z, Höhe
  roof: 'gable' | 'flat' | 'spire' | 'none';
  color: number;
  roofColor?: number;
  houseId?: number; // 0..15 für Spielerhäuser
  doorYaw?: number; // Richtung, in die die Tür zeigt (Radiant)
}

export interface Circle { id: string; kind: 'well' | 'tree' | 'hay'; x: number; z: number; r: number; h: number }
export interface Rect { x: number; z: number; w: number; d: number }

export interface Zone { id: ZoneId; name: string; x: number; z: number; color: number }

export const ZONES: Zone[] = [
  { id: 'market', name: 'Marktplatz', x: 0, z: 0, color: 0xc9b48a },
  { id: 'north', name: 'Wohnviertel Nord', x: 0, z: -30, color: 0xb59a74 },
  { id: 'south', name: 'Wohnviertel Süd', x: 0, z: 30, color: 0xb59a74 },
  { id: 'workshop', name: 'Werkstatt & Mühle', x: -56, z: -52, color: 0x9a5b3c },
  { id: 'ruins', name: 'Ruinen', x: 54, z: -54, color: 0x8a8d91 },
  { id: 'church', name: 'Kirche & Friedhof', x: -58, z: 6, color: 0x9e9a92 },
  { id: 'farm', name: 'Bauernhof', x: 58, z: 0, color: 0xa8b860 },
  { id: 'harbor', name: 'Hafen', x: -44, z: 56, color: 0x5f8fb0 },
  { id: 'forest', name: 'Waldrand', x: 56, z: 44, color: 0x3f6b3a },
];

const STONE = 0xb8b0a2, WOOD = 0x8b5e3c, PLASTER = 0xe8dcc4, DARK = 0x5a4a3e, RED = 0x9e3b2c;
const ROOF_RED = 0x8c3b2a, ROOF_DARK = 0x4a3b33, ROOF_SLATE = 0x4f5866;

const buildings: Building[] = [];
const add = (b: Building) => buildings.push(b);

// --- Marktplatz ---
add({ id: 'townhall', kind: 'townhall', zone: 'market', x: -10, z: -10, w: 9, d: 7, h: 7, roof: 'gable', color: STONE, roofColor: ROOF_SLATE });
add({ id: 'belltower', kind: 'belltower', zone: 'market', x: 10, z: -10, w: 2.5, d: 2.5, h: 8, roof: 'flat', color: WOOD });
add({ id: 'stall-1', kind: 'stall', zone: 'market', x: 9, z: 9, w: 3, d: 2, h: 2.6, roof: 'flat', color: WOOD, roofColor: 0xc0392b });
add({ id: 'stall-2', kind: 'stall', zone: 'market', x: -9, z: 9, w: 3, d: 2, h: 2.6, roof: 'flat', color: WOOD, roofColor: 0x2e86c1 });

// --- Wohnviertel: 16 Spielerhäuser (je 8 Nord/Süd) ---
const houseSpots: [number, number][] = [
  [-9, -20], [9, -20], [-9, -28], [9, -28], [-9, -36], [9, -36], [-24, -28], [24, -28],
];
let houseId = 0;
for (const side of [-1, 1] as const) {
  for (const [hx, hz] of houseSpots) {
    const z = hz * -side; // Nord (side=-1): negative z; Süd (side=1): positive z
    const id = houseId++;
    add({
      id: `house-${id}`, kind: 'house', zone: side === -1 ? 'north' : 'south',
      x: hx, z, w: 6, d: 5, h: 3.6, roof: 'gable',
      color: [PLASTER, 0xd9c7a8, 0xcfbfa0, 0xe2d2b6][id % 4],
      roofColor: [ROOF_RED, ROOF_DARK, 0x7a4a2e, ROOF_SLATE][id % 4],
      houseId: id,
      doorYaw: hx < 0 ? -Math.PI / 2 : Math.PI / 2, // Tür zur Straße (Richtung x=0)
    });
  }
}

// --- Werkstatt & Mühle (Nordwest, außerhalb des Rings) ---
add({ id: 'smithy', kind: 'smithy', zone: 'workshop', x: -58, z: -58, w: 8, d: 7, h: 5, roof: 'gable', color: DARK, roofColor: ROOF_DARK });
add({ id: 'mill', kind: 'mill', zone: 'workshop', x: -58, z: -36, w: 7, d: 7, h: 9, roof: 'gable', color: STONE, roofColor: ROOF_RED });
add({ id: 'sawmill', kind: 'sawmill', zone: 'workshop', x: -36, z: -58, w: 9, d: 6, h: 5, roof: 'gable', color: WOOD, roofColor: ROOF_DARK });

// --- Ruinen (Nordost) ---
add({ id: 'ruin-1', kind: 'ruinwall', zone: 'ruins', x: 52, z: -60, w: 14, d: 1.2, h: 3, roof: 'none', color: 0x8a8d91 });
add({ id: 'ruin-2', kind: 'ruinwall', zone: 'ruins', x: 60, z: -52, w: 1.2, d: 14, h: 2.4, roof: 'none', color: 0x8a8d91 });
add({ id: 'ruin-3', kind: 'ruinwall', zone: 'ruins', x: 50, z: -52, w: 1.2, d: 6, h: 1.6, roof: 'none', color: 0x7d8085 });
add({ id: 'ruin-4', kind: 'ruinwall', zone: 'ruins', x: 55, z: -54, w: 4, d: 1.2, h: 1.2, roof: 'none', color: 0x7d8085 });
add({ id: 'watchtower', kind: 'tower', zone: 'ruins', x: 60, z: -36, w: 4, d: 4, h: 12, roof: 'flat', color: 0x8a8d91 });
add({ id: 'signaltower', kind: 'signal', zone: 'ruins', x: 36, z: -60, w: 2, d: 2, h: 7, roof: 'none', color: WOOD });

// --- Kirche & Friedhof (West) ---
add({ id: 'church', kind: 'church', zone: 'church', x: -58, z: 4, w: 10, d: 16, h: 8, roof: 'gable', color: STONE, roofColor: ROOF_SLATE });
add({ id: 'churchtower', kind: 'tower', zone: 'church', x: -58, z: -8, w: 4, d: 4, h: 16, roof: 'spire', color: STONE, roofColor: ROOF_SLATE });
for (let gx = 0; gx < 3; gx++) {
  for (let gz = 0; gz < 2; gz++) {
    add({ id: `grave-${gx}-${gz}`, kind: 'grave', zone: 'church', x: -62 + gx * 4, z: 18 + gz * 4, w: 0.8, d: 0.3, h: 1, roof: 'none', color: 0x9e9e9e });
  }
}

// --- Bauernhof (Ost) ---
add({ id: 'barn', kind: 'barn', zone: 'farm', x: 58, z: 4, w: 10, d: 12, h: 7, roof: 'gable', color: RED, roofColor: ROOF_DARK });

// --- Hafen (Südwest) ---
add({ id: 'warehouse', kind: 'warehouse', zone: 'harbor', x: -30, z: 52, w: 10, d: 6, h: 5, roof: 'gable', color: WOOD, roofColor: ROOF_DARK });
add({ id: 'hut-1', kind: 'hut', zone: 'harbor', x: -58, z: 52, w: 5, d: 4, h: 3.2, roof: 'gable', color: 0xa0825f, roofColor: ROOF_DARK });
add({ id: 'hut-2', kind: 'hut', zone: 'harbor', x: -50, z: 53, w: 4, d: 4, h: 3, roof: 'gable', color: 0x9b7b58, roofColor: ROOF_RED });
add({ id: 'lighthouse', kind: 'lighthouse', zone: 'harbor', x: -65, z: 52, w: 3, d: 3, h: 11, roof: 'spire', color: 0xf0ece4, roofColor: RED });

// --- Waldrand (Südost) ---
add({ id: 'lumberhut', kind: 'lumberhut', zone: 'forest', x: 58, z: 58, w: 5, d: 4, h: 3.2, roof: 'gable', color: WOOD, roofColor: ROOF_DARK });

export const BUILDINGS: Building[] = buildings;

// Straßen (nur Optik, begehbar)
export const PLAZA: Rect = { x: 0, z: 0, w: 30, d: 30 };
export const ROADS: Rect[] = [
  { x: 0, z: -30, w: 6, d: 30 }, { x: 0, z: 30, w: 6, d: 30 },
  { x: -30, z: 0, w: 30, d: 6 }, { x: 30, z: 0, w: 30, d: 6 },
  { x: 0, z: -45, w: 96, d: 6 }, { x: 0, z: 45, w: 96, d: 6 },
  { x: -45, z: 0, w: 6, d: 96 }, { x: 45, z: 0, w: 6, d: 96 },
];

// Wasser (nicht begehbar) mit Steg-Lücke bei x = -40
export const WATER: Rect[] = [
  { x: -56, z: 64, w: 28, d: 12 },
  { x: -29, z: 64, w: 18, d: 12 },
];
export const PIER: Rect = { x: -40, z: 63, w: 4, d: 10 };

// Deterministischer Zufall, damit Client und Server dieselben Bäume haben
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function overlapsAny(x: number, z: number, pad: number, rects: Rect[]): boolean {
  return rects.some((r) => Math.abs(x - r.x) < r.w / 2 + pad && Math.abs(z - r.z) < r.d / 2 + pad);
}

const circles: Circle[] = [
  { id: 'well', kind: 'well', x: 0, z: 0, r: 1.6, h: 1 },
  { id: 'hay-1', kind: 'hay', x: 53, z: -10, r: 1.4, h: 1.6 },
  { id: 'hay-2', kind: 'hay', x: 62, z: -12, r: 1.4, h: 1.6 },
];

{
  const rng = mulberry32(1337);
  const blocked: Rect[] = [
    ...ROADS, ...WATER, PLAZA,
    ...buildings.map((b) => ({ x: b.x, z: b.z, w: b.w, d: b.d })),
    // Aufgaben- und Reparaturstellen frei halten
    ...[...TASKS.flatMap((t) => t.steps), ...SABOTAGES.flatMap((s) => s.repair)].map((p) => ({ x: p.x, z: p.z, w: 3, d: 3 })),
  ];
  const trees: Circle[] = [];
  const areas: Rect[] = [
    { x: 58.5, z: 41, w: 17, d: 52 }, // Wald Ost
    { x: 31, z: 59, w: 34, d: 16 }, // Wald Süd
    { x: 28, z: 28, w: 22, d: 22 }, // vereinzelt im Viertel
    { x: -28, z: -28, w: 22, d: 22 },
    { x: 28, z: -28, w: 22, d: 22 },
    { x: -28, z: 28, w: 22, d: 22 },
  ];
  const targets = [55, 30, 4, 4, 4, 4];
  areas.forEach((a, i) => {
    let placed = 0, tries = 0;
    while (placed < targets[i] && tries < 2000) {
      tries++;
      const x = a.x + (rng() - 0.5) * a.w;
      const z = a.z + (rng() - 0.5) * a.d;
      if (Math.abs(x) > WALK_LIMIT - 1 || Math.abs(z) > WALK_LIMIT - 1) continue;
      if (overlapsAny(x, z, 1.5, blocked)) continue;
      if (trees.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 3.4 ** 2)) continue;
      trees.push({ id: `tree-${trees.length}`, kind: 'tree', x, z, r: 0.45, h: 5 + rng() * 3 });
      placed++;
    }
  });
  circles.push(...trees);
}

export const CIRCLES: Circle[] = circles;

// --- Kollision ---
interface Box { minX: number; maxX: number; minZ: number; maxZ: number }
const BOXES: Box[] = [
  ...buildings.map((b) => ({ minX: b.x - b.w / 2, maxX: b.x + b.w / 2, minZ: b.z - b.d / 2, maxZ: b.z + b.d / 2 })),
  ...WATER.map((r) => ({ minX: r.x - r.w / 2, maxX: r.x + r.w / 2, minZ: r.z - r.d / 2, maxZ: r.z + r.d / 2 })),
];

/** Schiebt einen Kreis (Spieler) aus Gebäuden, Bäumen und Wasser heraus. */
export function resolveCollision(x: number, z: number, r: number): { x: number; z: number } {
  for (let iter = 0; iter < 3; iter++) {
    for (const b of BOXES) {
      const cx = Math.max(b.minX, Math.min(x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - cx, dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          x = cx + (dx / d) * r;
          z = cz + (dz / d) * r;
        } else {
          // Mittelpunkt liegt in der Box: kürzester Weg hinaus
          const pushes = [x - b.minX + r, b.maxX - x + r, z - b.minZ + r, b.maxZ - z + r];
          const m = Math.min(...pushes);
          if (m === pushes[0]) x = b.minX - r;
          else if (m === pushes[1]) x = b.maxX + r;
          else if (m === pushes[2]) z = b.minZ - r;
          else z = b.maxZ + r;
        }
      }
    }
    for (const c of circles) {
      const dx = x - c.x, dz = z - c.z;
      const min = r + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min) {
        const d = Math.sqrt(d2) || 1e-4;
        x = c.x + (dx / d) * min;
        z = c.z + (dz / d) * min;
      }
    }
    x = Math.max(-WALK_LIMIT, Math.min(WALK_LIMIT, x));
    z = Math.max(-WALK_LIMIT, Math.min(WALK_LIMIT, z));
  }
  return { x, z };
}

/** Spawnpunkte im Kreis um den Brunnen. */
export function spawnPoint(index: number): { x: number; z: number; yaw: number } {
  const a = (index / 16) * Math.PI * 2;
  const x = Math.cos(a) * 7, z = Math.sin(a) * 7;
  // Blick zur Mitte: yaw so, dass Vorwärts (-Z lokal) zum Brunnen zeigt
  const yaw = Math.atan2(x, z);
  return { x, z, yaw };
}

export function zoneAt(x: number, z: number): Zone {
  let best = ZONES[0], bestD = Infinity;
  for (const zn of ZONES) {
    const d = (zn.x - x) ** 2 + (zn.z - z) ** 2;
    if (d < bestD) { bestD = d; best = zn; }
  }
  return best;
}
