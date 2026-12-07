// Gemeinsame Konstanten für Client und Server.
// Werte, die das Spielgefühl bestimmen, stehen hier an einer Stelle.

/** Anzahl wählbarer Spielfiguren (Modelle im Client) */
export const CHARACTER_COUNT = 9;
export const MAX_PLAYERS = 16;
export const MIN_PLAYERS_TO_START = 6;

// Bewegung (Meter pro Sekunde)
export const WALK_SPEED = 3.5;
export const SPRINT_SPEED = 5.5;
export const SNEAK_SPEED = 1.8;

// Ausdauer (Sekunden Sprint)
export const STAMINA_MAX = 6;
export const STAMINA_REGEN_DELAY = 1.5;

export const PLAYER_RADIUS = 0.4;
export const EYE_HEIGHT = 1.6;

// Netzwerk
export const SNAPSHOT_RATE = 15; // Server -> Clients, pro Sekunde
export const INPUT_RATE = 20; // Client -> Server, pro Sekunde
export const RECONNECT_WINDOW_MS = 60_000;
export const CHAT_MAX_LENGTH = 200;
export const CHAT_MIN_INTERVAL_MS = 700;
export const NAME_MAX_LENGTH = 16;

export type AnimState = 'idle' | 'walk' | 'sprint' | 'sneak';
export const ANIM_STATES: AnimState[] = ['idle', 'walk', 'sprint', 'sneak'];

export interface PlayerColor {
  id: number;
  name: string;
  hex: string;
  symbol: string; // zusätzliches Erkennungszeichen (Farbenblindheit)
}

// 16 Signaturfarben – jede gibt es pro Lobby nur einmal.
export const PLAYER_COLORS: PlayerColor[] = [
  { id: 0, name: 'Rot', hex: '#e53935', symbol: '●' },
  { id: 1, name: 'Blau', hex: '#1e88e5', symbol: '▲' },
  { id: 2, name: 'Grün', hex: '#43a047', symbol: '■' },
  { id: 3, name: 'Gelb', hex: '#fdd835', symbol: '◆' },
  { id: 4, name: 'Orange', hex: '#fb8c00', symbol: '★' },
  { id: 5, name: 'Lila', hex: '#8e24aa', symbol: '✚' },
  { id: 6, name: 'Pink', hex: '#ec407a', symbol: '♥' },
  { id: 7, name: 'Türkis', hex: '#00acc1', symbol: '☾' },
  { id: 8, name: 'Braun', hex: '#6d4c41', symbol: '✿' },
  { id: 9, name: 'Weiß', hex: '#f5f5f5', symbol: '☀' },
  { id: 10, name: 'Schwarz', hex: '#263238', symbol: '♣' },
  { id: 11, name: 'Limette', hex: '#c0ca33', symbol: '♠' },
  { id: 12, name: 'Marine', hex: '#283593', symbol: '⬟' },
  { id: 13, name: 'Bordeaux', hex: '#880e4f', symbol: '⬢' },
  { id: 14, name: 'Oliv', hex: '#827717', symbol: '✦' },
  { id: 15, name: 'Grau', hex: '#9e9e9e', symbol: '☗' },
];
