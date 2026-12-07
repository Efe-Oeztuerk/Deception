// Spielablauf-Test mit Bots. Server muss im Testmodus laufen:
//   DECEPTION_TEST=1 npm start   (kurze Phasen, max. 2 s)
//   npm run test:game

import { io, type Socket } from 'socket.io-client';
import type { ClientToServer, GameOverMsg, JoinResponse, PrivateState, PublicState, ServerToClient, SnapshotMsg } from '../shared/protocol';
import { isWolf, type Phase } from '../shared/game';

const URL = process.env.SERVER_URL ?? 'http://localhost:3000';
type S = Socket<ServerToClient, ClientToServer>;
let failures = 0;
const check = (c: unknown, label: string) => { console.log(`  ${c ? '✓' : '✗'} ${label}`); if (!c) failures++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const s: S = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise((r) => s.once('connect', () => r(null)));
  const r = await new Promise<JoinResponse>((res) => s.emit('create', { name: 'Tester' }, res));
  if (!r.ok) throw new Error(r.error);

  const phases: Phase[] = [];
  let state: PublicState | null = null;
  let you: PrivateState | null = null;
  let gameover: GameOverMsg | null = null;
  let leakedRoles = false;
  let sawAnonWolf = false;
  let sawRealWolfIdAtNight = false;
  s.on('state', (st) => {
    state = st;
    if (phases[phases.length - 1] !== st.phase) phases.push(st.phase);
    if (JSON.stringify(st).includes('"role":"wolf"') && st.phase !== 'result') leakedRoles = true;
    if (st.phase === 'voting' && you?.alive) s.emit('vote', 'skip');
  });
  s.on('you', (p) => { you = p; });
  s.on('gameover', (g) => { gameover = g; });
  s.on('snap', (snap: SnapshotMsg) => {
    if (state?.phase !== 'night' || !you || isWolf(you.role) || !you.alive) return;
    for (const e of snap.p) {
      if (e[6] & 1) {
        if (e[0].startsWith('wolf-')) sawAnonWolf = true;
        else sawRealWolfIdAtNight = true;
      }
    }
  });

  console.log('Lobby');
  s.emit('bots', 7);
  await sleep(300);
  s.emit('settings', { dayTime: 1, duskTime: 1, nightTime: 1, discussTime: 1, voteTime: 1, killCooldown: 1, wolves: 2 });
  await sleep(200);
  check(state && (state as PublicState).settings.wolves === 2, 'Host kann Einstellungen ändern');

  const nonHost: S = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise((res) => nonHost.once('connect', () => res(null)));
  const j = await new Promise<JoinResponse>((res) => nonHost.emit('join', { code: r.code, name: 'Gast' }, res));
  check(j.ok, 'Gast tritt bei');
  let guestState: PublicState | null = null;
  nonHost.on('state', (st) => { guestState = st; if (st.phase === 'voting') nonHost.emit('vote', 'skip'); });
  nonHost.emit('settings', { wolves: 4 });
  nonHost.emit('start');
  await sleep(300);
  check(!guestState || (guestState as PublicState).phase === 'lobby', 'Nur der Host kann starten');
  check((state as PublicState | null)?.settings.wolves === 2, 'Gast kann Einstellungen nicht ändern');

  console.log('\nRunde');
  s.emit('start');
  await sleep(400);
  check(you && (you as PrivateState).role, `Eigene Rolle erhalten (${(you as PrivateState | null)?.role})`);
  const youRole = (you as PrivateState | null)?.role;
  const yw = (you as unknown as PrivateState).wolves.length;
  check(isWolf(youRole) ? yw === 2 : yw === 0, 'Nur Wölfe kennen ihr Rudel');

  const t0 = Date.now();
  while (!gameover && Date.now() - t0 < 180_000) await sleep(200);
  const g = gameover as GameOverMsg | null;
  check(g, `Spiel endet (${g ? (g.winner === 'village' ? 'Dorf' : 'Wölfe') + ' gewinnt: ' + g.reason : 'Timeout'})`);
  console.log(`    Phasen: ${phases.join(' → ')}`);
  check(phases.includes('day') && phases.includes('night') && phases.includes('discussion') && phases.includes('voting'), 'Tag, Nacht, Diskussion und Abstimmung kamen vor');
  check(g && g.roles.length === 9 && g.roles.filter((x) => ['wolf','alpha','shadow','saboteur'].includes(x.role)).length >= 2, 'Spielende zeigt alle 9 Rollen, davon 2 Wölfe');
  check(!leakedRoles, 'Öffentlicher Zustand verrät keine Rollen');
  if (!isWolf(youRole) && phases.includes('night')) {
    check(!sawRealWolfIdAtNight, 'Wölfe sind nachts für Nicht-Wölfe anonym');
    console.log(`    (anonyme Wölfe gesehen: ${sawAnonWolf ? 'ja' : 'nein – evtl. war der Tester tot'})`);
  }

  console.log('\nZurück in die Lobby');
  const t1 = Date.now();
  while ((state as PublicState | null)?.phase !== 'lobby' && Date.now() - t1 < 20_000) await sleep(200);
  check((state as PublicState | null)?.phase === 'lobby', 'Nach dem Spiel geht es zurück in die Lobby');
  check((state as PublicState | null)?.alive.length === 9, 'Alle leben wieder');

  s.disconnect(); nonHost.disconnect();
  console.log(failures ? `\n${failures} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
