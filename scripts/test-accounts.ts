// Test der Konten & Freunde gegen eine nachgebaute Supabase (kein Internet nötig).
// Aufruf: npx tsx scripts/test-accounts.ts  (startet Mock und Spielserver selbst)

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import type { AccResponse, ClientToServer, FriendEntry, JoinResponse, OkResponse, ServerToClient } from '../shared/protocol';

type S = Socket<ServerToClient, ClientToServer>;
let failures = 0;
const check = (c: unknown, l: string) => { if (c) console.log(`  ✓ ${l}`); else { console.log(`  ✗ ${l}`); failures++; } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const call = <T>(fn: (cb: (r: T) => void) => void) => new Promise<T>((r) => fn(r));

// ---------- Mock-Supabase ----------
const SECRET = 'test-secret';
const accs = new Map<string, { id: string; username: string; pass: string; xp: number; games: number; wins: number; survived: number; stats: object }>();
const sessions = new Map<string, string>();
const friends: { a: string; b: string; status: 'pending' | 'accepted' }[] = [];
const prof = (id: string) => { const { pass: _p, ...rest } = accs.get(id)!; return rest; };
const byName = (n: string) => [...accs.values()].find((a) => a.username.toLowerCase() === n.toLowerCase());
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const fn = req.url!.split('/').pop()!;
    const a = JSON.parse(body || '{}');
    const ok = (v: unknown) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
    const fail = (m: string) => { res.writeHead(400); res.end(JSON.stringify({ message: m })); };
    if (a.p_secret !== SECRET) return fail('forbidden');
    switch (fn) {
      case 'deception_register': {
        if (byName(a.p_username)) return fail('Dieser Benutzername ist schon vergeben.');
        const id = randomUUID();
        accs.set(id, { id, username: a.p_username, pass: a.p_password, xp: 0, games: 0, wins: 0, survived: 0, stats: {} });
        const t = randomUUID(); sessions.set(t, id);
        return ok({ token: t, profile: prof(id) });
      }
      case 'deception_login': {
        const acc = byName(a.p_username);
        if (!acc || acc.pass !== a.p_password) return fail('Benutzername oder Passwort falsch');
        const t = randomUUID(); sessions.set(t, acc.id);
        return ok({ token: t, profile: prof(acc.id) });
      }
      case 'deception_resume': { const id = sessions.get(a.p_token); return id ? ok(prof(id)) : fail('Deine Anmeldung ist abgelaufen.'); }
      case 'deception_logout': sessions.delete(a.p_token); return ok({ ok: true });
      case 'deception_record_game': {
        const acc = accs.get(a.p_account)!;
        acc.games++; if (a.p_won) acc.wins++; if (a.p_alive) acc.survived++;
        acc.xp += 30 + (a.p_won ? 100 : 0) + (a.p_alive ? 20 : 0);
        return ok(prof(acc.id));
      }
      case 'deception_friend_add': {
        const other = byName(a.p_username);
        if (!other) return fail('Diesen Spieler gibt es nicht.');
        const rev = friends.find((f) => f.a === other.id && f.b === a.p_account);
        if (rev) rev.status = 'accepted';
        else if (!friends.find((f) => f.a === a.p_account && f.b === other.id)) friends.push({ a: a.p_account, b: other.id, status: 'pending' });
        return ok({ ok: true });
      }
      case 'deception_friend_remove': {
        const i = friends.findIndex((f) => (f.a === a.p_account && f.b === a.p_other) || (f.b === a.p_account && f.a === a.p_other));
        if (i >= 0) friends.splice(i, 1);
        return ok({ ok: true });
      }
      case 'deception_friend_list':
        return ok(friends.filter((f) => f.a === a.p_account || f.b === a.p_account).map((f) => {
          const o = accs.get(f.a === a.p_account ? f.b : f.a)!;
          return { id: o.id, username: o.username, xp: o.xp, status: f.status, incoming: f.b === a.p_account };
        }));
    }
    fail('unbekannt');
  });
});

async function main() {
  await new Promise<void>((r) => mock.listen(54321, r));
  const server = spawn('npx', ['tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: '3111', DECEPTION_TEST: '1', DECEPTION_SECRET: SECRET, SUPABASE_URL: 'http://127.0.0.1:54321' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((r) => server.stdout!.on('data', (d) => { if (String(d).includes('Port')) r(); }));
  const connect = () => new Promise<S>((r) => { const s: S = io('http://localhost:3111', { transports: ['websocket'], forceNew: true }); s.once('connect', () => r(s)); });

  try {
    console.log('Konten');
    const a = await connect(), b = await connect();
    check((await call<{ enabled: boolean }>((cb) => a.emit('acc:status', cb))).enabled, 'Konten aktiv');
    const ra = await call<AccResponse>((cb) => a.emit('acc:register', { username: 'Efe', password: 'geheim1' }, cb));
    check(ra.ok && ra.token, 'Registrieren gibt Token');
    const dup = await call<AccResponse>((cb) => b.emit('acc:register', { username: 'efe', password: 'xxxxxx' }, cb));
    check(!dup.ok && /vergeben/.test(dup.error), 'Doppelter Name wird abgelehnt');
    const bad = await call<AccResponse>((cb) => b.emit('acc:login', { username: 'Efe', password: 'falsch' }, cb));
    check(!bad.ok && /falsch/.test(bad.error), 'Falsches Passwort abgelehnt');
    check((await call<AccResponse>((cb) => b.emit('acc:register', { username: 'Mert', password: 'geheim2' }, cb))).ok, 'Zweites Konto');

    console.log('Freunde');
    const noacc = await connect();
    check(!(await call<OkResponse>((cb) => noacc.emit('friends:add', { username: 'Efe' }, cb))).ok, 'Ohne Anmeldung keine Freunde');
    check((await call<OkResponse>((cb) => a.emit('friends:add', { username: 'Mert' }, cb))).ok, 'Anfrage senden');
    const lb = await call<{ ok: boolean; friends: FriendEntry[] }>((cb) => b.emit('friends:list', cb as never));
    check(lb.friends?.[0]?.incoming && lb.friends[0].status === 'pending', 'Mert sieht eingehende Anfrage');
    await call((cb) => b.emit('friends:add', { username: 'Efe' }, cb));
    const created = await call<JoinResponse>((cb) => a.emit('create', { name: 'Efe' }, cb));
    const lb2 = await call<{ ok: boolean; friends: FriendEntry[] }>((cb) => b.emit('friends:list', cb as never));
    const f = lb2.friends[0];
    check(f.status === 'accepted' && f.online && created.ok && f.lobby === created.code, 'Freund online mit Lobby-Code');

    console.log('Sitzung & Runde');
    const token = ra.ok ? ra.token! : '';
    a.disconnect();
    await sleep(200);
    const lb3 = await call<{ ok: boolean; friends: FriendEntry[] }>((cb) => b.emit('friends:list', cb as never));
    check(!lb3.friends[0].online, 'Offline nach Trennen');
    const a2 = await connect();
    const res = await call<AccResponse>((cb) => a2.emit('acc:resume', { token }, cb));
    check(res.ok && res.profile.username === 'Efe', 'Token stellt Konto wieder her');
    const lobby = await call<JoinResponse>((cb) => a2.emit('create', { name: 'Efe' }, cb));
    check(lobby.ok, 'Lobby erstellt');
    a2.emit('bots', 5);
    await sleep(200);
    a2.emit('start');
    const prof = await new Promise<{ xp: number; games: number; gained: number } | null>((r) => {
      const t = setTimeout(() => r(null), 120_000);
      a2.once('acc:profile', (p) => { clearTimeout(t); r(p); });
    });
    check(prof && prof.games === 1 && prof.xp === prof.gained && prof.gained >= 30, `Runde gespeichert (+${prof?.gained} XP)`);
    a2.emit('acc:logout', { token });
    await sleep(200);
    check(!(await call<AccResponse>((cb) => a2.emit('acc:resume', { token }, cb))).ok, 'Abmelden entwertet Token');
    for (const s of [b, noacc, a2]) s.disconnect();
  } finally {
    server.kill();
    mock.close();
  }
  console.log(failures ? `\n${failures} Fehler` : '\nAlle Konto-Tests bestanden.');
  process.exit(failures ? 1 : 0);
}
main();
