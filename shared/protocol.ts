// Nachrichten zwischen Client und Server (Socket.io).
// Der Server ist autoritativ: Clients schicken nur Eingaben/Anfragen.

import type { AnimState } from './constants';
import type { GameSettings, Phase, Role, Team } from './game';
import type { SabotageId } from './tasks';

export interface RosterEntry {
  id: string;
  name: string;
  colorId: number;
  isHost: boolean;
  connected: boolean;
  houseId: number;
  isBot: boolean;
  model: number; // Charaktermodell 0..4
  voice: boolean; // Sprachchat aktiv
}

export interface JoinResult {
  ok: true;
  code: string;
  selfId: string;
  token: string; // für Reconnect innerhalb des Zeitfensters
  roster: RosterEntry[];
  spawn: { x: number; z: number; yaw: number };
}

export interface JoinError {
  ok: false;
  error: string;
}

export type JoinResponse = JoinResult | JoinError;

/** Bewegungs-Update vom Client: Position, Blickrichtung, Animation. */
export interface InputMsg {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  anim: AnimState;
  seq: number;
}

/** Kompakter Snapshot: [id, x, z, yaw, pitch, animIndex, flags] – flags: 1 = Wolfsform, 2 = Geist */
export type SnapEntry = [string, number, number, number, number, number, number];
export const FLAG_WOLF = 1;
export const FLAG_GHOST = 2;

export interface SnapshotMsg {
  t: number;
  p: SnapEntry[];
}

export interface CorrectionMsg {
  x: number;
  z: number;
  seq: number;
}

export interface ChatMsg {
  id: string;
  name: string;
  colorId: number;
  text: string;
  t: number;
  system?: boolean;
  channel?: 'all' | 'dead' | 'wolves';
}

/** Öffentlicher Spielzustand – für alle gleich. */
export interface PublicState {
  phase: Phase;
  endsAt: number; // Serverzeit
  round: number;
  alive: string[];
  settings: GameSettings;
  meeting?: { reason: 'morning' | 'bell'; caller?: string; deaths: string[] };
  voted?: string[]; // wer schon abgestimmt hat
  result?: { exiled: string | null; role?: Role; tally: Record<string, number>; votes?: Record<string, string> };
  bellsLeft: Record<string, number>;
  taskProgress: number; // 0..1
  sabotage: SabotageState | null;
}

export interface SabotageState {
  id: SabotageId;
  endsAt: number | null; // kritischer Countdown / Ablauf
  repaired: number[]; // reparierte Stationen
  held: number[]; // gerade gehaltene Stationen
}

/** Private Informationen – nur für den jeweiligen Spieler. */
export interface PrivateState {
  role: Role | null;
  team: Team | null;
  wolves: string[]; // nur für Wölfe gefüllt
  alive: boolean;
  home: boolean;
  abilityUsed: boolean;
  lastGuarded: string | null;
  killReadyAt: number;
  killsLeft: number;
  tasks: { id: string; step: number }[];
  fakeTasks: boolean;
  sabotageReadyAt: number;
  charges: Record<string, number>; // z. B. heal, poison, bite, vest
  hunterUntil: number; // > 0: Jäger darf schießen
  vanishedUntil: number;
  vanishReadyAt: number;
  protectedTonight: boolean;
  inspected: string[];
}

export interface Body { id: string; x: number; z: number; colorId: number; yaw: number }

export interface GameEvent {
  kind: 'info' | 'warn' | 'good' | 'noise' | 'ping';
  text: string;
  x?: number;
  z?: number;
}

export interface GameOverMsg {
  winner: 'village' | 'wolves' | 'jester';
  extraWinners: string[]; // z. B. Überlebende
  reason: string;
  roles: { id: string; name: string; colorId: number; role: Role; alive: boolean }[];
}

export type ActionMsg =
  | { type: 'bell' }
  | { type: 'home' }
  | { type: 'leaveHome' }
  | { type: 'kill'; target: string }
  | { type: 'break'; houseId: number }
  | { type: 'seer'; target: string }
  | { type: 'guard'; target: string }
  | { type: 'heal'; target: string }
  | { type: 'poison'; target: string }
  | { type: 'shoot'; target: string }
  | { type: 'inspect'; body: string }
  | { type: 'alarm' }
  | { type: 'bite'; target: string }
  | { type: 'vanish' }
  | { type: 'vest' }
  | { type: 'taskStart'; task: string }
  | { type: 'taskDone'; task: string }
  | { type: 'sabotage'; id: SabotageId }
  | { type: 'repair'; station: number; holding: boolean };

export interface AccountProfile {
  id: string; username: string; xp: number; games: number; wins: number; survived: number;
  stats: { roles?: Record<string, number>; teams?: Record<string, { games: number; wins: number }> };
  created_at?: string;
}
export interface FriendEntry {
  id: string; username: string; xp: number;
  status: 'pending' | 'accepted';
  incoming: boolean; // Anfrage kam vom anderen
  online: boolean;
  lobby: string | null; // Code einer offenen Lobby, in der der Freund gerade ist
}
export type AccResponse = { ok: true; token?: string; profile: AccountProfile } | { ok: false; error: string };
export type OkResponse = { ok: true } | { ok: false; error: string };

/** Level aus Erfahrungspunkten: 100, 400, 900 … XP für Level 2, 3, 4 … */
export const levelOf = (xp: number) => Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1;
export const xpForLevel = (lvl: number) => (lvl - 1) ** 2 * 100;

export interface ClientToServer {
  create: (data: { name: string; model?: number }, cb: (r: JoinResponse) => void) => void;
  join: (data: { code: string; name: string; model?: number }, cb: (r: JoinResponse) => void) => void;
  rejoin: (data: { code: string; token: string }, cb: (r: JoinResponse) => void) => void;
  input: (data: InputMsg) => void;
  chat: (text: string) => void;
  leave: () => void;
  settings: (patch: Partial<GameSettings>) => void;
  bots: (delta: number) => void;
  start: () => void;
  action: (a: ActionMsg) => void;
  vote: (target: string) => void; // Spieler-ID oder 'skip'
  voice: (on: boolean) => void;
  rtc: (msg: { to: string; data: unknown }) => void;
  'acc:status': (cb: (r: { enabled: boolean }) => void) => void;
  'acc:register': (data: { username: string; password: string }, cb: (r: AccResponse) => void) => void;
  'acc:login': (data: { username: string; password: string }, cb: (r: AccResponse) => void) => void;
  'acc:resume': (data: { token: string }, cb: (r: AccResponse) => void) => void;
  'acc:logout': (data: { token: string }) => void;
  'friends:list': (cb: (r: { ok: true; friends: FriendEntry[] } | { ok: false; error: string }) => void) => void;
  'friends:add': (data: { username: string }, cb: (r: OkResponse) => void) => void;
  'friends:remove': (data: { id: string }, cb: (r: OkResponse) => void) => void;
}

export interface ServerToClient {
  roster: (roster: RosterEntry[]) => void;
  snap: (s: SnapshotMsg) => void;
  correct: (c: CorrectionMsg) => void;
  teleport: (t: { x: number; z: number; yaw: number }) => void;
  chat: (m: ChatMsg) => void;
  state: (s: PublicState) => void;
  you: (p: PrivateState) => void;
  bodies: (b: Body[]) => void;
  event: (e: GameEvent) => void;
  gameover: (g: GameOverMsg) => void;
  rtc: (msg: { from: string; data: unknown }) => void;
  'acc:profile': (p: AccountProfile & { gained: number }) => void;
}
