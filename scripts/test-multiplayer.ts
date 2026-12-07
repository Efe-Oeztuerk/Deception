// Automatischer Multiplayer-Test: startet Bots gegen einen laufenden Server.
// Aufruf: npm start (in einem Terminal), dann npm test
// Optional: SERVER_URL=https://deine-app.onrender.com npm test

import { io, type Socket } from 'socket.io-client';
import type { ClientToServer, JoinResponse, JoinResult, RosterEntry, ServerToClient, SnapshotMsg, ChatMsg, CorrectionMsg } from '../shared/protocol';

const URL = process.env.SERVER_URL ?? 'http://localhost:3000';
type S = Socket<ServerToClient, ClientToServer>;

let failures = 0;
function check(cond: unknown, label: string) {
  if (cond) console.log(`  ✓ ${label}`);
  else { console.log(`  ✗ ${label}`); failures++; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function connect(): Promise<S> {
  return new Promise((resolve, reject) => {
    const s: S = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
function call<T>(fn: (cb: (r: T) => void) => void): Promise<T> {
  return new Promise((resolve) => fn(resolve));
}
function next<T>(s: S, ev: keyof ServerToClient, timeout = 2000): Promise<T | null> {
  return new Promise((resolve) => {
    const t = setTimeout(() => { s.off(ev); resolve(null); }, timeout);
    s.once(ev, ((v: T) => { clearTimeout(t); resolve(v); }) as never);
  });
}

async function main() {
  console.log(`Teste gegen ${URL}\n`);

  console.log('Lobby');
  const host = await connect();
  const created = await call<JoinResponse>((cb) => host.emit('create', { name: 'Efe' }, cb));
  check(created.ok, 'Lobby wird erstellt');
  if (!created.ok) throw new Error(created.error);
  const code = created.code;
  check(/^[A-Z2-9]{4}$/.test(code), `Code hat 4 Zeichen (${code})`);
  check(created.roster[0]?.isHost, 'Ersteller ist Host');

  const bad = await call<JoinResponse>((cb) => host.emit('join', { code: 'ZZZZ', name: 'x' }, cb));
  check(!bad.ok, 'Falscher Code wird abgelehnt');

  const bots: { s: S; r: JoinResult }[] = [];
  for (let i = 1; i <= 5; i++) {
    const s = await connect();
    const r = await call<JoinResponse>((cb) => s.emit('join', { code: code.toLowerCase(), name: i === 1 ? 'Efe' : `Bot${i}` }, cb));
    if (r.ok) bots.push({ s, r });
  }
  check(bots.length === 5, '5 Bots treten bei (Code unabhängig von Groß-/Kleinschreibung)');
  const last = bots[bots.length - 1].r.roster;
  check(last.length === 6, 'Roster hat 6 Spieler');
  check(new Set(last.map((p) => p.colorId)).size === 6, 'Alle Farben sind verschieden');
  check(new Set(last.map((p) => p.houseId)).size === 6, 'Alle Häuser sind verschieden');
  check(last.some((p) => p.name === 'Efe2'), 'Doppelter Name wird zu "Efe2"');

  console.log('\nBewegung');
  const mover = bots[0];
  const snapP = next<SnapshotMsg>(host, 'snap');
  const snap = await snapP;
  check(snap && snap.p.length === 5, 'Host erhält Snapshots mit allen anderen 5 Spielern');

  // normale Bewegung in kleinen Schritten
  let { x, z } = mover.r.spawn;
  let seq = 0;
  let corrected = false;
  mover.s.on('correct', () => { corrected = true; });
  for (let i = 0; i < 10; i++) {
    x += 0.15;
    mover.s.emit('input', { x, z, yaw: 0, pitch: 0, anim: 'walk', seq: ++seq });
    await sleep(55);
  }
  await sleep(150);
  check(!corrected, 'Normales Laufen wird angenommen');
  const s2 = await next<SnapshotMsg>(host, 'snap');
  const me = s2?.p.find((p) => p[0] === mover.r.selfId);
  check(me && Math.abs(me[1] - x) < 0.05, 'Andere sehen die neue Position');

  // Teleport-Versuch
  const corrP = next<CorrectionMsg>(mover.s, 'correct');
  mover.s.emit('input', { x: x + 40, z, yaw: 0, pitch: 0, anim: 'walk', seq: ++seq });
  const corr = await corrP;
  check(corr && corr.x < x + 3, 'Teleport wird vom Server abgelehnt und korrigiert');

  // In eine Wand laufen (Rathaus bei x=-10, z=-10, 9x7)
  const wall = bots[1];
  let wx = -10, wz = -16; // vor dem Rathaus
  // langsam dorthin "laufen" ist zu lang, daher nur Kollision prüfen: Position im Rathaus
  const corrWallP = next<CorrectionMsg>(wall.s, 'correct', 3000);
  let wseq = 0;
  const sp = wall.r.spawn;
  // Schrittweise vom Spawn Richtung Rathaus-Mitte
  let cx = sp.x, cz = sp.z;
  for (let i = 0; i < 80; i++) {
    const dx = -10 - cx, dz = -10 - cz;
    const d = Math.hypot(dx, dz);
    if (d < 0.2) break;
    cx += (dx / d) * 0.25; cz += (dz / d) * 0.25;
    wall.s.emit('input', { x: cx, z: cz, yaw: 0, pitch: 0, anim: 'walk', seq: ++wseq });
    await sleep(55);
  }
  const corrWall = await corrWallP;
  const inside = corrWall && Math.abs(corrWall.x + 10) < 4.5 && Math.abs(corrWall.z + 10) < 3.5;
  check(corrWall && !inside, 'Durch Wände laufen wird verhindert');
  void wx; void wz;

  console.log('\nChat');
  const chatP = next<ChatMsg>(bots[3].s, 'chat');
  host.emit('chat', 'Hallo Dorf <b>!</b>');
  const msg = await chatP;
  check(msg?.text === 'Hallo Dorf <b>!</b>' && msg.name === 'Efe', 'Chat kommt bei allen an (Text bleibt Text)');
  let spamCount = 0;
  const onSpam = () => spamCount++;
  bots[3].s.on('chat', onSpam);
  for (let i = 0; i < 5; i++) host.emit('chat', `spam ${i}`);
  await sleep(400);
  bots[3].s.off('chat', onSpam);
  check(spamCount <= 1, `Chat-Spam wird gebremst (${spamCount} von 5 durchgelassen)`);

  console.log('\nVerbindungsabbruch');
  const dropper = bots[2];
  const rosterP = next<RosterEntry[]>(host, 'roster');
  dropper.s.disconnect();
  const r1 = await rosterP;
  check(r1?.find((p) => p.id === dropper.r.selfId)?.connected === false, 'Getrennter Spieler bleibt als "getrennt" im Roster');
  const back = await connect();
  const rej = await call<JoinResponse>((cb) => back.emit('rejoin', { code, token: dropper.r.token }, cb));
  check(rej.ok && rej.selfId === dropper.r.selfId, 'Reconnect mit Token stellt denselben Spieler wieder her');
  const badRej = await call<JoinResponse>((cb) => back.emit('rejoin', { code, token: 'falsch' }, cb));
  check(!badRej.ok, 'Falscher Token wird abgelehnt');

  console.log('\nHost-Wechsel');
  const hostRosterP = next<RosterEntry[]>(bots[0].s, 'roster');
  host.emit('leave');
  const r2 = await hostRosterP;
  check(r2 && !r2.some((p) => p.name === 'Efe') && r2.filter((p) => p.isHost).length === 1, 'Host verlässt Lobby → neuer Host');

  console.log('\nVolle Lobby');
  const extra: S[] = [];
  let rejected = false;
  for (let i = 0; i < 12; i++) {
    const s = await connect();
    extra.push(s);
    const r = await call<JoinResponse>((cb) => s.emit('join', { code, name: `X${i}` }, cb));
    if (!r.ok) rejected = true;
  }
  check(rejected, 'Mehr als 16 Spieler werden abgelehnt');

  for (const s of [host, back, ...bots.map((b) => b.s), ...extra]) s.disconnect();
  console.log(failures ? `\n${failures} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
