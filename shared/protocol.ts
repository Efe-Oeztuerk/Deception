// Nachrichten zwischen Client und Server (Socket.io).
// Der Server ist autoritativ: Clients schicken nur Eingaben/Anfragen.

import type { AnimState } from './constants';

export interface RosterEntry {
  id: string;
  name: string;
  colorId: number;
  isHost: boolean;
  connected: boolean;
  houseId: number;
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

/** Kompakter Snapshot: [id, x, z, yaw, pitch, animIndex] */
export type SnapEntry = [string, number, number, number, number, number];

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
}

export interface ClientToServer {
  create: (data: { name: string }, cb: (r: JoinResponse) => void) => void;
  join: (data: { code: string; name: string }, cb: (r: JoinResponse) => void) => void;
  rejoin: (data: { code: string; token: string }, cb: (r: JoinResponse) => void) => void;
  input: (data: InputMsg) => void;
  chat: (text: string) => void;
  leave: () => void;
}

export interface ServerToClient {
  roster: (roster: RosterEntry[]) => void;
  snap: (s: SnapshotMsg) => void;
  correct: (c: CorrectionMsg) => void;
  chat: (m: ChatMsg) => void;
}
