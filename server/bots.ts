// Einfache Bots zum Testen und Auffüllen: laufen auf dem Wegenetz,
// gehen abends nach Hause, jagen als Wolf, stimmen zufällig ab.

import { WALK_SPEED, PLAYER_RADIUS } from '../shared/constants';
import { DOORS, DOOR_RANGE, KILL_RANGE } from '../shared/game';
import { resolveCollision } from '../shared/map';
import { NAV, doorNode, findPath, nearestNode } from '../shared/nav';
import type { Game } from './game';
import type { Player } from './rooms';

export function tickBots(game: Game, dt: number, now: number) {
  for (const p of game.room.players.values()) {
    if (!p.isBot) continue;
    if (!p.bot) p.bot = { path: [], goal: 'wander', nextThink: 0, targetHouse: null, voteAt: 0 };
    think(game, p, now);
    if (!p.frozen) move(p, dt);
  }
}

function think(game: Game, p: Player, now: number) {
  const b = p.bot!;
  const phase = game.phase;

  if (game.isMeeting || phase === 'reveal' || phase === 'morning' || phase === 'gameover') {
    b.path = [];
    p.anim = 0;
    if (phase === 'voting' && p.alive && !game.votes.has(p.id) && now >= b.voteAt) castVote(game, p);
    return;
  }
  if (!p.alive) { b.path = []; return; }

  // Abends nach Hause
  if (phase === 'dusk' || (phase === 'night' && p.role !== 'wolf')) {
    if (p.home) {
      if (phase === 'night' && !p.abilityUsed && now > b.nextThink) useAbility(game, p);
      return;
    }
    const door = DOORS[p.houseId];
    if (Math.hypot(p.x - door.x, p.z - door.z) < DOOR_RANGE - 0.4) {
      game.action(p, { type: 'home' });
      b.nextThink = now + 2000 + Math.random() * 6000;
      return;
    }
    if (b.goal !== 'home' || b.path.length === 0) {
      b.goal = 'home';
      b.path = route(p, doorNode(p.houseId));
    }
    return;
  }

  // Wolf in der Nacht
  if (phase === 'night' && p.role === 'wolf') {
    if (p.home) { game.action(p, { type: 'leaveHome' }); return; }
    if (p.breaking) return; // bleibt an der Tür
    const prey = [...game.room.players.values()]
      .filter((o) => o.alive && o.role !== 'wolf' && !o.home && o.disconnectedAt === null)
      .map((o) => ({ o, d: Math.hypot(o.x - p.x, o.z - p.z) }))
      .sort((a, b2) => a.d - b2.d)[0];
    if (prey && prey.d <= KILL_RANGE && now >= p.killReadyAt) {
      game.action(p, { type: 'kill', target: prey.o.id });
      return;
    }
    if (prey && prey.d < 12) {
      // direkt hinterher
      b.path = [];
      b.goal = 'hunt';
      p.yaw = Math.atan2(-(prey.o.x - p.x), -(prey.o.z - p.z));
      p.anim = 2;
      return;
    }
    if (b.targetHouse === null || b.path.length === 0) {
      const victims = [...game.room.players.values()].filter((o) => o.alive && o.role !== 'wolf');
      const v = victims[Math.floor(Math.random() * victims.length)];
      if (!v) return;
      b.targetHouse = v.houseId;
      b.goal = 'hunt';
      b.path = route(p, doorNode(v.houseId));
    }
    const door = DOORS[b.targetHouse];
    if (Math.hypot(p.x - door.x, p.z - door.z) < DOOR_RANGE && now >= p.killReadyAt) {
      game.action(p, { type: 'break', houseId: b.targetHouse });
      b.targetHouse = null;
      b.path = [];
    }
    return;
  }

  // Tag / Lobby: herumlaufen
  b.goal = 'wander';
  if (b.path.length === 0 && now >= b.nextThink) {
    const target = Math.floor(Math.random() * NAV.length);
    b.path = route(p, target);
    b.nextThink = now + 1500 + Math.random() * 4000;
  }
  if (phase === 'day' && p.bellsLeft > 0 && Math.random() < 0.0004) {
    game.action(p, { type: 'bell' }); // selten mal die Glocke (nur wenn in der Nähe)
  }
}

function useAbility(game: Game, p: Player) {
  const others = [...game.room.players.values()].filter((o) => o.alive && o.id !== p.id);
  const t = others[Math.floor(Math.random() * others.length)];
  if (!t) return;
  if (p.role === 'seer') game.action(p, { type: 'seer', target: t.id });
  if (p.role === 'guardian') {
    const choices = [...game.room.players.values()].filter((o) => o.alive && o.id !== p.lastGuarded);
    const g = choices[Math.floor(Math.random() * choices.length)];
    if (g) game.action(p, { type: 'guard', target: g.id });
  }
}

function castVote(game: Game, p: Player) {
  const candidates = [...game.room.players.values()].filter((o) => o.alive && o.id !== p.id && !(p.role === 'wolf' && o.role === 'wolf'));
  if (Math.random() < 0.35 || candidates.length === 0) game.vote(p, 'skip');
  else game.vote(p, candidates[Math.floor(Math.random() * candidates.length)].id);
}

function route(p: Player, target: number): number[] {
  const start = nearestNode(p.x, p.z);
  return [start, ...findPath(start, target)];
}

function move(p: Player, dt: number) {
  const b = p.bot!;
  let tx: number, tz: number;
  if (b.goal === 'hunt' && b.path.length === 0) {
    // Richtung aus think() übernehmen
    tx = p.x - Math.sin(p.yaw) * 2;
    tz = p.z - Math.cos(p.yaw) * 2;
  } else {
    const nodeId = b.path[0];
    if (nodeId === undefined) { p.anim = 0; return; }
    const n = NAV[nodeId];
    tx = n.x; tz = n.z;
    if (Math.hypot(tx - p.x, tz - p.z) < 0.5) { b.path.shift(); return; }
  }
  const dx = tx - p.x, dz = tz - p.z;
  const d = Math.hypot(dx, dz) || 1;
  const speed = b.goal === 'hunt' ? WALK_SPEED * 1.4 : WALK_SPEED;
  const step = Math.min(d, speed * dt);
  const res = resolveCollision(p.x + (dx / d) * step, p.z + (dz / d) * step, PLAYER_RADIUS);
  p.x = res.x; p.z = res.z;
  p.yaw = Math.atan2(-dx, -dz);
  p.anim = speed > WALK_SPEED ? 2 : 1;
}
