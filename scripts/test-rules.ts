// Regeltests direkt gegen die Spiel-Logik (ohne Netzwerk).
// Aufruf: npm run test:rules

import { DOORS } from '../shared/game';
import { PLAYER_COLORS } from '../shared/constants';
import { SABOTAGES, TASKS } from '../shared/tasks';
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
  ps.forEach((p, i) => { p.role = i === 0 ? 'wolf' : i === 1 ? 'seer' : i === 2 ? 'guardian' : 'villager'; p.charges = {}; p.protectedTonight = false; });
  const g = game as unknown as { taskTotal: number; recountTasks(): number };
  g.taskTotal = g.recountTasks();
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

const back = (game: Game, ms: number) => { const a = (game.room.players.values().next().value as Player); void a; return ms; };
void back;

console.log('\nAufgaben');
{
  const { game, ps } = setup();
  game.phase = 'day';
  const v = ps[3];
  const t = v.tasks[0];
  const def = TASKS.find((d) => d.id === t.id)!;
  v.x = 50; v.z = 50;
  game.action(v, { type: 'taskStart', task: t.id });
  check(!v.taskActive, 'Aufgabe startet nur an der Station');
  v.x = def.steps[0].x; v.z = def.steps[0].z;
  game.action(v, { type: 'taskStart', task: t.id });
  check(v.taskActive, 'Aufgabe startet an der Station');
  game.action(v, { type: 'taskDone', task: t.id });
  check(t.step === 0, 'Zu schnell erledigt wird abgelehnt');
  game.action(v, { type: 'taskStart', task: t.id });
  v.taskActive!.startedAt -= 10_000;
  game.action(v, { type: 'taskDone', task: t.id });
  check(t.step === 1, 'Aufgabe wird gezählt');
  check(game.taskProgress() > 0, `Dorf-Fortschritt steigt (${Math.round(game.taskProgress() * 100)} %)`);
  const wolf = ps[0];
  const before = game.taskProgress();
  const wt = wolf.tasks[0];
  const wdef = TASKS.find((d) => d.id === wt.id)!;
  wolf.x = wdef.steps[0].x; wolf.z = wdef.steps[0].z;
  game.action(wolf, { type: 'taskStart', task: wt.id });
  wolf.taskActive!.startedAt -= 10_000;
  game.action(wolf, { type: 'taskDone', task: wt.id });
  check(game.taskProgress() === before, 'Wolf-Aufgaben zählen nicht (Tarnung)');
  // alle Dorf-Aufgaben erledigen
  for (const p of ps) if (p.role !== 'wolf') for (const x of p.tasks) x.step = TASKS.find((d) => d.id === x.id)!.steps.length;
  game.checkWin();
  check((game.phase as string) === 'gameover', 'Alle Aufgaben erledigt → Dorf gewinnt');
}

console.log('\nSabotage');
{
  const { game, ps } = setup();
  game.phase = 'day';
  game.endsAt = Date.now() + 200_000;
  const [wolf, , , v] = ps;
  game.action(v, { type: 'sabotage', id: 'lights' });
  check(!game.sabotage, 'Nur Wölfe können sabotieren');
  game.action(wolf, { type: 'sabotage', id: 'lights' });
  check(game.sabotage?.id === 'lights', 'Wolf sabotiert das Licht');
  const st = SABOTAGES.find((d) => d.id === 'lights')!.repair[0];
  v.x = st.x; v.z = st.z;
  game.action(v, { type: 'repair', station: 0, holding: true });
  game.sabotage!.holders.get(0)!.since -= 5000;
  game.tick();
  check(!game.sabotage, 'Reparatur beendet die Sabotage');
  game.sabotageReadyAt = 0;
  game.action(wolf, { type: 'sabotage', id: 'poison' });
  check(game.sabotage?.id === 'poison', 'Brunnen vergiftet (kritisch)');
  const valves = SABOTAGES.find((d) => d.id === 'poison')!.repair;
  v.x = valves[0].x; v.z = valves[0].z;
  game.action(v, { type: 'repair', station: 0, holding: true });
  game.sabotage!.holders.get(0)!.since -= 5000;
  game.tick();
  check(game.sabotage?.id === 'poison', 'Ein Ventil allein reicht nicht');
  game.sabotage!.endsAt = Date.now() - 1;
  game.tick();
  check((game.phase as string) === 'gameover', 'Timer abgelaufen → Wölfe gewinnen');
}

console.log('\nSonderrollen');
{
  const { game, ps } = setup(8);
  const [wolf, , , v, witch, hunter] = ps;
  witch.role = 'witch'; witch.charges = { heal: 1, poison: 1 };
  hunter.role = 'hunter';
  toNight(game);
  game.action(witch, { type: 'heal', target: v.id });
  wolf.x = 0; wolf.z = 0; v.x = 1; v.z = 0;
  game.action(wolf, { type: 'kill', target: v.id });
  check(v.alive, 'Hexe: Schutztrank rettet vor dem Wolf');
  game.action(witch, { type: 'poison', target: ps[6].id });
  check(!ps[6].alive && !witch.charges.poison, 'Hexe: Gifttrank tötet (einmal)');
  // Jäger stirbt → darf schießen
  wolf.killReadyAt = 0; (game as unknown as { killsLeft: number }).killsLeft = 1;
  hunter.x = 1; hunter.z = 0;
  game.action(wolf, { type: 'kill', target: hunter.id });
  check(!hunter.alive && hunter.hunterUntil > Date.now(), 'Jäger stirbt und bekommt seinen Schuss');
  game.action(hunter, { type: 'shoot', target: wolf.id });
  check((game.phase as string) === 'gameover' && !wolf.alive, 'Jäger trifft den letzten Wolf → Dorf gewinnt');
}
{
  const { game, ps } = setup(8);
  const jester = ps[3];
  jester.role = 'jester';
  game.phase = 'voting';
  for (const p of ps) if (p !== jester) game.vote(p, jester.id);
  let over: { winner?: string } = {};
  (game as unknown as { out: { room: (e: string, d: unknown) => void } }).out.room = (e, d) => { if (e === 'gameover') over = d as { winner: string }; };
  (game as unknown as { resolveVotes(): void }).resolveVotes();
  check(over.winner === 'jester', 'Narr wird verbannt → Narr gewinnt allein');
}
{
  const { game, ps } = setup(8);
  const [alpha, , , v] = ps;
  alpha.role = 'alpha'; alpha.charges = { bite: 1 };
  toNight(game);
  alpha.x = 0; alpha.z = 0; v.x = 1; v.z = 0;
  game.action(alpha, { type: 'bite', target: v.id });
  check(v.alive && v.role === 'wolf', 'Alphawolf beißt → Opfer wird Wolf');
}
{
  const { game, ps } = setup(8);
  const [wolf, , , v, det] = ps;
  det.role = 'detective';
  toNight(game);
  wolf.x = 0; wolf.z = 0; v.x = 1; v.z = 0;
  game.action(wolf, { type: 'kill', target: v.id });
  game.phase = 'day';
  det.x = 1.5; det.z = 0;
  events.length = 0;
  game.action(det, { type: 'inspect', body: v.id });
  const ev = events.find((e) => e.id === det.id && e.ev === 'event');
  check(ev && JSON.stringify(ev.data).includes(PLAYER_COLORS[wolf.colorId].name), 'Detektiv: Täterfarbe ist unter den Hinweisen');
}
{
  const { game, ps } = setup(8);
  const [shadow, , , v] = ps;
  shadow.role = 'shadow';
  game.phase = 'day';
  game.action(shadow, { type: 'vanish' });
  const snap = game.snapshotFor(v);
  check(!snap.some((e) => e[0] === shadow.id), 'Schattenwolf ist für andere unsichtbar');
  const snapWolf = game.snapshotFor(shadow);
  check(snapWolf.length === 7, 'Schattenwolf sieht alle anderen');
}

console.log(failures ? `\n${failures} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden');
process.exit(failures ? 1 : 0);
