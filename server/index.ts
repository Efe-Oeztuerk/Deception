// DECEPTION – Game-Server
// Express liefert den gebauten Client aus, Socket.io trägt das Spiel.

import express from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server, type Socket } from 'socket.io';
import { SNAPSHOT_RATE } from '../shared/constants';
import type { ClientToServer, JoinResponse, ServerToClient } from '../shared/protocol';
import { RoomManager, type Player, type Room } from './rooms';

const PORT = Number(process.env.PORT) || 3000;
const __dirname = dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = join(__dirname, '..', 'dist', 'client');

const app = express();
app.get('/health', (_req, res) => res.json({ ok: true, rooms: manager.rooms.size }));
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

interface SocketData { roomCode?: string; playerId?: string }
type GameSocket = Socket<ClientToServer, ServerToClient, Record<string, never>, SocketData>;

function welcome(socket: GameSocket, room: Room, p: Player): JoinResponse {
  socket.data.roomCode = room.code;
  socket.data.playerId = p.id;
  socket.join(room.code);
  return {
    ok: true, code: room.code, selfId: p.id, token: p.token,
    roster: room.roster(), spawn: { x: p.x, z: p.z, yaw: p.yaw },
  };
}

function systemChat(room: Room, text: string) {
  io.to(room.code).emit('chat', { id: 'system', name: 'Dorf', colorId: -1, text, t: Date.now(), system: true });
}

function current(socket: GameSocket): { room: Room; p: Player } | null {
  const room = manager.get(socket.data.roomCode);
  const p = room?.players.get(socket.data.playerId ?? '');
  if (!room || !p || p.socketId !== socket.id) return null;
  return { room, p };
}

function leaveCurrent(socket: GameSocket, hard: boolean) {
  const cur = current(socket);
  if (!cur) return;
  const { room, p } = cur;
  socket.leave(room.code);
  if (hard) {
    room.removePlayer(p.id);
    systemChat(room, `${p.name} hat das Dorf verlassen.`);
  } else {
    room.markDisconnected(p.id);
    systemChat(room, `${p.name} hat die Verbindung verloren …`);
  }
  socket.data.roomCode = undefined;
  socket.data.playerId = undefined;
  io.to(room.code).emit('roster', room.roster());
  manager.cleanup();
}

io.on('connection', (socket: GameSocket) => {
  socket.on('create', (data, cb) => {
    if (typeof cb !== 'function') return;
    leaveCurrent(socket, true);
    const room = manager.create();
    const p = room.addPlayer(data?.name as string, socket.id);
    if (typeof p === 'string') { manager.cleanup(); return cb({ ok: false, error: p }); }
    cb(welcome(socket, room, p));
    systemChat(room, `Lobby ${room.code} wurde erstellt. Teile den Code mit deinen Freunden!`);
  });

  socket.on('join', (data, cb) => {
    if (typeof cb !== 'function') return;
    const room = manager.get(data?.code);
    if (!room) return cb({ ok: false, error: 'Keine Lobby mit diesem Code gefunden.' });
    leaveCurrent(socket, true);
    const p = room.addPlayer(data?.name as string, socket.id);
    if (typeof p === 'string') return cb({ ok: false, error: p });
    cb(welcome(socket, room, p));
    socket.to(room.code).emit('roster', room.roster());
    systemChat(room, `${p.name} ist im Dorf angekommen.`);
  });

  socket.on('rejoin', (data, cb) => {
    if (typeof cb !== 'function') return;
    const room = manager.get(data?.code);
    const p = room && [...room.players.values()].find((pl) => pl.token === data?.token);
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
    const m = cur.room.chat(cur.p, text, Date.now());
    if (m) io.to(cur.room.code).emit('chat', m);
  });

  socket.on('leave', () => leaveCurrent(socket, true));
  socket.on('disconnect', () => leaveCurrent(socket, false));
});

// Snapshot-Schleife
setInterval(() => {
  const now = Date.now();
  for (const room of manager.rooms.values()) {
    const gone = room.expireDisconnected(now);
    if (gone.length) {
      for (const n of gone) systemChat(room, `${n} ist nicht zurückgekehrt.`);
      io.to(room.code).emit('roster', room.roster());
    }
    if (room.connectedCount > 0) io.to(room.code).emit('snap', { t: now, p: room.snapshot() });
  }
  manager.cleanup();
}, 1000 / SNAPSHOT_RATE);

http.listen(PORT, () => {
  console.log(`DECEPTION-Server läuft auf Port ${PORT}${existsSync(CLIENT_DIR) ? ' (Client wird ausgeliefert)' : ''}`);
});
