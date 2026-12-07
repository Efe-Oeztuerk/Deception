// Bots zum Testen und Auffüllen: laufen auf dem Wegenetz, erledigen Aufgaben,
// reparieren Sabotagen, gehen abends nach Hause, jagen als Wolf, stimmen zufällig ab.

import { PLAYER_RADIUS, WALK_SPEED } from '../shared/constants';
import { DOORS, DOOR_RANGE, KILL_RANGE, isWolf } from '../shared/game';
import { resolveCollision } from '../shared/map';
import { NAV, doorNode, findPath, nearestNode } from '../shared/nav';
import { REPAIR_RANGE, SABOTAGES, TASKS, TASK_RANGE } from '../shared/tasks';
import type { Game } from './game';
import type { Player } from './rooms';

export function tickBots(game: Game, dt: number, now: number) {
  for (const p of game.room.players.values()) {
    if (!p.isBot) continue;
    if (!p.bot) p.bot = { path: [], goal: 'wander', nextThink: 0, targetHouse: null, voteAt: 0 };
    think(game, p, now);
    if (!p.frozen && !p.taskActive && p.repairing === null) move(p, dt);
  }
}

function think(game: Game, p: Player, now: number) {
  const b = p.bot!;
  const phase = game.phase;

  if (game.isMeeting || phase === 'reveal' || phase === 'morning' || phase === 'gameover') {
    b.path = []; b.taskTarget = null;
    p.anim = 0;
    if (phase === 'voting' && p.alive && !game.votes.has(p.id) && now >= b.voteAt) castVote(game, p);
    return;
  }

  // Jäger: nach dem Tod zufällig schießen
  if (p.role === 'hunter' && !p.alive && p.hunterUntil > now && Math.random() < 0.05) {
    const alive = game.alivePlayers();
    const t = alive[Math.floor(Math.random() * alive.length)];
    if (t) game.action(p, { type: 'shoot', target: t.id });
  }

  // Laufende Aufgabe abschließen
  if (p.taskActive) {
    if (now >= (b.taskDoneAt ?? 0)) game.action(p, { type: 'taskDone', task: p.taskActive.id });
    return;
  }

  // Sabotage reparieren (Dorfbewohner, Tag)
  if (p.alive && game.sabotage && !isWolf(p.role) && phase === 'day') {
    if (repair(game, p)) return;
  } else if (p.repairing !== null) {
    if (game.sabotage) game.action(p, { type: 'repair', station: p.repairing, holding: false });
    p.repairing = null;
  }

  if (p.alive && (phase === 'dusk' || (phase === 'night' && !isWolf(p.role) && p.role !== 'nightwatch'))) {
    if (p.home) {
      if (phase === 'night' && now > b.nextThink) useNightAbility(game, p);
      return;
    }
    const door = DOORS[p.houseId];
    if (Math.hypot(p.x - door.x, p.z - door.z) < DOOR_RANGE - 0.4) {
      game.action(p, { type: 'home' });
      b.nextThink = now + 2000 + Math.random() * 6000;
      return;
    }
    if (b.goal !== 'home' || b.path.length === 0) {
      b.goal = 'home'; b.taskTarget = null;
      b.path = route(p, doorNode(p.houseId));
    }
    return;
  }

  if (p.alive && phase === 'night' && isWolf(p.role)) return hunt(game, p, now);
  if (p.alive && phase === 'night') { if (now > b.nextThink) { useNightAbility(game, p); b.nextThink = now + 5000; } return; }

  // Wölfe sabotieren ab und zu
  if (p.alive && phase === 'day' && isWolf(p.role) && !game.sabotage && now >= game.sabotageReadyAt && Math.random() < 0.003) {
    const choices = SABOTAGES.filter((s) => !s.critical || Math.random() < 0.3);
    game.action(p, { type: 'sabotage', id: choices[Math.floor(Math.random() * choices.length)].id });
  }

  // Tag (oder Geist): Aufgaben erledigen
  if (phase === 'day' || phase === 'dusk' || !p.alive) {
    const next = nextTask(p);
    if (next) {
      if (Math.hypot(p.x - next.x, p.z - next.z) < TASK_RANGE - 0.4) {
        game.action(p, { type: 'taskStart', task: next.id });
        if (p.taskActive) b.taskDoneAt = now + TASKS.find((t) => t.id === next.id)!.seconds * 1000 + 600 + Math.random() * 2000;
        b.path = []; b.taskTarget = null;
        return;
      }
      if (!b.taskTarget || b.taskTarget.x !== next.x || b.taskTarget.z !== next.z) {
        b.taskTarget = { x: next.x, z: next.z };
        b.goal = 'wander';
        b.path = route(p, nearestNode(next.x, next.z));
      }
      return;
    }
  }

  // sonst herumlaufen
  b.goal = 'wander';
  b.taskTarget = null;
  if (b.path.length === 0 && now >= b.nextThink) {
    b.path = route(p, Math.floor(Math.random() * NAV.length));
    b.nextThink = now + 1500 + Math.random() * 4000;
  }
}

function nextTask(p: Player): { id: string; x: number; z: number } | null {
  let best: { id: string; x: number; z: number } | null = null, bestD = Infinity;
  for (const t of p.tasks) {
    const def = TASKS.find((d) => d.id === t.id);
    if (!def || t.step >= def.steps.length) continue;
    const st = def.steps[t.step];
    const d = Math.hypot(st.x - p.x, st.z - p.z);
    if (d < bestD) { bestD = d; best = { id: def.id, x: st.x, z: st.z }; }
  }
  return best;
}

function repair(game: Game, p: Player): boolean {
  const s = game.sabotage!;
  const def = SABOTAGES.find((d) => d.id === s.id)!;
  if (!def.repair.length) return false;
  const b = p.bot!;
  const open = def.repair.map((st, i) => ({ st, i }))
    .filter(({ i }) => !s.repaired.has(i) && (!s.holders.has(i) || s.holders.get(i)!.playerId === p.id));
  if (!open.length) return false;
  const mine = open.sort((a, c) => Math.hypot(a.st.x - p.x, a.st.z - p.z) - Math.hypot(c.st.x - p.x, c.st.z - p.z))[0];
  const helpers = game.alivePlayers().filter((o) => !isWolf(o.role))
    .sort((a, c) => Math.hypot(a.x - mine.st.x, a.z - mine.st.z) - Math.hypot(c.x - mine.st.x, c.z - mine.st.z))
    .slice(0, def.critical ? 4 : 2);
  if (!helpers.includes(p)) return false;
  if (Math.hypot(p.x - mine.st.x, p.z - mine.st.z) < REPAIR_RANGE - 0.4) {
    if (p.repairing !== mine.i) game.action(p, { type: 'repair', station: mine.i, holding: true });
    b.path = [];
    return true;
  }
  if (!b.taskTarget || b.taskTarget.x !== mine.st.x || b.taskTarget.z !== mine.st.z) {
    b.taskTarget = { x: mine.st.x, z: mine.st.z };
    b.path = route(p, nearestNode(mine.st.x, mine.st.z));
  }
  return true;
}

function hunt(game: Game, p: Player, now: number) {
  const b = p.bot!;
  if (p.home) { game.action(p, { type: 'leaveHome' }); return; }
  if (p.breaking) return;
  const prey = game.alivePlayers()
    .filter((o) => !isWolf(o.role) && !o.home && o.disconnectedAt === null)
    .map((o) => ({ o, d: Math.hypot(o.x - p.x, o.z - p.z) }))
    .sort((a, c) => a.d - c.d)[0];
  if (prey && prey.d <= KILL_RANGE && now >= p.killReadyAt) {
    game.action(p, { type: p.role === 'alpha' && p.charges.bite && Math.random() < 0.5 ? 'bite' : 'kill', target: prey.o.id });
    return;
  }
  if (prey && prey.d < 12) {
    b.path = []; b.goal = 'hunt'; b.taskTarget = null;
    p.yaw = Math.atan2(-(prey.o.x - p.x), -(prey.o.z - p.z));
    return;
  }
  if (b.targetHouse === null || b.path.length === 0) {
    const victims = game.alivePlayers().filter((o) => !isWolf(o.role));
    const v = victims[Math.floor(Math.random() * victims.length)];
    if (!v) return;
    b.targetHouse = v.houseId;
    b.goal = 'wander';
    b.path = route(p, doorNode(v.houseId));
  }
  const door = DOORS[b.targetHouse];
  if (Math.hypot(p.x - door.x, p.z - door.z) < DOOR_RANGE && now >= p.killReadyAt) {
    game.action(p, { type: 'break', houseId: b.targetHouse });
    b.targetHouse = null;
    b.path = [];
  }
}

function useNightAbility(game: Game, p: Player) {
  const alive = game.alivePlayers();
  const pick = (list: Player[]) => list[Math.floor(Math.random() * list.length)];
  const others = alive.filter((o) => o.id !== p.id);
  switch (p.role) {
    case 'seer': { const t = pick(others); if (t && !p.abilityUsed) game.action(p, { type: 'seer', target: t.id }); break; }
    case 'guardian': { const t = pick(alive.filter((o) => o.id !== p.lastGuarded)); if (t && !p.abilityUsed) game.action(p, { type: 'guard', target: t.id }); break; }
    case 'witch':
      if (p.charges.heal && Math.random() < 0.3) game.action(p, { type: 'heal', target: p.id });
      else if (p.charges.poison && Math.random() < 0.1) { const t = pick(others); if (t) game.action(p, { type: 'poison', target: t.id }); }
      break;
    case 'survivor': if (p.charges.vest && Math.random() < 0.4) game.action(p, { type: 'vest' }); break;
    default: break;
  }
}

function castVote(game: Game, p: Player) {
  const candidates = game.alivePlayers().filter((o) => o.id !== p.id && !(isWolf(p.role) && isWolf(o.role)));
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
    tx = p.x - Math.sin(p.yaw) * 2;
    tz = p.z - Math.cos(p.yaw) * 2;
  } else if (b.path.length === 0 && b.taskTarget) {
    tx = b.taskTarget.x; tz = b.taskTarget.z;
    if (Math.hypot(tx - p.x, tz - p.z) < 0.6) { p.anim = 0; return; }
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
  const nx = p.x + (dx / d) * step, nz = p.z + (dz / d) * step;
  const res = p.alive ? resolveCollision(nx, nz, PLAYER_RADIUS) : { x: nx, z: nz };
  p.x = res.x; p.z = res.z;
  p.yaw = Math.atan2(-dx, -dz);
  p.anim = speed > WALK_SPEED ? 2 : 1;
}
