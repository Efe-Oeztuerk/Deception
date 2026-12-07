// DECEPTION – Game-Server
// Express liefert den gebauten Client aus, Socket.io trägt das Spiel.

import express from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server, type Socket } from 'socket.io';
import { MAX_PLAYERS, SNAPSHOT_RATE } from '../shared/constants';
import type { ClientToServer, JoinResponse, ServerToClient } from '../shared/protocol';
import { BOT_NAMES, Game } from './game';
import { RoomManager, type Player, type Room } from './rooms';

const PORT = Number(process.env.PORT) || 3000;
const TEST_MODE = process.env.DECEPTION_TEST === '1';
const __dirname = dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = join(__dirname, '..', 'dist', 'client');

const app = express();
app.get('/health', (_req, res) => res.json({ ok: true, rooms: manager.rooms.size }));
// ICE-Server für den Sprachchat. Optional TURN über Umgebungsvariablen (z. B. von metered.ca oder Cloudflare Calls)
app.get('/api/ice', (_req, res) => {
  const iceServers: { urls: string[]; username?: string; credential?: string }[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URLS) {
    iceServers.push({ urls: process.env.TURN_URLS.split(','), username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  }
  res.json({ iceServers });
});
if (existsSync(CLIENT_DIR)) {
  app.use(express.static(CLIENT_DIR, { maxAge: '1h', index: 'index.html' }));
  app.get('*', (_req, res) => res.sendFile(join(CLIENT_DIR, 'index.html')));
}

const http = createServer(app);
const io = new Server<ClientToServer, ServerToClient>(http, {
  cors: { origin: process.env.CLIENT_ORIGIN?.split(',') ?? '*' },
  pingInterval: 10_000,
  pingTimeout: 8_000,
});

const manager = new RoomManager();
const games = new WeakMap<Room, Game>();

function gameOf(room: Room): Game {
  let g = games.get(room);
  if (!g) {
    g = new Game(room, {
      room: (ev, data) => io.to(room.code).emit(ev as 'state', data as never),
      player: (id, ev, data) => {
        const sid = room.players.get(id)?.socketId;
        if (sid) io.to(sid).emit(ev as 'state', data as never);
      },
    }, TEST_MODE);
    games.set(room, g);
  }
  return g;
}

interface SocketData { roomCode?: string; playerId?: string }
type GameSocket = Socket<ClientToServer, ServerToClient, Record<string, never>, SocketData>;

function welcome(socket: GameSocket, room: Room, p: Player): JoinResponse {
  socket.data.roomCode = room.code;
  socket.data.playerId = p.id;
  socket.join(room.code);
  const game = gameOf(room);
  // Aktuellen Spielzustand direkt hinterherschicken
  setTimeout(() => {
    socket.emit('state', game.publicState());
    socket.emit('you', game.privateState(p));
    socket.emit('bodies', game.bodies);
  }, 0);
  return {
    ok: true, code: room.code, selfId: p.id, token: p.token,
    roster: room.roster(), spawn: { x: p.x, z: p.z, yaw: p.yaw },
  };
}

function systemChat(room: Room, text: string) {
  io.to(room.code).emit('chat', { id: 'system', name: 'Dorf', colorId: -1, text, t: Date.now(), system: true });
}

function current(socket: GameSocket): { room: Room; p: Player; game: Game } | null {
  const room = manager.get(socket.data.roomCode);
  const p = room?.players.get(socket.data.playerId ?? '');
  if (!room || !p || p.socketId !== socket.id) return null;
  return { room, p, game: gameOf(room) };
}

function leaveCurrent(socket: GameSocket, hard: boolean) {
  const cur = current(socket);
  if (!cur) return;
  const { room, p, game } = cur;
  socket.leave(room.code);
  if (hard) {
    room.removePlayer(p.id);
    systemChat(room, `${p.name} hat das Dorf verlassen.`);
    game.onPlayerRemoved();
  } else {
    room.markDisconnected(p.id);
    systemChat(room, `${p.name} hat die Verbindung verloren …`);
  }
  socket.data.roomCode = undefined;
  socket.data.playerId = undefined;
  io.to(room.code).emit('roster', room.roster());
  if (room.humans.length === 0) games.delete(room);
  manager.cleanup();
}

io.on('connection', (socket: GameSocket) => {
  socket.on('create', (data, cb) => {
    if (typeof cb !== 'function') return;
    leaveCurrent(socket, true);
    const room = manager.create();
    const p = room.addPlayer(data?.name as string, socket.id, false, Number(data?.model) || 0);
    if (typeof p === 'string') { manager.cleanup(); return cb({ ok: false, error: p }); }
    cb(welcome(socket, room, p));
    systemChat(room, `Lobby ${room.code} wurde erstellt. Teile den Code mit deinen Freunden!`);
  });

  socket.on('join', (data, cb) => {
    if (typeof cb !== 'function') return;
    const room = manager.get(data?.code);
    if (!room) return cb({ ok: false, error: 'Keine Lobby mit diesem Code gefunden.' });
    if (gameOf(room).phase !== 'lobby') return cb({ ok: false, error: 'In dieser Lobby läuft gerade eine Runde. Versuch es gleich nochmal.' });
    leaveCurrent(socket, true);
    const p = room.addPlayer(data?.name as string, socket.id, false, Number(data?.model) || 0);
    if (typeof p === 'string') return cb({ ok: false, error: p });
    cb(welcome(socket, room, p));
    socket.to(room.code).emit('roster', room.roster());
    systemChat(room, `${p.name} ist im Dorf angekommen.`);
  });

  socket.on('rejoin', (data, cb) => {
    if (typeof cb !== 'function') return;
    const room = manager.get(data?.code);
    const p = room && [...room.players.values()].find((pl) => !pl.isBot && pl.token === data?.token);
    if (!room || !p) return cb({ ok: false, error: 'Die Sitzung ist abgelaufen.' });
    if (p.socketId && p.socketId !== socket.id) io.sockets.sockets.get(p.socketId)?.disconnect(true);
    p.socketId = socket.id;
    p.disconnectedAt = null;
    p.lastInputAt = Date.now();
    if (!room.hostId) room.pickNewHost();
    cb(welcome(socket, room, p));
    io.to(room.code).emit('roster', room.roster());
    systemChat(room, `${p.name} ist zurück.`);
  });

  socket.on('input', (msg) => {
    const cur = current(socket);
    if (!cur || !msg || typeof msg !== 'object') return;
    const ok = cur.room.applyInput(cur.p, msg, Date.now());
    if (!ok) socket.emit('correct', { x: cur.p.x, z: cur.p.z, seq: cur.p.lastSeq });
  });

  socket.on('chat', (text) => {
    const cur = current(socket);
    if (!cur) return;
    const channel = cur.game.chatChannel(cur.p);
    if (channel === null) {
      socket.emit('event', { kind: 'warn', text: cur.game.phase === 'night' ? 'Nachts schweigt das Dorf.' : 'Gerade kannst du nicht schreiben.' });
      return;
    }
    const m = cur.room.chat(cur.p, text, Date.now());
    if (!m) return;
    m.channel = channel;
    for (const viewer of cur.room.players.values()) {
      if (viewer.isBot || !viewer.socketId) continue;
      if (cur.game.canRead(viewer, channel)) io.to(viewer.socketId).emit('chat', m);
    }
  });

  socket.on('settings', (patch) => {
    const cur = current(socket);
    if (cur) cur.game.updateSettings(cur.p, patch);
  });

  socket.on('bots', (delta) => {
    const cur = current(socket);
    if (!cur || cur.p.id !== cur.room.hostId || cur.game.phase !== 'lobby' || typeof delta !== 'number') return;
    if (delta > 0) {
      const used = new Set([...cur.room.players.values()].map((p) => p.name));
      for (let i = 0; i < Math.min(delta, 15); i++) {
        if (cur.room.players.size >= MAX_PLAYERS) break;
        const name = BOT_NAMES.find((n) => !used.has(`Bot ${n}`)) ?? 'Bot';
        used.add(`Bot ${name}`);
        cur.room.addPlayer(`Bot ${name}`, null, true, Math.floor(Math.random() * 5));
      }
    } else {
      const bots = [...cur.room.players.values()].filter((p) => p.isBot).reverse();
      for (const b of bots.slice(0, -delta)) cur.room.removePlayer(b.id);
    }
    io.to(cur.room.code).emit('roster', cur.room.roster());
  });

  socket.on('start', () => {
    const cur = current(socket);
    if (!cur) return;
    const err = cur.game.start(cur.p);
    if (err) socket.emit('event', { kind: 'warn', text: err });
  });

  socket.on('action', (a) => {
    const cur = current(socket);
    if (cur) cur.game.action(cur.p, a);
  });

  socket.on('vote', (target) => {
    const cur = current(socket);
    if (cur) cur.game.vote(cur.p, target);
  });

  socket.on('voice', (on) => {
    const cur = current(socket);
    if (!cur) return;
    cur.p.voice = on === true;
    io.to(cur.room.code).emit('roster', cur.room.roster());
  });

  // WebRTC-Signale nur innerhalb derselben Lobby und nur zwischen Sprachchat-Teilnehmern weiterleiten
  socket.on('rtc', (msg) => {
    const cur = current(socket);
    if (!cur || !msg || typeof msg.to !== 'string' || !cur.p.voice) return;
    const now = Date.now();
    if (now - cur.p.rtcWindow > 1000) { cur.p.rtcWindow = now; cur.p.rtcCount = 0; }
    if (++cur.p.rtcCount > 80) return;
    if (JSON.stringify(msg.data ?? null).length > 20_000) return;
    const target = cur.room.players.get(msg.to);
    if (process.env.DEBUG_RTC) console.log('rtc', cur.p.name, '->', target?.name, target?.voice, (msg.data as { type?: string })?.type);
    if (!target?.socketId || !target.voice) return;
    io.to(target.socketId).emit('rtc', { from: cur.p.id, data: msg.data });
  });

  socket.on('leave', () => leaveCurrent(socket, true));
  socket.on('disconnect', () => leaveCurrent(socket, false));
});

// Spiel- und Snapshot-Schleife
setInterval(() => {
  const now = Date.now();
  for (const room of manager.rooms.values()) {
    const game = gameOf(room);
    const gone = room.expireDisconnected(now);
    if (gone.length) {
      for (const n of gone) systemChat(room, `${n} ist nicht zurückgekehrt.`);
      io.to(room.code).emit('roster', room.roster());
      game.onPlayerRemoved();
    }
    game.tick();
    for (const p of room.players.values()) {
      if (p.isBot || !p.socketId) continue;
      io.to(p.socketId).volatile.emit('snap', { t: now, p: game.snapshotFor(p) });
    }
  }
  manager.cleanup();
}, 1000 / SNAPSHOT_RATE);

http.listen(PORT, () => {
  console.log(`DECEPTION-Server läuft auf Port ${PORT}${existsSync(CLIENT_DIR) ? ' (Client wird ausgeliefert)' : ''}${TEST_MODE ? ' [Testmodus]' : ''}`);
});
