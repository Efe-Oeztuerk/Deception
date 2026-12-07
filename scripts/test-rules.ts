// Regeltests direkt gegen die Spiel-Logik (ohne Netzwerk).
// Aufruf: npm run test:rules

import { DOORS } from '../shared/game';
import { Game } from '../server/game';
import { Room, type Player } from '../server/rooms';

let failures = 0;
const check = (c: unknown, label: string) => { console.log(`  ${c ? '✓' : '✗'} ${label}`); if (!c) failures++; };
const events: { id: string; ev: string; data: unknown }[] = [];

function setup(n = 7) {
  const room = new Room('TEST');
  const game = new Game(room, {
    room: () => {},
    player: (id, ev, data) => events.push({ id, ev, data }),
  }, true);
  const ps: Player[] = [];
  for (let i = 0; i < n; i++) ps.push(room.addPlayer(`P${i}`, `sock${i}`) as Player);
  game.start(ps[0]);
  // Rollen fest setzen: P0 Wolf, P1 Seher, P2 Wächter, Rest Dorf
  ps.forEach((p, i) => { p.role = i === 0 ? 'wolf' : i === 1 ? 'seer' : i === 2 ? 'guardian' : 'villager'; });
  return { room, game, ps };
}
function toNight(game: Game) {
  (game as unknown as { enterNight(): void }).enterNight();
  for (const p of game.room.players.values()) if (p.role === 'wolf') p.killReadyAt = 0;
}

console.log('Töten');
{
  const { game, ps } = setup();
  const [wolf, , , v] = ps;
  game.phase = 'day';
  wolf.x = 0; wolf.z = 0; v.x = 1; v.z = 0;
  game.action(wolf, { type: 'kill', target: v.id });
  check(v.alive, 'Tagsüber kann nicht getötet werden');
  toNight(game);
  v.x = 10; v.z = 0;
  game.action(wolf, { type: 'kill', target: v.id });
  check(v.alive, 'Zu weit weg → kein Kill');
  v.x = 1.5; v.z = 0;
  game.action(wolf, { type: 'kill', target: v.id });
  check(!v.alive && game.bodies.length === 1, 'Nachts in Reichweite → Kill + Leiche');
  const v2 = ps[4];
  v2.x = 1; v2.z = 0;
  game.action(wolf, { type: 'kill', target: v2.id });
  check(v2.alive, 'Nur 1 Kill pro Nacht bei 7 Spielern');
  check(!ps[1].alive === false, 'Seher lebt noch');
}

console.log('\nHäuser & Wächter');
{
  const { game, ps } = setup();
  const [wolf, , guard, v] = ps;
  game.phase = 'dusk';
  const door = DOORS[v.houseId];
  v.x = door.x; v.z = door.z;
  game.action(v, { type: 'home' });
  check(v.home, 'Spieler geht an seiner Tür nach Hause');
  const other = ps[4];
  const wrongDoor = DOORS[v.houseId];
  other.x = wrongDoor.x; other.z = wrongDoor.z;
  game.action(other, { type: 'home' });
  check(!other.home, 'Fremde Tür funktioniert nicht');
  toNight(game);
  wolf.x = door.x + 0.5; wolf.z = door.z;
  game.action(wolf, { type: 'kill', target: v.id });
  check(v.alive, 'Wer zu Hause ist, kann nicht direkt angegriffen werden');
  game.action(guard, { type: 'guard', target: v.id });
  check(game.guarded.has(v.id), 'Wächter verbarrikadiert das Haus');
  game.action(wolf, { type: 'break', houseId: v.houseId });
  check(wolf.breaking, 'Wolf beginnt, die Tür aufzubrechen');
  wolf.breaking!.until = 0;
  game.tick();
  check(v.alive, 'Barrikade hält – Spieler überlebt');

  // nächste Nacht: gleiches Haus nicht nochmal schützen
  toNight(game);
  game.action(guard, { type: 'guard', target: v.id });
  check(!game.guarded.has(v.id), 'Wächter darf nicht zweimal hintereinander dasselbe Haus schützen');
  wolf.killReadyAt = 0;
  game.action(wolf, { type: 'break', houseId: v.houseId });
  wolf.breaking!.until = 0;
  game.tick();
  check(!v.alive, 'Ohne Barrikade: Tür aufgebrochen, Spieler tot');
}

console.log('\nSeher');
{
  const { game, ps } = setup();
  const [wolf, seer] = ps;
  toNight(game);
  events.length = 0;
  game.action(seer, { type: 'seer', target: wolf.id });
  const ev = events.find((e) => e.id === seer.id && e.ev === 'event');
  check(ev && JSON.stringify(ev.data).includes('WOLF'), 'Seher erfährt: Wolf');
  events.length = 0;
  game.action(seer, { type: 'seer', target: ps[3].id });
  check(!events.some((e) => e.id === seer.id && e.ev === 'event'), 'Nur einmal pro Nacht');
}

console.log('\nAbstimmung & Sieg');
{
  const { game, ps } = setup(6);
  const wolf = ps[0];
  game.phase = 'voting';
  game.endsAt = Date.now() + 10_000;
  // 3 Stimmen für den Wolf, 2 überspringen
  game.vote(ps[1], wolf.id); game.vote(ps[2], wolf.id); game.vote(ps[3], wolf.id);
  game.vote(ps[4], 'skip'); game.vote(ps[5], 'skip');
  (game as unknown as { resolveVotes(): void }).resolveVotes();
  check(!wolf.alive, 'Mehrheit verbannt den Wolf');
  check(game.result?.role === 'wolf', 'Rolle wird bei Verbannung gezeigt');
  (game as unknown as { endMeeting(): void }).endMeeting();
  check((game.phase as string) === 'gameover', 'Letzter Wolf weg → Spielende');
}
{
  const { game, ps } = setup(6);
  game.phase = 'voting';
  game.vote(ps[1], ps[2].id); game.vote(ps[2], ps[1].id);
  (game as unknown as { resolveVotes(): void }).resolveVotes();
  check(ps[1].alive && ps[2].alive, 'Gleichstand → niemand verbannt');
}
{
  const { game, ps } = setup(4);
  const [wolf, , , v] = ps;
  toNight(game);
  ps[1].alive = false; // nur noch Wolf, Wächter, Dorf
  wolf.x = 0; wolf.z = 0; v.x = 1; v.z = 0;
  game.action(wolf, { type: 'kill', target: v.id });
  check(game.phase === 'gameover', 'Wölfe = Rest → Wölfe gewinnen sofort');
}

console.log(failures ? `\n${failures} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden');
process.exit(failures ? 1 : 0);
