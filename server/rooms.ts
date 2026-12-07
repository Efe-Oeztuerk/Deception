// Lobby-/Raum-Verwaltung. Ein Raum = eine Lobby mit Code, später eine Spielrunde.
// Der Server prüft jede Bewegung (Tempo, Kollision) und verteilt Snapshots.

import { randomBytes } from 'node:crypto';
import {
  ANIM_STATES, CHARACTER_COUNT, CHAT_MAX_LENGTH, CHAT_MIN_INTERVAL_MS, MAX_PLAYERS, NAME_MAX_LENGTH,
  PLAYER_COLORS, PLAYER_RADIUS, RECONNECT_WINDOW_MS, SPRINT_SPEED,
} from '../shared/constants';
import { resolveCollision, spawnPoint } from '../shared/map';
import type { Role } from '../shared/game';
import type { ChatMsg, InputMsg, RosterEntry } from '../shared/protocol';

export interface Player {
  id: string;
  token: string;
  socketId: string | null;
  name: string;
  colorId: number;
  houseId: number;
  joinedAt: number;
  x: number; z: number; yaw: number; pitch: number; anim: number;
  lastInputAt: number;
  lastSeq: number;
  inputCount: number; inputWindowStart: number;
  lastChatAt: number;
  disconnectedAt: number | null;
  // Spielzustand
  isBot: boolean;
  model: number;
  voice: boolean;
  rtcCount: number; rtcWindow: number;
  alive: boolean;
  role: Role | null;
  home: boolean;
  abilityUsed: boolean;
  lastGuarded: string | null;
  killReadyAt: number;
  bellsLeft: number;
  breaking: { houseId: number; until: number } | null;
  frozen: boolean; // Meeting/zu Hause: Position fest
  tasks: { id: string; step: number }[];
  taskActive: { id: string; step: number; startedAt: number } | null;
  charges: Record<string, number>;
  hunterUntil: number;
  vanishedUntil: number;
  vanishReadyAt: number;
  protectedTonight: boolean;
  inspected: string[];
  repairing: number | null;
  bot?: BotBrain;
}

export interface BotBrain {
  path: number[];
  goal: 'wander' | 'home' | 'hunt' | 'idle';
  nextThink: number;
  targetHouse: number | null;
  voteAt: number;
  taskTarget?: { x: number; z: number } | null;
  taskDoneAt?: number;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // ohne 0/O/1/I

export class Room {
  readonly code: string;
  readonly players = new Map<string, Player>();
  hostId: string | null = null;
  readonly createdAt = Date.now();

  constructor(code: string) { this.code = code; }

  get connectedCount() { return [...this.players.values()].filter((p) => p.disconnectedAt === null).length; }

  addPlayer(rawName: string, socketId: string | null, isBot = false, model = 0): Player | string {
    if (this.players.size >= MAX_PLAYERS) return 'Die Lobby ist voll (16 Spieler).';
    const name = this.uniqueName(sanitizeName(rawName));
    if (!name) return 'Bitte gib einen Namen ein.';
    const usedColors = new Set([...this.players.values()].map((p) => p.colorId));
    const colorId = PLAYER_COLORS.find((c) => !usedColors.has(c.id))!.id;
    const usedHouses = new Set([...this.players.values()].map((p) => p.houseId));
    let houseId = 0;
    while (usedHouses.has(houseId)) houseId++;
    const spawn = spawnPoint(houseId);
    const now = Date.now();
    const p: Player = {
      id: randomBytes(6).toString('hex'),
      token: randomBytes(16).toString('hex'),
      socketId, name, colorId, houseId, joinedAt: now,
      x: spawn.x, z: spawn.z, yaw: spawn.yaw, pitch: 0, anim: 0,
      lastInputAt: now, lastSeq: 0, inputCount: 0, inputWindowStart: now,
      lastChatAt: 0, disconnectedAt: null,
      isBot, voice: false, rtcCount: 0, rtcWindow: 0, model: Number.isInteger(model) && model >= 0 && model < CHARACTER_COUNT ? model : 0, alive: true, role: null, home: false, abilityUsed: false, lastGuarded: null,
      killReadyAt: 0, bellsLeft: 1, breaking: null, frozen: false,
      tasks: [], taskActive: null, charges: {}, hunterUntil: 0, vanishedUntil: 0, vanishReadyAt: 0,
      protectedTonight: false, inspected: [], repairing: null,
    };
    this.players.set(p.id, p);
    if (!this.hostId && !isBot) this.hostId = p.id;
    return p;
  }

  removePlayer(id: string) {
    this.players.delete(id);
    if (this.hostId === id) this.pickNewHost();
  }

  markDisconnected(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    p.socketId = null;
    p.voice = false;
    p.disconnectedAt = Date.now();
    if (this.hostId === id) this.pickNewHost();
  }

  /** Neuer Host = am längsten anwesender verbundener Spieler. */
  pickNewHost() {
    const candidates = [...this.players.values()]
      .filter((p) => p.disconnectedAt === null && !p.isBot)
      .sort((a, b) => a.joinedAt - b.joinedAt);
    this.hostId = candidates[0]?.id ?? null;
  }

  /** Entfernt Spieler, deren Reconnect-Fenster abgelaufen ist. Gibt Namen zurück. */
  expireDisconnected(now: number): string[] {
    const gone: string[] = [];
    for (const p of this.players.values()) {
      if (p.disconnectedAt !== null && now - p.disconnectedAt > RECONNECT_WINDOW_MS) {
        gone.push(p.name);
        this.players.delete(p.id);
      }
    }
    if (gone.length && (!this.hostId || !this.players.has(this.hostId))) this.pickNewHost();
    return gone;
  }

  /**
   * Prüft ein Bewegungs-Update. Gibt true zurück, wenn es angenommen wurde,
   * sonst muss der Client korrigiert werden.
   */
  applyInput(p: Player, msg: InputMsg, now: number): boolean {
    // Rate-Limit: max. 40 Updates pro Sekunde
    if (now - p.inputWindowStart > 1000) { p.inputWindowStart = now; p.inputCount = 0; }
    if (++p.inputCount > 40) return true; // still verwerfen

    if (!isFiniteNum(msg.x) || !isFiniteNum(msg.z) || !isFiniteNum(msg.yaw) || !isFiniteNum(msg.pitch)) return false;
    if (typeof msg.seq === 'number' && msg.seq <= p.lastSeq) return true; // veraltet
    p.lastSeq = typeof msg.seq === 'number' ? msg.seq : p.lastSeq + 1;

    const dt = Math.min(1, Math.max(0.03, (now - p.lastInputAt) / 1000));
    p.lastInputAt = now;
    const maxDist = SPRINT_SPEED * 1.35 * dt + 0.35;
    const dx = msg.x - p.x, dz = msg.z - p.z;
    const dist = Math.hypot(dx, dz);

    p.yaw = msg.yaw;
    p.pitch = Math.max(-1.5, Math.min(1.5, msg.pitch));
    if (p.frozen) return dist < 0.6; // Meeting oder zu Hause: Position bleibt

    let ok = true;
    let tx = msg.x, tz = msg.z;
    if (dist > maxDist) {
      // Zu schnell: auf das erlaubte Maximum begrenzen und Client korrigieren
      tx = p.x + (dx / dist) * maxDist;
      tz = p.z + (dz / dist) * maxDist;
      ok = false;
    }
    // Geister gehen durch Wände
    const res = p.alive ? resolveCollision(tx, tz, PLAYER_RADIUS) : { x: Math.max(-80, Math.min(80, tx)), z: Math.max(-80, Math.min(80, tz)) };
    if (Math.hypot(res.x - tx, res.z - tz) > 0.25) ok = false;
    p.x = res.x; p.z = res.z;
    const animIdx = ANIM_STATES.indexOf(msg.anim);
    p.anim = animIdx >= 0 ? animIdx : 0;
    return ok;
  }

  chat(p: Player, raw: unknown, now: number): ChatMsg | null {
    if (typeof raw !== 'string') return null;
    if (now - p.lastChatAt < CHAT_MIN_INTERVAL_MS) return null;
    const text = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, CHAT_MAX_LENGTH);
    if (!text) return null;
    p.lastChatAt = now;
    return { id: p.id, name: p.name, colorId: p.colorId, text, t: now };
  }

  roster(): RosterEntry[] {
    return [...this.players.values()]
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((p) => ({
        id: p.id, name: p.name, colorId: p.colorId, houseId: p.houseId,
        isHost: p.id === this.hostId, connected: p.disconnectedAt === null, isBot: p.isBot, model: p.model, voice: p.voice && p.disconnectedAt === null,
      }));
  }

  get humans() { return [...this.players.values()].filter((p) => !p.isBot); }

  private uniqueName(name: string): string {
    if (!name) return name;
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; i < 99; i++) {
      const candidate = `${name.slice(0, NAME_MAX_LENGTH - 2)}${i}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return name;
  }
}

export class RoomManager {
  readonly rooms = new Map<string, Room>();

  create(): Room {
    let code = '';
    do {
      code = Array.from(randomBytes(4), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
    } while (this.rooms.has(code));
    const room = new Room(code);
    this.rooms.set(code, room);
    return room;
  }

  get(code: unknown): Room | undefined {
    if (typeof code !== 'string') return undefined;
    return this.rooms.get(code.trim().toUpperCase());
  }

  /** Leere Räume aufräumen. */
  cleanup() {
    for (const [code, room] of this.rooms) {
      if (room.humans.length === 0) this.rooms.delete(code);
    }
  }
}

export function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, NAME_MAX_LENGTH);
}

const isFiniteNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
