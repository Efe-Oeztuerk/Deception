// Einfaches Wegenetz entlang der Straßen – für Bots.

import { DOORS } from './game';

export interface NavNode { id: number; x: number; z: number; links: number[] }

const nodes: NavNode[] = [];
const index = new Map<string, number>();

function node(x: number, z: number): number {
  const key = `${x},${z}`;
  const existing = index.get(key);
  if (existing !== undefined) return existing;
  const id = nodes.length;
  nodes.push({ id, x, z, links: [] });
  index.set(key, id);
  return id;
}
function link(a: number, b: number) {
  if (!nodes[a].links.includes(b)) nodes[a].links.push(b);
  if (!nodes[b].links.includes(a)) nodes[b].links.push(a);
}
function chain(points: [number, number][]) {
  for (let i = 0; i < points.length - 1; i++) link(node(...points[i]), node(...points[i + 1]));
}

// Platz um den Brunnen
chain([[4, -4], [4, 4], [-4, 4], [-4, -4], [4, -4]]);
link(node(0, -15), node(4, -4)); link(node(0, -15), node(-4, -4));
link(node(15, 0), node(4, -4)); link(node(15, 0), node(4, 4));
link(node(0, 15), node(4, 4)); link(node(0, 15), node(-4, 4));
link(node(-15, 0), node(-4, -4)); link(node(-15, 0), node(-4, 4));

// Radialstraßen
chain([[0, -15], [0, -20], [0, -24], [0, -28], [0, -36], [0, -45]]);
chain([[0, 15], [0, 20], [0, 24], [0, 28], [0, 36], [0, 45]]);
chain([[-15, 0], [-30, 0], [-45, 0]]);
chain([[15, 0], [30, 0], [45, 0]]);

// Außenring
chain([[-45, -45], [0, -45], [45, -45], [45, 0], [45, 45], [0, 45], [-45, 45], [-45, 0], [-45, -45]]);

// Haustüren anbinden
for (const d of DOORS) {
  const dn = node(round(d.x), d.z);
  if (Math.abs(d.x) < 10) {
    link(dn, node(0, d.z));
  } else {
    const zGap = d.z < 0 ? -24 : 24;
    const mid = node(round(d.x), zGap);
    link(dn, mid);
    link(mid, node(0, zGap));
  }
}

function round(n: number) { return Math.round(n * 10) / 10; }

export const NAV: NavNode[] = nodes;

export function nearestNode(x: number, z: number): number {
  let best = 0, bestD = Infinity;
  for (const n of nodes) {
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < bestD) { bestD = d; best = n.id; }
  }
  return best;
}

export function doorNode(houseId: number): number {
  const d = DOORS.find((dd) => dd.houseId === houseId)!;
  return index.get(`${round(d.x)},${d.z}`) ?? nearestNode(d.x, d.z);
}

/** Kürzester Weg (Breitensuche, Distanz-gewichtet genügt hier nicht nötig). */
export function findPath(from: number, to: number): number[] {
  const prev = new Map<number, number>();
  const queue = [from];
  const seen = new Set([from]);
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur === to) break;
    for (const nb of nodes[cur].links) {
      if (seen.has(nb)) continue;
      seen.add(nb);
      prev.set(nb, cur);
      queue.push(nb);
    }
  }
  if (!seen.has(to)) return [to];
  const path: number[] = [];
  for (let c: number | undefined = to; c !== undefined && c !== from; c = prev.get(c)) path.unshift(c);
  return path;
}
